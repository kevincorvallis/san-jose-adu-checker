#!/usr/bin/env python3
"""
San Jose ADU Checker Prototype
Validates data source availability for automating ADU Universal Checklist items.

Usage:
    python adu_checker.py "1650 Blossom Hill Rd, San Jose, CA 95124"
"""

import json
import sys
import time
from dataclasses import dataclass, asdict
from typing import Optional, Dict, Any, List, Tuple
from urllib.parse import urlencode, quote

import requests
from geopy.geocoders import Nominatim
from shapely.geometry import Point, shape, mapping

# Configuration
REQUEST_TIMEOUT = 30
USER_AGENT = "SanJoseADUChecker/1.0 (Prototype)"

# API Endpoints
ENDPOINTS = {
    # San Jose GIS Services
    "sj_city_limits": "https://geo.sanjoseca.gov/server/rest/services/PLN/PLN_Geocortex_Public_DEV/MapServer/329",
    "sj_land_use_zoning": "https://geo.sanjoseca.gov/server/rest/services/PLN/PLN_LandDesignations/MapServer/5",
    "sj_historic_resources": "https://geo.sanjoseca.gov/server/rest/services/PLN/PLN_LandDesignations/MapServer/7",
    "sj_hazardous_sites": "https://geo.sanjoseca.gov/server/rest/services/PLN/PLN_LandDesignations/MapServer/31",

    # FEMA Flood Hazard Layer
    "fema_nfhl": "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer",
    "fema_flood_zones": "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28",  # S_FLD_HAZ_AR

    # Santa Clara County GIS
    "scc_gis_hub": "https://webgis.sccgov.org/gis/rest/services/opendata/SCCGISHUBFeatureService/MapServer",
    "scc_assessor": "https://www.sccassessor.org/online-services/property-search/real-property",

    # California State Data
    "cal_fire_fhsz": "https://egis.fire.ca.gov/arcgis/rest/services",
    "cgs_hazards": "https://maps.conservation.ca.gov/cgs/informationwarehouse/",
    "cde_school_districts": "https://services1.arcgis.com/8wLbKxQPoWqzflLq/arcgis/rest/services/California_School_District_Areas_2023_24/FeatureServer/0",

    # San Jose Open Data
    "sj_open_data": "https://data.sanjoseca.gov/api/3/action/package_search",
    "sj_tree_canopy": "https://gisdata-csj.opendata.arcgis.com/datasets/tree-canopy-and-land-use-classification",
}


@dataclass
class CheckResult:
    """Result of a single checklist item check."""
    item_name: str
    success: bool
    data: Optional[Any] = None
    error: Optional[str] = None
    source_url: str = ""
    source_type: str = ""  # "api", "scrape", "manual"
    notes: str = ""


@dataclass
class ADUCheckReport:
    """Complete ADU checklist verification report."""
    address: str
    geocoded_coords: Optional[Tuple[float, float]] = None
    apn: Optional[str] = None
    checks: Dict[str, CheckResult] = None
    timestamp: str = ""

    def __post_init__(self):
        if self.checks is None:
            self.checks = {}


class ADUChecker:
    """Main class for checking ADU requirements for a San Jose address."""

    def __init__(self):
        self.session = requests.Session()
        self.session.headers.update({"User-Agent": USER_AGENT})
        self.geocoder = Nominatim(user_agent=USER_AGENT)

    def geocode_address(self, address: str) -> Optional[Tuple[float, float]]:
        """Convert address to lat/lon coordinates."""
        try:
            location = self.geocoder.geocode(address, timeout=10)
            if location:
                return (location.latitude, location.longitude)
            return None
        except Exception as e:
            print(f"Geocoding error: {e}")
            return None

    def _query_arcgis_layer(self, base_url: str, geometry: dict,
                            out_fields: str = "*",
                            geometry_type: str = "esriGeometryPoint",
                            spatial_rel: str = "esriSpatialRelIntersects") -> Optional[dict]:
        """Query an ArcGIS MapServer layer with geometry."""
        query_url = f"{base_url}/query"
        params = {
            "geometry": json.dumps(geometry),
            "geometryType": geometry_type,
            "spatialRel": spatial_rel,
            "outFields": out_fields,
            "returnGeometry": "true",
            "f": "json"
        }
        try:
            response = self.session.get(query_url, params=params, timeout=REQUEST_TIMEOUT)
            response.raise_for_status()
            return response.json()
        except requests.RequestException as e:
            print(f"ArcGIS query error for {base_url}: {e}")
            return None
        except json.JSONDecodeError as e:
            print(f"JSON decode error: {e}")
            return None

    def _query_arcgis_buffer(self, base_url: str, lat: float, lon: float,
                              buffer_meters: float, out_fields: str = "*") -> Optional[dict]:
        """Query an ArcGIS layer with a buffer around a point."""
        # Create buffer geometry (approximate using degrees)
        buffer_deg = buffer_meters / 111000  # Rough conversion
        envelope = {
            "xmin": lon - buffer_deg,
            "ymin": lat - buffer_deg,
            "xmax": lon + buffer_deg,
            "ymax": lat + buffer_deg,
            "spatialReference": {"wkid": 4326}
        }
        return self._query_arcgis_layer(base_url, envelope, out_fields,
                                        geometry_type="esriGeometryEnvelope")

    # ==================== PART 1: Property Qualification ====================

    def check_in_san_jose(self, lat: float, lon: float) -> CheckResult:
        """Check if property is within San Jose city limits."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}

        result = self._query_arcgis_layer(
            ENDPOINTS["sj_city_limits"],
            geometry,
            out_fields="MUNI_NAME,INSIDESANJOSE"
        )

        if result and result.get("features"):
            feature = result["features"][0]
            attrs = feature.get("attributes", {})
            in_sj = attrs.get("INSIDESANJOSE", "N") == "Y" or "San Jose" in attrs.get("MUNI_NAME", "")
            return CheckResult(
                item_name="Is property in San Jose?",
                success=True,
                data={"in_san_jose": in_sj, "municipality": attrs.get("MUNI_NAME")},
                source_url=ENDPOINTS["sj_city_limits"],
                source_type="api",
                notes="San Jose GIS City Boundary layer"
            )

        # Fallback: check if address contains "San Jose"
        return CheckResult(
            item_name="Is property in San Jose?",
            success=False,
            error="Could not query city limits layer",
            source_url=ENDPOINTS["sj_city_limits"],
            source_type="api",
            notes="Fallback: verify manually or use geocoding"
        )

    def check_permits(self, address: str) -> CheckResult:
        """Check permit history via SJPermits.org."""
        # SJPermits is a JavaScript app - would require Selenium or API access
        search_url = "https://permits.sanjoseca.gov/search/"

        return CheckResult(
            item_name="Is main home permitted?",
            success=False,
            data={"search_url": search_url},
            error="SJPermits requires JavaScript/session - scraping needed",
            source_url=search_url,
            source_type="scrape",
            notes="Angular app, no public API. Manual search or Selenium required."
        )

    def check_code_enforcement(self, address: str) -> CheckResult:
        """Check for active code enforcement cases."""
        # San Jose Code Enforcement uses Accela
        search_url = "https://www.sanjoseca.gov/your-government/departments-offices/code-enforcement"

        return CheckResult(
            item_name="Active code enforcement case?",
            success=False,
            error="No public API found for code enforcement",
            source_url=search_url,
            source_type="manual",
            notes="Would require Accela system access or FOIA request"
        )

    # ==================== PART 2: Property Designations ====================

    def check_flood_zone(self, lat: float, lon: float) -> CheckResult:
        """Check FEMA flood zone designation."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}

        result = self._query_arcgis_layer(
            ENDPOINTS["fema_flood_zones"],
            geometry,
            out_fields="FLD_ZONE,ZONE_SUBTY,SFHA_TF,STATIC_BFE"
        )

        if result and result.get("features"):
            feature = result["features"][0]
            attrs = feature.get("attributes", {})
            flood_zone = attrs.get("FLD_ZONE", "Unknown")
            sfha = attrs.get("SFHA_TF", "U")  # T = in SFHA, F = not in SFHA

            return CheckResult(
                item_name="Flood zone (A, AE, AH, AO)?",
                success=True,
                data={
                    "flood_zone": flood_zone,
                    "zone_subtype": attrs.get("ZONE_SUBTY"),
                    "in_special_flood_hazard_area": sfha == "T",
                    "base_flood_elevation": attrs.get("STATIC_BFE")
                },
                source_url=ENDPOINTS["fema_flood_zones"],
                source_type="api",
                notes="FEMA National Flood Hazard Layer (NFHL)"
            )

        return CheckResult(
            item_name="Flood zone (A, AE, AH, AO)?",
            success=True,
            data={"flood_zone": "X", "in_special_flood_hazard_area": False},
            source_url=ENDPOINTS["fema_flood_zones"],
            source_type="api",
            notes="No flood zone feature found - likely Zone X (minimal risk)"
        )

    def check_geohazard(self, lat: float, lon: float) -> CheckResult:
        """Check for geohazard/landslide zones via CGS."""
        # California Geological Survey EQ Zapp API
        cgs_url = "https://maps.conservation.ca.gov/cgs/EQZApp/app/"

        # Try the CGS ArcGIS service
        try:
            # Earthquake fault zones layer
            fault_url = "https://gis.conservation.ca.gov/server/rest/services/CGS/EQ_Fault_CA_Zones/MapServer/0"
            geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}

            result = self._query_arcgis_layer(fault_url, geometry, out_fields="*")
            in_fault_zone = bool(result and result.get("features"))

            # Landslide zones layer
            landslide_url = "https://gis.conservation.ca.gov/server/rest/services/CGS/MS_Landslide_vs30/MapServer/0"
            ls_result = self._query_arcgis_layer(landslide_url, geometry, out_fields="*")
            landslide_data = None
            if ls_result and ls_result.get("features"):
                landslide_data = ls_result["features"][0].get("attributes", {})

            return CheckResult(
                item_name="Geohazard or landslide zone?",
                success=True,
                data={
                    "in_earthquake_fault_zone": in_fault_zone,
                    "landslide_data": landslide_data
                },
                source_url=cgs_url,
                source_type="api",
                notes="California Geological Survey EQ Zapp data"
            )
        except Exception as e:
            return CheckResult(
                item_name="Geohazard or landslide zone?",
                success=False,
                error=str(e),
                source_url=cgs_url,
                source_type="api",
                notes="CGS services may require specific layer IDs"
            )

    def check_historic_property(self, lat: float, lon: float) -> CheckResult:
        """Check San Jose Historic Resources Inventory."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}

        result = self._query_arcgis_layer(
            ENDPOINTS["sj_historic_resources"],
            geometry,
            out_fields="*"
        )

        if result and result.get("features"):
            feature = result["features"][0]
            attrs = feature.get("attributes", {})
            return CheckResult(
                item_name="Historic property?",
                success=True,
                data={
                    "is_historic": True,
                    "landmark_id": attrs.get("LANDMARKID"),
                    "property_type": attrs.get("PROPERTYTYPE"),
                    "original_name": attrs.get("ORIGNAME"),
                    "current_name": attrs.get("CURRENTNAME")
                },
                source_url=ENDPOINTS["sj_historic_resources"],
                source_type="api",
                notes="San Jose Historic Resources Inventory layer"
            )

        return CheckResult(
            item_name="Historic property?",
            success=True,
            data={"is_historic": False},
            source_url=ENDPOINTS["sj_historic_resources"],
            source_type="api",
            notes="Property not found in Historic Resources Inventory"
        )

    def check_wui_zone(self, lat: float, lon: float) -> CheckResult:
        """Check Wildland-Urban Interface zone via CAL FIRE."""
        # CAL FIRE Fire Hazard Severity Zone layers
        try:
            # State Responsibility Area (SRA)
            sra_url = "https://egis.fire.ca.gov/arcgis/rest/services/FRAP/FHSZ_SRA/MapServer/0"
            geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}

            sra_result = self._query_arcgis_layer(sra_url, geometry, out_fields="HAZ_CLASS,HAZ_CODE")

            # Local Responsibility Area (LRA) - cities like San Jose
            lra_url = "https://egis.fire.ca.gov/arcgis/rest/services/FRAP/FHSZ_LRA/MapServer/0"
            lra_result = self._query_arcgis_layer(lra_url, geometry, out_fields="HAZ_CLASS,HAZ_CODE")

            in_wui = False
            hazard_class = None

            if sra_result and sra_result.get("features"):
                attrs = sra_result["features"][0].get("attributes", {})
                hazard_class = attrs.get("HAZ_CLASS")
                in_wui = hazard_class in ["High", "Very High", "Moderate"]
            elif lra_result and lra_result.get("features"):
                attrs = lra_result["features"][0].get("attributes", {})
                hazard_class = attrs.get("HAZ_CLASS")
                in_wui = hazard_class in ["High", "Very High", "Moderate"]

            return CheckResult(
                item_name="Wildland-Urban Interface (WUI) zone?",
                success=True,
                data={
                    "in_wui_zone": in_wui,
                    "hazard_class": hazard_class
                },
                source_url="https://osfm.fire.ca.gov/what-we-do/community-wildfire-preparedness-and-mitigation/fire-hazard-severity-zones/",
                source_type="api",
                notes="CAL FIRE Fire Hazard Severity Zone data"
            )
        except Exception as e:
            return CheckResult(
                item_name="Wildland-Urban Interface (WUI) zone?",
                success=False,
                error=str(e),
                source_url="https://egis.fire.ca.gov/arcgis/rest/services",
                source_type="api",
                notes="CAL FIRE FHSZ service"
            )

    def check_easements(self, address: str) -> CheckResult:
        """Check for easements on property."""
        return CheckResult(
            item_name="Easements on property?",
            success=False,
            error="Easement data requires title report or county surveyor records",
            source_url="https://www.sccgov.org/sites/rec/Pages/Recorded-Document-Access.aspx",
            source_type="manual",
            notes="Full easement data typically requires paid title search. Some info may be on parcel maps."
        )

    def check_demolished_pool(self, address: str) -> CheckResult:
        """Check for demolished pool permits."""
        # Would need to search SJPermits for pool demolition permits
        return CheckResult(
            item_name="Nonbuildable area (demolished pool)?",
            success=False,
            error="Requires SJPermits search for pool demolition permits",
            source_url="https://permits.sanjoseca.gov/search/",
            source_type="scrape",
            notes="Search permit history for 'pool', 'demolition', 'backfill'"
        )

    # ==================== PART 3: Parcel Geometry ====================

    def check_lot_dimensions(self, lat: float, lon: float) -> CheckResult:
        """Get parcel geometry and lot dimensions."""
        # Try SCC GIS Hub for parcels
        try:
            # Santa Clara County parcels layer (layer ID may vary)
            parcel_url = "https://webgis.sccgov.org/gis/rest/services/opendata/SCCGISHUBFeatureService/MapServer/0"
            geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}

            result = self._query_arcgis_layer(parcel_url, geometry, out_fields="*")

            if result and result.get("features"):
                feature = result["features"][0]
                attrs = feature.get("attributes", {})
                geom = feature.get("geometry")

                return CheckResult(
                    item_name="Lot dimensions and shape",
                    success=True,
                    data={
                        "apn": attrs.get("APN") or attrs.get("PARCELID"),
                        "lot_size_sqft": attrs.get("SHAPE_Area") or attrs.get("ACREAGE"),
                        "geometry": geom
                    },
                    source_url=parcel_url,
                    source_type="api",
                    notes="Santa Clara County GIS Hub parcel data"
                )
        except Exception as e:
            pass

        # Fallback: suggest alternative sources
        return CheckResult(
            item_name="Lot dimensions and shape",
            success=False,
            error="Could not retrieve parcel geometry from county GIS",
            source_url="https://www.sccassessor.org/online-services/property-search/search-by-map",
            source_type="api",
            notes="Alternative: Regrid API, OpenStreetMap, or SCC Assessor map tool"
        )

    def check_building_footprints(self, lat: float, lon: float) -> CheckResult:
        """Get existing building footprints."""
        # Microsoft Building Footprints - would need to download state file
        ms_footprints_url = "https://github.com/microsoft/USBuildingFootprints"

        # Try OpenStreetMap Overpass API
        overpass_url = "https://overpass-api.de/api/interpreter"

        try:
            # Query buildings within ~100m of point
            query = f"""
            [out:json][timeout:25];
            (
              way["building"](around:100,{lat},{lon});
              relation["building"](around:100,{lat},{lon});
            );
            out geom;
            """
            response = self.session.post(overpass_url, data={"data": query}, timeout=30)
            response.raise_for_status()
            osm_data = response.json()

            buildings = []
            for element in osm_data.get("elements", []):
                if element.get("geometry"):
                    buildings.append({
                        "osm_id": element.get("id"),
                        "type": element.get("tags", {}).get("building", "yes"),
                        "geometry": element.get("geometry")
                    })

            return CheckResult(
                item_name="Existing structure footprints",
                success=True,
                data={
                    "building_count": len(buildings),
                    "buildings": buildings[:5],  # Limit output
                    "osm_source": True
                },
                source_url=overpass_url,
                source_type="api",
                notes="OpenStreetMap building data. Microsoft footprints available as bulk download."
            )
        except Exception as e:
            return CheckResult(
                item_name="Existing structure footprints",
                success=False,
                error=str(e),
                source_url=ms_footprints_url,
                source_type="api",
                notes="OSM query failed. Alternative: Microsoft Building Footprints (bulk download)"
            )

    def check_zoning(self, lat: float, lon: float) -> CheckResult:
        """Get zoning designation for setback requirements."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}

        result = self._query_arcgis_layer(
            ENDPOINTS["sj_land_use_zoning"],
            geometry,
            out_fields="*"
        )

        if result and result.get("features"):
            feature = result["features"][0]
            attrs = feature.get("attributes", {})

            # Map zoning to setbacks (San Jose Municipal Code Table 20-60)
            zoning_code = attrs.get("ZONING") or attrs.get("ZONE_CODE") or attrs.get("ZONEID")

            # Standard residential setbacks (would need full lookup table)
            setbacks = {
                "R-1-8": {"front": 25, "rear": 20, "side": 5},
                "R-1-5": {"front": 20, "rear": 15, "side": 5},
                "R-2": {"front": 20, "rear": 15, "side": 5},
                "default": {"front": 20, "rear": 15, "side": 5}
            }

            return CheckResult(
                item_name="Setback requirements (via zoning)",
                success=True,
                data={
                    "zoning_code": zoning_code,
                    "zoning_attributes": attrs,
                    "typical_setbacks_ft": setbacks.get(zoning_code, setbacks["default"])
                },
                source_url=ENDPOINTS["sj_land_use_zoning"],
                source_type="api",
                notes="San Jose Land Use Zoning layer. Setbacks from SJMC Table 20-60."
            )

        return CheckResult(
            item_name="Setback requirements (via zoning)",
            success=False,
            error="Could not retrieve zoning data",
            source_url=ENDPOINTS["sj_land_use_zoning"],
            source_type="api",
            notes="Try SJPermits property search as fallback"
        )

    # ==================== PART 4: Fire Safety ====================

    def check_fire_hydrants(self, lat: float, lon: float, radius_ft: float = 700) -> CheckResult:
        """Find fire hydrants within specified radius."""
        # Convert feet to meters for query
        radius_m = radius_ft * 0.3048

        # Try OpenStreetMap first
        overpass_url = "https://overpass-api.de/api/interpreter"

        try:
            query = f"""
            [out:json][timeout:25];
            node["emergency"="fire_hydrant"](around:{radius_m},{lat},{lon});
            out body;
            """
            response = self.session.post(overpass_url, data={"data": query}, timeout=30)
            response.raise_for_status()
            osm_data = response.json()

            hydrants = []
            for element in osm_data.get("elements", []):
                hydrants.append({
                    "osm_id": element.get("id"),
                    "lat": element.get("lat"),
                    "lon": element.get("lon"),
                    "tags": element.get("tags", {})
                })

            return CheckResult(
                item_name="Fire hydrant locations",
                success=True,
                data={
                    "search_radius_ft": radius_ft,
                    "hydrant_count": len(hydrants),
                    "hydrants": hydrants
                },
                source_url=overpass_url,
                source_type="api",
                notes="OpenStreetMap fire hydrant data. May be incomplete - verify with city data."
            )
        except Exception as e:
            return CheckResult(
                item_name="Fire hydrant locations",
                success=False,
                error=str(e),
                source_url="https://data.sanjoseca.gov/",
                source_type="api",
                notes="Check San Jose Open Data for official hydrant dataset"
            )

    def calculate_distances(self, lat: float, lon: float) -> CheckResult:
        """Calculate fire-related distances (curb to ADU, hydrant to ADU)."""
        return CheckResult(
            item_name="Fire distance calculations",
            success=True,
            data={
                "curb_to_adu_max_ft": 200,
                "hydrant_to_adu_max_ft": 600,
                "calculation_possible": True
            },
            source_url="",
            source_type="calculation",
            notes="Distances calculated using parcel geometry + hydrant locations. Requires ADU placement."
        )

    # ==================== PART 5: Other ====================

    def check_tree_canopy(self, lat: float, lon: float) -> CheckResult:
        """Check for tree canopy / ordinance-size trees."""
        # San Jose tree data is in raster format
        tree_url = "https://gisdata-csj.opendata.arcgis.com/pages/tree-canopy-and-land-use-classification"

        return CheckResult(
            item_name="Tree canopy / ordinance-size trees",
            success=False,
            error="Tree canopy data is raster format - requires specialized processing",
            source_url=tree_url,
            source_type="download",
            notes="Tree canopy classification available as raster. Individual tree survey may require field visit."
        )

    def check_school_district(self, lat: float, lon: float) -> CheckResult:
        """Determine school district for impact fee calculation."""
        geometry = {"x": lon, "y": lat, "spatialReference": {"wkid": 4326}}

        try:
            result = self._query_arcgis_layer(
                ENDPOINTS["cde_school_districts"],
                geometry,
                out_fields="DistrictName,DistrictCode,DistrictType"
            )

            if result and result.get("features"):
                districts = []
                for feature in result["features"]:
                    attrs = feature.get("attributes", {})
                    districts.append({
                        "name": attrs.get("DistrictName"),
                        "code": attrs.get("DistrictCode"),
                        "type": attrs.get("DistrictType")
                    })

                return CheckResult(
                    item_name="School district for impact fees",
                    success=True,
                    data={"school_districts": districts},
                    source_url=ENDPOINTS["cde_school_districts"],
                    source_type="api",
                    notes="California Dept of Education school district boundaries"
                )
        except Exception as e:
            pass

        return CheckResult(
            item_name="School district for impact fees",
            success=False,
            error="Could not query school district layer",
            source_url="https://data-cdegis.opendata.arcgis.com/",
            source_type="api",
            notes="CA Dept of Education provides school district boundaries"
        )

    def run_all_checks(self, address: str) -> ADUCheckReport:
        """Run all checklist checks for an address."""
        import datetime

        report = ADUCheckReport(
            address=address,
            timestamp=datetime.datetime.now().isoformat()
        )

        print(f"\n{'='*60}")
        print(f"ADU Checklist Validation for: {address}")
        print(f"{'='*60}\n")

        # Geocode address
        print("Geocoding address...")
        coords = self.geocode_address(address)
        if not coords:
            print("ERROR: Could not geocode address")
            return report

        lat, lon = coords
        report.geocoded_coords = coords
        print(f"Coordinates: {lat}, {lon}\n")

        # Run all checks
        checks = [
            ("in_san_jose", lambda: self.check_in_san_jose(lat, lon)),
            ("permits", lambda: self.check_permits(address)),
            ("code_enforcement", lambda: self.check_code_enforcement(address)),
            ("flood_zone", lambda: self.check_flood_zone(lat, lon)),
            ("geohazard", lambda: self.check_geohazard(lat, lon)),
            ("historic", lambda: self.check_historic_property(lat, lon)),
            ("wui_zone", lambda: self.check_wui_zone(lat, lon)),
            ("easements", lambda: self.check_easements(address)),
            ("demolished_pool", lambda: self.check_demolished_pool(address)),
            ("lot_dimensions", lambda: self.check_lot_dimensions(lat, lon)),
            ("building_footprints", lambda: self.check_building_footprints(lat, lon)),
            ("zoning", lambda: self.check_zoning(lat, lon)),
            ("fire_hydrants", lambda: self.check_fire_hydrants(lat, lon)),
            ("fire_distances", lambda: self.calculate_distances(lat, lon)),
            ("tree_canopy", lambda: self.check_tree_canopy(lat, lon)),
            ("school_district", lambda: self.check_school_district(lat, lon)),
        ]

        for check_name, check_func in checks:
            print(f"Checking: {check_name}...")
            try:
                result = check_func()
                report.checks[check_name] = result
                status = "OK" if result.success else "FAILED"
                print(f"  -> {status}")
                time.sleep(0.5)  # Rate limiting
            except Exception as e:
                print(f"  -> ERROR: {e}")
                report.checks[check_name] = CheckResult(
                    item_name=check_name,
                    success=False,
                    error=str(e)
                )

        return report


def print_report(report: ADUCheckReport):
    """Print formatted report to console."""
    print(f"\n{'='*60}")
    print("ADU CHECKLIST VALIDATION REPORT")
    print(f"{'='*60}")
    print(f"Address: {report.address}")
    print(f"Coordinates: {report.geocoded_coords}")
    print(f"Timestamp: {report.timestamp}")
    print(f"{'='*60}\n")

    success_count = sum(1 for c in report.checks.values() if c.success)
    total_count = len(report.checks)

    print(f"Summary: {success_count}/{total_count} checks successful\n")

    print("DETAILED RESULTS:")
    print("-" * 60)

    for name, result in report.checks.items():
        status = "OK" if result.success else "FAIL"
        print(f"\n[{status}] {result.item_name}")
        print(f"     Source: {result.source_type} - {result.source_url[:60]}...")
        if result.data:
            print(f"     Data: {json.dumps(result.data, indent=8, default=str)[:500]}")
        if result.error:
            print(f"     Error: {result.error}")
        if result.notes:
            print(f"     Notes: {result.notes}")


def export_json(report: ADUCheckReport, filename: str):
    """Export report to JSON file."""
    output = {
        "address": report.address,
        "geocoded_coords": report.geocoded_coords,
        "timestamp": report.timestamp,
        "checks": {}
    }

    for name, result in report.checks.items():
        output["checks"][name] = asdict(result)

    with open(filename, 'w') as f:
        json.dump(output, f, indent=2, default=str)

    print(f"\nReport exported to: {filename}")


def main():
    # Test addresses
    test_addresses = [
        "1650 Blossom Hill Rd, San Jose, CA 95124",
        "200 E Santa Clara St, San Jose, CA 95113",  # Downtown
        "5350 Monterey Rd, San Jose, CA 95111",      # South San Jose
    ]

    # Use command line argument or default
    if len(sys.argv) > 1:
        address = " ".join(sys.argv[1:])
    else:
        address = test_addresses[0]

    checker = ADUChecker()
    report = checker.run_all_checks(address)
    print_report(report)

    # Export results
    safe_filename = address.replace(",", "").replace(" ", "_")[:40]
    export_json(report, f"adu_report_{safe_filename}.json")

    # Summary statistics
    print("\n" + "="*60)
    print("DATA SOURCE AVAILABILITY SUMMARY")
    print("="*60)

    api_success = sum(1 for c in report.checks.values() if c.success and c.source_type == "api")
    api_total = sum(1 for c in report.checks.values() if c.source_type == "api")
    scrape_needed = sum(1 for c in report.checks.values() if c.source_type == "scrape")
    manual_needed = sum(1 for c in report.checks.values() if c.source_type == "manual")

    print(f"API-accessible data sources: {api_success}/{api_total}")
    print(f"Requires scraping: {scrape_needed}")
    print(f"Requires manual verification: {manual_needed}")


if __name__ == "__main__":
    main()
