#!/bin/bash
# Full deployment script: AWS backend + Vercel frontend
# Prerequisites: aws-cli, sam-cli, vercel-cli, npm

set -e

echo "=============================================="
echo "  San Jose ADU Checker - Full Deployment"
echo "=============================================="
echo ""

# Configuration
STACK_NAME="${STACK_NAME:-adu-checker}"
STAGE="${STAGE:-prod}"
REGION="${AWS_REGION:-us-west-2}"

# Step 1: Deploy AWS Backend
echo "Step 1: Deploying AWS Backend..."
echo "----------------------------------------------"
./deploy-aws.sh "$@"

# A plan does not change the backend or publish the frontend.
case " $* " in
    *" --execute "*) ;;
    *) echo "Review the AWS plan, then rerun with --execute."; exit 0 ;;
esac

# Get API URL from CloudFormation
API_URL=$(aws cloudformation describe-stacks \
    --stack-name "$STACK_NAME" \
    --region "$REGION" \
    --query 'Stacks[0].Outputs[?OutputKey==`ApiEndpoint`].OutputValue' \
    --output text)

if [ -z "$API_URL" ]; then
    echo "ERROR: Could not get API URL from CloudFormation"
    exit 1
fi

echo ""
echo "AWS API deployed: $API_URL"
echo ""

# Step 2: Deploy Vercel Frontend
echo "Step 2: Deploying Vercel Frontend..."
echo "----------------------------------------------"
API_URL="$API_URL" ./deploy-vercel.sh --prod

echo ""
echo "=============================================="
echo "  Deployment Complete!"
echo "=============================================="
echo ""
echo "Backend API: $API_URL"
echo ""
echo "Test the API:"
echo "  curl -X POST $API_URL/api/check \\"
echo "    -H 'Content-Type: application/json' \\"
echo "    -d '{\"address\": \"1650 Blossom Hill Rd, San Jose, CA 95124\"}'"
