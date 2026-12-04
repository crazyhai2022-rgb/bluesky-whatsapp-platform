import crypto from 'node:crypto';
import { q } from '../lib/db.js';
import { getWa } from '../lib/core.js';
import { now, HttpError } from '../lib/util.js';
import * as wa from '../lib/wa.js';
import { handleInbound, applyStatus, applyChange } from '../lib/engine.js';

const log = (pid, kind, ok, summary) => q.run('INSERT INTO webhook_events(project_id,kind,ok,summary,created_at) VALUES(?,?,?,?,?)', pid, kind, ok ? 1 : 0, String(summary).slice(0, 300), now());

function extractText(m) {
  switch (m.type) {
    case 'text': return { text: m.text?.body || '', type: 'text' };
    case 'button': return { text: m.button?.text || m.button?.payload || '', type: 'text' };
    case 'interactive': return { text: m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || '', replyId: m.interactive?.button_reply?.id || m.interactive?.list_reply?.id || null, type: 'text' };
    case 'image': case 'video': case 'audio': case 'document': case 'sticker': {
      const x = m[m.type] || {};
      const label = { image: '📷 Photo', video: '🎥 Video', audio: x.voice ? '🎤 Voice message' : '🎵 Audio', document: `📄 ${x.filename || 'Document'}`, sticker: '💟 Sticker' }[m.type];
      return { text: x.caption || `[${m.type}]`, type: m.type === 'sticker' ? 'image' : m.type, preview: x.caption || label,
        media: x.id ? { id: String(x.id), kind: m.type, voice: !!x.voice, filename: String(x.filename || '').slice(0, 200) || undefined } : null };
    }
    case 'location': return { text: `[location] ${m.location?.latitude},${m.location?.longitude}`, type: 'text' };
    default: return { text: `[${m.type || 'unsupported'}]`, type: 'text' };
  }
}

export default function (app) {
  /* Meta calls this once when you click "Verify and save" in the developer dashboard */
  app.get('/webhooks/whatsapp/:pid', (ctx) => {
    const cfg = getWa(ctx.params.pid);
    const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = ctx.query;
    if (!cfg || mode !== 'subscribe' || !token || token !== cfg.verify_token) { log(ctx.params.pid, 'verify', false, 'Verify token mismatch'); throw new HttpError(403, 'Verification failed'); }
    q.run('UPDATE wa_config SET webhook_verified_at=? WHERE project_id=?', now(), cfg.project_id);
    log(cfg.project_id, 'verify', true, 'Webhook verified');
    ctx.rawResponse = { body: String(challenge), type: 'text/plain' };
  });

  app.post('/webhooks/whatsapp/:pid', async (ctx) => {
    const pid = Number(ctx.params.pid);
    const cfg = getWa(pid);
    if (!cfg) throw new HttpError(404, 'Unknown project');
    // Signature check is mandatory except for sandbox (MOCK) configs
    if (!wa.isMock(cfg)) {
      if (!wa.verifySignature(ctx.raw, ctx.req.headers['x-hub-signature-256'], cfg.app_secret)) { log(pid, 'message', false, cfg.app_secret ? 'Invalid signature: the App Secret saved here does not match the Meta app sending this webhook' : 'Rejected: no App Secret saved, so the signature cannot be checked. Save the App Secret in WhatsApp Configuration'); throw new HttpError(401, 'Invalid signature'); }
    }
    let n = 0;
    for (const entry of ctx.body.entry || []) {
      for (const ch of entry.changes || []) {
        const v = ch.value || {};
        const names = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
        for (const m of v.messages || []) {
          if (applyChange(pid, m)) { n++; continue; }
          const { text, type, replyId, media, preview } = extractText(m);
          await handleInbound({ projectId: pid, phone: m.from, name: names[m.from], text, type, replyId, waId: m.id, contextId: m.context?.id, media, preview });
          n++;
        }
        for (const s of v.statuses || []) {
          applyStatus(s.id, s.status, s.errors?.[0]?.title ? `${s.errors[0].title}${s.errors[0].error_data?.details ? ': ' + s.errors[0].error_data.details : ''}` : null);
          n++;
        }
      }
    }
    log(pid, 'message', true, `${n} event(s) processed`);
    return { ok: true };
  });

  void crypto;
}
