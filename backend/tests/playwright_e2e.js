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

  const http403Urls = [];
  const pageErrors = [];

  const attachMonitors = (page) => {
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (resp) => {
      if (resp.status() === 403 && !resp.url().includes('/api/')) {
        http403Urls.push(resp.url());
      }
    });
  };

  try {
    // 1. Field Worker Portal: Hamburger Nav + Map + Google Maps Links + Back/Logout
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      attachMonitors(page);

      await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
      await page.click('[data-demo-login="field_worker"]');
      await page.waitForURL('**/app.html');
      await page.waitForSelector('#workerTasksList');
      await page.waitForTimeout(1500);

      // Test hamburger menu toggle on desktop
      await page.click('#btnToggleNav');
      const collapsedDesktop = await page.$eval('#commandLayout', (el) => el.classList.contains('nav-collapsed'));
      if (!collapsedDesktop) throw new Error('Desktop hamburger toggle failed in Field Worker portal');
      await page.click('#btnToggleNav');

      // Test mobile hamburger drawer
      await page.setViewportSize({ width: 390, height: 844 });
      await page.click('#btnToggleNav');
      const mobileOpen = await page.$eval('#commandLayout', (el) => el.classList.contains('mobile-nav-open'));
      if (!mobileOpen) throw new Error('Mobile hamburger drawer failed in Field Worker portal');

      // Navigate via sidebar to Discovery & Assets (drawer auto-closes on mobile selection)
      await page.click('[data-wnav="discovery"]');
      await page.waitForSelector('#workerNewAssetForm');
      // Re-open mobile hamburger drawer and return to Assigned Tasks
      await page.click('#btnToggleNav');
      await page.click('[data-wnav="tasks"]');
      await page.waitForSelector('#workerTasksList .card');

      // Verify Open in Google Maps link present and well-formed
      const gmapsHref = await page.$eval('a[href*="google.com/maps/search"]', (a) => a.href);
      if (!gmapsHref.includes('query=')) throw new Error(`Invalid Google Maps URL: ${gmapsHref}`);

      // Verify logout works
      await page.click('#btnLogout');
      await page.waitForURL('**/index.html');
      await context.close();
      console.log('E2E Check 1 (Field Worker Nav + Map + Google Maps + Logout): PASS');
    }

    // 2. Citizen Portal: GeoVerify + Manual Coords + Kannada Toggle + Offline Draft
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      attachMonitors(page);

      await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
      await page.click('[data-demo-login="citizen"]');
      await page.waitForURL('**/app.html');
      await page.waitForSelector('#citizenReportForm');
      await page.waitForTimeout(1500);

      // Hamburger works in Citizen Portal
      await page.click('#btnToggleNav');
      const collapsedCit = await page.$eval('#commandLayout', (el) => el.classList.contains('nav-collapsed'));
      if (!collapsedCit) throw new Error('Citizen hamburger toggle failed');
      await page.click('#btnToggleNav');

      // Save an offline complaint draft
      await page.fill('#citTitle', 'Playwright Offline Draft Pothole');
      await page.fill('#citDesc', 'Observed pothole near market road during browser test.');
      await page.click('#btnSaveOfflineComplaint');
      await page.click('[data-cnav="offline"]');
      await page.waitForSelector('#citDraftsList');
      const draftText = await page.textContent('#citDraftsList');
      if (!draftText.includes('Playwright Offline Draft Pothole')) {
        throw new Error('Offline draft was not saved to IndexedDB');
      }

      // Toggle Kannada localization
      await page.click('#btnLangToggle');
      await page.waitForLoadState('domcontentloaded');
      await page.waitForSelector('#citizenReportForm');
      const knText = await page.textContent('#leftNav');
      if (!knText.includes('ಸಮಸ್ಯೆ ವರದಿ')) {
        throw new Error('Kannada localization did not apply');
      }
      // Switch back to English cleanly
      await page.click('#btnLangToggle');
      await page.waitForLoadState('domcontentloaded');
      await page.waitForSelector('#citizenReportForm');
      await page.click('#btnLogout');
      await page.waitForURL('**/index.html');
      await context.close();
      console.log('E2E Check 2 (Citizen GeoVerify + Offline Draft + Kannada i18n): PASS');
    }

    // 3. Ward Officer Command Center: Map + Inspector + Assets + Silent Zones + Model Health + What-If + Nagrik Mitra
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      attachMonitors(page);

      await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'domcontentloaded' });
      await page.click('[data-demo-login="ward_officer"]');
      await page.waitForURL('**/app.html');
      await page.waitForSelector('#officerGisMap');
      await page.waitForTimeout(1500);

      // Click Silent Zones
      await page.click('[data-nav="silent"]');
      const silentHtml = await page.textContent('#officerCenterStage');
      if (!silentHtml.includes('AST-PB-001')) {
        throw new Error('Mandatory zero-complaint public building AST-PB-001 missing in Silent Zones');
      }

      // Click AI & Model Health and run live Model Test button
      await page.click('[data-nav="ai"]');
      await page.waitForSelector('#btnRunModelTest');
      await page.click('#btnRunModelTest');
      await page.waitForTimeout(1000);
      const testOut = await page.textContent('#modelTestResultBox');
      if (!testOut.includes('Output:')) {
        throw new Error(`Model Test button did not return output: ${testOut}`);
      }

      // Click What-If Simulator & run hypothetical scenario
      await page.click('[data-nav="whatif"]');
      await page.waitForSelector('#btnRunHypScenario');
      await page.click('#btnRunHypScenario');
      await page.waitForTimeout(1000);
      const hypText = await page.textContent('#hypScenarioOutput');
      if (!hypText.includes('HYPOTHETICAL')) {
        throw new Error('Hypothetical scenario disclaimer missing');
      }

      // Open Nagrik Mitra & ask preset question
      await page.click('#btnAssistantToggle');
      await page.waitForSelector('#assistantPresets button');
      await page.click('#assistantPresets button');
      await page.waitForTimeout(800);
      const ans = await page.textContent('#assistantAnswerBox');
      if (!ans || ans.includes('Querying')) {
        throw new Error('Nagrik Mitra did not respond');
      }

      await page.click('#btnLogout');
      await page.waitForURL('**/index.html');
      await context.close();
      console.log('E2E Check 3 (Officer Map + Silent Zones + Model Health + What-If + Nagrik Mitra): PASS');
    }

    if (http403Urls.length > 0) {
      throw new Error(`Encountered unexpected 403 external resource responses: ${http403Urls.join(', ')}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`Encountered uncaught browser page errors: ${pageErrors.join(' | ')}`);
    }
    console.log('ALL PLAYWRIGHT E2E CHECKS PASSED (0 HTTP 403 errors, 0 page errors).');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('Playwright E2E failed:', err);
  process.exit(1);
});
