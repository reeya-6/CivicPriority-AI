if (window.lucide && typeof window.lucide.createIcons === 'function') {
  window.lucide.createIcons();
}

const themeBtn = document.getElementById('btnToggleTheme');
if (themeBtn) {
  themeBtn.addEventListener('click', () => {
    const html = document.documentElement;
    html.setAttribute('data-theme', html.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
  });
}

const modal = document.getElementById('authModal');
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
    authTitle.textContent = 'Register Citizen Account';
    authSubmit.textContent = 'Create Citizen Account';
  } else {
    regNameWrap.classList.add('hidden');
    tabLogin.classList.add('btn-primary');
    tabRegister.classList.remove('btn-primary');
    authTitle.textContent = 'Sign In to CivicPriority AI';
    authSubmit.textContent = 'Sign In';
  }
}

document.getElementById('btnOpenAuth')?.addEventListener('click', () => {
  setAuthMode('login');
  modal.classList.remove('hidden');
});
document.getElementById('btnCloseAuth')?.addEventListener('click', () => modal.classList.add('hidden'));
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
