import { env, validateEnv } from '../config/env.js';
import { closeDatabase, initDatabase } from '../db/index.js';
import { runDailyOsLokiSummary } from '../services/osLokiSummaryService.js';

async function main() {
  validateEnv();
  await initDatabase(env.databaseUrl);

  const argDate = process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : null;
  const date = argDate || process.env.OS_LOKI_SUMMARY_DATE || null;
  const sendFcm = process.env.OS_LOKI_SEND_FCM !== 'false';

  await runDailyOsLokiSummary({
    date,
    sendFcm,
  });
}

main()
  .then(async () => {
    await closeDatabase();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('OS Loki daily summary job failed:', err);
    await closeDatabase().catch(() => {});
    process.exit(1);
  });
