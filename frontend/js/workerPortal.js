import { apiFetch, escapeHtml, priorityBadge, formatDate, openModal, closeModal } from './api.js';

export async function mountWorkerPortal(mountEl, user, ward) {
  mountEl.innerHTML = `
    <div style="max-width:1240px;width:100%;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:16px;">
      <div class="notice-banner">
        <strong>Field Worker Portal (${escapeHtml(user.fullName)})</strong> — View assigned repair & proactive inspection tasks,
        verify actual coordinates (Method E), upload before/after evidence, and submit repairs for <strong>Ward Officer verification</strong>
        (field workers cannot independently close incidents).
      </div>

      <div class="grid-2" style="align-items:start;">
        <section class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <h2 style="margin:0;font-size:16px;">Assigned Field Tasks</h2>
            <button class="btn btn-sm" id="btnRefreshTasks">Refresh</button>
          </div>
          <div id="workerTasksList" style="display:flex;flex-direction:column;gap:10px;">Loading tasks...</div>
        </section>

        <div style="display:flex;flex-direction:column;gap:14px;">
          <section class="card">
            <h2 style="margin:0 0 8px;font-size:16px;">Task Location Map (Ward 42 Demo)</h2>
            <div id="workerMap" style="height:260px;border-radius:8px;border:1px solid var(--border-subtle);"></div>
          </section>

          <section class="card">
            <h2 style="margin:0 0 8px;font-size:16px;">Report Newly Discovered Defect (Without Waiting for Citizen Complaint)</h2>
            <form id="workerDiscoveryForm">
              <div class="grid-2">
                <div class="field-group">
                  <label>Category</label>
                  <select class="select" id="wdCategory">
                    <option value="roads">Roads</option>
                    <option value="drainage">Drainage</option>
                    <option value="water_networks">Water Networks</option>
                    <option value="streetlights">Streetlights</option>
                    <option value="public_buildings">Public Buildings</option>
                  </select>
                </div>
                <div class="field-group">
                  <label>Issue Type</label>
                  <input class="input" id="wdIssueType" required value="field_discovered_defect" />
                </div>
              </div>
              <div class="field-group">
                <label>Defect Title</label>
                <input class="input" id="wdTitle" required placeholder="e.g. Cracked culvert wall observed during patrol" />
              </div>
              <div class="field-group">
                <label>Field Observation Notes</label>
                <textarea class="textarea" id="wdDesc" rows="2" required placeholder="Condition, risk, accessibility impact..."></textarea>
              </div>
              <div class="grid-2">
                <div class="field-group"><label>Verified Lat</label><input class="input" id="wdLat" type="number" step="0.000001" value="${ward.center.lat}" /></div>
                <div class="field-group"><label>Verified Lng</label><input class="input" id="wdLng" type="number" step="0.000001" value="${ward.center.lng}" /></div>
              </div>
              <div id="wdMsg" class="notice-banner hidden" style="margin-bottom:8px;"></div>
              <button class="btn btn-primary btn-sm" type="submit">Log Proactive Field Discovery</button>
            </form>
          </section>
        </div>
      </div>
    </div>
  `;

  const map = L.map('workerMap').setView([ward.center.lat, ward.center.lng], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);
  L.geoJSON(ward.boundaryGeojson, { style: { color: '#14b8a6', weight: 2, fillOpacity: 0.05 } }).addTo(map);

  const markerLayer = L.layerGroup().addTo(map);

  async function loadTasks() {
    const data = await apiFetch('/api/worker/tasks');
    const box = document.getElementById('workerTasksList');
    markerLayer.clearLayers();

    if (!data.tasks.length) {
      box.innerHTML = '<div style="color:var(--text-muted);">No assigned tasks right now.</div>';
      return;
    }

    box.innerHTML = data.tasks
      .map((t) => {
        const lat = t.latitude || t.asset_lat;
        const lng = t.longitude || t.asset_lng;
        if (lat && lng) {
          L.circleMarker([Number(lat), Number(lng)], {
            radius: 8,
            color: t.task_type === 'proactive_inspection' ? '#a855f7' : '#06b6d4',
            fillOpacity: 0.85,
          })
            .bindPopup(`<strong>${escapeHtml(t.incident_code || t.asset_code)}</strong><br/>${escapeHtml(t.incident_title || t.asset_name)}`)
            .addTo(markerLayer);
        }

        const isDone = t.status === 'verified' || t.status === 'submitted_for_verification';
        return `
          <div class="card" style="background:var(--bg-navy);padding:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <strong>${escapeHtml(t.incident_code || t.asset_code)} — ${escapeHtml(t.incident_title || t.asset_name)}</strong>
              ${priorityBadge(t.final_priority || (t.task_type === 'proactive_inspection' ? 'Proactive' : 'Medium'))}
            </div>
            <div style="font-size:12px;color:var(--text-muted);margin:4px 0;">
              Task: <strong>${escapeHtml(t.task_type)}</strong> | Status: <strong>${escapeHtml(t.status)}</strong> | Crew: ${escapeHtml(t.crew_code)}
            </div>
            <div style="font-size:12px;margin:6px 0;">
              <strong>Instructions:</strong> ${escapeHtml(t.inspection_instructions)}
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
              ${
                t.incident_id
                  ? `<button class="btn btn-sm" data-verify-loc="${t.incident_id}" data-lat="${lat || ward.center.lat}" data-lng="${lng || ward.center.lng}">Method E: Verify Coords</button>
                     ${
                       !isDone
                         ? `<button class="btn btn-sm btn-primary" data-submit-repair="${t.id}" data-lat="${lat || ward.center.lat}" data-lng="${lng || ward.center.lng}">Submit Repair for Officer Approval</button>`
                         : '<span class="badge badge-info">Submitted / Verified</span>'
                     }`
                  : `<button class="btn btn-sm btn-primary" data-record-insp="${t.recommendation_id}" data-asset-code="${escapeHtml(t.asset_code)}">Record Proactive Inspection</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    box.querySelectorAll('[data-verify-loc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const incId = btn.getAttribute('data-verify-loc');
        openModal(`
          <h3 style="margin-top:0;">Method E — Field Coordinate Verification</h3>
          <div class="grid-2">
            <div class="field-group"><label>Verified Latitude</label><input class="input" id="verLat" type="number" step="0.000001" value="${btn.getAttribute('data-lat')}"/></div>
            <div class="field-group"><label>Verified Longitude</label><input class="input" id="verLng" type="number" step="0.000001" value="${btn.getAttribute('data-lng')}"/></div>
          </div>
          <div class="field-group"><label>Verification Reason</label><input class="input" id="verReason" value="Field GPS check on-site" /></div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button class="btn btn-sm" id="verCancel">Cancel</button>
            <button class="btn btn-sm btn-primary" id="verSave">Save Verified Location</button>
          </div>
        `);
        document.getElementById('verCancel').onclick = closeModal;
        document.getElementById('verSave').onclick = async () => {
          await apiFetch(`/api/incidents/${incId}/location-verify`, {
            method: 'POST',
            body: JSON.stringify({
              latitude: Number(document.getElementById('verLat').value),
              longitude: Number(document.getElementById('verLng').value),
              reason: document.getElementById('verReason').value,
            }),
          });
          closeModal();
          await loadTasks();
        };
      });
    });

    box.querySelectorAll('[data-submit-repair]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const assignId = btn.getAttribute('data-submit-repair');
        openModal(`
          <h3 style="margin-top:0;">Submit Completed Repair for Officer Verification</h3>
          <div class="notice-banner" style="margin-bottom:10px;">
            Incident will transition to <strong>awaiting_verification</strong>. Only a Ward Officer can close an incident after reviewing evidence.
          </div>
          <div class="field-group"><label>Field Condition Notes</label><textarea class="textarea" id="repCond" required placeholder="Observed asset damage/condition on arrival"></textarea></div>
          <div class="field-group"><label>Repair Summary</label><textarea class="textarea" id="repSum" required placeholder="Work completed and materials used"></textarea></div>
          <div class="grid-2">
            <div class="field-group"><label>Verified Lat</label><input class="input" id="repLat" type="number" step="0.000001" value="${btn.getAttribute('data-lat')}"/></div>
            <div class="field-group"><label>Verified Lng</label><input class="input" id="repLng" type="number" step="0.000001" value="${btn.getAttribute('data-lng')}"/></div>
          </div>
          <div class="grid-2">
            <div class="field-group"><label>Before Photo (optional)</label><input class="input" id="repBefore" type="file" accept="image/*" /></div>
            <div class="field-group"><label>After Photo (optional)</label><input class="input" id="repAfter" type="file" accept="image/*" /></div>
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button class="btn btn-sm" id="repCancel">Cancel</button>
            <button class="btn btn-sm btn-primary" id="repSave">Submit for Approval</button>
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
          await loadTasks();
        };
      });
    });
  }

  document.getElementById('workerDiscoveryForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('wdMsg');
    try {
      const created = await apiFetch('/api/incidents', {
        method: 'POST',
        body: JSON.stringify({
          category: document.getElementById('wdCategory').value,
          issueType: document.getElementById('wdIssueType').value,
          title: document.getElementById('wdTitle').value,
          description: document.getElementById('wdDesc').value,
          methodUsed: 'method_e_field_verified',
          latitude: Number(document.getElementById('wdLat').value),
          longitude: Number(document.getElementById('wdLng').value),
          observations: { damage_severity: 'moderate', safety_risk: 'moderate' },
        }),
      });
      msg.className = 'notice-banner';
      msg.textContent = `Logged ${created.incidentCode} for Ward Officer review.`;
      msg.classList.remove('hidden');
      await loadTasks();
    } catch (err) {
      msg.className = 'notice-banner notice-danger';
      msg.textContent = err.message;
      msg.classList.remove('hidden');
    }
  });

  document.getElementById('btnRefreshTasks').addEventListener('click', loadTasks);
  await loadTasks();
}
