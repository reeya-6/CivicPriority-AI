const express = require('express');
const { requireAuth, requireRole } = require('../../middleware/auth');
const {
  analyzeSilentZones,
  syncAndScheduleProactiveInspection,
} = require('./silentZoneService');

const router = express.Router();

router.get('/silent-zones', requireAuth, requireRole('ward_officer', 'field_worker'), async (_req, res) => {
  try {
    const data = await analyzeSilentZones();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to analyze silent zones.' });
  }
});

router.post('/schedule', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const assetId = Number(req.body.assetId);
    const scheduledDate = String(req.body.scheduledDate || new Date(Date.now() + 86400000).toISOString().slice(0, 10));
    const crewId = req.body.crewId ? Number(req.body.crewId) : null;
    const fieldWorkerUserId = req.body.fieldWorkerUserId ? Number(req.body.fieldWorkerUserId) : null;
    const instructions = String(req.body.instructions || '').trim();

    if (!Number.isInteger(assetId) || assetId <= 0) {
      return res.status(400).json({ error: 'Valid assetId is required.' });
    }
    const result = await syncAndScheduleProactiveInspection({
      assetId,
      scheduledDate,
      crewId,
      fieldWorkerUserId,
      instructions,
      officerUser: req.user,
      ipAddress: req.ip,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Failed to schedule proactive inspection.' });
  }
});

module.exports = router;
