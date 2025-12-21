#!/bin/bash
# Deploy Next.js frontend to Vercel
# Prerequisites: vercel-cli installed and logged in

set -e

API_URL="${API_URL:-}"

echo "=== San Jose ADU Checker - Vercel Deployment ==="
echo ""

cd "$(dirname "$0")/web"

# Check for Vercel CLI
if ! command -v vercel &> /dev/null; then
    echo "ERROR: Vercel CLI not found."
    echo "Install with: npm i -g vercel"
    exit 1
fi

# Check if logged in
if ! vercel whoami &> /dev/null; then
    echo "Not logged in to Vercel. Running vercel login..."
    vercel login
fi

VERCEL_USER=$(vercel whoami)
echo "Logged in as: $VERCEL_USER"
echo ""

# Install dependencies
echo "Installing dependencies..."
npm install

# Build locally first to catch errors
echo ""
echo "Building Next.js app..."
npm run build

# Deploy to Vercel
echo ""
echo "Deploying to Vercel..."

if [ -n "$API_URL" ]; then
    echo "Setting API_URL environment variable: $API_URL"
    vercel env add NEXT_PUBLIC_API_URL production <<< "$API_URL" 2>/dev/null || true
fi

# Deploy
if [ "$1" == "--prod" ]; then
    echo "Deploying to production..."
    DEPLOY_URL=$(vercel --prod --yes)
else
    echo "Deploying preview..."
    echo "Use --prod flag for production deployment"
    DEPLOY_URL=$(vercel --yes)
fi

echo ""
echo "=== Deployment Complete ==="
echo ""
echo "Deployed to: $DEPLOY_URL"
echo ""

if [ -z "$API_URL" ]; then
    echo "WARNING: API_URL not set. The app won't work without a backend."
    echo ""
    echo "To connect to your AWS backend:"
    echo "  1. Deploy AWS first: ./deploy-aws.sh"
    echo "  2. Copy the API endpoint"
    echo "  3. Run: vercel env add NEXT_PUBLIC_API_URL"
    echo "  4. Redeploy: vercel --prod"
fi
