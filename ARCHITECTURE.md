# CivicPriority AI — System Architecture

**Tagline:** Beyond complaints. Before failures.  
**Problem Statement:** Evidence-Based Public-Infrastructure Maintenance

---

## 1. High-Level Architecture
CivicPriority AI uses a decoupled three-tier architecture designed for transparency, auditability, and graceful degradation:

1. **Frontend (`frontend/`)**
   - Vanilla HTML5, CSS3, ES Modules JavaScript, served statically by Express alongside local vendored copies (`/vendor/*`) of `Leaflet`, `Leaflet.markercluster`, `Leaflet.heat`, `Chart.js`, `Lucide`, `GSAP`, and `Three.js` for offline resilience.
   - **Landing Page (`index.html`)**: Role launchers, synthetic scope disclosure, GSAP clip-path reveals, optional Three.js abstract node visual with SVG fallback, and desktop-only cursor grid reveal.
   - **Role-Scoped Workspaces (`app.html`)**:
     - **Citizen Portal (`citizenPortal.js`)**: GeoVerify 5-method location picker, category-specific observation schemas, photo EXIF inspection, nearby incidents, repair feedback & reopen requests.
     - **Ward Officer Command Center (`officerCommandCenter.js`)**: Map-first 9-layer GIS workspace (India overview -> Karnataka -> Fictional Ward 42), right inspector drawer with SHAP local feature charts, Silent Zone Intelligence, What-If Simulator, Crew & Resource Scheduler, Audit & Fairness alerts, and Nagrik Mitra assistant.
     - **Field Worker Portal (`workerPortal.js`)**: Assigned task queue, Method E coordinate verification, before/after repair submission (cannot independently close incidents), proactive field defect discovery.

2. **Main Application Backend (`backend/`)**
   - Node.js + Express.js REST API (`backend/app.js`, `backend/server.js`).
   - Security middleware: `helmet`, `express-session`, `bcrypt` password hashing, synchronizer CSRF tokens (`X-CSRF-Token`), `express-rate-limit`, `multer` upload limits (5 MB, JPEG/PNG/WebP), and server-side RBAC (`citizen`, `ward_officer`, `field_worker`).
   - Modular domain services under `backend/modules/`:
     - `auth/` — Registration (citizen-only), login, session regeneration, logout.
     - `reporting/` — Citizen & officer intake, category observations, `other_unknown` manual review routing, evidence SHA-256 hashing & public EXIF stripping (`backend/utils/exif.js`).
     - `geolocation/` — GeoVerify validation, point-in-polygon ward boundary detection (`backend/utils/geo.js`) without silent coordinate shifting, Method A–E handling, immutable `location_verifications`.
     - `geocoding/` — OpenStreetMap Nominatim client with global >=1.1s request throttle, in-memory TTL cache, identifying User-Agent, no keystroke autocomplete, and offline demo landmark fallback.
     - `duplicates/` — Multi-factor duplicate candidate detection (asset ID, category, issue type, Haversine distance, time window, SHA-256 image hash) & officer merge preserving all `citizen_reports`.
     - `safety/` — Deterministic safety & essential-access rule engine taking strict precedence over ML outputs.
     - `ai/` — FastAPI client with timeout + visibly labelled rule-based fallback mode when ML service is unavailable.
     - `priority/` — 9-step hybrid priority engine, `days_unresolved` tie-breaker (excluding `report_count`), and read-only What-If Simulator.
     - `proactive/` — Silent Zone Intelligence scoring overdue/uninspected assets even at zero citizen complaints.
     - `spatial/` — 9-layer GIS aggregator and DBSCAN proxy (with JS Haversine fallback).
     - `crews/` — Greedy crew & budget allocator (emergencies never delayed for travel batching), assignment, and officer repair verification gate.
     - `audit/` — Append-only `audit_logs`, mandatory override/deferral justification, and accountability/fairness alerts.
     - `assistant/` — Nagrik Mitra deterministic data-grounded query router over live MySQL records.

3. **Internal Python ML Microservice (`ml_service/`)**
   - FastAPI + Uvicorn (`127.0.0.1:8001`), protected by `X-Internal-ML-Key` header.
   - `generate_dataset.py` & `train_models.py`: Group-isolated synthetic dataset (`7,500` records, seed `42`), `ColumnTransformer` + `RandomForestClassifier` (primary) + `DecisionTreeClassifier` (baseline), saved with `joblib`.
   - `app.py`: `/health`, `/predict`, `/explain` (`shap.TreeExplainer` aggregated to source features), `/spatial/dbscan` (Haversine distance in radians), `/models/comparison`.

4. **Database (`backend/db/schema.sql`)**
   - Normalized MySQL InnoDB schema across 18 tables with foreign keys, check constraints, indexes, and ACID transactions.

---

## 2. Primary API Endpoints
| Group | Method & Path | Role Access | Purpose |
|---|---|---|---|
| Auth | `GET /api/auth/csrf-token`, `POST /api/auth/login`, `POST /api/auth/register`, `POST /api/auth/logout`, `GET /api/auth/me` | Public / Auth | Session + CSRF + RBAC auth |
| GeoVerify & GIS | `GET /api/ward`, `GET /api/geocoding/search`, `GET /api/geocoding/reverse`, `POST /api/geoverify/inspect-photo`, `POST /api/incidents/:id/location-verify` | Auth / Officer+Worker | Ward metadata, throttled geocoding, EXIF inspection, Method E verification |
| Reporting & Duplicates | `POST /api/incidents`, `GET /api/incidents/my`, `GET /api/incidents/nearby`, `GET /api/incidents/:id`, `POST /api/incidents/:id/feedback`, `POST /api/incidents/:id/reopen`, `GET /api/incidents/:id/duplicates`, `POST /api/incidents/:id/merge` | Auth / Officer | Reporting, tracking, feedback, duplicate merge |
| Priority & What-If | `GET /api/priority/ml-health`, `GET /api/priority/models/comparison`, `POST /api/priority/recompute-all`, `POST /api/priority/incidents/:id/evaluate`, `GET /api/priority/queue`, `POST /api/priority/what-if`, `POST /api/priority/what-if/apply` | Auth / Officer | Hybrid RF+Safety evaluation, SHAP, read-only What-If simulation |
| Silent Zones & Spatial | `GET /api/proactive/silent-zones`, `POST /api/proactive/schedule`, `GET /api/spatial/map-layers`, `POST /api/spatial/dbscan` | Officer+Worker / Officer | Proactive asset scoring, 9 GIS layers, DBSCAN hotspots |
| Crews & Field Worker | `GET /api/crews`, `PATCH /api/crews/:id/status`, `POST /api/crews/schedule-recommendations`, `POST /api/crews/assign`, `POST /api/crews/repairs/:repairId/verify`, `GET /api/worker/tasks`, `POST /api/worker/tasks/:assignmentId/submit-repair`, `POST /api/worker/inspections/:assetId/record` | Officer / Worker | Greedy scheduling, repair submission & officer approval gate |
| Accountability & Assistant | `GET /api/dashboard/summary`, `POST /api/audit/incidents/:id/override`, `GET /api/audit/accountability`, `GET /api/audit/logs`, `GET /api/assistant/presets`, `POST /api/assistant/query` | Auth / Officer | Live KPIs, overrides, audit trail, Nagrik Mitra queries |
