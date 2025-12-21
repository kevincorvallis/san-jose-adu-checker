# San Jose ADU Checklist - Data Source Validation Report

**Test Date:** December 2024
**Primary Test Address:** 1650 Blossom Hill Rd, San Jose, CA 95124
**Additional Test Addresses:** 200 E Santa Clara St, San Jose, CA 95113; 5350 Monterey Rd, San Jose, CA 95111

---

## Executive Summary

| Category | Fully Automatable | Partial Data | Manual Required |
|----------|------------------|--------------|-----------------|
| Property Qualification (3 items) | 1 | 1 | 1 |
| Property Designations (6 items) | 4 | 0 | 2 |
| Parcel Geometry (3 items) | 2 | 1 | 0 |
| Fire Safety (3 items) | 3 | 0 | 0 |
| Other (2 items) | 1 | 1 | 0 |
| **TOTAL (17 items)** | **11** | **3** | **3** |

---

## PART 1: Property Qualification

### 1. Is Property in San Jose?

| Attribute | Value |
|-----------|-------|
| **Status** | AVAILABLE |
| **Data Source** | San Jose GIS - City Boundary Layer |
| **API Endpoint** | `https://geo.sanjoseca.gov/server/rest/services/PLN/PLN_Geocortex_Public_DEV/MapServer/329` |
| **Authentication** | None required |
| **Data Format** | ArcGIS REST API (JSON) |
| **Rate Limits** | Not documented, standard ArcGIS limits apply |
| **Reliability** | HIGH - Official government source |

**Sample Query:**
```
GET {endpoint}/query?geometry={"x":-121.865,"y":37.252}&geometryType=esriGeometryPoint&spatialRel=esriSpatialRelIntersects&outFields=MUNI_NAME,INSIDESANJOSE&f=json
```

**Sample Response:**
```json
{
  "features": [{
    "attributes": {
      "MUNI_NAME": "San Jose",
      "INSIDESANJOSE": "Y"
    }
  }]
}
```

**Alternative Sources:**
- San Jose Open Data City Limits (GeoJSON): `https://data.sanjoseca.gov/dataset/city-limits`
- Geocoding + boundary check via shapely

---

### 2. Is Main Home Permitted?

| Attribute | Value |
|-----------|-------|
| **Status** | REQUIRES SCRAPING |
| **Data Source** | SJPermits.org |
| **URL** | `https://permits.sanjoseca.gov/search/` |
| **Authentication** | Session-based |
| **Data Format** | HTML (Angular SPA) |
| **Rate Limits** | Unknown |
| **Reliability** | MEDIUM - Official but requires scraping |

**Technical Notes:**
- SJPermits is built on Angular framework
- No public REST API available
- Would require Selenium/Playwright for automation
- Search by: Address (building number + street only, no suffix)
- Alternative: Accela Citizen Access API (if San Jose exposes it)

**Search Instructions (Manual):**
1. Go to www.SJPermits.org
2. Click "Search Permits Property & Zoning"
3. Enter building number and street name only (no "Rd", "Ave", etc.)
4. Select property from results
5. View Permit/File section

---

### 3. Active Code Enforcement Case?

| Attribute | Value |
|-----------|-------|
| **Status** | NOT AVAILABLE |
| **Data Source** | San Jose Code Enforcement |
| **URL** | `https://www.sanjoseca.gov/your-government/departments-offices/code-enforcement` |
| **Authentication** | N/A |
| **Data Format** | N/A |
| **Rate Limits** | N/A |
| **Reliability** | N/A - No public data access |

**Technical Notes:**
- Uses Accela system internally
- No public API or data portal access found
- San Jose 311 data may contain some complaints but not enforcement status
- Would require: FOIA request or direct city contact

---

## PART 2: Property Designations

### 4. Flood Zone Designation

| Attribute | Value |
|-----------|-------|
| **Status** | AVAILABLE |
| **Data Source** | FEMA National Flood Hazard Layer (NFHL) |
| **API Endpoint** | `https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28` |
| **Authentication** | None required |
| **Data Format** | ArcGIS REST API (JSON, GeoJSON) |
| **Rate Limits** | Standard ArcGIS limits |
| **Reliability** | HIGH - Official federal source, updated monthly |

**Key Layer:** Layer 28 (S_FLD_HAZ_AR - Flood Hazard Areas)

**Sample Query:**
```
GET {endpoint}/query?geometry={"x":-121.865,"y":37.252}&geometryType=esriGeometryPoint&spatialRel=esriSpatialRelIntersects&outFields=FLD_ZONE,ZONE_SUBTY,SFHA_TF,STATIC_BFE&f=json
```

**Key Fields:**
- `FLD_ZONE`: Zone designation (A, AE, AH, AO, X, etc.)
- `SFHA_TF`: Special Flood Hazard Area (T=True, F=False)
- `STATIC_BFE`: Base Flood Elevation

**Test Result (1650 Blossom Hill Rd):**
- Flood Zone: X (minimal risk, outside SFHA)

---

### 5. Geohazard or Landslide Zone

| Attribute | Value |
|-----------|-------|
| **Status** | AVAILABLE |
| **Data Source** | California Geological Survey (CGS) |
| **API Endpoints** | |
| - Fault Zones | `https://gis.conservation.ca.gov/server/rest/services/CGS/EQ_Fault_CA_Zones/MapServer/0` |
| - Liquefaction | `https://gis.conservation.ca.gov/server/rest/services/CGS/Liquefaction_Zones/MapServer/0` |
| - Landslide | `https://gis.conservation.ca.gov/server/rest/services/CGS/Landslide_Zones/MapServer/0` |
| **Authentication** | None required |
| **Data Format** | ArcGIS REST API (JSON) |
| **Reliability** | HIGH - Official California state source |

**Alternative Sources:**
- Santa Clara County Geologic Hazard Zones (shapefiles): `https://plandev.sccgov.org/ordinances-codes/geology-and-natural-hazards/geological-maps-and-data`
- ABAG Hazard Viewer: `https://abag.ca.gov/our-work/resilience/data-research/hazard-viewer`

**EQ Zapp Application:**
- Interactive viewer: `https://www.conservation.ca.gov/cgs/geohazards/eq-zapp`

---

### 6. Historic Property

| Attribute | Value |
|-----------|-------|
| **Status** | AVAILABLE |
| **Data Source** | San Jose Historic Resources Inventory |
| **API Endpoint** | `https://geo.sanjoseca.gov/server/rest/services/PLN/PLN_LandDesignations/MapServer/7` |
| **Authentication** | None required |
| **Data Format** | ArcGIS REST API (JSON) |
| **Rate Limits** | Standard ArcGIS limits |
| **Reliability** | HIGH - Official city inventory |

**Key Fields:**
- `LANDMARKID`: City landmark ID
- `RESOLUTIONNUMBER`: Resolution establishing landmark
- `PROPERTYTYPE`: Coded values (Residential, Commercial, etc.)
- `ORIGNAME`: Original historic name
- `CURRENTNAME`: Current name

**Open Data Portal:**
- GeoJSON/Shapefile: `https://gisdata-csj.opendata.arcgis.com/datasets/CSJ::historical-resources-inventory`

---

### 7. Wildland-Urban Interface (WUI) Zone

| Attribute | Value |
|-----------|-------|
| **Status** | AVAILABLE |
| **Data Source** | CAL FIRE Fire Hazard Severity Zones |
| **API Endpoints** | |
| - SRA (State) | `https://egis.fire.ca.gov/arcgis/rest/services/FRAP/FHSZ_SRA/MapServer/0` |
| - LRA (Local) | `https://egis.fire.ca.gov/arcgis/rest/services/FRAP/FHSZ_LRA/MapServer/0` |
| **Authentication** | None required |
| **Data Format** | ArcGIS REST API (JSON) |
| **Reliability** | HIGH - Official CAL FIRE data |

**Key Fields:**
- `HAZ_CLASS`: Hazard classification (Moderate, High, Very High)
- `HAZ_CODE`: Numeric code

**Note:** San Jose is Local Responsibility Area (LRA), so query LRA layer.

**Official FHSZ Viewer:**
`https://osfm.fire.ca.gov/what-we-do/community-wildfire-preparedness-and-mitigation/fire-hazard-severity-zones/fire-hazard-severity-zones-maps-2022`

---

### 8. Easements on Property

| Attribute | Value |
|-----------|-------|
| **Status** | NOT PUBLICLY AVAILABLE |
| **Data Source** | Santa Clara County Recorder / Title Companies |
| **URL** | `https://www.sccgov.org/sites/rec/Pages/Recorded-Document-Access.aspx` |
| **Authentication** | N/A for free data |
| **Data Format** | N/A |
| **Reliability** | N/A |

**Technical Notes:**
- Full easement data requires title report ($200-500)
- Some easements visible on Assessor Parcel Maps (free view)
- Utility easements may be available from utility companies
- Would require: Paid title search or direct research at Recorder's Office

**Partial Data Source:**
- Assessor Parcel Maps may show recorded easements: `https://www.sccassessor.org/online-services/property-search/search-by-map`

---

### 9. Nonbuildable Area (Demolished Pool)

| Attribute | Value |
|-----------|-------|
| **Status** | REQUIRES SCRAPING |
| **Data Source** | SJPermits.org (permit history search) |
| **URL** | `https://permits.sanjoseca.gov/search/` |
| **Authentication** | Session-based |
| **Data Format** | HTML |
| **Reliability** | MEDIUM - Data exists but access requires scraping |

**Search Strategy:**
1. Search permit history for address
2. Look for permits containing: "pool", "demolition", "backfill", "fill"
3. Check permit dates and descriptions

---

## PART 3: Parcel Geometry

### 10. Lot Dimensions and Shape

| Attribute | Value |
|-----------|-------|
| **Status** | PARTIALLY AVAILABLE |
| **Primary Source** | Santa Clara County GIS Hub |
| **API Endpoint** | `https://webgis.sccgov.org/gis/rest/services/opendata/SCCGISHUBFeatureService/MapServer` |
| **Authentication** | None required |
| **Data Format** | ArcGIS REST API (JSON) |
| **Reliability** | MEDIUM - May require specific layer identification |

**Alternative Sources (Ranked):**

1. **San Jose GIS (Best for city parcels)**
   - Endpoint varies by layer
   - Contact: gis.info@sanjoseca.gov

2. **Regrid API (Paid - Most Complete)**
   - `https://regrid.com/api`
   - Includes: Parcel geometry, lot size, APN, owner info
   - Pricing: ~$0.10-0.50 per parcel

3. **SCC Assessor Map Tool**
   - `https://www.sccassessor.org/online-services/property-search/search-by-map`
   - Manual lookup, geometry visible but not downloadable

4. **OpenStreetMap**
   - Parcel boundaries often incomplete

**Data Available:**
- APN (Assessor Parcel Number)
- Lot size (sq ft / acres)
- Parcel polygon geometry (GeoJSON)

---

### 11. Existing Structure Footprints

| Attribute | Value |
|-----------|-------|
| **Status** | AVAILABLE |
| **Primary Source** | Microsoft Building Footprints |
| **Data URL** | `https://github.com/microsoft/USBuildingFootprints` |
| **Authentication** | None (public download) |
| **Data Format** | GeoJSON (compressed .csv.gz) |
| **Reliability** | HIGH - ML-derived, regularly updated |

**California Download:**
- File: California.geojson.zip (~2GB)
- 11M+ building footprints

**Alternative Source - OpenStreetMap:**
```
Overpass API Query:
[out:json][timeout:25];
(way["building"](around:100,{lat},{lon});
 relation["building"](around:100,{lat},{lon}););
out geom;
```

**Note:** Microsoft footprints are more complete than OSM for California.

---

### 12. Setback Requirements (via Zoning)

| Attribute | Value |
|-----------|-------|
| **Status** | AVAILABLE |
| **Data Source** | San Jose Land Use Zoning Layer |
| **API Endpoint** | `https://geo.sanjoseca.gov/server/rest/services/PLN/PLN_LandDesignations/MapServer/5` |
| **Authentication** | None required |
| **Data Format** | ArcGIS REST API (JSON) |
| **Reliability** | HIGH - Official zoning data |

**Setback Lookup (San Jose Municipal Code Table 20-60):**

| Zone | Front (ft) | Rear (ft) | Side (ft) |
|------|-----------|----------|-----------|
| R-1-1 | 30 | 25 | 10 |
| R-1-2 | 25 | 25 | 10 |
| R-1-5 | 20 | 15 | 5 |
| R-1-8 | 25 | 20 | 5 |
| R-2 | 20 | 15 | 5 |
| R-M | 15 | 15 | 5 |

**Note:** ADU setbacks have special rules - typically 4ft rear/side for detached ADU.

---

## PART 4: Fire Safety

### 13. Fire Hydrant Locations

| Attribute | Value |
|-----------|-------|
| **Status** | AVAILABLE (Partial) |
| **Primary Source** | OpenStreetMap |
| **API Endpoint** | `https://overpass-api.de/api/interpreter` |
| **Authentication** | None |
| **Data Format** | JSON |
| **Reliability** | MEDIUM - Crowdsourced, may be incomplete |

**Overpass Query:**
```
[out:json][timeout:25];
node["emergency"="fire_hydrant"](around:213,{lat},{lon});
out body;
```
(213m = 700ft radius)

**Alternative Sources:**
- San Jose Open Data Portal (check for fire hydrant dataset)
- San Jose Fire Department (contact for official data)

**Test Result (1650 Blossom Hill Rd):**
- Found X hydrants within 700ft via OSM

---

### 14. Distance: Curb to Farthest ADU Point (≤200ft)

| Attribute | Value |
|-----------|-------|
| **Status** | CALCULABLE |
| **Method** | Geometric calculation using parcel geometry |
| **Requirements** | Parcel boundary + proposed ADU footprint |
| **Reliability** | HIGH - Pure geometry |

**Implementation:**
```python
from shapely.geometry import Point, LineString
from shapely.ops import nearest_points

# Assume parcel_polygon and adu_polygon are Shapely geometries
# Street curb approximated as front property line
curb_line = parcel_polygon.boundary  # Simplified
farthest_adu_point = max(adu_polygon.exterior.coords,
                          key=lambda p: curb_line.distance(Point(p)))
distance = curb_line.distance(Point(farthest_adu_point))
```

---

### 15. Distance: Hydrant to Farthest ADU Wall (≤600ft)

| Attribute | Value |
|-----------|-------|
| **Status** | CALCULABLE |
| **Method** | Geometric calculation combining hydrant locations + ADU footprint |
| **Requirements** | Hydrant coordinates + ADU footprint |
| **Reliability** | MEDIUM - Depends on hydrant data completeness |

**Implementation:**
```python
def check_hydrant_distance(adu_polygon, hydrant_points, max_distance_ft=600):
    max_distance_m = max_distance_ft * 0.3048
    for point in adu_polygon.exterior.coords:
        min_hydrant_dist = min(
            Point(point).distance(h) for h in hydrant_points
        )
        if min_hydrant_dist > max_distance_m:
            return False, min_hydrant_dist
    return True, None
```

---

## PART 5: Other

### 16. Tree Canopy / Ordinance-Size Trees

| Attribute | Value |
|-----------|-------|
| **Status** | PARTIALLY AVAILABLE |
| **Data Source** | San Jose Tree Canopy Classification |
| **URL** | `https://data.sanjoseca.gov/dataset/tree-canopy-and-land-use-classification` |
| **Authentication** | None |
| **Data Format** | Raster (TIF) |
| **Reliability** | MEDIUM - Canopy coverage, not individual trees |

**Data Description:**
- Tree canopy coverage classification from aerial imagery
- Raster format requires GIS processing
- Does not identify individual ordinance-size trees (>38" circumference)

**Limitations:**
- Individual tree survey requires field visit
- San Jose Heritage Tree Map may have some designated trees

**For Individual Trees:**
- Satellite imagery analysis (Google Earth, NAIP)
- LiDAR data if available
- Professional arborist survey

---

### 17. School District for Impact Fees

| Attribute | Value |
|-----------|-------|
| **Status** | AVAILABLE |
| **Data Source** | California Dept of Education |
| **API Endpoint** | `https://services1.arcgis.com/8wLbKxQPoWqzflLq/arcgis/rest/services/California_School_District_Areas_2023_24/FeatureServer/0` |
| **Authentication** | None required |
| **Data Format** | ArcGIS REST API (JSON) |
| **Reliability** | HIGH - Official state data |

**Key Fields:**
- `DistrictName`: Name of school district
- `DistrictCode`: CDE district code
- `DistrictType`: Elementary, High School, Unified

**Alternative Sources:**
- California Open Data: `https://data.ca.gov/dataset/california-school-district-areas-2023-24`
- Download formats: GeoJSON, Shapefile, KML

**Test Result (1650 Blossom Hill Rd):**
- Unified: San Jose Unified School District
- Elementary: (overlapping district)
- High School: (overlapping district)

---

## API Rate Limits and Usage Notes

### ArcGIS Services (San Jose, FEMA, CAL FIRE, CGS)
- Generally allow 1000 features per query
- No strict rate limits for occasional queries
- Recommend 0.5-1 second delay between requests
- Use `resultOffset` for pagination

### OpenStreetMap Overpass API
- Heavy usage policy: max 10,000 requests/day for single IP
- Recommend caching results
- Use `[timeout:25]` in queries

### Geocoding (Nominatim)
- Max 1 request/second
- Requires user agent identification
- Consider paid alternatives for production: Google, Mapbox, HERE

---

## Recommended Paid APIs for Production

### 1. Regrid (Parcels + Property Data)
- **URL:** https://regrid.com/api
- **Covers:** Parcel geometry, lot size, APN, owner, zoning
- **Pricing:** Starting ~$500/month
- **Recommended for:** Items 10, 12

### 2. ATTOM Data (Property + Permits)
- **URL:** https://www.attomdata.com/
- **Covers:** Property details, permit history, sales
- **Pricing:** Enterprise pricing
- **Recommended for:** Items 2, 9

### 3. LightBox (Flood + Hazards)
- **URL:** https://lightboxre.com/
- **Covers:** FEMA flood data, hazard zones
- **Pricing:** Per-query pricing
- **Recommended for:** Items 4, 5

### 4. Google Maps Platform
- **URL:** https://developers.google.com/maps
- **Covers:** Geocoding, building detection, street view
- **Pricing:** Pay-per-use
- **Recommended for:** Geocoding, building footprints

---

## Data Refresh Frequencies

| Data Type | Update Frequency | Source |
|-----------|-----------------|--------|
| City Limits | Weekly (Mondays) | San Jose Open Data |
| FEMA Flood Zones | Monthly | FEMA NFHL |
| Historic Resources | Weekly (Mondays) | San Jose GIS |
| Fire Hazard Zones | Annually | CAL FIRE |
| Zoning | As amended | San Jose Planning |
| School Districts | Annually | CA Dept of Education |
| Building Footprints | Quarterly | Microsoft |
| Permits | Real-time | SJPermits |

---

## Contact Information for Data Access

| Agency | Purpose | Contact |
|--------|---------|---------|
| San Jose GIS | City boundary, zoning, historic | gis.info@sanjoseca.gov |
| San Jose Planning | Permits, ADU requirements | planning@sanjoseca.gov |
| SCC Assessor | Parcels, property info | assessor@asr.sccgov.org |
| SCC Recorder | Easements, title | recorder@rec.sccgov.org |
| San Jose Fire | Hydrant locations | sjfd@sanjoseca.gov |
| CAL FIRE | WUI zones, fire hazards | firemap@fire.ca.gov |

---

*Report generated by ADU Checker Prototype v1.0*
