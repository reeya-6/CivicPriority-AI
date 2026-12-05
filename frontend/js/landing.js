import { getLang, setLang, t, applyStaticTranslations } from './i18n.js';

if (window.lucide && typeof window.lucide.createIcons === 'function') {
  window.lucide.createIcons();
}

applyStaticTranslations(document);

const langBtn = document.getElementById('btnLangToggle');
if (langBtn) {
  langBtn.addEventListener('click', () => {
    const next = setLang(getLang() === 'en' ? 'kn' : 'en');
    applyStaticTranslations(document);
    setAuthMode(mode);
    langBtn.textContent = next === 'kn' ? 'ಕನ್ನಡ / EN' : 'EN / ಕನ್ನಡ';
  });
}

const themeBtn = document.getElementById('btnToggleTheme');
if (themeBtn) {
  themeBtn.addEventListener('click', () => {
    const html = document.documentElement;
    html.setAttribute('data-theme', html.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
  });
}

const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isFinePointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches;

const cityCard = document.getElementById('heroCityCard');
const cityScene = document.getElementById('cityScene');
if (cityCard && cityScene && !prefersReducedMotion && isFinePointer) {
  cityCard.addEventListener('mousemove', (e) => {
    const rect = cityCard.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    const rx = (-ny * 9).toFixed(2);
    const ry = (nx * 9).toFixed(2);
    cityScene.style.setProperty('--rx', `${rx}deg`);
    cityScene.style.setProperty('--ry', `${ry}deg`);
  });
  cityCard.addEventListener('mouseleave', () => {
    cityScene.style.setProperty('--rx', '0deg');
    cityScene.style.setProperty('--ry', '0deg');
  });
}

const cursorEl = document.getElementById('customCursor');
const authModal = document.getElementById('authModal');
if (cursorEl && !prefersReducedMotion && isFinePointer) {
  window.addEventListener('mousemove', (e) => {
    const modalOpen = authModal && !authModal.classList.contains('hidden');
    const inInput = e.target && e.target.closest('input, textarea, select');
    if (modalOpen || inInput) {
      cursorEl.classList.remove('active');
      return;
    }
    cursorEl.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0) translate(-50%, -50%)`;
    cursorEl.classList.add('active');
    const overInteractive = Boolean(e.target && e.target.closest('a, button, .interactive-card'));
    cursorEl.classList.toggle('hovering', overInteractive);
  });
  document.addEventListener('mouseleave', () => cursorEl.classList.remove('active'));
}

const modal = authModal;
const tabLogin = document.getElementById('tabLogin');
const tabRegister = document.getElementById('tabRegister');
const regNameWrap = document.getElementById('regNameWrap');
const authTitle = document.getElementById('authModalTitle');
const authSubmit = document.getElementById('authSubmitBtn');
const authError = document.getElementById('authError');
let mode = 'login';

function setAuthMode(next) {
  mode = next;
  authError.classList.add('hidden');
  if (mode === 'register') {
    regNameWrap.classList.remove('hidden');
    tabRegister.classList.add('btn-primary');
    tabLogin.classList.remove('btn-primary');
    authTitle.textContent = t('auth_register_title');
    authSubmit.textContent = t('auth_submit_register');
  } else {
    regNameWrap.classList.add('hidden');
    tabLogin.classList.add('btn-primary');
    tabRegister.classList.remove('btn-primary');
    authTitle.textContent = t('auth_signin_title');
    authSubmit.textContent = t('auth_submit_signin');
  }
}

document.getElementById('btnOpenAuth')?.addEventListener('click', () => {
  setAuthMode('login');
  modal.classList.remove('hidden');
});
document.getElementById('btnCloseAuth')?.addEventListener('click', () => modal.classList.add('hidden'));
modal?.addEventListener('click', (e) => {
  if (e.target === modal) modal.classList.add('hidden');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
    modal.classList.add('hidden');
  }
});

tabLogin?.addEventListener('click', () => setAuthMode('login'));
tabRegister?.addEventListener('click', () => setAuthMode('register'));

async function performLogin(email, password) {
  const csrfRes = await fetch('/api/auth/csrf-token');
  const { csrfToken } = await csrfRes.json();
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Login failed');
  window.location.href = '/app.html';
}

document.getElementById('authForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  authError.classList.add('hidden');
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  const fullName = document.getElementById('authFullName').value.trim();
  try {
    if (mode === 'login') {
      await performLogin(email, password);
    } else {
      const csrfRes = await fetch('/api/auth/csrf-token');
      const { csrfToken } = await csrfRes.json();
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ email, password, fullName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Registration failed');
      window.location.href = '/app.html';
    }
  } catch (err) {
    authError.textContent = err.message;
    authError.classList.remove('hidden');
  }
});

const DEMO_CREDS = {
  ward_officer: ['officer@civicpriority.demo', 'DemoOfficer@123'],
  citizen: ['citizen@civicpriority.demo', 'DemoCitizen@123'],
  field_worker: ['worker1@civicpriority.demo', 'DemoWorker@123'],
};

document.querySelectorAll('[data-demo-login]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const role = btn.getAttribute('data-demo-login');
    const creds = DEMO_CREDS[role];
    if (!creds) return;
    btn.disabled = true;
    try {
      await performLogin(creds[0], creds[1]);
    } catch (err) {
      alert(err.message);
      btn.disabled = false;
    }
  });
});
