const config = require('../../config/env');
const { query } = require('../../config/db');

const CACHE_TTL_MS = 15 * 60 * 1000;
const cache = new Map();
let lastRequestAt = 0;
let queuePromise = Promise.resolve();

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value) {
  if (cache.size > 500) {
    const firstKey = cache.keys().next().value;
    cache.delete(firstKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function enqueueThrottled(fn) {
  const run = async () => {
    const now = Date.now();
    const waitMs = Math.max(0, config.geocoding.minIntervalMs - (now - lastRequestAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastRequestAt = Date.now();
    return fn();
  };
  const next = queuePromise.then(run, run);
  queuePromise = next.catch(() => {});
  return next;
}

async function localDemoLandmarkFallback(searchText) {
  const qLike = `%${searchText.trim()}%`;
  const rows = await query(
    `SELECT a.name, a.zone_name, a.latitude, a.longitude, a.category
     FROM infrastructure_assets a
     WHERE a.name LIKE ? OR a.zone_name LIKE ?
     LIMIT 5`,
    [qLike, qLike]
  );
  return rows.map((r) => ({
    displayName: `${r.name} (${r.zone_name} — Demo Ward Reference)`,
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    source: 'local_demo_fallback',
    category: r.category,
  }));
}

async function searchAddress(searchText, { fetchImpl = fetch, allowLocalFallback = true } = {}) {
  const cleaned = String(searchText || '').trim();
  if (cleaned.length < 3) {
    throw Object.assign(
      new Error('Search query must be at least 3 characters (keystroke autocomplete is disabled per Nominatim policy).'),
      { status: 400 }
    );
  }

  const cacheKey = `search:${cleaned.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  try {
    const data = await enqueueThrottled(async () => {
      const url = `${config.geocoding.endpoint}/search?format=jsonv2&limit=5&countrycodes=in&q=${encodeURIComponent(cleaned)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetchImpl(url, {
          headers: {
            'User-Agent': config.geocoding.userAgent,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        if (resp.status === 429) {
          throw Object.assign(new Error('Geocoding rate limit (HTTP 429) encountered.'), {
            status: 429,
            rateLimited: true,
          });
        }
        if (!resp.ok) {
          throw Object.assign(new Error(`Geocoding service HTTP ${resp.status}`), {
            status: resp.status,
          });
        }
        return resp.json();
      } finally {
        clearTimeout(timer);
      }
    });

    const results = (Array.isArray(data) ? data : []).map((item) => ({
      displayName: item.display_name,
      latitude: Number(Number(item.lat).toFixed(7)),
      longitude: Number(Number(item.lon).toFixed(7)),
      source: 'nominatim',
    }));

    const payload = {
      ok: true,
      offlineFallback: false,
      results,
    };
    setCached(cacheKey, payload);
    return payload;
  } catch (err) {
    const fallbackResults = allowLocalFallback
      ? await localDemoLandmarkFallback(cleaned).catch(() => [])
      : [];
    return {
      ok: false,
      offlineFallback: true,
      rateLimited: Boolean(err.rateLimited),
      error: err.message || 'Geocoding service unavailable. Use manual map pin or landmark entry.',
      results: fallbackResults,
    };
  }
}

async function reverseGeocode(lat, lng, { fetchImpl = fetch } = {}) {
  const rLat = Number(lat).toFixed(5);
  const rLng = Number(lng).toFixed(5);
  const cacheKey = `rev:${rLat},${rLng}`;
  const cached = getCached(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  try {
    const data = await enqueueThrottled(async () => {
      const url = `${config.geocoding.endpoint}/reverse?format=jsonv2&lat=${encodeURIComponent(rLat)}&lon=${encodeURIComponent(rLng)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetchImpl(url, {
          headers: {
            'User-Agent': config.geocoding.userAgent,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
        if (resp.status === 429) {
          throw Object.assign(new Error('Geocoding rate limit (HTTP 429) encountered.'), {
            status: 429,
            rateLimited: true,
          });
        }
        if (!resp.ok) {
          throw Object.assign(new Error(`Reverse geocoding HTTP ${resp.status}`), {
            status: resp.status,
          });
        }
        return resp.json();
      } finally {
        clearTimeout(timer);
      }
    });

    const payload = {
      ok: true,
      offlineFallback: false,
      address: data.display_name || null,
      rawAddress: data.address || null,
    };
    setCached(cacheKey, payload);
    return payload;
  } catch (err) {
    return {
      ok: false,
      offlineFallback: true,
      rateLimited: Boolean(err.rateLimited),
      address: null,
      error: err.message || 'Reverse geocoding unavailable.',
    };
  }
}

function resetGeocodingCacheForTest() {
  cache.clear();
  lastRequestAt = 0;
}

module.exports = {
  searchAddress,
  reverseGeocode,
  resetGeocodingCacheForTest,
};
