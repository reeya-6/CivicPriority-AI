# CivicPriority AI — Dataset Documentation

## 1. Synthetic Training Dataset (`ml_service/data/synthetic_incidents.csv`)
- **Generator Script:** `ml_service/generate_dataset.py` (`SEED = 42`, `N_SAMPLES = 7500`)
- **Source & License:** 100% synthetically generated inside this repository for prototype demonstration and pipeline validation. No external copyrighted or personally identifiable datasets are bundled.
- **Fairness Exclusions:** Citizen name, contact details, wealth, caste, religion, political affiliation, ward affluence, and citizen complaint count (`report_count`) are strictly excluded from all input features and synthetic label generation.

### Schema & Features
- **Categorical Features (`10`):** `category`, `damage_severity`, `observed_functional_condition`, `safety_risk`, `pedestrian_exposure`, `vehicle_exposure`, `essential_service_dependency`, `accessibility_obstruction`, `usable_alternative_access`, `seasonal_exposure`.
- **Numeric Features (`2`):** `days_unresolved`, `previous_maintenance_attempts`.
- **Target Variable:** `priority_label` (`Critical`, `High`, `Medium`, `Low`).
- **Scenario Grouping Column (Non-Feature):** `scenario_group` used exclusively by `GroupShuffleSplit` so identical archetypes never span train and test splits.

### Why Synthetic Data Is Used
Indian municipal open portals rarely publish structured, observation-level public-infrastructure records with verified pre-repair condition, step-free alternative access, and outcome labels. Rather than combining unrelated datasets and pretending they represent real Indian municipal failures, this prototype documents its synthetic data policy explicitly and includes a CSV asset import API (`/api/assets/import-csv`) for future verified records.

---

## 2. Fictional Demonstration Ward (`backend/db/seed.js`)
- **Ward:** `KA-BLR-W42 — Ward 42, Indiranagar-East Demo Ward (Fictional)` (Bengaluru Urban, Karnataka).
- **Records:** `30` assets across 3 zones (`Zone A`, `Zone B`, `Zone C`), `5` crews, `15` incidents, `6` historical inspection records, `2` deferral records, and `1` pending repair record.
- **Disclaimer:** Coordinates and boundaries are fictional prototype data and do not assert real defects at those locations.
