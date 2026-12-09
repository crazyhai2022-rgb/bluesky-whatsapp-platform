import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

// isolated data dir + fast simulation, set BEFORE the app modules load
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsa-test-'));
process.env.DATA_DIR = dir;
process.env.SIM_FAST = '1';
process.env.WAIT_SCALE = '0';
process.env.PUBLIC_URL = 'http://localhost:0';

let server, base, processQueue;
const tok = {};

async function api(method, url, { token, project, body, raw, headers = {} } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(project ? { 'X-Project-Id': String(project) } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}
const login = async (email, password) => (await api('POST', '/api/auth/login', { body: { email, password } })).body.token;

before(async () => {
  const mod = await import('../server/index.js');
  ({ processQueue } = await import('../server/lib/engine.js'));
  server = mod.buildServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  tok.demo = await login('demo@codeofx.com', 'Demo@12345');
  tok.agent = await login('agent@codeofx.com', 'Agent@12345');
  tok.viewer = await login('viewer@codeofx.com', 'Viewer@12345');
  tok.admin = await login('admin@codeofx.com', 'ChangeMe@123');
});
after(() => { server?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

let demoPid, emptyPid;

test('auth: wrong password rejected, valid login works, protected routes need a token', async () => {
  assert.equal((await api('POST', '/api/auth/login', { body: { email: 'demo@codeofx.com', password: 'nope' } })).status, 401);
  assert.equal((await api('GET', '/api/projects')).status, 401);
  const r = await api('GET', '/api/projects', { token: tok.demo });
  assert.equal(r.status, 200);
  demoPid = r.body.projects.find((p) => p.name === 'Demo Store').id;
  emptyPid = r.body.projects.find((p) => p.name.startsWith('New Project')).id;
  assert.ok(demoPid && emptyPid);
});

test('registration validates input and creates a usable account + project', async () => {
  assert.equal((await api('POST', '/api/auth/register', { body: { name: 'A', email: 'bad', password: 'longenough1' } })).status, 400);
  assert.equal((await api('POST', '/api/auth/register', { body: { name: 'A', email: 'new@example.com', password: 'short' } })).status, 400);
  const r = await api('POST', '/api/auth/register', { body: { name: 'New User', email: 'new@example.com', password: 'longenough1' } });
  assert.equal(r.status, 200);
  const p = await api('POST', '/api/projects', { token: r.body.token, body: { name: 'My First Project' } });
  assert.equal(p.status, 200);
  const dash = await api('GET', '/api/dashboard', { token: r.body.token, project: p.body.project.id });
  assert.equal(dash.body.cards.contacts, 0);
  assert.equal(dash.body.plan.trial, null, 'no trial banner unless plan has trial days');
  assert.equal(dash.body.setup.done, 0);
  // duplicate email
  assert.equal((await api('POST', '/api/auth/register', { body: { name: 'A', email: 'new@example.com', password: 'longenough1' } })).status, 409);
});

test('dashboard returns all spec sections with seeded data', async () => {
  const d = (await api('GET', '/api/dashboard', { token: tok.demo, project: demoPid })).body;
  for (const k of ['contacts', 'groups', 'campaigns', 'templates', 'bot_replies', 'team_members']) assert.ok(k in d.cards, k);
  assert.equal(d.cards.contacts, 30);
  assert.equal(d.cards.team_members, 3);
  assert.equal(d.activity.length, 30);
  assert.ok(d.activity.some((a) => a.incoming > 0) && d.activity.some((a) => a.outgoing > 0));
  assert.ok(d.recent_contacts.length > 0);
  assert.ok('queued' in d.queue && 'processed' in d.queue);
  assert.ok(d.direction.in > 0 && d.direction.out > 0);
  assert.ok(d.campaign_status.completed >= 2);
});

test('project isolation: users cannot read other projects', async () => {
  const r = await api('POST', '/api/auth/register', { body: { name: 'Eve', email: 'eve@example.com', password: 'longenough1' } });
  assert.equal((await api('GET', '/api/contacts', { token: r.body.token, project: demoPid })).status, 403);
});

test('WhatsApp config: validation, save, secrets are masked, verify connection, onboarding progress', async () => {
  const P = { token: tok.demo, project: emptyPid };
  assert.equal((await api('PUT', '/api/settings/whatsapp', { ...P, body: { phone_number_id: 'abc' } })).status, 400);
  const save = await api('PUT', '/api/settings/whatsapp', { ...P, body: { app_id: '111111111', app_secret: 'secret123', access_token: 'MOCK_token_abcdef', business_account_id: '222222222', phone_number_id: '333333333' } });
  assert.equal(save.status, 200);
  assert.equal(save.body.whatsapp.status, 'saved');
  assert.match(save.body.whatsapp.access_token, /^••••/);
  assert.ok(!JSON.stringify(save.body).includes('MOCK_token_abcdef'), 'token must never be returned');
  // stored encrypted
  const { q } = await import('../server/lib/db.js');
  assert.match(q.get('SELECT access_token FROM wa_config WHERE project_id=?', emptyPid).access_token, /^enc:/);
  // saving the masked value again must not overwrite the real secret
  await api('PUT', '/api/settings/whatsapp', { ...P, body: { ...save.body.whatsapp } });
  const t = await api('POST', '/api/settings/whatsapp/test', P);
  assert.equal(t.body.ok, true);
  assert.equal(t.body.whatsapp.status, 'connected');
  assert.ok(t.body.checks.some((c) => c.name.includes('Webhook') && !c.ok), 'webhook check reports not verified yet');
  const dash = (await api('GET', '/api/dashboard', P)).body;
  const by = (k) => dash.setup.steps.find((x) => x.key === k);
  assert.equal(by('credentials').done, true, 'credentials are saved');
  assert.equal(by('webhook').done, false, 'webhook not verified yet');
  assert.equal(by('whatsapp').done, true, 'connection verified');
  assert.equal(dash.setup.steps[dash.setup.current].key, 'webhook');
  assert.equal(dash.setup.total, 4, 'three WhatsApp steps and the payment step'); assert.equal(dash.setup.steps.at(-1).key, 'plan'); assert.equal(dash.setup.free, true);
});

test('webhook: GET verification handshake and signed POST (real, non-mock config)', async () => {
  const { q } = await import('../server/lib/db.js');
  const { encrypt } = await import('../server/lib/crypto.js');
  const P = { token: tok.demo, project: emptyPid };
  // switch this project to a "real" (non-MOCK) token so signature checking is enforced
  q.run('UPDATE wa_config SET access_token=?, app_secret=?, verify_token=? WHERE project_id=?', encrypt('EAAreal'), encrypt('appsecret'), 'verify_me_123', emptyPid);
  assert.equal((await api('GET', `/webhooks/whatsapp/${emptyPid}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`)).status, 403);
  const ok = await api('GET', `/webhooks/whatsapp/${emptyPid}?hub.mode=subscribe&hub.verify_token=verify_me_123&hub.challenge=987654`);
  assert.equal(ok.status, 200);
  assert.equal(ok.body, 987654);
  assert.ok(q.get('SELECT webhook_verified_at FROM wa_config WHERE project_id=?', emptyPid).webhook_verified_at);
  const payload = JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: '919811122233', profile: { name: 'Webhook Tester' } }], messages: [{ from: '919811122233', id: 'wamid.TEST1', type: 'text', text: { body: 'hello from meta' } }] } }] }] });
  assert.equal((await api('POST', `/webhooks/whatsapp/${emptyPid}`, { raw: payload, headers: { 'x-hub-signature-256': 'sha256=bad' } })).status, 401);
  const sig = 'sha256=' + crypto.createHmac('sha256', 'appsecret').update(payload).digest('hex');
  assert.equal((await api('POST', `/webhooks/whatsapp/${emptyPid}`, { raw: payload, headers: { 'x-hub-signature-256': sig } })).status, 200);
  assert.equal((await api('POST', `/webhooks/whatsapp/${emptyPid}`, { raw: payload, headers: { 'x-hub-signature-256': sig } })).status, 200); // Meta retry: must not duplicate
  const msgs = q.all(`SELECT * FROM messages WHERE project_id=? AND direction='in'`, emptyPid);
  assert.equal(msgs.length, 1);
  assert.equal(q.get('SELECT name FROM contacts WHERE project_id=? AND phone=?', emptyPid, '919811122233').name, 'Webhook Tester');
  // status webhook
  q.run(`UPDATE messages SET wa_message_id='wamid.OUT1' WHERE id=(SELECT id FROM messages WHERE project_id=? LIMIT 1)`, emptyPid);
  const st = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.OUT1', status: 'read' }] } }] }] });
  const sig2 = 'sha256=' + crypto.createHmac('sha256', 'appsecret').update(st).digest('hex');
  await api('POST', `/webhooks/whatsapp/${emptyPid}`, { raw: st, headers: { 'x-hub-signature-256': sig2 } });
  assert.equal(q.get(`SELECT status FROM messages WHERE wa_message_id='wamid.OUT1'`).status, 'read');
  void P;
});

test('templates: validation, create, sync approves (reject-named ones are rejected), plan limit', async () => {
  const P = { token: tok.demo, project: demoPid };
  assert.equal((await api('POST', '/api/templates', { ...P, body: { name: 'Bad Name', body: 'hi' } })).status, 400);
  assert.equal((await api('POST', '/api/templates', { ...P, body: { name: 'skip_var', body: 'Hi {{1}} and {{3}} thanks' } })).status, 400);
  assert.equal((await api('POST', '/api/templates', { ...P, body: { name: 'edge_var', body: '{{1}} starts with a variable' } })).status, 400);
  assert.equal((await api('POST', '/api/templates', { ...P, body: { name: 'img_no_media', header_type: 'IMAGE', body: 'Hello there friend' } })).status, 400);
  const a = await api('POST', '/api/templates', { ...P, body: { name: 'test_promo', category: 'MARKETING', body: 'Hello {{1}}, big sale this weekend only.', sample_values: ['Asha'] } });
  assert.equal(a.status, 200); assert.equal(a.body.status, 'PENDING');
  const b = await api('POST', '/api/templates', { ...P, body: { name: 'test_reject_me', body: 'Hello there, this will be rejected in sandbox.' } });
  assert.equal(b.status, 200);
  assert.equal((await api('POST', '/api/templates', { ...P, body: { name: 'test_promo', body: 'dupe body text here' } })).status, 409);
  const s = await api('POST', '/api/templates/sync', P);
  assert.equal(s.status, 200);
  const list = (await api('GET', '/api/templates', P)).body.templates;
  assert.equal(list.find((t) => t.name === 'test_promo').status, 'APPROVED');
  assert.equal(list.find((t) => t.name === 'test_reject_me').status, 'REJECTED');
  assert.ok(list.find((t) => t.name === 'test_reject_me').rejection_reason);
});

test('campaign pacing: sends one batch, waits, and a chat reply is not held up; turning pacing off releases the rest', async () => {
  const P = { token: tok.demo, project: demoPid };
  const tpl = (await api('GET', '/api/templates', P)).body.templates.find((t) => t.name === 'welcome_message');
  assert.equal((await api('PUT', '/api/settings/pacing', { ...P, body: { mode: 'custom', batch: 10, delay: 600, off_tier: 'NEVER' } })).status, 200);
  assert.equal((await api('PUT', '/api/settings/pacing', { ...P, body: { mode: 'custom', batch: 0, delay: 600 } })).status, 400);
  const c = await api('POST', '/api/campaigns', { ...P, body: { name: 'Paced', template_id: tpl.id, variables: ['name'], audience: { type: 'group', group_ids: [] }, send_now: true } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  await processQueue(100);
  const d1 = (await api('GET', `/api/campaigns/${c.body.id}`, P)).body.campaign;
  assert.equal(d1.status, 'running');
  assert.equal(d1.stats.sent, 10);
  assert.equal(d1.stats.queued, c.body.audience_size - 10);
  assert.equal(d1.pacing.waiting, 'batch');
  await processQueue(100); // still inside the pause: nothing more goes out
  assert.equal((await api('GET', `/api/campaigns/${c.body.id}`, P)).body.campaign.stats.sent, 10);
  assert.equal((await api('PUT', '/api/settings/pacing', { ...P, body: { mode: 'off', off_tier: 'TIER_10K' } })).status, 200);
  await processQueue(100);
  const d2 = (await api('GET', `/api/campaigns/${c.body.id}`, P)).body.campaign;
  assert.equal(d2.status, 'completed');
  assert.equal(d2.stats.sent, c.body.audience_size);
  assert.equal((await api('PUT', '/api/settings/pacing', { ...P, body: { mode: 'auto', off_tier: 'TIER_10K' } })).status, 200);
});

test('campaign: send now → messages queued → processed → statuses progress; logs show it; unapproved template blocked', async () => {
  const P = { token: tok.demo, project: demoPid };
  const tpls = (await api('GET', '/api/templates', P)).body.templates;
  const draft = tpls.find((t) => t.status === 'DRAFT');
  assert.equal((await api('POST', '/api/campaigns', { ...P, body: { name: 'x', template_id: draft.id, variables: ['name'] } })).status, 400);
  const tpl = tpls.find((t) => t.name === 'welcome_message');
  assert.equal((await api('POST', '/api/campaigns', { ...P, body: { name: 'no vars', template_id: tpl.id, variables: [] } })).status, 400);
  const c = await api('POST', '/api/campaigns', { ...P, body: { name: 'Test blast', template_id: tpl.id, variables: ['name'], audience: { type: 'group', group_ids: [] }, send_now: true } });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.audience_size, 29, 'unsubscribed contact excluded');
  await processQueue(100);
  await new Promise((r) => setTimeout(r, 400)); // sim delivery timers (SIM_FAST)
  const det = (await api('GET', `/api/campaigns/${c.body.id}`, P)).body;
  assert.equal(det.campaign.status, 'completed');
  assert.equal(det.campaign.stats.sent, 29);
  assert.ok(det.campaign.stats.delivered > 0);
  assert.ok(Array.isArray(det.errors));
  const lst = (await api('GET', '/api/campaigns', P)).body;
  assert.ok(lst.totals.sent >= 29 && lst.totals.campaigns >= 1 && lst.totals.delivered >= det.campaign.stats.delivered);
  const logs = (await api('GET', `/api/logs?campaign_id=${c.body.id}`, P)).body;
  assert.equal(logs.total, 29);
  assert.match(logs.logs[0].body, /Hi .+, welcome to Demo Store/);
  // cancel a scheduled campaign
  const future = new Date(Date.now() + 3600e3).toISOString();
  const sch = await api('POST', '/api/campaigns', { ...P, body: { name: 'Later', template_id: tpl.id, variables: ['name'], schedule_at: future } });
  assert.equal(sch.body.status, 'scheduled');
  assert.equal((await api('POST', `/api/campaigns/${sch.body.id}/cancel`, P)).status, 200);
  assert.equal((await api('POST', '/api/campaigns', { ...P, body: { name: 'Past', template_id: tpl.id, variables: ['name'], schedule_at: new Date(Date.now() - 1000).toISOString() } })).status, 400);
});

test('inbox + automation: keyword flow, chatbot rule, agent reply, 24h window rule, handoff', async () => {
  const P = { token: tok.demo, project: demoPid };
  const phone = '919700000001';
  // first message from a brand new customer asks for price → flow "Pricing enquiry" (keyword) takes priority over welcome
  assert.equal((await api('POST', '/api/inbox/simulate', { ...P, body: { phone, name: 'Sim Customer', text: 'What is the PRICE?' } })).status, 200);
  await processQueue(100);
  let convs = (await api('GET', '/api/inbox/conversations?search=9700000001', P)).body.conversations;
  assert.equal(convs.length, 1);
  const cid = convs[0].id;
  let conv = (await api('GET', `/api/inbox/conversations/${cid}`, P)).body;
  const outs = conv.messages.filter((m) => m.direction === 'out');
  assert.equal(outs.length, 2, 'flow sent two texts (the wait step sends nothing)');
  assert.ok(outs.every((m) => m.source === 'flow'));
  assert.match(outs[0].body, /Hi Sim!/);
  assert.ok(conv.contact.tags.includes('Price Enquiry'), 'flow tagged the contact');
  // rule
  await api('POST', '/api/inbox/simulate', { ...P, body: { phone, text: 'hello' } });
  await processQueue(100);
  conv = (await api('GET', `/api/inbox/conversations/${cid}`, P)).body;
  assert.ok(conv.messages.some((m) => m.source === 'bot' && /How can we help/.test(m.body)));
  // agent reply works within window
  const rep = await api('POST', `/api/inbox/conversations/${cid}/messages`, { ...P, body: { text: 'Hello from the team' } });
  assert.equal(rep.status, 200);
  assert.ok(['sent', 'delivered', 'read'].includes(rep.body.message.status));
  // empty reply
  assert.equal((await api('POST', `/api/inbox/conversations/${cid}/messages`, { ...P, body: { text: '   ' } })).status, 400);
  // close the 24h window → free text refused, template allowed
  const { q } = await import('../server/lib/db.js');
  q.run('UPDATE contacts SET last_inbound_at=? WHERE id=?', new Date(Date.now() - 30 * 3600e3).toISOString(), cid);
  const closed = await api('POST', `/api/inbox/conversations/${cid}/messages`, { ...P, body: { text: 'too late' } });
  assert.equal(closed.status, 422); assert.equal(closed.body.details.code, 'WINDOW_CLOSED');
  const tpl = (await api('GET', '/api/templates?status=APPROVED', P)).body.templates.find((t) => t.name === 'welcome_message');
  assert.equal((await api('POST', `/api/inbox/conversations/${cid}/messages`, { ...P, body: { template_id: tpl.id, vars: ['Sim'] } })).status, 200);
  // opt-out
  await api('POST', '/api/inbox/simulate', { ...P, body: { phone, text: 'STOP' } });
  assert.equal(q.get('SELECT subscribed FROM contacts WHERE id=?', cid).subscribed, 0);
  // viewer cannot reply
  assert.equal((await api('POST', `/api/inbox/conversations/${cid}/messages`, { token: tok.viewer, project: demoPid, body: { text: 'hi' } })).status, 403);
  void convs;
});

test('flow dry-run shows steps; invalid flows are rejected', async () => {
  const P = { token: tok.demo, project: demoPid };
  const flows = (await api('GET', '/api/flows', P)).body.flows;
  const pricing = flows.find((f) => f.name === 'Pricing enquiry');
  const t = await api('POST', `/api/flows/${pricing.id}/test`, { ...P, body: {} });
  assert.equal(t.body.log.length, 4);
  assert.match(t.body.log[0], /Hi Test!/);
  assert.equal((await api('POST', '/api/flows', { ...P, body: { name: 'x', trigger_type: 'keyword', trigger_value: '', steps: [{ type: 'send_text', text: 'a' }] } })).status, 400);
  assert.equal((await api('POST', '/api/flows', { ...P, body: { name: 'x', trigger_type: 'any_message', steps: [] } })).status, 400);
});

test('contacts: add, duplicate, validation, import with limits/duplicates, export, bulk, groups', async () => {
  const P = { token: tok.demo, project: demoPid };
  assert.equal((await api('POST', '/api/contacts', { ...P, body: { name: 'Bad', phone: '12' } })).status, 400);
  const a = await api('POST', '/api/contacts', { ...P, body: { name: 'Zed', phone: '+91 98765 43210', tags: 'VIP, Lead' } });
  assert.equal(a.status, 200);
  assert.equal((await api('POST', '/api/contacts', { ...P, body: { name: 'Zed2', phone: '919876543210' } })).status, 409);
  const imp = await api('POST', '/api/contacts/import', { ...P, body: { rows: [{ name: 'I1', phone: '9811100001' }, { name: 'I2', mobile: '9811100002' }, { name: 'dupe', phone: '9876543210' }, { name: 'bad', phone: 'abc' }] } });
  assert.deepEqual([imp.body.added, imp.body.skipped], [2, 2]);
  assert.ok(imp.body.errors.some((e) => e.includes('Row 5')));
  const list = (await api('GET', '/api/contacts?search=I1', P)).body;
  assert.equal(list.total, 1);
  assert.equal((await api('GET', '/api/contacts?tag=VIP', P)).body.contacts.some((c) => c.name === 'Zed'), true);
  const exp = (await api('GET', '/api/contacts/export', P)).body;
  assert.match(exp.csv, /^name,phone,email/);
  const g = await api('POST', '/api/groups', { ...P, body: { name: 'Test Group' } });
  await api('POST', '/api/contacts/bulk', { ...P, body: { action: 'group', ids: [a.body.id], value: g.body.id } });
  assert.equal((await api('GET', '/api/groups', P)).body.groups.find((x) => x.id === g.body.id).members, 1);
  assert.equal((await api('POST', '/api/contacts/bulk', { ...P, body: { action: 'delete', ids: [a.body.id] } })).body.affected, 1);
  assert.equal((await api('POST', '/api/contacts', { token: tok.viewer, project: demoPid, body: { name: 'V', phone: '9811100077' } })).status, 403);
});

test('team: owner invites agent, roles & permission overrides enforced, owner protected', async () => {
  const P = { token: tok.demo, project: demoPid };
  assert.equal((await api('GET', '/api/team', { token: tok.agent, project: demoPid })).status, 403);
  const inv = await api('POST', '/api/team', { ...P, body: { name: 'Temp Agent', email: 'temp@example.com', role: 'agent' } });
  assert.equal(inv.status, 200); assert.ok(inv.body.temp_password);
  const tt = await login('temp@example.com', inv.body.temp_password);
  assert.equal((await api('GET', '/api/contacts', { token: tt, project: demoPid })).status, 200);
  assert.equal((await api('POST', '/api/flows', { token: tt, project: demoPid, body: { name: 'n', trigger_type: 'any_message', steps: [{ type: 'send_text', text: 'x' }] } })).status, 403);
  // override: give flows.manage
  await api('PUT', `/api/team/${inv.body.user_id}`, { ...P, body: { permissions: ['dashboard.view', 'flows.manage'] } });
  assert.equal((await api('GET', '/api/contacts', { token: tt, project: demoPid })).status, 403, 'contacts.view removed by override');
  assert.equal((await api('POST', '/api/flows', { token: tt, project: demoPid, body: { name: 'n', trigger_type: 'any_message', steps: [{ type: 'send_text', text: 'x' }] } })).status, 200);
  const owner = (await api('GET', '/api/team', P)).body.members.find((m) => m.role === 'owner');
  assert.equal((await api('DELETE', `/api/team/${owner.id}`, P)).status, 400);
  assert.equal((await api('DELETE', `/api/team/${inv.body.user_id}`, P)).status, 200);
});

test('plan limits are enforced with a clear upgrade message', async () => {
  const P = { token: tok.demo, project: demoPid };
  const plans = (await api('GET', '/api/admin/plans', { token: tok.admin })).body.plans;
  const starter = plans.find((p) => p.name === 'Professional'); // demo project is on Professional
  await api('PUT', `/api/admin/plans/${starter.id}`, { token: tok.admin, body: { ...starter, limits: { ...starter.limits, contacts: (await api('GET', '/api/contacts?limit=5', P)).body.total } } });
  const r = await api('POST', '/api/contacts', { ...P, body: { name: 'Over', phone: '9811100099' } });
  assert.equal(r.status, 402);
  assert.match(r.body.error, /Upgrade/);
  await api('PUT', `/api/admin/plans/${starter.id}`, { token: tok.admin, body: { ...starter } });
});

test('billing: GST math, test-mode checkout activates plan and issues invoice; free plan; no trial unless configured', async () => {
  const P = { token: tok.demo, project: emptyPid };
  const ov = (await api('GET', '/api/billing/overview', P)).body;
  assert.equal(ov.current.hasSubscription, false);
  const growth = ov.plans.find((p) => p.name === 'Professional');
  assert.equal(growth.pricing.monthly.total, 1178.82, '999 + 18% GST');
  assert.equal(growth.pricing.monthly.tax, 179.82);
  assert.equal((await api('POST', '/api/billing/activate-free', { ...P, body: { plan_id: growth.id, trial: true } })).status, 400, 'no trial on a plan with trial_days=0');
  assert.equal((await api('POST', '/api/billing/checkout', { ...P, body: { plan_id: growth.id, cycle: 'monthly', gateway: 'cashfree' } })).status, 400, 'disabled gateway');
  const co = await api('POST', '/api/billing/checkout', { ...P, body: { plan_id: growth.id, cycle: 'monthly', gateway: 'razorpay' } });
  assert.equal(co.body.mode, 'test');
  assert.equal((await api('POST', '/api/billing/confirm', { ...P, body: { payment_id: co.body.payment_id, outcome: 'failure' } })).body.status, 'failed');
  const co2 = await api('POST', '/api/billing/checkout', { ...P, body: { plan_id: growth.id, cycle: 'yearly', gateway: 'razorpay' } });
  const ok = await api('POST', '/api/billing/confirm', { ...P, body: { payment_id: co2.body.payment_id } });
  assert.equal(ok.body.status, 'paid'); assert.match(ok.body.invoice, /^COX-\d{4}-\d{5}$/);
  const after = (await api('GET', '/api/billing/overview', P)).body;
  assert.equal(after.current.plan.name, 'Professional'); assert.equal(after.current.hasSubscription, true);
  { const su = (await api('GET', '/api/dashboard', P)).body.setup; assert.equal(su.steps.find((x) => x.key === 'plan').done, true); assert.equal(su.free, false); }
  const inv = (await api('GET', '/api/billing/invoices', P)).body.invoices;
  assert.equal(inv.length, 1);
  assert.equal((await api('GET', `/api/billing/invoices/${inv[0].id}`, P)).body.invoice.plan_name, 'Professional');
  // agents cannot buy plans
  assert.equal((await api('POST', '/api/billing/checkout', { token: tok.agent, project: demoPid, body: { plan_id: growth.id, cycle: 'monthly', gateway: 'razorpay' } })).status, 403);
  // trials only when the admin sets trial_days on a plan
  const pro = (await api('GET', '/api/admin/plans', { token: tok.admin })).body.plans.find((p) => p.name === 'Standard');
  await api('PUT', `/api/admin/plans/${pro.id}`, { token: tok.admin, body: { ...pro, trial_days: 7 } });
  const t = await api('POST', '/api/billing/activate-free', { token: tok.demo, project: demoPid, body: { plan_id: pro.id, trial: true } });
  assert.equal(t.status, 200);
  assert.equal((await api('GET', '/api/dashboard', { token: tok.demo, project: demoPid })).body.plan.trial.ends_at.length > 10, true);
});

test('admin: protected, branding saved & public, users, plans, gateways masked, tutorials CRUD + reorder', async () => {
  assert.equal((await api('GET', '/api/admin/settings', { token: tok.demo })).status, 403);
  const bad = await api('PUT', '/api/admin/settings', { token: tok.admin, body: { accent_color: 'blue' } });
  assert.equal(bad.status, 400);
  const s = await api('PUT', '/api/admin/settings', { token: tok.admin, body: { brand_name: 'Acme Msgs', accent_color: '#ff6600', white_label: true, footer_links: [{ label: 'Docs', url: 'https://x.test' }] } });
  assert.equal(s.status, 200);
  const pub = (await api('GET', '/api/public/config')).body;
  assert.equal(pub.brand.name, 'Acme Msgs'); assert.equal(pub.brand.white_label, true);
  await api('PUT', '/api/admin/settings', { token: tok.admin, body: { brand_name: 'Code of X', accent_color: '#1f6feb', white_label: false } });
  const users = (await api('GET', '/api/admin/users', { token: tok.admin })).body.users;
  assert.ok(users.length >= 5);
  const demoU = users.find((u) => u.email === 'demo@codeofx.com');
  assert.equal((await api('PUT', `/api/admin/users/${demoU.id}`, { token: tok.admin, body: { status: 'suspended' } })).status, 200);
  assert.equal((await api('POST', '/api/auth/login', { body: { email: 'demo@codeofx.com', password: 'Demo@12345' } })).status, 403);
  assert.equal((await api('GET', '/api/projects', { token: tok.demo })).status, 401, 'existing sessions of suspended users stop working');
  await api('PUT', `/api/admin/users/${demoU.id}`, { token: tok.admin, body: { status: 'active' } });
  // gateways
  await api('PUT', '/api/admin/gateways/cashfree', { token: tok.admin, body: { enabled: true, mode: 'test', config: { app_id: 'CF123', secret_key: 'cfsecretvalue' } } });
  const gw = (await api('GET', '/api/admin/gateways', { token: tok.admin })).body.gateways.find((g) => g.key === 'cashfree');
  assert.equal(gw.config.app_id, 'CF123'); assert.match(gw.config.secret_key, /^••••/); assert.ok(!JSON.stringify(gw).includes('cfsecretvalue'));
  assert.equal((await api('PUT', '/api/admin/gateways/stripe', { token: tok.admin, body: { enabled: true, mode: 'live', config: {} } })).status, 400, 'live mode needs keys');
  // tutorials
  const mk = await api('POST', '/api/admin/tutorials', { token: tok.admin, body: { page_key: 'inbox', title: 'Second inbox video', youtube_url: 'https://youtu.be/dQw4w9WgXcQ' } });
  assert.equal(mk.status, 200);
  assert.equal((await api('POST', '/api/admin/tutorials', { token: tok.admin, body: { page_key: 'inbox', title: 'bad', youtube_url: 'https://vimeo.com/1' } })).status, 400);
  const pageVideos = (await api('GET', '/api/tutorials?page=inbox', { token: tok.agent })).body.tutorials;
  assert.equal(pageVideos.length, 2); assert.equal(pageVideos[1].video_id, 'dQw4w9WgXcQ');
  await api('POST', '/api/admin/tutorials/reorder', { token: tok.admin, body: { ids: [mk.body.id, pageVideos[0].id] } });
  assert.equal((await api('GET', '/api/tutorials?page=inbox', { token: tok.agent })).body.tutorials[0].id, mk.body.id);
  await api('PUT', `/api/admin/tutorials/${mk.body.id}`, { token: tok.admin, body: { page_key: 'inbox', title: 'Hidden', youtube_url: 'https://youtu.be/dQw4w9WgXcQ', active: false } });
  assert.equal((await api('GET', '/api/tutorials?page=inbox', { token: tok.agent })).body.tutorials.length, 1);
  assert.equal((await api('DELETE', `/api/admin/tutorials/${mk.body.id}`, { token: tok.admin })).status, 200);
  // every nav page has a tutorial seeded
  const all = (await api('GET', '/api/tutorials', { token: tok.agent })).body.tutorials.map((t) => t.page_key);
  for (const k of ['dashboard', 'inbox', 'campaigns', 'templates', 'flows', 'contacts', 'team', 'integrations', 'logs', 'settings-whatsapp', 'subscription', 'qr']) assert.ok(all.includes(k), k);
});

test('uploads: type/size validation and served files; svg never inline', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const ok = await api('POST', '/api/uploads', { token: tok.demo, body: { filename: 'a.png', mime: 'image/png', data: png.toString('base64'), projectId: demoPid } });
  assert.equal(ok.status, 200);
  const f = await fetch(base + ok.body.url);
  assert.equal(f.status, 200); assert.equal(f.headers.get('content-type'), 'image/png');
  assert.equal((await api('POST', '/api/uploads', { token: tok.demo, body: { filename: 'a.svg', mime: 'image/svg+xml', data: 'PHN2Zy8+' } })).status, 400);
  assert.equal((await api('POST', '/api/uploads', { token: tok.demo, body: { filename: 'logo.png', mime: 'image/png', data: png.toString('base64'), purpose: 'brand' } })).status, 403, 'only admins upload brand assets');
  assert.equal((await fetch(base + '/uploads/..%2f..%2fapp.db')).status, 404);
});

test('integrations: shopify sandbox connect → sync orders; api key sends message', async () => {
  const P = { token: tok.demo, project: demoPid };
  assert.equal((await api('POST', '/api/integrations/shopify/test', P)).status, 400);
  await api('PUT', '/api/integrations/shopify', { ...P, body: { store_domain: 'demo-store.myshopify.com', access_token: 'MOCK_shopify', webhook_secret: 'whsec' } });
  assert.equal((await api('POST', '/api/integrations/shopify/test', P)).body.ok, true);
  const sync = await api('POST', '/api/integrations/shopify/sync-orders', P);
  assert.equal(sync.body.added, 3);
  assert.equal((await api('POST', '/api/integrations/shopify/sync-orders', P)).body.updated, 3, 'idempotent');
  // webhook signature
  const body = JSON.stringify({ id: 555, customer: { first_name: 'Hook', last_name: 'Buyer' }, phone: '+919811100555', line_items: [{ name: 'X', quantity: 1, price: '100' }], total_price: '100', currency: 'INR', financial_status: 'paid' });
  assert.equal((await api('POST', `/webhooks/shopify/${demoPid}`, { raw: body, headers: { 'x-shopify-hmac-sha256': 'nope' } })).status, 401);
  const sig = crypto.createHmac('sha256', 'whsec').update(body).digest('base64');
  assert.equal((await api('POST', `/webhooks/shopify/${demoPid}`, { raw: body, headers: { 'x-shopify-hmac-sha256': sig } })).status, 200);
  assert.ok((await api('GET', '/api/orders?source=shopify', P)).body.orders.some((o) => o.external_id === '555'));
  // api key
  const key = (await api('POST', '/api/integrations/api-key', P)).body.api_key;
  const c = (await api('GET', '/api/contacts?limit=5', P)).body.contacts.find((x) => x.subscribed);
  const { q } = await import('../server/lib/db.js');
  q.run('UPDATE contacts SET last_inbound_at=? WHERE id=?', new Date().toISOString(), c.id);
  const sent = await api('POST', '/api/v1/messages', { headers: { Authorization: `Bearer ${key}` }, body: { to: c.phone, text: 'API hello' } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal((await api('POST', '/api/v1/messages', { headers: { Authorization: 'Bearer cox_live_wrong' }, body: { to: c.phone, text: 'x' } })).status, 401);
});

test('AI bot: key required to enable, test endpoint works in sandbox, fallback replies when no rule matches', async () => {
  const P = { token: tok.demo, project: demoPid };
  assert.equal((await api('PUT', '/api/settings/ai', { ...P, body: { enabled: true } })).status, 400);
  // earlier tests left an "any message" flow behind; flows take priority over AI, so remove it
  for (const f of (await api('GET', '/api/flows', P)).body.flows.filter((x) => x.trigger_type === 'any_message')) await api('DELETE', `/api/flows/${f.id}`, P);
  const s = await api('PUT', '/api/settings/ai', { ...P, body: { enabled: true, provider: 'groq', model: 'llama-3.3-70b-versatile', api_key: 'MOCK_ai_key', business_name: 'Demo Store' } });
  assert.equal(s.status, 200); assert.match(s.body.config.api_key, /^••••/);
  assert.match((await api('POST', '/api/settings/ai/test', { ...P, body: { message: 'ping' } })).body.reply, /AI test mode/);
  await api('POST', '/api/inbox/simulate', { ...P, body: { phone: '919700000077', text: 'zzzz unmatched question' } });
  await api('POST', '/api/inbox/simulate', { ...P, body: { phone: '919700000077', text: 'another unmatched thing' } });
  await processQueue(100);
  const { q } = await import('../server/lib/db.js');
  assert.ok(q.val(`SELECT COUNT(*) FROM messages WHERE project_id=? AND source='ai'`, demoPid) >= 1);
  // handoff pauses the bot
  await api('POST', '/api/inbox/simulate', { ...P, body: { phone: '919700000077', text: 'let me talk to an agent' } });
  assert.equal(q.get('SELECT bot_paused FROM contacts WHERE project_id=? AND phone=?', demoPid, '919700000077').bot_paused, 1);
});

test('QR codes, logs export + retry, order status update', async () => {
  const P = { token: tok.demo, project: demoPid };
  assert.equal((await api('POST', '/api/qr', { ...P, body: { label: 'bad', phone: '1' } })).status, 400);
  assert.equal((await api('POST', '/api/qr', { ...P, body: { label: 'Door', phone: '9876543210', message: 'Hi' } })).status, 200);
  assert.equal((await api('GET', '/api/qr', P)).body.codes.find((c) => c.label === 'Door').phone, '919876543210');
  const exp = (await api('GET', '/api/logs/export?status=failed', P)).body.csv;
  assert.match(exp, /^id,created_at/);
  const failed = (await api('GET', '/api/logs?status=failed&direction=out', P)).body.logs[0];
  if (failed) assert.ok([200].includes((await api('POST', `/api/logs/${failed.id}/retry`, P)).status));
  const o = (await api('GET', '/api/orders', P)).body.orders[0];
  assert.equal((await api('PUT', `/api/orders/${o.id}`, { ...P, body: { status: 'weird' } })).status, 400);
  assert.equal((await api('PUT', `/api/orders/${o.id}`, { ...P, body: { status: 'shipped' } })).status, 200);
});

test('security headers present and unknown API routes 404 as JSON', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  const nf = await api('GET', '/api/does-not-exist');
  assert.equal(nf.status, 404);
  assert.ok(nf.body.error);
  assert.equal((await api('POST', '/api/auth/login', { raw: '{bad json' })).status, 400);
});

test('tags: list with counts, rename/merge and delete', async () => {
  const P = { token: tok.demo, project: demoPid };
  const before = (await api('GET', '/api/tags', P)).body.tags;
  assert.ok(before.length > 0 && before[0].count > 0);
  const t = before[0];
  const r = await api('POST', '/api/tags/rename', { ...P, body: { from: t.name, to: 'Renamed Tag' } });
  assert.equal(r.body.updated, t.count);
  assert.ok((await api('GET', '/api/tags', P)).body.tags.some((x) => x.name === 'Renamed Tag'));
  assert.equal((await api('POST', '/api/tags/delete', { ...P, body: { name: 'Renamed Tag' } })).status, 200);
  assert.ok(!(await api('GET', '/api/tags', P)).body.tags.some((x) => x.name === 'Renamed Tag'));
  assert.equal((await api('POST', '/api/tags/delete', { token: tok.viewer, project: demoPid, body: { name: 'x' } })).status, 403);
});

test('invite & earn: referral code, reward on first payment, wallet pays the next plan', async () => {
  const me = await api('GET', '/api/referral', { token: tok.demo });
  assert.match(me.body.code, /^COX-[A-Z]{3}-[A-Z0-9]{6}$/);
  assert.equal(me.body.rate, 20);
  // a friend signs up with the code
  const reg = await api('POST', '/api/auth/register', { body: { name: 'Friend Person', email: 'friend@example.com', password: 'longenough1', ref: me.body.code } });
  assert.equal(reg.status, 200);
  const proj = await api('POST', '/api/projects', { token: reg.body.token, body: { name: 'Friend Co' } });
  const fp = { token: reg.body.token, project: proj.body.project.id };
  let ref = (await api('GET', '/api/referral', { token: tok.demo })).body;
  assert.equal(ref.stats.referred, 1); assert.equal(ref.stats.paid, 0); assert.equal(ref.wallet, 0);
  // self-referral and unknown codes are ignored
  assert.equal((await api('POST', '/api/auth/register', { body: { name: 'Nobody', email: 'nobody@example.com', password: 'longenough1', ref: 'COX-XXX-NOPE00' } })).status, 200);
  // friend pays for Professional yearly (₹9,588 + GST): referrer earns 20% of the pre-tax amount
  const growth = (await api('GET', '/api/billing/overview', fp)).body.plans.find((p) => p.name === 'Professional');
  const co = await api('POST', '/api/billing/checkout', { ...fp, body: { plan_id: growth.id, cycle: 'yearly', gateway: 'razorpay' } });
  assert.equal((await api('POST', '/api/billing/confirm', { ...fp, body: { payment_id: co.body.payment_id } })).body.status, 'paid');
  ref = (await api('GET', '/api/referral', { token: tok.demo })).body;
  assert.equal(ref.stats.paid, 1); assert.equal(ref.wallet, 1917.6); assert.equal(ref.activity[0].type, 'referral');
  // a second payment by the friend does not pay the referrer again
  const co2 = await api('POST', '/api/billing/checkout', { ...fp, body: { plan_id: growth.id, cycle: 'monthly', gateway: 'razorpay' } });
  await api('POST', '/api/billing/confirm', { ...fp, body: { payment_id: co2.body.payment_id } });
  assert.equal((await api('GET', '/api/referral', { token: tok.demo })).body.wallet, 1917.6);
  // the referrer spends the wallet on a partial payment, then wallet balance drops
  const P = { token: tok.demo, project: emptyPid };
  const ent = (await api('GET', '/api/billing/overview', P)).body.plans.find((p) => p.name === 'Enterprise');
  const w = await api('POST', '/api/billing/checkout', { ...P, body: { plan_id: ent.id, cycle: 'yearly', gateway: 'razorpay', use_wallet: true } });
  assert.equal(w.body.wallet_used, 1917.6);
  assert.equal(w.body.amount, Math.round((14388 * 1.18 - 1917.6) * 100) / 100);
  assert.equal((await api('POST', '/api/billing/confirm', { ...P, body: { payment_id: w.body.payment_id } })).body.status, 'paid');
  assert.equal((await api('GET', '/api/referral', { token: tok.demo })).body.wallet, 0);
  const inv = (await api('GET', '/api/billing/invoices', P)).body;
  assert.equal(inv.invoices[0].total, Math.round(14388 * 1.18 * 100) / 100, 'invoice shows the full amount');
  assert.ok(inv.history.length >= 1);
});

test('sign-up form: validates, creates the account AND a first project named after the company, saves business profile', async () => {
  const base = { name: 'Asha Rao', email: 'asha@acme-store.in', password: 'longenough1', confirm_password: 'longenough1', phone_cc: '91', phone: '9876501234', company_name: 'Acme Store', country: 'India', state: 'Bihar', industry: 'Grocery & Food', website: 'acme-store.in', accept_terms: true };
  assert.equal((await api('POST', '/api/auth/register', { body: { ...base, company_name: '  ' } })).status, 400, 'company required');
  assert.equal((await api('POST', '/api/auth/register', { body: { ...base, accept_terms: false } })).status, 400, 'terms required');
  assert.equal((await api('POST', '/api/auth/register', { body: { ...base, confirm_password: 'different1' } })).status, 400, 'passwords must match');
  assert.equal((await api('POST', '/api/auth/register', { body: { ...base, phone: '12' } })).status, 400, 'phone must be valid');
  assert.equal((await api('POST', '/api/auth/register', { body: { ...base, website_hp: 'bot' } })).status, 400, 'honeypot');
  const r = await api('POST', '/api/auth/register', { body: base });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.project.name, 'Acme Store');
  assert.equal(r.body.project.role, 'owner');
  assert.equal(r.body.user.email, 'asha@acme-store.in');
  const { q } = await import('../server/lib/db.js');
  assert.equal(q.get('SELECT phone FROM users WHERE email=?', 'asha@acme-store.in').phone, '919876501234');
  assert.equal(q.get('SELECT default_country_code AS c FROM projects WHERE id=?', r.body.project.id).c, '91');
  const prof = JSON.parse(q.get(`SELECT value FROM project_settings WHERE project_id=? AND key='business_profile'`, r.body.project.id).value);
  assert.equal(prof.industry, 'Grocery & Food'); assert.equal(prof.website, 'https://acme-store.in');
  const dash = await api('GET', '/api/dashboard', { token: r.body.token, project: r.body.project.id });
  assert.equal(dash.status, 200); assert.equal(dash.body.setup.done, 0);
  assert.equal((await api('POST', '/api/auth/register', { body: base })).status, 409, 'duplicate email');
});

test('plans match the website pricing and the new limits are enforced (flows, bot replies, campaigns per month, team)', async () => {
  const plans = (await api('GET', '/api/public/site')).body.plans;
  assert.deepEqual(plans.map((p) => p.name), ['Free', 'Standard', 'Professional', 'Enterprise']);
  assert.deepEqual(plans.map((p) => p.price_monthly), [0, 499, 999, 1499]);
  assert.equal(plans[1].price_yearly, 3828);
  assert.equal(plans[0].limits.contacts, 10); assert.equal(plans[0].limits.campaigns_month, 2); assert.equal(plans[0].limits.team_members, 0);
  // a brand-new project is on the Free plan: 10 contacts, 10 flows, 10 bot replies, no collaborators
  const reg = await api('POST', '/api/auth/register', { body: { name: 'Free User', email: 'free@example.com', password: 'longenough1', company_name: 'Free Co', phone_cc: '91', phone: '9811100999', accept_terms: true } });
  const P = { token: reg.body.token, project: reg.body.project.id };
  for (let i = 0; i < 10; i++) assert.equal((await api('POST', '/api/chatbot/rules', { ...P, body: { keywords: `kw${i}`, reply: 'hi' } })).status, 200);
  const over = await api('POST', '/api/chatbot/rules', { ...P, body: { keywords: 'kw11', reply: 'hi' } });
  assert.equal(over.status, 402); assert.match(over.body.error, /10 bot replies/);
  for (let i = 0; i < 10; i++) await api('POST', '/api/flows', { ...P, body: { name: `f${i}`, trigger_type: 'any_message', steps: [{ type: 'send_text', text: 'x' }] } });
  assert.equal((await api('POST', '/api/flows', { ...P, body: { name: 'f11', trigger_type: 'any_message', steps: [{ type: 'send_text', text: 'x' }] } })).status, 402);
  const inv = await api('POST', '/api/team', { ...P, body: { name: 'Helper', email: 'helper@example.com', role: 'agent' } });
  assert.equal(inv.status, 402, 'Free plan has 0 team collaboration');
  const usage = (await api('GET', '/api/billing/overview', P)).body.current.usage;
  assert.equal(usage.bot_replies, 10); assert.equal(usage.flows, 10); assert.equal(usage.collaborators, 0);
});

test('public website: site data, pages, blog, sitemap/robots, meta tags for crawlers, contact form with spam protection', async () => {
  const site = (await api('GET', '/api/public/site')).body;
  assert.equal(site.site.contact_email, 'info@BlueSkyAge.in'); assert.equal(site.site.contact_address, 'Patna, Boring Road,');
  assert.deepEqual(site.nav.map((n) => n.label), ['Home', 'Features', 'Pricing', 'About Us', 'Contact Us', 'Blog']);
  assert.deepEqual(site.nav.map((n) => n.path), ['/', '/#features', '/#pricing', '/#about-us', '/contact', '/blog']);
  assert.deepEqual(site.footer.legal.map((n) => n.path), ['/privacy-policy', '/refund-policy', '/terms-and-policies/user_terms', '/terms-and-policies/vendor_terms']);
  const home = (await api('GET', '/api/public/page?path=/')).body.page;
  assert.deepEqual(home.content.sections.map((s) => s.type), ['hero', 'stats', 'integrations', 'features', 'steps', 'showcase', 'pricing', 'testimonials', 'about', 'faq', 'cta']);
  assert.equal(home.content.sections.find((s) => s.type === 'features').items.length, 8);
  const priv = (await api('GET', '/api/public/page?path=/privacy-policy')).body.page;
  assert.match(priv.content.text, /Information We Collect/); assert.ok(!/Digitpic|digitpic/i.test(JSON.stringify(home) + priv.content.text), 'no foreign brand names');
  assert.equal((await api('GET', '/api/public/page?path=/nope')).status, 404);
  const blog = (await api('GET', '/api/public/blog')).body.posts;
  assert.equal(blog.length, 6);
  const post = (await api('GET', '/api/public/blog/setup-whatsapp-business-api-10-minutes')).body.post;
  assert.ok(!/digitpic/i.test(post.content) && /9507196648/.test(post.content), 'articles are rebranded with the real contact details');
  const sm = await fetch(base + '/sitemap.xml'); assert.match(await sm.text(), /<loc>.*\/blog\/whatsapp-chatbot-vs-human-support<\/loc>/);
  assert.match(await (await fetch(base + '/robots.txt')).text(), /Disallow: \/app/);
  const html = await (await fetch(base + '/blog/common-whatsapp-api-mistakes-india')).text();
  assert.match(html, /<title>5 Common WhatsApp API Mistakes Indian Businesses Make \| Code of X<\/title>/); assert.match(html, /og:title/);
  assert.equal((await fetch(base + '/app')).status, 200);
  // contact form
  const c = { name: 'Visitor', email: 'v@example.com', subject: 'Hello', message: 'I need pricing details' };
  assert.equal((await api('POST', '/api/public/contact', { body: { ...c, email: 'bad' } })).status, 400);
  assert.equal((await api('POST', '/api/public/contact', { body: c })).status, 200);
  assert.equal((await api('POST', '/api/public/contact', { body: { ...c, company_hp: 'bot' } })).status, 200, 'honeypot looks like success to bots');
  const msgs = (await api('GET', '/api/admin/site/messages', { token: tok.admin })).body;
  assert.equal(msgs.messages.length, 1, 'honeypot submission was dropped'); assert.equal(msgs.unread, 1);
  assert.equal((await api('GET', '/api/admin/site/messages', { token: tok.demo })).status, 403);
  await api('POST', `/api/admin/site/messages/${msgs.messages[0].id}/read`, { token: tok.admin });
  assert.equal((await api('GET', '/api/admin/site/messages', { token: tok.admin })).body.unread, 0);
});

test('admin website CMS: edit home sections, text pages, block unsafe links and reserved paths, blog CRUD, site on/off', async () => {
  const A = { token: tok.admin };
  assert.equal((await api('PUT', '/api/admin/site/pages/home', { token: tok.demo, body: { title: 'Home' } })).status, 403);
  const home = (await api('GET', '/api/admin/site/pages/home', A)).body.page;
  home.content.sections[0].title = 'Brand New Headline';
  assert.equal((await api('PUT', '/api/admin/site/pages/home', { ...A, body: home })).status, 200);
  assert.equal((await api('GET', '/api/public/page?path=/')).body.page.content.sections[0].title, 'Brand New Headline');
  // links: javascript: is refused, @whatsapp / relative / https are fine
  home.content.sections[0].primary_link = 'javascript:alert(1)';
  assert.equal((await api('PUT', '/api/admin/site/pages/home', { ...A, body: home })).status, 400);
  home.content.sections[0].primary_link = '@whatsapp';
  assert.equal((await api('PUT', '/api/admin/site/pages/home', { ...A, body: home })).status, 200);
  // new text page
  const bad = await api('POST', '/api/admin/site/pages', { ...A, body: { title: 'x', path: '/app/hack' } });
  assert.equal(bad.status, 400); assert.equal((await api('POST', '/api/admin/site/pages', { ...A, body: { title: 'x', path: '/blog/evil' } })).status, 400);
  const created = await api('POST', '/api/admin/site/pages', { ...A, body: { title: 'Shipping Policy', path: '/shipping-policy', footer_group: 'legal', footer_order: 9, content: { text: '## Delivery\nWe ship in **2 days**.' } } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal((await api('POST', '/api/admin/site/pages', { ...A, body: { title: 'Shipping Policy', path: '/shipping-policy' } })).status, 409);
  assert.ok((await api('GET', '/api/public/site')).body.footer.legal.some((l) => l.path === '/shipping-policy'));
  assert.match((await api('GET', '/api/public/page?path=/shipping-policy')).body.page.content.text, /2 days/);
  assert.equal((await api('DELETE', '/api/admin/site/pages/home', A)).status, 400, 'built-in pages cannot be deleted');
  const hide = (await api('GET', '/api/admin/site/pages/shipping-policy', A)).body.page; hide.published = false;
  await api('PUT', '/api/admin/site/pages/shipping-policy', { ...A, body: hide });
  assert.equal((await api('GET', '/api/public/page?path=/shipping-policy')).status, 404, 'unpublished pages disappear');
  assert.equal((await api('DELETE', '/api/admin/site/pages/shipping-policy', A)).status, 200);
  // blog
  const post = await api('POST', '/api/admin/site/blog', { ...A, body: { title: 'Hello World Post', content: '## Hi\nFirst post', category: 'NEWS' } });
  assert.equal(post.status, 200);
  assert.equal((await api('GET', '/api/public/blog/hello-world-post')).body.post.title, 'Hello World Post');
  assert.equal((await api('POST', '/api/admin/site/blog', { ...A, body: { title: 'Hello World Post', content: 'dupe' } })).status, 409);
  await api('PUT', `/api/admin/site/blog/${post.body.id}`, { ...A, body: { title: 'Hello World Post', content: 'x', published: false } });
  assert.equal((await api('GET', '/api/public/blog/hello-world-post')).status, 404);
  assert.equal((await api('DELETE', `/api/admin/site/blog/${post.body.id}`, A)).status, 200);
  // site settings (colours, contact, social) validated
  assert.equal((await api('PUT', '/api/admin/settings', { ...A, body: { site_primary: 'red' } })).status, 400);
  assert.equal((await api('PUT', '/api/admin/settings', { ...A, body: { social_facebook: 'javascript:x' } })).status, 400);
  assert.equal((await api('PUT', '/api/admin/settings', { ...A, body: { contact_phone: '+91 1111111111', contact_whatsapp: '+91 11111 11111', social_instagram: 'https://instagram.com/bsa', site_primary: '#ff6600' } })).status, 200);
  const s2 = (await api('GET', '/api/public/site')).body.site;
  assert.equal(s2.contact_whatsapp, '911111111111'); assert.equal(s2.social_instagram, 'https://instagram.com/bsa'); assert.equal(s2.site_primary, '#ff6600');
});

test('hidden tutorials stay hidden for that user until they show them again', async () => {
  const get = async (t) => (await api('GET', '/api/tutorials?page=inbox', { token: t })).body;
  assert.deepEqual((await get(tok.agent)).hidden, []);
  assert.equal((await api('POST', '/api/tutorials/hide', { token: tok.agent, body: { page_key: 'inbox', hidden: true } })).status, 200);
  assert.deepEqual((await get(tok.agent)).hidden, ['inbox']);
  assert.deepEqual((await get(tok.viewer)).hidden, [], 'other users are unaffected');
  assert.equal((await api('POST', '/api/tutorials/hide', { token: tok.agent, body: { page_key: 'bad key!', hidden: true } })).status, 400);
  await api('POST', '/api/tutorials/hide', { token: tok.agent, body: { page_key: 'inbox', hidden: false } });
  assert.deepEqual((await get(tok.agent)).hidden, []);
});

test('tags can be created before any contact uses them, and rename/delete keep them in sync', async () => {
  const pid = (await api('GET', '/api/projects', { token: tok.demo })).body.projects[0].id;
  const A = { token: tok.demo, project: pid };
  const name = 'Brand New Tag ' + Date.now();
  const r = await api('POST', '/api/tags', { ...A, body: { name } });
  assert.equal(r.status, 200);
  assert.ok((await api('GET', '/api/tags', A)).body.tags.some((t) => t.name === name && t.count === 0));
  assert.equal((await api('POST', '/api/tags', { ...A, body: { name: name.toUpperCase() } })).status, 409, 'duplicates are case-insensitive');
  assert.equal((await api('POST', '/api/tags', { ...A, body: { name: '  ' } })).status, 400);
  assert.equal((await api('POST', '/api/tags', { ...A, body: { name: 'a|b' } })).status, 400);
  assert.equal((await api('POST', '/api/tags', { token: tok.viewer, project: pid, body: { name: 'x' } })).status, 403);
  await api('POST', '/api/tags/rename', { ...A, body: { from: name, to: name + ' v2' } });
  const names = (await api('GET', '/api/tags', A)).body.tags.map((t) => t.name);
  assert.ok(names.includes(name + ' v2') && !names.includes(name));
  await api('POST', '/api/tags/delete', { ...A, body: { name: name + ' v2' } });
  assert.ok(!(await api('GET', '/api/tags', A)).body.tags.some((t) => t.name === name + ' v2'));
});

test('profile avatar: choose one of the built-in avatars, reject anything else, clear it again', async () => {
  const put = (avatar) => api('PUT', '/api/auth/profile', { token: tok.agent, body: { name: 'Asha Agent', phone: '', avatar } });
  assert.equal((await put('av3')).body.user.avatar, 'av3');
  assert.equal((await api('GET', '/api/auth/me', { token: tok.agent })).body.user.avatar, 'av3');
  assert.equal((await put('../../etc/passwd')).status, 400);
  assert.equal((await put('av11')).status, 400);
  assert.equal((await put(null)).body.user.avatar, null);
});

test('template header sample: uploaded files are read from disk, bad links are rejected clearly', async () => {
  const { readSampleMedia } = await import('../server/lib/wa.js');
  const name = 'sample-test.png';
  fs.mkdirSync(path.join(dir, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'uploads', name), Buffer.from('89504e470d0a1a0a', 'hex'));
  const r = await readSampleMedia(`/uploads/${name}`);
  assert.equal(r.type, 'image/png'); assert.equal(r.buf.length, 8);
  await assert.rejects(() => readSampleMedia('/uploads/missing.png'), /not found/);
  await assert.rejects(() => readSampleMedia('ftp://x/y.png'), /full https/);
});

test('example template gallery: seeded, resolves {website}/{phone}, admin can add/edit/hide/delete, customers cannot', async () => {
  const get = async () => (await api('GET', '/api/templates/examples', { token: tok.demo, project: (await api('GET', '/api/projects', { token: tok.demo })).body.projects[0].id })).body;
  const g = await get();
  assert.ok(g.examples.length > 80, 'gallery is seeded');
  assert.ok(g.groups.some((x) => x.key === 'trending') && g.industries.some((x) => x.key === 'ecommerce'));
  const first = g.examples.find((e) => e.title === 'First Message');
  assert.ok(first.groups.includes('trending') && first.industries.includes('ecommerce') && first.header_media_url.startsWith('/brand/tpl/'));
  const urlBtn = first.buttons.find((b) => b.type === 'URL');
  assert.match(urlBtn.url, /^https?:\/\//, '{website} is replaced'); assert.ok(!urlBtn.url.includes('{'));
  assert.equal((await api('GET', '/api/admin/example-templates', { token: tok.demo })).status, 403, 'customers cannot manage the gallery');
  const mk = (over = {}) => ({ title: 'Test Promo', industries: ['services'], groups: ['trending'], category: 'MARKETING', header_type: 'NONE', body: 'Hello {{1}}, big news from us today!', sample_values: ['Asha'], buttons: [{ type: 'PHONE_NUMBER', text: 'Call now', phone_number: '{phone}' }], ...over });
  const bad = await api('POST', '/api/admin/example-templates', { token: tok.admin, body: mk({ body: '{{1}} starts with a variable' }) });
  assert.equal(bad.status, 400);
  assert.equal((await api('POST', '/api/admin/example-templates', { token: tok.admin, body: mk({ sample_values: [] }) })).status, 400, 'every variable needs an example');
  assert.equal((await api('POST', '/api/admin/example-templates', { token: tok.admin, body: mk({ industries: [], groups: [] }) })).status, 400);
  const made = await api('POST', '/api/admin/example-templates', { token: tok.admin, body: mk() });
  assert.equal(made.status, 200);
  const id = made.body.template.id;
  assert.ok((await get()).examples.some((e) => e.id === id));
  await api('PUT', `/api/admin/example-templates/${id}`, { token: tok.admin, body: mk({ title: 'Test Promo v2', active: false }) });
  assert.ok(!(await get()).examples.some((e) => e.id === id), 'hidden templates disappear for customers');
  await api('DELETE', `/api/admin/example-templates/${id}`, { token: tok.admin });
  assert.ok(!(await api('GET', '/api/admin/example-templates', { token: tok.admin })).body.templates.some((e) => e.id === id));
});

test('ready-made automations: seeded, a project can copy one into its flows, only admins edit the gallery', async () => {
  const pid = (await api('GET', '/api/projects', { token: tok.demo })).body.projects[0].id;
  const A = { token: tok.demo, project: pid };
  const g = (await api('GET', '/api/flows/examples', A)).body.examples;
  assert.ok(g.length >= 4, 'four ready-made automations are seeded');
  const price = g.find((x) => x.slug === 'price-enquiry');
  assert.equal(price.trigger_type, 'keyword'); assert.ok(price.steps.some((s) => s.type === 'send_text'));
  assert.equal((await api('GET', '/api/admin/example-flows', { token: tok.demo })).status, 403);
  // a project copies it through the normal flows API (limits and permissions still apply)
  const before = (await api('GET', '/api/flows', A)).body.flows.length;
  const made = await api('POST', '/api/flows', { ...A, body: { name: price.title, trigger_type: price.trigger_type, trigger_value: price.trigger_value, steps: price.steps, active: true } });
  assert.ok([200, 402].includes(made.status), `copy works or hits the plan limit, got ${made.status}`);
  if (made.status === 200) { assert.equal((await api('GET', '/api/flows', A)).body.flows.length, before + 1); await api('DELETE', `/api/flows/${made.body.id}`, A); }
  const bad = (steps) => api('POST', '/api/admin/example-flows', { token: tok.admin, body: { title: 'T', trigger_type: 'keyword', trigger_value: 'hi', steps } });
  assert.equal((await bad([])).status, 400);
  assert.equal((await bad([{ type: 'send_image', media_url: 'x' }])).status, 400, 'project-specific steps are not allowed in the gallery');
  assert.equal((await bad([{ type: 'wait', seconds: 999 }])).status, 400);
  const ok = await api('POST', '/api/admin/example-flows', { token: tok.admin, body: { title: 'Gallery Test', trigger_type: 'keyword', trigger_value: 'hello', steps: [{ type: 'send_text', text: 'Hi {{first_name}}!' }, { type: 'add_tag', tag: 'x' }] } });
  assert.equal(ok.status, 200);
  const id = ok.body.flow.id;
  await api('PUT', `/api/admin/example-flows/${id}`, { token: tok.admin, body: { ...ok.body.flow, active: false } });
  assert.ok(!(await api('GET', '/api/flows/examples', A)).body.examples.some((x) => x.id === id), 'hidden automations disappear');
  await api('DELETE', `/api/admin/example-flows/${id}`, { token: tok.admin });
});

test('WhatsApp profile names are picked up for contacts without a name, and never overwrite one you set', async () => {
  const pid = (await api('GET', '/api/projects', { token: tok.demo })).body.projects.find((x) => /demo/i.test(x.name)).id;
  const A = { token: tok.demo, project: pid };
  const phone = '919811100999';
  const made = await api('POST', '/api/contacts', { ...A, body: { phone } });   // added from Live Chat without a name
  assert.equal(made.status, 200);
  const nameOf = async () => (await api('GET', `/api/inbox/conversations/${made.body.id}`, A)).body.contact.name;
  assert.ok(!(await nameOf()));
  assert.equal((await api('POST', '/api/inbox/simulate', { ...A, body: { phone, name: 'Ravi Kumar', text: 'hello' } })).status, 200);
  assert.equal(await nameOf(), 'Ravi Kumar', 'profile name is detected from the first message');
  await api('POST', '/api/inbox/simulate', { ...A, body: { phone, name: 'Different Name', text: 'hi again' } });
  assert.equal(await nameOf(), 'Ravi Kumar', 'an existing name is not overwritten');
  await api('PUT', `/api/inbox/conversations/${made.body.id}`, { ...A, body: { name: 'Ravi (Delhi)' } });
  assert.equal(await nameOf(), 'Ravi (Delhi)', 'agents can edit the name');
  assert.equal((await api('POST', '/api/contacts', { ...A, body: { phone } })).status, 409, 'duplicate numbers are refused');
});

test('a template removed from the list (Meta refused to delete it) is not brought back by Sync, and re-creating it un-hides it', async () => {
  const { q: db } = await import('../server/lib/db.js');
  const pid = (await api('GET', '/api/projects', { token: tok.demo })).body.projects.find((x) => /demo/i.test(x.name)).id;
  const A = { token: tok.demo, project: pid };
  const r = db.run(`INSERT INTO templates(project_id,name,category,language,body,status,meta_template_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`, pid, 'meta_only_tpl', 'MARKETING', 'en_US', 'Hello from Meta', 'APPROVED', 'META999', new Date().toISOString(), new Date().toISOString());
  const id = Number(r.lastInsertRowid);
  assert.equal((await api('DELETE', `/api/templates/${id}?local=1`, A)).status, 200);
  assert.ok(db.get('SELECT 1 FROM hidden_templates WHERE project_id=? AND name=? AND language=?', pid, 'meta_only_tpl', 'en_US'), 'the removal is remembered');
  assert.ok(!db.get('SELECT 1 FROM templates WHERE id=?', id));
  const again = await api('POST', '/api/templates', { ...A, body: { name: 'meta_only_tpl', category: 'MARKETING', language: 'en_US', body: 'Hello again, welcome to our store!', header_type: 'NONE' } });
  assert.equal(again.status, 200);
  assert.ok(!db.get('SELECT 1 FROM hidden_templates WHERE project_id=? AND name=?', pid, 'meta_only_tpl'), 're-creating un-hides it');
  await api('DELETE', `/api/templates/${again.body.id}`, A);
});

test('Google Sheets: service-account sign-in, tabs and headers are created, new contacts/messages/orders are appended, import reads the Import tab', async () => {
  const http = await import('node:http');
  const { generateKeyPairSync, createVerify } = crypto;
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
  const SHEET_ID = 'sheet_id_1234567890ABCDEFG';
  const tabs = new Set(['Sheet1']); const values = {}; const calls = [];
  const fake = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
      const url = new URL(req.url, 'http://x'); calls.push(`${req.method} ${url.pathname}`);
      const send = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (url.pathname === '/token') {
        const f = new URLSearchParams(body); const [h64, c64, sig] = f.get('assertion').split('.');
        const ok = createVerify('RSA-SHA256').update(`${h64}.${c64}`).verify(publicKey, Buffer.from(sig, 'base64url'));
        const claim = JSON.parse(Buffer.from(c64, 'base64url').toString());
        if (!ok || f.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer' || claim.iss !== 'bot@proj.iam.gserviceaccount.com' || !claim.scope.includes('spreadsheets')) return send({ error: 'invalid_grant' }, 400);
        return send({ access_token: 'tok123', expires_in: 3600 });
      }
      if (req.headers.authorization !== 'Bearer tok123') return send({ error: { message: 'unauthorised' } }, 401);
      const base = `/spreadsheets/${SHEET_ID}`;
      if (!url.pathname.startsWith(base)) return send({ error: { message: 'not found' } }, 404);
      const rest = url.pathname.slice(base.length);
      if (rest === '' && req.method === 'GET') return send({ properties: { title: 'My Leads' }, sheets: [...tabs].map((title) => ({ properties: { title } })) });
      if (rest === ':batchUpdate') { const t = JSON.parse(body).requests[0].addSheet.properties.title; tabs.add(t); return send({}); }
      const m = decodeURIComponent(rest).match(/^\/values\/'([^']+)'!([^:]+?)(:append)?$/) || decodeURIComponent(rest).match(/^\/values\/'([^']+)'!(.+?)(:append)?$/);
      if (m) {
        const [, tab, range, app] = m; values[tab] ||= [];
        if (req.method === 'GET') return send(range.startsWith('A2') ? { values: values[tab].slice(1) } : { values: values[tab].slice(0, 1).map((r) => [r[0]]) });
        const v = JSON.parse(body).values;
        if (app || req.method === 'POST') { values[tab].push(...v); return send({ updates: { updatedRows: v.length } }); }
        values[tab][0] = v[0]; return send({});
      }
      send({ error: { message: 'unexpected ' + rest } }, 400);
    });
  });
  await new Promise((r) => fake.listen(0, r));
  const port = fake.address().port;
  process.env.GOOGLE_TOKEN_URL = `http://127.0.0.1:${port}/token`; process.env.GOOGLE_SHEETS_API = `http://127.0.0.1:${port}`;
  const gs = await import('../server/lib/gsheets.js');
  globalThis.__rawDb = (await import('../server/lib/db.js')).q;
  try {
    const pid = (await api('GET', '/api/projects', { token: tok.demo })).body.projects.find((x) => /demo/i.test(x.name)).id;
    const A = { token: tok.demo, project: pid };
    const key = JSON.stringify({ type: 'service_account', client_email: 'bot@proj.iam.gserviceaccount.com', private_key: privateKey });
    // validation
    assert.equal((await api('PUT', '/api/integrations/google-sheets', { ...A, body: { spreadsheet: 'nope', service_account: key } })).status, 400);
    assert.equal((await api('PUT', '/api/integrations/google-sheets', { ...A, body: { spreadsheet: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`, service_account: '{"a":1}' } })).status, 400);
    assert.equal((await api('GET', '/api/integrations/google-sheets', { token: tok.viewer, project: pid })).status, 403, 'needs integrations.manage');
    const saved = await api('PUT', '/api/integrations/google-sheets', { ...A, body: { spreadsheet: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=0`, service_account: key, events: { contacts: true, messages: true, orders: true } } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body)); assert.equal(saved.body.sheet_title, 'My Leads');
    const view = (await api('GET', '/api/integrations/google-sheets', A)).body.google_sheets;
    assert.equal(view.configured, true); assert.equal(view.service_email, 'bot@proj.iam.gserviceaccount.com'); assert.ok(!JSON.stringify(view).includes('PRIVATE KEY'), 'the key is never sent back');
    assert.ok(db_raw(pid).sa.startsWith('enc:'), 'the key is stored encrypted');
    assert.deepEqual([...tabs].sort(), ['Contacts', 'Messages', 'Orders', 'Sheet1']);
    assert.deepEqual(values.Contacts[0], ['Date', 'Name', 'Phone', 'Email', 'City', 'Tags', 'Source']);
    assert.equal((await api('GET', '/api/integrations', A)).body.integrations.find((x) => x.type === 'google_sheets').status, 'connected');
    // live events
    await api('POST', '/api/contacts', { ...A, body: { name: 'Sheet Person', phone: '919800000111', email: 's@x.com', city: 'Pune' } });
    await api('POST', '/api/inbox/simulate', { ...A, body: { phone: '919800000222', name: 'Chat Person', text: 'hello sheet' } });
    await gs.flushNow(pid);
    assert.ok(values.Contacts.some((r) => r[1] === 'Sheet Person' && r[2] === '919800000111' && r[3] === 's@x.com'), 'manual contact appended');
    assert.ok(values.Contacts.some((r) => r[1] === 'Chat Person'), 'contact created by an incoming message appended');
    assert.ok(values.Messages.some((r) => r[1] === 'Incoming' && r[5] === 'hello sheet'), 'incoming message appended');
    // import: skips existing / invalid, adds new
    values.Import = [['Name', 'Phone', 'Email', 'City', 'Tags'], ['Imp One', '9811100111', 'i@x.com', 'Delhi', 'vip, lead'], ['Sheet Person', '919800000111', '', '', ''], ['Bad', '12', '', '', '']];
    tabs.add('Import');
    const imp = await api('POST', '/api/integrations/google-sheets/import', A);
    assert.equal(imp.status, 200); assert.deepEqual([imp.body.added, imp.body.existing, imp.body.invalid], [1, 1, 1]);
    const before = values.Contacts.length; await gs.flushNow(pid);
    assert.equal(values.Contacts.length, before, 'imported contacts are not echoed back into the sheet');
    // disconnect stops the sync
    assert.equal((await api('POST', '/api/integrations/google-sheets/disconnect', A)).status, 200);
    await api('POST', '/api/contacts', { ...A, body: { name: 'After Off', phone: '919800000333' } }); await gs.flushNow(pid);
    assert.ok(!values.Contacts.some((r) => r[1] === 'After Off'));
    assert.equal((await api('GET', '/api/integrations', A)).body.integrations.find((x) => x.type === 'google_sheets').status, 'disconnected');
  } finally { fake.close(); delete process.env.GOOGLE_TOKEN_URL; delete process.env.GOOGLE_SHEETS_API; }
  function db_raw(pid) { return JSON.parse(globalThis.__rawDb.get('SELECT value FROM project_settings WHERE project_id=? AND key=?', pid, 'google_sheets').value); }
});

test('AI chatbot wizard: provider catalogue with key links, key validation, generated prompt, backup AI takes over when the main one fails', async () => {
  const http = await import('node:http');
  const calls = [];
  const fake = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
      calls.push(`${req.method} ${req.url} ${req.headers.authorization || ''}`);
      const send = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      const good = req.headers.authorization === 'Bearer goodkey', bad = req.headers.authorization === 'Bearer brokenkey';
      if (!good && !bad) return send({ error: { message: 'invalid api key' } }, 401);
      if (req.url === '/v1/models') return send({ data: [{ id: 'fast-chat-1' }, { id: 'text-embedding-9' }, { id: 'big-chat-2' }] });
      if (req.url === '/v1/chat/completions') {
        if (bad) return send({ error: { message: 'overloaded' } }, 503);
        const j = JSON.parse(body); return send({ choices: [{ message: { content: `backup says hi (${j.model}); system had business: ${j.messages[0].content.includes('Acme Traders')}` } }] });
      }
      send({ error: { message: 'nope' } }, 404);
    });
  });
  await new Promise((r) => fake.listen(0, r));
  const base = `http://127.0.0.1:${fake.address().port}/v1`;
  try {
    const P = { token: tok.demo, project: demoPid };
    const cat = (await api('GET', '/api/settings/ai', P)).body;
    assert.ok(cat.providers.length >= 18, 'all providers are listed');
    for (const key of ['groq', 'gemini', 'deepseek', 'mistral', 'ollama', 'huggingface', 'github', 'openai', 'anthropic', 'together', 'cohere', 'fireworks', 'cerebras', 'perplexity', 'xai', 'openrouter', 'nvidia', 'clarifai']) {
      const p = cat.providers.find((x) => x.key === key); assert.ok(p, key); assert.match(p.keyUrl, /^https:\/\//, `${key} has a link to create the key`); assert.ok(p.models.length, `${key} has models`);
    }
    assert.ok(cat.providers.some((p) => p.free) && cat.providers.some((p) => !p.free), 'free and paid providers');
    assert.ok(cat.providers.find((p) => p.key === 'groq').models.some((m) => m.free), 'free models are flagged');
    assert.ok(!JSON.stringify(cat.providers).includes('"base"'), 'internal addresses are not exposed');
    assert.equal(cat.roles.length, 6); assert.ok(cat.industries.includes('E-commerce'));
    // validation (custom provider pointing at the fake server)
    assert.equal((await api('POST', '/api/settings/ai/validate', { ...P, body: { provider: 'custom', base_url: base, api_key: 'wrong' } })).status, 400);
    const ok = await api('POST', '/api/settings/ai/validate', { ...P, body: { provider: 'custom', base_url: base, api_key: 'goodkey' } });
    assert.equal(ok.status, 200); assert.deepEqual(ok.body.models.map((m) => m.id), ['fast-chat-1', 'big-chat-2'], 'live list, embeddings filtered out'); assert.equal(ok.body.live, true);
    assert.equal((await api('POST', '/api/settings/ai/validate', { ...P, body: { provider: 'nope', api_key: 'x' } })).status, 400);
    // generated prompt uses the answers from the wizard
    const gp = (await api('POST', '/api/settings/ai/generate-prompt', { ...P, body: { bot_name: 'Asha', role: 'sales', business_name: 'Acme Traders', industry: 'Retail & Shopping', tone: 'Professional', audience: { gender: 'Female', age: 'Adults (26–35)' } } })).body.prompt;
    assert.match(gp, /Asha/); assert.match(gp, /sales assistant/i); assert.match(gp, /professional/); assert.match(gp, /female customers/);
    // main AI is broken, the backup answers
    const save = await api('PUT', '/api/settings/ai', { ...P, body: { enabled: true, provider: 'custom', base_url: base, model: 'big-chat-2', api_key: 'brokenkey', business_name: 'Acme Traders', system_prompt: gp, fallbacks: [{ provider: 'custom', base_url: base, model: 'fast-chat-1', api_key: 'goodkey' }], memory_minutes: 360, memory_messages: 30, rate_per_min: 5, fallback_message: 'Please call us.' } });
    assert.equal(save.status, 200, JSON.stringify(save.body));
    assert.match(save.body.config.fallbacks[0].api_key, /^••••/, 'backup keys are masked'); assert.equal(save.body.config.memory_messages, 30);
    const t = await api('POST', '/api/settings/ai/test', { ...P, body: { messages: [{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'hi' }, { role: 'user', content: 'price?' }] } });
    assert.equal(t.status, 200, JSON.stringify(t.body)); assert.match(t.body.reply, /backup says hi \(fast-chat-1\); system had business: true/);
    assert.ok(calls.some((c) => c.includes('brokenkey')) && calls.some((c) => c.includes('goodkey')), 'main AI was tried first');
    // choosing a different provider clears the old key; activating then needs a new one
    assert.equal((await api('PUT', '/api/settings/ai', { ...P, body: { provider: 'groq', enabled: true } })).status, 400);
    await api('PUT', '/api/settings/ai', { ...P, body: { enabled: false, provider: 'groq', model: 'llama-3.3-70b-versatile', api_key: 'MOCK_ai_key' } });
  } finally { fake.close(); }
});

test('Google login: admin setup (secret never returned), OAuth callback signs in and creates users', async () => {
  const http = await import('node:http');
  const cid = '123-abc.apps.googleusercontent.com';
  let profile = { email: 'newbie@example.com', name: 'New Bie', email_verified: true };
  const fake = http.createServer((req, res) => {
    req.on('data', () => {}); req.on('end', () => {
      const idt = ['x', Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: cid, exp: Math.floor(Date.now() / 1000) + 600, ...profile })).toString('base64url'), 'y'].join('.');
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ id_token: idt }));
    });
  });
  await new Promise((r) => fake.listen(0, r));
  process.env.GOOGLE_OAUTH_TOKEN_URL = `http://127.0.0.1:${fake.address().port}/token`;
  const hop = async (url) => { const r = await fetch(base + url, { redirect: 'manual' }); return r.headers.get('location') || ''; };
  try {
    assert.equal((await api('GET', '/api/admin/google-login', { token: tok.demo })).status, 403);
    assert.equal((await api('GET', '/api/public/config')).body.brand.google_login, false);
    assert.match(await hop('/api/auth/google/start'), /google_error/);
    assert.equal((await api('PUT', '/api/admin/google-login', { token: tok.admin, body: { enabled: true, client_id: cid } })).status, 400); // secret missing
    assert.equal((await api('PUT', '/api/admin/google-login', { token: tok.admin, body: { client_id: 'nonsense' } })).status, 400);
    const put = await api('PUT', '/api/admin/google-login', { token: tok.admin, body: { enabled: true, client_id: cid, secret: 'GOCSPX-supersecret123' } });
    assert.equal(put.status, 200); assert.ok(put.body.config.ready);
    const got = JSON.stringify((await api('GET', '/api/admin/google-login', { token: tok.admin })).body);
    assert.ok(!got.includes('supersecret123'), 'secret must be masked');
    assert.equal((await api('GET', '/api/public/config')).body.brand.google_login, true);
    // start → Google
    const loc = new URL(await hop('/api/auth/google/start'));
    assert.equal(loc.searchParams.get('client_id'), cid);
    assert.match(loc.searchParams.get('redirect_uri'), /\/api\/auth\/google\/callback$/);
    const state = loc.searchParams.get('state');
    // callback creates the account and returns a working token
    const back = new URL(await hop(`/api/auth/google/callback?code=c1&state=${encodeURIComponent(state)}`), 'http://x');
    const t = new URLSearchParams(back.hash.split('?')[1]).get('google_token');
    assert.ok(t);
    assert.equal((await api('GET', '/api/auth/me', { token: t })).body.user.email, 'newbie@example.com');
    // existing email signs into the same account; bad state / unverified email are refused
    profile = { email: 'demo@codeofx.com', name: 'x', email_verified: true };
    const again = new URL(await hop(`/api/auth/google/callback?code=c2&state=${encodeURIComponent(state)}`), 'http://x');
    assert.equal((await api('GET', '/api/auth/me', { token: new URLSearchParams(again.hash.split('?')[1]).get('google_token') })).body.user.email, 'demo@codeofx.com');
    assert.match(await hop('/api/auth/google/callback?code=c&state=bad'), /google_error/);
    profile = { email: 'x@example.com', email_verified: false };
    assert.match(await hop(`/api/auth/google/callback?code=c3&state=${encodeURIComponent(state)}`), /google_error/);
    // sign-up switched off → unknown emails are refused
    await api('PUT', '/api/admin/google-login', { token: tok.admin, body: { enabled: true, allow_signup: false } });
    profile = { email: 'stranger@example.com', email_verified: true };
    assert.match(await hop(`/api/auth/google/callback?code=c4&state=${encodeURIComponent(state)}`), /google_error/);
  } finally { fake.close(); delete process.env.GOOGLE_OAUTH_TOKEN_URL; }
});

test('UPI / QR billing: admin setup, proof upload, amount check, auto-activate, invoice download, admin revoke', async () => {
  const A = { token: tok.admin };
  // admin sets the UPI ID + QR; bad values are refused
  assert.equal((await api('PUT', '/api/admin/gateways/manual', { ...A, body: { enabled: true, config: { upi_id: 'not a upi' } } })).status, 400);
  assert.equal((await api('PUT', '/api/admin/gateways/manual', { ...A, body: { enabled: true, config: { upi_id: 'shop@okhdfcbank', payee_name: 'Code of X', qr_url: '/uploads/qr.png' } } })).status, 200);
  const reg = await api('POST', '/api/auth/register', { body: { name: 'Upi Payer', email: 'upi.payer@example.com', password: 'Passw0rd!x' } });
  const T = reg.body.token;
  const pj = await api('POST', '/api/projects', { token: T, body: { name: 'UPI Shop' } });
  const pid = pj.body.id ?? pj.body.project?.id;
  const P = { token: T, project: pid };
  const ov = (await api('GET', '/api/billing/overview', P)).body;
  assert.equal(ov.gateways.find((g) => g.key === 'manual').upi.upi_id, 'shop@okhdfcbank');
  const plan = ov.plans.find((p) => p.name === 'Professional');
  const total = plan.pricing.monthly.total;
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const up = async () => (await api('POST', '/api/uploads', { token: T, body: { filename: 'pay.png', mime: 'image/png', data: png } })).body.url;
  const co = await api('POST', '/api/billing/checkout', { ...P, body: { plan_id: plan.id, cycle: 'monthly', gateway: 'manual' } });
  assert.equal(co.status, 200); assert.equal(co.body.upi.upi_id, 'shop@okhdfcbank');
  const id = co.body.payment_id, shot = await up();
  const proof = (b) => api('POST', `/api/billing/payments/${id}/proof`, { ...P, body: b });
  assert.equal((await proof({ screenshot_url: '/uploads/nope.png', amount: total, utr: '123456789012' })).status, 400, 'screenshot must be our own upload');
  assert.equal((await proof({ screenshot_url: shot, amount: total, utr: '12' })).status, 400, 'UTR required');
  // paid too little → not activated, waits for the admin
  const low = await proof({ screenshot_url: shot, amount: total - 100, utr: '123456789012' });
  assert.equal(low.status, 200); assert.equal(low.body.status, 'review');
  assert.equal((await api('GET', '/api/billing/overview', P)).body.current.hasSubscription, false);
  // correct amount → activated at once with an invoice
  const ok = await proof({ screenshot_url: shot, amount: total, utr: '123456789012' });
  assert.equal(ok.body.status, 'paid'); assert.match(ok.body.invoice, /^COX-/);
  assert.equal((await api('GET', '/api/billing/overview', P)).body.current.hasSubscription, true);
  // the same UTR cannot activate a second payment
  const co2 = await api('POST', '/api/billing/checkout', { ...P, body: { plan_id: plan.id, cycle: 'yearly', gateway: 'manual' } });
  const dup = await api('POST', `/api/billing/payments/${co2.body.payment_id}/proof`, { ...P, body: { screenshot_url: await up(), amount: co2.body.amount, utr: '123456789012' } });
  assert.equal(dup.status, 400);
  // invoice downloads as a file and lists the UTR
  const invs = (await api('GET', '/api/billing/invoices', P)).body.invoices;
  const dl = await fetch(`${base}/api/billing/invoices/${invs[0].id}/download`, { headers: { Authorization: `Bearer ${T}`, 'X-Project-Id': String(pid) } });
  assert.match(dl.headers.get('content-disposition'), /attachment; filename="COX-/);
  const html = await dl.text(); assert.match(html, /123456789012/); assert.match(html, /INVOICE/);
  // admin sees the proof, then revokes: plan taken back, invoice void
  const row = (await api('GET', '/api/admin/payments', A)).body.payments.find((x) => x.id === id);
  assert.equal(row.review, 'auto'); assert.equal(row.proof_amount, total);
  assert.equal((await api('POST', `/api/admin/payments/${id}/reject`, { ...A, body: { note: 'Not in bank' } })).status, 200);
  assert.equal((await api('GET', '/api/billing/overview', P)).body.current.hasSubscription, false);
  assert.equal((await api('GET', '/api/billing/invoices', P)).body.invoices.find((i) => i.payment_id === id).status, 'void');
  assert.equal((await api('PUT', '/api/admin/gateways/manual', { ...A, body: { enabled: false } })).status, 200);
});

test('template header media is sent to Meta as a full https:// link (not /uploads/…)', async () => {
  const { buildComponents } = await import('../server/lib/wa.js');
  process.env.PUBLIC_URL = 'https://codeofx.com';
  try {
    const c = buildComponents({ header_type: 'IMAGE', header_media_url: '/uploads/abc.jpg' }, []);
    assert.equal(c[0].parameters[0].image.link, 'https://codeofx.com/uploads/abc.jpg');
    assert.equal(buildComponents({ header_type: 'IMAGE', header_media_url: 'https://x.io/a.jpg' }, [])[0].parameters[0].image.link, 'https://x.io/a.jpg');
  } finally { process.env.PUBLIC_URL = 'http://localhost:0'; }
});

test('Flow Builder: gallery of 72 flows, graph engine (buttons, list, questions, tags, hand-over), live run, demo, API hardening', async () => {
  const { GALLERY, buildFlow } = await import('../server/lib/flow-gallery.js');
  const { execute, cleanGraph } = await import('../server/lib/flowgraph.js');
  assert.equal(GALLERY.length, 72);
  for (const s of GALLERY) assert.ok(buildFlow(s).nodes.length >= 6, s.title);
  const P = { token: tok.demo, project: demoPid };
  const ex = (await api('GET', '/api/flows/examples', P)).body.examples;
  assert.ok(ex.length >= 76 && ex.every((e) => e.graph?.nodes?.length), 'every automation opens in the builder');
  const doc = ex.find((e) => e.title === 'Doctor Appointment');
  assert.equal(doc.category, 'Healthcare'); assert.equal(doc.perks.length, 3);

  // pure interpreter: start → pick a button → answer 3 questions (date is validated) → tag + confirmation
  const g = cleanGraph(doc.graph);
  const env = { vars: { business_name: 'Acme Clinic' }, simulate: true };
  let r = await execute(g, { vars: {} }, null, env);
  assert.equal(r.out[0].kind, 'buttons'); assert.match(r.out[0].text, /Acme Clinic/);
  const first = r.out[0].buttons[0];
  r = await execute(g, r.state, { text: first.title, replyId: first.id }, env);   // option info
  r = await execute(g, r.state, { text: 'Continue', replyId: 'b1' }, env);        // → first question
  assert.equal(r.state.awaiting.kind, 'question');
  r = await execute(g, r.state, { text: 'Asha' }, env);                           // name
  r = await execute(g, r.state, { text: 'banana' }, env);                         // not a date → asked again
  assert.match(r.out[0].text, /date/i); assert.equal(r.state.awaiting.kind, 'question');
  r = await execute(g, r.state, { text: '5 Dec' }, env);
  r = await execute(g, r.state, { text: '4 PM' }, env);
  assert.match(r.out.at(-1).text, /Asha/); assert.match(r.out.at(-1).text, /5 Dec/);
  assert.ok(r.effects.some((e) => e.type === 'add_tag'));
  // unrelated text while waiting for a button is not swallowed forever
  let u = await execute(g, { vars: {} }, null, env);
  for (let i = 0; i < 3; i++) u = await execute(g, u.state, { text: 'what is the weather' }, env);
  assert.ok(u.unhandled, 'falls back to normal automation after 3 misses');

  // rating list branches; hand-over pauses the bot
  const fb = cleanGraph(ex.find((e) => e.title === 'User Satisfaction Bot').graph);
  let k = await execute(fb, { vars: {} }, null, env); assert.equal(k.out[0].kind, 'list');
  k = await execute(fb, k.state, { text: 'Poor', replyId: 'r4' }, env); assert.equal(k.state.awaiting.kind, 'question');
  // validation: too many buttons / bad port edges are rejected or dropped
  assert.throws(() => cleanGraph({ nodes: [{ id: 'a', type: 'text', text: 'x', buttons: [] }, { id: 'a', type: 'text', text: 'y' }] }), /repeated/i);
  assert.equal(cleanGraph({ nodes: [{ id: 'a', type: 'text', text: 'hi', buttons: [{ id: 'b', title: 'x' }, { id: 'c', title: 'y' }, { id: 'd', title: 'z' }, { id: 'e', title: 'w' }] }], edges: [] }).nodes[0].buttons.length, 3);

  // saved flow: builder test endpoint works without sending; a real inbound message runs it for a real contact
  const sim = await api('POST', '/api/flows/simulate', { ...P, body: { graph: doc.graph } });
  assert.equal(sim.status, 200); assert.equal(sim.body.out[0].kind, 'buttons');
  const mk = await api('POST', '/api/flows', { ...P, body: { name: 'Clinic bot', trigger_type: 'keyword', trigger_value: 'zzclinic', graph: doc.graph } });
  assert.equal(mk.status, 200);
  const saved = (await api('GET', '/api/flows', P)).body.flows.find((f) => f.id === mk.body.id);
  assert.equal(saved.legacy, false);
  const { handleInbound, upsertContact } = await import('../server/lib/engine.js');
  const ph = '919000011122';
  upsertContact(demoPid, ph, 'Ravi', 'whatsapp', { quiet: true }); // not a brand-new contact, so the project's own welcome flow stays out of the way
  await handleInbound({ projectId: demoPid, phone: ph, name: 'Ravi', text: 'zzclinic' });
  const sent = () => api('GET', '/api/inbox/conversations', P).then((x) => x.body.conversations.find((c) => c.phone === ph));
  const c1 = await sent(); assert.ok(c1);
  const conv = (await api('GET', `/api/inbox/conversations/${c1.id}`, P)).body.messages;
  const menu = conv.filter((m) => m.direction === 'out').at(-1);
  assert.equal(menu.type, 'interactive'); assert.ok(JSON.parse(menu.payload).buttons.length === 3);
  await handleInbound({ projectId: demoPid, phone: ph, name: 'Ravi', text: JSON.parse(menu.payload).buttons[0].title, replyId: 'b1' });
  const after = (await api('GET', `/api/inbox/conversations/${c1.id}`, P)).body.messages.filter((m) => m.direction === 'out');
  assert.equal(after.length, 2, 'the chosen option sent the next message');
  await api('DELETE', `/api/flows/${mk.body.id}`, P);
});

test('chat actions: reply quotes, reactions both ways, customer edit/delete, delete from panel', async () => {
  const P = { token: tok.demo, project: demoPid };
  const { handleInbound, applyChange } = await import('../server/lib/engine.js');
  const ph = '919000033344';
  const c = await handleInbound({ projectId: demoPid, phone: ph, name: 'Meena', text: 'zq first', waId: 'wamid.IN1' });
  const conv = async () => (await api('GET', `/api/inbox/conversations/${c.id}`, P)).body.messages;
  const newest = async () => (await api('GET', '/api/inbox/version', P)).body.inbound;
  const before = await newest(); assert.ok(before > 0);
  await handleInbound({ projectId: demoPid, phone: ph, text: 'zq ping', waId: 'wamid.IN2' });
  assert.ok(await newest() > before, 'a customer message raises the sound marker');
  const first = (await conv()).find((m) => m.body === 'zq first');
  const sent = await api('POST', `/api/inbox/conversations/${c.id}/messages`, { ...P, body: { text: 'zq answer', reply_to: first.id } });
  assert.equal(sent.status, 200);
  const mine = (await conv()).find((m) => m.id === sent.body.message.id);
  assert.equal(mine.quote.body, 'zq first');
  assert.equal((await api('POST', `/api/inbox/messages/${first.id}/reaction`, { ...P, body: { emoji: 'abc' } })).status, 400);
  assert.equal((await api('POST', `/api/inbox/messages/${first.id}/reaction`, { ...P, body: { emoji: '👍' } })).status, 200);
  applyChange(demoPid, { type: 'reaction', reaction: { message_id: 'wamid.IN1', emoji: '❤️' } });
  let m = (await conv()).find((x) => x.id === first.id);
  assert.deepEqual([m.reaction, m.peer_reaction], ['👍', '❤️']);
  applyChange(demoPid, { type: 'edit', edit: { original_message_id: 'wamid.IN1', message: { type: 'text', text: { body: 'zq changed' } } } });
  m = (await conv()).find((x) => x.id === first.id); assert.equal(m.body, 'zq changed'); assert.ok(m.edited_at);
  applyChange(demoPid, { type: 'revoke', revoke: { original_message_id: 'wamid.IN1' } });
  const after = await conv();
  assert.equal(after.find((x) => x.id === first.id).body, null);
  assert.equal(after.find((x) => x.id === mine.id).quote.body, null);
  assert.equal((await api('DELETE', `/api/inbox/messages/${mine.id}`, { token: tok.demo, project: emptyPid })).status, 404);
  assert.equal((await api('DELETE', `/api/inbox/messages/${mine.id}`, { token: tok.viewer, project: demoPid })).status, 403);
  assert.equal((await api('DELETE', `/api/inbox/messages/${mine.id}`, P)).status, 200);
  assert.ok(!(await conv()).some((x) => x.id === mine.id));
});

test('push: RFC 8291 vector, only browser push services, customer message reaches subscribed team devices', async () => {
  const { encryptPayload, validEndpoint, vapidHeader, vapidKeys } = await import('../server/lib/push.js');
  const body = encryptPayload({ p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    Buffer.from('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24', 'base64url').toString(), { privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', salt: 'DGv6ra1nlYgDCS1FRnbzlw' });
  assert.equal(body.length, 144);
  assert.ok(body.toString('base64url').endsWith('pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'));

  // the signature checks out against the public key the browser is given
  const keys = vapidKeys(), pub = Buffer.from(keys.publicKey, 'base64url');
  const [, jwt] = vapidHeader('https://fcm.googleapis.com/fcm/send/x').match(/t=([^,]+)/);
  const [a, b, sig] = jwt.split('.');
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${a}.${b}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));

  for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/x', 'https://fcm.googleapis.com:8443/x']) assert.equal(validEndpoint(bad), false, bad);

  const dev = crypto.createECDH('prime256v1'); dev.generateKeys();
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/device-1', keys: { p256dh: dev.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
  assert.equal((await api('POST', '/api/push/subscribe', { body: sub })).status, 401);
  assert.equal((await api('POST', '/api/push/subscribe', { token: tok.demo, body: { ...sub, endpoint: 'https://evil.com/x' } })).status, 400);
  assert.equal((await api('POST', '/api/push/subscribe', { token: tok.demo, body: sub })).status, 200);

  const real = globalThis.fetch, calls = [];
  let status = 201;
  globalThis.fetch = (u, o) => (String(u).startsWith('https://fcm.googleapis.com') ? (calls.push([u, o]), Promise.resolve(new Response(null, { status }))) : real(u, o));
  try {
    const { handleInbound } = await import('../server/lib/engine.js');
    const wait = () => new Promise((r) => setTimeout(r, 150));
    await handleInbound({ projectId: demoPid, phone: '919000055566', name: 'Pushy', text: 'zq push' }); await wait();
    assert.equal(calls.length, 1); assert.match(calls[0][1].headers.Authorization, /^vapid t=/);
    await handleInbound({ projectId: emptyPid, phone: '919000055566', text: 'zq other' }); await wait();
    const afterOther = calls.length; // the demo user owns that project too
    assert.ok(afterOther >= 1);
    // another user cannot remove my device; a device the push service says is gone is forgotten
    await api('POST', '/api/push/unsubscribe', { token: tok.agent, body: { endpoint: sub.endpoint } });
    status = 410; await handleInbound({ projectId: demoPid, phone: '919000055566', text: 'zq gone' }); await wait();
    assert.equal(calls.length, afterOther + 1);
    await handleInbound({ projectId: demoPid, phone: '919000055566', text: 'zq after' }); await wait();
    assert.equal(calls.length, afterOther + 1);
  } finally { globalThis.fetch = real; }
});

test('customer sticker and voice note are downloaded from Meta, shown in the chat and served in pieces', async () => {
  const P = { token: tok.demo, project: demoPid };
  const { handleInbound } = await import('../server/lib/engine.js');
  const wa = await import('../server/lib/wa.js');
  const real = globalThis.fetch, asked = [];
  let broken = false, host = 'https://lookaside.fbsbx.com/f';
  globalThis.fetch = (u, o) => {
    const s = String(u);
    if (s.startsWith('https://graph.facebook.com')) { asked.push(s); return Promise.resolve(Response.json({ url: host, mime_type: s.includes('777') ? 'audio/ogg; codecs=opus' : 'image/webp', file_size: 10 })); }
    if (s.startsWith('https://lookaside.fbsbx.com')) return Promise.resolve(broken ? new Response(null, { status: 500 }) : new Response(Buffer.from('0123456789')));
    return real(u, o);
  };
  try {
    const wait = () => new Promise((r) => setTimeout(r, 200));
    const c = await handleInbound({ projectId: demoPid, phone: '919000077788', name: 'Media', text: '[sticker]', type: 'image', waId: 'wamid.ST1', media: { id: '555', kind: 'sticker' }, preview: '💟 Sticker' });
    await wait();
    broken = true;
    await handleInbound({ projectId: demoPid, phone: '919000077788', text: '[audio]', type: 'audio', waId: 'wamid.AU1', media: { id: '777', kind: 'audio', voice: true }, preview: '🎤 Voice message' });
    await wait();
    const conv = async () => (await api('GET', `/api/inbox/conversations/${c.id}`, P)).body.messages.filter((m) => m.direction === 'in');
    let [st, au] = await conv();
    assert.match(st.media_url, /^\/uploads\/\w+\.webp$/); assert.equal(au.media_url, null);
    broken = false;
    assert.equal((await api('POST', `/api/inbox/messages/${au.id}/media`, P)).status, 200);
    [, au] = await conv(); assert.match(au.media_url, /\.ogg$/);
    const part = await real(base + au.media_url, { headers: { Range: 'bytes=2-5' } });
    assert.equal(part.status, 206); assert.equal(await part.text(), '2345'); assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
    assert.equal((await real(base + au.media_url, { headers: { Range: 'bytes=50-' } })).status, 416);
    host = 'https://evil.example.com/f'; // the token is never sent anywhere but Meta
    await assert.rejects(() => wa.downloadMedia({ access_token: 'x' }, '1'), /unexpected file address/);
  } finally { globalThis.fetch = real; }
});

test('voice note: recorded audio goes to WhatsApp as an OGG voice message', async () => {
  const P = { token: tok.demo, project: demoPid };
  const { handleInbound } = await import('../server/lib/engine.js');
  const c = await handleInbound({ projectId: demoPid, phone: '919000099900', name: 'Voice', text: 'zq voice', waId: 'wamid.V1' });
  const up = await api('POST', '/api/uploads', { ...P, body: { filename: 'v.ogg', mime: 'audio/ogg', data: Buffer.from('OggS-test').toString('base64'), projectId: demoPid } });
  const r = await api('POST', `/api/inbox/conversations/${c.id}/messages`, { ...P, body: { media_url: up.body.url, type: 'audio', voice: true, text: 'ignored' } });
  assert.equal(r.status, 200); assert.equal(r.body.message.body, null); assert.equal(JSON.parse(r.body.message.payload).media.voice, true);
  const wa = await import('../server/lib/wa.js'), real = globalThis.fetch, sent = [];
  globalThis.fetch = async (u, o) => { sent.push([String(u), o?.body]); return Response.json(String(u).endsWith('/media') ? { id: 'M9' } : { messages: [{ id: 'w' }] }); };
  try { await wa.sendMedia({ access_token: 'x', phone_number_id: '9' }, '91', 'audio', `https://x.test${up.body.url}`, null, {}, true); } finally { globalThis.fetch = real; }
  assert.deepEqual(JSON.parse(sent.at(-1)[1]).audio, { id: 'M9', voice: true });
});

test('voice note: WebM recording is re-packed into OGG', async () => {
  const { webmToOgg } = await import('../public/js/ogg.js');
  const el = (id, data) => Buffer.concat([Buffer.from(id, 'hex'), Buffer.from([0x80 | data.length]), data]);
  const head = Buffer.concat([Buffer.from('OpusHead'), Buffer.from([1, 1, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0])]);
  const block = el('a3', Buffer.from([0x81, 0, 0, 0x80, 0xf8, 1, 2])); // one 20 ms packet
  const open = (id) => Buffer.from(`${id}01ffffffffffffff`, 'hex'); // browsers leave these sizes open
  const ogg = Buffer.from(webmToOgg(Buffer.concat([open('18538067'), el('1654ae6b', el('ae', el('63a2', head))), open('1f43b675'), block, block])));
  assert.equal(ogg.toString('latin1').split('OggS').length - 1, 3);
  assert.ok(ogg.includes('OpusHead') && ogg.includes('OpusTags'));
  assert.throws(() => webmToOgg(Buffer.from('nonsense')), /no sound/);
});
