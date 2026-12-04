const bcrypt = require('bcrypt');
const { applySchema, withTransaction, query, closeDb } = require('../config/db');

const WARD_BOUNDARY_GEOJSON = {
  type: 'Feature',
  properties: {
    code: 'KA-BLR-W42',
    name: 'Ward 42 — Indiranagar-East Demo Ward (Fictional)',
    is_fictional_demo: true,
    disclaimer: 'Fictional demonstration boundary created for CivicPriority AI prototype. Not an official BBMP ward boundary.',
  },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [77.6280, 12.9680],
        [77.6520, 12.9680],
        [77.6520, 12.9860],
        [77.6280, 12.9860],
        [77.6280, 12.9680],
      ],
    ],
  },
};

function daysAgoDate(days) {
  const d = new Date(Date.now() - days * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

function daysAgoDateTime(days) {
  const d = new Date(Date.now() - days * 86400 * 1000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function daysFromNowDate(days) {
  const d = new Date(Date.now() + days * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

async function seedDatabase({ force = false } = {}) {
  await applySchema();

  const existingWards = await query('SELECT id FROM wards WHERE code = ?', ['KA-BLR-W42']);
  if (existingWards.length > 0 && !force) {
    return { skipped: true, wardId: existingWards[0].id };
  }

  const citizenHash = await bcrypt.hash('DemoCitizen@123', 10);
  const officerHash = await bcrypt.hash('DemoOfficer@123', 10);
  const workerHash = await bcrypt.hash('DemoWorker@123', 10);

  return withTransaction(async (conn) => {
    if (force && existingWards.length > 0) {
      await conn.execute('SET FOREIGN_KEY_CHECKS = 0');
      const tables = [
        'audit_logs',
        'officer_overrides',
        'repair_records',
        'task_assignments',
        'priority_decisions',
        'priority_predictions',
        'model_versions',
        'inspection_recommendations',
        'inspection_records',
        'evidence',
        'location_verifications',
        'incident_locations',
        'citizen_reports',
        'incidents',
        'maintenance_crews',
        'infrastructure_assets',
        'users',
        'wards',
      ];
      for (const t of tables) {
        await conn.execute(`TRUNCATE TABLE ${t}`);
      }
      await conn.execute('SET FOREIGN_KEY_CHECKS = 1');
    }

    // 1. Ward
    const [wardRes] = await conn.execute(
      `INSERT INTO wards (code, name, city, district, state, is_fictional_demo, boundary_geojson, center_lat, center_lng, min_lat, max_lat, min_lng, max_lng)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'KA-BLR-W42',
        'Ward 42 — Indiranagar-East Demo Ward (Fictional)',
        'Bengaluru',
        'Bengaluru Urban',
        'Karnataka',
        JSON.stringify(WARD_BOUNDARY_GEOJSON),
        12.9770,
        77.6400,
        12.9680,
        12.9860,
        77.6280,
        77.6520,
      ]
    );
    const wardId = wardRes.insertId;

    // 2. Users
    const usersToInsert = [
      ['citizen@civicpriority.demo', citizenHash, 'Asha Rao', 'citizen', '+91-98000-11001'],
      ['citizen2@civicpriority.demo', citizenHash, 'Karthik Shetty', 'citizen', '+91-98000-11002'],
      ['officer@civicpriority.demo', officerHash, 'Meenakshi Deshmukh', 'ward_officer', '+91-98000-22001'],
      ['worker1@civicpriority.demo', workerHash, 'Ramesh Kumar', 'field_worker', '+91-98000-33001'],
      ['worker2@civicpriority.demo', workerHash, 'Suresh Naik', 'field_worker', '+91-98000-33002'],
    ];
    const userIds = {};
    for (const [email, hash, name, role, phone] of usersToInsert) {
      const [uRes] = await conn.execute(
        `INSERT INTO users (email, password_hash, full_name, role, phone, ward_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [email, hash, name, role, phone, wardId]
      );
      userIds[email] = uRes.insertId;
    }

    // 3. 30 Registered Infrastructure Assets across 3 Zones
    const assetsData = [
      // Zone A: Market & Transit Corridor (10 assets)
      ['AST-RD-001', 'Zone A — Market & Transit Corridor', 'Market Junction Main Road Segment', 'roads', 12.9782, 77.6342, 2016, daysAgoDate(95), 'fair', daysAgoDate(180), 1, 'high', daysFromNowDate(85), 180, 90],
      ['AST-RD-002', 'Zone A — Market & Transit Corridor', '100ft Corridor North Carriageway', 'roads', 12.9791, 77.6348, 2015, daysAgoDate(120), 'poor', daysAgoDate(260), 1, 'high', daysFromNowDate(60), 180, 85],
      ['AST-RD-003', 'Zone A — Market & Transit Corridor', '100ft Corridor Bus Bay Stretch', 'roads', 12.9774, 77.6352, 2017, daysAgoDate(110), 'fair', daysAgoDate(200), 1, 'high', daysFromNowDate(70), 180, 85],
      ['AST-RD-004', 'Zone A — Market & Transit Corridor', 'Market East Approach Lane', 'roads', 12.9786, 77.6361, 2018, daysAgoDate(130), 'poor', daysAgoDate(300), 1, 'moderate', daysFromNowDate(50), 180, 80],
      ['AST-DR-001', 'Zone A — Market & Transit Corridor', 'Market Pedestrian Storm Drain', 'drainage', 12.9769, 77.6335, 2012, daysAgoDate(210), 'poor', daysAgoDate(290), 1, 'high', daysAgoDate(30), 180, 80],
      ['AST-DR-002', 'Zone A — Market & Transit Corridor', 'Transit Plaza Box Culvert', 'drainage', 12.9798, 77.6328, 2014, daysAgoDate(60), 'good', daysAgoDate(90), 0, 'moderate', daysFromNowDate(120), 180, 95],
      ['AST-SL-001', 'Zone A — Market & Transit Corridor', 'Market Signal Mast SL-14', 'streetlights', 12.9779, 77.6339, 2019, daysAgoDate(45), 'fair', daysAgoDate(50), 0, 'moderate', daysFromNowDate(135), 180, 90],
      ['AST-SL-002', 'Zone A — Market & Transit Corridor', 'Metro Feeder Pole SL-19', 'streetlights', 12.9802, 77.6355, 2020, daysAgoDate(30), 'good', daysAgoDate(35), 0, 'moderate', daysFromNowDate(150), 180, 95],
      ['AST-WN-001', 'Zone A — Market & Transit Corridor', 'Market Feeder Valve Chamber', 'water_networks', 12.9762, 77.6344, 2011, daysAgoDate(150), 'fair', daysAgoDate(220), 0, 'high', daysFromNowDate(30), 180, 85],
      ['AST-PB-002', 'Zone A — Market & Transit Corridor', 'Municipal Market Ward Kiosk', 'public_buildings', 12.9776, 77.6325, 2010, daysAgoDate(90), 'fair', daysAgoDate(190), 1, 'low', daysFromNowDate(90), 180, 88],

      // Zone B: Civic & Clinic Precinct (10 assets)
      ['AST-PB-003', 'Zone B — Civic & Clinic Precinct', 'Ward 42 Primary Urban Clinic', 'public_buildings', 12.9806, 77.6412, 2008, daysAgoDate(160), 'fair', daysAgoDate(240), 1, 'critical', daysFromNowDate(20), 180, 92],
      ['AST-WN-002', 'Zone B — Civic & Clinic Precinct', 'Clinic Precinct Main Distribution Pipe', 'water_networks', 12.9812, 77.6420, 2007, daysAgoDate(220), 'poor', daysAgoDate(360), 1, 'critical', daysAgoDate(40), 180, 75],
      ['AST-SL-003', 'Zone B — Civic & Clinic Precinct', 'Clinic Bus Stop Junction Pole SL-27', 'streetlights', 12.9795, 77.6403, 2015, daysAgoDate(250), 'poor', daysAgoDate(340), 1, 'high', daysAgoDate(70), 180, 70],
      ['AST-RD-005', 'Zone B — Civic & Clinic Precinct', 'Civic Avenue Service Road', 'roads', 12.9818, 77.6395, 2019, daysAgoDate(50), 'good', daysAgoDate(80), 0, 'moderate', daysFromNowDate(130), 180, 95],
      ['AST-DR-003', 'Zone B — Civic & Clinic Precinct', 'Clinic Frontage Catchpit Drain', 'drainage', 12.9803, 77.6416, 2013, daysAgoDate(195), 'poor', daysAgoDate(280), 1, 'critical', daysAgoDate(15), 180, 82],
      ['AST-PB-004', 'Zone B — Civic & Clinic Precinct', 'Ward Civic Helpdesk Office', 'public_buildings', 12.9825, 77.6431, 2016, daysAgoDate(75), 'good', daysAgoDate(120), 0, 'moderate', daysFromNowDate(105), 180, 95],
      ['AST-WN-003', 'Zone B — Civic & Clinic Precinct', 'Overhead Tank Boost Line B', 'water_networks', 12.9831, 77.6408, 2014, daysAgoDate(140), 'fair', daysAgoDate(200), 0, 'high', daysFromNowDate(40), 180, 85],
      ['AST-SL-004', 'Zone B — Civic & Clinic Precinct', 'Civic Park Perimeter Pole SL-31', 'streetlights', 12.9788, 77.6438, 2018, daysAgoDate(100), 'good', daysAgoDate(150), 0, 'low', daysFromNowDate(80), 180, 90],
      ['AST-RD-006', 'Zone B — Civic & Clinic Precinct', 'Hospital Cross Lane', 'roads', 12.9800, 77.6442, 2017, daysAgoDate(175), 'fair', daysAgoDate(260), 0, 'high', daysFromNowDate(5), 180, 80],
      ['AST-DR-004', 'Zone B — Civic & Clinic Precinct', 'East Civic Interceptor Drain', 'drainage', 12.9778, 77.6426, 2012, daysAgoDate(240), 'unknown', daysAgoDate(400), 0, 'moderate', daysAgoDate(60), 180, 50],

      // Zone C: Peripheral & Low-Reporting Belt (10 assets — Silent Zone Focus!)
      // Mandatory zero-complaint overdue public building:
      ['AST-PB-001', 'Zone C — Peripheral & Low-Reporting Belt', 'Ward 42 Community Library & Anganwadi Annex (Demo)', 'public_buildings', 12.9718, 77.6458, 2004, daysAgoDate(420), 'unknown', null, 0, 'high', daysAgoDate(240), 180, 35],
      ['AST-SL-005', 'Zone C — Peripheral & Low-Reporting Belt', 'Govt Primary School Gate Pole SL-44', 'streetlights', 12.9732, 77.6432, 2014, daysAgoDate(280), 'poor', daysAgoDate(390), 1, 'high', daysAgoDate(100), 180, 65],
      ['AST-RD-007', 'Zone C — Peripheral & Low-Reporting Belt', 'Peripheral Cross Footpath Segment', 'roads', 12.9724, 77.6415, 2011, daysAgoDate(310), 'poor', daysAgoDate(450), 1, 'moderate', daysAgoDate(130), 180, 60],
      ['AST-DR-005', 'Zone C — Peripheral & Low-Reporting Belt', 'Nallah Link Open Channel C2', 'drainage', 12.9708, 77.6441, 2009, daysAgoDate(365), 'unknown', null, 0, 'high', daysAgoDate(185), 180, 30],
      ['AST-WN-004', 'Zone C — Peripheral & Low-Reporting Belt', 'South Layout Standpost Line', 'water_networks', 12.9739, 77.6472, 2010, daysAgoDate(260), 'fair', daysAgoDate(320), 1, 'moderate', daysAgoDate(80), 180, 55],
      ['AST-RD-008', 'Zone C — Peripheral & Low-Reporting Belt', 'Outer Ring Service Lane 3', 'roads', 12.9702, 77.6484, 2013, null, 'unknown', null, 0, 'low', daysAgoDate(150), 180, 25],
      ['AST-SL-006', 'Zone C — Peripheral & Low-Reporting Belt', 'Anganwadi Lane Pole SL-52', 'streetlights', 12.9715, 77.6465, 2016, daysAgoDate(295), 'unknown', null, 0, 'moderate', daysAgoDate(115), 180, 40],
      ['AST-DR-006', 'Zone C — Peripheral & Low-Reporting Belt', 'Tank Bund Feeder Drain', 'drainage', 12.9745, 77.6489, 2012, daysAgoDate(330), 'poor', daysAgoDate(410), 0, 'moderate', daysAgoDate(150), 180, 45],
      ['AST-WN-005', 'Zone C — Peripheral & Low-Reporting Belt', 'Peripheral Sump Pump Valve', 'water_networks', 12.9728, 77.6495, 2015, daysAgoDate(225), 'unknown', daysAgoDate(350), 0, 'high', daysAgoDate(45), 180, 45],
      ['AST-PB-005', 'Zone C — Peripheral & Low-Reporting Belt', 'Zone C Senior Citizens Shelter', 'public_buildings', 12.9742, 77.6448, 2009, daysAgoDate(390), 'unknown', null, 0, 'high', daysAgoDate(210), 180, 38],
    ];

    const assetIds = {};
    for (const a of assetsData) {
      const [aRes] = await conn.execute(
        `INSERT INTO infrastructure_assets (
          asset_code, ward_id, zone_name, name, category, latitude, longitude,
          installation_year, last_inspection_date, previous_condition,
          previous_maintenance_date, known_unresolved_defects,
          essential_service_dependency, next_recommended_inspection_date,
          inspection_interval_days, data_completeness_pct
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [a[0], wardId, a[1], a[2], a[3], a[4], a[5], a[6], a[7], a[8], a[9], a[10], a[11], a[12], a[13], a[14]]
      );
      assetIds[a[0]] = aRes.insertId;
    }

    // 4. 5 Maintenance Crews
    const crewsData = [
      ['CREW-ROADS-01', 'Road Patch & Paver Unit A', 'roads', ['asphalt_patching', 'pothole_repair', 'footpath_curb'], 'available', 12.9775, 77.6350, 8.0, 120000, userIds['worker1@civicpriority.demo']],
      ['CREW-DRAIN-02', 'Stormwater & Drain Desilting Squad', 'drainage', ['cover_replacement', 'desilting', 'culvert_clearing'], 'available', 12.9790, 77.6380, 8.0, 95000, userIds['worker1@civicpriority.demo']],
      ['CREW-WATER-03', 'Water Mains & Valve Repair Team', 'water_networks', ['leak_sealing', 'valve_repair', 'contamination_flush'], 'available', 12.9805, 77.6410, 8.0, 110000, userIds['worker2@civicpriority.demo']],
      ['CREW-ELEC-04', 'Streetlight & Electrical Safety Unit', 'streetlights', ['high_voltage_isolation', 'luminaire_swap', 'pole_earthing'], 'assigned', 12.9782, 77.6390, 8.0, 80000, userIds['worker2@civicpriority.demo']],
      ['CREW-BLDG-05', 'Civic Buildings & Accessibility Crew', 'public_buildings', ['ramp_access', 'entrance_drainage', 'masonry_repair'], 'available', 12.9750, 77.6430, 8.0, 150000, userIds['worker1@civicpriority.demo']],
    ];
    const crewIds = {};
    for (const c of crewsData) {
      const [cRes] = await conn.execute(
        `INSERT INTO maintenance_crews (
          crew_code, ward_id, name, specialty_category, skills_json, status,
          current_lat, current_lng, max_daily_hours, available_budget_inr, lead_worker_user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [c[0], wardId, c[1], c[2], JSON.stringify(c[3]), c[4], c[5], c[6], c[7], c[8], c[9]]
      );
      crewIds[c[0]] = cRes.insertId;
    }

    // 5. Historical Inspection Records (note: AST-PB-001 has NO recent inspection; last was 420 days ago)
    const historicalInspections = [
      ['AST-RD-001', userIds['worker1@civicpriority.demo'], daysAgoDate(95), 'fair', 1, 'Minor surface wear near market junction'],
      ['AST-DR-002', userIds['worker1@civicpriority.demo'], daysAgoDate(60), 'good', 0, 'Culvert clear prior to monsoon onset'],
      ['AST-SL-001', userIds['worker2@civicpriority.demo'], daysAgoDate(45), 'fair', 0, 'Routine ballast check complete'],
      ['AST-PB-003', userIds['officer@civicpriority.demo'], daysAgoDate(160), 'fair', 1, 'Drainage apron slope noted as needing follow-up'],
      ['AST-PB-001', userIds['officer@civicpriority.demo'], daysAgoDate(420), 'unknown', 0, 'Partial exterior walk-by only; interior condition unrecorded'],
      ['AST-WN-002', userIds['worker2@civicpriority.demo'], daysAgoDate(220), 'poor', 1, 'Aging flange joint observed near clinic gate'],
    ];
    for (const h of historicalInspections) {
      await conn.execute(
        `INSERT INTO inspection_records (asset_id, inspector_user_id, inspection_date, condition_rating, defects_found, notes)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [assetIds[h[0]], h[1], h[2], h[3], h[4], h[5]]
      );
    }

    // 6. Mandatory Active Incidents + DBSCAN Cluster + Historical Resolved Incidents
    const incidentsSpec = [
      {
        code: 'INC-2026-001',
        assetCode: 'AST-RD-001',
        category: 'roads',
        issueType: 'pothole',
        title: 'Deep Market Crossing Pothole (12 Citizen Reports)',
        description: 'Recurring pothole at busy Market Junction crossing causing vehicle slowing; usable alternate lane available.',
        status: 'under_review',
        queue: 'incident_repair',
        evidenceStatus: 'verified',
        locationStatus: 'citizen_confirmed_gps',
        reportedDaysAgo: 6,
        reportCount: 12,
        deferralCount: 0,
        lat: 12.9782,
        lng: 77.6342,
        method: 'method_a_onsite',
        address: 'Market Junction Main Road, Ward 42 (Demo)',
        landmark: 'Central Market Clock Arch',
        roadName: 'Market Main Road',
        locality: 'Market Corridor',
        observations: {
          damage_severity: 'high',
          observed_functional_condition: 'partially_impaired',
          safety_risk: 'high',
          pedestrian_exposure: 'high',
          vehicle_exposure: 'high',
          essential_service_dependency: 'moderate',
          accessibility_obstruction: 'minor',
          usable_alternative_access: 'yes_accessible',
          previous_maintenance_attempts: 1,
          seasonal_exposure: 'monsoon_runoff',
          pothole_dimensions_cm: '45x38x9',
          road_condition: 'cracked_asphalt',
        },
      },
      {
        code: 'INC-2026-002',
        assetCode: 'AST-PB-003',
        category: 'public_buildings',
        issueType: 'flooded_entrance',
        title: 'Flooded Urban Clinic Main Entrance (1 Report)',
        description: 'Standing stormwater blocking the step-free ramp entrance to Ward 42 Primary Urban Clinic; alternative step-free entrance status unknown.',
        status: 'emergency_review',
        queue: 'emergency_review',
        evidenceStatus: 'partially_verified',
        locationStatus: 'citizen_confirmed_gps',
        reportedDaysAgo: 2,
        reportCount: 1,
        deferralCount: 0,
        lat: 12.9806,
        lng: 77.6412,
        method: 'method_a_onsite',
        address: 'Ward 42 Primary Urban Clinic Gate, Civic Precinct (Demo)',
        landmark: 'Ward 42 Urban Clinic',
        roadName: 'Civic Hospital Cross',
        locality: 'Civic Precinct',
        observations: {
          damage_severity: 'high',
          observed_functional_condition: 'severely_impaired',
          safety_risk: 'high',
          pedestrian_exposure: 'high',
          vehicle_exposure: 'moderate',
          essential_service_dependency: 'critical',
          accessibility_obstruction: 'severe',
          usable_alternative_access: 'unknown',
          alternative_accessible_entrance: 'unknown',
          previous_maintenance_attempts: 0,
          seasonal_exposure: 'heavy_rainfall',
          observable_deterioration: 'waterlogged_ramp_apron',
          damaged_entrances: 'main_step_free_entrance_flooded',
          previous_professional_inspection_date: daysAgoDate(160),
        },
      },
      {
        code: 'INC-2026-003',
        assetCode: 'AST-DR-001',
        category: 'drainage',
        issueType: 'missing_drain_cover',
        title: 'Missing Stormwater Drain Cover at Pedestrian Crossing',
        description: 'Concrete slab missing over 1.2m deep drain directly adjacent to school-market pedestrian walkway.',
        status: 'emergency_review',
        queue: 'emergency_review',
        evidenceStatus: 'verified',
        locationStatus: 'field_verified',
        reportedDaysAgo: 1,
        reportCount: 2,
        deferralCount: 0,
        lat: 12.9769,
        lng: 77.6335,
        method: 'method_e_field_verified',
        address: 'Market Pedestrian Walkway, Ward 42 (Demo)',
        landmark: 'Market North Zebra Crossing',
        roadName: 'Market Feeder Lane',
        locality: 'Market Corridor',
        observations: {
          damage_severity: 'severe',
          observed_functional_condition: 'hazardous',
          safety_risk: 'critical',
          pedestrian_exposure: 'high',
          vehicle_exposure: 'low',
          essential_service_dependency: 'moderate',
          accessibility_obstruction: 'severe',
          usable_alternative_access: 'no_safe_detour',
          previous_maintenance_attempts: 0,
          seasonal_exposure: 'monsoon_runoff',
          missing_covers: true,
          uncovered_in_pedestrian_crossing: true,
          blockage: 'partial',
          flooding: false,
          overflow: false,
        },
      },
      {
        code: 'INC-2026-004',
        assetCode: 'AST-SL-003',
        category: 'streetlights',
        issueType: 'suspected_electrical_hazard',
        title: 'Suspected Exposed Live Wires on Bus Stop Light Pole',
        description: 'Junction box cover sheared off with loose conductors hanging at hand height near Clinic Bus Stop; wet pavement nearby.',
        status: 'emergency_review',
        queue: 'emergency_review',
        evidenceStatus: 'unverified',
        locationStatus: 'manually_pinned',
        reportedDaysAgo: 0,
        reportCount: 1,
        deferralCount: 0,
        lat: 12.9795,
        lng: 77.6403,
        method: 'method_b_remote_pin',
        address: 'Clinic Bus Stop Junction, Ward 42 (Demo)',
        landmark: 'Clinic Bus Shelter',
        roadName: 'Civic Avenue',
        locality: 'Civic Precinct',
        observations: {
          damage_severity: 'unknown',
          observed_functional_condition: 'non_functional',
          safety_risk: 'critical',
          pedestrian_exposure: 'high',
          vehicle_exposure: 'moderate',
          essential_service_dependency: 'high',
          accessibility_obstruction: 'moderate',
          usable_alternative_access: 'unknown',
          previous_maintenance_attempts: 0,
          seasonal_exposure: 'wet_conditions',
          functionality: 'off',
          electrical_hazards: 'suspected_exposed_live_wires',
          pole_condition: 'damaged_junction_box',
          nighttime_visibility: 'poor',
        },
      },
      {
        code: 'INC-2026-005',
        assetCode: 'AST-WN-002',
        category: 'water_networks',
        issueType: 'essential_service_water_leak',
        title: 'Distribution Pipe Leakage & Supply Disruption Near Clinic',
        description: 'Pressurized pipe joint leaking onto lane with intermittent low pressure and turbidity concerns reported at clinic tap.',
        status: 'assigned',
        queue: 'emergency_review',
        evidenceStatus: 'partially_verified',
        locationStatus: 'citizen_confirmed_gps',
        reportedDaysAgo: 3,
        reportCount: 3,
        deferralCount: 0,
        lat: 12.9812,
        lng: 77.6420,
        method: 'method_a_onsite',
        address: 'Clinic Main Supply Line, Ward 42 (Demo)',
        landmark: 'Primary Clinic Rear Gate',
        roadName: 'Civic Hospital Cross',
        locality: 'Civic Precinct',
        observations: {
          damage_severity: 'high',
          observed_functional_condition: 'severely_impaired',
          safety_risk: 'high',
          pedestrian_exposure: 'moderate',
          vehicle_exposure: 'moderate',
          essential_service_dependency: 'critical',
          accessibility_obstruction: 'minor',
          usable_alternative_access: 'yes_accessible',
          previous_maintenance_attempts: 1,
          seasonal_exposure: 'none',
          leakage: 'active_pressurized_leak',
          supply_disruption: 'intermittent_clinic_pressure',
          contamination_concerns: 'suspected_turbidity',
        },
      },
      {
        code: 'INC-2026-006',
        assetCode: 'AST-SL-005',
        category: 'streetlights',
        issueType: 'non_functional_streetlight',
        title: 'Non-Functional Streetlight Outside Govt Primary School',
        description: 'Pole SL-44 has been out for 11 days leaving school pedestrian gate dark after 6 PM.',
        status: 'reported',
        queue: 'incident_repair',
        evidenceStatus: 'verified',
        locationStatus: 'citizen_confirmed_gps',
        reportedDaysAgo: 11,
        reportCount: 2,
        deferralCount: 1,
        lat: 12.9732,
        lng: 77.6432,
        method: 'method_a_onsite',
        address: 'Govt Primary School Gate, Zone C (Demo)',
        landmark: 'Govt Primary School East Gate',
        roadName: 'School Cross Road',
        locality: 'Peripheral Belt',
        observations: {
          damage_severity: 'moderate',
          observed_functional_condition: 'non_functional',
          safety_risk: 'high',
          pedestrian_exposure: 'high',
          vehicle_exposure: 'moderate',
          essential_service_dependency: 'high',
          accessibility_obstruction: 'minor',
          usable_alternative_access: 'limited',
          previous_maintenance_attempts: 0,
          seasonal_exposure: 'none',
          functionality: 'off',
          electrical_hazards: 'none_observed',
          pole_condition: 'intact',
          nighttime_visibility: 'very_poor',
        },
      },
      {
        code: 'INC-2026-007',
        assetCode: 'AST-PB-002',
        category: 'public_buildings',
        issueType: 'minor_surface_deterioration',
        title: 'Verified Minor Exterior Plaster Spalling at Market Kiosk',
        description: 'Cosmetic exterior paint/plaster flaking on side parapet; entrance clear and step-free ramp unobstructed.',
        status: 'under_review',
        queue: 'incident_repair',
        evidenceStatus: 'verified',
        locationStatus: 'field_verified',
        reportedDaysAgo: 8,
        reportCount: 1,
        deferralCount: 0,
        lat: 12.9776,
        lng: 77.6325,
        method: 'method_e_field_verified',
        address: 'Municipal Market Ward Kiosk, Zone A (Demo)',
        landmark: 'Market West Side Gate',
        roadName: 'Market Lane',
        locality: 'Market Corridor',
        observations: {
          damage_severity: 'low',
          observed_functional_condition: 'functional',
          safety_risk: 'low',
          pedestrian_exposure: 'low',
          vehicle_exposure: 'none',
          essential_service_dependency: 'low',
          accessibility_obstruction: 'none',
          usable_alternative_access: 'yes_accessible',
          alternative_accessible_entrance: 'yes_confirmed',
          previous_maintenance_attempts: 0,
          seasonal_exposure: 'none',
          observable_deterioration: 'minor_paint_plaster_flaking',
          damaged_entrances: 'none',
          previous_professional_inspection_date: daysAgoDate(90),
        },
      },
      {
        code: 'INC-2026-008',
        assetCode: 'AST-RD-007',
        category: 'roads',
        issueType: 'broken_footpath',
        title: 'Long-Pending Broken Footpath Slabs Blocking Wheelchair Route',
        description: 'Uneven collapsed paving slabs forcing pedestrians and wheelchair users onto carriageway; deferred twice due to crew focus elsewhere.',
        status: 'under_review',
        queue: 'incident_repair',
        evidenceStatus: 'verified',
        locationStatus: 'field_verified',
        reportedDaysAgo: 42,
        reportCount: 2,
        deferralCount: 2,
        lat: 12.9724,
        lng: 77.6415,
        method: 'method_e_field_verified',
        address: 'Peripheral Cross Footpath, Zone C (Demo)',
        landmark: 'Zone C Ration Depot Corner',
        roadName: 'Peripheral Cross Road',
        locality: 'Peripheral Belt',
        observations: {
          damage_severity: 'high',
          observed_functional_condition: 'severely_impaired',
          safety_risk: 'high',
          pedestrian_exposure: 'high',
          vehicle_exposure: 'moderate',
          essential_service_dependency: 'moderate',
          accessibility_obstruction: 'severe',
          usable_alternative_access: 'none',
          previous_maintenance_attempts: 1,
          seasonal_exposure: 'monsoon_runoff',
          pothole_dimensions_cm: 'N/A (collapsed slabs 180x90)',
          road_condition: 'broken_footpath_curb',
        },
      },
      {
        code: 'INC-2026-009',
        assetCode: 'AST-DR-005',
        category: 'drainage',
        issueType: 'silt_blockage',
        title: 'Blocked Residential Roadside Drain (Reported Remotely from Home)',
        description: 'Citizen noticed silt and plastic debris blocking stormwater inlet during morning commute and pinned location later from home.',
        status: 'reported',
        queue: 'incident_repair',
        evidenceStatus: 'unverified',
        locationStatus: 'manually_pinned',
        reportedDaysAgo: 5,
        reportCount: 1,
        deferralCount: 0,
        lat: 12.9708,
        lng: 77.6441,
        method: 'method_b_remote_pin',
        address: 'Nallah Link Channel C2, Zone C (Demo)',
        landmark: 'Near Sri Sai Provision Store',
        roadName: '2nd Cross South Layout',
        locality: 'Peripheral Belt',
        observations: {
          damage_severity: 'moderate',
          observed_functional_condition: 'partially_impaired',
          safety_risk: 'moderate',
          pedestrian_exposure: 'moderate',
          vehicle_exposure: 'low',
          essential_service_dependency: 'low',
          accessibility_obstruction: 'minor',
          usable_alternative_access: 'yes_accessible',
          previous_maintenance_attempts: 0,
          seasonal_exposure: 'monsoon_runoff',
          blockage: 'heavy_silt_and_debris',
          missing_covers: false,
          flooding: false,
          overflow: true,
        },
      },
      {
        code: 'INC-2026-010',
        assetCode: 'AST-WN-004',
        category: 'water_networks',
        issueType: 'valve_seepage',
        title: 'Standpost Valve Seepage (Approximate Landmark Location)',
        description: 'Slow water seepage near standpost; caller without smartphone gave landmark directions from public phone booth.',
        status: 'reported',
        queue: 'incident_repair',
        evidenceStatus: 'unverified',
        locationStatus: 'approximate_location',
        reportedDaysAgo: 4,
        reportCount: 1,
        deferralCount: 0,
        lat: 12.9739,
        lng: 77.6472,
        method: 'method_d_landmark',
        address: 'Approx: Behind South Layout Temple Tank, Zone C (Demo)',
        landmark: 'South Layout Peepal Tree Standpost',
        roadName: 'Tank Cross Lane',
        locality: 'Peripheral Belt',
        observations: {
          damage_severity: 'moderate',
          observed_functional_condition: 'partially_impaired',
          safety_risk: 'low',
          pedestrian_exposure: 'moderate',
          vehicle_exposure: 'low',
          essential_service_dependency: 'moderate',
          accessibility_obstruction: 'none',
          usable_alternative_access: 'yes_accessible',
          previous_maintenance_attempts: 0,
          seasonal_exposure: 'none',
          leakage: 'steady_valve_drip',
          supply_disruption: 'low_pressure',
          contamination_concerns: 'unknown',
        },
      },
      {
        code: 'INC-2026-011',
        assetCode: 'AST-RD-004',
        category: 'roads',
        issueType: 'edge_erosion',
        title: 'Road Shoulder Subsidence with Conflicting Evidence',
        description: 'Initial report described deep shoulder collapse; follow-up note states shallow trench settlement. Needs field verification.',
        status: 'under_review',
        queue: 'manual_review',
        evidenceStatus: 'conflicting',
        locationStatus: 'location_disputed',
        reportedDaysAgo: 7,
        reportCount: 2,
        deferralCount: 0,
        lat: 12.9786,
        lng: 77.6361,
        method: 'method_b_remote_pin',
        address: 'Market East Approach Lane, Zone A (Demo)',
        landmark: 'East Market Auto Stand',
        roadName: 'Market East Approach',
        locality: 'Market Corridor',
        observations: {
          damage_severity: 'unknown',
          observed_functional_condition: 'unknown',
          safety_risk: 'moderate',
          pedestrian_exposure: 'moderate',
          vehicle_exposure: 'high',
          essential_service_dependency: 'low',
          accessibility_obstruction: 'minor',
          usable_alternative_access: 'yes_accessible',
          previous_maintenance_attempts: 0,
          seasonal_exposure: 'monsoon_runoff',
          pothole_dimensions_cm: 'conflicting_reports',
          road_condition: 'shoulder_rutting',
        },
      },
      {
        code: 'INC-2026-012',
        assetCode: 'AST-SL-001',
        category: 'streetlights',
        issueType: 'flickering_fixture',
        title: 'Repaired Market Mast Luminaire Awaiting Officer Verification',
        description: 'Field worker replaced relay and luminaire on SL-14; awaiting Ward Officer review of before/after evidence before closure.',
        status: 'awaiting_verification',
        queue: 'incident_repair',
        evidenceStatus: 'verified',
        locationStatus: 'field_verified',
        reportedDaysAgo: 9,
        reportCount: 1,
        deferralCount: 0,
        lat: 12.9779,
        lng: 77.6339,
        method: 'method_e_field_verified',
        address: 'Market Signal Mast SL-14, Zone A (Demo)',
        landmark: 'Market Traffic Signal',
        roadName: 'Market Main Road',
        locality: 'Market Corridor',
        observations: {
          damage_severity: 'moderate',
          observed_functional_condition: 'non_functional',
          safety_risk: 'moderate',
          pedestrian_exposure: 'high',
          vehicle_exposure: 'high',
          essential_service_dependency: 'moderate',
          accessibility_obstruction: 'none',
          usable_alternative_access: 'yes_accessible',
          previous_maintenance_attempts: 1,
          seasonal_exposure: 'none',
          functionality: 'intermittent',
          electrical_hazards: 'none_observed',
          pole_condition: 'intact',
          nighttime_visibility: 'poor',
        },
      },
      // DBSCAN Road Corridor Cluster (distinct nearby defects along 100ft Corridor in Zone A)
      {
        code: 'INC-2026-013',
        assetCode: 'AST-RD-002',
        category: 'roads',
        issueType: 'pothole',
        title: '100ft Corridor North — Edge Pothole Cluster Defect 1',
        description: 'Distinct rutting and asphalt delamination near north bus bay entry.',
        status: 'reported',
        queue: 'incident_repair',
        evidenceStatus: 'verified',
        locationStatus: 'citizen_confirmed_gps',
        reportedDaysAgo: 10,
        reportCount: 1,
        deferralCount: 0,
        lat: 12.9791,
        lng: 77.6348,
        method: 'method_a_onsite',
        address: '100ft Corridor North, Zone A (Demo)',
        landmark: 'North Bus Bay',
        roadName: '100ft Corridor',
        locality: 'Market Corridor',
        observations: {
          damage_severity: 'moderate',
          observed_functional_condition: 'partially_impaired',
          safety_risk: 'moderate',
          pedestrian_exposure: 'moderate',
          vehicle_exposure: 'high',
          essential_service_dependency: 'moderate',
          accessibility_obstruction: 'minor',
          usable_alternative_access: 'yes_accessible',
          previous_maintenance_attempts: 0,
          seasonal_exposure: 'monsoon_runoff',
          pothole_dimensions_cm: '50x40x8',
          road_condition: 'alligator_cracking',
        },
      },
      {
        code: 'INC-2026-014',
        assetCode: 'AST-RD-003',
        category: 'roads',
        issueType: 'manhole_settlement',
        title: '100ft Corridor Bus Bay — Sunken Inspection Chamber',
        description: 'Road chamber settled 7cm below carriageway level causing sharp jolt to buses and two-wheelers.',
        status: 'reported',
        queue: 'incident_repair',
        evidenceStatus: 'verified',
        locationStatus: 'field_verified',
        reportedDaysAgo: 14,
        reportCount: 2,
        deferralCount: 0,
        lat: 12.9774,
        lng: 77.6352,
        method: 'method_e_field_verified',
        address: '100ft Corridor Bus Bay, Zone A (Demo)',
        landmark: 'Central Bus Bay',
        roadName: '100ft Corridor',
        locality: 'Market Corridor',
        observations: {
          damage_severity: 'high',
          observed_functional_condition: 'partially_impaired',
          safety_risk: 'high',
          pedestrian_exposure: 'moderate',
          vehicle_exposure: 'high',
          essential_service_dependency: 'high',
          accessibility_obstruction: 'minor',
          usable_alternative_access: 'yes_accessible',
          previous_maintenance_attempts: 0,
          seasonal_exposure: 'heavy_traffic',
          pothole_dimensions_cm: '65x65x7',
          road_condition: 'sunken_chamber',
        },
      },
      // Historical Resolved incident for map layer 8 ("Previously repaired infrastructure")
      {
        code: 'INC-2026-015',
        assetCode: 'AST-DR-002',
        category: 'drainage',
        issueType: 'culvert_desilting',
        title: 'Transit Plaza Culvert Desilting (Verified Resolved)',
        description: 'Pre-monsoon silt cleared and grate welded; verified by Ward Officer.',
        status: 'verified_resolved',
        queue: 'resolved',
        evidenceStatus: 'verified',
        locationStatus: 'field_verified',
        reportedDaysAgo: 32,
        resolvedDaysAgo: 18,
        reportCount: 1,
        deferralCount: 0,
        lat: 12.9798,
        lng: 77.6328,
        method: 'method_e_field_verified',
        address: 'Transit Plaza Box Culvert, Zone A (Demo)',
        landmark: 'Transit Plaza',
        roadName: 'Station Road',
        locality: 'Market Corridor',
        observations: {
          damage_severity: 'moderate',
          observed_functional_condition: 'functional',
          safety_risk: 'low',
          pedestrian_exposure: 'moderate',
          vehicle_exposure: 'moderate',
          essential_service_dependency: 'moderate',
          accessibility_obstruction: 'none',
          usable_alternative_access: 'yes_accessible',
          previous_maintenance_attempts: 1,
          seasonal_exposure: 'monsoon_runoff',
        },
      },
    ];

    const incidentIds = {};
    for (const inc of incidentsSpec) {
      const [incRes] = await conn.execute(
        `INSERT INTO incidents (
          incident_code, ward_id, asset_id, category, issue_type, title, description,
          status, workflow_queue, evidence_status, location_status,
          observations_json, missing_fields_json, report_count, deferral_count,
          is_outside_ward, reported_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          inc.code,
          wardId,
          assetIds[inc.assetCode],
          inc.category,
          inc.issueType,
          inc.title,
          inc.description,
          inc.status,
          inc.queue,
          inc.evidenceStatus,
          inc.locationStatus,
          JSON.stringify(inc.observations),
          JSON.stringify(
            Object.entries(inc.observations)
              .filter(([, v]) => v === 'unknown' || v === null)
              .map(([k]) => k)
          ),
          inc.reportCount,
          inc.deferralCount,
          daysAgoDateTime(inc.reportedDaysAgo),
          inc.resolvedDaysAgo ? daysAgoDateTime(inc.resolvedDaysAgo) : null,
        ]
      );
      const incidentId = incRes.insertId;
      incidentIds[inc.code] = incidentId;

      // Location row
      await conn.execute(
        `INSERT INTO incident_locations (
          incident_id, latitude, longitude, gps_accuracy_m, method_used,
          nearby_address, landmark, road_name, locality, ward_name, is_within_ward, is_current_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
        [
          incidentId,
          inc.lat,
          inc.lng,
          inc.method === 'method_a_onsite' ? 12.5 : inc.method === 'method_e_field_verified' ? 5.0 : null,
          inc.method,
          inc.address,
          inc.landmark,
          inc.roadName,
          inc.locality,
          'Ward 42 — Indiranagar-East Demo Ward (Fictional)',
        ]
      );

      // Citizen reports (12 individual reports for INC-2026-001!)
      const numReports = inc.reportCount;
      for (let r = 0; r < numReports; r++) {
        const isFirst = r === 0;
        const channel =
          inc.code === 'INC-2026-010'
            ? 'phone_officer'
            : r % 2 === 0
              ? 'web_citizen'
              : 'walkin_officer';
        await conn.execute(
          `INSERT INTO citizen_reports (
            incident_id, reporter_user_id, intake_channel, reporter_name_snapshot,
            reporter_notes, category_observations_json, is_primary_report, submitted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            incidentId,
            r % 2 === 0 ? userIds['citizen@civicpriority.demo'] : userIds['citizen2@civicpriority.demo'],
            channel,
            r % 2 === 0 ? 'Asha Rao' : 'Karthik Shetty',
            isFirst
              ? inc.description
              : `Additional citizen corroboration report #${r + 1} for ${inc.code}`,
            JSON.stringify(inc.observations),
            isFirst ? 1 : 0,
            daysAgoDateTime(Math.max(0, inc.reportedDaysAgo - (r % 3))),
          ]
        );
      }
    }

    // 7. Task Assignments & Repair Records (for INC-2026-005 assigned, INC-2026-012 awaiting verification, INC-2026-015 verified)
    const [assign005] = await conn.execute(
      `INSERT INTO task_assignments (
        incident_id, crew_id, assigned_by_user_id, field_worker_user_id, task_type, status,
        inspection_instructions, estimated_duration_hours, estimated_cost_inr, scheduled_for
      ) VALUES (?, ?, ?, ?, 'emergency_inspection', 'in_progress', ?, 4.0, 14500, ?)`,
      [
        incidentIds['INC-2026-005'],
        crewIds['CREW-WATER-03'],
        userIds['officer@civicpriority.demo'],
        userIds['worker2@civicpriority.demo'],
        'Isolate clinic supply manifold, test turbidity at clinic tap, clamp leaking flange.',
        daysAgoDateTime(1),
      ]
    );

    const [assign012] = await conn.execute(
      `INSERT INTO task_assignments (
        incident_id, crew_id, assigned_by_user_id, field_worker_user_id, task_type, status,
        inspection_instructions, estimated_duration_hours, estimated_cost_inr, scheduled_for
      ) VALUES (?, ?, ?, ?, 'repair', 'submitted_for_verification', ?, 2.5, 6200, ?)`,
      [
        incidentIds['INC-2026-012'],
        crewIds['CREW-ELEC-04'],
        userIds['officer@civicpriority.demo'],
        userIds['worker2@civicpriority.demo'],
        'Inspect relay box and replace flickering 90W LED driver on SL-14.',
        daysAgoDateTime(2),
      ]
    );

    await conn.execute(
      `INSERT INTO repair_records (
        assignment_id, incident_id, field_worker_user_id, field_condition_notes,
        verified_lat, verified_lng, repair_summary, verification_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [
        assign012.insertId,
        incidentIds['INC-2026-012'],
        userIds['worker2@civicpriority.demo'],
        'Loose neutral terminal and burnt driver capacitor found; pole earthing tested OK.',
        12.9779,
        77.6339,
        'Replaced LED driver and tightened weatherproof terminal block. Tested dusk switch.',
      ]
    );

    const [assign015] = await conn.execute(
      `INSERT INTO task_assignments (
        incident_id, crew_id, assigned_by_user_id, field_worker_user_id, task_type, status,
        inspection_instructions, estimated_duration_hours, estimated_cost_inr, scheduled_for, completed_at
      ) VALUES (?, ?, ?, ?, 'repair', 'verified', ?, 5.0, 18000, ?, ?)`,
      [
        incidentIds['INC-2026-015'],
        crewIds['CREW-DRAIN-02'],
        userIds['officer@civicpriority.demo'],
        userIds['worker1@civicpriority.demo'],
        'Clear silt and weld locking latch on culvert grate.',
        daysAgoDateTime(22),
        daysAgoDateTime(18),
      ]
    );

    await conn.execute(
      `INSERT INTO repair_records (
        assignment_id, incident_id, field_worker_user_id, field_condition_notes,
        verified_lat, verified_lng, repair_summary, verified_by_officer_id,
        verification_status, verification_notes, verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?)`,
      [
        assign015.insertId,
        incidentIds['INC-2026-015'],
        userIds['worker1@civicpriority.demo'],
        'Culvert 60% silted; grate latch broken.',
        12.9798,
        77.6328,
        'Desilted box culvert (1.4 tonnes silt removed) and welded heavy-duty hinge.',
        userIds['officer@civicpriority.demo'],
        'Verified post-repair flow capacity during site check.',
        daysAgoDateTime(18),
      ]
    );

    // 8. Officer Overrides / Deferrals (so INC-2026-008 shows repeated deferral accountability alert)
    await conn.execute(
      `INSERT INTO officer_overrides (
        incident_id, officer_user_id, action_type, previous_priority, new_priority, justification, deferral_reason
      ) VALUES
      (?, ?, 'deferral', 'High', 'High', 'Crews committed to Market emergency culvert; rescheduled next sprint.', 'Crew capacity constrained'),
      (?, ?, 'deferral', 'High', 'High', 'Awaiting paving slab stock delivery from central depot.', 'Material procurement delay')`,
      [
        incidentIds['INC-2026-008'],
        userIds['officer@civicpriority.demo'],
        incidentIds['INC-2026-008'],
        userIds['officer@civicpriority.demo'],
      ]
    );

    // 9. Initial Audit Trail Entries
    await conn.execute(
      `INSERT INTO audit_logs (actor_user_id, actor_role, action_type, entity_type, entity_id, details_json)
       VALUES (?, 'system', 'DEMO_SEED_INITIALIZED', 'ward', ?, ?)`,
      [
        userIds['officer@civicpriority.demo'],
        wardId,
        JSON.stringify({
          wardCode: 'KA-BLR-W42',
          assetsSeeded: assetsData.length,
          incidentsSeeded: incidentsSpec.length,
          crewsSeeded: crewsData.length,
          fictionalDemo: true,
        }),
      ]
    );

    return {
      skipped: false,
      wardId,
      assetsSeeded: assetsData.length,
      incidentsSeeded: incidentsSpec.length,
      crewsSeeded: crewsData.length,
    };
  });
}

if (require.main === module) {
  const force = process.argv.includes('--force');
  seedDatabase({ force })
    .then((res) => {
      console.log('Seed completed:', res);
      return closeDb();
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exitCode = 1;
    });
}

module.exports = { seedDatabase, WARD_BOUNDARY_GEOJSON };
