import { get, post, put, del } from '../api.js';
import { S } from '../state.js';
import { h, mount, icon, btn, input, select, field, pageHead, toast, openModal, confirmDialog, empty, loading, badge, notice, check, avatar, fmtDate, copyField, cap } from '../ui.js';

const ROLE_INFO = { owner: 'Full control, including billing and team', admin: 'Everything except billing', agent: 'Inbox, contacts, orders and logs', viewer: 'Read-only access' };

export default async function render({ el }) {
  const box = h('div');
  mount(el, pageHead({ title: 'Role Management', subtitle: 'Set up your team in 3 steps: create agents, assign roles, and set permissions.', tutorial: 'team', actions: [btn('Create Agent', { kind: 'primary', icon: 'userplus', onClick: () => invite(load) })] }), box);
  async function load() {
    mount(box, loading());
    const d = await get('/api/team');
    const agents = d.members.filter((m) => m.role !== 'owner').length, customised = d.members.some((m) => m.custom);
    const n = agents === 0 ? 0 : customised || agents ? 2 : 1;
    const steps = h('div', { class: 'card mb' }, h('div', { class: 'card-b' }, h('div', { class: 'steps', role: 'list' }, [['Create Agent', 'Invite a teammate by email'], ['Assign Permissions', 'Pick a role, fine-tune access'], ['All Done', 'They sign in and start working']].map(([t, sub], i) => h('div', { class: `step ${i < n ? 'done' : i === n ? 'current' : ''}`, role: 'listitem' }, h('div', { class: 'dot' }, i < n ? icon('check', 'sm') : i + 1), h('b', {}, t), h('span', {}, sub))))));
    mount(box, steps, d.limit >= 0 ? (agents >= d.limit ? notice('warn', h('div', { class: 'row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' } }, h('span', {}, d.limit === 0 ? 'Team members are not included in your current plan.' : `Your plan includes ${d.limit} team member(s) and you have used all of them.`, ' Upgrade to add your team.'), btn('Upgrade plan', { kind: 'primary', size: 'sm', icon: 'zap', onClick: () => { location.hash = '#/subscription'; } }))) : notice('info', `Your plan includes ${d.limit} team member(s). You have ${agents}.`)) : null, h('div', { class: 'mb' }),
      h('div', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, ['Member', 'Role', 'Access', 'Last sign-in', 'Status', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, d.members.map((m) => h('tr', {}, h('td', {}, h('div', { class: 'row' }, avatar(m, 'sm'), h('div', {}, h('b', {}, m.name, m.id === S.user.id ? ' (you)' : ''), h('div', { class: 'small muted' }, m.email)))), h('td', {}, badge(cap(m.role), m.role === 'owner' ? 'info' : '')),
          h('td', { class: 'small muted' }, m.custom ? `Custom: ${m.permissions.length} permissions` : ROLE_INFO[m.role]), h('td', { class: 'muted' }, m.last_login_at ? fmtDate(m.last_login_at) : 'Never'), h('td', {}, badge(cap(m.status), m.status === 'active' ? 'ok' : 'bad')),
          h('td', {}, m.role !== 'owner' ? h('div', { class: 'row' }, btn('Permissions', { size: 'sm', icon: 'shield', onClick: () => perms(m, d, load) }), btn('', { icon: 'trash', kind: 'icon ghost', aria: `Remove ${m.name}`, onClick: async () => { if (await confirmDialog({ title: 'Remove member', message: `Remove ${m.name} from this project? Their conversations are unassigned.`, confirmLabel: 'Remove', danger: true })) { await del(`/api/team/${m.id}`); load(); } } })) : null)))))),
      h('div', { class: 'card mt-lg', style: { marginTop: '16px' } }, h('div', { class: 'card-h' }, h('h2', {}, 'What each role can do')), h('div', { class: 'table-wrap' }, h('table', { class: 't' }, h('thead', {}, h('tr', {}, [h('th', {}, 'Permission'), ...['owner', 'admin', 'agent', 'viewer'].map((r) => h('th', { class: 'center' }, cap(r)))])),
        h('tbody', {}, Object.entries(d.permissions).map(([k, label]) => h('tr', {}, h('td', {}, label), ['owner', 'admin', 'agent', 'viewer'].map((r) => h('td', { class: 'center' }, d.role_defaults[r].includes(k) ? icon('check', 'sm') : h('span', { class: 'muted' }, '—')))))))))));
  }
  await load();
}

function invite(done) {
  const name = input({ placeholder: 'Full name' }), email = input({ type: 'email', placeholder: 'name@company.com' }), role = select([['agent', 'Agent: inbox, contacts, orders, logs'], ['admin', 'Admin: everything except billing'], ['viewer', 'Viewer: read-only']], 'agent'), pw = input({ placeholder: 'Leave blank to generate one' });
  openModal({ title: 'Invite team member', body: h('div', {}, field('Name', name), field('Email', email), field('Role', role), field('Temporary password', pw, { hint: 'New people sign in with their email and this password. Existing users are simply added to the project.' })),
    actions: [{ label: 'Cancel' }, { label: 'Add member', primary: true, onClick: async () => {
      const r = await post('/api/team', { name: name.value, email: email.value, role: role.value, password: pw.value || undefined }); done();
      if (r.temp_password) openModal({ title: 'Member added', body: h('div', {}, notice('warn', r.note), h('div', { class: 'lbl mt' }, 'Email'), copyField(email.value), h('div', { class: 'lbl mt' }, 'Temporary password'), copyField(r.temp_password)), actions: [{ label: 'Done', primary: true }] }); else toast(r.note, 'ok');
    } }] });
}

function perms(m, d, done) {
  const sel = new Set(m.permissions), role = select([['admin', 'Admin'], ['agent', 'Agent'], ['viewer', 'Viewer']], m.role);
  const list = h('div', { class: 'col' }), draw = () => mount(list, Object.entries(d.permissions).map(([k, label]) => check(label, sel.has(k), (v) => (v ? sel.add(k) : sel.delete(k)))));
  draw();
  const apply = () => { sel.clear(); d.role_defaults[role.value].forEach((p) => sel.add(p)); draw(); };
  role.addEventListener('change', apply);
  openModal({ title: `Permissions: ${m.name}`, body: h('div', {}, field('Role (sets the defaults)', role), h('div', { class: 'lbl mb' }, 'Fine-tune access'), list), actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: async () => {
    const isDefault = d.role_defaults[role.value].length === sel.size && d.role_defaults[role.value].every((p) => sel.has(p));
    await put(`/api/team/${m.id}`, { role: role.value, permissions: isDefault ? null : [...sel] }); toast('Permissions saved', 'ok'); done();
  } }] });
}
