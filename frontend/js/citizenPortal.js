import { apiFetch, escapeHtml, priorityBadge, formatDate, openModal, closeModal } from './api.js';
import { attachPolicyCompliantBasemap, renderGoogleMapsButtons } from './mapProvider.js';
import { updateMapStatusBadge } from './app.js';
import { t } from './i18n.js';
import { saveOfflineDraft, listOfflineDrafts, deleteOfflineDraft, generateDraftId } from './offlineStore.js';

const CATEGORY_SPECIFIC_FIELDS = {
  roads: `
    <div class="grid-2">
      <div class="field-group">
        <label>Pothole Dimensions (cm, if known)</label>
        <input class="input" name="pothole_dimensions_cm" placeholder="e.g. 45x35x8 or unknown" />
      </div>
      <div class="field-group">
        <label>Road Surface Condition</label>
        <select class="select" name="road_condition">
          <option value="unknown">Unknown</option>
          <option value="cracked_asphalt">Cracked Asphalt / Pothole</option>
          <option value="broken_footpath_curb">Broken Footpath / Curb</option>
          <option value="sunken_chamber">Sunken Chamber</option>
          <option value="waterlogged">Waterlogged Surface</option>
        </select>
      </div>
    </div>`,
  drainage: `
    <div class="grid-2">
      <div class="field-group">
        <label>Drain Blockage</label>
        <select class="select" name="blockage">
          <option value="unknown">Unknown</option>
          <option value="none">None</option>
          <option value="partial">Partial Silt / Debris</option>
          <option value="heavy_silt_and_debris">Heavy Blockage</option>
        </select>
      </div>
      <div class="field-group">
        <label>Missing Drain Cover / Pedestrian Proximity</label>
        <select class="select" name="drain_cover_flag">
          <option value="none">Cover Intact</option>
          <option value="missing_pedestrian">Missing Cover in Pedestrian Crossing</option>
          <option value="missing_roadside">Missing Cover Roadside</option>
          <option value="overflow">Active Overflow / Flooding</option>
        </select>
      </div>
    </div>`,
  water_networks: `
    <div class="grid-2">
      <div class="field-group">
        <label>Observed Leakage / Supply Disruption</label>
        <select class="select" name="leakage">
          <option value="unknown">Unknown</option>
          <option value="steady_valve_drip">Steady Valve Drip</option>
          <option value="active_pressurized_leak">Active Pressurized Leak</option>
          <option value="supply_cutoff">Supply Cutoff / Low Pressure</option>
        </select>
      </div>
      <div class="field-group">
        <label>Observed Contamination Concerns</label>
        <select class="select" name="contamination_concerns">
          <option value="unknown">Unknown</option>
          <option value="none">None Observed</option>
          <option value="suspected_turbidity">Turbidity / Odor / Discoloration</option>
          <option value="sewage_cross_connection">Suspected Sewage Intrusion</option>
        </select>
      </div>
    </div>`,
  streetlights: `
    <div class="grid-2">
      <div class="field-group">
        <label>Light Functionality & Pole Condition</label>
        <select class="select" name="functionality">
          <option value="off">Completely Off</option>
          <option value="intermittent">Flickering / Intermittent</option>
          <option value="pole_leaning">Pole Leaning / Damaged</option>
        </select>
      </div>
      <div class="field-group">
        <label>Electrical Hazards Observed</label>
        <select class="select" name="electrical_hazards">
          <option value="none_observed">None Observed</option>
          <option value="unknown">Unknown</option>
          <option value="suspected_exposed_live_wires">Suspected Exposed Live Wires / Sparking</option>
        </select>
      </div>
    </div>`,
  public_buildings: `
    <div class="notice-banner" style="margin-bottom:10px;">
      Note: CivicPriority AI records observable deterioration and accessibility barriers. It does <strong>not</strong> certify structural safety or predict structural collapse.
    </div>
    <div class="grid-2">
      <div class="field-group">
        <label>Observable Deterioration / Damaged Entrances</label>
        <input class="input" name="observable_deterioration" placeholder="e.g. Flooded ramp, damaged entrance steps" />
      </div>
      <div class="field-group">
        <label>Alternative Step-Free Accessible Entrance</label>
        <select class="select" name="usable_alternative_access">
          <option value="unknown">Unknown</option>
          <option value="yes_accessible">Yes — Step-free entrance confirmed open</option>
          <option value="stair_only">Stair-only entrance only</option>
          <option value="none">No accessible alternative</option>
        </select>
      </div>
    </div>`,
  other_unknown: `
    <div class="notice-banner">
      Unusual or unclassified infrastructure issues are routed to Ward Officer <strong>Manual Review</strong> instead of automated ML classification.
    </div>`,
};

export async function mountCitizenPortal(mountEl, user, ward) {
  mountEl.innerHTML = `
    <div class="command-layout no-right-drawer" id="commandLayout">
      <nav class="left-nav" id="leftNav">
        <button class="nav-item active" data-cnav="report">
          <span class="nav-dot">●</span>
          <span class="nav-label">${escapeHtml(t('nav_report'))}</span>
        </button>
        <button class="nav-item" data-cnav="myreports">
          <span class="nav-dot">●</span>
          <span class="nav-label">${escapeHtml(t('nav_my_reports'))}</span>
        </button>
        <button class="nav-item" data-cnav="nearby">
          <span class="nav-dot">●</span>
          <span class="nav-label">${escapeHtml(t('nav_nearby'))}</span>
        </button>
        <button class="nav-item" data-cnav="offline">
          <span class="nav-dot">●</span>
          <span class="nav-label">${escapeHtml(t('nav_offline'))}</span>
        </button>
        <a class="nav-item" href="/index.html" style="margin-top:auto;">
          <span class="nav-dot">←</span>
          <span class="nav-label">${escapeHtml(t('nav_back_home'))}</span>
        </a>
      </nav>

      <section class="center-stage" id="citizenStage">
        <div class="notice-banner">
          <strong>Citizen Portal (${escapeHtml(user.fullName)})</strong> — Reporting for <strong>${escapeHtml(ward.name)}</strong> (Fictional Demo Ward).
          Your current device GPS and the infrastructure incident location are always kept distinct via <strong>GeoVerify</strong>.
        </div>

        <div id="citMapBanner" class="notice-banner notice-warn hidden"></div>

        <div id="citPanelReport" class="grid-2" style="align-items:start;">
          <section class="card">
            <h2 style="margin:0 0 10px;font-size:17px;">${escapeHtml(t('nav_report'))}</h2>
            <form id="citizenReportForm">
              <div class="grid-2">
                <div class="field-group">
                  <label>Infrastructure Category</label>
                  <select class="select" id="citCategory" name="category">
                    <option value="roads">Roads & Footpaths</option>
                    <option value="drainage">Drainage & Stormwater</option>
                    <option value="water_networks">Water Networks</option>
                    <option value="streetlights">Streetlights</option>
                    <option value="public_buildings">Public Buildings</option>
                    <option value="other_unknown">Other / Unknown Issue</option>
                  </select>
                </div>
                <div class="field-group">
                  <label>Issue Type</label>
                  <input class="input" id="citIssueType" name="issueType" required value="pothole" placeholder="e.g. pothole, missing_drain_cover" />
                </div>
              </div>

              <div class="field-group">
                <label>Summary Title</label>
                <input class="input" id="citTitle" name="title" required placeholder="Short descriptive title of the problem" />
              </div>
              <div class="field-group">
                <label>Detailed Description</label>
                <textarea class="textarea" id="citDesc" name="description" rows="2" required placeholder="Describe what you observed, when, and any access impact..."></textarea>
              </div>

              <div id="citCategoryFields">${CATEGORY_SPECIFIC_FIELDS.roads}</div>

              <div class="grid-3">
                <div class="field-group">
                  <label>Damage Severity</label>
                  <select class="select" id="citSeverity">
                    <option value="unknown">Unknown</option>
                    <option value="low">Low</option>
                    <option value="moderate" selected>Moderate</option>
                    <option value="high">High</option>
                    <option value="severe">Severe</option>
                  </select>
                </div>
                <div class="field-group">
                  <label>Safety Risk</label>
                  <select class="select" id="citSafetyRisk">
                    <option value="unknown">Unknown</option>
                    <option value="low">Low</option>
                    <option value="moderate" selected>Moderate</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
                <div class="field-group">
                  <label>Accessibility Impact</label>
                  <select class="select" id="citAccessibility">
                    <option value="unknown">Unknown</option>
                    <option value="none">None</option>
                    <option value="minor">Minor</option>
                    <option value="moderate">Moderate</option>
                    <option value="severe">Severe (Blocks wheelchair/elderly)</option>
                  </select>
                </div>
              </div>

              <div class="grid-2">
                <div class="field-group">
                  <label>Pedestrian Exposure</label>
                  <select class="select" id="citPedExp">
                    <option value="unknown">Unknown</option>
                    <option value="low">Low</option>
                    <option value="moderate" selected>Moderate</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div class="field-group">
                  <label>Essential Service Dependency</label>
                  <select class="select" id="citEssentialDep">
                    <option value="none">None</option>
                    <option value="low">Low</option>
                    <option value="moderate" selected>Moderate</option>
                    <option value="high">High (School / Transit)</option>
                    <option value="critical">Critical (Clinic / Hospital)</option>
                  </select>
                </div>
              </div>

              <!-- GeoVerify Module -->
              <div class="card" style="background:var(--bg-navy);margin:12px 0;border-color:var(--border-accent);">
                <strong style="color:var(--accent-cyan);">GeoVerify — ${escapeHtml(t('geoverify_q'))}</strong>
                <p style="margin:4px 0 10px;font-size:12px;color:var(--text-muted);">
                  Your current device location is never automatically assumed to be the incident location.
                </p>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
                  <button type="button" class="btn btn-sm btn-primary" data-geo-method="method_a_onsite">Method A: Near Site</button>
                  <button type="button" class="btn btn-sm" data-geo-method="method_b_remote_pin">Method B: Remote Pin</button>
                  <button type="button" class="btn btn-sm" data-geo-method="method_c_photo_exif">Method C: Photo Geotag</button>
                  <button type="button" class="btn btn-sm" data-geo-method="method_d_landmark">Method D: Landmark</button>
                </div>

                <div id="geoMethodAPanel" class="field-group">
                  <label>${escapeHtml(t('geoverify_near'))}</label>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                    <button type="button" class="btn btn-sm" id="btnDetectGps">Yes, Detect My GPS Position</button>
                    <span id="gpsStatusText" style="font-size:12px;color:var(--text-muted);">Awaiting confirmation</span>
                  </div>
                </div>

                <div id="geoMethodBPanel" class="hidden">
                  <div style="display:flex;gap:6px;margin-bottom:8px;">
                    <input class="input" id="geoSearchInput" placeholder="Search address or landmark (min 3 chars, user-triggered)..." />
                    <button type="button" class="btn btn-sm" id="btnGeoSearch">Search</button>
                  </div>
                  <div id="geoSearchResults" style="font-size:12px;margin-bottom:8px;"></div>
                </div>

                <div id="geoMethodDPanel" class="hidden">
                  <div class="grid-2">
                    <div class="field-group"><label>Nearby Landmark</label><input class="input" id="geoLandmark" placeholder="e.g. Clinic Gate, Temple, Bus Stop" /></div>
                    <div class="field-group"><label>Road Name</label><input class="input" id="geoRoad" placeholder="e.g. 100ft Cross" /></div>
                  </div>
                  <div class="grid-2">
                    <div class="field-group"><label>Locality</label><input class="input" id="geoLocality" placeholder="e.g. Market Corridor" /></div>
                    <div class="field-group"><label>Directions</label><input class="input" id="geoDirections" placeholder="Optional directions" /></div>
                  </div>
                </div>

                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                  <span style="font-size:11.5px;color:var(--text-muted);">Click/drag marker or enter coordinates manually below</span>
                  <button type="button" class="btn btn-sm" id="btnCitSchematic">Schematic Map</button>
                </div>
                <div id="geoMapBox" style="height:230px;border-radius:8px;border:1px solid var(--border-subtle);margin-bottom:8px;"></div>

                <!-- Manual coordinate entry fallback -->
                <div class="grid-2" style="margin-bottom:8px;">
                  <div class="field-group" style="margin-bottom:0;">
                    <label>Incident Latitude</label>
                    <input class="input" id="geoManualLat" type="number" step="0.000001" value="${ward.center.lat}" />
                  </div>
                  <div class="field-group" style="margin-bottom:0;">
                    <label>Incident Longitude</label>
                    <input class="input" id="geoManualLng" type="number" step="0.000001" value="${ward.center.lng}" />
                  </div>
                </div>

                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;font-size:12px;">
                  <span id="geoCoordReadout" style="font-family:var(--font-mono);">Lat: ${ward.center.lat}, Lng: ${ward.center.lng}</span>
                  <span id="geoGmapsWrap"></span>
                </div>
                <label style="display:flex;align-items:center;gap:6px;cursor:pointer;margin-top:6px;font-size:12px;">
                  <input type="checkbox" id="geoConfirmCheck" checked />
                  <span>I confirm this marks the actual incident site</span>
                </label>
                <div id="geoWarningBox" class="notice-banner notice-warn hidden" style="margin-top:8px;"></div>
              </div>

              <div class="field-group">
                <label>Photographic Evidence (JPEG/PNG/WebP, max 5MB; public copy strips EXIF GPS)</label>
                <input class="input" type="file" id="citPhotoInput" accept="image/jpeg,image/png,image/webp" multiple />
                <div id="exifSuggestBox" class="notice-banner hidden" style="margin-top:6px;"></div>
              </div>

              <div id="citSubmitMsg" class="notice-banner hidden" style="margin-bottom:10px;"></div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="submit" class="btn btn-primary" style="flex:1;">${escapeHtml(t('submit_complaint'))}</button>
                <button type="button" class="btn" id="btnSaveOfflineComplaint">${escapeHtml(t('save_offline'))}</button>
              </div>
            </form>
          </section>

          <div style="display:flex;flex-direction:column;gap:14px;">
            <section class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <h2 style="margin:0;font-size:16px;">${escapeHtml(t('nav_my_reports'))}</h2>
                <button class="btn btn-sm" id="btnRefreshMyIncidents">Refresh</button>
              </div>
              <div id="myIncidentsList" style="display:flex;flex-direction:column;gap:10px;">Loading...</div>
            </section>

            <section class="card">
              <h2 style="margin:0 0 8px;font-size:16px;">${escapeHtml(t('nav_nearby'))} (Ward 42 Demo)</h2>
              <div id="nearbyIncidentsList" style="display:flex;flex-direction:column;gap:8px;">Loading...</div>
            </section>
          </div>
        </div>

        <div id="citPanelOffline" class="card hidden">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <h2 style="margin:0;font-size:16px;">${escapeHtml(t('nav_offline'))}</h2>
            <button class="btn btn-sm btn-primary" id="btnSyncOfflineComplaints">${escapeHtml(t('sync_now'))}</button>
          </div>
          <p style="font-size:12px;color:var(--text-muted);margin:0 0 10px;">
            Drafts are stored locally in IndexedDB and cleared on logout. Complaints are only marked submitted after server confirmation.
          </p>
          <div id="citDraftsList"></div>
        </div>
      </section>
    </div>
  `;

  // Navigation handlers for Citizen sidebar
  mountEl.querySelectorAll('[data-cnav]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = btn.getAttribute('data-cnav');
      mountEl.querySelectorAll('[data-cnav]').forEach((b) => b.classList.toggle('active', b === btn));
      if (window.innerWidth <= 960) {
        document.getElementById('commandLayout')?.classList.remove('mobile-nav-open');
      }
      const reportPanel = document.getElementById('citPanelReport');
      const offlinePanel = document.getElementById('citPanelOffline');
      if (target === 'offline') {
        reportPanel.classList.add('hidden');
        offlinePanel.classList.remove('hidden');
        await renderCitizenDrafts();
      } else {
        offlinePanel.classList.add('hidden');
        reportPanel.classList.remove('hidden');
        if (target === 'myreports') document.getElementById('myIncidentsList').scrollIntoView({ behavior: 'smooth' });
        if (target === 'nearby') document.getElementById('nearbyIncidentsList').scrollIntoView({ behavior: 'smooth' });
      }
    });
  });

  let selectedLat = ward.center.lat;
  let selectedLng = ward.center.lng;
  let gpsAccuracyM = null;
  let activeMethod = 'method_a_onsite';
  let exifSuggested = null;
  let map = null;
  let marker = null;

  try {
    map = L.map('geoMapBox').setView([ward.center.lat, ward.center.lng], 15);
    const basemap = await attachPolicyCompliantBasemap(map, ward, {
      onStatusChange: (info) => {
        updateMapStatusBadge(info);
        const b = document.getElementById('citMapBanner');
        if (b && info.status === 'schematic_fallback') {
          b.textContent = info.message;
          b.classList.remove('hidden');
        } else if (b && info.status === 'ok') {
          b.classList.add('hidden');
        }
      },
    });
    L.geoJSON(ward.boundaryGeojson, { style: { color: '#14b8a6', weight: 2, fillOpacity: 0.06 } }).addTo(map);
    marker = L.marker([selectedLat, selectedLng], { draggable: true }).addTo(map);
    document.getElementById('btnCitSchematic').onclick = () => basemap.activateSchematic('Switched to Local Schematic Ward Map.');
  } catch (_err) {
    const b = document.getElementById('citMapBanner');
    if (b) {
      b.textContent = 'Interactive map failed to initialize; manual coordinate inputs and landmark reporting remain active.';
      b.classList.remove('hidden');
    }
  }

  function updateCoordReadout() {
    document.getElementById('geoManualLat').value = selectedLat;
    document.getElementById('geoManualLng').value = selectedLng;
    document.getElementById('geoCoordReadout').textContent =
      `Lat: ${selectedLat.toFixed(6)}, Lng: ${selectedLng.toFixed(6)}` +
      (gpsAccuracyM ? ` (±${Math.round(gpsAccuracyM)}m)` : '');
    document.getElementById('geoGmapsWrap').innerHTML = renderGoogleMapsButtons(selectedLat, selectedLng, t('open_gmaps'));

    const b = ward.bounds;
    const warn = document.getElementById('geoWarningBox');
    if (selectedLat < b.minLat || selectedLat > b.maxLat || selectedLng < b.minLng || selectedLng > b.maxLng) {
      warn.textContent =
        'Warning: Selected coordinates fall outside the Ward 42 demonstration boundary. Coordinates will be preserved without silent relocation.';
      warn.classList.remove('hidden');
    } else {
      warn.classList.add('hidden');
    }
  }

  if (marker && map) {
    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      selectedLat = Number(pos.lat.toFixed(7));
      selectedLng = Number(pos.lng.toFixed(7));
      updateCoordReadout();
    });
    map.on('click', (e) => {
      selectedLat = Number(e.latlng.lat.toFixed(7));
      selectedLng = Number(e.latlng.lng.toFixed(7));
      marker.setLatLng([selectedLat, selectedLng]);
      updateCoordReadout();
    });
  }

  // Sync manual lat/lng edits back to map marker
  const syncManualCoords = () => {
    const la = Number(document.getElementById('geoManualLat').value);
    const ln = Number(document.getElementById('geoManualLng').value);
    if (Number.isFinite(la) && Number.isFinite(ln)) {
      selectedLat = Number(la.toFixed(7));
      selectedLng = Number(ln.toFixed(7));
      if (marker && map) {
        marker.setLatLng([selectedLat, selectedLng]);
        map.panTo([selectedLat, selectedLng]);
      }
      updateCoordReadout();
    }
  };
  document.getElementById('geoManualLat').addEventListener('change', syncManualCoords);
  document.getElementById('geoManualLng').addEventListener('change', syncManualCoords);

  mountEl.querySelectorAll('[data-geo-method]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeMethod = btn.getAttribute('data-geo-method');
      mountEl.querySelectorAll('[data-geo-method]').forEach((b) => b.classList.remove('btn-primary'));
      btn.classList.add('btn-primary');
      document.getElementById('geoMethodAPanel').classList.toggle('hidden', activeMethod !== 'method_a_onsite');
      document.getElementById('geoMethodBPanel').classList.toggle('hidden', activeMethod !== 'method_b_remote_pin');
      document.getElementById('geoMethodDPanel').classList.toggle('hidden', activeMethod !== 'method_d_landmark');
    });
  });

  document.getElementById('btnDetectGps').addEventListener('click', () => {
    const statusEl = document.getElementById('gpsStatusText');
    if (!navigator.geolocation) {
      statusEl.textContent = 'Browser geolocation unavailable. Please use Method B map pin or manual coordinates.';
      return;
    }
    statusEl.textContent = 'Requesting GPS permission...';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        selectedLat = Number(pos.coords.latitude.toFixed(7));
        selectedLng = Number(pos.coords.longitude.toFixed(7));
        gpsAccuracyM = pos.coords.accuracy;
        if (marker && map) {
          marker.setLatLng([selectedLat, selectedLng]);
          map.setView([selectedLat, selectedLng], 16);
        }
        statusEl.textContent = `Detected (±${Math.round(gpsAccuracyM)}m). Drag marker if needed and confirm.`;
        updateCoordReadout();
      },
      (err) => {
        statusEl.textContent = `Location unavailable (${err.message}). Switched to manual map pin (Method B).`;
        activeMethod = 'method_b_remote_pin';
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  });

  document.getElementById('btnGeoSearch').addEventListener('click', async () => {
    const q = document.getElementById('geoSearchInput').value.trim();
    const resBox = document.getElementById('geoSearchResults');
    if (q.length < 3) {
      resBox.textContent = 'Enter at least 3 characters and click Search.';
      return;
    }
    resBox.textContent = 'Searching...';
    try {
      const data = await apiFetch(`/api/geocoding/search?q=${encodeURIComponent(q)}`);
      if (!data.results || data.results.length === 0) {
        resBox.textContent = 'No address matches found. Click map or enter coordinates manually.';
        return;
      }
      resBox.innerHTML = data.results
        .map(
          (r, idx) => `
          <div style="padding:4px 0;display:flex;justify-content:space-between;gap:8px;align-items:center;">
            <span>${escapeHtml(r.displayName)}</span>
            <button type="button" class="btn btn-sm" data-pick-res="${idx}">Pin</button>
          </div>`
        )
        .join('');
      resBox.querySelectorAll('[data-pick-res]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = data.results[Number(btn.getAttribute('data-pick-res'))];
          selectedLat = item.latitude;
          selectedLng = item.longitude;
          if (marker && map) {
            marker.setLatLng([selectedLat, selectedLng]);
            map.setView([selectedLat, selectedLng], 16);
          }
          updateCoordReadout();
        });
      });
    } catch (err) {
      resBox.textContent = err.message;
    }
  });

  document.getElementById('citPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    const box = document.getElementById('exifSuggestBox');
    if (!file) {
      box.classList.add('hidden');
      return;
    }
    const fd = new FormData();
    fd.append('photo', file);
    try {
      const info = await apiFetch('/api/geoverify/inspect-photo', { method: 'POST', body: fd });
      if (info.hasExifGps) {
        exifSuggested = { lat: info.exifLat, lng: info.exifLng };
        box.innerHTML = `
          Photo contains EXIF GPS (${info.exifLat}, ${info.exifLng}).
          <button type="button" class="btn btn-sm btn-primary" id="btnUseExifCoords" style="margin-left:8px;">
            Use Suggested Photo Location
          </button>`;
        box.classList.remove('hidden');
        document.getElementById('btnUseExifCoords').addEventListener('click', () => {
          selectedLat = exifSuggested.lat;
          selectedLng = exifSuggested.lng;
          activeMethod = 'method_c_photo_exif';
          if (marker && map) {
            marker.setLatLng([selectedLat, selectedLng]);
            map.setView([selectedLat, selectedLng], 16);
          }
          document.getElementById('geoConfirmCheck').checked = true;
          updateCoordReadout();
        });
      } else {
        box.textContent = info.note;
        box.classList.remove('hidden');
      }
    } catch (_err) {
      box.classList.add('hidden');
    }
  });

  document.getElementById('citCategory').addEventListener('change', (e) => {
    const cat = e.target.value;
    document.getElementById('citCategoryFields').innerHTML = CATEGORY_SPECIFIC_FIELDS[cat] || '';
  });

  function collectComplaintPayload(clientDraftId = null) {
    const catFields = {};
    document.getElementById('citCategoryFields').querySelectorAll('input, select').forEach((el) => {
      if (el.name) catFields[el.name] = el.value;
    });
    if (catFields.drain_cover_flag === 'missing_pedestrian') {
      catFields.missing_covers = true;
      catFields.uncovered_in_pedestrian_crossing = true;
    } else if (catFields.drain_cover_flag === 'overflow') {
      catFields.overflow = true;
    }
    const observations = {
      ...catFields,
      damage_severity: document.getElementById('citSeverity').value,
      safety_risk: document.getElementById('citSafetyRisk').value,
      accessibility_obstruction: document.getElementById('citAccessibility').value,
      pedestrian_exposure: document.getElementById('citPedExp').value,
      essential_service_dependency: document.getElementById('citEssentialDep').value,
    };
    return {
      clientDraftId: clientDraftId || generateDraftId(),
      category: document.getElementById('citCategory').value,
      issueType: document.getElementById('citIssueType').value,
      title: document.getElementById('citTitle').value,
      description: document.getElementById('citDesc').value,
      methodUsed: activeMethod,
      citizenConfirmed: document.getElementById('geoConfirmCheck').checked,
      latitude: activeMethod !== 'method_d_landmark' || document.getElementById('geoConfirmCheck').checked ? selectedLat : null,
      longitude: activeMethod !== 'method_d_landmark' || document.getElementById('geoConfirmCheck').checked ? selectedLng : null,
      gpsAccuracyM,
      landmark: document.getElementById('geoLandmark')?.value || '',
      roadName: document.getElementById('geoRoad')?.value || '',
      locality: document.getElementById('geoLocality')?.value || '',
      directions: document.getElementById('geoDirections')?.value || '',
      observations,
    };
  }

  document.getElementById('btnSaveOfflineComplaint').addEventListener('click', async () => {
    const payload = collectComplaintPayload();
    if (!payload.title || payload.title.length < 4) {
      alert('Enter at least a short title (4+ chars) before saving a draft.');
      return;
    }
    await saveOfflineDraft({ draftType: 'complaint', ...payload });
    const msgBox = document.getElementById('citSubmitMsg');
    msgBox.className = 'notice-banner notice-warn';
    msgBox.textContent = 'Saved as offline draft locally. Not yet sent to municipal server — sync when online.';
    msgBox.classList.remove('hidden');
  });

  document.getElementById('citizenReportForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgBox = document.getElementById('citSubmitMsg');
    msgBox.classList.add('hidden');
    const payload = collectComplaintPayload();

    const fd = new FormData();
    Object.entries(payload).forEach(([k, v]) => {
      if (v === null || v === undefined) return;
      if (k === 'observations') fd.append(k, JSON.stringify(v));
      else fd.append(k, String(v));
    });

    const photos = document.getElementById('citPhotoInput').files;
    for (let i = 0; i < photos.length; i++) {
      fd.append('photos', photos[i]);
    }

    try {
      const created = await apiFetch('/api/incidents', { method: 'POST', body: fd });
      msgBox.className = 'notice-banner';
      msgBox.innerHTML = `Submitted <strong>${escapeHtml(created.incidentCode)}</strong> (Queue: ${escapeHtml(created.workflowQueue)}, Location Status: ${escapeHtml(created.locationStatus)}). ${created.warnings && created.warnings.length ? escapeHtml(created.warnings.join(' ')) : ''}`;
      msgBox.classList.remove('hidden');
      await loadLists();
    } catch (err) {
      msgBox.className = 'notice-banner notice-danger';
      msgBox.textContent = `${err.message} — You can click "Save Offline Draft" to preserve this submission.`;
      msgBox.classList.remove('hidden');
    }
  });

  async function renderCitizenDrafts() {
    const drafts = await listOfflineDrafts('complaint');
    const box = document.getElementById('citDraftsList');
    if (!drafts.length) {
      box.innerHTML = '<div style="color:var(--text-muted);">No pending offline complaint drafts.</div>';
      return;
    }
    box.innerHTML = drafts
      .map(
        (d) => `
        <div class="card" style="background:var(--bg-navy);margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;">
          <div>
            <strong>${escapeHtml(d.title)}</strong> (${escapeHtml(d.category)})
            <div style="font-size:11.5px;color:var(--text-muted);">Saved ${escapeHtml(d.savedAt)} • ID: ${escapeHtml(d.clientDraftId)}</div>
          </div>
          <span class="badge badge-warn">Not Synced</span>
        </div>`
      )
      .join('');
  }

  document.getElementById('btnSyncOfflineComplaints').onclick = async () => {
    const drafts = await listOfflineDrafts('complaint');
    for (const d of drafts) {
      try {
        await apiFetch('/api/incidents', { method: 'POST', body: JSON.stringify(d) });
        await deleteOfflineDraft(d.clientDraftId);
      } catch (_e) {}
    }
    await renderCitizenDrafts();
    await loadLists();
  };

  async function loadLists() {
    const [myData, nearData] = await Promise.all([
      apiFetch('/api/incidents/my'),
      apiFetch(`/api/incidents/nearby?lat=${selectedLat}&lng=${selectedLng}&radiusKm=3`),
    ]);

    const myBox = document.getElementById('myIncidentsList');
    if (!myData.incidents.length) {
      myBox.innerHTML = '<div style="color:var(--text-muted);">No reports submitted yet.</div>';
    } else {
      myBox.innerHTML = myData.incidents
        .map(
          (i) => `
          <div class="card" style="background:var(--bg-navy);padding:12px;">
            <div style="display:flex;justify-content:space-between;gap:8px;">
              <strong>${escapeHtml(i.incident_code)} — ${escapeHtml(i.title)}</strong>
              ${priorityBadge(i.final_priority || 'Pending')}
            </div>
            <div style="font-size:12px;color:var(--text-muted);margin:4px 0;">
              Status: <strong>${escapeHtml(i.status)}</strong> | Location: ${escapeHtml(i.location_status)} | Reported: ${formatDate(i.reported_at)}
            </div>
            <div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap;">
              ${renderGoogleMapsButtons(i.latitude, i.longitude, t('open_gmaps'))}
              ${
                i.status === 'verified_resolved'
                  ? `<button class="btn btn-sm btn-primary" data-feedback-id="${i.id}">Give Feedback</button>
                     <button class="btn btn-sm btn-danger" data-reopen-id="${i.id}">Request Reopen</button>`
                  : ''
              }
            </div>
          </div>`
        )
        .join('');

      myBox.querySelectorAll('[data-feedback-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-feedback-id');
          openModal(`
            <h3 style="margin-top:0;">Repair Feedback</h3>
            <div class="field-group"><label>Rating (1-5)</label><input class="input" id="fbRating" type="number" min="1" max="5" value="5"/></div>
            <div class="field-group"><label>Notes</label><textarea class="textarea" id="fbNotes"></textarea></div>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
              <button class="btn btn-sm" id="fbCancel">Cancel</button>
              <button class="btn btn-sm btn-primary" id="fbSave">Submit Feedback</button>
            </div>
          `);
          document.getElementById('fbCancel').onclick = closeModal;
          document.getElementById('fbSave').onclick = async () => {
            await apiFetch(`/api/incidents/${id}/feedback`, {
              method: 'POST',
              body: JSON.stringify({
                rating: Number(document.getElementById('fbRating').value),
                notes: document.getElementById('fbNotes').value,
              }),
            });
            closeModal();
            await loadLists();
          };
        });
      });

      myBox.querySelectorAll('[data-reopen-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-reopen-id');
          openModal(`
            <h3 style="margin-top:0;">Request Incident Reopen</h3>
            <div class="field-group"><label>Why is the issue unresolved?</label><textarea class="textarea" id="roReason" required></textarea></div>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
              <button class="btn btn-sm" id="roCancel">Cancel</button>
              <button class="btn btn-sm btn-danger" id="roSave">Reopen</button>
            </div>
          `);
          document.getElementById('roCancel').onclick = closeModal;
          document.getElementById('roSave').onclick = async () => {
            await apiFetch(`/api/incidents/${id}/reopen`, {
              method: 'POST',
              body: JSON.stringify({ reason: document.getElementById('roReason').value }),
            });
            closeModal();
            await loadLists();
          };
        });
      });
    }

    const nearBox = document.getElementById('nearbyIncidentsList');
    nearBox.innerHTML = nearData.incidents.slice(0, 6).map(
      (i) => `
      <div style="padding:8px 10px;border:1px solid var(--border-subtle);border-radius:6px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <div>
          <strong style="font-size:12.5px;">${escapeHtml(i.incident_code)}</strong> — ${escapeHtml(i.title)}
          <div style="font-size:11px;color:var(--text-muted);">${escapeHtml(i.category)} • ${i.distanceKm} km away • ${escapeHtml(i.status)}</div>
        </div>
        ${priorityBadge(i.final_priority || 'Pending')}
      </div>`
    ).join('') || '<div style="color:var(--text-muted);">No nearby incidents found.</div>';
  }

  document.getElementById('btnRefreshMyIncidents').addEventListener('click', loadLists);
  updateCoordReadout();
  await loadLists();
}
