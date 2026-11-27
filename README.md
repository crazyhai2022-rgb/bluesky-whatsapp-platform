# BlueSky Agency: WhatsApp Business & Automation platform

Multi-project WhatsApp SaaS: shared inbox, template campaigns, automation flows, chatbot + AI replies, orders (Shopify / WooCommerce), team roles, subscriptions with GST invoicing, and a white-label admin panel. Zero npm dependencies: Node 22.13+ (built-in `node:sqlite`) and a vanilla-JS front end.

> **Deploying?** See [DEPLOY.md](DEPLOY.md) (cPanel / shared hosting, Docker, environment variables, webhook setup).

## 1. Run it

```bash
node -v            # must be 22.13 or newer
cp .env.example .env   # optional; every value has a sensible default
npm start          # http://localhost:3000   (first start creates data/app.db and seeds it)
npm test           # 26 end-to-end API tests on a throw-away database
npm run seed:reset # wipe the database; the next `npm start` re-seeds
```

Environment variables (`.env.example` lists them; export them or use `node --env-file=.env server/index.js`):

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port (default 3000) |
| `PUBLIC_URL` | Public base URL used for webhook callback URLs and uploaded media links. **Must be https and reachable by Meta in production**, e.g. `https://blueskyagency.site` |
| `SESSION_SECRET` | Signs login tokens and derives the key that encrypts stored API credentials (AES-256-GCM). Set a long random value in production. If unset, one is generated into `data/secret.key`. **Losing it makes saved tokens unreadable.** |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Platform admin created on first run |
| `SEED_DEMO` | `1` (default) adds the demo project and sample data, `0` for a clean production start |
| `WA_MOCK=1` | Never call Meta; simulate everything (also automatic for any token that starts with `MOCK`) |
| `META_APP_SECRET` | Only for Meta Tech Partner / Embedded Signup (Path B) |
| `DATA_DIR` | Where the SQLite file, uploads and secret key live (default `./data`; back this folder up) |

### Seed accounts (change the passwords before going live)

| Role | Email | Password |
|---|---|---|
| Platform admin | `admin@blueskyagency.site` | `ChangeMe@123` (or `ADMIN_PASSWORD`) |
| Project owner | `demo@blueskyagency.site` | `Demo@12345` |
| Agent | `agent@blueskyagency.site` | `Agent@12345` |
| Viewer | `viewer@blueskyagency.site` | `Viewer@12345` |

The **Demo Store** project is on the Growth plan with a *sandbox* WhatsApp connection (token `MOCK_…`): 30 contacts, 6 templates, 3 campaigns, 30 days of message history, flows, chatbot rules, orders. **New Project (empty)** is blank so you can walk through onboarding.

## 2. Themes

Avatar menu (top right) → **Appearance**: **Light** (default), **Dark**, **Liquid** (frosted glass, tagged *New*). The choice is remembered per browser and also available on the sign-in page. Layout reflows from phone to wide desktop; wide tables scroll inside their card instead of breaking the page.

## 3. Public website, sign-up and the app

| Address | What it is |
|---|---|
| `/` | **Public website** (Home, Features, Pricing, About, Contact, Blog, legal pages), content copied from blueskyagency.site and editable in Admin → Website |
| `/app#/register` | **Sign-up**: name, email, password (with show/hide eye), WhatsApp number, company, country, state, industry, website, terms. Your **first project is created automatically from the company name** and you land on its dashboard |
| `/app#/login` | Sign-in |
| `/app#/…` | The application (dashboard, inbox, admin…) |
| `/sitemap.xml`, `/robots.txt` | Generated from your published pages and blog posts |

Old links (`/auth/login`, `/auth/register/vendor`, `/#/dashboard`) are redirected to the new addresses. Page titles and descriptions are injected on the server for search engines and link previews.

**Website customisation (Admin panel → Website):**
* **Pages**: edit every section of the home page (headline, buttons, features, steps, pricing text, reviews, FAQ, banner), reorder or hide sections, edit Contact/Blog headings, edit or create text pages (policies, terms…), set menu label, order, footer column, SEO title/description, publish or hide.
* **Navigation & Footer**: site on/off, button texts, accent colour and background, "Most popular" plan, contact email/phone/address, WhatsApp chat button, footer text, copyright, social links, SEO defaults.
* **Blog**: write articles (text with simple formatting, cover image, category, date), publish or draft.
* **Contact Messages**: submissions from the Contact Us form (spam-protected).
* Logo, favicon and brand name: Admin → General & Branding.

**Plans** match the website: Free (₹0), Standard (₹499, ₹3,828/yr), Professional (₹999, ₹9,588/yr), Enterprise (₹1,499, ₹14,388/yr), with limits for contacts, campaigns per month, bot replies (rules), bot flows and team collaborators (Free: 0). Change prices and limits in Admin → Plans & Pricing; the website's pricing section updates automatically.

## 3b. Where things are (the app, under `/app`)

The sidebar follows the ChatMitra layout: a dark green icon rail (click the ☰ in the top bar to expand it to full names). Each item holds its related features as tabs or a side menu, so nothing is lost.

| Sidebar item | Route | What is inside |
|---|---|---|
| Dashboard | `#/dashboard` | 6 summary cards, queue/processed, direction / message status / campaign status, 30-day chart, recent contacts, **Quick Start** (3 steps) |
| Contacts | `#/contacts` | Contacts + Groups; Broadcast, Manage Tags, Direct Message, Delete, Import, Add, Export (CSV and Excel) |
| Live Chat | `#/inbox` | Shared inbox: filters, assign, tags, notes, block, pause bot, quick replies, templates, attachments |
| Templates | `#/templates` | Example gallery, All / Pending / Approved / Rejected / Drafts, create with live preview, submit, **Sync Templates**, send test |
| Campaigns | `#/campaigns/list`, `#/campaigns/logs` | Campaign Manager and **Message Logs** (delivery status, retry, CSV export) |
| Bill & Pay | `#/subscription` | Choose Plan (monthly / quarterly / yearly), Payment history, Invoices, Plan History, usage vs limits, wallet at checkout |
| Settings | `#/settings/…` | Left menu: General · **WhatsApp Configuration** (Path A / Path B) · Welcome, Away & Quick Replies · Tags · QR Code · API Key & Webhooks |
| Integrations | `#/integrations/…` | Overview · Shopify · WooCommerce · **WhatsApp Orders** |
| AI Chatbot | `#/chatbot/…` | Chatbot Rules · **Automation Flows** · AI Bot Settings |
| Invite & Earn | `#/referral` | Referral code and link, wallet, stats, referrals, wallet activity |
| Role | `#/team` | Create Agent, roles and per-person permissions |
| All Projects | `#/projects` | Project cards with setup progress (no sidebar, like ChatMitra) |
| **Admin panel** (avatar menu) | `#/admin/general`, `users`, `plans`, `payments`, `tutorials` | Branding & white-label · Users · Plans & Pricing · Payment Gateways & Billing (GST) · Tutorial Videos |

Old direct links such as `#/flows`, `#/logs`, `#/orders`, `#/shopify`, `#/qr`, `#/settings/ai` still work and land on the right tab.

**Invite & Earn:** every user gets a code (`BSA-XXX-XXXXXX`). A friend who registers through `#/register?ref=CODE` and makes a first successful payment credits the referrer's wallet with 20% of the pre-tax amount (`referral_rate` setting). The wallet is spent at checkout (*Use wallet balance*) and can cover a payment fully or partly.

### Uploads (logos, media, photos)

* **Brand logo / favicon:** Admin → General & Branding → *Upload* (PNG/JPG/WebP/ICO) or paste a URL.
* **Template header image/video/PDF:** Message Templates → Create → *Header* → upload or paste a public URL.
* **Chatbot / flow images:** the image field in the rule or flow step. **Inbox attachments:** paperclip.
* **Contact photo:** Contacts → edit → *Photo*.
* **Tutorial videos:** YouTube link only (Admin → Tutorial Videos).
* Files are stored in `data/uploads` and served from `/uploads/…`. Limits: images 5 MB, video/PDF 10 MB. WhatsApp must be able to fetch media, so `PUBLIC_URL` has to be public in production.

### Tutorial help bar (every page)

Each page shows a card with the videos assigned to it (*Click here to watch* or the thumbnail opens a modal player). **Hide tutorial** hides it for that page; a **Show tutorial** button appears in the page header to bring it back. The state is saved per page in the browser. The seeded videos are all one placeholder clip; replace them in the admin panel.

## 4. Going live with WhatsApp (Path A: direct Cloud API)

1. developers.facebook.com → **Create App** (Business) → add **WhatsApp**.
2. WhatsApp → API Setup: copy **Phone Number ID** and **WhatsApp Business Account ID**.
3. App settings → Basic: copy **App ID** and **App Secret**.
4. Business Settings → System users → create an admin system user, assign the app + WhatsApp account, generate a **permanent token** with `whatsapp_business_messaging` and `whatsapp_business_management`.
5. In the app: Settings → WhatsApp Configuration → paste the five values → **Save** → **Verify connection**.
6. Copy the **Callback URL** and **Verify Token** into Meta → WhatsApp → Configuration → Webhook → *Verify and save* → subscribe to `messages`. The page's *Recent webhook activity* list shows the handshake.
7. **Send test message** (uses Meta's built-in `hello_world` template), then check Message Logs.

Webhook POSTs are rejected unless the `X-Hub-Signature-256` matches your App Secret (sandbox projects excepted). Incoming messages are de-duplicated by Meta's message id.

**Path B (Meta Tech Partner)** is built but dormant: it needs Meta approval, `META_APP_SECRET`, and Admin → General & Branding → Meta App ID / Configuration ID / *Enable*. Customers then get a "Connect with Facebook" button. Data model and UI are shared with Path A, so nothing needs rebuilding.

## 5. Test every workflow (about 20 minutes, no external accounts needed)

Sign in as `demo@blueskyagency.site` and open **Demo Store** unless stated.

1. **Quick Start / empty project.** Projects → *New Project (empty)* → *Continue Setup*. Dashboard shows 0 of 3 and **no trial banner**.
2. **Save Cloud API keys + verify.** Settings → WhatsApp Configuration → fill any numbers, Access Token `MOCK_anything` → Save → *Verify connection*. Checklist shows each check; status becomes Connected, topbar shows *API Status: Connected*, Quick Start step 1 ticks.
3. **Webhook verification.** `curl "http://localhost:3000/webhooks/whatsapp/<projectId>?hub.mode=subscribe&hub.verify_token=<token on page>&hub.challenge=123"` returns `123` and the page shows "Webhook verified". A wrong token returns 403.
4. **Templates.** Message Templates → Create → name `my_offer`, body `Hello {{1}}, big sale today only.`, sample `Asha` → Submit. Status Pending. Click **Sync Templates** → Approved (sandbox rule: a name containing `reject` becomes Rejected with a reason). Try an invalid body such as `{{1}} first` to see validation.
5. **Send a test template + campaign.** Template card → *Send test*. Campaign Manager → Create → pick the template, audience *All contacts*, variable *First name* → Send now. Within seconds statuses go sent → delivered → read. Open **Campaigns → Message Logs** (filter by status/campaign) and **Dashboard** counters (processed, message status, campaign status).
6. **Schedule.** Create a campaign with *Schedule* one minute ahead; it sits as Scheduled and starts by itself. Cancel works.
7. **Inbox + automation.** Inbox → *Simulate customer message* (test mode): text `hello` → chatbot rule replies; `price` → flow sends two messages and tags the contact; `STOP` unsubscribes the contact. Reply as agent. For a chat whose last customer message is older than 24 h, free text is blocked and the **Template** button is offered.
8. **AI bot.** AI Chatbot → AI Bot Settings → key `MOCK_x` → enable → Save. Simulate a message no rule matches: an "(AI test mode)" reply appears. Type `agent` to see hand-off pause the bot.
9. **Role permissions.** Sign out; sign in as `viewer@…` (cannot add contacts, reply, open Team or Settings) and `agent@…` (inbox, contacts, no Team/Billing). Owner: Team Management → Permissions to override per person.
10. **Plan limits.** Admin → Plans & Pricing → edit Growth → Contacts limit to the current count → add a contact: blocked with an upgrade message. Restore afterwards.
11. **Subscription checkout.** *New Project (empty)* → My Subscription → Choose plan → Razorpay (test mode) → Pay → *Simulate successful payment*. Plan activates, usage bars appear, invoice `BSA-…` appears under Invoices (View → Print). Manual transfer: pay → Admin → Payment Gateways → *Mark paid*.
12. **Trial only when configured.** No plan shows a trial by default. Admin → Plans → set *Free trial (days)* on a plan, and a "Start N-day free trial" button appears on that plan.
13. **Tutorial cards.** On any page click *Hide tutorial*, reload (stays hidden), click *Show tutorial*. Admin → Tutorial Videos → change a video link; the page card updates.
14. **Branding.** Admin → General & Branding → change name, accent colour, upload a logo → Save: sidebar, login page and tab title update immediately.
15. **Contacts import/export.** Contacts → Import → *Download sample CSV*, edit, upload (also try an `.xlsx`). Duplicates are skipped, bad rows are listed. Export as CSV or Excel.
16. **Orders / Shopify.** Integrations → Shopify → domain `x.myshopify.com`, token `MOCK_x`, webhook secret anything → Test connection → Sync orders (3 sample orders appear in WhatsApp Orders).
17. **QR.** QR Code → number → PNG/SVG download; scan to open `wa.me/<number>`.
18. **Themes + resize.** Avatar → Appearance → Light / Dark / **Liquid**; drag the window narrower: sidebar becomes a slide-in menu, grids stack, tables scroll.

## 6. Architecture

```
server/
  index.js           HTTP server, route registration, workers
  seed.js            plans, gateways, tutorials, admin + demo data
  lib/               db (node:sqlite), http (router, static, CSP), auth, crypto, core (settings, plans, limits),
                     wa (Cloud API client), engine (queue, campaigns, inbound, flows, bot, AI), ai
  routes/            account, admin, billing, settings, webhooks, workspace, messaging, commerce
public/
  index.html, css/app.css (3 themes), js/theme.js, js/app.js (shell + router), js/ui.js, js/pages/*
test/e2e.test.js     26 API workflow tests
```

* **Outbound pipeline:** every message is a row in `messages` (`queued` → `sent` → `delivered` → `read` / `failed`). A worker sends ~40/s per tick, enforcing plan message limits, opt-outs, blocked contacts and template approval; Meta status webhooks update rows.
* **Security:** passwords use scrypt; tokens are HMAC-signed; API credentials encrypted at rest and never returned (only `••••1234`); all roles enforced on the server; project isolation on every query; login throttling; strict CSP; uploads limited by type and served with `nosniff` (SVG/HTML never rendered inline); webhooks signature-checked.
* **Single process / SQLite:** ideal for one server. For multiple instances or very high volume, move to PostgreSQL and a job queue.

## 7. Known limits (read before launch)

* Live calls to **Meta, Razorpay, Cashfree, Stripe, Shopify, WooCommerce and AI providers are implemented but could not be exercised here** (no accounts or internet access in the build environment). Everything was verified in sandbox/test mode. Do one real end-to-end pass per provider with small amounts before announcing.
* Tutorial videos are a single placeholder; add your own.
* Flow "wait" steps are held in memory (max 5 min); a server restart during a wait drops that run.
* Email is not sent (invites show a temporary password once). Add SMTP before relying on email.
* Excel import/export uses a bundled SheetJS build in the browser; CSV is the safest format for very large files.
* The login/session token lives in browser storage; keep the site on HTTPS.

## 8. Content notes
* Home-page numbers (10K+ users, 50M+ messages, 99.9% uptime, 6+ years), customer reviews and the dashboard preview numbers were copied from the existing website. Check that you can stand behind them, or edit them in Admin → Website.
* Blog articles and the website text mentioned "Digitpic", another company's web address and phone number; they were replaced with BlueSky Agency details. Policy pages had an unfilled "Add your official business email" line, now filled with the contact email.
* The old pricing mentioned "Contact Custom Fields", Google Sheets and Zapier, which this platform does not have, so they are not shown.

## 9. Logo and colours

The default logo is `public/brand/logo.svg` (a vector redraw of the supplied mark). To use the exact original file, upload it in Admin → General & Branding → Logo and Favicon. The accent colour (default deep green) and the white-label switch are on the same page.
