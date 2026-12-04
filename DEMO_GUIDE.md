# CivicPriority AI — 3 to 5 Minute Hackathon Demonstration Guide

> **Demonstration Disclaimer:** All ward maps, 30 infrastructure assets, and seeded complaints belong to a fictional demonstration ward (*Ward 42 — Indiranagar-East Demo Ward, Karnataka*). They are synthetic prototype records, not live municipal data.

---

## Setup Before Presenting
1. Terminal 1: `npm.cmd run ml:serve` (FastAPI on `127.0.0.1:8001`)
2. Terminal 2: `npm.cmd start` (Express + MySQL on `127.0.0.1:3000`)
3. Open **http://127.0.0.1:3000**

---

## What Makes CivicPriority AI Different?
Ordinary complaint portals are passive inboxes sorted by newest or most-voted complaints. **CivicPriority AI** combines:
1. **Accurate Incident Location** (citizens reporting from home can pin or use Google Maps without sending their home GPS).
2. **Explainable Priority + Safety Rules** (1 urgent clinic access barrier outranks 12 minor pothole complaints, explained in plain English).
3. **Preventive Inspections** (flags overdue public buildings even when citizen complaints are **0**).
4. **Closed-Loop Accountability** (workers upload before/after photos; only officers can verify & close; overrides require reasons).

---

## Live Demo Script (3 Scenarios)

### Scenario A: Citizen Reports a Pothole → Officer Assigns → Worker Repairs → Officer Verifies
1. On the landing page, click **Citizen Portal** (`citizen@civicpriority.demo`).
2. Fill out the 5-step form: Category = **Roads**, Title = *"Deep pothole near school bus stop"*, Description = *"Dangerous for school children and two-wheelers."*
3. Select **I am reporting from another location**, click on the **Demonstration Ward View** (or show **Open in Google Maps**), and click **Submit Complaint**. Point out the generated Complaint ID (`INC-2026-...`).
4. Click **Logout**, then click **Municipal Officer Portal** (`officer@civicpriority.demo`).
5. Show the **4 top summary cards** (*Active Complaints, Urgent Problems, Inspections Needed, Available Workers*), click the new complaint, and show the **plain-English "Why is this priority?"** explanation + **Open in Google Maps**.
6. Click **Assign Worker**, assign `CREW-ROADS-01` / `Ramesh Kumar`, and click **Logout**.
7. Click **Field Worker Portal** (`worker1@civicpriority.demo`), show the assigned task, **Get Directions**, click **Update Status / Upload Repair**, enter repair notes, and submit for officer verification (note that the worker cannot close it directly).
8. Log back in as **Municipal Officer**, open **Workers**, and click **Verify & Close Incident**.

### Scenario B: Public Building With Zero Citizen Complaints
1. In **Municipal Officer Portal**, click **Preventive Inspections** in the sidebar.
2. Highlight **Ward 42 Community Library & Anganwadi Annex** (`AST-PB-001`):
   - **Citizen complaints:** `0`
   - **Last inspection:** `Overdue`
   - **Known condition:** `unknown` (incomplete records)
3. Explain to judges: *"An ordinary complaint system ignores this building because nobody complained. CivicPriority AI flags it automatically because scheduled inspection is overdue, without falsely claiming to predict building collapse."*
4. Click **Schedule Inspection** to assign a proactive check.

### Scenario C: Accountability & Priority Override
1. In **Municipal Officer Portal**, open any incident in **Dashboard** -> expand **Advanced & Technical AI Details** -> click **Override Priority (Requires Reason)**.
2. Show that submitting without a reason is rejected, then enter a valid reason and save.
3. Open **Reports & AI Performance** -> show **Run Model Test** (live Random Forest inference + synthetic limitation disclosure) and expand **Active Reminders & Accountability Alerts** to show the recorded decision trail.
