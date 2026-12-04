# CivicPriority AI — Algorithm & Decision Logic Explanation

## 1. Hybrid Priority Engine (`backend/modules/priority/priorityEngine.js` & `safetyEngine.js`)
Maintenance decisions never rely solely on Random Forest:
1. **Validate Observations:** Normalizes category observations and counts missing/`unknown` fields.
2. **Deterministic Safety Overrides (`safetyEngine.js`):**
   - `EXPOSED_LIVE_WIRES`: Streetlight exposed live/sparking conductors -> `Critical` + `emergency_review` even if unverified.
   - `UNCOVERED_PEDESTRIAN_DRAIN`: Missing drain cover in pedestrian route -> `Critical` + `emergency_review`.
   - `POSSIBLE_STRUCTURAL_INSTABILITY`: Reported structural deterioration -> `Critical` + `emergency_review` for qualified engineer inspection (never certifies structural safety).
   - `WATER_CONTAMINATION_OR_ESSENTIAL_LEAK`: Contamination risk or active leak at critical essential facility -> `Critical` + `emergency_review`.
   - `ESSENTIAL_ACCESS_OBSTRUCTED` / `STAIR_ONLY_NOT_ACCESSIBLE`: Severe obstruction at essential facility without confirmed step-free alternative -> `Critical` (`stair_only` never satisfies step-free access).
   - `UNKNOWN_CATEGORY_MANUAL_REVIEW` / `CONFLICTING_EVIDENCE_REVIEW`: Routed to `manual_review`.
3. **Random Forest Classification + SHAP (`ml_service/app.py`):** Predicts priority class and computes `shap.TreeExplainer` attributions aggregated back to source features. If FastAPI is offline, `mlClient.js` activates `rule-fallback-v1.0` transparently.
4. **Missing Data Precaution:** Missing observations (`>= 3`) prevent automatic `Low` classification.
5. **Tie-Breaker & Fairness:** Comparable priorities are ranked by `rankScore = tierWeight + emergencyBonus + essentialBonus + min(daysUnresolved, 365)`. Citizen `report_count` is excluded from priority scoring.

## 2. Data Reliability & Freshness Engine (`backend/modules/reliability/reliabilityService.js`)
Evaluates source reliability independently from safety risk into: `Field verified`, `Supported by evidence`, `Citizen reported`, `Unverified`, `Outdated`, `Insufficient information`, or `Conflicting evidence`. Displays *"Insufficient data — physical inspection required"* when core observations are missing without lowering credible safety alerts.

## 3. Silent Zone Intelligence (`backend/modules/proactive/silentZoneService.js`)
Scores assets using deterministic intervals and completeness (`daysOverdue`, `last_inspection_date`, `previous_condition`, `data_completeness_pct`, `essential_service_dependency`, `known_unresolved_defects`), classifying each into:
- `verified_maintenance_risk`
- `potential_risk_investigation`
- `inspection_coverage_gap`
- `insufficient_information`
- `routine_monitoring`

## 4. Spatial & Resource Algorithms
- **DBSCAN (`metric='haversine'` on radian coordinates):** Clusters distinct confirmed/verified incidents (never duplicate reports or disputed pins) to suggest grouped inspections.
- **Haversine Distance:** Straight-line distance estimation between crews and sites (explicitly distinguished from road-traffic routing).
- **Greedy Crew & Budget Scheduler (`crewService.js`):** Schedules emergencies first without travel-batching delay, checks crew specialty/availability/budget/hours, prevents simultaneous incompatible assignments, groups nearby non-emergencies (`<= 0.6 km`), and escalates unaddressed critical shortages rather than lowering priority.
