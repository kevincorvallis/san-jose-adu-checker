# San Jose ADU Checker

A web application to verify ADU (Accessory Dwelling Unit) permit requirements for San Jose residential properties.

**Architecture:**
- **Frontend**: Next.js on Vercel
- **Backend**: AWS Lambda + API Gateway

## Quick Start

### Prerequisites

1. **AWS CLI** - [Install guide](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)
   ```bash
   brew install awscli
   aws configure  # Enter your credentials
   ```

2. **AWS SAM CLI** - [Install guide](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)
   ```bash
   brew install aws-sam-cli
   ```

3. **Vercel CLI**
   ```bash
   npm i -g vercel
   vercel login
   ```

4. **Node.js 18+**
   ```bash
   brew install node
   ```

### Deploy Everything

```bash
./deploy.sh
```

This will:
1. Deploy the Lambda function and API Gateway to AWS
2. Deploy the Next.js frontend to Vercel
3. Connect them together

### Deploy Separately

**AWS Backend only:**
```bash
./deploy-aws.sh
```

**Vercel Frontend only:**
```bash
API_URL=https://your-api-id.execute-api.us-west-2.amazonaws.com/prod ./deploy-vercel.sh --prod
```

## Project Structure

```
san_jose_adu_checker/
├── web/                    # Next.js frontend (Vercel)
│   ├── app/
│   │   ├── page.tsx       # Main UI component
│   │   ├── layout.tsx     # App layout
│   │   └── globals.css    # Styles
│   ├── package.json
│   └── vercel.json
├── aws/                    # AWS Lambda backend
│   ├── lambda/
│   │   ├── handler.py     # Lambda function
│   │   └── requirements.txt
│   └── template.yaml      # SAM/CloudFormation template
├── adu_checker.py          # Standalone CLI prototype
├── deploy.sh              # Full deployment script
├── deploy-aws.sh          # AWS-only deployment
├── deploy-vercel.sh       # Vercel-only deployment
└── README.md
```

## Local Development

### Run Frontend Locally

```bash
cd web
npm install
npm run dev
```

Then open http://localhost:3000

### Test Lambda Locally

```bash
cd aws/lambda
pip install -r requirements.txt
python handler.py
```

### Test Lambda with SAM

```bash
cd aws
sam build
sam local invoke ADUCheckerFunction -e events/test.json
```

## API Reference

### POST /api/check

Check ADU requirements for an address.

**Request:**
```json
{
  "address": "1650 Blossom Hill Rd, San Jose, CA 95124"
}
```

**Response:**
```json
{
  "address": "1650 Blossom Hill Rd, San Jose, CA 95124",
  "geocoded_coords": [37.236, -121.906],
  "timestamp": "2024-12-20T18:00:00Z",
  "checks": {
    "flood_zone": {
      "item_name": "Flood zone (A, AE, AH, AO)?",
      "success": true,
      "data": {
        "flood_zone": "X",
        "in_special_flood_hazard_area": false
      },
      "source_type": "api"
    },
    ...
  }
}
```

## Checklist Items

The API checks 16 items across 5 categories:

| Category | Items |
|----------|-------|
| Property Qualification | In San Jose?, Permits, Code Enforcement |
| Property Designations | Flood Zone, Geohazard, Historic, WUI, Easements, Pool Demo |
| Parcel Geometry | Lot Dimensions, Building Footprints, Zoning |
| Fire Safety | Hydrants, Distance Calculations |
| Other | Tree Canopy, School District |

## Data Sources

- **San Jose GIS**: City limits, zoning, historic resources
- **FEMA NFHL**: Flood zones
- **California CGS**: Earthquake/landslide hazards
- **CAL FIRE**: Fire hazard severity zones
- **OpenStreetMap**: Building footprints, fire hydrants
- **CA Dept of Education**: School district boundaries

See `data_source_report.md` for detailed API documentation.

## Environment Variables

### Vercel (Frontend)
| Variable | Description |
|----------|-------------|
| `NEXT_PUBLIC_API_URL` | AWS API Gateway endpoint URL |

### AWS (Backend)
No environment variables required. All endpoints are hardcoded.

## Cost Estimate

- **AWS Lambda**: Free tier covers 1M requests/month
- **API Gateway**: Free tier covers 1M requests/month
- **Vercel**: Free tier for hobby projects
- **Total**: $0 for low usage

## Troubleshooting

### "Could not geocode address"
- Ensure the address includes city and state
- Try a more specific address format

### AWS deployment fails
```bash
aws sts get-caller-identity  # Check credentials
sam validate                  # Validate template
```

### Vercel deployment fails
```bash
vercel whoami    # Check login status
cd web && npm run build  # Test build locally
```

## License

The original source code is available under the [MIT License](LICENSE).
External data and services keep their own terms.
