"""Shared, fail-closed usage limits for the anonymous property checker."""
import hashlib
import hmac
import ipaddress
import os
import time
import boto3
from botocore.exceptions import BotoCoreError, ClientError


class RequestError(Exception):
    def __init__(self, message, status=400, retry_after=None):
        super().__init__(message)
        self.status = status
        self.retry_after = retry_after


def positive_setting(env, name, default, maximum):
    try:
        value = int(env.get(name, str(default)))
        if not 1 <= value <= maximum:
            raise ValueError()
        return value
    except (ValueError, TypeError):
        raise RequestError("Usage controls unavailable", 503) from None


def reserve_usage(event, *, client=None, now=None, env=None):
    env = os.environ if env is None else env
    table = env.get("USAGE_TABLE")
    secret = env.get("USAGE_HASH_SECRET", "")
    if not table or len(secret) < 32:
        raise RequestError("Usage controls unavailable", 503)
    request = event.get("requestContext", {})
    source = request.get("http", {}).get("sourceIp") or request.get("identity", {}).get("sourceIp")
    try:
        address = ipaddress.ip_address(source)
    except (ValueError, TypeError):
        raise RequestError("Request identity unavailable", 503) from None
    # Group IPv6 privacy addresses by /64 so rotating a host address does not reset a quota.
    if address.version == 6:
        source = str(ipaddress.ip_network(str(address) + "/64", strict=False))
    else:
        source = str(address)
    now = int(time.time() if now is None else now)
    day, minute = now // 86400, now // 60
    digest = hmac.new(secret.encode(), (str(day) + ":" + source).encode(), hashlib.sha256).hexdigest()
    expiry = (day + 2) * 86400
    limits = [
        (f"minute:{minute}:{digest}", positive_setting(env, "CLIENT_MINUTE_LIMIT", 3, 30)),
        (f"day:{day}:{digest}", positive_setting(env, "CLIENT_DAILY_LIMIT", 20, 200)),
        (f"global:{day}", positive_setting(env, "GLOBAL_DAILY_LIMIT", 200, 2000)),
    ]
    updates = []
    for key, limit in limits:
        updates.append({"Update": {
            "TableName": table, "Key": {"pk": {"S": key}},
            "UpdateExpression": "SET expires_at = :expiry ADD #count :one",
            "ConditionExpression": "attribute_not_exists(#count) OR #count < :limit",
            "ExpressionAttributeNames": {"#count": "request_count"},
            "ExpressionAttributeValues": {":expiry": {"N": str(expiry)}, ":one": {"N": "1"},
                                          ":limit": {"N": str(limit)}},
        }})
    try:
        client = boto3.client("dynamodb") if client is None else client
        client.transact_write_items(TransactItems=updates)
    except ClientError as exc:
        reasons = exc.response.get("CancellationReasons", [])
        if exc.response.get("Error", {}).get("Code") == "TransactionCanceledException" and any(
            reason.get("Code") == "ConditionalCheckFailed" for reason in reasons
        ):
            wait = 60 - now % 60 if reasons and reasons[0].get("Code") == "ConditionalCheckFailed" else 86400 - now % 86400
            raise RequestError("Usage limit reached. Please try again later.", 429, wait) from None
        raise RequestError("Usage controls unavailable", 503) from None
    except BotoCoreError:
        raise RequestError("Usage controls unavailable", 503) from None
