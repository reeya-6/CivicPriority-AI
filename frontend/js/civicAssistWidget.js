import { apiFetch, escapeHtml } from './api.js';
import { t, getLang, onLangChange } from './i18n.js';

function formatSafeReplyText(rawText) {
  // Strictly escape HTML first so no script/HTML from DB or Gemini can ever execute,
  // then apply safe minimal formatting for **bold** and line breaks.
  const escaped = escapeHtml(rawText || '');
  return escaped
    .replace(/\*\*([^*\n]{1,120})\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br/>');
}

export function clearAllCivicAssistSessions() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith('cp_civicassist_')) {
        sessionStorage.removeItem(k);
      }
    }
  } catch (_e) {}
}

function getLocalizedSuggestedQuestions(role) {
  if (role === 'ward_officer') {
    return [t('ca_off_q1'), t('ca_off_q2'), t('ca_off_q3'), t('ca_off_q4')];
  }
  if (role === 'field_worker') {
    return [t('ca_wrk_q1'), t('ca_wrk_q2'), t('ca_wrk_q3')];
  }
  return [t('ca_cit_q1'), t('ca_cit_q2'), t('ca_cit_q3')];
}

export async function mountCivicAssistWidget(user) {
  if (!user || !user.id) return;

  // Avoid duplicate mounts
  document.getElementById('civicAssistRoot')?.remove();

  let statusData;
  try {
    statusData = await apiFetch('/api/chatbot/status');
  } catch (_err) {
    statusData = {
      assistantName: 'CivicAssist AI',
      tagline: 'Your municipal intelligence assistant.',
      welcomeMessage:
        "Hello! I'm CivicAssist AI. I can help you understand infrastructure problems, maintenance priorities, preventive inspections and your assigned tasks. How can I help you today?",
      role: user.role,
      aiAvailable: false,
      mode: 'fallback',
      suggestedQuestions: [],
    };
  }

  const storageKey = `cp_civicassist_${user.id}_${user.role}`;
  let conversation = [];
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (saved) conversation = JSON.parse(saved);
    if (!Array.isArray(conversation)) conversation = [];
  } catch (_e) {
    conversation = [];
  }

  function saveConversation() {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(conversation.slice(-20)));
    } catch (_e) {}
  }

  const root = document.createElement('div');
  root.id = 'civicAssistRoot';
  root.className = 'civicassist-root';
  root.innerHTML = `
    <section
      id="civicAssistPanel"
      class="civicassist-panel hidden"
      role="dialog"
      aria-label="CivicAssist AI Chat"
      aria-hidden="true"
    >
      <header class="civicassist-head">
        <div class="civicassist-head-brand">
          <div class="civicassist-bot-avatar" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 2v3" />
              <rect x="4" y="6" width="16" height="12" rx="4" />
              <circle cx="9.5" cy="12" r="1" fill="currentColor" />
              <circle cx="14.5" cy="12" r="1" fill="currentColor" />
              <path d="M9 15.5c1.8 1 4.2 1 6 0" />
            </svg>
          </div>
          <div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong style="font-size:14.5px;color:#FFFFFF;">${escapeHtml(t('ca_name'))}</strong>
              <span id="civicAssistStatusPill" class="civicassist-status-pill ${statusData.aiAvailable ? 'online' : 'fallback'}">
                ${escapeHtml(statusData.aiAvailable ? t('ca_pill_gemini') : t('ca_pill_fallback'))}
              </span>
            </div>
            <div id="civicAssistTagline" style="font-size:11px;color:rgba(255,255,255,0.78);">${escapeHtml(t('ca_tagline'))}</div>
          </div>
        </div>

        <div class="civicassist-head-actions">
          <button type="button" class="civicassist-icon-btn" id="civicAssistClearBtn" title="Clear conversation" aria-label="Clear conversation">${escapeHtml(t('ca_clear'))}</button>
          <button type="button" class="civicassist-icon-btn" id="civicAssistMinimizeBtn" title="Minimize" aria-label="Minimize chatbot">${escapeHtml(t('ca_minimize'))}</button>
          <button type="button" class="civicassist-icon-btn" id="civicAssistCloseBtn" title="Close" aria-label="Close chatbot">&times;</button>
        </div>
      </header>

      <div class="civicassist-messages" id="civicAssistMessages" aria-live="polite"></div>

      <div class="civicassist-suggestions" id="civicAssistSuggestions"></div>

      <div class="civicassist-typing hidden" id="civicAssistTyping" aria-label="CivicAssist AI is typing">
        <span></span><span></span><span></span>
        <span id="civicAssistTypingText" style="font-size:11.5px;color:var(--text-secondary);margin-left:4px;">${escapeHtml(t('ca_typing'))}</span>
      </div>

      <div class="civicassist-error hidden" id="civicAssistErrorBox">
        <span id="civicAssistErrorText"></span>
        <button type="button" class="btn btn-sm" id="civicAssistRetryBtn">${escapeHtml(t('ca_retry'))}</button>
      </div>

      <form class="civicassist-form" id="civicAssistForm">
        <input
          type="text"
          id="civicAssistInput"
          class="input civicassist-input"
          maxlength="600"
          autocomplete="off"
          placeholder="${escapeHtml(t('ca_placeholder'))}"
          aria-label="Ask CivicAssist AI"
        />
        <button type="submit" class="btn btn-primary civicassist-send-btn" id="civicAssistSendBtn">${escapeHtml(t('ca_send'))}</button>
      </form>
    </section>

    <button
      type="button"
      id="civicAssistToggleBtn"
      class="civicassist-fab"
      aria-label="Open CivicAssist AI"
      aria-expanded="false"
      aria-controls="civicAssistPanel"
    >
      <span class="civicassist-fab-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      </span>
      <span class="civicassist-fab-label">CivicAssist AI</span>
    </button>
  `;

  document.body.appendChild(root);

  const panel = document.getElementById('civicAssistPanel');
  const toggleBtn = document.getElementById('civicAssistToggleBtn');
  const messagesEl = document.getElementById('civicAssistMessages');
  const typingEl = document.getElementById('civicAssistTyping');
  const errorBox = document.getElementById('civicAssistErrorBox');
  const errorText = document.getElementById('civicAssistErrorText');
  const retryBtn = document.getElementById('civicAssistRetryBtn');
  const inputEl = document.getElementById('civicAssistInput');
  const sendBtn = document.getElementById('civicAssistSendBtn');
  const statusPill = document.getElementById('civicAssistStatusPill');

  let isOpen = false;
  let isSending = false;
  let lastFailedQuestion = null;

  function renderSuggestions() {
    const sugBox = document.getElementById('civicAssistSuggestions');
    if (!sugBox) return;
    const qs = getLocalizedSuggestedQuestions(user.role);
    sugBox.innerHTML = qs
      .map((q) => `<button type="button" class="civicassist-chip" data-ca-suggest="${escapeHtml(q)}">${escapeHtml(q)}</button>`)
      .join('');
    sugBox.querySelectorAll('[data-ca-suggest]').forEach((chip) => {
      chip.addEventListener('click', () => {
        sendQuestion(chip.getAttribute('data-ca-suggest'));
      });
    });
  }

  function renderMessages() {
    const welcomeHtml = `
      <div class="civicassist-msg assistant">
        <div class="civicassist-bubble assistant">
          <div>${formatSafeReplyText(t('ca_welcome'))}</div>
        </div>
      </div>
    `;

    const historyHtml = conversation
      .map(
        (m) => `
      <div class="civicassist-msg ${m.role === 'user' ? 'user' : 'assistant'}">
        <div class="civicassist-bubble ${m.role === 'user' ? 'user' : 'assistant'}">
          <div>${formatSafeReplyText(m.text)}</div>
          ${
            m.role === 'assistant'
              ? `<div class="civicassist-meta">${
                  m.source === 'gemini'
                    ? `${escapeHtml(t('ca_meta_gemini'))} (${escapeHtml(m.modelUsed || 'Flash')})`
                    : escapeHtml(t('ca_meta_fallback'))
                }</div>`
              : ''
          }
        </div>
      </div>
    `
      )
      .join('');

    messagesEl.innerHTML = welcomeHtml + historyHtml;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function setPanelOpen(nextOpen) {
    isOpen = nextOpen;
    toggleBtn.setAttribute('aria-expanded', String(isOpen));
    panel.setAttribute('aria-hidden', String(!isOpen));

    if (isOpen) {
      panel.classList.remove('hidden');
      requestAnimationFrame(() => {
        panel.classList.add('open');
        inputEl.focus({ preventScroll: true });
        messagesEl.scrollTop = messagesEl.scrollHeight;
      });
    } else {
      panel.classList.remove('open');
      setTimeout(() => {
        if (!isOpen) panel.classList.add('hidden');
      }, 260);
    }
  }

  async function sendQuestion(rawQuestion) {
    const q = String(rawQuestion || '').trim();
    if (!q || isSending) return;

    errorBox.classList.add('hidden');
    lastFailedQuestion = null;
    isSending = true;
    sendBtn.disabled = true;
    inputEl.value = '';

    const priorHistory = conversation.slice(-6).map((m) => ({ role: m.role, text: m.text }));
    conversation.push({ role: 'user', text: q });
    saveConversation();
    renderMessages();

    typingEl.classList.remove('hidden');
    messagesEl.scrollTop = messagesEl.scrollHeight;

    try {
      const resp = await apiFetch('/api/chatbot/message', {
        method: 'POST',
        body: JSON.stringify({
          question: q,
          history: priorHistory,
          language: getLang(),
        }),
      });

      conversation.push({
        role: 'assistant',
        text: resp.reply,
        source: resp.source,
        modelUsed: resp.modelUsed,
      });
      saveConversation();

      if (statusPill) {
        statusPill.className = `civicassist-status-pill ${resp.source === 'gemini' ? 'online' : 'fallback'}`;
        statusPill.textContent = resp.source === 'gemini' ? t('ca_pill_gemini') : t('ca_pill_fallback');
      }
    } catch (err) {
      lastFailedQuestion = q;
      errorText.textContent = err.message || t('ca_err_default');
      errorBox.classList.remove('hidden');
    } finally {
      typingEl.classList.add('hidden');
      isSending = false;
      sendBtn.disabled = false;
      renderMessages();
      inputEl.focus({ preventScroll: true });
    }
  }

  renderSuggestions();
  renderMessages();

  onLangChange(() => {
    if (!document.getElementById('civicAssistPanel')) return;
    document.getElementById('civicAssistTagline').textContent = t('ca_tagline');
    document.getElementById('civicAssistClearBtn').textContent = t('ca_clear');
    document.getElementById('civicAssistMinimizeBtn').textContent = t('ca_minimize');
    document.getElementById('civicAssistTypingText').textContent = t('ca_typing');
    document.getElementById('civicAssistRetryBtn').textContent = t('ca_retry');
    inputEl.setAttribute('placeholder', t('ca_placeholder'));
    sendBtn.textContent = t('ca_send');
    if (statusPill) {
      statusPill.textContent = statusPill.classList.contains('online') ? t('ca_pill_gemini') : t('ca_pill_fallback');
    }
    renderSuggestions();
    renderMessages();
  });

  toggleBtn.addEventListener('click', () => setPanelOpen(!isOpen));
  document.getElementById('civicAssistCloseBtn').addEventListener('click', () => {
    setPanelOpen(false);
    toggleBtn.focus({ preventScroll: true });
  });
  document.getElementById('civicAssistMinimizeBtn').addEventListener('click', () => {
    setPanelOpen(false);
    toggleBtn.focus({ preventScroll: true });
  });
  document.getElementById('civicAssistClearBtn').addEventListener('click', () => {
    conversation = [];
    saveConversation();
    errorBox.classList.add('hidden');
    renderMessages();
  });

  document.getElementById('civicAssistForm').addEventListener('submit', (e) => {
    e.preventDefault();
    sendQuestion(inputEl.value);
  });

  retryBtn.addEventListener('click', () => {
    if (lastFailedQuestion) {
      const q = lastFailedQuestion;
      // Remove duplicate user bubble before retrying cleanly
      if (conversation.length && conversation[conversation.length - 1].role === 'user') {
        conversation.pop();
      }
      sendQuestion(q);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) {
      const modalEl = document.getElementById('modalBackdrop');
      const drawerEl = document.getElementById('caseDrawer');
      if (
        (!modalEl || modalEl.classList.contains('hidden')) &&
        (!drawerEl || !drawerEl.classList.contains('open'))
      ) {
        setPanelOpen(false);
        toggleBtn.focus({ preventScroll: true });
      }
    }
  });
}
