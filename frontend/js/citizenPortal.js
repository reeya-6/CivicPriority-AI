import { apiFetch, escapeHtml, priorityBadge, formatDate, openModal, closeModal } from './api.js';
import { attachWardVisualization, renderGoogleMapsButtons, isValidCoordPair } from './mapProvider.js';
import { updateMapStatusBadge } from './app.js';
import { t } from './i18n.js';
import { saveOfflineDraft, listOfflineDrafts, deleteOfflineDraft, generateDraftId } from './offlineStore.js';

function friendlyStatusLabel(status) {
  const map = {
    reported: 'Reported',
    under_review: 'Under Review',
    emergency_review: 'Under Review',
    assigned: 'Worker Assigned',
    in_progress: 'Repair in Progress',
    awaiting_verification: 'Awaiting Verification',
    verified_resolved: 'Resolved',
    reopened: 'Under Review',
  };
  return map[status] || status;
}

export async function mountCitizenPortal(mountEl, user, ward) {
  mountEl.innerHTML = `
    <div class="command-layout no-right-drawer" id="commandLayout">
      <nav class="left-nav" id="leftNav">
        <button class="nav-item active" data-cnav="report">
          <span class="nav-dot">●</span>
          <span class="nav-label">Report a Problem</span>
        </button>
        <button class="nav-item" data-cnav="mycomplaints">
          <span class="nav-dot">●</span>
          <span class="nav-label">My Complaints</span>
        </button>
        <a class="nav-item" href="/index.html" style="margin-top:auto;">
          <span class="nav-dot">←</span>
          <span class="nav-label">Home</span>
        </a>
      </nav>

      <section class="center-stage" id="citizenStage" style="max-width:1100px;width:100%;margin:0 auto;">
        <div class="notice-banner">
          Welcome, <strong>${escapeHtml(user.fullName)}</strong>. Reporting for <strong>${escapeHtml(ward.name)}</strong> (Demonstration Data).
        </div>

        <div class="grid-2" style="align-items:start;">
          <!-- Simple 5-Step Complaint Registration Form -->
          <section class="card" id="citReportSection">
            <h2 style="margin:0 0 12px;font-size:18px;">Report an Infrastructure Problem</h2>
            <form id="citizenReportForm">
              <!-- 1. What is the problem? -->
              <div class="field-group">
                <label><strong>1. What is the problem?</strong></label>
                <select class="select" id="citCategory" name="category" required>
                  <option value="roads">Roads (Pothole / Broken Footpath)</option>
                  <option value="drainage">Drainage (Blocked Drain / Missing Cover)</option>
                  <option value="water_networks">Water Supply (Pipe Leak / No Water / Dirty Water)</option>
                  <option value="streetlights">Streetlights (Light Off / Hanging Wires)</option>
                  <option value="public_buildings">Public Buildings (Clinic / School / Library Issue)</option>
                  <option value="other_unknown">Other Problem</option>
                </select>
              </div>

              <div class="field-group">
                <label>Short Title</label>
                <input class="input" id="citTitle" required placeholder="e.g. Deep pothole near market gate" />
              </div>

              <!-- 2. Describe the problem -->
              <div class="field-group">
                <label><strong>2. Describe the problem</strong></label>
                <textarea class="textarea" id="citDesc" rows="3" required placeholder="Tell us what you saw, who is affected (children, elderly, traffic), and any safety danger..."></textarea>
              </div>

              <!-- Optional simple condition questions -->
              <div class="grid-2">
                <div class="field-group">
                  <label>How serious does it look?</label>
                  <select class="select" id="citSeverity">
                    <option value="unknown">Not sure</option>
                    <option value="low">Minor</option>
                    <option value="moderate" selected>Moderate</option>
                    <option value="high">Serious</option>
                    <option value="severe">Very Dangerous</option>
                  </select>
                </div>
                <div class="field-group">
                  <label>Does it block pedestrians or wheelchairs?</label>
                  <select class="select" id="citAccessibility">
                    <option value="none">No</option>
                    <option value="minor">Slightly</option>
                    <option value="severe">Yes — Blocks safe access</option>
                    <option value="unknown">Not sure</option>
                  </select>
                </div>
              </div>

              <!-- 3. Where is the problem located? -->
              <div class="card" style="background:var(--bg-navy);margin:10px 0 12px;border-color:var(--border-accent);">
                <strong style="display:block;margin-bottom:6px;">3. Where is the problem located?</strong>
                <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px;">
                  <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                    <input type="radio" name="locMode" value="onsite" checked />
                    <span>I am currently at the problem location</span>
                  </label>
                  <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                    <input type="radio" name="locMode" value="remote" />
                    <span>I am reporting from another location</span>
                  </label>
                  <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                    <input type="radio" name="locMode" value="landmark" />
                    <span>Enter a nearby landmark or address</span>
                  </label>
                </div>

                <!-- On-site GPS button -->
                <div id="citLocOnsiteBox" style="margin-bottom:10px;">
                  <button type="button" class="btn btn-sm btn-primary" id="btnDetectGps">Detect My Location</button>
                  <span id="gpsStatusText" style="font-size:12px;color:var(--text-muted);margin-left:8px;">Click to share GPS location</span>
                </div>

                <!-- Remote Google Maps helper -->
                <div id="citLocRemoteBox" class="hidden" style="margin-bottom:10px;">
                  <div class="notice-banner" style="margin-bottom:8px;">
                    Click a spot on the Demonstration Ward View below, OR click <strong>Open in Google Maps</strong>, copy the coordinates of the problem spot, and paste them under <em>Advanced Location Details</em>. Your home location is not collected.
                  </div>
                </div>

                <!-- Landmark & Street fields -->
                <div id="citLocLandmarkBox" style="margin-bottom:10px;">
                  <div class="grid-2">
                    <div class="field-group" style="margin-bottom:6px;">
                      <label>Nearby Landmark (School, Temple, Bus Stop, Shop)</label>
                      <input class="input" id="geoLandmark" placeholder="e.g. Near Government School Gate" />
                    </div>
                    <div class="field-group" style="margin-bottom:6px;">
                      <label>Road / Street / Area Name</label>
                      <input class="input" id="geoRoad" placeholder="e.g. Market Main Road" />
                    </div>
                  </div>
                </div>

                <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px;">
                  Demonstration Ward View (No-Key Mode — not a live street map). Click on the area or drag the pin:
                </div>
                <div id="geoMapBox" style="height:200px;border-radius:8px;border:1px solid var(--border-subtle);margin-bottom:8px;"></div>

                <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
                  <span id="geoGmapsWrap"></span>
                  <span id="geoLocationSummary" style="font-size:12px;color:var(--accent-teal);">Pin placed inside Ward 42 Demo</span>
                </div>

                <details style="margin-top:8px;font-size:12px;">
                  <summary style="cursor:pointer;color:var(--accent-cyan);">Advanced Location Details (Coordinates & Photo Geotag)</summary>
                  <div class="grid-2" style="margin-top:8px;">
                    <div class="field-group" style="margin-bottom:6px;">
                      <label>Latitude (optional if landmark entered)</label>
                      <input class="input" id="geoManualLat" type="number" step="0.000001" value="${ward.center.lat}" />
                    </div>
                    <div class="field-group" style="margin-bottom:6px;">
                      <label>Longitude (optional if landmark entered)</label>
                      <input class="input" id="geoManualLng" type="number" step="0.000001" value="${ward.center.lng}" />
                    </div>
                  </div>
                  <div id="exifSuggestBox" class="notice-banner hidden" style="margin-top:6px;"></div>
                </details>
                <div id="geoWarningBox" class="notice-banner notice-warn hidden" style="margin-top:8px;"></div>
              </div>

              <!-- 4. Upload a photograph (optional) -->
              <div class="field-group">
                <label><strong>4. Upload a photograph (optional)</strong></label>
                <input class="input" type="file" id="citPhotoInput" accept="image/jpeg,image/png,image/webp" multiple />
              </div>

              <!-- 5. Submit complaint -->
              <div id="citSubmitMsg" class="notice-banner hidden" style="margin-bottom:10px;"></div>
              <button type="submit" class="btn btn-primary" style="width:100%;padding:11px;"><strong>5. Submit Complaint</strong></button>

              <details style="margin-top:10px;font-size:12px;">
                <summary style="cursor:pointer;color:var(--text-muted);">Advanced Options (Offline Drafts)</summary>
                <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
                  <button type="button" class="btn btn-sm" id="btnSaveOfflineComplaint">Save Draft Offline</button>
                  <button type="button" class="btn btn-sm" id="btnSyncOfflineComplaints">Sync Saved Drafts (<span id="draftCountSpan">0</span>)</button>
                </div>
              </details>
            </form>
          </section>

          <!-- My Complaints Section -->
          <section class="card" id="citMyComplaintsSection">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
              <h2 style="margin:0;font-size:18px;">My Complaints</h2>
              <button class="btn btn-sm" id="btnRefreshMyIncidents">Refresh</button>
            </div>
            <div id="myIncidentsList" style="display:flex;flex-direction:column;gap:10px;">Loading your complaints...</div>
          </section>
        </div>
      </section>
    </div>
  `;

  // Sidebar navigation
  mountEl.querySelectorAll('[data-cnav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-cnav');
      mountEl.querySelectorAll('[data-cnav]').forEach((b) => b.classList.toggle('active', b === btn));
      if (window.innerWidth <= 960) {
        document.getElementById('commandLayout')?.classList.remove('mobile-nav-open');
      }
      if (target === 'mycomplaints') {
        document.getElementById('citMyComplaintsSection').scrollIntoView({ behavior: 'smooth' });
      } else {
        document.getElementById('citReportSection').scrollIntoView({ behavior: 'smooth' });
      }
    });
  });

  let selectedLat = ward.center.lat;
  let selectedLng = ward.center.lng;
  let gpsAccuracyM = null;
  let locMode = 'onsite';
  let map = null;
  let marker = null;

  try {
    map = L.map('geoMapBox').setView([ward.center.lat, ward.center.lng], 14);
    await attachWardVisualization(map, ward, { onStatusChange: updateMapStatusBadge });
    L.geoJSON(ward.boundaryGeojson, { style: { color: '#14b8a6', weight: 2, fillOpacity: 0.05 } }).addTo(map);
    marker = L.marker([selectedLat, selectedLng], { draggable: true }).addTo(map);
  } catch (_err) {}

  function updateCoordReadout() {
    document.getElementById('geoManualLat').value = selectedLat ?? '';
    document.getElementById('geoManualLng').value = selectedLng ?? '';
    document.getElementById('geoGmapsWrap').innerHTML = renderGoogleMapsButtons(
      selectedLat,
      selectedLng,
      locMode === 'landmark' && !isValidCoordPair(selectedLat, selectedLng)
    );

    const warn = document.getElementById('geoWarningBox');
    const summary = document.getElementById('geoLocationSummary');
    if (locMode === 'landmark' && !isValidCoordPair(selectedLat, selectedLng)) {
      summary.textContent = 'Landmark-only (Requires verification)';
      warn.classList.add('hidden');
      return;
    }

    const b = ward.bounds;
    if (selectedLat < b.minLat || selectedLat > b.maxLat || selectedLng < b.minLng || selectedLng > b.maxLng) {
      summary.textContent = 'Outside Ward 42 boundary';
      warn.textContent = 'Note: These coordinates are outside Ward 42 Demo boundary. Original location is preserved.';
      warn.classList.remove('hidden');
    } else {
      summary.textContent = gpsAccuracyM ? `GPS detected (±${Math.round(gpsAccuracyM)}m)` : 'Location pinned';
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

  const syncManualCoords = () => {
    const rawLat = document.getElementById('geoManualLat').value.trim();
    const rawLng = document.getElementById('geoManualLng').value.trim();
    if (!rawLat || !rawLng) {
      selectedLat = null;
      selectedLng = null;
      updateCoordReadout();
      return;
    }
    const la = Number(rawLat);
    const ln = Number(rawLng);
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

  // Switch between the 3 simple location options
  mountEl.querySelectorAll('input[name="locMode"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      locMode = radio.value;
      document.getElementById('citLocOnsiteBox').classList.toggle('hidden', locMode !== 'onsite');
      document.getElementById('citLocRemoteBox').classList.toggle('hidden', locMode !== 'remote');
      if (locMode === 'landmark') {
        // Allow landmark-only submission if citizen clears coordinates
        document.getElementById('geoLandmark').focus();
      }
      updateCoordReadout();
    });
  });

  // Browser Geolocation (only on user click)
  document.getElementById('btnDetectGps').addEventListener('click', () => {
    const statusEl = document.getElementById('gpsStatusText');
    if (!navigator.geolocation) {
      statusEl.textContent = 'GPS not supported on this browser. Please enter a landmark or pin on the map.';
      return;
    }
    statusEl.textContent = 'Detecting your location...';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        selectedLat = Number(pos.coords.latitude.toFixed(7));
        selectedLng = Number(pos.coords.longitude.toFixed(7));
        gpsAccuracyM = pos.coords.accuracy;
        if (marker && map) {
          marker.setLatLng([selectedLat, selectedLng]);
          map.setView([selectedLat, selectedLng], 15);
        }
        statusEl.textContent = `Location detected (±${Math.round(gpsAccuracyM)}m). Adjust pin if needed.`;
        updateCoordReadout();
      },
      (err) => {
        statusEl.textContent = `Could not detect GPS (${err.message}). Please pin on the map or enter a nearby landmark.`;
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  });

  // Optional Photo EXIF check (inside Advanced Location Details)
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
        box.innerHTML = `
          Photo has location tag (${info.exifLat}, ${info.exifLng}).
          <button type="button" class="btn btn-sm btn-primary" id="btnUseExifCoords" style="margin-left:8px;">Use Photo Location</button>`;
        box.classList.remove('hidden');
        document.getElementById('btnUseExifCoords').onclick = () => {
          selectedLat = info.exifLat;
          selectedLng = info.exifLng;
          if (marker && map) {
            marker.setLatLng([selectedLat, selectedLng]);
            map.setView([selectedLat, selectedLng], 15);
          }
          updateCoordReadout();
        };
      } else {
        box.classList.add('hidden');
      }
    } catch (_err) {
      box.classList.add('hidden');
    }
  });

  function buildPayload(clientDraftId = null) {
    let methodUsed = 'method_b_remote_pin';
    if (locMode === 'onsite') methodUsed = isValidCoordPair(selectedLat, selectedLng) ? 'method_a_onsite' : 'method_d_landmark';
    else if (locMode === 'landmark') methodUsed = 'method_d_landmark';

    const severity = document.getElementById('citSeverity').value;
    const acc = document.getElementById('citAccessibility').value;

    return {
      clientDraftId: clientDraftId || generateDraftId(),
      category: document.getElementById('citCategory').value,
      issueType: document.getElementById('citCategory').value,
      title: document.getElementById('citTitle').value,
      description: document.getElementById('citDesc').value,
      methodUsed,
      citizenConfirmed: true,
      latitude: isValidCoordPair(selectedLat, selectedLng) ? selectedLat : null,
      longitude: isValidCoordPair(selectedLat, selectedLng) ? selectedLng : null,
      gpsAccuracyM,
      landmark: document.getElementById('geoLandmark').value,
      roadName: document.getElementById('geoRoad').value,
      observations: {
        damage_severity: severity,
        safety_risk: severity === 'severe' ? 'critical' : severity === 'high' ? 'high' : 'moderate',
        accessibility_obstruction: acc,
        pedestrian_exposure: 'moderate',
      },
    };
  }

  document.getElementById('citizenReportForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgBox = document.getElementById('citSubmitMsg');
    msgBox.classList.add('hidden');
    const payload = buildPayload();

    const fd = new FormData();
    Object.entries(payload).forEach(([k, v]) => {
      if (v === null || v === undefined) return;
      if (k === 'observations') fd.append(k, JSON.stringify(v));
      else fd.append(k, String(v));
    });
    const photos = document.getElementById('citPhotoInput').files;
    for (let i = 0; i < photos.length; i++) fd.append('photos', photos[i]);

    try {
      const created = await apiFetch('/api/incidents', { method: 'POST', body: fd });
      msgBox.className = 'notice-banner';
      msgBox.innerHTML = `<strong>Complaint Saved!</strong> Your Complaint ID is <strong>${escapeHtml(created.incidentCode)}</strong>. ${
        created.locationStatus === 'approximate_location' ? 'Location marked for verification.' : ''
      }`;
      msgBox.classList.remove('hidden');
      document.getElementById('citTitle').value = '';
      document.getElementById('citDesc').value = '';
      await loadLists();
    } catch (err) {
      msgBox.className = 'notice-banner notice-danger';
      msgBox.textContent = `${err.message}`;
      msgBox.classList.remove('hidden');
    }
  });

  async function refreshDraftCount() {
    const drafts = await listOfflineDrafts('complaint');
    const el = document.getElementById('draftCountSpan');
    if (el) el.textContent = String(drafts.length);
  }

  document.getElementById('btnSaveOfflineComplaint').onclick = async () => {
    const payload = buildPayload();
    if (!payload.title || payload.title.length < 4) {
      alert('Please enter a short title before saving offline.');
      return;
    }
    await saveOfflineDraft({ draftType: 'complaint', ...payload });
    await refreshDraftCount();
    const msgBox = document.getElementById('citSubmitMsg');
    msgBox.className = 'notice-banner notice-warn';
    msgBox.textContent = 'Draft saved locally. It has NOT reached the municipal server yet — click Sync Saved Drafts when online.';
    msgBox.classList.remove('hidden');
  };

  document.getElementById('btnSyncOfflineComplaints').onclick = async () => {
    const drafts = await listOfflineDrafts('complaint');
    for (const d of drafts) {
      try {
        await apiFetch('/api/incidents', { method: 'POST', body: JSON.stringify(d) });
        await deleteOfflineDraft(d.clientDraftId);
      } catch (_e) {}
    }
    await refreshDraftCount();
    await loadLists();
  };

  async function loadLists() {
    const myData = await apiFetch('/api/incidents/my');
    const myBox = document.getElementById('myIncidentsList');
    if (!myData.incidents.length) {
      myBox.innerHTML = '<div style="color:var(--text-muted);">You have not submitted any complaints yet.</div>';
      return;
    }

    myBox.innerHTML = myData.incidents
      .map(
        (i) => `
        <div class="card" style="background:var(--bg-navy);padding:12px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <strong style="font-family:var(--font-mono);color:var(--accent-cyan);">${escapeHtml(i.incident_code)}</strong>
            <span class="badge badge-info">${escapeHtml(friendlyStatusLabel(i.status))}</span>
          </div>
          <div style="font-weight:600;margin:4px 0;">${escapeHtml(i.title)}</div>
          <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">
            Reported: ${formatDate(i.reported_at)}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm btn-primary" data-view-my="${i.id}">View Details</button>
            ${
              i.status === 'verified_resolved'
                ? `<button class="btn btn-sm" data-feedback-id="${i.id}">Give Feedback</button>
                   <button class="btn btn-sm btn-danger" data-reopen-id="${i.id}">Still Unresolved? Reopen</button>`
                : ''
            }
          </div>
        </div>`
      )
      .join('');

    myBox.querySelectorAll('[data-view-my]').forEach((btn) => {
      btn.onclick = async () => {
        const d = await apiFetch(`/api/incidents/${btn.getAttribute('data-view-my')}`);
        const inc = d.incident;
        openModal(`
          <h3 style="margin-top:0;">${escapeHtml(inc.incident_code)} — ${escapeHtml(inc.title)}</h3>
          <p style="font-size:13px;">${escapeHtml(inc.description)}</p>
          <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px;">
            <strong>Status:</strong> ${escapeHtml(friendlyStatusLabel(inc.status))}<br/>
            <strong>Category:</strong> ${escapeHtml(inc.category)}<br/>
            <strong>Location:</strong> ${escapeHtml(inc.landmark || inc.nearby_address || 'Pinned on Ward Map')}<br/>
            <strong>Priority:</strong> ${escapeHtml(inc.final_priority || 'Pending Review')}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
            ${renderGoogleMapsButtons(inc.latitude, inc.longitude, inc.location_status === 'approximate_location')}
          </div>
          <div style="text-align:right;"><button class="btn btn-sm" id="detClose">Close</button></div>
        `);
        document.getElementById('detClose').onclick = closeModal;
      };
    });

    myBox.querySelectorAll('[data-feedback-id]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute('data-feedback-id');
        openModal(`
          <h3 style="margin-top:0;">Repair Feedback</h3>
          <div class="field-group"><label>Rating (1–5)</label><input class="input" id="fbRating" type="number" min="1" max="5" value="5"/></div>
          <div class="field-group"><label>Comments</label><textarea class="textarea" id="fbNotes"></textarea></div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button class="btn btn-sm" id="fbCancel">Cancel</button>
            <button class="btn btn-sm btn-primary" id="fbSave">Submit</button>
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
      };
    });

    myBox.querySelectorAll('[data-reopen-id]').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute('data-reopen-id');
        openModal(`
          <h3 style="margin-top:0;">Reopen Complaint</h3>
          <div class="field-group"><label>Why is this problem still unresolved?</label><textarea class="textarea" id="roReason" required></textarea></div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button class="btn btn-sm" id="roCancel">Cancel</button>
            <button class="btn btn-sm btn-danger" id="roSave">Request Reopen</button>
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
      };
    });
  }

  document.getElementById('btnRefreshMyIncidents').onclick = loadLists;
  updateCoordReadout();
  await refreshDraftCount();
  await loadLists();
}
