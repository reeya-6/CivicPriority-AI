import { apiFetch, escapeHtml, priorityBadge, openModal, closeModal } from './api.js';
import { attachPolicyCompliantBasemap, renderGoogleMapsButtons } from './mapProvider.js';
import { updateMapStatusBadge } from './app.js';
import { t } from './i18n.js';
import { saveOfflineDraft, listOfflineDrafts, deleteOfflineDraft } from './offlineStore.js';

let workerSection = 'tasks';
let workerMapInstance = null;

export async function mountWorkerPortal(mountEl, user, ward) {
  mountEl.innerHTML = `
    <div class="command-layout no-right-drawer" id="commandLayout">
      <nav class="left-nav" id="leftNav">
        <button class="nav-item active" data-wnav="tasks">
          <span class="nav-dot">●</span>
          <span class="nav-label">${escapeHtml(t('nav_tasks'))}</span>
        </button>
        <button class="nav-item" data-wnav="map">
          <span class="nav-dot">●</span>
          <span class="nav-label">${escapeHtml(t('nav_task_map'))}</span>
        </button>
        <button class="nav-item" data-wnav="discovery">
          <span class="nav-dot">●</span>
          <span class="nav-label">${escapeHtml(t('nav_discovery'))}</span>
        </button>
        <button class="nav-item" data-wnav="offline">
          <span class="nav-dot">●</span>
          <span class="nav-label">${escapeHtml(t('nav_offline'))}</span>
        </button>
        <a class="nav-item" href="/index.html" style="margin-top:auto;">
          <span class="nav-dot">←</span>
          <span class="nav-label">${escapeHtml(t('nav_back_home'))}</span>
        </a>
      </nav>

      <section class="center-stage" id="workerCenterStage">
        <div class="notice-banner">
          <strong>Field Worker Portal (${escapeHtml(user.fullName)})</strong> — View assigned repair & proactive inspection tasks,
          verify coordinates physically (Method E), open locations in Google Maps, submit repairs for <strong>Ward Officer verification</strong>
          (workers cannot independently close incidents), or register newly discovered assets & defects.
        </div>

        <div id="workerMapBanner" class="notice-banner notice-warn hidden"></div>

        <div id="workerViewHost">Loading tasks...</div>
      </section>
    </div>
  `;

  mountEl.querySelectorAll('[data-wnav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      workerSection = btn.getAttribute('data-wnav');
      mountEl.querySelectorAll('[data-wnav]').forEach((b) => b.classList.toggle('active', b === btn));
      if (window.innerWidth <= 960) {
        document.getElementById('commandLayout')?.classList.remove('mobile-nav-open');
      }
      renderWorkerSection(ward);
    });
  });

  await renderWorkerSection(ward);
}

async function renderWorkerSection(ward) {
  const host = document.getElementById('workerViewHost');
  if (!host) return;

  if (workerMapInstance) {
    try { workerMapInstance.remove(); } catch (_e) {}
    workerMapInstance = null;
  }

  if (workerSection === 'tasks' || workerSection === 'map') {
    host.innerHTML = `
      <div class="${workerSection === 'map' ? 'grid-2' : 'grid-2'}" style="align-items:start;">
        <section class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <h2 style="margin:0;font-size:16px;">Assigned Field Tasks</h2>
            <button class="btn btn-sm" id="btnRefreshTasks">Refresh</button>
          </div>
          <div id="workerTasksList" style="display:flex;flex-direction:column;gap:10px;">Loading tasks...</div>
        </section>

        <section class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <h2 style="margin:0;font-size:16px;">Task Location Map (Ward 42 Demo)</h2>
            <button class="btn btn-sm" id="btnWorkerSchematic">Schematic View</button>
          </div>
          <div id="workerMap" style="height:${workerSection === 'map' ? '420px' : '300px'};border-radius:8px;border:1px solid var(--border-subtle);"></div>
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:6px;">
            External turn-by-turn navigation opens official Google Maps directions using verified task coordinates.
          </div>
        </section>
      </div>
    `;

    let markerLayer = null;
    try {
      workerMapInstance = L.map('workerMap').setView([ward.center.lat, ward.center.lng], 14);
      const basemap = await attachPolicyCompliantBasemap(workerMapInstance, ward, {
        onStatusChange: (info) => {
          updateMapStatusBadge(info);
          const banner = document.getElementById('workerMapBanner');
          if (banner && info.status === 'schematic_fallback') {
            banner.textContent = info.message;
            banner.classList.remove('hidden');
          } else if (banner && info.status === 'ok') {
            banner.classList.add('hidden');
          }
        },
      });
      L.geoJSON(ward.boundaryGeojson, { style: { color: '#14b8a6', weight: 2, fillOpacity: 0.05 } }).addTo(workerMapInstance);
      markerLayer = L.layerGroup().addTo(workerMapInstance);
      document.getElementById('btnWorkerSchematic').onclick = () => basemap.activateSchematic('Switched to Local Schematic Ward Map.');
    } catch (_mapErr) {
      const banner = document.getElementById('workerMapBanner');
      if (banner) {
        banner.textContent = 'Interactive map failed to initialize; task list, coordinates, and Google Maps links remain fully usable.';
        banner.classList.remove('hidden');
      }
    }

    const loadTasks = async () => {
      const data = await apiFetch('/api/worker/tasks');
      const box = document.getElementById('workerTasksList');
      if (markerLayer) markerLayer.clearLayers();

      if (!data.tasks.length) {
        box.innerHTML = '<div style="color:var(--text-muted);">No assigned tasks right now.</div>';
        return;
      }

      box.innerHTML = data.tasks
        .map((tItem) => {
          const lat = tItem.latitude || tItem.asset_lat;
          const lng = tItem.longitude || tItem.asset_lng;
          if (markerLayer && lat && lng) {
            L.circleMarker([Number(lat), Number(lng)], {
              radius: 8,
              color: tItem.task_type === 'proactive_inspection' ? '#a855f7' : '#06b6d4',
              fillOpacity: 0.85,
            })
              .bindPopup(`<strong>${escapeHtml(tItem.incident_code || tItem.asset_code)}</strong><br/>${escapeHtml(tItem.incident_title || tItem.asset_name)}`)
              .addTo(markerLayer);
          }

          const isDone = tItem.status === 'verified' || tItem.status === 'submitted_for_verification';
          return `
            <div class="card" style="background:var(--bg-navy);padding:12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong>${escapeHtml(tItem.incident_code || tItem.asset_code)} — ${escapeHtml(tItem.incident_title || tItem.asset_name)}</strong>
                ${priorityBadge(tItem.final_priority || (tItem.task_type === 'proactive_inspection' ? 'Proactive' : 'Medium'))}
              </div>
              <div style="font-size:12px;color:var(--text-muted);margin:4px 0;">
                Task: <strong>${escapeHtml(tItem.task_type)}</strong> | Status: <strong>${escapeHtml(tItem.status)}</strong> | Crew: ${escapeHtml(tItem.crew_code)}
                ${lat && lng ? `<br/>Coords: <span style="font-family:var(--font-mono);">${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}</span>` : ''}
              </div>
              <div style="font-size:12px;margin:6px 0;">
                <strong>Instructions:</strong> ${escapeHtml(tItem.inspection_instructions)}
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                ${renderGoogleMapsButtons(lat, lng, t('open_gmaps'))}
                ${
                  tItem.incident_id
                    ? `<button class="btn btn-sm" data-verify-loc="${tItem.incident_id}" data-lat="${lat || ward.center.lat}" data-lng="${lng || ward.center.lng}">Method E: Verify Coords</button>
                       ${
                         !isDone
                           ? `<button class="btn btn-sm btn-primary" data-submit-repair="${tItem.id}" data-lat="${lat || ward.center.lat}" data-lng="${lng || ward.center.lng}">Submit Repair</button>`
                           : '<span class="badge badge-info">Submitted / Verified</span>'
                       }`
                    : !isDone && tItem.asset_id
                      ? `<button class="btn btn-sm btn-primary" data-record-insp="${tItem.asset_id}" data-asset-code="${escapeHtml(tItem.asset_code)}" data-asset-name="${escapeHtml(tItem.asset_name)}">Record Proactive Inspection</button>`
                      : '<span class="badge badge-info">Inspection Completed</span>'
                }
              </div>
            </div>
          `;
        })
        .join('');

      box.querySelectorAll('[data-verify-loc]').forEach((btn) => {
        btn.onclick = () => {
          const incId = btn.getAttribute('data-verify-loc');
          openModal(`
            <h3 style="margin-top:0;">Method E — Field Coordinate Verification</h3>
            <div class="grid-2">
              <div class="field-group"><label>Verified Latitude</label><input class="input" id="verLat" type="number" step="0.000001" value="${btn.getAttribute('data-lat')}"/></div>
              <div class="field-group"><label>Verified Longitude</label><input class="input" id="verLng" type="number" step="0.000001" value="${btn.getAttribute('data-lng')}"/></div>
            </div>
            <div class="field-group"><label>Verification Reason</label><input class="input" id="verReason" value="Field GPS check on-site" /></div>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
              <button class="btn btn-sm" id="verCancel">Cancel</button>
              <button class="btn btn-sm btn-primary" id="verSave">Save Verified Location</button>
            </div>
          `);
          document.getElementById('verCancel').onclick = closeModal;
          document.getElementById('verSave').onclick = async () => {
            await apiFetch(`/api/incidents/${incId}/location-verify`, {
              method: 'POST',
              body: JSON.stringify({
                latitude: Number(document.getElementById('verLat').value),
                longitude: Number(document.getElementById('verLng').value),
                reason: document.getElementById('verReason').value,
              }),
            });
            closeModal();
            await loadTasks();
          };
        };
      });

      box.querySelectorAll('[data-submit-repair]').forEach((btn) => {
        btn.onclick = () => {
          const assignId = btn.getAttribute('data-submit-repair');
          openModal(`
            <h3 style="margin-top:0;">Submit Completed Repair for Officer Verification</h3>
            <div class="notice-banner" style="margin-bottom:10px;">
              Incident transitions to <strong>awaiting_verification</strong>. Only a Ward Officer can approve closure.
            </div>
            <div class="field-group"><label>Field Condition Notes</label><textarea class="textarea" id="repCond" required placeholder="Observed condition on arrival"></textarea></div>
            <div class="field-group"><label>Repair Summary</label><textarea class="textarea" id="repSum" required placeholder="Work completed and materials used"></textarea></div>
            <div class="grid-2">
              <div class="field-group"><label>Verified Lat</label><input class="input" id="repLat" type="number" step="0.000001" value="${btn.getAttribute('data-lat')}"/></div>
              <div class="field-group"><label>Verified Lng</label><input class="input" id="repLng" type="number" step="0.000001" value="${btn.getAttribute('data-lng')}"/></div>
            </div>
            <div class="grid-2">
              <div class="field-group"><label>Before Photo (optional)</label><input class="input" id="repBefore" type="file" accept="image/*" /></div>
              <div class="field-group"><label>After Photo (optional)</label><input class="input" id="repAfter" type="file" accept="image/*" /></div>
            </div>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
              <button class="btn btn-sm" id="repCancel">Cancel</button>
              <button class="btn btn-sm btn-primary" id="repSave">Submit for Approval</button>
            </div>
          `);
          document.getElementById('repCancel').onclick = closeModal;
          document.getElementById('repSave').onclick = async () => {
            const fd = new FormData();
            fd.append('conditionNotes', document.getElementById('repCond').value);
            fd.append('repairSummary', document.getElementById('repSum').value);
            fd.append('verifiedLat', document.getElementById('repLat').value);
            fd.append('verifiedLng', document.getElementById('repLng').value);
            const bf = document.getElementById('repBefore').files[0];
            const af = document.getElementById('repAfter').files[0];
            if (bf) fd.append('beforePhoto', bf);
            if (af) fd.append('afterPhoto', af);
            await apiFetch(`/api/worker/tasks/${assignId}/submit-repair`, { method: 'POST', body: fd });
            closeModal();
            await loadTasks();
          };
        };
      });

      // Fixed: Wire [data-record-insp] proactive inspection submission handler!
      box.querySelectorAll('[data-record-insp]').forEach((btn) => {
        btn.onclick = () => {
          const assetId = Number(btn.getAttribute('data-record-insp'));
          const code = btn.getAttribute('data-asset-code');
          const name = btn.getAttribute('data-asset-name');
          openModal(`
            <h3 style="margin-top:0;">Record Proactive Inspection — ${escapeHtml(code)}</h3>
            <p style="font-size:12px;color:var(--text-secondary);">${escapeHtml(name)}</p>
            <div class="field-group">
              <label>Observed Condition Rating</label>
              <select class="select" id="inspCond">
                <option value="good">Good</option>
                <option value="fair">Fair</option>
                <option value="poor">Poor</option>
                <option value="critical">Critical</option>
                <option value="unknown">Unknown / Incomplete Access</option>
              </select>
            </div>
            <div class="field-group">
              <label><input type="checkbox" id="inspDefects" /> Unresolved physical defects observed (flags for follow-up)</label>
            </div>
            <div class="field-group">
              <label>Inspection Findings & Notes</label>
              <textarea class="textarea" id="inspNotes" rows="3" placeholder="Record concrete observations (never claim structural collapse certification)..."></textarea>
            </div>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
              <button class="btn btn-sm" id="inspCancel">Cancel</button>
              <button class="btn btn-sm" id="inspDraft">Save Offline Draft</button>
              <button class="btn btn-sm btn-primary" id="inspSave">Submit Inspection</button>
            </div>
          `);
          document.getElementById('inspCancel').onclick = closeModal;
          document.getElementById('inspDraft').onclick = async () => {
            await saveOfflineDraft({
              draftType: 'inspection',
              assetId,
              assetCode: code,
              conditionRating: document.getElementById('inspCond').value,
              defectsFound: document.getElementById('inspDefects').checked,
              notes: document.getElementById('inspNotes').value,
            });
            closeModal();
            alert('Inspection draft saved locally. Sync from Offline Drafts when online.');
          };
          document.getElementById('inspSave').onclick = async () => {
            await apiFetch(`/api/worker/inspections/${assetId}/record`, {
              method: 'POST',
              body: JSON.stringify({
                conditionRating: document.getElementById('inspCond').value,
                defectsFound: document.getElementById('inspDefects').checked,
                notes: document.getElementById('inspNotes').value,
              }),
            });
            closeModal();
            await loadTasks();
          };
        };
      });
    };

    document.getElementById('btnRefreshTasks').onclick = loadTasks;
    await loadTasks();
  } else if (workerSection === 'discovery') {
    host.innerHTML = `
      <div class="grid-2" style="align-items:start;">
        <section class="card">
          <h2 style="margin:0 0 8px;font-size:16px;">Report Newly Discovered Defect</h2>
          <form id="workerDiscoveryForm">
            <div class="grid-2">
              <div class="field-group">
                <label>Category</label>
                <select class="select" id="wdCategory">
                  <option value="roads">Roads</option>
                  <option value="drainage">Drainage</option>
                  <option value="water_networks">Water Networks</option>
                  <option value="streetlights">Streetlights</option>
                  <option value="public_buildings">Public Buildings</option>
                </select>
              </div>
              <div class="field-group">
                <label>Issue Type</label>
                <input class="input" id="wdIssueType" required value="field_discovered_defect" />
              </div>
            </div>
            <div class="field-group"><label>Defect Title</label><input class="input" id="wdTitle" required placeholder="e.g. Cracked culvert wall observed during patrol" /></div>
            <div class="field-group"><label>Field Observation Notes</label><textarea class="textarea" id="wdDesc" rows="2" required></textarea></div>
            <div class="grid-2">
              <div class="field-group"><label>Verified Lat</label><input class="input" id="wdLat" type="number" step="0.000001" value="${ward.center.lat}" /></div>
              <div class="field-group"><label>Verified Lng</label><input class="input" id="wdLng" type="number" step="0.000001" value="${ward.center.lng}" /></div>
            </div>
            <div id="wdMsg" class="notice-banner hidden" style="margin-bottom:8px;"></div>
            <button class="btn btn-primary btn-sm" type="submit">Log Proactive Field Discovery</button>
          </form>
        </section>

        <section class="card">
          <h2 style="margin:0 0 8px;font-size:16px;">Register Newly Discovered Infrastructure Asset</h2>
          <p style="font-size:12px;color:var(--text-muted);margin:0 0 10px;">
            For infrastructure previously missing from the digital registry. Missing installation dates remain explicitly unknown.
          </p>
          <form id="workerNewAssetForm">
            <div class="grid-2">
              <div class="field-group">
                <label>Category</label>
                <select class="select" id="naCat">
                  <option value="roads">Roads</option>
                  <option value="drainage">Drainage</option>
                  <option value="water_networks">Water Networks</option>
                  <option value="streetlights">Streetlights</option>
                  <option value="public_buildings">Public Buildings</option>
                </select>
              </div>
              <div class="field-group">
                <label>Zone</label>
                <select class="select" id="naZone">
                  <option value="Zone A — Market & Transit Corridor">Zone A — Market & Transit</option>
                  <option value="Zone B — Civic & Clinic Precinct">Zone B — Civic & Clinic</option>
                  <option value="Zone C — Peripheral & Low-Reporting Belt">Zone C — Peripheral Belt</option>
                </select>
              </div>
            </div>
            <div class="field-group"><label>Asset Name</label><input class="input" id="naName" required placeholder="e.g. Feeder Box Culvert East 7" /></div>
            <div class="grid-2">
              <div class="field-group"><label>Latitude</label><input class="input" id="naLat" type="number" step="0.000001" value="${ward.center.lat}" /></div>
              <div class="field-group"><label>Longitude</label><input class="input" id="naLng" type="number" step="0.000001" value="${ward.center.lng}" /></div>
            </div>
            <div class="grid-2">
              <div class="field-group"><label>Observed Condition</label><select class="select" id="naCond"><option value="unknown">Unknown</option><option value="good">Good</option><option value="fair">Fair</option><option value="poor">Poor</option></select></div>
              <div class="field-group"><label>Essential Dependency</label><select class="select" id="naEss"><option value="none">None</option><option value="low">Low</option><option value="moderate">Moderate</option><option value="high">High</option><option value="critical">Critical</option></select></div>
            </div>
            <div id="naMsg" class="notice-banner hidden" style="margin-bottom:8px;"></div>
            <button class="btn btn-primary btn-sm" type="submit">Register Asset for Officer Review</button>
          </form>
        </section>
      </div>
    `;

    document.getElementById('workerDiscoveryForm').onsubmit = async (e) => {
      e.preventDefault();
      const msg = document.getElementById('wdMsg');
      try {
        const created = await apiFetch('/api/incidents', {
          method: 'POST',
          body: JSON.stringify({
            category: document.getElementById('wdCategory').value,
            issueType: document.getElementById('wdIssueType').value,
            title: document.getElementById('wdTitle').value,
            description: document.getElementById('wdDesc').value,
            methodUsed: 'method_e_field_verified',
            latitude: Number(document.getElementById('wdLat').value),
            longitude: Number(document.getElementById('wdLng').value),
            observations: { damage_severity: 'moderate', safety_risk: 'moderate' },
          }),
        });
        msg.className = 'notice-banner';
        msg.textContent = `Logged ${created.incidentCode} for Ward Officer review.`;
        msg.classList.remove('hidden');
      } catch (err) {
        msg.className = 'notice-banner notice-danger';
        msg.textContent = err.message;
        msg.classList.remove('hidden');
      }
    };

    document.getElementById('workerNewAssetForm').onsubmit = async (e) => {
      e.preventDefault();
      const msg = document.getElementById('naMsg');
      try {
        const res = await apiFetch('/api/assets', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('naName').value,
            category: document.getElementById('naCat').value,
            zoneName: document.getElementById('naZone').value,
            latitude: Number(document.getElementById('naLat').value),
            longitude: Number(document.getElementById('naLng').value),
            previousCondition: document.getElementById('naCond').value,
            essentialServiceDependency: document.getElementById('naEss').value,
            dataSource: 'field_worker_discovery',
          }),
        });
        msg.className = 'notice-banner';
        msg.textContent = `Asset ${res.assetCode} registered (Pending Officer Verification).`;
        msg.classList.remove('hidden');
      } catch (err) {
        msg.className = 'notice-banner notice-danger';
        msg.textContent = err.message;
        msg.classList.remove('hidden');
      }
    };
  } else if (workerSection === 'offline') {
    const drafts = await listOfflineDrafts('inspection');
    host.innerHTML = `
      <section class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <h2 style="margin:0;font-size:16px;">Offline Inspection Drafts (${drafts.length})</h2>
          <button class="btn btn-sm btn-primary" id="btnSyncInspDrafts">${escapeHtml(t('sync_now'))}</button>
        </div>
        <div id="workerDraftsList" style="display:flex;flex-direction:column;gap:8px;">
          ${
            drafts.length === 0
              ? '<div style="color:var(--text-muted);">No pending offline inspection drafts.</div>'
              : drafts
                  .map(
                    (d) => `
                  <div class="card" style="background:var(--bg-navy);display:flex;justify-content:space-between;align-items:center;">
                    <div>
                      <strong>${escapeHtml(d.assetCode)}</strong> — Condition: ${escapeHtml(d.conditionRating)}
                      <div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(d.notes)} • Saved ${escapeHtml(d.savedAt)}</div>
                    </div>
                    <span class="badge badge-warn">Pending Sync</span>
                  </div>`
                  )
                  .join('')
          }
        </div>
      </section>
    `;
    document.getElementById('btnSyncInspDrafts').onclick = async () => {
      for (const d of drafts) {
        try {
          await apiFetch(`/api/worker/inspections/${d.assetId}/record`, {
            method: 'POST',
            body: JSON.stringify({
              conditionRating: d.conditionRating,
              defectsFound: d.defectsFound,
              notes: `${d.notes} [Synced from offline draft ${d.clientDraftId}]`,
            }),
          });
          await deleteOfflineDraft(d.clientDraftId);
        } catch (_e) {}
      }
      await renderWorkerSection(ward);
    };
  }
}
