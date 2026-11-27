# Deploying on shared hosting (cPanel) or a server

## 0. Check this first: Node version
The app uses Node's built-in SQLite, so it needs **Node.js 22.13 or newer** (latest 22.x or 24 recommended; 22.5–22.12 need a flag and will NOT work). No database server and no `npm install` are needed.
Ask your host (copy-paste message below). If the panel only offers Node 18/20, shared hosting cannot run this; use a small VPS, Render, Railway or Fly.io with the included `Dockerfile` instead.

> **Message for hosting support:** "Please enable **Node.js 22 (or newer)** for my account via *Setup Node.js App* (CloudLinux/Passenger), allow a persistent writable folder for a SQLite file, and keep the app running (no idle shutdown). Also confirm outbound HTTPS to graph.facebook.com is allowed and that inbound HTTPS webhooks to my domain are not blocked by a firewall/ModSecurity."

## 1. cPanel steps
1. Upload this project to a folder **outside** `public_html`, e.g. `/home/USER/bluesky` (File Manager → upload the zip → Extract, or `git clone` over SSH).
2. cPanel → **Setup Node.js App** → *Create Application*:
   * Node.js version: **22+**
   * Application mode: **Production**
   * Application root: `bluesky`
   * Application URL: your domain (e.g. `blueskyagency.site`)
   * Application startup file: **`app.cjs`**
3. Add these **environment variables** in the same screen:

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `PUBLIC_URL` | `https://blueskyagency.site` (your real https domain, no trailing slash) |
| `SESSION_SECRET` | a long random string (40+ characters). **Never change it later**, or saved tokens become unreadable |
| `ADMIN_EMAIL` | your admin login email |
| `ADMIN_PASSWORD` | a strong password (if you skip it, a random one is printed once in the app log on first start) |
| `DATA_DIR` | `/home/USER/bluesky-data` (a folder **outside** the app folder and outside `public_html`; create it and make sure it is writable) |
| `TRUST_PROXY` | `1` |
| `META_APP_SECRET` | only when Meta Tech Partner is approved |

4. Click **Restart**. Open `https://yourdomain/` (the public website), then sign in at `https://yourdomain/app#/login` with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
5. **Admin panel:** avatar menu (top right) → *Admin panel*, or go to `/app#/admin/general`. Set brand name, logo, plans, payment gateways, tutorial videos and **Admin → Website** (all public pages, menu, footer, blog).
6. Turn on **HTTPS** (AutoSSL / Let's Encrypt) before entering any real tokens.

## 2. Connect WhatsApp (webhook)
In Meta → WhatsApp → Configuration → Webhook use:
* Callback URL: `https://yourdomain/webhooks/whatsapp/<projectId>` (shown on Settings → WhatsApp Configuration, with the Verify Token)
* Subscribe to `messages`.
Payment webhooks (if you go live): `https://yourdomain/webhooks/payments/razorpay|cashfree|stripe`.

## 3. Updating and backups
* Update: upload the new files (never overwrite `DATA_DIR`) → *Restart* in Setup Node.js App.
* Backup: copy `DATA_DIR` (contains `app.db`, `secret.key`, `uploads/`) daily. Keep `SESSION_SECRET` safe with it.
* Logs: cPanel → Node.js App → *stderr.log* (or the app's `log` folder).

## 4. Docker / VPS alternative
```bash
docker build -t bluesky .
docker run -d --name bluesky -p 3000:3000 -v bluesky-data:/data \
  -e PUBLIC_URL=https://yourdomain -e SESSION_SECRET=change-me-long-random \
  -e ADMIN_EMAIL=you@example.com -e ADMIN_PASSWORD='StrongPassword!1' -e TRUST_PROXY=1 bluesky
```
Put nginx/Caddy in front for HTTPS.

## 5. Before announcing
* Change/verify: admin password, `SESSION_SECRET`, `PUBLIC_URL`.
* Admin → Payment Gateways: keep **Test** mode until one small real payment works end to end.
* Replace the placeholder tutorial videos.
* Do one real WhatsApp send with Meta's `hello_world` template (Settings → WhatsApp Configuration → *Send test message*).

## 6. Troubleshooting a 503 / blank page
* Open the app's **runtime logs** in the hosting panel. The first line starts with `[boot]` and shows the Node version, `PORT` and `DATA_DIR`.
* **"Node … is too old"**: pick Node 22 (latest) or 24 and redeploy.
* **"crashed while starting"**: `DATA_DIR` must be a real, writable folder outside the app folder (create it in File Manager first).
* **503 with no `[boot]` line at all**: the start command is wrong. It must be `node server/boot.js` (cPanel: startup file `app.cjs`).
* **Wrong port**: do not set `PORT` yourself; the host provides it.
* Set `DEBUG_BOOT=1` temporarily to show the real error on the web page, then remove it.

## 7. Using your own domain for the website
The public website lives at `/` of the app, so point your domain (e.g. `blueskyagency.site`) at this app and set `PUBLIC_URL` to it. If that domain currently hosts another site (for example a PHP/HTML copy), switch the domain over only after you have checked the new site; you can first use a subdomain such as `app.blueskyagency.site`.
