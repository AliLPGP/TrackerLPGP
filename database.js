const { neon } = require('@neondatabase/serverless');
const bcrypt = require('bcryptjs');

const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;

// Create an HTTP-based SQL client — no persistent TCP connections, no stale TLS issues
const rawSql = connectionString ? neon(connectionString) : null;

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Neon's HTTP endpoint occasionally drops a request while a branch wakes from
// idle. It surfaces as a bare "fetch failed" with no SQL error attached — the
// statement never reached Postgres.
function isTransientDbError(err) {
  const msg = `${err && err.message} ${err && err.cause && err.cause.message}`;
  // Deliberately narrow: an HTTP status from Neon (403 not-in-allowlist, 429
  // quota) means the request arrived and was refused, so replaying it is futile.
  if (/HTTP status/i.test(msg)) return false;
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|terminated unexpectedly|Connection terminated/i.test(msg);
}

// Only replay statements that are safe to run twice. A dropped connection gives
// no way to know whether Postgres already applied the statement, so retrying an
// INSERT or UPDATE risks duplicating a time record or a payment — those failures
// are surfaced to the caller instead.
function isReplayable(statement) {
  return /^\s*(select|with)\b/i.test(statement) || /\bif\s+(not\s+)?exists\b/i.test(statement);
}

async function sql(statement, params) {
  if (!rawSql) throw new Error('DATABASE_URL or POSTGRES_URL environment variable is not set');

  const attempts = isReplayable(statement) ? 3 : 1;
  let lastErr;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return params === undefined ? await rawSql(statement) : await rawSql(statement, params);
    } catch (err) {
      lastErr = err;
      if (attempt === attempts || !isTransientDbError(err)) throw err;
      console.warn(`Transient DB error (attempt ${attempt}/${attempts}): ${err.message} — retrying`);
      await sleep(attempt * 300);
    }
  }
  throw lastErr;
}

async function initDb() {
  if (!rawSql) throw new Error('DATABASE_URL or POSTGRES_URL environment variable is not set');

  // Retry up to 4 times with backoff — handles Neon cold-start wake-up delays
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      await runMigrations();
      return;
    } catch (err) {
      lastErr = err;
      console.warn(`DB init attempt ${attempt} failed: ${err.message}`);
      if (attempt < 4) await sleep(attempt * 1500);
    }
  }
  throw lastErr;
}

async function runMigrations() {

  await sql(`
    CREATE TABLE IF NOT EXISTS admins (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'manager',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS employees (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      daily_rate NUMERIC(10,2) NOT NULL DEFAULT 0,
      active INT NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    ALTER TABLE employees
      ADD COLUMN IF NOT EXISTS employment_type TEXT NOT NULL DEFAULT 'payroll',
      ADD COLUMN IF NOT EXISTS annual_salary NUMERIC(12,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'GBP',
      ADD COLUMN IF NOT EXISTS start_date DATE,
      ADD COLUMN IF NOT EXISTS termination_date DATE,
      ADD COLUMN IF NOT EXISTS termination_reason TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(5,2),
      ADD COLUMN IF NOT EXISTS pension_rate NUMERIC(5,2) DEFAULT 0
  `);

  await sql(`
    ALTER TABLE employees
      ADD COLUMN IF NOT EXISTS job_title TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS department TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS phone TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS email TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS contract_end_date DATE
  `);

  await sql(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS portal_pin TEXT DEFAULT NULL`);

  await sql(`ALTER TABLE admins ADD COLUMN IF NOT EXISTS email TEXT DEFAULT NULL`);

  await sql(`
    CREATE TABLE IF NOT EXISTS holiday_requests (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      request_date DATE NOT NULL,
      day_type TEXT NOT NULL DEFAULT 'full' CHECK (day_type IN ('full','half')),
      note TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
      reviewed_by INT REFERENCES admins(id) ON DELETE SET NULL,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS daily_records (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      record_date DATE NOT NULL,
      break_minutes INT NOT NULL DEFAULT 0,
      phone_minutes INT NOT NULL DEFAULT 0,
      wasted_minutes INT NOT NULL DEFAULT 0,
      late_minutes INT NOT NULL DEFAULT 0,
      is_day_off NUMERIC(3,1) NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      created_by INT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(employee_id, record_date)
    )
  `);

  // Day-off rows flagged with no_deduction are still counted as days taken,
  // but are never charged against salary (e.g. director / approved paid leave).
  await sql(`ALTER TABLE daily_records ADD COLUMN IF NOT EXISTS no_deduction BOOLEAN NOT NULL DEFAULT false`);

  await sql(`
    DO $$ BEGIN
      IF (SELECT data_type FROM information_schema.columns
          WHERE table_name='daily_records' AND column_name='is_day_off') = 'integer' THEN
        ALTER TABLE daily_records
          ALTER COLUMN is_day_off TYPE NUMERIC(3,1)
          USING is_day_off::NUMERIC(3,1);
      END IF;
    END $$
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS manual_adjustments (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      record_date DATE NOT NULL,
      adjustment_minutes INT NOT NULL,
      reason TEXT NOT NULL,
      created_by INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS monthly_payments (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      payment_year INT NOT NULL,
      payment_month INT NOT NULL,
      amount NUMERIC(12,2) NOT NULL,
      notes TEXT DEFAULT '',
      created_by INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS office_deductions (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      amount NUMERIC(12,2) NOT NULL,
      deduction_date DATE NOT NULL DEFAULT CURRENT_DATE,
      notes TEXT DEFAULT '',
      created_by INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS salary_history (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      annual_salary NUMERIC(12,2) NOT NULL,
      currency TEXT NOT NULL DEFAULT 'GBP',
      effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
      reason TEXT DEFAULT '',
      created_by INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS bonuses (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      amount NUMERIC(12,2) NOT NULL,
      bonus_date DATE NOT NULL DEFAULT CURRENT_DATE,
      reason TEXT NOT NULL DEFAULT '',
      notes TEXT DEFAULT '',
      created_by INT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS calendar_reminders (
      id            SERIAL PRIMARY KEY,
      title         TEXT NOT NULL,
      reminder_date DATE NOT NULL,
      recurrence    TEXT NOT NULL DEFAULT 'none'
                      CHECK (recurrence IN ('none','monthly','yearly')),
      category      TEXT NOT NULL DEFAULT 'other'
                      CHECK (category IN ('rent','subscription','deposit','utility','other')),
      amount        NUMERIC(12,2),
      currency      TEXT NOT NULL DEFAULT 'GBP',
      notes         TEXT DEFAULT '',
      created_by    INT REFERENCES admins(id) ON DELETE SET NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS employee_notes (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      note TEXT NOT NULL,
      note_type TEXT NOT NULL DEFAULT 'general'
                 CHECK (note_type IN ('general','performance','hr','warning')),
      created_by INT REFERENCES admins(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Signed paperwork kept on an employee's profile: starter forms, contracts
  // and the like. The PDF itself is stored base64 in file_data.
  await sql(`
    CREATE TABLE IF NOT EXISTS employee_documents (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL DEFAULT 'other',
      file_name TEXT NOT NULL,
      file_data TEXT NOT NULL,
      file_size INT NOT NULL DEFAULT 0,
      uploaded_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS hotel_expenses (
      id SERIAL PRIMARY KEY,
      event_name TEXT NOT NULL,
      hotel TEXT NOT NULL DEFAULT '',
      cost TEXT NOT NULL DEFAULT '',
      av_amount NUMERIC(12,2),
      av_currency TEXT NOT NULL DEFAULT 'USD',
      av_billing TEXT NOT NULL DEFAULT 'separate',
      paid_amount NUMERIC(12,2),
      paid_currency TEXT NOT NULL DEFAULT 'USD',
      staff_hotel NUMERIC(12,2),
      flights NUMERIC(12,2),
      printing NUMERIC(12,2),
      status TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','partial','paid')),
      notes TEXT NOT NULL DEFAULT '',
      sort_order INT NOT NULL DEFAULT 0,
      created_by INT REFERENCES admins(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`ALTER TABLE hotel_expenses ADD COLUMN IF NOT EXISTS av_billing TEXT NOT NULL DEFAULT 'separate'`);
  await sql(`ALTER TABLE hotel_expenses ADD COLUMN IF NOT EXISTS invoice_name TEXT DEFAULT NULL`);
  await sql(`ALTER TABLE hotel_expenses ADD COLUMN IF NOT EXISTS invoice_data TEXT DEFAULT NULL`);
  await sql(`ALTER TABLE hotel_expenses ADD COLUMN IF NOT EXISTS event_year INT`);
  await sql(`ALTER TABLE hotel_expenses ADD COLUMN IF NOT EXISTS total_cost_num NUMERIC(12,2)`);

  // Other costs of an event, listed under its hotel row: staff hotel rooms,
  // flights, printing and anything else, each with its own invoice file
  await sql(`
    CREATE TABLE IF NOT EXISTS hotel_event_costs (
      id SERIAL PRIMARY KEY,
      hotel_expense_id INT NOT NULL REFERENCES hotel_expenses(id) ON DELETE CASCADE,
      category TEXT NOT NULL DEFAULT 'Other',
      description TEXT NOT NULL DEFAULT '',
      amount NUMERIC(12,2),
      currency TEXT NOT NULL DEFAULT 'GBP',
      paid BOOLEAN NOT NULL DEFAULT FALSE,
      invoice_name TEXT DEFAULT NULL,
      invoice_data TEXT DEFAULT NULL,
      created_by INT REFERENCES admins(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await sql(`CREATE INDEX IF NOT EXISTS hotel_event_costs_event_idx ON hotel_event_costs (hotel_expense_id)`);
  // VAT on an expense (the amount includes it), so the Expenses page can filter VAT receipts
  await sql(`ALTER TABLE hotel_event_costs ADD COLUMN IF NOT EXISTS vat_status TEXT NOT NULL DEFAULT 'non_vat'`);
  await sql(`ALTER TABLE hotel_event_costs ADD COLUMN IF NOT EXISTS vat_amount NUMERIC(12,2)`);
  // Where an expense's VAT came from: 'auto' (the pound rule: 20% estimated),
  // 'invoice' (read off the uploaded invoice) or 'manual' (set by hand)
  await sql(`ALTER TABLE hotel_event_costs ADD COLUMN IF NOT EXISTS vat_source TEXT`);
  await sql(`UPDATE hotel_event_costs SET vat_source = CASE WHEN vat_status = 'vat' THEN 'manual' ELSE 'auto' END WHERE vat_source IS NULL`);
  await sql(`ALTER TABLE hotel_event_costs ALTER COLUMN vat_source SET DEFAULT 'auto'`);
  // The day an event expense was paid. Empty on a paid one means nobody has said: what was
  // brought over in one go carried the day it was brought over, which is not when it was
  // paid. Filled in once, as the column is made, for the ones people added or ticked.
  await sql(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'hotel_event_costs' AND column_name = 'paid_on') THEN
      ALTER TABLE hotel_event_costs ADD COLUMN paid_on DATE;
      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'company_expenses' AND column_name = 'hotel_cost_id') THEN
        UPDATE hotel_event_costs c SET paid_on = e.expense_date FROM company_expenses e
          WHERE e.hotel_cost_id = c.id AND c.paid AND e.status = 'paid'
            AND NOT ((c.created_by IS NULL OR c.description LIKE '%paid so far' OR (c.category = 'AV' AND c.description = ''))
                     AND e.expense_date BETWEEN c.created_at::date AND c.created_at::date + 1);
      END IF;
    END IF;
  END $$`);
  // Set once an event's own hotel, AV and paid figures have become expense rows
  await sql(`ALTER TABLE hotel_expenses ADD COLUMN IF NOT EXISTS costs_moved BOOLEAN NOT NULL DEFAULT FALSE`);
  // Set once an event's "included" AV has been checked for its own expense row
  await sql(`ALTER TABLE hotel_expenses ADD COLUMN IF NOT EXISTS av_split_done BOOLEAN NOT NULL DEFAULT FALSE`);
  await sql(`ALTER TABLE hotel_expenses ADD COLUMN IF NOT EXISTS av_sep_done BOOLEAN NOT NULL DEFAULT FALSE`);
  // What the hotel's bill comes to, when it is known: kept apart from what has been paid so far
  await sql(`ALTER TABLE hotel_expenses ADD COLUMN IF NOT EXISTS hotel_cost NUMERIC(12,2)`);
  // The three single figures the event window used to hold move into that
  // list (once: the old column is emptied as its figure is copied)
  for (const [col, category] of [['staff_hotel', 'Staff hotel rooms'], ['flights', 'Flights'], ['printing', 'Printing materials']]) {
    await sql(`INSERT INTO hotel_event_costs (hotel_expense_id, category, amount, currency)
               SELECT id, '${category}', ${col}, COALESCE(NULLIF(currency, ''), 'USD') FROM hotel_expenses WHERE ${col} IS NOT NULL AND ${col} > 0`);
    await sql(`UPDATE hotel_expenses SET ${col} = NULL WHERE ${col} IS NOT NULL`);
  }

  // One-time: move 2025 invoice_dates to 2026 (deals were for 2026 events, signed in 2025)
  await sql(`UPDATE deals SET invoice_date = invoice_date + INTERVAL '1 year' WHERE EXTRACT(YEAR FROM invoice_date) = 2025 AND invoice_date IS NOT NULL`);

  // ── Subscriptions ──────────────────────────────────────────────────────────
  await sql(`
    CREATE TABLE IF NOT EXISTS subscriptions (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      vendor TEXT DEFAULT '',
      amount NUMERIC(12,2) NOT NULL,
      currency TEXT NOT NULL DEFAULT 'GBP' CHECK (currency IN ('GBP','USD','AED','PHP')),
      billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly','quarterly','annually','one_off')),
      renewal_date DATE,
      notes TEXT DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT true,
      created_by INT REFERENCES admins(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // ── Portfolio Events ───────────────────────────────────────────────────────
  await sql(`
    CREATE TABLE IF NOT EXISTS portfolio_events (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      event_date DATE,
      location TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_by INT REFERENCES admins(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  // The confirmed programme (programme-2027.js) carries more than a name and
  // a date: which producer team runs the event, whether the day is still to be
  // confirmed (so the UI never shows a made-up 1st of the month), the year it
  // is filed under even when no date exists yet, and a stable key that links
  // the row to its entry in the programme so re-running the load renames in
  // place instead of creating a duplicate.
  await sql(`ALTER TABLE portfolio_events
    ADD COLUMN IF NOT EXISTS producer TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS date_tbc TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS programme_year INT,
    ADD COLUMN IF NOT EXISTS programme_key TEXT`);
  await sql(`CREATE UNIQUE INDEX IF NOT EXISTS portfolio_events_programme_key
    ON portfolio_events (programme_key) WHERE programme_key IS NOT NULL`);

  // ── Deals ──────────────────────────────────────────────────────────────────
  await sql(`
    CREATE TABLE IF NOT EXISTS deals (
      id SERIAL PRIMARY KEY,
      title TEXT NOT NULL,
      company TEXT DEFAULT '',
      contact_name TEXT DEFAULT '',
      amount NUMERIC(12,2) NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'GBP',
      stage TEXT NOT NULL DEFAULT 'Prospect'
        CHECK (stage IN ('Prospect','Qualified','Proposal','Negotiation','Won','Lost')),
      notes TEXT DEFAULT '',
      invoice1_name TEXT,
      invoice1_data TEXT,
      invoice2_name TEXT,
      invoice2_data TEXT,
      created_by INT REFERENCES admins(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await sql(`
    CREATE TABLE IF NOT EXISTS deal_events (
      deal_id INT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
      event_id INT NOT NULL REFERENCES portfolio_events(id) ON DELETE CASCADE,
      allocated_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
      PRIMARY KEY (deal_id, event_id)
    )
  `);

  // Migrations: add new deal columns (safe on existing installs)
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS paid_inc_vat NUMERIC(12,2)`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS tax_vat NUMERIC(12,2)`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS invoice_date DATE`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS paid_date DATE`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS bank TEXT DEFAULT ''`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS invoice_number TEXT DEFAULT ''`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS invoice_agreement_sent BOOLEAN DEFAULT false`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS signature_received BOOLEAN DEFAULT false`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS initials TEXT DEFAULT ''`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS row_status TEXT NOT NULL DEFAULT 'none'`);

  // Seed initial hotel expense rows if table is empty
  const heCount = await sql('SELECT COUNT(*) AS c FROM hotel_expenses');
  if (parseInt(heCount[0].c) === 0) {
    const seedRows = [
      { event: 'Ops Miami',               hotel: 'Eden Roc Miami Beach Hotel',                          cost: '$11500 ++',                                              av_a: 6888.00,  av_c: 'USD', paid_a: 23896.90, paid_c: 'USD', sh: 1000, fl: 4000, pr: 550,  status: 'paid', ord: 1 },
      { event: 'Berlin',                  hotel: 'Waldorf Astoria',                                     cost: '€11500 + anticipated revenue reception €1,125.00',       av_a: 4189.40,  av_c: 'EUR', paid_a: 11964.60, paid_c: 'EUR', sh: null, fl: 300,  pr: 800,  status: 'partial', ord: 2 },
      { event: 'Switzerland',             hotel: 'Park Hyatt Zurich',                                   cost: 'CHF 19300',                                              av_a: 1140.00,  av_c: 'CHF', paid_a: 17230.50, paid_c: 'CHF', sh: 250,  fl: 600,  pr: 550,  status: 'paid', ord: 3 },
      { event: 'NYC Fundraising/DL',      hotel: 'Marriott Marquis',                                    cost: '$34K approx',                                            av_a: 10765.00, av_c: 'USD', paid_a: 39463.08, paid_c: 'USD', sh: null, fl: null, pr: null, status: 'paid', ord: 4 },
      { event: 'Ops NYC / Data tech NYC', hotel: 'RENAISSANCE NEW YORK MIDTOWN HOTEL',                  cost: '40++',                                                   av_a: 8359.47,  av_c: 'USD', paid_a: 24435.00, paid_c: 'USD', sh: null, fl: null, pr: null, status: 'pending', ord: 5 },
      { event: 'CFO Miami',               hotel: 'Four Seasons Hotel Miami',                            cost: '$18k ++',                                                av_a: 13057.46, av_c: 'USD', paid_a: 53566.50, paid_c: 'USD', sh: null, fl: null, pr: null, status: 'paid', ord: 6 },
      { event: 'CFO Sanfran',             hotel: 'Hyatt Regency San Francisco',                         cost: '$18k ++',                                                av_a: null,     av_c: 'USD', paid_a: 5400.00,  paid_c: 'USD', sh: null, fl: null, pr: null, status: 'pending', ord: 7 },
      { event: 'CFO London',              hotel: 'Park Plaza Victoria',                                 cost: '£23076',                                                 av_a: null,     av_c: 'GBP', paid_a: 20768.40, paid_c: 'GBP', sh: null, fl: null, pr: null, status: 'pending', ord: 8 },
      { event: 'London Fundraising / Sports', hotel: 'Park Plaza Victoria',                            cost: '£22140',                                                 av_a: null,     av_c: 'GBP', paid_a: 14391.00, paid_c: 'GBP', sh: null, fl: null, pr: null, status: 'pending', ord: 9 },
      { event: 'Data Tech London 6th Oct',hotel: 'ME London',                                           cost: '£7480',                                                  av_a: null,     av_c: 'GBP', paid_a: 2992.00,  paid_c: 'GBP', sh: null, fl: null, pr: null, status: 'pending', ord: 10 },
      { event: 'Chicago',                 hotel: 'DoubleTree by Hilton Chicago – Magnificent Mile',     cost: '$23500 ++ ($31020)',                                      av_a: null,     av_c: 'USD', paid_a: 13000.00, paid_c: 'USD', sh: null, fl: null, pr: null, status: 'pending', ord: 11 },
      { event: 'PD/CFO LA',              hotel: 'Sofitel',                                             cost: '$19k ++',                                                av_a: null,     av_c: 'USD', paid_a: 10000.00, paid_c: 'USD', sh: null, fl: null, pr: 850,  status: 'pending', ord: 12 },
      { event: 'OPS LA',                  hotel: 'Regent',                                              cost: '$13k ++',                                                av_a: null,     av_c: 'USD', paid_a: null,     paid_c: 'USD', sh: null, fl: null, pr: null, status: 'pending', ord: 13 },
      { event: 'CFO NYC',                 hotel: '',                                                    cost: '',                                                       av_a: null,     av_c: 'USD', paid_a: null,     paid_c: 'USD', sh: null, fl: null, pr: null, status: 'pending', ord: 14 },
      { event: 'Lux',                     hotel: 'Le Royal',                                            cost: '€8170',                                                  av_a: null,     av_c: 'EUR', paid_a: null,     paid_c: 'EUR', sh: null, fl: null, pr: null, status: 'pending', ord: 15 },
    ];
    for (const r of seedRows) {
      await sql(
        `INSERT INTO hotel_expenses (event_name, hotel, cost, av_amount, av_currency, paid_amount, paid_currency, staff_hotel, flights, printing, status, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [r.event, r.hotel, r.cost, r.av_a, r.av_c, r.paid_a, r.paid_c, r.sh, r.fl, r.pr, r.status, r.ord]
      );
    }
  }

  const rows = await sql('SELECT COUNT(*) AS c FROM admins');
  if (parseInt(rows[0].c) === 0) {
    const hash = bcrypt.hashSync('admin123', 10);
    await sql(`INSERT INTO admins (username, password_hash, role) VALUES ($1, $2, 'admin')`,
      ['admin', hash]);
    console.log('Default admin created: username=admin password=admin123');
  }

  await sql('ALTER TABLE employees ADD COLUMN IF NOT EXISTS portal_pin TEXT DEFAULT NULL');

  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS cancelled_reason TEXT DEFAULT ''`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS stage_cancelled BOOLEAN NOT NULL DEFAULT false`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS is_flagged BOOLEAN NOT NULL DEFAULT false`);
  // Who the invoice is for, as typed in the invoice window, kept for next time
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS contact_email TEXT DEFAULT ''`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS contact_address TEXT DEFAULT ''`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS invoice_company TEXT DEFAULT ''`);
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS invoice_notes TEXT DEFAULT ''`);
  // The day a payment reminder last went to the client, as marked by the office
  await sql(`ALTER TABLE deals ADD COLUMN IF NOT EXISTS reminded_on DATE`);

  // Single row-level currency for hotel expenses (replaces separate av_currency / paid_currency)
  await sql(`ALTER TABLE hotel_expenses ADD COLUMN IF NOT EXISTS currency TEXT DEFAULT 'USD'`);
  // Migrate: set currency from paid_currency where available
  await sql(`UPDATE hotel_expenses SET currency = paid_currency WHERE currency IS NULL AND paid_currency IS NOT NULL`);

  // Tag pre-existing hotel expenses as 2026 — ONE TIME ONLY.
  // This used to run on every boot, which silently dragged newly added 2027 rows
  // back to 2026 whenever they were saved without a year. The marker table keeps
  // it to a single run so a row's year is only ever changed by the user.
  await sql(`CREATE TABLE IF NOT EXISTS app_migrations (
    name TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  const heYearDone = await sql(`SELECT 1 FROM app_migrations WHERE name = 'hotel_expenses_year_backfill_2026'`);
  if (!heYearDone.length) {
    await sql(`UPDATE hotel_expenses SET event_year = 2026 WHERE event_year IS NULL`);
    await sql(`INSERT INTO app_migrations (name) VALUES ('hotel_expenses_year_backfill_2026') ON CONFLICT DO NOTHING`);
  }

  await sql(`CREATE TABLE IF NOT EXISTS day_off_requests (
  id SERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL,
  request_date DATE NOT NULL,
  is_day_off NUMERIC(3,1) NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending',
  decline_reason TEXT,
  reason TEXT,
  created_at TIMESTAMP DEFAULT NOW(),
  reviewed_at TIMESTAMP,
  reviewed_by TEXT
)`);
  await sql(`ALTER TABLE day_off_requests ADD COLUMN IF NOT EXISTS reason TEXT`);

  // Several rows of one holiday request share a group_id, so it can be edited or cancelled as a whole
  await sql(`ALTER TABLE day_off_requests ADD COLUMN IF NOT EXISTS group_id TEXT`);

  // Staff asking to cancel or move time off that is already approved; the admin answers it
  await sql(`CREATE TABLE IF NOT EXISTS day_off_changes (
    id SERIAL PRIMARY KEY,
    employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    group_key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('cancel','move')),
    old_start DATE NOT NULL,
    old_end DATE NOT NULL,
    new_start DATE,
    new_end DATE,
    new_per_day NUMERIC(3,1),
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
    decline_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_at TIMESTAMPTZ,
    decided_by TEXT
  )`);

  // Probation: set an end date and the review is flagged as due until it is marked done
  await sql(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS probation_end_date DATE`);
  await sql(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS probation_review_done_at DATE`);
  // Full-time or part-time: stated in their employment contract
  await sql(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS working_pattern TEXT NOT NULL DEFAULT 'full-time'`);
  // Also on the contract's cover page: where they work, the country, and their schedule
  // In the office unless the admin says otherwise (the column used to default to remote).
  await sql(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS work_arrangement TEXT NOT NULL DEFAULT 'office'`);
  await sql(`ALTER TABLE employees ALTER COLUMN work_arrangement SET DEFAULT 'office'`);
  // ONE TIME ONLY: everyone added before "In the office" became the default was recorded as
  // remote, whatever the truth. Staff paid in pesos work from the Philippines and stay remote;
  // everyone else still here is put in the office. The few who are remote or hybrid are then
  // set by the admin (Employees, Place of work), and this never runs again to undo that.
  const officeDone = await sql(`SELECT 1 FROM app_migrations WHERE name = 'work_arrangement_office_2026_12'`);
  if (!officeDone.length) {
    await sql(`UPDATE employees SET work_arrangement = 'office'
               WHERE work_arrangement = 'remote' AND active = 1 AND termination_date IS NULL
                 AND NOT (employment_type = 'self_employed' AND currency = 'PHP')`);
    await sql(`INSERT INTO app_migrations (name) VALUES ('work_arrangement_office_2026_12') ON CONFLICT DO NOTHING`);
  }
  await sql(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT ''`);
  await sql(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS work_schedule TEXT NOT NULL DEFAULT ''`);
  // Payroll staff added from now on complete the new starter form at onboarding; the
  // payroll staff already on the system have handed one in, so they are not asked
  await sql(`ALTER TABLE employees ADD COLUMN IF NOT EXISTS starter_form_required BOOLEAN NOT NULL DEFAULT false`);
  // Their answers, encrypted like ID documents (NI number and bank details)
  await sql(`ALTER TABLE employee_onboarding ADD COLUMN IF NOT EXISTS starter_answers TEXT`);

  // First-login onboarding: personal details, an ID document and a signed NDA.
  // Kept apart from `employees` because that table is sent to every logged-in user.
  await sql(`
    CREATE TABLE IF NOT EXISTS employee_onboarding (
      employee_id INT PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
      required BOOLEAN NOT NULL DEFAULT false,
      date_of_birth DATE,
      address TEXT NOT NULL DEFAULT '',
      emergency_contact_name TEXT NOT NULL DEFAULT '',
      emergency_contact_phone TEXT NOT NULL DEFAULT '',
      id_doc_type TEXT,
      id_doc_name TEXT,
      id_doc_data TEXT,
      id_uploaded_at TIMESTAMPTZ,
      nda_text TEXT,
      nda_signed_name TEXT,
      nda_signature TEXT,
      nda_signed_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Company files the onboarding wizard shows and has staff sign: 'nda' (everyone) and
  // 'starter' (the starter sheet payroll staff fill in). Signed copies go in employee_documents.
  await sql(`
    CREATE TABLE IF NOT EXISTS onboarding_templates (
      key TEXT PRIMARY KEY,
      file_name TEXT NOT NULL,
      file_data TEXT NOT NULL,
      file_size INT NOT NULL DEFAULT 0,
      uploaded_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await sql(`ALTER TABLE employee_onboarding ADD COLUMN IF NOT EXISTS starter_done_at TIMESTAMPTZ`);
  await sql(`ALTER TABLE employee_onboarding ADD COLUMN IF NOT EXISTS starter_doc_id INT`);
  await sql(`ALTER TABLE employee_onboarding ADD COLUMN IF NOT EXISTS nda_doc_id INT`);
  await sql(`ALTER TABLE employee_onboarding ADD COLUMN IF NOT EXISTS prompted_at TIMESTAMPTZ`);

  // A contract an admin uploads for one person to sign in their onboarding. Kept apart from
  // employee_documents (files already on record): this is something waiting for a signature.
  // The signed result is filed in employee_documents and linked back by signed_doc_id.
  await sql(`
    CREATE TABLE IF NOT EXISTS employee_contracts (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      file_data TEXT NOT NULL,
      file_size INT NOT NULL DEFAULT 0,
      uploaded_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      signed_at TIMESTAMPTZ,
      signed_name TEXT,
      signed_doc_id INT
    )
  `);
  // A contract can also be made from the Word template: its terms are set when it is
  // sent (fields) and the PDF is produced when they read and sign it (file_data then holds it)
  await sql(`ALTER TABLE employee_contracts ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'upload'`);
  await sql(`ALTER TABLE employee_contracts ADD COLUMN IF NOT EXISTS fields JSONB`);
  await sql(`ALTER TABLE employee_contracts ALTER COLUMN file_data DROP NOT NULL`);
  // When their signed copy was emailed to them (and to which address), and when they were
  // last emailed that it is ready to sign
  await sql(`ALTER TABLE employee_contracts ADD COLUMN IF NOT EXISTS emailed_at TIMESTAMPTZ`);
  await sql(`ALTER TABLE employee_contracts ADD COLUMN IF NOT EXISTS emailed_to TEXT`);
  await sql(`ALTER TABLE employee_contracts ADD COLUMN IF NOT EXISTS invited_at TIMESTAMPTZ`);

  // Formal warnings given to a member of staff; they see them in their portal
  await sql(`
    CREATE TABLE IF NOT EXISTS employee_warnings (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      issued_on DATE NOT NULL DEFAULT CURRENT_DATE,
      level TEXT NOT NULL DEFAULT 'written',
      reason TEXT NOT NULL,
      issued_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // One payslip PDF per person per month, uploaded by an admin
  await sql(`
    CREATE TABLE IF NOT EXISTS employee_payslips (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      pay_year INT NOT NULL,
      pay_month INT NOT NULL CHECK (pay_month BETWEEN 1 AND 12),
      file_name TEXT NOT NULL,
      file_data TEXT NOT NULL,
      file_size INT NOT NULL DEFAULT 0,
      uploaded_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (employee_id, pay_year, pay_month)
    )
  `);

  // What each payslip says, read from the PDF when it is uploaded (payslip-read.js): the
  // Salary page logs the payment from it and works out the months to come (paye.js)
  await sql(`ALTER TABLE employee_payslips ADD COLUMN IF NOT EXISTS figures TEXT`);
  await sql(`ALTER TABLE employee_payslips ADD COLUMN IF NOT EXISTS payment_amount NUMERIC(12,2)`);

  // When a payslip was read (or reading it was tried). Payslips filed before the tracker
  // could read them have neither figures nor this, and are read the next time the Salary
  // page is opened.
  await sql(`ALTER TABLE employee_payslips ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ`);

  // A month set aside on the Salary page: 'later' (still owed, pay it later) or 'none'
  // (nothing is owed for that month). Kept here, not in the browser, so it is the same on
  // every device and can be listed and undone.
  await sql(`
    CREATE TABLE IF NOT EXISTS pay_skips (
      id SERIAL PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      pay_year INT NOT NULL,
      pay_month INT NOT NULL CHECK (pay_month BETWEEN 1 AND 12),
      kind TEXT NOT NULL DEFAULT 'later' CHECK (kind IN ('later', 'none')),
      note TEXT NOT NULL DEFAULT '',
      created_by TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (employee_id, pay_year, pay_month)
    )
  `);

  // The name printed on someone's payslips, when it is not the name the tracker has for them:
  // remembered the first time the Salary page is told whose payslip it is
  await sql(`
    CREATE TABLE IF NOT EXISTS payslip_names (
      name_key TEXT PRIMARY KEY,
      employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // When the Salary page began keeping watch. Months from before it are history, not
  // reminders: the page it replaced only ever asked about the month in hand, so nothing
  // older is dug up the first time the new one opens. Stamped once, the first time this runs.
  await sql(`CREATE TABLE IF NOT EXISTS app_marks (name TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  await sql(`INSERT INTO app_marks (name) VALUES ('salary_reminders_from') ON CONFLICT (name) DO NOTHING`);

  // Every payment added, changed or removed, so "was this always that amount?" has an answer
  await sql(`
    CREATE TABLE IF NOT EXISTS payment_log (
      id SERIAL PRIMARY KEY,
      payment_id INT,
      employee_id INT NOT NULL,
      action TEXT NOT NULL,
      pay_year INT,
      pay_month INT,
      amount NUMERIC(12,2),
      was_year INT,
      was_month INT,
      was_amount NUMERIC(12,2),
      note TEXT NOT NULL DEFAULT '',
      by_name TEXT,
      at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Extra bank holidays an admin adds (other countries, one-offs) and small settings such as the NDA wording
  await sql(`
    CREATE TABLE IF NOT EXISTS bank_holidays (
      id SERIAL PRIMARY KEY,
      holiday_date DATE NOT NULL,
      name TEXT NOT NULL,
      region TEXT NOT NULL DEFAULT 'ALL',
      UNIQUE (holiday_date, region)
    )
  `);
  await sql(`CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '', updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);

  await sql(`CREATE TABLE IF NOT EXISTS emp_notifications (
  id SERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT NOW()
)`);

  await sql(`CREATE TABLE IF NOT EXISTS employee_portfolio_events (
  id SERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL,
  event_name TEXT NOT NULL,
  event_date DATE,
  notes TEXT NOT NULL DEFAULT '',
  added_by TEXT NOT NULL DEFAULT 'employee',
  allocated_by INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`);

  // Accounts page: one sponsor written two ways ("Example Co" and "Example
  // Company Group"), joined by hand. Keys are the page's own name keys.
  await sql(`CREATE TABLE IF NOT EXISTS account_links (
  from_key TEXT PRIMARY KEY,
  to_key TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`);

  // Deals withdrawn by their seller (staff portal) or the office, with the reason. The
  // deal itself leaves the Deal Tracker; this copy lets the office see what
  // went and why, and put it back. `deal` is the whole deals row as it was.
  await sql(`CREATE TABLE IF NOT EXISTS withdrawn_deals (
  id SERIAL PRIMARY KEY,
  deal_id INT,
  company TEXT NOT NULL DEFAULT '',
  amount NUMERIC(14,2),
  currency TEXT NOT NULL DEFAULT 'GBP',
  tax_vat NUMERIC(14,2),
  deal_month TEXT NOT NULL DEFAULT '',
  fiscal_year INT,
  sales_employee_id INT,
  sales_name TEXT NOT NULL DEFAULT '',
  events JSONB NOT NULL DEFAULT '[]',
  deal JSONB NOT NULL DEFAULT '{}',
  reason TEXT NOT NULL DEFAULT '',
  withdrawn_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  office_seen BOOLEAN NOT NULL DEFAULT FALSE
)`);
  // What is left to do for an event, ticked off on the event's own page
  await sql(`CREATE TABLE IF NOT EXISTS event_jobs (
  id SERIAL PRIMARY KEY,
  event_id INT NOT NULL REFERENCES portfolio_events(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  employee_id INT REFERENCES employees(id) ON DELETE SET NULL,
  due_date DATE,
  done_on DATE,
  created_by INT REFERENCES admins(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`);
  await sql(`CREATE INDEX IF NOT EXISTS event_jobs_event_idx ON event_jobs (event_id)`);

  // Set when the office withdrew it from the deal's page: who did ('' = the seller)
  await sql(`ALTER TABLE withdrawn_deals ADD COLUMN IF NOT EXISTS withdrawn_by TEXT NOT NULL DEFAULT ''`);
}

module.exports = { sql, initDb };
