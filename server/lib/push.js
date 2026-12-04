// Web Push: a new customer message reaches the phone even when the chat app is closed.
// Standard protocol (RFC 8291 encryption + RFC 8292 VAPID) with node:crypto only.
import crypto from 'node:crypto';
import { q } from './db.js';
import { encrypt, decrypt } from './crypto.js';
import { memberPerms, publicUrl } from './core.js';

const b64 = (b) => Buffer.from(b).toString('base64url');
const unb64 = (s) => Buffer.from(String(s || ''), 'base64url');

// only the browsers' own push services: the server must never be told to call an arbitrary address
const HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
export function validEndpoint(u) {
  try { const x = new URL(u); return x.protocol === 'https:' && !x.port && String(u).length <= 1000 && HOSTS.some((r) => r.test(x.hostname)); } catch { return false; }
}
export const validKeys = (k) => unb64(k?.p256dh).length === 65 && unb64(k?.p256dh)[0] === 4 && unb64(k?.auth).length === 16;

/** The server's own key pair, made once and kept encrypted in the database. */
export function vapidKeys() {
  const row = q.get("SELECT value FROM platform_secrets WHERE key='vapid'");
  const saved = row && decrypt(row.value);
  if (saved) return JSON.parse(saved);
  const e = crypto.createECDH('prime256v1'); e.generateKeys();
  const keys = { publicKey: b64(e.getPublicKey()), privateKey: b64(e.getPrivateKey()) };
  q.run("INSERT INTO platform_secrets(key,value) VALUES('vapid',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", encrypt(JSON.stringify(keys)));
  return keys;
}

export function vapidHeader(endpoint, keys = vapidKeys()) {
  const pub = unb64(keys.publicKey);
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: keys.privateKey, x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } });
  const site = publicUrl();
  const body = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: site.startsWith('https://') ? site : 'mailto:admin@example.com' }))}`;
  const sig = crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${body}.${b64(sig)}, k=${keys.publicKey}`;
}

/** aes128gcm body that only the subscribed browser can read. `fixed` is for the RFC test vector. */
export function encryptPayload(keys, text, fixed = {}) {
  const ua = unb64(keys.p256dh), auth = unb64(keys.auth);
  const e = crypto.createECDH('prime256v1');
  if (fixed.privateKey) e.setPrivateKey(unb64(fixed.privateKey)); else e.generateKeys();
  const as = e.getPublicKey(), salt = fixed.salt ? unb64(fixed.salt) : crypto.randomBytes(16);
  const hkdf = (s, ikm, info, len) => Buffer.from(crypto.hkdfSync('sha256', ikm, s, info, len));
  const ikm = hkdf(auth, e.computeSecret(ua), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32);
  const c = crypto.createCipheriv('aes-128-gcm', hkdf(salt, ikm, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, ikm, 'Content-Encoding: nonce\0', 12));
  const sealed = Buffer.concat([c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, sealed]);
}

export async function sendPush(sub, data) {
  const res = await fetch(sub.endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: vapidHeader(sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
    body: encryptPayload(sub, JSON.stringify(data)),
  });
  if (res.status === 404 || res.status === 410) q.run('DELETE FROM push_subs WHERE endpoint=?', sub.endpoint); // the browser dropped it
  else if (!res.ok) console.error('[push]', res.status, new URL(sub.endpoint).hostname);
  return res.status;
}

/** Tell every signed-in device of the project's team about a new customer message. */
export async function pushNewMessage(projectId, contact, text) {
  const subs = q.all(`SELECT s.endpoint,s.p256dh,s.auth,m.role,m.permissions,p.name AS project FROM push_subs s
    JOIN users u ON u.id=s.user_id AND u.status='active' JOIN project_members m ON m.user_id=u.id AND m.project_id=? JOIN projects p ON p.id=m.project_id AND p.status='active'
    WHERE s.expires_at>?`, projectId, Math.floor(Date.now() / 1000)).filter((s) => memberPerms(s).includes('inbox.view'));
  await Promise.allSettled(subs.map((s) => sendPush(s, {
    title: contact.name || contact.phone, body: `${String(text || 'New message').slice(0, 160)}`, project: s.project, projectId, contactId: contact.id,
  })));
  return subs.length;
}
