import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './lib/db.js';
import { createApp } from './lib/http.js';
import { startWorkers } from './lib/engine.js';
import { q } from './lib/db.js';
import { UPLOAD_DIR } from './routes/account.js';
import account from './routes/account.js';
import googleLogin from './routes/google-login.js';
import adminStats from './routes/admin-stats.js';
import admin from './routes/admin.js';
import mobileApp from './routes/mobile-app.js';
import billing from './routes/billing.js';
import settings from './routes/settings.js';
import webhooks from './routes/webhooks.js';
import workspace from './routes/workspace.js';
import messaging from './routes/messaging.js';
import push from './routes/push.js';
import commerce from './routes/commerce.js';
import site, { htmlTransform } from './routes/site.js';
import { seedSite, migratePlans, migrateBrand } from './site-seed.js';
import { seedBase } from './seed.js';
import { seedExamples, upgradeExamples } from './lib/examples.js';
import { seedExampleFlows } from './lib/example-flows.js';
import { seedFlowGallery } from './lib/flow-gallery.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function buildServer() {
  const { app, server } = createApp({ publicDir: path.join(ROOT, 'public'), uploadsDir: UPLOAD_DIR, htmlTransform });
  app.get('/api/health', () => ({ ok: true, time: new Date().toISOString() }));
  for (const mod of [account, googleLogin, adminStats, admin, mobileApp, billing, settings, webhooks, workspace, messaging, push, commerce, site]) mod(app);
  return server;
}

// First run: create plans, gateways, tutorials and the admin account (idempotent)
if (!q.get('SELECT 1 FROM users LIMIT 1')) seedBase();
migratePlans(); // first-release databases: swap in the website's pricing plans (only if nobody subscribed yet)
migrateBrand();
seedExamples(); upgradeExamples(); seedExampleFlows(); seedFlowGallery(); // fills the template gallery once; the admin edits it afterwards
seedSite(); // fills the website pages and blog when empty; never overwrites admin edits

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const server = buildServer();
  startWorkers();
  server.listen(port, () => console.log(`Code of X platform running on http://localhost:${port}`));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
}
