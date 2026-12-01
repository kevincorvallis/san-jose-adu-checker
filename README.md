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

2. **Python 3.12** with a virtual environment and the locked backend dependencies.
   ```bash
   python3.12 -m venv .venv
   .venv/bin/python -m pip install --require-hashes -r aws/lambda/requirements.txt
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
PYTHON_BIN=.venv/bin/python ./deploy.sh \
  --expected-account ACCOUNT_ID \
  --artifact-bucket PRIVATE_ARTIFACT_BUCKET \
  --work-dir ../work/adu-release --execute
```

This will:
1. Deploy the Lambda function and API Gateway to AWS
2. Deploy the Next.js frontend to Vercel
3. Connect them together

### Deploy Separately

**AWS Backend only:**
```bash
PYTHON_BIN=.venv/bin/python ./deploy-aws.sh \
  --expected-account ACCOUNT_ID \
  --artifact-bucket PRIVATE_ARTIFACT_BUCKET \
  --work-dir ../work/adu-release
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

Run the request and quota tests without any property lookup.

```bash
.venv/bin/python -m unittest discover -s aws/lambda -p 'test*.py' -v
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
- **CAL FIRE**: Fire zones by severity
- **OpenStreetMap**: Building footprints, fire hydrants
- **CA Dept of Education**: School district boundaries

See `data_source_report.md` for detailed API documentation.

## Environment Variables

### Vercel (Frontend)
| Variable | Description |
|----------|-------------|
| `NEXT_PUBLIC_API_URL` | AWS API Gateway endpoint URL |

### AWS (Backend)
The stack keeps the building footprint bucket and adds a private usage counter table.
It sets a secret salt for daily client hashes; the salt never reaches the browser.

Valid requests consume three limits before any property lookup.
Each client can make 3 requests per minute and 20 per day.
The service accepts up to 200 requests per day. IPv6 clients share a /64 limit.
The API returns 429 when requests reach a limit. It returns 503 if the counter store fails.
Malformed requests return 400 or 413 before any lookup.

### Deploy an existing AWS stack

Use Python 3.12 and a virtual environment with pip and the locked Lambda dependencies.
For AWS CLI login profiles, install `boto3[crt]==1.44.15` in that environment.
The script checks the expected account, saves a code backup, and builds hashed Linux wheels.
It uploads the archive to a private encrypted S3 key that contains its hash.
It then creates a change set. It rejects replacements and unrelated resource changes.

```bash
PYTHON_BIN=.venv/bin/python ./deploy-aws.sh \
  --expected-account ACCOUNT_ID \
  --artifact-bucket PRIVATE_ARTIFACT_BUCKET \
  --work-dir ../work/adu-release
```

Review `change-set.json` in the work directory. Add `--execute` to apply the same source.
The script keeps the stage and existing salt. It stops if production changes during preparation.
Use an empty JSON body to check for 400 before any real property lookup.
The script updates existing stacks only; it does not create a new stack.

## Cost Estimate

- **AWS Lambda**: Free tier covers 1M requests/month
- **API Gateway**: Free tier covers 1M requests/month
- **Vercel**: Free tier for hobby projects
- **DynamoDB**: Usage counters use on-demand billing and expire after two days
- Charges depend on request volume and the account's free tier.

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
