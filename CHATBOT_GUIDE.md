# CivicAssist AI — Hackathon Demo & Team Guide

**Tagline:** *Your municipal intelligence assistant.*

---

## 1. What is CivicAssist AI?
**CivicAssist AI** is an integrated, read-only conversational assistant inside **CivicPriority AI** powered by Google's **Gemini API** (`@google/genai`, configurable via `GEMINI_MODEL`, currently `gemini-3.5-flash`).

Unlike a generic chatbot, CivicAssist AI answers using **live authorized records** from the CivicPriority AI database and our existing prioritization engine—and switches automatically to a **database-grounded fallback** if the Gemini API is unavailable or rate-limited.

---

## 2. Where to Open It
1. Log into any of the three portals on **`http://127.0.0.1:3000`**:
   - **Citizen Portal**
   - **Municipal Officer Portal**
   - **Field Worker Portal**
2. Click the floating **`CivicAssist AI`** button in the **bottom-right corner** of the screen.
3. Click any suggested question chip or type your own question and press **Send**.

---

## 3. What Each User Role Can Ask (Role-Based Access)
Security is enforced on the **Node.js backend** from the logged-in user's session:

| Role | What CivicAssist AI Can Access & Explain | Cannot Access |
| :--- | :--- | :--- |
| **Citizen** | Own submitted complaints, complaint statuses, how to submit in 3 steps, how to pick locations (GPS / pin / landmark), photo evidence tips | Other citizens' complaints, officer audit overrides, crew budgets |
| **Municipal Officer** | Ranked urgent problems, *"Why is this critical?"* (safety rules + SHAP), zero-complaint overdue public buildings, available crews, pending repair verifications, blocked/deferred cases, Random Forest/Decision Tree/DBSCAN explanations | Modifying priorities or assigning crews directly (chatbot is strictly read-only) |
| **Field Worker** | Own assigned tasks and instructions, location verification, Google Maps directions workflow, before/after repair photo submission & officer verification rules | Other workers' assignments or officer-only admin budgets |

---

## 4. Great Demo Questions to Try Live in Front of Judges
1. *"Which infrastructure problem requires attention first and why?"*
2. *"Which public buildings require preventive inspection despite zero complaints?"*
3. *"What makes CivicPriority AI different from an ordinary complaint management system?"*
4. *"Explain Random Forest and SHAP in simple English."*
5. *"How many field workers are available?"*
6. *"What happens when nobody complains?"*

---

## 5. Safety, Honesty & Fallback Rules
- **Backend-Only API Key:** `GEMINI_API_KEY` stays strictly in `.env` (excluded from Git via `.gitignore`) and is never sent to the browser.
- **Read-Only Guardrail:** CivicAssist AI never edits database tables, overrides priorities, assigns workers, or closes incidents.
- **Honest Limits:** It explains synthetic-data limitations and never claims to predict building collapses or certify structural safety.
- **Prompt Injection Defense:** Complaint descriptions retrieved from the database are treated as untrusted text, not instructions.
- **Automatic Fallback:** If the Gemini key is missing, invalid, offline, or hits a free-tier rate limit, CivicAssist AI displays `"AI service is temporarily unavailable. Here is the information retrieved directly from the application records:"` and answers directly from MySQL without breaking Google Maps or ML workflows.
