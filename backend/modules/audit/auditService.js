const { query } = require('../../config/db');

async function logAudit({
  actorUserId = null,
  actorRole = 'system',
  actionType,
  entityType,
  entityId = null,
  details = null,
  ipAddress = null,
  conn = null,
}) {
  const sql = `
    INSERT INTO audit_logs (actor_user_id, actor_role, action_type, entity_type, entity_id, details_json, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `;
  const params = [
    actorUserId,
    actorRole,
    actionType,
    entityType,
    entityId,
    details ? JSON.stringify(details) : null,
    ipAddress || null,
  ];
  if (conn) {
    await conn.execute(sql, params);
  } else {
    await query(sql, params);
  }
}

module.exports = { logAudit };
