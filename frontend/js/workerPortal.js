import { apiFetch, escapeHtml, priorityBadge, priorityColorHex, openModal, closeModal } from './api.js';
import { createWardMap, renderGoogleMapsButtons } from './mapProvider.js';
import { updateMapStatusBadge } from './app.js';
import { t, statusLabel, applyStaticTranslations, onLangChange } from './i18n.js';

let workerSection = 'assigned';
let workerMap = null;

function buildTaskTimelineHtml(taskStatus) {
  const isSubmitted = taskStatus === 'submitted_for_verification';
  const isVerified = taskStatus === 'verified';
  const steps = [
    { label: t('st_assigned'), done: true, current: false },
    { label: t('st_in_progress'), done: isSubmitted || isVerified, current: !isSubmitted && !isVerified },
    { label: t('st_verified'), done: isVerified, current: isSubmitted },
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
        <div class="nav-section-title" data-i18n="wrk_nav_section">Field Operations</div>
        <button class="nav-item ${workerSection === 'assigned' ? 'active' : ''}" data-wnav="assigned" data-i18n-title="wrk_tab_assigned">
          <i data-lucide="Wrench" style="width:17px;height:17px;flex-shrink:0;"></i>
          <span class="nav-label" data-i18n="wrk_tab_assigned">Assigned Tasks</span>
        </button>
        <button class="nav-item ${workerSection === 'inspections' ? 'active' : ''}" data-wnav="inspections" data-i18n-title="wrk_tab_inspections">
          <i data-lucide="ClipboardCheck" style="width:17px;height:17px;flex-shrink:0;"></i>
          <span class="nav-label" data-i18n="wrk_tab_inspections">Inspections</span>
        </button>
        <button class="nav-item ${workerSection === 'completed' ? 'active' : ''}" data-wnav="completed" data-i18n-title="wrk_tab_completed">
          <i data-lucide="CheckCircle2" style="width:17px;height:17px;flex-shrink:0;"></i>
          <span class="nav-label" data-i18n="wrk_tab_completed">Completed Work</span>
        </button>
        <button class="nav-item ${workerSection === 'report_new' ? 'active' : ''}" data-wnav="report_new" data-i18n-title="wrk_tab_report">
          <i data-lucide="PlusCircle" style="width:17px;height:17px;flex-shrink:0;"></i>
          <span class="nav-label" data-i18n="wrk_tab_report">Report New Problem</span>
        </button>
        <div style="margin-top:auto;">
          <div class="nav-divider"></div>
          <a class="nav-item" href="/index.html" data-i18n-title="btn_home">
            <i data-lucide="Home" style="width:17px;height:17px;flex-shrink:0;"></i>
            <span class="nav-label" data-i18n="btn_home">Home</span>
          </a>
        </div>
      </nav>

      <section class="center-stage" id="workerStage">
        <div class="worker-shell">
          <div class="notice-banner">
            <strong>${escapeHtml(t('btn_worker_portal'))} (${escapeHtml(user.fullName)})</strong> — <span data-i18n="wrk_banner">Open directions, record site inspections, and upload repair photos for Officer Verification.</span>
          </div>

          <div class="worker-tabs" role="tablist" aria-label="Task categories">
            <button class="worker-tab ${workerSection === 'assigned' ? 'active' : ''}" data-wnav-tab="assigned" data-i18n="wrk_tab_assigned">Assigned Tasks</button>
            <button class="worker-tab ${workerSection === 'inspections' ? 'active' : ''}" data-wnav-tab="inspections" data-i18n="wrk_tab_inspections">Inspections</button>
            <button class="worker-tab ${workerSection === 'completed' ? 'active' : ''}" data-wnav-tab="completed" data-i18n="wrk_tab_completed">Completed Work</button>
            <button class="worker-tab ${workerSection === 'report_new' ? 'active' : ''}" data-wnav-tab="report_new" data-i18n="wrk_tab_report">+ Report New Problem</button>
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
  applyStaticTranslations(mountEl);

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

  onLangChange(() => {
    if (!document.getElementById('workerViewHost')) return;
    applyStaticTranslations(mountEl);
    renderWorkerSection(ward);
  });
}

async function renderWorkerSection(ward) {
  const host = document.getElementById('workerViewHost');
  if (!host) return;

  if (workerMap) {
    try { workerMap.destroy(); } catch (_e) {}
    workerMap = null;
  }

  if (workerSection === 'report_new') {
    const prevCat = document.getElementById('wdCategory')?.value || 'roads';
    const prevTitle = document.getElementById('wdTitle')?.value || '';
    const prevDesc = document.getElementById('wdDesc')?.value || '';

    host.innerHTML = `
      <section class="card" style="max-width:680px;">
        <h2 style="margin:0 0 6px;font-size:18px;">${escapeHtml(t('wrk_disc_title'))}</h2>
        <p style="font-size:13px;color:var(--text-secondary);margin:0 0 14px;">
          ${escapeHtml(t('wrk_disc_sub'))}
        </p>
        <form id="workerDiscoveryForm">
          <div class="grid-2">
            <div class="field-group">
              <label for="wdCategory">${escapeHtml(t('th_category'))}</label>
              <select class="select" id="wdCategory">
                <option value="roads">${escapeHtml(t('cat_roads'))}</option>
                <option value="drainage">${escapeHtml(t('cat_drainage'))}</option>
                <option value="water_networks">${escapeHtml(t('cat_water'))}</option>
                <option value="streetlights">${escapeHtml(t('cat_streetlights'))}</option>
                <option value="public_buildings">${escapeHtml(t('cat_buildings'))}</option>
              </select>
            </div>
            <div class="field-group">
              <label for="wdTitle">${escapeHtml(t('cit_title_lbl'))}</label>
              <input class="input" id="wdTitle" required value="${escapeHtml(prevTitle)}" />
            </div>
          </div>
          <div class="field-group">
            <label for="wdDesc">${escapeHtml(t('wrk_disc_notes'))}</label>
            <textarea class="textarea" id="wdDesc" rows="3" required>${escapeHtml(prevDesc)}</textarea>
          </div>
          <div class="grid-2">
            <div class="field-group"><label for="wdLat">Latitude</label><input class="input" id="wdLat" type="number" step="0.000001" value="${ward.center.lat}" /></div>
            <div class="field-group"><label for="wdLng">Longitude</label><input class="input" id="wdLng" type="number" step="0.000001" value="${ward.center.lng}" /></div>
          </div>
          <div id="wdMsg" class="notice-banner hidden" style="margin-bottom:10px;"></div>
          <button class="btn btn-primary btn-lg" type="submit">${escapeHtml(t('wrk_disc_submit'))}</button>
        </form>
      </section>
    `;
    document.getElementById('wdCategory').value = prevCat;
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
        msg.textContent = `${created.incidentCode} — OK`;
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
    filtered = allTasks.filter((tItem) => tItem.task_type !== 'proactive_inspection' && !['verified', 'submitted_for_verification'].includes(tItem.status));
  } else if (workerSection === 'inspections') {
    filtered = allTasks.filter((tItem) => tItem.task_type === 'proactive_inspection' && tItem.status !== 'verified');
  } else {
    filtered = allTasks.filter((tItem) => ['verified', 'submitted_for_verification'].includes(tItem.status));
  }

  const sectionTitle =
    workerSection === 'assigned'
      ? t('wrk_tab_assigned')
      : workerSection === 'inspections'
        ? t('wrk_tab_inspections')
        : t('wrk_tab_completed');

  host.innerHTML = `
    <div class="grid-2" style="align-items:start;">
      <section class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <h2 style="margin:0;font-size:18px;">${escapeHtml(sectionTitle)} (${filtered.length})</h2>
          <button class="btn btn-sm" id="btnRefreshTasks">${escapeHtml(t('btn_refresh'))}</button>
        </div>
        <div id="workerTasksList" style="display:flex;flex-direction:column;gap:12px;">
          ${
            filtered.length === 0
              ? `<div class="notice-banner">${escapeHtml(t('wrk_no_items'))}</div>`
              : filtered
                  .map((tItem) => {
                    const lat = tItem.latitude || tItem.asset_lat;
                    const lng = tItem.longitude || tItem.asset_lng;
                    const isSubmitted = tItem.status === 'submitted_for_verification';
                    const isVerified = tItem.status === 'verified';
                    const accentCol = tItem.task_type === 'proactive_inspection' ? '#7C3AED' : priorityColorHex(tItem.final_priority || 'Medium', tItem.status);
                    return `
                      <div class="card worker-task-card" style="border-left-color:${accentCol};">
                        <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;">
                          <div>
                            <div style="font-family:var(--font-mono);font-size:11.5px;color:var(--accent-hover);font-weight:700;">${escapeHtml(tItem.incident_code || tItem.asset_code)}</div>
                            <strong style="font-size:15.5px;">${escapeHtml(tItem.incident_title || tItem.asset_name || tItem.incident_code)}</strong>
                          </div>
                          ${priorityBadge(tItem.final_priority || (tItem.task_type === 'proactive_inspection' ? 'Inspection' : 'Medium'))}
                        </div>

                        ${buildTaskTimelineHtml(tItem.status)}

                        <div style="font-size:13px;color:var(--text-secondary);margin:4px 0;">
                          <strong>${escapeHtml(t('lbl_location'))}</strong> ${escapeHtml(tItem.nearby_address || tItem.landmark || 'Ward 42 Demo Site')}
                        </div>
                        <div style="font-size:13px;color:var(--text-primary);margin:4px 0 10px;">
                          <strong>${escapeHtml(t('lbl_instructions'))}</strong> ${escapeHtml(tItem.inspection_instructions)}
                        </div>

                        <div class="worker-action-row" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                          ${renderGoogleMapsButtons(lat, lng, false)}
                          ${
                            tItem.incident_id && !isSubmitted && !isVerified
                              ? `<button class="btn btn-primary" data-submit-repair="${tItem.id}" data-lat="${lat || ward.center.lat}" data-lng="${lng || ward.center.lng}">${escapeHtml(t('wrk_btn_upload'))}</button>`
                              : tItem.asset_id && !isVerified && tItem.task_type === 'proactive_inspection'
                                ? `<button class="btn btn-primary" data-record-insp="${tItem.asset_id}" data-asset-code="${escapeHtml(tItem.asset_code)}" data-asset-name="${escapeHtml(tItem.asset_name)}">${escapeHtml(t('wrk_btn_record_insp'))}</button>`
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
        <h2 style="margin:0 0 6px;font-size:17px;">${escapeHtml(t('wrk_task_locs'))}</h2>
        <div id="workerMapSubtitle" style="font-size:12px;color:var(--text-secondary);margin-bottom:10px;">
          ...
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
        if (sub && info?.message) sub.textContent = info.message;
      },
      onFallbackReloadNeeded: () => renderWorkerSection(ward),
    });
    if (workerMap) {
      for (const tItem of filtered) {
        const lat = tItem.latitude || tItem.asset_lat;
        const lng = tItem.longitude || tItem.asset_lng;
        if (lat && lng) {
          workerMap.addCirclePin({
            lat: Number(lat),
            lng: Number(lng),
            radius: 8,
            color: '#FFFFFF',
            fillColor: tItem.task_type === 'proactive_inspection' ? '#7C3AED' : priorityColorHex(tItem.final_priority || 'Medium', tItem.status),
            fillOpacity: 0.92,
            tooltip: `${escapeHtml(tItem.incident_code || tItem.asset_code)}: ${escapeHtml(tItem.incident_title || tItem.asset_name)}`,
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
        <h3 style="margin-top:0;">${escapeHtml(t('wrk_btn_upload'))}</h3>
        <div class="notice-banner" style="margin-bottom:12px;">
          ${escapeHtml(t('wrk_banner'))}
        </div>
        <div class="field-group"><label for="repCond">Site Observation</label><textarea class="textarea" id="repCond" required></textarea></div>
        <div class="field-group"><label for="repSum">Repair Work Summary</label><textarea class="textarea" id="repSum" required></textarea></div>
        <div class="grid-2">
          <div class="field-group"><label for="repBefore">Before Photo</label><input class="input" id="repBefore" type="file" accept="image/*" /></div>
          <div class="field-group"><label for="repAfter">After Photo</label><input class="input" id="repAfter" type="file" accept="image/*" /></div>
        </div>
        <details style="font-size:12px;margin-bottom:12px;">
          <summary style="cursor:pointer;color:var(--accent-hover);font-weight:600;">${escapeHtml(t('adv_loc_details'))}</summary>
          <div class="grid-2" style="margin-top:6px;">
            <div class="field-group"><label>Lat</label><input class="input" id="repLat" type="number" step="0.000001" value="${btn.getAttribute('data-lat')}"/></div>
            <div class="field-group"><label>Lng</label><input class="input" id="repLng" type="number" step="0.000001" value="${btn.getAttribute('data-lng')}"/></div>
          </div>
        </details>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="btn" id="repCancel">${escapeHtml(t('btn_cancel'))}</button>
          <button class="btn btn-primary" id="repSave">${escapeHtml(t('ca_send'))}</button>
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
        <h3 style="margin-top:0;">${escapeHtml(t('wrk_btn_record_insp'))} — ${escapeHtml(btn.getAttribute('data-asset-code'))}</h3>
        <p style="font-size:12.5px;color:var(--text-secondary);">${escapeHtml(btn.getAttribute('data-asset-name'))}</p>
        <div class="field-group">
          <label for="inspCond">${escapeHtml(t('th_condition'))}</label>
          <select class="select" id="inspCond">
            <option value="good">Good</option>
            <option value="fair">Fair</option>
            <option value="poor">Poor</option>
            <option value="critical">${escapeHtml(t('prio_critical'))}</option>
          </select>
        </div>
        <div class="field-group"><label><input type="checkbox" id="inspDefects" /> Defect found</label></div>
        <div class="field-group"><label for="inspNotes">Notes</label><textarea class="textarea" id="inspNotes" rows="3"></textarea></div>
        <div style="display:flex;gap:8px;justify-content:flex-end;">
          <button class="btn" id="inspCancel">${escapeHtml(t('btn_cancel'))}</button>
          <button class="btn btn-primary" id="inspSave">${escapeHtml(t('ca_send'))}</button>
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
