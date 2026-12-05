import { apiFetch, setCsrfToken, escapeHtml, closeCaseDrawer, closeModal } from './api.js';
import { mountCitizenPortal } from './citizenPortal.js';
import { mountWorkerPortal } from './workerPortal.js';
import { mountOfficerCommandCenter } from './officerCommandCenter.js';
import { getLang, setLang } from './i18n.js';
import { clearAllOfflineDrafts } from './offlineStore.js';

export function updateMapStatusBadge(statusInfo) {
  const badge = document.getElementById('mapStatusBadge');
  if (!badge || !statusInfo) return;
  if (statusInfo.provider === 'google_maps') {
    badge.className = 'badge badge-low';
    badge.textContent = 'Google Maps Active';
    badge.title = statusInfo.message || '';
  } else if (statusInfo.status === 'missing_key_fallback' || statusInfo.status === 'fallback_after_error') {
    badge.className = 'badge badge-warn';
    badge.textContent = statusInfo.status === 'missing_key_fallback' ? 'Demo Ward View (Key Needed)' : 'Demo Ward View (Fallback)';
    badge.title = statusInfo.message || '';
  } else {
    badge.className = 'badge badge-info';
    badge.textContent = 'Demo Ward View (No-Key)';
    badge.title = statusInfo.message || '';
  }
}

function bindGlobalNavigationControls() {
  const btn = document.getElementById('btnToggleNav');
  if (btn) {
    btn.onclick = () => {
      const layout = document.getElementById('commandLayout');
      if (!layout) return;
      if (window.innerWidth <= 960) {
        layout.classList.toggle('mobile-nav-open');
      } else {
        layout.classList.toggle('nav-collapsed');
      }
      window.dispatchEvent(new Event('resize'));
    };
  }

  const backBtn = document.getElementById('btnBackRole');
  if (backBtn) {
    backBtn.onclick = () => {
      // Return to primary tab/section of current role workspace, or browser back
      const firstNav = document.querySelector('#leftNav .nav-item');
      if (firstNav && !firstNav.classList.contains('active')) {
        firstNav.click();
      } else if (window.history.length > 1) {
        window.history.back();
      } else {
        window.location.href = '/index.html';
      }
    };
  }

  const drawerBackdrop = document.getElementById('caseDrawerBackdrop');
  if (drawerBackdrop) {
    drawerBackdrop.onclick = () => closeCaseDrawer();
  }

  const modalBackdrop = document.getElementById('modalBackdrop');
  if (modalBackdrop) {
    modalBackdrop.onclick = (e) => {
      if (e.target === modalBackdrop) closeModal();
    };
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const modalEl = document.getElementById('modalBackdrop');
      if (modalEl && !modalEl.classList.contains('hidden')) {
        closeModal();
        return;
      }
      const drawerEl = document.getElementById('caseDrawer');
      if (drawerEl && drawerEl.classList.contains('open')) {
        closeCaseDrawer();
      }
    }
  });
}

async function refreshGlobalKpis() {
  try {
    const kpi = await apiFetch('/api/dashboard/summary');
    document.getElementById('kpiActive').textContent = kpi.totalActiveIncidents;
    document.getElementById('kpiCritical').textContent = kpi.criticalIncidents;
    document.getElementById('kpiOverdue').textContent = kpi.overdueInspections;
    document.getElementById('kpiCrews').textContent = kpi.availableCrews;
  } catch (_err) {}
}

async function checkMlBadge() {
  try {
    const ml = await apiFetch('/api/priority/ml-health');
    const badge = document.getElementById('mlStatusBadge');
    if (ml.online) {
      badge.className = 'badge badge-low';
      badge.textContent = 'AI Active (Random Forest)';
    } else {
      badge.className = 'badge badge-warn';
      badge.textContent = 'Rule-Based Mode';
    }
  } catch (_err) {}
}

async function bootstrap() {
  bindGlobalNavigationControls();

  document.getElementById('btnTheme').onclick = () => {
    const html = document.documentElement;
    html.setAttribute('data-theme', html.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
  };
  document.getElementById('btnLangToggle').onclick = () => {
    const next = setLang(getLang() === 'en' ? 'kn' : 'en');
    document.getElementById('btnLangToggle').textContent = next === 'kn' ? 'ಕನ್ನಡ / EN' : 'EN / ಕನ್ನಡ';
    window.location.reload();
  };
  document.getElementById('btnLangToggle').textContent = getLang() === 'kn' ? 'ಕನ್ನಡ / EN' : 'EN / ಕನ್ನಡ';

  document.getElementById('btnLogout').onclick = async () => {
    try {
      await clearAllOfflineDrafts();
      await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
    } catch (_err) {}
    window.location.href = '/index.html';
  };

  const me = await fetch('/api/auth/me').then((r) => r.json());
  if (me.csrfToken) setCsrfToken(me.csrfToken);

  if (!me.authenticated || !me.user) {
    window.location.href = '/index.html';
    return;
  }

  const user = me.user;
  document.getElementById('topbarRoleSubtitle').textContent = `${user.fullName} — ${user.role.replace('_', ' ')}`;

  const ward = await apiFetch('/api/ward');
  const mountEl = document.getElementById('workspaceMount');

  await checkMlBadge();

  if (user.role === 'ward_officer') {
    await refreshGlobalKpis();
    await mountOfficerCommandCenter(mountEl, user, ward, refreshGlobalKpis);
  } else if (user.role === 'field_worker') {
    await mountWorkerPortal(mountEl, user, ward);
  } else {
    await mountCitizenPortal(mountEl, user, ward);
  }
}

bootstrap().catch((err) => {
  console.error('Bootstrap error:', err);
  document.getElementById('workspaceMount').innerHTML = `<div class="notice-banner notice-danger" style="margin:20px;">Failed to load workspace: ${escapeHtml(err.message)}</div>`;
});
