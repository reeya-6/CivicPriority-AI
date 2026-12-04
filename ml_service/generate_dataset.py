"""
Reproducible Synthetic Training Dataset Generator for CivicPriority AI.

IMPORTANT DISCLAIMER:
- This dataset is 100% synthetic and generated from transparent municipal engineering
  scoring assumptions for prototype evaluation only.
- It does NOT represent real municipal historical incident outcomes.
- Citizen identity, demographics, wealth, caste, political affiliation, and complaint
  count are strictly excluded from all features and label rules.
"""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np
import pandas as pd

from schema import (
    CATEGORY_VALUES,
    DAMAGE_SEVERITY_VALUES,
    FUNCTIONAL_CONDITION_VALUES,
    SAFETY_RISK_VALUES,
    EXPOSURE_VALUES,
    ESSENTIAL_VALUES,
    ACCESSIBILITY_VALUES,
    ALT_ACCESS_VALUES,
    SEASONAL_VALUES,
)

SEED = 42
N_SAMPLES = 7500
DATA_DIR = Path(__file__).resolve().parent / "data"


def compute_synthetic_priority_label(row: dict, rng: np.random.Generator) -> str:
    """
    Transparent synthetic label-generation policy:
    Computes an engineering risk score from observable infrastructure condition,
    safety risk, essential service impact, accessibility obstruction without
    step-free alternative, exposure, seasonal amplification, and unresolved age.
    """
    score = 0.0

    # 1. Safety risk (strongest baseline driver)
    safety_map = {"critical": 4.4, "high": 3.0, "moderate": 1.6, "low": 0.4, "unknown": 1.9}
    score += safety_map.get(row["safety_risk"], 1.5)

    # 2. Damage severity
    sev_map = {"severe": 3.2, "high": 2.4, "moderate": 1.3, "low": 0.3, "unknown": 1.5}
    score += sev_map.get(row["damage_severity"], 1.3)

    # 3. Functional condition
    cond_map = {
        "hazardous": 3.0,
        "non_functional": 2.2,
        "severely_impaired": 2.1,
        "partially_impaired": 1.1,
        "functional": 0.1,
        "unknown": 1.3,
    }
    score += cond_map.get(row["observed_functional_condition"], 1.1)

    # 4. Essential service dependency
    ess_map = {"critical": 2.5, "high": 1.7, "moderate": 0.9, "low": 0.3, "none": 0.0, "unknown": 0.8}
    score += ess_map.get(row["essential_service_dependency"], 0.5)

    # 5. Accessibility & step-free alternative interaction
    acc_map = {"severe": 2.4, "moderate": 1.4, "minor": 0.6, "none": 0.0, "unknown": 0.9}
    acc_pts = acc_map.get(row["accessibility_obstruction"], 0.6)
    alt = row["usable_alternative_access"]
    if row["accessibility_obstruction"] in ("severe", "moderate"):
        if alt in ("none", "no_safe_detour", "stair_only"):
            acc_pts += 1.6  # Stair-only does NOT satisfy step-free access
        elif alt == "unknown":
            acc_pts += 1.0  # Precautionary uplift when accessibility alternative is unknown
        elif alt == "yes_accessible" and row["safety_risk"] not in ("critical", "high"):
            acc_pts *= 0.45
    score += acc_pts

    # 6. Exposure (pedestrian + vehicle; low usage can still be critical if safety_risk is critical)
    exp_map = {"high": 1.1, "moderate": 0.6, "low": 0.2, "none": 0.0, "unknown": 0.5}
    score += exp_map.get(row["pedestrian_exposure"], 0.4) * 0.75
    score += exp_map.get(row["vehicle_exposure"], 0.4) * 0.55

    # 7. Seasonal amplification
    if row["seasonal_exposure"] in ("heavy_rainfall", "wet_conditions", "monsoon_runoff"):
        if row["category"] in ("drainage", "streetlights", "public_buildings", "roads"):
            score += 0.9

    # 8. Days unresolved & repeated failed maintenance
    days = row["days_unresolved"]
    if not np.isnan(days):
        if days >= 30:
            score += 1.4
        elif days >= 14:
            score += 0.8
        elif days >= 5:
            score += 0.3

    attempts = row["previous_maintenance_attempts"]
    if not np.isnan(attempts) and attempts >= 2:
        score += 0.7

    # 9. Category-specific risk interactions (realistic engineering nuance)
    if row["category"] == "streetlights" and row["safety_risk"] == "critical":
        score += 1.2
    if row["category"] == "drainage" and row["observed_functional_condition"] == "hazardous":
        score += 0.9
    if row["category"] == "water_networks" and row["essential_service_dependency"] in ("critical", "high"):
        score += 0.7

    # Mild calibrated stochastic variance (~0.35 std) so model must learn generalizable boundaries
    noisy_score = score + float(rng.normal(0.0, 0.35))

    if noisy_score >= 12.2:
        return "Critical"
    if noisy_score >= 9.0:
        return "High"
    if noisy_score >= 5.8:
        return "Medium"
    return "Low"


def generate_synthetic_dataset(n_samples: int = N_SAMPLES, seed: int = SEED) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rows = []

    for i in range(n_samples):
        # Mixture of realistic scenario archetypes so rare critical, accessibility,
        # low-usage high-risk, missing-data, and minor defects are all well represented.
        archetype = rng.choice(
            ["general", "critical_hazard", "accessibility_trap", "low_usage_high_risk", "minor_defect", "missing_heavy"],
            p=[0.46, 0.12, 0.12, 0.08, 0.12, 0.10],
        )

        category = str(rng.choice(CATEGORY_VALUES))

        if archetype == "critical_hazard":
            damage_severity = str(rng.choice(["high", "severe", "unknown"], p=[0.35, 0.50, 0.15]))
            functional_cond = str(rng.choice(["hazardous", "severely_impaired", "non_functional"], p=[0.55, 0.25, 0.20]))
            safety_risk = str(rng.choice(["critical", "high"], p=[0.75, 0.25]))
            pedestrian_exp = str(rng.choice(["moderate", "high"], p=[0.35, 0.65]))
            vehicle_exp = str(rng.choice(["low", "moderate", "high"], p=[0.3, 0.4, 0.3]))
            essential_dep = str(rng.choice(["moderate", "high", "critical"], p=[0.3, 0.35, 0.35]))
            acc_obs = str(rng.choice(["minor", "moderate", "severe"], p=[0.2, 0.35, 0.45]))
            alt_access = str(rng.choice(["limited", "stair_only", "no_safe_detour", "none", "unknown"], p=[0.15, 0.2, 0.25, 0.2, 0.2]))
            seasonal = str(rng.choice(["none", "monsoon_runoff", "heavy_rainfall", "wet_conditions"], p=[0.2, 0.25, 0.3, 0.25]))
            days_unresolved = float(rng.integers(0, 25))
            attempts = float(rng.integers(0, 3))

        elif archetype == "accessibility_trap":
            category = str(rng.choice(["public_buildings", "roads", "drainage"], p=[0.45, 0.35, 0.20]))
            damage_severity = str(rng.choice(["moderate", "high", "severe"], p=[0.3, 0.45, 0.25]))
            functional_cond = str(rng.choice(["partially_impaired", "severely_impaired", "hazardous"], p=[0.25, 0.55, 0.20]))
            safety_risk = str(rng.choice(["moderate", "high", "critical"], p=[0.35, 0.45, 0.20]))
            pedestrian_exp = str(rng.choice(["moderate", "high"], p=[0.4, 0.6]))
            vehicle_exp = str(rng.choice(["none", "low", "moderate"], p=[0.4, 0.4, 0.2]))
            essential_dep = str(rng.choice(["high", "critical"], p=[0.45, 0.55]))
            acc_obs = str(rng.choice(["moderate", "severe"], p=[0.3, 0.7]))
            alt_access = str(rng.choice(["stair_only", "none", "no_safe_detour", "unknown", "yes_accessible"], p=[0.25, 0.25, 0.15, 0.20, 0.15]))
            seasonal = str(rng.choice(SEASONAL_VALUES[:-1]))
            days_unresolved = float(rng.integers(1, 60))
            attempts = float(rng.integers(0, 3))

        elif archetype == "low_usage_high_risk":
            damage_severity = str(rng.choice(["high", "severe"], p=[0.45, 0.55]))
            functional_cond = str(rng.choice(["hazardous", "severely_impaired"], p=[0.6, 0.4]))
            safety_risk = str(rng.choice(["high", "critical"], p=[0.4, 0.6]))
            pedestrian_exp = str(rng.choice(["none", "low"], p=[0.4, 0.6]))
            vehicle_exp = str(rng.choice(["none", "low"], p=[0.5, 0.5]))
            essential_dep = str(rng.choice(["none", "low", "moderate"], p=[0.4, 0.35, 0.25]))
            acc_obs = str(rng.choice(["none", "minor"], p=[0.6, 0.4]))
            alt_access = str(rng.choice(["yes_accessible", "limited"], p=[0.6, 0.4]))
            seasonal = str(rng.choice(["none", "wet_conditions", "heavy_rainfall"]))
            days_unresolved = float(rng.integers(0, 45))
            attempts = float(rng.integers(0, 2))

        elif archetype == "minor_defect":
            damage_severity = "low"
            functional_cond = str(rng.choice(["functional", "partially_impaired"], p=[0.7, 0.3]))
            safety_risk = "low"
            pedestrian_exp = str(rng.choice(["none", "low", "moderate"], p=[0.3, 0.5, 0.2]))
            vehicle_exp = str(rng.choice(["none", "low", "moderate"], p=[0.3, 0.5, 0.2]))
            essential_dep = str(rng.choice(["none", "low"], p=[0.6, 0.4]))
            acc_obs = str(rng.choice(["none", "minor"], p=[0.8, 0.2]))
            alt_access = "yes_accessible"
            seasonal = "none"
            days_unresolved = float(rng.integers(0, 20))
            attempts = float(rng.integers(0, 1))

        else:
            damage_severity = str(rng.choice(DAMAGE_SEVERITY_VALUES, p=[0.22, 0.34, 0.24, 0.10, 0.10]))
            functional_cond = str(rng.choice(FUNCTIONAL_CONDITION_VALUES, p=[0.16, 0.32, 0.22, 0.12, 0.08, 0.10]))
            safety_risk = str(rng.choice(SAFETY_RISK_VALUES, p=[0.22, 0.33, 0.25, 0.10, 0.10]))
            pedestrian_exp = str(rng.choice(EXPOSURE_VALUES, p=[0.08, 0.24, 0.32, 0.28, 0.08]))
            vehicle_exp = str(rng.choice(EXPOSURE_VALUES, p=[0.14, 0.24, 0.30, 0.24, 0.08]))
            essential_dep = str(rng.choice(ESSENTIAL_VALUES, p=[0.20, 0.24, 0.24, 0.16, 0.08, 0.08]))
            acc_obs = str(rng.choice(ACCESSIBILITY_VALUES, p=[0.28, 0.26, 0.20, 0.16, 0.10]))
            alt_access = str(rng.choice(ALT_ACCESS_VALUES, p=[0.32, 0.18, 0.10, 0.10, 0.12, 0.18]))
            seasonal = str(rng.choice(SEASONAL_VALUES, p=[0.34, 0.18, 0.14, 0.14, 0.10, 0.10]))
            days_unresolved = float(rng.integers(0, 75))
            attempts = float(rng.integers(0, 4))

        # Inject controlled missingness (~14% in missing_heavy, ~4% elsewhere)
        miss_prob = 0.25 if archetype == "missing_heavy" else 0.04
        if rng.random() < miss_prob:
            days_unresolved = np.nan
        if rng.random() < miss_prob:
            attempts = np.nan
        if rng.random() < miss_prob:
            damage_severity = "unknown"
        if rng.random() < miss_prob:
            alt_access = "unknown"

        row = {
            "category": category,
            "damage_severity": damage_severity,
            "observed_functional_condition": functional_cond,
            "safety_risk": safety_risk,
            "pedestrian_exposure": pedestrian_exp,
            "vehicle_exposure": vehicle_exp,
            "essential_service_dependency": essential_dep,
            "accessibility_obstruction": acc_obs,
            "usable_alternative_access": alt_access,
            "seasonal_exposure": seasonal,
            "days_unresolved": days_unresolved,
            "previous_maintenance_attempts": attempts,
        }
        row["priority_label"] = compute_synthetic_priority_label(row, rng)
        # Scenario signature used strictly for group-aware train/val/test splitting (never a model feature!)
        row["scenario_group"] = "|".join([
            row["category"],
            row["damage_severity"],
            row["observed_functional_condition"],
            row["safety_risk"],
            row["essential_service_dependency"],
            row["accessibility_obstruction"],
            row["usable_alternative_access"],
        ])
        rows.append(row)

    df = pd.DataFrame(rows)
    return df


def main():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    df = generate_synthetic_dataset()
    out_csv = DATA_DIR / "synthetic_incidents.csv"
    df.to_csv(out_csv, index=False)
    print(f"Generated {len(df)} synthetic records -> {out_csv}")
    print("Class distribution:")
    print(df["priority_label"].value_counts().to_dict())


if __name__ == "__main__":
    main()
