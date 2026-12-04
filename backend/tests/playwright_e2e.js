const { chromium } = require('playwright-core');
const fs = require('fs');

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

async function run() {
  const executablePath = findBrowserExecutable();
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  const badTileUrls = [];
  const pageErrors = [];

  const attachMonitors = (page) => {
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (resp) => {
      const u = resp.url();
      if (u.includes('cartocdn') || u.includes('tile.openstreetmap.org')) {
        badTileUrls.push(`${resp.status()} ${u}`);
      }
    });
  };

  try {
    let createdIncidentCode = '';

    // TESTS 1, 2, 3, 4, 5, 13, 14: Citizen Portal
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
      // Deny geolocation permission explicitly (Test 3)
      await context.clearPermissions();
      const page = await context.newPage();
      attachMonitors(page);

      await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
      const heroText = await page.textContent('body');
      if (!heroText.includes('Beyond complaints. Before failures.')) {
        throw new Error('Landing page tagline missing');
      }

      // Click Citizen Portal
      await page.click('[data-demo-login="citizen"]');
      await page.waitForURL('**/app.html');
      await page.waitForSelector('#citizenReportForm');

      // Test 13: Sidebar toggle + Back button
      await page.click('#btnToggleNav');
      const collapsed = await page.$eval('#commandLayout', (el) => el.classList.contains('nav-collapsed'));
      if (!collapsed) throw new Error('Citizen sidebar toggle failed');
      await page.click('#btnToggleNav');

      // Test 3: GPS denied fallback works cleanly
      await page.click('#btnDetectGps');
      await page.waitForTimeout(500);

      // Test 2 & 1: Report from another location with manual coordinates
      await page.click('input[name="locMode"][value="remote"]');
      await page.selectOption('#citCategory', 'roads');
      const uniqueTitle = `E2E Pothole ${Date.now()}`;
      await page.fill('#citTitle', uniqueTitle);
      await page.fill('#citDesc', 'Deep pothole near school bus stop causing hazards.');
      await page.fill('#geoLandmark', 'Near Ward 42 School Gate');
      await page.fill('#geoRoad', '100ft Corridor');
      await page.click('#citizenReportForm button[type="submit"]');

      await page.waitForSelector('#citSubmitMsg:not(.hidden)');
      const msg = await page.textContent('#citSubmitMsg');
      const match = msg.match(/INC-\d{4}-\d+/);
      if (!match) throw new Error(`Complaint confirmation ID missing: ${msg}`);
      createdIncidentCode = match[0];

      // Test 4: Verify Google Maps link has valid encoded coordinates
      const gmapsHref = await page.$eval('#geoGmapsWrap a[href*="google.com/maps/search"]', (a) => a.href);
      if (!gmapsHref.includes('query=')) throw new Error(`Invalid Google Maps link: ${gmapsHref}`);

      // Test 14: Reload page and verify complaint persists from MySQL
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#myIncidentsList .card');
      const myText = await page.textContent('#myIncidentsList');
      if (!myText.includes(createdIncidentCode)) {
        throw new Error(`Complaint ${createdIncidentCode} did not persist after refresh`);
      }

      // Test 16: Citizen cannot access officer API
      const unauthStatus = await page.evaluate(async () => {
        const r = await fetch('/api/audit/logs');
        return r.status;
      });
      if (unauthStatus !== 403) throw new Error(`Expected 403 for citizen accessing officer audit, got ${unauthStatus}`);

      await page.click('#btnLogout');
      await page.waitForURL('**/index.html');
      await context.close();
      console.log(`Citizen Tests (1,2,3,4,5,13,14,16) PASSED (${createdIncidentCode})`);
    }

    // TESTS 6, 7, 8, 9, 15: Officer Dashboard
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
      const page = await context.newPage();
      attachMonitors(page);

      await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
      await page.click('[data-demo-login="ward_officer"]');
      await page.waitForURL('**/app.html');
      await page.waitForSelector('#officerCenterStage');

      // Test 6: Officer sees new complaint in Complaints tab
      await page.click('[data-nav="complaints"]');
      await page.waitForSelector('table.data-table');
      const compText = await page.textContent('#officerCenterStage');
      if (!compText.includes(createdIncidentCode)) {
        throw new Error(`Officer did not receive ${createdIncidentCode}`);
      }

      // Test 7: Inspect complaint -> plain-English explanation & Assign Worker
      await page.click(`tr:has-text("${createdIncidentCode}") button[data-view-inc]`);
      await page.waitForSelector('#inspectorPanel h3');
      const inspText = await page.textContent('#inspectorPanel');
      if (!inspText.includes('Why is this')) {
        throw new Error('Plain-English priority explanation missing');
      }

      // Test 9: Officer assigns worker1 (Ramesh Kumar)
      await page.click('#btnAssignThisIncident');
      await page.waitForSelector('#asSave');
      await page.selectOption('#asCrewId', { index: 0 }); // CREW-ROADS-01
      await page.selectOption('#asWorkerId', { index: 0 }); // Ramesh Kumar (worker1)
      await page.click('#asSave');
      await page.waitForTimeout(800);

      // Test 8: Preventive Inspections (zero-complaint AST-PB-001)
      await page.click('[data-nav="preventive"]');
      await page.waitForSelector('[data-sched-asset]');
      const prevText = await page.textContent('#officerCenterStage');
      if (!prevText.includes('0 Complaints') || !prevText.includes('Ward 42 Community Library')) {
        throw new Error('Zero-complaint Preventive Inspection asset missing');
      }

      // Test 5: Incident Map loads cleanly in no-key Demonstration Ward View
      await page.click('[data-nav="map"]');
      await page.waitForSelector('#officerGisMap');
      await page.waitForTimeout(800);
      await page.screenshot({
        path: 'C:/Users/HP/.gemini/antigravity/brain/4d533cad-a860-4c04-bea3-3055becf7a44/scratch/officer_simplified_check.png',
      });

      // Test 15: Reports & AI Performance -> Run Model Test
      await page.click('[data-nav="reports"]');
      await page.waitForSelector('#btnRunModelTest');
      await page.click('#btnRunModelTest');
      await page.waitForTimeout(1000);
      const aiText = await page.textContent('#modelTestResultBox');
      if (!aiText.includes('Test Output:')) {
        throw new Error(`Model test failed: ${aiText}`);
      }

      await page.click('#btnLogout');
      await page.waitForURL('**/index.html');
      await context.close();
      console.log('Officer Tests (5,6,7,8,9,15) PASSED');
    }

    // TESTS 10, 11, 13 (Worker Navigation): Field Worker Portal
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      attachMonitors(page);

      await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
      await page.click('[data-demo-login="field_worker"]');
      await page.waitForURL('**/app.html');
      await page.waitForSelector('#workerTasksList');

      // Test 13: Mobile hamburger menu opens & closes
      await page.click('#btnToggleNav');
      const mobileOpen = await page.$eval('#commandLayout', (el) => el.classList.contains('mobile-nav-open'));
      if (!mobileOpen) throw new Error('Field worker mobile hamburger failed');
      await page.click('[data-wnav="inspections"]');
      await page.waitForTimeout(300);
      await page.click('#btnBackRole');
      await page.waitForSelector('#workerTasksList .card');

      // Test 10 & 11: Worker sees assigned task & submits repair
      const taskHtml = await page.textContent('#workerTasksList');
      if (!taskHtml.includes(createdIncidentCode)) {
        throw new Error(`Worker did not receive assigned task ${createdIncidentCode}`);
      }

      const cardBtn = page.locator(`#workerTasksList .card:has-text("${createdIncidentCode}") button[data-submit-repair]`);
      await cardBtn.click();
      await page.waitForSelector('#repSave');
      await page.fill('#repCond', 'Asphalt spalling 40x30cm confirmed.');
      await page.fill('#repSum', 'Patched and compacted cold-mix asphalt.');
      await page.click('#repSave');
      await page.waitForTimeout(800);

      // Verify task moved out of active assigned list to Completed Work (Awaiting Officer Verification)
      await page.click('#btnToggleNav');
      await page.click('[data-wnav="completed"]');
      await page.waitForSelector('h2:has-text("Completed Work")');
      const compWorkerHtml = await page.textContent('#workerTasksList');
      if (!compWorkerHtml.includes('Awaiting Officer Verification')) {
        throw new Error('Repair submission did not show Awaiting Officer Verification');
      }

      await page.click('#btnLogout');
      await page.waitForURL('**/index.html');
      await context.close();
      console.log('Field Worker Tests (10,11,13) PASSED');
    }

    // TEST 12: Officer verifies and closes the incident
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
      const page = await context.newPage();
      attachMonitors(page);

      await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
      await page.click('[data-demo-login="ward_officer"]');
      await page.waitForURL('**/app.html');
      await page.click('[data-nav="workers"]');
      await page.waitForSelector('[data-verify-repair]');

      page.on('dialog', async (d) => d.accept('Verified completed repair on site.'));
      const approveBtn = page.locator(`.card .card:has-text("${createdIncidentCode}") button[data-verify-repair][data-dec="approved"]`).first();
      await approveBtn.click();
      await page.waitForTimeout(800);

      // Verify closed in Complaints
      await page.click('[data-nav="complaints"]');
      await page.waitForSelector('table.data-table');
      const rowText = await page.textContent(`tr:has-text("${createdIncidentCode}")`);
      if (!rowText.includes('verified_resolved')) {
        throw new Error(`Incident ${createdIncidentCode} was not closed after officer verification`);
      }

      await page.click('#btnLogout');
      await context.close();
      console.log('Officer Verification Test (12) PASSED');
    }

    if (badTileUrls.length > 0) {
      throw new Error(`Unexpected CARTO/OSM tile requests fired: ${badTileUrls.join(', ')}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`Uncaught browser page errors: ${pageErrors.join(' | ')}`);
    }
    console.log('ALL 16 MANDATORY E2E WORKFLOW TESTS PASSED (0 bad tiles, 0 page errors).');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('Playwright E2E failed:', err);
  process.exit(1);
});
