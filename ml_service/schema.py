"""Shared feature definitions and normalization for CivicPriority AI ML models."""

CATEGORICAL_FEATURES = [
    "category",
    "damage_severity",
    "observed_functional_condition",
    "safety_risk",
    "pedestrian_exposure",
    "vehicle_exposure",
    "essential_service_dependency",
    "accessibility_obstruction",
    "usable_alternative_access",
    "seasonal_exposure",
]

NUMERIC_FEATURES = [
    "days_unresolved",
    "previous_maintenance_attempts",
]

ALL_FEATURES = CATEGORICAL_FEATURES + NUMERIC_FEATURES

PRIORITY_CLASSES = ["Critical", "High", "Medium", "Low"]

CATEGORY_VALUES = [
    "roads",
    "drainage",
    "water_networks",
    "streetlights",
    "public_buildings",
]

DAMAGE_SEVERITY_VALUES = ["low", "moderate", "high", "severe", "unknown"]
FUNCTIONAL_CONDITION_VALUES = [
    "functional",
    "partially_impaired",
    "severely_impaired",
    "non_functional",
    "hazardous",
    "unknown",
]
SAFETY_RISK_VALUES = ["low", "moderate", "high", "critical", "unknown"]
EXPOSURE_VALUES = ["none", "low", "moderate", "high", "unknown"]
ESSENTIAL_VALUES = ["none", "low", "moderate", "high", "critical", "unknown"]
ACCESSIBILITY_VALUES = ["none", "minor", "moderate", "severe", "unknown"]
ALT_ACCESS_VALUES = [
    "yes_accessible",
    "limited",
    "stair_only",
    "no_safe_detour",
    "none",
    "unknown",
]
SEASONAL_VALUES = [
    "none",
    "monsoon_runoff",
    "heavy_rainfall",
    "wet_conditions",
    "heavy_traffic",
    "unknown",
]

FEATURE_LABELS = {
    "category": "Infrastructure Category",
    "damage_severity": "Damage Severity",
    "observed_functional_condition": "Observed Functional Condition",
    "safety_risk": "Observed Safety Risk",
    "pedestrian_exposure": "Pedestrian Exposure",
    "vehicle_exposure": "Vehicle Exposure",
    "essential_service_dependency": "Essential Service Dependency",
    "accessibility_obstruction": "Accessibility Obstruction",
    "usable_alternative_access": "Usable Alternative Access",
    "seasonal_exposure": "Seasonal / Weather Exposure",
    "days_unresolved": "Days Unresolved",
    "previous_maintenance_attempts": "Previous Maintenance Attempts",
}


def normalize_observation(obs: dict) -> dict:
    """Normalize incoming observation dict without inventing certainty for missing fields."""
    row = {}
    for col in CATEGORICAL_FEATURES:
        val = obs.get(col)
        if val is None or str(val).strip() == "":
            row[col] = "unknown"
        else:
            row[col] = str(val).strip().lower()

    # Map alternative_accessible_entrance alias if provided for public buildings
    alt_ent = obs.get("alternative_accessible_entrance")
    if alt_ent is not None and row["usable_alternative_access"] == "unknown":
        alt_str = str(alt_ent).strip().lower()
        if alt_str in ("yes_confirmed", "yes_accessible"):
            row["usable_alternative_access"] = "yes_accessible"
        elif alt_str in ("stairs_only", "stair_only"):
            row["usable_alternative_access"] = "stair_only"
        elif alt_str in ("no_accessible_alternative", "none"):
            row["usable_alternative_access"] = "none"

    for col in NUMERIC_FEATURES:
        val = obs.get(col)
        if val is None or val == "" or str(val).lower() == "unknown":
            row[col] = float("nan")
        else:
            try:
                row[col] = float(val)
            except (TypeError, ValueError):
                row[col] = float("nan")
    return row
