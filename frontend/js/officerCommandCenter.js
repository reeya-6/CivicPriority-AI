import {
  apiFetch,
  escapeHtml,
  priorityBadge,
  priorityColorHex,
  formatDate,
  openModal,
  closeModal,
} from './api.js';
import { attachPolicyCompliantBasemap, renderGoogleMapsButtons } from './mapProvider.js';
import { updateMapStatusBadge } from './app.js';

let activeSection = 'dashboard';
let selectedIncidentId = null;
let mainMap = null;
let mapLayersState = {
  citizenReported: true,
  verifiedProblems: true,
  aiPriority: true,
  hotspots: true,
  assets: false,
  proactive: true,
  assignedTasks: false,
  repaired: true,
  silentZones: true,
  useSchematicFallback: false,
};
let osmTileLayer = null;
let schematicLayer = null;
let layerGroupRefs = {};
let shapChartInstance = null;
let comparisonChartInstance = null;
let cachedData = {
  ward: null,
  queue: null,
  mapData: null,
  silent: null,
  crews: null,
  audit: null,
  comparison: null,
};

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'complaints', label: 'Complaints' },
  { id: 'map', label: 'Intelligence Map' },
  { id: 'assets', label: 'Asset Registry' },
  { id: 'silent', label: 'Silent Zones' },
  { id: 'ai', label: 'AI & Model Health' },
  { id: 'whatif', label: 'What-If Simulator' },
  { id: 'crews', label: 'Crew & Budget' },
  { id: 'audit', label: 'Audit & Reminders' },
];

export async function mountOfficerCommandCenter(mountEl, user, ward, refreshGlobalKpis) {
  cachedData.ward = ward;
  document.getElementById('btnAssistantToggle').style.display = 'inline-flex';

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
        <div style="margin-top:auto;padding-top:12px;border-top:1px solid var(--border-subtle);font-size:11px;color:var(--text-muted);" class="nav-label">
          Demo Ward: <strong>${escapeHtml(ward.code)}</strong><br/>
          Karnataka (Fictional Demo)
        </div>
      </nav>

      <section class="center-stage" id="officerCenterStage">
        Loading Municipal Intelligence Command Center...
      </section>

      <aside class="right-drawer" id="officerRightDrawer">
        <div class="card" style="background:var(--bg-panel);">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="color:var(--prio-critical);">Emergency Review Queue</strong>
            <button class="btn btn-sm" id="btnRecomputeAll" title="Re-run Random Forest + Safety Engine">Recompute AI</button>
          </div>
          <div id="emergencyQueueBox" style="margin-top:8px;display:flex;flex-direction:column;gap:6px;">Loading...</div>
        </div>

        <div class="card genie-expand" id="inspectorPanel" style="background:var(--bg-panel);">
          <div style="color:var(--text-muted);font-size:12.5px;">
            Select any incident marker on the map or row in the queue to inspect AI prediction, SHAP explanations, safety rules, and dispatch controls.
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

  document.getElementById('btnRecomputeAll').addEventListener('click', async () => {
    const btn = document.getElementById('btnRecomputeAll');
    btn.disabled = true;
    btn.textContent = 'Running...';
    try {
      await apiFetch('/api/priority/recompute-all', { method: 'POST', body: JSON.stringify({}) });
      await refreshAllData(refreshGlobalKpis);
      await renderActiveSection(refreshGlobalKpis);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Recompute AI';
    }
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
  renderEmergencyQueue();
  if (refreshGlobalKpis) await refreshGlobalKpis();
}

function renderEmergencyQueue() {
  const box = document.getElementById('emergencyQueueBox');
  if (!box || !cachedData.queue) return;
  const items = cachedData.queue.emergencyReview || [];
  if (!items.length) {
    box.innerHTML = '<div style="font-size:12px;color:var(--text-muted);">No incidents in emergency review queue.</div>';
    return;
  }
  box.innerHTML = items
    .map(
      (i) => `
      <button class="btn btn-sm" style="justify-content:space-between;text-align:left;width:100%;" data-inspect-id="${i.id}">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          <strong>${escapeHtml(i.incident_code)}</strong> ${escapeHtml(i.title)}
        </span>
        ${priorityBadge(i.final_priority)}
      </button>`
    )
    .join('');

  box.querySelectorAll('[data-inspect-id]').forEach((b) => {
    b.addEventListener('click', () => inspectIncident(Number(b.getAttribute('data-inspect-id'))));
  });

  if (!selectedIncidentId && items.length > 0) {
    inspectIncident(items[0].id);
  }
}

export async function inspectIncident(incidentId) {
  selectedIncidentId = incidentId;
  const panel = document.getElementById('inspectorPanel');
  if (!panel) return;

  panel.classList.remove('genie-expand');
  void panel.offsetWidth;
  panel.classList.add('genie-expand');
  panel.innerHTML = '<div style="color:var(--text-muted);">Loading incident intelligence...</div>';

  const data = await apiFetch(`/api/incidents/${incidentId}`);
  const inc = data.incident;
  if (mainMap && inc.latitude != null && inc.longitude != null) {
    mainMap.setView([Number(inc.latitude), Number(inc.longitude)], Math.max(mainMap.getZoom(), 15));
  }

  const parseJson = (v, fb) => {
    if (!v) return fb;
    if (typeof v === 'object') return v;
    try { return JSON.parse(v); } catch (_e) { return fb; }
  };

  const safetyRules = parseJson(inc.safety_rules_triggered_json, []);
  const shapObj = parseJson(inc.shap_values_json, null);
  const missingWarnings = parseJson(inc.missing_data_warnings_json, []);
  const probs = parseJson(inc.class_probabilities_json, null);
  const trace = parseJson(inc.decision_trace_json, []);

  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;margin-bottom:8px;">
      <div>
        <div style="font-family:var(--font-mono);font-size:12px;color:var(--accent-cyan);">${escapeHtml(inc.incident_code)}</div>
        <h3 style="margin:2px 0 4px;font-size:15px;">${escapeHtml(inc.title)}</h3>
      </div>
      ${priorityBadge(inc.final_priority || 'Pending')}
    </div>

    <div style="font-size:12px;color:var(--text-secondary);margin-bottom:8px;">
      <strong>Category:</strong> ${escapeHtml(inc.category)} |
      <strong>Status:</strong> ${escapeHtml(inc.status)} |
      <strong>Days Unresolved:</strong> ${inc.days_unresolved ?? 0}<br/>
      <strong>Location:</strong> ${escapeHtml(inc.nearby_address || inc.landmark || 'Unpinned')}
      (<span style="color:var(--accent-teal);">${escapeHtml(inc.location_status)}</span>)<br/>
      <strong>Evidence:</strong> ${escapeHtml(inc.evidence_status)} |
      <strong>Linked Citizen Reports:</strong> ${inc.report_count} (excluded from priority score)
    </div>

    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
      ${renderGoogleMapsButtons(inc.latitude, inc.longitude, 'Open in Google Maps')}
    </div>

    ${
      data.reliability
        ? `<div class="notice-banner ${data.reliability.requiresPhysicalInspection ? 'notice-warn' : ''}" style="margin-bottom:8px;">
            <strong>Evidence Reliability:</strong> ${escapeHtml(data.reliability.reliabilityCategory)}
            (${data.reliability.completenessPct}% core observations, ${data.reliability.evidencePhotoCount} photo(s), age ${data.reliability.dataAgeDays ?? '?'}d)
            ${data.reliability.advisoryText ? `<br/><em>${escapeHtml(data.reliability.advisoryText)}</em>` : ''}
          </div>`
        : ''
    }

    ${
      inc.is_fallback_mode
        ? '<div class="notice-banner notice-warn" style="margin-bottom:8px;"><strong>Rule-Based Fallback Mode:</strong> FastAPI ML service offline; priority computed via deterministic engineering rules (no fabricated SHAP values).</div>'
        : ''
    }

    <div class="card" style="background:var(--bg-navy);padding:10px;margin-bottom:8px;">
      <div style="font-size:12px;">
        <strong>AI Model Output:</strong> ${priorityBadge(inc.initial_ml_priority || 'Medium')}
        &rarr; <strong>Final Decision:</strong> ${priorityBadge(inc.final_priority || 'Medium')}
      </div>
      ${
        probs && Object.keys(probs).length
          ? `<div style="font-size:11px;color:var(--text-muted);margin-top:4px;">Model probabilities (not accident risk): ${Object.entries(probs).map(([k, v]) => `${k}: ${(v * 100).toFixed(1)}%`).join(' | ')}</div>`
          : ''
      }
      <div style="font-size:12px;margin-top:6px;"><strong>Recommended Action:</strong> ${escapeHtml(inc.recommended_action || 'Evaluate')}</div>
    </div>

    ${
      safetyRules.length > 0
        ? `<div class="notice-banner notice-danger" style="margin-bottom:8px;">
            <strong>Mandatory Safety Rules Triggered:</strong>
            <ul style="margin:4px 0 0 16px;padding:0;">
              ${safetyRules.map((r) => `<li><strong>${escapeHtml(r.title)}:</strong> ${escapeHtml(r.effect)}</li>`).join('')}
            </ul>
          </div>`
        : ''
    }

    ${
      missingWarnings.length > 0
        ? `<div class="notice-banner notice-warn" style="margin-bottom:8px;">
            <strong>Missing Data Warnings (does not imply low risk):</strong> ${escapeHtml(missingWarnings.slice(0, 4).join('; '))}
          </div>`
        : ''
    }

    <div class="card" style="background:var(--bg-navy);padding:10px;margin-bottom:8px;">
      <strong style="font-size:12.5px;">Explainable AI (SHAP Local Contributions)</strong>
      ${
        shapObj && shapObj.contributions
          ? '<canvas id="shapInspectorCanvas" height="165" style="margin-top:6px;"></canvas>'
          : '<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">Local SHAP explanation unavailable (rule-based fallback or manual review workflow active).</div>'
      }
    </div>

    ${
      data.evidence && data.evidence.length > 0
        ? `<div style="margin-bottom:8px;">
            <strong style="font-size:12px;">Evidence Photos (${data.evidence.length}, EXIF stripped):</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
              ${data.evidence.map((ev) => `<img src="${escapeHtml(ev.public_safe_path)}" alt="Evidence" style="width:72px;height:54px;object-fit:cover;border-radius:4px;border:1px solid var(--border-subtle);" />`).join('')}
            </div>
          </div>`
        : ''
    }

    <details style="font-size:11.5px;margin-bottom:10px;">
      <summary style="cursor:pointer;color:var(--accent-cyan);">Decision Trace (${trace.length} steps)</summary>
      <ol style="margin:6px 0 0 16px;padding:0;color:var(--text-secondary);">
        ${trace.map((t) => `<li><strong>${escapeHtml(t.name)}:</strong> ${escapeHtml(t.summary)}</li>`).join('')}
      </ol>
    </details>

    <div style="display:flex;gap:6px;flex-wrap:wrap;">
      <button class="btn btn-sm btn-primary" id="btnAssignThisIncident">Assign Crew</button>
      <button class="btn btn-sm" id="btnOverrideThisIncident">Override / Defer</button>
      <button class="btn btn-sm" id="btnEvalThisIncident">Re-run SHAP</button>
    </div>
  `;

  if (shapObj && shapObj.contributions) {
    const top = shapObj.contributions.slice(0, 6);
    const ctx = document.getElementById('shapInspectorCanvas').getContext('2d');
    if (shapChartInstance) shapChartInstance.destroy();
    shapChartInstance = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: top.map((c) => `${c.label} (${c.observed_value})`),
        datasets: [
          {
            label: 'SHAP Contribution',
            data: top.map((c) => c.shap_contribution),
            backgroundColor: top.map((c) => (c.shap_contribution >= 0 ? '#ef4444' : '#14b8a6')),
          },
        ],
      },
      options: {
        indexAxis: 'y',
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: '#94a3b8', font: { size: 10 } } },
          y: { ticks: { color: '#cbd5e1', font: { size: 10 } } },
        },
      },
    });
  }

  document.getElementById('btnEvalThisIncident').onclick = async () => {
    await apiFetch(`/api/priority/incidents/${incidentId}/evaluate`, { method: 'POST', body: '{}' });
    await inspectIncident(incidentId);
  };

  document.getElementById('btnAssignThisIncident').onclick = () => openAssignModal(inc);
  document.getElementById('btnOverrideThisIncident').onclick = () => openOverrideModal(inc);
}

function openAssignModal(inc) {
  const crews = cachedData.crews ? cachedData.crews.crews : [];
  const workers = cachedData.crews ? cachedData.crews.workers : [];
  openModal(`
    <h3 style="margin-top:0;">Assign Crew — ${escapeHtml(inc.incident_code)}</h3>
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
      <label>Inspection & Repair Instructions</label>
      <textarea class="textarea" id="asInstr" rows="2">Inspect site, verify coordinates (Method E), capture before/after photos, and submit for officer verification.</textarea>
    </div>
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button class="btn btn-sm" id="asCancel">Cancel</button>
      <button class="btn btn-sm btn-primary" id="asSave">Dispatch Task</button>
    </div>
  `);
  document.getElementById('asCancel').onclick = closeModal;
  document.getElementById('asSave').onclick = async () => {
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
    await inspectIncident(inc.id);
  };
}

function openOverrideModal(inc) {
  openModal(`
    <h3 style="margin-top:0;">Officer Override / Deferral — ${escapeHtml(inc.incident_code)}</h3>
    <div class="notice-banner notice-warn" style="margin-bottom:10px;">
      All overrides and deferrals require written justification and are permanently recorded in the audit trail.
    </div>
    <div class="field-group">
      <label>Action Type</label>
      <select class="select" id="ovType">
        <option value="priority_override">Priority Override</option>
        <option value="deferral">Defer / Postpone Maintenance</option>
      </select>
    </div>
    <div class="field-group">
      <label>New Priority (for Override)</label>
      <select class="select" id="ovPrio">
        <option value="Critical">Critical</option>
        <option value="High">High</option>
        <option value="Medium">Medium</option>
        <option value="Low">Low</option>
      </select>
    </div>
    <div class="field-group">
      <label>Deferral Reason (if Deferring)</label>
      <input class="input" id="ovDefReason" placeholder="e.g. Crew capacity or material pending" />
    </div>
    <div class="field-group">
      <label>Mandatory Justification (min 8 chars)</label>
      <textarea class="textarea" id="ovJust" rows="2" required placeholder="Explain engineering or operational justification..."></textarea>
    </div>
    <div id="ovErr" class="notice-banner notice-danger hidden" style="margin-bottom:8px;"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button class="btn btn-sm" id="ovCancel">Cancel</button>
      <button class="btn btn-sm btn-primary" id="ovSave">Record Decision</button>
    </div>
  `);
  document.getElementById('ovCancel').onclick = closeModal;
  document.getElementById('ovSave').onclick = async () => {
    try {
      await apiFetch(`/api/audit/incidents/${inc.id}/override`, {
        method: 'POST',
        body: JSON.stringify({
          actionType: document.getElementById('ovType').value,
          newPriority: document.getElementById('ovPrio').value,
          deferralReason: document.getElementById('ovDefReason').value,
          justification: document.getElementById('ovJust').value,
        }),
      });
      closeModal();
      await refreshAllData();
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
  const showRightDrawer = activeSection === 'dashboard' || activeSection === 'map' || activeSection === 'complaints';
  layout.classList.toggle('no-right-drawer', !showRightDrawer);
  document.getElementById('officerRightDrawer').classList.toggle('hidden', !showRightDrawer);

  if (activeSection === 'dashboard' || activeSection === 'map') {
    await renderMapStage(stage, activeSection === 'map');
  } else if (activeSection === 'complaints') {
    renderComplaintsStage(stage, refreshGlobalKpis);
  } else if (activeSection === 'assets') {
    await renderAssetsRegistryStage(stage, refreshGlobalKpis);
  } else if (activeSection === 'silent') {
    renderSilentZonesStage(stage, refreshGlobalKpis);
  } else if (activeSection === 'ai') {
    await renderAiAnalysisStage(stage);
  } else if (activeSection === 'whatif') {
    await renderWhatIfStage(stage, refreshGlobalKpis);
  } else if (activeSection === 'crews') {
    await renderCrewsStage(stage, refreshGlobalKpis);
  } else if (activeSection === 'audit') {
    await renderAuditStage(stage);
  }
}

async function renderMapStage(stage, expanded) {
  const ward = cachedData.ward;
  stage.innerHTML = `
    <div class="card" style="padding:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        <div>
          <strong style="font-size:15px;">Indian Municipal Intelligence Map</strong>
          <div style="font-size:11.5px;color:var(--text-muted);">
            Coverage: <strong>${escapeHtml(ward.name)}</strong> only (fictional Karnataka prototype; not nationwide live coverage).
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm" id="btnZoomIndia">India Overview</button>
          <button class="btn btn-sm" id="btnZoomKarnataka">Karnataka</button>
          <button class="btn btn-sm btn-primary" id="btnZoomWard">Ward 42 Demo</button>
          <button class="btn btn-sm" id="btnToggleSchematic">${mapLayersState.useSchematicFallback ? 'OSM Tiles' : 'Offline Schematic'}</button>
          <button class="btn btn-sm" id="btnFullscreenMap">Fullscreen</button>
        </div>
      </div>

      <!-- Search + Filters -->
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <input class="input" id="mapSearchInput" style="max-width:250px;" placeholder="Search Ward 42 address/landmark..." />
        <button class="btn btn-sm" id="btnMapSearch">Search</button>
        <select class="select" id="fltCategory" style="max-width:150px;">
          <option value="">All Categories</option>
          <option value="roads">Roads</option>
          <option value="drainage">Drainage</option>
          <option value="water_networks">Water</option>
          <option value="streetlights">Streetlights</option>
          <option value="public_buildings">Public Buildings</option>
          <option value="other_unknown">Other / Unknown</option>
        </select>
        <select class="select" id="fltPriority" style="max-width:135px;">
          <option value="">All Priorities</option>
          <option value="Critical">Critical</option>
          <option value="High">High</option>
          <option value="Medium">Medium</option>
          <option value="Low">Low</option>
        </select>
        <select class="select" id="fltVerification" style="max-width:150px;">
          <option value="">All Verification</option>
          <option value="verified">Verified</option>
          <option value="partially_verified">Partially Verified</option>
          <option value="unverified">Unverified</option>
          <option value="conflicting">Conflicting</option>
        </select>
      </div>

      <!-- 9 Map Layer Toggles -->
      <div class="layer-controls" id="layerChips" style="margin-bottom:10px;">
        ${[
          ['citizenReported', '1. Citizen Reports', '#38bdf8'],
          ['verifiedProblems', '2. Verified Problems', '#f97316'],
          ['aiPriority', '3. AI Priority', '#ef4444'],
          ['hotspots', '4. DBSCAN Hotspots', '#f43f5e'],
          ['assets', '5. Registered Assets', '#14b8a6'],
          ['proactive', '6. Proactive Inspections', '#a855f7'],
          ['assignedTasks', '7. Assigned Tasks', '#06b6d4'],
          ['repaired', '8. Repaired (Gray)', '#64748b'],
          ['silentZones', '9. Low-Coverage Zones', '#a855f7'],
        ]
          .map(
            ([k, lbl, col]) => `
            <button type="button" class="layer-chip ${mapLayersState[k] ? 'active' : ''}" data-layer="${k}">
              <span class="dot" style="background:${col};"></span>${lbl}
            </button>`
          )
          .join('')}
      </div>

      <div id="officerMapBanner" class="notice-banner notice-warn hidden" style="margin-bottom:8px;"></div>
      <div class="map-container ${expanded ? 'fullscreen-map' : ''}" id="officerGisMap"></div>

      <!-- Legend -->
      <div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:8px;font-size:11.5px;color:var(--text-secondary);">
        <span><span class="dot" style="background:#ef4444;"></span> Critical</span>
        <span><span class="dot" style="background:#f97316;"></span> High</span>
        <span><span class="dot" style="background:#eab308;"></span> Medium</span>
        <span><span class="dot" style="background:#22c55e;"></span> Low</span>
        <span><span class="dot" style="background:#64748b;"></span> Repaired / Resolved</span>
        <span><span class="dot" style="background:#a855f7;"></span> Proactive Inspection Recommendation (not confirmed defect)</span>
      </div>
    </div>

    ${
      !expanded
        ? `<div class="card">
            <strong style="font-size:14px;">Prioritized Maintenance Queue (Ranked by Safety & Urgency — Never Complaint Count)</strong>
            <div class="table-wrap" style="margin-top:8px;">
              <table class="data-table">
                <thead>
                  <tr><th>Code</th><th>Issue</th><th>Category</th><th>Reports</th><th>Priority</th><th>Days</th><th>Location Status</th></tr>
                </thead>
                <tbody id="dashQueueTbody"></tbody>
              </table>
            </div>
          </div>`
        : ''
    }
  `;

  await initOfficerLeafletMap();
  drawMapLayers();

  if (!expanded && cachedData.queue) {
    const all = [
      ...cachedData.queue.emergencyReview,
      ...cachedData.queue.incidentRepair,
      ...cachedData.queue.manualReview,
    ];
    const tbody = document.getElementById('dashQueueTbody');
    tbody.innerHTML = all
      .map(
        (i) => `
        <tr style="cursor:pointer;" data-row-inc="${i.id}">
          <td style="font-family:var(--font-mono);color:var(--accent-cyan);">${escapeHtml(i.incident_code)}</td>
          <td>${escapeHtml(i.title)}</td>
          <td>${escapeHtml(i.category)}</td>
          <td>${i.report_count}</td>
          <td>${priorityBadge(i.final_priority || 'Medium')}</td>
          <td>${i.days_unresolved ?? 0}d</td>
          <td>${escapeHtml(i.location_status)}</td>
        </tr>`
      )
      .join('');
    tbody.querySelectorAll('[data-row-inc]').forEach((tr) => {
      tr.addEventListener('click', () => inspectIncident(Number(tr.getAttribute('data-row-inc'))));
    });
  }

  document.getElementById('btnZoomIndia').onclick = () => mainMap.setView([21.5, 78.9], 5);
  document.getElementById('btnZoomKarnataka').onclick = () => mainMap.setView([14.5, 75.8], 7);
  document.getElementById('btnZoomWard').onclick = () => mainMap.setView([ward.center.lat, ward.center.lng], 15);
  document.getElementById('btnFullscreenMap').onclick = () => {
    const el = document.getElementById('officerGisMap');
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
  };
  document.getElementById('btnToggleSchematic').onclick = () => {
    mapLayersState.useSchematicFallback = !mapLayersState.useSchematicFallback;
    renderMapStage(stage, expanded);
  };

  document.getElementById('btnMapSearch').onclick = async () => {
    const q = document.getElementById('mapSearchInput').value.trim();
    if (q.length < 3) return;
    const res = await apiFetch(`/api/geocoding/search?q=${encodeURIComponent(q)}`);
    if (res.results && res.results.length > 0) {
      const first = res.results[0];
      mainMap.setView([first.latitude, first.longitude], 16);
    }
  };

  ['fltCategory', 'fltPriority', 'fltVerification'].forEach((id) => {
    document.getElementById(id).onchange = drawMapLayers;
  });

  stage.querySelectorAll('[data-layer]').forEach((chip) => {
    chip.onclick = () => {
      const key = chip.getAttribute('data-layer');
      mapLayersState[key] = !mapLayersState[key];
      chip.classList.toggle('active', mapLayersState[key]);
      drawMapLayers();
    };
  });
}

async function initOfficerLeafletMap() {
  const ward = cachedData.ward;
  if (mainMap) {
    mainMap.remove();
    mainMap = null;
  }
  try {
    mainMap = L.map('officerGisMap').setView([21.5, 78.9], 5);

    const wardOverviewPin = L.circleMarker([ward.center.lat, ward.center.lng], {
      radius: 10,
      color: '#14b8a6',
      weight: 2.5,
      fillColor: '#06b6d4',
      fillOpacity: 0.55,
    })
      .bindTooltip('Ward 42 Demo (Karnataka) — Click to explore ward')
      .addTo(mainMap);
    wardOverviewPin.on('click', () => {
      mainMap.setView([ward.center.lat, ward.center.lng], 15);
    });

    await attachPolicyCompliantBasemap(mainMap, ward, {
      preferredProvider: mapLayersState.useSchematicFallback ? 'schematic' : null,
      onStatusChange: (info) => {
        updateMapStatusBadge(info);
        const banner = document.getElementById('officerMapBanner');
        if (banner && info.status === 'schematic_fallback') {
          banner.textContent = info.message;
          banner.classList.remove('hidden');
        } else if (banner && info.status === 'ok') {
          banner.classList.add('hidden');
        }
      },
    });

    L.geoJSON(ward.boundaryGeojson, {
      style: { color: '#14b8a6', weight: 2.5, dashArray: '6 4', fillOpacity: 0.05 },
    })
      .bindTooltip('Ward 42 — Indiranagar-East Demo Ward (Fictional)')
      .addTo(mainMap);

    layerGroupRefs = {
      cluster: L.markerClusterGroup(),
      heat: null,
      overlay: L.layerGroup().addTo(mainMap),
    };
    mainMap.addLayer(layerGroupRefs.cluster);
  } catch (err) {
    const banner = document.getElementById('officerMapBanner');
    if (banner) {
      banner.textContent = `Map failed to initialize (${err.message}). Incident queue, inspector, and Google Maps links remain active.`;
      banner.classList.remove('hidden');
    }
  }
}

function drawMapLayers() {
  if (!mainMap || !cachedData.mapData) return;
  const layers = cachedData.mapData.layers;
  layerGroupRefs.cluster.clearLayers();
  layerGroupRefs.overlay.clearLayers();
  if (layerGroupRefs.heat) {
    mainMap.removeLayer(layerGroupRefs.heat);
    layerGroupRefs.heat = null;
  }

  const fCat = document.getElementById('fltCategory')?.value || '';
  const fPrio = document.getElementById('fltPriority')?.value || '';
  const fVer = document.getElementById('fltVerification')?.value || '';

  const matchFilter = (i) => {
    if (fCat && i.category !== fCat) return false;
    if (fPrio && i.final_priority !== fPrio) return false;
    if (fVer && i.evidence_status !== fVer) return false;
    return true;
  };

  const heatPoints = [];
  const addedIncidentIds = new Set();
  const addIncidentGroup = (list, forceColor = null) => {
    for (const i of list) {
      if (!matchFilter(i) || i.latitude == null || i.longitude == null) continue;
      if (addedIncidentIds.has(i.id)) continue;
      addedIncidentIds.add(i.id);
      const col = forceColor || priorityColorHex(i.final_priority, i.status);
      const marker = L.circleMarker([Number(i.latitude), Number(i.longitude)], {
        radius: i.final_priority === 'Critical' ? 10 : 8,
        color: '#ffffff',
        weight: 1.5,
        fillColor: col,
        fillOpacity: 0.9,
      });
      marker.bindTooltip(`${i.incident_code}: ${i.title} (${i.final_priority || i.status})`);
      marker.on('click', () => inspectIncident(i.id));
      layerGroupRefs.cluster.addLayer(marker);
      heatPoints.push([Number(i.latitude), Number(i.longitude), i.final_priority === 'Critical' ? 1.0 : 0.6]);
    }
  };

  if (mapLayersState.aiPriority) addIncidentGroup(layers.aiPriorityVisualization);
  if (mapLayersState.verifiedProblems) addIncidentGroup(layers.verifiedInfrastructureProblems);
  if (mapLayersState.citizenReported) addIncidentGroup(layers.citizenReportedIncidents);
  if (mapLayersState.repaired) addIncidentGroup(layers.previouslyRepairedInfrastructure, '#64748b');

  if (heatPoints.length > 0 && typeof L.heatLayer === 'function' && mapLayersState.hotspots) {
    layerGroupRefs.heat = L.heatLayer(heatPoints, { radius: 24, blur: 18 }).addTo(mainMap);
  }

  // Layer 4: DBSCAN Hotspot boundaries
  if (mapLayersState.hotspots && layers.geographicalHotspots && layers.geographicalHotspots.clusters) {
    for (const c of layers.geographicalHotspots.clusters) {
      L.circle([c.centroid.latitude, c.centroid.longitude], {
        radius: c.approx_radius_m,
        color: '#f43f5e',
        weight: 2,
        dashArray: '5 5',
        fillOpacity: 0.12,
      })
        .bindPopup(
          `<strong>DBSCAN Hotspot #${c.cluster_id}</strong><br/>${c.incident_count} distinct incidents: ${escapeHtml(c.incident_codes.join(', '))}<br/>${escapeHtml(c.suggested_action)}`
        )
        .addTo(layerGroupRefs.overlay);
    }
  }

  // Layer 5: Registered Assets
  if (mapLayersState.assets) {
    for (const a of layers.registeredInfrastructureAssets) {
      L.circleMarker([Number(a.latitude), Number(a.longitude)], {
        radius: 5,
        color: '#14b8a6',
        fillColor: '#14b8a6',
        fillOpacity: 0.55,
      })
        .bindPopup(`<strong>${escapeHtml(a.asset_code)}</strong>: ${escapeHtml(a.name)}`)
        .addTo(layerGroupRefs.overlay);
    }
  }

  // Layer 6: Proactive Inspection Recommendations (Purple — clearly distinct!)
  if (mapLayersState.proactive) {
    for (const a of layers.proactiveInspectionRecommendations) {
      L.circleMarker([Number(a.latitude), Number(a.longitude)], {
        radius: 9,
        color: '#e9d5ff',
        weight: 2,
        fillColor: '#a855f7',
        fillOpacity: 0.85,
      })
        .bindPopup(
          `<strong>Proactive Inspection Recommended</strong><br/>${escapeHtml(a.asset_code)} — ${escapeHtml(a.name)}<br/>Complaints: ${a.complaintCount} | Overdue: ${a.daysOverdue}d<br/><em>Not a confirmed defect</em>`
        )
        .addTo(layerGroupRefs.overlay);
    }
  }

  // Layer 7: Assigned Maintenance Tasks
  if (mapLayersState.assignedTasks) {
    for (const t of layers.assignedMaintenanceTasks) {
      if (t.latitude == null || t.longitude == null) continue;
      L.circleMarker([Number(t.latitude), Number(t.longitude)], {
        radius: 6,
        color: '#06b6d4',
        fillColor: '#06b6d4',
        fillOpacity: 0.8,
      })
        .bindPopup(`Task ${escapeHtml(t.crew_code)} (${escapeHtml(t.status)})`)
        .addTo(layerGroupRefs.overlay);
    }
  }

  // Layer 9: Areas with limited recent inspection coverage
  if (mapLayersState.silentZones) {
    for (const z of layers.limitedInspectionCoverageAreas) {
      if (!z.isSilentZone) continue;
      L.circle([z.center.lat, z.center.lng], {
        radius: 420,
        color: '#a855f7',
        weight: 1.5,
        dashArray: '4 6',
        fillOpacity: 0.08,
      })
        .bindPopup(
          `<strong>Limited Inspection Coverage Area</strong><br/>${escapeHtml(z.zoneName)}<br/>Overdue: ${z.overdueCount}/${z.totalAssets} assets`
        )
        .addTo(layerGroupRefs.overlay);
    }
  }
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
        <h2 style="margin:0;font-size:17px;">Incidents & Officer Telephone / Walk-In Intake</h2>
        <button class="btn btn-sm btn-primary" id="btnOfficerIntake">+ Register Phone / Walk-In Complaint</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Code</th><th>Title</th><th>Category</th><th>Queue</th><th>Priority</th><th>Evidence</th><th>Reports</th><th>Actions</th></tr>
          </thead>
          <tbody>
            ${all
              .map(
                (i) => `
              <tr>
                <td style="font-family:var(--font-mono);color:var(--accent-cyan);">${escapeHtml(i.incident_code)}</td>
                <td>${escapeHtml(i.title)}</td>
                <td>${escapeHtml(i.category)}</td>
                <td>${escapeHtml(i.workflow_queue)}</td>
                <td>${priorityBadge(i.final_priority || 'Pending')}</td>
                <td>${escapeHtml(i.evidence_status)}</td>
                <td>${i.report_count}</td>
                <td style="display:flex;gap:5px;">
                  <button class="btn btn-sm" data-view-inc="${i.id}">Inspect</button>
                  <button class="btn btn-sm" data-dup-inc="${i.id}" data-dup-code="${escapeHtml(i.incident_code)}">Duplicates</button>
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  stage.querySelectorAll('[data-view-inc]').forEach((b) => {
    b.onclick = () => inspectIncident(Number(b.getAttribute('data-view-inc')));
  });

  stage.querySelectorAll('[data-dup-inc]').forEach((b) => {
    b.onclick = async () => {
      const id = Number(b.getAttribute('data-dup-inc'));
      const code = b.getAttribute('data-dup-code');
      const res = await apiFetch(`/api/incidents/${id}/duplicates`);
      openModal(`
        <h3 style="margin-top:0;">Duplicate Suggestions for ${escapeHtml(code)}</h3>
        ${
          !res.candidates.length
            ? '<div style="color:var(--text-muted);">No strong duplicate candidates found.</div>'
            : res.candidates
                .map(
                  (c) => `
                <div class="card" style="background:var(--bg-navy);margin-bottom:8px;">
                  <strong>${escapeHtml(c.incidentCode)}</strong> — ${escapeHtml(c.title)} (Match: ${c.matchScore}%)
                  <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(c.reasons.join(' • '))}</div>
                  <button class="btn btn-sm btn-primary" style="margin-top:6px;" data-merge-target="${c.candidateId}">Merge into ${escapeHtml(code)}</button>
                </div>`
                )
                .join('')
        }
        <div style="text-align:right;margin-top:10px;"><button class="btn btn-sm" id="dupClose">Close</button></div>
      `);
      document.getElementById('dupClose').onclick = closeModal;
      document.querySelectorAll('[data-merge-target]').forEach((mb) => {
        mb.onclick = async () => {
          await apiFetch(`/api/incidents/${id}/merge`, {
            method: 'POST',
            body: JSON.stringify({
              duplicateIncidentId: Number(mb.getAttribute('data-merge-target')),
              justification: 'Confirmed duplicate report for same infrastructure defect.',
            }),
          });
          closeModal();
          await refreshAllData(refreshGlobalKpis);
          renderComplaintsStage(stage, refreshGlobalKpis);
        };
      });
    };
  });

  document.getElementById('btnOfficerIntake').onclick = () => {
    openModal(`
      <h3 style="margin-top:0;">Register Telephone / Walk-In Complaint</h3>
      <div class="grid-2">
        <div class="field-group"><label>Channel</label><select class="select" id="oiChan"><option value="phone_officer">Telephone Call</option><option value="walkin_officer">Walk-In Citizen</option></select></div>
        <div class="field-group"><label>Category</label><select class="select" id="oiCat"><option value="roads">Roads</option><option value="drainage">Drainage</option><option value="water_networks">Water</option><option value="streetlights">Streetlights</option><option value="public_buildings">Public Buildings</option><option value="other_unknown">Other / Unknown</option></select></div>
      </div>
      <div class="field-group"><label>Title</label><input class="input" id="oiTitle" required placeholder="Short issue summary"/></div>
      <div class="field-group"><label>Description</label><textarea class="textarea" id="oiDesc" rows="2" required></textarea></div>
      <div class="grid-2">
        <div class="field-group"><label>Landmark</label><input class="input" id="oiLand" placeholder="e.g. Near South Layout Temple"/></div>
        <div class="field-group"><label>Locality</label><input class="input" id="oiLoc" value="Peripheral Belt"/></div>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button class="btn btn-sm" id="oiCancel">Cancel</button>
        <button class="btn btn-sm btn-primary" id="oiSave">Register Complaint</button>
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
          locality: document.getElementById('oiLoc').value,
        }),
      });
      closeModal();
      await refreshAllData(refreshGlobalKpis);
      renderComplaintsStage(stage, refreshGlobalKpis);
    };
  };
}

function renderSilentZonesStage(stage, refreshGlobalKpis) {
  const s = cachedData.silent;
  const bldg = s.mandatoryDemoBuilding;
  stage.innerHTML = `
    <div class="notice-banner">${escapeHtml(s.disclaimer)}</div>

    ${
      bldg
        ? `<div class="card" style="border-color:rgba(168,85,247,0.55);background:rgba(168,85,247,0.08);">
            <div style="display:flex;justify-content:space-between;align-items:start;gap:12px;flex-wrap:wrap;">
              <div>
                <span class="badge badge-proactive">Mandatory Silent Zone Demo — Zero-Complaint Public Building</span>
                <h2 style="margin:8px 0 4px;font-size:17px;">${escapeHtml(bldg.asset_code)} — ${escapeHtml(bldg.name)}</h2>
                <p style="margin:0 0 6px;font-size:13px;color:var(--text-secondary);">
                  <strong>${escapeHtml(bldg.advisoryMessage)}</strong>
                </p>
                <div style="font-size:12px;color:var(--text-muted);">
                  Citizen Complaints: <strong>${bldg.complaintCount}</strong> |
                  Overdue by: <strong>${bldg.daysOverdue} days</strong> |
                  Previous Condition: <strong>${escapeHtml(bldg.previous_condition)}</strong> |
                  Data Completeness: <strong>${bldg.data_completeness_pct}%</strong>
                </div>
              </div>
              <button class="btn btn-primary btn-sm" data-sched-asset="${bldg.id}" data-sched-name="${escapeHtml(bldg.name)}">
                Schedule Proactive Inspection
              </button>
            </div>
          </div>`
        : ''
    }

    <div class="grid-3">
      ${s.zones
        .map(
          (z) => `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="font-size:13px;">${escapeHtml(z.zoneName)}</strong>
            ${z.isSilentZone ? '<span class="badge badge-proactive">Silent Zone</span>' : '<span class="badge badge-info">Monitored</span>'}
          </div>
          <div style="font-size:12px;color:var(--text-secondary);margin-top:8px;">
            Overdue Assets: <strong>${z.overdueCount} / ${z.totalAssets}</strong><br/>
            Zero-Complaint Overdue: <strong>${z.zeroComplaintOverdueCount}</strong><br/>
            Avg Data Completeness: <strong>${z.avgDataCompletenessPct}%</strong>
          </div>
        </div>`
        )
        .join('')}
    </div>

    <div class="card">
      <h3 style="margin:0 0 10px;font-size:15px;">Proactive Inspection Queue (${s.overdueAssets.length} Assets Requiring Attention)</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Asset</th><th>Category</th><th>Zone</th><th>Complaints</th><th>Overdue</th><th>Urgency Score</th><th>Status</th><th>Action</th></tr>
          </thead>
          <tbody>
            ${s.overdueAssets
              .map(
                (a) => `
              <tr>
                <td><strong>${escapeHtml(a.asset_code)}</strong><br/><span style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(a.name)}</span></td>
                <td>${escapeHtml(a.category)}</td>
                <td>${escapeHtml(a.zone_name)}</td>
                <td>${a.complaintCount}</td>
                <td>${a.daysOverdue}d</td>
                <td style="font-family:var(--font-mono);color:var(--prio-proactive);font-weight:700;">${a.urgencyScore}</td>
                <td><span class="badge badge-proactive">${escapeHtml(a.silentStatusCategory)}</span></td>
                <td>
                  ${
                    a.recommendation && a.recommendation.status === 'scheduled'
                      ? `<span class="badge badge-info">Scheduled (${escapeHtml(a.recommendation.scheduled_date)})</span>`
                      : `<button class="btn btn-sm btn-primary" data-sched-asset="${a.id}" data-sched-name="${escapeHtml(a.name)}">Schedule</button>`
                  }
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  stage.querySelectorAll('[data-sched-asset]').forEach((btn) => {
    btn.onclick = async () => {
      const assetId = Number(btn.getAttribute('data-sched-asset'));
      const crews = cachedData.crews ? cachedData.crews.crews : [];
      openModal(`
        <h3 style="margin-top:0;">Schedule Proactive Inspection</h3>
        <p style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(btn.getAttribute('data-sched-name'))}</p>
        <div class="field-group"><label>Scheduled Date</label><input class="input" id="prDate" type="date" value="${new Date(Date.now() + 86400000).toISOString().slice(0, 10)}"/></div>
        <div class="field-group"><label>Assign Crew</label><select class="select" id="prCrew">${crews.map((c) => `<option value="${c.id}">${escapeHtml(c.crew_code)} — ${escapeHtml(c.name)}</option>`).join('')}</select></div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="btn btn-sm" id="prCancel">Cancel</button>
          <button class="btn btn-sm btn-primary" id="prSave">Confirm Schedule</button>
        </div>
      `);
      document.getElementById('prCancel').onclick = closeModal;
      document.getElementById('prSave').onclick = async () => {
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
        renderSilentZonesStage(stage, refreshGlobalKpis);
      };
    };
  });
}

async function renderAssetsRegistryStage(stage, refreshGlobalKpis) {
  const data = await apiFetch('/api/assets');
  const assets = data.assets || [];

  stage.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        <div>
          <h2 style="margin:0;font-size:17px;">Infrastructure Digital Registry (${assets.length} Assets)</h2>
          <div style="font-size:12px;color:var(--text-muted);">
            Tracks asset age (when known), last inspection, completeness, and data reliability separately from risk.
          </div>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-sm" id="btnImportAssetCsv">Import CSV</button>
          <button class="btn btn-sm btn-primary" id="btnAddAsset">+ Register Asset</button>
        </div>
      </div>

      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Code & Name</th><th>Category</th><th>Zone</th><th>Install Year / Age</th><th>Last Inspected</th><th>Condition</th><th>Reliability</th><th>Coords</th></tr>
          </thead>
          <tbody>
            ${assets
              .map(
                (a) => `
              <tr>
                <td><strong>${escapeHtml(a.asset_code)}</strong><br/><span style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(a.name)}</span></td>
                <td>${escapeHtml(a.category)}</td>
                <td style="font-size:11.5px;">${escapeHtml(a.zone_name)}</td>
                <td>${a.installation_year ? `${a.installation_year} (${a.ageYears}y)` : '<span style="color:var(--text-muted);">Unknown</span>'}</td>
                <td>${a.last_inspection_date ? formatDate(a.last_inspection_date) : '<span class="badge badge-warn">Never</span>'}</td>
                <td>${escapeHtml(a.previous_condition)}</td>
                <td><span class="badge ${a.reliability.reliabilityCategory === 'Field verified' ? 'badge-low' : 'badge-warn'}">${escapeHtml(a.reliability.reliabilityCategory)}</span> (${a.reliability.completenessPct}%)</td>
                <td>${renderGoogleMapsButtons(a.latitude, a.longitude, 'Map')}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('btnAddAsset').onclick = () => {
    openModal(`
      <h3 style="margin-top:0;">Register Infrastructure Asset</h3>
      <div class="grid-2">
        <div class="field-group"><label>Category</label><select class="select" id="regACat"><option value="roads">Roads</option><option value="drainage">Drainage</option><option value="water_networks">Water Networks</option><option value="streetlights">Streetlights</option><option value="public_buildings">Public Buildings</option></select></div>
        <div class="field-group"><label>Zone</label><input class="input" id="regAZone" value="Zone C — Peripheral & Low-Reporting Belt"/></div>
      </div>
      <div class="field-group"><label>Asset Name</label><input class="input" id="regAName" required placeholder="e.g. Feeder Culvert East 9"/></div>
      <div class="grid-3">
        <div class="field-group"><label>Latitude</label><input class="input" id="regALat" type="number" step="0.000001" value="${cachedData.ward.center.lat}"/></div>
        <div class="field-group"><label>Longitude</label><input class="input" id="regALng" type="number" step="0.000001" value="${cachedData.ward.center.lng}"/></div>
        <div class="field-group"><label>Install Year (blank if unknown)</label><input class="input" id="regAYear" type="number" placeholder="unknown"/></div>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button class="btn btn-sm" id="regACancel">Cancel</button>
        <button class="btn btn-sm btn-primary" id="regASave">Save Asset</button>
      </div>
    `);
    document.getElementById('regACancel').onclick = closeModal;
    document.getElementById('regASave').onclick = async () => {
      await apiFetch('/api/assets', {
        method: 'POST',
        body: JSON.stringify({
          category: document.getElementById('regACat').value,
          zoneName: document.getElementById('regAZone').value,
          name: document.getElementById('regAName').value,
          latitude: Number(document.getElementById('regALat').value),
          longitude: Number(document.getElementById('regALng').value),
          installationYear: document.getElementById('regAYear').value || null,
        }),
      });
      closeModal();
      await refreshAllData(refreshGlobalKpis);
      await renderAssetsRegistryStage(stage, refreshGlobalKpis);
    };
  };

  document.getElementById('btnImportAssetCsv').onclick = () => {
    openModal(`
      <h3 style="margin-top:0;">Import Infrastructure Assets (CSV)</h3>
      <p style="font-size:12px;color:var(--text-muted);">Required columns: <code>asset_code,name,category,latitude,longitude</code> (optional: <code>zone_name,installation_year,previous_condition,essential_service_dependency</code>)</p>
      <textarea class="textarea" id="csvImportInput" rows="6">asset_code,name,category,latitude,longitude,zone_name,previous_condition,essential_service_dependency
AST-RD-099,Demo Sidewalk Segment 99,roads,12.9741,77.6462,Zone C — Peripheral & Low-Reporting Belt,unknown,moderate</textarea>
      <div id="csvImportMsg" class="notice-banner hidden" style="margin-top:8px;"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px;">
        <button class="btn btn-sm" id="csvCancel">Close</button>
        <button class="btn btn-sm btn-primary" id="csvRun">Validate & Import</button>
      </div>
    `);
    document.getElementById('csvCancel').onclick = closeModal;
    document.getElementById('csvRun').onclick = async () => {
      const res = await apiFetch('/api/assets/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText: document.getElementById('csvImportInput').value }),
      });
      const msg = document.getElementById('csvImportMsg');
      msg.textContent = `Imported: ${res.imported.length} | Skipped Duplicates: ${res.skippedDuplicates.length} | Errors: ${res.errors.length}`;
      msg.classList.remove('hidden');
      await refreshAllData(refreshGlobalKpis);
    };
  };
}

async function renderAiAnalysisStage(stage) {
  const [comp, modelHealth] = await Promise.all([
    apiFetch('/api/priority/models/comparison'),
    apiFetch('/api/priority/model-health'),
  ]);
  cachedData.comparison = comp;

  const stages = modelHealth.stages || {};

  stage.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:start;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
        <div>
          <h2 style="margin:0;font-size:17px;">Model Health & Validation Dashboard</h2>
          <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(modelHealth.algorithm)} — Version: <strong>${escapeHtml(modelHealth.version)}</strong></div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="badge badge-warn">${escapeHtml(modelHealth.realWorldValidationStatus)}</span>
          <button class="btn btn-sm btn-primary" id="btnRunModelTest">Run Model Test</button>
        </div>
      </div>

      <div class="grid-3" style="margin-bottom:10px;">
        <div class="card" style="background:var(--bg-navy);padding:10px;">
          <div style="font-size:11px;color:var(--text-muted);">Dataset & Training Status</div>
          <strong>${modelHealth.isSyntheticData ? 'Synthetic Dataset (Seed 42)' : 'Real Municipal Data'}</strong>
          <div style="font-size:11.5px;margin-top:4px;">
            Train: ${comp.data ? comp.data.split_sizes.train : '--'} | Test: ${comp.data ? comp.data.split_sizes.test : '--'}<br/>
            Last Trained: ${comp.data ? formatDate(comp.data.generated_at) : '--'}
          </div>
        </div>
        <div class="card" style="background:var(--bg-navy);padding:10px;">
          <div style="font-size:11px;color:var(--text-muted);">Pipeline Readiness Checklist</div>
          <div style="font-size:11.5px;margin-top:4px;">
            Model Trained: <strong>${stages.modelTrained ? 'Yes' : 'No'}</strong> | Loads: <strong>${stages.modelLoads ? 'Yes' : 'No'}</strong><br/>
            Integrated: <strong>Yes</strong> | Real-World Validated: <strong style="color:var(--prio-high);">Pending</strong>
          </div>
        </div>
        <div class="card" style="background:var(--bg-navy);padding:10px;">
          <div style="font-size:11px;color:var(--text-muted);">Live Inference Probe</div>
          <div id="modelTestResultBox" style="font-size:11.5px;margin-top:4px;">
            ${
              modelHealth.lastInferenceStats && modelHealth.lastInferenceStats.lastSuccessTimestamp
                ? `Last run: ${modelHealth.lastInferenceStats.lastLatencyMs}ms (${modelHealth.lastInferenceStats.lastTestResult?.predictedClass})`
                : 'Click "Run Model Test" to execute genuine inference.'
            }
          </div>
        </div>
      </div>
      <div class="notice-banner">${escapeHtml(modelHealth.limitations)}</div>
    </div>

    <div class="card">
      <h2 style="margin:0 0 6px;font-size:17px;">Random Forest vs Decision Tree Baseline (Held-Out Synthetic Evaluation)</h2>
      ${
        !comp.online || !comp.data
          ? '<div class="notice-banner notice-warn">FastAPI ML service is offline. Rule-based fallback active. Start uvicorn ml_service.app:app to view live model comparison & SHAP explainer.</div>'
          : `
          <div class="notice-banner" style="margin-bottom:12px;">${escapeHtml(comp.data.dataset_disclaimer)}</div>
          <div class="grid-2">
            <div><canvas id="modelCompCanvas" height="210"></canvas></div>
            <div>
              <strong style="font-size:13px;">Held-Out Test Split (${comp.data.split_sizes.test} / ${comp.data.split_sizes.total} records, group-isolated)</strong>
              <table class="data-table" style="margin-top:8px;">
                <thead><tr><th>Metric</th><th>Random Forest</th><th>Decision Tree</th></tr></thead>
                <tbody>
                  <tr><td>Accuracy</td><td>${(comp.data.random_forest.test.accuracy * 100).toFixed(2)}%</td><td>${(comp.data.decision_tree.test.accuracy * 100).toFixed(2)}%</td></tr>
                  <tr><td>Balanced Accuracy</td><td>${((comp.data.random_forest.test.balanced_accuracy || comp.data.random_forest.test.macro_recall) * 100).toFixed(2)}%</td><td>${((comp.data.decision_tree.test.balanced_accuracy || comp.data.decision_tree.test.macro_recall) * 100).toFixed(2)}%</td></tr>
                  <tr><td>Macro F1</td><td>${(comp.data.random_forest.test.macro_f1 * 100).toFixed(2)}%</td><td>${(comp.data.decision_tree.test.macro_f1 * 100).toFixed(2)}%</td></tr>
                  <tr><td>Critical Recall</td><td>${(comp.data.random_forest.test.critical_recall * 100).toFixed(2)}%</td><td>${(comp.data.decision_tree.test.critical_recall * 100).toFixed(2)}%</td></tr>
                </tbody>
              </table>
              <div style="font-size:11px;color:var(--text-muted);margin-top:6px;">
                Confusion Matrix (RF Test — Critical, High, Medium, Low): ${escapeHtml(JSON.stringify(comp.data.random_forest.test.confusion_matrix))}
              </div>
            </div>
          </div>
          <details style="margin-top:12px;font-size:12px;">
            <summary style="cursor:pointer;color:var(--accent-cyan);">Decision Tree Baseline Rules Preview (Depth <= 4)</summary>
            <pre style="background:var(--bg-navy);padding:10px;border-radius:6px;overflow-x:auto;font-size:11px;">${escapeHtml(comp.data.decision_tree.tree_rules_preview)}</pre>
          </details>`
      }
    </div>

    <div class="card">
      <h2 style="margin:0 0 6px;font-size:17px;">DBSCAN Spatial Hotspot Explorer (Haversine Distance in Radians)</h2>
      <p style="font-size:12.5px;color:var(--text-muted);margin:0 0 10px;">
        Clusters distinct verified/confirmed incidents (never duplicate reports or disputed locations).
      </p>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin-bottom:10px;">
        <div class="field-group" style="margin:0;"><label>Category Filter</label>
          <select class="select" id="dbCategory"><option value="">All Categories</option><option value="roads">Roads</option><option value="drainage">Drainage</option><option value="streetlights">Streetlights</option></select>
        </div>
        <div class="field-group" style="margin:0;"><label>Radius (km)</label><input class="input" id="dbEps" type="number" step="0.05" value="0.4" style="width:90px;"/></div>
        <div class="field-group" style="margin:0;"><label>Min Incidents</label><input class="input" id="dbMin" type="number" min="2" value="3" style="width:90px;"/></div>
        <button class="btn btn-primary btn-sm" id="btnRunDbscan">Run DBSCAN</button>
      </div>
      <div id="dbscanResultBox" style="font-size:12.5px;">Click Run DBSCAN to inspect spatial hotspots.</div>
    </div>
  `;

  document.getElementById('btnRunModelTest').onclick = async () => {
    const outBox = document.getElementById('modelTestResultBox');
    outBox.textContent = 'Executing live backend inference...';
    try {
      const res = await apiFetch('/api/priority/model-test', { method: 'POST', body: '{}' });
      outBox.innerHTML = `
        <strong>Output: ${escapeHtml(res.predictedClass)}</strong> (${res.latencyMs}ms, ${escapeHtml(res.modelVersion)})<br/>
        Mode: ${res.isFallbackMode ? 'Rule Fallback' : 'Live FastAPI RF+SHAP'}
      `;
    } catch (err) {
      outBox.textContent = `Test failed: ${err.message}`;
    }
  };

  if (comp.online && comp.data) {
    const rf = comp.data.random_forest.test;
    const dt = comp.data.decision_tree.test;
    const ctx = document.getElementById('modelCompCanvas').getContext('2d');
    if (comparisonChartInstance) comparisonChartInstance.destroy();
    comparisonChartInstance = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: ['Accuracy', 'Macro Precision', 'Macro Recall', 'Macro F1', 'Critical Recall'],
        datasets: [
          { label: 'Random Forest', data: [rf.accuracy, rf.macro_precision, rf.macro_recall, rf.macro_f1, rf.critical_recall], backgroundColor: '#14b8a6' },
          { label: 'Decision Tree', data: [dt.accuracy, dt.macro_precision, dt.macro_recall, dt.macro_f1, dt.critical_recall], backgroundColor: '#38bdf8' },
        ],
      },
      options: {
        scales: { y: { beginAtZero: true, max: 1.0, ticks: { color: '#94a3b8' } }, x: { ticks: { color: '#cbd5e1' } } },
        plugins: { legend: { labels: { color: '#f1f5f9' } } },
      },
    });
  }

  document.getElementById('btnRunDbscan').onclick = async () => {
    const cat = document.getElementById('dbCategory').value;
    const res = await apiFetch('/api/spatial/dbscan', {
      method: 'POST',
      body: JSON.stringify({
        categories: cat ? [cat] : [],
        epsKm: Number(document.getElementById('dbEps').value),
        minSamples: Number(document.getElementById('dbMin').value),
      }),
    });
    const box = document.getElementById('dbscanResultBox');
    if (!res.sufficient_data) {
      box.innerHTML = `<div class="notice-banner notice-warn">${escapeHtml(res.message)}</div>`;
      return;
    }
    box.innerHTML = `
      <div class="notice-banner" style="margin-bottom:8px;">${escapeHtml(res.disclaimer)}</div>
      ${res.clusters
        .map(
          (c) => `
        <div class="card" style="background:var(--bg-navy);margin-bottom:8px;">
          <strong>Cluster #${c.cluster_id}</strong> — ${c.incident_count} distinct incidents (${escapeHtml(c.incident_codes.join(', '))})
          <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">
            Categories: ${escapeHtml(JSON.stringify(c.category_distribution))} | Severities: ${escapeHtml(JSON.stringify(c.severity_distribution))}<br/>
            Recommended Action: ${escapeHtml(c.suggested_action)}
          </div>
        </div>`
        )
        .join('')}
    `;
  };
}

async function renderWhatIfStage(stage, refreshGlobalKpis) {
  stage.innerHTML = `
    <div class="card">
      <h2 style="margin:0 0 6px;font-size:17px;">Why This Site Before That One? — Interactive Priority Simulator</h2>
      <p style="margin:0 0 10px;font-size:13px;color:var(--text-secondary);">
        Compares <strong>INC-2026-001</strong> (Market Pothole, 12 citizen reports) vs <strong>INC-2026-002</strong> (Flooded Clinic Entrance, 1 citizen report).
        Simulations execute genuine ML + safety rules without modifying database records until explicitly confirmed.
      </p>
      <div class="notice-banner" style="margin-bottom:12px;border-color:var(--border-accent);">
        <strong>Deciding Question:</strong> "Does the clinic have another usable step-free entrance?"
      </div>

      <div class="field-group">
        <label>Select What-If Condition for Flooded Clinic Entrance (INC-2026-002)</label>
        <select class="select" id="whatIfCondition">
          <option value="alternative_entrance_unknown">Alternative entrance unknown</option>
          <option value="accessible_alternative_confirmed_open">Accessible alternative entrance confirmed open</option>
          <option value="alternative_entrance_stairs">Alternative entrance contains stairs</option>
          <option value="no_accessible_alternative">No accessible alternative</option>
          <option value="flooding_cleared_verified">Flooding cleared and verified</option>
        </select>
      </div>

      <div id="whatIfOutput" style="margin-top:12px;">Calculating simulation...</div>
    </div>
  `;

  async function runSim() {
    const conditionKey = document.getElementById('whatIfCondition').value;
    const sim = await apiFetch('/api/priority/what-if', {
      method: 'POST',
      body: JSON.stringify({
        incidentACode: 'INC-2026-001',
        incidentBCode: 'INC-2026-002',
        conditionKey,
      }),
    });

    const out = document.getElementById('whatIfOutput');
    out.innerHTML = `
      <div class="grid-2" style="margin-bottom:12px;">
        <div class="card" style="background:var(--bg-navy);">
          <div style="font-size:11.5px;color:var(--text-muted);">Incident A (12 Reports)</div>
          <strong>${escapeHtml(sim.incidentA.incidentCode)} — ${escapeHtml(sim.incidentA.title)}</strong>
          <div style="margin:6px 0;">Priority: ${priorityBadge(sim.incidentA.finalPriority)} | Rank Score: <span style="font-family:var(--font-mono);">${sim.incidentA.rankScore}</span></div>
          <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(sim.incidentA.recommendedAction)}</div>
        </div>

        <div class="card" style="background:var(--bg-navy);border-color:var(--border-accent);">
          <div style="font-size:11.5px;color:var(--text-muted);">Incident B (1 Report — Simulated: ${escapeHtml(sim.conditionLabel)})</div>
          <strong>${escapeHtml(sim.incidentBSimulated.incidentCode)} — ${escapeHtml(sim.incidentBSimulated.title)}</strong>
          <div style="margin:6px 0;">
            Previous: ${priorityBadge(sim.incidentBPrevious.finalPriority)} (${sim.incidentBPrevious.rankScore})
            &rarr;
            Simulated: ${priorityBadge(sim.incidentBSimulated.finalPriority)} (<span style="font-family:var(--font-mono);">${sim.incidentBSimulated.rankScore}</span>)
          </div>
          <div style="font-size:12px;color:var(--text-secondary);">
            ${
              sim.incidentBSimulated.safetyRulesTriggered.length > 0
                ? sim.incidentBSimulated.safetyRulesTriggered.map((r) => `• ${escapeHtml(r.effect)}`).join('<br/>')
                : escapeHtml(sim.incidentBSimulated.recommendedAction)
            }
          </div>
        </div>
      </div>

      <div class="card" style="background:var(--bg-navy);margin-bottom:12px;" id="queueTransitionCard">
        <strong>Queue Ranking Transition (${sim.rankingShifted ? 'ORDER CHANGED' : 'ORDER PRESERVED'})</strong>
        <div class="grid-2" style="margin-top:8px;">
          <div>
            <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:4px;">Before Simulation</div>
            ${sim.queueOrderBefore.map((x, idx) => `<div style="padding:5px 8px;border:1px solid var(--border-subtle);border-radius:6px;margin-bottom:4px;">#${idx + 1} ${escapeHtml(x.incidentCode)} ${priorityBadge(x.finalPriority)} (${x.rankScore})</div>`).join('')}
          </div>
          <div>
            <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:4px;">After Simulation</div>
            ${sim.queueOrderAfter.map((x, idx) => `<div class="sim-rank-item" style="padding:5px 8px;border:1px solid var(--border-accent);border-radius:6px;margin-bottom:4px;">#${idx + 1} ${escapeHtml(x.incidentCode)} ${priorityBadge(x.finalPriority)} (${x.rankScore})</div>`).join('')}
          </div>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <span style="font-size:12px;color:var(--text-muted);">Database untouched (read-only simulation). Require officer confirmation to persist verified observation:</span>
        <button class="btn btn-primary btn-sm" id="btnConfirmWhatIf">Confirm & Save Verified Observation</button>
      </div>
    `;

    if (window.gsap && !document.body.classList.contains('reduced-motion')) {
      window.gsap.from('.sim-rank-item', { x: -16, opacity: 0.2, duration: 0.35, stagger: 0.08 });
    }

    document.getElementById('btnConfirmWhatIf').onclick = async () => {
      const note = window.prompt('Enter verification note confirming this clinic entrance observation:');
      if (!note || note.trim().length < 5) return;
      await apiFetch('/api/priority/what-if/apply', {
        method: 'POST',
        body: JSON.stringify({ incidentCode: 'INC-2026-002', conditionKey, confirmationNote: note }),
      });
      await refreshAllData(refreshGlobalKpis);
      await runSim();
    };
  }

  // Append Hypothetical Ward-Level What-If Scenario Explorer
  stage.insertAdjacentHTML(
    'beforeend',
    `
    <div class="card">
      <h3 style="margin:0 0 6px;font-size:16px;">Hypothetical Ward Scenario Simulator (Stress Test Without Modifying Records)</h3>
      <p style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted);">
        Explore hypothetical rainfall, budget, workforce, deterioration, and equipment scenarios. Results are labelled hypothetical and are not live sensor measurements.
      </p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;margin-bottom:10px;">
        <div class="field-group" style="margin:0;">
          <label>Hypothetical Scenario</label>
          <select class="select" id="hypScenarioType">
            <option value="heavy_rainfall">Heavy Rainfall Event</option>
            <option value="reduced_workforce">Reduced Workforce (50% Hours)</option>
            <option value="reduced_budget">Reduced Budget (INR 20,000 Demo Cap)</option>
            <option value="new_deterioration">New Infrastructure Deterioration</option>
            <option value="increased_usage">Increased Public Usage</option>
            <option value="overdue_inspections">Overdue Backlog (+21 Days)</option>
            <option value="equipment_unavailable">Electrical & Water Equipment Unavailable</option>
          </select>
        </div>
        <button class="btn btn-primary btn-sm" id="btnRunHypScenario">Run Hypothetical Scenario</button>
      </div>
      <div id="hypScenarioOutput" style="font-size:12.5px;">Select a scenario and click Run Hypothetical Scenario.</div>
    </div>
    `
  );

  document.getElementById('btnRunHypScenario').onclick = async () => {
    const out = document.getElementById('hypScenarioOutput');
    out.textContent = 'Running hypothetical simulation...';
    const res = await apiFetch('/api/priority/what-if/scenario', {
      method: 'POST',
      body: JSON.stringify({ scenarioType: document.getElementById('hypScenarioType').value }),
    });
    out.innerHTML = `
      <div class="notice-banner notice-warn" style="margin-bottom:8px;">${escapeHtml(res.hypotheticalWarning)}</div>
      <div class="grid-2" style="margin-bottom:8px;">
        <div class="card" style="background:var(--bg-navy);padding:10px;">
          <strong>Resource Impact (${escapeHtml(res.scenarioLabel)})</strong>
          <div style="font-size:12px;margin-top:4px;">
            Baseline Scheduled: ${res.baselineResources.selectedCount} (Deferred: ${res.baselineResources.deferredCount})<br/>
            Simulated Scheduled: <strong>${res.simulatedResources.selectedTasks.length}</strong> | Newly Deferred/Escalated: <strong style="color:var(--prio-critical);">${res.simulatedResources.deferredTasks.length}</strong><br/>
            Remaining Budget: INR ${Number(res.simulatedResources.remainingBudgetInr).toLocaleString('en-IN')} | Unaddressed Critical: <strong>${res.simulatedResources.unaddressedCriticalCount}</strong>
          </div>
        </div>
        <div class="card" style="background:var(--bg-navy);padding:10px;">
          <strong>Priority Shifts (${res.priorityChanges.filter((c) => c.changed).length} changed)</strong>
          <div style="font-size:11.5px;margin-top:4px;max-height:110px;overflow-y:auto;">
            ${res.priorityChanges.slice(0, 6).map((c) => `<div>${escapeHtml(c.incidentCode)}: ${escapeHtml(c.originalPriority)} &rarr; <strong>${escapeHtml(c.simulatedPriority)}</strong> (${escapeHtml(c.reason)})</div>`).join('')}
          </div>
        </div>
      </div>
    `;
  };

  document.getElementById('whatIfCondition').onchange = runSim;
  await runSim();
}

async function renderCrewsStage(stage, refreshGlobalKpis, budgetCapInr = null) {
  const data = cachedData.crews;
  const sched = await apiFetch('/api/crews/schedule-recommendations', {
    method: 'POST',
    body: JSON.stringify({ budgetLimitInr: budgetCapInr }),
  });

  stage.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
        <h2 style="margin:0;font-size:17px;">Budget-Aware Crew & Resource Planning</h2>
        <div style="display:flex;gap:6px;align-items:center;">
          <label style="font-size:12px;">Demo Budget Cap (INR):</label>
          <input class="input" id="crewBudgetCap" type="number" style="width:120px;" value="${budgetCapInr ?? ''}" placeholder="Unlimited"/>
          <button class="btn btn-sm btn-primary" id="btnRecalcBudget">Re-plan</button>
        </div>
      </div>
      <div class="notice-banner" style="margin-bottom:10px;">
        Selected Tasks: <strong>${sched.selectedTasks.length}</strong> | Deferred/Escalated: <strong>${sched.deferredTasks.length}</strong> |
        Estimated Cost: <strong>INR ${Number(sched.totalEstimatedCostInr).toLocaleString('en-IN')}</strong> |
        Remaining Budget: <strong>INR ${Number(sched.remainingBudgetInr).toLocaleString('en-IN')}</strong> |
        Remaining Crew Hours: <strong>${sched.remainingHours}h</strong>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Crew</th><th>Specialty</th><th>Lead Worker</th><th>Status</th><th>Budget (INR)</th><th>Toggle</th></tr></thead>
          <tbody>
            ${data.crews
              .map(
                (c) => `
              <tr>
                <td><strong>${escapeHtml(c.crew_code)}</strong><br/><span style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(c.name)}</span></td>
                <td>${escapeHtml(c.specialty_category)}</td>
                <td>${escapeHtml(c.lead_worker_name || 'Unassigned')}</td>
                <td><span class="badge ${c.status === 'available' ? 'badge-low' : 'badge-warn'}">${escapeHtml(c.status)}</span></td>
                <td>${Number(c.available_budget_inr).toLocaleString('en-IN')}</td>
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
    </div>

    <div class="card">
      <h3 style="margin:0 0 6px;font-size:15px;">Greedy Resource Scheduler (Emergencies Never Delayed for Travel Batching)</h3>
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">${escapeHtml(sched.disclaimer)}</div>
      ${
        sched.escalations.length > 0
          ? `<div class="notice-banner notice-danger" style="margin-bottom:10px;">
              <strong>Resource Unavailable Escalations (${sched.escalations.length}):</strong>
              ${sched.escalations.map((e) => `<div>• <strong>${escapeHtml(e.incidentCode)}</strong> (${escapeHtml(e.finalPriority)}): ${escapeHtml(e.reason)} — ${escapeHtml(e.recommendedEscalation)}</div>`).join('')}
            </div>`
          : ''
      }
      <div style="display:flex;flex-direction:column;gap:6px;">
        ${sched.recommendations
          .map(
            (r) => `
          <div style="padding:8px 10px;border:1px solid var(--border-subtle);border-radius:6px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div>
              <strong>${escapeHtml(r.incidentCode)}</strong> &rarr; <strong>${escapeHtml(r.crewCode)}</strong> (${r.distanceKm ?? '?'} km, ~${r.estimatedHours}h, INR ${r.estimatedCostInr})
              <div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(r.schedulingNote)}</div>
            </div>
            <button class="btn btn-sm btn-primary" data-quick-assign="${r.incidentId}" data-quick-crew="${r.crewId}">Dispatch</button>
          </div>`
          )
          .join('')}
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 8px;font-size:15px;">Repairs Awaiting Ward Officer Verification</h3>
      ${
        !data.pendingRepairs.length
          ? '<div style="color:var(--text-muted);">No repair records yet.</div>'
          : data.pendingRepairs
              .map(
                (rr) => `
              <div class="card" style="background:var(--bg-navy);margin-bottom:8px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <strong>${escapeHtml(rr.incident_code)} — ${escapeHtml(rr.incident_title)}</strong>
                  <span class="badge ${rr.verification_status === 'pending' ? 'badge-warn' : 'badge-low'}">${escapeHtml(rr.verification_status)}</span>
                </div>
                <div style="font-size:12px;color:var(--text-secondary);margin:4px 0;">
                  Worker: ${escapeHtml(rr.worker_name)} | Condition: ${escapeHtml(rr.field_condition_notes)}<br/>
                  Repair Summary: ${escapeHtml(rr.repair_summary)}
                </div>
                ${
                  rr.verification_status === 'pending'
                    ? `<div style="display:flex;gap:8px;margin-top:8px;">
                        <button class="btn btn-sm btn-primary" data-verify-repair="${rr.id}" data-dec="approved">Approve & Close</button>
                        <button class="btn btn-sm btn-danger" data-verify-repair="${rr.id}" data-dec="rejected">Reject & Reopen</button>
                      </div>`
                    : ''
                }
              </div>`
              )
              .join('')
      }
    </div>
  `;

  document.getElementById('btnRecalcBudget').onclick = async () => {
    const val = document.getElementById('crewBudgetCap').value.trim();
    await renderCrewsStage(stage, refreshGlobalKpis, val ? Number(val) : null);
  };

  stage.querySelectorAll('[data-crew-status]').forEach((sel) => {
    sel.onchange = async () => {
      await apiFetch(`/api/crews/${sel.getAttribute('data-crew-status')}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: sel.value }),
      });
      await refreshAllData(refreshGlobalKpis);
      await renderCrewsStage(stage, refreshGlobalKpis);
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
      await renderCrewsStage(stage, refreshGlobalKpis);
    };
  });

  stage.querySelectorAll('[data-verify-repair]').forEach((btn) => {
    btn.onclick = async () => {
      const dec = btn.getAttribute('data-dec');
      const notes = window.prompt(`Enter officer verification notes (${dec}):`, 'Verified on site / evidence reviewed.');
      if (!notes || notes.trim().length < 4) return;
      await apiFetch(`/api/crews/repairs/${btn.getAttribute('data-verify-repair')}/verify`, {
        method: 'POST',
        body: JSON.stringify({ decision: dec, notes }),
      });
      await refreshAllData(refreshGlobalKpis);
      await renderCrewsStage(stage, refreshGlobalKpis);
    };
  });
}

async function renderAuditStage(stage) {
  const [acc, logs, remData] = await Promise.all([
    apiFetch('/api/audit/accountability'),
    apiFetch('/api/audit/logs'),
    apiFetch('/api/reminders'),
  ]);

  stage.innerHTML = `
    <div class="notice-banner">${escapeHtml(acc.notice)}</div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <h2 style="margin:0;font-size:17px;">Persistent Escalation & Inspection Reminders (${remData.reminders.length})</h2>
        <button class="btn btn-sm" id="btnEvalReminders">Re-evaluate Reminders</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${
          remData.reminders.length === 0
            ? '<div style="color:var(--text-muted);">No active reminders.</div>'
            : remData.reminders
                .map(
                  (r) => `
                <div style="padding:8px 10px;border-left:3px solid ${r.severity === 'critical' || r.severity === 'high' ? '#ef4444' : '#eab308'};background:var(--bg-navy);border-radius:4px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <div>
                    <strong>${escapeHtml(r.title)}</strong> <span class="badge badge-info">${escapeHtml(r.reminder_type)}</span>
                    <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(r.detail)}</div>
                  </div>
                  ${r.status === 'active' ? `<button class="btn btn-sm" data-ack-rem="${r.id}">Acknowledge</button>` : '<span class="badge badge-low">Acknowledged</span>'}
                </div>`
                )
                .join('')
        }
      </div>
    </div>

    <div class="card">
      <h2 style="margin:0 0 8px;font-size:17px;">Accountability & Fairness Review Alerts (${acc.alerts.length})</h2>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${acc.alerts
          .map(
            (a) => `
          <div style="padding:8px 10px;border-left:3px solid ${a.severity === 'critical' || a.severity === 'high' ? '#ef4444' : '#eab308'};background:var(--bg-navy);border-radius:4px;">
            <strong>${escapeHtml(a.title)}</strong> <span class="badge badge-info">${escapeHtml(a.type)}</span>
            <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(a.detail)}</div>
          </div>`
          )
          .join('')}
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 8px;font-size:15px;">Immutable Audit Trail (Latest 100 Events)</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead>
          <tbody>
            ${logs.logs
              .map(
                (l) => `
              <tr>
                <td style="font-size:11.5px;">${formatDate(l.created_at)}</td>
                <td>${escapeHtml(l.actor_name || 'System')} (${escapeHtml(l.actor_role)})</td>
                <td style="font-family:var(--font-mono);font-size:11.5px;">${escapeHtml(l.action_type)}</td>
                <td>${escapeHtml(l.entity_type)} #${l.entity_id ?? ''}</td>
                <td style="font-size:11.5px;color:var(--text-muted);max-width:260px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(typeof l.details_json === 'string' ? l.details_json : JSON.stringify(l.details_json || {}))}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  document.getElementById('btnEvalReminders').onclick = async () => {
    await apiFetch('/api/reminders/evaluate', { method: 'POST', body: '{}' });
    await renderAuditStage(stage);
  };
  stage.querySelectorAll('[data-ack-rem]').forEach((b) => {
    b.onclick = async () => {
      await apiFetch(`/api/reminders/${b.getAttribute('data-ack-rem')}/acknowledge`, { method: 'POST', body: '{}' });
      await renderAuditStage(stage);
    };
  });
}
