# CivicPriority AI — Policy-Compliant Map Integration Guide

## 1. Root Cause of Earlier OpenStreetMap HTTP 403 Errors & Resolution
- **Root Cause:** `helmet()` in `backend/app.js` defaulted to `Referrer-Policy: no-referrer`, stripping the HTTP `Referer` header from browser tile requests to `tile.openstreetmap.org`. Per the [OSM Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/), tile requests lacking a valid `Referer` or User-Agent context can receive HTTP `403 Access Blocked`.
- **Implemented Fix:**
  1. Set `referrerPolicy: { policy: 'strict-origin-when-cross-origin' }` and `crossOriginResourcePolicy: { policy: 'cross-origin' }` in `backend/app.js`.
  2. Added a reusable map provider abstraction (`frontend/js/mapProvider.js`) defaulting to authorized CARTO basemaps (`carto_dark` / `carto_light` with OpenStreetMap + CARTO attribution) and supporting `openstreetmap` (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`), optional official `google_maps`, and `schematic`.
  3. Implemented a **3-error circuit breaker**: if external tiles fail or return 403, `mapProvider.js` immediately removes the failing tile layer to halt repeated failed requests and activates the local Ward 42 schematic GeoJSON view while preserving manual coordinate inputs, landmark forms, and Google Maps external links.

## 2. Environment Configuration (`.env`)
```env
MAP_PROVIDER=carto_dark
GOOGLE_MAPS_API_KEY=
GEOCODING_ENDPOINT=https://nominatim.openstreetmap.org
GEOCODING_USER_AGENT=CivicPriorityAI-HackathonDemo/1.0 (contact: civicpriority-demo@example.org)
GEOCODING_MIN_INTERVAL_MS=1100
```
- **Google Maps JS API (Optional):** Only activated when `MAP_PROVIDER=google_maps` and a valid browser-restricted `GOOGLE_MAPS_API_KEY` is configured. Unofficial Google tile URLs inside Leaflet are strictly prohibited and never used.
- **Mandatory Google Maps External Navigation:** Every valid incident and field task provides official no-key-required URLs:
  - `https://www.google.com/maps/search/?api=1&query=LATITUDE,LONGITUDE`
  - `https://www.google.com/maps/dir/?api=1&destination=LATITUDE,LONGITUDE`

## 3. Nominatim Geocoding Policy Compliance
- Global serial queue enforces >= `1100 ms` between requests to `GEOCODING_ENDPOINT`.
- Server-side TTL cache (15 minutes) prevents duplicate lookups.
- Keystroke autocomplete (`?autocomplete=true` or `< 3` characters) is explicitly rejected.
- If Nominatim is unreachable or returns HTTP 429, `geocodingService.js` falls back cleanly to local Ward 42 demonstration asset/landmark matching.
