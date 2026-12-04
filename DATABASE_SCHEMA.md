# CivicPriority AI — MySQL Database Schema

Engine: **MySQL 8.0 InnoDB** (`utf8mb4_unicode_ci`) — defined in [schema.sql](file:///d:/Civicpriority%20AI/backend/db/schema.sql).

## Normalized Tables (19 Total)
1. `wards`: Demonstration ward metadata, GeoJSON polygon, and bounding coordinates.
2. `users`: `citizen`, `ward_officer`, and `field_worker` accounts with `bcrypt` hashes.
3. `infrastructure_assets`: Asset registry (`asset_code`, `category`, `zone_name`, `latitude`, `longitude`, `installation_year`, `last_inspection_date`, `previous_condition`, `inspection_interval_days`, `data_completeness_pct`, `metadata_json`).
4. `incidents`: Consolidated infrastructure incidents (`incident_code`, `category`, `status`, `workflow_queue`, `evidence_status`, `location_status`, `observations_json`, `report_count`, `deferral_count`, `is_outside_ward`, `client_draft_id`).
5. `citizen_reports`: Preserves every individual citizen/phone/walk-in/field report linked to an incident (even after duplicate merges).
6. `incident_locations`: Active and historical coordinates, GeoVerify method (`method_a_onsite`..`method_e_field_verified`), GPS accuracy, and landmark details.
7. `location_verifications`: Immutable audit trail of coordinate changes and ward-boundary checks.
8. `evidence`: Uploaded photos (`file_path` raw vs `public_safe_path` EXIF-stripped), SHA-256 hash, EXIF GPS extraction metadata.
9. `inspection_records`: Historical and proactive asset inspection findings.
10. `inspection_recommendations`: Proactive Silent Zone inspection recommendations (`recommended`, `scheduled`, `completed`, `dismissed`).
11. `model_versions`: Registered ML and fallback model versions with evaluation metrics.
12. `priority_predictions`: ML predictions, probabilities, SHAP contributions, missing-data warnings, and `is_fallback_mode`.
13. `priority_decisions`: Hybrid safety-adjusted decisions, triggered rules, 9-step decision trace, `rank_score`, and `days_unresolved`.
14. `maintenance_crews`: Crews, specialty categories, skill JSON, availability status, daily hours, and demonstration budget.
15. `task_assignments`: Links incidents or proactive recommendations to crews and field workers.
16. `repair_records`: Field worker condition notes, repair summary, before/after evidence IDs, and officer verification gate (`pending`, `approved`, `rejected`).
17. `officer_overrides`: Written justifications for priority overrides, deferrals, reopens, and duplicate merges.
18. `audit_logs`: Append-only operational audit trail (`actor_user_id`, `action_type`, `entity_type`, `entity_id`, `details_json`).
19. `reminders`: Persistent deduplicated escalation & overdue inspection reminders (`OVERDUE_INSPECTION`, `UNRESOLVED_HIGH_PRIORITY`, `PENDING_VERIFICATION`, `EXPIRED_TASK_DEADLINE`, `OUTDATED_ASSET_DATA`, `REPEATED_DEFECT`).
