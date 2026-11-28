import { get, put } from '../api.js';
import { h, mount, btn, input, passwordField, field, pageHead, toast, loading, notice, toggle, badge, copyText } from '../ui.js';

// Admin → Google Login: paste the Google OAuth Client ID + Client Secret to switch on "Continue with Google".
export default async function render(box) {
  mount(box, loading());
  let { config: c } = await get('/api/admin/google-login');
  const m = { enabled: c.enabled, client_id: c.client_id, secret: '', allow_signup: c.allow_signup };
  const link = (url, label) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', style: { fontWeight: 700 } }, label);
  const copyRow = (v) => h('div', { class: 'gl-copy' }, h('code', {}, v), btn('Copy', { size: 'sm', onClick: () => copyText(v, 'Copied') }));
  const draw = () => {
    const cid = input({ value: m.client_id, placeholder: '1234567890-abc123.apps.googleusercontent.com', autocomplete: 'off', spellcheck: 'false', onInput: (e) => (m.client_id = e.target.value) });
    const sec = passwordField({ placeholder: c.has_secret ? `Saved ${c.secret}. Paste a new one to replace it` : 'GOCSPX-…', autocomplete: 'off', onInput: (e) => (m.secret = e.target.value) });
    mount(box, pageHead({ title: 'Google Login', subtitle: 'Let customers sign in or sign up with their Google account. You need a free Client ID and Client Secret from Google.', tutorial: null, actions: [btn('Save', { kind: 'primary', icon: 'check', onClick: async () => {
      const r = await put('/api/admin/google-login', { enabled: m.enabled, client_id: m.client_id, secret: m.secret, allow_signup: m.allow_signup });
      c = r.config; m.secret = ''; m.enabled = c.enabled; toast(c.enabled ? 'Google login is ON' : 'Saved', 'ok'); draw();
    } })] }),
      c.ready ? notice('ok', h('b', {}, 'Google login is live. '), 'The “Continue with Google” button shows on the sign-in and sign-up pages.') : notice('warn', 'Not live yet: add the Client ID and Client Secret below, then switch it on.'),
      h('div', { class: 'grid g2' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'Credentials'), badge(c.ready ? 'On' : 'Off', c.ready ? 'ok' : '')), h('div', { class: 'card-b' },
          field('Google Client ID', cid), field('Google Client Secret', sec, { hint: 'Stored encrypted. It is never shown again after saving.' }),
          toggle(m.enabled, (v) => (m.enabled = v), 'Turn on “Continue with Google”'), h('div', { style: { height: '10px' } }),
          toggle(m.allow_signup, (v) => (m.allow_signup = v), 'Let new people create an account with Google (off = existing users only)'))),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, h('h2', {}, 'How to get them (5 minutes)')), h('div', { class: 'card-b' },
          h('ol', { class: 'gl-steps' },
            h('li', {}, 'Open ', link('https://console.cloud.google.com/apis/credentials', 'Google Cloud Console → Credentials'), ' and pick or create a project.'),
            h('li', {}, 'First time only: open ', link('https://console.cloud.google.com/auth/branding', 'OAuth consent screen'), ', choose External, fill the app name and your email, then publish the app.'),
            h('li', {}, 'Click ', h('b', {}, 'Create credentials → OAuth client ID'), ', type ', h('b', {}, 'Web application'), '.'),
            h('li', {}, 'Under ', h('b', {}, 'Authorised JavaScript origins'), ' add:'), copyRow(c.origin),
            h('li', {}, 'Under ', h('b', {}, 'Authorised redirect URIs'), ' add exactly:'), copyRow(c.redirect_uri),
            h('li', {}, 'Create, then copy the ', h('b', {}, 'Client ID'), ' and ', h('b', {}, 'Client secret'), ' into the boxes on the left and press Save.')),
          h('p', { class: 'muted small', style: { marginTop: '12px' } }, 'The redirect address must match exactly, including https and no trailing slash. If your site address is wrong here, set PUBLIC_URL on the server.')))));
  };
  draw();
}
