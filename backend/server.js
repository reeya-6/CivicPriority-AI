const config = require('./config/env');
const { applySchema, closeDb } = require('./config/db');
const { seedDatabase } = require('./db/seed');
const { createApp } = require('./app');
const { query } = require('./config/db');
const { recomputeAllActiveIncidents } = require('./modules/priority/priorityEngine');
const { evaluateAndPersistReminders } = require('./modules/reminders/reminderService');

async function startServer() {
  await applySchema();
  await seedDatabase({ force: false });

  const [{ decCount }] = await query('SELECT COUNT(*) AS decCount FROM priority_decisions');
  if (Number(decCount) === 0) {
    await recomputeAllActiveIncidents().catch(() => {});
  }
  await evaluateAndPersistReminders().catch(() => {});

  const app = createApp();
  const server = app.listen(config.port, config.host, () => {
    console.log(
      `CivicPriority AI listening on http://${config.host}:${config.port} (embeddedMySQL=${config.db.useEmbedded})`
    );
  });

  const shutdown = async () => {
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return server;
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start CivicPriority AI server:', err);
    process.exit(1);
  });
}

module.exports = { startServer };
