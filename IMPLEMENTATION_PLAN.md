# CivicPriority AI — Implementation Plan

**Tagline:** Beyond complaints. Before failures.  
**Problem Statement:** Evidence-Based Public-Infrastructure Maintenance  
**Demonstration Scope:** Fictional Karnataka Ward (*Ward 42 — Indiranagar-East Demo Ward, Bengaluru Urban*) with clearly labelled synthetic data.

---

## Environment & Stack Decisions
- **Node.js:** `v26.13.1` (`npm.cmd 11.20.0`) with Express.js, `mysql2`, `express-session`, `bcrypt`, `multer`, `helmet`, `csurf`/double-submit CSRF token, `express-rate-limit`.
- **Database:** Normalized MySQL schema (`backend/db/schema.sql`) using InnoDB, foreign keys, indexes, check constraints, and transactions. Supports external MySQL via `.env` (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`) and an optional local embedded MySQL server (`USE_EMBEDDED_MYSQL=true` via `mysql-memory-server`) for self-contained testing and demos on machines without a pre-installed MySQL daemon.
- **Python AI/ML Service:** Python `3.15.2` (`.venv`) with `scikit-learn`, `pandas`, `numpy`, `shap`, `joblib`, `fastapi`, `uvicorn`, `pytest`.
- **Frontend:** Vanilla HTML5, CSS3, ES Modules JS, `leaflet`, `leaflet.markercluster`, `leaflet.heat`, `chart.js`, `lucide`, `gsap`, `three` served locally from `/vendor` for full offline resilience, plus local schematic GeoJSON ward map fallback.

---

## Phased Delivery Schedule

### Phase 1: Database, Authentication, Backend Foundation & Seed Data
- Create normalized MySQL schema (`schema.sql`) covering all 18 required tables.
- Implement Node.js config, DB pool, session store, bcrypt authentication, CSRF protection, rate limiting, and strict RBAC (`citizen`, `ward_officer`, `field_worker`).
- Seed fictional Karnataka Ward 42 GeoJSON boundary, ~30 registered infrastructure assets (including zero-complaint overdue public building), 12+ mandatory incidents across 3 demonstration zones, 5 maintenance crews, and historical inspection/repair records.
- Verify schema creation, seed consistency, auth, and RBAC with Jest + Supertest.

### Phase 2: GeoVerify Location Selection, Map Integration & Incident Reporting
- Implement GeoVerify 5-method location intake (Method A onsite GPS, Method B remote map pin/search, Method C EXIF photo suggestion with explicit confirmation, Method D landmark-assisted approximate reporting, Method E field verification).
- Implement outside-ward detection without silent coordinate shifting.
- Implement server-side Nominatim geocoding proxy with >=1s global throttle, caching, identifying User-Agent, and offline fallback.
- Implement citizen complaint submission with category-specific fields, `other_unknown` manual review routing, Multer upload limits, SHA-256 hashing, EXIF GPS extraction, and public EXIF metadata stripping.
- Implement duplicate suggestion & officer merge preserving all underlying citizen reports.

### Phase 3: Synthetic Dataset, Random Forest, Decision Tree & FastAPI Integration
- Generate 7,500 reproducible synthetic examples (seed 42) across all 5 categories with documented label-generation policy, missing values, accessibility traps, and scenario-grouped train/val/test splits to prevent leakage.
- Train Random Forest Classifier and Decision Tree Classifier baseline on the same preprocessing pipeline and save via Joblib.
- Compute real held-out test metrics (Accuracy, Precision, Recall, Macro F1, per-class recall, Critical recall, confusion matrix) and export comparison report.
- Build FastAPI internal ML service (`/health`, `/predict`, `/explain`, `/spatial/dbscan`, `/models/comparison`) secured by `X-Internal-ML-Key`.

### Phase 4: Hybrid Priority Engine, Emergency Overrides & SHAP Explanations
- Implement 9-step hybrid priority engine with mandatory deterministic safety triggers taking precedence over ML output.
- Implement transparent rule-based fallback mode with visible UI/API indicator when FastAPI ML service is offline.
- Integrate SHAP `TreeExplainer` explanations separating ML feature contributions from safety rule overrides and missing-data warnings.
- Run priority calculation for all seeded incidents and verify via Jest + Pytest.

### Phase 5: Officer Dashboard, Silent Zone Intelligence, DBSCAN & What-If Simulator
- Build dark/light municipal command center UI (`deep navy / slate / teal / cyan`) with map-first layout, top live DB KPI bar, left nav, center 9-layer GIS map (India -> Karnataka -> Ward 42 + schematic offline fallback), and right inspector drawer.
- Implement Silent Zone Intelligence engine and dashboard (mandatory zero-complaint overdue public building demo).
- Implement DBSCAN hotspot analysis on distinct verified/confirmed incidents using Haversine distance in radians.
- Implement "Why This Site Before That One?" What-If Simulator (Market Pothole 12 reports vs Flooded Clinic Entrance 1 report) with genuine non-mutating recalculation and animated queue transition.

### Phase 6: Field Worker Workflow, Audit Trail, Crew Allocation & Repair Verification
- Implement Field Worker portal (assigned tasks, inspection instructions, Method E coordinate verification, before/after photo upload, proactive defect discovery, submit for officer approval without independent closure).
- Implement greedy crew & resource scheduler (emergency never delayed for travel optimization, nearby task grouping, explicit resource-unavailable escalation).
- Implement append-only audit trail, officer overrides/deferrals requiring justification, and accountability & fairness alerts.

### Phase 7: Nagrik Mitra Decision Assistant & Selective UI Animations
- Implement deterministic data-grounded Nagrik Mitra query assistant answering 9+ operational questions with links to real DB records.
- Apply selective GSAP animations (clip-path reveals, object click momentum, genie-inspired drawer expansion, animated priority transition, subtle liquid cursor reveal on landing page, optional lightweight Three.js hero visual) respecting `prefers-reduced-motion` and disabled during emergency workflows.

### Phase 8: End-to-End Browser Testing, Integration & Documentation
- Run full Jest + Supertest + Pytest suite covering all 26 mandatory test scenarios.
- Run Playwright / browser verification across desktop and mobile viewports.
- Finalize `ARCHITECTURE.md`, `TEST_REPORT.md`, `KNOWN_LIMITATIONS.md`, `PROGRESS.md`, `README.md`, and live demo script.
