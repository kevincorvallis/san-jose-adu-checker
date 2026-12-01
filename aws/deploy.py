"""Build a Linux archive and review an update to the existing API stack."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import urllib.request
import zipfile

import boto3
from botocore.exceptions import WaiterError


ROOT = Path(__file__).resolve().parents[1]


def save(path, value):
    path.write_text(json.dumps(value, indent=2, default=str) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--region", default="us-west-2")
    parser.add_argument("--stack-name", default="adu-checker")
    parser.add_argument("--expected-account", required=True)
    parser.add_argument("--artifact-bucket", required=True)
    parser.add_argument("--work-dir", type=Path, required=True)
    parser.add_argument("--execute", action="store_true")
    args = parser.parse_args()
    session = boto3.Session(region_name=args.region)
    if session.client("sts").get_caller_identity()["Account"] != args.expected_account:
        raise RuntimeError("AWS account differs from the expected account")
    cf, lam, s3 = (session.client(n) for n in ("cloudformation", "lambda", "s3"))
    stack = cf.describe_stacks(StackName=args.stack_name)["Stacks"][0]
    if stack["StackStatus"] not in {"CREATE_COMPLETE", "UPDATE_COMPLETE", "UPDATE_ROLLBACK_COMPLETE"}:
        raise RuntimeError("The stack is not ready for an update")
    resource = cf.describe_stack_resource(StackName=args.stack_name, LogicalResourceId="ADUCheckerFunction")
    function_name = resource["StackResourceDetail"]["PhysicalResourceId"]
    before = lam.get_function(FunctionName=function_name)
    config = before["Configuration"]
    if config["Runtime"] != "python3.12" or config.get("Architectures", ["x86_64"]) != ["x86_64"]:
        raise RuntimeError("The deployed runtime differs from the tested target")
    allowed_env = {"BUILDING_FOOTPRINTS_BUCKET", "USAGE_TABLE", "USAGE_HASH_SECRET",
                   "CLIENT_MINUTE_LIMIT", "CLIENT_DAILY_LIMIT", "GLOBAL_DAILY_LIMIT"}
    if set(config.get("Environment", {}).get("Variables", {})) - allowed_env:
        raise RuntimeError("Unmanaged environment variables need review before deployment")
    work = args.work_dir.resolve()
    work.mkdir(parents=True, exist_ok=True)
    os.chmod(work, 0o700)
    template = (ROOT / "aws/template.yaml").read_text()
    original = cf.get_template(StackName=args.stack_name, TemplateStage="Original")["TemplateBody"]
    save(work / "template-before.json", original)
    save(work / "function-before.json", {k: config[k] for k in
         ("FunctionArn", "RevisionId", "CodeSha256", "Runtime", "Role", "Handler")})
    with urllib.request.urlopen(before["Code"]["Location"]) as response:
        (work / "function-before.zip").write_bytes(response.read())
    subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "aws/lambda", "-p", "test*.py"],
                   cwd=ROOT, check=True)
    wheels, package = work / "wheels", work / "package"
    wheels.mkdir(exist_ok=True)
    if package.exists():
        shutil.rmtree(package)
    target = ["--platform", "manylinux2014_x86_64", "--python-version", "3.12",
              "--implementation", "cp", "--abi", "cp312", "--only-binary=:all:"]
    locked = ["--require-hashes", "-r", str(ROOT / "aws/lambda/requirements.txt")]
    subprocess.run([sys.executable, "-m", "pip", "download", *target, *locked, "-d", str(wheels)], check=True)
    subprocess.run([sys.executable, "-m", "pip", "install", *target, *locked, "--no-deps", "--no-index",
                    "--find-links", str(wheels), "--no-compile", "--target", str(package)], check=True)
    for name in ("handler.py", "usage_limits.py"):
        shutil.copy2(ROOT / "aws/lambda" / name, package / name)
    archive = work / "lambda.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as output:
        for path in sorted(package.rglob("*")):
            relative = path.relative_to(package)
            if not path.is_file() or {"tests", "test", "__pycache__"} & set(relative.parts) or path.suffix == ".pyc":
                continue
            info = zipfile.ZipInfo(relative.as_posix(), (2020, 1, 1, 0, 0, 0))
            info.external_attr = 0o100644 << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            output.writestr(info, path.read_bytes())
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    key = f"adu-checker/releases/{digest}/lambda.zip"
    block = s3.get_public_access_block(Bucket=args.artifact_bucket)["PublicAccessBlockConfiguration"]
    if not all(block.values()):
        raise RuntimeError("The artifact bucket must block all public access")
    try:
        existing = s3.head_object(Bucket=args.artifact_bucket, Key=key)
    except s3.exceptions.ClientError as exc:
        if exc.response["Error"]["Code"] != "404":
            raise
        s3.put_object(Bucket=args.artifact_bucket, Key=key, Body=archive.read_bytes(),
                      ServerSideEncryption="AES256", Metadata={"sha256": digest}, IfNoneMatch="*")
    else:
        if existing.get("Metadata", {}).get("sha256") != digest:
            raise RuntimeError("The immutable artifact key has unexpected content")
    cf.validate_template(TemplateBody=template)
    current_parameters = {p["ParameterKey"] for p in stack.get("Parameters", [])}
    parameters = [{"ParameterKey": "Stage", "UsePreviousValue": True},
                  {"ParameterKey": "ArtifactBucket", "ParameterValue": args.artifact_bucket},
                  {"ParameterKey": "ArtifactKey", "ParameterValue": key}]
    parameters.append({"ParameterKey": "UsageHashSecret", "UsePreviousValue": True}
                      if "UsageHashSecret" in current_parameters else
                      {"ParameterKey": "UsageHashSecret", "ParameterValue": secrets.token_urlsafe(48)})
    # Pass the new salt only in memory. Never put it in command arguments or logs.
    name = "security-" + digest[:12] + "-" + secrets.token_hex(3)
    change = cf.create_change_set(StackName=args.stack_name, ChangeSetName=name, ChangeSetType="UPDATE",
                                 TemplateBody=template, Parameters=parameters, Capabilities=["CAPABILITY_IAM"])
    try:
        cf.get_waiter("change_set_create_complete").wait(ChangeSetName=change["Id"],
                                                         WaiterConfig={"Delay": 3, "MaxAttempts": 100})
    except WaiterError:
        failed = cf.describe_change_set(ChangeSetName=change["Id"])
        no_changes = ("didn't contain changes", "No updates are to be performed")
        if failed["Status"] == "FAILED" and any(x in failed.get("StatusReason", "") for x in no_changes):
            cf.delete_change_set(ChangeSetName=change["Id"])
            print("The stack already uses this release.")
            return
        raise
    plan = cf.describe_change_set(ChangeSetName=change["Id"])
    changes = [x["ResourceChange"] for x in plan["Changes"]]
    save(work / "change-set.json", {"id": change["Id"], "artifact_sha256": digest, "changes": changes})
    for item in changes:
        print(item["Action"], item["LogicalResourceId"], item["ResourceType"], item.get("Replacement", ""))
    allowed_modify = {"ADUCheckerFunction": "AWS::Lambda::Function",
                      "ADUCheckerFunctionRole": "AWS::IAM::Role",
                      "ADUCheckerApiStage": "AWS::ApiGateway::Stage"}
    previous_processed = cf.get_template(StackName=args.stack_name, TemplateStage="Processed")["TemplateBody"]
    planned_processed = cf.get_template(StackName=args.stack_name, ChangeSetName=change["Id"],
                                       TemplateStage="Processed")["TemplateBody"]
    for item in changes:
        allowed = ((item["Action"] == "Add" and item["LogicalResourceId"] == "UsageLimits") or
                   (item["Action"] == "Modify" and
                    allowed_modify.get(item["LogicalResourceId"]) == item["ResourceType"]))
        # CloudFormation may propagate the Lambda ARN dependency without changing the API.
        if item["LogicalResourceId"] == "ADUCheckerApi" and item["Action"] == "Modify":
            allowed = (isinstance(previous_processed, dict) and isinstance(planned_processed, dict) and
                       previous_processed["Resources"]["ADUCheckerApi"] ==
                       planned_processed["Resources"]["ADUCheckerApi"])
        if not allowed or item.get("Replacement", "False") != "False":
            raise RuntimeError("The change set needs review; no update was executed")
    if not args.execute:
        print("Change set saved. Review it before a deployment with --execute.")
        return
    latest = lam.get_function_configuration(FunctionName=function_name)
    current_stack = cf.describe_stacks(StackName=args.stack_name)["Stacks"][0]
    if (latest["RevisionId"] != config["RevisionId"] or
            current_stack.get("LastUpdatedTime") != stack.get("LastUpdatedTime")):
        raise RuntimeError("Production changed during preparation; no update was executed")
    cf.execute_change_set(ChangeSetName=change["Id"])
    cf.get_waiter("stack_update_complete").wait(StackName=args.stack_name,
                                               WaiterConfig={"Delay": 5, "MaxAttempts": 180})
    after = lam.get_function_configuration(FunctionName=function_name)
    if after["CodeSha256"] != base64.b64encode(bytes.fromhex(digest)).decode():
        raise RuntimeError("The deployed code hash differs from the tested archive")
    save(work / "deployed.json", {"artifact_sha256": digest, "CodeSha256": after["CodeSha256"],
                                  "RevisionId": after["RevisionId"], "change_set": change["Id"]})
    print("Stack update complete. Run the safe request checks before normal property requests.")


if __name__ == "__main__":
    main()
