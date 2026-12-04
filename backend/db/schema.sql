-- CivicPriority AI — Normalized MySQL Schema (InnoDB)
-- Demonstration Ward: Fictional Karnataka Ward (Synthetic / Demonstration Only)

SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS wards (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  city VARCHAR(100) NOT NULL,
  district VARCHAR(100) NOT NULL,
  state VARCHAR(100) NOT NULL,
  is_fictional_demo TINYINT(1) NOT NULL DEFAULT 1,
  boundary_geojson JSON NOT NULL,
  center_lat DECIMAL(10,7) NOT NULL,
  center_lng DECIMAL(10,7) NOT NULL,
  min_lat DECIMAL(10,7) NOT NULL,
  max_lat DECIMAL(10,7) NOT NULL,
  min_lng DECIMAL(10,7) NOT NULL,
  max_lng DECIMAL(10,7) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(140) NOT NULL,
  role ENUM('citizen', 'ward_officer', 'field_worker') NOT NULL DEFAULT 'citizen',
  phone VARCHAR(30) NULL,
  ward_id BIGINT UNSIGNED NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_users_role (role),
  INDEX idx_users_ward (ward_id),
  CONSTRAINT fk_users_ward FOREIGN KEY (ward_id) REFERENCES wards(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS infrastructure_assets (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_code VARCHAR(50) NOT NULL UNIQUE,
  ward_id BIGINT UNSIGNED NOT NULL,
  zone_name VARCHAR(100) NOT NULL,
  name VARCHAR(180) NOT NULL,
  category ENUM('roads', 'drainage', 'water_networks', 'streetlights', 'public_buildings') NOT NULL,
  latitude DECIMAL(10,7) NOT NULL,
  longitude DECIMAL(10,7) NOT NULL,
  installation_year SMALLINT NULL,
  last_inspection_date DATE NULL,
  previous_condition ENUM('good', 'fair', 'poor', 'critical', 'unknown') NOT NULL DEFAULT 'unknown',
  previous_maintenance_date DATE NULL,
  known_unresolved_defects INT NOT NULL DEFAULT 0,
  essential_service_dependency ENUM('none', 'low', 'moderate', 'high', 'critical') NOT NULL DEFAULT 'none',
  next_recommended_inspection_date DATE NULL,
  inspection_interval_days INT NOT NULL DEFAULT 180,
  data_completeness_pct TINYINT UNSIGNED NOT NULL DEFAULT 50,
  metadata_json JSON NULL,
  is_fictional_demo TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_assets_ward_cat (ward_id, category),
  INDEX idx_assets_zone (zone_name),
  INDEX idx_assets_next_insp (next_recommended_inspection_date),
  CONSTRAINT chk_assets_lat CHECK (latitude BETWEEN -90 AND 90),
  CONSTRAINT chk_assets_lng CHECK (longitude BETWEEN -180 AND 180),
  CONSTRAINT chk_assets_completeness CHECK (data_completeness_pct <= 100),
  CONSTRAINT fk_assets_ward FOREIGN KEY (ward_id) REFERENCES wards(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS incidents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  incident_code VARCHAR(50) NOT NULL UNIQUE,
  ward_id BIGINT UNSIGNED NOT NULL,
  asset_id BIGINT UNSIGNED NULL,
  category ENUM('roads', 'drainage', 'water_networks', 'streetlights', 'public_buildings', 'other_unknown') NOT NULL,
  issue_type VARCHAR(120) NOT NULL,
  title VARCHAR(220) NOT NULL,
  description TEXT NOT NULL,
  status ENUM(
    'reported',
    'under_review',
    'emergency_review',
    'assigned',
    'in_progress',
    'awaiting_verification',
    'verified_resolved',
    'reopened',
    'merged_duplicate'
  ) NOT NULL DEFAULT 'reported',
  workflow_queue ENUM('emergency_review', 'incident_repair', 'manual_review', 'resolved') NOT NULL DEFAULT 'incident_repair',
  evidence_status ENUM('unverified', 'partially_verified', 'verified', 'conflicting', 'outdated') NOT NULL DEFAULT 'unverified',
  location_status ENUM(
    'citizen_confirmed_gps',
    'manually_pinned',
    'approximate_location',
    'photo_suggested',
    'field_verified',
    'location_disputed',
    'awaiting_verification'
  ) NOT NULL DEFAULT 'awaiting_verification',
  observations_json JSON NOT NULL,
  missing_fields_json JSON NULL,
  report_count INT NOT NULL DEFAULT 1,
  deferral_count INT NOT NULL DEFAULT 0,
  is_outside_ward TINYINT(1) NOT NULL DEFAULT 0,
  merged_into_incident_id BIGINT UNSIGNED NULL,
  citizen_feedback_rating TINYINT UNSIGNED NULL,
  citizen_feedback_notes TEXT NULL,
  is_fictional_demo TINYINT(1) NOT NULL DEFAULT 1,
  client_draft_id VARCHAR(80) NULL UNIQUE,
  reported_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at DATETIME NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_incidents_ward_status (ward_id, status),
  INDEX idx_incidents_queue (workflow_queue),
  INDEX idx_incidents_category (category),
  INDEX idx_incidents_asset (asset_id),
  INDEX idx_incidents_reported_at (reported_at),
  CONSTRAINT fk_incidents_ward FOREIGN KEY (ward_id) REFERENCES wards(id) ON DELETE CASCADE,
  CONSTRAINT fk_incidents_asset FOREIGN KEY (asset_id) REFERENCES infrastructure_assets(id) ON DELETE SET NULL,
  CONSTRAINT fk_incidents_merged FOREIGN KEY (merged_into_incident_id) REFERENCES incidents(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS citizen_reports (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  incident_id BIGINT UNSIGNED NOT NULL,
  reporter_user_id BIGINT UNSIGNED NULL,
  intake_channel ENUM('web_citizen', 'phone_officer', 'walkin_officer', 'field_discovery') NOT NULL DEFAULT 'web_citizen',
  reporter_name_snapshot VARCHAR(120) NULL,
  reporter_notes TEXT NULL,
  category_observations_json JSON NULL,
  is_primary_report TINYINT(1) NOT NULL DEFAULT 1,
  merged_from_incident_id BIGINT UNSIGNED NULL,
  submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_reports_incident (incident_id),
  INDEX idx_reports_user (reporter_user_id),
  CONSTRAINT fk_reports_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  CONSTRAINT fk_reports_user FOREIGN KEY (reporter_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS incident_locations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  incident_id BIGINT UNSIGNED NOT NULL,
  latitude DECIMAL(10,7) NULL,
  longitude DECIMAL(10,7) NULL,
  gps_accuracy_m DECIMAL(8,2) NULL,
  method_used ENUM(
    'method_a_onsite',
    'method_b_remote_pin',
    'method_c_photo_exif',
    'method_d_landmark',
    'method_e_field_verified'
  ) NOT NULL,
  nearby_address VARCHAR(255) NULL,
  landmark VARCHAR(200) NULL,
  road_name VARCHAR(200) NULL,
  locality VARCHAR(150) NULL,
  ward_name VARCHAR(150) NULL,
  directions TEXT NULL,
  is_within_ward TINYINT(1) NOT NULL DEFAULT 1,
  is_current_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_loc_incident_active (incident_id, is_current_active),
  INDEX idx_loc_coords (latitude, longitude),
  CONSTRAINT chk_loc_lat CHECK (latitude IS NULL OR (latitude BETWEEN -90 AND 90)),
  CONSTRAINT chk_loc_lng CHECK (longitude IS NULL OR (longitude BETWEEN -180 AND 180)),
  CONSTRAINT fk_loc_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS location_verifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  incident_id BIGINT UNSIGNED NOT NULL,
  previous_lat DECIMAL(10,7) NULL,
  previous_lng DECIMAL(10,7) NULL,
  corrected_lat DECIMAL(10,7) NULL,
  corrected_lng DECIMAL(10,7) NULL,
  previous_status VARCHAR(40) NOT NULL,
  new_status VARCHAR(40) NOT NULL,
  reason TEXT NOT NULL,
  verification_source ENUM(
    'citizen_confirm',
    'exif_suggestion',
    'officer_correction',
    'field_worker_gps',
    'ward_boundary_check'
  ) NOT NULL,
  verified_by_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_locver_incident (incident_id),
  CONSTRAINT fk_locver_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  CONSTRAINT fk_locver_user FOREIGN KEY (verified_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS evidence (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  incident_id BIGINT UNSIGNED NOT NULL,
  report_id BIGINT UNSIGNED NULL,
  uploaded_by_user_id BIGINT UNSIGNED NULL,
  file_path VARCHAR(300) NOT NULL,
  public_safe_path VARCHAR(300) NOT NULL,
  original_filename VARCHAR(200) NOT NULL,
  mime_type VARCHAR(80) NOT NULL,
  file_size_bytes INT UNSIGNED NOT NULL,
  sha256_hash CHAR(64) NOT NULL,
  has_exif_gps TINYINT(1) NOT NULL DEFAULT 0,
  exif_lat DECIMAL(10,7) NULL,
  exif_lng DECIMAL(10,7) NULL,
  exif_stripped TINYINT(1) NOT NULL DEFAULT 0,
  evidence_stage ENUM('citizen_report', 'before_repair', 'after_repair', 'inspection') NOT NULL DEFAULT 'citizen_report',
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_evidence_incident (incident_id),
  INDEX idx_evidence_hash (sha256_hash),
  CONSTRAINT fk_evidence_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  CONSTRAINT fk_evidence_report FOREIGN KEY (report_id) REFERENCES citizen_reports(id) ON DELETE SET NULL,
  CONSTRAINT fk_evidence_user FOREIGN KEY (uploaded_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inspection_records (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id BIGINT UNSIGNED NOT NULL,
  inspector_user_id BIGINT UNSIGNED NULL,
  inspection_date DATE NOT NULL,
  condition_rating ENUM('good', 'fair', 'poor', 'critical', 'unknown') NOT NULL,
  observations_json JSON NULL,
  defects_found TINYINT(1) NOT NULL DEFAULT 0,
  created_incident_id BIGINT UNSIGNED NULL,
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_insp_asset_date (asset_id, inspection_date),
  CONSTRAINT fk_insp_asset FOREIGN KEY (asset_id) REFERENCES infrastructure_assets(id) ON DELETE CASCADE,
  CONSTRAINT fk_insp_user FOREIGN KEY (inspector_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_insp_incident FOREIGN KEY (created_incident_id) REFERENCES incidents(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS maintenance_crews (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  crew_code VARCHAR(40) NOT NULL UNIQUE,
  ward_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  specialty_category ENUM('roads', 'drainage', 'water_networks', 'streetlights', 'public_buildings', 'general') NOT NULL,
  skills_json JSON NOT NULL,
  status ENUM('available', 'assigned', 'off_duty') NOT NULL DEFAULT 'available',
  current_lat DECIMAL(10,7) NOT NULL,
  current_lng DECIMAL(10,7) NOT NULL,
  max_daily_hours DECIMAL(4,1) NOT NULL DEFAULT 8.0,
  available_budget_inr DECIMAL(12,2) NOT NULL DEFAULT 50000.00,
  lead_worker_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_crews_ward_status (ward_id, status),
  CONSTRAINT fk_crews_ward FOREIGN KEY (ward_id) REFERENCES wards(id) ON DELETE CASCADE,
  CONSTRAINT fk_crews_worker FOREIGN KEY (lead_worker_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inspection_recommendations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id BIGINT UNSIGNED NOT NULL,
  ward_id BIGINT UNSIGNED NOT NULL,
  urgency_score DECIMAL(6,2) NOT NULL,
  reason_summary TEXT NOT NULL,
  rule_triggers_json JSON NOT NULL,
  status ENUM('recommended', 'scheduled', 'completed', 'dismissed') NOT NULL DEFAULT 'recommended',
  scheduled_date DATE NULL,
  assigned_crew_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_insprec_status (status),
  INDEX idx_insprec_asset (asset_id),
  CONSTRAINT fk_insprec_asset FOREIGN KEY (asset_id) REFERENCES infrastructure_assets(id) ON DELETE CASCADE,
  CONSTRAINT fk_insprec_ward FOREIGN KEY (ward_id) REFERENCES wards(id) ON DELETE CASCADE,
  CONSTRAINT fk_insprec_crew FOREIGN KEY (assigned_crew_id) REFERENCES maintenance_crews(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS model_versions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  model_name VARCHAR(80) NOT NULL,
  model_type ENUM('random_forest', 'decision_tree', 'rule_fallback') NOT NULL,
  version_tag VARCHAR(60) NOT NULL UNIQUE,
  accuracy DECIMAL(6,4) NULL,
  macro_f1 DECIMAL(6,4) NULL,
  critical_recall DECIMAL(6,4) NULL,
  metrics_json JSON NULL,
  trained_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  is_active TINYINT(1) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS priority_predictions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  incident_id BIGINT UNSIGNED NOT NULL,
  model_version_id BIGINT UNSIGNED NULL,
  predicted_class ENUM('Critical', 'High', 'Medium', 'Low') NOT NULL,
  class_probabilities_json JSON NOT NULL,
  shap_values_json JSON NULL,
  top_contributors_json JSON NULL,
  missing_data_warnings_json JSON NULL,
  is_fallback_mode TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pred_incident (incident_id),
  CONSTRAINT fk_pred_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  CONSTRAINT fk_pred_model FOREIGN KEY (model_version_id) REFERENCES model_versions(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS priority_decisions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  incident_id BIGINT UNSIGNED NOT NULL,
  prediction_id BIGINT UNSIGNED NULL,
  initial_ml_priority ENUM('Critical', 'High', 'Medium', 'Low') NOT NULL,
  safety_adjusted_priority ENUM('Critical', 'High', 'Medium', 'Low', 'Manual Review') NOT NULL,
  final_priority ENUM('Critical', 'High', 'Medium', 'Low', 'Manual Review') NOT NULL,
  safety_rules_triggered_json JSON NOT NULL,
  decision_trace_json JSON NOT NULL,
  recommended_action VARCHAR(255) NOT NULL,
  rank_score DECIMAL(10,4) NOT NULL,
  days_unresolved INT NOT NULL DEFAULT 0,
  is_current TINYINT(1) NOT NULL DEFAULT 1,
  decided_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_dec_incident_current (incident_id, is_current),
  INDEX idx_dec_priority_rank (final_priority, rank_score),
  CONSTRAINT fk_dec_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  CONSTRAINT fk_dec_prediction FOREIGN KEY (prediction_id) REFERENCES priority_predictions(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS task_assignments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  incident_id BIGINT UNSIGNED NULL,
  recommendation_id BIGINT UNSIGNED NULL,
  crew_id BIGINT UNSIGNED NOT NULL,
  assigned_by_user_id BIGINT UNSIGNED NOT NULL,
  field_worker_user_id BIGINT UNSIGNED NULL,
  task_type ENUM('repair', 'emergency_inspection', 'proactive_inspection') NOT NULL DEFAULT 'repair',
  status ENUM('assigned', 'en_route', 'in_progress', 'submitted_for_verification', 'verified', 'rejected_rework') NOT NULL DEFAULT 'assigned',
  inspection_instructions TEXT NULL,
  estimated_duration_hours DECIMAL(5,2) NOT NULL DEFAULT 2.00,
  estimated_cost_inr DECIMAL(12,2) NOT NULL DEFAULT 5000.00,
  scheduled_for DATETIME NULL,
  assigned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME NULL,
  INDEX idx_assign_incident (incident_id),
  INDEX idx_assign_worker_status (field_worker_user_id, status),
  CONSTRAINT fk_assign_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  CONSTRAINT fk_assign_rec FOREIGN KEY (recommendation_id) REFERENCES inspection_recommendations(id) ON DELETE SET NULL,
  CONSTRAINT fk_assign_crew FOREIGN KEY (crew_id) REFERENCES maintenance_crews(id) ON DELETE RESTRICT,
  CONSTRAINT fk_assign_officer FOREIGN KEY (assigned_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_assign_worker FOREIGN KEY (field_worker_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS repair_records (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  assignment_id BIGINT UNSIGNED NOT NULL,
  incident_id BIGINT UNSIGNED NOT NULL,
  field_worker_user_id BIGINT UNSIGNED NOT NULL,
  field_condition_notes TEXT NOT NULL,
  verified_lat DECIMAL(10,7) NULL,
  verified_lng DECIMAL(10,7) NULL,
  before_evidence_id BIGINT UNSIGNED NULL,
  after_evidence_id BIGINT UNSIGNED NULL,
  repair_summary TEXT NOT NULL,
  submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_by_officer_id BIGINT UNSIGNED NULL,
  verification_status ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  verification_notes TEXT NULL,
  verified_at DATETIME NULL,
  INDEX idx_repair_incident (incident_id),
  INDEX idx_repair_status (verification_status),
  CONSTRAINT fk_repair_assign FOREIGN KEY (assignment_id) REFERENCES task_assignments(id) ON DELETE CASCADE,
  CONSTRAINT fk_repair_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  CONSTRAINT fk_repair_worker FOREIGN KEY (field_worker_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_repair_before FOREIGN KEY (before_evidence_id) REFERENCES evidence(id) ON DELETE SET NULL,
  CONSTRAINT fk_repair_after FOREIGN KEY (after_evidence_id) REFERENCES evidence(id) ON DELETE SET NULL,
  CONSTRAINT fk_repair_officer FOREIGN KEY (verified_by_officer_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS officer_overrides (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  incident_id BIGINT UNSIGNED NOT NULL,
  officer_user_id BIGINT UNSIGNED NOT NULL,
  action_type ENUM('priority_override', 'deferral', 'reopen', 'duplicate_merge') NOT NULL,
  previous_priority VARCHAR(30) NULL,
  new_priority VARCHAR(30) NULL,
  justification TEXT NOT NULL,
  deferral_reason TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_overrides_incident (incident_id),
  CONSTRAINT fk_overrides_incident FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
  CONSTRAINT fk_overrides_officer FOREIGN KEY (officer_user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_user_id BIGINT UNSIGNED NULL,
  actor_role VARCHAR(30) NOT NULL,
  action_type VARCHAR(80) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id BIGINT UNSIGNED NULL,
  details_json JSON NULL,
  ip_address VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_entity (entity_type, entity_id),
  INDEX idx_audit_action (action_type),
  INDEX idx_audit_created (created_at),
  CONSTRAINT fk_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reminders (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  reminder_key VARCHAR(120) NOT NULL UNIQUE,
  reminder_type ENUM(
    'OVERDUE_INSPECTION',
    'UNRESOLVED_HIGH_PRIORITY',
    'PENDING_VERIFICATION',
    'EXPIRED_TASK_DEADLINE',
    'OUTDATED_ASSET_DATA',
    'REPEATED_DEFECT'
  ) NOT NULL,
  severity ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',
  title VARCHAR(220) NOT NULL,
  detail TEXT NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id BIGINT UNSIGNED NULL,
  status ENUM('active', 'acknowledged', 'resolved') NOT NULL DEFAULT 'active',
  acknowledged_by_user_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_reminders_status (status, severity),
  CONSTRAINT fk_rem_user FOREIGN KEY (acknowledged_by_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
