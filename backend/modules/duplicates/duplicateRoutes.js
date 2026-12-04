const express = require('express');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { findDuplicateCandidates, mergeDuplicateIncidents } = require('./duplicateService');

const router = express.Router();

router.get(
  '/incidents/:id/duplicates',
  requireAuth,
  requireRole('ward_officer'),
  async (req, res) => {
    try {
      const candidates = await findDuplicateCandidates(Number(req.params.id));
      res.json({ incidentId: Number(req.params.id), candidates });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

router.post(
  '/incidents/:id/merge',
  requireAuth,
  requireRole('ward_officer'),
  async (req, res) => {
    try {
      const result = await mergeDuplicateIncidents({
        primaryIncidentId: Number(req.params.id),
        duplicateIncidentId: Number(req.body.duplicateIncidentId),
        justification: req.body.justification,
        officerUser: req.user,
        ipAddress: req.ip,
      });
      res.json(result);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

module.exports = router;
