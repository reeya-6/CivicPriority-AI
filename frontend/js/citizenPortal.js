import { apiFetch, escapeHtml, formatDate, openModal, closeModal } from './api.js';
import { createWardMap, getPublicMapConfig, renderGoogleMapsButtons, isValidCoordPair } from './mapProvider.js';
import { updateMapStatusBadge } from './app.js';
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

const CATEGORIES = [
  { id: 'roads', label: 'Roads', hint: 'Potholes, cracked road, broken footpath', icon: 'Construction' },
  { id: 'drainage', label: 'Drainage', hint: 'Blocked drain, overflowing water, open cover', icon: 'Droplets' },
  { id: 'water_networks', label: 'Water Supply', hint: 'Pipe leak, no water, contaminated water', icon: 'Waves' },
  { id: 'streetlights', label: 'Streetlights', hint: 'Dark stretch, broken pole, loose wires', icon: 'Lightbulb' },
  { id: 'public_buildings', label: 'Public Buildings', hint: 'Clinic, school, toilet, ward office issue', icon: 'Building2' },
  { id: 'other_unknown', label: 'Other Problem', hint: 'Any other civic maintenance hazard', icon: 'AlertCircle' },
];

export async function mountCitizenPortal(mountEl, user, ward) {
  let currentStep = 1;

  mountEl.innerHTML = `
    <div class="command-layout no-right-drawer" id="commandLayout">
      <nav class="left-nav" id="leftNav" aria-label="Citizen navigation">
        <div class="nav-section-title">Citizen Services</div>
        <button class="nav-item active" data-cnav="report" data-tooltip="Report a Problem">
          <i data-lucide="FilePlus2" style="width:17px;height:17px;flex-shrink:0;"></i>
          <span class="nav-label">Report a Problem</span>
        </button>
        <button class="nav-item" data-cnav="mycomplaints" data-tooltip="My Complaints">
          <i data-lucide="ClipboardList" style="width:17px;height:17px;flex-shrink:0;"></i>
          <span class="nav-label">My Complaints</span>
        </button>
        <div style="margin-top:auto;">
          <div class="nav-divider"></div>
          <a class="nav-item" href="/index.html" data-tooltip="Home">
            <i data-lucide="Home" style="width:17px;height:17px;flex-shrink:0;"></i>
            <span class="nav-label">Home</span>
          </a>
        </div>
      </nav>

      <section class="center-stage" id="citizenStage">
        <div class="citizen-shell">
          <div class="notice-banner" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <div>
              Welcome, <strong>${escapeHtml(user.fullName)}</strong>. Submitting maintenance reports for <strong>${escapeHtml(ward.name)}</strong>.
            </div>
            <span class="badge badge-info">Prototype Demonstration Mode</span>
          </div>

          <div class="grid-2" style="align-items:start;">
            <!-- 3-Step Animated Citizen Complaint Wizard -->
            <section class="card" id="citReportSection">
              <div style="margin-bottom:14px;">
                <h2 style="margin:0 0 4px;font-size:20px;">Report an Infrastructure Problem</h2>
                <div style="font-size:13px;color:var(--text-secondary);">Simple 3-step report. Takes under a minute.</div>
              </div>

              <div class="wizard-progress">
                <div class="wizard-steps-bar" role="tablist" aria-label="Complaint submission steps">
                  <button type="button" class="wizard-step-btn active" data-step-tab="1">1. Problem</button>
                  <button type="button" class="wizard-step-btn" data-step-tab="2">2. Location</button>
                  <button type="button" class="wizard-step-btn" data-step-tab="3">3. Review</button>
                </div>
                <div class="wizard-bar-track">
                  <div class="wizard-bar-fill" id="wizardBarFill" style="width:33.3%;"></div>
                </div>
              </div>

              <form id="citizenReportForm" novalidate>
                <!-- STEP 1: PROBLEM -->
                <div class="wizard-step-pane" id="wizardStep1">
                  <div class="field-group">
                    <label><strong>1. Select the type of problem</strong></label>
                    <div class="cat-select-grid" id="citCatCards">
                      ${CATEGORIES.map(
                        (c, idx) => `
                        <button type="button" class="cat-card ${idx === 0 ? 'selected' : ''}" data-cat-pick="${c.id}">
                          <div style="display:flex;align-items:center;gap:6px;font-weight:700;font-size:13px;">
                            <i data-lucide="${c.icon}" style="width:16px;height:16px;color:var(--accent-hover);"></i>
                            <span>${escapeHtml(c.label)}</span>
                          </div>
                          <span style="font-size:11.5px;color:var(--text-secondary);line-height:1.35;">${escapeHtml(c.hint)}</span>
                        </button>`
                      ).join('')}
                    </div>
                    <select class="select" id="citCategory" name="category" required aria-label="Problem category">
                      <option value="roads">Roads (Pothole / Broken Footpath)</option>
                      <option value="drainage">Drainage (Blocked Drain / Missing Cover)</option>
                      <option value="water_networks">Water Supply (Pipe Leak / No Water / Dirty Water)</option>
                      <option value="streetlights">Streetlights (Light Off / Hanging Wires)</option>
                      <option value="public_buildings">Public Buildings (Clinic / School / Library Issue)</option>
                      <option value="other_unknown">Other Problem</option>
                    </select>
                  </div>

                  <div class="field-group">
                    <label for="citTitle">Short Title</label>
                    <input class="input" id="citTitle" required minlength="4" placeholder="e.g. Deep pothole near market gate" />
                  </div>

                  <div class="field-group">
                    <label for="citDesc"><strong>Describe the problem</strong></label>
                    <textarea class="textarea" id="citDesc" rows="3" required minlength="8" placeholder="Tell us what you saw, who is affected (children, elderly, traffic), and any danger..."></textarea>
                  </div>

                  <div class="grid-2">
                    <div class="field-group">
                      <label for="citSeverity">How serious does it look?</label>
                      <select class="select" id="citSeverity">
                        <option value="unknown">Not sure</option>
                        <option value="low">Minor</option>
                        <option value="moderate" selected>Moderate</option>
                        <option value="high">Serious</option>
                        <option value="severe">Very Dangerous</option>
                      </select>
                    </div>
                    <div class="field-group">
                      <label for="citAccessibility">Blocks pedestrians or wheelchairs?</label>
                      <select class="select" id="citAccessibility">
                        <option value="none">No</option>
                        <option value="minor">Slightly</option>
                        <option value="severe">Yes — Blocks safe access</option>
                        <option value="unknown">Not sure</option>
                      </select>
                    </div>
                  </div>

                  <div id="step1Err" class="notice-banner notice-danger hidden" style="margin-bottom:10px;"></div>
                  <div style="display:flex;justify-content:flex-end;">
                    <button type="button" class="btn btn-primary" id="btnStep1Next">Next: Location &rarr;</button>
                  </div>
                </div>

                <!-- STEP 2: LOCATION -->
                <div class="wizard-step-pane hidden" id="wizardStep2">
                  <div class="card" style="background:var(--surface-secondary);margin-bottom:14px;">
                    <strong style="display:block;margin-bottom:8px;">2. Where is the problem located?</strong>
                    <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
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

                    <div id="citLocOnsiteBox" style="margin-bottom:10px;">
                      <button type="button" class="btn btn-sm btn-primary" id="btnDetectGps">Detect My Location</button>
                      <span id="gpsStatusText" style="font-size:12px;color:var(--text-secondary);margin-left:8px;">Click to share GPS location</span>
                    </div>

                    <div id="citLocRemoteBox" class="hidden" style="margin-bottom:10px;">
                      <div class="notice-banner" style="margin-bottom:8px;">
                        Click a spot on the Demonstration Ward View below, OR click <strong>Open in Google Maps</strong>, copy coordinates, and paste them under <em>Advanced Location Details</em>. Your home location is not collected.
                      </div>
                    </div>

                    <div id="citLocLandmarkBox" style="margin-bottom:10px;">
                      <div class="grid-2">
                        <div class="field-group" style="margin-bottom:6px;">
                          <label for="geoLandmark">Nearby Landmark (School, Bus Stop, Shop)</label>
                          <input class="input" id="geoLandmark" placeholder="e.g. Near Government School Gate" />
                        </div>
                        <div class="field-group" style="margin-bottom:6px;">
                          <label for="geoRoad">Road / Street / Area Name</label>
                          <input class="input" id="geoRoad" placeholder="e.g. Market Main Road" />
                        </div>
                      </div>
                    </div>

                    <div id="citMapModeNote" style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px;">
                      Loading map view... Click on the area or drag the pin:
                    </div>
                    <div id="geoMapBox" style="height:210px;border-radius:10px;border:1px solid var(--border);margin-bottom:8px;"></div>

                    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
                      <span id="geoGmapsWrap"></span>
                      <span id="geoLocationSummary" style="font-size:12px;color:var(--accent-hover);font-weight:600;">Pin placed inside Ward 42 Demo</span>
                    </div>

                    <details style="margin-top:10px;font-size:12px;">
                      <summary style="cursor:pointer;color:var(--accent-hover);font-weight:600;">Advanced Location Details (Coordinates & Photo Geotag)</summary>
                      <div class="grid-2" style="margin-top:8px;">
                        <div class="field-group" style="margin-bottom:6px;">
                          <label for="geoManualLat">Latitude (optional if landmark entered)</label>
                          <input class="input" id="geoManualLat" type="number" step="0.000001" value="${ward.center.lat}" />
                        </div>
                        <div class="field-group" style="margin-bottom:6px;">
                          <label for="geoManualLng">Longitude (optional if landmark entered)</label>
                          <input class="input" id="geoManualLng" type="number" step="0.000001" value="${ward.center.lng}" />
                        </div>
                      </div>
                      <div id="exifSuggestBox" class="notice-banner hidden" style="margin-top:6px;"></div>
                    </details>
                    <div id="geoWarningBox" class="notice-banner notice-warn hidden" style="margin-top:8px;"></div>
                  </div>

                  <div id="step2Err" class="notice-banner notice-danger hidden" style="margin-bottom:10px;"></div>
                  <div style="display:flex;justify-content:space-between;gap:10px;">
                    <button type="button" class="btn" id="btnStep2Back">&larr; Back</button>
                    <button type="button" class="btn btn-primary" id="btnStep2Next">Next: Review & Submit &rarr;</button>
                  </div>
                </div>

                <!-- STEP 3: REVIEW & PHOTO UPLOAD -->
                <div class="wizard-step-pane hidden" id="wizardStep3">
                  <div class="card" style="background:var(--surface-secondary);margin-bottom:14px;">
                    <strong style="display:block;margin-bottom:8px;">3. Review Your Report</strong>
                    <div id="reviewSummaryBox" style="font-size:13px;color:var(--text-primary);display:flex;flex-direction:column;gap:5px;"></div>
                  </div>

                  <div class="field-group">
                    <label for="citPhotoInput"><strong>Upload a photograph (optional)</strong></label>
                    <input class="input" type="file" id="citPhotoInput" accept="image/jpeg,image/png,image/webp" multiple />
                  </div>

                  <div id="citSubmitMsg" class="notice-banner hidden" style="margin-bottom:12px;"></div>

                  <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">
                    <button type="button" class="btn" id="btnStep3Back">&larr; Back</button>
                    <button type="submit" class="btn btn-primary btn-lg" style="flex:1;">Submit Complaint</button>
                  </div>

                  <details style="margin-top:14px;font-size:12px;">
                    <summary style="cursor:pointer;color:var(--text-secondary);">Offline Drafts (Save without internet)</summary>
                    <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
                      <button type="button" class="btn btn-sm" id="btnSaveOfflineComplaint">Save Draft Offline</button>
                      <button type="button" class="btn btn-sm" id="btnSyncOfflineComplaints">Sync Saved Drafts (<span id="draftCountSpan">0</span>)</button>
                    </div>
                  </details>
                </div>
              </form>
            </section>

            <!-- My Complaints Tracker -->
            <section class="card" id="citMyComplaintsSection">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                <div>
                  <h2 style="margin:0;font-size:18px;">My Complaints</h2>
                  <div style="font-size:12px;color:var(--text-secondary);">Live status updates and repair feedback</div>
                </div>
                <button class="btn btn-sm" id="btnRefreshMyIncidents">Refresh</button>
              </div>
              <div id="myIncidentsList" style="display:flex;flex-direction:column;gap:10px;">
                <div class="skeleton-line" style="width:65%;"></div>
                <div class="skeleton-line" style="width:90%;"></div>
              </div>
            </section>
          </div>
        </div>
      </section>
    </div>
  `;

  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }

  let selectedLat = ward.center.lat;
  let selectedLng = ward.center.lng;
  let gpsAccuracyM = null;
  let locMode = 'onsite';
  let wardMap = null;

  async function initCitizenMap() {
    if (wardMap) {
      return;
    }
    try {
      wardMap = await createWardMap('geoMapBox', ward, {
        zoom: 14,
        onStatusChange: (info) => {
          updateMapStatusBadge(info);
          const noteEl = document.getElementById('citMapModeNote');
          if (noteEl && info?.message) {
            noteEl.textContent = `${info.message} Click on the area or drag the pin:`;
          }
        },
        onFallbackReloadNeeded: () => {
          if (wardMap) {
            wardMap.destroy();
            wardMap = null;
          }
          initCitizenMap();
        },
      });
      if (wardMap) {
        wardMap.addInteractivePin({
          lat: isValidCoordPair(selectedLat, selectedLng) ? selectedLat : ward.center.lat,
          lng: isValidCoordPair(selectedLat, selectedLng) ? selectedLng : ward.center.lng,
          onPositionChange: (nLat, nLng) => {
            selectedLat = nLat;
            selectedLng = nLng;
            updateCoordReadout();
          },
        });
      }
    } catch (_err) {}
  }

  // Sync top bar map badge immediately without forcing hidden 0x0 map init
  getPublicMapConfig().then((cfg) => {
    updateMapStatusBadge(
      cfg.mapProvider === 'google_maps' && !cfg.googleMapsEnabled
        ? { status: 'missing_key_fallback', provider: 'demo_ward_view' }
        : cfg.mapProvider === 'google_maps'
          ? { status: 'google_maps_ready', provider: 'google_maps', message: 'Google Maps Ready' }
          : { status: 'schematic_demo', provider: 'demo_ward_view' }
    );
  });

  async function goToStep(stepNum) {
    currentStep = stepNum;
    [1, 2, 3].forEach((n) => {
      const pane = document.getElementById(`wizardStep${n}`);
      if (pane) pane.classList.toggle('hidden', n !== currentStep);
      const tab = mountEl.querySelector(`[data-step-tab="${n}"]`);
      if (tab) {
        tab.classList.toggle('active', n === currentStep);
        tab.classList.toggle('done', n < currentStep);
      }
    });
    const bar = document.getElementById('wizardBarFill');
    if (bar) bar.style.width = `${(currentStep / 3) * 100}%`;

    if (currentStep === 2) {
      if (!wardMap) {
        await initCitizenMap();
      } else {
        setTimeout(() => {
          try {
            wardMap.invalidateSize();
          } catch (_e) {}
        }, 60);
      }
    }
    if (currentStep === 3) {
      updateReviewSummary();
    }
  }

  function validateStep1() {
    const errEl = document.getElementById('step1Err');
    const title = document.getElementById('citTitle').value.trim();
    const desc = document.getElementById('citDesc').value.trim();
    if (title.length < 4) {
      errEl.textContent = 'Please enter a short problem title (at least 4 characters).';
      errEl.classList.remove('hidden');
      document.getElementById('citTitle').focus();
      return false;
    }
    if (desc.length < 8) {
      errEl.textContent = 'Please describe the problem briefly (at least 8 characters).';
      errEl.classList.remove('hidden');
      document.getElementById('citDesc').focus();
      return false;
    }
    errEl.classList.add('hidden');
    return true;
  }

  function validateStep2() {
    const errEl = document.getElementById('step2Err');
    const landmark = document.getElementById('geoLandmark').value.trim();
    const road = document.getElementById('geoRoad').value.trim();
    if (locMode === 'landmark' && !isValidCoordPair(selectedLat, selectedLng) && !landmark && !road) {
      errEl.textContent = 'Please enter a nearby landmark or road name, or place a pin on the map.';
      errEl.classList.remove('hidden');
      document.getElementById('geoLandmark').focus();
      return false;
    }
    errEl.classList.add('hidden');
    return true;
  }

  function updateReviewSummary() {
    const catSelect = document.getElementById('citCategory');
    const catLabel = catSelect.options[catSelect.selectedIndex]?.text || catSelect.value;
    const title = document.getElementById('citTitle').value.trim();
    const desc = document.getElementById('citDesc').value.trim();
    const sevSelect = document.getElementById('citSeverity');
    const sevLabel = sevSelect.options[sevSelect.selectedIndex]?.text || sevSelect.value;
    const landmark = document.getElementById('geoLandmark').value.trim();
    const road = document.getElementById('geoRoad').value.trim();
    const locSummary = [landmark, road].filter(Boolean).join(', ') || (isValidCoordPair(selectedLat, selectedLng) ? `Pinned (${selectedLat}, ${selectedLng})` : 'Ward 42 Demo');

    document.getElementById('reviewSummaryBox').innerHTML = `
      <div><strong>Category:</strong> ${escapeHtml(catLabel)}</div>
      <div><strong>Title:</strong> ${escapeHtml(title)}</div>
      <div><strong>Description:</strong> ${escapeHtml(desc)}</div>
      <div><strong>Severity:</strong> ${escapeHtml(sevLabel)}</div>
      <div><strong>Location:</strong> ${escapeHtml(locSummary)}</div>
    `;
  }

  // Sync clickable category cards <-> #citCategory select
  const catSelectEl = document.getElementById('citCategory');
  mountEl.querySelectorAll('[data-cat-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.getAttribute('data-cat-pick');
      catSelectEl.value = val;
      mountEl.querySelectorAll('[data-cat-pick]').forEach((b) => b.classList.toggle('selected', b === btn));
    });
  });
  catSelectEl.addEventListener('change', () => {
    mountEl.querySelectorAll('[data-cat-pick]').forEach((b) => b.classList.toggle('selected', b.getAttribute('data-cat-pick') === catSelectEl.value));
  });

  document.getElementById('btnStep1Next').onclick = () => {
    if (validateStep1()) goToStep(2);
  };
  document.getElementById('btnStep2Back').onclick = () => goToStep(1);
  document.getElementById('btnStep2Next').onclick = () => {
    if (validateStep2()) goToStep(3);
  };
  document.getElementById('btnStep3Back').onclick = () => goToStep(2);

  mountEl.querySelectorAll('[data-step-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = Number(tab.getAttribute('data-step-tab'));
      if (target === 1) goToStep(1);
      else if (target === 2 && validateStep1()) goToStep(2);
      else if (target === 3 && validateStep1() && validateStep2()) goToStep(3);
    });
  });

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
      if (wardMap) {
        wardMap.setPinPosition(selectedLat, selectedLng, true);
      }
      updateCoordReadout();
    }
  };
  document.getElementById('geoManualLat').addEventListener('change', syncManualCoords);
  document.getElementById('geoManualLng').addEventListener('change', syncManualCoords);

  mountEl.querySelectorAll('input[name="locMode"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      locMode = radio.value;
      document.getElementById('citLocOnsiteBox').classList.toggle('hidden', locMode !== 'onsite');
      document.getElementById('citLocRemoteBox').classList.toggle('hidden', locMode !== 'remote');
      if (locMode === 'landmark') {
        document.getElementById('geoLandmark').focus();
      }
      updateCoordReadout();
    });
  });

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
        if (wardMap) {
          wardMap.setPinPosition(selectedLat, selectedLng, true, 15);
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
          if (wardMap) {
            wardMap.setPinPosition(selectedLat, selectedLng, true, 15);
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
    if (!validateStep1() || !validateStep2()) {
      goToStep(!validateStep1() ? 1 : 2);
      return;
    }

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
      msgBox.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px;">
          <svg class="success-check-svg" viewBox="0 0 48 48" aria-hidden="true">
            <circle class="success-check-circle" cx="24" cy="24" r="20"/>
            <path class="success-check-path" d="M14 25 L21 32 L34 17"/>
          </svg>
          <div>
            <strong>Complaint Registered!</strong> Your Complaint ID is <strong style="font-family:var(--font-mono);">${escapeHtml(created.incidentCode)}</strong>.
            ${created.locationStatus === 'approximate_location' ? '<div style="font-size:12px;">Location marked for field verification.</div>' : ''}
          </div>
        </div>
      `;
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
      myBox.innerHTML = '<div style="color:var(--text-muted);font-size:13px;">You have not submitted any complaints yet.</div>';
      return;
    }

    myBox.innerHTML = myData.incidents
      .map(
        (i) => `
        <div class="card interactive-card" style="background:var(--surface-secondary);padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <strong style="font-family:var(--font-mono);color:var(--accent-hover);">${escapeHtml(i.incident_code)}</strong>
            <span class="badge badge-info">${escapeHtml(friendlyStatusLabel(i.status))}</span>
          </div>
          <div style="font-weight:700;margin:5px 0;font-size:14.5px;">${escapeHtml(i.title)}</div>
          <div style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">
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
