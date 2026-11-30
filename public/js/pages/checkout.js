import { post, store, uploadFile } from '../api.js';
import { S } from '../state.js';
import { h, mount, icon, btn, input, toast, copyText, money, cap } from '../ui.js';

// Download an invoice (needs the sign-in header, so it goes through fetch instead of a plain link).
export async function downloadInvoice(inv) {
  const res = await fetch(`/api/billing/invoices/${inv.id}/download`, { headers: { Authorization: `Bearer ${store.token}`, 'X-Project-Id': String(S.project.id) } });
  if (!res.ok) throw new Error('Could not download the invoice');
  const url = URL.createObjectURL(await res.blob());
  const a = h('a', { href: url, download: `${inv.number}.html` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* Full-screen checkout: left = what you are buying, right = contact → pay → upload proof. */
export function openCheckout({ ov, plan, cycle, pricing, existing, onDone, payOther }) {
  const cur = ov.currency, upiGw = ov.gateways.find((g) => g.key === 'manual');
  const st = { step: existing ? 'proof' : 'contact', useWallet: false, pay: existing || null, name: S.user.name || '', phone: String(S.user.phone || '').replace(/^\+?91/, '').replace(/\D/g, ''), shot: null, shotUrl: '', amount: '', utr: '', busy: false, err: '' };
  const overlay = h('div', { class: 'co', role: 'dialog', 'aria-modal': 'true' });
  const close = () => { overlay.remove(); document.body.classList.remove('co-open'); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc); document.body.classList.add('co-open'); document.body.append(overlay);

  const payable = () => { const w = st.useWallet ? Math.min(ov.wallet, pricing.total) : 0; return Math.round((pricing.total - w) * 100) / 100; };
  const total = () => (st.pay ? st.pay.amount ?? st.pay.total : payable());

  const left = () => h('aside', { class: 'co-l' },
    h('div', { class: 'co-brand' }, S.brand.mark_url || S.brand.logo_url ? h('span', { class: 'co-logo' }, h('img', { src: S.brand.mark_url || S.brand.logo_url, alt: '' })) : null, h('b', {}, S.brand.name)),
    h('div', { class: 'co-tab' }, existing ? 'Complete your payment' : `${plan.name} plan`),
    h('div', { class: 'co-sum' }, h('div', { class: 'co-cap' }, 'Price summary'),
      h('div', { class: 'co-amt' }, money(total(), cur)),
      !existing ? h('div', { class: 'co-lines' }, h('div', {}, h('span', {}, `${plan.name} · ${cap(cycle)}`), h('b', {}, money(pricing.subtotal, cur))), ov.tax.enabled ? h('div', {}, h('span', {}, `${ov.tax.label} (${ov.tax.rate}%)`), h('b', {}, money(pricing.tax, cur))) : null, st.useWallet && ov.wallet > 0 ? h('div', {}, h('span', {}, 'Wallet credit'), h('b', {}, `− ${money(pricing.total - payable(), cur)}`)) : null) : null),
    h('p', { class: 'co-note' }, existing ? `Invoice amount for ${existing.plan_name || 'your plan'} (${cap(existing.cycle)}).` : `Your ${plan.name} plan activates as soon as your payment is confirmed. Your invoice is created automatically and stays in My Subscription → Invoices.`),
    !existing && ov.wallet > 0 && st.step === 'contact' ? h('label', { class: 'co-wallet' }, h('input', { type: 'checkbox', checked: st.useWallet, onChange: (e) => { st.useWallet = e.target.checked; draw(); } }), ` Use wallet balance (${money(ov.wallet, cur)} from Invite & Earn)`) : null,
    h('div', { class: 'co-secure' }, icon('lock', 'sm'), 'Secure checkout by ', h('b', {}, S.brand.name)));

  const head = (title, back) => h('div', { class: 'co-h' }, back ? h('button', { class: 'co-x', 'aria-label': 'Back', onClick: back }, icon('back', 'sm')) : h('span', { style: { width: '32px' } }), h('b', {}, title), h('button', { class: 'co-x', 'aria-label': 'Close', onClick: close }, icon('x', 'sm')));
  const errBox = () => (st.err ? h('div', { class: 'co-err', role: 'alert' }, st.err) : null);
  const stepper = () => { const k = ['contact', 'method', 'upi', 'proof'], i = Math.max(0, k.indexOf(st.step)), labels = ['Details', 'Payment', 'Pay via UPI', 'Proof']; return h('div', { class: 'co-steps' }, labels.map((l, j) => h('span', { class: j === i ? 'on' : j < i ? 'ok' : '' }, h('i', {}, j < i ? '✓' : String(j + 1)), l))); };

  /* ---- step: contact (auto-filled from the account) ---- */
  function contact() {
    const nm = input({ value: st.name, placeholder: 'Full name', autocomplete: 'name', onInput: () => (st.name = nm.value) });
    const ph = input({ value: st.phone, inputmode: 'tel', placeholder: '10-digit mobile', autocomplete: 'tel-national', maxlength: 12, onInput: () => (st.phone = ph.value.replace(/\D/g, '')) });
    const go = () => {
      if (!st.name.trim()) { st.err = 'Enter your name'; return draw(); }
      if (!/^\d{10}$/.test(st.phone)) { st.err = 'Enter a valid 10-digit mobile number'; return draw(); }
      st.err = ''; S.user.phone = S.user.phone || st.phone;
      if (ov.gateways.length === 1) return choose(ov.gateways[0]); st.step = 'method'; draw();
    };
    return h('div', { class: 'co-b' }, stepper(), h('h2', {}, 'Contact details'), h('p', { class: 'co-sub' }, 'We filled these in from your account. Check and continue.'),
      h('label', { class: 'co-f' }, h('span', {}, 'Full name'), nm), h('label', { class: 'co-f' }, h('span', {}, 'Mobile number'), h('div', { class: 'co-ph' }, h('em', {}, '🇮🇳 +91'), ph)), h('label', { class: 'co-f' }, h('span', {}, 'Email'), h('input', { class: 'input', value: S.user.email, readonly: true, disabled: true })),
      errBox(), btn('Continue', { kind: 'primary co-go', onClick: go }));
  }

  /* ---- step: choose method ---- */
  async function choose(g) {
    st.err = ''; st.busy = true; draw();
    try {
      const r = await post('/api/billing/checkout', { plan_id: plan.id, cycle, gateway: g.key, phone: st.phone, use_wallet: st.useWallet });
      st.busy = false;
      if (r.paid) { st.step = 'done'; st.result = { invoice: r.invoice, message: 'Paid with your wallet. Your plan is active.' }; return draw(); }
      if (r.gateway === 'manual') { st.pay = r; st.amount = String(r.amount); st.step = 'upi'; return draw(); }
      close(); await payOther(r);
    } catch (e) { st.busy = false; st.err = e.message; if (st.step === 'contact' && ov.gateways.length > 1) st.step = 'method'; draw(); }
  }
  function method() {
    return h('div', { class: 'co-b' }, stepper(), h('h2', {}, 'How do you want to pay?'),
      h('div', { class: 'co-methods' }, ov.gateways.map((g) => h('button', { class: 'co-m', disabled: st.busy, onClick: () => choose(g) }, h('span', { class: 'co-mi' }, icon(g.key === 'manual' ? 'qr' : 'card', 'sm')), h('span', { class: 'grow' }, h('b', {}, g.key === 'manual' ? 'UPI / QR code' : g.name), h('small', {}, g.key === 'manual' ? 'Scan the QR with PhonePe, Google Pay, Paytm or any UPI app' : g.methods.join(' · ') + (g.mode === 'test' ? ' (test mode)' : ''))), icon('chevronr', 'sm')))), errBox());
  }

  // our own QR for this exact payment: the UPI ID, payee and amount are inside it, so the customer never types the amount. Company logo sits in the middle.
  function upiQr(text) {
    const qr = window.qrcode(0, 'H'); qr.addData(text); qr.make();
    const n = qr.getModuleCount(), px = 8, quiet = 3, size = (n + quiet * 2) * px, cv = h('canvas', { width: size, height: size, class: 'co-qrc', role: 'img', 'aria-label': 'UPI QR code with the amount filled in' }), c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, size, size); c.fillStyle = '#0b1f1b';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) c.fillRect((k + quiet) * px, (r + quiet) * px, px, px);
    const logo = S.brand?.logo_url;
    if (logo) {
      const box = Math.round(size * 0.22), x = Math.round((size - box) / 2);
      const img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = () => { c.fillStyle = '#fff'; c.beginPath(); c.roundRect(x - 6, x - 6, box + 12, box + 12, 14); c.fill(); const sc = Math.min(box / img.width, box / img.height), w = img.width * sc, hh = img.height * sc; c.drawImage(img, x + (box - w) / 2, x + (box - hh) / 2, w, hh); };
      img.src = logo;
    }
    return cv;
  }

  /* ---- step: pay via UPI ---- */
  function upi() {
    const u = st.pay.upi || {}, amt = st.pay.amount;
    const link = u.upi_id ? `upi://pay?${new URLSearchParams({ pa: u.upi_id, pn: u.payee_name || S.brand.name, am: Number(amt).toFixed(2), cu: 'INR', tn: `${plan?.name || 'Plan'} #${st.pay.payment_id}` })}` : '';
    const copyRow = (label, val, canCopy = true) => h('div', { class: 'co-copy' }, h('span', {}, label), h('b', {}, val), canCopy ? btn('Copy', { size: 'sm', onClick: () => copyText(String(val), 'UPI ID copied') }) : h('span'));
    return h('div', { class: 'co-b' }, stepper(), h('h2', {}, 'Pay with UPI'), h('p', { class: 'co-sub' }, `Pay exactly ${money(amt, cur)}, then upload the screenshot in the next step.`),
      h('div', { class: 'co-upi' }, link && window.qrcode ? h('div', { class: 'co-qr' }, upiQr(link), h('small', {}, `Scan with any UPI app. ${money(amt, cur)} is filled in for you`)) : u.qr_url ? h('div', { class: 'co-qr' }, h('img', { src: u.qr_url, alt: 'UPI QR code' }), h('small', {}, 'Scan with any UPI app')) : null,
        h('div', { class: 'grow' }, u.payee_name ? copyRow('Pay to', u.payee_name, false) : null, u.upi_id ? copyRow('UPI ID', u.upi_id) : null, copyRow('Amount', money(amt, cur), false),
          link ? h('a', { class: 'btn co-open', href: link }, icon('send', 'sm'), 'Open UPI app') : null)),
      !u.qr_url && !u.upi_id ? h('div', { class: 'co-err' }, 'The admin has not added a UPI ID or QR yet. Please contact support.') : null,
      st.pay.instructions ? h('p', { class: 'co-ins' }, st.pay.instructions) : null,
      h('ol', { class: 'co-how' }, h('li', {}, 'Open any UPI app and scan the QR (or use the UPI ID).'), h('li', {}, `Pay ${money(amt, cur)} and take a screenshot of the success screen.`), h('li', {}, 'Come back here and upload it. Your plan activates right away.')),
      btn('I have paid. Upload screenshot', { kind: 'primary co-go', onClick: () => { st.step = 'proof'; draw(); } }));
  }

  /* ---- step: upload proof ---- */
  function proof() {
    const due = st.pay.amount ?? st.pay.total;
    if (!st.amount) st.amount = String(due);
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'hidden', onChange: async () => {
      const f = file.files[0]; if (!f) return;
      if (f.size > 5 * 1024 * 1024) { st.err = 'Screenshot is too large (max 5 MB)'; return draw(); }
      try { st.busy = true; st.err = ''; draw(); const r = await uploadFile(f, { purpose: 'payment', projectId: S.project.id }); st.shotUrl = r.url; st.shotLocal = URL.createObjectURL(f); } catch (e) { st.err = e.message; }
      st.busy = false; draw();
    } });
    const drop = h('button', { class: `co-drop${st.shotUrl ? ' has' : ''}`, type: 'button', onClick: () => file.click() }, st.shotUrl ? h('img', { src: st.shotLocal || st.shotUrl, alt: 'Your screenshot' }) : [icon('upload', 'sm'), h('b', {}, st.busy ? 'Uploading…' : 'Upload payment screenshot'), h('small', {}, 'PNG or JPG, up to 5 MB')], st.shotUrl ? h('span', { class: 'co-change' }, 'Change') : null);
    const am = input({ type: 'number', min: 1, step: '0.01', value: st.amount, onInput: () => (st.amount = am.value) });
    const ut = input({ value: st.utr, placeholder: '12-digit UPI reference / UTR', maxlength: 30, autocomplete: 'off', onInput: () => (st.utr = ut.value.replace(/\s/g, '')) });
    const submit = async () => {
      st.err = '';
      if (!st.shotUrl) st.err = 'Upload the screenshot of your payment';
      else if (!(Number(st.amount) > 0)) st.err = 'Enter the amount you paid';
      else if (!/^[A-Za-z0-9]{8,30}$/.test(st.utr)) st.err = 'Enter the UPI reference / UTR shown in your payment app';
      if (st.err) return draw();
      st.busy = true; draw();
      try {
        const r = await post(`/api/billing/payments/${st.pay.payment_id}/proof`, { screenshot_url: st.shotUrl, amount: Number(st.amount), utr: st.utr, name: st.name, phone: st.phone });
        st.busy = false; st.result = r; st.step = 'done'; draw(); onDone?.();
      } catch (e) { st.busy = false; st.err = e.message; draw(); }
    };
    return h('div', { class: 'co-b' }, stepper(), h('h2', {}, 'Upload payment proof'), h('p', { class: 'co-sub' }, `We check the amount (${money(due, cur)}) and activate your plan instantly. Our team double-checks every payment later.`),
      file, drop, h('div', { class: 'co-two' }, h('label', { class: 'co-f' }, h('span', {}, 'Amount you paid (₹)'), am), h('label', { class: 'co-f' }, h('span', {}, 'UPI reference / UTR no.'), ut)),
      h('p', { class: 'co-hint' }, 'Find the UTR (Transaction ID) on the payment success screen in PhonePe / Google Pay / Paytm.'), errBox(),
      btn(st.busy ? 'Please wait…' : 'Submit & activate', { kind: 'primary co-go', disabled: st.busy, onClick: submit }));
  }

  /* ---- result ---- */
  function done() {
    const r = st.result || {}, ok = r.status === 'paid' || r.invoice;
    return h('div', { class: 'co-b co-done' }, h('div', { class: `co-ico ${ok ? 'ok' : 'wait'}` }, ok ? '✓' : '⏳'), h('h2', {}, ok ? 'Payment successful' : 'Payment under review'), h('p', { class: 'co-sub' }, r.message || ''),
      ok && r.invoice ? h('div', { class: 'co-inv' }, icon('file', 'sm'), h('span', {}, 'Invoice ', h('b', {}, r.invoice), ' is ready in My Subscription → Invoices.')) : null,
      h('div', { class: 'row', style: { gap: '10px', justifyContent: 'center', marginTop: '18px' } }, btn('Done', { kind: 'primary', onClick: () => { close(); onDone?.(true); } })));
  }

  function draw() {
    const stepFn = { contact, method, upi, proof, done }[st.step];
    const titles = { contact: 'Payment Options', method: 'Payment Options', upi: 'Pay with UPI', proof: 'Upload proof', done: 'Payment' };
    const back = { method: () => { st.step = 'contact'; st.err = ''; draw(); }, upi: ov.gateways.length > 1 ? () => { st.step = 'method'; draw(); } : () => { st.step = 'contact'; draw(); }, proof: existing ? null : () => { st.step = 'upi'; st.err = ''; draw(); } }[st.step];
    mount(overlay, h('div', { class: 'co-card' }, left(), h('section', { class: 'co-r' }, head(titles[st.step], back), stepFn())));
    if (st.busy && st.step === 'method') overlay.querySelector('.co-methods')?.classList.add('busy');
  }
  draw();
}
