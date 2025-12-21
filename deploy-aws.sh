#!/bin/bash
# Deploy AWS Lambda + API Gateway using AWS SAM CLI
# Prerequisites: aws-cli, sam-cli configured with credentials

set -e

STACK_NAME="${STACK_NAME:-adu-checker}"
STAGE="${STAGE:-prod}"
REGION="${AWS_REGION:-us-west-2}"
S3_BUCKET="${S3_BUCKET:-}"

echo "=== San Jose ADU Checker - AWS Deployment ==="
echo "Stack: $STACK_NAME"
echo "Stage: $STAGE"
echo "Region: $REGION"
echo ""

cd "$(dirname "$0")/aws"

# Check for SAM CLI
if ! command -v sam &> /dev/null; then
    echo "ERROR: AWS SAM CLI not found."
    echo "Install with: brew install aws-sam-cli"
    echo "Or: pip install aws-sam-cli"
    exit 1
fi

# Check for AWS CLI
if ! command -v aws &> /dev/null; then
    echo "ERROR: AWS CLI not found."
    echo "Install with: brew install awscli"
    exit 1
fi

# Check AWS credentials
echo "Checking AWS credentials..."
if ! aws sts get-caller-identity &> /dev/null; then
    echo "ERROR: AWS credentials not configured."
    echo "Run: aws configure"
    exit 1
fi

ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
echo "AWS Account: $ACCOUNT_ID"
echo ""

# Create S3 bucket for SAM artifacts if not specified
if [ -z "$S3_BUCKET" ]; then
    S3_BUCKET="sam-artifacts-${ACCOUNT_ID}-${REGION}"
    echo "Creating S3 bucket for SAM artifacts: $S3_BUCKET"
    aws s3 mb "s3://${S3_BUCKET}" --region "$REGION" 2>/dev/null || true
fi

# Install Lambda dependencies
echo ""
echo "Installing Lambda dependencies..."
cd lambda
pip install -r requirements.txt -t . --quiet
cd ..

# Build with SAM
echo ""
echo "Building SAM application..."
sam build --template-file template.yaml

# Deploy with SAM
echo ""
echo "Deploying to AWS..."
sam deploy \
    --stack-name "$STACK_NAME" \
    --s3-bucket "$S3_BUCKET" \
    --region "$REGION" \
    --capabilities CAPABILITY_IAM \
    --parameter-overrides Stage="$STAGE" \
    --no-confirm-changeset \
    --no-fail-on-empty-changeset

# Get outputs
echo ""
echo "=== Deployment Complete ==="
API_URL=$(aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" \
    --region "$REGION" \
    --query 'Stacks[0].Outputs[?OutputKey==`ApiEndpoint`].OutputValue' \
    --output text)

echo ""
echo "API Endpoint: $API_URL"
echo ""
echo "Test with:"
echo "  curl -X POST $API_URL/api/check \\"
echo "    -H 'Content-Type: application/json' \\"
echo "    -d '{\"address\": \"1650 Blossom Hill Rd, San Jose, CA 95124\"}'"
echo ""
echo "Set this in Vercel:"
echo "  NEXT_PUBLIC_API_URL=$API_URL"
