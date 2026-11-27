// Startup file for cPanel "Setup Node.js App" (Passenger). The project is ES modules, so load it with a dynamic import.
import('./server/boot.js').catch((err) => { console.error(err); process.exit(1); });
