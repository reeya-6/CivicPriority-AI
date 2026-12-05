import { apiFetch, escapeHtml, priorityBadge, priorityColorHex, openModal, closeModal } from './api.js';
import { createWardMap, renderGoogleMapsButtons } from './mapProvider.js';
import { updateMapStatusBadge } from './app.js';

let workerSection = 'assigned';
let workerMap = null;

function buildTaskTimelineHtml(taskStatus) {
  const isSubmitted = taskStatus === 'submitted_for_verification';
  const isVerified = taskStatus === 'verified';
  const steps = [
    { label: 'Assigned', done: true, current: false },
    { label: 'Field Repair', done: isSubmitted || isVerified, current: !isSubmitted && !isVerified },
    { label: 'Officer Verified', done: isVerified, current: isSubmitted },
  ];
  return `
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0;">
      ${steps
        .map(
          (s, idx) => `
          <span class="badge ${s.done ? 'badge-low' : s.current ? 'badge-info' : 'badge-resolved'}">
            ${s.done ? '✓' : s.current ? '●' : '○'} ${escapeHtml(s.label)}
          </span>
          ${idx < steps.length - 1 ? '<span style="color:var(--text-muted);font-size:12px;">&rarr;</span>' : ''}`
        )
        .join('')}
    </div>
  `;
}

export async function mountWorkerPortal(mountEl, user, ward) {
  mountEl.innerHTML = `
    <div class="command-layout no-right-drawer" id="commandLayout">
      <nav class="left-nav" id="leftNav" aria-label="Field worker navigation">
        <div class="nav-section-title">Field Operations</div>
        <button class="nav-item ${workerSection === 'assigned' ? 'active' : ''}" data-wnav="assigned" data-tooltip="Assigned Tasks">
          <i data-lucide="Wrench" style="width:17px;height:17px;flex-shrink:0;"></i>
          <span class="nav-label">Assigned Tasks</span>
        </button>
        <button class="nav-item ${workerSection === 'inspections' ? 'active' : ''}" data-wnav="inspections" data-tooltip="Inspections">
          <i data-lucide="ClipboardCheck" style="width:17px;height:17px;flex-shrink:0;"></i>
          <span class="nav-label">Inspections</span>
        </button>
        <button class="nav-item ${workerSection === 'completed' ? 'active' : ''}" data-wnav="completed" data-tooltip="Completed Work">
          <i data-lucide="CheckCircle2" style="width:17px;height:17px;flex-shrink:0;"></i>
          <span class="nav-label">Completed Work</span>
        </button>
        <button class="nav-item ${workerSection === 'report_new' ? 'active' : ''}" data-wnav="report_new" data-tooltip="Report New Problem">
          <i data-lucide="PlusCircle" style="width:17px;height:17px;flex-shrink:0;"></i>
          <span class="nav-label">Report New Problem</span>
        </button>
        <div style="margin-top:auto;">
          <div class="nav-divider"></div>
          <a class="nav-item" href="/index.html" data-tooltip="Home">
            <i data-lucide="Home" style="width:17px;height:17px;flex-shrink:0;"></i>
            <span class="nav-label">Home</span>
          </a>
        </div>
      </nav>

      <section class="center-stage" id="workerStage">
        <div class="worker-shell">
          <div class="notice-banner">
            <strong>Field Worker Portal (${escapeHtml(user.fullName)})</strong> — Open directions, record site inspections, and upload repair photos for <strong>Officer Verification</strong>.
          </div>

          <!-- Mobile-Friendly Tab Bar (>=44px tap targets) -->
          <div class="worker-tabs" role="tablist" aria-label="Task categories">
            <button class="worker-tab ${workerSection === 'assigned' ? 'active' : ''}" data-wnav-tab="assigned">Assigned Tasks</button>
            <button class="worker-tab ${workerSection === 'inspections' ? 'active' : ''}" data-wnav-tab="inspections">Inspections</button>
            <button class="worker-tab ${workerSection === 'completed' ? 'active' : ''}" data-wnav-tab="completed">Completed Work</button>
            <button class="worker-tab ${workerSection === 'report_new' ? 'active' : ''}" data-wnav-tab="report_new">+ Report New Problem</button>
          </div>

          <div id="workerViewHost">
            <div class="card">
              <div class="skeleton-line" style="width:42%;margin-bottom:10px;"></div>
              <div class="skeleton-line" style="width:85%;"></div>
            </div>
          </div>
        </div>
      </section>
    </div>
  `;

  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }

  function switchWorkerTab(next) {
    workerSection = next;
    mountEl.querySelectorAll('[data-wnav]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-wnav') === workerSection));
    mountEl.querySelectorAll('[data-wnav-tab]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-wnav-tab') === workerSection));
    if (window.innerWidth <= 960) {
      document.getElementById('commandLayout')?.classList.remove('mobile-nav-open');
    }
    renderWorkerSection(ward);
  }

  mountEl.querySelectorAll('[data-wnav]').forEach((btn) => {
    btn.addEventListener('click', () => switchWorkerTab(btn.getAttribute('data-wnav')));
  });
  mountEl.querySelectorAll('[data-wnav-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchWorkerTab(btn.getAttribute('data-wnav-tab')));
  });

  await renderWorkerSection(ward);
}

async function renderWorkerSection(ward) {
  const host = document.getElementById('workerViewHost');
  if (!host) return;

  if (workerMap) {
    try { workerMap.destroy(); } catch (_e) {}
    workerMap = null;
  }

  if (workerSection === 'report_new') {
    host.innerHTML = `
      <section class="card" style="max-width:680px;">
        <h2 style="margin:0 0 6px;font-size:18px;">Report Newly Discovered Infrastructure Problem</h2>
        <p style="font-size:13px;color:var(--text-secondary);margin:0 0 14px;">
          Use this when you spot damage during field patrol without waiting for a citizen complaint.
        </p>
        <form id="workerDiscoveryForm">
          <div class="grid-2">
            <div class="field-group">
              <label for="wdCategory">Category</label>
              <select class="select" id="wdCategory">
                <option value="roads">Roads</option>
                <option value="drainage">Drainage</option>
                <option value="water_networks">Water Supply</option>
                <option value="streetlights">Streetlights</option>
                <option value="public_buildings">Public Buildings</option>
              </select>
            </div>
            <div class="field-group">
              <label for="wdTitle">Problem Title</label>
              <input class="input" id="wdTitle" required placeholder="e.g. Damaged culvert wall" />
            </div>
          </div>
          <div class="field-group">
            <label for="wdDesc">Field Observation Notes</label>
            <textarea class="textarea" id="wdDesc" rows="3" required placeholder="Describe what you observed and any public safety risk..."></textarea>
          </div>
          <div class="grid-2">
            <div class="field-group"><label for="wdLat">Latitude</label><input class="input" id="wdLat" type="number" step="0.000001" value="${ward.center.lat}" /></div>
            <div class="field-group"><label for="wdLng">Longitude</label><input class="input" id="wdLng" type="number" step="0.000001" value="${ward.center.lng}" /></div>
          </div>
          <div id="wdMsg" class="notice-banner hidden" style="margin-bottom:10px;"></div>
          <button class="btn btn-primary btn-lg" type="submit">Submit Field Discovery</button>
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
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <h2 style="margin:0;font-size:18px;">${sectionTitle} (${filtered.length})</h2>
          <button class="btn btn-sm" id="btnRefreshTasks">Refresh</button>
        </div>
        <div id="workerTasksList" style="display:flex;flex-direction:column;gap:12px;">
          ${
            filtered.length === 0
              ? '<div class="notice-banner">No items currently assigned in this tab.</div>'
              : filtered
                  .map((t) => {
                    const lat = t.latitude || t.asset_lat;
                    const lng = t.longitude || t.asset_lng;
                    const isSubmitted = t.status === 'submitted_for_verification';
                    const isVerified = t.status === 'verified';
                    const accentCol = t.task_type === 'proactive_inspection' ? '#7C3AED' : priorityColorHex(t.final_priority || 'Medium', t.status);
                    return `
                      <div class="card worker-task-card" style="border-left-color:${accentCol};">
                        <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;">
                          <div>
                            <div style="font-family:var(--font-mono);font-size:11.5px;color:var(--accent-hover);font-weight:700;">${escapeHtml(t.incident_code || t.asset_code)}</div>
                            <strong style="font-size:15.5px;">${escapeHtml(t.incident_title || t.asset_name || t.incident_code)}</strong>
                          </div>
                          ${priorityBadge(t.final_priority || (t.task_type === 'proactive_inspection' ? 'Inspection' : 'Medium'))}
                        </div>

                        ${buildTaskTimelineHtml(t.status)}

                        <div style="font-size:13px;color:var(--text-secondary);margin:4px 0;">
                          <strong>Location:</strong> ${escapeHtml(t.nearby_address || t.landmark || 'Ward 42 Demo Site')}
                        </div>
                        <div style="font-size:13px;color:var(--text-primary);margin:4px 0 10px;">
                          <strong>Instructions:</strong> ${escapeHtml(t.inspection_instructions)}
                        </div>

                        <div class="worker-action-row" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                          ${renderGoogleMapsButtons(lat, lng, false)}
                          ${
                            t.incident_id && !isSubmitted && !isVerified
                              ? `<button class="btn btn-primary" data-submit-repair="${t.id}" data-lat="${lat || ward.center.lat}" data-lng="${lng || ward.center.lng}">Update Status / Upload Repair</button>`
                              : t.asset_id && !isVerified && t.task_type === 'proactive_inspection'
                                ? `<button class="btn btn-primary" data-record-insp="${t.asset_id}" data-asset-code="${escapeHtml(t.asset_code)}" data-asset-name="${escapeHtml(t.asset_name)}">Record Inspection Findings</button>`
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
        <h2 style="margin:0 0 6px;font-size:17px;">Task Locations</h2>
        <div id="workerMapSubtitle" style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">
          Loading map view... Tap <strong>Get Directions</strong> on any task card for Google Maps turn-by-turn navigation.
        </div>
        <div id="workerMap" style="height:310px;border-radius:10px;border:1px solid var(--border);"></div>
      </section>
    </div>
  `;

  try {
    workerMap = await createWardMap('workerMap', ward, {
      zoom: 14,
      onStatusChange: (info) => {
        updateMapStatusBadge(info);
        const sub = document.getElementById('workerMapSubtitle');
        if (sub && info?.message) sub.innerHTML = `${escapeHtml(info.message)} Tap <strong>Get Directions</strong> on any task card for turn-by-turn navigation.`;
      },
      onFallbackReloadNeeded: () => renderWorkerSection(ward),
    });
    if (workerMap) {
      for (const t of filtered) {
        const lat = t.latitude || t.asset_lat;
        const lng = t.longitude || t.asset_lng;
        if (lat && lng) {
          workerMap.addCirclePin({
            lat: Number(lat),
            lng: Number(lng),
            radius: 8,
            color: '#FFFFFF',
            fillColor: t.task_type === 'proactive_inspection' ? '#7C3AED' : priorityColorHex(t.final_priority || 'Medium', t.status),
            fillOpacity: 0.92,
            tooltip: `${escapeHtml(t.incident_code || t.asset_code)}: ${escapeHtml(t.incident_title || t.asset_name)}`,
          });
        }
      }
    }
  } catch (_err) {}

  document.getElementById('btnRefreshTasks').onclick = () => renderWorkerSection(ward);

  host.querySelectorAll('[data-submit-repair]').forEach((btn) => {
    btn.onclick = () => {
      const assignId = btn.getAttribute('data-submit-repair');
      openModal(`
        <h3 style="margin-top:0;">Submit Completed Work for Officer Verification</h3>
        <div class="notice-banner" style="margin-bottom:12px;">
          Workers cannot mark an incident officially resolved. Your municipal officer will verify the before/after photos and close it.
        </div>
        <div class="field-group"><label for="repCond">What did you observe on site?</label><textarea class="textarea" id="repCond" required></textarea></div>
        <div class="field-group"><label for="repSum">What repair work did you complete?</label><textarea class="textarea" id="repSum" required></textarea></div>
        <div class="grid-2">
          <div class="field-group"><label for="repBefore">Before Photo (optional)</label><input class="input" id="repBefore" type="file" accept="image/*" /></div>
          <div class="field-group"><label for="repAfter">After Photo (optional)</label><input class="input" id="repAfter" type="file" accept="image/*" /></div>
        </div>
        <details style="font-size:12px;margin-bottom:12px;">
          <summary style="cursor:pointer;color:var(--accent-hover);font-weight:600;">Update Site Coordinates (Optional)</summary>
          <div class="grid-2" style="margin-top:6px;">
            <div class="field-group"><label>Verified Lat</label><input class="input" id="repLat" type="number" step="0.000001" value="${btn.getAttribute('data-lat')}"/></div>
            <div class="field-group"><label>Verified Lng</label><input class="input" id="repLng" type="number" step="0.000001" value="${btn.getAttribute('data-lng')}"/></div>
          </div>
        </details>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="btn" id="repCancel">Cancel</button>
          <button class="btn btn-primary" id="repSave">Submit for Officer Approval</button>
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
          <label for="inspCond">Observed Condition</label>
          <select class="select" id="inspCond">
            <option value="good">Good</option>
            <option value="fair">Fair</option>
            <option value="poor">Poor</option>
            <option value="critical">Urgent Attention Needed</option>
          </select>
        </div>
        <div class="field-group"><label><input type="checkbox" id="inspDefects" /> New defect found during inspection</label></div>
        <div class="field-group"><label for="inspNotes">Inspection Notes</label><textarea class="textarea" id="inspNotes" rows="3" placeholder="Record concrete observations..."></textarea></div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="btn" id="inspCancel">Cancel</button>
          <button class="btn btn-primary" id="inspSave">Save Inspection</button>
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
