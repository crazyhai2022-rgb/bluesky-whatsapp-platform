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
  tok.demo = await login('demo@blueskyagency.site', 'Demo@12345');
  tok.agent = await login('agent@blueskyagency.site', 'Agent@12345');
  tok.viewer = await login('viewer@blueskyagency.site', 'Viewer@12345');
  tok.admin = await login('admin@blueskyagency.site', 'ChangeMe@123');
});
after(() => { server?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

let demoPid, emptyPid;

test('auth: wrong password rejected, valid login works, protected routes need a token', async () => {
  assert.equal((await api('POST', '/api/auth/login', { body: { email: 'demo@blueskyagency.site', password: 'nope' } })).status, 401);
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
  assert.equal(dash.setup.steps[0].done, true);
  assert.equal(dash.setup.current, 1);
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
  const starter = plans.find((p) => p.name === 'Growth'); // demo project is on Growth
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
  const growth = ov.plans.find((p) => p.name === 'Growth');
  assert.equal(growth.pricing.monthly.total, 1178.82, '999 + 18% GST');
  assert.equal(growth.pricing.monthly.tax, 179.82);
  assert.equal((await api('POST', '/api/billing/activate-free', { ...P, body: { plan_id: growth.id, trial: true } })).status, 400, 'no trial on a plan with trial_days=0');
  assert.equal((await api('POST', '/api/billing/checkout', { ...P, body: { plan_id: growth.id, cycle: 'monthly', gateway: 'cashfree' } })).status, 400, 'disabled gateway');
  const co = await api('POST', '/api/billing/checkout', { ...P, body: { plan_id: growth.id, cycle: 'monthly', gateway: 'razorpay' } });
  assert.equal(co.body.mode, 'test');
  assert.equal((await api('POST', '/api/billing/confirm', { ...P, body: { payment_id: co.body.payment_id, outcome: 'failure' } })).body.status, 'failed');
  const co2 = await api('POST', '/api/billing/checkout', { ...P, body: { plan_id: growth.id, cycle: 'yearly', gateway: 'razorpay' } });
  const ok = await api('POST', '/api/billing/confirm', { ...P, body: { payment_id: co2.body.payment_id } });
  assert.equal(ok.body.status, 'paid'); assert.match(ok.body.invoice, /^BSA-\d{4}-\d{5}$/);
  const after = (await api('GET', '/api/billing/overview', P)).body;
  assert.equal(after.current.plan.name, 'Growth'); assert.equal(after.current.hasSubscription, true);
  assert.equal((await api('GET', '/api/dashboard', P)).body.setup.steps[2].done, true);
  const inv = (await api('GET', '/api/billing/invoices', P)).body.invoices;
  assert.equal(inv.length, 1);
  assert.equal((await api('GET', `/api/billing/invoices/${inv[0].id}`, P)).body.invoice.plan_name, 'Growth');
  // agents cannot buy plans
  assert.equal((await api('POST', '/api/billing/checkout', { token: tok.agent, project: demoPid, body: { plan_id: growth.id, cycle: 'monthly', gateway: 'razorpay' } })).status, 403);
  // trials only when the admin sets trial_days on a plan
  const pro = (await api('GET', '/api/admin/plans', { token: tok.admin })).body.plans.find((p) => p.name === 'Pro');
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
  await api('PUT', '/api/admin/settings', { token: tok.admin, body: { brand_name: 'BlueSky Agency', accent_color: '#1f6feb', white_label: false } });
  const users = (await api('GET', '/api/admin/users', { token: tok.admin })).body.users;
  assert.ok(users.length >= 5);
  const demoU = users.find((u) => u.email === 'demo@blueskyagency.site');
  assert.equal((await api('PUT', `/api/admin/users/${demoU.id}`, { token: tok.admin, body: { status: 'suspended' } })).status, 200);
  assert.equal((await api('POST', '/api/auth/login', { body: { email: 'demo@blueskyagency.site', password: 'Demo@12345' } })).status, 403);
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
  assert.equal((await api('POST', '/api/v1/messages', { headers: { Authorization: 'Bearer bsa_live_wrong' }, body: { to: c.phone, text: 'x' } })).status, 401);
});

test('AI bot: key required to enable, test endpoint works in sandbox, fallback replies when no rule matches', async () => {
  const P = { token: tok.demo, project: demoPid };
  assert.equal((await api('PUT', '/api/settings/ai', { ...P, body: { enabled: true } })).status, 400);
  // earlier tests left an "any message" flow behind; flows take priority over AI, so remove it
  for (const f of (await api('GET', '/api/flows', P)).body.flows.filter((x) => x.trigger_type === 'any_message')) await api('DELETE', `/api/flows/${f.id}`, P);
  const s = await api('PUT', '/api/settings/ai', { ...P, body: { enabled: true, api_key: 'MOCK_ai_key', business_name: 'Demo Store' } });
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
  assert.match(me.body.code, /^BSA-[A-Z]{3}-[A-Z0-9]{6}$/);
  assert.equal(me.body.rate, 20);
  // a friend signs up with the code
  const reg = await api('POST', '/api/auth/register', { body: { name: 'Friend Person', email: 'friend@example.com', password: 'longenough1', ref: me.body.code } });
  assert.equal(reg.status, 200);
  const proj = await api('POST', '/api/projects', { token: reg.body.token, body: { name: 'Friend Co' } });
  const fp = { token: reg.body.token, project: proj.body.project.id };
  let ref = (await api('GET', '/api/referral', { token: tok.demo })).body;
  assert.equal(ref.stats.referred, 1); assert.equal(ref.stats.paid, 0); assert.equal(ref.wallet, 0);
  // self-referral and unknown codes are ignored
  assert.equal((await api('POST', '/api/auth/register', { body: { name: 'Nobody', email: 'nobody@example.com', password: 'longenough1', ref: 'BSA-XXX-NOPE00' } })).status, 200);
  // friend pays for Growth yearly (₹9,999 + GST): referrer earns 20% of the pre-tax amount
  const growth = (await api('GET', '/api/billing/overview', fp)).body.plans.find((p) => p.name === 'Growth');
  const co = await api('POST', '/api/billing/checkout', { ...fp, body: { plan_id: growth.id, cycle: 'yearly', gateway: 'razorpay' } });
  assert.equal((await api('POST', '/api/billing/confirm', { ...fp, body: { payment_id: co.body.payment_id } })).body.status, 'paid');
  ref = (await api('GET', '/api/referral', { token: tok.demo })).body;
  assert.equal(ref.stats.paid, 1); assert.equal(ref.wallet, 1999.8); assert.equal(ref.activity[0].type, 'referral');
  // a second payment by the friend does not pay the referrer again
  const co2 = await api('POST', '/api/billing/checkout', { ...fp, body: { plan_id: growth.id, cycle: 'monthly', gateway: 'razorpay' } });
  await api('POST', '/api/billing/confirm', { ...fp, body: { payment_id: co2.body.payment_id } });
  assert.equal((await api('GET', '/api/referral', { token: tok.demo })).body.wallet, 1999.8);
  // the referrer spends the wallet on a partial payment, then wallet balance drops
  const P = { token: tok.demo, project: emptyPid };
  const pro = (await api('GET', '/api/billing/overview', P)).body.plans.find((p) => p.name === 'Pro');
  const w = await api('POST', '/api/billing/checkout', { ...P, body: { plan_id: pro.id, cycle: 'monthly', gateway: 'razorpay', use_wallet: true } });
  assert.equal(w.body.wallet_used, 1999.8);
  assert.equal(w.body.amount, Math.round((2499 * 1.18 - 1999.8) * 100) / 100);
  assert.equal((await api('POST', '/api/billing/confirm', { ...P, body: { payment_id: w.body.payment_id } })).body.status, 'paid');
  assert.equal((await api('GET', '/api/referral', { token: tok.demo })).body.wallet, 0);
  const inv = (await api('GET', '/api/billing/invoices', P)).body;
  assert.equal(inv.invoices[0].total, Math.round(2499 * 1.18 * 100) / 100, 'invoice shows the full amount');
  assert.ok(inv.history.length >= 1);
});
