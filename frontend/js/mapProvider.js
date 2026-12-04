// Policy-compliant, zero-API-key-required map abstraction + official Google Maps URL helpers

let publicConfigCache = null;

export async function getPublicMapConfig() {
  if (publicConfigCache) return publicConfigCache;
  try {
    const res = await fetch('/api/config/public');
    if (res.ok) {
      publicConfigCache = await res.json();
      return publicConfigCache;
    }
  } catch (_err) {}
  return {
    mapProvider: 'schematic',
    googleMapsEnabled: false,
    googleMapsApiKey: null,
  };
}

export function isValidCoordPair(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    lat !== null &&
    lat !== undefined &&
    lat !== '' &&
    lng !== null &&
    lng !== undefined &&
    lng !== '' &&
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    nLat >= -90 &&
    nLat <= 90 &&
    nLng >= -180 &&
    nLng <= 180 &&
    !(nLat === 0 && nLng === 0)
  );
}

export function buildGoogleMapsSearchUrl(lat, lng) {
  if (!isValidCoordPair(lat, lng)) return null;
  const query = `${Number(lat).toFixed(7)},${Number(lng).toFixed(7)}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function buildGoogleMapsDirectionsUrl(lat, lng) {
  if (!isValidCoordPair(lat, lng)) return null;
  const dest = `${Number(lat).toFixed(7)},${Number(lng).toFixed(7)}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
}

export function renderGoogleMapsButtons(lat, lng, isUncertain = false) {
  const searchUrl = buildGoogleMapsSearchUrl(lat, lng);
  const dirUrl = buildGoogleMapsDirectionsUrl(lat, lng);
  if (!searchUrl || !dirUrl) {
    return `<span style="font-size:12px;color:var(--text-muted);">Coordinates unavailable — verify landmark on site</span>`;
  }
  const openLabel = isUncertain ? 'View Approximate Area in Google Maps' : 'Open in Google Maps';
  return `
    <a class="btn btn-sm" href="${searchUrl}" target="_blank" rel="noopener noreferrer">${openLabel}</a>
    ${!isUncertain ? `<a class="btn btn-sm" href="${dirUrl}" target="_blank" rel="noopener noreferrer">Get Directions</a>` : ''}
  `;
}

/**
 * Clean, independently created Local Demonstration Ward View.
 * Never requests blocked or API-key-gated external tile images.
 */
export function drawDemonstrationWardView(map, ward) {
  if (!map || !ward || !ward.bounds) return null;
  const b = ward.bounds;
  const group = L.layerGroup().addTo(map);

  L.rectangle(
    [
      [b.minLat, b.minLng],
      [b.maxLat, b.maxLng],
    ],
    {
      color: '#14b8a6',
      weight: 2.5,
      fillColor: '#0c1c33',
      fillOpacity: 0.95,
    }
  ).addTo(group);

  // Subtle schematic grid
  for (let i = 1; i < 6; i++) {
    const lat = b.minLat + ((b.maxLat - b.minLat) * i) / 6;
    L.polyline([[lat, b.minLng], [lat, b.maxLng]], {
      color: 'rgba(148,163,184,0.16)',
      weight: 1,
      dashArray: '4 4',
    }).addTo(group);
  }
  for (let j = 1; j < 6; j++) {
    const lng = b.minLng + ((b.maxLng - b.minLng) * j) / 6;
    L.polyline([[b.minLat, lng], [b.maxLat, lng]], {
      color: 'rgba(148,163,184,0.16)',
      weight: 1,
      dashArray: '4 4',
    }).addTo(group);
  }

  // Schematic Demo Corridors (independently created visual guides)
  const corridors = [
    { name: 'Market Main Road', pts: [[12.9765, 77.6290], [12.9785, 77.6380]] },
    { name: '100ft Corridor', pts: [[12.9700, 77.6348], [12.9845, 77.6352]] },
    { name: 'Civic & Clinic Avenue', pts: [[12.9760, 77.6380], [12.9835, 77.6460]] },
    { name: 'Peripheral Cross Road', pts: [[12.9710, 77.6395], [12.9748, 77.6505]] },
  ];
  for (const c of corridors) {
    L.polyline(c.pts, { color: 'rgba(56,189,248,0.42)', weight: 3 })
      .bindTooltip(c.name, { sticky: true })
      .addTo(group);
  }

  // Zone Labels
  const zoneLabels = [
    [12.9828, 77.6325, 'Zone A: Market & Transit'],
    [12.9838, 77.6425, 'Zone B: Civic & Clinic'],
    [12.9698, 77.6455, 'Zone C: Peripheral Belt'],
  ];
  for (const [zLat, zLng, txt] of zoneLabels) {
    L.circleMarker([zLat, zLng], { radius: 1, opacity: 0, fillOpacity: 0 })
      .bindTooltip(txt, { permanent: true, direction: 'center', opacity: 0.85 })
      .addTo(group);
  }

  return group;
}

/**
 * Attaches the clean no-key Demonstration Ward View by default.
 * Never loads CARTO or blocked OSM tile images.
 */
export async function attachWardVisualization(map, ward, { onStatusChange = null } = {}) {
  const cfg = await getPublicMapConfig();
  drawDemonstrationWardView(map, ward);

  const info = {
    status: 'schematic_demo',
    provider: cfg.googleMapsEnabled && cfg.mapProvider === 'google_maps' ? 'google_maps_optional' : 'demo_ward_view',
    message: 'Demonstration Ward View (No-Key Mode — not a live street map). Use "Open in Google Maps" for street-level view and directions.',
  };

  if (onStatusChange) {
    onStatusChange(info);
  }
  return info;
}
