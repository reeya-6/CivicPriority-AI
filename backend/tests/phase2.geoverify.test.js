process.env.NODE_ENV = 'test';
process.env.USE_EMBEDDED_MYSQL = 'true';

const request = require('supertest');
const piexif = require('piexifjs');
const { query, closeDb } = require('../config/db');
const { seedDatabase } = require('../db/seed');
const { createApp } = require('../app');
const { searchAddress, resetGeocodingCacheForTest } = require('../modules/geocoding/geocodingService');

let app;

// Minimal valid 1x1 JPEG bytes for upload & EXIF tests
function createTestJpegBuffer({ withExifGps = false, lat = 12.978, lng = 77.634 } = {}) {
  // Base64 of a minimal 1x1 JPEG
  const baseJpegB64 =
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const rawBuf = Buffer.from(baseJpegB64, 'base64');
  if (!withExifGps) {
    return rawBuf;
  }
  const toDms = (deg) => {
    const abs = Math.abs(deg);
    const d = Math.floor(abs);
    const mFloat = (abs - d) * 60;
    const m = Math.floor(mFloat);
    const s = Math.round((mFloat - m) * 60 * 100);
    return [
      [d, 1],
      [m, 1],
      [s, 100],
    ];
  };
  const exifObj = {
    GPS: {
      [piexif.GPSIFD.GPSLatitudeRef]: lat >= 0 ? 'N' : 'S',
      [piexif.GPSIFD.GPSLatitude]: toDms(lat),
      [piexif.GPSIFD.GPSLongitudeRef]: lng >= 0 ? 'E' : 'W',
      [piexif.GPSIFD.GPSLongitude]: toDms(lng),
    },
  };
  const exifBytes = piexif.dump(exifObj);
  const inserted = piexif.insert(exifBytes, rawBuf.toString('binary'));
  return Buffer.from(inserted, 'binary');
}

beforeAll(async () => {
  await seedDatabase({ force: true });
  app = createApp();
}, 120000);

afterAll(async () => {
  await closeDb();
}, 30000);

describe('Phase 2: GeoVerify, Geocoding, Reporting, EXIF & Duplicates', () => {
  test('citizen reports pothole from home via manual map pin without collecting home location', async () => {
    const agent = request.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .send({ email: 'citizen@civicpriority.demo', password: 'DemoCitizen@123' });
    const csrf = login.body.csrfToken;

    const res = await agent
      .post('/api/incidents')
      .set('X-CSRF-Token', csrf)
      .send({
        category: 'roads',
        issueType: 'pothole',
        title: 'Remote Reported Pothole near 100ft Cross',
        description: 'Observed pothole earlier today and pinning location from home.',
        methodUsed: 'method_b_remote_pin',
        latitude: 12.9765,
        longitude: 77.6382,
        roadName: '100ft Cross Road',
        observations: {
          damage_severity: 'moderate',
          observed_functional_condition: 'partially_impaired',
          safety_risk: 'moderate',
          pedestrian_exposure: 'high',
          vehicle_exposure: 'high',
          pothole_dimensions_cm: '40x30x8',
        },
      });
    expect(res.status).toBe(201);
    expect(res.body.locationStatus).toBe('manually_pinned');
    expect(res.body.isWithinWard).toBe(true);
  });

  test('poor GPS accuracy triggers warning and outside-ward incident is NOT silently moved inside ward', async () => {
    const agent = request.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .send({ email: 'citizen@civicpriority.demo', password: 'DemoCitizen@123' });
    const csrf = login.body.csrfToken;

    // Poor GPS accuracy (>100m) + outside ward coordinates (e.g. 12.9200, 77.6000)
    const res = await agent
      .post('/api/incidents')
      .set('X-CSRF-Token', csrf)
      .send({
        category: 'drainage',
        issueType: 'overflow',
        title: 'Outside Ward Drain Overflow with Poor GPS',
        description: 'Drain overflowing near southern boundary road.',
        methodUsed: 'method_a_onsite',
        citizenConfirmed: true,
        latitude: 12.92,
        longitude: 77.6,
        gpsAccuracyM: 185,
        observations: {
          damage_severity: 'high',
          safety_risk: 'high',
          overflow: true,
        },
      });

    expect(res.status).toBe(201);
    expect(res.body.isWithinWard).toBe(false);
    expect(res.body.locationStatus).toBe('awaiting_verification');
    expect(res.body.warnings.some((w) => w.includes('Poor GPS accuracy'))).toBe(true);
    expect(res.body.warnings.some((w) => w.includes('outside'))).toBe(true);

    // Verify exact coordinates were preserved in DB without silent clamping
    const [loc] = await query(
      'SELECT latitude, longitude, is_within_ward FROM incident_locations WHERE incident_id = ? AND is_current_active = 1',
      [res.body.id]
    );
    expect(Number(loc.latitude)).toBeCloseTo(12.92, 4);
    expect(Number(loc.longitude)).toBeCloseTo(77.6, 4);
    expect(loc.is_within_ward).toBe(0);
  });

  test('photo without EXIF, photo EXIF conflict, and EXIF stripping for public copy work cleanly', async () => {
    const agent = request.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .send({ email: 'citizen@civicpriority.demo', password: 'DemoCitizen@123' });
    const csrf = login.body.csrfToken;

    const noExifBuf = createTestJpegBuffer({ withExifGps: false });
    const inspectNoExif = await agent
      .post('/api/geoverify/inspect-photo')
      .set('X-CSRF-Token', csrf)
      .attach('photo', noExifBuf, 'noexif.jpg');
    expect(inspectNoExif.status).toBe(200);
    expect(inspectNoExif.body.hasExifGps).toBe(false);

    // Upload JPEG with EXIF GPS at (12.9840, 77.6490) while pinning at (12.9710, 77.6310) -> conflict > 200m
    const exifBuf = createTestJpegBuffer({ withExifGps: true, lat: 12.984, lng: 77.649 });
    const conflictRes = await agent
      .post('/api/incidents')
      .set('X-CSRF-Token', csrf)
      .set('Accept', 'application/json')
      .field('category', 'streetlights')
      .field('issueType', 'flickering_fixture')
      .field('title', 'Conflicting Photo Location Streetlight')
      .field('description', 'Photo taken from nearby intersection while pinning pole location.')
      .field('methodUsed', 'method_b_remote_pin')
      .field('latitude', '12.9710')
      .field('longitude', '77.6310')
      .field('observations', JSON.stringify({ functionality: 'intermittent', safety_risk: 'moderate' }))
      .attach('photos', exifBuf, 'pole.jpg');

    expect(conflictRes.status).toBe(201);
    expect(conflictRes.body.exifConflict).toBe(true);
    expect(conflictRes.body.locationStatus).toBe('location_disputed');
    expect(conflictRes.body.evidence[0].hasExifGps).toBe(true);
    expect(conflictRes.body.evidence[0].exifStripped).toBe(true);
  });

  test('other_unknown category enters manual_review queue rather than rejection', async () => {
    const agent = request.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .send({ email: 'citizen@civicpriority.demo', password: 'DemoCitizen@123' });
    const csrf = login.body.csrfToken;

    const res = await agent
      .post('/api/incidents')
      .set('X-CSRF-Token', csrf)
      .send({
        category: 'other_unknown',
        issueType: 'unusual_sink_cavity',
        title: 'Unusual Cavity Near Transformer Plinth',
        description: 'Unclassified hollow sound under pavement slabs near feeder box.',
        methodUsed: 'method_d_landmark',
        landmark: 'Near Zone B Feeder Transformer',
        roadName: 'Civic Cross 4',
        locality: 'Civic Precinct',
      });

    expect(res.status).toBe(201);
    expect(res.body.workflowQueue).toBe('manual_review');
    expect(res.body.locationStatus).toBe('approximate_location');
  });

  test('geocoding fallback handles map/API unavailability cleanly', async () => {
    resetGeocodingCacheForTest();
    const failingFetch = async () => {
      throw new Error('Network unreachable');
    };
    const result = await searchAddress('Market Junction', { fetchImpl: failingFetch });
    expect(result.ok).toBe(false);
    expect(result.offlineFallback).toBe(true);
    expect(result.results.length).toBeGreaterThan(0);
    expect(result.results[0].source).toBe('local_demo_fallback');
  });
});
