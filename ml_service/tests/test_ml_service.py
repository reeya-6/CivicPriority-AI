import os
from pathlib import Path
import sys
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import app, load_artifacts

os.environ["INTERNAL_ML_API_KEY"] = "test-ml-key"
load_artifacts()
client = TestClient(app)
HEADERS = {"X-Internal-ML-Key": "test-ml-key"}


def test_health_endpoint():
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["loaded"] is True
    assert data["shap_ready"] is True


def test_internal_key_required():
    resp = client.post("/predict", json={"observations": {}})
    assert resp.status_code == 403


def test_predict_and_shap_explanation_are_real():
    payload = {
        "observations": {
            "category": "public_buildings",
            "damage_severity": "high",
            "observed_functional_condition": "severely_impaired",
            "safety_risk": "high",
            "pedestrian_exposure": "high",
            "vehicle_exposure": "moderate",
            "essential_service_dependency": "critical",
            "accessibility_obstruction": "severe",
            "usable_alternative_access": "unknown",
            "seasonal_exposure": "heavy_rainfall",
            "days_unresolved": 2,
            "previous_maintenance_attempts": 0,
        }
    }
    pred_resp = client.post("/predict", json=payload, headers=HEADERS)
    assert pred_resp.status_code == 200
    pred = pred_resp.json()
    assert pred["predicted_class"] in ("Critical", "High", "Medium", "Low")
    assert abs(sum(pred["class_probabilities"].values()) - 1.0) < 0.02
    assert "NOT probabilities of physical accidents" in pred["probability_note"]

    exp_resp = client.post("/explain", json=payload, headers=HEADERS)
    assert exp_resp.status_code == 200
    exp = exp_resp.json()
    assert exp["shap"]["explainer_method"] == "SHAP TreeExplainer"
    contribs = exp["shap"]["contributions"]
    assert len(contribs) == 12
    assert any(abs(c["shap_contribution"]) > 0.001 for c in contribs)


def test_dbscan_clustering_and_insufficient_data():
    # Insufficient points
    low_resp = client.post(
        "/spatial/dbscan",
        json={
            "points": [
                {"incident_id": 1, "incident_code": "INC-1", "category": "roads", "priority": "High", "latitude": 12.978, "longitude": 77.634}
            ],
            "eps_km": 0.4,
            "min_samples": 3,
        },
        headers=HEADERS,
    )
    assert low_resp.status_code == 200
    assert low_resp.json()["sufficient_data"] is False

    # Cluster of 3 nearby road defects + 1 distant outlier
    cluster_resp = client.post(
        "/spatial/dbscan",
        json={
            "points": [
                {"incident_id": 1, "incident_code": "INC-1", "category": "roads", "priority": "Medium", "latitude": 12.9782, "longitude": 77.6342},
                {"incident_id": 2, "incident_code": "INC-2", "category": "roads", "priority": "Medium", "latitude": 12.9791, "longitude": 77.6348},
                {"incident_id": 3, "incident_code": "INC-3", "category": "roads", "priority": "High", "latitude": 12.9774, "longitude": 77.6352},
                {"incident_id": 4, "incident_code": "INC-4", "category": "roads", "priority": "Low", "latitude": 12.9702, "longitude": 77.6484},
            ],
            "eps_km": 0.35,
            "min_samples": 3,
        },
        headers=HEADERS,
    )
    assert cluster_resp.status_code == 200
    data = cluster_resp.json()
    assert data["sufficient_data"] is True
    assert len(data["clusters"]) == 1
    assert data["clusters"][0]["incident_count"] == 3
    assert "INC-4" in data["noise_incident_codes"]


def test_model_comparison_metrics_present():
    resp = client.get("/models/comparison", headers=HEADERS)
    assert resp.status_code == 200
    data = resp.json()
    assert data["split_sizes"]["total"] == 7500
    assert data["random_forest"]["test"]["accuracy"] > 0.5
    assert data["decision_tree"]["test"]["accuracy"] > 0.5


def test_decision_tree_artifact_loaded_and_predicts():
    from app import STATE, prepare_dataframe

    dt_bundle = STATE["dt_bundle"]
    assert dt_bundle is not None
    assert dt_bundle["version"] == "dt-baseline-v1.0"
    df, _ = prepare_dataframe(
        {
            "category": "roads",
            "damage_severity": "severe",
            "observed_functional_condition": "hazardous",
            "safety_risk": "critical",
            "pedestrian_exposure": "high",
            "vehicle_exposure": "high",
            "essential_service_dependency": "high",
            "accessibility_obstruction": "severe",
            "usable_alternative_access": "none",
            "seasonal_exposure": "heavy_rainfall",
            "days_unresolved": 5,
            "previous_maintenance_attempts": 1,
        },
        5,
    )
    pred = str(dt_bundle["pipeline"].predict(df)[0])
    assert pred in ("Critical", "High", "Medium", "Low")


def test_production_requires_secure_internal_key(monkeypatch):
    from app import on_startup

    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("INTERNAL_ML_API_KEY", "civicpriority-internal-ml-key-2026")
    with pytest.raises(RuntimeError):
        on_startup()

    misconf = client.post("/predict", json={"observations": {}}, headers={"X-Internal-ML-Key": "civicpriority-internal-ml-key-2026"})
    assert misconf.status_code == 503

    monkeypatch.setenv("INTERNAL_ML_API_KEY", "short")
    with pytest.raises(RuntimeError):
        on_startup()

    strong_key = "prod-civicpriority-render-secret-9f3a2c"
    monkeypatch.setenv("INTERNAL_ML_API_KEY", strong_key)
    on_startup()

    denied = client.post("/predict", json={"observations": {}}, headers=HEADERS)
    assert denied.status_code == 403

    allowed = client.post("/predict", json={"observations": {}}, headers={"X-Internal-ML-Key": strong_key})
    assert allowed.status_code == 200
