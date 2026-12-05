let cachedCsrfToken = null;

export function setCsrfToken(token) {
  cachedCsrfToken = token;
}

export async function ensureCsrfToken() {
  if (cachedCsrfToken) return cachedCsrfToken;
  const res = await fetch('/api/auth/csrf-token');
  const data = await res.json();
  cachedCsrfToken = data.csrfToken;
  return cachedCsrfToken;
}

export async function apiFetch(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  if (method !== 'GET' && method !== 'HEAD') {
    const token = await ensureCsrfToken();
    headers.set('X-CSRF-Token', token);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(url, {
    ...options,
    method,
    headers,
    credentials: 'same-origin',
  });
  const text = await resp.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch (_err) {
    data = { raw: text };
  }
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function priorityLabelText(priority, status) {
  if (status === 'verified_resolved') return 'Resolved';
  const p = String(priority || 'Medium');
  if (p === 'Critical') return 'Urgent (Critical)';
  if (p === 'Insufficient Data' || p === 'Manual Review') return p;
  return p;
}

export function priorityBadge(priority, status = null) {
  const p = status === 'verified_resolved' ? 'Resolved' : String(priority || 'Medium');
  const clsMap = {
    Critical: 'badge-critical',
    High: 'badge-high',
    Medium: 'badge-medium',
    Low: 'badge-low',
    'Manual Review': 'badge-info',
    'Insufficient Data': 'badge-warn',
    Resolved: 'badge-resolved',
  };
  return `<span class="badge ${clsMap[p] || 'badge-info'}">${escapeHtml(priorityLabelText(p, status))}</span>`;
}

export function priorityColorHex(priority, status) {
  if (status === 'verified_resolved') return '#64748B';
  switch (priority) {
    case 'Critical':
      return '#DC2626';
    case 'High':
      return '#EA580C';
    case 'Medium':
      return '#CA8A04';
    case 'Low':
      return '#16803D';
    default:
      return '#0284C7';
  }
}

export function formatDate(dt) {
  if (!dt) return '—';
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return String(dt);
  return d.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function openModal(htmlContent) {
  const backdrop = document.getElementById('modalBackdrop');
  const card = document.getElementById('modalCard');
  card.innerHTML = htmlContent;
  backdrop.classList.remove('hidden');
}

export function closeModal() {
  document.getElementById('modalBackdrop').classList.add('hidden');
}

let drawerReturnFocusEl = null;

export function openCaseDrawer(htmlContent, triggerEl = null) {
  const backdrop = document.getElementById('caseDrawerBackdrop');
  const drawer = document.getElementById('caseDrawer');
  if (!backdrop || !drawer) return;
  drawerReturnFocusEl = triggerEl || document.activeElement;
  drawer.innerHTML = htmlContent;
  backdrop.classList.remove('hidden');
  drawer.classList.remove('hidden');
  requestAnimationFrame(() => {
    backdrop.classList.add('open');
    drawer.classList.add('open');
    const closeBtn = drawer.querySelector('[data-close-drawer]') || drawer;
    if (closeBtn && typeof closeBtn.focus === 'function') {
      closeBtn.focus({ preventScroll: true });
    }
  });
}

export function closeCaseDrawer() {
  const backdrop = document.getElementById('caseDrawerBackdrop');
  const drawer = document.getElementById('caseDrawer');
  if (!backdrop || !drawer) return;
  backdrop.classList.remove('open');
  drawer.classList.remove('open');
  setTimeout(() => {
    if (!drawer.classList.contains('open')) {
      backdrop.classList.add('hidden');
      drawer.classList.add('hidden');
    }
  }, 300);
  if (drawerReturnFocusEl && typeof drawerReturnFocusEl.focus === 'function') {
    drawerReturnFocusEl.focus({ preventScroll: true });
    drawerReturnFocusEl = null;
  }
}

export function animateCounter(el, targetValue) {
  if (!el) return;
  const num = Number(targetValue);
  if (!Number.isFinite(num)) {
    el.textContent = targetValue ?? '--';
    return;
  }
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || num === 0) {
    el.textContent = String(num);
    return;
  }
  const start = performance.now();
  const duration = 420;
  function tick(now) {
    const progress = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    el.textContent = String(Math.round(num * eased));
    if (progress < 1) {
      requestAnimationFrame(tick);
    } else {
      el.textContent = String(num);
    }
  }
  requestAnimationFrame(tick);
}
