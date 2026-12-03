// Admin → Mobile App: upload the APK users download from Settings → Mobile App.
import { get, put, del, store } from '../api.js';
import { h, mount, btn, input, textarea, field, pageHead, toast, confirmDialog, loading } from '../ui.js';
import { sizeText } from './mobile-app.js';

export default async function render(box) {
  mount(box, loading());
  let { app } = await get('/api/mobile-app');
  draw();
  function draw() {
    const m = { version: app.version || '', link: app.link || '', notes: app.notes || '' };
    const bar = h('div', { class: 'progress hidden' }, h('i', { style: { width: '0%' } })), status = h('div', { class: 'small muted' });
    const file = h('input', { type: 'file', accept: '.apk,application/vnd.android.package-archive', class: 'hidden', onChange: () => upload(file.files[0]) });
    const ver = input({ value: m.version, placeholder: 'e.g. 1.0', onInput: (e) => (m.version = e.target.value) });
    function upload(f) {
      if (!f) return;
      if (!/\.apk$/i.test(f.name)) return toast('Choose an .apk file', 'err');
      const x = new XMLHttpRequest();
      x.open('POST', `/api/admin/mobile-app/upload?version=${encodeURIComponent(m.version)}`);
      x.setRequestHeader('Content-Type', 'application/octet-stream'); x.setRequestHeader('Authorization', `Bearer ${store.token}`);
      bar.classList.remove('hidden');
      x.upload.onprogress = (e) => { if (!e.lengthComputable) return; const p = Math.round((e.loaded / e.total) * 100); bar.firstChild.style.width = `${p}%`; status.textContent = `Uploading ${p}%`; };
      const failed = (msg) => { bar.classList.add('hidden'); status.textContent = ''; file.value = ''; toast(msg, 'err'); };
      x.onload = () => { let r = {}; try { r = JSON.parse(x.responseText); } catch { /* not JSON */ } if (x.status !== 200) return failed(r.error || `Upload failed (${x.status})`); app = r.app; toast('App uploaded', 'ok'); draw(); };
      x.onerror = () => failed('Upload failed. Check your connection and try again.');
      x.send(f);
    }
    mount(box, pageHead({ title: 'Mobile App', subtitle: 'Users download this from Settings → Mobile App.' }),
      h('div', { class: 'card' }, h('div', { class: 'card-b col gap-12' },
        app.url ? h('div', {}, h('b', {}, 'Current APK: '), h('a', { href: app.url, download: 'chat-app.apk' }, 'download'), ` · ${sizeText(app.size)}${app.version ? ` · version ${app.version}` : ''}`) : h('div', { class: 'muted' }, 'No APK uploaded yet.'),
        field('Version', ver),
        h('div', { class: 'row wrap' }, btn(app.url ? 'Upload new APK' : 'Upload APK', { kind: 'primary', icon: 'upload', onClick: () => file.click() }),
          app.url ? btn('Remove APK', { icon: 'trash', kind: 'danger', onClick: async () => { if (await confirmDialog({ title: 'Remove the app?', message: 'Users will no longer be able to download it.', confirmLabel: 'Remove', danger: true })) { app = (await del('/api/admin/mobile-app')).app; draw(); } } }) : null),
        file, bar, status,
        field('Or a download link (Play Store, Drive …)', input({ value: m.link, placeholder: 'https://', onInput: (e) => (m.link = e.target.value) }), { hint: 'Used only when no APK is uploaded.' }),
        field('Note shown to users (optional)', textarea({ value: m.notes, rows: 3, onInput: (e) => (m.notes = e.target.value) })),
        h('div', {}, btn('Save details', { icon: 'check', onClick: async () => { app = (await put('/api/admin/mobile-app', m)).app; toast('Saved', 'ok'); draw(); } })))));
  }
}
