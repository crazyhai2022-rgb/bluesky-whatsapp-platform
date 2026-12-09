import { get } from '../api.js';
import { can } from '../state.js';
import { h, mount, pageHead, loading } from '../ui.js';
import { pacingCard } from './settings-whatsapp.js';

export default async function render({ el }) {
  mount(el, loading());
  const { whatsapp: w } = await get('/api/settings/whatsapp');
  mount(el, pageHead({ title: 'Smart Sending', subtitle: 'Send campaigns in small batches with a pause in between, so new or low-limit WhatsApp numbers do not hit Meta rate limits.' }),
    pacingCard(w, !can('settings.manage'), () => render({ el })));
}
