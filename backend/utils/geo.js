const EARTH_RADIUS_KM = 6371.0;

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  if (
    !Number.isFinite(lat1) ||
    !Number.isFinite(lng1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lng2)
  ) {
    return null;
  }
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

function validateCoordinates(lat, lng) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) {
    return { valid: false, error: 'Coordinates must be finite numbers.' };
  }
  if (numLat < -90 || numLat > 90) {
    return { valid: false, error: 'Latitude must be between -90 and 90.' };
  }
  if (numLng < -180 || numLng > 180) {
    return { valid: false, error: 'Longitude must be between -180 and 180.' };
  }
  if (numLat === 0 && numLng === 0) {
    return { valid: false, error: 'Coordinates (0, 0) are invalid for municipal reporting.' };
  }
  return {
    valid: true,
    latitude: Number(numLat.toFixed(7)),
    longitude: Number(numLng.toFixed(7)),
  };
}

/**
 * Ray-casting point-in-ring check. Ring vertices are [lng, lat].
 */
function pointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isPointInGeoJsonPolygon(lat, lng, geojson) {
  if (!geojson) return false;
  const geom = geojson.type === 'Feature' ? geojson.geometry : geojson;
  if (!geom || !geom.coordinates) return false;

  if (geom.type === 'Polygon') {
    const outer = geom.coordinates[0];
    if (!pointInRing(lng, lat, outer)) return false;
    for (let h = 1; h < geom.coordinates.length; h++) {
      if (pointInRing(lng, lat, geom.coordinates[h])) return false;
    }
    return true;
  }
  if (geom.type === 'MultiPolygon') {
    return geom.coordinates.some((poly) => {
      const outer = poly[0];
      if (!pointInRing(lng, lat, outer)) return false;
      for (let h = 1; h < poly.length; h++) {
        if (pointInRing(lng, lat, poly[h])) return false;
      }
      return true;
    });
  }
  return false;
}

module.exports = {
  haversineDistanceKm,
  validateCoordinates,
  isPointInGeoJsonPolygon,
};
