const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../../config/env');
const { query, withTransaction } = require('../../config/db');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { upload } = require('../../middleware/upload');
const { computeSha256, extractExifGpsFromJpeg, stripMetadataForPublicCopy } = require('../../utils/exif');
const { validateCoordinates } = require('../../utils/geo');
const { computeGreedyCrewSchedule, assignTaskToCrew } = require('./crewService');
const { logAudit } = require('../audit/auditService');

const router = express.Router();

// Officer: list crews, workers, assignments & pending repair verifications
router.get('/crews', requireAuth, requireRole('ward_officer', 'field_worker'), async (_req, res) => {
  try {
    const crews = await query(
      `SELECT mc.*, u.full_name AS lead_worker_name
       FROM maintenance_crews mc
       LEFT JOIN users u ON u.id = mc.lead_worker_user_id
       ORDER BY mc.id ASC`
    );
    const workers = await query(
      `SELECT id, full_name, role, ward_id FROM users WHERE role = 'field_worker' AND is_active = 1`
    );
    const assignments = await query(
      `SELECT ta.*, mc.crew_code, mc.name AS crew_name, u.full_name AS worker_name,
              i.incident_code, i.title AS incident_title, i.category AS incident_category,
              i.status AS incident_status
       FROM task_assignments ta
       JOIN maintenance_crews mc ON mc.id = ta.crew_id
       LEFT JOIN users u ON u.id = ta.field_worker_user_id
       LEFT JOIN incidents i ON i.id = ta.incident_id
       ORDER BY ta.assigned_at DESC`
    );
    const pendingRepairs = await query(
      `SELECT rr.*, i.incident_code, i.title AS incident_title, i.category,
              u.full_name AS worker_name,
              eb.public_safe_path AS before_photo_url,
              ea.public_safe_path AS after_photo_url
       FROM repair_records rr
       JOIN incidents i ON i.id = rr.incident_id
       JOIN users u ON u.id = rr.field_worker_user_id
       LEFT JOIN evidence eb ON eb.id = rr.before_evidence_id
       LEFT JOIN evidence ea ON ea.id = rr.after_evidence_id
       ORDER BY CASE WHEN rr.verification_status = 'pending' THEN 0 ELSE 1 END, rr.submitted_at DESC`
    );

    res.json({ crews, workers, assignments, pendingRepairs });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load crews and assignments.' });
  }
});

router.patch('/crews/:id/status', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const status = String(req.body.status || '').trim();
    if (!['available', 'assigned', 'off_duty'].includes(status)) {
      return res.status(400).json({ error: 'Invalid crew status.' });
    }
    const crewId = Number(req.params.id);
    await query('UPDATE maintenance_crews SET status = ? WHERE id = ?', [status, crewId]);
    await logAudit({
      actorUserId: req.user.id,
      actorRole: req.user.role,
      actionType: 'CREW_STATUS_UPDATED',
      entityType: 'maintenance_crew',
      entityId: crewId,
      details: { status },
      ipAddress: req.ip,
    });
    res.json({ ok: true, crewId, status });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update crew status.' });
  }
});

router.post('/crews/schedule-recommendations', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const schedule = await computeGreedyCrewSchedule({
      budgetLimitInr: req.body && req.body.budgetLimitInr !== undefined ? req.body.budgetLimitInr : null,
      hoursMultiplier: req.body && req.body.hoursMultiplier !== undefined ? Number(req.body.hoursMultiplier) : 1.0,
      unavailableCrewCodes: req.body && Array.isArray(req.body.unavailableCrewCodes) ? req.body.unavailableCrewCodes : [],
    });
    res.json(schedule);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to generate crew schedule.' });
  }
});

router.post('/crews/assign', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const result = await assignTaskToCrew({
      incidentId: req.body.incidentId ? Number(req.body.incidentId) : null,
      recommendationId: req.body.recommendationId ? Number(req.body.recommendationId) : null,
      crewId: Number(req.body.crewId),
      fieldWorkerUserId: req.body.fieldWorkerUserId ? Number(req.body.fieldWorkerUserId) : null,
      taskType: req.body.taskType || 'repair',
      inspectionInstructions: req.body.inspectionInstructions || '',
      estimatedDurationHours: Number(req.body.estimatedDurationHours || 2.5),
      estimatedCostInr: Number(req.body.estimatedCostInr || 6500),
      scheduledFor: req.body.scheduledFor || null,
      allowConcurrentOverride: Boolean(req.body.allowConcurrentOverride),
      officerUser: req.user,
      ipAddress: req.ip,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Failed to assign task.' });
  }
});

// Ward Officer ONLY: approve or reject submitted repair (field worker cannot close incident independently)
router.post('/crews/repairs/:repairId/verify', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const repairId = Number(req.params.repairId);
    const decision = String(req.body.decision || '').trim().toLowerCase(); // 'approved' | 'rejected'
    const notes = String(req.body.notes || '').trim();

    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be approved or rejected.' });
    }
    if (notes.length < 4) {
      return res.status(400).json({ error: 'Verification notes are required.' });
    }

    const result = await withTransaction(async (conn) => {
      const [rows] = await conn.execute('SELECT * FROM repair_records WHERE id = ?', [repairId]);
      if (rows.length === 0) {
        throw Object.assign(new Error('Repair record not found.'), { status: 404 });
      }
      const repair = rows[0];

      await conn.execute(
        `UPDATE repair_records
         SET verification_status = ?, verification_notes = ?, verified_by_officer_id = ?, verified_at = NOW()
         WHERE id = ?`,
        [decision, notes, req.user.id, repairId]
      );

      if (decision === 'approved') {
        await conn.execute(
          `UPDATE task_assignments SET status = 'verified', completed_at = NOW() WHERE id = ?`,
          [repair.assignment_id]
        );
        await conn.execute(
          `UPDATE incidents
           SET status = 'verified_resolved', workflow_queue = 'resolved', evidence_status = 'verified', resolved_at = NOW()
           WHERE id = ?`,
          [repair.incident_id]
        );
      } else {
        await conn.execute(
          `UPDATE task_assignments SET status = 'rejected_rework' WHERE id = ?`,
          [repair.assignment_id]
        );
        await conn.execute(
          `UPDATE incidents SET status = 'reopened', workflow_queue = 'incident_repair', resolved_at = NULL WHERE id = ?`,
          [repair.incident_id]
        );
      }

      await logAudit({
        actorUserId: req.user.id,
        actorRole: req.user.role,
        actionType: decision === 'approved' ? 'REPAIR_VERIFIED_CLOSED' : 'REPAIR_REJECTED_REWORK',
        entityType: 'incident',
        entityId: repair.incident_id,
        details: { repairId, assignmentId: repair.assignment_id, notes },
        ipAddress: req.ip,
        conn,
      });

      return { ok: true, repairId, incidentId: repair.incident_id, decision };
    });

    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Verification failed.' });
  }
});

// Field Worker Portal: view assigned tasks
router.get('/worker/tasks', requireAuth, requireRole('field_worker', 'ward_officer'), async (req, res) => {
  try {
    const isWorker = req.user.role === 'field_worker';
    const whereClause = isWorker ? 'WHERE (ta.field_worker_user_id = ? OR ta.field_worker_user_id IS NULL)' : '';
    const params = isWorker ? [req.user.id] : [];

    const tasks = await query(
      `SELECT ta.*, mc.crew_code, mc.name AS crew_name,
              i.incident_code, i.title AS incident_title, i.category AS incident_category,
              i.description AS incident_description, i.status AS incident_status, i.location_status,
              il.latitude, il.longitude, il.nearby_address, il.landmark,
              pd.final_priority, pd.recommended_action,
              a.id AS asset_id, a.asset_code, a.name AS asset_name, a.category AS asset_category,
              a.latitude AS asset_lat, a.longitude AS asset_lng
       FROM task_assignments ta
       JOIN maintenance_crews mc ON mc.id = ta.crew_id
       LEFT JOIN incidents i ON i.id = ta.incident_id
       LEFT JOIN incident_locations il ON il.incident_id = i.id AND il.is_current_active = 1
       LEFT JOIN priority_decisions pd ON pd.incident_id = i.id AND pd.is_current = 1
       LEFT JOIN inspection_recommendations ir ON ir.id = ta.recommendation_id
       LEFT JOIN infrastructure_assets a ON a.id = ir.asset_id
       ${whereClause}
       ORDER BY CASE WHEN ta.status IN ('assigned','en_route','in_progress','rejected_rework') THEN 0 ELSE 1 END, ta.assigned_at DESC`,
      params
    );
    res.json({ tasks });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load worker tasks.' });
  }
});

// Field Worker: update task in-progress / submit repair for officer approval (CANNOT close incident directly!)
router.post(
  '/worker/tasks/:assignmentId/submit-repair',
  requireAuth,
  requireRole('field_worker'),
  upload.fields([
    { name: 'beforePhoto', maxCount: 1 },
    { name: 'afterPhoto', maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const assignmentId = Number(req.params.assignmentId);
      const conditionNotes = String(req.body.conditionNotes || '').trim();
      const repairSummary = String(req.body.repairSummary || '').trim();
      const verifiedLat = req.body.verifiedLat !== undefined && req.body.verifiedLat !== '' ? Number(req.body.verifiedLat) : null;
      const verifiedLng = req.body.verifiedLng !== undefined && req.body.verifiedLng !== '' ? Number(req.body.verifiedLng) : null;

      if (conditionNotes.length < 5 || repairSummary.length < 5) {
        return res.status(400).json({
          error: 'Field condition notes and repair summary are required (min 5 characters each).',
        });
      }
      if (verifiedLat !== null || verifiedLng !== null) {
        const chk = validateCoordinates(verifiedLat, verifiedLng);
        if (!chk.valid) {
          return res.status(400).json({ error: chk.error });
        }
      }

      const saveEvidenceFile = async (conn, file, incidentId, stage) => {
        if (!file) return null;
        const exif = extractExifGpsFromJpeg(file.buffer);
        const sha256 = computeSha256(file.buffer);
        const stripped = stripMetadataForPublicCopy(file.buffer, file.mimetype);
        const ext = path.extname(file.originalname || '.jpg') || '.jpg';
        const safeName = `REPAIR-${incidentId}-${stage}-${crypto.randomBytes(5).toString('hex')}${ext}`;
        const rawPath = path.join(config.paths.uploadsRaw, safeName);
        const publicPath = path.join(config.paths.uploadsPublic, safeName);
        fs.writeFileSync(rawPath, file.buffer);
        fs.writeFileSync(publicPath, stripped.buffer);

        const [evRes] = await conn.execute(
          `INSERT INTO evidence (
            incident_id, uploaded_by_user_id, file_path, public_safe_path,
            original_filename, mime_type, file_size_bytes, sha256_hash,
            has_exif_gps, exif_lat, exif_lng, exif_stripped, evidence_stage
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            incidentId,
            req.user.id,
            rawPath,
            `/evidence-public/${safeName}`,
            file.originalname.slice(0, 200),
            file.mimetype,
            file.size,
            sha256,
            exif.hasExifGps ? 1 : 0,
            exif.exifLat,
            exif.exifLng,
            stripped.exifStripped ? 1 : 0,
            stage,
          ]
        );
        return evRes.insertId;
      };

      const result = await withTransaction(async (conn) => {
        const [aRows] = await conn.execute('SELECT * FROM task_assignments WHERE id = ?', [assignmentId]);
        if (aRows.length === 0) {
          throw Object.assign(new Error('Task assignment not found.'), { status: 404 });
        }
        const assign = aRows[0];
        if (!assign.incident_id) {
          throw Object.assign(new Error('This assignment is a proactive inspection without an incident; use inspection endpoint.'), {
            status: 400,
          });
        }

        const beforeFile = req.files && req.files.beforePhoto ? req.files.beforePhoto[0] : null;
        const afterFile = req.files && req.files.afterPhoto ? req.files.afterPhoto[0] : null;

        const beforeEvId = await saveEvidenceFile(conn, beforeFile, assign.incident_id, 'before_repair');
        const afterEvId = await saveEvidenceFile(conn, afterFile, assign.incident_id, 'after_repair');

        const [repRes] = await conn.execute(
          `INSERT INTO repair_records (
            assignment_id, incident_id, field_worker_user_id, field_condition_notes,
            verified_lat, verified_lng, before_evidence_id, after_evidence_id,
            repair_summary, verification_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
          [
            assignmentId,
            assign.incident_id,
            req.user.id,
            conditionNotes,
            verifiedLat,
            verifiedLng,
            beforeEvId,
            afterEvId,
            repairSummary,
          ]
        );

        await conn.execute(
          `UPDATE task_assignments SET status = 'submitted_for_verification' WHERE id = ?`,
          [assignmentId]
        );

        // Incident moves to awaiting_verification — NEVER directly to verified_resolved!
        await conn.execute(
          `UPDATE incidents SET status = 'awaiting_verification' WHERE id = ?`,
          [assign.incident_id]
        );

        await logAudit({
          actorUserId: req.user.id,
          actorRole: req.user.role,
          actionType: 'REPAIR_SUBMITTED_FOR_VERIFICATION',
          entityType: 'incident',
          entityId: assign.incident_id,
          details: { assignmentId, repairId: repRes.insertId, beforeEvId, afterEvId },
          ipAddress: req.ip,
          conn,
        });

        return {
          repairId: repRes.insertId,
          assignmentId,
          incidentId: assign.incident_id,
          incidentStatus: 'awaiting_verification',
          verificationStatus: 'pending',
        };
      });

      res.status(201).json(result);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message || 'Failed to submit repair.' });
    }
  }
);

// Field Worker: record proactive asset inspection (optionally create incident if defect discovered)
router.post('/worker/inspections/:assetId/record', requireAuth, requireRole('field_worker', 'ward_officer'), async (req, res) => {
  try {
    const assetId = Number(req.params.assetId);
    const conditionRating = String(req.body.conditionRating || 'fair').toLowerCase();
    const defectsFound = Boolean(req.body.defectsFound);
    const notes = String(req.body.notes || '').trim();
    if (!['good', 'fair', 'poor', 'critical', 'unknown'].includes(conditionRating)) {
      return res.status(400).json({ error: 'Invalid condition rating.' });
    }

    const result = await withTransaction(async (conn) => {
      const [assets] = await conn.execute('SELECT * FROM infrastructure_assets WHERE id = ?', [assetId]);
      if (assets.length === 0) {
        throw Object.assign(new Error('Asset not found.'), { status: 404 });
      }
      const asset = assets[0];

      const today = new Date().toISOString().slice(0, 10);
      const nextDate = new Date(Date.now() + Number(asset.inspection_interval_days || 180) * 86400000)
        .toISOString()
        .slice(0, 10);

      await conn.execute(
        `INSERT INTO inspection_records (asset_id, inspector_user_id, inspection_date, condition_rating, defects_found, notes)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [assetId, req.user.id, today, conditionRating, defectsFound ? 1 : 0, notes || 'Field inspection completed.']
      );

      await conn.execute(
        `UPDATE infrastructure_assets
         SET last_inspection_date = ?, previous_condition = ?, next_recommended_inspection_date = ?,
             data_completeness_pct = LEAST(100, GREATEST(data_completeness_pct, 85)),
             known_unresolved_defects = known_unresolved_defects + ?
         WHERE id = ?`,
        [today, conditionRating, nextDate, defectsFound ? 1 : 0, assetId]
      );

      await conn.execute(
        `UPDATE inspection_recommendations SET status = 'completed' WHERE asset_id = ? AND status IN ('recommended', 'scheduled')`,
        [assetId]
      );

      await conn.execute(
        `UPDATE task_assignments ta
         JOIN inspection_recommendations ir ON ir.id = ta.recommendation_id
         SET ta.status = 'verified', ta.completed_at = NOW()
         WHERE ir.asset_id = ? AND ta.status != 'verified'`,
        [assetId]
      );

      await logAudit({
        actorUserId: req.user.id,
        actorRole: req.user.role,
        actionType: 'ASSET_INSPECTION_RECORDED',
        entityType: 'infrastructure_asset',
        entityId: assetId,
        details: { assetCode: asset.asset_code, conditionRating, defectsFound, notes },
        ipAddress: req.ip,
        conn,
      });

      return { ok: true, assetId, assetCode: asset.asset_code, conditionRating, defectsFound };
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Failed to record inspection.' });
  }
});

module.exports = router;
