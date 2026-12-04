const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../../config/env');
const { query, withTransaction } = require('../../config/db');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { upload } = require('../../middleware/upload');
const {
  computeSha256,
  extractExifGpsFromJpeg,
  stripMetadataForPublicCopy,
} = require('../../utils/exif');
const { haversineDistanceKm } = require('../../utils/geo');
const { getWardByCodeOrId, evaluateGeoVerifyInput } = require('../geolocation/geoVerifyService');
const { logAudit } = require('../audit/auditService');
const { evaluateIncidentPriority } = require('../priority/priorityEngine');
const { assessIncidentReliability } = require('../reliability/reliabilityService');

const router = express.Router();

const ALLOWED_CATEGORIES = new Set([
  'roads',
  'drainage',
  'water_networks',
  'streetlights',
  'public_buildings',
  'other_unknown',
]);

function parseJsonField(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch (_err) {
    return fallback;
  }
}

function normalizeMissingFields(observations) {
  const coreKeys = [
    'damage_severity',
    'observed_functional_condition',
    'safety_risk',
    'pedestrian_exposure',
    'vehicle_exposure',
    'essential_service_dependency',
    'accessibility_obstruction',
    'usable_alternative_access',
  ];
  const missing = [];
  for (const k of coreKeys) {
    const v = observations[k];
    if (v === undefined || v === null || v === '' || String(v).toLowerCase() === 'unknown') {
      missing.push(k);
    }
  }
  return missing;
}

// Citizen & Officer complaint submission (multipart or JSON)
router.post(
  '/',
  requireAuth,
  upload.array('photos', 4),
  async (req, res) => {
    try {
      const category = String(req.body.category || '').trim().toLowerCase();
      if (!ALLOWED_CATEGORIES.has(category)) {
        return res.status(400).json({ error: 'Invalid infrastructure category.' });
      }
      const title = String(req.body.title || '').trim();
      const description = String(req.body.description || '').trim();
      const issueType = String(req.body.issueType || category).trim().slice(0, 120);

      if (title.length < 4) {
        return res.status(400).json({ error: 'Title must be at least 4 characters.' });
      }
      if (description.length < 10) {
        return res.status(400).json({ error: 'Description must be at least 10 characters.' });
      }

      const rawObservations = parseJsonField(req.body.observations, {});
      const observations = {
        ...rawObservations,
        category,
      };
      const missingFields = normalizeMissingFields(observations);

      const files = Array.isArray(req.files) ? req.files : [];
      const parsedPhotos = files.map((f) => {
        const exif = extractExifGpsFromJpeg(f.buffer);
        const sha256 = computeSha256(f.buffer);
        const stripped = stripMetadataForPublicCopy(f.buffer, f.mimetype);
        return { file: f, exif, sha256, stripped };
      });
      const primaryExif = parsedPhotos.find((p) => p.exif.hasExifGps)?.exif || null;

      const ward = await getWardByCodeOrId(req.body.wardCode || config.demoWardCode);

      const geoInput = {
        methodUsed: req.body.methodUsed || 'method_b_remote_pin',
        latitude: req.body.latitude,
        longitude: req.body.longitude,
        gpsAccuracyM: req.body.gpsAccuracyM,
        citizenConfirmed:
          req.body.citizenConfirmed === true || req.body.citizenConfirmed === 'true',
        nearbyAddress: req.body.nearbyAddress,
        landmark: req.body.landmark,
        roadName: req.body.roadName,
        locality: req.body.locality,
        wardName: req.body.wardName,
        directions: req.body.directions,
      };
      const geoResult = evaluateGeoVerifyInput(geoInput, ward, primaryExif);

      let intakeChannel = 'web_citizen';
      if (req.user.role === 'ward_officer') {
        intakeChannel =
          req.body.intakeChannel === 'walkin_officer' ? 'walkin_officer' : 'phone_officer';
      } else if (req.user.role === 'field_worker') {
        intakeChannel = 'field_discovery';
      }

      const isOtherUnknown = category === 'other_unknown';
      const initialQueue = isOtherUnknown ? 'manual_review' : 'incident_repair';
      const initialStatus = isOtherUnknown ? 'under_review' : 'reported';

      const clientDraftId = req.body.clientDraftId ? String(req.body.clientDraftId).trim().slice(0, 80) : null;
      if (clientDraftId) {
        const dupDraft = await query(
          'SELECT id, incident_code, status, workflow_queue, location_status, is_outside_ward FROM incidents WHERE client_draft_id = ? LIMIT 1',
          [clientDraftId]
        );
        if (dupDraft.length > 0) {
          const ex = dupDraft[0];
          return res.status(200).json({
            id: ex.id,
            incidentCode: ex.incident_code,
            status: ex.status,
            workflowQueue: ex.workflow_queue,
            locationStatus: ex.location_status,
            isWithinWard: ex.is_outside_ward === 0,
            duplicateDraftDeduplicated: true,
            warnings: ['Offline draft already synchronized earlier; duplicate creation prevented.'],
          });
        }
      }

      const created = await withTransaction(async (conn) => {
        const incidentCode = `INC-${new Date().getFullYear()}-${crypto.randomInt(10000, 99999)}`;
        const assetId = req.body.assetId ? Number(req.body.assetId) : null;

        const [incRes] = await conn.execute(
          `INSERT INTO incidents (
            incident_code, ward_id, asset_id, category, issue_type, title, description,
            status, workflow_queue, evidence_status, location_status,
            observations_json, missing_fields_json, report_count, is_outside_ward, client_draft_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified', ?, ?, ?, 1, ?, ?)`,
          [
            incidentCode,
            ward.id,
            assetId,
            category,
            issueType,
            title.slice(0, 220),
            description,
            initialStatus,
            initialQueue,
            geoResult.locationStatus,
            JSON.stringify(observations),
            JSON.stringify(missingFields),
            geoResult.isWithinWard ? 0 : 1,
            clientDraftId,
          ]
        );
        const incidentId = incRes.insertId;

        const [repRes] = await conn.execute(
          `INSERT INTO citizen_reports (
            incident_id, reporter_user_id, intake_channel, reporter_name_snapshot,
            reporter_notes, category_observations_json, is_primary_report
          ) VALUES (?, ?, ?, ?, ?, ?, 1)`,
          [
            incidentId,
            req.user.id,
            intakeChannel,
            req.user.fullName,
            description,
            JSON.stringify(observations),
          ]
        );
        const reportId = repRes.insertId;

        await conn.execute(
          `INSERT INTO incident_locations (
            incident_id, latitude, longitude, gps_accuracy_m, method_used,
            nearby_address, landmark, road_name, locality, ward_name, directions,
            is_within_ward, is_current_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
          [
            incidentId,
            geoResult.latitude,
            geoResult.longitude,
            geoResult.gpsAccuracyM,
            geoResult.methodUsed,
            geoResult.nearbyAddress,
            geoResult.landmark,
            geoResult.roadName,
            geoResult.locality,
            geoResult.wardName,
            geoResult.directions,
            geoResult.isWithinWard ? 1 : 0,
          ]
        );

        if (!geoResult.isWithinWard || geoResult.exifConflict) {
          await conn.execute(
            `INSERT INTO location_verifications (
              incident_id, previous_lat, previous_lng, corrected_lat, corrected_lng,
              previous_status, new_status, reason, verification_source, verified_by_user_id
            ) VALUES (?, ?, ?, ?, ?, 'reported', ?, ?, ?, ?)`,
            [
              incidentId,
              geoResult.latitude,
              geoResult.longitude,
              geoResult.latitude,
              geoResult.longitude,
              geoResult.locationStatus,
              geoResult.warnings.join(' | '),
              geoResult.exifConflict ? 'exif_suggestion' : 'ward_boundary_check',
              req.user.id,
            ]
          );
        }

        const savedEvidence = [];
        for (const p of parsedPhotos) {
          const ext = path.extname(p.file.originalname || '.jpg') || '.jpg';
          const safeName = `${incidentCode}-${crypto.randomBytes(6).toString('hex')}${ext}`;
          const rawPath = path.join(config.paths.uploadsRaw, safeName);
          const publicPath = path.join(config.paths.uploadsPublic, safeName);

          fs.writeFileSync(rawPath, p.file.buffer);
          fs.writeFileSync(publicPath, p.stripped.buffer);

          const [evRes] = await conn.execute(
            `INSERT INTO evidence (
              incident_id, report_id, uploaded_by_user_id, file_path, public_safe_path,
              original_filename, mime_type, file_size_bytes, sha256_hash,
              has_exif_gps, exif_lat, exif_lng, exif_stripped, evidence_stage
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'citizen_report')`,
            [
              incidentId,
              reportId,
              req.user.id,
              rawPath,
              `/evidence-public/${safeName}`,
              p.file.originalname.slice(0, 200),
              p.file.mimetype,
              p.file.size,
              p.sha256,
              p.exif.hasExifGps ? 1 : 0,
              p.exif.exifLat,
              p.exif.exifLng,
              p.stripped.exifStripped ? 1 : 0,
            ]
          );
          savedEvidence.push({
            id: evRes.insertId,
            publicSafePath: `/evidence-public/${safeName}`,
            sha256: p.sha256,
            hasExifGps: p.exif.hasExifGps,
            exifStripped: p.stripped.exifStripped,
          });
        }

        await logAudit({
          actorUserId: req.user.id,
          actorRole: req.user.role,
          actionType: 'INCIDENT_REPORTED',
          entityType: 'incident',
          entityId: incidentId,
          details: {
            incidentCode,
            category,
            intakeChannel,
            locationMethod: geoResult.methodUsed,
            locationStatus: geoResult.locationStatus,
            isWithinWard: geoResult.isWithinWard,
            enteredManualReview: isOtherUnknown,
          },
          ipAddress: req.ip,
          conn,
        });

        return {
          id: incidentId,
          incidentCode,
          status: initialStatus,
          workflowQueue: initialQueue,
          locationStatus: geoResult.locationStatus,
          isWithinWard: geoResult.isWithinWard,
          exifConflict: geoResult.exifConflict,
          warnings: geoResult.warnings,
          evidence: savedEvidence,
        };
      });

      const [createdRow] = await query('SELECT * FROM incidents WHERE id = ?', [created.id]);
      if (createdRow) {
        const decision = await evaluateIncidentPriority(createdRow, { persist: true, includeShap: true });
        created.priorityDecision = decision;
      }

      return res.status(201).json(created);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'Failed to submit incident.' });
    }
  }
);

// Citizen: view own submitted incidents (no private contact details of other citizens)
router.get('/my', requireAuth, async (req, res) => {
  try {
    const rows = await query(
      `SELECT DISTINCT i.id, i.incident_code, i.category, i.issue_type, i.title, i.description,
              i.status, i.workflow_queue, i.evidence_status, i.location_status,
              i.report_count, i.is_outside_ward, i.reported_at, i.resolved_at,
              i.citizen_feedback_rating, i.citizen_feedback_notes,
              l.latitude, l.longitude, l.nearby_address, l.landmark,
              pd.final_priority, pd.recommended_action
       FROM incidents i
       JOIN citizen_reports cr ON cr.incident_id = i.id
       LEFT JOIN incident_locations l ON l.incident_id = i.id AND l.is_current_active = 1
       LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
       WHERE cr.reporter_user_id = ?
       ORDER BY i.reported_at DESC`,
      [req.user.id]
    );
    res.json({ incidents: rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load your incidents.' });
  }
});

// Nearby existing incidents (sanitized public summary — no citizen PII)
router.get('/nearby', requireAuth, async (req, res) => {
  try {
    const lat = req.query.lat !== undefined ? Number(req.query.lat) : 12.977;
    const lng = req.query.lng !== undefined ? Number(req.query.lng) : 77.64;
    const radiusKm = Math.min(10, Math.max(0.1, Number(req.query.radiusKm || 2.5)));

    const rows = await query(
      `SELECT i.id, i.incident_code, i.category, i.issue_type, i.title,
              i.status, i.location_status, i.report_count, i.reported_at,
              l.latitude, l.longitude, l.landmark, l.road_name,
              pd.final_priority
       FROM incidents i
       JOIN incident_locations l ON l.incident_id = i.id AND l.is_current_active = 1
       LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
       WHERE i.status != 'merged_duplicate'
         AND l.latitude IS NOT NULL AND l.longitude IS NOT NULL`
    );

    const nearby = rows
      .map((r) => {
        const dist = haversineDistanceKm(lat, lng, Number(r.latitude), Number(r.longitude));
        return { ...r, distanceKm: dist !== null ? Number(dist.toFixed(3)) : null };
      })
      .filter((r) => r.distanceKm !== null && r.distanceKm <= radiusKm)
      .sort((a, b) => a.distanceKm - b.distanceKm);

    res.json({ incidents: nearby });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load nearby incidents.' });
  }
});

// Citizen: provide feedback after repair
router.post('/:id/feedback', requireAuth, async (req, res) => {
  try {
    const incidentId = Number(req.params.id);
    const rating = Number(req.body.rating);
    const notes = String(req.body.notes || '').trim().slice(0, 1000);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'Rating must be an integer between 1 and 5.' });
    }

    const rows = await query('SELECT id, status FROM incidents WHERE id = ?', [incidentId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Incident not found.' });
    }
    if (rows[0].status !== 'verified_resolved') {
      return res.status(400).json({ error: 'Feedback can only be submitted after repair verification.' });
    }

    await query(
      'UPDATE incidents SET citizen_feedback_rating = ?, citizen_feedback_notes = ? WHERE id = ?',
      [rating, notes, incidentId]
    );
    await logAudit({
      actorUserId: req.user.id,
      actorRole: req.user.role,
      actionType: 'CITIZEN_REPAIR_FEEDBACK',
      entityType: 'incident',
      entityId: incidentId,
      details: { rating, notes },
      ipAddress: req.ip,
    });
    res.json({ ok: true, incidentId, rating });
  } catch (err) {
    res.status(500).json({ error: 'Failed to submit feedback.' });
  }
});

// Citizen: request reopening if issue remains unresolved
router.post('/:id/reopen', requireAuth, async (req, res) => {
  try {
    const incidentId = Number(req.params.id);
    const reason = String(req.body.reason || '').trim();
    if (reason.length < 5) {
      return res.status(400).json({ error: 'Reason for reopening is required.' });
    }

    const rows = await query('SELECT id, status FROM incidents WHERE id = ?', [incidentId]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Incident not found.' });
    }

    await query(
      `UPDATE incidents SET status = 'reopened', workflow_queue = 'incident_repair', resolved_at = NULL WHERE id = ?`,
      [incidentId]
    );
    await logAudit({
      actorUserId: req.user.id,
      actorRole: req.user.role,
      actionType: 'INCIDENT_REOPEN_REQUESTED',
      entityType: 'incident',
      entityId: incidentId,
      details: { previousStatus: rows[0].status, reason },
      ipAddress: req.ip,
    });
    res.json({ ok: true, incidentId, status: 'reopened' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to reopen incident.' });
  }
});

// Incident detail view (role-scoped: strips citizen phone/email for non-officers)
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const incidentId = Number(req.params.id);
    const rows = await query(
      `SELECT i.*, l.latitude, l.longitude, l.gps_accuracy_m, l.method_used,
              l.nearby_address, l.landmark, l.road_name, l.locality, l.ward_name, l.directions,
              l.is_within_ward, a.asset_code, a.name AS asset_name, a.zone_name,
              pd.initial_ml_priority, pd.safety_adjusted_priority, pd.final_priority,
              pd.safety_rules_triggered_json, pd.decision_trace_json, pd.recommended_action,
              pd.rank_score, pd.days_unresolved,
              pp.predicted_class, pp.class_probabilities_json, pp.shap_values_json,
              pp.top_contributors_json, pp.missing_data_warnings_json, pp.is_fallback_mode
       FROM incidents i
       LEFT JOIN incident_locations l ON l.incident_id = i.id AND l.is_current_active = 1
       LEFT JOIN infrastructure_assets a ON a.id = i.asset_id
       LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
       LEFT JOIN priority_predictions pp ON pp.id = pd.prediction_id
       WHERE i.id = ?`,
      [incidentId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Incident not found.' });
    }
    const inc = rows[0];
    const evidence = await query(
      `SELECT id, public_safe_path, original_filename, mime_type, sha256_hash,
              has_exif_gps, exif_stripped, evidence_stage, notes, created_at
       FROM evidence WHERE incident_id = ? ORDER BY created_at DESC`,
      [incidentId]
    );
    const reports = await query(
      `SELECT cr.id, cr.intake_channel, cr.reporter_notes, cr.submitted_at, cr.is_primary_report,
              ${req.user.role === 'ward_officer' ? 'u.full_name AS reporter_name,' : "'Verified Reporter' AS reporter_name,"}
              cr.merged_from_incident_id
       FROM citizen_reports cr
       LEFT JOIN users u ON u.id = cr.reporter_user_id
       WHERE cr.incident_id = ?
       ORDER BY cr.submitted_at ASC`,
      [incidentId]
    );
    const locHistory = await query(
      `SELECT id, previous_lat, previous_lng, corrected_lat, corrected_lng,
              previous_status, new_status, reason, verification_source, created_at
       FROM location_verifications WHERE incident_id = ? ORDER BY created_at DESC`,
      [incidentId]
    );

    const reliability = assessIncidentReliability(inc, evidence);

    res.json({
      incident: inc,
      reliability,
      evidence,
      reports,
      locationVerifications: locHistory,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load incident details.' });
  }
});

module.exports = router;
