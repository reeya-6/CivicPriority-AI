import {
  apiFetch,
  escapeHtml,
  priorityBadge,
  priorityColorHex,
  formatDate,
  openModal,
  closeModal,
} from './api.js';
import { attachWardVisualization, renderGoogleMapsButtons } from './mapProvider.js';
import { updateMapStatusBadge } from './app.js';

let activeSection = 'dashboard';
let selectedIncidentId = null;
let mainMap = null;
let shapChartInstance = null;
let cachedData = {
  ward: null,
  queue: null,
  mapData: null,
  silent: null,
  crews: null,
};

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'complaints', label: 'Complaints' },
  { id: 'map', label: 'Incident Map' },
  { id: 'preventive', label: 'Preventive Inspections' },
  { id: 'workers', label: 'Workers' },
  { id: 'reports', label: 'Reports & AI Performance' },
];

function parseJsonSafe(v, fb) {
  if (!v) return fb;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (_e) { return fb; }
}

/**
 * Generates plain-English reasons strictly from real stored observations,
 * triggered safety rules, and SHAP top features (never invented).
 */
function buildPlainEnglishReasons(inc, safetyRules, shapObj, reliability) {
  const reasons = [];
  const obs = parseJsonSafe(inc.observations_json, {});

  for (const r of safetyRules || []) {
    reasons.push(`${r.title}: ${r.effect}`);
  }

  if (obs.safety_risk === 'critical' || obs.safety_risk === 'high') {
    reasons.push(`Observed safety risk is marked ${obs.safety_risk}.`);
  }
  if (obs.essential_service_dependency === 'critical' || obs.essential_service_dependency === 'high') {
    reasons.push(`Affects an essential public service (${obs.essential_service_dependency} dependency).`);
  }
  if (obs.accessibility_obstruction === 'severe' || obs.accessibility_obstruction === 'moderate') {
    const alt = obs.alternative_accessible_entrance || obs.usable_alternative_access || 'unknown';
    reasons.push(`Blocks safe pedestrian/wheelchair access (alternative step-free access: ${alt}).`);
  }
  if (obs.pedestrian_exposure === 'high') {
    reasons.push('Many pedestrians and commuters use this area.');
  }
  if (Number(inc.days_unresolved) >= 7) {
    reasons.push(`The problem has remained unresolved for ${inc.days_unresolved} days.`);
  }

  if (reasons.length === 0 && shapObj && Array.isArray(shapObj.contributions)) {
    const pos = shapObj.contributions
      .filter(
        (c) =>
          c.shap_contribution > 0.01 &&
          !['none', 'no', '0', 'low', 'functional'].includes(String(c.observed_value || '').toLowerCase())
      )
      .slice(0, 3);
    for (const c of pos) {
      reasons.push(`${c.label} is "${c.observed_value}", which contributed to this priority level.`);
    }
  }

  if (reliability && reliability.requiresPhysicalInspection) {
    reasons.push('Insufficient information — physical inspection required to confirm full details.');
  }

  if (reasons.length === 0) {
    reasons.push('Priority assessed from standard recorded condition and usage observations.');
  }
  return reasons;
}

export async function mountOfficerCommandCenter(mountEl, user, ward, refreshGlobalKpis) {
  cachedData.ward = ward;

  mountEl.innerHTML = `
    <div class="command-layout" id="commandLayout">
      <nav class="left-nav" id="leftNav">
        ${NAV_ITEMS.map(
          (n) => `
          <button class="nav-item ${n.id === activeSection ? 'active' : ''}" data-nav="${n.id}">
            <span class="nav-dot">●</span>
            <span class="nav-label">${escapeHtml(n.label)}</span>
          </button>`
        ).join('')}
        <a class="nav-item" href="/index.html" style="margin-top:auto;">
          <span class="nav-dot">←</span>
          <span class="nav-label">Home</span>
        </a>
      </nav>

      <section class="center-stage" id="officerCenterStage">
        Loading Municipal Officer Dashboard...
      </section>

      <aside class="right-drawer" id="officerRightDrawer">
        <div class="card" id="inspectorPanel" style="background:var(--bg-panel);">
          <div style="color:var(--text-muted);font-size:13px;">
            Select any complaint or map marker to view its plain-English priority explanation, location links, and worker assignment button.
          </div>
        </div>
      </aside>
    </div>
  `;

  mountEl.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeSection = btn.getAttribute('data-nav');
      mountEl.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('active', b === btn));
      if (window.innerWidth <= 960) {
        document.getElementById('commandLayout')?.classList.remove('mobile-nav-open');
      }
      renderActiveSection(refreshGlobalKpis);
    });
  });

  await refreshAllData(refreshGlobalKpis);
  await renderActiveSection(refreshGlobalKpis);
}

async function refreshAllData(refreshGlobalKpis) {
  const [queue, mapData, silent, crews] = await Promise.all([
    apiFetch('/api/priority/queue'),
    apiFetch('/api/spatial/map-layers'),
    apiFetch('/api/proactive/silent-zones'),
    apiFetch('/api/crews'),
  ]);
  cachedData.queue = queue;
  cachedData.mapData = mapData;
  cachedData.silent = silent;
  cachedData.crews = crews;
  if (refreshGlobalKpis) await refreshGlobalKpis();

  if (!selectedIncidentId) {
    const first = (queue.emergencyReview && queue.emergencyReview[0]) || (queue.incidentRepair && queue.incidentRepair[0]);
    if (first) await inspectIncident(first.id);
  }
}

export async function inspectIncident(incidentId) {
  selectedIncidentId = incidentId;
  const panel = document.getElementById('inspectorPanel');
  if (!panel) return;
  panel.innerHTML = '<div style="color:var(--text-muted);">Loading details...</div>';

  const data = await apiFetch(`/api/incidents/${incidentId}`);
  const inc = data.incident;
  const safetyRules = parseJsonSafe(inc.safety_rules_triggered_json, []);
  const shapObj = parseJsonSafe(inc.shap_values_json, null);
  const trace = parseJsonSafe(inc.decision_trace_json, []);
  const reasons = buildPlainEnglishReasons(inc, safetyRules, shapObj, data.reliability);

  const displayPriority =
    data.reliability && data.reliability.reliabilityCategory === 'Insufficient information' && !safetyRules.length
      ? 'Insufficient Information'
      : inc.final_priority || 'Medium';

  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;margin-bottom:8px;">
      <div>
        <div style="font-family:var(--font-mono);font-size:12px;color:var(--accent-cyan);">${escapeHtml(inc.incident_code)}</div>
        <h3 style="margin:2px 0 4px;font-size:16px;">${escapeHtml(inc.title)}</h3>
      </div>
      ${priorityBadge(displayPriority)}
    </div>

    <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px;">
      <strong>Location:</strong> ${escapeHtml(inc.landmark || inc.nearby_address || 'Ward 42 Demo')}<br/>
      <strong>Verification Status:</strong> ${escapeHtml(inc.evidence_status)} (${escapeHtml(inc.location_status)})<br/>
      <strong>Decision Method:</strong> ${inc.is_fallback_mode ? 'Documented Priority Rules (Fallback)' : 'Random Forest + Safety Rules'}
    </div>

    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
      ${renderGoogleMapsButtons(inc.latitude, inc.longitude, inc.location_status === 'approximate_location')}
    </div>

    <div class="card" style="background:var(--bg-navy);padding:12px;margin-bottom:10px;">
      <strong style="font-size:13px;color:var(--accent-cyan);">Why is this ${escapeHtml(displayPriority)} priority?</strong>
      <ul style="margin:6px 0 8px 18px;padding:0;font-size:12.5px;color:var(--text-secondary);">
        ${reasons.map((r) => `<li style="margin-bottom:4px;">${escapeHtml(r)}</li>`).join('')}
      </ul>
      <div style="font-size:12.5px;">
        <strong>Recommended Action:</strong> ${escapeHtml(inc.recommended_action || 'Inspect and repair.')}
      </div>
    </div>

    ${
      data.evidence && data.evidence.length > 0
        ? `<div style="margin-bottom:10px;">
            <strong style="font-size:12px;">Uploaded Photos (${data.evidence.length})</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
              ${data.evidence.map((ev) => `<img src="${escapeHtml(ev.public_safe_path)}" alt="Photo" style="width:72px;height:54px;object-fit:cover;border-radius:4px;border:1px solid var(--border-subtle);" />`).join('')}
            </div>
          </div>`
        : ''
    }

    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
      <button class="btn btn-primary" style="flex:1;" id="btnAssignThisIncident">Assign Worker</button>
    </div>

    <details style="font-size:12px;">
      <summary style="cursor:pointer;color:var(--text-muted);">Advanced & Technical AI Details</summary>
      <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px;">
        <div style="font-size:11.5px;color:var(--text-secondary);">
          Citizen Reports Linked: ${inc.report_count} (complaint count alone does not override safety risk) | Days Unresolved: ${inc.days_unresolved ?? 0}
        </div>
        ${
          shapObj && shapObj.contributions
            ? '<canvas id="shapInspectorCanvas" height="150"></canvas>'
            : '<div style="font-size:11.5px;color:var(--text-muted);">SHAP explanation available when ML service is active.</div>'
        }
        <button class="btn btn-sm" id="btnOverrideThisIncident">Override Priority (Requires Reason)</button>
        <ol style="margin:4px 0 0 16px;padding:0;font-size:11px;color:var(--text-muted);">
          ${trace.map((t) => `<li><strong>${escapeHtml(t.name)}:</strong> ${escapeHtml(t.summary)}</li>`).join('')}
        </ol>
      </div>
    </details>
  `;

  if (shapObj && shapObj.contributions) {
    const top = shapObj.contributions.slice(0, 5);
    const ctx = document.getElementById('shapInspectorCanvas').getContext('2d');
    if (shapChartInstance) shapChartInstance.destroy();
    shapChartInstance = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: top.map((c) => `${c.label}`),
        datasets: [{ label: 'SHAP Impact', data: top.map((c) => c.shap_contribution), backgroundColor: top.map((c) => (c.shap_contribution >= 0 ? '#ef4444' : '#14b8a6')) }],
      },
      options: { indexAxis: 'y', plugins: { legend: { display: false } } },
    });
  }

  document.getElementById('btnAssignThisIncident').onclick = () => openAssignModal(inc);
  document.getElementById('btnOverrideThisIncident').onclick = () => openOverrideModal(inc);
}

function openAssignModal(inc) {
  const crews = cachedData.crews ? cachedData.crews.crews : [];
  const workers = cachedData.crews ? cachedData.crews.workers : [];
  openModal(`
    <h3 style="margin-top:0;">Assign Worker — ${escapeHtml(inc.incident_code)}</h3>
    <div class="field-group">
      <label>Maintenance Crew</label>
      <select class="select" id="asCrewId">
        ${crews.map((c) => `<option value="${c.id}">${escapeHtml(c.crew_code)} — ${escapeHtml(c.name)} (${escapeHtml(c.status)})</option>`).join('')}
      </select>
    </div>
    <div class="field-group">
      <label>Field Worker</label>
      <select class="select" id="asWorkerId">
        ${workers.map((w) => `<option value="${w.id}">${escapeHtml(w.full_name)}</option>`).join('')}
      </select>
    </div>
    <div class="field-group">
      <label>Instructions for Worker</label>
      <textarea class="textarea" id="asInstr" rows="2">Inspect the location, fix the issue safely, and upload before/after photos for verification.</textarea>
    </div>
    <div id="asErr" class="notice-banner notice-danger hidden" style="margin-bottom:8px;"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button class="btn btn-sm" id="asCancel">Cancel</button>
      <button class="btn btn-sm btn-primary" id="asSave">Assign Task</button>
    </div>
  `);
  document.getElementById('asCancel').onclick = closeModal;
  document.getElementById('asSave').onclick = async () => {
    try {
      await apiFetch('/api/crews/assign', {
        method: 'POST',
        body: JSON.stringify({
          incidentId: inc.id,
          crewId: Number(document.getElementById('asCrewId').value),
          fieldWorkerUserId: Number(document.getElementById('asWorkerId').value),
          inspectionInstructions: document.getElementById('asInstr').value,
        }),
      });
      closeModal();
      await refreshAllData();
      await renderActiveSection();
      await inspectIncident(inc.id);
    } catch (err) {
      const e = document.getElementById('asErr');
      e.textContent = err.message;
      e.classList.remove('hidden');
    }
  };
}

function openOverrideModal(inc) {
  openModal(`
    <h3 style="margin-top:0;">Override Priority — ${escapeHtml(inc.incident_code)}</h3>
    <p style="font-size:12.5px;color:var(--text-secondary);">
      Changing a priority requires a clear written reason. Both the original and updated decisions are recorded in the audit log.
    </p>
    <div class="field-group">
      <label>New Priority</label>
      <select class="select" id="ovPrio">
        <option value="Critical">Critical</option>
        <option value="High">High</option>
        <option value="Medium">Medium</option>
        <option value="Low">Low</option>
      </select>
    </div>
    <div class="field-group">
      <label>Reason for Override (required)</label>
      <textarea class="textarea" id="ovJust" rows="2" required placeholder="Explain why you are changing this priority..."></textarea>
    </div>
    <div id="ovErr" class="notice-banner notice-danger hidden" style="margin-bottom:8px;"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button class="btn btn-sm" id="ovCancel">Cancel</button>
      <button class="btn btn-sm btn-primary" id="ovSave">Save Override</button>
    </div>
  `);
  document.getElementById('ovCancel').onclick = closeModal;
  document.getElementById('ovSave').onclick = async () => {
    try {
      await apiFetch(`/api/audit/incidents/${inc.id}/override`, {
        method: 'POST',
        body: JSON.stringify({
          actionType: 'priority_override',
          newPriority: document.getElementById('ovPrio').value,
          justification: document.getElementById('ovJust').value,
        }),
      });
      closeModal();
      await refreshAllData();
      await renderActiveSection();
      await inspectIncident(inc.id);
    } catch (err) {
      const e = document.getElementById('ovErr');
      e.textContent = err.message;
      e.classList.remove('hidden');
    }
  };
}

async function renderActiveSection(refreshGlobalKpis) {
  const stage = document.getElementById('officerCenterStage');
  const layout = document.getElementById('commandLayout');
  const showRightDrawer = ['dashboard', 'complaints', 'map'].includes(activeSection);
  layout.classList.toggle('no-right-drawer', !showRightDrawer);
  document.getElementById('officerRightDrawer').classList.toggle('hidden', !showRightDrawer);

  if (mainMap && activeSection !== 'map') {
    try { mainMap.remove(); } catch (_e) {}
    mainMap = null;
  }

  if (activeSection === 'dashboard') {
    renderDashboardHome(stage);
  } else if (activeSection === 'complaints') {
    renderComplaintsStage(stage, refreshGlobalKpis);
  } else if (activeSection === 'map') {
    await renderMapStage(stage);
  } else if (activeSection === 'preventive') {
    await renderPreventiveInspectionsStage(stage, refreshGlobalKpis);
  } else if (activeSection === 'workers') {
    await renderWorkersStage(stage, refreshGlobalKpis);
  } else if (activeSection === 'reports') {
    await renderReportsAndAiStage(stage, refreshGlobalKpis);
  }
}

function renderDashboardHome(stage) {
  const q = cachedData.queue || { emergencyReview: [], incidentRepair: [], manualReview: [] };
  const urgent = q.emergencyReview || [];
  const allActive = [...urgent, ...(q.incidentRepair || []), ...(q.manualReview || [])];
  const zeroComplaint = cachedData.silent?.mandatoryDemoBuilding;

  stage.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        <div>
          <h2 style="margin:0;font-size:18px;">Urgent Problems Needing Attention (${urgent.length})</h2>
          <div style="font-size:12.5px;color:var(--text-muted);">Sorted by safety risk and unresolved duration — click any item to see why it is prioritized.</div>
        </div>
        <button class="btn btn-sm" id="btnRecalcDash">Refresh Priorities</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${allActive
          .slice(0, 8)
          .map(
            (i) => `
          <div class="card" style="background:var(--bg-navy);padding:11px 14px;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:10px;" data-dash-inc="${i.id}">
            <div>
              <strong style="font-size:13.5px;">${escapeHtml(i.title)}</strong>
              <div style="font-size:12px;color:var(--text-muted);">
                ${escapeHtml(i.incident_code)} • ${escapeHtml(i.category)} • ${escapeHtml(i.landmark || i.nearby_address || 'Ward 42 Demo')} • ${i.days_unresolved ?? 0}d open
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              ${priorityBadge(i.final_priority || 'Medium')}
              <span class="btn btn-sm">Inspect</span>
            </div>
          </div>`
          )
          .join('')}
      </div>
    </div>

    ${
      zeroComplaint
        ? `<div class="card" style="border-color:rgba(168,85,247,0.5);">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
              <div>
                <span class="badge badge-proactive">Preventive Inspection Needed (0 Citizen Complaints)</span>
                <h3 style="margin:6px 0 4px;font-size:16px;">${escapeHtml(zeroComplaint.name)}</h3>
                <div style="font-size:12.5px;color:var(--text-secondary);">
                  Citizen complaints: <strong>0</strong> | Last inspection: <strong>Overdue (${zeroComplaint.daysOverdue} days)</strong> | Condition: <strong>${escapeHtml(zeroComplaint.previous_condition)}</strong>
                </div>
              </div>
              <button class="btn btn-primary btn-sm" id="btnGoPreventive">View Preventive Inspections</button>
            </div>
          </div>`
        : ''
    }
  `;

  stage.querySelectorAll('[data-dash-inc]').forEach((el) => {
    el.onclick = () => inspectIncident(Number(el.getAttribute('data-dash-inc')));
  });
  document.getElementById('btnRecalcDash').onclick = async () => {
    await apiFetch('/api/priority/recompute-all', { method: 'POST', body: '{}' });
    await refreshAllData();
    renderDashboardHome(stage);
  };
  document.getElementById('btnGoPreventive')?.addEventListener('click', () => {
    document.querySelector('[data-nav="preventive"]')?.click();
  });
}

function renderComplaintsStage(stage, refreshGlobalKpis) {
  const all = cachedData.queue
    ? [
        ...cachedData.queue.emergencyReview,
        ...cachedData.queue.incidentRepair,
        ...cachedData.queue.manualReview,
        ...cachedData.queue.resolved,
      ]
    : [];

  stage.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        <h2 style="margin:0;font-size:18px;">All Complaints (${all.length})</h2>
        <button class="btn btn-sm btn-primary" id="btnOfficerIntake">+ Register Phone / Walk-In Complaint</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>ID</th><th>Problem</th><th>Category</th><th>Priority</th><th>Status</th><th>Actions</th></tr>
          </thead>
          <tbody>
            ${all
              .map(
                (i) => `
              <tr>
                <td style="font-family:var(--font-mono);color:var(--accent-cyan);">${escapeHtml(i.incident_code)}</td>
                <td>${escapeHtml(i.title)}</td>
                <td>${escapeHtml(i.category)}</td>
                <td>${priorityBadge(i.final_priority || 'Medium')}</td>
                <td>${escapeHtml(i.status)}</td>
                <td style="display:flex;gap:6px;">
                  <button class="btn btn-sm btn-primary" data-view-inc="${i.id}">Inspect</button>
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>

      <details style="margin-top:12px;font-size:12.5px;">
        <summary style="cursor:pointer;color:var(--text-muted);">Advanced Options (Duplicate Complaint Review)</summary>
        <div style="margin-top:8px;">
          <button class="btn btn-sm" id="btnCheckMarketDuplicates">Check Duplicates for Market Pothole (INC-2026-001)</button>
          <div id="dupOutBox" style="margin-top:8px;"></div>
        </div>
      </details>
    </div>
  `;

  stage.querySelectorAll('[data-view-inc]').forEach((b) => {
    b.onclick = () => inspectIncident(Number(b.getAttribute('data-view-inc')));
  });

  document.getElementById('btnCheckMarketDuplicates').onclick = async () => {
    const m = all.find((x) => x.incident_code === 'INC-2026-001');
    if (!m) return;
    const res = await apiFetch(`/api/incidents/${m.id}/duplicates`);
    const box = document.getElementById('dupOutBox');
    box.innerHTML = !res.candidates.length
      ? 'No unmerged duplicate candidates found.'
      : res.candidates
          .map(
            (c) => `
          <div class="card" style="background:var(--bg-navy);margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;">
            <span><strong>${escapeHtml(c.incidentCode)}</strong> — ${escapeHtml(c.title)} (${c.matchScore}% match)</span>
            <button class="btn btn-sm btn-primary" data-merge-dup="${c.candidateId}" data-prim="${m.id}">Merge</button>
          </div>`
          )
          .join('');
    box.querySelectorAll('[data-merge-dup]').forEach((mb) => {
      mb.onclick = async () => {
        await apiFetch(`/api/incidents/${mb.getAttribute('data-prim')}/merge`, {
          method: 'POST',
          body: JSON.stringify({
            duplicateIncidentId: Number(mb.getAttribute('data-merge-dup')),
            justification: 'Merged duplicate report for same defect.',
          }),
        });
        await refreshAllData(refreshGlobalKpis);
        renderComplaintsStage(stage, refreshGlobalKpis);
      };
    });
  };

  document.getElementById('btnOfficerIntake').onclick = () => {
    openModal(`
      <h3 style="margin-top:0;">Register Phone / Walk-In Complaint</h3>
      <div class="grid-2">
        <div class="field-group"><label>Source</label><select class="select" id="oiChan"><option value="phone_officer">Phone Call</option><option value="walkin_officer">Walk-In Visitor</option></select></div>
        <div class="field-group"><label>Category</label><select class="select" id="oiCat"><option value="roads">Roads</option><option value="drainage">Drainage</option><option value="water_networks">Water Supply</option><option value="streetlights">Streetlights</option><option value="public_buildings">Public Buildings</option><option value="other_unknown">Other</option></select></div>
      </div>
      <div class="field-group"><label>Problem Title</label><input class="input" id="oiTitle" required placeholder="Short summary"/></div>
      <div class="field-group"><label>Description</label><textarea class="textarea" id="oiDesc" rows="2" required></textarea></div>
      <div class="field-group"><label>Landmark / Street</label><input class="input" id="oiLand" required placeholder="e.g. Near Ward Library"/></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button class="btn btn-sm" id="oiCancel">Cancel</button>
        <button class="btn btn-sm btn-primary" id="oiSave">Save Complaint</button>
      </div>
    `);
    document.getElementById('oiCancel').onclick = closeModal;
    document.getElementById('oiSave').onclick = async () => {
      await apiFetch('/api/incidents', {
        method: 'POST',
        body: JSON.stringify({
          intakeChannel: document.getElementById('oiChan').value,
          category: document.getElementById('oiCat').value,
          title: document.getElementById('oiTitle').value,
          description: document.getElementById('oiDesc').value,
          methodUsed: 'method_d_landmark',
          landmark: document.getElementById('oiLand').value,
        }),
      });
      closeModal();
      await refreshAllData(refreshGlobalKpis);
      renderComplaintsStage(stage, refreshGlobalKpis);
    };
  };
}

async function renderMapStage(stage) {
  const ward = cachedData.ward;
  stage.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
        <div>
          <h2 style="margin:0;font-size:18px;">Incident Map — ${escapeHtml(ward.name)}</h2>
          <div style="font-size:12px;color:var(--text-muted);">
            Demonstration Ward View (No-Key Mode — not a live street map). Click any marker to inspect or open in Google Maps.
          </div>
        </div>
        <div style="display:flex;gap:8px;">
          <select class="select" id="fltCategory" style="width:150px;">
            <option value="">All Categories</option>
            <option value="roads">Roads</option>
            <option value="drainage">Drainage</option>
            <option value="water_networks">Water Supply</option>
            <option value="streetlights">Streetlights</option>
            <option value="public_buildings">Public Buildings</option>
          </select>
          <select class="select" id="fltPriority" style="width:130px;">
            <option value="">All Priorities</option>
            <option value="Critical">Critical</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>
        </div>
      </div>

      <div class="map-container" id="officerGisMap"></div>

      <div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:12px;color:var(--text-secondary);">
        <span><span class="dot" style="background:#ef4444;"></span> Critical</span>
        <span><span class="dot" style="background:#f97316;"></span> High</span>
        <span><span class="dot" style="background:#eab308;"></span> Medium</span>
        <span><span class="dot" style="background:#22c55e;"></span> Low</span>
        <span><span class="dot" style="background:#64748b;"></span> Resolved</span>
        <span><span class="dot" style="background:#a855f7;"></span> Preventive Inspection Needed (0 Complaints)</span>
      </div>
    </div>
  `;

  mainMap = L.map('officerGisMap').setView([ward.center.lat, ward.center.lng], 14);
  await attachWardVisualization(mainMap, ward, { onStatusChange: updateMapStatusBadge });
  const markerLayer = L.layerGroup().addTo(mainMap);

  const drawMarkers = () => {
    markerLayer.clearLayers();
    const fCat = document.getElementById('fltCategory').value;
    const fPrio = document.getElementById('fltPriority').value;
    const layers = cachedData.mapData.layers;

    for (const i of layers.aiPriorityVisualization) {
      if (i.latitude == null || i.longitude == null) continue;
      if (fCat && i.category !== fCat) continue;
      if (fPrio && i.final_priority !== fPrio) continue;
      const m = L.circleMarker([Number(i.latitude), Number(i.longitude)], {
        radius: i.final_priority === 'Critical' ? 10 : 8,
        color: '#ffffff',
        weight: 1.5,
        fillColor: priorityColorHex(i.final_priority, i.status),
        fillOpacity: 0.92,
      });
      m.bindTooltip(`${i.incident_code}: ${i.title} (${i.final_priority || i.status})`);
      m.on('click', () => inspectIncident(i.id));
      m.addTo(markerLayer);
    }

    for (const a of layers.proactiveInspectionRecommendations) {
      if (fCat && a.category !== fCat) continue;
      L.circleMarker([Number(a.latitude), Number(a.longitude)], {
        radius: 8,
        color: '#e9d5ff',
        weight: 2,
        fillColor: '#a855f7',
        fillOpacity: 0.85,
      })
        .bindTooltip(`Preventive Inspection: ${a.name} (${a.complaintCount} complaints, ${a.daysOverdue}d overdue)`)
        .addTo(markerLayer);
    }
  };

  drawMarkers();
  document.getElementById('fltCategory').onchange = drawMarkers;
  document.getElementById('fltPriority').onchange = drawMarkers;
}

async function renderPreventiveInspectionsStage(stage, refreshGlobalKpis) {
  const s = cachedData.silent;
  const assetsRes = await apiFetch('/api/assets');
  const assets = assetsRes.assets || [];

  stage.innerHTML = `
    <div class="notice-banner">
      <strong>Preventive Inspections (Zero-Complaint Detection):</strong> Finds overdue or neglected public infrastructure even when nobody has complained. Does not claim to predict building collapses.
    </div>

    <div class="card">
      <h2 style="margin:0 0 10px;font-size:18px;">Assets Requiring Inspection (${s.overdueAssets.length})</h2>
      <div class="grid-2">
        ${s.overdueAssets
          .map((a) => {
            const insufficient = a.previous_condition === 'unknown' || Number(a.data_completeness_pct) < 40;
            const reasonText =
              a.complaintCount === 0 && a.daysOverdue > 0
                ? `Zero citizen complaints, but scheduled inspection is overdue by ${a.daysOverdue} days.`
                : insufficient
                  ? 'Inspection Required — Insufficient Information in maintenance records.'
                  : a.triggers.slice(0, 2).join('; ');
            return `
            <div class="card" style="background:var(--bg-navy);border-color:${a.complaintCount === 0 ? 'rgba(168,85,247,0.55)' : 'var(--border-subtle)'};">
              <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;">
                <strong>${escapeHtml(a.name)}</strong>
                <span class="badge badge-proactive">${a.complaintCount} Complaints</span>
              </div>
              <div style="font-size:12px;color:var(--text-muted);margin:6px 0;">
                Location: ${escapeHtml(a.zone_name)} | Last Inspection: <strong>${a.last_inspection_date ? `${formatDate(a.last_inspection_date)} (Overdue)` : 'Never (Overdue)'}</strong><br/>
                Known Condition: <strong>${escapeHtml(a.previous_condition)}</strong>
              </div>
              <div style="font-size:12.5px;margin-bottom:10px;">
                <strong>Why recommended:</strong> ${escapeHtml(reasonText)}
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                ${
                  a.recommendation && a.recommendation.status === 'scheduled'
                    ? `<span class="badge badge-info">Scheduled (${escapeHtml(a.recommendation.scheduled_date)})</span>`
                    : `<button class="btn btn-sm btn-primary" data-sched-asset="${a.id}" data-sched-name="${escapeHtml(a.name)}">Schedule Inspection</button>`
                }
                ${renderGoogleMapsButtons(a.latitude, a.longitude, false)}
              </div>
            </div>`;
          })
          .join('')}
      </div>

      <details style="margin-top:14px;">
        <summary style="cursor:pointer;color:var(--text-muted);font-size:12.5px;">Advanced Options (Full Infrastructure Asset Registry — ${assets.length} Assets & CSV Import)</summary>
        <div class="table-wrap" style="margin-top:10px;">
          <table class="data-table">
            <thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Installed</th><th>Condition</th><th>Data Reliability</th></tr></thead>
            <tbody>
              ${assets
                .map(
                  (a) => `
                <tr>
                  <td style="font-family:var(--font-mono);">${escapeHtml(a.asset_code)}</td>
                  <td>${escapeHtml(a.name)}</td>
                  <td>${escapeHtml(a.category)}</td>
                  <td>${a.installation_year || 'Unknown'}</td>
                  <td>${escapeHtml(a.previous_condition)}</td>
                  <td>${escapeHtml(a.reliability.reliabilityCategory)} (${a.reliability.completenessPct}%)</td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  `;

  stage.querySelectorAll('[data-sched-asset]').forEach((btn) => {
    btn.onclick = () => {
      const assetId = Number(btn.getAttribute('data-sched-asset'));
      const crews = cachedData.crews ? cachedData.crews.crews : [];
      openModal(`
        <h3 style="margin-top:0;">Schedule Preventive Inspection</h3>
        <p style="font-size:13px;">${escapeHtml(btn.getAttribute('data-sched-name'))}</p>
        <div class="field-group"><label>Inspection Date</label><input class="input" id="prDate" type="date" value="${new Date(Date.now() + 86400000).toISOString().slice(0, 10)}"/></div>
        <div class="field-group"><label>Assign Crew</label><select class="select" id="prCrew">${crews.map((c) => `<option value="${c.id}">${escapeHtml(c.crew_code)} — ${escapeHtml(c.name)}</option>`).join('')}</select></div>
        <div id="prErr" class="notice-banner notice-danger hidden" style="margin-bottom:8px;"></div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="btn btn-sm" id="prCancel">Cancel</button>
          <button class="btn btn-sm btn-primary" id="prSave">Confirm Schedule</button>
        </div>
      `);
      document.getElementById('prCancel').onclick = closeModal;
      document.getElementById('prSave').onclick = async () => {
        try {
          await apiFetch('/api/proactive/schedule', {
            method: 'POST',
            body: JSON.stringify({
              assetId,
              scheduledDate: document.getElementById('prDate').value,
              crewId: Number(document.getElementById('prCrew').value),
            }),
          });
          closeModal();
          await refreshAllData(refreshGlobalKpis);
          await renderPreventiveInspectionsStage(stage, refreshGlobalKpis);
        } catch (err) {
          const e = document.getElementById('prErr');
          e.textContent = err.message;
          e.classList.remove('hidden');
        }
      };
    };
  });
}

async function renderWorkersStage(stage, refreshGlobalKpis, budgetCapInr = null) {
  const data = cachedData.crews;
  const sched = await apiFetch('/api/crews/schedule-recommendations', {
    method: 'POST',
    body: JSON.stringify({ budgetLimitInr: budgetCapInr }),
  });

  stage.innerHTML = `
    <div class="card">
      <h2 style="margin:0 0 10px;font-size:18px;">Repairs Waiting for Officer Verification</h2>
      ${
        !data.pendingRepairs.length
          ? '<div style="color:var(--text-muted);">No repair submissions yet.</div>'
          : data.pendingRepairs
              .map(
                (rr) => `
              <div class="card" style="background:var(--bg-navy);margin-bottom:8px;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <strong>${escapeHtml(rr.incident_code)} — ${escapeHtml(rr.incident_title)}</strong>
                  <span class="badge ${rr.verification_status === 'pending' ? 'badge-warn' : 'badge-low'}">${escapeHtml(rr.verification_status)}</span>
                </div>
                <div style="font-size:12.5px;color:var(--text-secondary);margin:4px 0;">
                  Worker: ${escapeHtml(rr.worker_name)}<br/>
                  Notes: ${escapeHtml(rr.repair_summary)}
                </div>
                ${
                  rr.before_photo_url || rr.after_photo_url
                    ? `<div style="display:flex;gap:8px;margin:6px 0;">
                        ${rr.before_photo_url ? `<img src="${escapeHtml(rr.before_photo_url)}" alt="Before" style="width:80px;height:60px;object-fit:cover;border-radius:4px;"/>` : ''}
                        ${rr.after_photo_url ? `<img src="${escapeHtml(rr.after_photo_url)}" alt="After" style="width:80px;height:60px;object-fit:cover;border-radius:4px;"/>` : ''}
                      </div>`
                    : ''
                }
                ${
                  rr.verification_status === 'pending'
                    ? `<div style="display:flex;gap:8px;margin-top:8px;">
                        <button class="btn btn-sm btn-primary" data-verify-repair="${rr.id}" data-dec="approved">Verify & Close Incident</button>
                        <button class="btn btn-sm btn-danger" data-verify-repair="${rr.id}" data-dec="rejected">Reject & Reopen</button>
                      </div>`
                    : ''
                }
              </div>`
              )
              .join('')
      }
    </div>

    <div class="card">
      <h2 style="margin:0 0 10px;font-size:18px;">Workers & Crews (${data.crews.length})</h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Crew</th><th>Specialty</th><th>Lead Worker</th><th>Status</th><th>Update</th></tr></thead>
          <tbody>
            ${data.crews
              .map(
                (c) => `
              <tr>
                <td><strong>${escapeHtml(c.crew_code)}</strong> — ${escapeHtml(c.name)}</td>
                <td>${escapeHtml(c.specialty_category)}</td>
                <td>${escapeHtml(c.lead_worker_name || 'Unassigned')}</td>
                <td><span class="badge ${c.status === 'available' ? 'badge-low' : 'badge-warn'}">${escapeHtml(c.status)}</span></td>
                <td>
                  <select class="select" style="width:120px;" data-crew-status="${c.id}">
                    <option value="available" ${c.status === 'available' ? 'selected' : ''}>available</option>
                    <option value="assigned" ${c.status === 'assigned' ? 'selected' : ''}>assigned</option>
                    <option value="off_duty" ${c.status === 'off_duty' ? 'selected' : ''}>off_duty</option>
                  </select>
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>

      <details style="margin-top:12px;">
        <summary style="cursor:pointer;color:var(--text-muted);font-size:12.5px;">Advanced Options (Budget-Aware Scheduling Plan)</summary>
        <div style="margin-top:10px;">
          <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px;">
            <label style="font-size:12px;">Demo Budget Limit (INR):</label>
            <input class="input" id="crewBudgetCap" type="number" style="width:130px;" value="${budgetCapInr ?? ''}" placeholder="Unlimited"/>
            <button class="btn btn-sm btn-primary" id="btnRecalcBudget">Calculate Plan</button>
          </div>
          <div class="notice-banner" style="margin-bottom:8px;">
            Selected: <strong>${sched.selectedTasks.length}</strong> | Deferred/Escalated: <strong>${sched.deferredTasks.length}</strong> |
            Estimated Cost: <strong>INR ${Number(sched.totalEstimatedCostInr).toLocaleString('en-IN')}</strong> |
            Unaddressed Urgent: <strong>${sched.unaddressedCriticalCount}</strong>
          </div>
          ${sched.recommendations
            .map(
              (r) => `
            <div style="padding:6px 10px;border:1px solid var(--border-subtle);border-radius:6px;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;">
              <span style="font-size:12.5px;"><strong>${escapeHtml(r.incidentCode)}</strong> &rarr; ${escapeHtml(r.crewCode)} (~INR ${r.estimatedCostInr})</span>
              <button class="btn btn-sm btn-primary" data-quick-assign="${r.incidentId}" data-quick-crew="${r.crewId}">Assign</button>
            </div>`
            )
            .join('')}
        </div>
      </details>
    </div>
  `;

  document.getElementById('btnRecalcBudget').onclick = async () => {
    const val = document.getElementById('crewBudgetCap').value.trim();
    await renderWorkersStage(stage, refreshGlobalKpis, val ? Number(val) : null);
  };

  stage.querySelectorAll('[data-crew-status]').forEach((sel) => {
    sel.onchange = async () => {
      await apiFetch(`/api/crews/${sel.getAttribute('data-crew-status')}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: sel.value }),
      });
      await refreshAllData(refreshGlobalKpis);
      await renderWorkersStage(stage, refreshGlobalKpis, budgetCapInr);
    };
  });

  stage.querySelectorAll('[data-quick-assign]').forEach((btn) => {
    btn.onclick = async () => {
      await apiFetch('/api/crews/assign', {
        method: 'POST',
        body: JSON.stringify({
          incidentId: Number(btn.getAttribute('data-quick-assign')),
          crewId: Number(btn.getAttribute('data-quick-crew')),
        }),
      });
      await refreshAllData(refreshGlobalKpis);
      await renderWorkersStage(stage, refreshGlobalKpis, budgetCapInr);
    };
  });

  stage.querySelectorAll('[data-verify-repair]').forEach((btn) => {
    btn.onclick = async () => {
      const dec = btn.getAttribute('data-dec');
      const notes = window.prompt(`Officer verification notes (${dec}):`, 'Verified on site.');
      if (!notes || notes.trim().length < 4) return;
      await apiFetch(`/api/crews/repairs/${btn.getAttribute('data-verify-repair')}/verify`, {
        method: 'POST',
        body: JSON.stringify({ decision: dec, notes }),
      });
      await refreshAllData(refreshGlobalKpis);
      await renderWorkersStage(stage, refreshGlobalKpis, budgetCapInr);
    };
  });
}

async function renderReportsAndAiStage(stage, refreshGlobalKpis) {
  const [mh, acc, remData] = await Promise.all([
    apiFetch('/api/priority/model-health'),
    apiFetch('/api/audit/accountability'),
    apiFetch('/api/reminders'),
  ]);

  const rfTest = mh.comparison?.random_forest?.test;
  const dtTest = mh.comparison?.decision_tree?.test;

  stage.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:start;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <div>
          <h2 style="margin:0;font-size:18px;">AI Performance & Model Health</h2>
          <div style="font-size:12.5px;color:var(--text-muted);">
            Algorithm: <strong>Random Forest Classifier</strong> (with Safety Override Rules & Decision Tree Baseline)
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="badge badge-warn">Dataset: Synthetic (Real-world validation pending)</span>
          <button class="btn btn-sm btn-primary" id="btnRunModelTest">Run Model Test</button>
        </div>
      </div>

      <p style="font-size:13px;color:var(--text-secondary);margin:0 0 10px;">
        <strong>What the algorithm does:</strong> Predicts whether a problem is Critical, High, Medium, or Low priority based on damage severity, safety risk, essential service dependency, accessibility impact, and unresolved days. If the ML service is offline, transparent priority rules take over automatically.
      </p>

      <div id="modelTestResultBox" class="notice-banner" style="margin-bottom:12px;">
        ${
          mh.lastInferenceStats?.lastSuccessTimestamp
            ? `Last successful prediction: <strong>${escapeHtml(mh.lastInferenceStats.lastTestResult?.predictedClass)}</strong> (${mh.lastInferenceStats.lastLatencyMs}ms)`
            : 'Click <strong>Run Model Test</strong> to execute a live prediction test on the backend.'
        }
      </div>

      ${
        rfTest
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Model (Synthetic Test Set, n=${rfTest.test_samples})</th><th>Accuracy</th><th>Precision</th><th>Recall</th><th>F1-Score</th><th>Critical Recall</th></tr></thead>
                <tbody>
                  <tr><td><strong>Random Forest</strong></td><td>${(rfTest.accuracy * 100).toFixed(2)}%</td><td>${(rfTest.macro_precision * 100).toFixed(2)}%</td><td>${(rfTest.macro_recall * 100).toFixed(2)}%</td><td>${(rfTest.macro_f1 * 100).toFixed(2)}%</td><td>${(rfTest.critical_recall * 100).toFixed(2)}%</td></tr>
                  ${
                    dtTest
                      ? `<tr><td>Decision Tree Baseline</td><td>${(dtTest.accuracy * 100).toFixed(2)}%</td><td>${(dtTest.macro_precision * 100).toFixed(2)}%</td><td>${(dtTest.macro_recall * 100).toFixed(2)}%</td><td>${(dtTest.macro_f1 * 100).toFixed(2)}%</td><td>${(dtTest.critical_recall * 100).toFixed(2)}%</td></tr>`
                      : ''
                  }
                </tbody>
              </table>
            </div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:8px;">
              <strong>Confusion Matrix (Critical, High, Medium, Low):</strong> ${escapeHtml(JSON.stringify(rfTest.confusion_matrix))}
            </div>`
          : '<div class="notice-banner notice-warn">ML service is offline — Rule-Based Fallback active.</div>'
      }

      <div class="notice-banner notice-warn" style="margin-top:10px;">
        <strong>Limitation:</strong> Synthetic-data accuracy does not establish real-world municipal accuracy. Mandatory safety rules always review critical hazards independently of the ML score.
      </div>
    </div>

    <!-- Advanced Tools cleanly tucked inside expandable sections -->
    <div class="card">
      <h3 style="margin:0 0 8px;font-size:16px;">Advanced Tools & Accountability</h3>

      <details style="margin-bottom:10px;">
        <summary style="cursor:pointer;color:var(--accent-cyan);font-weight:600;">What-If Simulator ("Why Clinic Before Market Pothole?")</summary>
        <div style="margin-top:10px;">
          <div class="field-group">
            <label>Test condition for Flooded Clinic Entrance (INC-2026-002 vs 12-report Pothole INC-2026-001)</label>
            <select class="select" id="whatIfCondition">
              <option value="alternative_entrance_unknown">Alternative entrance unknown</option>
              <option value="accessible_alternative_confirmed_open">Accessible alternative entrance confirmed open</option>
              <option value="alternative_entrance_stairs">Alternative entrance contains stairs</option>
              <option value="no_accessible_alternative">No accessible alternative</option>
              <option value="flooding_cleared_verified">Flooding cleared and verified</option>
            </select>
          </div>
          <div id="whatIfOutput" style="font-size:12.5px;"></div>
        </div>
      </details>

      <details style="margin-bottom:10px;">
        <summary style="cursor:pointer;color:var(--accent-cyan);font-weight:600;">Active Reminders & Accountability Alerts (${remData.reminders.length} reminders, ${acc.alerts.length} alerts)</summary>
        <div style="margin-top:8px;display:flex;flex-direction:column;gap:6px;">
          ${remData.reminders
            .slice(0, 6)
            .map((r) => `<div style="padding:6px 10px;background:var(--bg-navy);border-radius:4px;font-size:12px;"><strong>${escapeHtml(r.title)}</strong> — ${escapeHtml(r.detail)}</div>`)
            .join('')}
        </div>
      </details>

      <details>
        <summary style="cursor:pointer;color:var(--accent-cyan);font-weight:600;">DBSCAN Location Clusters (Hotspot Finder)</summary>
        <div style="margin-top:8px;">
          <button class="btn btn-sm btn-primary" id="btnRunDbscanSimple">Find Nearby Road Clusters</button>
          <div id="dbscanSimpleOut" style="margin-top:8px;font-size:12.5px;"></div>
        </div>
      </details>
    </div>
  `;

  document.getElementById('btnRunModelTest').onclick = async () => {
    const box = document.getElementById('modelTestResultBox');
    box.textContent = 'Running live inference test...';
    const res = await apiFetch('/api/priority/model-test', { method: 'POST', body: '{}' });
    box.innerHTML = `<strong>Test Output: ${escapeHtml(res.predictedClass)}</strong> (${res.latencyMs}ms, ${escapeHtml(res.modelVersion)}, ${res.isFallbackMode ? 'Rule Fallback' : 'Live Random Forest + SHAP'})`;
  };

  const runSim = async () => {
    const sim = await apiFetch('/api/priority/what-if', {
      method: 'POST',
      body: JSON.stringify({
        incidentACode: 'INC-2026-001',
        incidentBCode: 'INC-2026-002',
        conditionKey: document.getElementById('whatIfCondition').value,
      }),
    });
    document.getElementById('whatIfOutput').innerHTML = `
      <div class="notice-banner">
        <strong>Market Pothole (12 reports):</strong> ${escapeHtml(sim.incidentA.finalPriority)} (${sim.incidentA.rankScore}) |
        <strong>Clinic Entrance (1 report):</strong> ${escapeHtml(sim.incidentBPrevious.finalPriority)} &rarr; <strong>${escapeHtml(sim.incidentBSimulated.finalPriority)}</strong> (${sim.incidentBSimulated.rankScore})<br/>
        <em>Read-only simulation — database records unchanged.</em>
      </div>`;
  };
  document.getElementById('whatIfCondition').onchange = runSim;
  await runSim();

  document.getElementById('btnRunDbscanSimple').onclick = async () => {
    const res = await apiFetch('/api/spatial/dbscan', {
      method: 'POST',
      body: JSON.stringify({ categories: ['roads'], epsKm: 0.4, minSamples: 3 }),
    });
    document.getElementById('dbscanSimpleOut').innerHTML = res.sufficient_data
      ? res.clusters.map((c) => `Cluster #${c.cluster_id}: ${c.incident_count} nearby road incidents (${escapeHtml(c.incident_codes.join(', '))})`).join('<br/>')
      : escapeHtml(res.message);
  };
}
