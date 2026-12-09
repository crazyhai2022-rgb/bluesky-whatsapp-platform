import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { DATA_DIR } from './crypto.js';

export const db = new DatabaseSync(process.env.DB_FILE || path.join(DATA_DIR, 'app.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const norm = (p) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
export const q = {
  all: (sql, ...p) => db.prepare(sql).all(...norm(p)).map((r) => ({ ...r })),
  get: (sql, ...p) => { const r = db.prepare(sql).get(...norm(p)); return r ? { ...r } : undefined; },
  run: (sql, ...p) => db.prepare(sql).run(...norm(p)),
  exec: (sql) => db.exec(sql),
  val: (sql, ...p) => { const r = db.prepare(sql).get(...norm(p)); return r ? Object.values(r)[0] : undefined; },
};
let txDepth = 0;
/** Transaction helper; nested calls become savepoints so helpers can call each other safely. */
export function tx(fn) {
  const name = `sp${txDepth}`;
  db.exec(txDepth === 0 ? 'BEGIN' : `SAVEPOINT ${name}`);
  txDepth++;
  try {
    const r = fn();
    txDepth--;
    db.exec(txDepth === 0 ? 'COMMIT' : `RELEASE ${name}`);
    return r;
  } catch (e) {
    txDepth--;
    db.exec(txDepth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
    throw e;
  }
}

/** Build "a=?, b=?" from an object, restricted to allowed columns. */
export function setClause(obj, allowed) {
  const cols = Object.keys(obj).filter((k) => allowed.includes(k) && obj[k] !== undefined);
  return { sql: cols.map((c) => `${c}=?`).join(', '), params: cols.map((c) => obj[c]), cols };
}

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS platform_secrets (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, phone TEXT,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',          -- active | suspended
  last_login_at TEXT, created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, tagline TEXT,
  price_monthly REAL NOT NULL DEFAULT 0, price_quarterly REAL NOT NULL DEFAULT 0, price_yearly REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  limits TEXT NOT NULL DEFAULT '{}',              -- {projects,messages,contacts,team_members,templates}  (-1 = unlimited)
  features TEXT NOT NULL DEFAULT '[]',
  trial_days INTEGER NOT NULL DEFAULT 0,          -- 0 = no trial (nothing trial-related is shown)
  visible INTEGER NOT NULL DEFAULT 1, is_default INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gateways (
  key TEXT PRIMARY KEY, name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'domestic',         -- domestic | international | offline
  methods TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 0, mode TEXT NOT NULL DEFAULT 'test',   -- test | live
  config TEXT NOT NULL DEFAULT '{}',              -- secrets stored encrypted
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tutorials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page_key TEXT NOT NULL, title TEXT NOT NULL, description TEXT,
  youtube_url TEXT NOT NULL DEFAULT '', language TEXT NOT NULL DEFAULT 'English',
  sort_order INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, description TEXT, default_country_code TEXT NOT NULL DEFAULT '91',
  status TEXT NOT NULL DEFAULT 'active',          -- active | suspended
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS project_members (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'agent',             -- owner | admin | agent | viewer
  permissions TEXT,                               -- JSON array override; NULL = role defaults
  invited_by INTEGER, created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  plan_id INTEGER NOT NULL REFERENCES plans(id),
  cycle TEXT NOT NULL DEFAULT 'monthly', status TEXT NOT NULL DEFAULT 'active',  -- active | trial | expired | cancelled
  started_at TEXT NOT NULL, ends_at TEXT, amount REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL, plan_id INTEGER NOT NULL, cycle TEXT NOT NULL,
  gateway TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'test',
  subtotal REAL NOT NULL, tax REAL NOT NULL DEFAULT 0, total REAL NOT NULL, currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'created',         -- created | pending_manual | paid | failed
  provider_order_id TEXT, provider_payment_id TEXT, created_at TEXT NOT NULL, paid_at TEXT
);
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT NOT NULL UNIQUE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  payment_id INTEGER, plan_name TEXT, cycle TEXT, subtotal REAL, tax REAL, total REAL, currency TEXT,
  gateway TEXT, status TEXT NOT NULL DEFAULT 'paid', created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wa_config (
  project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  mode TEXT NOT NULL DEFAULT 'cloud_api',         -- cloud_api | tech_partner
  app_id TEXT, app_secret TEXT, access_token TEXT, business_account_id TEXT, phone_number_id TEXT,
  verify_token TEXT,
  status TEXT NOT NULL DEFAULT 'not_configured',  -- not_configured | saved | connected | error
  status_message TEXT, display_phone TEXT, verified_name TEXT, quality_rating TEXT,
  webhook_verified_at TEXT, last_checked_at TEXT,
  tp_status TEXT NOT NULL DEFAULT 'not_enabled', tp_config TEXT NOT NULL DEFAULT '{}',   -- tech partner (future)
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS project_settings (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key TEXT NOT NULL, value TEXT, PRIMARY KEY (project_id, key)
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT, phone TEXT NOT NULL, email TEXT, city TEXT, notes TEXT, tags TEXT NOT NULL DEFAULT '[]',
  photo_url TEXT, subscribed INTEGER NOT NULL DEFAULT 1, blocked INTEGER NOT NULL DEFAULT 0, bot_paused INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual',
  last_inbound_at TEXT, last_message_at TEXT, last_message_preview TEXT,
  unread INTEGER NOT NULL DEFAULT 0, assigned_to INTEGER, created_at TEXT NOT NULL,
  UNIQUE (project_id, phone)
);
CREATE TABLE IF NOT EXISTS groups_ (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT, created_at TEXT NOT NULL, UNIQUE (project_id, name)
);
CREATE TABLE IF NOT EXISTS contact_groups (
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups_(id) ON DELETE CASCADE, PRIMARY KEY (contact_id, group_id)
);

CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'MARKETING', language TEXT NOT NULL DEFAULT 'en',
  header_type TEXT NOT NULL DEFAULT 'NONE',       -- NONE | TEXT | IMAGE | VIDEO | DOCUMENT
  header_text TEXT, header_media_url TEXT,
  body TEXT NOT NULL, footer TEXT, buttons TEXT NOT NULL DEFAULT '[]', sample_values TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'PENDING',         -- DRAFT | PENDING | APPROVED | REJECTED
  meta_template_id TEXT, rejection_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT,
  UNIQUE (project_id, name, language)
);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, template_id INTEGER NOT NULL REFERENCES templates(id),
  audience TEXT NOT NULL DEFAULT '{}',            -- {type:'all'|'group'|'tags', group_ids:[], tags:[]}
  variables TEXT NOT NULL DEFAULT '[]',           -- per {{n}} source: 'name' | 'phone' | 'city' | 'custom:...'
  status TEXT NOT NULL DEFAULT 'draft',           -- draft | scheduled | running | completed | cancelled | failed
  scheduled_at TEXT, started_at TEXT, completed_at TEXT, total INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  phone TEXT, direction TEXT NOT NULL,            -- in | out
  type TEXT NOT NULL DEFAULT 'text',              -- text | template | image | video | document | audio
  body TEXT, media_url TEXT, template_name TEXT, payload TEXT,
  status TEXT NOT NULL,                           -- queued | sent | delivered | read | failed | received
  source TEXT NOT NULL DEFAULT 'agent',           -- agent | campaign | bot | flow | ai | customer | api
  campaign_id INTEGER, sent_by INTEGER, wa_message_id TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_msg_project_time ON messages(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_msg_contact ON messages(contact_id, created_at);
CREATE INDEX IF NOT EXISTS idx_msg_status ON messages(status);
CREATE INDEX IF NOT EXISTS idx_msg_wa ON messages(wa_message_id);
CREATE INDEX IF NOT EXISTS idx_contacts_project ON contacts(project_id);

CREATE TABLE IF NOT EXISTS flows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, trigger_type TEXT NOT NULL DEFAULT 'keyword',   -- keyword | any_message | new_contact
  trigger_value TEXT, steps TEXT NOT NULL DEFAULT '[]', active INTEGER NOT NULL DEFAULT 1,
  runs INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chatbot_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  keywords TEXT NOT NULL, match_type TEXT NOT NULL DEFAULT 'contains',   -- exact | contains | starts_with
  reply TEXT NOT NULL, media_url TEXT, active INTEGER NOT NULL DEFAULT 1, hits INTEGER NOT NULL DEFAULT 0, priority INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'whatsapp', external_id TEXT, customer_name TEXT, phone TEXT,
  items TEXT NOT NULL DEFAULT '[]', total REAL NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'pending', address TEXT, notes TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS integrations (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL,                             -- shopify | woocommerce
  status TEXT NOT NULL DEFAULT 'disconnected', config TEXT NOT NULL DEFAULT '{}', updated_at TEXT, PRIMARY KEY (project_id, type)
);
CREATE TABLE IF NOT EXISTS qr_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label TEXT NOT NULL, phone TEXT NOT NULL, message TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, project_id INTEGER,
  filename TEXT NOT NULL, original_name TEXT, mime TEXT, size INTEGER, purpose TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, project_id INTEGER, action TEXT, detail TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS example_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
  industries TEXT NOT NULL DEFAULT '', groups TEXT NOT NULL DEFAULT '',            -- comma lists: ecommerce,health / trending,general,top
  category TEXT NOT NULL DEFAULT 'MARKETING', language TEXT NOT NULL DEFAULT 'en_US',
  header_type TEXT NOT NULL DEFAULT 'NONE', image_url TEXT, body TEXT NOT NULL, footer TEXT,
  buttons TEXT NOT NULL DEFAULT '[]', sample_values TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS example_flows (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT,
  trigger_type TEXT NOT NULL DEFAULT 'keyword', trigger_value TEXT, steps TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hidden_templates (project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, language TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (project_id, name, language));
CREATE TABLE IF NOT EXISTS project_tags (project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (project_id, name));
CREATE TABLE IF NOT EXISTS hidden_tutorials (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, page_key TEXT NOT NULL, PRIMARY KEY (user_id, page_key));
CREATE TABLE IF NOT EXISTS site_pages (
  slug TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text',   -- home | contact | blog | text
  path TEXT NOT NULL UNIQUE, nav_label TEXT, in_nav INTEGER NOT NULL DEFAULT 0, nav_order INTEGER NOT NULL DEFAULT 0,
  footer_group TEXT NOT NULL DEFAULT '',          -- '' | quick | resources | legal
  footer_order INTEGER NOT NULL DEFAULT 0, published INTEGER NOT NULL DEFAULT 1, system INTEGER NOT NULL DEFAULT 0,
  meta_title TEXT, meta_description TEXT, content TEXT NOT NULL DEFAULT '{}', updated_at TEXT
);
CREATE TABLE IF NOT EXISTS blog_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL, category TEXT, excerpt TEXT,
  content TEXT NOT NULL DEFAULT '', author TEXT, cover_url TEXT, published INTEGER NOT NULL DEFAULT 1,
  published_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contact_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT, subject TEXT, message TEXT,
  status TEXT NOT NULL DEFAULT 'new', ip TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS referral_codes (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, code TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, referrer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'joined',          -- joined | paid
  earned REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, paid_at TEXT
);
CREATE TABLE IF NOT EXISTS wallet_tx (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount REAL NOT NULL, type TEXT NOT NULL,       -- referral | spent | adjust
  note TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER, kind TEXT, ok INTEGER, summary TEXT, created_at TEXT NOT NULL
);
`);

// additive migration for databases created before wallet support
try { db.exec('ALTER TABLE users ADD COLUMN avatar TEXT'); } catch { /* column already exists */ }
try { db.exec('ALTER TABLE payments ADD COLUMN wallet_used REAL NOT NULL DEFAULT 0'); } catch { /* column already exists */ }
// Flow Builder: graph flows, the gallery's card details, per-customer flow state and saved answers
for (const c of ['flows ADD COLUMN graph TEXT', 'example_flows ADD COLUMN graph TEXT', 'example_flows ADD COLUMN category TEXT', 'example_flows ADD COLUMN badge TEXT', 'example_flows ADD COLUMN tagline TEXT', 'example_flows ADD COLUMN tags TEXT', 'example_flows ADD COLUMN perks TEXT', "contacts ADD COLUMN attrs TEXT NOT NULL DEFAULT '{}'"]) {
  try { db.exec(`ALTER TABLE ${c}`); } catch { /* column already exists */ }
}
db.exec(`CREATE TABLE IF NOT EXISTS flow_sessions (
  contact_id INTEGER PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE, project_id INTEGER NOT NULL, flow_id INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL
)`);
// UPI / QR manual payments: the customer's proof (screenshot, amount, UTR) and the admin's follow-up check
for (const c of ['proof_url TEXT', 'proof_amount REAL', 'utr TEXT', 'proof_at TEXT', "review TEXT NOT NULL DEFAULT ''", 'review_note TEXT', 'payer_name TEXT', 'payer_phone TEXT']) {
  try { db.exec(`ALTER TABLE payments ADD COLUMN ${c}`); } catch { /* column already exists */ }
}
try { db.exec(`UPDATE gateways SET name='UPI / QR (manual)', methods='["UPI","QR code"]' WHERE key='manual' AND name LIKE 'Bank transfer%'`); } catch { /* gateways not seeded yet */ }

// Admin dashboard: anonymous website/app visits (random browser id, no IP stored) and "online now" for signed-in users
db.exec(`CREATE TABLE IF NOT EXISTS site_visits (id INTEGER PRIMARY KEY AUTOINCREMENT, vid TEXT NOT NULL, area TEXT NOT NULL, path TEXT, ref TEXT, day TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS site_visits_day ON site_visits(day, vid);`);
try { db.exec('ALTER TABLE users ADD COLUMN last_seen_at TEXT'); } catch { /* column already exists */ }

try { db.exec('ALTER TABLE campaigns ADD COLUMN header_media_url TEXT'); } catch { /* column already exists */ }
try { db.exec('ALTER TABLE wa_config ADD COLUMN messaging_limit TEXT'); } catch { /* column already exists */ }
try { db.exec('ALTER TABLE wa_config ADD COLUMN pace_mode TEXT'); } catch { /* column already exists */ }
try { db.exec('ALTER TABLE wa_config ADD COLUMN pace_batch INTEGER'); } catch { /* column already exists */ }
try { db.exec('ALTER TABLE wa_config ADD COLUMN pace_delay INTEGER'); } catch { /* column already exists */ }
try { db.exec('ALTER TABLE wa_config ADD COLUMN pace_off_tier TEXT'); } catch { /* column already exists */ }
// phones / browsers that asked for new-message notifications
db.exec(`CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL)`);
// chat actions: reply quotes, reactions (ours / the customer's), customer edits and deletes, "delete from this panel"
for (const c of ['reply_to INTEGER', 'reaction TEXT', 'peer_reaction TEXT', 'edited_at TEXT', 'deleted_at TEXT', 'hidden INTEGER NOT NULL DEFAULT 0']) {
  try { db.exec(`ALTER TABLE messages ADD COLUMN ${c}`); } catch { /* column already exists */ }
}
