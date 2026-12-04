const { query, withTransaction } = require('../../config/db');
const { validateCoordinates, isPointInGeoJsonPolygon, haversineDistanceKm } = require('../../utils/geo');
const { logAudit } = require('../audit/auditService');

const ALLOWED_METHODS = [
  'method_a_onsite',
  'method_b_remote_pin',
  'method_c_photo_exif',
  'method_d_landmark',
  'method_e_field_verified',
];

async function getWardByCodeOrId(wardIdOrCode) {
  const rows =
    typeof wardIdOrCode === 'number'
      ? await query('SELECT * FROM wards WHERE id = ?', [wardIdOrCode])
      : await query('SELECT * FROM wards WHERE code = ? OR id = ? LIMIT 1', [
          wardIdOrCode,
          Number(wardIdOrCode) || 0,
        ]);
  if (rows.length === 0) {
    throw Object.assign(new Error('Configured ward not found.'), { status: 404 });
  }
  const ward = rows[0];
  ward.boundary_geojson =
    typeof ward.boundary_geojson === 'string'
      ? JSON.parse(ward.boundary_geojson)
      : ward.boundary_geojson;
  return ward;
}

function evaluateGeoVerifyInput(payload, ward, exifResult = null) {
  const methodUsed = payload.methodUsed || 'method_b_remote_pin';
  if (!ALLOWED_METHODS.includes(methodUsed)) {
    throw Object.assign(new Error(`Unsupported GeoVerify method: ${methodUsed}`), { status: 400 });
  }

  const warnings = [];
  let latitude = payload.latitude !== undefined && payload.latitude !== '' && payload.latitude !== null ? Number(payload.latitude) : null;
  let longitude = payload.longitude !== undefined && payload.longitude !== '' && payload.longitude !== null ? Number(payload.longitude) : null;
  const gpsAccuracyM =
    payload.gpsAccuracyM !== undefined && payload.gpsAccuracyM !== '' && payload.gpsAccuracyM !== null
      ? Number(payload.gpsAccuracyM)
      : null;
  const citizenConfirmed = Boolean(payload.citizenConfirmed);

  let locationStatus = 'awaiting_verification';

  if (methodUsed === 'method_a_onsite') {
    if (latitude === null || longitude === null) {
      throw Object.assign(
        new Error('On-site reporting requires detected coordinates. Use Method B or D if geolocation is unavailable.'),
        { status: 400 }
      );
    }
    if (!citizenConfirmed) {
      throw Object.assign(
        new Error('Citizen must explicitly confirm the detected on-site incident location.'),
        { status: 400 }
      );
    }
    if (gpsAccuracyM !== null && gpsAccuracyM > 100) {
      warnings.push(
        `Poor GPS accuracy (${gpsAccuracyM}m). Verification or manual pin adjustment is recommended.`
      );
      locationStatus = 'awaiting_verification';
    } else {
      if (gpsAccuracyM !== null && gpsAccuracyM > 50) {
        warnings.push(`Moderate GPS accuracy (${gpsAccuracyM}m). Verify marker placement.`);
      }
      locationStatus = 'citizen_confirmed_gps';
    }
  } else if (methodUsed === 'method_b_remote_pin') {
    if (latitude === null || longitude === null) {
      throw Object.assign(
        new Error('Remote map selection requires selecting a map location.'),
        { status: 400 }
      );
    }
    locationStatus = 'manually_pinned';
  } else if (methodUsed === 'method_c_photo_exif') {
    if (!citizenConfirmed) {
      throw Object.assign(
        new Error('Photo-suggested EXIF coordinates require explicit citizen confirmation.'),
        { status: 400 }
      );
    }
    if (latitude === null || longitude === null) {
      if (exifResult && exifResult.hasExifGps) {
        latitude = exifResult.exifLat;
        longitude = exifResult.exifLng;
      } else {
        throw Object.assign(
          new Error('No valid GPS coordinates supplied or found in uploaded photo.'),
          { status: 400 }
        );
      }
    }
    locationStatus = 'photo_suggested';
  } else if (methodUsed === 'method_d_landmark') {
    const hasLandmarkInfo =
      Boolean(payload.landmark && String(payload.landmark).trim()) ||
      Boolean(payload.roadName && String(payload.roadName).trim()) ||
      Boolean(payload.locality && String(payload.locality).trim());
    if (!hasLandmarkInfo) {
      throw Object.assign(
        new Error('Landmark-assisted reporting requires at least a nearby landmark, road name, or locality.'),
        { status: 400 }
      );
    }
    locationStatus = 'approximate_location';
    if (latitude === null || longitude === null) {
      warnings.push('Exact coordinates not established. Incident marked as approximate location and recommended for field verification.');
    }
  } else if (methodUsed === 'method_e_field_verified') {
    if (latitude === null || longitude === null) {
      throw Object.assign(new Error('Field verification requires exact coordinates.'), { status: 400 });
    }
    locationStatus = 'field_verified';
  }

  let isWithinWard = true;
  if (latitude !== null && longitude !== null) {
    const coordCheck = validateCoordinates(latitude, longitude);
    if (!coordCheck.valid) {
      throw Object.assign(new Error(coordCheck.error), { status: 400 });
    }
    latitude = coordCheck.latitude;
    longitude = coordCheck.longitude;

    // Never silently move coordinates into the ward!
    isWithinWard = isPointInGeoJsonPolygon(latitude, longitude, ward.boundary_geojson);
    if (!isWithinWard) {
      warnings.push(
        `Reported coordinates (${latitude}, ${longitude}) lie outside ${ward.name}. Original coordinates preserved without silent relocation.`
      );
    }
  }

  // Check EXIF vs selected coordinates conflict (> 200m)
  let exifConflict = false;
  if (
    exifResult &&
    exifResult.hasExifGps &&
    latitude !== null &&
    longitude !== null &&
    methodUsed !== 'method_c_photo_exif'
  ) {
    const distKm = haversineDistanceKm(latitude, longitude, exifResult.exifLat, exifResult.exifLng);
    if (distKm !== null && distKm > 0.2) {
      exifConflict = true;
      warnings.push(
        `Photo EXIF GPS (${exifResult.exifLat}, ${exifResult.exifLng}) differs by ${(distKm * 1000).toFixed(0)}m from selected coordinates. Marked for location review without discarding report.`
      );
      if (locationStatus !== 'field_verified') {
        locationStatus = 'location_disputed';
      }
    }
  }

  return {
    methodUsed,
    latitude,
    longitude,
    gpsAccuracyM,
    nearbyAddress: payload.nearbyAddress ? String(payload.nearbyAddress).trim().slice(0, 255) : null,
    landmark: payload.landmark ? String(payload.landmark).trim().slice(0, 200) : null,
    roadName: payload.roadName ? String(payload.roadName).trim().slice(0, 200) : null,
    locality: payload.locality ? String(payload.locality).trim().slice(0, 150) : null,
    wardName: payload.wardName ? String(payload.wardName).trim().slice(0, 150) : ward.name,
    directions: payload.directions ? String(payload.directions).trim().slice(0, 1000) : null,
    isWithinWard,
    locationStatus,
    exifConflict,
    warnings,
  };
}

async function verifyOrCorrectIncidentLocation({
  incidentId,
  latitude,
  longitude,
  reason,
  verificationSource,
  newStatus = 'field_verified',
  actorUser,
  ipAddress = null,
}) {
  if (!reason || String(reason).trim().length < 5) {
    throw Object.assign(new Error('Verification or correction reason is required (min 5 characters).'), {
      status: 400,
    });
  }
  const coordCheck = validateCoordinates(latitude, longitude);
  if (!coordCheck.valid) {
    throw Object.assign(new Error(coordCheck.error), { status: 400 });
  }

  return withTransaction(async (conn) => {
    const [incRows] = await conn.execute(
      `SELECT i.id, i.ward_id, i.location_status, l.latitude AS prev_lat, l.longitude AS prev_lng
       FROM incidents i
       LEFT JOIN incident_locations l ON l.incident_id = i.id AND l.is_current_active = 1
       WHERE i.id = ?
       LIMIT 1`,
      [incidentId]
    );
    if (incRows.length === 0) {
      throw Object.assign(new Error('Incident not found.'), { status: 404 });
    }
    const inc = incRows[0];

    const [wardRows] = await conn.execute('SELECT boundary_geojson, name FROM wards WHERE id = ?', [inc.ward_id]);
    const wardBoundary =
      typeof wardRows[0].boundary_geojson === 'string'
        ? JSON.parse(wardRows[0].boundary_geojson)
        : wardRows[0].boundary_geojson;
    const isWithinWard = isPointInGeoJsonPolygon(
      coordCheck.latitude,
      coordCheck.longitude,
      wardBoundary
    );

    await conn.execute(
      'UPDATE incident_locations SET is_current_active = 0 WHERE incident_id = ? AND is_current_active = 1',
      [incidentId]
    );

    await conn.execute(
      `INSERT INTO incident_locations (
        incident_id, latitude, longitude, gps_accuracy_m, method_used,
        ward_name, is_within_ward, is_current_active
      ) VALUES (?, ?, ?, 5.0, 'method_e_field_verified', ?, ?, 1)`,
      [incidentId, coordCheck.latitude, coordCheck.longitude, wardRows[0].name, isWithinWard ? 1 : 0]
    );

    await conn.execute(
      'UPDATE incidents SET location_status = ?, is_outside_ward = ? WHERE id = ?',
      [newStatus, isWithinWard ? 0 : 1, incidentId]
    );

    await conn.execute(
      `INSERT INTO location_verifications (
        incident_id, previous_lat, previous_lng, corrected_lat, corrected_lng,
        previous_status, new_status, reason, verification_source, verified_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        incidentId,
        inc.prev_lat,
        inc.prev_lng,
        coordCheck.latitude,
        coordCheck.longitude,
        inc.location_status,
        newStatus,
        String(reason).trim(),
        verificationSource || 'field_worker_gps',
        actorUser.id,
      ]
    );

    await logAudit({
      actorUserId: actorUser.id,
      actorRole: actorUser.role,
      actionType: 'LOCATION_VERIFIED_OR_UPDATED',
      entityType: 'incident',
      entityId: incidentId,
      details: {
        previousLat: inc.prev_lat,
        previousLng: inc.prev_lng,
        correctedLat: coordCheck.latitude,
        correctedLng: coordCheck.longitude,
        isWithinWard,
        reason: String(reason).trim(),
      },
      ipAddress,
      conn,
    });

    return {
      incidentId,
      latitude: coordCheck.latitude,
      longitude: coordCheck.longitude,
      previousLat: inc.prev_lat,
      previousLng: inc.prev_lng,
      locationStatus: newStatus,
      isWithinWard,
    };
  });
}

module.exports = {
  ALLOWED_METHODS,
  getWardByCodeOrId,
  evaluateGeoVerifyInput,
  verifyOrCorrectIncidentLocation,
};
