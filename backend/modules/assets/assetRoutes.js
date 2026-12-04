const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../../config/db');
const { requireAuth, requireRole } = require('../../middleware/auth');
const { validateCoordinates, haversineDistanceKm } = require('../../utils/geo');
const { assessAssetReliability } = require('../reliability/reliabilityService');
const { logAudit } = require('../audit/auditService');

const router = express.Router();

const ALLOWED_CATEGORIES = new Set([
  'roads',
  'drainage',
  'water_networks',
  'streetlights',
  'public_buildings',
]);

const DEPARTMENT_BY_CATEGORY = {
  roads: 'Road & Traffic Engineering Cell',
  drainage: 'Stormwater & Drainage Division',
  water_networks: 'Water Supply & Mains Board',
  streetlights: 'Municipal Electrical Maintenance Wing',
  public_buildings: 'Civic Works & Public Buildings Cell',
};

router.get('/', requireAuth, async (_req, res) => {
  try {
    const assets = await query(
      `SELECT a.*, w.name AS ward_name, w.code AS ward_code
       FROM infrastructure_assets a
       JOIN wards w ON w.id = a.ward_id
       ORDER BY a.zone_name, a.asset_code`
    );
    const currentYear = new Date().getFullYear();
    const enriched = assets.map((a) => {
      const rel = assessAssetReliability(a);
      const meta = typeof a.metadata_json === 'string' ? JSON.parse(a.metadata_json) : (a.metadata_json || {});
      return {
        ...a,
        ageYears: a.installation_year ? Math.max(0, currentYear - Number(a.installation_year)) : null,
        responsibleDepartment: meta.responsibleDepartment || DEPARTMENT_BY_CATEGORY[a.category] || 'Municipal Engineering',
        dataSource: meta.dataSource || 'demo_ward_seed',
        verificationStatus: meta.verificationStatus || (a.last_inspection_date ? 'verified' : 'pending_review'),
        reliability: rel,
      };
    });
    res.json({ assets: enriched });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load infrastructure asset registry.' });
  }
});

// Authorized field worker or officer registers newly discovered infrastructure asset
router.post('/', requireAuth, requireRole('ward_officer', 'field_worker'), async (req, res) => {
  try {
    const category = String(req.body.category || '').trim().toLowerCase();
    const name = String(req.body.name || '').trim();
    const zoneName = String(req.body.zoneName || 'Zone C — Peripheral & Low-Reporting Belt').trim();
    const previousCondition = String(req.body.previousCondition || 'unknown').trim().toLowerCase();
    const essentialDep = String(req.body.essentialServiceDependency || 'none').trim().toLowerCase();
    const installYear =
      req.body.installationYear !== undefined && req.body.installationYear !== '' && req.body.installationYear !== null
        ? Number(req.body.installationYear)
        : null;

    if (!ALLOWED_CATEGORIES.has(category)) {
      return res.status(400).json({ error: 'Valid infrastructure category is required.' });
    }
    if (name.length < 3) {
      return res.status(400).json({ error: 'Asset name must be at least 3 characters.' });
    }
    const coordCheck = validateCoordinates(req.body.latitude, req.body.longitude);
    if (!coordCheck.valid) {
      return res.status(400).json({ error: coordCheck.error });
    }

    const wardRows = await query('SELECT id FROM wards ORDER BY id ASC LIMIT 1');
    const wardId = wardRows[0].id;
    const prefix = { roads: 'RD', drainage: 'DR', water_networks: 'WN', streetlights: 'SL', public_buildings: 'PB' }[category];
    const assetCode = req.body.assetCode
      ? String(req.body.assetCode).trim().toUpperCase().slice(0, 50)
      : `AST-${prefix}-${crypto.randomInt(100, 999)}`;

    const dupCode = await query('SELECT id FROM infrastructure_assets WHERE asset_code = ?', [assetCode]);
    if (dupCode.length > 0) {
      return res.status(409).json({ error: `Asset code ${assetCode} already exists.` });
    }

    const verificationStatus = req.user.role === 'ward_officer' ? 'verified' : 'pending_review';
    const meta = {
      locationDescription: req.body.locationDescription || null,
      responsibleDepartment: req.body.responsibleDepartment || DEPARTMENT_BY_CATEGORY[category],
      dataSource: req.body.dataSource || (req.user.role === 'field_worker' ? 'field_worker_discovery' : 'officer_entry'),
      verificationStatus,
      categoryObservations: req.body.categoryObservations || null,
    };

    const intervalDays = Number(req.body.inspectionIntervalDays || 180);
    const completeness = installYear ? 60 : 40;
    const nextDue = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

    const ins = await query(
      `INSERT INTO infrastructure_assets (
        asset_code, ward_id, zone_name, name, category, latitude, longitude,
        installation_year, previous_condition, essential_service_dependency,
        next_recommended_inspection_date, inspection_interval_days,
        data_completeness_pct, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        assetCode,
        wardId,
        zoneName,
        name.slice(0, 180),
        category,
        coordCheck.latitude,
        coordCheck.longitude,
        installYear,
        ['good', 'fair', 'poor', 'critical', 'unknown'].includes(previousCondition) ? previousCondition : 'unknown',
        ['none', 'low', 'moderate', 'high', 'critical'].includes(essentialDep) ? essentialDep : 'none',
        nextDue,
        intervalDays,
        completeness,
        JSON.stringify(meta),
      ]
    );

    await logAudit({
      actorUserId: req.user.id,
      actorRole: req.user.role,
      actionType: 'ASSET_REGISTERED',
      entityType: 'infrastructure_asset',
      entityId: ins.insertId,
      details: { assetCode, category, verificationStatus },
      ipAddress: req.ip,
    });

    res.status(201).json({
      id: ins.insertId,
      assetCode,
      category,
      verificationStatus,
      latitude: coordCheck.latitude,
      longitude: coordCheck.longitude,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to register infrastructure asset.' });
  }
});

// Ward Officer CSV import with validation & duplicate detection
router.post('/import-csv', requireAuth, requireRole('ward_officer'), async (req, res) => {
  try {
    const csvText = String(req.body.csvText || '').trim();
    if (!csvText) {
      return res.status(400).json({ error: 'csvText is required.' });
    }
    const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) {
      return res.status(400).json({ error: 'CSV must include header row and at least one data row.' });
    }

    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const requiredCols = ['asset_code', 'name', 'category', 'latitude', 'longitude'];
    for (const col of requiredCols) {
      if (!headers.includes(col)) {
        return res.status(400).json({ error: `Missing required CSV header column: ${col}` });
      }
    }

    const existingAssets = await query('SELECT asset_code, category, latitude, longitude FROM infrastructure_assets');
    const existingCodes = new Set(existingAssets.map((a) => a.asset_code.toUpperCase()));
    const wardRows = await query('SELECT id FROM wards ORDER BY id ASC LIMIT 1');
    const wardId = wardRows[0].id;

    const imported = [];
    const skippedDuplicates = [];
    const errors = [];

    await withTransaction(async (conn) => {
      for (let i = 1; i < lines.length; i++) {
        const vals = lines[i].split(',').map((v) => v.trim());
        const row = {};
        headers.forEach((h, idx) => { row[h] = vals[idx] || ''; });

        const code = row.asset_code.toUpperCase();
        const cat = row.category.toLowerCase();
        const coord = validateCoordinates(row.latitude, row.longitude);

        if (!code || !row.name || !ALLOWED_CATEGORIES.has(cat) || !coord.valid) {
          errors.push({ line: i + 1, reason: 'Invalid code, name, category, or coordinates.' });
          continue;
        }
        if (existingCodes.has(code)) {
          skippedDuplicates.push({ line: i + 1, assetCode: code, reason: 'Duplicate asset_code' });
          continue;
        }
        const nearDup = existingAssets.find(
          (ea) =>
            ea.category === cat &&
            haversineDistanceKm(coord.latitude, coord.longitude, Number(ea.latitude), Number(ea.longitude)) <= 0.02
        );
        if (nearDup) {
          skippedDuplicates.push({
            line: i + 1,
            assetCode: code,
            reason: `Within 20m of existing ${nearDup.asset_code}`,
          });
          continue;
        }

        const installYear = row.installation_year && Number.isFinite(Number(row.installation_year)) ? Number(row.installation_year) : null;
        await conn.execute(
          `INSERT INTO infrastructure_assets (
            asset_code, ward_id, zone_name, name, category, latitude, longitude,
            installation_year, previous_condition, essential_service_dependency,
            data_completeness_pct, metadata_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            code,
            wardId,
            row.zone_name || 'Zone C — Peripheral & Low-Reporting Belt',
            row.name.slice(0, 180),
            cat,
            coord.latitude,
            coord.longitude,
            installYear,
            ['good', 'fair', 'poor', 'critical', 'unknown'].includes((row.previous_condition || '').toLowerCase())
              ? row.previous_condition.toLowerCase()
              : 'unknown',
            ['none', 'low', 'moderate', 'high', 'critical'].includes((row.essential_service_dependency || '').toLowerCase())
              ? row.essential_service_dependency.toLowerCase()
              : 'none',
            installYear ? 55 : 35,
            JSON.stringify({ dataSource: 'csv_import', verificationStatus: 'verified' }),
          ]
        );
        existingCodes.add(code);
        imported.push(code);
      }

      await logAudit({
        actorUserId: req.user.id,
        actorRole: req.user.role,
        actionType: 'ASSETS_CSV_IMPORTED',
        entityType: 'infrastructure_asset',
        details: { importedCount: imported.length, skippedCount: skippedDuplicates.length, errorCount: errors.length },
        ipAddress: req.ip,
        conn,
      });
    });

    res.json({ imported, skippedDuplicates, errors });
  } catch (err) {
    res.status(500).json({ error: err.message || 'CSV import failed.' });
  }
});

module.exports = router;
