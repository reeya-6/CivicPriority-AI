import {
  apiFetch,
  escapeHtml,
  priorityBadge,
  priorityColorHex,
  formatDate,
  openModal,
  closeModal,
  openCaseDrawer,
  closeCaseDrawer,
  animateCounter,
} from './api.js';
import { createWardMap, renderGoogleMapsButtons } from './mapProvider.js';
import { updateMapStatusBadge } from './app.js';
import { t, categoryLabel, statusLabel, applyStaticTranslations, onLangChange } from './i18n.js';

let activeSection = 'dashboard';
let selectedIncidentId = null;
let overviewViewMode = 'list'; // 'list' | 'map'
let mainMap = null;
let overviewMap = null;
let shapChartInstance = null;
let cachedData = {
  ward: null,
  queue: null,
  mapData: null,
  silent: null,
  crews: null,
  kpi: null,
};

const NAV_ITEMS = [
  { id: 'dashboard', labelKey: 'nav_overview', icon: 'LayoutDashboard' },
  { id: 'complaints', labelKey: 'nav_complaints', icon: 'Inbox' },
  { id: 'map', labelKey: 'nav_map', icon: 'MapPin' },
  { id: 'preventive', labelKey: 'nav_preventive', icon: 'ShieldAlert' },
  { id: 'assets', labelKey: 'nav_assets', icon: 'Building2' },
  { id: 'workers', labelKey: 'nav_workers', icon: 'HardHat' },
  { id: 'reports', labelKey: 'nav_reports', icon: 'BarChart3' },
];

const SECONDARY_ITEMS = [
  { id: 'budget', labelKey: 'nav_budget', icon: 'Wallet' },
  { id: 'audit', labelKey: 'nav_audit', icon: 'History' },
  { id: 'whatif', labelKey: 'nav_whatif', icon: 'SlidersHorizontal' },
  { id: 'reminders', labelKey: 'nav_reminders', icon: 'Bell' },
];

function parseJsonSafe(v, fb) {
  if (!v) return fb;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch (_e) {
    return fb;
  }
}

function renderLucideIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function priorityBorderClass(priority) {
  switch (priority) {
    case 'Critical':
      return 'prio-critical';
    case 'High':
      return 'prio-high';
    case 'Medium':
      return 'prio-medium';
    case 'Low':
      return 'prio-low';
    default:
      return 'prio-manual';
  }
}

function humanStatusLabel(status) {
  return statusLabel(status);
}

function computeBlockedOrDeferredCount(queue) {
  if (!queue) return 0;
  const active = [
    ...(queue.emergencyReview || []),
    ...(queue.incidentRepair || []),
    ...(queue.manualReview || []),
  ];
  return active.filter(
    (i) =>
      Number(i.deferral_count) > 0 ||
      i.status === 'reopened' ||
      i.status === 'deferred' ||
      i.workflow_queue === 'manual_review' ||
      i.evidence_status === 'conflicting'
  ).length;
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

function buildWorkflowTimelineHtml(inc) {
  const status = inc.status || 'submitted';
  const order = ['submitted', 'triaged', 'assigned', 'in_progress', 'repair_submitted', 'verified_resolved'];
  const currentIdx = Math.max(0, order.indexOf(status === 'reopened' ? 'assigned' : status));
  const stages = [
    { key: 'submitted', title: t('tl_logged'), detail: inc.reported_at ? formatDate(inc.reported_at) : '—' },
    {
      key: 'triaged',
      title: t('tl_triage'),
      detail: `${inc.final_priority || 'Medium'} (${inc.is_fallback_mode ? t('ml_fallback') : 'Random Forest + Safety Rules'})`,
    },
    { key: 'assigned', title: t('tl_crew'), detail: status === 'submitted' || status === 'triaged' ? statusLabel('under_review') : statusLabel('assigned') },
    { key: 'repair_submitted', title: t('tl_repair'), detail: ['repair_submitted', 'verified_resolved'].includes(status) ? statusLabel('repair_submitted') : '—' },
    { key: 'verified_resolved', title: t('tl_verify'), detail: status === 'verified_resolved' ? `${statusLabel('verified_resolved')} ${inc.resolved_at ? `(${formatDate(inc.resolved_at)})` : ''}` : statusLabel('awaiting_verification') },
  ];

  return `
    <div class="v-timeline">
      ${stages
        .map((st, idx) => {
          const stOrder = order.indexOf(st.key);
          const isDone = status === 'verified_resolved' ? true : stOrder < currentIdx;
          const isCurr = !isDone && (stOrder === currentIdx || (status === 'in_progress' && st.key === 'assigned'));
          return `
            <div class="v-timeline-item ${isDone ? 'done' : isCurr ? 'current' : ''}">
              <div class="v-timeline-dot"></div>
              <div style="font-size:13px;font-weight:600;color:var(--text-primary);">${escapeHtml(st.title)}</div>
              <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(st.detail)}</div>
            </div>`;
        })
        .join('')}
    </div>
  `;
}

export async function mountOfficerCommandCenter(mountEl, _user, ward, refreshGlobalKpis) {
  cachedData.ward = ward;

  mountEl.innerHTML = `
    <div class="command-layout no-right-drawer" id="commandLayout">
      <nav class="left-nav" id="leftNav" aria-label="Officer navigation">
        <div class="nav-section-title" data-i18n="nav_section_cmd">Command Workspace</div>
        ${NAV_ITEMS.map(
          (n) => `
          <button class="nav-item ${n.id === activeSection ? 'active' : ''}" data-nav="${n.id}" data-i18n-title="${n.labelKey}">
            <i data-lucide="${n.icon}" style="width:17px;height:17px;flex-shrink:0;"></i>
            <span class="nav-label" data-i18n="${n.labelKey}">${escapeHtml(t(n.labelKey))}</span>
          </button>`
        ).join('')}

        <div class="nav-divider"></div>

        <details id="navSecondaryGroup">
          <summary class="nav-item" style="list-style:none;" data-i18n-title="nav_more_tools">
            <i data-lucide="FolderKanban" style="width:17px;height:17px;flex-shrink:0;"></i>
            <span class="nav-label" data-i18n="nav_more_tools">Planning & Audit Tools</span>
          </summary>
          <div style="display:flex;flex-direction:column;gap:3px;padding-left:6px;margin-top:4px;">
            ${SECONDARY_ITEMS.map(
              (n) => `
              <button class="nav-item ${n.id === activeSection ? 'active' : ''}" data-nav="${n.id}" data-i18n-title="${n.labelKey}">
                <i data-lucide="${n.icon}" style="width:16px;height:16px;flex-shrink:0;"></i>
                <span class="nav-label" data-i18n="${n.labelKey}">${escapeHtml(t(n.labelKey))}</span>
              </button>`
            ).join('')}
          </div>
        </details>

        <div style="margin-top:auto;display:flex;flex-direction:column;gap:4px;">
          <div class="nav-divider"></div>
          <a class="nav-item" href="/index.html" data-i18n-title="btn_home">
            <i data-lucide="Home" style="width:17px;height:17px;flex-shrink:0;"></i>
            <span class="nav-label" data-i18n="btn_home">Home</span>
          </a>
        </div>
      </nav>

      <section class="center-stage" id="officerCenterStage">
        <div class="card">
          <div class="skeleton-line" style="width:36%;margin-bottom:12px;"></div>
          <div class="skeleton-line" style="width:88%;margin-bottom:8px;"></div>
          <div class="skeleton-line" style="width:72%;"></div>
        </div>
      </section>
    </div>
  `;

  renderLucideIcons();
  applyStaticTranslations(mountEl);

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

  onLangChange(async () => {
    if (!document.getElementById('officerCenterStage')) return;
    applyStaticTranslations(mountEl);
    await renderActiveSection(refreshGlobalKpis);
    const drawerOpen = document.getElementById('caseDrawer')?.classList.contains('open');
    if (drawerOpen && selectedIncidentId) {
      await inspectIncident(selectedIncidentId, { openDrawer: true });
    }
  });
}

async function refreshAllData(refreshGlobalKpis) {
  const [queue, mapData, silent, crews, kpi] = await Promise.all([
    apiFetch('/api/priority/queue'),
    apiFetch('/api/spatial/map-layers'),
    apiFetch('/api/proactive/silent-zones'),
    apiFetch('/api/crews'),
    apiFetch('/api/dashboard/summary'),
  ]);
  cachedData.queue = queue;
  cachedData.mapData = mapData;
  cachedData.silent = silent;
  cachedData.crews = crews;
  cachedData.kpi = kpi;
  if (refreshGlobalKpis) await refreshGlobalKpis();

  if (!selectedIncidentId) {
    const first = (queue.emergencyReview && queue.emergencyReview[0]) || (queue.incidentRepair && queue.incidentRepair[0]);
    if (first) selectedIncidentId = first.id;
  }
}

export async function inspectIncident(incidentId, { openDrawer = false, triggerEl = null } = {}) {
  selectedIncidentId = incidentId;

  // Highlight selected queue card if visible
  document.querySelectorAll('.queue-card[data-dash-inc]').forEach((el) => {
    el.classList.toggle('selected', Number(el.getAttribute('data-dash-inc')) === Number(incidentId));
  });

  const panel = document.getElementById('inspectorPanel');
  if (panel) {
    panel.innerHTML = `
      <div class="skeleton-line" style="width:45%;margin-bottom:10px;"></div>
      <div class="skeleton-line" style="width:90%;margin-bottom:8px;"></div>
      <div class="skeleton-line" style="width:75%;"></div>
    `;
  }

  const data = await apiFetch(`/api/incidents/${incidentId}`);
  const inc = data.incident;
  const safetyRules = parseJsonSafe(inc.safety_rules_triggered_json, []);
  const shapObj = parseJsonSafe(inc.shap_values_json, null);
  const trace = parseJsonSafe(inc.decision_trace_json, []);
  const obs = parseJsonSafe(inc.observations_json, {});
  const reasons = buildPlainEnglishReasons(inc, safetyRules, shapObj, data.reliability);

  const displayPriority =
    data.reliability && data.reliability.reliabilityCategory === 'Insufficient information' && !safetyRules.length
      ? 'Insufficient Information'
      : inc.final_priority || 'Medium';

  const freshPanel = document.getElementById('inspectorPanel');
  if (freshPanel && freshPanel.isConnected) {
    freshPanel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:start;gap:10px;margin-bottom:10px;">
        <div>
          <div style="font-family:var(--font-mono);font-size:12px;color:var(--accent-hover);font-weight:600;">${escapeHtml(inc.incident_code)}</div>
          <h3 style="margin:3px 0 4px;font-size:16.5px;line-height:1.3;">${escapeHtml(inc.title)}</h3>
          <div style="font-size:12px;color:var(--text-secondary);">
            ${escapeHtml(inc.landmark || inc.nearby_address || 'Ward 42 Demo')} • ${escapeHtml(t('th_status'))}: <strong>${escapeHtml(humanStatusLabel(inc.status))}</strong>
          </div>
        </div>
        ${priorityBadge(displayPriority, inc.status)}
      </div>

      <div class="card" style="background:var(--surface-secondary);padding:14px;margin-bottom:12px;border-left:4px solid ${priorityColorHex(displayPriority, inc.status)};">
        <div style="font-size:13px;font-weight:700;color:var(--primary);margin-bottom:6px;">${escapeHtml(t('why_this_rank'))}</div>
        <ul style="margin:0 0 10px 18px;padding:0;font-size:13px;color:var(--text-primary);">
          ${reasons.map((r) => `<li style="margin-bottom:5px;">${escapeHtml(r)}</li>`).join('')}
        </ul>
        <div style="font-size:12.5px;padding-top:8px;border-top:1px solid var(--border);color:var(--text-primary);">
          <strong>${escapeHtml(t('lbl_rec_next_action'))}</strong> ${escapeHtml(inc.recommended_action || 'Inspect and repair.')}
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
        <button class="btn btn-primary" style="flex:1;" id="btnAssignThisIncident">${escapeHtml(t('btn_assign_worker'))}</button>
        <button class="btn" id="btnOpenCaseDrawer">${escapeHtml(t('btn_open_drawer'))}</button>
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">
        ${renderGoogleMapsButtons(inc.latitude, inc.longitude, inc.location_status === 'approximate_location')}
      </div>

      <details style="font-size:12.5px;border-top:1px solid var(--border);padding-top:10px;">
        <summary style="cursor:pointer;color:var(--accent-hover);font-weight:600;">${escapeHtml(t('lbl_tech_shap'))}</summary>
        <div style="margin-top:10px;display:flex;flex-direction:column;gap:10px;">
          <div style="font-size:12px;color:var(--text-secondary);">
            ${inc.is_fallback_mode ? escapeHtml(t('ml_fallback')) : 'Random Forest + Safety Rules'} |
            Reports: ${inc.report_count} | ${inc.days_unresolved ?? 0} ${escapeHtml(t('lbl_days'))}
          </div>
          ${
            shapObj && shapObj.contributions
              ? '<canvas id="shapInspectorCanvas" height="150"></canvas>'
              : '<div style="font-size:12px;color:var(--text-muted);">SHAP explanation available when ML service is active.</div>'
          }
          <button class="btn btn-sm" id="btnOverrideThisIncident">${escapeHtml(t('btn_override_prio'))}</button>
          <ol style="margin:2px 0 0 16px;padding:0;font-size:11.5px;color:var(--text-secondary);">
            ${trace.map((t) => `<li style="margin-bottom:3px;"><strong>${escapeHtml(t.name)}:</strong> ${escapeHtml(t.summary)}</li>`).join('')}
          </ol>
        </div>
      </details>
    `;

    if (shapObj && shapObj.contributions) {
      const top = shapObj.contributions.slice(0, 5);
      const canvas = freshPanel.querySelector('#shapInspectorCanvas');
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (shapChartInstance) shapChartInstance.destroy();
        shapChartInstance = new Chart(ctx, {
          type: 'bar',
          data: {
            labels: top.map((c) => `${c.label}`),
            datasets: [
              {
                label: 'SHAP Impact',
                data: top.map((c) => c.shap_contribution),
                backgroundColor: top.map((c) => (c.shap_contribution >= 0 ? '#DC2626' : '#0E9AA7')),
              },
            ],
          },
          options: { indexAxis: 'y', plugins: { legend: { display: false } } },
        });
      }
    }

    const assignBtn = freshPanel.querySelector('#btnAssignThisIncident');
    const overrideBtn = freshPanel.querySelector('#btnOverrideThisIncident');
    const drawerBtn = freshPanel.querySelector('#btnOpenCaseDrawer');
    if (assignBtn) assignBtn.onclick = () => openAssignModal(inc);
    if (overrideBtn) overrideBtn.onclick = () => openOverrideModal(inc);
    if (drawerBtn) drawerBtn.onclick = (e) => renderAndOpenCaseDrawer(data, reasons, displayPriority, obs, trace, e.currentTarget);
  }

  if (openDrawer) {
    renderAndOpenCaseDrawer(data, reasons, displayPriority, obs, trace, triggerEl);
  }
}

function renderAndOpenCaseDrawer(data, reasons, displayPriority, obs, trace, triggerEl) {
  const inc = data.incident;
  const obsEntries = Object.entries(obs || {}).filter(([, val]) => val !== null && val !== undefined && String(val).trim() !== '');

  openCaseDrawer(
    `
    <div class="case-drawer-head">
      <div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
          <span style="font-family:var(--font-mono);font-size:12px;font-weight:700;color:var(--accent-hover);">${escapeHtml(inc.incident_code)}</span>
          ${priorityBadge(displayPriority, inc.status)}
          <span class="badge badge-resolved">${escapeHtml(humanStatusLabel(inc.status))}</span>
        </div>
        <h2 id="caseDrawerTitle" style="margin:0;font-size:18px;line-height:1.3;">${escapeHtml(inc.title)}</h2>
        <div style="font-size:12.5px;color:var(--text-secondary);margin-top:3px;">
          ${escapeHtml(inc.landmark || inc.nearby_address || 'Ward 42 Demo')} • ${escapeHtml(categoryLabel(inc.category))}
        </div>
      </div>
      <button class="btn btn-sm" data-close-drawer id="btnCloseCaseDrawer" aria-label="Close Case Details">✕ ${escapeHtml(t('btn_close'))}</button>
    </div>

    <div class="case-drawer-body">
      <div class="card">
        <div style="font-size:13px;font-weight:700;margin-bottom:10px;color:var(--primary);">${escapeHtml(t('drawer_timeline'))}</div>
        ${buildWorkflowTimelineHtml(inc)}
      </div>

      <div class="card" style="border-left:4px solid ${priorityColorHex(displayPriority, inc.status)};">
        <div style="font-size:13px;font-weight:700;margin-bottom:6px;">${escapeHtml(t('drawer_why'))}</div>
        <ul style="margin:0 0 10px 18px;padding:0;font-size:13px;color:var(--text-primary);">
          ${reasons.map((r) => `<li style="margin-bottom:4px;">${escapeHtml(r)}</li>`).join('')}
        </ul>
        <div style="font-size:12.5px;"><strong>${escapeHtml(t('drawer_rec_action'))}</strong> ${escapeHtml(inc.recommended_action || 'Inspect and repair.')}</div>
      </div>

      <div class="card">
        <div style="font-size:13px;font-weight:700;margin-bottom:6px;">${escapeHtml(t('drawer_problem_loc'))}</div>
        <div style="font-size:13px;color:var(--text-secondary);margin-bottom:8px;">
          ${escapeHtml(inc.description || '—')}
        </div>
        <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px;">
          <strong>${escapeHtml(t('th_status'))}:</strong> ${escapeHtml(inc.evidence_status)} (${escapeHtml(inc.location_status)})<br/>
          <strong>${escapeHtml(t('lbl_location'))}</strong> ${escapeHtml(inc.road_name || inc.nearby_address || inc.landmark || 'Ward 42')}<br/>
          <strong>Reports:</strong> ${inc.report_count} • <strong>${inc.days_unresolved ?? 0} ${escapeHtml(t('lbl_days'))}</strong>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${renderGoogleMapsButtons(inc.latitude, inc.longitude, inc.location_status === 'approximate_location')}
        </div>
      </div>

      <div class="card">
        <div style="font-size:13px;font-weight:700;margin-bottom:6px;">${escapeHtml(t('drawer_photos'))} (${data.evidence ? data.evidence.length : 0})</div>
        ${
          data.evidence && data.evidence.length > 0
            ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
                ${data.evidence.map((ev) => `<img src="${escapeHtml(ev.public_safe_path)}" alt="Uploaded evidence photo" style="width:110px;height:82px;object-fit:cover;border-radius:8px;border:1px solid var(--border);" />`).join('')}
              </div>`
            : `<div style="font-size:12.5px;color:var(--text-muted);">${escapeHtml(t('drawer_no_photos'))}</div>`
        }
      </div>

      <div class="card">
        <div style="font-size:13px;font-weight:700;margin-bottom:6px;">${escapeHtml(t('drawer_obs'))}</div>
        ${
          obsEntries.length
            ? `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;font-size:12.5px;">
                ${obsEntries.map(([k, v]) => `<div><span style="color:var(--text-muted);">${escapeHtml(k.replace(/_/g, ' '))}:</span> <strong>${escapeHtml(String(v))}</strong></div>`).join('')}
              </div>`
            : `<div style="font-size:12.5px;color:var(--text-muted);">${escapeHtml(t('drawer_no_obs'))}</div>`
        }
      </div>

      <div class="card">
        <div style="font-size:13px;font-weight:700;margin-bottom:8px;">${escapeHtml(t('drawer_assign_hist'))}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <button class="btn btn-primary" id="drawerAssignBtn">${escapeHtml(t('btn_assign_worker'))}</button>
          <button class="btn" id="drawerOverrideBtn">${escapeHtml(t('drawer_override_btn'))}</button>
        </div>
        <ol style="margin:4px 0 0 18px;padding:0;font-size:12px;color:var(--text-secondary);">
          ${trace.map((t) => `<li style="margin-bottom:4px;"><strong>${escapeHtml(t.name)}:</strong> ${escapeHtml(t.summary)}</li>`).join('')}
        </ol>
      </div>
    </div>
    `,
    triggerEl
  );

  document.getElementById('btnCloseCaseDrawer')?.addEventListener('click', () => closeCaseDrawer());
  document.getElementById('drawerAssignBtn')?.addEventListener('click', () => openAssignModal(inc));
  document.getElementById('drawerOverrideBtn')?.addEventListener('click', () => openOverrideModal(inc));
}

function openAssignModal(inc) {
  const crews = cachedData.crews ? cachedData.crews.crews : [];
  const workers = cachedData.crews ? cachedData.crews.workers : [];
  openModal(`
    <h3 style="margin-top:0;">${escapeHtml(t('modal_assign_title'))} — ${escapeHtml(inc.incident_code)}</h3>
    <div class="field-group">
      <label>${escapeHtml(t('modal_crew_lbl'))}</label>
      <select class="select" id="asCrewId">
        ${crews.map((c) => `<option value="${c.id}">${escapeHtml(c.crew_code)} — ${escapeHtml(c.name)} (${escapeHtml(c.status)})</option>`).join('')}
      </select>
    </div>
    <div class="field-group">
      <label>${escapeHtml(t('modal_worker_lbl'))}</label>
      <select class="select" id="asWorkerId">
        ${workers.map((w) => `<option value="${w.id}">${escapeHtml(w.full_name)}</option>`).join('')}
      </select>
    </div>
    <div class="field-group">
      <label>${escapeHtml(t('modal_instr_lbl'))}</label>
      <textarea class="textarea" id="asInstr" rows="2">Inspect the location, fix the issue safely, and upload before/after photos for verification.</textarea>
    </div>
    <div id="asErr" class="notice-banner notice-danger hidden" style="margin-bottom:8px;"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button class="btn btn-sm" id="asCancel">${escapeHtml(t('btn_cancel'))}</button>
      <button class="btn btn-sm btn-primary" id="asSave">${escapeHtml(t('modal_assign_save'))}</button>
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
    <h3 style="margin-top:0;">${escapeHtml(t('modal_override_title'))} — ${escapeHtml(inc.incident_code)}</h3>
    <p style="font-size:12.5px;color:var(--text-secondary);">
      ${escapeHtml(t('modal_override_note'))}
    </p>
    <div class="field-group">
      <label>${escapeHtml(t('modal_new_prio'))}</label>
      <select class="select" id="ovPrio">
        <option value="Critical">${escapeHtml(t('prio_critical'))}</option>
        <option value="High">${escapeHtml(t('prio_high'))}</option>
        <option value="Medium">${escapeHtml(t('prio_medium'))}</option>
        <option value="Low">${escapeHtml(t('prio_low'))}</option>
      </select>
    </div>
    <div class="field-group">
      <label>${escapeHtml(t('modal_override_reason'))}</label>
      <textarea class="textarea" id="ovJust" rows="2" required placeholder="Explain why you are changing this priority..."></textarea>
    </div>
    <div id="ovErr" class="notice-banner notice-danger hidden" style="margin-bottom:8px;"></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;">
      <button class="btn btn-sm" id="ovCancel">${escapeHtml(t('btn_cancel'))}</button>
      <button class="btn btn-sm btn-primary" id="ovSave">${escapeHtml(t('modal_override_save'))}</button>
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

  if (mainMap && activeSection !== 'map') {
    try { mainMap.destroy(); } catch (_e) {}
    mainMap = null;
  }
  if (overviewMap && activeSection !== 'dashboard') {
    try { overviewMap.destroy(); } catch (_e) {}
    overviewMap = null;
  }

  if (activeSection === 'dashboard') {
    await renderDashboardHome(stage, refreshGlobalKpis);
  } else if (activeSection === 'complaints') {
    renderComplaintsStage(stage, refreshGlobalKpis);
  } else if (activeSection === 'map') {
    await renderMapStage(stage);
  } else if (activeSection === 'preventive') {
    await renderPreventiveInspectionsStage(stage, refreshGlobalKpis);
  } else if (activeSection === 'assets') {
    await renderAssetsStage(stage);
  } else if (activeSection === 'workers' || activeSection === 'budget') {
    await renderWorkersStage(stage, refreshGlobalKpis, null, activeSection === 'budget');
  } else if (activeSection === 'reports' || activeSection === 'whatif') {
    await renderReportsAndAiStage(stage, refreshGlobalKpis, activeSection === 'whatif');
  } else if (activeSection === 'audit') {
    await renderAuditHistoryStage(stage);
  } else if (activeSection === 'reminders') {
    await renderRemindersStage(stage);
  }
}

async function renderDashboardHome(stage, refreshGlobalKpis) {
  const q = cachedData.queue || { emergencyReview: [], incidentRepair: [], manualReview: [] };
  const allActive = [...(q.emergencyReview || []), ...(q.incidentRepair || []), ...(q.manualReview || [])];
  const zeroComplaint = cachedData.silent?.mandatoryDemoBuilding;

  const urgentCount = cachedData.kpi?.criticalIncidents ?? (q.emergencyReview || []).length;
  const availableCrewsCount = cachedData.kpi?.availableCrews ?? (cachedData.crews?.crews || []).filter((c) => c.status === 'available').length;
  const inspectionsDueCount = cachedData.kpi?.overdueInspections ?? cachedData.silent?.overdueCount ?? 0;
  const blockedDeferredCount = computeBlockedOrDeferredCount(q);

  stage.innerHTML = `
    <!-- Top 4 Executive Summary Cards -->
    <div class="summary-kpi-grid" aria-label="Ward summary metrics">
      <div class="summary-kpi-card urgent">
        <div class="summary-kpi-num" data-countup="${urgentCount}">0</div>
        <div class="summary-kpi-label">${escapeHtml(t('kpi_urgent_cases'))}</div>
        <div class="summary-kpi-sub">${escapeHtml(t('kpi_urgent_sub'))}</div>
      </div>
      <div class="summary-kpi-card crews">
        <div class="summary-kpi-num" data-countup="${availableCrewsCount}">0</div>
        <div class="summary-kpi-label">${escapeHtml(t('kpi_crews_ready'))}</div>
        <div class="summary-kpi-sub">${escapeHtml(t('kpi_crews_sub'))}</div>
      </div>
      <div class="summary-kpi-card inspect">
        <div class="summary-kpi-num" data-countup="${inspectionsDueCount}">0</div>
        <div class="summary-kpi-label">${escapeHtml(t('kpi_assets_due'))}</div>
        <div class="summary-kpi-sub">${escapeHtml(t('kpi_assets_sub'))}</div>
      </div>
      <div class="summary-kpi-card blocked">
        <div class="summary-kpi-num" data-countup="${blockedDeferredCount}">0</div>
        <div class="summary-kpi-label">${escapeHtml(t('kpi_blocked_cases'))}</div>
        <div class="summary-kpi-sub">${escapeHtml(t('kpi_blocked_sub'))}</div>
      </div>
    </div>

    <!-- 12-Column Bento Workspace -->
    <div class="dashboard-grid">
      <!-- Primary: Ranked Maintenance Queue -->
      <div class="card bento-col-7">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:14px;">
          <div>
            <h2 style="margin:0;font-size:18px;">${escapeHtml(t('queue_title'))} (${allActive.length})</h2>
            <div style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(t('queue_sub'))}</div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <div class="segmented-control" role="tablist" aria-label="Queue view mode">
              <button class="seg-btn ${overviewViewMode === 'list' ? 'active' : ''}" id="btnOverviewList" role="tab" aria-selected="${overviewViewMode === 'list'}">${escapeHtml(t('view_list'))}</button>
              <button class="seg-btn ${overviewViewMode === 'map' ? 'active' : ''}" id="btnOverviewMap" role="tab" aria-selected="${overviewViewMode === 'map'}">${escapeHtml(t('view_map'))}</button>
            </div>
            <button class="btn btn-sm" id="btnRecalcDash">${escapeHtml(t('btn_refresh'))}</button>
          </div>
        </div>

        <div id="overviewQueueContainer">
          ${
            overviewViewMode === 'map'
              ? `<div class="map-container" id="overviewWardMap" style="height:420px;"></div>
                 <div style="font-size:12px;color:var(--text-secondary);margin-top:8px;">
                   ${escapeHtml(t('queue_sub'))}
                 </div>`
              : !allActive.length
                ? `<div class="notice-banner">${escapeHtml(t('queue_all_resolved'))}</div>`
                : `<div class="queue-list">
                    ${allActive
                      .slice(0, 10)
                      .map((i) => {
                        const safetyRules = parseJsonSafe(i.safety_rules_triggered_json, []);
                        const shapObj = parseJsonSafe(i.shap_values_json, null);
                        const oneReason = buildPlainEnglishReasons(i, safetyRules, shapObj, null)[0];
                        const prio = i.final_priority || 'Medium';
                        return `
                          <div class="queue-card ${priorityBorderClass(prio)} ${selectedIncidentId === i.id ? 'selected' : ''}" data-dash-inc="${i.id}">
                            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
                              <div>
                                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:3px;">
                                  <span style="font-family:var(--font-mono);font-size:11.5px;color:var(--accent-hover);font-weight:600;">${escapeHtml(i.incident_code)}</span>
                                  <span style="font-size:12px;color:var(--text-muted);">${escapeHtml(categoryLabel(i.category))} • ${i.days_unresolved ?? 0}${escapeHtml(t('lbl_days_open'))}</span>
                                </div>
                                <strong style="font-size:14.5px;color:var(--text-primary);">${escapeHtml(i.title)}</strong>
                              </div>
                              <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                                ${priorityBadge(prio, i.status)}
                              </div>
                            </div>
                            <div style="font-size:12.5px;color:var(--text-secondary);">
                              <strong>${escapeHtml(t('lbl_reason'))}</strong> ${escapeHtml(oneReason)}
                            </div>
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding-top:4px;">
                              <span style="font-size:12px;color:var(--text-muted);">
                                ${escapeHtml(i.landmark || i.nearby_address || 'Ward 42 Demo')} • <strong>${escapeHtml(humanStatusLabel(i.status))}</strong>
                              </span>
                              <div style="display:flex;gap:6px;">
                                <button class="btn btn-sm" data-open-drawer="${i.id}">${escapeHtml(t('btn_details'))}</button>
                                <span class="btn btn-sm btn-primary">${escapeHtml(t('btn_inspect_act'))}</span>
                              </div>
                            </div>
                          </div>`;
                      })
                      .join('')}
                  </div>`
          }
        </div>
      </div>

      <!-- Secondary: "Why this rank?" Panel & Preventive Highlight -->
      <div class="bento-col-5" style="display:flex;flex-direction:column;gap:16px;">
        <div class="card" id="inspectorPanel">
          <div style="color:var(--text-muted);font-size:13px;">${escapeHtml(t('queue_sub'))}</div>
        </div>

        ${
          zeroComplaint
            ? `<div class="card interactive-card" style="border-left:4px solid #7C3AED;">
                <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;margin-bottom:6px;">
                  <span class="badge badge-proactive">${escapeHtml(t('prev_highlight_badge'))}</span>
                  <span style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(t('prev_highlight_tag'))}</span>
                </div>
                <h3 style="margin:4px 0;font-size:16px;">${escapeHtml(zeroComplaint.name)}</h3>
                <p style="font-size:12.5px;color:var(--text-secondary);margin:4px 0 12px;">
                  ${escapeHtml(t('prev_highlight_desc_prefix'))} <strong>${zeroComplaint.daysOverdue} ${escapeHtml(t('lbl_days'))}</strong> (${escapeHtml(zeroComplaint.previous_condition)}).
                </p>
                <button class="btn btn-sm btn-navy" id="btnGoPreventive">${escapeHtml(t('prev_highlight_btn'))}</button>
              </div>`
            : ''
        }
      </div>
    </div>
  `;

  // Smooth count-up animation for top summary cards
  stage.querySelectorAll('[data-countup]').forEach((el) => {
    animateCounter(el, Number(el.getAttribute('data-countup')));
  });

  if (overviewViewMode === 'map') {
    const ward = cachedData.ward;
    if (overviewMap) {
      try { overviewMap.destroy(); } catch (_e) {}
      overviewMap = null;
    }
    overviewMap = await createWardMap('overviewWardMap', ward, {
      zoom: 14,
      onStatusChange: updateMapStatusBadge,
      onFallbackReloadNeeded: () => renderDashboardHome(stage, refreshGlobalKpis),
    });
    const layers = cachedData.mapData?.layers;
    if (overviewMap && layers) {
      for (const i of layers.aiPriorityVisualization || []) {
        if (i.latitude == null || i.longitude == null) continue;
        overviewMap.addCirclePin({
          lat: Number(i.latitude),
          lng: Number(i.longitude),
          radius: i.final_priority === 'Critical' ? 10 : 8,
          color: '#FFFFFF',
          fillColor: priorityColorHex(i.final_priority, i.status),
          fillOpacity: 0.94,
          tooltip: `${escapeHtml(i.incident_code)}: ${escapeHtml(i.title)} (${escapeHtml(i.final_priority || i.status)})`,
          onClick: () => inspectIncident(i.id),
        });
      }
    }
  }

  document.getElementById('btnOverviewList').onclick = () => {
    overviewViewMode = 'list';
    renderDashboardHome(stage, refreshGlobalKpis);
  };
  document.getElementById('btnOverviewMap').onclick = () => {
    overviewViewMode = 'map';
    renderDashboardHome(stage, refreshGlobalKpis);
  };

  stage.querySelectorAll('[data-dash-inc]').forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest('[data-open-drawer]')) return;
      inspectIncident(Number(el.getAttribute('data-dash-inc')));
    };
  });

  stage.querySelectorAll('[data-open-drawer]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      inspectIncident(Number(btn.getAttribute('data-open-drawer')), { openDrawer: true, triggerEl: btn });
    };
  });

  document.getElementById('btnRecalcDash').onclick = async () => {
    await apiFetch('/api/priority/recompute-all', { method: 'POST', body: '{}' });
    await refreshAllData(refreshGlobalKpis);
    await renderDashboardHome(stage, refreshGlobalKpis);
  };

  document.getElementById('btnGoPreventive')?.addEventListener('click', () => {
    document.querySelector('[data-nav="preventive"]')?.click();
  });

  if (selectedIncidentId) {
    await inspectIncident(selectedIncidentId);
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
    <div class="dashboard-grid">
      <div class="card bento-col-8">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
          <div>
            <h2 style="margin:0;font-size:18px;">${escapeHtml(t('all_complaints'))} (${all.length})</h2>
            <div style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(t('complaints_sub'))}</div>
          </div>
          <button class="btn btn-sm btn-primary" id="btnOfficerIntake">${escapeHtml(t('btn_register_walkin'))}</button>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>${escapeHtml(t('th_id'))}</th><th>${escapeHtml(t('th_problem'))}</th><th>${escapeHtml(t('th_category'))}</th><th>${escapeHtml(t('th_priority'))}</th><th>${escapeHtml(t('th_status'))}</th><th>${escapeHtml(t('th_actions'))}</th></tr>
            </thead>
            <tbody>
              ${all
                .map(
                  (i) => `
                <tr>
                  <td style="font-family:var(--font-mono);color:var(--accent-hover);font-weight:600;">${escapeHtml(i.incident_code)}</td>
                  <td><strong>${escapeHtml(i.title)}</strong><div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(i.landmark || i.nearby_address || 'Ward 42')}</div></td>
                  <td>${escapeHtml(categoryLabel(i.category))}</td>
                  <td>${priorityBadge(i.final_priority || 'Medium', i.status)}</td>
                  <td>${escapeHtml(humanStatusLabel(i.status))}</td>
                  <td style="display:flex;gap:6px;">
                    <button class="btn btn-sm btn-primary" data-view-inc="${i.id}">${escapeHtml(t('btn_inspect'))}</button>
                  </td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>

        <details style="margin-top:14px;font-size:12.5px;">
          <summary style="cursor:pointer;color:var(--accent-hover);font-weight:600;">${escapeHtml(t('adv_duplicates'))}</summary>
          <div style="margin-top:8px;">
            <button class="btn btn-sm" id="btnCheckMarketDuplicates">${escapeHtml(t('btn_check_dups'))}</button>
            <div id="dupOutBox" style="margin-top:8px;"></div>
          </div>
        </details>
      </div>

      <div class="card bento-col-4" id="inspectorPanel">
        <div style="color:var(--text-muted);font-size:13px;">${escapeHtml(t('complaints_sub'))}</div>
      </div>
    </div>
  `;

  stage.querySelectorAll('[data-view-inc]').forEach((b) => {
    b.onclick = () => inspectIncident(Number(b.getAttribute('data-view-inc')), { openDrawer: true, triggerEl: b });
  });

  if (selectedIncidentId) {
    inspectIncident(selectedIncidentId);
  }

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
          <div class="card" style="background:var(--surface-secondary);margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;">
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
    <div class="dashboard-grid">
      <div class="card bento-col-8">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <div>
            <h2 style="margin:0;font-size:18px;">${escapeHtml(t('inc_map_title'))} — ${escapeHtml(ward.name)}</h2>
            <div id="officerMapSubtitle" style="font-size:12px;color:var(--text-secondary);">
              ...
            </div>
          </div>
          <div style="display:flex;gap:8px;">
            <select class="select" id="fltCategory" style="width:165px;">
              <option value="">${escapeHtml(t('all_categories'))}</option>
              <option value="roads">${escapeHtml(t('cat_roads'))}</option>
              <option value="drainage">${escapeHtml(t('cat_drainage'))}</option>
              <option value="water_networks">${escapeHtml(t('cat_water'))}</option>
              <option value="streetlights">${escapeHtml(t('cat_streetlights'))}</option>
              <option value="public_buildings">${escapeHtml(t('cat_buildings'))}</option>
            </select>
            <select class="select" id="fltPriority" style="width:155px;">
              <option value="">${escapeHtml(t('all_priorities'))}</option>
              <option value="Critical">${escapeHtml(t('prio_critical'))}</option>
              <option value="High">${escapeHtml(t('prio_high'))}</option>
              <option value="Medium">${escapeHtml(t('prio_medium'))}</option>
              <option value="Low">${escapeHtml(t('prio_low'))}</option>
            </select>
          </div>
        </div>

        <div class="map-container" id="officerGisMap"></div>

        <div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:10px;font-size:12px;color:var(--text-secondary);">
          <span><span class="dot" style="background:#DC2626;"></span> ${escapeHtml(t('leg_urgent'))}</span>
          <span><span class="dot" style="background:#EA580C;"></span> ${escapeHtml(t('leg_high'))}</span>
          <span><span class="dot" style="background:#CA8A04;"></span> ${escapeHtml(t('leg_medium'))}</span>
          <span><span class="dot" style="background:#16803D;"></span> ${escapeHtml(t('leg_low'))}</span>
          <span><span class="dot" style="background:#64748B;"></span> ${escapeHtml(t('leg_resolved'))}</span>
          <span><span class="dot" style="background:#7C3AED;"></span> ${escapeHtml(t('leg_preventive'))}</span>
        </div>
      </div>

      <div class="card bento-col-4" id="inspectorPanel">
        <div style="color:var(--text-muted);font-size:13px;">Click any marker on the map to inspect its priority reason and assign a worker.</div>
      </div>
    </div>
  `;

  if (mainMap) {
    try { mainMap.destroy(); } catch (_e) {}
    mainMap = null;
  }

  mainMap = await createWardMap('officerGisMap', ward, {
    zoom: 14,
    onStatusChange: (info) => {
      updateMapStatusBadge(info);
      const sub = document.getElementById('officerMapSubtitle');
      if (sub && info?.message) sub.textContent = `${info.message} Click any marker to inspect details.`;
    },
    onFallbackReloadNeeded: () => renderMapStage(stage),
  });

  const drawMarkers = () => {
    if (!mainMap) return;
    mainMap.clearMarkers();
    const fCat = document.getElementById('fltCategory').value;
    const fPrio = document.getElementById('fltPriority').value;
    const layers = cachedData.mapData.layers;

    for (const i of layers.aiPriorityVisualization) {
      if (i.latitude == null || i.longitude == null) continue;
      if (fCat && i.category !== fCat) continue;
      if (fPrio && i.final_priority !== fPrio) continue;
      mainMap.addCirclePin({
        lat: Number(i.latitude),
        lng: Number(i.longitude),
        radius: i.final_priority === 'Critical' ? 10 : 8,
        color: '#FFFFFF',
        fillColor: priorityColorHex(i.final_priority, i.status),
        fillOpacity: 0.94,
        tooltip: `${escapeHtml(i.incident_code)}: ${escapeHtml(i.title)} (${escapeHtml(i.final_priority || i.status)})`,
        onClick: () => inspectIncident(i.id),
      });
    }

    for (const a of layers.proactiveInspectionRecommendations) {
      if (fCat && a.category !== fCat) continue;
      mainMap.addCirclePin({
        lat: Number(a.latitude),
        lng: Number(a.longitude),
        radius: 8,
        color: '#DDD6FE',
        fillColor: '#7C3AED',
        fillOpacity: 0.88,
        tooltip: `Preventive Inspection: ${escapeHtml(a.name)} (${a.complaintCount} complaints, ${a.daysOverdue}d overdue)`,
      });
    }
  };

  drawMarkers();
  document.getElementById('fltCategory').onchange = drawMarkers;
  document.getElementById('fltPriority').onchange = drawMarkers;
  if (selectedIncidentId) await inspectIncident(selectedIncidentId);
}

function classifyInspectionBadge(a) {
  const cond = String(a.previous_condition || '').toLowerCase();
  if (cond === 'unknown' || Number(a.data_completeness_pct) < 40) {
    return `<span class="badge badge-warn">${escapeHtml(t('insp_insufficient'))}</span>`;
  }
  if (cond === 'poor' || cond === 'damaged' || cond === 'critical') {
    return `<span class="badge badge-critical">${escapeHtml(t('insp_confirmed'))}</span>`;
  }
  if (Number(a.daysOverdue) > 0) {
    return `<span class="badge badge-high">${escapeHtml(t('insp_recommended'))}</span>`;
  }
  return `<span class="badge badge-low">${escapeHtml(t('insp_routine'))}</span>`;
}

async function renderPreventiveInspectionsStage(stage, refreshGlobalKpis) {
  const s = cachedData.silent;

  stage.innerHTML = `
    <div class="card" style="background:linear-gradient(135deg,#FFFFFF 0%,#F5F3FF 100%);border-color:#DDD6FE;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
        <div>
          <span class="badge badge-proactive" style="margin-bottom:6px;">${escapeHtml(t('prev_badge'))}</span>
          <h2 style="margin:0;font-size:20px;">${escapeHtml(t('prev_heading'))}</h2>
          <p style="margin:4px 0 0;font-size:13px;color:var(--text-secondary);">
            ${escapeHtml(t('prev_sub'))}
          </p>
        </div>
        <div style="text-align:right;">
          <div class="summary-kpi-num tabular-nums" style="color:#6D28D9;">${s.zeroComplaintOverdueCount ?? s.overdueAssets.length}</div>
          <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(t('prev_zero_count_lbl'))}</div>
        </div>
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 12px;font-size:17px;">${escapeHtml(t('prev_assets_req'))} (${s.overdueAssets.length})</h3>
      <div class="grid-2">
        ${s.overdueAssets
          .map((a) => {
            const insufficient = a.previous_condition === 'unknown' || Number(a.data_completeness_pct) < 40;
            const reasonText =
              a.complaintCount === 0 && a.daysOverdue > 0
                ? `${a.daysOverdue} ${t('lbl_days')} — ${t('prev_highlight_badge')}`
                : insufficient
                  ? t('insp_insufficient')
                  : a.triggers.slice(0, 2).join('; ');
            return `
            <div class="card interactive-card" style="border-left:4px solid ${a.complaintCount === 0 ? '#7C3AED' : '#0E9AA7'};">
              <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
                <strong style="font-size:15px;">${escapeHtml(a.name)}</strong>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <span class="badge badge-proactive">${a.complaintCount} ${escapeHtml(t('prev_citizen_complaints'))}</span>
                  ${classifyInspectionBadge(a)}
                </div>
              </div>
              <div style="font-size:12.5px;color:var(--text-secondary);margin:6px 0;">
                ${escapeHtml(t('lbl_location'))} <strong>${escapeHtml(a.zone_name)}</strong><br/>
                Last Inspection: <strong>${a.last_inspection_date ? formatDate(a.last_inspection_date) : '—'}</strong><br/>
                ${escapeHtml(t('th_condition'))}: <strong>${escapeHtml(a.previous_condition)}</strong>
              </div>
              <div style="font-size:12.5px;margin-bottom:12px;color:var(--text-primary);">
                <strong>${escapeHtml(t('prev_why_rec'))}</strong> ${escapeHtml(reasonText)}
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                ${
                  a.recommendation && a.recommendation.status === 'scheduled'
                    ? `<span class="badge badge-info">Scheduled (${escapeHtml(a.recommendation.scheduled_date)})</span>`
                    : `<button class="btn btn-sm btn-primary" data-sched-asset="${a.id}" data-sched-name="${escapeHtml(a.name)}">${escapeHtml(t('btn_schedule_insp'))}</button>`
                }
                ${renderGoogleMapsButtons(a.latitude, a.longitude, false)}
              </div>
            </div>`;
          })
          .join('')}
      </div>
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

async function renderAssetsStage(stage) {
  const assetsRes = await apiFetch('/api/assets');
  const assets = assetsRes.assets || [];

  stage.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
        <div>
          <h2 style="margin:0;font-size:18px;">${escapeHtml(t('assets_title'))} (${assets.length})</h2>
          <div style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(t('assets_sub'))}</div>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>${escapeHtml(t('th_code'))}</th><th>${escapeHtml(t('th_asset_name'))}</th><th>${escapeHtml(t('th_category'))}</th><th>${escapeHtml(t('th_installed'))}</th><th>${escapeHtml(t('th_condition'))}</th><th>${escapeHtml(t('th_reliability'))}</th></tr>
          </thead>
          <tbody>
            ${assets
              .map(
                (a) => `
              <tr>
                <td style="font-family:var(--font-mono);color:var(--accent-hover);font-weight:600;">${escapeHtml(a.asset_code)}</td>
                <td><strong>${escapeHtml(a.name)}</strong><div style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(a.zone_name || 'Ward 42')}</div></td>
                <td>${escapeHtml(categoryLabel(a.category))}</td>
                <td>${a.installation_year || '—'}</td>
                <td>${escapeHtml(a.previous_condition)}</td>
                <td><span class="badge ${a.reliability.completenessPct < 40 ? 'badge-warn' : 'badge-info'}">${escapeHtml(a.reliability.reliabilityCategory)} (${a.reliability.completenessPct}%)</span></td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

async function renderWorkersStage(stage, refreshGlobalKpis, budgetCapInr = null, focusBudget = false) {
  const data = cachedData.crews;
  const sched = await apiFetch('/api/crews/schedule-recommendations', {
    method: 'POST',
    body: JSON.stringify({ budgetLimitInr: budgetCapInr }),
  });

  stage.innerHTML = `
    <div class="card">
      <h2 style="margin:0 0 10px;font-size:18px;">${escapeHtml(t('workers_verify_title'))}</h2>
      ${
        !data.pendingRepairs.length
          ? `<div style="color:var(--text-muted);font-size:13px;">${escapeHtml(t('workers_no_repairs'))}</div>`
          : data.pendingRepairs
              .map(
                (rr) => `
              <div class="card" style="background:var(--surface-secondary);margin-bottom:10px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <strong>${escapeHtml(rr.incident_code)} — ${escapeHtml(rr.incident_title)}</strong>
                  <span class="badge ${rr.verification_status === 'pending' ? 'badge-warn' : 'badge-low'}">${escapeHtml(rr.verification_status)}</span>
                </div>
                <div style="font-size:12.5px;color:var(--text-secondary);margin:6px 0;">
                  ${escapeHtml(t('modal_worker_lbl'))}: <strong>${escapeHtml(rr.worker_name)}</strong><br/>
                  ${escapeHtml(rr.repair_summary)}
                </div>
                ${
                  rr.before_photo_url || rr.after_photo_url
                    ? `<div style="display:flex;gap:8px;margin:6px 0;">
                        ${rr.before_photo_url ? `<img src="${escapeHtml(rr.before_photo_url)}" alt="Before" style="width:90px;height:68px;object-fit:cover;border-radius:6px;border:1px solid var(--border);"/>` : ''}
                        ${rr.after_photo_url ? `<img src="${escapeHtml(rr.after_photo_url)}" alt="After" style="width:90px;height:68px;object-fit:cover;border-radius:6px;border:1px solid var(--border);"/>` : ''}
                      </div>`
                    : ''
                }
                ${
                  rr.verification_status === 'pending'
                    ? `<div style="display:flex;gap:8px;margin-top:10px;">
                        <button class="btn btn-sm btn-primary" data-verify-repair="${rr.id}" data-dec="approved">${escapeHtml(t('btn_verify_close'))}</button>
                        <button class="btn btn-sm btn-danger" data-verify-repair="${rr.id}" data-dec="rejected">${escapeHtml(t('btn_reject_reopen'))}</button>
                      </div>`
                    : ''
                }
              </div>`
              )
              .join('')
      }
    </div>

    <div class="card">
      <h2 style="margin:0 0 10px;font-size:18px;">${escapeHtml(t('workers_crews_title'))} (${data.crews.length})</h2>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>${escapeHtml(t('th_crew'))}</th><th>${escapeHtml(t('th_specialty'))}</th><th>${escapeHtml(t('th_lead'))}</th><th>${escapeHtml(t('th_status'))}</th><th>${escapeHtml(t('th_update'))}</th></tr></thead>
          <tbody>
            ${data.crews
              .map(
                (c) => `
              <tr>
                <td><strong>${escapeHtml(c.crew_code)}</strong> — ${escapeHtml(c.name)}</td>
                <td>${escapeHtml(categoryLabel(c.specialty_category))}</td>
                <td>${escapeHtml(c.lead_worker_name || '—')}</td>
                <td><span class="badge ${c.status === 'available' ? 'badge-low' : 'badge-warn'}">${escapeHtml(c.status)}</span></td>
                <td>
                  <select class="select" style="width:130px;" data-crew-status="${c.id}">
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

      <details style="margin-top:14px;" ${focusBudget ? 'open' : ''}>
        <summary style="cursor:pointer;color:var(--accent-hover);font-weight:600;font-size:13px;">${escapeHtml(t('budget_summary_title'))}</summary>
        <div style="margin-top:12px;">
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
            <label style="font-size:12.5px;font-weight:600;">${escapeHtml(t('budget_limit_lbl'))}</label>
            <input class="input" id="crewBudgetCap" type="number" style="width:150px;" value="${budgetCapInr ?? ''}" placeholder="Unlimited"/>
            <button class="btn btn-sm btn-primary" id="btnRecalcBudget">${escapeHtml(t('btn_calc_plan'))}</button>
          </div>
          <div class="notice-banner" style="margin-bottom:10px;">
            Selected: <strong>${sched.selectedTasks.length}</strong> | Deferred/Escalated: <strong>${sched.deferredTasks.length}</strong> |
            Estimated Cost: <strong>INR ${Number(sched.totalEstimatedCostInr).toLocaleString('en-IN')}</strong> |
            Unaddressed Urgent: <strong>${sched.unaddressedCriticalCount}</strong>
          </div>
          ${sched.recommendations
            .map(
              (r) => `
            <div style="padding:8px 12px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;background:var(--surface);">
              <span style="font-size:13px;"><strong>${escapeHtml(r.incidentCode)}</strong> &rarr; ${escapeHtml(r.crewCode)} (~INR ${r.estimatedCostInr})</span>
              <button class="btn btn-sm btn-primary" data-quick-assign="${r.incidentId}" data-quick-crew="${r.crewId}">${escapeHtml(t('btn_assign_short'))}</button>
            </div>`
            )
            .join('')}
        </div>
      </details>
    </div>
  `;

  document.getElementById('btnRecalcBudget').onclick = async () => {
    const val = document.getElementById('crewBudgetCap').value.trim();
    await renderWorkersStage(stage, refreshGlobalKpis, val ? Number(val) : null, true);
  };

  stage.querySelectorAll('[data-crew-status]').forEach((sel) => {
    sel.onchange = async () => {
      await apiFetch(`/api/crews/${sel.getAttribute('data-crew-status')}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: sel.value }),
      });
      await refreshAllData(refreshGlobalKpis);
      await renderWorkersStage(stage, refreshGlobalKpis, budgetCapInr, focusBudget);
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
      await renderWorkersStage(stage, refreshGlobalKpis, budgetCapInr, focusBudget);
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
      await renderWorkersStage(stage, refreshGlobalKpis, budgetCapInr, focusBudget);
    };
  });
}

async function renderReportsAndAiStage(stage, _refreshGlobalKpis, focusWhatIf = false) {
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
          <h2 style="margin:0;font-size:18px;">${escapeHtml(t('ai_health_title'))}</h2>
          <div style="font-size:12.5px;color:var(--text-secondary);">
            ${escapeHtml(t('ai_algo_sub'))}
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <span class="badge badge-warn">${escapeHtml(t('ai_synthetic_badge'))}</span>
          <button class="btn btn-sm btn-primary" id="btnRunModelTest">${escapeHtml(t('btn_run_model_test'))}</button>
        </div>
      </div>

      <p style="font-size:13px;color:var(--text-secondary);margin:0 0 12px;">
        ${escapeHtml(t('ai_what_does'))}
      </p>

      <div id="modelTestResultBox" class="notice-banner" style="margin-bottom:14px;">
        ${
          mh.lastInferenceStats?.lastSuccessTimestamp
            ? `Last successful prediction: <strong>${escapeHtml(mh.lastInferenceStats.lastTestResult?.predictedClass)}</strong> (${mh.lastInferenceStats.lastLatencyMs}ms)`
            : escapeHtml(t('ai_test_prompt'))
        }
      </div>

      ${
        rfTest
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Model (Synthetic Test Set, n=${rfTest.test_samples})</th><th>Accuracy</th><th>Precision</th><th>Recall</th><th>F1-Score</th><th>Critical Recall</th></tr></thead>
                <tbody>
                  <tr><td><strong>Random Forest</strong></td><td class="tabular-nums">${(rfTest.accuracy * 100).toFixed(2)}%</td><td class="tabular-nums">${(rfTest.macro_precision * 100).toFixed(2)}%</td><td class="tabular-nums">${(rfTest.macro_recall * 100).toFixed(2)}%</td><td class="tabular-nums">${(rfTest.macro_f1 * 100).toFixed(2)}%</td><td class="tabular-nums">${(rfTest.critical_recall * 100).toFixed(2)}%</td></tr>
                  ${
                    dtTest
                      ? `<tr><td>Decision Tree Baseline</td><td class="tabular-nums">${(dtTest.accuracy * 100).toFixed(2)}%</td><td class="tabular-nums">${(dtTest.macro_precision * 100).toFixed(2)}%</td><td class="tabular-nums">${(dtTest.macro_recall * 100).toFixed(2)}%</td><td class="tabular-nums">${(dtTest.macro_f1 * 100).toFixed(2)}%</td><td class="tabular-nums">${(dtTest.critical_recall * 100).toFixed(2)}%</td></tr>`
                      : ''
                  }
                </tbody>
              </table>
            </div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:8px;">
              <strong>Confusion Matrix (Critical, High, Medium, Low):</strong> ${escapeHtml(JSON.stringify(rfTest.confusion_matrix))}
            </div>`
          : `<div class="notice-banner notice-warn">${escapeHtml(t('ml_fallback'))}</div>`
      }

      <div class="notice-banner notice-warn" style="margin-top:12px;">
        ${escapeHtml(t('ai_limitation'))}
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 10px;font-size:16px;">${escapeHtml(t('ai_tools_title'))}</h3>

      <details style="margin-bottom:12px;" ${focusWhatIf ? 'open' : ''}>
        <summary style="cursor:pointer;color:var(--accent-hover);font-weight:600;">${escapeHtml(t('whatif_title'))}</summary>
        <div style="margin-top:10px;">
          <div class="field-group">
            <label>INC-2026-002 vs INC-2026-001</label>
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

      <details style="margin-bottom:12px;">
        <summary style="cursor:pointer;color:var(--accent-hover);font-weight:600;">${escapeHtml(t('reminders_title'))} (${remData.reminders.length}, Alerts: ${acc.alerts.length})</summary>
        <div style="margin-top:8px;display:flex;flex-direction:column;gap:6px;">
          ${remData.reminders
            .slice(0, 6)
            .map((r) => `<div style="padding:8px 12px;background:var(--surface-secondary);border-radius:6px;font-size:12.5px;"><strong>${escapeHtml(r.title)}</strong> — ${escapeHtml(r.detail)}</div>`)
            .join('')}
        </div>
      </details>

      <details>
        <summary style="cursor:pointer;color:var(--accent-hover);font-weight:600;">${escapeHtml(t('dbscan_title'))}</summary>
        <div style="margin-top:8px;">
          <button class="btn btn-sm btn-primary" id="btnRunDbscanSimple">${escapeHtml(t('btn_find_clusters'))}</button>
          <div id="dbscanSimpleOut" style="margin-top:8px;font-size:12.5px;"></div>
        </div>
      </details>
    </div>
  `;

  const testBtn = document.getElementById('btnRunModelTest');
  if (testBtn) {
    testBtn.onclick = async () => {
      const box = document.getElementById('modelTestResultBox');
      if (box) box.textContent = 'Running live inference test...';
      const res = await apiFetch('/api/priority/model-test', { method: 'POST', body: '{}' });
      const freshBox = document.getElementById('modelTestResultBox');
      if (freshBox) {
        freshBox.innerHTML = `<strong>Test Output: ${escapeHtml(res.predictedClass)}</strong> (${res.latencyMs}ms, ${escapeHtml(res.modelVersion)}, ${res.isFallbackMode ? 'Rule Fallback' : 'Live Random Forest + SHAP'})`;
      }
    };
  }

  const runSim = async () => {
    const condEl = document.getElementById('whatIfCondition');
    if (!condEl) return;
    const sim = await apiFetch('/api/priority/what-if', {
      method: 'POST',
      body: JSON.stringify({
        incidentACode: 'INC-2026-001',
        incidentBCode: 'INC-2026-002',
        conditionKey: condEl.value,
      }),
    });
    const outEl = document.getElementById('whatIfOutput');
    if (outEl) {
      outEl.innerHTML = `
        <div class="notice-banner">
          <strong>Market Pothole (12 reports):</strong> ${escapeHtml(sim.incidentA.finalPriority)} (${sim.incidentA.rankScore}) |
          <strong>Clinic Entrance (1 report):</strong> ${escapeHtml(sim.incidentBPrevious.finalPriority)} &rarr; <strong>${escapeHtml(sim.incidentBSimulated.finalPriority)}</strong> (${sim.incidentBSimulated.rankScore})<br/>
          <em>Read-only simulation — database records unchanged.</em>
        </div>`;
    }
  };
  const condSelect = document.getElementById('whatIfCondition');
  if (condSelect) condSelect.onchange = runSim;
  await runSim();

  const dbscanBtn = document.getElementById('btnRunDbscanSimple');
  if (dbscanBtn) {
    dbscanBtn.onclick = async () => {
      const res = await apiFetch('/api/spatial/dbscan', {
        method: 'POST',
        body: JSON.stringify({ categories: ['roads'], epsKm: 0.4, minSamples: 3 }),
      });
      const outEl = document.getElementById('dbscanSimpleOut');
      if (outEl) {
        outEl.innerHTML = res.sufficient_data
          ? res.clusters.map((c) => `Cluster #${c.cluster_id}: ${c.incident_count} nearby road incidents (${escapeHtml(c.incident_codes.join(', '))})`).join('<br/>')
          : escapeHtml(res.message);
      }
    };
  }
}

async function renderAuditHistoryStage(stage) {
  const [logsRes, accRes] = await Promise.all([
    apiFetch('/api/audit/logs'),
    apiFetch('/api/audit/accountability'),
  ]);
  const logs = logsRes.logs || [];
  const alerts = accRes.alerts || [];

  stage.innerHTML = `
    <div class="card">
      <h2 style="margin:0 0 8px;font-size:18px;">${escapeHtml(t('audit_title'))}</h2>
      <p style="font-size:13px;color:var(--text-secondary);margin:0 0 12px;">
        ${escapeHtml(t('audit_sub'))}
      </p>
      ${
        alerts.length
          ? `<div class="notice-banner notice-warn" style="margin-bottom:12px;">
              <strong>Accountability Alerts (${alerts.length}):</strong> ${alerts.map((a) => escapeHtml(a.message || a.title || '')).join(' • ')}
            </div>`
          : ''
      }
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Details / Justification</th></tr></thead>
          <tbody>
            ${
              logs.length
                ? logs
                    .slice(0, 40)
                    .map(
                      (l) => `
                    <tr>
                      <td>${formatDate(l.created_at)}</td>
                      <td>${escapeHtml(l.actor_name || l.actor_role || 'System')}</td>
                      <td><span class="badge badge-info">${escapeHtml(l.action_type)}</span></td>
                      <td>${escapeHtml(l.justification || l.details_json || 'Recorded')}</td>
                    </tr>`
                    )
                    .join('')
                : '<tr><td colspan="4" style="color:var(--text-muted);">No audit entries recorded yet.</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

async function renderRemindersStage(stage) {
  const remData = await apiFetch('/api/reminders');
  const reminders = remData.reminders || [];

  stage.innerHTML = `
    <div class="card">
      <h2 style="margin:0 0 8px;font-size:18px;">${escapeHtml(t('reminders_title'))} (${reminders.length})</h2>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${
          reminders.length
            ? reminders
                .map(
                  (r) => `
                <div class="card" style="background:var(--surface-secondary);padding:12px 14px;">
                  <strong>${escapeHtml(r.title)}</strong>
                  <div style="font-size:12.5px;color:var(--text-secondary);margin-top:3px;">${escapeHtml(r.detail)}</div>
                </div>`
                )
                .join('')
            : '<div class="notice-banner">No overdue action reminders.</div>'
        }
      </div>
    </div>
  `;
}
