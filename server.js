const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const { createMailer } = require('./mailer');
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');
const { sql, initDb } = require('./database');
const { registerWasteman } = require('./wasteman');
const { createFxRates } = require('./fx-rates');
const { createBridgeRouter } = require('./bridge');
const { createCrmAccounts } = require('./crm-accounts');
const { createProgrammeRouter, leaveOutProgrammeEntry, applyConfirmedDates } = require('./programme-routes');
const { createPortalRouter } = require('./portal-routes');
const programmeSeries = require('./programme-2027');
const brochurePackages = require('./packages-2027');
const paymentPlan = require('./payment-plan');

// Email goes through mailer.js (the mailbox in the site's settings); with none set, nothing is sent
const mailer = createMailer();
async function sendAdminEmail(subject, html) {
  const to = mailer.adminAddress();
  if (!to) return { sent: false, reason: 'no_address' };
  return mailer.send({ to, subject, html });
}

const app = express();
// Express 4 does not catch errors thrown by async route handlers: the request would hang
// until it timed out. Every route's handlers pass their errors on to the error handler.
const catchAsync = h => (typeof h === 'function' && h.length < 4
  ? (req, res, next) => { try { const r = h(req, res, next); if (r && typeof r.catch === 'function') r.catch(next); } catch (e) { next(e); } }
  : h);
for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
  const add = app[m].bind(app);
  app[m] = (path, ...handlers) => (handlers.length ? add(path, ...handlers.map(catchAsync)) : add(path)); // app.get('setting') still reads settings
}
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'lpgp-tracker-jwt-2024';

// Lazy init: retry on every request until it succeeds once, then skip forever.
let dbInitialized = false;
let dbMigrationsRun = false;
let dbInitPromise = null; // serialise concurrent first-request inits

async function runLateMigrations() {
  const steps = [
    `CREATE TABLE IF NOT EXISTS employee_portfolio_events (id SERIAL PRIMARY KEY, employee_id INTEGER NOT NULL, event_name TEXT NOT NULL, event_date DATE, notes TEXT NOT NULL DEFAULT '', added_by TEXT NOT NULL DEFAULT 'employee', allocated_by INT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
    `CREATE TABLE IF NOT EXISTS employee_reminders (id SERIAL PRIMARY KEY, employee_id INTEGER NOT NULL, title TEXT NOT NULL, reminder_date DATE, is_done BOOLEAN DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW())`,
    `ALTER TABLE day_off_requests ADD COLUMN IF NOT EXISTS reason TEXT`,
    // Sponsorship target for each event, for the Portfolio's progress bars
    `ALTER TABLE portfolio_events ADD COLUMN IF NOT EXISTS revenue_target NUMERIC(14,2)`,
    // Yearly costs the admin enters for the spending summary (rent, cars, taxes...)
    `CREATE TABLE IF NOT EXISTS spending_items (id SERIAL PRIMARY KEY, name TEXT NOT NULL, annual_amount NUMERIC(14,2) NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '', sort_order INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
    // The owner's companies and their Companies House filing deadlines (admin only)
    `CREATE TABLE IF NOT EXISTS companies (id SERIAL PRIMARY KEY, company_number TEXT UNIQUE, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT '',
       incorporated_on DATE, accounts_made_up_to DATE, accounts_due DATE, last_accounts DATE, statement_date DATE, statement_due DATE, last_statement DATE,
       notes TEXT NOT NULL DEFAULT '', checked_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
    // HMRC deadlines: which VAT quarters a company has, and the deadlines ticked as paid or filed
    `ALTER TABLE companies ADD COLUMN IF NOT EXISTS vat TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE companies ADD COLUMN IF NOT EXISTS vat_since DATE`,
    `CREATE TABLE IF NOT EXISTS company_deadlines_done (id SERIAL PRIMARY KEY, company_id INTEGER NOT NULL, kind TEXT NOT NULL, due DATE NOT NULL,
       created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (company_id, kind, due))`,
    // The owner's three companies, put on the list once (company_seed remembers, so one
    // removed later stays removed). Their dates fill in from Companies House on first view.
    `CREATE TABLE IF NOT EXISTS company_seed (id INTEGER PRIMARY KEY)`,
    `INSERT INTO companies (company_number, name)
       SELECT v.number, v.name FROM (VALUES ('12766341', 'LPGPCONNECT.COM LTD'), ('16488381', 'TAMIMI INTERNATIONAL CORP LTD'), ('17011880', 'BESPOKE HEATING AND COOLING LTD')) AS v(number, name)
       WHERE NOT EXISTS (SELECT 1 FROM company_seed WHERE id = 1) ON CONFLICT DO NOTHING`,
    `INSERT INTO company_seed (id) VALUES (1) ON CONFLICT DO NOTHING`,
    // Reference numbers and codes for each company, and the owner's own personal code, kept encrypted
    `ALTER TABLE companies ADD COLUMN IF NOT EXISTS details TEXT`,
    `CREATE TABLE IF NOT EXISTS company_owner (id INTEGER PRIMARY KEY, personal_code TEXT)`,
    // Each quarter's VAT return: the submission receipt, filed under the period it is for
    `CREATE TABLE IF NOT EXISTS vat_returns (id SERIAL PRIMARY KEY, period_end DATE NOT NULL, business_name TEXT NOT NULL DEFAULT '', vat_number TEXT NOT NULL DEFAULT '',
       boxes TEXT, submitted_at TIMESTAMP, receipt_id TEXT NOT NULL DEFAULT '', filed_by TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
       file_name TEXT NOT NULL, file_data TEXT NOT NULL, file_size INT NOT NULL DEFAULT 0, uploaded_by TEXT, deadline_mark_id INT,
       created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE (vat_number, period_end))`,
    // Failed sign-ins, so repeated guessing of a password or PIN is locked out for a while
    `CREATE TABLE IF NOT EXISTS login_failures (id SERIAL PRIMARY KEY, account TEXT NOT NULL, ip TEXT, at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
    `CREATE INDEX IF NOT EXISTS login_failures_account_at ON login_failures (account, at)`,
    // Every upload, view and deletion of someone's passport or driving licence
    `CREATE TABLE IF NOT EXISTS id_doc_events (id SERIAL PRIMARY KEY, employee_id INT NOT NULL, action TEXT NOT NULL, by_name TEXT, ip TEXT, at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
    `ALTER TABLE calendar_reminders ADD COLUMN IF NOT EXISTS visible_to_staff BOOLEAN DEFAULT FALSE`,
    `CREATE TABLE IF NOT EXISTS deal_tracker (
      id SERIAL PRIMARY KEY,
      month_label TEXT NOT NULL DEFAULT '',
      company TEXT NOT NULL,
      paid_inc_vat NUMERIC(12,2),
      deal_amount NUMERIC(12,2),
      tax_vat NUMERIC(12,2),
      date_invoice_issued DATE,
      date_paid DATE,
      bank TEXT DEFAULT '',
      invoice_number TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      invoice_sent TEXT DEFAULT 'no',
      signature_received TEXT DEFAULT 'no',
      initials TEXT DEFAULT '',
      row_color TEXT DEFAULT 'green',
      status TEXT DEFAULT 'active',
      sort_order INT DEFAULT 0,
      created_by INT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`,
    `ALTER TABLE deal_tracker ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active'`,
    `ALTER TABLE deal_tracker ADD COLUMN IF NOT EXISTS is_flagged BOOLEAN DEFAULT FALSE`,
    `ALTER TABLE monthly_payments ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'GBP'`,
    // a payment kept on record but left out of the year's sums (say, one that was for an earlier year)
    `ALTER TABLE monthly_payments ADD COLUMN IF NOT EXISTS uncounted BOOLEAN NOT NULL DEFAULT false`,
    `CREATE TABLE IF NOT EXISTS agenda_notifications (
      id SERIAL PRIMARY KEY,
      event_id INT NOT NULL,
      event_name TEXT NOT NULL DEFAULT '',
      employee_id INT,
      employee_name TEXT NOT NULL DEFAULT '',
      uploaded_at TIMESTAMPTZ DEFAULT NOW(),
      is_read BOOLEAN DEFAULT FALSE
    )`,
    `ALTER TABLE deals ADD COLUMN IF NOT EXISTS deal_month TEXT DEFAULT ''`,
    `ALTER TABLE deals ADD COLUMN IF NOT EXISTS fiscal_year INT`,
    `CREATE TABLE IF NOT EXISTS company_expenses (
      id SERIAL PRIMARY KEY,
      category TEXT NOT NULL DEFAULT 'other',
      description TEXT NOT NULL DEFAULT '',
      vat_status TEXT NOT NULL DEFAULT 'non_vat' CHECK (vat_status IN ('vat','non_vat')),
      amount NUMERIC(12,2) NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'GBP',
      expense_date DATE NOT NULL,
      notes TEXT DEFAULT '',
      receipt_name TEXT,
      receipt_data TEXT,
      created_by INT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`,
    `ALTER TABLE deal_events ADD COLUMN IF NOT EXISTS package_label TEXT NOT NULL DEFAULT ''`,
    // What the package includes for that event, one item per line; pre-fills the invoice
    `ALTER TABLE deal_events ADD COLUMN IF NOT EXISTS package_details TEXT NOT NULL DEFAULT ''`,
    // One-time cleanup: 'Bank' was a junk default the modal used to apply to every deal
    `UPDATE deals SET bank='' WHERE bank='Bank'`,
    `ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS vat_amount NUMERIC(12,2)`,
    `ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'paid'`,
    `ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS due_date DATE`,
    // An expense that mirrors an event expense from the Hotels page (kept in step with it)
    `ALTER TABLE company_expenses ADD COLUMN IF NOT EXISTS hotel_cost_id INT`,
    // The Event kit page was taken out in December 2026. Its table is still kept (here and
    // in the lines for it below), so nothing that was stored in it is lost.
    `CREATE TABLE IF NOT EXISTS event_kits (
      id SERIAL PRIMARY KEY,
      event_id INT NOT NULL,
      agenda_file TEXT DEFAULT '',
      agenda_data TEXT DEFAULT '',
      brochure_url TEXT DEFAULT '',
      brochure_file TEXT DEFAULT '',
      brochure_data TEXT DEFAULT '',
      banner_url TEXT DEFAULT '',
      banner_file TEXT DEFAULT '',
      banner_data TEXT DEFAULT '',
      roundtable_url TEXT DEFAULT '',
      roundtable_file TEXT DEFAULT '',
      roundtable_data TEXT DEFAULT '',
      presentation_url TEXT DEFAULT '',
      presentation_file TEXT DEFAULT '',
      presentation_data TEXT DEFAULT '',
      backdrop_url TEXT DEFAULT '',
      backdrop_file TEXT DEFAULT '',
      backdrop_data TEXT DEFAULT '',
      name_badges_url TEXT DEFAULT '',
      name_badges_file TEXT DEFAULT '',
      name_badges_data TEXT DEFAULT '',
      access_emails TEXT DEFAULT '[]',
      notes TEXT DEFAULT '',
      created_by INT,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(event_id)
    )`,
    `CREATE TABLE IF NOT EXISTS deal_invoices (
      id SERIAL PRIMARY KEY,
      deal_id INT NOT NULL,
      file_type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_data TEXT NOT NULL,
      file_size INT DEFAULT 0,
      created_by INT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS wasteman_memory (
      id SERIAL PRIMARY KEY,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(key)
    )`,
    `ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS quantity INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ`,
    `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS agenda_uploader_name TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS agenda_file_2 TEXT DEFAULT ''`,
    `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS agenda_data_2 TEXT DEFAULT ''`,
    `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS agenda_uploader_name_2 TEXT NOT NULL DEFAULT ''`,
    // Who runs each portfolio (programme series) in a given programme year.
    `CREATE TABLE IF NOT EXISTS portfolio_teams (
      series TEXT NOT NULL,
      programme_year INT NOT NULL,
      sales TEXT NOT NULL DEFAULT '',
      delegates TEXT NOT NULL DEFAULT '',
      production TEXT NOT NULL DEFAULT '',
      co_producer TEXT NOT NULL DEFAULT '',
      updated_by INT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (series, programme_year)
    )`,
    // Each role links to the employee who holds it, so an employee's record
    // can list every portfolio they have worked on. The name columns stay as
    // the label for someone outside the company (no employee row).
    `ALTER TABLE portfolio_teams ADD COLUMN IF NOT EXISTS sales_id INT REFERENCES employees(id) ON DELETE SET NULL`,
    `ALTER TABLE portfolio_teams ADD COLUMN IF NOT EXISTS delegates_id INT REFERENCES employees(id) ON DELETE SET NULL`,
    `ALTER TABLE portfolio_teams ADD COLUMN IF NOT EXISTS production_id INT REFERENCES employees(id) ON DELETE SET NULL`,
    `ALTER TABLE portfolio_teams ADD COLUMN IF NOT EXISTS co_producer_id INT REFERENCES employees(id) ON DELETE SET NULL`,
    // Event kit team (who sees the kit in the staff portal and approves it)
    // and each material's review: {"<type>": {status, note, by, by_id, at}}.
    `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS producer_id INT REFERENCES employees(id) ON DELETE SET NULL`,
    `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS delegates_id INT REFERENCES employees(id) ON DELETE SET NULL`,
    `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS sales_id INT REFERENCES employees(id) ON DELETE SET NULL`,
    `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS item_reviews TEXT NOT NULL DEFAULT '{}'`,
    // Teams per producer group (the producer label on events), keyed by the
    // upper-cased label so "Gio & Karam" and "GIO & KARAM" are one group.
    `CREATE TABLE IF NOT EXISTS producer_teams (
      key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      producer TEXT NOT NULL DEFAULT '', co_producer TEXT NOT NULL DEFAULT '',
      sales TEXT NOT NULL DEFAULT '', delegates TEXT NOT NULL DEFAULT '',
      producer_id INT REFERENCES employees(id) ON DELETE SET NULL,
      co_producer_id INT REFERENCES employees(id) ON DELETE SET NULL,
      sales_id INT REFERENCES employees(id) ON DELETE SET NULL,
      delegates_id INT REFERENCES employees(id) ON DELETE SET NULL,
      updated_by INT, updated_at TIMESTAMPTZ DEFAULT NOW()
    )`,
    // Event kit final versions: once the team approves a draft, the office
    // uploads the final file or link. item_finals: {"<type>": {by, at}}.
    ...['brochure', 'banner', 'roundtable', 'presentation', 'backdrop', 'name_badges'].flatMap(t => [
      `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS ${t}_final_url TEXT`,
      `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS ${t}_final_file TEXT`,
      `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS ${t}_final_data TEXT`,
    ]),
    `ALTER TABLE event_kits ADD COLUMN IF NOT EXISTS item_finals TEXT NOT NULL DEFAULT '{}'`,
    // Who sold a deal, and deals the sales team add from the staff portal:
    // office_seen stays false until someone in the office opens or dismisses it.
    `ALTER TABLE deals ADD COLUMN IF NOT EXISTS sales_employee_id INT REFERENCES employees(id) ON DELETE SET NULL`,
    `ALTER TABLE deals ADD COLUMN IF NOT EXISTS from_portal BOOLEAN NOT NULL DEFAULT FALSE`,
    `ALTER TABLE deals ADD COLUMN IF NOT EXISTS office_seen BOOLEAN NOT NULL DEFAULT TRUE`,
    // When a client has been told to pay by, on the deals where there is a date
    `ALTER TABLE deals ADD COLUMN IF NOT EXISTS payment_due DATE`,
    // Split payment: the months a client pays in and how much in each
    // ([{ month: '2027-01', amount: 5000 }, …]); NULL when it is paid in one go
    `ALTER TABLE deals ADD COLUMN IF NOT EXISTS payment_plan JSONB`,
  ];
  for (const step of steps) {
    try { await sql(step); } catch(e) { console.warn('Migration step skipped:', e.message); }
  }
  // Any passport or licence still stored unencrypted (or under an older key) is encrypted now
  try {
    const n = await require('./id-crypto').reencryptAll(q);
    if (n) console.log(`Encrypted ${n} stored ID document(s)`);
  } catch (e) { console.warn('ID encryption pass failed:', e.message); }
}

async function ensureDb() {
  if (!dbInitialized) {
    // Only one concurrent init attempt at a time; reset on failure so next request can retry
    if (!dbInitPromise) {
      dbInitPromise = initDb()
        // Events in the list take the confirmed 2027 dates before anything reads them
        .then(() => applyConfirmedDates(q).catch(e => console.warn('Confirmed dates not applied:', e.message)))
        .then(() => { dbInitialized = true; })
        .catch(err => { dbInitPromise = null; throw err; });
    }
    await dbInitPromise;
  }
  if (!dbMigrationsRun) {
    dbMigrationsRun = true; // set before running so a failure never blocks the API
    runLateMigrations().catch(e => console.warn('Late migrations failed:', e.message));
  }
}

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));
app.use(cookieParser());

// Serve PWA assets without auth so browsers can install the app
const publicDir = path.join(__dirname, 'public');
app.get('/manifest.json', (req, res) => res.sendFile(path.join(publicDir, 'manifest.json')));
app.get('/sw.js',         (req, res) => res.sendFile(path.join(publicDir, 'sw.js')));
// Real PNG icons (required for iOS apple-touch-icon & Android maskable install)
app.get('/icon-192.png',  (req, res) => { res.setHeader('Cache-Control','public, max-age=604800'); res.sendFile(path.join(publicDir, 'icon-192.png')); });
app.get('/icon-512.png',  (req, res) => { res.setHeader('Cache-Control','public, max-age=604800'); res.sendFile(path.join(publicDir, 'icon-512.png')); });
app.get('/favicon.ico',   (req, res) => { res.setHeader('Cache-Control','public, max-age=604800'); res.type('png'); res.sendFile(path.join(publicDir, 'favicon-32.png')); });

app.get('/', async (req, res, next) => {
  try {
    await ensureDb();
  } catch (err) {
    const hint = !(process.env.DATABASE_URL || process.env.POSTGRES_URL)
      ? '<p>In your <strong>Vercel dashboard</strong>: go to <strong>Storage → Create Database → Postgres</strong>, connect it to this project, then redeploy.</p>'
      : `<p>DB error: ${err.message}</p>`;
    return res.status(503).send(`<!DOCTYPE html><html><head><title>Setup Required</title>
      <style>body{font-family:sans-serif;max-width:600px;margin:80px auto;padding:20px}h1{color:#d93025}</style></head>
      <body><h1>Database Not Connected</h1>${hint}</body></html>`);
  }
  const token = req.cookies.token;
  if (!token) return res.redirect('/login.html');
  try { jwt.verify(token, JWT_SECRET); next(); } catch { res.redirect('/login.html'); }
});

app.use(express.static(path.join(__dirname, 'public')));

app.use('/api', async (req, res, next) => {
  try {
    await ensureDb();
    next();
  } catch (err) {
    const msg = !(process.env.DATABASE_URL || process.env.POSTGRES_URL)
      ? 'No database connected. In Vercel: Storage → Create Database → Postgres → connect project → redeploy.'
      : `Database connection failed: ${err.message}`;
    return res.status(503).json({ error: msg });
  }
});

// Live data: never let a browser or proxy reuse an old answer (a colleague's change
// must show on the next fetch). File downloads that want caching set their own header.
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// Staff portal logins may only use the routes the portal needs. Many office routes
// check only that someone is logged in, so without this a staff member could read or
// change other people's records. Each allowed route still checks the person itself.
const STAFF_ROUTES = [
  /^\/(login|logout|employee-login|me)$/,
  /^\/employee\//,                                  // their own profile, records, onboarding, payslips…
  /^\/my-deals(\/\d+)?$/,                            // sales staff: their own deals
  /^\/my-deals\/\d+\/(withdraw|invoice-details|document)$/, // …withdrawn with a reason, invoiced
  /^\/my-deals\/next-invoice$/,                       // the next free invoice number
  /^\/(contracts|payslips)\/\d+\/file$/,              // their own files (checked by owner)
  /^\/onboarding\/templates\/[a-z_]+\/file$/, /^\/nda-text$/,
];
// Names and team days off; the brochure packages and prices sellers quote from
const STAFF_READ_ONLY = [/^\/employees(\/all)?$/, /^\/calendar$/, /^\/packages$/];
app.use('/api', (req, res, next) => {
  let user = null;
  try { user = req.cookies.token ? jwt.verify(req.cookies.token, JWT_SECRET) : null; } catch { return next(); }
  if (!user || user.role !== 'employee') return next();
  const path = req.path;
  if (STAFF_ROUTES.some(r => r.test(path)) || (req.method === 'GET' && STAFF_READ_ONLY.some(r => r.test(path)))) return next();
  res.status(403).json({ error: 'Not available in the staff portal' });
});

function safeJsonParse(v, fallback) { try { return JSON.parse(v); } catch { return fallback; } }

function requireAuth(req, res, next) {
  const token = req.cookies.token;
  if (!token) return res.status(401).json({ error: 'Not authenticated' });
  let decoded;
  try { decoded = jwt.verify(token, JWT_SECRET); }
  catch { return res.status(401).json({ error: 'Session expired, please log in again' }); }
  req.user = decoded; req.admin = req.user;
  // A manager or accounts sign-in carries the pages the admin lets it open
  if (!Object.hasOwn(ROLE_PAGE_DEFAULTS, decoded.role)) return next();
  loadRolePages().then(
    all => { req.user.pages = new Set(all[decoded.role]); next(); },
    () => res.status(503).json({ error: 'Could not check what this sign-in may open. Please try again.' }));
}

function requireAdmin(req, res, next) {
  if (req.admin?.role !== 'admin') return res.status(403).json({ error: 'Access restricted to admins' });
  next();
}

// ─── WHAT EACH ROLE CAN OPEN ─────────────────────────────────────────────────
// The admin decides which pages the manager and the accounts sign-in can open (Admin page,
// "What each role can do"). The choice is enforced here, on every request for a page's data,
// not only hidden in the menu. Salary, Employees, Spending, Companies and the Admin page are
// not on offer: they stay with the admin whatever is saved.
const ROLE_PAGES = [
  { key: 'calendar',      label: 'Calendar',      about: 'Days off, bank holidays and reminders' },
  { key: 'hotels',        label: 'Hotels',        about: 'What each event costs, and what has been paid' },
  { key: 'deals',         label: 'Deals',         about: 'Sponsorship deals, invoices and what has been paid' },
  { key: 'portfolio',     label: 'Portfolio',     about: 'The events programme, and what each event has brought in' },
  { key: 'expenses',      label: 'Expenses',      about: 'Company costs, receipts and invoices waiting to be paid' },
  { key: 'subscriptions', label: 'Subscriptions', about: 'What the company pays for regularly', inside: 'expenses' },
  { key: 'vat',           label: 'VAT returns',   about: 'Each quarter\u2019s VAT return, with its receipt from HMRC', inside: 'expenses' },
];
// What each role opens until the admin says otherwise: as the tracker has always worked
const ROLE_PAGE_DEFAULTS = {
  manager:  ['calendar', 'hotels', 'deals', 'portfolio', 'expenses', 'subscriptions'],
  accounts: ['calendar', 'hotels', 'deals', 'portfolio', 'expenses', 'subscriptions', 'vat'],
};
const ROLE_PAGES_KEY = 'role_pages';
// A list of pages as it is kept: known pages only, in the usual order, and a tab inside
// Expenses only together with Expenses itself
function cleanRolePages(list) {
  const want = new Set(Array.isArray(list) ? list.map(String) : []);
  return ROLE_PAGES.filter(p => want.has(p.key) && (!p.inside || want.has(p.inside))).map(p => p.key);
}
// Read at most every few seconds: a change made on one server instance reaches the others
// within that time, and the instance that saved it knows at once
let rolePagesCache = { at: 0, value: null };
const ROLE_PAGES_FRESH_MS = 10 * 1000;
async function loadRolePages(fresh) {
  if (!fresh && rolePagesCache.value && Math.abs(Date.now() - rolePagesCache.at) < ROLE_PAGES_FRESH_MS) return rolePagesCache.value;
  const { rows } = await q(`SELECT value FROM app_settings WHERE key = ?`, [ROLE_PAGES_KEY]);
  const saved = rows.length ? safeJsonParse(rows[0].value, {}) : {};
  const value = {};
  for (const [role, usual] of Object.entries(ROLE_PAGE_DEFAULTS)) {
    value[role] = cleanRolePages(saved && Array.isArray(saved[role]) ? saved[role] : usual);
  }
  rolePagesCache = { at: Date.now(), value };
  return value;
}
// May this person open one of these pages? The admin always may; a staff sign-in never
// (the staff portal has its own routes).
function hasPage(req, ...pages) {
  const u = req.admin;
  if (!u) return false;
  if (u.role === 'admin') return true;
  return !!u.pages && pages.some(p => u.pages.has(p));
}
function requirePage(...pages) {
  return (req, res, next) => (hasPage(req, ...pages) ? next() : res.status(403).json({ error: 'Access restricted' }));
}
// For what the staff portal shares with the office (the calendar): staff as
// before, the office by page
function officePage(...pages) {
  return (req, res, next) => ((req.admin?.role === 'employee' || hasPage(req, ...pages)) ? next() : res.status(403).json({ error: 'Access restricted' }));
}

// neon() returns rows array directly; wrap in { rows } for consistent usage throughout
async function q(rawSql, params = []) {
  let i = 0;
  const pgSql = rawSql.replace(/\?/g, () => `$${++i}`);
  const rows = await sql(pgSql, params);
  return { rows };
}

// Every column of a table but the stored files. A file read out of the database counts
// towards the plan's monthly allowance even when it is thrown away here, so lists name
// their columns instead of taking *. Looked up again every ten minutes, for new columns.
const FILE_COLUMNS = { deals: ['invoice1_data', 'invoice2_data'], hotel_expenses: ['invoice_data'] };
const slimSeen = {};
async function slimCols(table, alias = '') {
  let c = slimSeen[table];
  if (!c || Date.now() - c.at > 600000) {
    const { rows } = await q('SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? ORDER BY ordinal_position', [table]);
    c = slimSeen[table] = { at: Date.now(), names: rows.map(x => x.column_name).filter(n => !FILE_COLUMNS[table].includes(n)) };
  }
  return c.names.map(n => `${alias && alias + '.'}"${n}"`).join(', ');
}

// UK PAYE + NI + pension auto-calculation (2024/25 thresholds)
function calcUKNetPay(grossAnnual, pensionRate = 0) {
  const PERSONAL_ALLOWANCE = 12570;
  const BASIC_RATE_LIMIT   = 50270;
  const HIGHER_RATE_LIMIT  = 125140;
  const NI_PRIMARY = 12570;
  const NI_UPPER   = 50270;
  const PENSION_LOWER = 6240;
  const PENSION_UPPER = 50270;

  const taxable   = Math.max(0, grossAnnual - PERSONAL_ALLOWANCE);
  const basicTax  = Math.min(taxable, BASIC_RATE_LIMIT - PERSONAL_ALLOWANCE) * 0.20;
  const higherTax = Math.max(0, Math.min(taxable - (BASIC_RATE_LIMIT - PERSONAL_ALLOWANCE), HIGHER_RATE_LIMIT - BASIC_RATE_LIMIT)) * 0.40;
  const addlTax   = Math.max(0, taxable - (HIGHER_RATE_LIMIT - PERSONAL_ALLOWANCE)) * 0.45;
  const annualTax = basicTax + higherTax + addlTax;

  const ni1 = Math.min(Math.max(0, grossAnnual - NI_PRIMARY), NI_UPPER - NI_PRIMARY) * 0.08;
  const ni2 = Math.max(0, grossAnnual - NI_UPPER) * 0.02;
  const annualNI = ni1 + ni2;

  const qualifying    = Math.min(Math.max(0, grossAnnual - PENSION_LOWER), PENSION_UPPER - PENSION_LOWER);
  const annualPension = qualifying * ((pensionRate || 0) / 100);

  const netAnnual = grossAnnual - annualTax - annualNI - annualPension;
  return {
    income_tax:         parseFloat(annualTax.toFixed(2)),
    national_insurance: parseFloat(annualNI.toFixed(2)),
    pension:            parseFloat(annualPension.toFixed(2)),
    net_annual:         parseFloat(netAnnual.toFixed(2)),
    net_monthly:        parseFloat((netAnnual / 12).toFixed(2)),
    gross_monthly:      parseFloat((grossAnnual / 12).toFixed(2))
  };
}

const SHIFT_HOURS = 8;
const ALLOWED_BREAK_MINUTES = 40;
const DAY_OFF_ALLOWANCE = { payroll: 20, self_employed: 5 };

const { allowanceFor: allowanceForYear } = require('./allowance');
const { selfEmployedYearTarget, salaryOnDate, payBands, periodsFrom, payrollMonths, payrollYear } = require('./salary-periods');
const { trackerGross, payslipDues, contractorYear, statementMonths } = require('./pay-months');
const { readPayslip, whosePayslip, matchPerson, figuresToKeep, nameKey } = require('./payslip-read');
const allowanceFor = (emp, year) => allowanceForYear(emp, year, DAY_OFF_ALLOWANCE);

// Count Mon–Fri days in a given month (no bank holidays — add if needed)
function workingDaysInMonth(year, month) {
  const daysInMonth = new Date(year, month, 0).getDate();
  let count = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const dow = new Date(year, month - 1, d).getDay();
    if (dow >= 1 && dow <= 5) count++;
  }
  return count;
}

// Count Mon–Fri days from startDay to endDay within a single month
function workingDaysInRange(year, month, startDay, endDay) {
  let count = 0;
  for (let d = startDay; d <= endDay; d++) {
    const dow = new Date(year, month - 1, d).getDay();
    if (dow >= 1 && dow <= 5) count++;
  }
  return count;
}

// Calculate earned pay from startDate to endDate (defaults to today if null).
// If startDate is null, uses Jan 1 of the end year.
// Handles: pro-rated first month, full middle months, pro-rated last month.
function calcEarnedPay(annualSalary, startDateStr, endDateStr) {
  if (!annualSalary) return null;
  const end   = endDateStr   ? new Date(endDateStr)   : new Date();
  const start = startDateStr ? new Date(startDateStr) : new Date(end.getFullYear(), 0, 1);
  if (start > end) return null;

  const sY = start.getFullYear(), sM = start.getMonth() + 1, sD = start.getDate();
  const eY = end.getFullYear(),   eM = end.getMonth() + 1,   eD = end.getDate();
  const isSameMonth = sY === eY && sM === eM;

  if (isSameMonth) {
    const totalWD = workingDaysInMonth(sY, sM);
    const worked  = workingDaysInRange(sY, sM, sD, eD);
    const pay = totalWD > 0 ? parseFloat(((annualSalary / 12) * (worked / totalWD)).toFixed(2)) : 0;
    return { start_date: startDateStr, end_date: endDateStr,
             first_month: `${sY}-${String(sM).padStart(2,'0')}`,
             first_month_days: worked, first_month_total_days: totalWD, first_month_pay: pay,
             full_months_count: 0, full_months_pay: 0, last_month_pay: 0, total_expected: pay };
  }

  // First (partial) month
  const totalWDFirst = workingDaysInMonth(sY, sM);
  const wdFirst = workingDaysInRange(sY, sM, sD, new Date(sY, sM, 0).getDate());
  const firstPay = totalWDFirst > 0 ? parseFloat(((annualSalary / 12) * (wdFirst / totalWDFirst)).toFixed(2)) : 0;

  // Full months between first and last
  let fullCount = 0;
  let fy = sY, fm = sM + 1;
  if (fm > 12) { fm = 1; fy++; }
  while (fy < eY || (fy === eY && fm < eM)) { fullCount++; fm++; if (fm > 12) { fm = 1; fy++; } }
  const fullPay = parseFloat(((annualSalary / 12) * fullCount).toFixed(2));

  // Last (partial) month
  const totalWDLast = workingDaysInMonth(eY, eM);
  const wdLast = workingDaysInRange(eY, eM, 1, eD);
  const lastPay = totalWDLast > 0 ? parseFloat(((annualSalary / 12) * (wdLast / totalWDLast)).toFixed(2)) : 0;

  return {
    start_date:           startDateStr,
    end_date:             endDateStr,
    first_month:          `${sY}-${String(sM).padStart(2,'0')}`,
    first_month_days:     wdFirst,
    first_month_total_days: totalWDFirst,
    first_month_pay:      firstPay,
    full_months_count:    fullCount,
    full_months_pay:      fullPay,
    last_month_pay:       lastPay,
    total_expected:       parseFloat((firstPay + fullPay + lastPay).toFixed(2))
  };
}

// Convenience: earned pay from start_date to today (for active employees)
function calcProRatedPay(annualSalary, startDateStr) {
  return calcEarnedPay(annualSalary, startDateStr, null);
}

// Everything the salary screens need about what a person earns in `year`, in one place
// (the admin overview, the staff salary card and the assistant used to each carry their
// own copy of this and drifted apart).
//
// Without a salary change it is the long-standing calculation: pro-rated from the start
// date in the year they started, to the termination date if they left, else the full
// annual salary. A self-employed person whose salary changed (history holds two or more
// salaries) is paid month by month at the salary in force; the first month is priced at
// their starting salary, and `pay_bands` lists the salary steps so it can be shown.
// Only admins see pay. These are every figure that is a salary or is worked out from
// one (day rates, money deducted for days off or lost time), so a manager or the
// accounts login cannot work out what someone earns.
const PAY_FIELDS = ['annual_salary', 'daily_rate', 'pension_rate', 'salary_remaining', 'total_paid_year', 'ref_time_amount', 'ref_amount',
  'excess_day_deduction', 'excess_deduction', 'waived_deduction', 'total_deduction', 'office_deductions', 'breakdown',
  // whether a day off is deducted from salary or not is for the admin alone
  'no_deduction', 'exempt_days', 'charged_days'];
const withoutPay = row => Object.fromEntries(Object.entries(row).filter(([k]) => !PAY_FIELDS.includes(k)));
const payFor = (req, row) => (req.admin && req.admin.role === 'admin' ? row : withoutPay(row));

// What someone is owed for a year, and how much of it is left.
// Payroll: counted in months, at what the person really takes home (see payrollYear):
// the months with no payment logged, less deductions. `lastYearPayments` lets last year's
// payslips set the monthly pay until this year has one. With payslips on file (`slips`,
// as read by payslip-read.js) each month is the figure its payslip should show, worked
// out the way the payroll software does (pay-months.js payslipDues).
// Self-employed: what the months of the year still owe, counted as a running account
// (pay-months.js contractorYear): the year's target, less deductions, less what was paid.
// `skips` is { month: 'later' | 'none' } for months set aside on the Salary page; a month
// marked 'none' is owed nothing. `monthRows` is a row per month for either kind of person.
function yearOwed({ emp, year, history, annualSal, salaryTarget, startDateStr, terminationDateStr, payments, lastYearPayments, deductions,
  slips = [], skips = {}, deductionsByMonth = {}, noneBefore = [] }) {
  const pad2 = n => String(n).padStart(2, '0');
  if (emp.employment_type === 'payroll' && annualSal > 0) {
    const takeHome = a => calcUKNetPay(a, parseFloat(emp.pension_rate) || 0).net_monthly;
    const monthsOf = y => payrollMonths({ history, year: y, startDate: startDateStr, endDate: terminationDateStr, annual: annualSal, netMonthly: takeHome });
    const months = monthsOf(year);
    let exact = null, differs = null, behind = null;
    if (slips.length) {
      const gross = trackerGross({ history, annual: annualSal, startDate: startDateStr, endDate: terminationDateStr, years: [year - 1, year, year + 1] });
      // Months no pay went through payroll for. Last year's count too: tax is worked out
      // on the year so far, so January to March follow from what December paid.
      const none = [...noneBefore, ...Object.keys(skips).filter(m => skips[m] === 'none').map(m => `${year}-${pad2(m)}`)];
      const worked = payslipDues({ slips, gross, history, annual: annualSal, none, months: months.map(m => ({ year, month: m.month })) });
      exact = {};
      for (const m of months) { const d = worked.dues[`${year}-${pad2(m.month)}`]; if (d) exact[m.month] = d; }
      differs = worked.differs; behind = worked.behind;
    }
    const owed = payrollYear({ months, payments, deductions, exact, skips, deductionsByMonth,
      lastYear: lastYearPayments && lastYearPayments.length ? { months: monthsOf(year - 1), payments: lastYearPayments } : null });
    // What a whole month pays now: the figure worked out from the payslips for an ordinary
    // month near this one (or near the end of a year gone by), else the usual payslip, else
    // the estimate. A month whose payslip carries a bonus is not what a month pays.
    const now = new Date(), refMonth = year === now.getFullYear() ? now.getMonth() + 1 : 12;
    const nearest = pick => exact && months.filter(m => m.whole && exact[m.month] && pick(exact[m.month])).sort((a, b) => Math.abs(a.month - refMonth) - Math.abs(b.month - refMonth))[0];
    const ref = nearest(d => d.regular !== false && d.source !== 'rough') || nearest(d => d.regular !== false);
    const sure = !!ref && exact[ref.month].source !== 'rough';
    const monthRows = owed.months.map(r => ({ ...r, deduction: round2(deductionsByMonth[r.month] || 0), figures: exact && exact[r.month] ? exact[r.month].figures : null }));
    return { ...owed, monthRows, differs, behind, fromPayslip: owed.fromPayslip || !!ref, exactPay: sure,
      monthlyPay: ref ? exact[ref.month].due : round2(takeHome(annualSal) * owed.rate) };
  }
  const totalPaid = payments.reduce((a, b) => a + (parseFloat(b.amount) || 0), 0);
  // A month for each month of work, kept as a running account (they are often paid ahead, or
  // unevenly, and a deduction can be worth more than the month it falls in): contractorYear
  const worth = annualSal > 0 ? payrollMonths({ history, year, startDate: startDateStr, endDate: terminationDateStr, annual: annualSal, netMonthly: a => a / 12 }) : [];
  const account = contractorYear({ months: worth, payments, deductions: deductionsByMonth, skips });
  // As the page shows it: what is owed now sits on the month in hand (statementMonths)
  const today = new Date(), current = year < today.getFullYear() ? 13 : year === today.getFullYear() ? today.getMonth() + 1 : 0;
  const monthRows = statementMonths(account.months, current);
  // Nothing is owed for a month marked 'none', so it comes off the year (and with no month
  // of work in the year at all, nothing is owed for it)
  const notOwed = worth.filter(m => skips[m.month] === 'none' && !account.months.find(r => r.month === m.month).logged).reduce((a, m) => a + m.due, 0);
  const target = worth.length ? Math.max(0, salaryTarget - notOwed) : 0;
  // What is left is what the months still owe, less anything paid or deducted over the
  // year's pay, so the year and its months can never disagree. It is the year's pay, less
  // deductions, less what was paid, to the penny, but for the small shortfall let go at the
  // very end of the year (`rounding`: never more than half a percent of one month's pay).
  const remaining = account.remaining, owed = Math.max(0, remaining);
  const taken = Object.values(deductionsByMonth).reduce((a, b) => a + (parseFloat(b) || 0), 0);
  return { target: round2(target), remaining, totalPaid: round2(totalPaid), months: null, monthRows, differs: null,
    rounding: worth.length ? round2(target - taken - totalPaid - remaining) : 0,
    // (the share of what is payable that has been paid: nothing paid is 0%, even when
    // deductions have covered everything)
    pct: totalPaid + owed > 0 ? Math.min(100, Math.round(totalPaid / (totalPaid + owed) * 100)) : 0 };
}

// Last year's payments for a payroll person (nobody else's pay is counted in months)
const lastYearPayroll = async (emp, year) => (emp.employment_type !== 'payroll' ? []
  : (await q('SELECT payment_month, amount FROM monthly_payments WHERE employee_id = ? AND payment_year = ? AND NOT uncounted', [emp.id, year - 1])).rows);
const round2 = v => Math.round(v * 100) / 100;

// The payslips on file as read from their PDFs (never the files), for the years around
// `year`, and the months set aside on the Salary page (`skips`, with last year's
// nothing-owed months as 'YYYY-MM' in `noneBefore`). One query each for everybody, or for
// one person when `empId` is given. Returned as maps by employee id.
async function payslipsAndSkips(year, empId = null) {
  const who = empId ? ' AND employee_id = ?' : '', args = empId ? [empId] : [];
  const [{ rows: slipRows }, { rows: skipRows }] = await Promise.all([
    q(`SELECT id, employee_id, pay_year, pay_month, file_name, payment_amount, figures FROM employee_payslips WHERE pay_year BETWEEN ? AND ?${who}`, [year - 1, year + 1, ...args]),
    q(`SELECT id, employee_id, pay_year, pay_month, kind, note FROM pay_skips WHERE (pay_year = ? OR (pay_year = ? AND kind = 'none'))${who}`, [year, year - 1, ...args]),
  ]);
  const slips = new Map(), skips = new Map(), noneBefore = new Map();
  for (const r of slipRows) {
    let figures = null;
    try { figures = r.figures ? JSON.parse(r.figures) : null; } catch { figures = null; }
    // The month it is filed under is the month it counts for
    if (figures) figures.period = { ...(figures.period || {}), year: r.pay_year, month: r.pay_month };
    if (!slips.has(r.employee_id)) slips.set(r.employee_id, []);
    slips.get(r.employee_id).push({ id: r.id, year: r.pay_year, month: r.pay_month, name: r.file_name,
      amount: r.payment_amount == null ? null : parseFloat(r.payment_amount), figures });
  }
  for (const r of skipRows) {
    // (last year's nothing-owed months only matter to the sums: see yearOwed)
    const into = Number(r.pay_year) === Number(year) ? skips : noneBefore;
    if (!into.has(r.employee_id)) into.set(r.employee_id, []);
    if (into === skips) into.get(r.employee_id).push({ id: r.id, month: r.pay_month, kind: r.kind, note: r.note || '' });
    else into.get(r.employee_id).push(`${r.pay_year}-${String(r.pay_month).padStart(2, '0')}`);
  }
  return { slips, skips, noneBefore };
}

// Money taken off for days off and office deductions, by the month it falls in
function deductionsByMonth(year, dayBreakdown, officeRows) {
  const out = {};
  for (const b of dayBreakdown || []) if (Number(b.year) === Number(year) && b.deduction > 0) out[b.month] = round2((out[b.month] || 0) + b.deduction);
  for (const o of officeRows || []) {
    const d = String(o.deduction_date || '');
    if (d.startsWith(`${year}-`)) { const m = Number(d.slice(5, 7)); out[m] = round2((out[m] || 0) + (parseFloat(o.amount) || 0)); }
  }
  return out;
}

// Office deductions and bonuses belong to the year they are dated in
const sumForYear = (rows, dateKey, year) =>
  parseFloat(rows.filter(r => String(r[dateKey] || '').startsWith(String(year))).reduce((a, r) => a + (parseFloat(r.amount) || 0), 0).toFixed(2));

function yearPayFigures({ emp, year, history, annualSal, startDateStr, terminationDateStr, isTerminated }) {
  const startedThisYear = !!(startDateStr && startDateStr.startsWith(String(year)));
  const stepped = emp.employment_type === 'self_employed' && periodsFrom(history).length >= 2;
  const startSal = stepped ? salaryOnDate(history, startDateStr || `${year}-01-01`, annualSal) : annualSal;

  // A leaver's pay for this year runs from the later of their start and 1 January
  // to the earlier of their leaving date and 31 December (nothing if they left before it)
  const yrFrom = startDateStr && startDateStr > `${year}-01-01` ? startDateStr : `${year}-01-01`;
  const yrTo = terminationDateStr && terminationDateStr < `${year}-12-31` ? terminationDateStr : `${year}-12-31`;
  const leftBeforeYear = isTerminated && !!terminationDateStr && terminationDateStr < `${year}-01-01`;
  const earnedPay = isTerminated
    ? (leftBeforeYear ? null : calcEarnedPay(startSal, yrFrom, yrTo))
    : (startedThisYear ? calcProRatedPay(startSal, startDateStr) : null);

  // First-month full payment: start date -> end of start month (regardless of today)
  let firstMonthFull = null;
  if (!isTerminated && startedThisYear && startDateStr) {
    const [fY, fM] = startDateStr.split('-').map(Number);
    const lastDay = new Date(fY, fM, 0).getDate();
    firstMonthFull = calcEarnedPay(startSal, startDateStr, `${fY}-${String(fM).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`);
  }

  // Salary target for the year: terminated -> earned to the termination date,
  // started this year -> pro-rated to 31 Dec, otherwise the full annual salary
  let salaryTarget = annualSal;
  if (isTerminated) {
    salaryTarget = leftBeforeYear ? 0 : (earnedPay?.total_expected ?? annualSal);
  } else if (startedThisYear) {
    const yearEnd = calcEarnedPay(startSal, startDateStr, `${year}-12-31`);
    salaryTarget = yearEnd?.total_expected ?? annualSal;
  }

  let bands = [];
  if (stepped) {
    const total = selfEmployedYearTarget({ history, year, startDate: startDateStr, endDate: terminationDateStr });
    if (total !== null) {
      salaryTarget = total;
      bands = payBands({ history, year, startDate: startDateStr, endDate: terminationDateStr });
      // "Earned to date" follows the same steps, so it agrees with the target
      if (earnedPay && startedThisYear) {
        const endIso = terminationDateStr || new Date().toISOString().slice(0, 10);
        const toDate = selfEmployedYearTarget({ history, year, startDate: startDateStr, endDate: endIso });
        if (toDate !== null) {
          const last = startSal > 0 ? earnedPay.last_month_pay * (salaryOnDate(history, endIso, startSal) / startSal) : earnedPay.last_month_pay;
          earnedPay.last_month_pay = parseFloat(last.toFixed(2));
          earnedPay.full_months_pay = parseFloat((toDate - earnedPay.first_month_pay - earnedPay.last_month_pay).toFixed(2));
          earnedPay.total_expected = toDate;
        }
      }
    }
  }
  return { earnedPay, firstMonthFull, salaryTarget, startedThisYear, payBands: bands };
}

// Daily rate for a specific month: (annual ÷ 12) ÷ working days in that month
function dailyRateForMonth(annualSalary, year, month) {
  return (annualSalary / 12) / workingDaysInMonth(year, month);
}

// A day off is exempt only on an explicit true. Never use a bare truthy test:
// were the driver ever to hand back Postgres' 't'/'f' as strings, 'f' is truthy
// in JS and would silently stop charging for days that should be charged.
const isExemptDay = v => v === true || v === 1 || v === 't' || v === 'true';

// Walk day-off records in date order; first N days are free (allowance),
// excess days are charged at the daily rate of the month they fall in.
//
// A record flagged no_deduction is an approved day off that must never cost the
// employee money. It still shows in the days-used total and can still push that
// total past the allowance on screen — but it is skipped entirely by the charging
// walk, so it neither gets charged itself nor uses up a free day that an ordinary
// day off would otherwise have claimed.
async function calcExcessDeductions(empId, year, annualSalary, allowance) {
  const { rows } = await q(`
    SELECT record_date::TEXT AS record_date, is_day_off, no_deduction
    FROM daily_records
    WHERE employee_id = ? AND EXTRACT(YEAR FROM record_date) = ? AND is_day_off > 0
    ORDER BY record_date ASC
  `, [empId, year]);

  // A day off is priced at the salary in force on that day, so a raise in November
  // never re-prices days taken in the spring. With no salary changes on record this is
  // simply the current salary, as before.
  const { rows: history } = await q(
    'SELECT id, annual_salary, effective_from::TEXT AS effective_from FROM salary_history WHERE employee_id = ?', [empId]);
  const salaryOn = day => salaryOnDate(history, day, annualSalary);

  // Charge walk. countExempt=false skips exempt days (the real figure); passing
  // true prices the same year as if nothing were exempt, so the difference is
  // exactly what the exemptions saved.
  function charge(countExempt) {
    let used = 0, excess = 0, total = 0;
    const months = {};
    for (const r of rows) {
      const val = parseFloat(r.is_day_off);
      if (!countExempt && isExemptDay(r.no_deduction)) continue;
      const freeRemaining = Math.max(0, allowance - used);
      const excessHere    = Math.max(0, val - freeRemaining);
      used += val;
      if (excessHere <= 0) continue;

      const [y, m] = r.record_date.split('-').map(Number);
      const wDays  = workingDaysInMonth(y, m);
      const rate   = dailyRateForMonth(salaryOn(r.record_date), y, m);
      const amount = excessHere * rate;
      total  += amount;
      excess += excessHere;

      const key = `${y}-${String(m).padStart(2, '0')}`;
      if (!months[key]) {
        months[key] = { year: y, month: m, working_days: wDays, rate: parseFloat(rate.toFixed(4)),
                        days: 0, exempt_days: 0, deduction: 0 };
      }
      months[key].days      += excessHere;
      months[key].deduction += amount;
    }
    return { charged_days: excess, deduction: total, months };
  }

  const actual = charge(false);          // what is really taken off their salary
  const ifNoneExempt = charge(true);     // what it would have been without the flags

  // Days taken, exempt or not — this is the figure shown as "X used / Y allowed"
  let daysUsed = 0, exemptDays = 0;
  for (const r of rows) {
    const val = parseFloat(r.is_day_off);
    daysUsed += val;
    if (isExemptDay(r.no_deduction)) {
      exemptDays += val;
      // Surface exempt days in the month breakdown even when nothing is charged
      const [y, m] = r.record_date.split('-').map(Number);
      const key = `${y}-${String(m).padStart(2, '0')}`;
      if (!actual.months[key]) {
        actual.months[key] = { year: y, month: m, working_days: workingDaysInMonth(y, m),
                               rate: parseFloat(dailyRateForMonth(salaryOn(r.record_date), y, m).toFixed(4)),
                               days: 0, exempt_days: 0, deduction: 0 };
      }
      actual.months[key].exempt_days += val;
    }
  }

  const breakdown = Object.values(actual.months)
    .sort((x, y) => (x.year - y.year) || (x.month - y.month))
    .map(b => ({ ...b, exempt_days: parseFloat(b.exempt_days.toFixed(1)), deduction: parseFloat(b.deduction.toFixed(2)) }));

  return {
    total_days_off:   daysUsed,
    // Days over the allowance as shown on screen — exempt days included
    excess_days:      parseFloat(Math.max(0, daysUsed - allowance).toFixed(1)),
    // Days actually charged for
    charged_days:     parseFloat(actual.charged_days.toFixed(1)),
    exempt_days:      parseFloat(exemptDays.toFixed(1)),
    excess_deduction: parseFloat(actual.deduction.toFixed(2)),
    waived_deduction: parseFloat((ifNoneExempt.deduction - actual.deduction).toFixed(2)),
    breakdown
  };
}

// ─── OPS BRIDGE ──────────────────────────────────────────────────────────────
// Read-only surface for the Sales CRM (LPGP-CRM). Authenticated by the shared
// OPS_BRIDGE_KEY secret rather than an admin cookie — the caller is a server,
// not a browser. Mounted before the auth routes so it never inherits them.
app.use('/api/bridge', createBridgeRouter({ q, ensureDb, insertDealEvents, saveInvoiceDetails,
  renderInvoiceDoc: async body => renderInvoiceDoc(await withEventDates(body)), lastInvoice }));
// The confirmed programme, reconciled against existing events. Admin-only:
// applying it renames rows that deals are allocated to.
// Filling the events list from the calendar is Portfolio work: a manager needs that page
app.use('/api/programme', createProgrammeRouter({ q, requireAuth,
  requireAdminOrManager: (req, res, next) => requireAdminOrManager(req, res, () => requirePage('portfolio')(req, res, next)) }));

// Staff portal: onboarding, payslips, bank holidays, holiday requests, probation
app.use('/api', createPortalRouter({ q, requireAuth, requireAdmin, requireAdminOrManager, allowanceFor, notifyAdmin: sendAdminEmail, mailer }));

// ─── AUTH ────────────────────────────────────────────────────────────────────

// Sign-in lockout: after LOGIN_MAX_FAILURES wrong attempts on one account (or from one
// address) within LOGIN_WINDOW_MIN minutes, that sign-in is refused until the window passes.
// Admins can open every passport on file, and a staff PIN is only 4-6 digits, so guessing
// has to be slow. Kept in the database because serverless instances share no memory.
const LOGIN_MAX_FAILURES = 8, LOGIN_WINDOW_MIN = 15;
const clientIp = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().slice(0, 64);
async function loginLocked(account, ip) {
  try {
    const { rows } = await q(
      `SELECT COUNT(*) FILTER (WHERE account = ?) AS acct, COUNT(*) FILTER (WHERE ip = ?) AS addr
       FROM login_failures WHERE at > NOW() - make_interval(mins => ?::int)`, [account, ip, LOGIN_WINDOW_MIN]);
    return Number(rows[0].acct) >= LOGIN_MAX_FAILURES || Number(rows[0].addr) >= LOGIN_MAX_FAILURES * 3;
  } catch { return false; } // the table appears with the late migrations; never block sign-in on it
}
async function loginFailed(account, ip) {
  try {
    await q('INSERT INTO login_failures (account, ip) VALUES (?, ?)', [account, ip]);
    await q(`DELETE FROM login_failures WHERE at < NOW() - interval '1 day'`);
  } catch { /* see loginLocked */ }
}
async function loginSucceeded(account) {
  try { await q('DELETE FROM login_failures WHERE account = ?', [account]); } catch { /* see loginLocked */ }
}
const LOCKED_MSG = `Too many wrong attempts. For security, sign-in is paused for ${LOGIN_WINDOW_MIN} minutes.`;
// Sign-in cookies only travel over HTTPS on the live site
const COOKIE_SECURE = !!process.env.VERCEL;

app.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const account = 'admin:' + String(username || '').trim().toLowerCase();
    const ip = clientIp(req);
    if (await loginLocked(account, ip)) return res.status(429).json({ error: LOCKED_MSG });
    const { rows } = await q('SELECT * FROM admins WHERE username = ?', [username]);
    const admin = rows[0];
    if (!admin || !bcrypt.compareSync(String(password || ''), admin.password_hash)) {
      await loginFailed(account, ip);
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    await loginSucceeded(account);
    const token = jwt.sign(
      { id: admin.id, username: admin.username, role: admin.role },
      JWT_SECRET,
      { expiresIn: '8h' }
    );
    res.cookie('token', token, { httpOnly: true, sameSite: 'strict', secure: COOKIE_SECURE, maxAge: 8 * 60 * 60 * 1000 });
    res.json({ success: true, role: admin.role, username: admin.username });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ success: true });
});

app.post('/api/employee-login', async (req, res) => {
  try {
    const { email, pin } = req.body;
    if (!email || !pin) return res.status(400).json({ error: 'Email and PIN required' });
    const account = 'staff:' + String(email).trim().toLowerCase();
    const ip = clientIp(req);
    if (await loginLocked(account, ip)) return res.status(429).json({ error: LOCKED_MSG });
    const { rows } = await q(`SELECT * FROM employees WHERE LOWER(email) = LOWER(?) AND active = 1`, [email.trim()]);
    const emp = rows[0];
    if (!emp || !emp.portal_pin) { await loginFailed(account, ip); return res.status(401).json({ error: 'Invalid email or PIN' }); }
    // PINs are stored as plaintext digits; tolerate legacy bcrypt-hashed PINs too
    const stored = String(emp.portal_pin);
    const given = String(pin).trim();
    const pinOk = stored.startsWith('$2') ? bcrypt.compareSync(given, stored) : stored === given;
    if (!pinOk) { await loginFailed(account, ip); return res.status(401).json({ error: 'Invalid email or PIN' }); }
    await loginSucceeded(account);
    const token = jwt.sign({ role: 'employee', employee_id: emp.id, name: emp.name, email: emp.email }, JWT_SECRET, { expiresIn: '12h' });
    res.cookie('token', token, { httpOnly: true, sameSite: 'strict', secure: COOKIE_SECURE, maxAge: 12 * 60 * 60 * 1000 });
    res.json({ success: true, role: 'employee', name: emp.name, employee_id: emp.id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/me', requireAuth, async (req, res) => {
  if (req.user.role === 'employee') {
    // employment_type decides what the portal shows (payslips are payroll-only)
    let employment_type = null;
    try { employment_type = ((await q('SELECT employment_type FROM employees WHERE id = ?', [req.user.employee_id])).rows[0] || {}).employment_type || null; } catch {}
    return res.json({ role: 'employee', employee_id: req.user.employee_id, name: req.user.name, email: req.user.email, employment_type });
  }
  const role = req.user.role || 'admin';
  // `pages`: which of the pages on offer this sign-in can open (the menu follows it).
  // `fx`: this month's exchange rates, for the figures shown in pounds
  res.json({ username: req.user.username, role, pages: role === 'admin' ? ROLE_PAGES.map(p => p.key) : [...(req.user.pages || [])], fx: await fxRates() });
});

// Exchange rates to the pound, checked once a month and kept in the settings (fx-rates.js)
const fxRates = createFxRates({
  load: async () => (await q(`SELECT value FROM app_settings WHERE key = 'fx_rates'`)).rows[0]?.value,
  save: text => q(`INSERT INTO app_settings (key, value) VALUES ('fx_rates', ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [text]),
});

// What the manager and the accounts sign-in can open: read and changed by the admin only
const roleAccessView = roles => ({ pages: ROLE_PAGES, roles, usual: ROLE_PAGE_DEFAULTS });
app.get('/api/role-access', requireAuth, requireAdmin, async (req, res) => {
  try { res.json(roleAccessView(await loadRolePages(true))); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.put('/api/role-access', requireAuth, requireAdmin, async (req, res) => {
  try {
    const now = await loadRolePages(true);
    const next = {};
    // A role that is not in the request keeps what it has
    for (const role of Object.keys(ROLE_PAGE_DEFAULTS)) next[role] = Array.isArray(req.body?.[role]) ? cleanRolePages(req.body[role]) : now[role];
    await q(
      `INSERT INTO app_settings (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [ROLE_PAGES_KEY, JSON.stringify(next)]);
    rolePagesCache = { at: Date.now(), value: next };
    res.json(roleAccessView(next));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PWA icons — generated as SVG served with image/png MIME for compatibility
// ─── ADMINS ──────────────────────────────────────────────────────────────────

app.get('/api/admins', requireAuth, async (req, res) => {
  if (req.admin.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { rows } = await q('SELECT id, username, role, created_at FROM admins ORDER BY id');
  res.json(rows);
});

app.post('/api/admins', requireAuth, async (req, res) => {
  if (req.admin.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { username, password, role } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  const hash = bcrypt.hashSync(password, 10);
  try {
    const { rows } = await q(
      'INSERT INTO admins (username, password_hash, role) VALUES (?, ?, ?) RETURNING id',
      [username, hash, role || 'manager']
    );
    res.json({ id: rows[0].id, username, role: role || 'manager' });
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ error: 'Username already exists' });
    throw e;
  }
});

app.delete('/api/admins/:id', requireAuth, async (req, res) => {
  if (req.admin.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  if (parseInt(req.params.id) === req.admin.id) return res.status(400).json({ error: 'Cannot delete your own account' });
  await q('DELETE FROM admins WHERE id = ?', [req.params.id]);
  res.json({ success: true });
});

app.put('/api/admins/:id/password', requireAuth, async (req, res) => {
  if (req.admin.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const { password } = req.body;
  if (!password) return res.status(400).json({ error: 'Password required' });
  await q('UPDATE admins SET password_hash = ? WHERE id = ?', [bcrypt.hashSync(password, 10), req.params.id]);
  res.json({ success: true });
});

// ─── EMPLOYEES ───────────────────────────────────────────────────────────────

// What a non-admin may see of an employee row: no pay, and never the portal PIN
// (colleagues could read each other's PINs and log in as them). has_pin says whether one is set.
const publicEmployee = ({ portal_pin, ...rest }) => ({ ...withoutPay(rest), has_pin: !!portal_pin });
// Staff see colleagues in the team directory: who they are and how to reach them, nothing from HR
const staffEmployee = ({ id, name, job_title, department, email, phone, active, employment_type }) =>
  ({ id, name, job_title, department, email, phone, active, employment_type });
const employeeView = role => (role === 'admin' ? r => r : role === 'employee' ? staffEmployee : publicEmployee);

app.get('/api/employees', requireAuth, async (req, res) => {
  const { rows } = await q('SELECT * FROM employees WHERE active = 1 ORDER BY name');
  res.json(rows.map(employeeView(req.user.role)));
});

app.get('/api/employees/all', requireAuth, async (req, res) => {
  const { rows } = await q('SELECT * FROM employees ORDER BY name');
  res.json(rows.map(employeeView(req.user.role)));
});

// The contract's cover-page terms, as stored on the employee
const contractTerms = ({ work_arrangement, country }) => [
  ['remote', 'office', 'hybrid'].includes(work_arrangement) ? work_arrangement : 'office',
  String(country || '').trim().slice(0, 80),
];

// Managers can add people (new producer teams on the Portfolio page); pay and the portal PIN are set by an admin
app.post('/api/employees', requireAuth, requireAdminOrManager, async (req, res) => {
  const isAdmin = req.admin.role === 'admin';
  const { name, employment_type, currency, start_date, job_title, department, phone, email,
          contract_end_date, probation_end_date, working_pattern, work_arrangement, country } = req.body;
  const { annual_salary, pension_rate, portal_pin } = isAdmin ? req.body : {};
  if (!name) return res.status(400).json({ error: 'Name required' });
  // A PIN set while adding them is their portal login; it used to be dropped here
  const pinVal = portal_pin ? String(portal_pin).replace(/\D/g, '').slice(0, 6) || null : null;
  const annualSal = parseFloat(annual_salary) || 0;
  const daily_rate = parseFloat((annualSal / 260).toFixed(4));
  const cur = ['GBP','AED','PHP'].includes(currency) ? currency : 'GBP';
  const pensionRate = (employment_type === 'payroll' && pension_rate != null && pension_rate !== '') ? parseFloat(pension_rate) : 0;
  const { rows } = await q(
    `INSERT INTO employees
       (name, daily_rate, employment_type, annual_salary, currency, start_date, pension_rate,
        job_title, department, phone, email, contract_end_date, probation_end_date, working_pattern, portal_pin,
        work_arrangement, country, starter_form_required)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [name, daily_rate, employment_type || 'payroll', annualSal, cur, start_date ? String(start_date).slice(0, 10) : null, pensionRate,
     job_title || '', department || '', phone || '', email || '', contract_end_date ? String(contract_end_date).slice(0, 10) : null,
     probation_end_date ? String(probation_end_date).slice(0, 10) : null, working_pattern === 'part-time' ? 'part-time' : 'full-time', pinVal,
     ...contractTerms({ work_arrangement, country }),
     (employment_type || 'payroll') === 'payroll']
  );
  if (pinVal) await requireOnboardingForNewLogin(rows[0].id, false);
  res.json({ id: rows[0].id, name, daily_rate });
});

// Giving someone their first portal PIN is a new login: their first sign-in walks them
// through onboarding (details, ID, NDA). Existing logins are left alone.
async function requireOnboardingForNewLogin(empId, hadPin) {
  if (hadPin) return;
  await q(
    `INSERT INTO employee_onboarding (employee_id, required) VALUES (?, true)
     ON CONFLICT (employee_id) DO UPDATE SET required = true WHERE employee_onboarding.completed_at IS NULL`,
    [empId]);
}

app.put('/api/employees/:id', requireAuth, requireAdmin, async (req, res) => {
  const { name, active, employment_type, annual_salary, currency, salary_reason, salary_effective,
          start_date, pension_rate, job_title, department, phone, email, contract_end_date,
          probation_end_date, portal_pin, working_pattern, work_arrangement, country, salary_correction } = req.body;
  const annualSal = parseFloat(annual_salary) || 0;
  const daily_rate = parseFloat((annualSal / 260).toFixed(4));
  const cur = ['GBP','AED','PHP'].includes(currency) ? currency : 'GBP';
  const pensionRate = (employment_type === 'payroll' && pension_rate != null && pension_rate !== '') ? parseFloat(pension_rate) : 0;

  const { rows: current } = await q('SELECT annual_salary, currency, start_date, portal_pin, active FROM employees WHERE id = ?', [req.params.id]);
  const salaryChanged = current[0] && parseFloat(current[0].annual_salary) !== annualSal;
  // A correction: the old figure was wrong, so nothing is logged as a change. The salary
  // in force now is corrected in the history too, so past months use the right figure.
  if (salaryChanged && salary_correction) {
    const { rows: inForce } = await q(
      `SELECT id FROM salary_history WHERE employee_id = ? AND effective_from <= CURRENT_DATE
       ORDER BY effective_from DESC, created_at DESC LIMIT 1`, [req.params.id]);
    if (inForce[0]) await q('UPDATE salary_history SET annual_salary = ?, currency = ? WHERE id = ?', [annualSal, cur, inForce[0].id]);
  }
  // A pay change: log the old salary to history before updating
  if (salaryChanged && !salary_correction) {
    // First recorded change: log the salary they had until now, so the year's pay
    // can be worked out month by month instead of repricing the whole year.
    const { rows: hist } = await q('SELECT id FROM salary_history WHERE employee_id = ? LIMIT 1', [req.params.id]);
    if (!hist.length && parseFloat(current[0].annual_salary) > 0) {
      const wasStart = current[0].start_date ? current[0].start_date.toISOString().slice(0, 10) : '2000-01-01';
      await q(
        'INSERT INTO salary_history (employee_id, annual_salary, currency, effective_from, reason, created_by) VALUES (?, ?, ?, ?, ?, ?)',
        [req.params.id, current[0].annual_salary, current[0].currency || cur, wasStart, 'Salary before first change', req.admin.id]
      );
    }
    await q(
      'INSERT INTO salary_history (employee_id, annual_salary, currency, effective_from, reason, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      [req.params.id, annualSal, cur,
       salary_effective || new Date().toISOString().slice(0,10),
       salary_reason || '',
       req.admin.id]
    );
  }

  const pinVal = portal_pin ? String(portal_pin).replace(/\D/g,'').slice(0,6) || null : null;

  await q(
    `UPDATE employees SET name=?, daily_rate=?, active=?, employment_type=?, annual_salary=?,
     currency=?, start_date=CASE WHEN ?::boolean THEN ?::date ELSE start_date END, pension_rate=?,
     job_title=?, department=?, phone=?, email=?, contract_end_date=?, portal_pin=COALESCE(?, portal_pin),
     probation_review_done_at=CASE WHEN ?::boolean AND probation_end_date IS DISTINCT FROM ?::date THEN NULL ELSE probation_review_done_at END,
     probation_end_date=CASE WHEN ?::boolean THEN ?::date ELSE probation_end_date END,
     working_pattern=COALESCE(?, working_pattern),
     work_arrangement=COALESCE(?, work_arrangement), country=COALESCE(?, country)
     WHERE id=?`,
    [name, daily_rate, active !== undefined ? active : (current[0] ? current[0].active : 1), employment_type || 'payroll',
     annualSal, cur, start_date !== undefined, start_date ? String(start_date).slice(0, 10) : null, pensionRate,
     job_title || '', department || '', phone || '', email || '',
     contract_end_date ? String(contract_end_date).slice(0, 10) : null, pinVal,
     probation_end_date !== undefined, probation_end_date ? String(probation_end_date).slice(0, 10) : null,
     probation_end_date !== undefined, probation_end_date ? String(probation_end_date).slice(0, 10) : null,
     working_pattern === 'part-time' || working_pattern === 'full-time' ? working_pattern : null,
     ...(work_arrangement === undefined && country === undefined ? [null, null] : contractTerms({ work_arrangement, country })),
     req.params.id]
  );
  if (pinVal) await requireOnboardingForNewLogin(req.params.id, !!(current[0] && current[0].portal_pin));
  res.json({ success: true });
});

// Where people work, for several of them in one go (Employees, Place of work). Only that
// changes. A contract already signed keeps the wording it was signed with; one still waiting
// for a signature reads from the record, so it follows.
const WORK_ARRANGEMENTS = ['office', 'hybrid', 'remote'];
app.post('/api/employees/work-arrangements', requireAuth, requireAdmin, async (req, res) => {
  try {
    const list = req.body && Array.isArray(req.body.changes) ? req.body.changes : null;
    if (!list || !list.length) return res.status(400).json({ error: 'Nothing to change' });
    if (list.length > 1000) return res.status(400).json({ error: 'Too many people in one go' });
    const want = new Map();
    for (const c of list) {
      const id = Number(c && c.id);
      if (!Number.isInteger(id) || id <= 0 || !WORK_ARRANGEMENTS.includes(c.work_arrangement)) return res.status(400).json({ error: 'One of the choices is not a place of work' });
      want.set(id, c.work_arrangement);
    }
    let changed = 0;
    for (const [id, where] of want) {
      const { rows } = await q('UPDATE employees SET work_arrangement = ? WHERE id = ? AND work_arrangement <> ? RETURNING id', [where, id, where]);
      changed += rows.length;
    }
    res.json({ ok: true, changed });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.patch('/api/employees/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { portal_pin } = req.body;
    const pinVal = portal_pin ? String(portal_pin).replace(/\D/g,'').slice(0,6) || null : null;
    const { rows: before } = await q('SELECT portal_pin FROM employees WHERE id=?', [req.params.id]);
    const { rows } = await q('UPDATE employees SET portal_pin=? WHERE id=? RETURNING id', [pinVal, req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    if (pinVal) await requireOnboardingForNewLogin(req.params.id, !!(before[0] && before[0].portal_pin));
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/employees/:id/terminate', requireAuth, requireAdmin, async (req, res) => {
  const { termination_date, termination_reason } = req.body;
  if (!termination_date) return res.status(400).json({ error: 'termination_date required' });
  await q(
    'UPDATE employees SET active = 0, termination_date = ?, termination_reason = ? WHERE id = ?',
    [termination_date, termination_reason || '', req.params.id]
  );
  res.json({ success: true });
});

app.post('/api/employees/:id/reactivate', requireAuth, requireAdmin, async (req, res) => {
  await q(
    'UPDATE employees SET active = 1, termination_date = NULL, termination_reason = NULL WHERE id = ?',
    [req.params.id]
  );
  res.json({ success: true });
});

app.delete('/api/employees/:id', requireAuth, requireAdmin, async (req, res) => {
  await q('UPDATE employees SET active = 0 WHERE id = ?', [req.params.id]);
  res.json({ success: true });
});

// Deleting someone removes everything about them: records, pay, documents, onboarding and ID
// go with the row (the database cascades); these tables have no link to cascade, so they are
// cleared first. Deals and event teams they were on stay, without their name.
const EMPLOYEE_LOOSE_TABLES = ['agenda_notifications', 'day_off_requests', 'emp_notifications', 'employee_portfolio_events', 'employee_reminders', 'id_doc_events', 'payment_log'];
app.delete('/api/employees/:id/hard', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { rows } = await q('SELECT id FROM employees WHERE id = ?', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Employee not found' });
    for (const t of EMPLOYEE_LOOSE_TABLES) await q(`DELETE FROM ${t} WHERE employee_id = ?`, [id]).catch(() => {}); // a table not created yet has nothing to clear
    await q('DELETE FROM employees WHERE id = ?', [id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Admin: set portal PIN for employee
app.put('/api/employees/:id/portal-pin', requireAuth, requireAdmin, async (req, res) => {
  const { pin } = req.body;
  // Store plaintext digits, consistent with the employee edit form and staff login
  const pinVal = String(pin || '').replace(/\D/g, '').slice(0, 6);
  if (pinVal.length < 4) return res.status(400).json({ error: 'PIN must be at least 4 digits' });
  const { rows: before } = await q('SELECT portal_pin FROM employees WHERE id = ?', [req.params.id]);
  await q('UPDATE employees SET portal_pin = ? WHERE id = ?', [pinVal, req.params.id]);
  await requireOnboardingForNewLogin(req.params.id, !!(before[0] && before[0].portal_pin));
  res.json({ success: true });
});

// Employee: own profile
app.get('/api/employee/profile', requireAuth, async (req, res) => {
  if (req.user.role !== 'employee') return res.status(403).json({ error: 'Employees only' });
  const empId = req.user.employee_id;
  const { rows } = await q('SELECT id, name, email, phone, job_title, department, employment_type, annual_salary, currency, start_date, termination_date, portal_pin FROM employees WHERE id = ?', [empId]);
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  const emp = rows[0];
  const has_pin = !!emp.portal_pin;
  delete emp.portal_pin;
  const year = new Date().getFullYear();
  const allowance = allowanceFor(emp, year);
  const calc = await calcExcessDeductions(empId, year, parseFloat(emp.annual_salary) || 0, allowance);
  res.json({ ...emp, has_pin, year, days_used: calc.total_days_off, allowance_days: allowance, excess_days: calc.excess_days, excess_deduction: calc.excess_deduction });
});

// Employee: update own editable details (phone, job_title)
app.patch('/api/employee/profile', requireAuth, async (req, res) => {
  if (req.user.role !== 'employee') return res.status(403).json({ error: 'Employees only' });
  try {
    const empId = req.user.employee_id;
    const { phone, job_title } = req.body;
    await q(
      'UPDATE employees SET phone = ?, job_title = COALESCE(NULLIF(?, \'\'), job_title) WHERE id = ?',
      [String(phone || '').slice(0, 40), String(job_title || '').slice(0, 80), empId]
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Employee: change own portal PIN (requires current PIN)
app.post('/api/employee/change-pin', requireAuth, async (req, res) => {
  if (req.user.role !== 'employee') return res.status(403).json({ error: 'Employees only' });
  try {
    const empId = req.user.employee_id;
    const { current_pin, new_pin } = req.body;
    const newPin = String(new_pin || '').replace(/\D/g, '').slice(0, 6);
    if (newPin.length < 4) return res.status(400).json({ error: 'New PIN must be 4–6 digits' });
    const { rows } = await q('SELECT portal_pin FROM employees WHERE id = ?', [empId]);
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    const stored = String(rows[0].portal_pin || '');
    // Verify current PIN if one is already set (tolerate legacy bcrypt hashes)
    if (stored) {
      const given = String(current_pin || '').trim();
      const ok = stored.startsWith('$2') ? bcrypt.compareSync(given, stored) : stored === given;
      if (!ok) return res.status(401).json({ error: 'Current PIN is incorrect' });
    }
    await q('UPDATE employees SET portal_pin = ? WHERE id = ?', [newPin, empId]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Employee: own calendar records for a month
app.get('/api/employee/my-records', requireAuth, async (req, res) => {
  if (req.user.role !== 'employee') return res.status(403).json({ error: 'Employees only' });
  const year  = parseInt(req.query.year  || new Date().getFullYear());
  const month = parseInt(req.query.month || new Date().getMonth() + 1);
  const { rows } = await q(
    `SELECT record_date::TEXT AS record_date, is_day_off, notes FROM daily_records
     WHERE employee_id = ? AND EXTRACT(YEAR FROM record_date) = ? AND EXTRACT(MONTH FROM record_date) = ?
     ORDER BY record_date`,
    [req.user.employee_id, year, month]
  );
  res.json(rows);
});

// Employee: submit day-off request
app.post('/api/employee/day-off', requireAuth, async (req, res) => {
  if (req.user.role !== 'employee') return res.status(403).json({ error: 'Employees only' });
  const { date, is_day_off } = req.body;
  if (!date) return res.status(400).json({ error: 'date required' });
  const val = parseFloat(is_day_off) || 1;
  // Check for duplicate
  const { rows: existing } = await q('SELECT id FROM day_off_requests WHERE employee_id = ? AND request_date = ? AND status != ?', [req.user.employee_id, date, 'declined']);
  if (existing.length) return res.status(409).json({ error: 'A request already exists for this date' });
  const reason = (req.body.reason || '').trim();
  await q('INSERT INTO day_off_requests (employee_id, request_date, is_day_off, reason) VALUES (?, ?, ?, ?)', [req.user.employee_id, date, val, reason]);
  res.json({ success: true, status: 'pending' });
});

// Employee: cancel a pending day-off request
app.delete('/api/employee/day-off/:date', requireAuth, async (req, res) => {
  if (req.user.role !== 'employee') return res.status(403).json({ error: 'Employees only' });
  await q('DELETE FROM day_off_requests WHERE employee_id = ? AND request_date = ? AND status = ?', [req.user.employee_id, req.params.date, 'pending']);
  res.json({ success: true });
});

// Admin: get all pending day-off requests
app.get('/api/day-off-requests', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q(`SELECT r.*, e.name as employee_name, e.department, e.job_title
    FROM day_off_requests r JOIN employees e ON r.employee_id = e.id
    WHERE r.status = 'pending' ORDER BY r.request_date ASC`);
  res.json(rows);
});

// Admin: approve a day-off request
app.put('/api/day-off-requests/:id/approve', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q('SELECT * FROM day_off_requests WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  const r = rows[0];
  const noDeduct = req.body?.no_deduction === true;
  // Write to daily_records
  await q(`INSERT INTO daily_records (employee_id, record_date, is_day_off, notes, no_deduction) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (employee_id, record_date) DO UPDATE SET is_day_off = EXCLUDED.is_day_off, no_deduction = EXCLUDED.no_deduction`,
    [r.employee_id, r.request_date, r.is_day_off, 'Approved day off', noDeduct]);
  // Update request status
  await q('UPDATE day_off_requests SET status = ?, reviewed_at = NOW(), reviewed_by = ? WHERE id = ?',
    ['approved', req.user.username || 'admin', req.params.id]);
  // Notify employee
  const dateStr = new Date(r.request_date).toLocaleDateString('en-GB', {day:'2-digit',month:'short',year:'numeric'});
  const typeLabel = parseFloat(r.is_day_off) === 1 ? 'Full day' : 'Half day';
  await q('INSERT INTO emp_notifications (employee_id, message, type) VALUES (?, ?, ?)',
    [r.employee_id, `Your ${typeLabel} off request for ${dateStr} has been approved.`, 'approved']);
  res.json({ success: true });
});

// Admin: decline a day-off request
app.put('/api/day-off-requests/:id/decline', requireAuth, requireAdmin, async (req, res) => {
  const { reason } = req.body;
  const { rows } = await q('SELECT * FROM day_off_requests WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  const r = rows[0];
  await q('UPDATE day_off_requests SET status = ?, decline_reason = ?, reviewed_at = NOW(), reviewed_by = ? WHERE id = ?',
    ['declined', reason || '', req.user.username || 'admin', req.params.id]);
  // Notify employee
  const dateStr = new Date(r.request_date).toLocaleDateString('en-GB', {day:'2-digit',month:'short',year:'numeric'});
  const typeLabel = parseFloat(r.is_day_off) === 1 ? 'Full day' : 'Half day';
  const msg = reason
    ? `Your ${typeLabel} off request for ${dateStr} was declined. Reason: ${reason}`
    : `Your ${typeLabel} off request for ${dateStr} was declined.`;
  await q('INSERT INTO emp_notifications (employee_id, message, type) VALUES (?, ?, ?)',
    [r.employee_id, msg, 'declined']);
  res.json({ success: true });
});

// Employee: get own notifications
app.get('/api/employee/notifications', requireAuth, async (req, res) => {
  if (req.user.role !== 'employee') return res.status(403).json({ error: 'Employees only' });
  const { rows } = await q('SELECT * FROM emp_notifications WHERE employee_id = ? ORDER BY created_at DESC LIMIT 20', [req.user.employee_id]);
  res.json(rows);
});

// Employee: mark all notifications as read
app.put('/api/employee/notifications/read-all', requireAuth, async (req, res) => {
  if (req.user.role !== 'employee') return res.status(403).json({ error: 'Employees only' });
  await q('UPDATE emp_notifications SET is_read = 1 WHERE employee_id = ?', [req.user.employee_id]);
  res.json({ success: true });
});

// Employee: get own day-off requests with status
app.get('/api/employee/day-off-requests', requireAuth, async (req, res) => {
  if (req.user.role !== 'employee') return res.status(403).json({ error: 'Employees only' });
  const { rows } = await q('SELECT * FROM day_off_requests WHERE employee_id = ? ORDER BY request_date DESC', [req.user.employee_id]);
  res.json(rows);
});

// Employee: own salary card data
app.get('/api/employee/salary', requireAuth, async (req, res) => {
  if (req.user.role !== 'employee') return res.status(403).json({ error: 'Employees only' });
  try {
    const empId = req.user.employee_id;
    const year  = parseInt(req.query.year) || new Date().getFullYear();
    const { rows: empRows } = await q('SELECT * FROM employees WHERE id = ?', [empId]);
    if (!empRows[0]) return res.status(404).json({ error: 'Not found' });
    const emp = empRows[0];

    const { rows: payments } = await q(
      'SELECT * FROM monthly_payments WHERE employee_id = ? AND payment_year = ? AND NOT uncounted ORDER BY payment_month',
      [empId, year]
    );
    const { rows: bonusRows } = await q(
      `SELECT id, amount, bonus_date::TEXT AS bonus_date, reason
       FROM bonuses WHERE employee_id = ? AND EXTRACT(YEAR FROM bonus_date) = ?
       ORDER BY bonus_date DESC`,
      [empId, year]
    );
    const { rows: officeRows } = await q(
      `SELECT id, amount, deduction_date::TEXT AS deduction_date, description
       FROM office_deductions WHERE employee_id = ? AND EXTRACT(YEAR FROM deduction_date) = ? ORDER BY deduction_date DESC`,
      [empId, year]
    );
    const totalBonuses = parseFloat(bonusRows.reduce((a, b) => a + parseFloat(b.amount || 0), 0).toFixed(2));
    const allowance   = allowanceFor(emp, year);
    const annualSal   = parseFloat(emp.annual_salary) || 0;
    const dayCalc     = await calcExcessDeductions(empId, year, annualSal, allowance);
    const startDateStr = emp.start_date ? emp.start_date.toISOString().slice(0,10) : null;
    const isTerminated = !emp.active && !!emp.termination_date;

    const { rows: history } = await q(
      'SELECT id, annual_salary, effective_from::TEXT AS effective_from FROM salary_history WHERE employee_id = ?', [empId]);
    const { earnedPay, firstMonthFull, salaryTarget, payBands: bands } = yearPayFigures({
      emp, year, history, annualSal, startDateStr, isTerminated,
      terminationDateStr: emp.termination_date ? emp.termination_date.toISOString().slice(0, 10) : null });

    const ukPay = emp.employment_type === 'payroll' && annualSal > 0
      ? calcUKNetPay(annualSal, parseFloat(emp.pension_rate) || 0)
      : null;
    const totalOffice     = officeRows.reduce((a, b) => a + parseFloat(b.amount), 0);
    // The same figures the admin salary page shows (yearOwed)
    // (with the payslips on file and the months set aside, as on the admin's page)
    const onFile = await payslipsAndSkips(year, empId);
    const owedYear = yearOwed({ emp, year, history, annualSal, salaryTarget, startDateStr, payments,
      lastYearPayments: await lastYearPayroll(emp, year),
      terminationDateStr: emp.termination_date ? emp.termination_date.toISOString().slice(0, 10) : null,
      deductions: dayCalc.excess_deduction + totalOffice,
      slips: (onFile.slips.get(empId) || []).map(x => x.figures).filter(Boolean),
      skips: Object.fromEntries((onFile.skips.get(empId) || []).map(r => [r.month, r.kind])),
      noneBefore: onFile.noneBefore.get(empId) || [],
      deductionsByMonth: deductionsByMonth(year, dayCalc.breakdown, officeRows) });
    const netSalaryTarget = owedYear.target, netRemaining = owedYear.remaining, pctPaid = owedYear.pct, totalPaid = owedYear.totalPaid;

    res.json({
      name:             emp.name,
      employment_type:  emp.employment_type,
      currency:         emp.currency || 'GBP',
      annual_salary:    annualSal,
      pension_rate:     parseFloat(emp.pension_rate) || 0,
      paye_breakdown:   ukPay,
      net_monthly:      ukPay ? ukPay.net_monthly : null,
      monthly_pay:      owedYear.monthlyPay ?? null,
      monthly_pay_from: owedYear.months ? (owedYear.fromPayslip ? 'payslip' : 'estimate') : null,
      salary_target:    netSalaryTarget,
      // A row per month, as on the admin's Salary page, for their own card: what each month
      // pays, what went out for it and what is left. Only what a person can already work out
      // from their own payments and their card: no notes, no payslip tax breakdown, and nothing
      // on how a day off was treated (that is for the admin alone).
      months: (owedYear.monthRows || []).map(m => ({ month: m.month, due: m.due, logged: m.logged, applied: m.applied, status: m.status,
        paid: m.paid, covered: !!m.covered, short: m.short || 0, left: m.left, advance: m.advance || 0, from: m.from || [],
        made_up: m.made_up || 0, made_up_in: m.made_up_in || [], balance: m.balance })),
      start_date:       startDateStr,
      is_terminated:    isTerminated,
      pro_rated:        !isTerminated ? earnedPay : null,
      first_month_full: firstMonthFull,
      pay_bands:        bands,
      payments,
      bonuses:          bonusRows,
      total_bonuses:    totalBonuses,
      office_deductions: officeRows,
      total_office_deductions: parseFloat(totalOffice.toFixed(2)),
      total_paid:       parseFloat(totalPaid.toFixed(2)),
      total_days_off:   dayCalc.total_days_off,
      allowance_days:   allowance,
      excess_days:      dayCalc.excess_days,
      excess_deduction: dayCalc.excess_deduction,
      net_remaining:    netRemaining,
      pct_paid:         pctPaid,
      year
    });
  } catch (e) {
    console.error('/api/employee/salary error:', e);
    res.status(500).json({ error: e.message });
  }
});

// ─── YEAR STATS (days-off allowance) ─────────────────────────────────────────

app.get('/api/employees/:id/year-stats', requireAuth, async (req, res) => {
  const year = parseInt(req.query.year || new Date().getFullYear());
  const { rows: empRows } = await q('SELECT * FROM employees WHERE id = ?', [req.params.id]);
  if (!empRows[0]) return res.status(404).json({ error: 'Not found' });
  const emp = empRows[0];

  const allowance = allowanceFor(emp, year);
  const annualSalary = parseFloat(emp.annual_salary) || 0;
  const calc = await calcExcessDeductions(req.params.id, year, annualSalary, allowance);

  res.json(payFor(req, {
    year,
    total_days_off:     calc.total_days_off,
    allowance_days:     allowance,
    remaining_allowance: Math.max(0, allowance - calc.total_days_off),
    excess_days:        calc.excess_days,
    exempt_days:        calc.exempt_days,
    charged_days:       calc.charged_days,
    excess_deduction:   calc.excess_deduction,
    waived_deduction:   calc.waived_deduction,
    breakdown:          calc.breakdown,
    employment_type:    emp.employment_type
  }));
});

// ─── DAILY RECORDS ───────────────────────────────────────────────────────────

// Time deductions (phone/late/wasted/break) are REFERENCE ONLY — never deducted from salary.
// Only day-off excess and office deductions affect actual salary balance.
function calcTimeReference(record, dailyRate) {
  const excessBreak = Math.max(0, record.break_minutes - ALLOWED_BREAK_MINUTES);
  const totalMins = excessBreak + record.phone_minutes + record.wasted_minutes + record.late_minutes;
  const ratePerMin = dailyRate / (SHIFT_HOURS * 60);
  return {
    ref_minutes: totalMins,
    ref_amount:  parseFloat((totalMins * ratePerMin).toFixed(2))
  };
}

app.get('/api/records/:employeeId', requireAuth, async (req, res) => {
  const { from, to } = req.query;
  let sql = `
    SELECT r.*, r.record_date::TEXT AS record_date,
      e.daily_rate, e.name AS employee_name, e.employment_type,
      COALESCE((SELECT SUM(a.adjustment_minutes)::INT FROM manual_adjustments a
                WHERE a.employee_id = r.employee_id AND a.record_date = r.record_date), 0) AS manual_adj
    FROM daily_records r
    JOIN employees e ON e.id = r.employee_id
    WHERE r.employee_id = ?
  `;
  const params = [req.params.employeeId];
  if (from) { sql += ' AND r.record_date >= ?'; params.push(from); }
  if (to)   { sql += ' AND r.record_date <= ?'; params.push(to); }
  sql += ' ORDER BY r.record_date DESC';

  const { rows } = await q(sql, params);
  const enriched = rows.map(r => {
    const dayOffVal = parseFloat(r.is_day_off) || 0;
    const ref = calcTimeReference(r, r.daily_rate);
    const adjMins = r.manual_adj || 0;
    return {
      ...r,
      is_day_off:          dayOffVal,
      day_off_label:       dayOffVal === 1 ? 'Full Day' : dayOffVal === 0.5 ? 'Half Day' : null,
      ref_minutes:         ref.ref_minutes + adjMins,
      ref_amount:          parseFloat((ref.ref_amount).toFixed(2)), // reference only, not deducted
      manual_adj_minutes:  adjMins
    };
  });
  res.json(enriched.map(r => payFor(req, r)));
});

app.post('/api/records', requireAuth, requirePage('calendar'), async (req, res) => {
  const { employee_id, record_date, break_minutes, phone_minutes, wasted_minutes, late_minutes, is_day_off, notes, no_deduction } = req.body;
  if (!employee_id || !record_date) return res.status(400).json({ error: 'employee_id and record_date required' });
  const dayOffVal = parseFloat(is_day_off) || 0;
  // Only a day off can be exempt (a working day has nothing to waive), and only an admin can exempt one
  const noDeduct = dayOffVal > 0 && no_deduction === true && req.admin.role === 'admin';
  try {
    const { rows } = await q(
      `INSERT INTO daily_records (employee_id, record_date, break_minutes, phone_minutes, wasted_minutes, late_minutes, is_day_off, notes, no_deduction, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      [employee_id, record_date, break_minutes || 0, phone_minutes || 0, wasted_minutes || 0,
       late_minutes || 0, dayOffVal, notes || '', noDeduct, req.admin.id]
    );
    res.json({ id: rows[0].id });
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ error: 'Record for this date already exists. Use edit to update.' });
    throw e;
  }
});

app.put('/api/records/:id', requireAuth, requirePage('calendar'), async (req, res) => {
  const { break_minutes, phone_minutes, wasted_minutes, late_minutes, is_day_off, notes, no_deduction } = req.body;
  const dayOffVal = parseFloat(is_day_off) || 0;
  // Only a day off can be exempt: switching a record back to a working day clears the flag.
  // Only an admin decides it; anyone else's edit leaves the day as the admin set it.
  let noDeduct = dayOffVal > 0 && no_deduction === true;
  if (req.admin.role !== 'admin') {
    const { rows } = await q('SELECT no_deduction FROM daily_records WHERE id = ?', [req.params.id]);
    noDeduct = dayOffVal > 0 && isExemptDay(rows[0]?.no_deduction);
  }
  await q(
    `UPDATE daily_records SET break_minutes=?, phone_minutes=?, wasted_minutes=?, late_minutes=?, is_day_off=?, notes=?, no_deduction=?, updated_at=NOW() WHERE id=?`,
    [break_minutes || 0, phone_minutes || 0, wasted_minutes || 0, late_minutes || 0, dayOffVal, notes || '', noDeduct, req.params.id]
  );
  res.json({ success: true });
});

app.delete('/api/records/:id', requireAuth, requirePage('calendar'), async (req, res) => {
  await q('DELETE FROM daily_records WHERE id = ?', [req.params.id]);
  res.json({ success: true });
});

// ─── MANUAL ADJUSTMENTS ──────────────────────────────────────────────────────

app.get('/api/adjustments/:employeeId', requireAuth, async (req, res) => {
  const { date } = req.query;
  let sql = `SELECT a.*, a.record_date::TEXT AS record_date, ad.username
             FROM manual_adjustments a LEFT JOIN admins ad ON ad.id = a.created_by
             WHERE a.employee_id = ?`;
  const params = [req.params.employeeId];
  if (date) { sql += ' AND a.record_date = ?'; params.push(date); }
  sql += ' ORDER BY a.created_at DESC';
  const { rows } = await q(sql, params);
  res.json(rows);
});

app.post('/api/adjustments', requireAuth, async (req, res) => {
  const { employee_id, record_date, adjustment_minutes, reason } = req.body;
  if (!employee_id || !record_date || adjustment_minutes === undefined || !reason)
    return res.status(400).json({ error: 'All fields required' });
  const { rows } = await q(
    'INSERT INTO manual_adjustments (employee_id, record_date, adjustment_minutes, reason, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id',
    [employee_id, record_date, adjustment_minutes, reason, req.admin.id]
  );
  res.json({ id: rows[0].id });
});

app.delete('/api/adjustments/:id', requireAuth, async (req, res) => {
  await q('DELETE FROM manual_adjustments WHERE id = ?', [req.params.id]);
  res.json({ success: true });
});

// ─── MONTHLY PAYMENTS ────────────────────────────────────────────────────────

app.get('/api/payments/:employeeId', requireAuth, requireAdmin, async (req, res) => {
  const { year } = req.query;
  let sql = 'SELECT * FROM monthly_payments WHERE employee_id = ?';
  const params = [req.params.employeeId];
  if (year) { sql += ' AND payment_year = ?'; params.push(year); }
  sql += ' ORDER BY payment_year DESC, payment_month DESC';
  const { rows } = await q(sql, params);
  res.json(rows);
});

const PAY_CURRENCIES = ['GBP', 'AED', 'PHP'];
const validPayMonth = (year, month) => year >= 2000 && year <= 2100 && month >= 1 && month <= 12;
const adminName = req => (req.admin && (req.admin.username || req.admin.name)) || null;

// The trail of what happened to payments. It must never stop a payment being saved.
async function logPayment(req, action, now, was = null) {
  try {
    await q(`INSERT INTO payment_log (payment_id, employee_id, action, pay_year, pay_month, amount, was_year, was_month, was_amount, note, by_name)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [now.id || null, now.employee_id, action, now.payment_year ?? null, now.payment_month ?? null, now.amount ?? null,
        was ? was.payment_year : null, was ? was.payment_month : null, was ? was.amount : null, String(now.notes || '').slice(0, 300), adminName(req)]);
  } catch (e) { console.warn('payment_log failed:', e.message); }
}

// Log one payment. A month that was set aside ("pay later" or "nothing owed") is no longer set aside once it is paid.
async function addPayment(req, { employee_id, payment_year, payment_month, amount, notes, currency, uncounted }) {
  const { rows } = await q(
    'INSERT INTO monthly_payments (employee_id, payment_year, payment_month, amount, notes, currency, created_by, uncounted) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
    [employee_id, payment_year, payment_month, amount, notes || '', currency, req.admin.id, !!uncounted]);
  // (a payment left out of the sums pays no month, so a month set aside stays set aside)
  if (!uncounted) await q('DELETE FROM pay_skips WHERE employee_id = ? AND pay_year = ? AND pay_month = ?', [employee_id, payment_year, payment_month]);
  await logPayment(req, 'added', { id: rows[0].id, employee_id, payment_year, payment_month, amount, notes: uncounted ? ('Not counted' + (notes ? ': ' + notes : '')) : notes });
  return rows[0].id;
}

app.post('/api/payments', requireAuth, requireAdmin, async (req, res) => {
  try {
    const employee_id = parseInt(req.body.employee_id, 10), payment_year = parseInt(req.body.payment_year, 10), payment_month = parseInt(req.body.payment_month, 10);
    const amount = round2(parseFloat(req.body.amount));
    if (!(employee_id > 0) || !validPayMonth(payment_year, payment_month) || !(amount > 0))
      return res.status(400).json({ error: 'employee_id, year, month, amount required' });
    const { rows: emp } = await q('SELECT id, currency FROM employees WHERE id = ?', [employee_id]);
    if (!emp[0]) return res.status(404).json({ error: 'Employee not found' });
    const cur = PAY_CURRENCIES.includes(req.body.currency) ? req.body.currency : (PAY_CURRENCIES.includes(emp[0].currency) ? emp[0].currency : 'GBP');
    // The Salary page's "Pay" button pays a month once: a second press, or the same month paid
    // from another device, is refused rather than logged twice. (A top-up does not send this.)
    const uncounted = req.body.uncounted === true;
    if (req.body.only_if_unpaid && !uncounted) {
      const { rows: done } = await q('SELECT id FROM monthly_payments WHERE employee_id = ? AND payment_year = ? AND payment_month = ? AND NOT uncounted LIMIT 1', [employee_id, payment_year, payment_month]);
      if (done.length) return res.status(409).json({ error: 'A payment is already logged for that month' });
    }
    // "Pay the rest" tops a month up from what the page believed was logged. If that has
    // changed (the rest was already paid from another window, or from a view that had not
    // caught up), it is refused rather than paid twice.
    if (!uncounted && req.body.only_if_total !== undefined && req.body.only_if_total !== null) {
      const { rows: sum } = await q('SELECT COALESCE(SUM(amount), 0) AS total FROM monthly_payments WHERE employee_id = ? AND payment_year = ? AND payment_month = ? AND NOT uncounted', [employee_id, payment_year, payment_month]);
      if (Math.abs(parseFloat(sum[0].total) - parseFloat(req.body.only_if_total)) > 0.005)
        return res.status(409).json({ error: 'The payments logged for that month have changed since this was opened. Check the month again before paying the rest.' });
    }
    const id = await addPayment(req, { employee_id, payment_year, payment_month, amount, notes: String(req.body.notes || '').slice(0, 300), currency: cur, uncounted });
    res.json({ id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Log one month's pay for several people at once (the Salary page's bulk button).
// Each payment takes the employee's own currency, and anyone already paid for that
// month is skipped, so pressing it twice never pays twice.
app.post('/api/payments/bulk', requireAuth, requireAdmin, async (req, res) => {
  try {
    const year = parseInt(req.body.payment_year, 10), month = parseInt(req.body.payment_month, 10);
    if (!validPayMonth(year, month)) return res.status(400).json({ error: 'Choose the month' });
    const list = (Array.isArray(req.body.payments) ? req.body.payments : [])
      .map(p => ({ employee_id: parseInt(p.employee_id, 10), amount: Math.round((parseFloat(p.amount) || 0) * 100) / 100 }))
      .filter(p => p.employee_id > 0 && p.amount > 0);
    if (!list.length) return res.status(400).json({ error: 'Nobody to pay' });
    const notes = String(req.body.notes || '').trim().slice(0, 200);
    const created = [], skipped = [];
    for (const p of list) {
      const { rows: emp } = await q('SELECT id, name, currency FROM employees WHERE id = ?', [p.employee_id]);
      if (!emp[0]) continue;
      const { rows: done } = await q('SELECT id FROM monthly_payments WHERE employee_id = ? AND payment_year = ? AND payment_month = ? AND NOT uncounted LIMIT 1', [p.employee_id, year, month]);
      if (done.length) { skipped.push(emp[0].name); continue; }
      const cur = PAY_CURRENCIES.includes(emp[0].currency) ? emp[0].currency : 'GBP';
      await addPayment(req, { employee_id: p.employee_id, payment_year: year, payment_month: month, amount: p.amount, notes, currency: cur });
      created.push(emp[0].name);
    }
    res.json({ created, skipped });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Correct a payment that was typed wrong: the amount, the month it is for, or its note
app.put('/api/payments/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await q('SELECT * FROM monthly_payments WHERE id = ?', [parseInt(req.params.id, 10) || 0]);
    const was = rows[0];
    if (!was) return res.status(404).json({ error: 'Payment not found' });
    const amount = req.body.amount === undefined ? parseFloat(was.amount) : round2(parseFloat(req.body.amount));
    const year = req.body.payment_year === undefined ? was.payment_year : parseInt(req.body.payment_year, 10);
    const month = req.body.payment_month === undefined ? was.payment_month : parseInt(req.body.payment_month, 10);
    const notes = req.body.notes === undefined ? (was.notes || '') : String(req.body.notes || '').slice(0, 300);
    if (!(amount > 0)) return res.status(400).json({ error: 'Enter the amount paid' });
    if (!validPayMonth(year, month)) return res.status(400).json({ error: 'Choose the month' });
    await q('UPDATE monthly_payments SET amount = ?, payment_year = ?, payment_month = ?, notes = ? WHERE id = ?', [amount, year, month, notes, was.id]);
    if (!was.uncounted) await q('DELETE FROM pay_skips WHERE employee_id = ? AND pay_year = ? AND pay_month = ?', [was.employee_id, year, month]);
    const changed = Math.abs(amount - parseFloat(was.amount)) > 0.004 || year !== was.payment_year || month !== was.payment_month;
    if (changed) await logPayment(req, 'changed', { id: was.id, employee_id: was.employee_id, payment_year: year, payment_month: month, amount, notes },
      { payment_year: was.payment_year, payment_month: was.payment_month, amount: parseFloat(was.amount) });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/payments/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await q('DELETE FROM monthly_payments WHERE id = ? RETURNING *', [parseInt(req.params.id, 10) || 0]);
    if (rows[0]) await logPayment(req, 'removed', { id: rows[0].id, employee_id: rows[0].employee_id, payment_year: rows[0].payment_year,
      payment_month: rows[0].payment_month, amount: parseFloat(rows[0].amount), notes: rows[0].notes });
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// What has happened to someone's payments: added, changed (with the old figure), removed
app.get('/api/payment-log/:employeeId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await q(
      `SELECT id, payment_id, action, pay_year, pay_month, amount, was_year, was_month, was_amount, note, by_name, at
       FROM payment_log WHERE employee_id = ? ORDER BY at DESC, id DESC LIMIT 200`, [parseInt(req.params.employeeId, 10) || 0]);
    res.json(rows.map(r => ({ ...r, amount: r.amount == null ? null : parseFloat(r.amount), was_amount: r.was_amount == null ? null : parseFloat(r.was_amount) })));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── MONTHS SET ASIDE ────────────────────────────────────────────────────────
// "Pay later" keeps the month owed and on the list of things to deal with; "nothing owed"
// takes the month off what the person is owed (unpaid leave, not started yet). Either can
// be undone, and both go when a payment is logged for the month.
app.post('/api/pay-skips', requireAuth, requireAdmin, async (req, res) => {
  try {
    const employee_id = parseInt(req.body.employee_id, 10), year = parseInt(req.body.pay_year, 10), month = parseInt(req.body.pay_month, 10);
    const kind = req.body.kind;
    if (!(employee_id > 0) || !validPayMonth(year, month)) return res.status(400).json({ error: 'Choose the person and the month' });
    if (kind !== 'later' && kind !== 'none') return res.status(400).json({ error: 'Choose "pay later" or "nothing owed"' });
    const { rows: emp } = await q('SELECT id FROM employees WHERE id = ?', [employee_id]);
    if (!emp[0]) return res.status(404).json({ error: 'Employee not found' });
    const { rows: paid } = await q('SELECT id FROM monthly_payments WHERE employee_id = ? AND payment_year = ? AND payment_month = ? AND NOT uncounted LIMIT 1', [employee_id, year, month]);
    if (paid.length) return res.status(409).json({ error: 'A payment is already logged for that month' });
    const { rows } = await q(
      `INSERT INTO pay_skips (employee_id, pay_year, pay_month, kind, note, created_by) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (employee_id, pay_year, pay_month) DO UPDATE SET kind = EXCLUDED.kind, note = EXCLUDED.note, created_by = EXCLUDED.created_by, created_at = NOW()
       RETURNING id, employee_id, pay_year, pay_month, kind, note`,
      [employee_id, year, month, kind, String(req.body.note || '').trim().slice(0, 200), adminName(req)]);
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Months set aside to pay later in an earlier year that still have no payment. The Salary
// page keeps them on its list until they are paid or marked nothing owed, however long ago.
// Also the month from which unpaid months are chased at all (`since`).
app.get('/api/pay-skips/later', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await q(
      `SELECT s.pay_year, COUNT(*)::INT AS months FROM pay_skips s
       WHERE s.kind = 'later' AND s.pay_year < ?
         AND NOT EXISTS (SELECT 1 FROM monthly_payments p WHERE p.employee_id = s.employee_id AND p.payment_year = s.pay_year AND p.payment_month = s.pay_month AND NOT p.uncounted)
       GROUP BY s.pay_year ORDER BY s.pay_year DESC LIMIT 5`, [new Date().getFullYear()]);
    // ...and the month reminders start from (see database.js: app_marks), as 'YYYY-MM'
    const { rows: mark } = await q(`SELECT to_char(at, 'YYYY-MM') AS since FROM app_marks WHERE name = 'salary_reminders_from'`).catch(() => ({ rows: [] }));
    res.json({ years: rows.map(r => Number(r.pay_year)), count: rows.reduce((a, r) => a + Number(r.months), 0), since: mark[0] ? mark[0].since : null });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/pay-skips/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    await q('DELETE FROM pay_skips WHERE id = ?', [parseInt(req.params.id, 10) || 0]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── PAYSLIPS ON THE SALARY PAGE ─────────────────────────────────────────────
// The accountant's payslip PDFs, dropped on the Salary page. Reading one finds whose it
// is, the month and the amount paid; filing it stores the PDF where the profile page and
// the person's own portal already look (employee_payslips) and logs the payment.
// Vercel caps a request at 4.5 MB, so each file travels on its own and is held to 3 MB.
const PAYSLIP_MAX_BYTES = 3 * 1024 * 1024;
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function payslipUpload(body) {
  const data = String((body && body.file_data) || '').replace(/^data:[^,]*,/, '');
  if (!data) return { status: 400, error: 'No file was sent' };
  const buf = Buffer.from(data, 'base64');
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return { status: 400, error: 'Only PDF files can be uploaded' };
  if (buf.length > PAYSLIP_MAX_BYTES) return { status: 413, error: 'PDF must be under 3 MB' };
  const name = String((body && body.file_name) || '').replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '').slice(0, 200) || 'payslip.pdf';
  return { buf, name, data: buf.toString('base64') };
}

// The name printed on a payslip is remembered against the person it was filed under when
// it is not their name on record, so next month's matches by itself. Filed under the
// person whose own name it is, anything remembered for that name is forgotten (it was
// once filed under somebody else, by mistake).
async function rememberPayslipName(printed, emp) {
  const key = nameKey(printed);
  if (!key) return;
  if (key !== nameKey(emp.name)) await q(`INSERT INTO payslip_names (name_key, employee_id) VALUES (?, ?) ON CONFLICT (name_key) DO UPDATE SET employee_id = EXCLUDED.employee_id`, [key, emp.id]).catch(() => {});
  else await q('DELETE FROM payslip_names WHERE name_key = ?', [key]).catch(() => {});
}

// Read a payslip without keeping anything: whose it is, which month, and how much was paid.
// (The page compares that with what it already shows for the person and month.)
app.post('/api/payslips/read', requireAuth, requireAdmin, async (req, res) => {
  try {
    const up = payslipUpload(req.body);
    if (up.error) return res.status(up.status).json({ error: up.error });
    const slip = readPayslip(up.buf, up.name);
    const { rows: people } = await q(`SELECT id, name, active FROM employees WHERE employment_type = 'payroll' ORDER BY active DESC, name`);
    // By the name printed on it, and by who a payslip with that name was filed under
    // before (see whosePayslip for when that is taken as certain)
    const key = nameKey(slip.name);
    const { rows: known } = key ? await q('SELECT employee_id FROM payslip_names WHERE name_key = ?', [key]) : { rows: [] };
    const match = whosePayslip(slip.name, people, known[0] ? known[0].employee_id : null);
    // (`named`: the printed name itself says it is this person, where a match can also rest
    // on who a payslip with that name was filed under before)
    const byName = matchPerson(slip.name, people);
    res.json({
      file_name: up.name, ok: slip.ok, problems: slip.problems, name: slip.name, several: slip.several,
      employee_id: match.id || null, sure: !!match.sure, candidates: match.candidates || [],
      named: !!match.id && !!byName.sure && byName.id === match.id,
      year: slip.period ? slip.period.year : null, month: slip.period ? slip.period.month : null,
      amount: slip.payment, paid_on: slip.paid_on, adds_up: slip.adds_up, printed: slip.payment_printed,
      parts: { gross: slip.gross, tax: slip.tax, ni: slip.ni, student_loan: slip.student_loan, postgrad_loan: slip.postgrad_loan_amount, pension: slip.pension, other: slip.other_deductions },
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// File a payslip for a person and month, and settle the payment for that month:
//   pay 'log'   log the amount if the month has no payment yet (the usual case)
//   pay 'fix'   also correct an existing payment whose total is not the payslip's amount
//   pay 'none'  only file the payslip
app.post('/api/payslips/file', requireAuth, requireAdmin, async (req, res) => {
  try {
    const up = payslipUpload(req.body);
    if (up.error) return res.status(up.status).json({ error: up.error });
    const employee_id = parseInt(req.body.employee_id, 10), year = parseInt(req.body.pay_year, 10), month = parseInt(req.body.pay_month, 10);
    if (!(employee_id > 0)) return res.status(400).json({ error: 'Choose whose payslip this is' });
    if (!validPayMonth(year, month)) return res.status(400).json({ error: 'Choose the month this payslip is for' });
    const { rows: empRows } = await q('SELECT id, name, employment_type, currency FROM employees WHERE id = ?', [employee_id]);
    const emp = empRows[0];
    if (!emp) return res.status(404).json({ error: 'Employee not found' });
    if (emp.employment_type !== 'payroll') return res.status(400).json({ error: 'Payslips are only for payroll staff' });

    const slip = readPayslip(up.buf, up.name);
    if (slip.several) return res.status(400).json({ error: slip.problems[0] });
    // Filed under one person with another's name plainly on it, the other person's pay is
    // theirs to open. The page checks before it gets here; this is the second lock, opened
    // only by the owner choosing the person by hand.
    if (!req.body.confirmed_person && slip.name) {
      const { rows: payroll } = await q(`SELECT id, name FROM employees WHERE employment_type = 'payroll'`);
      const named = matchPerson(slip.name, payroll);
      if (named.id && named.sure && Number(named.id) !== Number(emp.id)) {
        return res.status(409).json({ check: 'name', error: `That payslip has ${payroll.find(p => p.id === named.id).name}\u2019s name on it, not ${emp.name}\u2019s. Choose who it is for again.` });
      }
    }
    const typed = req.body.amount === undefined || req.body.amount === null || req.body.amount === '' ? null : round2(parseFloat(req.body.amount));
    if (typed !== null && !(typed > 0)) return res.status(400).json({ error: 'Enter the amount paid' });
    const amount = typed !== null ? typed : (slip.payment > 0 ? slip.payment : null);
    // An amount typed because the one read off the payslip was wrong or doubtful
    // (`amount_is_payslip`) is the payslip's figure from here on, and nothing further is
    // worked out from that payslip. (An amount typed in the pay box is only what was paid:
    // less than the payslip says when a deduction was taken off.)
    const figures = figuresToKeep(slip, year, month);
    const corrected = !!req.body.amount_is_payslip && typed !== null && slip.payment !== null && Math.abs(typed - slip.payment) > 0.005;
    if (figures && corrected) { figures.payment = typed; figures.adds_up = false; }

    const { rows: saved } = await q(
      `INSERT INTO employee_payslips (employee_id, pay_year, pay_month, file_name, file_data, file_size, uploaded_by, figures, payment_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (employee_id, pay_year, pay_month) DO UPDATE SET file_name = EXCLUDED.file_name, file_data = EXCLUDED.file_data,
         file_size = EXCLUDED.file_size, uploaded_by = EXCLUDED.uploaded_by, figures = EXCLUDED.figures, payment_amount = EXCLUDED.payment_amount, created_at = NOW()
       RETURNING id, (xmax = 0) AS is_new`,
      [emp.id, year, month, up.name, up.data, up.buf.length, adminName(req), figures ? JSON.stringify(figures) : null, corrected ? typed : slip.payment]);
    // They see it in their own portal, as with a payslip uploaded from their profile
    if (saved[0].is_new) await q('INSERT INTO emp_notifications (employee_id, message, type) VALUES (?, ?, ?)',
      [emp.id, `Your payslip for ${MONTH_LONG[month - 1]} ${year} is now available in Payslips.`, 'info']);
    // A payslip that pays something for a month marked "nothing owed" says otherwise: the
    // mark goes. (One that pays nothing agrees with it.)
    if (amount !== null) await q(`DELETE FROM pay_skips WHERE employee_id = ? AND pay_year = ? AND pay_month = ? AND kind = 'none'`, [emp.id, year, month]);
    await rememberPayslipName(slip.name, emp);

    const mode = ['log', 'fix', 'none'].includes(req.body.pay) ? req.body.pay : 'log';
    const { rows: logged } = await q('SELECT * FROM monthly_payments WHERE employee_id = ? AND payment_year = ? AND payment_month = ? AND NOT uncounted ORDER BY id', [emp.id, year, month]);
    const total = round2(logged.reduce((a, p) => a + (parseFloat(p.amount) || 0), 0));
    const currency = PAY_CURRENCIES.includes(emp.currency) ? emp.currency : 'GBP';
    // A month set aside to pay later is not paid just because its payslip has arrived: the
    // payslip is filed and the month stays owed, unless the owner says it has now been paid
    const { rows: aside } = await q(`SELECT id FROM pay_skips WHERE employee_id = ? AND pay_year = ? AND pay_month = ? AND kind = 'later'`, [emp.id, year, month]);
    let payment = { action: 'none', amount, total };
    if (mode !== 'none' && amount !== null) {
      if (!logged.length) {
        if (aside.length && !req.body.even_if_later) payment = { action: 'later', amount, total };
        else {
          await addPayment(req, { employee_id: emp.id, payment_year: year, payment_month: month, amount, notes: String(req.body.notes || '').slice(0, 300), currency });
          payment = { action: 'logged', amount, total: amount };
        }
      } else if (Math.abs(total - amount) <= 0.005) payment = { action: 'already', amount, total };
      else if (mode === 'fix') {
        // Correct the record so the month adds up to the payslip. Too little logged: the last
        // payment takes the difference. Too much (the month logged twice): it comes off the
        // latest payments, one swallowed whole being removed. Each change is in the trail.
        if (amount > total) {
          const last = logged[logged.length - 1], fixed = round2(parseFloat(last.amount) + (amount - total));
          await q('UPDATE monthly_payments SET amount = ? WHERE id = ?', [fixed, last.id]);
          await logPayment(req, 'changed', { id: last.id, employee_id: emp.id, payment_year: year, payment_month: month, amount: fixed, notes: 'Corrected to the payslip' },
            { payment_year: year, payment_month: month, amount: parseFloat(last.amount) });
        } else {
          let excess = round2(total - amount);
          for (const p of [...logged].reverse()) {
            if (excess <= 0.005) break;
            const had = round2(parseFloat(p.amount));
            if (had <= excess + 0.005) {
              await q('DELETE FROM monthly_payments WHERE id = ?', [p.id]);
              await logPayment(req, 'removed', { id: p.id, employee_id: emp.id, payment_year: year, payment_month: month, amount: had, notes: 'More was logged than the payslip says' });
              excess = round2(excess - had);
            } else {
              await q('UPDATE monthly_payments SET amount = ? WHERE id = ?', [round2(had - excess), p.id]);
              await logPayment(req, 'changed', { id: p.id, employee_id: emp.id, payment_year: year, payment_month: month, amount: round2(had - excess), notes: 'Corrected to the payslip' },
                { payment_year: year, payment_month: month, amount: had });
              excess = 0;
            }
          }
        }
        payment = { action: 'corrected', amount, total: amount };
      } else payment = { action: 'differs', amount, total };
    }
    res.json({ payslip: { id: saved[0].id, employee_id: emp.id, pay_year: year, pay_month: month, file_name: up.name, read: !!figures }, payment, name: emp.name });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── SALARY OVERVIEW ─────────────────────────────────────────────────────────

// Everyone's pay for a year: target, what is left, payments, deductions, days off.
// The Salary page and Wasteman both read this, so they always agree.
// Payslips filed before the tracker could read them are read once, a few at a time, when
// the Salary page asks for its figures: what is printed on each is kept beside the file,
// so those months show what their payslip says. Nothing is logged or changed besides.
async function readUnreadPayslips(limit = 8) {
  const { rows } = await q(`SELECT id, pay_year, pay_month, file_name, file_data FROM employee_payslips WHERE figures IS NULL AND read_at IS NULL ORDER BY pay_year DESC, pay_month DESC LIMIT ${Math.max(1, Math.min(20, limit | 0))}`);
  for (const r of rows) {
    let figures = null, amount = null;
    try {
      const slip = readPayslip(Buffer.from(String(r.file_data || ''), 'base64'), r.file_name);
      if (!slip.several) { figures = figuresToKeep(slip, r.pay_year, r.pay_month); amount = slip.payment; }
    } catch (e) { /* stays unread, and is not tried again */ }
    await q('UPDATE employee_payslips SET figures = ?, payment_amount = COALESCE(?, payment_amount), read_at = NOW() WHERE id = ?', [figures ? JSON.stringify(figures) : null, amount, r.id]);
  }
}

async function salaryOverview(year) {
  await readUnreadPayslips().catch(e => console.warn('reading payslips on file failed:', e.message));
  // Include terminated employees so their final summary still shows
  const [{ rows: employees }, onFile] = await Promise.all([q('SELECT * FROM employees ORDER BY active DESC, name'), payslipsAndSkips(year)]);
  return Promise.all(employees.map(emp => salaryOverviewRow(emp, year, onFile)));
}

// One person's pay figures for a year: the row behind their card on the Salary page,
// and the "Left to pay" panel on their own page, so the two can never disagree.
async function salaryOverviewRow(emp, year, onFile = null) {
  const { slips: slipMap, skips: skipMap, noneBefore } = onFile || await payslipsAndSkips(year, emp.id);
  const slipsOnFile = slipMap.get(emp.id) || [], skipRows = skipMap.get(emp.id) || [];
  const skips = Object.fromEntries(skipRows.map(r => [r.month, r.kind]));
  const { rows: payments } = await q(
    'SELECT * FROM monthly_payments WHERE employee_id = ? AND payment_year = ? AND NOT uncounted ORDER BY payment_month',
    [emp.id, year]
  );

  const allowance  = allowanceFor(emp, year);
  const annualSal  = parseFloat(emp.annual_salary) || 0;
  const dayCalc    = await calcExcessDeductions(emp.id, year, annualSal, allowance);

  const { rows: officeRows } = await q(
    'SELECT *, deduction_date::TEXT AS deduction_date FROM office_deductions WHERE employee_id = ? ORDER BY office_deductions.deduction_date DESC',
    [emp.id]
  );
  const { rows: bonusRows } = await q(
    'SELECT *, bonus_date::TEXT AS bonus_date FROM bonuses WHERE employee_id = ? ORDER BY bonuses.bonus_date DESC',
    [emp.id]
  );
  const { rows: salaryHistory } = await q(
    'SELECT *, effective_from::TEXT AS effective_from FROM salary_history WHERE employee_id = ? ORDER BY salary_history.effective_from DESC, created_at DESC',
    [emp.id]
  );

  const startDateStr       = emp.start_date        ? emp.start_date.toISOString().slice(0,10)        : null;
  const terminationDateStr = emp.termination_date  ? emp.termination_date.toISOString().slice(0,10)  : null;
  const isTerminated       = !emp.active && !!terminationDateStr;

  // Pro-rating, first-month payment and the year's target (see yearPayFigures)
  const { earnedPay, firstMonthFull, salaryTarget, payBands: bands } = yearPayFigures({
    emp, year, history: salaryHistory, annualSal, startDateStr, terminationDateStr, isTerminated });

  // Auto-calculate UK PAYE + NI + pension for payroll employees
  const ukPay = emp.employment_type === 'payroll' && annualSal > 0
    ? calcUKNetPay(annualSal, parseFloat(emp.pension_rate) || 0)
    : null;
  const netMonthly      = ukPay ? ukPay.net_monthly : null;

  const totalOffice   = sumForYear(officeRows, 'deduction_date', year);
  const owedYear = yearOwed({ emp, year, history: salaryHistory, annualSal, salaryTarget, startDateStr, terminationDateStr,
    payments, lastYearPayments: await lastYearPayroll(emp, year), deductions: dayCalc.excess_deduction + totalOffice,
    slips: slipsOnFile.map(s => s.figures).filter(Boolean), skips, noneBefore: noneBefore.get(emp.id) || [],
    deductionsByMonth: deductionsByMonth(year, dayCalc.breakdown, officeRows) });
  const netSalaryTarget = owedYear.target, netRemaining = owedYear.remaining, pctPaid = owedYear.pct, totalPaid = owedYear.totalPaid;
  // A row per month, for the Salary page: what the month pays, what was paid, its payslip
  const slipOf = m => { const sl = slipsOnFile.find(x => x.year === year && x.month === m); return sl ? { id: sl.id, amount: sl.amount, name: sl.name, read: !!sl.figures } : null; };
  const skipOf = m => skipRows.find(x => x.month === m) || null;
  const months = (owedYear.monthRows || []).map(r => ({ ...r, payslip: slipOf(r.month), skip_id: skipOf(r.month) ? skipOf(r.month).id : null, skip_note: skipOf(r.month) ? skipOf(r.month).note : '' }));

  return {
    employee_id:         emp.id,
    name:                emp.name,
    job_title:           emp.job_title || '',
    department:          emp.department || '',
    phone:               emp.phone || '',
    email:               emp.email || '',
    contract_end_date:   emp.contract_end_date ? emp.contract_end_date.toISOString().slice(0,10) : null,
    employment_type:     emp.employment_type,
    currency:            emp.currency || 'GBP',
    annual_salary:       annualSal,
    pension_rate:        parseFloat(emp.pension_rate) || 0,
    paye_breakdown:      ukPay,
    net_monthly:         netMonthly,
    // Payroll: what a whole month really pays (the usual payslip, else the estimate above)
    monthly_pay:         owedYear.monthlyPay ?? null,
    monthly_pay_from:    owedYear.months ? (owedYear.fromPayslip ? 'payslip' : 'estimate') : null,
    salary_target:       netSalaryTarget,
    active:              emp.active ? 1 : 0,
    start_date:          startDateStr,
    termination_date:    terminationDateStr,
    termination_reason:  emp.termination_reason || '',
    is_terminated:       isTerminated,
    earned_to_date:      isTerminated ? earnedPay?.total_expected ?? annualSal : null,
    pro_rated:           !isTerminated ? earnedPay : null,
    first_month_full:    firstMonthFull,
    pay_bands:           bands,
    earned_breakdown:    isTerminated ? earnedPay : null,
    salary_history:      salaryHistory,
    payments,
    uncounted_payments:  (await q('SELECT * FROM monthly_payments WHERE employee_id = ? AND payment_year = ? AND uncounted ORDER BY payment_month, id', [emp.id, year])).rows,
    bonuses:             bonusRows,
    total_bonuses:       sumForYear(bonusRows, 'bonus_date', year),
    office_deductions:   officeRows,
    total_office_deductions: parseFloat(totalOffice.toFixed(2)),
    total_paid:          parseFloat(totalPaid.toFixed(2)),
    total_days_off:      dayCalc.total_days_off,
    allowance_days:      allowance,
    excess_days:         dayCalc.excess_days,
    exempt_days:         dayCalc.exempt_days,
    excess_deduction:    dayCalc.excess_deduction,
    waived_deduction:    dayCalc.waived_deduction,
    breakdown:           dayCalc.breakdown,
    net_remaining:       netRemaining,
    pct_paid:            pctPaid,
    pay_months:          owedYear.months,
    // Every month of the year for anyone (payroll or not): due, paid, payslip, set aside
    months,
    // Payroll: true once the monthly figure is worked out from payslips on file; and the
    // payslip's monthly pay when it is not what the salary on record gives
    pay_exact:           !!owedYear.exactPay,
    pay_differs:         owedYear.differs || null,
    // ...and the latest payslip when it was run at the pay from before a rise that covers it
    pay_behind:          owedYear.behind || null,
    // Self-employed: the pounds and pence let go as rounding over the year's months
    pay_rounding:        owedYear.rounding || 0,
    has_pin:             !!emp.portal_pin
  };
}

app.get('/api/salary-overview/:employeeId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await q('SELECT * FROM employees WHERE id = ?', [parseInt(req.params.employeeId) || 0]);
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json(await salaryOverviewRow(rows[0], parseInt(req.query.year) || new Date().getFullYear()));
  } catch (e) {
    console.error('/api/salary-overview/:employeeId error:', e);
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/salary-overview', requireAuth, requireAdmin, async (req, res) => {
  try {
    res.json(await salaryOverview(parseInt(req.query.year) || new Date().getFullYear()));
  } catch (e) {
    console.error('/api/salary-overview error:', e);
    res.status(500).json({ error: e.message });
  }
});

// ─── CALENDAR ────────────────────────────────────────────────────────────────

app.get('/api/calendar', requireAuth, officePage('calendar'), async (req, res) => {
  const year  = parseInt(req.query.year)  || new Date().getFullYear();
  const month = parseInt(req.query.month) || (new Date().getMonth() + 1);
  const from  = `${year}-${String(month).padStart(2,'0')}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const to    = `${year}-${String(month).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`;

  const { rows } = await q(`
    SELECT r.record_date::TEXT AS record_date, r.is_day_off, r.notes, r.id AS record_id, r.no_deduction,
           r.break_minutes, r.phone_minutes, r.wasted_minutes, r.late_minutes,
           e.id AS employee_id, e.name AS employee_name, e.employment_type
    FROM daily_records r
    JOIN employees e ON e.id = r.employee_id
    WHERE r.record_date >= ? AND r.record_date <= ? AND r.is_day_off > 0
    ORDER BY r.record_date, e.name
  `, [from, to]);

  // Staff see who is off and when, nothing more. The time figures (for editing a day from
  // the calendar) go to managers and admins, and whether it is deducted to admins alone.
  const role = req.user.role, canEdit = role === 'admin' || role === 'manager';
  res.json(rows.map(({ no_deduction, break_minutes, phone_minutes, wasted_minutes, late_minutes, ...day }) => ({
    ...day,
    ...(canEdit ? { break_minutes, phone_minutes, wasted_minutes, late_minutes } : {}),
    ...(role === 'admin' ? { no_deduction } : {}),
  })));
});

// ─── SUMMARY REPORT ──────────────────────────────────────────────────────────

app.get('/api/summary', requireAuth, async (req, res) => {
  const { from, to } = req.query;
  const year = from ? from.slice(0, 4) : new Date().getFullYear();
  const { rows: employees } = await q('SELECT * FROM employees WHERE active = 1 ORDER BY name');

  const summary = await Promise.all(employees.map(async emp => {
    let sql = `
      SELECT r.*, r.record_date::TEXT AS record_date,
        COALESCE((SELECT SUM(a.adjustment_minutes)::INT FROM manual_adjustments a
                  WHERE a.employee_id = r.employee_id AND a.record_date = r.record_date), 0) AS manual_adj
      FROM daily_records r WHERE r.employee_id = ?
    `;
    const params = [emp.id];
    if (from) { sql += ' AND r.record_date >= ?'; params.push(from); }
    if (to)   { sql += ' AND r.record_date <= ?'; params.push(to); }
    const { rows: records } = await q(sql, params);

    // Year-level day-off stats (per-month daily rate)
    const allowance = allowanceFor(emp, year);
    const annualSal = parseFloat(emp.annual_salary) || 0;
    const dayCalc = await calcExcessDeductions(emp.id, year, annualSal, allowance);
    const totalYearDaysOff = dayCalc.total_days_off;
    const excessDays = dayCalc.excess_days;
    const excessDayDeduction = dayCalc.excess_deduction;

    // Period totals — time items are reference only, never deducted from salary
    let refMins = 0, refAmount = 0, periodDaysOff = 0;
    records.forEach(r => {
      const ref = calcTimeReference(r, emp.daily_rate);
      refMins   += ref.ref_minutes + (r.manual_adj || 0);
      refAmount += ref.ref_amount;
      if (parseFloat(r.is_day_off) > 0) periodDaysOff += parseFloat(r.is_day_off);
    });

    // Salary / payment summary
    const { rows: payRows } = await q(
      'SELECT COALESCE(SUM(amount), 0) AS total_paid FROM monthly_payments WHERE employee_id = ? AND payment_year = ? AND NOT uncounted',
      [emp.id, year]
    );
    const { rows: offRows } = await q(
      'SELECT COALESCE(SUM(amount), 0) AS total FROM office_deductions WHERE employee_id = ? AND EXTRACT(YEAR FROM deduction_date) = ?',
      [emp.id, year]
    );
    const totalPaid    = parseFloat(payRows[0].total_paid) || 0;
    const totalOffice  = parseFloat(offRows[0].total) || 0;
    const remaining    = parseFloat((parseFloat(emp.annual_salary) - totalPaid - excessDayDeduction - totalOffice).toFixed(2));

    return {
      employee_id:          emp.id,
      name:                 emp.name,
      employment_type:      emp.employment_type,
      daily_rate:           emp.daily_rate,
      annual_salary:        emp.annual_salary,
      record_count:         records.length,
      period_days_off:      periodDaysOff,
      ref_minutes:          refMins,
      ref_time_amount:      parseFloat(refAmount.toFixed(2)), // reference only
      year_days_off:        totalYearDaysOff,
      allowance_days:       allowance,
      excess_days:          excessDays,
      exempt_days:          dayCalc.exempt_days,
      excess_day_deduction: excessDayDeduction,
      waived_deduction:     dayCalc.waived_deduction,
      office_deductions:    totalOffice,
      total_deduction:      parseFloat((excessDayDeduction + totalOffice).toFixed(2)), // actual deductions only
      total_paid_year:      totalPaid,
      salary_remaining:     remaining
    };
  }));

  // Pay figures are for admins; managers see days off and time only
  res.json(summary.map(r => payFor(req, r)));
});

// ─── OFFICE DEDUCTIONS ───────────────────────────────────────────────────────

app.get('/api/office-deductions/:employeeId', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q(
    `SELECT od.*, od.deduction_date::TEXT AS deduction_date, ad.username AS created_by_name
     FROM office_deductions od LEFT JOIN admins ad ON ad.id = od.created_by
     WHERE od.employee_id = ? ORDER BY od.deduction_date DESC, od.created_at DESC`,
    [req.params.employeeId]
  );
  res.json(rows);
});

app.post('/api/office-deductions', requireAuth, requireAdmin, async (req, res) => {
  const { employee_id, description, amount, deduction_date, notes } = req.body;
  if (!employee_id || !description || !amount)
    return res.status(400).json({ error: 'employee_id, description and amount required' });
  const { rows } = await q(
    'INSERT INTO office_deductions (employee_id, description, amount, deduction_date, notes, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
    [employee_id, description, amount, deduction_date || new Date().toISOString().slice(0,10), notes || '', req.admin.id]
  );
  res.json({ id: rows[0].id });
});

app.delete('/api/office-deductions/:id', requireAuth, requireAdmin, async (req, res) => {
  await q('DELETE FROM office_deductions WHERE id = ?', [req.params.id]);
  res.json({ success: true });
});

// ─── BONUSES ─────────────────────────────────────────────────────────────────

app.get('/api/bonuses/:employeeId', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q(
    'SELECT *, bonus_date::TEXT AS bonus_date FROM bonuses WHERE employee_id = ? ORDER BY bonuses.bonus_date DESC',
    [req.params.employeeId]
  );
  res.json(rows);
});

app.post('/api/bonuses', requireAuth, requireAdmin, async (req, res) => {
  const { employee_id, amount, bonus_date, reason, notes } = req.body;
  if (!employee_id || !amount)
    return res.status(400).json({ error: 'employee_id and amount required' });
  const { rows } = await q(
    'INSERT INTO bonuses (employee_id, amount, bonus_date, reason, notes, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
    [employee_id, amount, bonus_date || new Date().toISOString().slice(0,10), reason || '', notes || '', req.admin.id]
  );
  res.json({ id: rows[0].id });
});

app.delete('/api/bonuses/:id', requireAuth, requireAdmin, async (req, res) => {
  await q('DELETE FROM bonuses WHERE id = ?', [req.params.id]);
  res.json({ success: true });
});

// ─── SALARY HISTORY ──────────────────────────────────────────────────────────

app.get('/api/salary-history/:employeeId', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q(
    `SELECT sh.*, sh.effective_from::TEXT AS effective_from, ad.username AS created_by_name
     FROM salary_history sh LEFT JOIN admins ad ON ad.id = sh.created_by
     WHERE sh.employee_id = ? ORDER BY sh.effective_from DESC, sh.created_at DESC`,
    [req.params.employeeId]
  );
  res.json(rows);
});

app.post('/api/salary-history', requireAuth, requireAdmin, async (req, res) => {
  const { employee_id, annual_salary, currency, effective_from, reason } = req.body;
  if (!employee_id || !annual_salary) return res.status(400).json({ error: 'employee_id and annual_salary required' });
  const cur = ['GBP','AED','PHP'].includes(currency) ? currency : 'GBP';
  const { rows } = await q(
    'INSERT INTO salary_history (employee_id, annual_salary, currency, effective_from, reason, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
    [employee_id, parseFloat(annual_salary), cur, effective_from || new Date().toISOString().slice(0,10), reason || '', req.admin.id]
  );
  res.json({ id: rows[0].id });
});

app.delete('/api/salary-history/:id', requireAuth, requireAdmin, async (req, res) => {
  await q('DELETE FROM salary_history WHERE id = ?', [req.params.id]);
  res.json({ success: true });
});

// Correction: their current salary was always right, so the history of earlier figures goes
// and every month is worked out at the current salary (used when an old figure was wrong).
app.post('/api/employees/:id/salary-correction', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q('SELECT id FROM employees WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Employee not found' });
  await q('DELETE FROM salary_history WHERE employee_id = ?', [req.params.id]);
  res.json({ success: true });
});

// ─── CALENDAR REMINDERS ──────────────────────────────────────────────────────

function expandReminders(rows, year, month) {
  const from = `${year}-${String(month).padStart(2,'0')}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const to = `${year}-${String(month).padStart(2,'0')}-${String(lastDay).padStart(2,'0')}`;
  const results = [];
  rows.forEach(r => {
    const baseDate = r.reminder_date;
    const [,, bD] = baseDate.split('-').map(Number);
    const bM = parseInt(baseDate.split('-')[1]);
    if (r.recurrence === 'none') {
      if (baseDate >= from && baseDate <= to) results.push({ ...r, virtual_date: baseDate });
    } else if (r.recurrence === 'monthly') {
      const daysInMonth = new Date(year, month, 0).getDate();
      const day = Math.min(bD, daysInMonth);
      results.push({ ...r, virtual_date: `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}` });
    } else if (r.recurrence === 'yearly' && bM === month) {
      const daysInMonth = new Date(year, month, 0).getDate();
      const day = Math.min(bD, daysInMonth);
      results.push({ ...r, virtual_date: `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}` });
    }
  });
  return results;
}

app.get('/api/calendar-reminders/upcoming', requireAuth, officePage('calendar'), async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 7;
    const today = new Date();
    const todayStr = today.toISOString().slice(0, 10);
    const future = new Date(today); future.setDate(future.getDate() + days);
    const futureStr = future.toISOString().slice(0, 10);
    const { rows } = await q('SELECT id, title, reminder_date::TEXT AS reminder_date, recurrence, category, amount, currency, notes, created_by, created_at FROM calendar_reminders ORDER BY reminder_date');
    const upcoming = [];
    rows.forEach(r => {
      const [, bM, bD] = r.reminder_date.split('-').map(Number);
      for (let offset = 0; offset <= 1; offset++) {
        const d = new Date(today); d.setMonth(d.getMonth() + offset);
        const cY = d.getFullYear(), cM = d.getMonth() + 1;
        if (r.recurrence === 'none') {
          if (r.reminder_date >= todayStr && r.reminder_date <= futureStr)
            upcoming.push({ ...r, virtual_date: r.reminder_date });
        } else if (r.recurrence === 'monthly') {
          const dim = new Date(cY, cM, 0).getDate();
          const vd = `${cY}-${String(cM).padStart(2,'0')}-${String(Math.min(bD, dim)).padStart(2,'0')}`;
          if (vd >= todayStr && vd <= futureStr) upcoming.push({ ...r, virtual_date: vd });
        } else if (r.recurrence === 'yearly' && bM === cM) {
          const dim = new Date(cY, cM, 0).getDate();
          const vd = `${cY}-${String(cM).padStart(2,'0')}-${String(Math.min(bD, dim)).padStart(2,'0')}`;
          if (vd >= todayStr && vd <= futureStr) upcoming.push({ ...r, virtual_date: vd });
        }
      }
    });
    const seen = new Set();
    const deduped = upcoming.filter(r => { const k = `${r.id}:${r.virtual_date}`; if (seen.has(k)) return false; seen.add(k); return true; });
    deduped.sort((a, b) => a.virtual_date.localeCompare(b.virtual_date));
    res.json(deduped);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/calendar-reminders', requireAuth, officePage('calendar'), async (req, res) => {
  try {
    const year  = parseInt(req.query.year)  || new Date().getFullYear();
    const month = parseInt(req.query.month) || (new Date().getMonth() + 1);
    const { rows } = await q('SELECT id, title, reminder_date::TEXT AS reminder_date, recurrence, category, amount, currency, notes, created_by, created_at FROM calendar_reminders ORDER BY reminder_date');
    res.json(expandReminders(rows, year, month));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/calendar-reminders', requireAuth, requirePage('calendar'), async (req, res) => {
  try {
    const { title, reminder_date, recurrence, category, amount, currency, notes, visible_to_staff } = req.body;
    if (!title || !reminder_date) return res.status(400).json({ error: 'title and reminder_date required' });
    const rec = ['none','monthly','yearly'].includes(recurrence) ? recurrence : 'none';
    const cat = ['rent','subscription','deposit','utility','other'].includes(category) ? category : 'other';
    const cur = ['GBP','AED','PHP'].includes(currency) ? currency : 'GBP';
    const { rows } = await q(
      'INSERT INTO calendar_reminders (title, reminder_date, recurrence, category, amount, currency, notes, created_by, visible_to_staff) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id',
      [title, reminder_date, rec, cat, amount || null, cur, notes || '', req.admin.id, visible_to_staff ? true : false]
    );
    res.json({ id: rows[0].id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/calendar-reminders/:id', requireAuth, requirePage('calendar'), async (req, res) => {
  try {
    await q('DELETE FROM calendar_reminders WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── EMPLOYEE NOTES ──────────────────────────────────────────────────────────

app.get('/api/employee-notes/:employeeId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await q(
      `SELECT en.*, ad.username AS created_by_name
       FROM employee_notes en
       LEFT JOIN admins ad ON ad.id = en.created_by
       WHERE en.employee_id = ?
       ORDER BY en.created_at DESC`,
      [req.params.employeeId]
    );
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/employee-notes', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { employee_id, note, note_type } = req.body;
    if (!employee_id || !note) return res.status(400).json({ error: 'employee_id and note required' });
    const validTypes = ['general','performance','hr','warning'];
    const type = validTypes.includes(note_type) ? note_type : 'general';
    const { rows } = await q(
      'INSERT INTO employee_notes (employee_id, note, note_type, created_by) VALUES (?,?,?,?) RETURNING id',
      [employee_id, note, type, req.admin.id]
    );
    res.json({ id: rows[0].id });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/employee-notes/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    await q('DELETE FROM employee_notes WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── EMPLOYEE DOCUMENTS ──────────────────────────────────────────────────────
// PDFs on an employee's profile (starter form, contract, ...). Admin only:
// contracts carry salary terms. Vercel caps a request body at 4.5 MB, so the
// file itself is held to 3 MB once base64 has added its third.

const EMP_DOC_TYPES = ['starter_form', 'contract', 'id', 'nda', 'contract_signed', 'certificate', 'other'];
const EMP_DOC_MAX_BYTES = 3 * 1024 * 1024;

app.get('/api/employees/:id/documents', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await q(
      `SELECT id, employee_id, doc_type, file_name, file_size, uploaded_by, created_at
       FROM employee_documents WHERE employee_id = ? ORDER BY created_at DESC`,
      [req.params.id]
    );
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/employees/:id/documents', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { file_name, file_data, doc_type } = req.body;
    if (!file_name || !file_data) return res.status(400).json({ error: 'file_name and file_data required' });
    const buf = Buffer.from(file_data, 'base64');
    if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return res.status(400).json({ error: 'Only PDF files can be uploaded' });
    if (buf.length > EMP_DOC_MAX_BYTES) return res.status(413).json({ error: 'PDF must be under 3 MB' });
    const type = EMP_DOC_TYPES.includes(doc_type) ? doc_type : 'other';
    // Plain ASCII only: the name goes back out in a Content-Disposition header.
    const name = String(file_name).replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '').slice(0, 200) || 'document.pdf';
    const { rows } = await q(
      `INSERT INTO employee_documents (employee_id, doc_type, file_name, file_data, file_size, uploaded_by)
       SELECT id, ?, ?, ?, ?, ? FROM employees WHERE id = ?
       RETURNING id, employee_id, doc_type, file_name, file_size, uploaded_by, created_at`,
      [type, name, file_data, buf.length, req.admin.username || null, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Employee not found' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/employee-documents/:docId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { rows } = await q(`SELECT file_name, file_data FROM employee_documents WHERE id = ?`, [req.params.docId]);
    const r = rows[0];
    if (!r) return res.status(404).json({ error: 'Document not found' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${r.file_name}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    // Starter forms are stored encrypted (NI number, bank details); others open as they are
    res.send(require('./id-crypto').open(r.file_data));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/employee-documents/:docId', requireAuth, requireAdmin, async (req, res) => {
  try {
    await q('DELETE FROM employee_documents WHERE id = ?', [req.params.docId]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── CERTIFICATE OF EMPLOYMENT ───────────────────────────────────────────────
// Who signs it (name, job, a picture of the signature) is set once by an admin
const CERT_SIGNER_KEY = 'certificate_signer';
async function certSigner() {
  const { rows } = await q('SELECT value FROM app_settings WHERE key = ?', [CERT_SIGNER_KEY]);
  try { return JSON.parse(rows[0]?.value || '{}') || {}; } catch { return {}; }
}
app.get('/api/certificate-signer', requireAuth, requireAdmin, async (req, res) => {
  try { const s = await certSigner(); res.json({ name: s.name || '', title: s.title || '', email: s.email || '', signature: s.signature || '' }); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.put('/api/certificate-signer', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { name, title, email, signature } = req.body || {}, one = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (signature && (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(signature) || signature.length > 1400000)) return res.status(400).json({ error: 'The signature must be a PNG or JPG picture under 1 MB' });
    await q(`INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [CERT_SIGNER_KEY, JSON.stringify({ name: one(name), title: one(title), email: one(email), signature: signature || '' })]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// The certificate itself, from what the window holds. With save, a copy goes in their documents.
app.post('/api/employees/:id/certificate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const b = req.body || {}, one = v => String(v || '').replace(/\s+/g, ' ').trim(), iso = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !isNaN(Date.parse(v)) ? String(v) : '');
    const { rows: [emp] } = await q('SELECT id FROM employees WHERE id = ?', [parseInt(req.params.id, 10) || 0]);
    if (!emp) return res.status(404).json({ error: 'Employee not found' });
    const c = { full_name: one(b.full_name).slice(0, 120), job_title: one(b.job_title).slice(0, 120), start_date: iso(b.start_date), end_date: iso(b.end_date), issue_date: iso(b.issue_date) };
    if (!c.full_name) return res.status(400).json({ error: 'Type their full name' });
    if (!c.job_title) return res.status(400).json({ error: 'Type their job title' });
    if (!c.start_date) return res.status(400).json({ error: 'Pick the day they started' });
    if (b.end_date && !c.end_date) return res.status(400).json({ error: 'That is not a date' });
    if (c.end_date && c.end_date < c.start_date) return res.status(400).json({ error: 'The last day is before the first day' });
    if (b.issue_date && !c.issue_date) return res.status(400).json({ error: 'That is not a date' });
    const pdf = Buffer.from(await require('./certificate-pdf').renderCertificatePdf(c, await certSigner()));
    const name = `Certificate of Employment - ${c.full_name}.pdf`.replace(/[^\x20-\x7E]/g, '_').replace(/["\\/]/g, '');
    if (b.save) await q(`INSERT INTO employee_documents (employee_id, doc_type, file_name, file_data, file_size, uploaded_by) VALUES (?,?,?,?,?,?)`,
      [emp.id, 'certificate', name, pdf.toString('base64'), pdf.length, req.admin.username || null]);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── CONTRACTS EXPIRING ───────────────────────────────────────────────────────

app.get('/api/contracts/expiring', requireAuth, async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 30;
    const today = new Date().toISOString().slice(0, 10);
    const future = new Date(); future.setDate(future.getDate() + days);
    const futureStr = future.toISOString().slice(0, 10);
    const { rows } = await q(
      `SELECT id, name, job_title, department, contract_end_date::TEXT AS contract_end_date
       FROM employees
       WHERE active = 1 AND contract_end_date IS NOT NULL
         AND contract_end_date <= ?
       ORDER BY contract_end_date ASC`,
      [futureStr]
    );
    res.json(rows.map(r => ({ ...r, expired: r.contract_end_date < today })));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── PAYROLL CSV EXPORT ───────────────────────────────────────────────────────

app.get('/api/export/payroll-csv', requireAuth, requireAdmin, async (req, res) => {
  try {
    const year = parseInt(req.query.year) || new Date().getFullYear();
    // The Salary page's own figures (salaryOverview), so the export never disagrees with it
    const rows = (await salaryOverview(year)).filter(r => r.active)
      .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name))
      .map(r => {
        const paye = r.paye_breakdown, monthly = round2(r.annual_salary / 12);
        return {
          name: r.name,
          department: r.department,
          job_title: r.job_title,
          employment_type: r.employment_type,
          currency: r.currency,
          annual_salary: r.annual_salary,
          gross_monthly: paye ? paye.gross_monthly : monthly,
          net_monthly: r.monthly_pay ?? monthly,
          income_tax_yr: paye ? paye.income_tax : 0,
          ni_yr: paye ? paye.national_insurance : 0,
          pension_yr: paye ? paye.pension : 0,
          total_paid: r.total_paid,
          office_deductions: r.total_office_deductions,
          outstanding: round2(r.net_remaining + r.total_office_deductions),
          net_outstanding: r.net_remaining
        };
      });

    const headers = ['Name','Department','Job Title','Type','Currency','Annual Salary',
      'Gross/Month','Net/Month','Income Tax/Yr','NI/Yr','Pension/Yr',
      'Total Paid','Office Deductions','Outstanding (before office)','Net Outstanding'];
    const escape = v => `"${String(v).replace(/"/g,'""')}"`;
    const csv = [
      headers.map(escape).join(','),
      ...rows.map(r => [
        r.name, r.department, r.job_title, r.employment_type, r.currency,
        r.annual_salary, r.gross_monthly, r.net_monthly,
        r.income_tax_yr, r.ni_yr, r.pension_yr,
        r.total_paid, r.office_deductions, r.outstanding, r.net_outstanding
      ].map(escape).join(','))
    ].join('\r\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="payroll-${year}.csv"`);
    res.send(csv);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── HOTEL EXPENSES ──────────────────────────────────────────────────────────

// Normalise an event year coming off the wire ('2027', 2027, '', null) to an int or null
function hotelYear(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

const hotelCostRow = async id => (await q(`SELECT ${HOTEL_COST_COLS} FROM hotel_event_costs WHERE id=?`, [id])).rows[0];
const hotelStatus = v => ['pending', 'partial', 'paid'].includes(v) ? v : 'pending';
app.get('/api/hotel-expenses', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    await hotelColumnsMove();
    const { rows } = await q(`SELECT ${await slimCols('hotel_expenses')} FROM hotel_expenses ORDER BY sort_order, id`);   // the file itself: /api/hotel-expenses/:id/invoice
    await hotelCostsBackfill();
    // Each event's expenses (the invoice files themselves are fetched one at a time)
    const costs = (await q(`SELECT ${HOTEL_COST_COLS} FROM hotel_event_costs ORDER BY id`)).rows;
    rows.forEach(r => { r.costs = costs.filter(c => c.hotel_expense_id === r.id); });
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Other costs of an event: staff hotel rooms, flights, printing, anything else ──
const HOTEL_COST_COLS = 'id, hotel_expense_id, category, description, amount, currency, paid, invoice_name, vat_status, vat_amount, vat_source, paid_on::TEXT AS paid_on';
const { readInvoiceVat } = require('./invoice-vat');
const HOTEL_COST_CURRENCIES = ['USD', 'GBP', 'EUR', 'CHF', 'AED', 'CAD', 'AUD'];
// The day something was paid: a real date, not one still to come (a day's grace for time zones)
function paidDay(v) {
  const day = String(v || '').slice(0, 10), at = Date.parse(day);
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(day) || isNaN(at) || new Date(at).toISOString().slice(0, 10) !== day) return { error: 'That is not a date' };
  if (at > Date.now() + 864e5) return { error: 'The day it was paid cannot be in the future' };
  return { day };
}
// What a cost may be set to, cleaned; an error message when something is wrong
function hotelCostFields(body = {}) {
  const out = {};
  if ('category' in body) out.category = String(body.category || '').trim().slice(0, 60) || 'Other';
  if ('description' in body) out.description = String(body.description || '').trim().slice(0, 300);
  if ('amount' in body) {
    const raw = body.amount === '' || body.amount == null ? null : Number(body.amount);
    if (raw != null && (!Number.isFinite(raw) || raw < 0)) return { error: 'The amount must be a number' };
    out.amount = raw;
  }
  if ('currency' in body) {
    out.currency = String(body.currency || '').toUpperCase();
    if (!HOTEL_COST_CURRENCIES.includes(out.currency)) return { error: 'Choose a currency from the list' };
  }
  if ('paid' in body) out.paid = body.paid === true || body.paid === 'true';
  if (body.paid_on) {
    const { day, error } = paidDay(body.paid_on);
    if (error) return { error };
    out.paid_on = day; out.paid = true;
  } else if (out.paid === false) out.paid_on = null;
  if ('vat_status' in body) out.vat_status = body.vat_status === 'vat' ? 'vat' : 'non_vat';
  // VAT set by hand is left alone by the pound rule and the invoice reader
  if ('vat_status' in body || 'vat_amount' in body) out.vat_source = 'manual';
  if ('vat_amount' in body) {
    const raw = body.vat_amount === '' || body.vat_amount == null ? null : Number(body.vat_amount);
    if (raw != null && (!Number.isFinite(raw) || raw < 0)) return { error: 'The VAT amount must be a number' };
    out.vat_amount = raw;
  }
  return { fields: out };
}
// An event's "paid so far" is the total of its expenses ticked paid (the
// yearly spending reads it). Its status stays a choice: the hotel's cost is
// only an estimate, so the rows cannot say when an event is fully paid.
async function hotelEventDerive(eventId) {
  const ev = (await q('SELECT id, currency, costs_moved FROM hotel_expenses WHERE id=?', [eventId])).rows[0];
  if (!ev || !ev.costs_moved) return;
  const { rows } = await q('SELECT amount, currency FROM hotel_event_costs WHERE hotel_expense_id=? AND paid', [eventId]);
  const cur = HOTEL_COST_CURRENCIES.includes(ev.currency) ? ev.currency : 'USD';
  // Payments made in several currencies are added up at this month's rates, as the Hotels page does
  const { rates } = await fxRates();
  const paid = rows.reduce((s, r) => s + (parseFloat(r.amount) || 0) * (r.currency === cur ? 1 : (rates[r.currency] || rates.USD) / rates[cur]), 0);
  await q('UPDATE hotel_expenses SET paid_amount=?, paid_currency=? WHERE id=?', [paid ? Math.round(paid * 100) / 100 : null, cur, eventId]);
}
// What had been paid so far on an event becomes a paid Hotel expense under it
// (with the event's invoice file) and its AV bill becomes an AV expense, once
// per event. The hotel estimate stays on the event: it is not a bill.
let hotelColumnsMoved = false;
async function hotelColumnsMove() {
  if (hotelColumnsMoved) return;
  const { rows } = await q('SELECT * FROM hotel_expenses WHERE costs_moved IS NOT TRUE ORDER BY id');
  for (const h of rows) {
    const cur = HOTEL_COST_CURRENCIES.includes(h.paid_currency) ? h.paid_currency : HOTEL_COST_CURRENCIES.includes(h.currency) ? h.currency : 'USD';
    const paidAmt = parseFloat(h.paid_amount) > 0 ? parseFloat(h.paid_amount) : null;
    // AV is a real bill and always its own expense. "Paid so far" is everything
    // paid for the event, hotel and AV together, so the hotel is paid so far minus
    // the AV and the AV counts as paid. When paid so far is less than the AV that
    // cannot be right: it stays with the hotel, and the AV is paid only where the
    // whole event was marked paid.
    const av = parseFloat(h.av_amount) > 0 ? parseFloat(h.av_amount) : null;
    const inside = !!av && paidAmt != null && paidAmt >= av;
    const avPaid = !!av && (inside || h.status === 'paid');
    const hotelPaid = inside ? Math.round((paidAmt - av) * 100) / 100 : paidAmt;
    if (hotelPaid > 0 || h.invoice_name) {
      await q(`INSERT INTO hotel_event_costs (hotel_expense_id, category, description, amount, currency, paid, invoice_name, invoice_data) VALUES (?,?,?,?,?,?,?,?)`,
        [h.id, 'Hotel', [h.hotel, hotelPaid > 0 ? 'paid so far' : ''].filter(Boolean).join(' · ').slice(0, 300), hotelPaid > 0 ? hotelPaid : null, cur, hotelPaid > 0, h.invoice_name, h.invoice_data]);
    }
    if (av) {
      await q(`INSERT INTO hotel_event_costs (hotel_expense_id, category, description, amount, currency, paid) VALUES (?,?,?,?,?,?)`,
        [h.id, 'AV', '', av, cur, avPaid]);
    }
    await q('UPDATE hotel_expenses SET costs_moved=TRUE, av_split_done=TRUE, av_sep_done=TRUE WHERE id=?', [h.id]);
    await hotelEventDerive(h.id);
  }
  // Events moved by an earlier version kept AV that was "included" out of the
  // rows. Once per event: the stored AV amount becomes a paid AV row and the
  // "paid so far" Hotel row is reduced by it, so the total paid is unchanged.
  // Where there is no such Hotel row to take it from, the AV row is added
  // unticked, to be checked.
  const late = (await q('SELECT id, status, currency, av_amount, av_billing FROM hotel_expenses WHERE costs_moved AND av_split_done IS NOT TRUE ORDER BY id')).rows;
  for (const h of late) {
    const av = parseFloat(h.av_amount) > 0 ? parseFloat(h.av_amount) : null;
    const has = av && (await q(`SELECT 1 FROM hotel_event_costs WHERE hotel_expense_id=? AND category='AV' LIMIT 1`, [h.id])).rows.length;
    if (av && h.av_billing === 'included' && !has) {
      const hotel = (await q(`SELECT id, amount, currency FROM hotel_event_costs WHERE hotel_expense_id=? AND category='Hotel' AND paid
          AND description LIKE '%paid so far' AND amount >= ? ORDER BY id LIMIT 1`, [h.id, av])).rows[0];
      if (hotel) await q('UPDATE hotel_event_costs SET amount = amount - ? WHERE id=?', [av, hotel.id]);
      const cur = hotel ? hotel.currency : HOTEL_COST_CURRENCIES.includes(h.currency) ? h.currency : 'USD';
      const made = await q(`INSERT INTO hotel_event_costs (hotel_expense_id, category, description, amount, currency, paid) VALUES (?,?,?,?,?,?) RETURNING id`,
        [h.id, 'AV', '', av, cur, !!hotel]);
      if (hotel) await hotelCostSync(hotel.id);
      await hotelCostSync(made.rows[0].id);
    }
    await q('UPDATE hotel_expenses SET av_split_done=TRUE WHERE id=?', [h.id]);
  }
  // Events moved while AV "separate" was read as on top of paid so far: the Hotel
  // row took all of paid so far. Once per event: that row is reduced by the AV and
  // the AV row is ticked paid, so the hotel reads paid so far minus the AV.
  const sep = (await q(`SELECT id, av_amount, av_billing FROM hotel_expenses WHERE costs_moved AND av_sep_done IS NOT TRUE ORDER BY id`)).rows;
  for (const h of sep) {
    const av = parseFloat(h.av_amount) > 0 ? parseFloat(h.av_amount) : null;
    if (av && h.av_billing !== 'included') {
      const avRow = (await q(`SELECT id FROM hotel_event_costs WHERE hotel_expense_id=? AND category='AV' AND amount = ? ORDER BY id LIMIT 1`, [h.id, av])).rows[0];
      const hotel = avRow && (await q(`SELECT id FROM hotel_event_costs WHERE hotel_expense_id=? AND category='Hotel' AND paid
          AND description LIKE '%paid so far' AND amount >= ? ORDER BY id LIMIT 1`, [h.id, av])).rows[0];
      if (hotel) {
        await q('UPDATE hotel_event_costs SET amount = amount - ? WHERE id=?', [av, hotel.id]);
        await q('UPDATE hotel_event_costs SET paid = TRUE WHERE id=?', [avRow.id]);
        await hotelCostSync(hotel.id);
        await hotelCostSync(avRow.id);
      }
    }
    await q('UPDATE hotel_expenses SET av_sep_done=TRUE WHERE id=?', [h.id]);
  }
  hotelColumnsMoved = true;
}
// An event renamed or moved to another year: its expenses' entries say so too
async function hotelCostsResync(eventId) {
  const { rows } = await q('SELECT id FROM hotel_event_costs WHERE hotel_expense_id=?', [eventId]);
  for (const r of rows) await hotelCostSync(r.id);
}
// Every event expense with an amount has a matching entry on the Expenses
// page, kept in step with it: "Event Costs", described by the event and what
// it was for, pending until it is ticked Paid, with the same invoice file.
// An expense with no amount has no entry there.
async function hotelCostSync(costId) {
  const { rows } = await q(`SELECT c.id, c.hotel_expense_id, c.category, c.description, c.amount, c.currency, c.paid, c.invoice_name,
      c.vat_status, c.vat_amount, c.vat_source, c.paid_on::TEXT AS paid_on, h.event_name, h.event_year FROM hotel_event_costs c JOIN hotel_expenses h ON h.id = c.hotel_expense_id WHERE c.id=?`, [costId]);
  const c = rows[0];
  // The pound rule, while the VAT has not been set by hand or read off an invoice:
  // a bill in pounds is a UK one with VAT in it, estimated at 20% (a sixth of the
  // amount); any other currency has no UK VAT.
  if (c && (c.vat_source || 'auto') === 'auto') {
    const amt = parseFloat(c.amount) || 0;
    const want = c.currency === 'GBP' && amt > 0 ? ['vat', Math.round(amt / 6 * 100) / 100] : ['non_vat', null];
    if (c.vat_status !== want[0] || (c.vat_amount == null ? null : parseFloat(c.vat_amount)) !== want[1]) {
      await q('UPDATE hotel_event_costs SET vat_status=?, vat_amount=? WHERE id=?', [want[0], want[1], c.id]);
      c.vat_status = want[0]; c.vat_amount = want[1];
    }
  }
  if (c) await hotelEventDerive(c.hotel_expense_id);
  const isVat = !!c && c.vat_status === 'vat';
  const vatAmount = isVat && c.vat_amount != null ? parseFloat(c.vat_amount) : null;
  const amount = c ? parseFloat(c.amount) || 0 : 0;
  if (!c || amount <= 0) { await q('DELETE FROM company_expenses WHERE hotel_cost_id=?', [costId]); return; }
  const what = [c.category, c.description].filter(Boolean).join(': ');
  const description = `${c.event_name}${c.event_year ? ' ' + c.event_year : ''} · ${what}`.slice(0, 400);
  const today = new Date().toISOString().slice(0, 10);
  const cur = await q('SELECT id, status FROM company_expenses WHERE hotel_cost_id=? ORDER BY id LIMIT 1', [costId]);
  if (!cur.rows.length) {
    await q(`INSERT INTO company_expenses (category, description, vat_status, vat_amount, amount, currency, expense_date, notes, status, due_date, receipt_name, receipt_data, hotel_cost_id)
             VALUES ('event', ?, ?, ?, ?, ?, ?, 'Added from the Hotels page', ?, ?, ?, (SELECT invoice_data FROM hotel_event_costs WHERE id = ?), ?)`,
      [description, isVat ? 'vat' : 'non_vat', vatAmount, amount, c.currency || 'GBP', c.paid && c.paid_on ? c.paid_on : today, c.paid ? 'paid' : 'pending', c.paid ? null : today, c.invoice_name, costId, costId]);
    return;
  }
  const e = cur.rows[0];
  // Paid: dated the day it was paid (today when nobody said). Unticked: pending again.
  const nowPaid = c.paid && e.status !== 'paid', nowPending = !c.paid && e.status === 'paid';
  await q(`UPDATE company_expenses SET description=?, vat_status=?, vat_amount=?, amount=?, currency=?, receipt_name=?, receipt_data=(SELECT invoice_data FROM hotel_event_costs WHERE id = ?),
             status=?, expense_date=CASE WHEN ? THEN ?::date ELSE expense_date END,
             due_date=CASE WHEN ? THEN NULL WHEN ? THEN ?::date ELSE due_date END
           WHERE id=?`,
    [description, isVat ? 'vat' : 'non_vat', vatAmount, amount, c.currency || 'GBP', c.invoice_name, costId,
     c.paid ? 'paid' : 'pending', nowPaid || (c.paid && !!c.paid_on), c.paid_on || today, c.paid, nowPending, today, e.id]);
}
// Expenses added before the two pages were joined get their entry the first time the page loads
let hotelCostsBackfilled = false;
async function hotelCostsBackfill() {
  if (hotelCostsBackfilled) return;
  // not on the Expenses page yet, or a pound expense the pound rule has not marked yet
  const { rows } = await q(`SELECT c.id FROM hotel_event_costs c WHERE c.amount > 0
      AND (NOT EXISTS (SELECT 1 FROM company_expenses e WHERE e.hotel_cost_id = c.id)
        OR (COALESCE(c.vat_source, 'auto') = 'auto' AND c.currency = 'GBP' AND c.vat_status <> 'vat')) ORDER BY c.id`);
  for (const r of rows) await hotelCostSync(r.id);
  hotelCostsBackfilled = true;
}

app.post('/api/hotel-expenses/:id/costs', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    const { fields, error } = hotelCostFields(req.body || {});
    if (error) return res.status(400).json({ error });
    const ev = await q('SELECT id, currency FROM hotel_expenses WHERE id=?', [req.params.id]);
    if (!ev.rows.length) return res.status(404).json({ error: 'Event not found' });
    const { rows } = await q(
      `INSERT INTO hotel_event_costs (hotel_expense_id, category, description, amount, currency, paid, vat_status, vat_amount, vat_source, created_by, paid_on)
       VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING ${HOTEL_COST_COLS}`,
      [ev.rows[0].id, fields.category || 'Other', fields.description || '', fields.amount ?? null,
       fields.currency || 'GBP', !!fields.paid, fields.vat_status || 'non_vat', fields.vat_amount ?? null, fields.vat_source || 'auto', req.user?.id || null,
       fields.paid ? fields.paid_on || new Date().toISOString().slice(0, 10) : null]);
    await hotelCostSync(rows[0].id);
    res.json(await hotelCostRow(rows[0].id));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// The AV figure the event carried before expenses had rows, turned into an AV
// expense. "Included" AV was part of what had been paid, so it comes out of the
// largest paid Hotel row that can cover it and the total paid stays the same;
// "separate" AV is added on top.
// "Paid so far" typed on the event's row: the amount and its currency. It is the
// sum of the paid expenses, so the hotel payment takes up the change (typed total
// minus the other paid expenses), and the paid expenses take the chosen currency.
app.put('/api/hotel-expenses/:id/paid', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    const h = (await q('SELECT id, hotel FROM hotel_expenses WHERE id=?', [req.params.id])).rows[0];
    if (!h) return res.status(404).json({ error: 'Not found' });
    const b = req.body || {};
    const raw = String(b.amount == null ? '' : b.amount).replace(/[,\s]/g, '');
    const amount = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(amount) || amount < 0 || amount > 1e9) return res.status(400).json({ error: 'Type the amount paid as a number' });
    if (!HOTEL_COST_CURRENCIES.includes(b.currency)) return res.status(400).json({ error: 'Pick a currency' });
    const paid = (await q(`SELECT id, category, description, amount, currency FROM hotel_event_costs WHERE hotel_expense_id=? AND paid AND amount > 0 ORDER BY id`, [h.id])).rows;
    if (new Set(paid.map(c => c.currency)).size > 1) return res.status(400).json({ error: 'This event was paid in more than one currency. Change the amounts in its expenses.' });
    const hotel = paid.find(c => c.category === 'Hotel' && /paid so far$/.test(c.description || '')) || paid.find(c => c.category === 'Hotel');
    const { day, error: dayError } = b.paid_on ? paidDay(b.paid_on) : {};
    if (dayError) return res.status(400).json({ error: dayError });
    // More was paid, on a day they gave: the extra is a payment of its own, so each stays in its own month
    const extra = Math.round((amount - paid.reduce((t, c) => t + parseFloat(c.amount), 0)) * 100) / 100;
    if (day && hotel && extra > 0 && paid[0].currency === b.currency) {
      const made = await q(`INSERT INTO hotel_event_costs (hotel_expense_id, category, description, amount, currency, paid, created_by, paid_on) VALUES (?,'Hotel',?,?,?,TRUE,?,?) RETURNING id`,
        [h.id, [h.hotel, 'payment'].filter(Boolean).join(' · ').slice(0, 300), extra, b.currency, req.user?.id || null, day]);
      await hotelCostSync(made.rows[0].id);
      return res.json({ costs: (await q(`SELECT ${HOTEL_COST_COLS} FROM hotel_event_costs WHERE hotel_expense_id=? ORDER BY id`, [h.id])).rows });
    }
    const others = paid.filter(c => c !== hotel).reduce((t, c) => t + parseFloat(c.amount), 0);
    const left = Math.round((amount - others) * 100) / 100;
    if (left < 0) return res.status(400).json({ error: `The other paid expenses already come to ${others.toFixed(2)}. Change or untick those in the event's expenses first.` });
    const touched = [];
    for (const c of paid) if (c !== hotel && c.currency !== b.currency) { await q('UPDATE hotel_event_costs SET currency=? WHERE id=?', [b.currency, c.id]); touched.push(c.id); }
    if (hotel) {
      if (left > 0) await q('UPDATE hotel_event_costs SET amount=?, currency=? WHERE id=?', [left, b.currency, hotel.id]);
      else await q('UPDATE hotel_event_costs SET amount=NULL, paid=FALSE, paid_on=NULL, currency=? WHERE id=?', [b.currency, hotel.id]);
      touched.push(hotel.id);
    } else if (left > 0) {
      touched.push((await q(`INSERT INTO hotel_event_costs (hotel_expense_id, category, description, amount, currency, paid, created_by, paid_on) VALUES (?,?,?,?,?,TRUE,?,?) RETURNING id`,
        [h.id, 'Hotel', [h.hotel, 'paid so far'].filter(Boolean).join(' · ').slice(0, 300), left, b.currency, req.user?.id || null, day || new Date().toISOString().slice(0, 10)])).rows[0].id);
    }
    for (const id of touched) await hotelCostSync(id);
    if (!touched.length) await hotelEventDerive(h.id);
    const costs = (await q(`SELECT ${HOTEL_COST_COLS} FROM hotel_event_costs WHERE hotel_expense_id=? ORDER BY id`, [h.id])).rows;
    res.json({ costs });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/hotel-expenses/:id/av-row', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    const h = (await q('SELECT id, status, currency, av_amount, av_billing FROM hotel_expenses WHERE id=?', [req.params.id])).rows[0];
    if (!h) return res.status(404).json({ error: 'Not found' });
    const av = parseFloat(h.av_amount) > 0 ? parseFloat(h.av_amount) : null;
    if (!av) return res.status(400).json({ error: 'No AV amount is stored for this event' });
    if ((await q(`SELECT 1 FROM hotel_event_costs WHERE hotel_expense_id=? AND category='AV' LIMIT 1`, [h.id])).rows.length) {
      return res.status(409).json({ error: 'This event already has an AV expense' });
    }
    // Paid so far covers the hotel and the AV: the AV comes off the hotel payment
    const hotel = (await q(`SELECT id, currency, paid_on::TEXT AS paid_on FROM hotel_event_costs WHERE hotel_expense_id=? AND category='Hotel' AND paid AND amount >= ?
        ORDER BY amount DESC, id LIMIT 1`, [h.id, av])).rows[0];
    if (hotel) await q('UPDATE hotel_event_costs SET amount = amount - ? WHERE id=?', [av, hotel.id]);
    const cur = hotel ? hotel.currency : HOTEL_COST_CURRENCIES.includes(h.currency) ? h.currency : 'USD';
    const made = await q(`INSERT INTO hotel_event_costs (hotel_expense_id, category, description, amount, currency, paid, created_by, paid_on) VALUES (?,?,?,?,?,?,?,?) RETURNING id`,
      [h.id, 'AV', '', av, cur, !!hotel || h.status === 'paid', req.user?.id || null, hotel ? hotel.paid_on : null]);
    if (hotel) await hotelCostSync(hotel.id);
    await hotelCostSync(made.rows[0].id);
    const costs = (await q(`SELECT ${HOTEL_COST_COLS} FROM hotel_event_costs WHERE hotel_expense_id=? ORDER BY id`, [h.id])).rows;
    res.json({ costs, taken_from_hotel: !!hotel });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.patch('/api/hotel-costs/:id', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    const { fields, error } = hotelCostFields(req.body || {});
    if (error) return res.status(400).json({ error });
    // Ticked paid without a day: today
    if (fields.paid && !fields.paid_on && (await q('SELECT 1 FROM hotel_event_costs WHERE id=? AND NOT paid', [req.params.id])).rows.length) fields.paid_on = new Date().toISOString().slice(0, 10);
    const keys = Object.keys(fields);
    if (!keys.length) return res.status(400).json({ error: 'Nothing to change' });
    const { rows } = await q(`UPDATE hotel_event_costs SET ${keys.map(k => `${k}=?`).join(', ')} WHERE id=? RETURNING ${HOTEL_COST_COLS}`,
      [...keys.map(k => fields[k]), req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    await hotelCostSync(rows[0].id);
    res.json(await hotelCostRow(rows[0].id));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/hotel-costs/:id', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    await q('DELETE FROM company_expenses WHERE hotel_cost_id=?', [req.params.id]);
    const gone = await q('DELETE FROM hotel_event_costs WHERE id=? RETURNING hotel_expense_id', [req.params.id]);
    if (gone.rows.length) await hotelEventDerive(gone.rows[0].hotel_expense_id);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/hotel-costs/:id/invoice', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    const name = String((req.body || {}).invoice_name || '').replace(/[\r\n"\\/]/g, ' ').trim().slice(0, 200);
    const data = (req.body || {}).invoice_data;
    if (!name || !data || typeof data !== 'string') return res.status(400).json({ error: 'Choose a file to upload' });
    if (!/\.(pdf|png|jpe?g)$/i.test(name)) return res.status(400).json({ error: 'The invoice must be a PDF, PNG or JPG' });
    const { rows } = await q(`UPDATE hotel_event_costs SET invoice_name=?, invoice_data=? WHERE id=? RETURNING ${HOTEL_COST_COLS}`,
      [name, data, req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    // A pound invoice in PDF: the VAT printed on it replaces the estimate, unless the VAT was set by hand
    let vatRead = null;
    const readable = /\.pdf$/i.test(name) && rows[0].currency === 'GBP';
    if (readable && rows[0].vat_source !== 'manual') {
      vatRead = readInvoiceVat(Buffer.from(data, 'base64'), parseFloat(rows[0].amount) || null);
      if (vatRead) await q(`UPDATE hotel_event_costs SET vat_status='vat', vat_amount=?, vat_source='invoice' WHERE id=?`, [vatRead, rows[0].id]);
    }
    await hotelCostSync(rows[0].id);
    res.json({ ...(await hotelCostRow(rows[0].id)), vat_read: vatRead, vat_looked: readable && rows[0].vat_source !== 'manual' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/hotel-costs/:id/invoice', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    const { rows } = await q('SELECT invoice_name, invoice_data FROM hotel_event_costs WHERE id=?', [req.params.id]);
    const r = rows[0];
    if (!r || !r.invoice_data) return res.status(404).json({ error: 'No invoice stored' });
    const ext = (r.invoice_name || '').split('.').pop().toLowerCase();
    const mime = ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `inline; filename="${String(r.invoice_name).replace(/[^\x20-\x7E]|["\\]/g, '_')}"`);
    res.send(Buffer.from(r.invoice_data, 'base64'));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/hotel-costs/:id/invoice', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    await q('UPDATE hotel_event_costs SET invoice_name=NULL, invoice_data=NULL WHERE id=?', [req.params.id]);
    await hotelCostSync(req.params.id);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/hotel-expenses', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    // An event holds its name, hotel, year, estimates and status; what was actually billed and paid is its expense rows
    const { event_name, hotel, cost, currency, status, notes, event_year } = req.body;
    if (!String(event_name || '').trim()) return res.status(400).json({ error: 'Event name is required' });
    const { rows } = await q(
      `INSERT INTO hotel_expenses (event_name, hotel, cost, currency, status, notes, event_year, costs_moved, created_by)
       VALUES (?,?,?,?,?,?,?,TRUE,?) RETURNING ${await slimCols('hotel_expenses')}`,
      [String(event_name).trim(), hotel||'', cost||'', currency||'USD',
       hotelStatus(status), notes||'', hotelYear(event_year) || new Date().getFullYear(), req.user?.id||null]
    );
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/hotel-expenses/:id', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    const { event_name, hotel, cost, currency, status, notes, event_year } = req.body;
    if (!String(event_name || '').trim()) return res.status(400).json({ error: 'Event name is required' });
    const { rows } = await q(
      `UPDATE hotel_expenses SET event_name=?, hotel=?, cost=?, currency=?, status=?, notes=?, event_year=? WHERE id=? RETURNING ${await slimCols('hotel_expenses')}`,
      [String(event_name).trim(), hotel||'', cost||'', currency||'USD',
       hotelStatus(status), notes||'', hotelYear(event_year), req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    await hotelCostsResync(rows[0].id);
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Upload invoice (base64) for a hotel expense
app.post('/api/hotel-expenses/:id/invoice', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    const { invoice_name, invoice_data } = req.body;
    if (!invoice_name || !invoice_data) return res.status(400).json({ error: 'invoice_name and invoice_data required' });
    const { rows } = await q(
      `UPDATE hotel_expenses SET invoice_name=?, invoice_data=? WHERE id=? RETURNING id, invoice_name`,
      [invoice_name, invoice_data, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Download invoice
app.get('/api/hotel-expenses/:id/invoice', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    const { rows } = await q(`SELECT invoice_name, invoice_data FROM hotel_expenses WHERE id=?`, [req.params.id]);
    const r = rows[0];
    if (!r || !r.invoice_data) return res.status(404).json({ error: 'No invoice stored' });
    const buf = Buffer.from(r.invoice_data, 'base64');
    const ext = (r.invoice_name || '').split('.').pop().toLowerCase();
    const mime = ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `inline; filename="${r.invoice_name}"`);
    res.send(buf);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Delete invoice
app.delete('/api/hotel-expenses/:id/invoice', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    await q(`UPDATE hotel_expenses SET invoice_name=NULL, invoice_data=NULL WHERE id=?`, [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/hotel-expenses/:id', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    // Its expenses go with it, and their entries on the Expenses page
    await q('DELETE FROM company_expenses WHERE hotel_cost_id IN (SELECT id FROM hotel_event_costs WHERE hotel_expense_id=?)', [req.params.id]);
    await q('DELETE FROM hotel_expenses WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PATCH: update individual fields of a hotel expense row
app.patch('/api/hotel-expenses/:id', requireAuth, requirePage('hotels'), async (req, res) => {
  try {
    const allowed = ['event_name','hotel','cost','currency','status','notes','event_year','hotel_cost'];
    if ('hotel_cost' in req.body && String(req.body.hotel_cost ?? '').trim() !== '') {
      const n = Math.round(parseFloat(String(req.body.hotel_cost).replace(/[^0-9.\-]/g, '')) * 100) / 100;
      if (!(n >= 0) || n > 99999999) return res.status(400).json({ error: 'Type the hotel cost as a number' });
      req.body.hotel_cost = n;
    }
    const fields = Object.keys(req.body).filter(k => allowed.includes(k));
    if (!fields.length) return res.status(400).json({ error: 'No valid fields' });
    const sets = fields.map(f => `${f}=?`).join(', ');
    const vals = fields.map(f => f === 'event_year' ? hotelYear(req.body[f])
                                : (f === 'hotel' || f === 'cost') ? String(req.body[f] ?? '').trim().slice(0, 300)
                                : req.body[f] === '' ? null : req.body[f]);
    const { rows } = await q(`UPDATE hotel_expenses SET ${sets} WHERE id=? RETURNING ${await slimCols('hotel_expenses')}`, [...vals, req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    if (fields.includes('event_name') || fields.includes('event_year')) await hotelCostsResync(rows[0].id);
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── COMPANY EXPENSES ─────────────────────────────────────────────────────────

app.get('/api/expenses', requireAuth, requirePage('expenses'), async (req, res) => {
  try {
    const { rows } = await q('SELECT id, category, description, vat_status, amount, vat_amount, currency, expense_date, notes, status, due_date, receipt_name, (receipt_data IS NOT NULL) AS has_receipt, created_at, hotel_cost_id,\n      (status = \'paid\' AND EXISTS (SELECT 1 FROM hotel_event_costs c WHERE c.id = hotel_cost_id AND c.paid AND c.paid_on IS NULL)) AS day_unknown\n      FROM company_expenses ORDER BY expense_date DESC, id DESC');
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/expenses', requireAuth, requirePage('expenses'), async (req, res) => {
  try {
    const { category, description, vat_status, amount, vat_amount, currency, expense_date, notes, status, due_date, receipt_name, receipt_data } = req.body;
    if (!expense_date) return res.status(400).json({ error: 'expense_date required' });
    const isVat = vat_status === 'vat';
    const isPending = status === 'pending';
    const { rows } = await q(
      `INSERT INTO company_expenses (category, description, vat_status, amount, vat_amount, currency, expense_date, notes, status, due_date, receipt_name, receipt_data, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id, category, description, vat_status, amount, vat_amount, currency, expense_date, notes, status, due_date, receipt_name, (receipt_data IS NOT NULL) AS has_receipt, created_at`,
      [category||'other', description||'', isVat?'vat':'non_vat', amount||0,
       isVat && vat_amount != null && vat_amount !== '' ? parseFloat(vat_amount) : null, currency||'GBP',
       expense_date, notes||'', isPending?'pending':'paid', isPending ? (due_date||expense_date) : null,
       receipt_name||null, receipt_data||null, req.user?.id||null]
    );
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/expenses/:id', requireAuth, requirePage('expenses'), async (req, res) => {
  try {
    const { category, description, vat_status, amount, vat_amount, currency, expense_date, notes, status, due_date } = req.body;
    const isVat = vat_status === 'vat';
    const isPending = status === 'pending';
    const was = (await q('SELECT expense_date::TEXT AS day FROM company_expenses WHERE id=?', [req.params.id])).rows[0];
    const { rows } = await q(
      `UPDATE company_expenses SET category=?, description=?, vat_status=?, amount=?, vat_amount=?, currency=?, expense_date=?, notes=?, status=?, due_date=?
       WHERE id=? RETURNING id, category, description, vat_status, amount, vat_amount, currency, expense_date, notes, status, due_date, receipt_name, (receipt_data IS NOT NULL) AS has_receipt, created_at`,
      [category||'other', description||'', isVat?'vat':'non_vat', amount||0,
       isVat && vat_amount != null && vat_amount !== '' ? parseFloat(vat_amount) : null, currency||'GBP',
       expense_date, notes||'', isPending?'pending':'paid', isPending ? (due_date||expense_date) : null, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    // An event expense edited here: its row on the Hotels page takes the same amount, currency, VAT and paid tick
    const back = await q(`UPDATE hotel_event_costs c SET paid=?,
          paid_on = CASE WHEN e.status <> 'paid' THEN NULL WHEN c.paid AND c.paid_on IS NULL AND e.expense_date = ?::date THEN NULL ELSE e.expense_date END, amount=e.amount, currency=e.currency, vat_status=e.vat_status, vat_amount=e.vat_amount,
          vat_source = CASE WHEN c.vat_status IS DISTINCT FROM e.vat_status OR c.vat_amount IS DISTINCT FROM e.vat_amount THEN 'manual' ELSE c.vat_source END
        FROM company_expenses e WHERE e.id=? AND c.id = e.hotel_cost_id RETURNING c.id`, [!isPending, was ? was.day : null, req.params.id]);
    if (back.rows.length) await hotelCostSync(back.rows[0].id);
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Mark a pending invoice as paid — stamps the payment date so it is
// allocated to the right month/quarter alongside regular expenses
app.patch('/api/expenses/:id/paid', requireAuth, requirePage('expenses'), async (req, res) => {
  try {
    const { day: paidDate, error } = paidDay(req.body?.paid_date || new Date().toISOString());
    if (error) return res.status(400).json({ error });
    const { rows } = await q(
      `UPDATE company_expenses SET status='paid', expense_date=? WHERE id=? AND status='pending'
       RETURNING id, expense_date, status, hotel_cost_id`,
      [paidDate, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found or already paid' });
    // An event expense paid here is ticked Paid on the Hotels page too
    if (rows[0].hotel_cost_id) {
      const c = await q('UPDATE hotel_event_costs SET paid=TRUE, paid_on=? WHERE id=? RETURNING hotel_expense_id', [paidDate, rows[0].hotel_cost_id]);
      if (c.rows.length) await hotelEventDerive(c.rows[0].hotel_expense_id);
    }
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/expenses/:id', requireAuth, requirePage('expenses'), async (req, res) => {
  try {
    // An event expense belongs to its event: it is deleted on the Hotels page
    const linked = await q(`SELECT 1 FROM company_expenses e JOIN hotel_event_costs c ON c.id = e.hotel_cost_id WHERE e.id=?`, [req.params.id]);
    if (linked.rows.length) return res.status(409).json({ error: 'This expense comes from an event on the Hotels page. Delete it there, under the event.' });
    await q('DELETE FROM company_expenses WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Upload receipt (base64) for an expense
app.post('/api/expenses/:id/receipt', requireAuth, requirePage('expenses'), async (req, res) => {
  try {
    const { receipt_name, receipt_data } = req.body;
    if (!receipt_name || !receipt_data) return res.status(400).json({ error: 'receipt_name and receipt_data required' });
    const { rows } = await q(
      `UPDATE company_expenses SET receipt_name=?, receipt_data=? WHERE id=? RETURNING id, receipt_name`,
      [receipt_name, receipt_data, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Download/view receipt
app.get('/api/expenses/:id/receipt', requireAuth, requirePage('expenses'), async (req, res) => {
  try {
    const { rows } = await q(`SELECT receipt_name, receipt_data FROM company_expenses WHERE id=?`, [req.params.id]);
    const r = rows[0];
    if (!r || !r.receipt_data) return res.status(404).json({ error: 'No receipt stored' });
    const buf = Buffer.from(r.receipt_data, 'base64');
    const ext = (r.receipt_name || '').split('.').pop().toLowerCase();
    const mime = ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `inline; filename="${r.receipt_name}"`);
    res.send(buf);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/expenses/:id/receipt', requireAuth, requirePage('expenses'), async (req, res) => {
  try {
    await q(`UPDATE company_expenses SET receipt_name=NULL, receipt_data=NULL WHERE id=?`, [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── Middleware: admin OR manager ─────────────────────────────────────────────
function requireAdminOrManager(req, res, next) {
  const r = req.admin?.role;
  if (r !== 'admin' && r !== 'manager') return res.status(403).json({ error: 'Access restricted' });
  next();
}


// ─── COMPANIES (admin) ────────────────────────────────────────────────────────
// The owner's companies and when each one's confirmation statement and accounts are due
// at Companies House. A company is added by its number and the dates are read off its
// public Companies House page (companies-house.js), then re-read whenever the page is
// opened, so a filing made there shows up here by itself. One with no number is kept by
// hand. Admin only: nobody else needs to know what the owner holds.
//
// Each company also carries its HMRC deadlines (corporation tax, and VAT once the admin
// says which quarters it has). HMRC publishes nothing, so those are worked out from the
// rules and ticked off by hand (hmrc-deadlines.js).
const { hmrcDeadlines, addMonths, addDays, VAT_MONTHS } = require('./hmrc-deadlines');
const HMRC_KINDS = ['ct_pay', 'ct_return', 'vat'];

// The numbers and codes needed to file for a company (UTR, VAT number, PAYE references,
// Companies House authentication code, HMRC user ID, who files it). They are stored as one
// encrypted value (id-crypto), so a copy of the database alone does not give them away.
// The authentication code lets anyone file for the company, so it is never sent with the
// list: the page gets `has_auth_code` and asks for the code when the admin clicks Show.
// Passwords are not kept here at all.
const idCrypto = require('./id-crypto');
const DETAIL_FIELDS = ['utr', 'vat_number', 'paye_ref', 'accounts_office_ref', 'gateway_id', 'accountant', 'auth_code'];
const sealText = text => idCrypto.seal(Buffer.from(String(text), 'utf8').toString('base64'));
const openText = stored => { try { return stored ? idCrypto.open(stored).toString('utf8') : ''; } catch (e) { console.error('company details could not be opened:', e.message); return ''; } };
const openDetails = stored => { try { return JSON.parse(openText(stored) || '{}'); } catch { return {}; } };
const cleanDetails = b => Object.fromEntries(DETAIL_FIELDS.map(f => [f, String(b?.[f] ?? '').trim().slice(0, 120)]).filter(([, v]) => v));
const { companyNumber, lookupCompany, companyUrl } = require('./companies-house');
const CH_FIELDS = ['name', 'status', 'incorporated_on', 'accounts_made_up_to', 'accounts_due', 'last_accounts', 'statement_date', 'statement_due', 'last_statement'];
const COMPANY_COLS = `id, company_number, name, status, notes, details, checked_at, vat, vat_since::TEXT AS vat_since, created_at::DATE::TEXT AS since, ${CH_FIELDS.slice(2).map(f => `${f}::TEXT AS ${f}`).join(', ')}`;
// `done`: the "kind|due" marks of this company. The accounting year is the accounts year;
// a company kept by hand only has the date its accounts are due, nine months after it.
const companyOut = (r, done = new Set()) => {
  const { since, vat_since, details: sealed, ...c } = r;
  const { auth_code, ...details } = openDetails(sealed);
  c.details = details; c.has_auth_code = !!auth_code;
  const yearEnd = c.last_accounts || c.accounts_made_up_to || (c.accounts_due ? addMonths(c.accounts_due, -9) : null);
  // First accounts longer than twelve months: the first year's tax falls due on its own
  const firstYear = !c.last_accounts && c.incorporated_on ? addDays(addMonths(c.incorporated_on, 12), -1) : null;
  return { ...c, url: c.company_number ? companyUrl(c.company_number) : null, can_undo: done.size > 0,
    hmrc: hmrcDeadlines({ yearEnd, isFirstYear: !!c.company_number && !c.last_accounts, firstYearEnd: firstYear && yearEnd && firstYear < yearEnd ? firstYear : null, vat: c.vat, vatSince: vat_since, since, done }) };
};
const vatChoice = v => (Object.keys(VAT_MONTHS).includes(String(v)) ? String(v) : '');
const dateOrNull = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const companyNotes = v => String(v || '').trim().slice(0, 500);

app.get('/api/companies', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q(`SELECT ${COMPANY_COLS} FROM companies ORDER BY name`);
  const { rows: marks } = await q('SELECT company_id, kind, due::TEXT AS due FROM company_deadlines_done');
  res.json(rows.map(c => companyOut(c, new Set(marks.filter(m => m.company_id === c.id).map(m => `${m.kind}|${m.due}`)))));
});

// The authentication code of one company, when the admin asks to see it
app.get('/api/companies/:id/auth-code', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q('SELECT details FROM companies WHERE id = ?', [parseInt(req.params.id) || 0]);
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  res.json({ auth_code: openDetails(rows[0].details).auth_code || '' });
});

// The owner's Companies House personal code: one code for the person, used on every company
app.get('/api/company-owner', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q('SELECT personal_code FROM company_owner WHERE id = 1');
  const code = openText(rows[0]?.personal_code);
  res.json(req.query.show === '1' ? { personal_code: code } : { has_personal_code: !!code });
});
app.put('/api/company-owner', requireAuth, requireAdmin, async (req, res) => {
  const code = String(req.body?.personal_code ?? '').trim().slice(0, 40);
  await q('INSERT INTO company_owner (id, personal_code) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET personal_code = EXCLUDED.personal_code', [code ? sealText(code) : null]);
  res.json({ ok: true });
});

// Tick an HMRC deadline as paid or filed, so the next one shows. DELETE takes the last tick back.
app.post('/api/companies/:id/done', requireAuth, requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id) || 0, kind = String(req.body?.kind || ''), due = dateOrNull(req.body?.due);
  if (!HMRC_KINDS.includes(kind) || !due) return res.status(400).json({ error: 'Which deadline?' });
  if (!(await q('SELECT 1 FROM companies WHERE id = ?', [id])).rows.length) return res.status(404).json({ error: 'Not found' });
  await q('INSERT INTO company_deadlines_done (company_id, kind, due) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [id, kind, due]);
  res.json({ ok: true });
});
app.delete('/api/companies/:id/done', requireAuth, requireAdmin, async (req, res) => {
  await q('DELETE FROM company_deadlines_done WHERE id = (SELECT id FROM company_deadlines_done WHERE company_id = ? ORDER BY created_at DESC, id DESC LIMIT 1)', [parseInt(req.params.id) || 0]);
  res.json({ ok: true });
});

// Add by number (looked up at Companies House), or by hand with a name and the two dates
app.post('/api/companies', requireAuth, requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    if (String(b.company_number || '').trim()) {
      const number = companyNumber(b.company_number);
      if (!number) return res.status(400).json({ error: 'That does not look like a company number. It is 8 characters, such as 01234567.' });
      if ((await q('SELECT 1 FROM companies WHERE company_number = ?', [number])).rows.length) return res.status(409).json({ error: 'That company is already on the list' });
      let found;
      try { found = await lookupCompany(number); }
      catch (e) { console.error('Companies House lookup failed:', e.message); return res.status(502).json({ error: 'Companies House could not be reached just now. Try again, or add the company by hand.' }); }
      if (!found) return res.status(404).json({ error: `Companies House has no company numbered ${number}` });
      const { rows } = await q(`INSERT INTO companies (company_number, ${CH_FIELDS.join(', ')}, notes, checked_at) VALUES (?, ${CH_FIELDS.map(() => '?').join(', ')}, ?, NOW()) RETURNING id`,
        [number, ...CH_FIELDS.map(f => found[f]), companyNotes(b.notes)]);
      return res.json({ id: rows[0].id, name: found.name });
    }
    const name = String(b.name || '').trim().slice(0, 160);
    if (!name) return res.status(400).json({ error: 'Enter the company number, or its name to add it by hand' });
    const { rows } = await q('INSERT INTO companies (name, statement_due, accounts_due, notes) VALUES (?, ?, ?, ?) RETURNING id',
      [name, dateOrNull(b.statement_due), dateOrNull(b.accounts_due), companyNotes(b.notes)]);
    res.json({ id: rows[0].id, name });
  } catch (e) { console.error('/api/companies error:', e); res.status(500).json({ error: e.message }); }
});

// Re-read every numbered company from Companies House. One that fails keeps its last dates.
app.post('/api/companies/refresh', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q('SELECT id, company_number FROM companies WHERE company_number IS NOT NULL');
  const results = await Promise.all(rows.map(async c => {
    try {
      const found = await lookupCompany(c.company_number);
      if (!found) return false;
      await q(`UPDATE companies SET ${CH_FIELDS.map(f => `${f} = ?`).join(', ')}, checked_at = NOW() WHERE id = ?`, [...CH_FIELDS.map(f => found[f]), c.id]);
      return true;
    } catch (e) { console.error(`Companies House refresh failed for ${c.company_number}:`, e.message); return false; }
  }));
  res.json({ updated: results.filter(Boolean).length, failed: results.filter(r => !r).length });
});

// Notes and VAT quarters on any company; the name and dates only on one kept by hand
app.put('/api/companies/:id', requireAuth, requireAdmin, async (req, res) => {
  const b = req.body || {};
  const { rows } = await q('SELECT id, company_number, name, vat FROM companies WHERE id = ?', [parseInt(req.params.id) || 0]);
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  if (b.details && typeof b.details === 'object') await q('UPDATE companies SET details = ? WHERE id = ?', [sealText(JSON.stringify(cleanDetails(b.details))), rows[0].id]);
  // VAT is watched from the day its quarters are chosen: earlier returns are taken as dealt with
  if (b.vat !== undefined && vatChoice(b.vat) !== rows[0].vat) await q('UPDATE companies SET vat = ?, vat_since = CURRENT_DATE WHERE id = ?', [vatChoice(b.vat), rows[0].id]);
  if (rows[0].company_number) await q('UPDATE companies SET notes = ? WHERE id = ?', [companyNotes(b.notes), rows[0].id]);
  else {
    const name = String(b.name || '').trim().slice(0, 160);
    if (!name) return res.status(400).json({ error: 'Give the company a name' });
    await q('UPDATE companies SET name = ?, statement_due = ?, accounts_due = ?, notes = ? WHERE id = ?',
      [name, dateOrNull(b.statement_due), dateOrNull(b.accounts_due), companyNotes(b.notes), rows[0].id]);
  }
  res.json({ ok: true });
});

app.delete('/api/companies/:id', requireAuth, requireAdmin, async (req, res) => {
  await q('DELETE FROM company_deadlines_done WHERE company_id = ?', [parseInt(req.params.id) || 0]);
  await q('DELETE FROM companies WHERE id = ?', [parseInt(req.params.id) || 0]);
  res.json({ ok: true });
});

// ─── VAT RETURNS (admin and accounts) ────────────────────────────────────────
// Each quarter's VAT return as HMRC took it: the submission receipt the accountant sends,
// filed under the period it is for. The period, the nine boxes, when HMRC received it and
// the receipt ID are read off the PDF (vat-read.js); a photo or a PDF that cannot be read
// is filed under the quarter the person picks. One return for each business and period:
// a second file for the same one replaces the first, once the person has said so.
//
// A quarter with no receipt to hand can be typed in instead: the figures off the return
// are stored with no file, and the receipt can be added to it later.
//
// A stored return also ticks that quarter's VAT deadline on the Companies page, when the
// business on the receipt is one of the companies there, so the two pages agree.
const { readVatReturn } = require('./vat-read');
const VAT_FILE_MAX_BYTES = 3 * 1024 * 1024;
const VAT_COLS = `id, period_end::TEXT AS period_end, business_name, vat_number, boxes, to_char(submitted_at, 'YYYY-MM-DD HH24:MI:SS') AS submitted_at, receipt_id, filed_by, notes, file_name, file_size, uploaded_by, deadline_mark_id, created_at`;
// PDF, PNG or JPEG, told from the file itself
const vatFileType = buf => (buf.subarray(0, 5).toString('latin1') === '%PDF-' ? 'application/pdf'
  : buf.subarray(0, 4).toString('latin1') === '\x89PNG' ? 'image/png'
  : buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF ? 'image/jpeg' : null);
// "2026-10-31", "2026-10-15" or "2026-10" -> the last day of that month
const vatMonthEnd = v => {
  const m = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(String(v || ''));
  if (!m || +m[1] < 2010 || +m[1] > 2100 || +m[2] < 1 || +m[2] > 12) return null;
  return `${m[1]}-${m[2]}-${String(new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate()).padStart(2, '0')}`;
};
const VAT_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// The quarter ending on that day, in words: "Aug to Oct 2026", "Nov 2026 to Jan 2027"
const vatPeriodWords = end => {
  const y = +end.slice(0, 4), m = +end.slice(5, 7), from = new Date(Date.UTC(y, m - 3, 1));
  return `${VAT_MON[from.getUTCMonth()]}${from.getUTCFullYear() !== y ? ' ' + from.getUTCFullYear() : ''} to ${VAT_MON[m - 1]} ${y}`;
};
const vatOut = r => {
  const { deadline_mark_id, boxes, ...rest } = r;
  let b = {}; try { b = JSON.parse(boxes || '{}') || {}; } catch { b = {}; }
  return { ...rest, boxes: b, due: addDays(addMonths(r.period_end, 1), 7) };
};
const vatNotes = v => String(v || '').trim().slice(0, 500);
// The figures of a quarter typed in by hand. Boxes 1 and 4 are needed, the rest are taken
// when given; boxes 3 and 5 are worked out, as HMRC works them out. null when they make no sense.
const VAT_TYPED_BOXES = [1, 2, 4, 6, 7, 8, 9];
function vatTypedBoxes(input) {
  const out = {}, pence = n => Math.round(n * 100) / 100;
  for (const k of VAT_TYPED_BOXES) {
    const raw = input && typeof input === 'object' ? input[k] : undefined;
    if (raw === undefined || raw === null || raw === '') continue;
    const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[£,\s]/g, ''));
    if (!Number.isFinite(n) || Math.abs(n) > 1e10) return null;
    out[k] = pence(n);
  }
  if (typeof out[1] !== 'number' || typeof out[4] !== 'number') return null;
  out[3] = pence(out[1] + (out[2] || 0));
  out[5] = pence(Math.abs(out[3] - out[4]));
  return out;
}
// The day a typed-in return went to HMRC: '' or nothing for "not said" (null), a real day
// after the quarter ended and not after today, or false when it is neither
function vatSentOn(v, period_end) {
  if (v === undefined || v === null || v === '') return null;
  const d = String(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d + 'T00:00:00Z')) || new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) !== d) return false;
  return d > period_end && d <= new Date().toISOString().slice(0, 10) ? `${d} 00:00:00` : false;
}
// A return counts as sent when its receipt is here, when the day it was sent is, or when
// its deadline has gone by. Figures typed in for a return still to be sent tick nothing.
const vatSent = r => !!r.file_name || !!r.submitted_at || addDays(addMonths(r.period_end, 1), 7) < new Date().toISOString().slice(0, 10);
// The business a return with no name on it belongs to: the one the person was looking at
// (`likeId`, a return of that business), else the only one on the page
async function vatBusiness(likeId) {
  const like = parseInt(likeId) || 0;
  if (like) {
    const { rows } = await q('SELECT vat_number, business_name FROM vat_returns WHERE id = ?', [like]);
    if (rows[0]) return rows[0];
  }
  const { rows: known } = await q('SELECT DISTINCT vat_number, business_name FROM vat_returns');
  return known.length === 1 ? known[0] : { vat_number: '', business_name: '' };
}

// The company a return belongs to: the one with that VAT number, or failing that, that name
async function vatCompany(ret) {
  const { rows } = await q('SELECT id, name, details FROM companies');
  const digits = v => String(v || '').replace(/\D/g, '');
  const key = v => String(v || '').toUpperCase().replace(/\bLIMITED\b/g, 'LTD').replace(/[^A-Z0-9]/g, '');
  const byNumber = ret.vat_number ? rows.filter(c => digits(openDetails(c.details).vat_number) === ret.vat_number) : [];
  const byName = key(ret.business_name) ? rows.filter(c => key(c.name) === key(ret.business_name)) : [];
  const hits = byNumber.length ? byNumber : byName;
  return hits.length === 1 ? hits[0] : null;
}
// Tick the quarter's VAT deadline for that company. Remembers the tick only when this made
// it, so taking the return away later does not undo one the admin ticked by hand.
async function vatTick(ret) {
  const company = await vatCompany(ret);
  if (!company) return null;
  const { rows } = await q('INSERT INTO company_deadlines_done (company_id, kind, due) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING id', [company.id, 'vat', addDays(addMonths(ret.period_end, 1), 7)]);
  await q('UPDATE vat_returns SET deadline_mark_id = ? WHERE id = ?', [rows[0] ? rows[0].id : null, ret.id]);
  return company.name;
}
const vatUntick = ret => (ret.deadline_mark_id ? q('DELETE FROM company_deadlines_done WHERE id = ?', [ret.deadline_mark_id]) : null);

app.get('/api/vat-returns', requireAuth, requirePage('vat'), async (req, res) => {
  const { rows } = await q(`SELECT ${VAT_COLS} FROM vat_returns ORDER BY period_end DESC, business_name, id DESC`);
  res.json(rows.map(vatOut));
});

app.post('/api/vat-returns', requireAuth, requirePage('vat'), async (req, res) => {
  try {
    const b = req.body || {};
    if (b.typed) {
      const period_end = vatMonthEnd(b.period_end);
      if (!period_end) return res.status(400).json({ error: 'Choose the month the quarter ends in' });
      if (period_end > new Date().toISOString().slice(0, 10)) return res.status(400).json({ error: 'That quarter has not ended yet' });
      const boxes = vatTypedBoxes(b.boxes);
      if (!boxes) return res.status(400).json({ error: 'Type in the VAT on sales and the VAT reclaimed, as amounts in pounds' });
      const sent = vatSentOn(b.sent_on, period_end);
      if (sent === false) return res.status(400).json({ error: 'The day it was sent to HMRC must be after the quarter ended, and not after today' });
      const { vat_number, business_name } = await vatBusiness(b.like_id);
      const { rows } = await q(
        `INSERT INTO vat_returns (period_end, business_name, vat_number, boxes, submitted_at, notes, file_name, file_data, file_size, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, '', '', 0, ?) ON CONFLICT (vat_number, period_end) DO NOTHING RETURNING ${VAT_COLS}`,
        [period_end, business_name, vat_number, JSON.stringify(boxes), sent, vatNotes(b.notes), adminName(req)]);
      if (!rows[0]) return res.status(409).json({ error: `A return is already stored for ${vatPeriodWords(period_end)}. Use Edit on it to change it.` });
      const ticked = vatSent(rows[0]) ? await vatTick(rows[0]) : null;
      return res.json({ ...vatOut(rows[0]), ticked });
    }
    const data = String(b.file_data || '').replace(/^data:[^,]*,/, '');
    if (!data) return res.status(400).json({ error: 'No file was sent' });
    const buf = Buffer.from(data, 'base64');
    const type = vatFileType(buf);
    if (!type) return res.status(400).json({ error: 'That file is not a PDF or a photo. Save the receipt as a PDF and try again.' });
    if (buf.length > VAT_FILE_MAX_BYTES) return res.status(413).json({ error: 'The file must be under 3 MB' });
    const name = String(b.file_name || '').replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '').slice(0, 200) || (type === 'application/pdf' ? 'vat-return.pdf' : 'vat-return');
    const read = type === 'application/pdf' ? readVatReturn(buf, name) : { boxes: {} };
    const today = new Date().toISOString().slice(0, 10);
    // What the receipt says comes first; the quarter the person picked is for when it says nothing
    const chosen = vatMonthEnd(b.period_end), printed = read.period_end && read.period_end <= today ? read.period_end : null;
    const period_end = chosen || printed || vatMonthEnd(b.period_hint);
    const found = { business_name: read.business_name || '', boxes: Object.keys(read.boxes || {}).length, submitted_at: read.submitted_at || null };
    if (!period_end) return res.status(422).json({ need: 'period', error: 'Which quarter is this return for?', found });
    if (period_end > today) return res.status(400).json({ error: 'That quarter has not ended yet' });
    // A file that names no business joins the one already on the page, when there is only one
    let vat_number = read.vat_number || '', business_name = read.business_name || '';
    if (!vat_number && !business_name) ({ vat_number, business_name } = await vatBusiness(b.like_id));
    const { rows: had } = await q(`SELECT ${VAT_COLS} FROM vat_returns WHERE vat_number = ? AND period_end = ?`, [vat_number, period_end]);
    // Figures typed in by hand take the receipt as theirs: what it says replaces them, and they stay when it cannot be read
    const typed = had[0] && !had[0].file_name ? had[0] : null, readBoxes = Object.keys(read.boxes || {}).length > 0;
    if (had[0] && !b.replace) {
      return res.status(409).json({ check: 'exists', period_end, error: !typed ? `A return is already stored for ${vatPeriodWords(period_end)}. Replace it with this file?`
        : `The figures for ${vatPeriodWords(period_end)} were typed in by hand. Store this receipt with them? ${readBoxes ? 'The figures read from the receipt take the place of the typed ones.' : 'The typed figures stay as they are.'}` });
    }
    const { rows } = await q(
      `INSERT INTO vat_returns (period_end, business_name, vat_number, boxes, submitted_at, receipt_id, filed_by, notes, file_name, file_data, file_size, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (vat_number, period_end) DO UPDATE SET business_name = EXCLUDED.business_name, boxes = EXCLUDED.boxes, submitted_at = EXCLUDED.submitted_at,
         receipt_id = EXCLUDED.receipt_id, filed_by = EXCLUDED.filed_by, notes = CASE WHEN EXCLUDED.notes = '' THEN vat_returns.notes ELSE EXCLUDED.notes END,
         file_name = EXCLUDED.file_name, file_data = EXCLUDED.file_data, file_size = EXCLUDED.file_size, uploaded_by = EXCLUDED.uploaded_by, created_at = NOW()
       RETURNING ${VAT_COLS}`,
      [period_end, business_name, vat_number, typed && !readBoxes ? (typed.boxes || '{}') : JSON.stringify(read.boxes || {}), read.submitted_at || (typed ? typed.submitted_at : null),
        read.receipt_id || '', read.filed_by || '', vatNotes(b.notes), name, buf.toString('base64'), buf.length, adminName(req)]);
    const ticked = rows[0].deadline_mark_id ? null : await vatTick(rows[0]);
    res.json({ ...vatOut(rows[0]), replaced: !!had[0] && !typed, added: !!typed, ticked, read: !!read.read && !!printed });
  } catch (e) { console.error('VAT return could not be stored:', e.message); res.status(500).json({ error: 'The return could not be stored. Try again.' }); }
});

// Put a return under another quarter (when the receipt was read wrongly), or change its note
app.put('/api/vat-returns/:id', requireAuth, requirePage('vat'), async (req, res) => {
  const id = parseInt(req.params.id) || 0;
  const { rows: was } = await q(`SELECT ${VAT_COLS} FROM vat_returns WHERE id = ?`, [id]);
  if (!was[0]) return res.status(404).json({ error: 'Not found' });
  const period_end = req.body?.period_end === undefined ? was[0].period_end : vatMonthEnd(req.body.period_end);
  if (!period_end) return res.status(400).json({ error: 'Choose the month the quarter ends in' });
  if (period_end > new Date().toISOString().slice(0, 10)) return res.status(400).json({ error: 'That quarter has not ended yet' });
  if (period_end !== was[0].period_end && (await q('SELECT 1 FROM vat_returns WHERE vat_number = ? AND period_end = ? AND id <> ?', [was[0].vat_number, period_end, id])).rows.length) {
    return res.status(409).json({ error: `A return is already stored for ${vatPeriodWords(period_end)}. Remove that one first.` });
  }
  const notes = req.body?.notes === undefined ? was[0].notes : vatNotes(req.body.notes);
  // The figures of a return typed in by hand can be put right; those of a receipt are what the receipt says
  const typed = !was[0].file_name;
  let boxes = was[0].boxes, submitted_at = was[0].submitted_at;
  if (typed && req.body?.boxes !== undefined) {
    const typedBoxes = vatTypedBoxes(req.body.boxes);
    if (!typedBoxes) return res.status(400).json({ error: 'Type in the VAT on sales and the VAT reclaimed, as amounts in pounds' });
    boxes = JSON.stringify(typedBoxes);
  }
  if (typed && (req.body?.sent_on !== undefined || (submitted_at && submitted_at.slice(0, 10) <= period_end))) {
    const sent = vatSentOn(req.body?.sent_on !== undefined ? req.body.sent_on : submitted_at.slice(0, 10), period_end);
    if (sent === false) return res.status(400).json({ error: 'The day it was sent to HMRC must be after the quarter ended, and not after today' });
    submitted_at = sent;
  }
  const { rows } = await q(`UPDATE vat_returns SET period_end = ?, notes = ?, boxes = ?, submitted_at = ? WHERE id = ? RETURNING ${VAT_COLS}`, [period_end, notes, boxes, submitted_at, id]);
  if (period_end !== was[0].period_end) { await vatUntick(was[0]); if (vatSent(rows[0])) await vatTick(rows[0]); }
  else if (typed && !rows[0].deadline_mark_id && vatSent(rows[0])) await vatTick(rows[0]);
  res.json(vatOut(rows[0]));
});

app.get('/api/vat-returns/:id/file', requireAuth, requirePage('vat'), async (req, res) => {
  const { rows } = await q('SELECT file_name, file_data FROM vat_returns WHERE id = ?', [parseInt(req.params.id) || 0]);
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  if (!rows[0].file_data) return res.status(404).json({ error: 'No receipt is stored for this quarter' });
  const buf = Buffer.from(rows[0].file_data, 'base64');
  res.setHeader('Content-Type', vatFileType(buf) || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${rows[0].file_name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buf);
});

app.delete('/api/vat-returns/:id', requireAuth, requirePage('vat'), async (req, res) => {
  const { rows } = await q('DELETE FROM vat_returns WHERE id = ? RETURNING id, deadline_mark_id', [parseInt(req.params.id) || 0]);
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  await vatUntick(rows[0]);
  res.json({ ok: true });
});

// ─── SUBSCRIPTIONS ────────────────────────────────────────────────────────────
// ─── SPENDING SUMMARY (admin) ─────────────────────────────────────────────────
// The yearly costs the admin types in. Salaries and hotels are added on the page
// from what the tracker already holds, so only admins see the whole picture.
const spendingInput = b => ({
  name: String(b.name || '').trim().slice(0, 120),
  amount: Math.max(0, Math.round((parseFloat(String(b.annual_amount ?? '').replace(/[£,\s]/g, '')) || 0) * 100) / 100),
  notes: String(b.notes || '').trim().slice(0, 300),
});
app.get('/api/spending-items', requireAuth, requireAdmin, async (req, res) => {
  const { rows } = await q('SELECT id, name, annual_amount, notes FROM spending_items ORDER BY annual_amount DESC, name');
  res.json(rows.map(r => ({ ...r, annual_amount: parseFloat(r.annual_amount) || 0 })));
});
app.post('/api/spending-items', requireAuth, requireAdmin, async (req, res) => {
  const v = spendingInput(req.body);
  if (!v.name) return res.status(400).json({ error: 'Give the cost a name' });
  const { rows } = await q('INSERT INTO spending_items (name, annual_amount, notes) VALUES (?, ?, ?) RETURNING id', [v.name, v.amount, v.notes]);
  res.json({ id: rows[0].id });
});
app.put('/api/spending-items/:id', requireAuth, requireAdmin, async (req, res) => {
  const v = spendingInput(req.body);
  if (!v.name) return res.status(400).json({ error: 'Give the cost a name' });
  const { rows } = await q('UPDATE spending_items SET name = ?, annual_amount = ?, notes = ? WHERE id = ? RETURNING id', [v.name, v.amount, v.notes, req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true });
});
app.delete('/api/spending-items/:id', requireAuth, requireAdmin, async (req, res) => {
  await q('DELETE FROM spending_items WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

app.get('/api/subscriptions', requireAuth, requirePage('subscriptions'), async (req, res) => {
  try {
    const { rows } = await q('SELECT * FROM subscriptions ORDER BY created_at DESC');
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/subscriptions', requireAuth, requirePage('subscriptions'), async (req, res) => {
  try {
    const { name, vendor, amount, currency, billing_cycle, renewal_date, notes, quantity } = req.body;
    const { rows } = await q(
      `INSERT INTO subscriptions (name, vendor, amount, currency, billing_cycle, renewal_date, notes, quantity, created_by)
       VALUES (?,?,?,?,?,?,?,?,?) RETURNING *`,
      [name, vendor||'', parseFloat(amount)||0, currency||'GBP', billing_cycle||'monthly', renewal_date||null, notes||'', Math.max(1, parseInt(quantity)||1), req.admin.id]
    );
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.put('/api/subscriptions/:id', requireAuth, requirePage('subscriptions'), async (req, res) => {
  try {
    const { name, vendor, amount, currency, billing_cycle, renewal_date, notes, active, quantity } = req.body;
    const { rows } = await q(
      `UPDATE subscriptions SET name=?, vendor=?, amount=?, currency=?, billing_cycle=?, renewal_date=?, notes=?, active=?, quantity=? WHERE id=? RETURNING *`,
      [name, vendor||'', parseFloat(amount)||0, currency||'GBP', billing_cycle||'monthly', renewal_date||null, notes||'', active !== false, Math.max(1, parseInt(quantity)||1), req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// Toggle active/inactive without touching the rest of the row; records when it was deactivated
app.patch('/api/subscriptions/:id/active', requireAuth, requirePage('subscriptions'), async (req, res) => {
  try {
    const active = req.body.active !== false;
    const { rows } = await q(
      `UPDATE subscriptions
         SET active = ?,
             deactivated_at = CASE WHEN ? THEN NULL ELSE NOW() END
       WHERE id = ? RETURNING *`,
      [active, active, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/subscriptions/:id', requireAuth, requirePage('subscriptions'), async (req, res) => {
  try { await q('DELETE FROM subscriptions WHERE id=?', [req.params.id]); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── PORTFOLIO EVENTS ─────────────────────────────────────────────────────────
// An event's share of a deal split over several events (joined as `de`): its allocation
// over all the deal's allocations, or an equal part when no amounts were set.
const DEAL_SHARE = `COALESCE(de.allocated_amount / NULLIF((SELECT SUM(x.allocated_amount) FROM deal_events x WHERE x.deal_id = de.deal_id), 0),
  1.0 / NULLIF((SELECT COUNT(*) FROM deal_events x WHERE x.deal_id = de.deal_id), 0), 1)`;
// Every event with its deals added up (deals won, paid, how many, which companies)
async function portfolioEventsWithTotals() {
  const { rows } = await q(`
    SELECT pe.*,
      -- A deal split over several events counts towards each in proportion to its share
      COALESCE(SUM(COALESCE(d.paid_inc_vat, 0) * ${DEAL_SHARE}),0) AS total_won,
      COALESCE(SUM(de.allocated_amount),0) AS total_pipeline,
      -- The event's share of its deals' VAT: what is still owed includes it
      COALESCE(SUM(COALESCE(d.tax_vat, 0) * ${DEAL_SHARE}),0) AS total_vat,
      COUNT(DISTINCT de.deal_id) AS deal_count,
      string_agg(DISTINCT NULLIF(COALESCE(NULLIF(d.company,''), d.title),''), ', ') AS companies
    FROM portfolio_events pe
    LEFT JOIN deal_events de ON de.event_id=pe.id
    LEFT JOIN deals d ON d.id=de.deal_id
    GROUP BY pe.id ORDER BY pe.event_date DESC NULLS LAST, pe.created_at DESC`);
  return rows;
}
// The series each event belongs to: from its programme entry when it is linked
// to one, else from its name. It decides which brochure's packages it offers.
const programmeSeriesByKey = new Map(programmeSeries.EVENTS.map((e) => [programmeSeries.programmeKey(e), e.series]));
const eventSeries = (ev) => programmeSeriesByKey.get(ev.programme_key) || brochurePackages.guessSeries(ev.name);

// The packages in the sponsorship brochures, by series (see packages-2027.js)
app.get('/api/packages', requireAuth, (_req, res) => {
  const series = {};
  for (const [id, c] of Object.entries(brochurePackages.CATALOG)) {
    const s = programmeSeries.SERIES[id] || {};
    series[id] = { name: s.name || id, short: s.short || id, brochure: c.brochure, packages: c.packages };
  }
  res.json({ year: brochurePackages.CATALOG_YEAR, series });
});

app.get('/api/portfolio-events', requireAuth, async (req, res) => {
  try {
    const rows = (await portfolioEventsWithTotals()).map((ev) => ({ ...ev, series: eventSeries(ev) }));
    // The money on each event belongs to the Portfolio page. An office sign-in without that
    // page still gets the events themselves (other pages list them), with the figures left out.
    const office = req.admin.role === 'manager' || req.admin.role === 'accounts';
    res.json(office && !hasPage(req, 'portfolio')
      ? rows.map(({ total_won, total_pipeline, total_vat, deal_count, companies, revenue_target, ...event }) => event)
      : rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// GET /api/portfolio-events/:id/deals — deals linked to an event with paid status
app.get('/api/portfolio-events/:id/deals', requireAuth, requirePage('portfolio', 'deals'), async (req, res) => {
  try {
    const { rows } = await q(`
      SELECT d.id, COALESCE(NULLIF(d.company,''),d.title) AS company,
        de.allocated_amount AS amount, de.package_label, d.currency, d.amount AS deal_amount,
        -- This event's share of what has been paid on the deal
        COALESCE(d.paid_inc_vat, 0) * ${DEAL_SHARE} AS paid_inc_vat,
        -- and of its VAT, so what is owed on it can include VAT
        COALESCE(d.tax_vat, 0) * ${DEAL_SHARE} AS tax_vat,
        (SELECT COUNT(*) FROM deal_events x WHERE x.deal_id = de.deal_id) AS event_count, d.stage
      FROM deal_events de
      JOIN deals d ON d.id=de.deal_id
      WHERE de.event_id=?
      ORDER BY d.company`, [req.params.id]);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// The three programme fields a person can edit. programme_key is deliberately
// not among them: it is set by the programme loader and only by it, so a typo
// in the edit form can never unlink a row from the programme.
function portfolioEventFields(body) {
  const tbc = ['', 'day', 'date'].includes(body.date_tbc) ? body.date_tbc : '';
  // A "date TBC" event stores no date at all, whatever the client sent; the
  // year it is filed under falls back to the year of that discarded date.
  const rawDate = body.event_date || null;
  const eventDate = tbc === 'date' ? null : rawDate;
  const yearFallback = tbc === 'date' && rawDate ? Number.parseInt(String(rawDate).slice(0, 4), 10) : NaN;
  const year = Number.parseInt(body.programme_year, 10);
  return {
    name: body.name,
    event_date: eventDate,
    location: body.location || '',
    notes: body.notes || '',
    producer: body.producer || '',
    date_tbc: tbc,
    programme_year: Number.isFinite(year) ? year : (Number.isFinite(yearFallback) ? yearFallback : null),
  };
}
app.post('/api/portfolio-events', requireAuth, requireAdminOrManager, requirePage('portfolio'), async (req, res) => {
  try {
    const f = portfolioEventFields(req.body);
    const { rows } = await q(
      `INSERT INTO portfolio_events (name, event_date, location, notes, producer, date_tbc, programme_year, created_by)
       VALUES (?,?,?,?,?,?,?,?) RETURNING *`,
      [f.name, f.event_date, f.location, f.notes, f.producer, f.date_tbc, f.programme_year, req.admin.id]
    );
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.put('/api/portfolio-events/:id', requireAuth, requireAdminOrManager, requirePage('portfolio'), async (req, res) => {
  try {
    const f = portfolioEventFields(req.body);
    const { rows } = await q(
      `UPDATE portfolio_events
         SET name=?, event_date=?, location=?, notes=?, producer=?, date_tbc=?, programme_year=?
       WHERE id=? RETURNING *`,
      [f.name, f.event_date, f.location, f.notes, f.producer, f.date_tbc, f.programme_year, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// Move an event to a producer team (or take it out of one). Only the team changes.
// An event's sponsorship target in GBP (empty clears it)
app.patch('/api/portfolio-events/:id/target', requireAuth, requireAdminOrManager, requirePage('portfolio'), async (req, res) => {
  const raw = String(req.body.target ?? '').replace(/[£,\s]/g, '');
  const parsed = Math.round(parseFloat(raw) * 100) / 100;
  const target = raw === '' || parsed === 0 ? null : parsed; // 0 or empty removes it
  if (target !== null && !(target >= 0)) return res.status(400).json({ error: 'Enter the target as an amount in pounds' });
  const { rows } = await q('UPDATE portfolio_events SET revenue_target = ? WHERE id = ? RETURNING id', [target, req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Event not found' });
  res.json({ ok: true, target });
});

// ── An event's jobs: what is left to do for it, who does it and by when ──
const EVENT_JOB_SELECT = `SELECT j.id, j.event_id, j.title, j.employee_id, e.name AS employee_name,
  j.due_date::TEXT AS due_date, j.done_on::TEXT AS done_on, pe.name AS event_name
  FROM event_jobs j JOIN portfolio_events pe ON pe.id = j.event_id LEFT JOIN employees e ON e.id = j.employee_id`;
// What a job may be set to, cleaned; an error message when something is wrong
function eventJobFields(body = {}) {
  const out = {}, day = v => (v === '' || v == null ? null : /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !isNaN(Date.parse(v)) ? String(v) : undefined);
  if ('title' in body) {
    out.title = String(body.title || '').trim().slice(0, 200);
    if (!out.title) return { error: 'Say what the job is' };
  }
  if ('employee_id' in body) out.employee_id = parseInt(body.employee_id, 10) || null;
  for (const k of ['due_date', 'done_on']) if (k in body) {
    out[k] = day(body[k]);
    if (out[k] === undefined) return { error: 'That is not a date' };
  }
  return { fields: out };
}
// Every event's jobs, or one event's with ?event_id=
app.get('/api/event-jobs', requireAuth, requirePage('portfolio'), async (req, res) => {
  try {
    const id = parseInt(req.query.event_id, 10) || 0;
    const { rows } = await q(`${EVENT_JOB_SELECT} ${id ? 'WHERE j.event_id = ?' : ''} ORDER BY j.done_on IS NOT NULL, j.due_date NULLS LAST, j.id`, id ? [id] : []);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/event-jobs', requireAuth, requireAdminOrManager, requirePage('portfolio'), async (req, res) => {
  try {
    const { fields, error } = eventJobFields({ title: '', ...req.body });
    if (error) return res.status(400).json({ error });
    const ev = await q('SELECT id FROM portfolio_events WHERE id = ?', [parseInt(req.body.event_id, 10) || 0]);
    if (!ev.rows.length) return res.status(404).json({ error: 'Event not found' });
    const { rows } = await q('INSERT INTO event_jobs (event_id, title, employee_id, due_date, created_by) VALUES (?,?,?,?,?) RETURNING id',
      [ev.rows[0].id, fields.title, fields.employee_id || null, fields.due_date || null, req.admin.id]);
    res.json((await q(`${EVENT_JOB_SELECT} WHERE j.id = ?`, [rows[0].id])).rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.patch('/api/event-jobs/:id', requireAuth, requireAdminOrManager, requirePage('portfolio'), async (req, res) => {
  try {
    const { fields, error } = eventJobFields(req.body || {});
    if (error) return res.status(400).json({ error });
    const keys = Object.keys(fields);
    if (!keys.length) return res.status(400).json({ error: 'Nothing to change' });
    const { rows } = await q(`UPDATE event_jobs SET ${keys.map(k => `${k}=?`).join(', ')} WHERE id=? RETURNING id`, [...keys.map(k => fields[k]), parseInt(req.params.id, 10) || 0]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json((await q(`${EVENT_JOB_SELECT} WHERE j.id = ?`, [rows[0].id])).rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/event-jobs/:id', requireAuth, requireAdminOrManager, requirePage('portfolio'), async (req, res) => {
  try {
    await q('DELETE FROM event_jobs WHERE id=?', [parseInt(req.params.id, 10) || 0]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.patch('/api/portfolio-events/:id/producer', requireAuth, requireAdminOrManager, requirePage('portfolio'), async (req, res) => {
  try {
    const producer = String(req.body.producer || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const { rows } = await q('UPDATE portfolio_events SET producer=? WHERE id=? RETURNING id, producer', [producer, req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/portfolio-events/:id', requireAuth, requireAdminOrManager, requirePage('portfolio'), async (req, res) => {
  try {
    const { rows } = await q('DELETE FROM portfolio_events WHERE id=? RETURNING programme_key', [req.params.id]);
    // An event that came from the 2027 calendar and is deleted on purpose is not offered again as missing
    if (rows[0] && rows[0].programme_key) await leaveOutProgrammeEntry(q, rows[0].programme_key).catch(() => {});
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── PRODUCER TEAMS ───────────────────────────────────────────────────────────
// Teams belong to producer groups: the label on each event's producer field
// ("GIO & KARAM"). Each group has a producer, co-producer, sales and
// delegates person, linked to staff records (or a typed name for someone
// outside the company). Renaming a group renames it on its events, so a new
// co-producer can take over the same set of events.
const PRODUCER_TEAM_ROLES = ['producer', 'co_producer', 'sales', 'delegates'];
const producerKey = name => String(name || '').trim().replace(/\s+/g, ' ').toUpperCase();

const PRODUCER_TEAM_SELECT = `
  SELECT t.key, t.name, t.updated_at,
    ${PRODUCER_TEAM_ROLES.map(r => `t.${r}_id, COALESCE(e_${r}.name, t.${r}) AS ${r}, (COALESCE(e_${r}.active::int, 1) = 1) AS ${r}_active`).join(',\n    ')}
  FROM producer_teams t
  ${PRODUCER_TEAM_ROLES.map(r => `LEFT JOIN employees e_${r} ON e_${r}.id = t.${r}_id`).join('\n  ')}`;

app.get('/api/producer-teams', requireAuth, requirePage('portfolio'), async (_req, res) => {
  try {
    const { rows } = await q(`${PRODUCER_TEAM_SELECT} ORDER BY t.name`);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Body: { old_name?, name, <role>_id | <role> (typed name) }.
app.put('/api/producer-teams', requireAuth, requireAdminOrManager, requirePage('portfolio'), async (req, res) => {
  try {
    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const key = producerKey(name);
    if (!key) return res.status(400).json({ error: 'Give the group a name' });
    const oldKey = producerKey(req.body.old_name) || key;

    // Creating a new team must never silently overwrite an existing one
    if (req.body.create) {
      const { rows: taken } = await q(
        `SELECT 1 FROM producer_teams WHERE key=? UNION ALL
         SELECT 1 FROM portfolio_events WHERE UPPER(TRIM(producer))=? LIMIT 1`, [key, key]);
      if (taken.length) return res.status(409).json({ error: `There is already a team called ${name}` });
    }

    const ids = [], names = [];
    for (const r of PRODUCER_TEAM_ROLES) {
      const id = parseInt(req.body[`${r}_id`], 10);
      if (Number.isInteger(id)) {
        const { rows } = await q('SELECT name FROM employees WHERE id=?', [id]);
        if (!rows.length) return res.status(400).json({ error: `No such employee for ${r.replace('_', '-')}` });
        ids.push(id); names.push(rows[0].name);
      } else {
        ids.push(null); names.push(String(req.body[r] ?? '').trim().slice(0, 80));
      }
    }

    if (oldKey !== key) {
      const { rows: clash } = await q(
        `SELECT 1 FROM producer_teams WHERE key=? UNION ALL
         SELECT 1 FROM portfolio_events WHERE UPPER(TRIM(producer))=? LIMIT 1`, [key, key]);
      if (clash.length) return res.status(409).json({ error: `There is already a group called ${name}` });
      await q('UPDATE portfolio_events SET producer=? WHERE UPPER(TRIM(producer))=?', [name, oldKey]);
      await q('DELETE FROM producer_teams WHERE key=?', [oldKey]);
    }
    await q(
      `INSERT INTO producer_teams (key, name, producer, co_producer, sales, delegates,
         producer_id, co_producer_id, sales_id, delegates_id, updated_by, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,NOW())
       ON CONFLICT (key) DO UPDATE SET name=EXCLUDED.name,
         producer=EXCLUDED.producer, co_producer=EXCLUDED.co_producer, sales=EXCLUDED.sales, delegates=EXCLUDED.delegates,
         producer_id=EXCLUDED.producer_id, co_producer_id=EXCLUDED.co_producer_id, sales_id=EXCLUDED.sales_id,
         delegates_id=EXCLUDED.delegates_id, updated_by=EXCLUDED.updated_by, updated_at=NOW()`,
      [key, name, ...names, ...ids, req.admin.id]
    );
    const { rows } = await q(`${PRODUCER_TEAM_SELECT} WHERE t.key=?`, [key]);
    res.json({ ...rows[0], renamed_from: oldKey !== key ? req.body.old_name : null });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Remove a team that has no events (a typo, or one that was never used).
app.delete('/api/producer-teams/:key', requireAuth, requireAdminOrManager, requirePage('portfolio'), async (req, res) => {
  try {
    const key = producerKey(decodeURIComponent(req.params.key));
    const { rows: used } = await q('SELECT 1 FROM portfolio_events WHERE UPPER(TRIM(producer))=? LIMIT 1', [key]);
    if (used.length) return res.status(409).json({ error: 'This team still has events. Move or delete them first.' });
    await q('DELETE FROM producer_teams WHERE key=?', [key]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// The producer groups an employee is on, with the role and the events.
app.get('/api/employees/:id/producer-teams', requireAuth, requireAdminOrManager, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Bad employee id' });
    const { rows } = await q(
      `SELECT t.key, t.name, x.role FROM (
         ${PRODUCER_TEAM_ROLES.map(r => `SELECT key, '${r}' AS role FROM producer_teams WHERE ${r}_id = ?`).join(' UNION ALL ')}
       ) x JOIN producer_teams t ON t.key = x.key ORDER BY t.name`,
      PRODUCER_TEAM_ROLES.map(() => id)
    );
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── ACCOUNTS (the CRM's sponsor book, read only) ────────────────────────────
// The Accounts page shows what the CRM's finance sheets hold for every year,
// next to this tracker's own deals. Same access as Deals.
const crmAccounts = createCrmAccounts();
app.get('/api/accounts/crm', requireAuth, requirePage('deals'), async (req, res) => {
  const r = await crmAccounts.accounts({ fresh: req.query.fresh === '1' });
  if (!r.ok) return res.status(r.status || 502).json({ error: r.error, connected: false });
  res.json({ ...r.body, connected: true });
});
// Sponsors joined by hand on the Accounts page: "this card is the same sponsor as that one"
const ACCOUNT_KEY = /^[a-z0-9]{1,160}$/;
app.get('/api/accounts/links', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const { rows } = await q('SELECT from_key, to_key FROM account_links ORDER BY created_at');
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/accounts/links', requireAuth, requirePage('deals'), async (req, res) => {
  const from = String((req.body || {}).from_key || ''), to = String((req.body || {}).to_key || '');
  if (!ACCOUNT_KEY.test(from) || !ACCOUNT_KEY.test(to) || from === to) return res.status(400).json({ error: 'Choose two different sponsors' });
  try {
    await q(`INSERT INTO account_links (from_key, to_key, created_by) VALUES (?, ?, ?)
      ON CONFLICT (from_key) DO UPDATE SET to_key = EXCLUDED.to_key, created_by = EXCLUDED.created_by, created_at = NOW()`,
      [from, to, String(req.user?.username || req.user?.name || '')]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/accounts/links/:from', requireAuth, requirePage('deals'), async (req, res) => {
  const from = String(req.params.from || '');
  if (!ACCOUNT_KEY.test(from)) return res.status(400).json({ error: 'No such link' });
  try {
    await q('DELETE FROM account_links WHERE from_key = ?', [from]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/accounts/crm/:id', requireAuth, requirePage('deals'), async (req, res) => {
  const r = await crmAccounts.lines(req.params.id);
  if (!r.ok) return res.status(r.status || 502).json({ error: r.error });
  res.json(r.body);
});

// ─── DEALS ────────────────────────────────────────────────────────────────────
app.get('/api/deals', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const { rows: deals } = await q(`
      SELECT ${await slimCols('deals', 'd')}, se.name AS sales_name,
        COALESCE(json_agg(json_build_object('event_id',de.event_id,'event_name',pe.name,'allocated_amount',de.allocated_amount,'package_label',de.package_label,'package_details',de.package_details))
          FILTER (WHERE de.event_id IS NOT NULL), '[]') AS events
      FROM deals d
      LEFT JOIN employees se ON se.id = d.sales_employee_id
      LEFT JOIN deal_events de ON de.deal_id = d.id
      LEFT JOIN portfolio_events pe ON pe.id = de.event_id
      GROUP BY d.id, se.name ORDER BY d.created_at DESC`);
    // No files in the list: they are streamed on demand via /api/deals/:id/invoice/:n
    res.json(deals);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// GET /api/deals/revenue-by-event — per-event revenue & payment breakdown
app.get('/api/deals/revenue-by-event', requireAuth, requirePage('deals', 'portfolio'), async (req, res) => {
  try {
    const { rows } = await q(`
      SELECT
        pe.id AS event_id,
        pe.name AS event_name,
        pe.event_date,
        COUNT(DISTINCT d.id) AS deal_count,
        COALESCE(SUM(COALESCE(d.amount, 0) * ${DEAL_SHARE}), 0) AS total_amount,
        COALESCE(SUM(COALESCE(d.paid_inc_vat, 0) * ${DEAL_SHARE}), 0) AS total_paid,
        COALESCE(SUM(CASE WHEN COALESCE(d.paid_inc_vat,0) > 0 THEN COALESCE(d.tax_vat,0) * ${DEAL_SHARE} ELSE 0 END), 0) AS total_vat_collected,
        COUNT(DISTINCT CASE WHEN COALESCE(d.paid_inc_vat,0) > 0 THEN d.id END) AS paid_count,
        json_agg(
          json_build_object(
            'id', d.id,
            'company', COALESCE(NULLIF(d.company,''), d.title, ''),
            'amount', ROUND(COALESCE(d.amount, 0) * ${DEAL_SHARE}, 2),
            'paid_inc_vat', ROUND(COALESCE(d.paid_inc_vat, 0) * ${DEAL_SHARE}, 2),
            'currency', COALESCE(d.currency, 'GBP')
          ) ORDER BY d.company
        ) FILTER (WHERE d.id IS NOT NULL) AS clients
      FROM portfolio_events pe
      LEFT JOIN deal_events de ON de.event_id = pe.id
      LEFT JOIN deals d ON d.id = de.deal_id
      GROUP BY pe.id, pe.name, pe.event_date
      ORDER BY pe.event_date DESC NULLS LAST, pe.created_at DESC
    `);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── EMPLOYEE PORTFOLIO EVENTS ───────────────────────────────────────────────

// Employee: get own portfolio events
app.get('/api/employee/portfolio', requireAuth, async (req, res) => {
  try {
    const empId = req.user.employee_id;
    if (!empId) return res.status(403).json({ error: 'Employee only' });
    const { rows } = await q(
      'SELECT * FROM employee_portfolio_events WHERE employee_id = ? ORDER BY event_date DESC NULLS LAST, created_at DESC',
      [empId]
    );
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// GET /api/deals/last-invoice — return last invoice number used (must be before /:id routes)
// The last invoice number used and the next one: the panel's banner and the CRM's invoice window both offer it.
async function lastInvoice() {
  const { rows } = await q(`SELECT id, invoice_number FROM deals WHERE invoice_number IS NOT NULL AND invoice_number != '' ORDER BY created_at DESC LIMIT 20`);
  let maxNum = 0; let lastRow = null;
  for (const r of rows) {
    const m = r.invoice_number.match(/(\d+)$/);
    if (m && parseInt(m[1]) > maxNum) { maxNum = parseInt(m[1]); lastRow = r; }
  }
  return lastRow ? { id: lastRow.id, invoice_number: lastRow.invoice_number, next_number: maxNum + 1 } : { id: null, invoice_number: null, next_number: null };
}
app.get('/api/deals/last-invoice', requireAuth, requirePage('deals'), async (req, res) => {
  try { res.json(await lastInvoice()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// Each linked event's package details as they stand, read before a deal's
// allocations are replaced.
async function dealPackageDetails(dealId) {
  const { rows } = await q("SELECT event_id, package_details FROM deal_events WHERE deal_id=? AND package_details <> ''", [dealId]);
  return Object.fromEntries(rows.map(r => [r.event_id, r.package_details]));
}

// Inserts deal_events rows for a deal, either an even split across event_ids
// or a custom per-event allocation (event_packages: [{event_id, amount, package_label, package_details}]).
// `previous` ({event_id: details}) keeps each event's package details when the
// caller (staff portal, sales CRM) doesn't send them, so re-saving never wipes them.
const cleanPackageDetails = v => String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, 4000);
async function insertDealEvents(dealId, amount, event_ids, event_packages, previous = {}) {
  const detailsFor = (p, eid) => (p && typeof p.package_details === 'string') ? cleanPackageDetails(p.package_details) : (previous[eid] || '');
  if (Array.isArray(event_packages) && event_packages.length > 0) {
    for (const p of event_packages) {
      if (!p.event_id) continue;
      await q('INSERT INTO deal_events (deal_id, event_id, allocated_amount, package_label, package_details) VALUES (?,?,?,?,?)',
        [dealId, p.event_id, parseFloat(p.amount) || 0, p.package_label || '', detailsFor(p, p.event_id)]);
    }
  } else if (Array.isArray(event_ids) && event_ids.length > 0) {
    const perEvent = parseFloat((parseFloat(amount) / event_ids.length).toFixed(2));
    for (const eid of event_ids) {
      await q('INSERT INTO deal_events (deal_id, event_id, allocated_amount, package_details) VALUES (?,?,?,?)',
        [dealId, eid, perEvent, detailsFor(null, eid)]);
    }
  }
}

/**
 * The programme year a set of events belongs to, when they agree.
 *
 * Each event's year is its programme_year, else the year of its date. If
 * every dated event says the same year, that is the answer; if they disagree
 * or none has a year, null -- the caller falls back to what it was told.
 */
async function programmeYearForEvents(eventIds) {
  const ids = (Array.isArray(eventIds) ? eventIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) return null;
  const { rows } = await q(
    `SELECT DISTINCT COALESCE(programme_year, EXTRACT(YEAR FROM event_date)::int) AS y
       FROM portfolio_events WHERE id IN (${ids.map(() => '?').join(',')})`,
    ids
  );
  const years = rows.map((r) => (r.y == null ? null : Number(r.y))).filter((y) => y != null);
  const distinct = [...new Set(years)];
  return distinct.length === 1 ? distinct[0] : null;
}

// A deal's date field: "YYYY-MM-DD", or null for none. Anything else is refused.
function dealDate(v) {
  if (v === null || v === undefined || v === '') return null;
  const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return undefined;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? m[0] : undefined;
}

// "Alice Brown" -> "AB": the initials the Deals table shows for who sold a deal
function nameInitials(name) {
  return String(name || '').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 3).toUpperCase();
}

// Initials the sales sheets use that are not a person's own (someone who
// signed deals as "RT" though their name gives other initials), each set by
// hand once on the Accounts page: { "RT": employee id }. Kept in app_settings.
const SELLER_ALIASES_KEY = 'seller_aliases';
const sellerKey = (v) => String(v || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 30);
async function loadSellerAliases() {
  try {
    const { rows } = await q(`SELECT value FROM app_settings WHERE key = ?`, [SELLER_ALIASES_KEY]);
    const saved = rows.length ? JSON.parse(rows[0].value || '{}') : {};
    const out = {};
    if (saved && typeof saved === 'object') for (const [k, v] of Object.entries(saved)) {
      const key = sellerKey(k), id = Number(v);
      if (key && Number.isInteger(id) && id > 0) out[key] = id;
    }
    return out;
  } catch { return {}; }
}

// Who a deal's typed initials clearly point to: the person they were set to
// stand for by hand, else the one person on the staff list with those
// initials (or that first name, when a name was typed in instead, like
// "ALEX"), or, when several match, the one in sales.
// Anything less clear-cut is left for someone to choose.
function sellerFromInitials(initials, staff, aliases) {
  const key = sellerKey(initials);
  if (!key) return null;
  if (aliases && aliases[key]) {
    const set = staff.find(e => Number(e.id) === aliases[key]);
    if (set) return set;
  }
  const firstName = e => String(e.name || '').trim().split(/\s+/)[0].toUpperCase().replace(/[^A-Z]/g, '');
  const all = staff.filter(e => nameInitials(e.name) === key || (key.length > 3 && firstName(e) === key));
  if (all.length === 1) return all[0];
  const sales = all.filter(e => /sales/i.test(e.department || ''));
  return sales.length === 1 ? sales[0] : null;
}

// Deals with only initials typed in (older ones, or from a spreadsheet) are
// linked to the person those initials clearly belong to. Returns what changed.
async function linkDealsByInitials() {
  const { rows: deals } = await q(
    `SELECT id, initials FROM deals WHERE sales_employee_id IS NULL AND TRIM(COALESCE(initials, '')) <> ''`);
  if (!deals.length) return [];
  const { rows: staff } = await q('SELECT id, name, department FROM employees');
  const aliases = await loadSellerAliases();
  const byPerson = new Map();
  for (const d of deals) {
    const emp = sellerFromInitials(d.initials, staff, aliases);
    if (!emp) continue;
    if (!byPerson.has(emp.id)) byPerson.set(emp.id, { emp, ids: [] });
    byPerson.get(emp.id).ids.push(d.id);
  }
  const linked = [];
  for (const { emp, ids } of byPerson.values()) {
    const ini = nameInitials(emp.name);
    // Still unlinked: someone may have chosen a person in the meantime
    const { rows } = await q(
      `UPDATE deals SET sales_employee_id=?, initials=? WHERE sales_employee_id IS NULL AND id IN (${ids.map(() => '?').join(',')}) RETURNING id`,
      [emp.id, ini, ...ids]);
    rows.forEach(r => linked.push({ id: r.id, sales_employee_id: emp.id, sales_name: emp.name, initials: ini }));
  }
  return linked;
}

// Links a deal to the employee who sold it (null clears it). Unknown ids are ignored.
async function setDealSalesPerson(dealId, empId) {
  const id = parseInt(empId, 10);
  if (!Number.isInteger(id)) { await q('UPDATE deals SET sales_employee_id=NULL WHERE id=?', [dealId]); return; }
  await q('UPDATE deals SET sales_employee_id=(SELECT id FROM employees WHERE id=?) WHERE id=?', [id, dealId]);
}

// A deal's own page saves the deal and its invoice together: who the invoice is
// for and how it is paid go through the same checks as the invoice details.
const DEAL_INVOICE_FIELDS = ['contact_name', 'contact_email', 'contact_address', 'invoice_company', 'invoice_notes', 'payment_plan'];
const dealInvoicePart = b => Object.fromEntries(DEAL_INVOICE_FIELDS.filter(k => k in b).map(k => [k, b[k]]));
const dealPlanError = b => ('payment_plan' in b ? paymentPlan.cleanPlan(b.payment_plan).error || '' : '');

app.post('/api/deals', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const planError = dealPlanError(req.body || {});
    if (planError) return res.status(400).json({ error: planError });
    const { title, company, contact_name, amount, currency, stage, event_ids, event_packages, notes,
            invoice1_name, invoice1_data, invoice2_name, invoice2_data,
            paid_inc_vat, tax_vat, invoice_date, paid_date, bank, invoice_number,
            invoice_agreement_sent, signature_received, initials, deal_month } = req.body;
    // Explicit year wins; otherwise the events decide. Only when neither says
    // anything does the deal go without one (and the UI then files it by its
    // signed month, as before).
    const pkgIds = Array.isArray(event_packages) ? event_packages.map((p) => p && p.event_id) : [];
    const fiscal_year = req.body.fiscal_year
      ? parseInt(req.body.fiscal_year, 10)
      : await programmeYearForEvents([...(Array.isArray(event_ids) ? event_ids : []), ...pkgIds]);
    const { rows } = await q(
      `INSERT INTO deals (title, company, contact_name, amount, currency, stage, notes,
        invoice1_name, invoice1_data, invoice2_name, invoice2_data, created_by,
        paid_inc_vat, tax_vat, invoice_date, paid_date, bank, invoice_number,
        invoice_agreement_sent, signature_received, initials, deal_month, fiscal_year)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING ${await slimCols('deals')}`,
      [title, company||'', contact_name||'', parseFloat(amount)||0, currency||'GBP',
       stage||'Prospect', notes||'', invoice1_name||null, invoice1_data||null,
       invoice2_name||null, invoice2_data||null, req.admin.id,
       paid_inc_vat != null ? parseFloat(paid_inc_vat) : null,
       tax_vat != null ? parseFloat(tax_vat) : null,
       invoice_date||null, paid_date||null, bank||'', invoice_number||'',
       invoice_agreement_sent ? true : false, signature_received ? true : false, initials||'',
       deal_month||'', Number.isInteger(fiscal_year) ? fiscal_year : null]
    );
    const deal = rows[0];
    await insertDealEvents(deal.id, amount, event_ids, event_packages);
    if ('sales_employee_id' in req.body) await setDealSalesPerson(deal.id, req.body.sales_employee_id);
    if (dealDate(req.body.payment_due)) {
      await q('UPDATE deals SET payment_due=? WHERE id=?', [dealDate(req.body.payment_due), deal.id]);
      deal.payment_due = dealDate(req.body.payment_due);
    }
    const part = dealInvoicePart(req.body);
    if (Object.keys(part).length) await saveInvoiceDetails(deal.id, part);
    res.json(deal);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.put('/api/deals/:id', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const planError = dealPlanError(req.body || {});
    if (planError) return res.status(400).json({ error: planError });
    const { title, company, contact_name, amount, currency, stage, event_ids, event_packages, notes,
            invoice1_name, invoice1_data, invoice2_name, invoice2_data,
            paid_inc_vat, tax_vat, invoice_date, paid_date, bank, invoice_number,
            invoice_agreement_sent, signature_received, initials, deal_month } = req.body;
    const pkgIdsU = Array.isArray(event_packages) ? event_packages.map((p) => p && p.event_id) : [];
    const fiscal_year = req.body.fiscal_year
      ? parseInt(req.body.fiscal_year, 10)
      : await programmeYearForEvents([...(Array.isArray(event_ids) ? event_ids : []), ...pkgIdsU]);
    const { rows } = await q(
      `UPDATE deals SET title=?, company=?, contact_name=CASE WHEN ? THEN ? ELSE contact_name END, amount=?, currency=?, stage=?, notes=?,
        invoice1_name=COALESCE(?,invoice1_name), invoice1_data=COALESCE(?,invoice1_data),
        invoice2_name=COALESCE(?,invoice2_name), invoice2_data=COALESCE(?,invoice2_data),
        paid_inc_vat=CASE WHEN ? THEN ?::numeric ELSE paid_inc_vat END, tax_vat=?, invoice_date=?,
        paid_date=CASE WHEN ? THEN ?::date ELSE paid_date END, bank=?, invoice_number=?,
        invoice_agreement_sent=?, signature_received=?, initials=?, deal_month=?,
        fiscal_year=COALESCE(?,fiscal_year),
        payment_due=CASE WHEN ? THEN ?::date ELSE payment_due END
       WHERE id=? RETURNING ${await slimCols('deals')}`,
      [title, company||'', 'contact_name' in req.body, String(contact_name || '').trim().slice(0, 120), parseFloat(amount)||0, currency||'GBP',
       stage||'Prospect', notes||'',
       invoice1_name||null, invoice1_data||null, invoice2_name||null, invoice2_data||null,
       // Paid so far is recorded in the table; the deal's page leaves it as it is
       'paid_inc_vat' in req.body, paid_inc_vat != null ? parseFloat(paid_inc_vat) : null,
       tax_vat != null ? parseFloat(tax_vat) : null,
       invoice_date||null, 'paid_date' in req.body, paid_date||null, bank||'', invoice_number||'',
       invoice_agreement_sent ? true : false, signature_received ? true : false, initials||'',
       deal_month||'', Number.isInteger(fiscal_year) ? fiscal_year : null,
       'payment_due' in req.body, dealDate(req.body.payment_due) || null, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    if (Array.isArray(event_ids) || Array.isArray(event_packages)) {
      const previous = await dealPackageDetails(req.params.id);
      await q('DELETE FROM deal_events WHERE deal_id=?', [req.params.id]);
      await insertDealEvents(req.params.id, amount, event_ids, event_packages, previous);
    }
    if ('sales_employee_id' in req.body) await setDealSalesPerson(req.params.id, req.body.sales_employee_id);
    const part = dealInvoicePart(req.body);
    if (Object.keys(part).length) await saveInvoiceDetails(req.params.id, part);
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// A deal sold by the marketing team rather than one person carries these initials
const DEAL_MARKETING = 'MARKETING';
// Who sold a deal, chosen in the Deals table: the person and their initials
// change together. No one (null or '') clears both; "marketing" marks the team.
app.patch('/api/deals/:id/sold-by', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const raw = req.body ? req.body.employee_id : null;
    // The marketing team as a whole: no one person, marked MARKETING
    if (String(raw).toLowerCase() === 'marketing') {
      const { rows } = await q('UPDATE deals SET sales_employee_id=NULL, initials=? WHERE id=? RETURNING id', [DEAL_MARKETING, req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'Not found' });
      return res.json({ sales_employee_id: null, sales_name: null, initials: DEAL_MARKETING });
    }
    let emp = null;
    if (raw !== null && raw !== undefined && raw !== '') {
      const empId = parseInt(raw, 10);
      if (!Number.isInteger(empId)) return res.status(400).json({ error: 'Choose someone from the staff list' });
      const { rows } = await q('SELECT id, name FROM employees WHERE id=?', [empId]);
      if (!rows.length) return res.status(400).json({ error: 'That person is not on the staff list' });
      emp = rows[0];
    }
    const { rows } = await q('UPDATE deals SET sales_employee_id=?, initials=? WHERE id=? RETURNING id',
      [emp ? emp.id : null, emp ? nameInitials(emp.name) : '', req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ sales_employee_id: emp ? emp.id : null, sales_name: emp ? emp.name : null, initials: emp ? nameInitials(emp.name) : '' });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// The sales team, for the Deals page's rep filter and the Sold by picker:
// everyone still here in a sales department, or named as the sales person on
// a producer team. Names only.
app.get('/api/deals/sales-team', requireAuth, requirePage('deals'), async (_req, res) => {
  try {
    const { rows } = await q(`
      SELECT e.id, e.name FROM employees e
       WHERE e.active = 1 AND (e.department ILIKE '%sales%' OR EXISTS (SELECT 1 FROM producer_teams t WHERE t.sales_id = e.id))
       ORDER BY e.name`);
    res.json(rows.map(r => ({ id: r.id, name: r.name })));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// The marketing team, named in brackets beside the Marketing choice for who
// sold a deal: everyone still here in a marketing department (a joint sales
// and marketing department counts as sales). Names only.
app.get('/api/deals/marketing-team', requireAuth, requirePage('deals'), async (_req, res) => {
  try {
    const { rows } = await q(`
      SELECT e.id, e.name FROM employees e
       WHERE e.active = 1 AND e.department ILIKE '%marketing%' AND e.department NOT ILIKE '%sales%'
       ORDER BY e.name`);
    res.json(rows.map(r => ({ id: r.id, name: r.name })));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/deals/link-sellers', requireAuth, requirePage('deals'), async (_req, res) => {
  try { res.json({ linked: await linkDealsByInitials() }); } catch (e) { res.status(500).json({ error: e.message }); }
});
// Initials set by hand to stand for someone on the staff list (see sellerFromInitials)
app.get('/api/sellers/aliases', requireAuth, requirePage('deals'), async (_req, res) => {
  try { res.json({ aliases: await loadSellerAliases() }); } catch (e) { res.status(500).json({ error: e.message }); }
});
// Saves the initials given, { aliases: { "RT": 12, "HS": null } }: a person's id
// sets who they stand for, null forgets it; any initials not sent stay as they
// were. Deals typed with those initials are then linked to that person.
app.post('/api/sellers/aliases', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const sent = req.body && req.body.aliases;
    if (!sent || typeof sent !== 'object' || Array.isArray(sent)) return res.status(400).json({ error: 'Nothing to save' });
    const entries = Object.entries(sent).slice(0, 100);
    const ids = [...new Set(entries.map(([, v]) => Number(v)).filter(v => Number.isInteger(v) && v > 0))];
    const known = new Set();
    if (ids.length) {
      const { rows } = await q(`SELECT id FROM employees WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
      rows.forEach(r => known.add(Number(r.id)));
    }
    const aliases = await loadSellerAliases();
    for (const [k, v] of entries) {
      const key = sellerKey(k);
      if (!key) continue;
      if (v === null || v === '' || v === undefined) { delete aliases[key]; continue; }
      const id = Number(v);
      if (!known.has(id)) return res.status(400).json({ error: `Choose someone from the staff list for ${key}` });
      aliases[key] = id;
    }
    await q(`INSERT INTO app_settings (key, value) VALUES (?, ?)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [SELLER_ALIASES_KEY, JSON.stringify(aliases)]);
    const linked = await linkDealsByInitials();
    res.json({ aliases, linked });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// The currencies an invoice can be made in, with the sign printed before each amount.
const INVOICE_CURRENCIES = { GBP: '£', USD: '$', EUR: '€', CHF: 'CHF ' };
// Every sign a document can print: those, and the other currencies a deal can be in
const DOCUMENT_SIGNS = { ...INVOICE_CURRENCIES, AED: 'AED ', PHP: '₱' };
// From the deal's page: the invoice number and date, the
// amount and VAT, the payment due date or split payment, and the events with
// their packages go back on the deal. Only what is sent changes.
// What the deal's page saves with it: who it is for, the number, the
// dates, the amount and VAT, the events and packages. The ops panel's own
// window and the sales CRM (through the bridge) both save through this.
async function saveInvoiceDetails(id, b) {
    const { rows: [deal] } = await q('SELECT id, amount, company, title FROM deals WHERE id=?', [id]);
    if (!deal) return { status: 404, json: { error: 'Not found' } };
    const sets = [], params = [];
    if ('invoice_number' in b) { sets.push('invoice_number=?'); params.push(String(b.invoice_number || '').trim().slice(0, 60)); }
    // Who the invoice is for, so the window shows it again next time
    for (const [k, max] of [['contact_name', 120], ['contact_email', 200], ['contact_address', 600], ['invoice_notes', 2000]]) {
      if (k in b) { sets.push(`${k}=?`); params.push(String(b[k] == null ? '' : b[k]).trim().slice(0, max)); }
    }
    // The company name on the invoice, kept only when it differs from the deal's
    // own, so a later change to the deal's company still shows through
    if ('invoice_company' in b) {
      const name = String(b.invoice_company == null ? '' : b.invoice_company).trim().slice(0, 200);
      const own = String(deal.company || deal.title || '').trim();
      sets.push('invoice_company=?'); params.push(name.toLowerCase() === own.toLowerCase() ? '' : name);
    }
    for (const [k, label] of [['invoice_date', 'invoice date'], ['payment_due', 'payment due date']]) {
      if (!(k in b)) continue;
      const d = dealDate(b[k]);
      if (d === undefined) return { status: 400, json: { error: `The ${label} is not a date` } };
      sets.push(`${k}=?`); params.push(d);
    }
    // Split payment: the months and amounts, or none (null or an empty list)
    if ('payment_plan' in b) {
      const { plan, error } = paymentPlan.cleanPlan(b.payment_plan);
      if (error) return { status: 400, json: { error } };
      sets.push('payment_plan=?::jsonb'); params.push(plan.length ? JSON.stringify(plan) : null);
    }
    let amount = parseFloat(deal.amount) || 0;
    if ('amount' in b) {
      amount = parseFloat(b.amount);
      if (!(amount >= 0)) return { status: 400, json: { error: 'Enter the amount' } };
      sets.push('amount=?'); params.push(amount);
    }
    // The currency the deal is invoiced in: pounds unless the client is billed in another.
    if ('currency' in b) {
      const cur = String(b.currency || '').trim().toUpperCase();
      if (!INVOICE_CURRENCIES[cur]) return { status: 400, json: { error: 'Choose GBP, USD, EUR or CHF' } };
      sets.push('currency=?'); params.push(cur);
    }
    if ('tax_vat' in b) {
      const vat = b.tax_vat === null || b.tax_vat === '' ? null : parseFloat(b.tax_vat);
      if (vat !== null && !(vat >= 0)) return { status: 400, json: { error: 'Enter the VAT as a number' } };
      sets.push('tax_vat=?'); params.push(vat);
    }
    if (sets.length) await q(`UPDATE deals SET ${sets.join(', ')} WHERE id=?`, [...params, deal.id]);
    if (Array.isArray(b.event_packages)) {
      const pkgs = b.event_packages.filter(p => p && Number.isInteger(Number(p.event_id)) && Number(p.event_id) > 0).slice(0, 50);
      const previous = await dealPackageDetails(deal.id);
      await q('DELETE FROM deal_events WHERE deal_id=?', [deal.id]);
      await insertDealEvents(deal.id, amount, [], pkgs, previous);
      // The year tab follows the events, as when the deal's page is saved
      const fy = await programmeYearForEvents(pkgs.map(p => p.event_id));
      if (Number.isInteger(fy)) await q('UPDATE deals SET fiscal_year=? WHERE id=?', [fy, deal.id]);
    }
  return { status: 200, json: { ok: true } };
}
app.patch('/api/deals/:id/invoice-details', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const out = await saveInvoiceDetails(req.params.id, req.body || {});
    res.status(out.status).json(out.json);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.patch('/api/deals/:id/stage', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const { stage } = req.body;
    const { rows } = await q(`UPDATE deals SET stage=? WHERE id=? RETURNING ${await slimCols('deals')}`, [stage, req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/deals/bulk', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: 'ids required' });
    const safe = ids.map(Number).filter(n => Number.isInteger(n) && n > 0);
    if (!safe.length) return res.status(400).json({ error: 'No valid ids' });
    await q(`DELETE FROM deals WHERE id IN (${safe.join(',')})`, []);
    res.json({ ok: true, deleted: safe.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// Deals whose allocated events all belong to one year, filed under another.
// GET lists them; POST refiles them. Deals with events in two years, or with
// no dated events, are never touched: there is no single right answer for
// those and a person decides.
async function dealsFiledAgainstTheirEvents() {
  const { rows } = await q(`
    SELECT d.id, d.company, d.title, d.deal_month, d.fiscal_year,
           MIN(COALESCE(pe.programme_year, EXTRACT(YEAR FROM pe.event_date)::int)) AS y_min,
           MAX(COALESCE(pe.programme_year, EXTRACT(YEAR FROM pe.event_date)::int)) AS y_max,
           COUNT(pe.id) AS n_events
      FROM deals d
      JOIN deal_events de ON de.deal_id = d.id
      JOIN portfolio_events pe ON pe.id = de.event_id
     GROUP BY d.id
    HAVING MIN(COALESCE(pe.programme_year, EXTRACT(YEAR FROM pe.event_date)::int)) IS NOT NULL
       AND MIN(COALESCE(pe.programme_year, EXTRACT(YEAR FROM pe.event_date)::int))
         = MAX(COALESCE(pe.programme_year, EXTRACT(YEAR FROM pe.event_date)::int))
       AND (d.fiscal_year IS NULL OR d.fiscal_year <> MIN(COALESCE(pe.programme_year, EXTRACT(YEAR FROM pe.event_date)::int)))
     ORDER BY d.id`);
  return rows.map((r) => ({
    id: r.id, company: r.company || r.title || '', deal_month: r.deal_month || '',
    fiscal_year: r.fiscal_year == null ? null : Number(r.fiscal_year),
    events_year: Number(r.y_min), n_events: Number(r.n_events),
  }));
}
app.get('/api/deals/refile-by-events', requireAuth, requirePage('deals'), async (_req, res) => {
  try { res.json({ deals: await dealsFiledAgainstTheirEvents() }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/deals/refile-by-events', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const pending = await dealsFiledAgainstTheirEvents();
    const only = Array.isArray(req.body && req.body.ids) ? new Set(req.body.ids.map(Number)) : null;
    const todo = only ? pending.filter((d) => only.has(d.id)) : pending;
    for (const d of todo) await q('UPDATE deals SET fiscal_year=? WHERE id=?', [d.events_year, d.id]);
    res.json({ ok: true, refiled: todo.map((d) => ({ id: d.id, company: d.company, from: d.fiscal_year, to: d.events_year })) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.patch('/api/deals/bulk-year', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const { ids, fiscal_year } = req.body;
    if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: 'ids required' });
    const yr = fiscal_year ? parseInt(fiscal_year) : null;
    const safe = ids.map(Number).filter(n => Number.isInteger(n) && n > 0);
    if (!safe.length) return res.status(400).json({ error: 'No valid ids' });
    await q(`UPDATE deals SET fiscal_year=? WHERE id IN (${safe.join(',')})`, [yr]);
    res.json({ ok: true, updated: safe.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/deals/:id', requireAuth, requirePage('deals'), async (req, res) => {
  try { await q('DELETE FROM deals WHERE id=?', [req.params.id]); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/deals/:id/invoice/:n', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const n = req.params.n === '2' ? 2 : 1;
    const { rows } = await q(`SELECT invoice${n}_name AS name, invoice${n}_data AS data FROM deals WHERE id=?`, [req.params.id]);
    const r = rows[0];
    if (!r || !r.data) return res.status(404).json({ error: 'No invoice' });
    const ext = (r.name||'').split('.').pop().toLowerCase();
    const mimes = { pdf:'application/pdf', docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc:'application/msword', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg' };
    res.setHeader('Content-Type', mimes[ext] || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${fileNameOnce(r.name).replace(/["\\\r\n]/g, '')}"`);
    res.send(Buffer.from(r.data, 'base64'));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/deals/:id/invoice/:n — upload invoice file (base64)
app.post('/api/deals/:id/invoice/:n', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const n = req.params.n === '2' ? 2 : 1;
    const { invoice_name, invoice_data } = req.body;
    if (!invoice_name || !invoice_data) return res.status(400).json({ error: 'invoice_name and invoice_data required' });
    const { rows } = await q(
      `UPDATE deals SET invoice${n}_name=?, invoice${n}_data=? WHERE id=? RETURNING id`,
      [invoice_name, invoice_data, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// DELETE /api/deals/:id/invoice/:n — remove invoice file
app.delete('/api/deals/:id/invoice/:n', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const n = req.params.n === '2' ? 2 : 1;
    await q(`UPDATE deals SET invoice${n}_name=NULL, invoice${n}_data=NULL WHERE id=?`, [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PATCH /api/deals/:id/row-status — set row color status
app.patch('/api/deals/:id/row-status', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const { row_status } = req.body;
    const valid = ['none','paid','flagged','issue','urgent'];
    if (!valid.includes(row_status)) return res.status(400).json({ error: 'Invalid status' });
    const { rows } = await q('UPDATE deals SET row_status=? WHERE id=? RETURNING id,row_status', [row_status, req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PATCH /api/deals/:id/field — inline cell edit (single field update)
app.patch('/api/deals/:id/field', requireAuth, requirePage('deals'), async (req, res) => {
  const ALLOWED = ['title','company','initials','stage','amount','currency','paid_inc_vat',
    'tax_vat','invoice_number','invoice_date','paid_date','bank','deal_month','fiscal_year',
    'invoice_agreement_sent','signature_received','notes','cancelled_reason','is_flagged','payment_due','reminded_on'];
  try {
    let { field, value } = req.body;
    if (!ALLOWED.includes(field)) return res.status(400).json({ error: 'Field not allowed' });
    if (['invoice_date', 'paid_date', 'payment_due', 'reminded_on'].includes(field)) {
      value = dealDate(value);
      if (value === undefined) return res.status(400).json({ error: 'That is not a date' });
    }
    const { rows: before } = field === 'amount' ? await q('SELECT amount FROM deals WHERE id=?', [req.params.id]) : { rows: [] };
    const { rows } = await q(`UPDATE deals SET ${field}=? WHERE id=? RETURNING id`, [value, req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    // A new amount keeps the split between its events: each event's part scales with it
    if (field === 'amount') {
      const was = parseFloat(before[0] && before[0].amount) || 0, now = parseFloat(value) || 0;
      if (was > 0) await q('UPDATE deal_events SET allocated_amount = ROUND(allocated_amount * ? / ?, 2) WHERE deal_id = ?', [now, was, req.params.id]);
      else await q(`UPDATE deal_events SET allocated_amount = ROUND(?::numeric / (SELECT COUNT(*) FROM deal_events x WHERE x.deal_id = ?), 2) WHERE deal_id = ?`, [now, req.params.id, req.params.id]);
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PATCH /api/deals/:id/cancel — mark deal as cancelled with optional reason
app.patch('/api/deals/:id/cancel', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const { reason = '' } = req.body;
    const { rows } = await q(
      `UPDATE deals SET stage_cancelled=true, cancelled_reason=?, stage='Cancelled' WHERE id=? RETURNING id`,
      [reason, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// PATCH /api/deals/:id/uncancel — restore a cancelled deal
app.patch('/api/deals/:id/uncancel', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const { rows } = await q(
      `UPDATE deals SET stage_cancelled=false, cancelled_reason='', stage='Prospect' WHERE id=? RETURNING id`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── DEALS SPREADSHEET ────────────────────────────────────────────────────────
// The office keeps its deals in a spreadsheet as well. A newer copy of it is set
// beside the Deals list (deal-sheet.js) and nothing is written until a person
// has seen what would change and said yes, row by row.
const dealSheet = require('./deal-sheet');
const SHEET_DEAL_COLS = `id, title, company, amount, currency, tax_vat, paid_inc_vat, paid_date, bank, invoice_number,
  invoice_date, notes, invoice_agreement_sent, signature_received, initials, sales_employee_id, deal_month, fiscal_year, stage_cancelled`;
const sheetYear = (v) => { const y = parseInt(v, 10); return y >= 2000 && y <= 2100 ? y : null; };
const SHEET_MAX_ROWS = 2000;

// Who sold each deal, from the sheet's Rep column: a name or initials that
// clearly belong to one person on the staff list. Where that is someone other
// than the deal's seller here, it is one more change to the deal, shown and
// saved like the others (the deal is linked to them, with their initials).
function addSellerChanges(items, deals, staff) {
  const byId = new Map(deals.map((d) => [d.id, d]));
  const nameOf = new Map(staff.map((e) => [e.id, e.name]));
  const fix = (row, d, changes) => {
    const emp = d && row.initials ? sellerFromInitials(row.initials, staff, staff.aliases) : null;
    if (!emp || Number(d.sales_employee_id) === emp.id) return changes;
    const was = d.sales_employee_id ? nameOf.get(Number(d.sales_employee_id)) || '' : String(d.initials || '').trim();
    return [...changes.filter((c) => c.field !== 'initials'),
      { field: 'seller', label: 'Sold by', from: was, to: emp.name, to_id: emp.id, to_initials: nameInitials(emp.name) }];
  };
  for (const it of items) {
    if (it.deal) {
      it.changes = fix(it.row, byId.get(it.deal.id), it.changes || []);
      if (it.status === 'same' && it.changes.length) it.status = 'update';
    }
    if (Array.isArray(it.candidates)) for (const c of it.candidates) c.changes = fix(it.row, byId.get(c.id), c.changes || []);
  }
  return items;
}
// (carrying the initials set by hand to stand for someone, for sellerFromInitials)
const sheetStaff = async () => Object.assign((await q('SELECT id, name, department FROM employees')).rows, { aliases: await loadSellerAliases() });

// The events a sheet's Events column can be matched to (deal-sheet.js eventHint)
async function sheetEvents() {
  const { rows } = await q('SELECT id, name, location, event_date, programme_year, programme_key FROM portfolio_events');
  return rows.map((ev) => ({ ...ev, series: eventSeries(ev) }));
}

app.post('/api/deals/sheet/preview', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, SHEET_MAX_ROWS) : [];
    const { rows: deals } = await q(`SELECT ${SHEET_DEAL_COLS} FROM deals`);
    const withEvents = rows.some((r) => r && String(r.events_text || '').trim());
    const items = addSellerChanges(dealSheet.planSheet(rows, deals, sheetYear(req.body.year), withEvents ? await sheetEvents() : undefined),
      deals, await sheetStaff());
    res.json({ items, counts: dealSheet.countPlan(items) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Body: { year, rows, only_new, decisions: [{ line, action: 'new'|'update'|'skip', deal_id, paid_in_full, here, event_ids }] }.
// The plan is worked out again here rather than trusted from the page, so a row
// can only update its own deal or one it was offered, and bringing the same
// sheet in twice never adds a deal twice. With only_new, nothing already here
// is changed whatever the page sends: rows are only ever added.
app.post('/api/deals/sheet/apply', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const year = sheetYear(req.body.year);
    const onlyNew = req.body.only_new === true;
    const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, SHEET_MAX_ROWS) : [];
    const decisions = new Map((Array.isArray(req.body.decisions) ? req.body.decisions : [])
      .filter((x) => x && Number.isInteger(x.line)).map((x) => [x.line, x]));
    const { rows: deals } = await q(`SELECT ${SHEET_DEAL_COLS} FROM deals`);
    const byId = new Map(deals.map((d) => [d.id, d]));
    const staffList = await sheetStaff();
    const items = addSellerChanges(dealSheet.planSheet(rows, deals, year), deals, staffList);
    const out = { added: 0, no_events: 0, updated: 0, unchanged: 0, skipped: 0, already: 0, kept: 0, errors: [] };
    const touched = new Set();
    // Who sold a new deal: a rep's name or initials on the sheet that clearly
    // belong to one person on the staff list link the deal to them, as the
    // Deals page does for initials typed in by hand
    const sellerOf = async (initials) => (String(initials || '').trim() ? sellerFromInitials(initials, staffList, staffList.aliases) : null);

    for (const it of items) {
      const dec = decisions.get(it.line);
      const matched = it.status === 'update' || it.status === 'same';
      if (!dec || dec.action === 'skip') {
        // Left as it is because it is already here, or left out
        if ((dec && dec.here) || (onlyNew && matched)) out.kept += 1; else out.skipped += 1;
        continue;
      }
      const row = it.row;
      try {
        if (dec.action === 'new') {
          // Already here (brought in a moment ago, or added by hand since): never twice
          if (matched) { out.already += 1; continue; }
          const paidInFull = dec.paid_in_full && row.paid_inc_vat > 0;
          const amount = paidInFull ? Math.max(0, Math.round((row.paid_inc_vat - (row.tax_vat || 0)) * 100) / 100) : (row.amount || 0);
          // The events picked for it, if any (picking is optional)
          const want = [...new Set((Array.isArray(dec.event_ids) ? dec.event_ids : [])
            .map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 50);
          let ids = [];
          if (want.length) {
            const { rows: known } = await q(`SELECT id FROM portfolio_events WHERE id IN (${want.map(() => '?').join(',')})`, want);
            const ok = new Set(known.map((k) => Number(k.id)));
            ids = want.filter((id) => ok.has(id));
          }
          // What the sheet's Events column says is kept in the notes while the
          // deal has fewer events than it names, so they can be picked later
          const named = dealSheet.shorthandEvents(row.events_text).length;
          const sheetNote = row.events_text && (!ids.length || ids.length < named) ? `Events on the sheet: ${row.events_text}` : '';
          const notes = [row.notes, sheetNote].filter(Boolean).join(' · ');
          const seller = await sellerOf(row.initials);
          const { rows: made } = await q(
            `INSERT INTO deals (title, company, amount, currency, stage, notes, created_by,
              paid_inc_vat, tax_vat, invoice_date, paid_date, bank, invoice_number,
              invoice_agreement_sent, signature_received, initials, sales_employee_id, deal_month, fiscal_year)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`,
            [row.company, row.company, amount, row.currency || 'GBP', 'Prospect', notes, req.admin.id,
             row.paid_inc_vat, row.tax_vat, row.invoice_date, row.paid_date, row.bank || '', row.invoice_number || '',
             !!row.invoice_agreement_sent, !!row.signature_received,
             seller ? nameInitials(seller.name) : (row.initials || ''), seller ? seller.id : null, row.deal_month || '', year]);
          out.added += 1;
          // The amount is split evenly between its events, as when events are
          // ticked on a new deal
          if (!ids.length) { out.no_events += 1; continue; }
          try { await insertDealEvents(made[0].id, amount, ids, null); }
          catch (e) { out.no_events += 1; out.errors.push({ line: it.line, error: 'Added, but its events could not be saved: ' + e.message }); }
          continue;
        }
        if (dec.action !== 'update') { out.skipped += 1; continue; }
        // Only adding what is missing: a deal that is here is never changed
        if (onlyNew) { out.kept += 1; continue; }
        const id = parseInt(dec.deal_id, 10);
        let changes = null;
        if (it.deal && it.deal.id === id) changes = it.changes;
        else if (it.candidates) { const c = it.candidates.find((x) => x.id === id); if (c) changes = c.changes; }
        if (!changes) { out.errors.push({ line: it.line, error: 'That deal was not offered for this row' }); continue; }
        if (touched.has(id)) { out.errors.push({ line: it.line, error: 'Another row of the sheet was already matched to that deal' }); continue; }
        touched.add(id);
        const d = byId.get(id);
        const set = {};
        for (const c of changes) {
          if (c.field === 'seller') { set.sales_employee_id = c.to_id; set.initials = c.to_initials; } else set[c.field] = c.to;
        }
        if (dec.paid_in_full) {
          const paid = set.paid_inc_vat != null ? set.paid_inc_vat : parseFloat(d.paid_inc_vat) || 0;
          const vat = set.tax_vat != null ? set.tax_vat : parseFloat(d.tax_vat) || 0;
          if (paid > 0) set.amount = Math.max(0, Math.round((paid - vat) * 100) / 100);
          if (set.amount != null && Math.abs(set.amount - (parseFloat(d.amount) || 0)) < 0.005) delete set.amount;
        }
        const fields = Object.keys(set);
        if (!fields.length) { out.unchanged += 1; continue; }
        await q(`UPDATE deals SET ${fields.map((f) => `${f}=?`).join(', ')} WHERE id=?`, [...fields.map((f) => set[f]), id]);
        // A new amount keeps the split between its events, as when it is changed by hand
        if ('amount' in set) {
          const was = parseFloat(d.amount) || 0, now = set.amount;
          if (was > 0) await q('UPDATE deal_events SET allocated_amount = ROUND(allocated_amount * ? / ?, 2) WHERE deal_id = ?', [now, was, id]);
          else await q(`UPDATE deal_events SET allocated_amount = ROUND(?::numeric / (SELECT COUNT(*) FROM deal_events x WHERE x.deal_id = ?), 2) WHERE deal_id = ?`, [now, id, id]);
        }
        out.updated += 1;
      } catch (e) {
        out.errors.push({ line: it.line, error: e.message });
      }
    }
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ─── SALES PORTAL DEALS ───────────────────────────────────────────────────────
// The sales team adds the deals they sign from the staff portal. Each one goes
// straight into the main Deal Tracker under their name, and the office gets a
// notification. A seller can change or withdraw a deal until the office has
// invoiced it; after that it is the office's record.

// Office: portal deals nobody in the office has looked at yet.
app.get('/api/deals/portal-new', requireAuth, requirePage('deals'), async (_req, res) => {
  try {
    const { rows } = await q(`
      SELECT d.id, COALESCE(NULLIF(d.company,''), d.title) AS company, d.amount, d.currency, d.created_at,
             d.sales_employee_id, e.name AS sales_name, d.invoice_number
        FROM deals d LEFT JOIN employees e ON e.id = d.sales_employee_id
       WHERE NOT d.office_seen ORDER BY d.created_at DESC`);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.patch('/api/deals/:id/seen', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    await q('UPDATE deals SET office_seen=TRUE WHERE id=?', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

const MY_DEAL_CURRENCIES = ['GBP', 'USD', 'EUR', 'AED', 'PHP'];

function myDealEmployeeId(req) {
  return req.admin && req.admin.role === 'employee' ? parseInt(req.admin.employee_id, 10) : null;
}

// Sales department, or named as sales on a producer team.
async function isSalesStaff(empId) {
  const { rows } = await q(`
    SELECT 1 FROM employees WHERE id=? AND active=1 AND (department ILIKE '%sales%'
      OR EXISTS (SELECT 1 FROM producer_teams WHERE sales_id=?))`, [empId, empId]);
  return rows.length > 0;
}

// A deal the office has invoiced, been paid for or cancelled is locked.
function myDealLocked(d) {
  return !!((d.invoice_number && String(d.invoice_number).trim()) || d.invoice_date
    || parseFloat(d.paid_inc_vat) > 0 || d.stage_cancelled);
}

function myDealShape(d) {
  return {
    id: d.id, company: d.company || d.title || '', contact_name: d.contact_name || '',
    amount: parseFloat(d.amount) || 0, currency: d.currency || 'GBP',
    deal_month: d.deal_month || '', fiscal_year: d.fiscal_year, notes: d.notes || '',
    invoice_number: d.invoice_number || '', invoice_date: d.invoice_date, paid_date: d.paid_date,
    paid_inc_vat: d.paid_inc_vat == null ? null : parseFloat(d.paid_inc_vat),
    tax_vat: d.tax_vat == null ? null : parseFloat(d.tax_vat),
    cancelled: !!d.stage_cancelled, from_portal: !!d.from_portal, created_at: d.created_at,
    events: d.events || [], locked: myDealLocked(d),
    // What the invoice fills in from the deal
    title: d.title || '', contact_email: d.contact_email || '', contact_address: d.contact_address || '',
    invoice_company: d.invoice_company || '', invoice_notes: d.invoice_notes || '',
    payment_due: d.payment_due || null, payment_plan: d.payment_plan || null, bank: d.bank || '',
  };
}

async function myDealsFor(empId, dealId) {
  const { rows } = await q(`
    SELECT ${await slimCols('deals', 'd')},
      COALESCE(json_agg(json_build_object('event_id',de.event_id,'event_name',pe.name,'allocated_amount',de.allocated_amount,'package_label',de.package_label,'package_details',de.package_details))
        FILTER (WHERE de.event_id IS NOT NULL), '[]') AS events
    FROM deals d
    LEFT JOIN deal_events de ON de.deal_id = d.id
    LEFT JOIN portfolio_events pe ON pe.id = de.event_id
    WHERE d.sales_employee_id = ? ${dealId ? 'AND d.id = ?' : ''}
    GROUP BY d.id ORDER BY d.created_at DESC`, dealId ? [empId, dealId] : [empId]);
  return rows.map(myDealShape);
}

// Validates a seller's deal and turns it into the columns and event split.
async function myDealInput(body) {
  const company = String(body.company || '').trim().slice(0, 160);
  if (!company) return { error: 'Company is required' };
  const amount = parseFloat(body.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) return { error: 'Enter the deal value' };
  const currency = MY_DEAL_CURRENCIES.includes(body.currency) ? body.currency : 'GBP';
  let tax_vat = null;
  if (body.tax_vat !== undefined && body.tax_vat !== null && body.tax_vat !== '') {
    tax_vat = parseFloat(body.tax_vat);
    if (!Number.isFinite(tax_vat) || tax_vat < 0 || tax_vat > 1e9) return { error: 'VAT must be a positive number' };
  }
  const deal_month = String(body.deal_month || '').trim();
  if (!/^\d{2} - (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/.test(deal_month)) return { error: 'Pick the month it was signed' };
  // A custom split names each event's amount and package; otherwise the
  // value is split evenly and every event carries the one package name.
  const custom = Array.isArray(body.packages) && body.packages.length ? body.packages : null;
  const ids = [...new Set((custom ? custom.map(p => p && p.event_id) : (Array.isArray(body.event_ids) ? body.event_ids : []))
    .map(Number).filter(n => Number.isInteger(n) && n > 0))];
  if (!ids.length) return { error: 'Pick at least one event' };
  const { rows: found } = await q(`SELECT id FROM portfolio_events WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
  if (found.length !== ids.length) return { error: 'One of those events no longer exists' };
  let event_packages;
  if (custom) {
    if (ids.length !== custom.length) return { error: 'Each event can only appear once in the split' };
    // Details are only replaced when sent, so an older page never wipes them
    event_packages = custom.map(p => ({ event_id: Number(p.event_id), amount: Math.round((parseFloat(p.amount) || 0) * 100) / 100,
      package_label: String(p.package_label || '').trim().slice(0, 80),
      ...(typeof p.package_details === 'string' ? { package_details: p.package_details } : {}) }));
    if (event_packages.some(p => p.amount < 0)) return { error: 'Split amounts cannot be negative' };
    const sum = event_packages.reduce((t, p) => t + p.amount, 0);
    if (Math.abs(sum - amount) > 0.01) return { error: 'The split has to add up to the deal value' };
  } else {
    // Even split in pence; the first events absorb the remainder so it adds up.
    const pence = Math.round(amount * 100), base = Math.floor(pence / ids.length);
    const label = String(body.package_label || '').trim().slice(0, 80);
    const details = typeof body.package_details === 'string' ? { package_details: body.package_details } : {};
    event_packages = ids.map((id, i) => ({ event_id: id, amount: (base + (i < pence - base * ids.length ? 1 : 0)) / 100, package_label: label, ...details }));
  }
  return {
    company, amount, currency, tax_vat, deal_month, event_packages,
    contact_name: String(body.contact_name || '').trim().slice(0, 120),
    notes: String(body.notes || '').trim().slice(0, 2000),
    fiscal_year: await programmeYearForEvents(ids),
  };
}

// Staff: my deals, plus what the form needs.
app.get('/api/my-deals', requireAuth, async (req, res) => {
  try {
    const empId = myDealEmployeeId(req);
    if (!empId) return res.status(403).json({ error: 'Staff portal only' });
    const [deals, canAdd, ev, gone] = await Promise.all([
      myDealsFor(empId),
      isSalesStaff(empId),
      q(`SELECT id, name, event_date, date_tbc, programme_year, location, producer, programme_key FROM portfolio_events
          ORDER BY event_date NULLS LAST, name`),
      q(`SELECT id, company, amount, currency, deal_month, fiscal_year, events, reason, withdrawn_at, withdrawn_by
           FROM withdrawn_deals WHERE sales_employee_id=? ORDER BY withdrawn_at DESC`, [empId]),
    ]);
    // Each event's brochure series, so the seller can pick a package and its price
    const events = ev.rows.map(({ programme_key, ...e }) => ({ ...e, series: eventSeries({ programme_key, name: e.name }) || null }));
    res.json({ can_add: canAdd, deals, events, currencies: MY_DEAL_CURRENCIES, withdrawn: gone.rows.map(withdrawnShape) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/my-deals', requireAuth, async (req, res) => {
  try {
    const empId = myDealEmployeeId(req);
    if (!empId || !(await isSalesStaff(empId))) return res.status(403).json({ error: 'Only the sales team can add deals' });
    const v = await myDealInput(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    const { rows: me } = await q('SELECT name FROM employees WHERE id=?', [empId]);
    const initials = nameInitials(me[0]?.name);
    const { rows } = await q(
      `INSERT INTO deals (title, company, contact_name, amount, currency, tax_vat, stage, notes, initials, deal_month, fiscal_year,
         sales_employee_id, from_portal, office_seen)
       VALUES (?,?,?,?,?,?,'Prospect',?,?,?,?,?,TRUE,FALSE) RETURNING id`,
      [v.company, v.company, v.contact_name, v.amount, v.currency, v.tax_vat, v.notes, initials, v.deal_month,
       Number.isInteger(v.fiscal_year) ? v.fiscal_year : null, empId]
    );
    await insertDealEvents(rows[0].id, v.amount, null, v.event_packages);
    res.json((await myDealsFor(empId, rows[0].id))[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/my-deals/:id', requireAuth, async (req, res) => {
  try {
    const empId = myDealEmployeeId(req);
    if (!empId) return res.status(403).json({ error: 'Staff portal only' });
    const [cur] = await myDealsFor(empId, parseInt(req.params.id, 10) || 0);
    if (!cur) return res.status(404).json({ error: 'Not found' });
    if (cur.locked) return res.status(409).json({ error: 'The office has invoiced this deal. Ask them to change it.' });
    const v = await myDealInput(req.body);
    if (v.error) return res.status(400).json({ error: v.error });
    await q(
      `UPDATE deals SET title=?, company=?, contact_name=?, amount=?, currency=?, tax_vat=?, notes=?, deal_month=?,
         fiscal_year=COALESCE(?, fiscal_year), office_seen=FALSE WHERE id=? AND sales_employee_id=?`,
      [v.company, v.company, v.contact_name, v.amount, v.currency, v.tax_vat, v.notes, v.deal_month,
       Number.isInteger(v.fiscal_year) ? v.fiscal_year : null, cur.id, empId]
    );
    const previous = await dealPackageDetails(cur.id);
    await q('DELETE FROM deal_events WHERE deal_id=?', [cur.id]);
    await insertDealEvents(cur.id, v.amount, null, v.event_packages, previous);
    res.json((await myDealsFor(empId, cur.id))[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Withdraw: whoever does it says why. The deal leaves the Deal Tracker (so no
// total counts it) and a copy goes to Withdrawn deals, where the office sees
// what went and why, and can put it back.
async function moveToWithdrawn(deal, events, { reason, sales_name, withdrawn_by = '' }) {
  await q(`INSERT INTO withdrawn_deals (deal_id, company, amount, currency, tax_vat, deal_month, fiscal_year,
             sales_employee_id, sales_name, events, deal, reason, withdrawn_by, office_seen)
           VALUES (?,?,?,?,?,?,?,?,?,?::jsonb,?::jsonb,?,?,?)`,
    [deal.id, deal.company || deal.title || '', deal.amount, deal.currency || 'GBP', deal.tax_vat, deal.deal_month || '',
     Number.isInteger(deal.fiscal_year) ? deal.fiscal_year : null, deal.sales_employee_id, sales_name,
     JSON.stringify(events || []), JSON.stringify(deal), reason, withdrawn_by, !!withdrawn_by]);
  await q('DELETE FROM deals WHERE id=?', [deal.id]);
}
// The office withdraws a deal from its page, invoiced or not: nothing to tell
// the office about, so it is marked seen, with who did it.
app.post('/api/deals/:id/withdraw', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const reason = String((req.body && req.body.reason) || '').trim().slice(0, 1000);
    if (reason.length < 3) return res.status(400).json({ error: 'Say why the deal is being withdrawn' });
    const { rows: [deal] } = await q('SELECT * FROM deals WHERE id=?', [parseInt(req.params.id, 10) || 0]);
    if (!deal) return res.status(404).json({ error: 'Not found' });
    const { rows: events } = await q(`SELECT de.event_id, pe.name AS event_name, de.allocated_amount, de.package_label, de.package_details
                                        FROM deal_events de LEFT JOIN portfolio_events pe ON pe.id = de.event_id
                                       WHERE de.deal_id=? ORDER BY pe.event_date, pe.name`, [deal.id]);
    const { rows: [seller] } = await q('SELECT name FROM employees WHERE id=?', [deal.sales_employee_id]);
    await moveToWithdrawn(deal, events, { reason, sales_name: (seller && seller.name) || '', withdrawn_by: req.admin.name || req.admin.username || 'the office' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
async function withdrawMyDeal(req, res) {
  try {
    const empId = myDealEmployeeId(req);
    if (!empId) return res.status(403).json({ error: 'Staff portal only' });
    const [cur] = await myDealsFor(empId, parseInt(req.params.id, 10) || 0);
    if (!cur) return res.status(404).json({ error: 'Not found' });
    if (cur.locked) return res.status(409).json({ error: 'The office has invoiced this deal. Ask them to cancel it.' });
    const reason = String((req.body && req.body.reason) || '').trim().slice(0, 1000);
    if (reason.length < 3) return res.status(400).json({ error: 'Say why the deal is being withdrawn' });
    const { rows: [deal] } = await q('SELECT * FROM deals WHERE id=? AND sales_employee_id=?', [cur.id, empId]);
    if (!deal) return res.status(404).json({ error: 'Not found' });
    const { rows: [me] } = await q('SELECT name FROM employees WHERE id=?', [empId]);
    await moveToWithdrawn(deal, cur.events, { reason, sales_name: (me && me.name) || '' });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
}
app.post('/api/my-deals/:id/withdraw', requireAuth, withdrawMyDeal);
app.delete('/api/my-deals/:id', requireAuth, withdrawMyDeal);

function withdrawnShape(r) {
  return {
    id: r.id, deal_id: r.deal_id, company: r.company, amount: r.amount == null ? null : parseFloat(r.amount),
    currency: r.currency || 'GBP', tax_vat: r.tax_vat == null ? null : parseFloat(r.tax_vat),
    deal_month: r.deal_month || '', fiscal_year: r.fiscal_year, sales_employee_id: r.sales_employee_id,
    sales_name: r.sales_name || '', events: Array.isArray(r.events) ? r.events : [], reason: r.reason || '',
    withdrawn_at: r.withdrawn_at, withdrawn_by: r.withdrawn_by || '', office_seen: !!r.office_seen,
  };
}

// The seller's own invoice: the same window and document as the office's,
// for their own deals only, and only until the deal is invoiced. Once it has
// an invoice number it is the office's record, so it can still be previewed
// and downloaded again but no longer changed.
async function myDealOwned(req, res) {
  const empId = myDealEmployeeId(req);
  if (!empId) { res.status(403).json({ error: 'Staff portal only' }); return null; }
  const [cur] = await myDealsFor(empId, parseInt(req.params.id, 10) || 0);
  if (!cur) { res.status(404).json({ error: 'Not found' }); return null; }
  return { empId, cur };
}
app.get('/api/my-deals/next-invoice', requireAuth, async (req, res) => {
  try {
    if (!myDealEmployeeId(req)) return res.status(403).json({ error: 'Staff portal only' });
    const { invoice_number, next_number } = await lastInvoice();
    res.json({ invoice_number, next_number });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.patch('/api/my-deals/:id/invoice-details', requireAuth, async (req, res) => {
  try {
    const own = await myDealOwned(req, res);
    if (!own) return;
    if (own.cur.locked) return res.status(409).json({ error: 'This deal has been invoiced. Ask the office if something needs changing.' });
    const b = { ...(req.body || {}) };
    delete b.currency;   // the deal's currency is set in the deal itself
    // One invoice number, one deal
    const num = String(b.invoice_number || '').trim();
    if (num) {
      const { rows } = await q("SELECT 1 FROM deals WHERE LOWER(TRIM(invoice_number))=LOWER(?) AND id<>? LIMIT 1", [num, own.cur.id]);
      if (rows.length) return res.status(409).json({ error: `Invoice number ${num} is already on another deal. Press Use next for a free one.` });
    }
    const out = await saveInvoiceDetails(own.cur.id, b);
    // The office sees in its notifications that the seller invoiced it
    if (out.status === 200) await q('UPDATE deals SET office_seen=FALSE WHERE id=?', [own.cur.id]);
    res.status(out.status).json(out.json);
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/my-deals/:id/document', requireAuth, async (req, res) => {
  try {
    if (!(await myDealOwned(req, res))) return;
    const { buf, filename } = renderInvoiceDoc(await withEventDates(req.body || {}));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// Office: the deals sellers withdrew, newest first, with who and why
app.get('/api/deals/withdrawn', requireAuth, requirePage('deals'), async (_req, res) => {
  try {
    const { rows } = await q(`SELECT id, deal_id, company, amount, currency, tax_vat, deal_month, fiscal_year, sales_employee_id,
                                     sales_name, events, reason, withdrawn_at, withdrawn_by, office_seen
                                FROM withdrawn_deals ORDER BY withdrawn_at DESC`);
    res.json(rows.map(withdrawnShape));
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.patch('/api/deals/withdrawn/:id/seen', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    await q('UPDATE withdrawn_deals SET office_seen=TRUE WHERE id=?', [parseInt(req.params.id, 10) || 0]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// Put a withdrawn deal back in the Deal Tracker as it was, under its old
// number, with the events that still exist.
app.post('/api/deals/withdrawn/:id/restore', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const { rows: [w] } = await q('SELECT * FROM withdrawn_deals WHERE id=?', [parseInt(req.params.id, 10) || 0]);
    if (!w) return res.status(404).json({ error: 'Not found' });
    const snap = w.deal && typeof w.deal === 'object' ? w.deal : {};
    const { rows: colRows } = await q(`SELECT column_name FROM information_schema.columns
                                        WHERE table_name='deals' AND table_schema=current_schema() AND is_generated='NEVER'`);
    const taken = snap.id ? (await q('SELECT 1 FROM deals WHERE id=?', [snap.id])).rows.length > 0 : true;
    // Only the columns the copy has (a column added since keeps its default)
    const cols = colRows.map(r => r.column_name).filter(c => c in snap && !(c === 'id' && taken) && c !== 'office_seen');
    if (!cols.length) return res.status(400).json({ error: 'Nothing to restore' });
    const list = cols.map(c => `"${c}"`).join(', ');
    const { rows: [back] } = await q(
      `INSERT INTO deals (${list}, office_seen) SELECT ${list}, TRUE FROM jsonb_populate_record(NULL::deals, ?::jsonb) RETURNING id`,
      [JSON.stringify(snap)]);
    const evs = (Array.isArray(w.events) ? w.events : []).filter(e => e && Number.isInteger(Number(e.event_id)));
    const ids = evs.map(e => Number(e.event_id));
    const { rows: still } = ids.length
      ? await q(`SELECT id FROM portfolio_events WHERE id IN (${ids.map(() => '?').join(',')})`, ids) : { rows: [] };
    const exists = new Set(still.map(r => r.id));
    await insertDealEvents(back.id, w.amount, null, evs.filter(e => exists.has(Number(e.event_id))).map(e => ({
      event_id: Number(e.event_id), amount: e.allocated_amount, package_label: e.package_label || '', package_details: e.package_details || '',
    })));
    await q('DELETE FROM withdrawn_deals WHERE id=?', [w.id]);
    res.json({ ok: true, id: back.id, events_missing: evs.length - exists.size });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/deals/withdrawn/:id', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    await q('DELETE FROM withdrawn_deals WHERE id=?', [parseInt(req.params.id, 10) || 0]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Employee: add own portfolio event
app.post('/api/employee/portfolio', requireAuth, async (req, res) => {
  try {
    const empId = req.user.employee_id;
    if (!empId) return res.status(403).json({ error: 'Employee only' });
    const { event_name, event_date, notes } = req.body;
    if (!event_name) return res.status(400).json({ error: 'event_name required' });
    await q(
      'INSERT INTO employee_portfolio_events (employee_id, event_name, event_date, notes, added_by) VALUES (?,?,?,?,?)',
      [empId, event_name.trim(), event_date || null, (notes || '').trim(), 'employee']
    );
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Employee: delete own portfolio event
app.delete('/api/employee/portfolio/:id', requireAuth, async (req, res) => {
  try {
    const empId = req.user.employee_id;
    if (!empId) return res.status(403).json({ error: 'Employee only' });
    await q('DELETE FROM employee_portfolio_events WHERE id = ? AND employee_id = ?', [req.params.id, empId]);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});


// Employee: upcoming — team day-offs + staff-visible reminders
app.get('/api/employee/upcoming', requireAuth, async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 60;
    const today = new Date();
    const todayStr = today.toISOString().slice(0, 10);
    const future = new Date(today); future.setDate(future.getDate() + days);
    const futureStr = future.toISOString().slice(0, 10);

    // Upcoming team days off from daily_records (source of truth for approved days off)
    const { rows: dayOffs } = await q(
      `SELECT r.record_date::TEXT AS date, e.name AS employee_name, r.is_day_off
       FROM daily_records r JOIN employees e ON e.id = r.employee_id
       WHERE r.is_day_off > 0 AND r.record_date >= ? AND r.record_date <= ?
       AND r.employee_id != ? ORDER BY r.record_date ASC`,
      [todayStr, futureStr, req.user.employee_id || 0]
    );

    // Staff-visible calendar reminders
    const { rows: reminders } = await q(
      `SELECT id, title, reminder_date::TEXT AS reminder_date, recurrence, category, amount, currency, notes
       FROM calendar_reminders WHERE visible_to_staff = true ORDER BY reminder_date`
    );
    const upcoming = [];
    reminders.forEach(r => {
      const [, bM, bD] = r.reminder_date.split('-').map(Number);
      for (let offset = 0; offset <= 1; offset++) {
        const d = new Date(today); d.setMonth(d.getMonth() + offset);
        const cY = d.getFullYear(), cM = d.getMonth() + 1;
        if (r.recurrence === 'none') {
          if (r.reminder_date >= todayStr && r.reminder_date <= futureStr)
            upcoming.push({ ...r, virtual_date: r.reminder_date, type: 'reminder' });
        } else if (r.recurrence === 'monthly') {
          const dim = new Date(cY, cM, 0).getDate();
          const vd = `${cY}-${String(cM).padStart(2,'0')}-${String(Math.min(bD,dim)).padStart(2,'0')}`;
          if (vd >= todayStr && vd <= futureStr) upcoming.push({ ...r, virtual_date: vd, type: 'reminder' });
        } else if (r.recurrence === 'yearly' && bM === cM) {
          const dim = new Date(cY, cM, 0).getDate();
          const vd = `${cY}-${String(cM).padStart(2,'0')}-${String(Math.min(bD,dim)).padStart(2,'0')}`;
          if (vd >= todayStr && vd <= futureStr) upcoming.push({ ...r, virtual_date: vd, type: 'reminder' });
        }
      }
    });

    const seen = new Set();
    const dedupedReminders = upcoming.filter(r => { const k=`${r.id}:${r.virtual_date}`; if(seen.has(k))return false; seen.add(k); return true; });

    res.json({ dayOffs, reminders: dedupedReminders.sort((a,b)=>a.virtual_date.localeCompare(b.virtual_date)) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});


// ─── EMPLOYEE PERSONAL REMINDERS ─────────────────────────────────────────────
app.get('/api/employee/reminders', requireAuth, async (req, res) => {
  try {
    const empId = req.user.employee_id;
    if (!empId) return res.status(403).json({ error: 'Employee only' });
    const { rows } = await q(
      'SELECT * FROM employee_reminders WHERE employee_id = ? ORDER BY reminder_date NULLS LAST, created_at DESC',
      [empId]
    );
    res.json(rows);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/employee/reminders', requireAuth, async (req, res) => {
  try {
    const empId = req.user.employee_id;
    if (!empId) return res.status(403).json({ error: 'Employee only' });
    const { title, reminder_date } = req.body;
    if (!title) return res.status(400).json({ error: 'title required' });
    await q(
      'INSERT INTO employee_reminders (employee_id, title, reminder_date) VALUES (?,?,?)',
      [empId, title.trim(), reminder_date || null]
    );
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.patch('/api/employee/reminders/:id/done', requireAuth, async (req, res) => {
  try {
    const empId = req.user.employee_id;
    await q('UPDATE employee_reminders SET is_done = NOT is_done WHERE id = ? AND employee_id = ?', [req.params.id, empId]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/employee/reminders/:id', requireAuth, async (req, res) => {
  try {
    const empId = req.user.employee_id;
    await q('DELETE FROM employee_reminders WHERE id = ? AND employee_id = ?', [req.params.id, empId]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ─── DEAL TRACKER ─────────────────────────────────────────────────────────────
app.get('/api/deal-tracker', requireAuth, async (req, res) => {
  try {
    await ensureDb();
    const { rows } = await q('SELECT * FROM deal_tracker ORDER BY sort_order ASC, created_at ASC');
    res.json(rows);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/deal-tracker', requireAuth, async (req, res) => {
  try {
    await ensureDb();
    const { month_label='', company, paid_inc_vat=null, deal_amount=null, tax_vat=null,
            date_invoice_issued=null, date_paid=null, bank='', invoice_number='', notes='',
            invoice_sent='no', signature_received='no', initials='', row_color='green', status='active', sort_order=0 } = req.body;
    if (!company) return res.status(400).json({ error: 'company required' });
    const { rows } = await q(
      `INSERT INTO deal_tracker (month_label,company,paid_inc_vat,deal_amount,tax_vat,date_invoice_issued,date_paid,bank,invoice_number,notes,invoice_sent,signature_received,initials,row_color,status,sort_order,created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`,
      [month_label,company,paid_inc_vat||null,deal_amount||null,tax_vat||null,
       date_invoice_issued||null,date_paid||null,bank,invoice_number,notes,
       invoice_sent,signature_received,initials,row_color,status,sort_order,req.user.id||null]
    );
    res.json(rows[0]);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/deal-tracker/:id', requireAuth, async (req, res) => {
  try {
    await ensureDb();
    const { month_label, company, paid_inc_vat, deal_amount, tax_vat,
            date_invoice_issued, date_paid, bank, invoice_number, notes,
            invoice_sent, signature_received, initials, row_color, status, is_flagged, sort_order } = req.body;
    const { rows } = await q(
      `UPDATE deal_tracker SET month_label=?,company=?,paid_inc_vat=?,deal_amount=?,tax_vat=?,
       date_invoice_issued=?,date_paid=?,bank=?,invoice_number=?,notes=?,
       invoice_sent=?,signature_received=?,initials=?,row_color=?,status=?,is_flagged=?,sort_order=?
       WHERE id=? RETURNING *`,
      [month_label,company,paid_inc_vat||null,deal_amount||null,tax_vat||null,
       date_invoice_issued||null,date_paid||null,bank,invoice_number,notes,
       invoice_sent,signature_received,initials,row_color,status||'active',is_flagged?true:false,sort_order||0,req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'not found' });
    res.json(rows[0]);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/deal-tracker/:id', requireAuth, async (req, res) => {
  try {
    await ensureDb();
    await q('DELETE FROM deal_tracker WHERE id=?', [req.params.id]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/deal-tracker/auto-colour', requireAuth, async (req, res) => {
  try {
    await ensureDb();
    const { rows: paid } = await q(`UPDATE deal_tracker SET row_color='green' WHERE (paid_inc_vat IS NOT NULL AND paid_inc_vat > 0) AND row_color='none' RETURNING id`);
    const { rows: unpaid } = await q(`UPDATE deal_tracker SET row_color='none' WHERE (paid_inc_vat IS NULL OR paid_inc_vat = 0) AND row_color='green' RETURNING id`);
    res.json({ ok: true, updated: paid.length + unpaid.length });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/deal-tracker/bulk', requireAuth, async (req, res) => {
  try {
    await ensureDb();
    const { deals } = req.body;
    if (!Array.isArray(deals) || !deals.length) return res.status(400).json({ error: 'No deals provided' });
    let count = 0;
    for (let i = 0; i < deals.length; i++) {
      const d = deals[i];
      if (!d.company) continue;
      await q(
        `INSERT INTO deal_tracker (month_label,company,paid_inc_vat,deal_amount,tax_vat,date_invoice_issued,date_paid,bank,invoice_number,notes,invoice_sent,signature_received,initials,row_color,sort_order,created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [d.month_label||'', d.company, d.paid_inc_vat||null, d.deal_amount||null, d.tax_vat||null,
         d.date_invoice_issued||null, d.date_paid||null, d.bank||'', d.invoice_number||'', d.notes||'',
         d.invoice_sent||'no', d.signature_received||'no', d.initials||'', d.row_color||'green',
         i, req.user.id||null]
      );
      count++;
    }
    res.json({ ok: true, count });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ─── DEAL INVOICES ────────────────────────────────────────────────────────────
app.get('/api/deal-tracker/:id/invoices', requireAuth, async (req, res) => {
  try {
    await ensureDb();
    const { rows } = await q(
      'SELECT id, deal_id, file_type, file_name, file_size, created_at FROM deal_invoices WHERE deal_id=? ORDER BY created_at DESC',
      [req.params.id]
    );
    res.json(rows);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/deal-tracker/:id/invoices', requireAuth, async (req, res) => {
  try {
    await ensureDb();
    const { file_name, file_type, file_data, file_size } = req.body;
    if (!file_data) return res.status(400).json({ error: 'No file data' });
    if ((file_size || 0) > 10 * 1024 * 1024) return res.status(400).json({ error: 'File too large (max 10 MB)' });
    const { rows } = await q(
      'INSERT INTO deal_invoices (deal_id,file_type,file_name,file_data,file_size,created_by) VALUES (?,?,?,?,?,?) RETURNING id,deal_id,file_type,file_name,file_size,created_at',
      [req.params.id, file_type, file_name, file_data, file_size || 0, req.user.id || null]
    );
    res.json(rows[0]);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/deal-invoices/:id/download', requireAuth, async (req, res) => {
  try {
    await ensureDb();
    const { rows } = await q('SELECT file_name, file_type, file_data FROM deal_invoices WHERE id=?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json(rows[0]);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/deal-invoices/:id', requireAuth, async (req, res) => {
  try {
    await ensureDb();
    await q('DELETE FROM deal_invoices WHERE id=?', [req.params.id]);
    res.json({ ok: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// The old PIN-only staff page (no login lockout) is replaced by the staff portal on the main site
app.get('/portal', (req, res) => res.redirect(301, '/'));

// ─── Holiday Requests (admin) ────────────────────────────────────────────────

app.get('/api/holiday-requests', requireAuth, async (req, res) => {
  try {
    const status = req.query.status || 'pending';
    const { rows } = await q(
      `SELECT hr.id, hr.employee_id, e.name AS employee_name, hr.request_date, hr.day_type, hr.note,
              hr.status, hr.reviewed_by, hr.reviewed_at, hr.created_at
       FROM holiday_requests hr
       JOIN employees e ON e.id = hr.employee_id
       WHERE hr.status = ?
       ORDER BY hr.created_at DESC`,
      [status]
    );
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/holiday-requests/count', requireAuth, async (req, res) => {
  try {
    const { rows } = await q(`SELECT COUNT(*) AS c FROM holiday_requests WHERE status = 'pending'`);
    res.json({ count: parseInt(rows[0].c) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/holiday-requests/:id/approve', requireAuth, async (req, res) => {
  try {
    const { rows: hrRows } = await q('SELECT * FROM holiday_requests WHERE id = ?', [req.params.id]);
    const hr = hrRows[0];
    if (!hr) return res.status(404).json({ error: 'Request not found' });
    if (hr.status !== 'pending') return res.status(400).json({ error: 'Request already reviewed' });
    const dayOff = hr.day_type === 'half' ? 0.5 : 1;
    // Whether the day is deducted is the admin's call; another approver leaves any existing choice alone
    const isAdmin = req.admin.role === 'admin', noDeduct = isAdmin && req.body?.no_deduction === true;
    await q(
      `INSERT INTO daily_records (employee_id, record_date, is_day_off, notes, no_deduction)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (employee_id, record_date) DO UPDATE SET is_day_off = EXCLUDED.is_day_off, notes = EXCLUDED.notes, no_deduction = ${isAdmin ? 'EXCLUDED' : 'daily_records'}.no_deduction`,
      [hr.employee_id, hr.request_date, dayOff, hr.note || 'Portal request (approved)', noDeduct]
    );
    await q(
      `UPDATE holiday_requests SET status = 'approved', reviewed_by = ?, reviewed_at = NOW() WHERE id = ?`,
      [req.admin.id, req.params.id]
    );
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/holiday-requests/:id/deny', requireAuth, async (req, res) => {
  try {
    const { rows: hrRows } = await q('SELECT * FROM holiday_requests WHERE id = ?', [req.params.id]);
    const hr = hrRows[0];
    if (!hr) return res.status(404).json({ error: 'Request not found' });
    if (hr.status !== 'pending') return res.status(400).json({ error: 'Request already reviewed' });
    await q(
      `UPDATE holiday_requests SET status = 'denied', reviewed_by = ?, reviewed_at = NOW() WHERE id = ?`,
      [req.admin.id, req.params.id]
    );
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});


// ─── START ────────────────────────────────────────────────────────────────────

// ─── INVOICE GENERATOR ───────────────────────────────────────────────────────
// public/invoice_template.docx is filled by Docxtemplater. Everything that
// changes between copies (the PAID stamp, the due date wording, the VAT row,
// "plus VAT") is data for the template, so the file itself is never patched.

// A payment due date agreed with the client replaces the usual "within 7 days"
// line, spelt out ("15 January 2027") so no one reads the day and month the
// wrong way round. The "immediate payment" line goes, as the date is the deal.
// A split payment (payment-plan.js) lists its months and amounts instead.
const INVOICE_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function invoiceDueText(v) {
  const iso = dealDate(v);
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${INVOICE_MONTHS[m - 1]} ${y}`;
}

// The boxes on the agreement's Sponsorship & benefits page, one per package:
// a thin black bar with the event (one line per event when several share the
// package), then the package name in bold and the benefits. There is no
// separate list of events, so an event no package covers gets a box of its own.
// Older callers send no events per package: the events are read from the title
// ("Lead Sponsor (A, B):"), and a lone "Lead Sponsor:" covers them all.
function invoiceBoxes(packages, events, whenOf = () => '') {
  const boxes = packages.map(p => {
    let name = p.title.replace(/:\s*$/, '').trim();
    const evs = p.events || events.filter(ev => name.includes(ev));
    if (!p.events) name = name.replace(/\s*\(([^()]*)\)$/, (m, inner) => inner.split(', ').every(x => evs.includes(x)) ? '' : m);
    return { name, events: evs, items: p.items };
  });
  const missing = events.filter(ev => !boxes.some(b => b.events.includes(ev)));
  if (missing.length && boxes.length === 1 && !boxes[0].events.length) boxes[0].events = missing;
  else boxes.push(...missing.map(ev => ({ name: '', events: [ev], items: [] })));
  return boxes.map(b => {
    const event = b.events.join('\n');
    const name = event ? b.name : '';
    // On the black bar each event has a row of its own: its date over its name,
    // a thin line between events that share the package
    const evs = (b.events.length ? b.events : [b.name || 'Package'])
      .map((title, i) => ({ title, when: b.events.length ? whenOf(title) : '', sep: i > 0 }));
    return { event: event || b.name || 'Package', evs, name, pkg: b.name, items: b.items, has_body: !!name || b.items.length > 0 };
  });
}

// How an event's date reads on the agreement: "Thursday 15 April 2027", or
// "April 2027 · day to be confirmed", or "2027 · date to be confirmed".
// An event the list does not have (typed by hand) has no date line.
const AGREEMENT_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const AGREEMENT_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function agreementEventDate(ev) {
  if (!ev) return '';
  const m = String(ev.event_date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const tbc = ev.date_tbc || '';
  const year = /^\d{4}$/.test(String(ev.programme_year || '')) ? String(ev.programme_year) : m ? m[1] : '';
  if (!m || tbc === 'date') return year ? `${year} · date to be confirmed` : 'Date to be confirmed';
  const month = AGREEMENT_MONTHS[+m[2] - 1];
  if (!month) return year ? `${year} · date to be confirmed` : 'Date to be confirmed';
  if (tbc === 'day') return `${month} ${m[1]} · day to be confirmed`;
  const day = AGREEMENT_DAYS[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()];
  return `${day} ${+m[3]} ${month} ${m[1]}`;
}
// Each event's date for the agreement. The deal's page sends the dates of
// the events it picked (event_info); the CRM sends names only, so any event
// without one is looked up in the event list by name: the next one to come
// when the name is on several, else the latest.
async function withEventDates(body = {}) {
  const clean = v => String(v == null ? '' : v).trim();
  const names = new Set(String(body.event_name || '').split('\n').map(clean).filter(Boolean));
  (Array.isArray(body.packages) ? body.packages : []).forEach(p => (Array.isArray(p && p.events) ? p.events : []).map(clean).filter(Boolean).forEach(n => names.add(n)));
  const info = (Array.isArray(body.event_info) ? body.event_info : [])
    .filter(e => e && clean(e.name))
    .map(e => ({ name: clean(e.name), event_date: /^\d{4}-\d{2}-\d{2}/.test(String(e.event_date || '')) ? String(e.event_date).slice(0, 10) : null,
                 date_tbc: ['day', 'date'].includes(e.date_tbc) ? e.date_tbc : '', programme_year: /^\d{4}$/.test(String(e.programme_year || '')) ? String(e.programme_year) : null }));
  const known = new Set(info.map(e => e.name.toLowerCase()));
  const want = [...names].filter(n => !known.has(n.toLowerCase()));
  if (want.length) {
    try {
      const { rows } = await q(`SELECT name, event_date, date_tbc, programme_year FROM portfolio_events
        WHERE LOWER(TRIM(name)) IN (${want.map(() => '?').join(',')})`, want.map(n => n.toLowerCase()));
      const today = new Date().toISOString().slice(0, 10);
      const iso = d => (d instanceof Date ? d.toISOString() : String(d || '')).slice(0, 10);
      want.forEach(n => {
        const hits = rows.filter(r => clean(r.name).toLowerCase() === n.toLowerCase())
          .sort((a, b) => iso(a.event_date).localeCompare(iso(b.event_date)));
        const pick = hits.find(r => iso(r.event_date) >= today) || hits[hits.length - 1];
        if (pick) info.push({ name: n, event_date: iso(pick.event_date) || null, date_tbc: pick.date_tbc || '', programme_year: pick.programme_year || null });
      });
    } catch { /* the agreement still lists the events, without dates */ }
  }
  return { ...body, event_info: info };
}

// The invoice and agreement as a Word file, from what the deal's page
// collected. The ops panel and the sales CRM (through the bridge) both make
// their documents here, so the two are the same file.
function renderInvoiceDoc(body = {}) {
    const templatePath = path.join(__dirname, 'public', 'invoice_template.docx');
    if (!fs.existsSync(templatePath)) throw Object.assign(new Error('Invoice template not found'), { status: 404 });
    const content = fs.readFileSync(templatePath, 'binary');
    const zip = new PizZip(content);
    const doc = new Docxtemplater(zip, {
      delimiters: { start: '{{', end: '}}' },
      paragraphLoop: true,
      linebreaks: true
    });
    const {
      contact_name = '', company_name = '', address = '', email = '',
      invoice_number = '', date = '', event_name = '', package_name = '',
      amount_ex_vat = '', vat_amount = '', total_due = '', client_name = '',
      benefits = [], additional_notes = ''
    } = body;
    const benefitsArr = Array.isArray(benefits) ? benefits : String(benefits).split('\n').map(s => s.trim()).filter(Boolean);
    // Each package is a "Package name:" line with its bullet points under it.
    // Older callers send one flat benefits list under package_name.
    const clean = v => String(v == null ? '' : v).trim();
    const packages = Array.isArray(body.packages)
      ? body.packages.map(p => ({ title: clean(p && p.title), items: (Array.isArray(p && p.items) ? p.items : []).map(clean).filter(Boolean),
                                      events: Array.isArray(p && p.events) ? p.events.map(clean).filter(Boolean) : null }))
          .filter(p => p.title || p.items.length || (p.events && p.events.length))
      : (package_name || benefitsArr.length ? [{ title: clean(package_name), items: benefitsArr.map(clean).filter(Boolean) }] : []);
    const notesText = String(additional_notes || '').trim();
    const has_vat = parseFloat(String(vat_amount).replace(/[^0-9.]/g, '')) > 0;
    // What to make: the invoice and the agreement (the usual), the invoice on
    // its own (e.g. a paid copy to send) or the agreement on its own.
    const kind = ['invoice', 'agreement'].includes(body.doc_kind) ? body.doc_kind : 'both';
    const show_invoice = kind !== 'agreement', show_agreement = kind !== 'invoice';
    const events = String(event_name || '').split('\n').map(clean).filter(Boolean);
    const dates = new Map((Array.isArray(body.event_info) ? body.event_info : [])
      .filter(e => e && clean(e.name)).map(e => [clean(e.name).toLowerCase(), agreementEventDate(e)]));
    const boxes = invoiceBoxes(packages, events, title => dates.get(title.toLowerCase()) || '');
    // Under "Sponsorship & benefits" on the invoice: a pointer to page 2, or
    // with no agreement attached, the events and packages themselves.
    const items_note = show_agreement ? 'Please refer to your sponsorship & benefits on page 2'
      : [events.join(' · '), boxes.map(b => b.pkg).filter(Boolean).join(' · ')].filter(Boolean).join('\n');
    // Paid copy: the same invoice marked PAID, for clients who need a receipt
    // (Stripe bookings get none from us otherwise). Only the invoice says so.
    const paid = body.paid === true && show_invoice;
    const paidDate = clean(body.paid_date), paidMethod = clean(body.paid_method);
    const due = paid ? '' : invoiceDueText(body.payment_due);
    // Split payment: each month and how much, listed in the Payment terms box
    // in place of a single due date (a paid copy is paid in full, so has none)
    const { plan, error: planError } = paymentPlan.cleanPlan(body.payment_plan);
    if (planError) throw Object.assign(new Error(planError), { status: 400 });
    const schedule = paid ? [] : paymentPlan.planSchedule(plan);
    const terms_main = paid
      ? `Paid in full${paidDate ? ` on ${paidDate}` : ''}${paidMethod ? ` by ${paidMethod}` : ''}. Thank you.`
      : schedule.length ? `Payment is due in ${schedule.length} instalments`
      : due ? `Payment is due by ${due}` : 'Payment is due within 7 days from invoice date';
    const terms_extra = paid ? ['This invoice is your receipt.']
      : schedule.length || due ? [] : ['Immediate payment is due if booking has been made 30 days prior to the start of the conference date.'];
    // The sign before every amount: pounds unless the deal is invoiced in another currency.
    const currency_symbol = DOCUMENT_SIGNS[String(body.currency || '').trim().toUpperCase()] || '£';
    doc.render({ currency_symbol, contact_name, company_name, address, email, invoice_number, date,
      events, show_invoice, show_agreement, items_note, boxes,
      package_heading: boxes.length > 1 ? 'Your packages' : boxes.length ? 'Your package' : '',
      page_count: (show_invoice ? 1 : 0) + (show_agreement ? 2 : 0),
      amount_ex_vat, vat_amount, total_due, client_name,
      packages, additional_notes: notesText,
      // The template wraps the "Additional comments" label and its text in a
      // loop: an empty list leaves the whole section out.
      notes_block: notesText ? [notesText] : [],
      has_vat, paid,
      total_label: paid ? 'TOTAL PAID' : 'TOTAL DUE',
      due_label: paid ? 'Paid' : 'Payment due',
      due_value: paid ? (paidDate || 'In full') : schedule.length ? `In ${schedule.length} instalments` : (due || 'Within 7 days'),
      terms_main, terms_extra, schedule });
    const buf = doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
    const filename = `LPGPCONNECTCOMLTD${invoice_number || 'DRAFT'}${{ invoice: '-INVOICE', agreement: '-AGREEMENT' }[kind] || ''}${paid ? '-PAID' : ''}.docx`;
  return { buf, filename: fileNameOnce(filename) };
}
// A file name that starts with the company's name twice, as when the invoice
// number already carries it, has it once ("ABCLTDABCLTD0680.docx" -> "ABCLTD0680.docx")
function fileNameOnce(name) {
  return String(name || '').replace(/^([A-Za-z]{8,})\1/i, '$1');
}
app.post('/api/generate-invoice', requireAuth, requirePage('deals'), async (req, res) => {
  try {
    const { buf, filename } = renderInvoiceDoc(await withEventDates(req.body || {}));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

// ── Wasteman memory helpers ───────────────────────────────────────────────────
async function wmGetMemories() {
  try {
    const { rows } = await q('SELECT key, value FROM wasteman_memory ORDER BY updated_at DESC');
    return rows;
  } catch { return []; }
}
async function wmSaveMemory(key, value) {
  await q(
    `INSERT INTO wasteman_memory (key, value, updated_at) VALUES (?, ?, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [String(key).slice(0, 100), String(value).slice(0, 2000)]
  );
}

// ── Wasteman AI assistant (admin-only) ────────────────────────────────────
registerWasteman(app, { requireAuth, requireAdmin, fxRates, db: {
  q,
  getSalaryOverview:    salaryOverview,
  getPortfolioEvents:   portfolioEventsWithTotals,
  getMemories:          wmGetMemories,
  saveMemory:           wmSaveMemory,
}});

// Any route error ends here (registered last so it covers every route)
app.use((err, req, res, next) => {
  console.error('Unhandled route error:', err);
  if (!res.headersSent) {
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

module.exports = app;

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Employee Time Tracker running on http://localhost:${PORT}`);
    console.log('Default login: admin / admin123');
  });
}
