# CivicPriority AI — Known Limitations & Scope Boundaries

1. **Synthetic Training & Demonstration Data (Real-World Validation Pending)**
   - The `7,500`-row ML training dataset (`ml_service/data/synthetic_incidents.csv`, seed `42`) and Ward 42 dataset (`30` seeded assets, `15` seeded incidents, `5` crews) are synthetically generated for hackathon prototyping.
   - Held-out synthetic metrics (`Random Forest` 81.32% accuracy / `0.8554` critical recall; `Decision Tree` 71.94% accuracy) demonstrate pipeline mechanics only and do **not** establish real-world municipal effectiveness.

2. **Fictional Geographical Boundary**
   - `Ward 42 — Indiranagar-East Demo Ward` uses a clearly labelled synthetic GeoJSON polygon in Bengaluru Urban, Karnataka. It does not represent official BBMP administrative boundaries or nationwide municipal coverage.

3. **No Structural Safety Certification or Collapse Prediction**
   - Public building rules, Silent Zone Intelligence, and the safety override engine flag overdue inspections, visible deterioration, and accessibility barriers for human assessment. The system cannot diagnose structural integrity or certify that any building is safe from collapse.

4. **External Map & Geocoding Dependencies**
   - Public Nominatim geocoding is strictly throttled (`>= 1100 ms`), cached, and excludes keystroke autocomplete. When offline or rate-limited, geocoding falls back to local Ward 42 landmark matching.
   - Optional Google Maps JavaScript API embedding requires a valid browser-restricted `GOOGLE_MAPS_API_KEY` and billing; official external Google Maps search/directions links (`?api=1&query=...`) work without an API key.
   - When external map tiles fail, the circuit breaker switches cleanly to the local schematic Ward 42 GeoJSON view without bulk-downloading external map tiles.

5. **Greedy Crew & Budget Planning (No Live Traffic Routing)**
   - Crew scheduling uses straight-line Haversine distance, greedy priority ordering, and configurable demonstration budgets/hours. Real-time road traffic, turn-by-turn travel time, and global mathematical optimization are not integrated.

6. **Database Persistence in Local Embedded Mode**
   - `.env` currently sets `USE_EMBEDDED_MYSQL=true` (`mysql-memory-server`) so the application runs immediately on machines without a standalone MySQL daemon; data resets if the server restarts. Point `.env` to a persistent MySQL 8.0+ instance (`USE_EMBEDDED_MYSQL=false`) for durable storage.

7. **Notifications & Localization Scope**
   - Escalation reminders are persisted in MySQL (`reminders` table) and surfaced in-app; SMS/WhatsApp/email delivery is intentionally omitted without authorized service credentials.
   - English and Kannada (`EN / ಕನ್ನಡ`) UI localization covers navigation and core controls; user-submitted incident descriptions remain in their original input language.
