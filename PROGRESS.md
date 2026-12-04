# CivicPriority AI — Audit & Upgrade Progress

- [x] **Phase 1:** Git checkpoint (`aadaf97`), full system & ML audit (`FEATURE_AUDIT.md`), identified root causes of OSM 403 (`Referrer-Policy: no-referrer`) and broken Field Worker hamburger menu.
- [x] **Phase 2:** Fixed `Referrer-Policy: strict-origin-when-cross-origin`, built policy-compliant `mapProvider.js` with CARTO/OSM/Google/Schematic + 3-error circuit breaker, wired global hamburger sidebar & mobile drawer across Worker, Citizen, and Officer portals, fixed `[data-record-insp]` handler.
- [x] **Phase 3:** Verified auth, MySQL InnoDB persistence, CSRF, RBAC, and reporting end-to-end (`phase1` & `phase2` Jest suites).
- [x] **Phase 4:** Implemented mandatory no-key **Open in Google Maps** & **Directions** buttons, manual coordinate inputs, and local schematic GeoJSON fallback.
- [x] **Phase 5:** Built Infrastructure Digital Registry (`assetRoutes.js` + CSV import + worker discovery), 5-category Silent Zone classification with duplicate task prevention, Data Reliability & Freshness Engine (`reliabilityService.js`), and documented safety overrides.
- [x] **Phase 6:** Audited ML models (`ML_VALIDATION.md`), added `balanced_accuracy` & `per_class_f1`, built Model Health & Validation dashboard with live **Run Model Test** button and `"Real-world validation pending"` indicator.
- [x] **Phase 7:** Upgraded budget-aware crew planning with simultaneous task conflict prevention and selected/deferred task breakdown.
- [x] **Phase 8:** Added persistent deduplicated `reminders` table & `reminderService.js`, expanded What-If Simulator with 7 hypothetical ward scenarios, and updated Nagrik Mitra presets.
- [x] **Phase 9:** Implemented IndexedDB offline drafts (`offlineStore.js`) with `clientDraftId` backend deduplication & logout cleanup, plus English/Kannada (`EN / ಕನ್ನಡ`) UI localization (`i18n.js`).
- [x] **Phase 10:** Executed full Pytest (`5/5`), Jest (`5 suites / 22 tests`), and real headless Edge Playwright E2E (`3/3 role flows, 0 HTTP 403 errors`), restarted live servers on ports `3000` & `8001`, and finalized all 9 required documentation files.
