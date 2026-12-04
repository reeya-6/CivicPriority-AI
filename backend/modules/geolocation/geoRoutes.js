const express = require('express');
const config = require('../../config/env');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { upload } = require('../../middleware/upload');
const { extractExifGpsFromJpeg } = require('../../utils/exif');
const { searchAddress, reverseGeocode } = require('../geocoding/geocodingService');
const { getWardByCodeOrId, verifyOrCorrectIncidentLocation } = require('./geoVerifyService');

const router = express.Router();

router.get('/ward', async (_req, res) => {
  try {
    const ward = await getWardByCodeOrId(config.demoWardCode);
    res.json({
      id: ward.id,
      code: ward.code,
      name: ward.name,
      city: ward.city,
      district: ward.district,
      state: ward.state,
      isFictionalDemo: Boolean(ward.is_fictional_demo),
      center: { lat: Number(ward.center_lat), lng: Number(ward.center_lng) },
      bounds: {
        minLat: Number(ward.min_lat),
        maxLat: Number(ward.max_lat),
        minLng: Number(ward.min_lng),
        maxLng: Number(ward.max_lng),
      },
      boundaryGeojson: ward.boundary_geojson,
      coverageDisclaimer:
        'Demonstration ward coverage only (Fictional Ward 42, Karnataka). Does not represent nationwide live municipal data.',
    });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message || 'Failed to load ward.' });
  }
});

router.get('/geocoding/search', requireAuth, async (req, res) => {
  try {
    if (req.query.autocomplete === 'true') {
      return res.status(400).json({
        error: 'Keystroke-based autocomplete is disabled to comply with OpenStreetMap Nominatim usage policy.',
      });
    }
    const result = await searchAddress(req.query.q);
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.get('/geocoding/reverse', requireAuth, async (req, res) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
    }
    const result = await reverseGeocode(lat, lng);
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Method C helper: Inspect uploaded JPEG for EXIF GPS before submission
router.post('/geoverify/inspect-photo', requireAuth, upload.single('photo'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Photo file is required.' });
  }
  const exif = extractExifGpsFromJpeg(req.file.buffer);
  return res.json({
    hasExifGps: exif.hasExifGps,
    exifLat: exif.exifLat,
    exifLng: exif.exifLng,
    note: exif.hasExifGps
      ? 'EXIF GPS metadata found. Requires explicit citizen confirmation; EXIF is not treated as proof of authenticity.'
      : 'No GPS EXIF metadata found in photo. Please select location manually on the map.',
  });
});

// Method E: Officer or Field Worker verifies/updates incident coordinates
router.post(
  '/incidents/:id/location-verify',
  requireAuth,
  requireRole('ward_officer', 'field_worker'),
  async (req, res) => {
    try {
      const result = await verifyOrCorrectIncidentLocation({
        incidentId: Number(req.params.id),
        latitude: req.body.latitude,
        longitude: req.body.longitude,
        reason: req.body.reason,
        verificationSource:
          req.user.role === 'field_worker' ? 'field_worker_gps' : 'officer_correction',
        newStatus: req.body.newStatus || 'field_verified',
        actorUser: req.user,
        ipAddress: req.ip,
      });
      res.json(result);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

module.exports = router;
