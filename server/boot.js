// Always-start entry point for hosting panels (cPanel / Passenger, PM2, Docker).
import { buildServer } from './index.js';
import { startWorkers } from './lib/engine.js';

const port = process.env.PORT || 3000; // Passenger replaces this with its own socket automatically
const server = buildServer();
startWorkers();
server.listen(port, () => console.log(`BlueSky Agency platform listening on ${port}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
