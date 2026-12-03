// The Android app customers download: the platform admin uploads the APK (or pastes a link), users get it from Settings → Mobile App.
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { q } from '../lib/db.js';
import { authed, adminOnly } from '../lib/auth.js';
import { now, rand, parseJson, badRequest, isHttpUrl, HttpError } from '../lib/util.js';
import { publicUrl, audit } from '../lib/core.js';
import { UPLOAD_DIR } from './account.js';

const MAX_APK = 150 * 1024 * 1024;
const read = () => parseJson(q.get(`SELECT value FROM settings WHERE key='mobile_app'`)?.value, {}) || {};
const save = (v) => q.run(`INSERT INTO settings(key,value) VALUES('mobile_app',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, JSON.stringify(v));
const view = () => ({ app: read(), chat_url: `${publicUrl()}/chat`, base_url: publicUrl() });
const removeFile = (url) => { if (url?.startsWith('/uploads/')) fs.rmSync(path.join(UPLOAD_DIR, path.basename(url)), { force: true }); };

export default function (app) {
  app.get('/api/mobile-app', authed, () => view());

  /** The APK is sent as the raw request body (too big for the JSON upload) and streamed to disk. */
  app.post('/api/admin/mobile-app/upload', adminOnly, async (ctx) => {
    const name = `app-${rand(8)}.apk`, file = path.join(UPLOAD_DIR, name), tmp = `${file}.part`;
    let size = 0, head = Buffer.alloc(0);
    const guard = new Transform({
      transform(chunk, _e, done) {
        size += chunk.length;
        if (head.length < 2) head = Buffer.concat([head, chunk.subarray(0, 2 - head.length)]);
        if (size > MAX_APK) return done(new HttpError(413, 'The APK is larger than 150 MB'));
        done(null, chunk);
      },
    });
    try {
      await pipeline(ctx.req, guard, fs.createWriteStream(tmp));
      if (head.toString('latin1') !== 'PK') throw badRequest('This file is not an Android APK');
      fs.renameSync(tmp, file);
    } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    const old = read();
    save({ ...old, url: `/uploads/${name}`, size, uploaded_at: now(), version: String(ctx.query.version || '').slice(0, 30) });
    removeFile(old.url);
    audit(ctx.user.id, null, 'mobile_app.upload', { size });
    return view();
  });

  app.put('/api/admin/mobile-app', adminOnly, (ctx) => {
    const b = ctx.body, link = String(b.link || '').trim();
    if (link && !isHttpUrl(link)) throw badRequest('The link must start with https://');
    save({ ...read(), link, version: String(b.version || '').trim().slice(0, 30), notes: String(b.notes || '').trim().slice(0, 600) });
    return view();
  });

  app.delete('/api/admin/mobile-app', adminOnly, (ctx) => {
    const { url, size, uploaded_at, ...rest } = read();
    removeFile(url); save(rest);
    audit(ctx.user.id, null, 'mobile_app.remove', {});
    return view();
  });
}
