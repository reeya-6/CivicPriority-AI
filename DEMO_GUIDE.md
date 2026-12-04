# CivicPriority AI — Hackathon Demonstration Guide

## 1. Prerequisites & Setup
```powershell
cd "d:\Civicpriority AI"
npm.cmd install
.\.venv\Scripts\python.exe -m pip install scikit-learn pandas numpy shap joblib fastapi uvicorn pytest httpx
.\.venv\Scripts\python.exe ml_service/generate_dataset.py
.\.venv\Scripts\python.exe ml_service/train_models.py
```

## 2. Start Services
- **Terminal 1 (FastAPI ML Service):** `npm.cmd run ml:serve` (`http://127.0.0.1:8001`)
- **Terminal 2 (Node.js Backend + Frontend):** `npm.cmd start` (`http://127.0.0.1:3000`)
- Open **http://127.0.0.1:3000**

## 3. Demo Credentials
- **Ward Officer:** `officer@civicpriority.demo` / `DemoOfficer@123`
- **Citizen:** `citizen@civicpriority.demo` / `DemoCitizen@123`
- **Field Worker:** `worker1@civicpriority.demo` / `DemoWorker@123` (or `worker2@civicpriority.demo`)

## 4. Six Core Demonstration Scenarios
1. **Scenario 1 — Pothole Reported from Home:** Log in as Citizen -> select **GeoVerify Method B (Remote Pin)** -> pin on map or search -> submit -> click **Open in Google Maps** -> log in as Officer to view duplicate suggestions (`INC-2026-001`), assign crew, and verify worker repair.
2. **Scenario 2 — Public Building with Zero Complaints:** Log in as Officer -> **Silent Zones** -> inspect `AST-PB-001` (*Ward 42 Community Library & Anganwadi Annex*) with 0 complaints & overdue inspection -> schedule proactive inspection (duplicate scheduling is automatically prevented).
3. **Scenario 3 — Conflicting AI & Safety Evidence:** Click `INC-2026-004` (unverified suspected exposed live wires) -> show mandatory safety rule elevating it to `Critical` + `emergency_review` regardless of evidence completeness.
4. **Scenario 4 — Limited Municipal Budget:** Open **Crew & Budget** -> enter Demo Budget Cap `10000` -> click **Re-plan** -> observe selected vs deferred tasks and explicit escalation of unaddressed critical items.
5. **Scenario 5 — Administrative Override Accountability:** Inspect any incident -> click **Override / Defer** -> attempt short justification (rejected) -> submit valid justification -> inspect **Audit & Reminders** to verify permanent log & original recommendation preservation.
6. **Scenario 6 — External Service Failure Resilience:** Toggle **Offline Schematic** on any map (or stop FastAPI port `8001`) -> verify Local Schematic Ward Map, manual coordinates, offline IndexedDB drafts, and `Rule Fallback Mode` keep every workflow operational.
