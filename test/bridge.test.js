// Exercises the bridge's routes against a stubbed DB, so the auth guard,
// grouping, matching and payload shapes are verified without Postgres.
process.env.OPS_BRIDGE_KEY = 'test-secret-key';
const express = require('express');
const { createBridgeRouter } = require('../bridge.js');
const { createProgrammeRouter, leaveOutProgrammeEntry, applyConfirmedDates } = require('../programme-routes');

// Two deals for Barings (one per event cycle), one for BlackRock, one cancelled.
const DEAL_ROWS = [
  { id: 1, title: 'Barings — Berlin', company: 'Barings LLC', contact_name: 'Jane Doe',
    amount: '4000.00', currency: 'GBP', stage: 'Won', notes: '', paid_inc_vat: '4800.00',
    tax_vat: '800.00', invoice_date: '2026-02-01', paid_date: '2026-02-14', bank: 'HSBC',
    invoice_number: 'INV-1042', invoice_agreement_sent: true, signature_received: true,
    initials: 'AB', deal_month: 'Feb', fiscal_year: 2026, stage_cancelled: false,
    is_flagged: false, created_at: '2026-01-05T00:00:00Z',
    invoice1_name: 'INV-1042.pdf', invoice2_name: 'INV-1042-signed.pdf',
    events: [
      { event_id: 10, event_name: 'Berlin', event_date: '2026-05-12', location: 'Waldorf Astoria', allocated_amount: '2000.00', package_label: 'Gold' },
      { event_id: 11, event_name: 'CFO Miami', event_date: '2026-09-02', location: 'Four Seasons', allocated_amount: '2000.00', package_label: '' },
    ] },
  { id: 2, title: 'Barings renewal', company: 'Barings', contact_name: '', amount: '1500.00',
    currency: 'GBP', stage: 'Proposal', notes: '', paid_inc_vat: null, tax_vat: null,
    invoice_date: null, paid_date: null, bank: '', invoice_number: '',
    invoice_agreement_sent: false, signature_received: false, initials: '', deal_month: '',
    fiscal_year: 2027, stage_cancelled: false, is_flagged: false,
    created_at: '2026-03-01T00:00:00Z', invoice1_name: null, invoice2_name: null,
    events: [{ event_id: 12, event_name: 'Ops NYC', event_date: '2027-01-20', location: '', allocated_amount: '1500.00', package_label: 'Silver' }] },
  { id: 3, title: 'BlackRock', company: 'BlackRock', contact_name: '', amount: '9000.00',
    currency: 'USD', stage: 'Won', notes: '', paid_inc_vat: '9000.00', tax_vat: '0',
    invoice_date: null, paid_date: null, bank: '', invoice_number: '',
    invoice_agreement_sent: false, signature_received: false, initials: '', deal_month: '',
    fiscal_year: 2026, stage_cancelled: false, is_flagged: false,
    created_at: '2026-01-01T00:00:00Z', invoice1_name: 'BR-agreement.pdf', invoice2_name: null,
    events: [{ event_id: 10, event_name: 'Berlin', event_date: '2026-05-12', location: '', allocated_amount: '9000.00', package_label: '' }] },
  { id: 4, title: 'Barings cancelled', company: 'Barings', contact_name: '', amount: '500.00',
    currency: 'GBP', stage: 'Lost', notes: '', paid_inc_vat: null, tax_vat: null,
    invoice_date: null, paid_date: null, bank: '', invoice_number: '',
    invoice_agreement_sent: false, signature_received: false, initials: '', deal_month: '',
    fiscal_year: 2026, stage_cancelled: true, is_flagged: false,
    created_at: '2026-01-02T00:00:00Z', events: [] },
];

process.env.OPS_BRIDGE_WRITE_KEY = 'test-write-key';

// Mutable state so writes are observable. Deliberately minimal — it models the
// three tables the bridge touches, not Postgres.
const DB = { deals: [...DEAL_ROWS], allocations: [], nextId: 5, events: [
  { id: 10, name: 'Berlin',        event_date: '2026-05-12', location: 'Waldorf', notes: '', producer: '', date_tbc: '', programme_year: null, programme_key: null, deal_count: 2 },
  { id: 11, name: 'CFO Miami',     event_date: '2026-09-02', location: 'Four Seasons', notes: '', producer: '', date_tbc: '', programme_year: null, programme_key: null, deal_count: 1 },
  { id: 12, name: 'Ops NYC',       event_date: '2027-01-20', location: '', notes: '', producer: '', date_tbc: '', programme_year: null, programme_key: null, deal_count: 1 },
  { id: 13, name: 'PD NYC (Womens)', event_date: '2027-04-15', location: '', notes: 'womens', producer: '', date_tbc: '', programme_year: null, programme_key: null, deal_count: 0 },
], nextEventId: 14, settings: {},
  employees: [
    { id: 1, name: 'Chet Sharma', active: 1 },
    { id: 2, name: 'Nawel Corda', active: 1 },
    { id: 3, name: 'Reece Tan', active: 1 },
    { id: 4, name: 'Reece Old', active: 0 },
    { id: 5, name: 'Sam Lee', active: 1 },
    { id: 6, name: 'Sam Park', active: 1 },
  ] };
const sellerName = (d) => (DB.employees.find((e) => e.id === d.sales_employee_id) || {}).name || null;
const EVENT_IDS = [10, 11, 12];

async function q(sql, params = []) {
  // --- app_settings: where the calendar panel remembers what a person chose ---
  if (/FROM app_settings WHERE key = \?/i.test(sql)) {
    const value = DB.settings[params[0]];
    return { rows: value === undefined ? [] : [{ value }] };
  }
  if (/^\s*INSERT INTO app_settings/i.test(sql)) { DB.settings[params[0]] = params[1]; return { rows: [] }; }
  // --- confirmed dates: the listed events that came from the calendar, and the date one of them takes ---
  if (/FROM portfolio_events WHERE programme_key IS NOT NULL/i.test(sql)) {
    return { rows: DB.events.filter((e) => e.programme_key).map(({ id, name, notes, event_date, date_tbc, programme_key }) => ({ id, name, notes, event_date, date_tbc, programme_key })) };
  }
  // --- hotel rows are filed by a typed event name and a year ---
  if (/^\s*UPDATE hotel_expenses SET event_name = \? WHERE event_year = \? AND lower\(btrim\(event_name\)\) = lower\(btrim\(\?\)\)/i.test(sql)) {
    const [name, year, old] = params;
    const hit = (DB.hotels || []).filter((h) => h.event_year === year && String(h.event_name).trim().toLowerCase() === String(old).trim().toLowerCase());
    hit.forEach((h) => { h.event_name = name; });
    return { rows: hit.map((h) => ({ id: h.id })) };
  }
  if (/^\s*UPDATE portfolio_events SET name = \?, notes = \? WHERE id = \? AND programme_key = \?/i.test(sql)) {
    const row = DB.events.find((e) => e.id === params[2] && e.programme_key === params[3]);
    if (!row) return { rows: [] };
    row.name = params[0]; row.notes = params[1];
    return { rows: [{ id: row.id }] };
  }
  if (/^\s*UPDATE portfolio_events SET event_date = \?, date_tbc = \? WHERE id = \? AND programme_key = \?/i.test(sql)) {
    const row = DB.events.find((e) => e.id === params[2] && e.programme_key === params[3]);
    if (!row) return { rows: [] };
    row.event_date = params[0]; row.date_tbc = params[1];
    return { rows: [{ id: row.id }] };
  }
  // --- writes ---
  if (/^\s*SELECT id, name, active FROM employees/i.test(sql)) return { rows: DB.employees };
  if (/^\s*UPDATE deals SET sales_employee_id = /i.test(sql)) {
    const deal = DB.deals.find((d) => d.id === Number(params[params.length - 1]));
    if (deal) deal.sales_employee_id = params.length > 1 ? params[0] : null;
    return { rows: [] };
  }
  if (/^\s*INSERT INTO deals/i.test(sql)) {
    const [title, company, contact_name, amount, currency, stage, notes,
           paid_inc_vat, tax_vat, invoice_date, paid_date, bank, invoice_number,
           , , , deal_month, fiscal_year] = params;
    const row = {
      ...DEAL_ROWS[0], id: DB.nextId++, title, company, contact_name,
      amount: String(amount), currency, stage, notes, paid_inc_vat, tax_vat,
      invoice_date, paid_date, bank, invoice_number, deal_month: deal_month || '', fiscal_year: fiscal_year ?? null,
      stage_cancelled: false, events: [], initials: params[15] || '', sales_employee_id: params[20] ?? null,
    };
    DB.deals.push(row);
    return { rows: [{ id: row.id }] };
  }
  if (/^\s*INSERT INTO deal_events/i.test(sql)) {
    const [deal_id, event_id, allocated_amount, package_label] = params;
    DB.allocations.push({ deal_id, event_id, allocated_amount, package_label });
    const deal = DB.deals.find((d) => d.id === deal_id);
    if (deal) {
      deal.events.push({ event_id, event_name: `Event ${event_id}`, event_date: null,
        location: '', allocated_amount: String(allocated_amount), package_label });
    }
    return { rows: [] };
  }
  if (/^\s*SELECT event_id, package_details FROM deal_events/i.test(sql)) {
    return { rows: DB.allocations.filter((a) => a.deal_id === Number(params[0]) && a.package_details) };
  }
  if (/^\s*DELETE FROM deal_events/i.test(sql)) {
    const [deal_id] = params;
    DB.allocations = DB.allocations.filter((a) => a.deal_id !== deal_id);
    const deal = DB.deals.find((d) => d.id === Number(deal_id));
    if (deal) deal.events = [];
    return { rows: [] };
  }
  if (/^\s*UPDATE deals SET\s+title/i.test(sql)) {
    const id = params[params.length - 1];
    const deal = DB.deals.find((d) => d.id === Number(id));
    if (deal) {
      deal.contact_name = params[2]; deal.amount = String(params[3]);
      deal.currency = params[4]; deal.stage = params[5];
      deal.paid_inc_vat = params[7]; deal.invoice_number = params[12]; deal.initials = params[15];
      if (params[0]) deal.title = params[0];
    }
    return { rows: deal ? [{ id: deal.id }] : [] };
  }
  if (/^\s*UPDATE deals SET invoice(\d)_name = NULL/i.test(sql)) {
    const n = sql.match(/invoice(\d)_name/)[1];
    const deal = DB.deals.find((d) => d.id === Number(params[0]));
    if (deal) { deal[`invoice${n}_name`] = null; deal[`invoice${n}_data`] = null; }
    return { rows: deal ? [{ id: deal.id }] : [] };
  }
  if (/^\s*SELECT invoice(\d)_name AS name, invoice\d_data AS data FROM deals/i.test(sql)) {
    const n = sql.match(/invoice(\d)_name/)[1];
    const deal = DB.deals.find((d) => d.id === Number(params[0]));
    return { rows: deal ? [{ name: deal[`invoice${n}_name`], data: deal[`invoice${n}_data`] }] : [] };
  }
  if (/^\s*UPDATE deals SET invoice\d_name/i.test(sql)) {
    const [name, data, id] = params;
    const deal = DB.deals.find((d) => d.id === Number(id));
    if (deal) { deal.invoice1_name = name; deal.invoice1_data = data; }
    return { rows: deal ? [{ id: deal.id }] : [] };
  }
  // The reconcile read and the bridge's /events read both join deal_events;
  // only the bridge one sums allocations.
  if (/pe\.programme_key,\s*COUNT\(DISTINCT de\.deal_id\)/i.test(sql) && !/allocated_total/i.test(sql)) {
    return { rows: DB.events.map((e) => ({ ...e, deal_count: String(e.deal_count) })) };
  }
  if (/^\s*UPDATE portfolio_events\s+SET name=/i.test(sql)) {
    const [name, event_date, location, producer, date_tbc, programme_year, programme_key, notes, id, year] = params;
    const ev = DB.events.find((e) => e.id === Number(id));
    if (!ev) return { rows: [] };
    // WHERE id=? AND programme_key IS NULL AND COALESCE(programme_year, year(event_date)) = ?
    const evYear = ev.programme_year != null ? Number(ev.programme_year) : (ev.event_date ? Number(String(ev.event_date).slice(0, 4)) : null);
    if (ev.programme_key || evYear !== Number(year)) return { rows: [] };
    Object.assign(ev, { name, event_date, producer, date_tbc, programme_year, programme_key, notes });
    if (!ev.location) ev.location = location;
    return { rows: [{ id: ev.id }] };
  }
  // --- programme merge: three statements, each a no-op when there is nothing left to do ---
  if (/^\s*WITH gone AS \(\s*DELETE FROM deal_events o/i.test(sql)) {
    const [oldId, intoId] = params.map(Number);
    const gone = DB.allocations.filter((a) => Number(a.event_id) === oldId
      && DB.allocations.some((x) => Number(x.event_id) === intoId && x.deal_id === a.deal_id));
    DB.allocations = DB.allocations.filter((a) => !gone.includes(a));
    for (const g of gone) {
      const kept = DB.allocations.find((x) => Number(x.event_id) === intoId && x.deal_id === g.deal_id);
      kept.allocated_amount = Number(kept.allocated_amount) + Number(g.allocated_amount);
      if (!kept.package_label) kept.package_label = g.package_label;
    }
    return { rows: gone.map((g) => ({ deal_id: g.deal_id })) };
  }
  if (/^\s*UPDATE deal_events SET event_id = \? WHERE event_id = \?/i.test(sql)) {
    const [intoId, oldId] = params.map(Number);
    const moved = DB.allocations.filter((a) => Number(a.event_id) === oldId);
    moved.forEach((a) => { a.event_id = intoId; });
    return { rows: moved.map((a) => ({ deal_id: a.deal_id })) };
  }
  if (/^\s*UPDATE portfolio_events\s+SET event_date=\?, date_tbc=\?, location=CASE/i.test(sql)) {
    const [event_date, date_tbc, location, notes, id, programme_key] = params;
    const ev = DB.events.find((e) => e.id === Number(id) && e.programme_key === programme_key);
    if (!ev) return { rows: [] };
    Object.assign(ev, { event_date, date_tbc, notes });
    if (!ev.location) ev.location = location;
    return { rows: [{ id: ev.id }] };
  }
  if (/^\s*DELETE FROM portfolio_events\s+WHERE id = \? AND programme_key IS NULL\s+AND NOT EXISTS/i.test(sql)) {
    const id = Number(params[0]);
    const ev = DB.events.find((e) => e.id === id && !e.programme_key);
    if (!ev || DB.allocations.some((a) => Number(a.event_id) === id)) return { rows: [] };
    DB.events = DB.events.filter((e) => e !== ev);
    return { rows: [{ id }] };
  }
  if (/^\s*UPDATE portfolio_events SET programme_key = NULL/i.test(sql)) {
    const ev = DB.events.find((e) => e.id === Number(params[0]) && e.programme_key);
    if (!ev) return { rows: [] };
    ev.programme_key = null;
    return { rows: [{ id: ev.id }] };
  }
  if (/^\s*INSERT INTO portfolio_events/i.test(sql)) {
    const [name, event_date, location, producer, date_tbc, programme_year, programme_key] = params;
    const ev = { id: DB.nextEventId++, name, event_date, location, notes: '', producer, date_tbc, programme_year, programme_key, deal_count: 0 };
    DB.events.push(ev);
    return { rows: [{ id: ev.id }] };
  }
  if (/SELECT DISTINCT COALESCE\(programme_year, EXTRACT\(YEAR FROM event_date\)::int\) AS y/i.test(sql)) {
    const ids = params.map(Number);
    const ys = new Set(DB.events.filter((e) => ids.includes(e.id)).map((e) =>
      e.programme_year != null ? Number(e.programme_year) : (e.event_date ? Number(String(e.event_date).slice(0, 4)) : null)));
    return { rows: [...ys].map((y) => ({ y })) };
  }
  if (/SELECT id FROM portfolio_events WHERE id IN/i.test(sql)) {
    return { rows: params.filter((p) => EVENT_IDS.includes(Number(p))).map((id) => ({ id })) };
  }
  if (/SELECT id FROM deals WHERE invoice_number/i.test(sql)) {
    const [invoice_number, excludeId] = params;
    const hit = DB.deals.find(
      (d) => d.invoice_number === invoice_number && (excludeId == null || d.id !== Number(excludeId))
    );
    return { rows: hit ? [{ id: hit.id }] : [] };
  }
  if (/^\s*SELECT id FROM deals WHERE id/i.test(sql)) {
    const hit = DB.deals.find((d) => d.id === Number(params[0]));
    return { rows: hit ? [{ id: hit.id }] : [] };
  }
  return readQuery(sql, params);
}

async function readQuery(sql, params = []) {
  if (/FROM deals d/i.test(sql) && /WHERE d\.id/i.test(sql)) {
    const id = Number(params[0] ?? 0);
    const hit = DB.deals.find((d) => d.id === id) || DEAL_ROWS[0];
    return { rows: [{ ...hit, sales_name: sellerName(hit) }] };
  }
  if (/FROM deals d/i.test(sql)) return { rows: DB.deals.map((d) => ({ ...d, sales_name: sellerName(d) })) };
  if (/SELECT\s+\(SELECT COUNT/i.test(sql)) return { rows: [{ deals: 4, events: 3, allocations: 4 }] };
  if (/FROM portfolio_events pe/i.test(sql)) {
    return { rows: [{ id: 10, name: 'Berlin', event_date: '2026-05-12', location: 'Waldorf', notes: '', producer: 'Arj & Leena', date_tbc: 'day', programme_year: 2026, programme_key: null, deal_count: 2, allocated_total: '11000.00', allocated_paid: '11000.00' }] };
  }
  if (/FROM deal_events de/i.test(sql)) {
    return { rows: [{ deal_id: 1, company: 'Barings LLC', currency: 'GBP', stage: 'Won', paid_inc_vat: '4800.00', contact_name: 'Jane Doe', initials: 'JS', allocated_amount: '2000.00', package_label: 'Gold' }] };
  }
  throw new Error('unexpected SQL: ' + sql.slice(0, 60));
}

const app = express();
app.use('/api/bridge', createBridgeRouter({ q, ensureDb: async () => {} }));
app.use('/api/programme', createProgrammeRouter({ q, requireAuth: (req, _res, next) => { req.admin = { id: 1 }; next(); }, requireAdminOrManager: null }));
const server = app.listen(0, async () => {
  const base = `http://127.0.0.1:${server.address().port}/api/bridge`;
  const KEY = { 'x-ops-key': 'test-secret-key' };
  let pass = 0, fail = 0;
  const check = (label, cond, detail) => {
    if (cond) { pass++; console.log(`  ✓ ${label}`); }
    else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ''}`); }
  };

  console.log('\nAuth');
  check('no key → 401', (await fetch(`${base}/ping`)).status === 401);
  check('wrong key → 401', (await fetch(`${base}/ping`, { headers: { 'x-ops-key': 'nope' } })).status === 401);
  check('bearer form accepted', (await fetch(`${base}/ping`, { headers: { authorization: 'Bearer test-secret-key' } })).status === 200);

  console.log('\nMatch: the Barings scenario');
  const m = await (await fetch(`${base}/match?name=Barings`, { headers: KEY })).json();
  const best = m.best;
  check('finds Barings', best?.company?.startsWith('Barings'), JSON.stringify(best?.company));
  check('exact match confidence', best?.exact === true, `confidence ${best?.confidence}`);
  check('groups both live deals, excludes the cancelled one', best?.deal_count === 2, `deal_count ${best?.deal_count}`);
  check('counts the cancelled deal separately', best?.cancelled_count === 1);
  check('rolls up 3 events', best?.event_count === 3, JSON.stringify(best?.events?.map(e => e.event_name)));
  const berlin = best?.events?.find(e => e.event_name === 'Berlin');
  check('Berlin allocation is 2000 (not BlackRock\'s 9000)', berlin?.allocated_amount === 2000, String(berlin?.allocated_amount));
  check('carries the package label', berlin?.package_labels?.includes('Gold'));
  check('GBP total is 5500 contracted', best?.totals?.[0]?.contracted === 5500, JSON.stringify(best?.totals));
  check('paid flagged', best?.has_payment === true);

  console.log('\nMatch: no false positives');
  const br = await (await fetch(`${base}/match?name=BlackRock`, { headers: KEY })).json();
  check('BlackRock resolves to BlackRock', br.best?.company === 'BlackRock', br.best?.company);
  check('BlackRock does not match Barings', !br.matches.some(x => x.company.startsWith('Barings')));
  const none = await (await fetch(`${base}/match?name=Zzyzx%20Holdings`, { headers: KEY })).json();
  check('unknown name → no matches', none.match_count === 0);
  check('blank name → 400', (await fetch(`${base}/match?name=`, { headers: KEY })).status === 400);

  console.log('\nCurrency handling');
  const all = await (await fetch(`${base}/companies`, { headers: KEY })).json();
  const brc = all.find(c => c.company === 'BlackRock');
  check('USD kept separate from GBP', brc?.totals?.length === 1 && brc.totals[0].currency === 'USD');
  const slim = await (await fetch(`${base}/companies?slim=1`, { headers: KEY })).json();
  check('slim carries deal_ids for reconcile', Array.isArray(slim[0]?.events?.[0]?.deal_ids));
  check('slim omits full deal bodies', slim[0]?.deals === undefined);

  console.log('\nOther routes');
  check('deals/:id returns a shaped deal', (await (await fetch(`${base}/deals/1`, { headers: KEY })).json()).invoice_number === 'INV-1042');
  check('events returns numbers not strings', typeof (await (await fetch(`${base}/events`, { headers: KEY })).json())[0].allocated_total === 'number');
  const evs = await (await fetch(`${base}/events`, { headers: KEY })).json();
  check('events carry the producer team', evs[0].producer === 'Arj & Leena', JSON.stringify(evs[0]));
  check('events say when a day is still TBC', evs[0].date_tbc === 'day');
  check('events carry the programme year as a number', evs[0].programme_year === 2026);
  const sponsors = await (await fetch(`${base}/events/10/sponsors`, { headers: KEY })).json();
  check('event sponsors listed', sponsors[0].company === 'Barings LLC');
  check('sponsor carries the signer\'s initials', sponsors[0].initials === 'JS', JSON.stringify(sponsors[0]));

  const WKEY = { 'x-ops-key': 'test-secret-key', 'x-ops-write-key': 'test-write-key', 'content-type': 'application/json' };
  const post = (path, body, headers = WKEY) =>
    fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const patch = (path, body) =>
    fetch(`${base}${path}`, { method: 'PATCH', headers: WKEY, body: JSON.stringify(body) });

  console.log('\nAgreement status');
  const allDeals = await (await fetch(`${base}/deals?include_cancelled=1`, { headers: KEY })).json();
  const byId = Object.fromEntries(allDeals.map((d) => [d.id, d]));
  check('signed when the signature is in', byId[1]?.agreement_status === 'signed', byId[1]?.agreement_status);
  check(
    'need_invoice when nothing is on file',
    byId[2]?.agreement_status === 'need_invoice',
    byId[2]?.agreement_status
  );
  check(
    'awaiting_signature once the agreement is filed',
    byId[3]?.agreement_status === 'awaiting_signature',
    byId[3]?.agreement_status
  );
  check('carries the agreement file name', byId[1]?.agreement_file === 'INV-1042.pdf');

  console.log('\nListing deals');
  const live = await (await fetch(`${base}/deals`, { headers: KEY })).json();
  check('cancelled excluded by default', !live.some((d) => d.cancelled), String(live.length));
  const mine = await (await fetch(`${base}/deals?initials=ab`, { headers: KEY })).json();
  check('filters by initials, case and dots ignored', mine.length === 1 && mine[0].id === 1, JSON.stringify(mine.map((d) => d.id)));
  const chasing = await (await fetch(`${base}/deals?status=need_invoice`, { headers: KEY })).json();
  check('filters by agreement status', chasing.every((d) => d.agreement_status === 'need_invoice') && chasing.length > 0);
  const byCompany = await (await fetch(`${base}/deals?company=${encodeURIComponent('Barings LLC')}`, { headers: KEY })).json();
  check('company filter uses the match key', byCompany.length === 2, JSON.stringify(byCompany.map((d) => d.id)));

  console.log('\nPaging and the portal flag');
  {
    const r = await fetch(`${base}/deals?include_cancelled=1&limit=2&offset=2`, { headers: KEY });
    const page2 = await r.json();
    check('offset pages through the list', page2.length === 2 && r.headers.get('x-total-count') === '4', `${page2.length} / ${r.headers.get('x-total-count')}`);
    check('a deal says whether it came from the staff portal', live.every((d) => d.from_portal === false));
  }

  console.log('\nA key that reads deals and nothing else');
  {
    process.env.OPS_BRIDGE_DEALS_KEY = 'test-deals-key';
    const DKEY = { 'x-ops-key': 'test-deals-key' };
    const get = (path, headers = DKEY) => fetch(`${base}${path}`, { headers });
    const ping = await (await get('/ping')).json();
    check('handshake works and says it is deals only', ping.ok === true && ping.scope === 'deals' && ping.counts.deals === 4 && !('events' in ping.counts), JSON.stringify(ping));
    check('...while the main key still says all', (await (await get('/ping', KEY)).json()).scope === 'all');
    const list = await (await get('/deals?include_cancelled=1')).json();
    check('reads every deal', Array.isArray(list) && list.length === 4, String(list.length));
    check('reads one deal', (await (await get('/deals/1')).json()).invoice_number === 'INV-1042');
    check('bearer form works too', (await get('/deals', { authorization: 'Bearer test-deals-key' })).status === 200);
    for (const path of ['/events', '/events/10/sponsors', '/companies', '/match?name=Barings']) {
      check(`cannot read ${path.split('?')[0]}`, (await get(path)).status === 403);
    }
    const before = DB.deals.length;
    const asDeals = { 'x-ops-key': 'test-deals-key', 'x-ops-write-key': 'test-write-key', 'content-type': 'application/json' };
    check('cannot create a deal, even holding the write key', (await post('/deals', { company: 'Nope Ltd', amount: 1 }, asDeals)).status === 403 && DB.deals.length === before);
    check('cannot change a deal', (await fetch(`${base}/deals/1`, { method: 'PATCH', headers: asDeals, body: JSON.stringify({ amount: 1 }) })).status === 403 && DB.deals.find((d) => d.id === 1).amount === '4000.00');
    check('a wrong key is still refused', (await get('/deals', { 'x-ops-key': 'test-deals-ke' })).status === 401);
    process.env.OPS_BRIDGE_DEALS_KEY = 'test-write-key';
    check('a deals key set to the write key is ignored', (await get('/deals', { 'x-ops-key': 'test-write-key' })).status === 401);
    process.env.OPS_BRIDGE_DEALS_KEY = 'test-secret-key';
    check('a deals key set to the main key gives no narrower access than the main key', (await (await get('/ping', KEY)).json()).scope === 'all');
    const mainKey = process.env.OPS_BRIDGE_KEY;
    delete process.env.OPS_BRIDGE_KEY; process.env.OPS_BRIDGE_DEALS_KEY = 'test-deals-key';
    check('works on its own when the main key is not set', (await get('/deals')).status === 200 && (await get('/ping', KEY)).status === 401);
    process.env.OPS_BRIDGE_KEY = mainKey;
    delete process.env.OPS_BRIDGE_DEALS_KEY;
    check('unset again, it opens nothing', (await get('/deals')).status === 401);
  }

  console.log('\nWrite auth');
  check(
    'write with only the read key → 401',
    (await post('/deals', { company: 'X' }, { ...KEY, 'content-type': 'application/json' })).status === 401
  );
  check(
    'wrong write key → 401',
    (await post('/deals', { company: 'X' }, { ...WKEY, 'x-ops-write-key': 'nope' })).status === 401
  );

  console.log('\nCreating a deal');
  const createRes = await post('/deals', {
    company: 'Apex Group',
    contact_name: 'Sam Patel',
    amount: 9000,
    currency: 'GBP',
    stage: 'Won',
    invoice_number: 'INV-2001',
    paid_inc_vat: 10800,
    tax_vat: 1800,
    invoice_date: '2027-01-15',
    event_packages: [
      { event_id: 10, amount: 5000, package_label: 'Gold' },
      { event_id: 11, amount: 4000, package_label: '' },
    ],
  });
  const created = await createRes.json();
  check('returns 201', createRes.status === 201, String(createRes.status));
  check('deal carries the company', created.company === 'Apex Group', created.company);
  check('both allocations written', created.events?.length === 2, JSON.stringify(created.events));
  check(
    'allocations keep their split',
    created.events?.[0]?.allocated_amount === 5000 && created.events?.[1]?.allocated_amount === 4000,
    JSON.stringify(created.events?.map((e) => e.allocated_amount))
  );
  check('package label preserved', created.events?.[0]?.package_label === 'Gold');
  check('programme year taken from the events (both 2026)', created.fiscal_year === 2026, String(created.fiscal_year));

  const forNext = await (await post('/deals', {
    company: 'Highspring', amount: 40000, currency: 'GBP', stage: 'Won', deal_month: '26 - Sep',
    event_ids: [12],
  })).json();
  check('a deal signed in 2026 for a 2027 event is a 2027 deal', forNext.fiscal_year === 2027, String(forNext.fiscal_year));
  check('...while its signed month stays Sep 2026', forNext.deal_month === '26 - Sep', forNext.deal_month);
  const explicit = await (await post('/deals', {
    company: 'Explicit Ltd', amount: 100, currency: 'GBP', stage: 'Won', fiscal_year: 2028, event_ids: [12],
  })).json();
  check('an explicit programme year wins over the events', explicit.fiscal_year === 2028, String(explicit.fiscal_year));
  const spread = await (await post('/deals', {
    company: 'Spread Ltd', amount: 100, currency: 'GBP', stage: 'Won', event_ids: [10, 12],
  })).json();
  check('events in two years leave the year unset', spread.fiscal_year == null, String(spread.fiscal_year));

  console.log('\nValidation refuses bad writes');
  check('no company → 400', (await post('/deals', { amount: 1 })).status === 400);
  check('unknown stage → 400', (await post('/deals', { company: 'X', stage: 'Bananas' })).status === 400);
  check('negative amount → 400', (await post('/deals', { company: 'X', amount: -5 })).status === 400);
  check(
    'unknown event id → 400',
    (await post('/deals', { company: 'X', event_packages: [{ event_id: 999, amount: 1 }] })).status === 400
  );
  const dupe = await post('/deals', { company: 'Other', invoice_number: 'INV-2001' });
  check('duplicate invoice number → 409', dupe.status === 409, String(dupe.status));

  console.log('\nUpdating a deal');
  const patched = await patch(`/deals/${created.id}`, {
    company: 'Apex Group',
    amount: 9000,
    stage: 'Won',
    paid_inc_vat: 10800,
    paid_date: '2027-02-01',
    event_packages: [{ event_id: 12, amount: 9000, package_label: 'Platinum' }],
  });
  const after = await patched.json();
  check('patch returns 200', patched.status === 200, String(patched.status));
  check('allocations replaced wholesale', after.events?.length === 1, JSON.stringify(after.events));
  check('new allocation is the one sent', after.events?.[0]?.event_id === 12);
  check('missing deal → 404', (await patch('/deals/99999', { amount: 1 })).status === 404);

  console.log('\nWho sold it, by name');
  const named = await (await post('/deals', { company: 'Named Co', sales_name: 'Nawel Corda' })).json();
  check('a deal recorded with a name links the person on the staff list', named.sales_name === 'Nawel Corda' && named.sales_employee_id === 2, JSON.stringify(named));
  check('...and their initials follow', named.initials === 'NC', named.initials);
  const byFirst = await (await patch(`/deals/${named.id}`, { company: 'Named Co', sales_name: 'Reece' })).json();
  check('a first name finds the one current person called it', byFirst.sales_name === 'Reece Tan' && byFirst.initials === 'RT', JSON.stringify(byFirst));
  const twoSams = await patch(`/deals/${named.id}`, { company: 'Named Co', sales_name: 'Sam' });
  check('two people with that first name → 400, asks for the full name', twoSams.status === 400 && /full name/.test((await twoSams.json()).error));
  const nobody = await patch(`/deals/${named.id}`, { company: 'Named Co', sales_name: 'Zed' });
  check('a name not on the staff list → 400', nobody.status === 400 && /staff list/.test((await nobody.json()).error));
  const kept = await (await patch(`/deals/${named.id}`, { company: 'Named Co', amount: 10, initials: 'RT' })).json();
  check('a patch without a name leaves the seller as it is', kept.sales_name === 'Reece Tan', JSON.stringify(kept));
  const listed = await (await fetch(`${base}/deals?seller=${encodeURIComponent('reece tan')}&limit=500`, { headers: KEY })).json();
  check('?seller= filters by name', Array.isArray(listed) && listed.every((d) => d.sales_name === 'Reece Tan') && listed.some((d) => d.id === named.id), JSON.stringify(listed).slice(0, 200));
  const cleared = await (await patch(`/deals/${named.id}`, { company: 'Named Co', sales_name: '' })).json();
  check('an empty name clears the seller and the initials', cleared.sales_name === '' && cleared.initials === '', JSON.stringify(cleared));
  const team = await (await patch(`/deals/${named.id}`, { company: 'Named Co', sales_name: 'Marketing' })).json();
  check('"Marketing" marks the marketing team, not one person', team.sales_name === '' && team.initials === 'MARKETING' && !team.sales_employee_id, JSON.stringify(team));
  const teamNew = await (await post('/deals', { company: 'Team Co', sales_name: 'marketing' })).json();
  check('a new deal can be down to the marketing team', teamNew.initials === 'MARKETING' && !teamNew.sales_employee_id, JSON.stringify(teamNew));

  console.log('\nAttaching an invoice');
  const inv = await post(`/deals/${created.id}/invoice/1`, { name: 'INV-2001.pdf', data: 'JVBERi0x' });
  check('invoice attaches', inv.status === 200 && (await inv.json()).name === 'INV-2001.pdf');
  check(
    'invalid slot → 400',
    (await post(`/deals/${created.id}/invoice/3`, { name: 'a', data: 'b' })).status === 400
  );
  check('missing data → 400', (await post(`/deals/${created.id}/invoice/1`, { name: 'a' })).status === 400);
  const got = await (await fetch(`${base}/deals/${created.id}/invoice/1`, { headers: KEY })).json();
  check('the attached file reads back', got.name === 'INV-2001.pdf' && got.data === 'JVBERi0x', JSON.stringify(got));
  check('removing needs the write key',
    (await fetch(`${base}/deals/${created.id}/invoice/1`, { method: 'DELETE', headers: KEY })).status === 401);
  const rm = await fetch(`${base}/deals/${created.id}/invoice/1`, { method: 'DELETE', headers: WKEY });
  check('the file comes off the deal', rm.status === 200 && (await rm.json()).slot === 1);
  check('...and reads as gone', (await fetch(`${base}/deals/${created.id}/invoice/1`, { headers: KEY })).status === 404);

  console.log('\nProgramme reconcile');
  const pbase = `http://127.0.0.1:${server.address().port}/api/programme/2027`;
  let prog = await (await fetch(pbase)).json();
  check('all 25 confirmed events listed', prog.items.length === 25, String(prog.items.length));
  {
    // The 2027 Events Schedule of December 2026
    const at = (key) => prog.items.find((i) => i.key === key) || {};
    check('the December schedule dates are in',
      at('pd-new-york').date === '2027-04-14' && at('pd-chicago').date === '2027-10-14' &&
      at('sports-london').date === '2027-10-07' && at('sports-new-york').date === '2027-11-09',
      JSON.stringify(['pd-new-york', 'pd-chicago', 'sports-london', 'sports-new-york'].map((k) => at(k).date)));
    check('...and its names', at('pd-chicago').name === '11th Annual Private Debt Chicago' &&
      at('pd-berlin').name === '11th Annual Private Debt Europe - Berlin' &&
      /Women in Private Debt$/.test(at('pd-london').name) && at('ofs-luxembourg').name === '5th Annual Operational Fund Summit Luxembourg');
  }
  const opsNy = prog.items.find((i) => i.key === 'ops-new-york');
  const pdNy  = prog.items.find((i) => i.key === 'pd-new-york');
  const sports = prog.items.find((i) => i.key === 'sports-new-york');
  check('shorthand "Ops NYC" suggested for Operating Partners New York', opsNy?.suggestion?.id === 12, JSON.stringify(opsNy?.suggestion));
  check('"PD NYC (Womens)" suggested for Private Debt New York', pdNy?.suggestion?.id === 13, JSON.stringify(pdNy?.suggestion));
  check('Sports Investing does not steal the PD row', sports?.suggestion == null, JSON.stringify(sports?.suggestion));
  check('the 2026 Berlin row is never suggested', !prog.items.some((i) => i.suggestion?.id === 10));
  check('nothing is applied by merely reading', DB.events.find((e) => e.id === 12).name === 'Ops NYC');

  const applied = await (await fetch(`${pbase}/apply`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decisions: [
      { key: 'ops-new-york', action: 'rename', row_id: 12 },
      { key: 'pd-berlin',    action: 'create' },
      { key: 'sports-new-york', action: 'skip' },
    ] }) })).json();
  const renamed = DB.events.find((e) => e.id === 12);
  check('rename keeps the id and the deals', renamed.name === '3rd Annual Operating Partners New York' && renamed.deal_count === 1, JSON.stringify(renamed));
  check('rename records the old name', /Previously "Ops NYC"/.test(renamed.notes), renamed.notes);
  check('rename links the programme key', renamed.programme_key === '2027:ops-new-york');
  check('rename carries producer and date', renamed.producer === 'Tara & Maryam' && renamed.event_date === '2027-05-19');
  check('create inserts a linked row', DB.events.some((e) => e.programme_key === '2027:pd-berlin' && e.producer === 'Arj & Leena'));
  // The row says 15 April; the confirmed schedule says 14 April. The confirmed day wins.
  const keepDay = await (await fetch(`${pbase}/apply`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decisions: [{ key: 'pd-new-york', action: 'rename', row_id: 13 }] }) })).json();
  const pdNyRow = DB.events.find((e) => e.id === 13);
  check('rename gives the row the confirmed day', keepDay.results[0].outcome === 'renamed' && pdNyRow.event_date === '2027-04-14' && pdNyRow.date_tbc === '', JSON.stringify(pdNyRow));
  check('...and the confirmed name and team', pdNyRow.name === '13th Annual Private Debt New York, in partnership with Women in Private Debt' && pdNyRow.producer === 'Arj & Leena');
  check('skip changes no event', applied.results.find((r) => r.key === 'sports-new-york').outcome === 'skipped' && !DB.events.some((e) => e.programme_key === '2027:sports-new-york'));

  const again = await (await fetch(`${pbase}/apply`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decisions: [{ key: 'ops-new-york', action: 'rename', row_id: 12 }, { key: 'pd-berlin', action: 'create' }] }) })).json();
  check('re-applying is a no-op', again.results.every((r) => r.outcome === 'already-linked'), JSON.stringify(again.results));
  check('no duplicate row from the second create', DB.events.filter((e) => e.programme_key === '2027:pd-berlin').length === 1);
  prog = await (await fetch(pbase)).json();
  check('linked rows report as linked', prog.items.find((i) => i.key === 'ops-new-york').status === 'linked');

  // The guards a client cannot talk its way past.
  const wrongYear = await (await fetch(`${pbase}/apply`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decisions: [{ key: 'pd-chicago', action: 'rename', row_id: 10 }] }) })).json();
  check('a 2026 row cannot be renamed into the 2027 programme', wrongYear.results[0].outcome === 'row-wrong-year', JSON.stringify(wrongYear.results));
  check('...and the 2026 row is untouched', DB.events.find((e) => e.id === 10).name === 'Berlin' && DB.events.find((e) => e.id === 10).programme_key == null);
  const rePoint = await (await fetch(`${pbase}/apply`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decisions: [{ key: 'ops-europe', action: 'rename', row_id: 12 }] }) })).json();
  check('a linked row cannot be re-pointed at another event', rePoint.results[0].outcome === 'row-already-linked', JSON.stringify(rePoint.results));
  check('...and keeps its original key', DB.events.find((e) => e.id === 12).programme_key === '2027:ops-new-york');

  // The list is the one set of events and dates: nobody is shown a listed event
  // measured against the calendar, and there is no button that overwrites one.
  prog = await (await fetch(pbase)).json();
  DB.events.find((e) => e.id === 12).event_date = '2027-06-02';
  DB.events.find((e) => e.id === 12).name = 'Operating Partners NYC, new name';
  const afterEdit = await (await fetch(pbase)).json();
  const edited = afterEdit.items.find((i) => i.key === 'ops-new-york');
  check('an event edited in the list stays linked, with nothing pending', edited.status === 'linked' && !('out_of_date' in edited) && !('out_of_date' in afterEdit.counts), JSON.stringify(Object.keys(edited)));
  check('the calendar cannot overwrite a listed event', (await fetch(`${pbase}/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status === 404 && DB.events.find((e) => e.id === 12).event_date === '2027-06-02');
  check('there is no unlink', (await fetch(`${pbase}/unlink`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ row_id: 12 }) })).status === 404 && DB.events.find((e) => e.id === 12).programme_key === '2027:ops-new-york');
  DB.events.find((e) => e.id === 12).event_date = '2027-05-19';
  DB.events.find((e) => e.id === 12).name = '3rd Annual Operating Partners New York';

  console.log('\nProgramme choices are remembered');
  {
    const sportsNow = afterEdit.items.find((i) => i.key === 'sports-new-york');
    check('a skipped event is marked as left out', sportsNow.status === 'missing' && sportsNow.left_out === true, JSON.stringify(sportsNow.left_out));
    const stillMissing = afterEdit.items.filter((i) => i.status === 'missing');
    check('...and no longer counts as waiting', afterEdit.counts.missing === stillMissing.length - 1 && afterEdit.counts.left_out === 1, JSON.stringify(afterEdit.counts));
    const back = await (await fetch(`${pbase}/apply`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decisions: [{ key: 'sports-new-york', action: 'create' }] }) })).json();
    const afterBack = await (await fetch(pbase)).json();
    check('a left-out event can still be added later', back.results[0].outcome === 'created' && afterBack.items.find((i) => i.key === 'sports-new-york').status === 'linked' && afterBack.counts.left_out === 0, JSON.stringify(afterBack.counts));
    // Deleting a calendar event from the list on purpose leaves it out for good
    const gone = DB.events.findIndex((e) => e.programme_key === '2027:sports-new-york');
    DB.events.splice(gone, 1);
    check('deleting a calendar event leaves it out', await leaveOutProgrammeEntry(q, '2027:sports-new-york') === true);
    const afterDelete = await (await fetch(pbase)).json();
    check('...so it is not offered as missing again', afterDelete.items.find((i) => i.key === 'sports-new-york').left_out === true && afterDelete.counts.left_out === 1);
    check('a key that is not on the calendar is ignored', await leaveOutProgrammeEntry(q, '2027:not-an-event') === false && await leaveOutProgrammeEntry(q, null) === false);
    check('the choices are stored as plain lists', JSON.stringify(JSON.parse(DB.settings.programme_2027_choices)) === JSON.stringify({ left_out: ['sports-new-york'], own_rows: [] }), DB.settings.programme_2027_choices);
  }

  console.log('\nConfirmed dates reach the list by themselves');
  {
    const row12 = DB.events.find((e) => e.id === 12);
    const marks = () => JSON.parse(DB.settings.programme_2027_confirmed || '{}');
    check('an event added through the panel has its confirmed date marked', marks().applied['ops-new-york'] === '2027-05-19|' && marks().applied['pd-berlin'] === '2027-03-18|' && marks().applied['pd-new-york'] === '2027-04-14|', JSON.stringify(marks().applied));
    // A date somebody changes in the list afterwards stays as they set it
    row12.event_date = '2027-06-02';
    check('a date edited in the list afterwards is left alone', (await applyConfirmedDates(q)).length === 0 && row12.event_date === '2027-06-02');

    // A list from before this existed: linked events, nothing marked, one of them on an old date
    delete DB.settings.programme_2027_confirmed;
    row12.event_date = '2027-05-12';
    const pdNyBefore = JSON.stringify(DB.events.find((e) => e.id === 13));
    const made = await applyConfirmedDates(q);
    check('an event on an old date takes its confirmed date', made.length === 1 && made[0].key === 'ops-new-york' && made[0].id === 12 && made[0].from.date === '2027-05-12' && made[0].to.date === '2027-05-19' && row12.event_date === '2027-05-19' && row12.date_tbc === '', JSON.stringify(made));
    check('...its name is not touched', row12.name === '3rd Annual Operating Partners New York' && made[0].name === row12.name);
    check('an event already on its confirmed date is not changed or reported', JSON.stringify(DB.events.find((e) => e.id === 13)) === pdNyBefore);
    check('every listed calendar event is marked, the ones not in the list are not', marks().applied['pd-new-york'] === '2027-04-14|' && marks().applied['pd-berlin'] === '2027-03-18|' && !('dt-europe' in marks().applied), JSON.stringify(marks().applied));
    check('running it again changes nothing', (await applyConfirmedDates(q)).length === 0 && row12.event_date === '2027-05-19');
    row12.event_date = '2027-06-02';
    check('...and a later edit in the list stands', (await applyConfirmedDates(q)).length === 0 && row12.event_date === '2027-06-02');
    row12.event_date = '2027-05-19';

    // What changed is said once, to whoever opens the Portfolio next
    let told = await (await fetch(pbase)).json();
    check('the change is handed to the Portfolio page', told.date_updates.length === 1 && told.date_updates[0].key === 'ops-new-york' && told.date_updates[0].to.date === '2027-05-19', JSON.stringify(told.date_updates));
    check('reading it puts it away', (await fetch(`${pbase}/dates-seen`, { method: 'POST' })).status === 200 && (await (await fetch(pbase)).json()).date_updates.length === 0);
    check('...without forgetting which dates were applied', marks().applied['ops-new-york'] === '2027-05-19|' && (await applyConfirmedDates(q)).length === 0);

    // The calendar only knows the month (November, day TBC): a real day in that month is kept,
    // a day in another month gives way to the confirmed month.
    DB.events.push({ id: 40, name: 'Retreat', event_date: '2027-11-12', location: '', notes: '', producer: '', date_tbc: '', programme_year: 2027, programme_key: '2027:ops-retreat', deal_count: 0 });
    check('a real day is kept when the calendar only confirms the month', (await applyConfirmedDates(q)).length === 0 && DB.events.find((e) => e.id === 40).event_date === '2027-11-12' && marks().applied['ops-retreat'] === '2027-11-01|day');
    const state = marks(); delete state.applied['ops-retreat']; DB.settings.programme_2027_confirmed = JSON.stringify(state);
    DB.events.find((e) => e.id === 40).event_date = '2027-10-12';
    const moved = await applyConfirmedDates(q);
    check('a day in the wrong month gives way to the confirmed month', moved.length === 1 && moved[0].to.date === '2027-11-01' && moved[0].to.tbc === 'day' && DB.events.find((e) => e.id === 40).date_tbc === 'day', JSON.stringify(moved));
    DB.events.splice(DB.events.findIndex((e) => e.id === 40), 1);
    await fetch(`${pbase}/dates-seen`, { method: 'POST' });
  }

  console.log('\nA name the calendar has changed reaches the list by itself');
  {
    const programme = require('../programme-2027');
    const marks = () => JSON.parse(DB.settings.programme_2027_confirmed || '{}');
    const canon = (key) => programme.EVENTS.find((e) => e.key === key);
    const miami = canon('ops-miami'), chicago = canon('cfo-pm-chicago'), sf = canon('cfo-pm-san-francisco');
    check('the calendar says what each renamed event was called', programme.EVENTS.filter((e) => e.was).length === 10 && miami.was.length === 1 && miami.was[0] !== miami.name);
    // In the list from before: one under the calendar's earlier name, one under a name somebody typed,
    // one already called what the calendar now says
    DB.events.push({ id: 61, name: miami.was[0], event_date: miami.date, location: 'Miami, USA', notes: 'Keep this note', producer: miami.producer, date_tbc: '', programme_year: 2027, programme_key: '2027:ops-miami', deal_count: 3 });
    DB.events.push({ id: 62, name: 'Chicago CFO day', event_date: '2027-10-01', location: '', notes: '', producer: chicago.producer, date_tbc: '', programme_year: 2027, programme_key: '2027:cfo-pm-chicago', deal_count: 0 });
    DB.events.push({ id: 63, name: sf.name, event_date: sf.date, location: '', notes: '', producer: sf.producer, date_tbc: '', programme_year: 2027, programme_key: '2027:cfo-pm-san-francisco', deal_count: 0 });
    const ev = (id) => DB.events.find((e) => e.id === id);
    const row12 = ev(12);
    row12.name = 'Our own name for New York';   // not an event the calendar renamed

    const made = await applyConfirmedDates(q);
    const of = (key) => made.filter((m) => m.key === key);
    check('an event under the earlier name takes the new one', ev(61).name === miami.name && of('ops-miami').length === 1 && of('ops-miami')[0].was === miami.was[0] && of('ops-miami')[0].name === miami.name, JSON.stringify(made));
    check('...its notes, date and deals are left as they were', ev(61).notes === 'Keep this note' && ev(61).event_date === miami.date && ev(61).deal_count === 3);
    check('a name somebody typed gives way too, and is kept in the notes', ev(62).name === chicago.name && ev(62).notes === 'Previously "Chicago CFO day"', JSON.stringify(ev(62)));
    check('...and its date change is reported under the new name', of('cfo-pm-chicago').some((m) => m.was === 'Chicago CFO day') && of('cfo-pm-chicago').some((m) => m.to && m.to.date === chicago.date && m.name === chicago.name) && ev(62).event_date === chicago.date, JSON.stringify(of('cfo-pm-chicago')));
    check('an event already called that is not touched or reported', ev(63).name === sf.name && ev(63).notes === '' && of('cfo-pm-san-francisco').length === 0);
    check('an event the calendar did not rename keeps the name it was given', row12.name === 'Our own name for New York' && of('ops-new-york').length === 0);
    check('the names given are remembered', marks().named['ops-miami'] === miami.name && marks().named['cfo-pm-chicago'] === chicago.name && marks().named['cfo-pm-san-francisco'] === sf.name && !('dt-london' in marks().named), JSON.stringify(marks().named));

    const told = (await (await fetch(pbase)).json()).date_updates;
    const tChicago = told.filter((u) => u.key === 'cfo-pm-chicago');
    check('the Portfolio page is told once per event, the name and the date together', told.filter((u) => u.key === 'ops-miami').length === 1 && tChicago.length === 1 && tChicago[0].was === 'Chicago CFO day' && tChicago[0].to.date === chicago.date && tChicago[0].name === chicago.name, JSON.stringify(told));

    check('running it again changes nothing', (await applyConfirmedDates(q)).length === 0 && ev(61).name === miami.name);
    ev(61).name = 'Miami, as we call it';
    check('a name typed afterwards stands', (await applyConfirmedDates(q)).length === 0 && ev(61).name === 'Miami, as we call it');
    await fetch(`${pbase}/dates-seen`, { method: 'POST' });
    check('...also once the note has been read', (await applyConfirmedDates(q)).length === 0 && ev(61).name === 'Miami, as we call it' && marks().named['ops-miami'] === miami.name);

    for (const id of [61, 62, 63]) DB.events.splice(DB.events.findIndex((e) => e.id === id), 1);
    row12.name = '3rd Annual Operating Partners New York';
  }

  console.log('\nHotel rows for a renamed event take the new name too');
  {
    const programme = require('../programme-2027');
    const marks = () => JSON.parse(DB.settings.programme_2027_confirmed || '{}');
    const canon = (key) => programme.EVENTS.find((e) => e.key === key);
    const miami = canon('ops-miami'), london = canon('dt-london'), sf = canon('cfo-pm-san-francisco');
    check('nothing was owed to the Hotels page while it had no such rows', (await applyConfirmedDates(q)).length === 0 && Object.keys(marks().hotels).length === 10, JSON.stringify(marks().hotels));
    // Start again as the live site stands: names in the list already given, hotels never looked at
    const forget = () => { const s = marks(); s.hotels = {}; s.updates = []; DB.settings.programme_2027_confirmed = JSON.stringify(s); };
    forget();
    DB.hotels = [
      { id: 1, event_name: miami.was[0], event_year: 2027, hotel: 'Placeholder Grand' },            // this year's event under the earlier name
      { id: 2, event_name: '  ' + miami.was[0].toUpperCase() + ' ', event_year: 2027, hotel: 'Specimen Palace' },   // the same, typed loosely
      { id: 3, event_name: miami.was[0], event_year: 2026, hotel: 'Last Year Hotel' },              // last year's edition really was called that
      { id: 4, event_name: miami.was[0], event_year: null, hotel: 'No Year Hotel' },                // no year: cannot be told apart
      { id: 5, event_name: 'Miami partners trip', event_year: 2027, hotel: 'Own Name Hotel' },      // a name of somebody's own
      { id: 6, event_name: london.name, event_year: 2027, hotel: 'Already Right Hotel' },           // already called what the calendar says
    ];
    const h = (id) => DB.hotels.find((x) => x.id === id);
    const made = await applyConfirmedDates(q);
    check('this year\'s hotel rows under the earlier name are renamed, however it was typed', h(1).event_name === miami.name && h(2).event_name === miami.name);
    check('...and nothing else on the row moves', h(1).hotel === 'Placeholder Grand' && h(1).event_year === 2027);
    check('last year\'s row, a row with no year and a row under its own name are left alone', h(3).event_name === miami.was[0] && h(4).event_name === miami.was[0] && h(5).event_name === 'Miami partners trip' && h(6).event_name === london.name);
    check('it is reported once for the event, with how many rows', made.length === 1 && made[0].key === 'ops-miami' && made[0].hotels === 2 && made[0].name === miami.name && made[0].was === miami.was[0], JSON.stringify(made));
    const told = (await (await fetch(pbase)).json()).date_updates;
    check('the Portfolio page is told it was the Hotels page that changed', told.length === 1 && told[0].hotels === 2 && told[0].hotels_only === true && !told[0].to, JSON.stringify(told));
    check('every renamed event is marked as done for hotels', Object.keys(marks().hotels).length === 10 && marks().hotels['ops-miami'] === miami.name);
    check('running it again changes nothing', (await applyConfirmedDates(q)).length === 0);
    h(1).event_name = miami.was[0];
    check('a hotel name typed back afterwards stands', (await applyConfirmedDates(q)).length === 0 && h(1).event_name === miami.was[0]);
    await fetch(`${pbase}/dates-seen`, { method: 'POST' });

    // The list's event and its hotel rows renamed at the same start: told as one line
    DB.events.push({ id: 71, name: sf.was[0], event_date: sf.date, location: '', notes: '', producer: sf.producer, date_tbc: '', programme_year: 2027, programme_key: '2027:cfo-pm-san-francisco', deal_count: 0 });
    DB.hotels.push({ id: 7, event_name: sf.was[0], event_year: 2027, hotel: 'Example Bay Hotel' });
    { const s = marks(); delete s.named['cfo-pm-san-francisco']; delete s.hotels['cfo-pm-san-francisco']; DB.settings.programme_2027_confirmed = JSON.stringify(s); }
    const both = await applyConfirmedDates(q);
    check('an event and its hotel row renamed together are one note', both.length === 1 && both[0].was === sf.was[0] && both[0].hotels === 1 && !both[0].hotels_only && DB.events.find((e) => e.id === 71).name === sf.name && h(7).event_name === sf.name, JSON.stringify(both));
    await fetch(`${pbase}/dates-seen`, { method: 'POST' });
    DB.events.splice(DB.events.findIndex((e) => e.id === 71), 1);
    DB.hotels = [];
  }

  console.log('\nProgramme dates as the driver returns them');
  {
    const programme = require('../programme-2027');
    // Neon hands a DATE column back as a JavaScript Date; the reconciler must
    // still see the row as a 2027 row and suggest it.
    const asDates = programme.reconcile([
      { id: 90, name: 'OPS Miami', event_date: new Date('2027-02-01T00:00:00Z'), location: '', producer: '', date_tbc: '', programme_year: null, programme_key: null, deal_count: 2 },
      { id: 91, name: '3rd Annual Operating Partners Miami', event_date: new Date('2027-02-25T00:00:00Z'), location: 'Miami, USA', producer: 'Gio & Karam', date_tbc: '', programme_year: 2027, programme_key: '2027:ops-miami', deal_count: 0 },
    ]);
    const miami = asDates.find((i) => i.key === 'ops-miami');
    check('a Date-typed 2027 row is still a candidate', miami.status === 'linked' && miami.duplicate?.id === 90, JSON.stringify(miami.duplicate));
    check('rowYear reads a Date object', programme.rowYear({ event_date: new Date('2027-04-15T00:00:00Z') }) === 2027);
    check('isoDate handles Date, ISO string and rubbish', programme.isoDate(new Date('2027-04-15T00:00:00Z')) === '2027-04-15' && programme.isoDate('2027-04-15T00:00:00.000Z') === '2027-04-15' && programme.isoDate('soon') === null);
    // The reconcile read itself asks Postgres for text, so the route never
    // depends on the driver's parsing.
    check('the reconcile read asks for the date as text', /to_char\(pe\.event_date, 'YYYY-MM-DD'\) AS event_date/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'programme-routes.js'), 'utf8')));
  }

  console.log('\nProgramme merge');
  const decide = async (decisions) => (await fetch(`${pbase}/apply`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decisions }) })).json();
  // The state a panel user can end up in: the confirmed event was created
  // rather than renamed, so the old shorthand row still sits beside it with
  // the deals on it.
  DB.events.push({ id: 30, name: 'OPS NYC', event_date: '2027-05-20', location: 'Convene', notes: '', producer: '', date_tbc: '', programme_year: null, programme_key: null, deal_count: 2 });
  DB.allocations.push(
    { deal_id: 2, event_id: 12, allocated_amount: 1500, package_label: 'Silver' },   // already on the linked row
    { deal_id: 2, event_id: 30, allocated_amount: 500, package_label: '' },          // ...and on the old one too
    { deal_id: 3, event_id: 30, allocated_amount: 2000, package_label: 'Gold' },
  );
  const sumAlloc = () => DB.allocations.reduce((a, x) => a + Number(x.allocated_amount), 0);
  const allocBefore = sumAlloc();
  prog = await (await fetch(pbase)).json();
  const opsNyLinked = prog.items.find((i) => i.key === 'ops-new-york');
  check('an older row beside a linked event is offered as its duplicate', opsNyLinked.status === 'linked' && opsNyLinked.duplicate?.id === 30, JSON.stringify(opsNyLinked.duplicate));
  check('...and counted', prog.counts.duplicates === 1, String(prog.counts.duplicates));
  check('...and not also suggested as a rename for another event', !prog.items.some((i) => i.suggestion?.id === 30));
  check('reading changes nothing', DB.events.some((e) => e.id === 30) && sumAlloc() === allocBefore);

  // "No, a different event": both stay, and the question is not asked again...
  const apart = (await decide([{ key: 'ops-new-york', action: 'leave', row_id: 30 }])).results[0];
  prog = await (await fetch(pbase)).json();
  check('telling two events apart keeps both', apart.outcome === 'left' && DB.events.some((e) => e.id === 30) && DB.events.some((e) => e.id === 12) && sumAlloc() === allocBefore, JSON.stringify(apart));
  check('...and that row is not offered as anything again', prog.counts.duplicates === 0 && !prog.items.some((i) => i.duplicate?.id === 30 || i.suggestion?.id === 30), JSON.stringify(prog.counts));
  // ...until someone changes their mind (here, by clearing what was remembered)
  DB.settings.programme_2027_choices = JSON.stringify({ left_out: JSON.parse(DB.settings.programme_2027_choices).left_out, own_rows: [] });

  const merged = await decide([{ key: 'ops-new-york', action: 'merge', row_id: 30 }]);
  const mergeRes = merged.results[0];
  check('merge reports what moved', mergeRes.outcome === 'merged' && mergeRes.id === 12 && mergeRes.from_id === 30 && mergeRes.deals_moved === 2, JSON.stringify(mergeRes));
  check('the old row is gone', !DB.events.some((e) => e.id === 30));
  const survivor = DB.events.find((e) => e.id === 12);
  check('the linked row keeps its id, name and key', survivor.programme_key === '2027:ops-new-york' && survivor.name === '3rd Annual Operating Partners New York');
  const d2 = DB.allocations.filter((a) => a.deal_id === 2);
  check('a deal on both rows becomes one allocation with the amounts added', d2.length === 1 && Number(d2[0].event_id) === 12 && Number(d2[0].allocated_amount) === 2000 && d2[0].package_label === 'Silver', JSON.stringify(d2));
  const d3 = DB.allocations.find((a) => a.deal_id === 3);
  check('a deal only on the old row moves as it is', Number(d3.event_id) === 12 && Number(d3.allocated_amount) === 2000 && d3.package_label === 'Gold', JSON.stringify(d3));
  check('not a penny lost or invented', sumAlloc() === allocBefore, `${sumAlloc()} vs ${allocBefore}`);
  check('the survivor keeps its confirmed date and its own location', survivor.event_date === '2027-05-19' && survivor.date_tbc === '' && survivor.location === 'New York, USA', JSON.stringify(survivor));
  check('...and remembers the old name', /Merged "OPS NYC" \(#30, 2 deals\)/.test(survivor.notes), survivor.notes);
  check('applying the same merge again finds nothing to do', (await decide([{ key: 'ops-new-york', action: 'merge', row_id: 30 }])).results[0].outcome === 'row-not-found');
  check('no repeat of the merge note', (survivor.notes.match(/Merged "OPS NYC"/g) || []).length === 1, survivor.notes);

  // The confirmed entry only says "May TBC"; the old row knew it was the 5th.
  const createdMiami = (await decide([{ key: 'cfo-pm-miami', action: 'create' }])).results[0];
  DB.events.push({ id: 31, name: 'CFO/COO Private Markets Miami', event_date: '2027-05-05', location: '', notes: '', producer: '', date_tbc: '', programme_year: null, programme_key: null, deal_count: 1 });
  DB.allocations.push({ deal_id: 4, event_id: 31, allocated_amount: 3000, package_label: '' });
  prog = await (await fetch(pbase)).json();
  check('the shorthand Miami row is the created event\'s duplicate', prog.items.find((i) => i.key === 'cfo-pm-miami').duplicate?.id === 31);
  const miami = (await decide([{ key: 'cfo-pm-miami', action: 'merge', row_id: 31 }])).results[0];
  const miamiRow = DB.events.find((e) => e.id === createdMiami.id);
  // The calendar now confirms 6 May, so the confirmed day wins over the older row's 5 May
  check('merge takes the calendar\'s confirmed day', miami.outcome === 'merged' && miamiRow.event_date === '2027-05-06' && miamiRow.date_tbc === '', JSON.stringify(miamiRow));
  check('...and its deal came with it', Number(DB.allocations.find((a) => a.deal_id === 4).event_id) === createdMiami.id);

  const guards = await decide([
    { key: 'pd-london', action: 'merge', row_id: 11 },       // pd-london has no linked row
    { key: 'cfo-pm-miami', action: 'merge', row_id: 11 },    // row 11 is a 2026 row
    { key: 'cfo-pm-miami', action: 'merge', row_id: 12 },    // row 12 is itself linked
  ]);
  check('merging into an event with no linked row is refused', guards.results[0].outcome === 'not-linked', JSON.stringify(guards.results[0]));
  check('a 2026 row is never merged into the 2027 programme', guards.results[1].outcome === 'row-wrong-year' && DB.events.some((e) => e.id === 11), JSON.stringify(guards.results[1]));
  check('a linked row is never merged away', guards.results[2].outcome === 'row-already-linked' && DB.events.some((e) => e.id === 12), JSON.stringify(guards.results[2]));

  // ── Day-off allowance, pro-rated to the months employed ──
  const { allowanceFor } = require('../allowance');
  const al = (start, end, year, type = 'payroll') => allowanceFor({ employment_type: type, start_date: start, termination_date: end }, year);
  check('a full year on payroll is 20 days', al('2024-01-10', null, 2026) === 20);
  check('starting 12 May counts half of May: 7.5 months = 12.5 days', al('2026-05-12', null, 2026) === 12.5, al('2026-05-12', null, 2026));
  check('starting 1 May is 8 months, rounded to the half day', al('2026-05-01', null, 2026) === 13.5, al('2026-05-01', null, 2026));
  check('starting late in a month skips that month', al('2026-05-25', null, 2026) === 11.5, al('2026-05-25', null, 2026));
  check('leaving mid-year pro-rates too', al('2024-01-01', '2026-06-15', 2026) === 9, al('2024-01-01', '2026-06-15', 2026));
  check('no allowance in a year before they start', al('2027-01-05', null, 2026) === 0);
  check('a start date given as a Date works', al(new Date('2026-05-12T00:00:00Z'), null, '2026') === 12.5);
  check('self-employed pro-rate from 5 days', al('2026-07-01', null, 2026, 'self_employed') === 2.5, al('2026-07-01', null, 2026, 'self_employed'));

  console.log(`\n${pass} passed, ${fail} failed`);
  server.close();
  process.exit(fail ? 1 : 0);
});
