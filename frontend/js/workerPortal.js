import { apiFetch, escapeHtml, priorityBadge, openModal, closeModal } from './api.js';
import { attachWardVisualization, renderGoogleMapsButtons } from './mapProvider.js';
import { updateMapStatusBadge } from './app.js';

let workerSection = 'assigned';
let workerMap = null;

export async function mountWorkerPortal(mountEl, user, ward) {
  mountEl.innerHTML = `
    <div class="command-layout no-right-drawer" id="commandLayout">
      <nav class="left-nav" id="leftNav">
        <button class="nav-item active" data-wnav="assigned">
          <span class="nav-dot">●</span>
          <span class="nav-label">My Assigned Tasks</span>
        </button>
        <button class="nav-item" data-wnav="inspections">
          <span class="nav-dot">●</span>
          <span class="nav-label">Pending Inspections</span>
        </button>
        <button class="nav-item" data-wnav="completed">
          <span class="nav-dot">●</span>
          <span class="nav-label">Completed Work</span>
        </button>
        <button class="nav-item" data-wnav="report_new">
          <span class="nav-dot">+</span>
          <span class="nav-label">Report New Problem</span>
        </button>
        <a class="nav-item" href="/index.html" style="margin-top:auto;">
          <span class="nav-dot">←</span>
          <span class="nav-label">Home</span>
        </a>
      </nav>

      <section class="center-stage" id="workerStage" style="max-width:1100px;width:100%;margin:0 auto;">
        <div class="notice-banner">
          <strong>Field Worker Portal (${escapeHtml(user.fullName)})</strong> — View assigned repairs and inspections, get directions, and upload repair photos for <strong>Officer Verification</strong>.
        </div>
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

  if (workerMap) {
    try { workerMap.remove(); } catch (_e) {}
    workerMap = null;
  }

  if (workerSection === 'report_new') {
    host.innerHTML = `
      <section class="card" style="max-width:640px;">
        <h2 style="margin:0 0 8px;font-size:17px;">Report Newly Discovered Infrastructure Problem</h2>
        <p style="font-size:12.5px;color:var(--text-muted);margin:0 0 12px;">
          Use this when you spot damage during field patrol without waiting for a citizen complaint.
        </p>
        <form id="workerDiscoveryForm">
          <div class="grid-2">
            <div class="field-group">
              <label>Category</label>
              <select class="select" id="wdCategory">
                <option value="roads">Roads</option>
                <option value="drainage">Drainage</option>
                <option value="water_networks">Water Supply</option>
                <option value="streetlights">Streetlights</option>
                <option value="public_buildings">Public Buildings</option>
              </select>
            </div>
            <div class="field-group">
              <label>Problem Title</label>
              <input class="input" id="wdTitle" required placeholder="e.g. Damaged culvert wall" />
            </div>
          </div>
          <div class="field-group">
            <label>Field Observation Notes</label>
            <textarea class="textarea" id="wdDesc" rows="3" required placeholder="Describe what you observed and any public safety risk..."></textarea>
          </div>
          <div class="grid-2">
            <div class="field-group"><label>Latitude</label><input class="input" id="wdLat" type="number" step="0.000001" value="${ward.center.lat}" /></div>
            <div class="field-group"><label>Longitude</label><input class="input" id="wdLng" type="number" step="0.000001" value="${ward.center.lng}" /></div>
          </div>
          <div id="wdMsg" class="notice-banner hidden" style="margin-bottom:10px;"></div>
          <button class="btn btn-primary" type="submit">Submit Field Discovery</button>
        </form>
      </section>
    `;
    document.getElementById('workerDiscoveryForm').onsubmit = async (e) => {
      e.preventDefault();
      const msg = document.getElementById('wdMsg');
      try {
        const created = await apiFetch('/api/incidents', {
          method: 'POST',
          body: JSON.stringify({
            category: document.getElementById('wdCategory').value,
            issueType: 'field_discovered_defect',
            title: document.getElementById('wdTitle').value,
            description: document.getElementById('wdDesc').value,
            methodUsed: 'method_e_field_verified',
            latitude: Number(document.getElementById('wdLat').value),
            longitude: Number(document.getElementById('wdLng').value),
            observations: { damage_severity: 'moderate', safety_risk: 'moderate' },
          }),
        });
        msg.className = 'notice-banner';
        msg.textContent = `Logged ${created.incidentCode} for Municipal Officer review.`;
        msg.classList.remove('hidden');
      } catch (err) {
        msg.className = 'notice-banner notice-danger';
        msg.textContent = err.message;
        msg.classList.remove('hidden');
      }
    };
    return;
  }

  const data = await apiFetch('/api/worker/tasks');
  const allTasks = data.tasks || [];

  let filtered = [];
  if (workerSection === 'assigned') {
    filtered = allTasks.filter((t) => t.task_type !== 'proactive_inspection' && !['verified', 'submitted_for_verification'].includes(t.status));
  } else if (workerSection === 'inspections') {
    filtered = allTasks.filter((t) => t.task_type === 'proactive_inspection' && t.status !== 'verified');
  } else {
    filtered = allTasks.filter((t) => ['verified', 'submitted_for_verification'].includes(t.status));
  }

  const sectionTitle =
    workerSection === 'assigned'
      ? 'My Assigned Tasks'
      : workerSection === 'inspections'
        ? 'Pending Inspections'
        : 'Completed Work';

  host.innerHTML = `
    <div class="grid-2" style="align-items:start;">
      <section class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <h2 style="margin:0;font-size:17px;">${sectionTitle} (${filtered.length})</h2>
          <button class="btn btn-sm" id="btnRefreshTasks">Refresh</button>
        </div>
        <div id="workerTasksList" style="display:flex;flex-direction:column;gap:10px;">
          ${
            filtered.length === 0
              ? '<div style="color:var(--text-muted);">No items in this section.</div>'
              : filtered
                  .map((t) => {
                    const lat = t.latitude || t.asset_lat;
                    const lng = t.longitude || t.asset_lng;
                    const isSubmitted = t.status === 'submitted_for_verification';
                    const isVerified = t.status === 'verified';
                    return `
                      <div class="card" style="background:var(--bg-navy);padding:12px;">
                        <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;">
                          <strong>${escapeHtml(t.incident_title || t.asset_name || t.incident_code)}</strong>
                          ${priorityBadge(t.final_priority || (t.task_type === 'proactive_inspection' ? 'Inspection' : 'Medium'))}
                        </div>
                        <div style="font-size:12px;color:var(--text-muted);margin:4px 0;">
                          ID: <span style="font-family:var(--font-mono);">${escapeHtml(t.incident_code || t.asset_code)}</span> |
                          Status: <strong>${escapeHtml(isSubmitted ? 'Awaiting Officer Verification' : isVerified ? 'Verified & Closed' : t.status)}</strong>
                        </div>
                        <div style="font-size:12px;margin:4px 0;">
                          <strong>Location:</strong> ${escapeHtml(t.nearby_address || t.landmark || 'Ward 42 Demo Site')}
                        </div>
                        <div style="font-size:12px;margin:6px 0;">
                          <strong>Instructions:</strong> ${escapeHtml(t.inspection_instructions)}
                        </div>
                        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                          ${renderGoogleMapsButtons(lat, lng, false)}
                          ${
                            t.incident_id && !isSubmitted && !isVerified
                              ? `<button class="btn btn-sm btn-primary" data-submit-repair="${t.id}" data-lat="${lat || ward.center.lat}" data-lng="${lng || ward.center.lng}">Update Status / Upload Repair</button>`
                              : t.asset_id && !isVerified && t.task_type === 'proactive_inspection'
                                ? `<button class="btn btn-sm btn-primary" data-record-insp="${t.asset_id}" data-asset-code="${escapeHtml(t.asset_code)}" data-asset-name="${escapeHtml(t.asset_name)}">Record Inspection Findings</button>`
                                : ''
                          }
                        </div>
                      </div>
                    `;
                  })
                  .join('')
          }
        </div>
      </section>

      <section class="card">
        <h2 style="margin:0 0 6px;font-size:16px;">Task Locations (Demonstration Ward View)</h2>
        <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:8px;">
          No-key local demonstration view. Click <strong>Get Directions</strong> on any task for Google Maps turn-by-turn navigation.
        </div>
        <div id="workerMap" style="height:280px;border-radius:8px;border:1px solid var(--border-subtle);"></div>
      </section>
    </div>
  `;

  try {
    workerMap = L.map('workerMap').setView([ward.center.lat, ward.center.lng], 14);
    await attachWardVisualization(workerMap, ward, { onStatusChange: updateMapStatusBadge });
    for (const t of filtered) {
      const lat = t.latitude || t.asset_lat;
      const lng = t.longitude || t.asset_lng;
      if (lat && lng) {
        L.circleMarker([Number(lat), Number(lng)], {
          radius: 8,
          color: '#ffffff',
          weight: 1.5,
          fillColor: t.task_type === 'proactive_inspection' ? '#a855f7' : '#06b6d4',
          fillOpacity: 0.9,
        })
          .bindTooltip(`${t.incident_code || t.asset_code}: ${t.incident_title || t.asset_name}`)
          .addTo(workerMap);
      }
    }
  } catch (_err) {}

  document.getElementById('btnRefreshTasks').onclick = () => renderWorkerSection(ward);

  host.querySelectorAll('[data-submit-repair]').forEach((btn) => {
    btn.onclick = () => {
      const assignId = btn.getAttribute('data-submit-repair');
      openModal(`
        <h3 style="margin-top:0;">Submit Completed Work for Officer Verification</h3>
        <div class="notice-banner" style="margin-bottom:10px;">
          Workers cannot mark an incident officially resolved. Your officer will verify the before/after photos and close it.
        </div>
        <div class="field-group"><label>What did you observe on site?</label><textarea class="textarea" id="repCond" required></textarea></div>
        <div class="field-group"><label>What repair work did you complete?</label><textarea class="textarea" id="repSum" required></textarea></div>
        <div class="grid-2">
          <div class="field-group"><label>Before Photo (optional)</label><input class="input" id="repBefore" type="file" accept="image/*" /></div>
          <div class="field-group"><label>After Photo (optional)</label><input class="input" id="repAfter" type="file" accept="image/*" /></div>
        </div>
        <details style="font-size:12px;margin-bottom:10px;">
          <summary style="cursor:pointer;color:var(--accent-cyan);">Update Site Coordinates (Optional)</summary>
          <div class="grid-2" style="margin-top:6px;">
            <div class="field-group"><label>Verified Lat</label><input class="input" id="repLat" type="number" step="0.000001" value="${btn.getAttribute('data-lat')}"/></div>
            <div class="field-group"><label>Verified Lng</label><input class="input" id="repLng" type="number" step="0.000001" value="${btn.getAttribute('data-lng')}"/></div>
          </div>
        </details>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="btn btn-sm" id="repCancel">Cancel</button>
          <button class="btn btn-sm btn-primary" id="repSave">Submit for Officer Approval</button>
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
        await renderWorkerSection(ward);
      };
    };
  });

  host.querySelectorAll('[data-record-insp]').forEach((btn) => {
    btn.onclick = () => {
      const assetId = Number(btn.getAttribute('data-record-insp'));
      openModal(`
        <h3 style="margin-top:0;">Record Inspection — ${escapeHtml(btn.getAttribute('data-asset-code'))}</h3>
        <p style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(btn.getAttribute('data-asset-name'))}</p>
        <div class="field-group">
          <label>Observed Condition</label>
          <select class="select" id="inspCond">
            <option value="good">Good</option>
            <option value="fair">Fair</option>
            <option value="poor">Poor</option>
            <option value="critical">Urgent Attention Needed</option>
          </select>
        </div>
        <div class="field-group"><label><input type="checkbox" id="inspDefects" /> New defect found during inspection</label></div>
        <div class="field-group"><label>Inspection Notes</label><textarea class="textarea" id="inspNotes" rows="3" placeholder="Record concrete observations..."></textarea></div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="btn btn-sm" id="inspCancel">Cancel</button>
          <button class="btn btn-sm btn-primary" id="inspSave">Save Inspection</button>
        </div>
      `);
      document.getElementById('inspCancel').onclick = closeModal;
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
        await renderWorkerSection(ward);
      };
    };
  });
}
