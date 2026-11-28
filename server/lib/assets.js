// Content-hash versions for the front-end files. Hosting CDNs cache .js/.css for days, so every module URL
// gets ?v=<hash of its content>: a changed file is fetched fresh, an unchanged one stays cached.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
let cache = null;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'brand') walk(p, out); }
    else if (/\.(js|css)$/.test(e.name)) out.push(p);
  }
  return out;
}

export function assetVersions() {
  if (cache && process.env.NODE_ENV === 'production') return cache;
  const files = walk(PUBLIC).sort(), imports = {}, all = crypto.createHash('md5');
  for (const f of files) {
    const h = crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex').slice(0, 10);
    const url = '/' + path.relative(PUBLIC, f).split(path.sep).join('/');
    all.update(url + h);
    if (url.startsWith('/js/') && url !== '/js/entry.js') imports[url] = `${url}?v=${h}`;
  }
  cache = { v: all.digest('hex').slice(0, 10), importMap: JSON.stringify({ imports }) };
  return cache;
}
