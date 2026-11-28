import { get, post, put, del, store } from '../api.js';
import { S, can, navigate, hooks } from '../state.js';
import { h, mount, avatar, btn, input, passwordField, textarea, field, pageHead, toast, openModal, loading, notice, badge, cap } from '../ui.js';

export default async function render({ el }) {
  mount(el, loading());
  const { project } = await get('/api/project');
  const full = await get('/api/projects', { noProject: true });
  const p = full.projects.find((x) => x.id === project.id) || project;
  const canEdit = can('settings.manage');
  const name = input({ value: p.name, disabled: !canEdit }), desc = textarea({ value: p.description || '', disabled: !canEdit, rows: 2 }), cc = input({ value: S.project.default_country_code || '91', disabled: !canEdit, style: { maxWidth: '100px' } });
  const pn = input({ value: S.user.name, autocomplete: 'name' }), pp = input({ value: S.user.phone || '', inputmode: 'tel', autocomplete: 'tel', placeholder: 'e.g. 9876543210' });
  const cur = passwordField({ autocomplete: 'new-password' }), nw = passwordField({ autocomplete: 'new-password' });
  let pick = S.user.avatar || null;
  const prevBox = h('div', { class: 'av-now' }), grid = h('div', { class: 'av-grid', role: 'radiogroup', 'aria-label': 'Choose your avatar' });
  const drawAv = () => {
    mount(prevBox, avatar({ ...S.user, avatar: pick }, 'xl'), h('div', {}, h('b', {}, S.user.name), h('div', { class: 'muted small' }, pick ? 'Your selected avatar' : 'No avatar chosen: your initials are shown')));
    mount(grid, Array.from({ length: 10 }, (_, k) => `av${k + 1}`).map((id) => h('button', { type: 'button', class: `av-opt${pick === id ? ' on' : ''}`, role: 'radio', 'aria-checked': String(pick === id), 'aria-label': `Avatar ${id.slice(2)}`, onClick: () => { pick = id; drawAv(); } }, h('img', { src: `/brand/avatars/${id}.svg`, alt: '' }))),
      h('button', { type: 'button', class: `av-opt none${!pick ? ' on' : ''}`, 'aria-label': 'Use my initials', title: 'Use my initials', onClick: () => { pick = null; drawAv(); } }, 'Aa'));
  };
  drawAv();
  mount(el, pageHead({ title: 'My Profile', subtitle: 'Your avatar, profile details, password and project settings.', tutorial: 'settings-general' }),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Project'), badge(cap(S.role), 'info')), h('div', { class: 'card-b' }, field('Project name', name), field('Description', desc), field('Default country code', cc, { hint: 'Applied to phone numbers entered without a country code.' }),
        canEdit ? btn('Save project', { kind: 'primary', onClick: async () => { await put('/api/project', { name: name.value, description: desc.value, default_country_code: cc.value }); await hooks.reloadProject(); toast('Project saved', 'ok'); } }) : notice('info', 'Only people with the settings permission can edit the project.'))),
      h('div', { class: 'col gap-16' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Profile picture')), h('div', { class: 'card-b' }, prevBox, h('div', { class: 'small muted', style: { margin: '12px 0 8px' } }, 'Pick an avatar, then press Save profile below.'), grid)),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'My profile')), h('div', { class: 'card-b' }, field('Name', pn), field('Phone', pp), field('Email', input({ value: S.user.email, disabled: true })),
          btn('Save profile', { kind: 'primary', onClick: async () => { const r = await put('/api/auth/profile', { name: pn.value, phone: pp.value, avatar: pick }); S.user = { ...S.user, ...r.user }; hooks.refreshStatus(); toast('Profile saved', 'ok'); } }))),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Change password')), h('div', { class: 'card-b' }, field('Current password', cur), field('New password', nw, { hint: 'At least 8 characters.' }),
          btn('Update password', { kind: 'primary', onClick: async () => { await post('/api/auth/change-password', { current_password: cur.value, new_password: nw.value }); cur.value = nw.value = ''; toast('Password updated', 'ok'); } }))))),
    S.role === 'owner' ? h('div', { class: 'card mt-lg', style: { marginTop: '16px', borderColor: 'var(--bad-line)' } }, h('div', { class: 'card-h' }, h('h2', { style: { color: 'var(--bad)' } }, 'Delete project')), h('div', { class: 'card-b row' }, h('p', { class: 'grow muted', style: { margin: 0 } }, 'Permanently deletes this project with all its contacts, templates, messages and billing history. This cannot be undone.'),
      btn('Delete project', { kind: 'danger', onClick: () => { const c = input({ placeholder: p.name }); openModal({ title: 'Delete project', body: h('div', {}, notice('bad', 'This permanently deletes everything in the project.'), h('div', { class: 'mt' }), field(`Type “${p.name}” to confirm`, c)), actions: [{ label: 'Cancel' }, { label: 'Delete forever', danger: true, onClick: async () => { await del('/api/project', { confirm_name: c.value }); store.projectId = null; S.project = null; toast('Project deleted'); navigate('/projects'); } }] }); } }))) : null);
}
