# CivicPriority AI — Automated & Integration Test Report

All tests below were executed after the final code edits. No assertions were skipped or weakened.

---

## 1. Python ML & FastAPI Test Suite (`npm run test:ml`)
**Command:** `.venv\Scripts\python.exe -m pytest ml_service/tests -v`  
**Result:** **5 passed, 0 failed** (1.77s)

| Test Case | Outcome | What It Verifies |
|---|---|---|
| `test_health_endpoint` | PASSED | FastAPI loads Random Forest, Decision Tree, and SHAP TreeExplainer cleanly |
| `test_internal_key_required` | PASSED | Internal ML endpoints reject requests missing `X-Internal-ML-Key` with HTTP 403 |
| `test_predict_and_shap_explanation_are_real` | PASSED | Random Forest predictions, probability sum ~1.0, non-accident disclaimer, and real 12-feature SHAP contributions |
| `test_dbscan_clustering_and_insufficient_data` | PASSED | Haversine DBSCAN in radians handles insufficient data honestly and clusters 3 nearby defects while marking outlier as noise |
| `test_model_comparison_metrics_present` | PASSED | Held-out synthetic split (`7,500` total records) comparison report is available |

### Measured Held-Out Synthetic Test Metrics (`test_samples = 1,504`, Group-Isolated)
> **Disclaimer:** Computed on synthetic engineering scenarios (`ml_service/data/synthetic_incidents.csv`, seed `42`). Does not establish real-world municipal effectiveness.

| Metric | Random Forest (`rf-civicpriority-v1.0`) | Decision Tree Baseline (`dt-baseline-v1.0`) |
|---|---|---|
| Accuracy | 0.8132 (81.32%) | 0.7194 (71.94%) |
| Macro Precision | 0.8348 | 0.7293 |
| Macro Recall | 0.8227 | 0.7360 |
| Macro F1-score | 0.8234 | 0.7311 |
| Critical Recall | 0.8554 | 0.8187 |

---

## 2. Node.js Backend, MySQL & Workflow Test Suite (`npm test`)
**Command:** `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --forceExit`  
**Result:** **4 suites passed, 16 passed, 0 failed** (97.844s against embedded MySQL 8.0)

| Suite | Tests Passed | Verified Coverage |
|---|---|---|
| `backend/tests/phase1.auth.test.js` | 3 / 3 | Ward 42 seed (30 assets, 5 crews, 15 incidents, 12 linked reports on `INC-2026-001`, 0-complaint `AST-PB-001`), citizen-only registration, CSRF protection, officer & worker RBAC |
| `backend/tests/phase2.geoverify.test.js` | 5 / 5 | Remote home map pin (Method B), poor GPS accuracy warning + outside-ward preservation without silent clamping, no-EXIF photo, photo EXIF conflict detection + public EXIF stripping, `other_unknown` manual review routing, Nominatim offline local fallback |
| `backend/tests/phase4.priority.test.js` | 3 / 3 | Serious clinic complaint (`INC-2026-002`, 1 report) outranking 12-report market pothole (`INC-2026-001`), unverified exposed live wires (`INC-2026-004`) & uncovered drain (`INC-2026-003`) emergency overrides, missing data non-downgrade, visibly labelled fallback mode, non-mutating What-If simulation, stair-only rejection |
| `backend/tests/phase5_6_7.workflows.test.js` | 5 / 5 | Silent Zone zero-complaint `AST-PB-001` detection & proactive scheduling, DBSCAN on distinct incidents (3 road defects, not 12+ duplicates), duplicate merge preserving all reports, justification-required override + repeated deferral alert, field worker repair submission -> `awaiting_verification` (cannot self-close) -> officer verification, Nagrik Mitra live DB answers |

---

## 3. Live Integrated Stack Probe (`live_probe.js`)
Executed simultaneously with Uvicorn (`127.0.0.1:8001`), Express (`127.0.0.1:3099`), and MySQL 8.0:
- `/api/health` -> `ok`, `/health` -> `loaded: true`, `shap_ready: true`
- `/index.html`, `/app.html`, `/vendor/leaflet/leaflet.js` -> HTTP `200`
- Live ML + SHAP recomputation across 14 active incidents -> `liveMlUsed: true`, `shapPresentOnLiveMl: true`
- Live What-If Simulator (`INC-2026-002` with `accessible_alternative_confirmed_open`) -> `mutatedDatabase: false`, `rankingShifted: true` (`Critical` -> `Medium`)
- Silent Zones (`AST-PB-001`, 0 complaints) -> `overdueCount: 15`
- Live FastAPI DBSCAN on `roads` -> `sufficientData: true`, `fallbackMode: false`, `clusters: 1`

---

## 4. Scope Not Executed in Automated Run
- Full headless browser click-through (Playwright) across mobile/desktop viewports was not run separately; frontend pages and static vendor bundles were verified via HTTP `200` delivery and live API integration, while responsive layouts and reduced-motion rules are implemented in `frontend/css/styles.css` and `frontend/js/`.
