const express = require('express');
const { query } = require('../../config/db');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { evaluateAndPersistReminders } = require('./reminderService');
const { logAudit } = require('../audit/auditService');

const router = express.Router();

router.get('/', requireAuth, requireRole('ward_officer', 'field_worker'), async (_req, res) => {
  try {
    const reminders = await evaluateAndPersistReminders();
    res.json({ reminders });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to load reminders.' });
  }
});

router.post('/evaluate', requireAuth, requireRole('ward_officer'), async (_req, res) => {
  try {
    const reminders = await evaluateAndPersistReminders();
    res.json({ count: reminders.length, reminders });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to evaluate reminders.' });
  }
});

router.post('/:id/acknowledge', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    await query(
      `UPDATE reminders SET status = 'acknowledged', acknowledged_by_user_id = ? WHERE id = ?`,
      [req.user.id, id]
    );
    await logAudit({
      actorUserId: req.user.id,
      actorRole: req.user.role,
      actionType: 'REMINDER_ACKNOWLEDGED',
      entityType: 'reminder',
      entityId: id,
      ipAddress: req.ip,
    });
    res.json({ ok: true, id, status: 'acknowledged' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to acknowledge reminder.' });
  }
});

module.exports = router;
