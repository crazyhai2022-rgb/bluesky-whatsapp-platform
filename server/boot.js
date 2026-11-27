// Always-start entry point for hosting panels (Hostinger / cPanel Passenger / PM2 / Docker).
// If the app cannot start (old Node, unwritable data folder...) it still answers HTTP with a clear message instead of a bare 503.
import http from 'node:http';

const port = process.env.PORT || 3000;
const [major, minor] = process.versions.node.split('.').map(Number);
console.log(`[boot] node ${process.version} · NODE_ENV=${process.env.NODE_ENV || '(unset)'} · PORT=${process.env.PORT || '(unset, using 3000)'} · DATA_DIR=${process.env.DATA_DIR || '(default ./data)'}`);

function failSafe(publicMessage, detail) {
  console.error(`[boot] FAILED: ${publicMessage}${detail ? `\n${detail}` : ''}`);
  const body = `BlueSky Agency could not start.\n\n${publicMessage}\n${process.env.DEBUG_BOOT === '1' && detail ? `\nDetails (DEBUG_BOOT=1):\n${detail}\n` : '\nSee the application log for details (or set DEBUG_BOOT=1 to show them here).\n'}`;
  http.createServer((req, res) => { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(body); }).listen(port, () => console.error(`[boot] diagnostic page listening on ${port}`));
}

if (major < 22 || (major === 22 && minor < 13)) {
  failSafe(`Node ${process.version} is too old. This app needs Node 22.13 or newer (it uses Node's built-in SQLite). Choose Node 22 (latest) or 24 in the hosting panel and redeploy.`);
} else {
  try {
    const { buildServer } = await import('./index.js');
    const { startWorkers } = await import('./lib/engine.js');
    const server = buildServer();
    startWorkers();
    server.on('error', (e) => failSafe('The web server could not listen on its port.', String(e.stack || e)));
    server.listen(port, () => console.log(`[boot] BlueSky Agency platform listening on ${port}`));
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
  } catch (e) {
    failSafe('The app crashed while starting (often a data folder that does not exist or is not writable: check the DATA_DIR variable).', String(e.stack || e));
  }
}
