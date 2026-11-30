// Platform-managed "Ready-made automations": the admin edits them, every project can copy one into its own flows.
import { q } from './db.js';
import { now, parseJson } from './util.js';
import { stepsToGraph } from './flowgraph.js';

const SEED = [
  { slug: 'welcome-new-customers', title: 'Welcome new customers', description: 'Greets every new person who messages you for the first time, shows what you can help with, and tags them as a new lead.', trigger_type: 'new_contact', trigger_value: '',
    steps: [{ type: 'send_text', text: 'Hi {{first_name}}! 👋 Welcome, and thank you for reaching out to us.' }, { type: 'wait', seconds: 3 },
      { type: 'send_text', text: 'How can we help you today? Reply with:\n\n1️⃣ PRICE: to see our prices\n2️⃣ DEMO: to book a free demo\n3️⃣ AGENT: to talk to our team' }, { type: 'add_tag', tag: 'new-lead' }] },
  { slug: 'price-enquiry', title: 'Price & offer enquiry', description: 'When someone asks about price, cost or rates it replies instantly, follows up after a short pause, and tags them as interested.', trigger_type: 'keyword', trigger_value: 'price, pricing, cost, rate, rates, charges, offer',
    steps: [{ type: 'send_text', text: 'Hi {{first_name}}, thanks for your interest! 🙌 Our prices depend on what you need, and we have good offers running right now.' }, { type: 'wait', seconds: 4 },
      { type: 'send_text', text: 'Tell us in one line what you are looking for and your city, and we will send you the best price today. Or reply DEMO to book a quick call.' }, { type: 'add_tag', tag: 'price-enquiry' }] },
  { slug: 'talk-to-a-human', title: 'Talk to a person', description: 'When a customer asks for an agent or support, it confirms, tags the chat, and stops the bot so your team can take over in Live Chat.', trigger_type: 'keyword', trigger_value: 'agent, human, support, help, talk to someone, complaint',
    steps: [{ type: 'send_text', text: 'Sure {{first_name}}, I am connecting you to our team. 🙏 Someone will reply here shortly.' }, { type: 'add_tag', tag: 'needs-support' }, { type: 'pause_bot' }] },
  { slug: 'book-a-demo', title: 'Book a demo or appointment', description: 'Collects the customer\'s preferred day and time when they ask for a demo, appointment or visit, then tags them so you can follow up.', trigger_type: 'keyword', trigger_value: 'demo, book, appointment, visit, meeting, call me',
    steps: [{ type: 'send_text', text: 'Great choice, {{first_name}}! 📅 Let us set up a time for you.' }, { type: 'wait', seconds: 3 },
      { type: 'send_text', text: 'Please reply with your preferred *day* and *time*, for example: "Saturday 5 PM". Our team will confirm it shortly.' }, { type: 'add_tag', tag: 'demo-requested' }] },
];

export function seedExampleFlows() {
  if (q.val('SELECT COUNT(*) FROM example_flows') > 0) return;
  const t = now();
  SEED.forEach((f, i) => q.run('INSERT INTO example_flows(slug,title,description,trigger_type,trigger_value,steps,sort_order,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,1,?,?)', f.slug, f.title, f.description, f.trigger_type, f.trigger_value, JSON.stringify(f.steps), i + 1, t, t));
}
export const flowRowView = (r) => {
  const steps = parseJson(r.steps, []);
  return { id: r.id, slug: r.slug, title: r.title, description: r.description || '', trigger_type: r.trigger_type, trigger_value: r.trigger_value || '', steps, graph: r.graph ? parseJson(r.graph, null) : stepsToGraph(steps),
    category: r.category || 'General', badge: r.badge || '', tagline: r.tagline || '', tags: parseJson(r.tags, []), perks: parseJson(r.perks, []), sort_order: r.sort_order, active: !!r.active };
};
