# CivicPriority AI

**Tagline:** *Beyond complaints. Before failures.*  
**Problem Statement:** Evidence-Based Public-Infrastructure Maintenance

CivicPriority AI is an explainable, GIS-enabled municipal infrastructure decision-support prototype designed around practical Indian municipal challenges. Rather than operating as a popularity-driven complaint inbox, it separates citizen complaint volume from true infrastructure risk, combines Random Forest priority scoring + SHAP explanations with deterministic emergency safety overrides, verifies incident locations via **GeoVerify**, and surfaces neglected or uninspected assets via **Silent Zone Intelligence**.

---

## Key Capabilities
- **GeoVerify (5-Method Incident Location System):** Separates citizen device GPS from incident location, supports on-site GPS with accuracy check, remote map pinning without collecting home address, photo EXIF GPS suggestions with explicit confirmation, landmark-assisted approximate reporting, and field worker/officer Method E verification. Outside-ward pins are preserved without silent relocation.
- **Hybrid Safety & Explainable AI Engine:** Random Forest Classifier + Decision Tree baseline trained on 7,500 group-isolated synthetic records, SHAP `TreeExplainer` local explanations, and mandatory deterministic safety rules (exposed live wires, uncovered pedestrian drains, water contamination/essential leaks, severe step-free access obstructions). Visibly enters rule-based fallback mode if FastAPI is offline.
- **Silent Zone Intelligence:** Tracks overdue inspections and incomplete condition records across 30 municipal assets even when citizen complaints are zero (demonstrated by `AST-PB-001` — Ward 42 Community Library & Anganwadi Annex).
- **Why This Site Before That One? (What-If Simulator):** Interactive non-mutating simulator comparing a 12-report market pothole against a 1-report flooded clinic entrance, enforcing that stair-only entrances do not satisfy step-free accessibility.
- **DBSCAN Spatial Hotspots:** Haversine clustering in radians over distinct verified/confirmed incidents (excluding duplicate reports and location disputes).
- **Accountable Maintenance Workflows:** Field workers cannot independently close incidents; Ward Officers must verify before/after evidence, justify overrides/deferrals, and monitor accountability alerts.
- **Nagrik Mitra:** Deterministic, data-grounded civic decision assistant querying live database records and safety rules.

---

## Tech Stack
- **Frontend:** HTML5, CSS3, Modern ES Modules JS, Leaflet, Leaflet.markercluster, Leaflet.heat, Chart.js, Lucide Icons, GSAP, Three.js (optional hero visual).
- **Backend:** Node.js, Express.js, MySQL2, Multer, Express Session, bcrypt, Helmet, Rate Limit, CSRF protection.
- **AI/ML:** Python, FastAPI, Uvicorn, Scikit-learn (Random Forest, Decision Tree, DBSCAN), Pandas, NumPy, SHAP, Joblib.
- **Testing:** Jest, Supertest, Pytest.

---

## Installation & Setup

### 1. Node.js Dependencies
```bash
npm install
```

### 2. Python Virtual Environment & ML Training
```bash
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\python.exe -m pip install scikit-learn pandas numpy shap joblib fastapi uvicorn pytest httpx
.\.venv\Scripts\python.exe ml_service/generate_dataset.py
.\.venv\Scripts\python.exe ml_service/train_models.py
```

### 3. Environment Configuration
Copy `.env.example` to `.env`:
- If using an existing local MySQL 8.0+ server, set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, and `USE_EMBEDDED_MYSQL=false`.
- For self-contained demo/testing without a pre-installed MySQL daemon, set `USE_EMBEDDED_MYSQL=true`.

### 4. Startup Commands
Start the internal FastAPI ML microservice:
```bash
npm run ml:serve
```
In a second terminal, start the Node.js application server (auto-applies `schema.sql`, seeds Ward 42 demo data if empty, and computes initial priority decisions):
```bash
npm start
```
Open `http://127.0.0.1:3000` in your browser.

---

## Demo Login Credentials
| Role | Email | Password |
|---|---|---|
| Ward Officer | `officer@civicpriority.demo` | `DemoOfficer@123` |
| Citizen | `citizen@civicpriority.demo` | `DemoCitizen@123` |
| Field Worker (Roads/Civil) | `worker1@civicpriority.demo` | `DemoWorker@123` |
| Field Worker (Electrical/Water) | `worker2@civicpriority.demo` | `DemoWorker@123` |

---

## Running Automated Tests
```bash
# Python ML + FastAPI + SHAP + DBSCAN tests
npm run test:ml

# Node.js Backend + MySQL + RBAC + GeoVerify + Hybrid Priority + Workflow tests
npm test
```

---

## Live Demonstration Script (3–4 Minutes)
1. **Landing Page (`/`):** Point out synthetic Ward 42 Karnataka disclaimer and three role-scoped portals. Click **Launch Ward Officer Command Center**.
2. **Map-First Command Center:** Show India overview -> zoom into **Ward 42 Demo**, toggle the 9 GIS layers (highlight purple Proactive Recommendations vs red/orange incidents), and click `INC-2026-004` (Exposed live wires, unverified evidence -> automatically in Emergency Review as Critical).
3. **Explainable AI & Inspector:** Click `INC-2026-002` (Flooded clinic entrance, 1 report) to display Random Forest probabilities, mandatory safety rule trigger, and live **SHAP TreeExplainer** bar chart.
4. **What-If Simulator ("Why This Site Before That One?"):** Switch to **What-If Simulator**. Show `INC-2026-002` (1 report) outranking `INC-2026-001` (12 reports). Select *"Alternative entrance contains stairs"* -> stays Critical. Select *"Accessible alternative entrance confirmed open"* -> watch animated queue transition as access urgency drops without altering the database.
5. **Silent Zone Intelligence:** Switch to **Silent Zones**. Highlight `AST-PB-001` (Ward 42 Community Library & Anganwadi Annex) with **0 citizen complaints** and overdue inspection, displaying the advisory *"Zero complaints does not establish good infrastructure condition..."*, and schedule a proactive inspection.
6. **AI Analysis & DBSCAN:** Open **AI Analysis** to view real held-out Random Forest vs Decision Tree metrics and run Haversine DBSCAN over distinct road corridor defects.
7. **Nagrik Mitra & Accountability:** Open **Nagrik Mitra** and ask *"Which incidents have been repeatedly deferred?"* or *"Are any public buildings overdue for inspection?"*; click the returned link, then show **Audit & Fairness** alerts.
8. **Citizen & Field Worker Verification:** Log in as Citizen (`citizen@civicpriority.demo`) to demonstrate GeoVerify Method A/B/C/D and outside-ward warning; log in as Field Worker (`worker2@civicpriority.demo`) to show repair submission transitioning to `awaiting_verification` (requiring Ward Officer approval).
