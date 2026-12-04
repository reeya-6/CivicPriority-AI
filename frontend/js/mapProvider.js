// Reusable, policy-compliant map provider abstraction + Google Maps URL helpers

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
    mapProvider: 'carto_dark',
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
    lng !== null &&
    lng !== undefined &&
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

export function renderGoogleMapsButtons(lat, lng, labelPrefix = 'Open in Google Maps') {
  const searchUrl = buildGoogleMapsSearchUrl(lat, lng);
  const dirUrl = buildGoogleMapsDirectionsUrl(lat, lng);
  if (!searchUrl || !dirUrl) {
    return `<span style="font-size:11.5px;color:var(--text-muted);">No verified coordinates for Google Maps link</span>`;
  }
  return `
    <a class="btn btn-sm" href="${searchUrl}" target="_blank" rel="noopener noreferrer">${labelPrefix}</a>
    <a class="btn btn-sm" href="${dirUrl}" target="_blank" rel="noopener noreferrer">Directions</a>
  `;
}

const TILE_PROVIDERS = {
  carto_dark: {
    label: 'CARTO Dark Basemap (OSM Data)',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    options: {
      subdomains: 'abcd',
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    },
  },
  carto_light: {
    label: 'CARTO Voyager Basemap (OSM Data)',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    options: {
      subdomains: 'abcd',
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    },
  },
  openstreetmap: {
    label: 'OpenStreetMap Standard Tiles',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    options: {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    },
  },
};

export function drawLocalSchematicWardOverlay(map, ward) {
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
      weight: 2,
      fillColor: '#0b192e',
      fillOpacity: 0.92,
    }
  ).addTo(group);

  // Independently created synthetic schematic grid lines inside Ward 42 Demo
  const latSteps = 5;
  const lngSteps = 5;
  for (let i = 1; i < latSteps; i++) {
    const lat = b.minLat + ((b.maxLat - b.minLat) * i) / latSteps;
    L.polyline(
      [
        [lat, b.minLng],
        [lat, b.maxLng],
      ],
      { color: 'rgba(148,163,184,0.28)', weight: 1, dashArray: '4 4' }
    ).addTo(group);
  }
  for (let j = 1; j < lngSteps; j++) {
    const lng = b.minLng + ((b.maxLng - b.minLng) * j) / lngSteps;
    L.polyline(
      [
        [b.minLat, lng],
        [b.maxLat, lng],
      ],
      { color: 'rgba(148,163,184,0.28)', weight: 1, dashArray: '4 4' }
    ).addTo(group);
  }

  // Label schematic zones clearly
  const zoneLabels = [
    [12.9785, 77.6345, 'Zone A: Market & Transit Corridor (Schematic)'],
    [12.9810, 77.6415, 'Zone B: Civic & Clinic Precinct (Schematic)'],
    [12.9720, 77.6455, 'Zone C: Peripheral Low-Reporting Belt (Schematic)'],
  ];
  for (const [zLat, zLng, txt] of zoneLabels) {
    L.circleMarker([zLat, zLng], { radius: 2, opacity: 0, fillOpacity: 0 })
      .bindTooltip(txt, { permanent: true, direction: 'center', opacity: 0.78 })
      .addTo(group);
  }

  return group;
}

/**
 * Attaches a policy-compliant basemap to a Leaflet map with an automatic
 * tile-error circuit breaker that halts failing requests and falls back to
 * the local schematic ward map without breaking UI or navigation.
 */
export async function attachPolicyCompliantBasemap(
  map,
  ward,
  {
    preferredProvider = null,
    onStatusChange = null,
  } = {}
) {
  const cfg = await getPublicMapConfig();
  const theme = document.documentElement.getAttribute('data-theme') || 'dark';
  let providerKey = preferredProvider || cfg.mapProvider || (theme === 'light' ? 'carto_light' : 'carto_dark');

  if (providerKey === 'google_maps' && !cfg.googleMapsEnabled) {
    if (onStatusChange) {
      onStatusChange({
        status: 'fallback',
        provider: 'carto_dark',
        message: 'Google Maps API key not configured; using authorized CARTO/OSM basemap.',
      });
    }
    providerKey = theme === 'light' ? 'carto_light' : 'carto_dark';
  }

  let activeTileLayer = null;
  let schematicLayer = null;
  let errorCount = 0;
  let halted = false;

  const activateSchematic = (reason) => {
    if (activeTileLayer) {
      try {
        map.removeLayer(activeTileLayer);
      } catch (_e) {}
      activeTileLayer = null;
    }
    if (!schematicLayer) {
      schematicLayer = drawLocalSchematicWardOverlay(map, ward);
    }
    if (onStatusChange) {
      onStatusChange({
        status: 'schematic_fallback',
        provider: 'schematic',
        message: reason || 'External map unavailable — Local Schematic Ward Map active (demo GeoJSON).',
      });
    }
  };

  if (providerKey === 'schematic') {
    activateSchematic('Local Schematic Ward Map selected (no external tile requests).');
    return { provider: 'schematic', activateSchematic };
  }

  const spec = TILE_PROVIDERS[providerKey] || TILE_PROVIDERS.carto_dark;
  activeTileLayer = L.tileLayer(spec.url, spec.options);

  activeTileLayer.on('tileerror', () => {
    if (halted) return;
    errorCount += 1;
    // Circuit breaker: stop requesting tiles after 3 errors to avoid spamming 403/network errors
    if (errorCount >= 3) {
      halted = true;
      activateSchematic(
        `Map tile provider (${spec.label}) blocked or unreachable. Switched to Local Schematic Ward Map; manual coordinates, landmarks, and Google Maps links remain active.`
      );
    }
  });

  activeTileLayer.on('load', () => {
    if (!halted && onStatusChange) {
      onStatusChange({
        status: 'ok',
        provider: providerKey,
        message: `${spec.label} active`,
      });
    }
  });

  activeTileLayer.addTo(map);
  if (onStatusChange) {
    onStatusChange({
      status: 'ok',
      provider: providerKey,
      message: `${spec.label} active`,
    });
  }

  return {
    provider: providerKey,
    activateSchematic,
    destroy: () => {
      if (activeTileLayer) {
        try { map.removeLayer(activeTileLayer); } catch (_e) {}
      }
      if (schematicLayer) {
        try { map.removeLayer(schematicLayer); } catch (_e) {}
      }
    },
  };
}
