const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');
const config = require('./env');

let pool = null;
let embeddedServer = null;
let activeConnectionConfig = null;

async function startEmbeddedMysqlIfNeeded() {
  if (!config.db.useEmbedded) {
    return null;
  }
  if (embeddedServer) {
    return embeddedServer;
  }
  const { createDB } = require('mysql-memory-server');
  embeddedServer = await createDB({
    dbName: config.db.database,
    username: 'root',
    version: '8.0.x',
    downloadBinaryOnce: true,
    xEnabled: 'OFF',
  });
  return embeddedServer;
}

async function getConnectionConfig() {
  if (activeConnectionConfig) {
    return activeConnectionConfig;
  }
  if (config.db.useEmbedded) {
    const srv = await startEmbeddedMysqlIfNeeded();
    activeConnectionConfig = {
      host: '127.0.0.1',
      port: srv.port,
      user: srv.username || 'root',
      password: '',
      database: srv.dbName || config.db.database,
    };
    return activeConnectionConfig;
  }
  activeConnectionConfig = {
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
  };
  return activeConnectionConfig;
}

async function ensureDatabaseExists() {
  const connCfg = await getConnectionConfig();
  if (config.db.useEmbedded) {
    return;
  }
  const adminConn = await mysql.createConnection({
    host: connCfg.host,
    port: connCfg.port,
    user: connCfg.user,
    password: connCfg.password,
    multipleStatements: true,
  });
  try {
    await adminConn.query(
      `CREATE DATABASE IF NOT EXISTS \`${connCfg.database.replace(/`/g, '')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await adminConn.end();
  }
}

async function getPool() {
  if (pool) {
    return pool;
  }
  await ensureDatabaseExists();
  const connCfg = await getConnectionConfig();
  pool = mysql.createPool({
    host: connCfg.host,
    port: connCfg.port,
    user: connCfg.user,
    password: connCfg.password,
    database: connCfg.database,
    waitForConnections: true,
    connectionLimit: 12,
    queueLimit: 0,
    multipleStatements: false,
    decimalNumbers: true,
    timezone: 'Z',
  });
  return pool;
}

async function query(sql, params = []) {
  const p = await getPool();
  const [rows] = await p.execute(sql, params);
  return rows;
}

async function withTransaction(work) {
  const p = await getPool();
  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function applySchema() {
  const schemaPath = path.join(__dirname, '../db/schema.sql');
  const rawSql = fs.readFileSync(schemaPath, 'utf8');
  await ensureDatabaseExists();
  const connCfg = await getConnectionConfig();
  const conn = await mysql.createConnection({
    host: connCfg.host,
    port: connCfg.port,
    user: connCfg.user,
    password: connCfg.password,
    database: connCfg.database,
    multipleStatements: true,
  });
  try {
    await conn.query(rawSql);
  } finally {
    await conn.end();
  }
}

async function closeDb() {
  if (pool) {
    await pool.end();
    pool = null;
  }
  if (embeddedServer) {
    const srv = embeddedServer;
    embeddedServer = null;
    await Promise.race([
      srv.stop().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 15000)),
    ]);
  }
  activeConnectionConfig = null;
}

function setExternalTestPool(customPool, customCfg) {
  pool = customPool;
  activeConnectionConfig = customCfg;
}

module.exports = {
  getPool,
  query,
  withTransaction,
  applySchema,
  closeDb,
  getConnectionConfig,
  setExternalTestPool,
};
