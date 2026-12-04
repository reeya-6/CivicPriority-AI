const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isTouch = window.matchMedia('(pointer: coarse)').matches;

// Liquid cursor grid reveal (desktop fine pointer only, respects reduced-motion)
if (!reducedMotion && !isTouch) {
  const grid = document.getElementById('cursorGrid');
  window.addEventListener('pointermove', (e) => {
    if (!grid) return;
    grid.style.setProperty('--mx', `${e.clientX}px`);
    grid.style.setProperty('--my', `${e.clientY}px`);
  });
}

// Clip-path section reveals with GSAP
if (!reducedMotion && window.gsap) {
  window.gsap.from('.reveal-section', {
    opacity: 0,
    y: 18,
    duration: 0.55,
    stagger: 0.1,
    ease: 'power2.out',
  });
}

// Optional lightweight Three.js abstract city node visualization (with SVG fallback)
async function initThreeVisual() {
  if (reducedMotion) return;
  try {
    const THREE = await import('/vendor/three/three.module.min.js');
    const canvas = document.getElementById('heroThreeCanvas');
    const wrap = document.getElementById('heroCanvasWrap');
    const svg = document.getElementById('heroFallbackSvg');
    if (!canvas || !wrap) return;

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(wrap.clientWidth, wrap.clientHeight);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, wrap.clientWidth / wrap.clientHeight, 0.1, 100);
    camera.position.set(0, 6.5, 9.5);
    camera.lookAt(0, 0, 0);

    const gridHelper = new THREE.GridHelper(10, 12, 0x14b8a6, 0x1e3a5f);
    scene.add(gridHelper);

    const group = new THREE.Group();
    const colors = [0x14b8a6, 0x06b6d4, 0xef4444, 0xf97316, 0xa855f7];
    for (let i = 0; i < 16; i++) {
      const h = 0.5 + (i % 4) * 0.55;
      const geo = new THREE.BoxGeometry(0.42, h, 0.42);
      const mat = new THREE.MeshBasicMaterial({
        color: colors[i % colors.length],
        wireframe: i % 3 === 0,
        transparent: true,
        opacity: 0.85,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const gx = ((i % 4) - 1.5) * 1.9;
      const gz = (Math.floor(i / 4) - 1.5) * 1.9;
      mesh.position.set(gx, h / 2, gz);
      group.add(mesh);
    }
    scene.add(group);

    svg.classList.add('hidden');
    canvas.classList.remove('hidden');

    let rafId = null;
    const animate = () => {
      group.rotation.y += 0.0035;
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };
    animate();

    window.addEventListener('beforeunload', () => {
      if (rafId) cancelAnimationFrame(rafId);
      renderer.dispose();
    });
  } catch (_err) {
    // Keep crisp SVG fallback silently
  }
}
initThreeVisual();

// Theme toggle
const themeBtn = document.getElementById('btnToggleTheme');
if (themeBtn) {
  themeBtn.addEventListener('click', () => {
    const html = document.documentElement;
    html.setAttribute('data-theme', html.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
  });
}

// Auth Modal & Demo Logins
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
