const express = require('express');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { computeDbscanHotspots, getAllMapLayers } = require('./spatialService');

const router = express.Router();

router.get('/map-layers', requireAuth, requireRole('ward_officer', 'field_worker'), async (_req, res) => {
  try {
    const data = await getAllMapLayers();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to load GIS map layers.' });
  }
});

router.post('/dbscan', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const categories = Array.isArray(req.body.categories) ? req.body.categories : [];
    const daysBack = Number(req.body.daysBack || 90);
    const epsKm = Number(req.body.epsKm || 0.4);
    const minSamples = Number(req.body.minSamples || 3);

    const result = await computeDbscanHotspots({ categories, daysBack, epsKm, minSamples });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message || 'DBSCAN hotspot computation failed.' });
  }
});

module.exports = router;
