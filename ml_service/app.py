"""
CivicPriority AI — Internal Python ML Microservice (FastAPI)
Provides Random Forest prediction, SHAP TreeExplainer local explanations,
Decision Tree baseline comparison metrics, and Haversine DBSCAN hotspot clustering.
Protected by X-Internal-ML-Key shared secret.
"""

import hmac
import json
import os
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))

import joblib
import numpy as np
import pandas as pd
import shap
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field
from sklearn.cluster import DBSCAN

from schema import (
    ALL_FEATURES,
    CATEGORICAL_FEATURES,
    FEATURE_LABELS,
    NUMERIC_FEATURES,
    PRIORITY_CLASSES,
    normalize_observation,
)

BASE_DIR = Path(__file__).resolve().parent
ARTIFACTS_DIR = BASE_DIR / "artifacts"
_DEV_DEFAULT_ML_KEY = "civicpriority-internal-ml-key-2026"
_INSECURE_PLACEHOLDER_KEYS = {
    "",
    _DEV_DEFAULT_ML_KEY,
    "civicpriority-internal-ml-key-dev",
    "change-this-internal-ml-key",
    "test-ml-key",
}
INTERNAL_ML_API_KEY = os.environ.get("INTERNAL_ML_API_KEY", _DEV_DEFAULT_ML_KEY)


def is_production_mode() -> bool:
    return (
        os.environ.get("RENDER", "").strip().lower() in ("1", "true", "yes")
        or os.environ.get("ENVIRONMENT", "").strip().lower() == "production"
        or os.environ.get("APP_ENV", "").strip().lower() == "production"
        or os.environ.get("NODE_ENV", "").strip().lower() == "production"
        or os.environ.get("ML_REQUIRE_SECURE_KEY", "").strip().lower() in ("1", "true", "yes")
    )


def resolve_expected_internal_key() -> str:
    configured = os.environ.get("INTERNAL_ML_API_KEY", "").strip()
    if is_production_mode():
        if not configured or configured in _INSECURE_PLACEHOLDER_KEYS or len(configured) < 16:
            raise RuntimeError(
                "A secure INTERNAL_ML_API_KEY (at least 16 characters, non-default) is required in production."
            )
        return configured
    return configured or _DEV_DEFAULT_ML_KEY

app = FastAPI(
    title="CivicPriority AI ML Service",
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
)

STATE: Dict[str, Any] = {
    "loaded": False,
    "rf_bundle": None,
    "dt_bundle": None,
    "metrics_report": None,
    "explainer": None,
}


def load_artifacts() -> None:
    rf_path = ARTIFACTS_DIR / "rf_bundle.joblib"
    dt_path = ARTIFACTS_DIR / "dt_bundle.joblib"
    metrics_path = ARTIFACTS_DIR / "metrics_report.json"

    if rf_path.exists():
        STATE["rf_bundle"] = joblib.load(rf_path)
        rf_clf = STATE["rf_bundle"]["pipeline"].named_steps["classifier"]
        STATE["explainer"] = shap.TreeExplainer(rf_clf)
    if dt_path.exists():
        STATE["dt_bundle"] = joblib.load(dt_path)
    if metrics_path.exists():
        with open(metrics_path, "r", encoding="utf-8") as f:
            STATE["metrics_report"] = json.load(f)
    STATE["loaded"] = STATE["rf_bundle"] is not None


@app.on_event("startup")
def on_startup() -> None:
    resolve_expected_internal_key()
    load_artifacts()


def verify_internal_key(x_internal_ml_key: Optional[str] = Header(default=None)) -> None:
    try:
        expected = resolve_expected_internal_key()
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not x_internal_ml_key or not hmac.compare_digest(x_internal_ml_key, expected):
        raise HTTPException(status_code=403, detail="Forbidden: invalid internal ML key.")


class PredictRequest(BaseModel):
    observations: Dict[str, Any] = Field(default_factory=dict)
    days_unresolved: Optional[float] = 0.0


class DbscanPoint(BaseModel):
    incident_id: int
    incident_code: str
    category: str
    priority: str
    latitude: float
    longitude: float


class DbscanRequest(BaseModel):
    points: List[DbscanPoint] = Field(default_factory=list)
    eps_km: float = Field(default=0.4, gt=0.02, le=10.0)
    min_samples: int = Field(default=3, ge=2, le=20)


def prepare_dataframe(observations: Dict[str, Any], days_unresolved: Optional[float]) -> tuple[pd.DataFrame, List[str]]:
    merged = dict(observations or {})
    if "days_unresolved" not in merged and days_unresolved is not None:
        merged["days_unresolved"] = days_unresolved

    norm = normalize_observation(merged)
    missing_warnings = []
    for col in CATEGORICAL_FEATURES:
        if norm[col] == "unknown":
            missing_warnings.append(f"Missing or unknown observation: {FEATURE_LABELS.get(col, col)}")
    for col in NUMERIC_FEATURES:
        if np.isnan(norm[col]):
            missing_warnings.append(f"Missing numeric observation: {FEATURE_LABELS.get(col, col)}")

    df = pd.DataFrame([norm], columns=ALL_FEATURES)
    return df, missing_warnings


def compute_shap_contributions(df: pd.DataFrame, predicted_class: str) -> Dict[str, Any]:
    bundle = STATE["rf_bundle"]
    explainer = STATE["explainer"]
    pipeline = bundle["pipeline"]
    preprocessor = pipeline.named_steps["preprocessor"]
    classes = list(pipeline.named_steps["classifier"].classes_)
    feature_names = bundle["feature_names"]

    X_proc = preprocessor.transform(df)
    shap_vals = explainer.shap_values(X_proc)

    class_idx = classes.index(predicted_class)
    # Handle both shap <=0.44 list-of-arrays and shap >=0.45 3D ndarray (n_samples, n_features, n_classes)
    if isinstance(shap_vals, list):
        vec = np.asarray(shap_vals[class_idx][0], dtype=float)
        base_val = float(np.asarray(explainer.expected_value)[class_idx])
    else:
        arr = np.asarray(shap_vals, dtype=float)
        if arr.ndim == 3:
            vec = arr[0, :, class_idx]
        else:
            vec = arr[0, :]
        exp_arr = np.asarray(explainer.expected_value, dtype=float).ravel()
        base_val = float(exp_arr[class_idx] if len(exp_arr) > class_idx else exp_arr[0])

    # Aggregate one-hot encoded feature contributions back to source input features
    grouped: Dict[str, float] = defaultdict(float)
    for fname, val in zip(feature_names, vec):
        if fname.startswith("cat__"):
            rest = fname[5:]
            matched = next((c for c in CATEGORICAL_FEATURES if rest.startswith(c + "_")), rest)
            grouped[matched] += float(val)
        elif fname.startswith("num__"):
            rest = fname[5:].replace("missingindicator_", "")
            grouped[rest] += float(val)
        else:
            grouped[fname] += float(val)

    norm_row = df.iloc[0].to_dict()
    contributions = []
    for feat in ALL_FEATURES:
        contrib = round(float(grouped.get(feat, 0.0)), 4)
        obs_val = norm_row.get(feat)
        if isinstance(obs_val, float) and np.isnan(obs_val):
            obs_display = "unknown"
        else:
            obs_display = obs_val
        contributions.append(
            {
                "feature": feat,
                "label": FEATURE_LABELS.get(feat, feat),
                "observed_value": obs_display,
                "shap_contribution": contrib,
                "direction": "increases_priority" if contrib > 0.005 else ("decreases_priority" if contrib < -0.005 else "neutral"),
            }
        )

    contributions.sort(key=lambda x: abs(x["shap_contribution"]), reverse=True)
    return {
        "explainer_method": "SHAP TreeExplainer",
        "target_class": predicted_class,
        "base_value": round(base_val, 4),
        "contributions": contributions,
    }


@app.get("/health")
def health():
    return {
        "status": "ok" if STATE["loaded"] else "artifacts_missing",
        "loaded": STATE["loaded"],
        "rf_version": STATE["rf_bundle"]["version"] if STATE["rf_bundle"] else None,
        "dt_version": STATE["dt_bundle"]["version"] if STATE["dt_bundle"] else None,
        "shap_ready": STATE["explainer"] is not None,
    }


@app.post("/predict", dependencies=[Depends(verify_internal_key)])
def predict(req: PredictRequest):
    if not STATE["loaded"]:
        raise HTTPException(status_code=503, detail="ML artifacts not loaded.")

    df, missing_warnings = prepare_dataframe(req.observations, req.days_unresolved)
    pipeline = STATE["rf_bundle"]["pipeline"]
    classes = list(pipeline.named_steps["classifier"].classes_)
    probs = pipeline.predict_proba(df)[0]
    prob_map = {cls: round(float(p), 4) for cls, p in zip(classes, probs)}
    pred_class = str(pipeline.predict(df)[0])

    # Ensure all 4 classes appear in output dict
    ordered_probs = {cls: prob_map.get(cls, 0.0) for cls in PRIORITY_CLASSES}

    return {
        "predicted_class": pred_class,
        "class_probabilities": ordered_probs,
        "probability_note": (
            "Class probabilities are Random Forest model outputs trained on synthetic "
            "engineering scenarios; they are NOT probabilities of physical accidents or structural collapse."
        ),
        "model_version": STATE["rf_bundle"]["version"],
        "input_observations": df.iloc[0].where(pd.notna(df.iloc[0]), None).to_dict(),
        "missing_data_warnings": missing_warnings,
    }


@app.post("/explain", dependencies=[Depends(verify_internal_key)])
def explain(req: PredictRequest):
    if not STATE["loaded"] or STATE["explainer"] is None:
        raise HTTPException(status_code=503, detail="SHAP explainer not loaded.")

    df, missing_warnings = prepare_dataframe(req.observations, req.days_unresolved)
    pipeline = STATE["rf_bundle"]["pipeline"]
    classes = list(pipeline.named_steps["classifier"].classes_)
    probs = pipeline.predict_proba(df)[0]
    prob_map = {cls: round(float(p), 4) for cls, p in zip(classes, probs)}
    pred_class = str(pipeline.predict(df)[0])
    ordered_probs = {cls: prob_map.get(cls, 0.0) for cls in PRIORITY_CLASSES}

    shap_result = compute_shap_contributions(df, pred_class)

    return {
        "predicted_class": pred_class,
        "class_probabilities": ordered_probs,
        "model_version": STATE["rf_bundle"]["version"],
        "missing_data_warnings": missing_warnings,
        "shap": shap_result,
    }


@app.post("/spatial/dbscan", dependencies=[Depends(verify_internal_key)])
def spatial_dbscan(req: DbscanRequest):
    if len(req.points) < req.min_samples:
        return {
            "sufficient_data": False,
            "message": (
                f"Insufficient distinct eligible incidents ({len(req.points)}) to form a cluster "
                f"with min_samples={req.min_samples}."
            ),
            "eps_km": req.eps_km,
            "min_samples": req.min_samples,
            "clusters": [],
            "noise_incident_codes": [p.incident_code for p in req.points],
        }

    coords_rad = np.radians([[p.latitude, p.longitude] for p in req.points])
    eps_rad = req.eps_km / 6371.0
    clustering = DBSCAN(eps=eps_rad, min_samples=req.min_samples, metric="haversine").fit(coords_rad)
    labels = clustering.labels_

    cluster_groups: Dict[int, List[DbscanPoint]] = defaultdict(list)
    noise_codes: List[str] = []
    for point, label in zip(req.points, labels):
        if int(label) == -1:
            noise_codes.append(point.incident_code)
        else:
            cluster_groups[int(label)].append(point)

    if not cluster_groups:
        return {
            "sufficient_data": False,
            "message": (
                f"No spatial clusters detected among {len(req.points)} distinct incidents "
                f"within {req.eps_km} km (min_samples={req.min_samples})."
            ),
            "eps_km": req.eps_km,
            "min_samples": req.min_samples,
            "clusters": [],
            "noise_incident_codes": noise_codes,
        }

    clusters_out = []
    for cid, members in sorted(cluster_groups.items()):
        lats = [m.latitude for m in members]
        lngs = [m.longitude for m in members]
        centroid_lat = float(np.mean(lats))
        centroid_lng = float(np.mean(lngs))

        # Approximate radius from centroid in meters
        max_dist_m = 0.0
        for m in members:
            dlat = np.radians(m.latitude - centroid_lat)
            dlng = np.radians(m.longitude - centroid_lng)
            a = np.sin(dlat / 2) ** 2 + np.cos(np.radians(centroid_lat)) * np.cos(np.radians(m.latitude)) * np.sin(dlng / 2) ** 2
            dist_m = 6371000.0 * 2 * np.arctan2(np.sqrt(a), np.sqrt(1 - a))
            if dist_m > max_dist_m:
                max_dist_m = float(dist_m)

        cat_counts = dict(Counter(m.category for m in members))
        sev_counts = dict(Counter(m.priority for m in members))

        clusters_out.append(
            {
                "cluster_id": cid + 1,
                "incident_count": len(members),
                "incident_ids": [m.incident_id for m in members],
                "incident_codes": [m.incident_code for m in members],
                "centroid": {"latitude": round(centroid_lat, 7), "longitude": round(centroid_lng, 7)},
                "approx_radius_m": round(max(60.0, max_dist_m + 35.0), 1),
                "category_distribution": cat_counts,
                "severity_distribution": sev_counts,
                "suggested_action": (
                    f"Schedule grouped field inspection across {len(members)} distinct nearby incidents "
                    "(spatial concentration does not imply a single identical defect)."
                ),
            }
        )

    return {
        "sufficient_data": True,
        "disclaimer": (
            "DBSCAN identifies geographical concentration among distinct verified/confirmed incidents; "
            "it does not establish causation, future failure, or identical defect root cause."
        ),
        "eps_km": req.eps_km,
        "min_samples": req.min_samples,
        "clusters": clusters_out,
        "noise_incident_codes": noise_codes,
    }


@app.get("/models/comparison", dependencies=[Depends(verify_internal_key)])
def models_comparison():
    if not STATE["metrics_report"]:
        raise HTTPException(status_code=503, detail="Evaluation report not available.")
    return STATE["metrics_report"]
