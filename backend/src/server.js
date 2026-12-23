import { env, validateEnv } from './config/env.js';
import { buildApp } from './app.js';
import { startAutoSyncScheduler } from './services/autoSyncScheduler.js';

async function start() {
  validateEnv();
  const app = await buildApp();
  let stopAutoSync = null;
  app.addHook('onClose', async () => {
    stopAutoSync?.();
  });
  await app.listen({ port: env.port, host: '0.0.0.0' });
  console.log(`Worklog Hub listening on http://0.0.0.0:${env.port} (${env.nodeEnv})`);
  stopAutoSync = startAutoSyncScheduler().stop;
}

start().catch((err) => {
  console.error('Failed to start Worklog Hub:', err);
  process.exit(1);
});
