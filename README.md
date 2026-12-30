# San Jose ADU checker

Type in a San Jose address and see whether you could add a backyard unit (an ADU).

The city's checklist asks about flood zones, fire risk, zoning, lot size and more, and each answer lives on a different website. This looks them up for you in one go.

[Try it](https://web-ivory-two.vercel.app)

It's a first look, not a permit decision. Check with the city before you plan anything.

## What it checks

| Topic | Checks |
| --- | --- |
| The property | Inside San Jose, permits, code enforcement |
| Special areas | Flood zone, landslide and earthquake zones, historic status, wildfire zone, easements, pool removal |
| The lot | Size, building footprints, zoning |
| Fire safety | Nearby hydrants and distances |
| Other | Tree cover, school district |

Some items still need a person to look them up. [See which ones, and why](gaps_analysis.md).

The data comes from the City of San Jose, FEMA, the California Geological Survey, CAL FIRE, OpenStreetMap and the California Department of Education. [See the source for each check](data_source_report.md).

## Run it on your computer

You need Node.js 18 or later, and an API to point it at. [Deploy your own](docs/deploy.md) first.

```bash
cd web
npm install
NEXT_PUBLIC_API_URL=https://your-api-url npm run dev
```

Then open http://localhost:3000.

To test the backend without looking up a real property:

```bash
python3.12 -m venv .venv
.venv/bin/python -m pip install --require-hashes -r aws/lambda/requirements.txt
.venv/bin/python -m unittest discover -s aws/lambda -p 'test*.py' -v
```

## API

Send an address to `POST /api/check`.

Request:
```json
{
  "address": "1650 Blossom Hill Rd, San Jose, CA 95124"
}
```

Response:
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

Each person can make 3 requests a minute and 20 a day. After that, the API returns 429.

## Files

- `web/`: the Next.js site
- `aws/`: the Lambda function and its template
- `adu_checker.py`: the first version, which runs from the command line

[MIT license](LICENSE)
