# CivicPriority AI — Known Limitations & Scope Boundaries

1. **Synthetic Training & Demonstration Data**
   - The `7,500`-row ML training dataset (`ml_service/data/synthetic_incidents.csv`) and Ward 42 dataset (30 assets, 15 seeded incidents, 5 crews) are synthetically generated for hackathon prototyping.
   - Measured accuracy/F1/recall on held-out synthetic splits do **not** establish real-world municipal predictive validity. Calibration on verified historical municipal work-order outcomes is required before production deployment.

2. **Fictional Geographical Boundary**
   - `Ward 42 — Indiranagar-East Demo Ward` uses a clearly labelled synthetic GeoJSON polygon in Bengaluru Urban, Karnataka. It does not represent official BBMP administrative boundaries or nationwide municipal coverage.

3. **No Structural Safety Certification or Collapse Prediction**
   - Public building rules and Silent Zone Intelligence track overdue inspections, visible deterioration, and step-free accessibility barriers. The system cannot diagnose structural integrity or certify that any building is safe from collapse.

4. **Geocoding & Offline Map Behavior**
   - Public Nominatim geocoding is rate-limited to <= 1 request per 1.1 seconds without keystroke autocomplete. When offline or rate-limited, geocoding falls back to local Ward 42 asset/landmark references and a schematic ward boundary layer.

5. **Greedy Crew Scheduling (No Live Traffic Routing)**
   - Crew distance calculations use straight-line Haversine distance and greedy capacity/budget matching. Real-time road traffic, turn-by-turn routing, and multi-day shift optimization are not integrated.

6. **Deterministic Query Assistant (Nagrik Mitra)**
   - Nagrik Mitra uses deterministic rule-based intent routing over live MySQL queries and model decisions rather than a generative LLM, ensuring zero hallucinated claims within supported operational queries while limiting arbitrary free-form conversation.

7. **Browser & Embedded MySQL Notes**
   - On development machines without a standalone MySQL server daemon, `.env` supports `USE_EMBEDDED_MYSQL=true` (`mysql-memory-server`) which runs a real MySQL 8.0 binary ephemerally per server/test run. For persistent multi-session production storage, point `.env` to a dedicated MySQL 8.0+ server (`USE_EMBEDDED_MYSQL=false`).
