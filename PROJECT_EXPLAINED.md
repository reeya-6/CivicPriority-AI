# CivicPriority AI — Project Explained in Simple English

This guide is written so every member of our 4-student hackathon team can clearly understand and explain the entire project to judges and mentors.

---

### 1. What is our project?
**CivicPriority AI** (*Beyond complaints. Before failures.*) is a municipal infrastructure decision-support system. It helps city/ward authorities figure out **which infrastructure problem to fix first**, **why it is urgent**, **which assets need inspection even when nobody complained**, and **which worker should be sent**.

### 2. What real-world problem are we solving?
In Indian municipalities:
- Many citizens never file complaints (lack smartphones, time, or internet), especially in peripheral neighborhoods.
- Authorities often respond only after an accident or serious failure happens.
- Popular or busy areas with many duplicate complaints get attention, while a single serious complaint (like a flooded clinic ramp) or an uninspected school/library can be ignored.
- Citizens often report an issue from home hours later, so their phone's GPS is their home address—not the pothole's location.
- Workers and funds are limited, and repairs are sometimes marked complete without proper verification.

### 3. Why is an ordinary complaint management system insufficient?
An ordinary complaint portal is just a digital inbox sorted by *"newest"* or *"most complaints"*. It cannot tell if a single report about exposed live wires is more dangerous than 12 reports about a minor pothole, it cannot track whether a citizen pinned their home instead of the road, and it stays completely blind to buildings where zero complaints were filed.

### 4. How does a citizen submit a complaint?
The citizen opens the **Citizen Portal** and fills out 5 simple steps:
1. Choose the category (*Roads, Drainage, Water Supply, Streetlights, Public Buildings, or Other*).
2. Describe the problem.
3. Choose where it is located (*At the location right now*, *Reporting from another location*, or *Nearby landmark/address*).
4. Optionally upload a photo (the backend removes sensitive GPS EXIF tags before making the photo visible to staff).
5. Submit and receive a Complaint ID (`INC-2026-...`) to track progress (`Reported → Under Review → Worker Assigned → Repair in Progress → Awaiting Verification → Resolved`).

### 5. How do we identify its actual location?
We never assume the citizen's device GPS equals the problem location:
- If they are **on-site**, they click **Detect My Location** and can adjust the pin.
- If they are **reporting from home**, they pin the location on the **Demonstration Ward View** or use **Open in Google Maps** to find/copy the exact spot.
- If they don't know coordinates, they can submit using a **nearby landmark/road** (which marks the location as needing field verification).
- When a field worker visits, they can confirm or correct the coordinates, and the system stores both the original and verified locations.

### 6. How does Random Forest work in our project?
Think of a **Decision Tree** as a flowchart of yes/no questions (e.g., *"Is safety risk critical?"*, *"Is wheelchair access blocked?"*). A **Random Forest** builds 160 diverse decision trees and lets them vote on whether an incident is `Critical`, `High`, `Medium`, or `Low` priority.
- **Simple project example:** For our flooded clinic entrance (`INC-2026-002`), the trees look at `damage_severity = high`, `essential_service_dependency = critical`, `accessibility_obstruction = severe`, and `usable_alternative_access = unknown`. Together, they classify it as high/critical urgency. Then our **Safety Override Rules** double-check if an immediate hazard exists (like exposed live wires or blocked clinic access) and guarantee it goes to the urgent queue—even if the ML score were lower.

### 7. What exact dataset are we using?
Because real Indian municipal inspection datasets with verified pre-repair conditions and outcomes are not openly available, we generated a **clearly labelled synthetic dataset** of **7,500 scenarios** (`ml_service/data/synthetic_incidents.csv`, fixed random seed `42`).
- We split it into **4,469 training**, **1,527 validation**, and **1,504 held-out test** records using `GroupShuffleSplit` so identical scenario combinations never leak across training and test sets.
- Citizen identity and complaint count (`report_count`) are **never** fed into the model.

### 8. What are the actual input features and output of our model?
- **12 Input Features:** `category`, `damage_severity`, `observed_functional_condition`, `safety_risk`, `pedestrian_exposure`, `vehicle_exposure`, `essential_service_dependency`, `accessibility_obstruction`, `usable_alternative_access`, `seasonal_exposure`, `days_unresolved`, and `previous_maintenance_attempts`.
- **Output:** Priority class (`Critical`, `High`, `Medium`, or `Low`) + class probability distribution + SHAP local feature contributions.

### 9. What happens when nobody complains?
This is our core **Preventive Inspections** feature (backed by `silentZoneService.js`):
- Our digital asset registry tracks **30 infrastructure assets** (roads, drains, water pipes, streetlights, public buildings), including their last inspection date, scheduled inspection interval, known condition, and essential service importance.
- Example: `AST-PB-001` (*Ward 42 Community Library & Anganwadi Annex*) has **0 citizen complaints**, an **overdue inspection**, and **unknown/incomplete condition records**. Our system flags it automatically: *"Zero complaints does not establish good infrastructure condition. A condition assessment is recommended because the scheduled inspection is overdue."*

### 10. How are inspections recommended?
Each asset gets a deterministic inspection urgency score based on:
- How many days overdue its scheduled inspection is.
- Whether its last inspection is missing or over 1 year old.
- Whether its condition is `unknown` or `poor`, or its record completeness is low.
- Whether clinics, schools, or senior shelters depend on it.
Officers can click **Schedule Inspection** directly—and the system prevents scheduling duplicate tasks for the same unresolved inspection.

### 11. How are workers assigned?
- The Ward Officer reviews the priority queue and plain-English reasons, then clicks **Assign Worker** (or uses the **Budget-Aware Scheduler** inside Workers -> Advanced Options).
- The greedy scheduler assigns urgent emergencies first (never delaying an emergency just to batch travel), matches crew specialty (`roads`, `drainage`, `water_networks`, `streetlights`, `public_buildings`), checks straight-line **Haversine distance**, prevents double-booking an active crew, and escalates if budget/capacity cannot cover an urgent problem.

### 12. How is repair completion verified?
Workers **cannot** close an incident themselves:
1. Worker opens **Field Worker Portal**, views instructions, clicks **Get Directions** (official Google Maps directions URL).
2. After fixing the problem, the worker uploads **before and after photos** and repair notes, moving the status to **Awaiting Verification**.
3. Only the **Ward Officer** can inspect the evidence and click **Verify & Close Incident** (changing status to **Resolved**) or **Reject & Reopen**.

### 13. What happens if the AI or map fails?
- **If the Python ML service (`8001`) stops:** The Node.js backend automatically switches to its **documented rule-based fallback** (`rule-fallback-v1.0`), keeps priority calculation and safety overrides working, and displays `Rule-Based Mode` in the header.
- **If external maps are unavailable or have no API key:** The app uses our clean no-key **Demonstration Ward View** (no `"API KEY REQUIRED"` or `"Access blocked"` images), keeps all incident lists/coordinates working, and provides official **Open in Google Maps** / **Get Directions** links.

### 14. What are our limitations?
- All 7,500 ML training rows and 30 Ward 42 assets are **synthetic demonstration data**—real-world validation with municipal records is still pending.
- The system **does not certify structural safety or predict building collapses**.
- Crew distances use straight-line Haversine distance, not live road traffic.
- With `USE_EMBEDDED_MYSQL=true`, the MySQL database resets when the server process stops (for persistent storage across restarts, connect `.env` to a standalone MySQL 8.0 server).

### 15. Which features are genuinely working?
All core workflows are implemented and verified end-to-end: Citizen 5-step reporting & tracking, GeoVerify + Google Maps links, Officer Dashboard with 4 summary cards + plain-English AI reasons, Random Forest + Decision Tree + SHAP + Rule Fallback, DBSCAN clustering, Preventive Inspections for zero-complaint assets, Field Worker task execution & repair upload, Officer verification gate, Priority Override audit logging, Budget-aware crew scheduling, Persistent reminders, Offline drafts, and English/Kannada toggle.

---

### Practical Examples of Every Implemented Algorithm
1. **Random Forest (`rf_bundle.joblib`):** Takes the 12 observations of `INC-2026-002` (Flooded Clinic Entrance) and predicts high urgency across 160 trees.
2. **Decision Tree Baseline (`dt_bundle.joblib`):** Provides an interpretable depth-8 comparison benchmark (`71.94%` test accuracy vs Random Forest `81.32%` on synthetic test split).
3. **Safety Override Rules (`safetyEngine.js`):** Even if an unverified streetlight report (`INC-2026-004`) has missing details, detecting `suspected_exposed_live_wires` forces it to `Critical` immediately.
4. **SHAP TreeExplainer (`ml_service/app.py`):** Shows exactly which input features (e.g., `accessibility_obstruction = severe`, `essential_service_dependency = critical`) pushed the Random Forest score up.
5. **DBSCAN (`ml_service/app.py`):** Groups 3 distinct nearby road defects along 100ft Corridor (`INC-2026-001`, `INC-2026-013`, `INC-2026-014`) within `0.4 km` so one crew can inspect the corridor together.
6. **Haversine Distance (`backend/utils/geo.js`):** Measures straight-line distance from each crew's depot to an incident site.
7. **Greedy Scheduler (`crewService.js`):** Assigns urgent tasks first within crew hours and demo budget, flagging shortages explicitly.

---

### Technical Appendix (Files, Tables & Commands)
- **Frontend:** `frontend/index.html`, `frontend/app.html`, `frontend/js/citizenPortal.js`, `frontend/js/officerCommandCenter.js`, `frontend/js/workerPortal.js`, `frontend/js/mapProvider.js`, `frontend/js/app.js`
- **Backend:** `backend/server.js`, `backend/app.js`, `backend/modules/reporting/reportingRoutes.js`, `backend/modules/priority/priorityEngine.js`, `backend/modules/safety/safetyEngine.js`, `backend/modules/proactive/silentZoneService.js`, `backend/modules/crews/crewService.js`, `backend/modules/audit/auditRoutes.js`, `backend/modules/assets/assetRoutes.js`, `backend/modules/reminders/reminderService.js`
- **ML Service:** `ml_service/generate_dataset.py`, `ml_service/train_models.py`, `ml_service/app.py`
- **MySQL Tables (`backend/db/schema.sql`):** `wards`, `users`, `infrastructure_assets`, `incidents`, `citizen_reports`, `incident_locations`, `location_verifications`, `evidence`, `inspection_records`, `inspection_recommendations`, `model_versions`, `priority_predictions`, `priority_decisions`, `maintenance_crews`, `task_assignments`, `repair_records`, `officer_overrides`, `audit_logs`, `reminders`.
- **Run Commands:**
  - Start ML service: `npm.cmd run ml:serve`
  - Start Web & API server: `npm.cmd start`
  - Run ML tests: `npm.cmd run test:ml`
  - Run Backend tests: `npm.cmd test`
  - Run Browser E2E tests: `node backend/tests/playwright_e2e.js`
