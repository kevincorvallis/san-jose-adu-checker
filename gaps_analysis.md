# San Jose ADU Checklist - Gaps Analysis

## Overview

This analysis summarizes data availability for automating the 17-item San Jose ADU Universal Checklist. We categorize each item into:

- **Fully Automatable**: Public API available, no manual intervention needed
- **Partial Automation**: Data exists but requires scraping, paid API, or post-processing
- **Manual Required**: No public data source available

---

## Summary Matrix

| # | Checklist Item | Status | Effort | Cost |
|---|----------------|--------|--------|------|
| 1 | In San Jose? | Fully Automatable | Low | Free |
| 2 | Main home permitted? | Partial (scraping) | High | Free |
| 3 | Code enforcement case? | Manual Required | N/A | N/A |
| 4 | Flood zone? | Fully Automatable | Low | Free |
| 5 | Geohazard/landslide? | Fully Automatable | Low | Free |
| 6 | Historic property? | Fully Automatable | Low | Free |
| 7 | WUI zone? | Fully Automatable | Low | Free |
| 8 | Easements? | Manual Required | N/A | $200-500 |
| 9 | Demolished pool? | Partial (scraping) | High | Free |
| 10 | Lot dimensions? | Partial (paid API) | Medium | $0.10-0.50/query |
| 11 | Building footprints? | Fully Automatable | Medium | Free |
| 12 | Zoning/setbacks? | Fully Automatable | Low | Free |
| 13 | Fire hydrants? | Fully Automatable | Low | Free |
| 14 | Curb distance calc? | Fully Automatable | Medium | Free |
| 15 | Hydrant distance calc? | Fully Automatable | Medium | Free |
| 16 | Tree canopy? | Partial (raster) | High | Free |
| 17 | School district? | Fully Automatable | Low | Free |

---

## Fully Automatable Items (11 of 17 = 65%)

These items can be checked via free public APIs with no scraping:

### 1. Is Property in San Jose?
- **Source**: San Jose GIS City Boundary Layer
- **Confidence**: HIGH
- **Notes**: Query point against city limits polygon

### 4. Flood Zone Designation
- **Source**: FEMA NFHL REST API
- **Confidence**: HIGH
- **Notes**: Layer 28 (S_FLD_HAZ_AR), returns zone code directly

### 5. Geohazard / Landslide Zone
- **Source**: California Geological Survey REST APIs
- **Confidence**: HIGH
- **Notes**: Separate layers for faults, liquefaction, landslides

### 6. Historic Property
- **Source**: San Jose Historic Resources Inventory
- **Confidence**: HIGH
- **Notes**: Returns landmark ID and property details

### 7. Wildland-Urban Interface Zone
- **Source**: CAL FIRE FHSZ REST API
- **Confidence**: HIGH
- **Notes**: Use LRA layer for San Jose (Local Responsibility Area)

### 11. Building Footprints
- **Source**: Microsoft Building Footprints + OpenStreetMap
- **Confidence**: MEDIUM-HIGH
- **Notes**: Microsoft data is comprehensive but requires bulk download

### 12. Zoning / Setback Requirements
- **Source**: San Jose Land Use Zoning Layer
- **Confidence**: HIGH
- **Notes**: Returns zoning code; setbacks from Municipal Code lookup table

### 13. Fire Hydrant Locations
- **Source**: OpenStreetMap Overpass API
- **Confidence**: MEDIUM
- **Notes**: Crowdsourced data may be incomplete; verify with city

### 14 & 15. Fire Distance Calculations
- **Source**: Calculated from geometry data
- **Confidence**: HIGH (depends on input data quality)
- **Notes**: Pure geometric calculations using Shapely

### 17. School District
- **Source**: CA Dept of Education ArcGIS Service
- **Confidence**: HIGH
- **Notes**: Returns district names for impact fee lookup

---

## Partial Automation Items (3 of 17 = 18%)

These items have data available but require additional effort:

### 2. Is Main Home Permitted?

**Challenge**: SJPermits.org is an Angular SPA with no public API

**Solutions (Ranked by Preference)**:

1. **Selenium/Playwright Scraper** (Recommended)
   - Effort: 2-3 days development
   - Maintenance: Medium (UI changes break scraper)
   - Cost: Free
   ```python
   from playwright.sync_api import sync_playwright
   # Navigate to permits.sanjoseca.gov/search/
   # Fill address, click search, parse results
   ```

2. **Accela API** (If Available)
   - Many cities using Accela have Citizen Access API
   - Requires: Contact San Jose Planning for API access
   - Cost: Likely free for public data

3. **ATTOM Data API** (Paid)
   - Includes permit history for many jurisdictions
   - Cost: ~$0.50-1.00 per property
   - Reliability: HIGH

### 9. Demolished Pool (Nonbuildable Area)

**Challenge**: Same as #2 - requires SJPermits scraping

**Solutions**:
- Same scraping approach as #2
- Search permit history for keywords: "pool", "demolition", "fill"
- May require NLP to classify permit descriptions

### 10. Lot Dimensions / Parcel Geometry

**Challenge**: Santa Clara County GIS layers need specific identification

**Solutions (Ranked)**:

1. **Regrid API** (Recommended)
   - URL: regrid.com/api
   - Returns: Complete parcel GeoJSON with attributes
   - Cost: ~$0.10-0.50 per parcel
   - Reliability: HIGH

2. **Santa Clara County GIS Hub**
   - URL: webgis.sccgov.org
   - Requires: Identify correct layer ID for parcels
   - Cost: Free
   - Reliability: MEDIUM

3. **OpenStreetMap**
   - Parcel data often incomplete
   - Not recommended as primary source

### 16. Tree Canopy / Ordinance Trees

**Challenge**: Data is raster format; individual trees not identified

**Solutions**:

1. **Raster Processing** (Canopy Coverage Only)
   - Download TIF from San Jose Open Data
   - Use rasterio to extract values at parcel location
   - Returns: % canopy coverage (not individual trees)

2. **Satellite Imagery ML** (Individual Trees)
   - Services: Nearmap, EagleView, or custom ML model
   - Cost: $500-5000/month depending on coverage
   - Returns: Tree locations and canopy polygons

3. **LiDAR Analysis** (Most Accurate)
   - Source: USGS 3DEP or county LiDAR
   - Returns: Tree heights and locations
   - Effort: HIGH (specialized processing)

**Note**: Ordinance-size trees (>38" circumference) ultimately require field verification.

---

## Manual Required Items (3 of 17 = 18%)

These items have no public data source and require human verification:

### 3. Active Code Enforcement Case

**Why Not Available**:
- Code enforcement case status is not public record in California
- San Jose uses Accela internally but doesn't expose case data
- Privacy concerns for property owners with violations

**Workaround**:
- User self-attestation ("I confirm no active code cases")
- Link to San Jose Code Enforcement to let user verify
- 311 complaint data may show *complaints* but not *enforcement status*

### 8. Easements on Property

**Why Not Available**:
- Recorded easements require title search
- County Recorder has documents but no searchable database
- Utility easements held by individual companies

**Workaround Options**:
- Link to title company for $200-500 title report
- Parse Assessor Parcel Map for visible easements (partial data)
- User upload of existing title report

**Partial Automation**:
```python
# Assessor Parcel Maps sometimes show easements
# Could OCR/parse parcel map PDFs
# Very high effort, low reliability
```

---

## Recommended Architecture

Based on this analysis, here's the recommended data pipeline:

```
┌─────────────────┐
│   User Input    │
│   (Address)     │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│   Geocoder      │ ◄── Nominatim (free) or Google ($)
│ (lat/lon + APN) │
└────────┬────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────┐
│                   PARALLEL API CALLS                     │
├─────────────────┬─────────────────┬─────────────────────┤
│  San Jose GIS   │   FEMA NFHL     │   CAL FIRE FHSZ     │
│  - City limits  │   - Flood zone  │   - WUI zone        │
│  - Zoning       │                 │                      │
│  - Historic     │                 │                      │
├─────────────────┼─────────────────┼─────────────────────┤
│  CGS Hazards    │  CA Education   │   OpenStreetMap     │
│  - Faults       │  - School dist  │   - Hydrants        │
│  - Landslides   │                 │   - Buildings       │
└─────────────────┴─────────────────┴─────────────────────┘
         │
         ▼
┌─────────────────┐
│  Regrid API ($) │ ◄── For accurate parcel geometry
│  - Parcel geom  │
│  - Lot size     │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  SJPermits      │ ◄── Selenium scraper (async)
│  Scraper        │
│  - Permits      │
│  - Pool demos   │
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Geometry Calcs │ ◄── Shapely + GeoPandas
│  - Fire dists   │
│  - ADU placement│
└────────┬────────┘
         │
         ▼
┌─────────────────────────────────────────────────────────┐
│                    MANUAL INPUTS                         │
│  - Code enforcement status (user attestation)            │
│  - Easements (user uploads title report OR attestation)  │
│  - Tree survey (user uploads arborist report)            │
└─────────────────────────────────────────────────────────┘
         │
         ▼
┌─────────────────┐
│   ADU Report    │
│   (JSON/PDF)    │
└─────────────────┘
```

---

## Cost Estimate for Production System

### Free Tier (MVP)
| Component | Monthly Cost |
|-----------|-------------|
| San Jose GIS | $0 |
| FEMA NFHL | $0 |
| CAL FIRE | $0 |
| CGS | $0 |
| OpenStreetMap | $0 |
| CA Education | $0 |
| Nominatim Geocoding | $0 |
| **Total** | **$0** |

**Limitations**: No parcel geometry, no permit history, manual verification steps

### Basic Production ($200-500/month)
| Component | Monthly Cost |
|-----------|-------------|
| Regrid API (1000 lookups) | $100-300 |
| Google Geocoding (5000) | $25 |
| Playwright Cloud (scraping) | $50-100 |
| **Total** | **$175-425** |

**Covers**: Accurate parcel data, permit scraping, reliable geocoding

### Full Automation ($1000-2000/month)
| Component | Monthly Cost |
|-----------|-------------|
| Regrid API (5000 lookups) | $300-500 |
| ATTOM Data (permits) | $500-1000 |
| Google Geocoding | $50 |
| Nearmap (trees) | $200-500 |
| **Total** | **$1050-2050** |

**Covers**: Everything except easements and code enforcement

---

## Recommended Next Steps

### Phase 1: MVP (Week 1-2)
1. Deploy adu_checker.py with free APIs
2. Build simple web UI for address input
3. Return partial report with manual verification links

### Phase 2: Permit Scraping (Week 3-4)
1. Build Playwright scraper for SJPermits
2. Handle session management and rate limiting
3. Extract permit history and pool demolitions

### Phase 3: Paid Integrations (Week 5-6)
1. Integrate Regrid API for parcel geometry
2. Add Google Geocoding for reliability
3. Implement caching layer (Redis)

### Phase 4: Advanced Features (Week 7-8)
1. ADU placement optimization (geometry)
2. Site plan generation (basic)
3. Fire distance calculations with real ADU footprint

### Future Considerations
1. Contact San Jose for official data partnerships
2. Explore ATTOM for permit history (replaces scraping)
3. Add LiDAR processing for tree detection
4. OCR for parsing title reports / easements

---

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| SJPermits UI changes | HIGH | HIGH | Monitor for changes, have fallback |
| API rate limits | MEDIUM | MEDIUM | Caching, request queuing |
| Data staleness | LOW | MEDIUM | Document update frequencies |
| Geocoding errors | LOW | HIGH | Address validation, user confirmation |
| Incorrect automation | MEDIUM | HIGH | "Verify manually" disclaimers |

---

## Conclusion

**65% of the ADU checklist can be fully automated** using free public APIs. The remaining items fall into:

- **18% Partial** - Requires scraping (permits) or paid APIs (parcels)
- **18% Manual** - No public data (code enforcement, easements)

The biggest gaps are:
1. **Permit history** - Solvable with scraping or ATTOM API
2. **Parcel geometry** - Solvable with Regrid API ($)
3. **Code enforcement** - No solution; requires user attestation
4. **Easements** - No solution; requires title report

**Recommendation**: Build MVP with free APIs, then add Regrid + permit scraping for a ~$300/month system that automates 80%+ of the checklist.

---

*Analysis completed December 2024*
*Based on prototype testing against: 1650 Blossom Hill Rd, San Jose, CA 95124*
