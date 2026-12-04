const { applySchema, closeDb, query } = require('../config/db');

async function initDb() {
  await applySchema();
  const tables = await query('SHOW TABLES');
  console.log(`Schema applied cleanly. Tables count: ${tables.length}`);
}

if (require.main === module) {
  initDb()
    .then(() => closeDb())
    .catch((err) => {
      console.error('Failed to initialize database:', err);
      process.exitCode = 1;
    });
}

module.exports = { initDb };
