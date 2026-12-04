import { apiFetch, setCsrfToken, escapeHtml } from './api.js';
import { mountCitizenPortal } from './citizenPortal.js';
import { mountWorkerPortal } from './workerPortal.js';
import { mountOfficerCommandCenter, inspectIncident } from './officerCommandCenter.js';

async function refreshGlobalKpis() {
  try {
    const kpi = await apiFetch('/api/dashboard/summary');
    document.getElementById('kpiActive').textContent = kpi.totalActiveIncidents;
    document.getElementById('kpiCritical').textContent = kpi.criticalIncidents;
    document.getElementById('kpiOverdue').textContent = kpi.overdueInspections;
    document.getElementById('kpiCrews').textContent = kpi.availableCrews;
    document.getElementById('kpiPendingVerif').textContent = kpi.pendingRepairVerification;

    // Disable non-essential animations automatically during active emergencies
    if (kpi.criticalIncidents > 0) {
      document.body.classList.add('reduced-motion');
    }
  } catch (_err) {
    // Ignore if unauthenticated
  }
}

async function checkMlBadge() {
  try {
    const ml = await apiFetch('/api/priority/ml-health');
    const badge = document.getElementById('mlStatusBadge');
    if (ml.online) {
      badge.className = 'badge badge-low';
      badge.textContent = `ML Active (${ml.rf_version})`;
    } else {
      badge.className = 'badge badge-warn';
      badge.textContent = 'Rule Fallback Mode';
    }
  } catch (_err) {
    // Ignore
  }
}

async function setupNagrikMitra() {
  const drawer = document.getElementById('assistantDrawer');
  const toggle = document.getElementById('btnAssistantToggle');
  const closeBtn = document.getElementById('btnCloseAssistant');
  const presetsBox = document.getElementById('assistantPresets');
  const ansBox = document.getElementById('assistantAnswerBox');
  const form = document.getElementById('assistantForm');
  const input = document.getElementById('assistantInput');

  let presetsLoaded = false;

  async function askQuestion(q) {
    ansBox.textContent = 'Querying live municipal database...';
    try {
      const res = await apiFetch('/api/assistant/query', {
        method: 'POST',
        body: JSON.stringify({ question: q }),
      });
      ansBox.innerHTML = `
        <div style="font-size:11px;color:var(--accent-teal);margin-bottom:4px;">${escapeHtml(res.assistantMode)}</div>
        <div style="margin-bottom:8px;">${escapeHtml(res.answer)}</div>
        ${
          res.links && res.links.length > 0
            ? `<div style="display:flex;flex-wrap:wrap;gap:5px;">
                ${res.links
                  .map(
                    (l) => `<button type="button" class="btn btn-sm" data-nm-type="${escapeHtml(l.type)}" data-nm-id="${l.id}">${escapeHtml(l.code)}</button>`
                  )
                  .join('')}
              </div>`
            : ''
        }
      `;
      ansBox.querySelectorAll('[data-nm-type="incident"]').forEach((b) => {
        b.onclick = () => inspectIncident(Number(b.getAttribute('data-nm-id')));
      });
    } catch (err) {
      ansBox.textContent = err.message;
    }
  }

  toggle.addEventListener('click', async () => {
    drawer.classList.toggle('hidden');
    if (!presetsLoaded && !drawer.classList.contains('hidden')) {
      presetsLoaded = true;
      const p = await apiFetch('/api/assistant/presets');
      presetsBox.innerHTML = p.presets
        .map((q) => `<button type="button" class="btn btn-sm" style="font-size:11px;">${escapeHtml(q)}</button>`)
        .join('');
      presetsBox.querySelectorAll('button').forEach((btn) => {
        btn.onclick = () => askQuestion(btn.textContent);
      });
    }
  });

  closeBtn.addEventListener('click', () => drawer.classList.add('hidden'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (q) askQuestion(q);
  });
}

async function bootstrap() {
  const me = await fetch('/api/auth/me').then((r) => r.json());
  if (me.csrfToken) setCsrfToken(me.csrfToken);

  if (!me.authenticated || !me.user) {
    window.location.href = '/index.html';
    return;
  }

  const user = me.user;
  document.getElementById('topbarRoleSubtitle').textContent = `${user.fullName} (${user.role.replace('_', ' ')})`;

  const ward = await apiFetch('/api/ward');
  const mountEl = document.getElementById('workspaceMount');

  // Theme & Reduced Motion toggles
  document.getElementById('btnTheme').onclick = () => {
    const html = document.documentElement;
    html.setAttribute('data-theme', html.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
  };
  document.getElementById('btnReducedMotion').onclick = (e) => {
    document.body.classList.toggle('reduced-motion');
    e.target.textContent = document.body.classList.contains('reduced-motion') ? 'Motion: Reduced' : 'Motion: Auto';
  };
  document.getElementById('btnLogout').onclick = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
    window.location.href = '/index.html';
  };

  await refreshGlobalKpis();
  await checkMlBadge();

  if (user.role === 'ward_officer') {
    await setupNagrikMitra();
    await mountOfficerCommandCenter(mountEl, user, ward, refreshGlobalKpis);
  } else if (user.role === 'field_worker') {
    await mountWorkerPortal(mountEl, user, ward);
  } else {
    await mountCitizenPortal(mountEl, user, ward);
  }
}

bootstrap().catch((err) => {
  console.error('Bootstrap error:', err);
  document.getElementById('workspaceMount').innerHTML = `<div class="notice-banner notice-danger" style="margin:20px;">Failed to initialize workspace: ${escapeHtml(err.message)}</div>`;
});
