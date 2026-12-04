import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './util.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.apk': 'application/vnd.android.package-archive', '.svg': 'image/svg+xml', '.png': 'image/png', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.amr': 'audio/amr', '.3gp': 'video/3gpp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2',
};
const MAX_BODY = 14 * 1024 * 1024; // base64 uploads up to ~10MB files

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: blob: https:; media-src 'self' https:; style-src 'self' 'unsafe-inline'; " +
    "script-src 'self' https://checkout.razorpay.com https://sdk.cashfree.com https://connect.facebook.net; " +
    "frame-src https://www.youtube-nocookie.com https://www.youtube.com https://api.razorpay.com https://checkout.razorpay.com https://sdk.cashfree.com https://www.facebook.com https://web.facebook.com; " +
    "connect-src 'self' https://lumberjack.razorpay.com https://api.razorpay.com https://sdk.cashfree.com https://api.cashfree.com https://graph.facebook.com; object-src 'none'; base-uri 'self'",
};

export function createApp({ publicDir, uploadsDir, htmlTransform }) {
  const routes = [];
  const add = (method) => (pattern, ...handlers) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
    routes.push({ method, re, keys, handlers });
  };
  const app = { get: add('GET'), post: add('POST'), put: add('PUT'), patch: add('PATCH'), delete: add('DELETE') };

  function send(res, status, data, headers = {}) {
    if (res.headersSent) return;
    const isBuf = Buffer.isBuffer(data) || typeof data === 'string';
    const body = isBuf ? data : JSON.stringify(data);
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': isBuf ? 'text/plain; charset=utf-8' : 'application/json', ...headers });
    res.end(body);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { reject(new HttpError(413, 'Request too large')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  function serveFile(res, file, extraHeaders = {}) {
    const ext = path.extname(file).toLowerCase();
    const stat = fs.statSync(file);
    const headers = {
      ...SECURITY_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size,
      'Cache-Control': ['.html', '.js', '.css'].includes(ext) ? 'no-cache' : 'public, max-age=300', ...extraHeaders,
    };
    // audio and video players (iPhone above all) ask for the file in pieces
    if (/^(audio|video)\//.test(MIME[ext] || '')) {
      headers['Accept-Ranges'] = 'bytes';
      const r = /^bytes=(\d*)-(\d*)$/.exec(res.req.headers.range || '');
      if (r && (r[1] || r[2])) {
        const start = r[1] ? Number(r[1]) : Math.max(0, stat.size - Number(r[2])), end = r[1] && r[2] ? Math.min(Number(r[2]), stat.size - 1) : stat.size - 1;
        if (start > end || start >= stat.size) { res.writeHead(416, { ...SECURITY_HEADERS, 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
        res.writeHead(206, { ...headers, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${stat.size}` });
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
    }
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  }

  function safeJoin(root, rel) {
    const p = path.normalize(path.join(root, decodeURIComponent(rel)));
    return p.startsWith(root + path.sep) || p === root ? p : null;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname;
    try {
      if (pathname.startsWith('/api/') || pathname.startsWith('/webhooks/') || pathname === '/sitemap.xml' || pathname === '/robots.txt') {
        const route = routes.find((r) => r.method === req.method && r.re.test(pathname));
        if (!route) {
          if (routes.some((r) => r.re.test(pathname))) throw new HttpError(405, 'Method not allowed');
          throw new HttpError(404, 'Endpoint not found');
        }
        const m = pathname.match(route.re);
        const params = {}; route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
        let raw = '', body = {};
        if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && pathname !== '/api/admin/mobile-app/upload') { // the APK upload streams its own body
          raw = await readBody(req);
          if (raw) {
            try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid JSON body'); }
          }
        }
        const ctx = { req, res, url, query: Object.fromEntries(url.searchParams), params, body, raw, ip: process.env.TRUST_PROXY === '1' ? ((req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress) : req.socket.remoteAddress };
        let result;
        for (const h of route.handlers) {
          result = await h(ctx);
          if (ctx.sent) return;
        }
        if (ctx.rawResponse) return send(res, 200, ctx.rawResponse.body, { 'Content-Type': ctx.rawResponse.type, ...(ctx.rawResponse.headers || {}) });
        return send(res, 200, result === undefined ? { ok: true } : result);
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');

      if (pathname.startsWith('/uploads/')) {
        const file = safeJoin(uploadsDir, pathname.slice('/uploads/'.length));
        if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new HttpError(404, 'File not found');
        const ext = path.extname(file).toLowerCase();
        // Never render uploaded SVG/HTML inline from our origin
        const dangerous = ['.svg', '.html', '.htm', '.js'].includes(ext);
        if (ext === '.apk') return serveFile(res, file, { 'Content-Disposition': 'attachment; filename="chat-app.apk"', 'Cache-Control': 'public, max-age=31536000, immutable' });
        return serveFile(res, file, dangerous ? { 'Content-Disposition': 'attachment', 'Content-Type': 'application/octet-stream' } : { 'Cache-Control': 'public, max-age=31536000, immutable' }); // random file names: safe to cache for a year, so the CDN serves it fast when Meta downloads it
      }

      let file = safeJoin(publicDir, pathname === '/' ? 'index.html' : pathname.slice(1));
      if (file && fs.existsSync(file) && fs.statSync(file).isFile() && !(pathname === '/' || pathname === '/index.html')) return serveFile(res, file);
      if (path.extname(pathname) && pathname !== '/index.html') throw new HttpError(404, 'File not found');
      // HTML shell for the website and the app (SPA fallback), with per-page title/description injected for crawlers
      const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
      const page = htmlTransform ? htmlTransform(pathname, html) : html;
      // the inline import map (content-hashed module URLs) is allowed by its own hash, never by 'unsafe-inline'
      const map = page.match(/<script type="importmap">([\s\S]*?)<\/script>/);
      const csp = map ? SECURITY_HEADERS['Content-Security-Policy'].replace("script-src 'self'", `script-src 'self' 'sha256-${crypto.createHash('sha256').update(map[1]).digest('base64')}'`) : SECURITY_HEADERS['Content-Security-Policy'];
      return send(res, 200, Buffer.from(page), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Security-Policy': csp });
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error('[error]', req.method, pathname, err);
      if (pathname.startsWith('/api/') || pathname.startsWith('/webhooks/') || pathname === '/sitemap.xml' || pathname === '/robots.txt') {
        return send(res, status, { error: (status >= 500 && !(err instanceof HttpError && status === 502)) ? 'Something went wrong on our side. Please try again.' : err.message, details: err.details });
      }
      return send(res, status, status === 404 ? 'Not found' : err.message);
    }
  });

  return { app, server };
}
