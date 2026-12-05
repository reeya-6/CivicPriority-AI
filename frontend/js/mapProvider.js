// Official Google Maps JavaScript API loader + Leaflet Demonstration Ward fallback + Google Maps URL helpers

let publicConfigCache = null;
let googleLoadPromise = null;
let googleAuthFailed = false;
let googleLoadErrorReason = null;
const activeFallbackCallbacks = new Set();

if (typeof window !== 'undefined') {
  const prevAuthFailure = window.gm_authFailure;
  window.gm_authFailure = () => {
    googleAuthFailed = true;
    googleLoadErrorReason = 'Google Maps authentication or quota check failed (gm_authFailure). Check GOOGLE_MAPS_API_KEY, referrer restrictions, or Demo Key quota.';
    if (typeof prevAuthFailure === 'function') {
      try { prevAuthFailure(); } catch (_e) {}
    }
    for (const cb of activeFallbackCallbacks) {
      try { cb(googleLoadErrorReason); } catch (_e) {}
    }
  };
}

export async function getPublicMapConfig(forceRefresh = false) {
  if (publicConfigCache && !forceRefresh) return publicConfigCache;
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
    googleMapsMapId: 'DEMO_MAP_ID',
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
 * Loads the official Google Maps JavaScript API script asynchronously (never unofficial tile URLs).
 */
export function loadGoogleMapsApi(apiKey) {
  if (googleAuthFailed) {
    return Promise.reject(new Error(googleLoadErrorReason || 'Google Maps authentication failed.'));
  }
  if (window.google && window.google.maps && typeof window.google.maps.importLibrary === 'function') {
    return Promise.resolve(window.google.maps);
  }
  if (googleLoadPromise) return googleLoadPromise;

  googleLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-cp-google-maps]');
    if (existing) existing.remove();

    const timer = setTimeout(() => {
      googleLoadErrorReason = 'Timed out loading Google Maps JavaScript API.';
      googleLoadPromise = null;
      reject(new Error(googleLoadErrorReason));
    }, 9000);

    window.__cpGoogleMapsReady = () => {
      clearTimeout(timer);
      if (googleAuthFailed) {
        googleLoadPromise = null;
        reject(new Error(googleLoadErrorReason || 'Google Maps authentication failed.'));
        return;
      }
      resolve(window.google.maps);
    };

    const script = document.createElement('script');
    script.setAttribute('data-cp-google-maps', 'true');
    script.async = true;
    script.defer = true;
    script.src =
      `https://maps.googleapis.com/maps/api/js` +
      `?key=${encodeURIComponent(apiKey)}` +
      `&v=weekly&loading=async&libraries=marker&callback=__cpGoogleMapsReady`;

    script.onerror = () => {
      clearTimeout(timer);
      googleLoadErrorReason = 'Could not reach maps.googleapis.com (offline or blocked).';
      googleLoadPromise = null;
      reject(new Error(googleLoadErrorReason));
    };

    document.head.appendChild(script);
  });

  return googleLoadPromise;
}

/**
 * Clean, independently created Local Demonstration Ward View (Leaflet fallback).
 * Never requests blocked OSM tiles or unofficial Google tile URLs.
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
      color: '#0E9AA7',
      weight: 2.5,
      fillColor: '#F8FAFC',
      fillOpacity: 0.96,
    }
  ).addTo(group);

  for (let i = 1; i < 6; i++) {
    const lat = b.minLat + ((b.maxLat - b.minLat) * i) / 6;
    L.polyline([[lat, b.minLng], [lat, b.maxLng]], {
      color: 'rgba(18, 38, 63, 0.1)',
      weight: 1,
      dashArray: '4 4',
    }).addTo(group);
  }
  for (let j = 1; j < 6; j++) {
    const lng = b.minLng + ((b.maxLng - b.minLng) * j) / 6;
    L.polyline([[b.minLat, lng], [b.maxLat, lng]], {
      color: 'rgba(18, 38, 63, 0.1)',
      weight: 1,
      dashArray: '4 4',
    }).addTo(group);
  }

  const corridors = [
    { name: 'Market Main Road', pts: [[12.9765, 77.6290], [12.9785, 77.6380]] },
    { name: '100ft Corridor', pts: [[12.9700, 77.6348], [12.9845, 77.6352]] },
    { name: 'Civic & Clinic Avenue', pts: [[12.9760, 77.6380], [12.9835, 77.6460]] },
    { name: 'Peripheral Cross Road', pts: [[12.9710, 77.6395], [12.9748, 77.6505]] },
  ];
  for (const c of corridors) {
    L.polyline(c.pts, { color: 'rgba(18, 38, 63, 0.35)', weight: 3.5 })
      .bindTooltip(c.name, { sticky: true })
      .addTo(group);
  }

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

export async function attachWardVisualization(map, ward, { onStatusChange = null } = {}) {
  const cfg = await getPublicMapConfig();
  drawDemonstrationWardView(map, ward);

  const info = {
    status: cfg.mapProvider === 'google_maps' && !cfg.googleMapsEnabled ? 'missing_key_fallback' : 'schematic_demo',
    provider: 'demo_ward_view',
    message:
      cfg.mapProvider === 'google_maps' && !cfg.googleMapsEnabled
        ? 'Google Maps key missing in .env (GOOGLE_MAPS_API_KEY) — using Demonstration Ward View.'
        : 'Demonstration Ward View (No-Key Mode — not a live street map). Use "Open in Google Maps" for street-level view and directions.',
  };

  if (onStatusChange) {
    onStatusChange(info);
  }
  return info;
}

function createPinElement(radius, borderColor, fillColor, tooltipText) {
  const size = Math.max(14, Number(radius || 8) * 2 + 2);
  const el = document.createElement('div');
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.style.borderRadius = '50%';
  el.style.background = fillColor || '#0E9AA7';
  el.style.border = `2.5px solid ${borderColor || '#FFFFFF'}`;
  el.style.boxShadow = '0 2px 6px rgba(18, 38, 63, 0.35)';
  el.style.cursor = 'pointer';
  if (tooltipText) el.title = tooltipText;
  return el;
}

function extractLatLng(pos) {
  if (!pos) return null;
  const lat = typeof pos.lat === 'function' ? pos.lat() : Number(pos.lat);
  const lng = typeof pos.lng === 'function' ? pos.lng() : Number(pos.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/**
 * Unified map controller supporting Official Google Maps JS API (with DEMO_MAP_ID + AdvancedMarkerElement)
 * and automatic graceful fallback to Leaflet Demonstration Ward View if key is missing/invalid/quota-limited.
 */
export async function createWardMap(
  containerOrId,
  ward,
  { zoom = 14, onStatusChange = null, onFallbackReloadNeeded = null } = {}
) {
  const el = typeof containerOrId === 'string' ? document.getElementById(containerOrId) : containerOrId;
  if (!el || !ward) return null;

  const cfg = await getPublicMapConfig();
  const wantsGoogle = cfg.mapProvider === 'google_maps' && cfg.googleMapsEnabled && Boolean(cfg.googleMapsApiKey) && !googleAuthFailed;

  if (wantsGoogle) {
    try {
      await loadGoogleMapsApi(cfg.googleMapsApiKey);
      const [{ Map, InfoWindow }, { AdvancedMarkerElement, PinElement }] = await Promise.all([
        google.maps.importLibrary('maps'),
        google.maps.importLibrary('marker'),
      ]);

      el.innerHTML = '';
      const gMap = new Map(el, {
        center: { lat: Number(ward.center.lat), lng: Number(ward.center.lng) },
        zoom,
        mapId: cfg.googleMapsMapId || 'DEMO_MAP_ID',
        mapTypeControl: true,
        fullscreenControl: true,
        streetViewControl: false,
      });

      if (ward.boundaryGeojson) {
        try {
          gMap.data.addGeoJson(ward.boundaryGeojson);
          gMap.data.setStyle({
            strokeColor: '#0E9AA7',
            strokeWeight: 2.5,
            fillColor: '#0E9AA7',
            fillOpacity: 0.05,
            clickable: false,
          });
        } catch (_e) {}
      }

      const infoWin = new InfoWindow();
      const markers = [];
      let interactiveMarker = null;
      let mapClickListener = null;

      const controller = {
        mode: 'google_maps',
        rawMap: gMap,
        clearMarkers() {
          infoWin.close();
          while (markers.length) {
            const m = markers.pop();
            m.map = null;
          }
        },
        addCirclePin({ lat, lng, radius = 8, color = '#FFFFFF', fillColor = '#0E9AA7', tooltip = '', onClick = null }) {
          if (!isValidCoordPair(lat, lng)) return null;
          const pinContent = createPinElement(radius, color, fillColor, tooltip);
          const adv = new AdvancedMarkerElement({
            map: gMap,
            position: { lat: Number(lat), lng: Number(lng) },
            content: pinContent,
            title: tooltip || '',
          });
          adv.addListener('gmp-click', () => {
            if (tooltip) {
              infoWin.setContent(`<div style="font-family:Inter,sans-serif;font-size:12.5px;color:#12263F;max-width:240px;">${tooltip}</div>`);
              infoWin.open({ anchor: adv, map: gMap });
            }
            if (onClick) onClick();
          });
          markers.push(adv);
          return adv;
        },
        addInteractivePin({ lat, lng, onPositionChange }) {
          const pinVisual = new PinElement({
            background: '#0E9AA7',
            borderColor: '#FFFFFF',
            glyphColor: '#FFFFFF',
          });
          interactiveMarker = new AdvancedMarkerElement({
            map: gMap,
            position: { lat: Number(lat), lng: Number(lng) },
            content: pinVisual.element,
            gmpDraggable: true,
            title: 'Selected Problem Location (Drag or click map to move)',
          });
          interactiveMarker.addListener('dragend', () => {
            const p = extractLatLng(interactiveMarker.position);
            if (p && onPositionChange) onPositionChange(Number(p.lat.toFixed(7)), Number(p.lng.toFixed(7)));
          });
          mapClickListener = gMap.addListener('click', (e) => {
            const p = extractLatLng(e.latLng);
            if (!p) return;
            interactiveMarker.position = { lat: p.lat, lng: p.lng };
            if (onPositionChange) onPositionChange(Number(p.lat.toFixed(7)), Number(p.lng.toFixed(7)));
          });
          return interactiveMarker;
        },
        setPinPosition(lat, lng, recenter = true, newZoom = null) {
          if (!isValidCoordPair(lat, lng)) return;
          const coords = { lat: Number(lat), lng: Number(lng) };
          if (interactiveMarker) interactiveMarker.position = coords;
          if (recenter) {
            gMap.panTo(coords);
            if (newZoom) gMap.setZoom(newZoom);
          }
        },
        invalidateSize() {
          if (window.google && window.google.maps && window.google.maps.event) {
            google.maps.event.trigger(gMap, 'resize');
          }
        },
        destroy() {
          activeFallbackCallbacks.delete(onAuthFail);
          controller.clearMarkers();
          if (interactiveMarker) interactiveMarker.map = null;
          if (mapClickListener && mapClickListener.remove) mapClickListener.remove();
          el.innerHTML = '';
        },
      };

      const onAuthFail = (reason) => {
        if (onStatusChange) {
          onStatusChange({
            status: 'fallback_after_error',
            provider: 'demo_ward_view',
            message: reason || 'Google Maps API key/quota error — switched to Demonstration Ward View.',
          });
        }
        if (onFallbackReloadNeeded) onFallbackReloadNeeded(reason);
      };
      activeFallbackCallbacks.add(onAuthFail);

      if (onStatusChange) {
        onStatusChange({
          status: 'google_maps_active',
          provider: 'google_maps',
          message: `Google Maps JavaScript API Active (Map ID: ${cfg.googleMapsMapId || 'DEMO_MAP_ID'})`,
        });
      }
      return controller;
    } catch (err) {
      googleLoadErrorReason = err.message || 'Google Maps failed to initialize.';
    }
  }

  // Fallback / No-Key Leaflet Demonstration Ward View
  el.innerHTML = '';
  const lMap = L.map(el).setView([ward.center.lat, ward.center.lng], zoom);
  drawDemonstrationWardView(lMap, ward);
  if (ward.boundaryGeojson) {
    L.geoJSON(ward.boundaryGeojson, { style: { color: '#0E9AA7', weight: 2, fillOpacity: 0.05 } }).addTo(lMap);
  }
  const markerLayer = L.layerGroup().addTo(lMap);
  let interactiveMarker = null;

  let fallbackReason = 'Demonstration Ward View (No-Key Mode — not a live street map). Use "Open in Google Maps" for street-level view and directions.';
  let statusCode = 'schematic_demo';
  if (cfg.mapProvider === 'google_maps' && !cfg.googleMapsEnabled) {
    statusCode = 'missing_key_fallback';
    fallbackReason = 'Google Maps API key not yet configured in .env (GOOGLE_MAPS_API_KEY) — showing Demonstration Ward View.';
  } else if (googleLoadErrorReason) {
    statusCode = 'fallback_after_error';
    fallbackReason = `${googleLoadErrorReason} — showing Demonstration Ward View.`;
  }

  if (onStatusChange) {
    onStatusChange({
      status: statusCode,
      provider: 'demo_ward_view',
      message: fallbackReason,
    });
  }

  return {
    mode: 'schematic',
    rawMap: lMap,
    clearMarkers() {
      markerLayer.clearLayers();
    },
    addCirclePin({ lat, lng, radius = 8, color = '#FFFFFF', fillColor = '#0E9AA7', fillOpacity = 0.94, tooltip = '', onClick = null }) {
      if (!isValidCoordPair(lat, lng)) return null;
      const m = L.circleMarker([Number(lat), Number(lng)], {
        radius,
        color,
        weight: 2,
        fillColor,
        fillOpacity,
      });
      if (tooltip) m.bindTooltip(tooltip);
      if (onClick) m.on('click', onClick);
      m.addTo(markerLayer);
      return m;
    },
    addInteractivePin({ lat, lng, onPositionChange }) {
      interactiveMarker = L.marker([Number(lat), Number(lng)], { draggable: true }).addTo(lMap);
      interactiveMarker.on('dragend', () => {
        const pos = interactiveMarker.getLatLng();
        if (onPositionChange) onPositionChange(Number(pos.lat.toFixed(7)), Number(pos.lng.toFixed(7)));
      });
      lMap.on('click', (e) => {
        const nLat = Number(e.latlng.lat.toFixed(7));
        const nLng = Number(e.latlng.lng.toFixed(7));
        interactiveMarker.setLatLng([nLat, nLng]);
        if (onPositionChange) onPositionChange(nLat, nLng);
      });
      return interactiveMarker;
    },
    setPinPosition(lat, lng, recenter = true, newZoom = null) {
      if (!isValidCoordPair(lat, lng)) return;
      if (interactiveMarker) interactiveMarker.setLatLng([Number(lat), Number(lng)]);
      if (recenter) {
        if (newZoom) lMap.setView([Number(lat), Number(lng)], newZoom);
        else lMap.panTo([Number(lat), Number(lng)]);
      }
    },
    invalidateSize() {
      try { lMap.invalidateSize(); } catch (_e) {}
    },
    destroy() {
      try { lMap.remove(); } catch (_e) {}
    },
  };
}
