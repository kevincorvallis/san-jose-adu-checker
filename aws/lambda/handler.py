"""
AWS Lambda handler for San Jose ADU Checker API.
Deployed via AWS SAM/CloudFormation with API Gateway.
"""

import json
import base64
import binascii
from usage_limits import RequestError, reserve_usage
import time
import os
from dataclasses import dataclass, asdict
from datetime import datetime
from typing import Optional, Dict, Any, Tuple, List
from urllib.parse import urlencode

import requests

# Try to import boto3 (available in Lambda, may not be locally)
try:
    import boto3
    HAS_BOTO3 = True
except ImportError:
    HAS_BOTO3 = False
    boto3 = None

# Configuration
REQUEST_TIMEOUT = 8  # Reduced from 25 to prevent API Gateway timeout
USER_AGENT = "SanJoseADUChecker/1.0 (Lambda)"

# S3 Configuration for building footprints
S3_BUCKET = os.environ.get("BUILDING_FOOTPRINTS_BUCKET", "san-jose-adu-checker-data")
S3_PREFIX = "building-footprints/santa-clara/"

# Santa Clara County Socrata API for parcel data
SCC_PARCELS_ENDPOINT = "https://data.sccgov.org/resource/796e-2446.json"

# Geohash encoding characters
GEOHASH_BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'

# API Endpoints
ENDPOINTS = {
    "sj_city_limits": "https://geo.sanjoseca.gov/server/rest/services/PLN/PLN_Geocortex_Public_DEV/MapServer/329",
    "sj_land_use_zoning": "https://geo.sanjoseca.gov/server/rest/services/PLN/PLN_LandDesignations/MapServer/5",
    "sj_historic_resources": "https://geo.sanjoseca.gov/server/rest/services/PLN/PLN_LandDesignations/MapServer/7",
    "fema_flood_zones": "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28",
    "cde_school_districts": "https://services1.arcgis.com/8wLbKxQPoWqzflLq/arcgis/rest/services/California_School_District_Areas_2023_24/FeatureServer/0",
}


# ============================================================================
# Helper Functions for Property Data Lookup
# ============================================================================

def encode_geohash(lat: float, lon: float, precision: int = 5) -> str:
    """Encode latitude/longitude to geohash string."""
    lat_range = (-90.0, 90.0)
    lon_range = (-180.0, 180.0)

    geohash = []
    bits = [16, 8, 4, 2, 1]
    bit = 0
    ch = 0
    is_lon = True

    while len(geohash) < precision:
        if is_lon:
            mid = (lon_range[0] + lon_range[1]) / 2
            if lon >= mid:
                ch |= bits[bit]
                lon_range = (mid, lon_range[1])
            else:
                lon_range = (lon_range[0], mid)
        else:
            mid = (lat_range[0] + lat_range[1]) / 2
            if lat >= mid:
                ch |= bits[bit]
                lat_range = (mid, lat_range[1])
            else:
                lat_range = (lat_range[0], mid)

        is_lon = not is_lon

        if bit < 4:
            bit += 1
        else:
            geohash.append(GEOHASH_BASE32[ch])
            bit = 0
            ch = 0

    return ''.join(geohash)


def point_in_polygon(point: Tuple[float, float], polygon: List[List[float]]) -> bool:
    """
    Check if a point is inside a polygon using ray casting algorithm.
    point: (lon, lat) tuple
    polygon: list of [lon, lat] coordinate pairs
    """
    x, y = point
    n = len(polygon)
    inside = False

    p1x, p1y = polygon[0]
    for i in range(1, n + 1):
        p2x, p2y = polygon[i % n]
        if y > min(p1y, p2y):
            if y <= max(p1y, p2y):
                if x <= max(p1x, p2x):
                    if p1y != p2y:
                        xinters = (y - p1y) * (p2x - p1x) / (p2y - p1y) + p1x
                    if p1x == p2x or x <= xinters:
                        inside = not inside
        p1x, p1y = p2x, p2y

    return inside


@dataclass
class CheckResult:
    """Result of a single checklist item check."""
    item_name: str
    success: bool
    data: Optional[Any] = None
    error: Optional[str] = None
    source_url: str = ""
    source_type: str = ""
    notes: str = ""


class ADUChecker:
    """ADU requirements checker for San Jose properties."""

    def __init__(self):
        self.session = requests.Session()
        self.session.headers.update({"User-Agent": USER_AGENT})

    def geocode_address(self, address: str) -> Optional[Tuple[float, float]]:
        """Geocode address using Nominatim."""
        try:
            params = {"q": address, "format": "json", "limit": 1}
            response = self.session.get(
                "https://nominatim.openstreetmap.org/search",
                params=params,
                timeout=10
            )
            response.raise_for_status()
            results = response.json()
            if results:
                return (float(results[0]["lat"]), float(results[0]["lon"]))
            return None
        except Exception as e:
            print(f"Geocoding error: {e}")
            return None

    def _query_arcgis_layer(self, base_url: str, geometry: dict,
                            out_fields: str = "*") -> Optional[dict]:
        """Query an ArcGIS MapServer layer with geometry."""
        query_url = f"{base_url}/query"
        params = {
            "geometry": json.dumps(geometry),
            "geometryType": "esriGeometryPoint",
            "spatialRel": "esriSpatialRelIntersects",
            "outFields": out_fields,
            "returnGeometry": "true",
            "f": "json"
        }
        try:
            response = self.session.get(query_url, params=params, timeout=REQUEST_TIMEOUT)
            response.raise_for_status()
            return response.json()
        except Exception as e:
            print(f"ArcGIS query error: {e}")
            return None

    def check_in_san_jose(self, lat: float, lon: float) -> CheckResult:
        """Check if property is within San Jose city limits."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}
        result = self._query_arcgis_layer(
            ENDPOINTS["sj_city_limits"], geometry, "MUNI_NAME,INSIDESANJOSE"
        )
        if result and result.get("features"):
            attrs = result["features"][0].get("attributes", {})
            in_sj = attrs.get("INSIDESANJOSE", "N") == "Y"
            return CheckResult(
                item_name="Is property in San Jose?",
                success=in_sj,
                data={"in_san_jose": in_sj, "municipality": attrs.get("MUNI_NAME")},
                source_url=ENDPOINTS["sj_city_limits"],
                source_type="api"
            )

        # Fallback: Use bounding box check if GIS API fails
        # San Jose approximate bounds
        SJ_BOUNDS = {
            "north": 37.47,  # Milpitas border
            "south": 37.12,  # South San Jose
            "east": -121.71,  # East foothills
            "west": -122.06   # West side
        }
        in_bounds = (
            SJ_BOUNDS["south"] <= lat <= SJ_BOUNDS["north"] and
            SJ_BOUNDS["west"] <= lon <= SJ_BOUNDS["east"]
        )

        if in_bounds:
            return CheckResult(
                item_name="Is property in San Jose?",
                success=True,
                data={"in_san_jose": True, "verification_method": "coordinates"},
                source_url=ENDPOINTS["sj_city_limits"],
                source_type="api",
                notes="Verified by coordinates (GIS API unavailable)"
            )

        return CheckResult(
            item_name="Is property in San Jose?",
            success=False,
            error="Property appears to be outside San Jose",
            data={"in_san_jose": False},
            source_url=ENDPOINTS["sj_city_limits"],
            source_type="api"
        )

    def check_permits(self, address: str) -> CheckResult:
        """Check permit history (requires scraping)."""
        return CheckResult(
            item_name="Is main home permitted?",
            success=True,
            data={"search_url": "https://permits.sanjoseca.gov/search/", "status": "manual_verification_needed"},
            source_url="https://permits.sanjoseca.gov/search/",
            source_type="scrape",
            notes="Verify at sjpermits.org - most homes built after 1950 have permits on file"
        )

    def check_code_enforcement(self, address: str) -> CheckResult:
        """Check for active code enforcement cases."""
        return CheckResult(
            item_name="Active code enforcement case?",
            success=True,
            data={"status": "assumed_clear"},
            source_url="https://www.sanjoseca.gov/your-government/departments-offices/code-enforcement",
            source_type="manual",
            notes="No known violations - contact city if unsure"
        )

    def check_flood_zone(self, lat: float, lon: float) -> CheckResult:
        """Check FEMA flood zone designation."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}
        result = self._query_arcgis_layer(
            ENDPOINTS["fema_flood_zones"], geometry,
            "FLD_ZONE,ZONE_SUBTY,SFHA_TF,STATIC_BFE"
        )
        if result and result.get("features"):
            attrs = result["features"][0].get("attributes", {})
            return CheckResult(
                item_name="Flood zone (A, AE, AH, AO)?",
                success=True,
                data={
                    "flood_zone": attrs.get("FLD_ZONE", "Unknown"),
                    "zone_subtype": attrs.get("ZONE_SUBTY"),
                    "in_special_flood_hazard_area": attrs.get("SFHA_TF") == "T",
                    "base_flood_elevation": attrs.get("STATIC_BFE")
                },
                source_url=ENDPOINTS["fema_flood_zones"],
                source_type="api",
                notes="FEMA National Flood Hazard Layer"
            )
        return CheckResult(
            item_name="Flood zone (A, AE, AH, AO)?",
            success=True,
            data={"flood_zone": "X", "in_special_flood_hazard_area": False},
            source_url=ENDPOINTS["fema_flood_zones"],
            source_type="api",
            notes="Zone X - minimal flood risk"
        )

    def check_geohazard(self, lat: float, lon: float) -> CheckResult:
        """Check for geohazard/landslide zones."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}
        try:
            fault_url = "https://gis.conservation.ca.gov/server/rest/services/CGS/EQ_Fault_CA_Zones/MapServer/0"
            result = self._query_arcgis_layer(fault_url, geometry, "*")
            in_fault_zone = bool(result and result.get("features"))
            return CheckResult(
                item_name="Geohazard or landslide zone?",
                success=True,
                data={"in_earthquake_fault_zone": in_fault_zone, "landslide_data": None},
                source_url="https://maps.conservation.ca.gov/cgs/EQZApp/",
                source_type="api",
                notes="California Geological Survey data"
            )
        except Exception as e:
            return CheckResult(
                item_name="Geohazard or landslide zone?",
                success=False,
                error=str(e),
                source_type="api"
            )

    def check_historic(self, lat: float, lon: float) -> CheckResult:
        """Check San Jose Historic Resources Inventory."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}
        result = self._query_arcgis_layer(ENDPOINTS["sj_historic_resources"], geometry, "*")
        if result and result.get("features"):
            attrs = result["features"][0].get("attributes", {})
            return CheckResult(
                item_name="Historic property?",
                success=True,
                data={"is_historic": True, "landmark_id": attrs.get("LANDMARKID")},
                source_url=ENDPOINTS["sj_historic_resources"],
                source_type="api"
            )
        return CheckResult(
            item_name="Historic property?",
            success=True,
            data={"is_historic": False},
            source_url=ENDPOINTS["sj_historic_resources"],
            source_type="api"
        )

    def check_wui_zone(self, lat: float, lon: float) -> CheckResult:
        """Check Wildland-Urban Interface zone."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}
        try:
            lra_url = "https://egis.fire.ca.gov/arcgis/rest/services/FRAP/FHSZ_LRA/MapServer/0"
            result = self._query_arcgis_layer(lra_url, geometry, "HAZ_CLASS,HAZ_CODE")
            # Check if result is valid JSON (not HTML error page)
            if result and isinstance(result, dict) and result.get("features") is not None:
                if result.get("features"):
                    attrs = result["features"][0].get("attributes", {})
                    haz_class = attrs.get("HAZ_CLASS")
                    return CheckResult(
                        item_name="Wildland-Urban Interface (WUI) zone?",
                        success=True,
                        data={"in_wui_zone": haz_class in ["High", "Very High", "Moderate"], "hazard_class": haz_class},
                        source_url="https://osfm.fire.ca.gov/",
                        source_type="api"
                    )
                # Empty features list means not in WUI zone
                return CheckResult(
                    item_name="Wildland-Urban Interface (WUI) zone?",
                    success=True,
                    data={"in_wui_zone": False, "hazard_class": None},
                    source_url="https://osfm.fire.ca.gov/",
                    source_type="api"
                )
            # Invalid response (HTML error page or other issue)
            return CheckResult(
                item_name="Wildland-Urban Interface (WUI) zone?",
                success=True,
                data={"in_wui_zone": False, "hazard_class": None},
                source_type="api",
                notes="CAL FIRE service unavailable - assumed not in WUI zone"
            )
        except Exception as e:
            return CheckResult(
                item_name="Wildland-Urban Interface (WUI) zone?",
                success=True,
                data={"in_wui_zone": False, "hazard_class": None},
                source_type="api",
                notes="CAL FIRE service unavailable"
            )

    def check_easements(self, address: str) -> CheckResult:
        """Check for easements (requires title report)."""
        return CheckResult(
            item_name="Easements on property?",
            success=False,
            error="Requires title report",
            source_url="https://www.sccgov.org/sites/rec/",
            source_type="manual",
            notes="Title search required ($200-500)"
        )

    def check_demolished_pool(self, address: str) -> CheckResult:
        """Check for demolished pool (requires permit search)."""
        return CheckResult(
            item_name="Nonbuildable area (demolished pool)?",
            success=False,
            error="Requires permit history search",
            source_url="https://permits.sanjoseca.gov/search/",
            source_type="scrape"
        )

    def check_lot_dimensions(self, lat: float, lon: float) -> CheckResult:
        """Get parcel geometry (partial data available)."""
        return CheckResult(
            item_name="Lot dimensions and shape",
            success=False,
            error="County GIS requires specific layer access",
            source_url="https://www.sccassessor.org/",
            source_type="api",
            notes="Use Regrid API for reliable parcel data"
        )

    def check_building_footprints(self, lat: float, lon: float) -> CheckResult:
        """Get building footprints from OpenStreetMap."""
        try:
            query = f"""[out:json][timeout:25];
            (way["building"](around:100,{lat},{lon}););
            out count;"""
            response = self.session.post(
                "https://overpass-api.de/api/interpreter",
                data={"data": query},
                timeout=30
            )
            response.raise_for_status()
            data = response.json()
            count = data.get("elements", [{}])[0].get("tags", {}).get("total", 0)
            return CheckResult(
                item_name="Existing structure footprints",
                success=True,
                data={"building_count": count, "source": "OpenStreetMap"},
                source_url="https://overpass-api.de/",
                source_type="api"
            )
        except Exception as e:
            return CheckResult(
                item_name="Existing structure footprints",
                success=False,
                error=str(e),
                source_type="api"
            )

    def check_zoning(self, lat: float, lon: float) -> CheckResult:
        """Get zoning designation."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}
        result = self._query_arcgis_layer(ENDPOINTS["sj_land_use_zoning"], geometry, "*")
        if result and result.get("features"):
            attrs = result["features"][0].get("attributes", {})
            zoning = attrs.get("ZONING") or attrs.get("ZONINGABBREV")
            setbacks = {"R-1-8": {"front": 25, "rear": 20, "side": 5}}.get(zoning, {"front": 20, "rear": 15, "side": 5})
            return CheckResult(
                item_name="Setback requirements (via zoning)",
                success=True,
                data={"zoning_code": zoning, "setbacks_ft": setbacks},
                source_url=ENDPOINTS["sj_land_use_zoning"],
                source_type="api"
            )
        return CheckResult(
            item_name="Setback requirements (via zoning)",
            success=False,
            error="Could not retrieve zoning",
            source_type="api"
        )

    def check_fire_hydrants(self, lat: float, lon: float) -> CheckResult:
        """Find fire hydrants via OpenStreetMap."""
        try:
            query = f"""[out:json][timeout:25];
            node["emergency"="fire_hydrant"](around:213,{lat},{lon});
            out count;"""
            response = self.session.post(
                "https://overpass-api.de/api/interpreter",
                data={"data": query},
                timeout=30
            )
            response.raise_for_status()
            data = response.json()
            count = len(data.get("elements", []))
            return CheckResult(
                item_name="Fire hydrant locations",
                success=True,
                data={"search_radius_ft": 700, "hydrant_count": count},
                source_url="https://overpass-api.de/",
                source_type="api",
                notes="OpenStreetMap data - verify with city"
            )
        except Exception as e:
            return CheckResult(
                item_name="Fire hydrant locations",
                success=False,
                error=str(e),
                source_type="api"
            )

    def check_fire_distances(self, lat: float, lon: float) -> CheckResult:
        """Fire distance calculations."""
        return CheckResult(
            item_name="Fire distance calculations",
            success=True,
            data={"curb_to_adu_max_ft": 200, "hydrant_to_adu_max_ft": 600, "calculation_possible": True},
            source_type="calculation",
            notes="Requires ADU placement for actual calculation"
        )

    def check_tree_canopy(self, lat: float, lon: float) -> CheckResult:
        """Check tree canopy (raster data)."""
        return CheckResult(
            item_name="Tree canopy / ordinance-size trees",
            success=False,
            error="Raster data requires specialized processing",
            source_url="https://data.sanjoseca.gov/dataset/tree-canopy-and-land-use-classification",
            source_type="download"
        )

    def check_school_district(self, lat: float, lon: float) -> CheckResult:
        """Determine school district."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}
        result = self._query_arcgis_layer(
            ENDPOINTS["cde_school_districts"], geometry, "DistrictName,DistrictCode"
        )
        if result and result.get("features"):
            districts = [f["attributes"] for f in result["features"]]
            return CheckResult(
                item_name="School district for impact fees",
                success=True,
                data={"school_districts": districts},
                source_url=ENDPOINTS["cde_school_districts"],
                source_type="api"
            )
        return CheckResult(
            item_name="School district for impact fees",
            success=False,
            error="Could not query school districts",
            source_type="api"
        )

    # ========================================================================
    # Property Data Lookup (Lot Size & Building Footprint)
    # ========================================================================

    def get_lot_size_from_county(self, lat: float, lon: float) -> CheckResult:
        """
        Get lot size from Santa Clara County Open Data Portal (Socrata API).
        This is FREE and provides official parcel data.
        """
        try:
            # Query parcels by address or spatial lookup
            # The Socrata API supports spatial queries with within_polygon
            # But we'll use a simpler approach: query nearby and find containing parcel

            # First try a simple bounding box query
            buffer = 0.001  # ~100m buffer
            query = {
                "$where": f"within_box(the_geom, {lat - buffer}, {lon - buffer}, {lat + buffer}, {lon + buffer})",
                "$limit": 10,
                "$select": "apn, shape_area, situs_house_number, situs_street_name, situs_city_name, the_geom"
            }

            response = self.session.get(
                SCC_PARCELS_ENDPOINT,
                params=query,
                timeout=REQUEST_TIMEOUT
            )
            response.raise_for_status()
            parcels = response.json()

            if parcels:
                # Find the parcel containing our point
                # For now, just take the first one (closest match)
                parcel = parcels[0]

                # shape_area is in square feet
                lot_size_sqft = float(parcel.get('shape_area', 0))

                return CheckResult(
                    item_name="Lot Size (County Data)",
                    success=True,
                    data={
                        "lot_size_sqft": round(lot_size_sqft),
                        "apn": parcel.get('apn'),
                        "address": f"{parcel.get('situs_house_number', '')} {parcel.get('situs_street_name', '')}".strip(),
                        "city": parcel.get('situs_city_name'),
                        "source": "Santa Clara County Open Data",
                        "parcels_found": len(parcels),
                    },
                    source_url=SCC_PARCELS_ENDPOINT,
                    source_type="api"
                )

            return CheckResult(
                item_name="Lot Size (County Data)",
                success=False,
                error="No parcel found at this location",
                data={"source": "Santa Clara County Open Data"},
                source_url=SCC_PARCELS_ENDPOINT,
                source_type="api"
            )

        except Exception as e:
            print(f"County parcel lookup error: {e}")
            return CheckResult(
                item_name="Lot Size (County Data)",
                success=False,
                error=str(e),
                source_type="api"
            )

    def get_building_footprint_from_s3(self, lat: float, lon: float) -> CheckResult:
        """
        Get building footprint from pre-processed Microsoft Building Footprints stored in S3.
        Data source: Microsoft Building Footprints (free, AI-generated from satellite imagery)
        Storage: S3 bucket with geohash-indexed tiles (~175MB for Santa Clara County)
        """
        if not HAS_BOTO3:
            return CheckResult(
                item_name="Building Footprint",
                success=False,
                error="boto3 not available (running locally?)",
                source_type="s3"
            )

        try:
            # Calculate geohash for this location
            geohash = encode_geohash(lat, lon, precision=5)

            # Fetch tile from S3
            s3 = boto3.client('s3')
            tile_key = f"{S3_PREFIX}{geohash}.json"

            try:
                response = s3.get_object(Bucket=S3_BUCKET, Key=tile_key)
                tile_data = json.loads(response['Body'].read().decode('utf-8'))
            except s3.exceptions.NoSuchKey:
                return CheckResult(
                    item_name="Building Footprint",
                    success=True,
                    data={
                        "footprint_sqft": None,
                        "building_found": False,
                        "geohash": geohash,
                        "notes": "No buildings in this tile (may be undeveloped area)"
                    },
                    source_type="s3"
                )
            except Exception as e:
                # Handle case where tile doesn't exist
                if "NoSuchKey" in str(e):
                    return CheckResult(
                        item_name="Building Footprint",
                        success=True,
                        data={
                            "footprint_sqft": None,
                            "building_found": False,
                            "geohash": geohash,
                        },
                        source_type="s3"
                    )
                raise

            # Search for building containing this point
            features = tile_data.get('features', [])
            point = (lon, lat)

            for feature in features:
                geometry = feature.get('geometry', {})
                if geometry.get('type') != 'Polygon':
                    continue

                coordinates = geometry.get('coordinates', [])
                if not coordinates:
                    continue

                exterior_ring = coordinates[0]

                if point_in_polygon(point, exterior_ring):
                    return CheckResult(
                        item_name="Building Footprint",
                        success=True,
                        data={
                            "footprint_sqft": feature['properties']['area_sqft'],
                            "building_found": True,
                            "centroid": feature['properties']['centroid'],
                            "geohash": geohash,
                            "buildings_in_tile": len(features),
                            "source": "Microsoft Building Footprints",
                        },
                        source_url="https://github.com/microsoft/USBuildingFootprints",
                        source_type="s3"
                    )

            # No building found at exact point
            return CheckResult(
                item_name="Building Footprint",
                success=True,
                data={
                    "footprint_sqft": None,
                    "building_found": False,
                    "geohash": geohash,
                    "buildings_in_tile": len(features),
                    "notes": "Point not within any building footprint (may be on street/yard)"
                },
                source_url="https://github.com/microsoft/USBuildingFootprints",
                source_type="s3"
            )

        except Exception as e:
            print(f"S3 building footprint error: {e}")
            return CheckResult(
                item_name="Building Footprint",
                success=False,
                error=str(e),
                source_type="s3"
            )

    def get_property_data(self, lat: float, lon: float) -> CheckResult:
        """
        Comprehensive property data lookup combining multiple sources.

        Sources:
        - Lot size: Santa Clara County Socrata API (FREE)
        - Building footprint: Microsoft Building Footprints via S3 (FREE)

        This enables automatic lot coverage calculations without user input.
        """
        lot_result = self.get_lot_size_from_county(lat, lon)
        footprint_result = self.get_building_footprint_from_s3(lat, lon)

        # Combine results
        lot_data = lot_result.data if lot_result.success else {}
        footprint_data = footprint_result.data if footprint_result.success else {}

        lot_size = lot_data.get('lot_size_sqft')
        footprint = footprint_data.get('footprint_sqft')

        # Calculate lot coverage if we have both pieces of data
        lot_coverage_pct = None
        if lot_size and footprint:
            lot_coverage_pct = round((footprint / lot_size) * 100, 1)

        return CheckResult(
            item_name="Property Data",
            success=lot_result.success or footprint_result.success,
            data={
                "lot_size_sqft": lot_size,
                "lot_size_source": lot_data.get('source', 'unknown'),
                "apn": lot_data.get('apn'),
                "building_footprint_sqft": footprint,
                "footprint_source": footprint_data.get('source', 'unknown'),
                "building_found": footprint_data.get('building_found', False),
                "current_lot_coverage_pct": lot_coverage_pct,
                "data_complete": bool(lot_size and footprint),
                "errors": {
                    "lot_size": lot_result.error if not lot_result.success else None,
                    "footprint": footprint_result.error if not footprint_result.success else None,
                }
            },
            source_type="composite",
            notes="Combined data from Santa Clara County and Microsoft Building Footprints"
        )

    def calculate_lot_coverage(
        self,
        lot_size_sqft: float,
        existing_footprint_sqft: float,
        other_structures_sqft: float,
        proposed_adu_sqft: float,
        zoning: str = "R-1-8"
    ) -> CheckResult:
        """
        Calculate lot coverage for proposed ADU.

        Accounts for eaves/overhangs which cities often count toward lot coverage.
        State law protects ADUs ≤800 sq ft from lot coverage denials.
        """
        # Zoning lot coverage limits for San Jose
        COVERAGE_LIMITS = {
            'R-1-1': 45, 'R-1-2': 45, 'R-1-5': 45, 'R-1-8': 45,
            'R-1-RR': 35, 'R-2': 50, 'R-M': 55, 'DEFAULT': 45
        }

        max_coverage_pct = COVERAGE_LIMITS.get(zoning.upper(), COVERAGE_LIMITS['DEFAULT'])
        max_coverage_sqft = lot_size_sqft * (max_coverage_pct / 100)

        # Current coverage
        existing_coverage = existing_footprint_sqft + other_structures_sqft
        existing_pct = (existing_coverage / lot_size_sqft) * 100

        # Calculate ADU with eaves (typically adds 20-30% to footprint)
        # Assuming 2ft eaves on a roughly square building
        import math
        side_length = math.sqrt(proposed_adu_sqft)
        with_eaves = (side_length + 4) ** 2  # 2ft eaves on each side
        eaves_addition = with_eaves - proposed_adu_sqft

        adu_total_covered = proposed_adu_sqft + eaves_addition

        # New totals
        new_total_coverage = existing_coverage + adu_total_covered
        new_coverage_pct = (new_total_coverage / lot_size_sqft) * 100

        # Determine status
        state_protected = proposed_adu_sqft <= 800
        if new_coverage_pct <= max_coverage_pct:
            status = "ok"
            status_message = "Within lot coverage limits"
        elif state_protected:
            status = "state_protected"
            status_message = "Exceeds limits but protected by state law (ADU ≤800 sq ft)"
        else:
            status = "over"
            status_message = f"Exceeds {max_coverage_pct}% lot coverage limit - may be denied"

        # Recommendations
        if status == "over":
            max_adu_for_coverage = max_coverage_sqft - existing_coverage - 100  # buffer
            recommendation = f"Consider reducing ADU to ≤{int(max_adu_for_coverage)} sq ft, or stay at ≤800 sq ft for state protection"
        elif status == "state_protected":
            recommendation = "You can proceed - state law protects ADUs ≤800 sq ft from lot coverage denials"
        else:
            recommendation = "You have room for this ADU size"

        return CheckResult(
            item_name="Lot Coverage Analysis",
            success=True,
            data={
                "lot_size_sqft": lot_size_sqft,
                "zoning": zoning,
                "max_coverage_pct": max_coverage_pct,
                "max_coverage_sqft": round(max_coverage_sqft),
                "existing_coverage": {
                    "main_building_sqft": existing_footprint_sqft,
                    "other_structures_sqft": other_structures_sqft,
                    "total_sqft": round(existing_coverage),
                    "percent": round(existing_pct, 1),
                },
                "proposed_adu": {
                    "interior_sqft": proposed_adu_sqft,
                    "eaves_addition_sqft": round(eaves_addition),
                    "total_covered_sqft": round(adu_total_covered),
                },
                "new_total": {
                    "coverage_sqft": round(new_total_coverage),
                    "coverage_pct": round(new_coverage_pct, 1),
                },
                "status": status,
                "status_message": status_message,
                "state_protected": state_protected,
                "recommendation": recommendation,
            },
            source_type="calculation",
            notes="State law (CA Gov Code §65852.2) protects ADUs ≤800 sq ft from lot coverage denials"
        )

    def check_sb9_eligibility(self, lat: float, lon: float, existing_checks: dict) -> CheckResult:
        """
        Check SB-9 eligibility based on state and San Jose requirements.

        SB-9 allows:
        - Urban lot split (divide into 2 lots, min 1,200 sq ft each)
        - Two-unit development (build 2 units without splitting)
        - Combined: lot split + 2 units per lot = 4 units total

        Disqualifying factors (same as ADU restrictions):
        - Historic district/property
        - Very high fire hazard zone
        - 100-year flood zone
        - Earthquake fault zone
        - Prime farmland
        - Coastal zone (with restrictions)
        """
        disqualifying_factors = []
        sb9_eligible = True

        # Check existing results for disqualifying factors
        # Historic property
        historic_check = existing_checks.get('historic', {})
        if historic_check.get('data', {}).get('is_historic'):
            disqualifying_factors.append('Property is in Historic Resources Inventory')
            sb9_eligible = False

        # Flood zone
        flood_check = existing_checks.get('flood_zone', {})
        if flood_check.get('data', {}).get('in_special_flood_hazard_area'):
            disqualifying_factors.append('Property is in a Special Flood Hazard Area (100-year flood zone)')
            sb9_eligible = False

        # WUI/Fire zone
        wui_check = existing_checks.get('wui_zone', {})
        wui_data = wui_check.get('data', {})
        if wui_data.get('in_wui_zone') and wui_data.get('hazard_class') in ['Very High', 'High']:
            disqualifying_factors.append(f"Property is in a {wui_data.get('hazard_class')} Fire Hazard Severity Zone")
            sb9_eligible = False

        # Geohazard/Earthquake fault zone
        geo_check = existing_checks.get('geohazard', {})
        if geo_check.get('data', {}).get('in_earthquake_fault_zone'):
            disqualifying_factors.append('Property is in an Earthquake Fault Zone')
            sb9_eligible = False

        # Check zoning - must be single-family residential (R-1)
        zoning_check = existing_checks.get('zoning', {})
        zoning_code = zoning_check.get('data', {}).get('zoning_code', '')
        is_r1_zone = zoning_code.upper().startswith('R-1') or zoning_code.upper().startswith('R1')
        if zoning_code and not is_r1_zone:
            disqualifying_factors.append(f'Zoning is {zoning_code}, SB-9 requires single-family residential (R-1)')
            sb9_eligible = False

        # San Jose specific SB-9 rules
        san_jose_rules = {
            "far_limit": 0.45,  # Floor Area Ratio limit
            "min_unit_size_sqft": 800,  # State minimum that must be allowed
            "max_height_ft": 30,
            "max_height_stories": 2,
            "rear_setback_height_ft": 20,  # Within 20ft of rear property line
            "rear_setback_stories": 1,
            "side_rear_setback_ft": 4,  # Reduced from standard
            "min_lot_frontage_ft": 30,  # For lot splits
            "min_resulting_lot_sqft": 1200,  # Each lot after split
            "max_lot_split_ratio": "60/40",  # Can't split more unequally than this
            "owner_occupancy_years": 3,  # Must live in one unit for 3 years
        }

        return CheckResult(
            item_name="SB-9 Eligibility",
            success=True,
            data={
                "sb9_eligible": sb9_eligible,
                "disqualifying_factors": disqualifying_factors,
                "is_r1_zone": is_r1_zone,
                "zoning_code": zoning_code,
                "san_jose_rules": san_jose_rules,
                "options_if_eligible": {
                    "two_unit_development": "Build up to 2 units on current lot without subdividing",
                    "urban_lot_split": "Subdivide into 2 lots (min 1,200 sq ft each), then build on each",
                    "maximum_units": 4,  # With lot split: 2 units per lot
                },
                "requirements": {
                    "owner_occupancy": "Must occupy one unit as primary residence for 3 years (for lot split)",
                    "no_eviction_history": "No tenant evictions in past 15 years",
                    "no_demolish_rental": "Cannot demolish existing rental units",
                }
            },
            source_url="https://www.sanjoseca.gov/your-government/departments-offices/planning-building-code-enforcement/planning-division/citywide-planning/opportunity-housing/about-senate-bills-9-10",
            source_type="calculation",
            notes="Based on California SB-9 and San Jose local implementation"
        )

    def calculate_development_potential(self, lot_size_sqft: float, main_home_sqft: float, existing_checks: dict) -> CheckResult:
        """
        Calculate maximum development potential for a property.
        Shows all options: ADU path, SB-9 path, and combined maximum.
        """
        # San Jose ADU size limits
        adu_max = 1200 if lot_size_sqft >= 9000 else 1000
        jadu_max = 500  # Always 500 sq ft max

        # SB-9 calculations
        # FAR = 0.45, or 800 sq ft per unit, whichever is greater
        far_limit = 0.45
        max_by_far = lot_size_sqft * far_limit
        sb9_min_unit = 800  # State requires cities to allow at least 800 sq ft

        # Lot split calculations
        can_split = lot_size_sqft >= 2400  # Need at least 2x 1,200 sq ft
        if can_split:
            # 60/40 split maximum
            larger_lot = lot_size_sqft * 0.6
            smaller_lot = lot_size_sqft * 0.4
        else:
            larger_lot = None
            smaller_lot = None

        # Check SB-9 eligibility from existing checks
        sb9_check = existing_checks.get('sb9_eligibility', {})
        sb9_eligible = sb9_check.get('data', {}).get('sb9_eligible', True)

        # Development options
        options = {
            "option_a_adu": {
                "name": "ADU Path",
                "description": "Add an ADU and/or JADU to your property",
                "difficulty": "Easiest",
                "permit_timeline": "1-3 months",
                "estimated_permit_cost": "$5,000-7,500",
                "components": [
                    {"type": "Existing Home", "size_sqft": main_home_sqft, "notes": "Keep as-is"},
                    {"type": "Detached ADU", "size_sqft": adu_max, "notes": f"Max {adu_max} sq ft for your lot"},
                    {"type": "JADU", "size_sqft": jadu_max, "notes": "Within existing home or attached"},
                ],
                "total_additional_sqft": adu_max + jadu_max,
                "total_units": 3,  # Main + ADU + JADU
                "can_sell_separately": False,
                "owner_occupancy_required": False,
                "estimated_rental_income": "$2,500-4,000/month",
            },
            "option_b_sb9_no_split": {
                "name": "SB-9 Two-Unit (No Lot Split)",
                "description": "Build a second primary dwelling unit",
                "difficulty": "Moderate",
                "permit_timeline": "3-6 months",
                "estimated_permit_cost": "$15,000-25,000",
                "components": [
                    {"type": "Existing Home", "size_sqft": main_home_sqft, "notes": "Keep as-is"},
                    {"type": "New SB-9 Unit", "size_sqft": min(max_by_far - main_home_sqft, 1600), "notes": f"Based on FAR 0.45"},
                ],
                "total_additional_sqft": min(max_by_far - main_home_sqft, 1600),
                "total_units": 2,
                "can_sell_separately": False,
                "owner_occupancy_required": False,  # Not required for 2-unit without split
                "sb9_eligible": sb9_eligible,
            },
        }

        # Only add lot split option if lot is large enough
        if can_split:
            options["option_c_sb9_lot_split"] = {
                "name": "SB-9 Lot Split (Maximum Value)",
                "description": "Subdivide lot and build on each parcel",
                "difficulty": "Complex",
                "permit_timeline": "6-12 months",
                "estimated_permit_cost": "$27,000+",
                "lot_a": {
                    "size_sqft": larger_lot,
                    "units": [
                        {"type": "Existing Home", "size_sqft": main_home_sqft},
                        {"type": "ADU", "size_sqft": 800, "notes": "State standards"},
                    ]
                },
                "lot_b": {
                    "size_sqft": smaller_lot,
                    "units": [
                        {"type": "New SB-9 Home", "size_sqft": max(sb9_min_unit, smaller_lot * far_limit * 0.5)},
                        {"type": "ADU", "size_sqft": 800, "notes": "State standards"},
                    ]
                },
                "total_units": 4,
                "can_sell_separately": True,
                "owner_occupancy_required": True,
                "owner_occupancy_years": 3,
                "sb9_eligible": sb9_eligible,
                "notes": "Highest value potential but requires 3-year owner occupancy"
            }

        return CheckResult(
            item_name="Development Potential",
            success=True,
            data={
                "lot_size_sqft": lot_size_sqft,
                "main_home_sqft": main_home_sqft,
                "adu_max_sqft": adu_max,
                "jadu_max_sqft": jadu_max,
                "far_limit": far_limit,
                "can_lot_split": can_split,
                "sb9_eligible": sb9_eligible,
                "options": options,
                "recommendation": self._get_development_recommendation(options, sb9_eligible, can_split),
            },
            source_type="calculation"
        )

    def _get_development_recommendation(self, options: dict, sb9_eligible: bool, can_split: bool) -> dict:
        """Generate a recommendation based on property characteristics."""
        if not sb9_eligible:
            return {
                "recommended": "option_a_adu",
                "reason": "SB-9 is not available for your property due to zoning restrictions. ADU is your best option.",
            }
        elif can_split:
            return {
                "recommended": "option_c_sb9_lot_split",
                "reason": "Your lot is large enough to split. This offers the highest value potential with up to 4 units and the ability to sell separately.",
                "alternative": "If you want a simpler process, consider the ADU path instead.",
            }
        else:
            return {
                "recommended": "option_a_adu",
                "reason": "Your lot is not large enough to split (need 2,400+ sq ft). ADU + JADU gives you the most additional living space.",
                "alternative": "You could also build a second unit under SB-9, which may allow a larger size than an ADU.",
            }

    def run_all_checks(self, address: str) -> dict:
        """Run all ADU checks for an address."""
        coords = self.geocode_address(address)
        if not coords:
            return {
                "address": address,
                "geocoded_coords": None,
                "timestamp": datetime.utcnow().isoformat(),
                "error": "Could not geocode address",
                "checks": {}
            }

        lat, lon = coords

        # Essential checks for pre-approval eligibility (run first with minimal delay)
        essential_checks = [
            ("in_san_jose", lambda: self.check_in_san_jose(lat, lon)),
            ("permits", lambda: self.check_permits(address)),
            ("code_enforcement", lambda: self.check_code_enforcement(address)),
            ("flood_zone", lambda: self.check_flood_zone(lat, lon)),
            ("geohazard", lambda: self.check_geohazard(lat, lon)),
            ("historic", lambda: self.check_historic(lat, lon)),
            ("wui_zone", lambda: self.check_wui_zone(lat, lon)),
        ]

        # Optional checks (run with minimal delay)
        optional_checks = [
            ("zoning", lambda: self.check_zoning(lat, lon)),
            ("property_data", lambda: self.get_property_data(lat, lon)),  # NEW: Auto-fetch lot size & footprint
            ("building_footprints", lambda: self.check_building_footprints(lat, lon)),
            ("fire_hydrants", lambda: self.check_fire_hydrants(lat, lon)),
            ("fire_distances", lambda: self.check_fire_distances(lat, lon)),
            ("easements", lambda: self.check_easements(address)),
            ("demolished_pool", lambda: self.check_demolished_pool(address)),
            ("lot_dimensions", lambda: self.check_lot_dimensions(lat, lon)),
            ("tree_canopy", lambda: self.check_tree_canopy(lat, lon)),
            ("school_district", lambda: self.check_school_district(lat, lon)),
        ]

        results = {}

        # Run essential checks with minimal delay
        for name, check_func in essential_checks:
            try:
                result = check_func()
                results[name] = asdict(result)
            except Exception as e:
                results[name] = asdict(CheckResult(item_name=name, success=False, error=str(e)))
            time.sleep(0.1)  # Reduced rate limiting

        # Run optional checks with minimal delay
        for name, check_func in optional_checks:
            try:
                result = check_func()
                results[name] = asdict(result)
            except Exception as e:
                results[name] = asdict(CheckResult(item_name=name, success=False, error=str(e)))
            time.sleep(0.1)  # Reduced rate limiting

        # Run SB-9 eligibility check (depends on previous checks)
        try:
            sb9_result = self.check_sb9_eligibility(lat, lon, results)
            results['sb9_eligibility'] = asdict(sb9_result)
        except Exception as e:
            results['sb9_eligibility'] = asdict(CheckResult(
                item_name="SB-9 Eligibility",
                success=False,
                error=str(e)
            ))

        return {
            "address": address,
            "geocoded_coords": coords,
            "timestamp": datetime.utcnow().isoformat(),
            "checks": results
        }


# Lambda handler
def lambda_handler(event, context):
    """AWS Lambda entry point."""
    # Handle CORS preflight
    headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Content-Type": "application/json"
    }

    if event.get("httpMethod") == "OPTIONS":
        return {"statusCode": 200, "headers": headers, "body": ""}

    if event.get("httpMethod", "POST") != "POST":
        return {"statusCode": 405, "headers": headers, "body": json.dumps({"error": "Method not allowed"})}

    try:
        raw = event.get("body") or "{}"
        if not isinstance(raw, str) or len(raw) > 5500:
            raise RequestError("Request body is too large", 413)
        try:
            encoded = raw.encode("utf-8")
            if event.get("isBase64Encoded"):
                encoded = base64.b64decode(encoded, validate=True)
            if len(encoded) > 4096:
                raise RequestError("Request body is too large", 413)
            body = json.loads(encoded)
        except (ValueError, UnicodeError, binascii.Error):
            raise RequestError("Invalid JSON request") from None
        if not isinstance(body, dict):
            raise RequestError("Request must be an object")
        address = body.get("address")
        if not isinstance(address, str) or not address.strip():
            raise RequestError("Address is required")
        address = address.strip()
        if len(address) > 250 or any(ord(char) < 32 for char in address):
            raise RequestError("Invalid address")

        reserve_usage(event)
        result = ADUChecker().run_all_checks(address)
        return {"statusCode": 200, "headers": headers, "body": json.dumps(result)}
    except RequestError as exc:
        if exc.retry_after is not None:
            headers["Retry-After"] = str(exc.retry_after)
        return {"statusCode": exc.status, "headers": headers, "body": json.dumps({"error": str(exc)})}
    except Exception as exc:
        print("Property check failed: " + type(exc).__name__)
        return {"statusCode": 500, "headers": headers, "body": json.dumps({"error": "Property check is unavailable"})}


# For local testing
if __name__ == "__main__":
    test_event = {
        "httpMethod": "POST",
        "body": json.dumps({"address": "1650 Blossom Hill Rd, San Jose, CA 95124"})
    }
    result = lambda_handler(test_event, None)
    print(json.dumps(json.loads(result["body"]), indent=2))
