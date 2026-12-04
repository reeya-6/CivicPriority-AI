# CivicPriority AI — Machine Learning Audit & Validation Report

## 1. Real-World Validation Status
> **Real-world validation pending.** All trained models currently use synthetic engineering scenarios (`ml_service/data/synthetic_incidents.csv`, seed `42`). Synthetic metrics demonstrate pipeline mechanics and do not establish real-world municipal prediction accuracy.

---

## 2. Implemented Algorithms Audit
| Algorithm | File | Target | Trained? | Artifact | Endpoint | Limitations |
|---|---|---|---|---|---|---|
| **Random Forest Classifier** | `ml_service/train_models.py` | `priority_label` (`Critical`, `High`, `Medium`, `Low`) | Yes (7,500 synthetic rows, group-isolated) | `ml_service/artifacts/rf_bundle.joblib` | `POST /predict`, `POST /explain` | Synthetic data only; requires historical work-order calibration |
| **Decision Tree Classifier** | `ml_service/train_models.py` | `priority_label` (baseline) | Yes (same split) | `ml_service/artifacts/dt_bundle.joblib` | `GET /models/comparison` | Depth-8 interpretable baseline only |
| **SHAP TreeExplainer** | `ml_service/app.py` | Local feature attributions | Live on `rf_bundle.joblib` | — | `POST /explain` | Unavailable in offline rule-fallback mode |
| **DBSCAN (Haversine)** | `ml_service/app.py`, `spatialService.js` | Spatial hotspot clusters | Stateless per query | — | `POST /api/spatial/dbscan` | Measures spatial concentration only, not defect causality |

---

## 3. Measured Evaluation Results (`ml_service/artifacts/metrics_report.json`)
Dataset split (`GroupShuffleSplit` on `scenario_group` to prevent scenario leakage): **4,469 train / 1,527 validation / 1,504 held-out test** (`5,727` unique scenario groups).

### Random Forest (`rf-civicpriority-v1.0`)
- **Train:** Accuracy `0.9255`, Balanced Accuracy `0.9242`, Macro F1 `0.9267`, Critical Recall `0.9198`
- **Validation:** Accuracy `0.8324`, Balanced Accuracy `0.8290`, Macro F1 `0.8333`, Critical Recall `0.9119`
- **Held-Out Test (`1,504` rows):**
  - Accuracy: **0.8132** (81.32%)
  - Balanced Accuracy: **0.8227**
  - Macro Precision: **0.8348** | Macro Recall: **0.8227** | Macro F1: **0.8234**
  - Critical Recall: **0.8554**
  - Per-class Recall: Critical `0.8554`, High `0.7046`, Medium `0.8906`, Low `0.8402`
  - Per-class F1: Critical `0.8814`, High `0.7333`, Medium `0.7724`, Low `0.9064`
  - Confusion Matrix (`[Critical, High, Medium, Low]`): `[[420, 71, 0, 0], [42, 334, 98, 0], [0, 32, 285, 3], [0, 0, 35, 184]]`

### Decision Tree Baseline (`dt-baseline-v1.0`)
- **Train:** Accuracy `0.7756`, Balanced Accuracy `0.7850`, Macro F1 `0.7840`, Critical Recall `0.8535`
- **Validation:** Accuracy `0.7367`, Balanced Accuracy `0.7442`, Macro F1 `0.7423`, Critical Recall `0.8630`
- **Held-Out Test (`1,504` rows):**
  - Accuracy: **0.7194** (71.94%)
  - Balanced Accuracy: **0.7360**
  - Macro Precision: **0.7293** | Macro Recall: **0.7360** | Macro F1: **0.7311**
  - Critical Recall: **0.8187**
  - Per-class F1: Critical `0.8314`, High `0.6009`, Medium `0.6237`, Low `0.8682`

---

## 4. Pipeline Stage Distinction
- Implementation exists: **Yes**
- Model trained & loads cleanly: **Yes**
- Live inference & SHAP execute: **Yes** (verified via `/api/priority/model-test` and FastAPI `/explain`)
- Integrated with rule-based fallback: **Yes** (automatic deterministic fallback when FastAPI offline)
- Real-world municipal validation: **Pending** (requires historical verified municipal inspection/repair outcome records)
