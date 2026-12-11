'use strict';

/**
 * The office's deals spreadsheet, set beside the Deals list.
 *
 * The office keeps its deals in a spreadsheet as well (Month, Company, Paid inc
 * VAT, Deal, Tax/VAT, Date invoice issued, Date paid, Bank, Invoice Number,
 * Notes, Invoice & Agreement Sent, Signature Received, Initials). Bringing a
 * newer copy of it in must never make a second copy of a deal that is already
 * here, so every row is first matched to the deal it already is:
 *
 *   1. the same invoice number;
 *   2. otherwise the same company name on a deal filed under the same year;
 *   3. otherwise a deal of another year with that name, or a name that looks
 *      alike with the same amount -- offered for a person to confirm, never
 *      taken on its own.
 *
 * Nothing is written until a person has seen the plan (planSheet) and said
 * yes to each row. An update only fills in or corrects what the sheet states:
 * a blank cell never wipes what the tracker holds. A person can also bring a
 * sheet in only for the deals that are missing, leaving every deal that is
 * already here exactly as it is (the server's apply step holds to that).
 *
 * A sheet may say which events each deal is for in the office's shorthand
 * ("OPS nyc", "PD BERLIN/LDN"). That is read too (eventHint), to suggest the
 * events of a deal that would be added; a person sees and can change them.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Legal-entity words carry no meaning when telling two companies apart
const LEGAL = new Set(['ltd', 'limited', 'llc', 'llp', 'lp', 'inc', 'incorporated', 'corp', 'corporation', 'co',
  'plc', 'gmbh', 'ag', 'sa', 'sas', 'nv', 'bv', 'pte', 'pty', 'srl', 'spa', 'sarl']);
// Words too common to say that two names are the same company
const COMMON = new Set(['the', 'and', 'of', 'group', 'partners', 'capital', 'management', 'investment', 'investments',
  'bank', 'consulting', 'fund', 'funds', 'advisors', 'advisers', 'global', 'international', 'holdings', 'services',
  'cfo', 'coo', 'nyc', 'ny', 'sf', 'la', 'ops', 'only', 'west', 'east', 'coast', 'europe', 'london', 'new', 'york']);

function normCompany(s) {
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').filter((w) => w && !LEGAL.has(w)).join(' ');
}
const compact = (s) => normCompany(s).replace(/ /g, '');
const keyWords = (s) => normCompany(s).split(' ').filter((w) => w.length > 2 && !COMMON.has(w));
// At most `max` letters added, dropped or changed turn one into the other
function editsApart(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    if (Math.min(...cur) > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}
// One name spelt two ways ("Samplecorp", "Sampel Corp"): a letter apart, or two
// in a long name. Short names are left out, where a letter makes another word.
const nearWord = (a, b) => a.length >= 4 && b.length >= 4 && editsApart(a, b, 1);
const typo = (a, b) => {
  const n = Math.min(a.length, b.length);
  return a !== b && n >= 6 && editsApart(a, b, n >= 10 ? 2 : 1);
};
const normInvoice = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const same = (a, b) => Math.abs((a || 0) - (b || 0)) < 0.005;
const iso = (v) => {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
};

/** "26 - Oct", "26-Oct", "Oct 26", "October 2026", "2026-10" → "26 - Oct"; anything else → '' */
function monthText(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{2})\s*[-–/ ]\s*([A-Za-z]{3})[a-z]*$/);
  if (m) {
    const i = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
    return i >= 0 ? `${m[1]} - ${MONTHS[i]}` : '';
  }
  m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s*[-–/ ]?\s*'?(\d{2}|\d{4})$/);
  if (m) {
    const i = MONTHS.findIndex((x) => x.toLowerCase() === m[1].toLowerCase());
    return i >= 0 ? `${m[2].slice(-2)} - ${MONTHS[i]}` : '';
  }
  m = s.match(/^(\d{4})-(\d{2})/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1].slice(2)} - ${MONTHS[+m[2] - 1]}`;
  return '';
}
const monthYear = (text) => { const m = String(text || '').match(/^(\d{2}) - /); return m ? 2000 + parseInt(m[1], 10) : null; };

/** The year tab a deal sits under: its programme year, else its invoice's year, else its month's. */
function dealYear(d) {
  if (d.fiscal_year) return Number(d.fiscal_year);
  const inv = iso(d.invoice_date);
  if (inv) return Number(inv.slice(0, 4));
  return monthYear(monthText(d.deal_month));
}

const text = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
const money = (v) => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[£$€,\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};

/**
 * One row as the page sends it, checked and tidied. Rows with no company, and
 * the sheet's own total lines, come back as null.
 */
function cleanRow(r) {
  if (!r || typeof r !== 'object') return null;
  const company = text(r.company, 200);
  if (!company || /^(total|totals|remaining|grand total)$/i.test(company)) return null;
  const yes = (v) => (v === true ? true : null);
  return {
    line: Number.isInteger(r.line) ? r.line : null,
    company,
    deal_month: monthText(r.deal_month),
    amount: money(r.amount),
    tax_vat: money(r.tax_vat),
    paid_inc_vat: money(r.paid_inc_vat),
    invoice_date: iso(r.invoice_date),
    paid_date: iso(r.paid_date),
    bank: text(r.bank, 80),
    invoice_number: text(r.invoice_number, 80),
    notes: text(r.notes, 1000),
    invoice_agreement_sent: yes(r.invoice_agreement_sent),
    signature_received: yes(r.signature_received),
    initials: text(r.initials, 12).toUpperCase(),
    // What the sheet's Events column says ("OPS nyc"). Never written over a deal
    // that is here: it only suggests the events of a deal that would be added.
    events_text: text(r.events_text, 300),
    currency: ['GBP', 'USD', 'EUR'].includes(r.currency) ? r.currency : '',
    green: r.green === true,
    unclear_dates: Array.isArray(r.unclear_dates) ? r.unclear_dates.map((x) => text(x, 40)).filter(Boolean).slice(0, 4) : [],
  };
}

const FIELD_LABELS = {
  amount: 'Deal', tax_vat: 'VAT', paid_inc_vat: 'Paid inc VAT', paid_date: 'Date paid', invoice_date: 'Invoice date',
  invoice_number: 'Invoice number', bank: 'Bank', notes: 'Notes', invoice_agreement_sent: 'Invoice and agreement sent',
  signature_received: 'Signature received', initials: 'Initials', deal_month: 'Month',
};

/**
 * A deal that was settled at what was actually paid (someone said "paid in full"
 * to a short payment) keeps that amount when the sheet still shows the larger
 * one with the same payment: bringing the sheet in again must not reopen it.
 */
function keepsSettledAmount(row, d) {
  if (!d || row.amount == null || !(row.amount > num(d.amount))) return false;
  const paid = num(d.paid_inc_vat) || 0;
  const settled = paid > 0 && Math.abs(paid - ((num(d.amount) || 0) + (num(d.tax_vat) || 0))) < 0.5;
  const samePayment = !(row.paid_inc_vat > 0) || same(row.paid_inc_vat, paid);
  return settled && samePayment;
}

/**
 * What the sheet would change on this deal. Only what the sheet states: an
 * empty cell, a zero payment or a "no" never takes anything away.
 */
function changesFor(row, d) {
  const out = [];
  const add = (field, from, to) => out.push({ field, label: FIELD_LABELS[field], from, to });
  if (row.amount != null && row.amount > 0 && !same(row.amount, num(d.amount)) && !keepsSettledAmount(row, d)) add('amount', num(d.amount), row.amount);
  if (row.tax_vat != null && !same(row.tax_vat, num(d.tax_vat) || 0)) add('tax_vat', num(d.tax_vat), row.tax_vat);
  if (row.paid_inc_vat != null && row.paid_inc_vat > 0 && !same(row.paid_inc_vat, num(d.paid_inc_vat) || 0)) add('paid_inc_vat', num(d.paid_inc_vat), row.paid_inc_vat);
  if (row.paid_date && row.paid_date !== iso(d.paid_date)) add('paid_date', iso(d.paid_date), row.paid_date);
  if (row.invoice_date && row.invoice_date !== iso(d.invoice_date)) add('invoice_date', iso(d.invoice_date), row.invoice_date);
  if (row.invoice_number && normInvoice(row.invoice_number) !== normInvoice(d.invoice_number)) add('invoice_number', d.invoice_number || '', row.invoice_number);
  if (row.bank && row.bank.toLowerCase() !== String(d.bank || '').trim().toLowerCase()) add('bank', d.bank || '', row.bank);
  if (row.notes && !String(d.notes || '').toLowerCase().includes(row.notes.toLowerCase())) {
    add('notes', d.notes || '', d.notes ? `${d.notes} · ${row.notes}` : row.notes);
  }
  if (row.invoice_agreement_sent && !d.invoice_agreement_sent) add('invoice_agreement_sent', false, true);
  if (row.signature_received && !d.signature_received) add('signature_received', false, true);
  if (row.initials && !String(d.initials || '').trim()) add('initials', '', row.initials);
  if (row.deal_month && row.deal_month !== monthText(d.deal_month)) add('deal_month', d.deal_month || '', row.deal_month);
  return out;
}

/** Things worth a second look before saying yes, about the deal as it would stand afterwards. */
function warningsFor(row, d) {
  const w = [];
  const amount = row.amount != null && row.amount > 0 && !keepsSettledAmount(row, d) ? row.amount : num(d && d.amount) || 0;
  const vat = row.tax_vat != null ? row.tax_vat : num(d && d.tax_vat) || 0;
  const paid = row.paid_inc_vat != null && row.paid_inc_vat > 0 ? row.paid_inc_vat : num(d && d.paid_inc_vat) || 0;
  const due = amount + vat;
  if (paid > 0 && due - paid > 0.5) w.push({ kind: 'short', paid, due, left: Math.round((due - paid) * 100) / 100, green: row.green, vat });
  if (paid > 0 && paid - due > 0.5 && due > 0) w.push({ kind: 'over', paid, due });
  if (row.green && !(paid > 0)) w.push({ kind: 'green-unpaid' });
  if (d && (d.stage_cancelled || d.cancelled)) w.push({ kind: 'cancelled' });
  for (const u of row.unclear_dates) w.push({ kind: 'unclear-date', text: u });
  return w;
}

function label(d) {
  return { id: d.id, company: d.company || d.title || '', amount: num(d.amount), currency: d.currency || 'GBP',
    deal_month: d.deal_month || '', year: dealYear(d), invoice_number: d.invoice_number || '', cancelled: !!d.stage_cancelled };
}

/**
 * For each sheet row: what it is in the tracker and what bringing it in would do.
 *
 *   status 'new'    -- no deal here looks like it: it would be added
 *          'update' -- it is this deal, and the sheet changes something
 *          'same'   -- it is this deal and nothing differs
 *          'check'  -- one or more deals may be it; a person picks
 *
 * `year` is the year tab the sheet is for: deals filed under it are preferred.
 * Each deal is the match for one row at most.
 */
function planSheet(rawRows, deals, year, events) {
  const rows = (Array.isArray(rawRows) ? rawRows : []).map(cleanRow).filter(Boolean);
  const claimed = new Set();
  const plan = new Array(rows.length);
  const byInvoice = new Map();
  for (const d of deals) {
    const k = normInvoice(d.invoice_number);
    if (k && !byInvoice.has(k)) byInvoice.set(k, d);
  }

  // Invoice numbers first: they are the one thing two deals never share
  rows.forEach((row, i) => {
    const k = normInvoice(row.invoice_number);
    const d = k && byInvoice.get(k);
    if (d && !claimed.has(d.id)) { claimed.add(d.id); plan[i] = { row, deal: d, how: 'invoice' }; }
  });

  // Every deal each remaining row could be, best first
  const pending = [];
  rows.forEach((row, i) => {
    if (plan[i]) return;
    const name = normCompany(row.company), flat = compact(row.company), words = keyWords(row.company);
    const scored = [];
    for (const d of deals) {
      if (claimed.has(d.id)) continue;
      const names = [d.company, d.title].filter(Boolean);
      // The same name, whatever the spaces and stops ("Samplecorp", "Sample Corp.")
      const exact = names.some((n) => normCompany(n) === name || (flat && compact(n) === flat));
      const alike = exact || names.some((n) => {
        const f = compact(n);
        if (f.length >= 4 && flat.length >= 4 && (f.startsWith(flat) || flat.startsWith(f))) return true;
        if (typo(f, flat)) return true;
        const theirs = keyWords(n);
        if (words.some((w) => theirs.includes(w))) return true;
        // Every word a letter apart from one of theirs ("Dane Dema", "Dana Demo
        // Consulting"): with the same amount, enough to ask
        return words.length >= 2 && words.every((w) => theirs.some((t) => t === w || nearWord(w, t)));
      });
      if (!alike) continue;
      const sameAmount = row.amount != null && same(row.amount, num(d.amount));
      const sameYear = year != null && dealYear(d) === Number(year);
      const sameMonth = row.deal_month && row.deal_month === monthText(d.deal_month);
      // A look-alike name alone is not enough to suggest anything
      if (!exact && !sameAmount) continue;
      const score = (exact ? 4 : 1) + (sameAmount ? 3 : 0) + (sameYear ? 2 : 0) + (sameMonth ? 1 : 0) - (d.stage_cancelled ? 1 : 0);
      scored.push({ d, exact, sameAmount, sameYear, sameMonth: !!sameMonth, score });
    }
    scored.sort((a, b) => b.score - a.score || (b.d.id - a.d.id));
    pending.push({ i, row, scored });
  });

  // A row is taken as a deal only when the name is the same, the deal is filed
  // under this year, and no other deal is as close. A deal of another year with
  // the same name is most often last year's edition: offered, never taken.
  // The closest pairs go first, so when a company has two deals in the year, the
  // row with the same amount gets its deal whichever comes first in the sheet.
  const pairs = [];
  for (const p of pending) for (const c of p.scored) if (c.exact && c.sameYear) pairs.push({ p, c });
  pairs.sort((a, b) => b.c.score - a.c.score || a.p.i - b.p.i);
  const undecided = new Set();
  for (const { p, c } of pairs) {
    if (plan[p.i] || undecided.has(p.i) || claimed.has(c.d.id)) continue;
    if (p.scored.some((x) => x !== c && !claimed.has(x.d.id) && x.score >= c.score)) { undecided.add(p.i); continue; }
    claimed.add(c.d.id);
    plan[p.i] = { row: p.row, deal: c.d, how: 'name' };
  }

  // The rest are offered for a person to pick; two rows are never both pointed
  // at the same deal to begin with
  const suggested = new Set();
  for (const p of pending) {
    if (plan[p.i]) continue;
    const left = p.scored.filter((c) => !claimed.has(c.d.id));
    const pick = left.find((c) => c.sameYear && !suggested.has(c.d.id));
    if (pick) suggested.add(pick.d.id);
    plan[p.i] = { row: p.row, candidates: left.slice(0, 3), suggest: pick ? pick.d : null };
  }

  // A row that would be added may still share its name with deals here, or have
  // a name like theirs ("Example & Partners", "Exampel Partners"): one another
  // row of the sheet is matched to, one of another year, or one with another
  // amount. They are listed with it, so a second deal can be told from one
  // written down twice. Sharing one word ("Example Forum") is not enough.
  const matchedTo = new Map();
  for (const p of plan) if (p.deal) matchedTo.set(p.deal.id, p.row.line);
  const within = (a, b) => a.length > 0 && a.every((w) => b.includes(w)) && (a.length >= 2 || b.length === 1);
  const sameName = (row) => {
    const name = normCompany(row.company), flat = compact(row.company), mine = keyWords(row.company);
    if (flat.length < 3) return [];
    const kin = (n) => {
      const f = compact(n), theirs = keyWords(n);
      return f === flat || (f.length >= 5 && flat.length >= 5 && (f.startsWith(flat) || flat.startsWith(f)))
        || typo(f, flat) || within(mine, theirs) || within(theirs, mine);
    };
    const named = (d) => [d.company, d.title].filter(Boolean);
    return deals.filter((d) => named(d).some(kin))
      .sort((a, b) => b.id - a.id).slice(0, 3)
      .map((d) => ({ ...label(d), same_name: named(d).some((n) => normCompany(n) === name || compact(n) === flat),
        row: matchedTo.get(d.id) || null }));
  };
  const hintFor = (row) => (Array.isArray(events) && row.events_text ? { event_hint: eventHint(row.events_text, events, year) } : {});

  return plan.map((p) => {
    const row = p.row;
    if (p.deal) {
      const changes = changesFor(row, p.deal);
      return { line: row.line, row, status: changes.length ? 'update' : 'same', how: p.how, deal: label(p.deal),
        changes, warnings: warningsFor(row, p.deal) };
    }
    if (p.candidates.length) {
      return { line: row.line, row, status: 'check', suggest: p.suggest ? p.suggest.id : null,
        candidates: p.candidates.map((c) => ({ ...label(c.d), exact: c.exact, same_amount: c.sameAmount, same_year: c.sameYear,
          same_month: c.sameMonth, changes: changesFor(row, c.d), warnings: warningsFor(row, c.d) })),
        warnings: warningsFor(row, null), ...hintFor(row) };
    }
    const related = sameName(row);
    return { line: row.line, row, status: 'new', warnings: warningsFor(row, null), ...(related.length ? { related } : {}), ...hintFor(row) };
  });
}

// ─── The sheet's Events column ────────────────────────────────────────────────
// The office writes the events of a deal in shorthand: a series word (OPS, CFO,
// PD, data) and the cities after it, "OPS nyc", "PD BERLIN/LDN", "Ops Miami /
// ops nyc", "OPS MIAMI/NYC data NYC/SF/LDN". A series word holds for the cities
// after it until the next series word; one written after the first cities
// ("SF CFO") is theirs. A city on its own ("BERLIN") names no series.
const SHORT_CITIES = new Map([
  ['new york', 'new york'], ['nyc', 'new york'], ['ny', 'new york'],
  ['london', 'london'], ['ldn', 'london'],
  ['los angeles', 'los angeles'], ['la', 'los angeles'],
  ['san francisco', 'san francisco'], ['sf', 'san francisco'],
  ['miami', 'miami'], ['chicago', 'chicago'], ['chi', 'chicago'],
  ['berlin', 'berlin'], ['amsterdam', 'amsterdam'],
  ['switzerland', 'switzerland'], ['swiss', 'switzerland'], ['zurich', 'switzerland'], ['geneva', 'switzerland'],
  ['luxembourg', 'luxembourg'], ['lux', 'luxembourg'],
]);
// Series ids as in programme-2027.js
const SHORT_SERIES = new Map([
  ['operating partners', 'operating-partners'], ['ops', 'operating-partners'], ['op', 'operating-partners'],
  ['cfo', 'cfo-coo'], ['coo', 'cfo-coo'],
  ['private debt', 'private-debt'], ['pd', 'private-debt'],
  ['data', 'data-tech'], ['ai', 'data-tech'], ['tech', 'data-tech'],
  ['sports', 'sports-investing'], ['sport', 'sports-investing'],
  ['operational fund', 'operational-fund'], ['ofs', 'operational-fund'],
]);

function words(s) {
  return String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean);
}

/** "OPS MIAMI/NYC data SF" → [{ series, city, text: 'OPS MIAMI' }, { …'OPS NYC' }, { …'data SF' }] */
function shorthandEvents(textIn) {
  const raw = words(textIn);
  const low = raw.map((w) => w.toLowerCase());
  const out = [];
  let series = null, seriesText = '';
  for (let i = 0; i < low.length; i++) {
    const two = i + 1 < low.length ? `${low[i]} ${low[i + 1]}` : '';
    const [kind, key, len] = SHORT_SERIES.has(two) ? ['series', SHORT_SERIES.get(two), 2]
      : SHORT_CITIES.has(two) ? ['city', SHORT_CITIES.get(two), 2]
      : SHORT_SERIES.has(low[i]) ? ['series', SHORT_SERIES.get(low[i]), 1]
      : SHORT_CITIES.has(low[i]) ? ['city', SHORT_CITIES.get(low[i]), 1]
      : [null, null, 1];
    const said = raw.slice(i, i + len).join(' ');
    if (kind === 'series') {
      // "SF CFO": the cities before the first series word are its
      if (!series) for (const e of out) { e.series = key; e.text = `${said} ${e.text}`; }
      series = key; seriesText = said;
    } else if (kind === 'city') {
      out.push({ series, city: key, text: series ? `${seriesText} ${said}` : said });
    }
    i += len - 1;
  }
  return out;
}

function eventYear(ev) {
  if (ev.programme_year != null && ev.programme_year !== '') return Number(ev.programme_year);
  const d = iso(ev.event_date);
  return d ? Number(d.slice(0, 4)) : null;
}

// The cities an event is in, from its name and its location
function eventCities(ev) {
  const low = words(`${ev.name || ''} ${ev.location || ''}`).map((w) => w.toLowerCase());
  const found = new Set();
  low.forEach((w, i) => {
    const two = i + 1 < low.length ? `${w} ${low[i + 1]}` : '';
    if (SHORT_CITIES.has(two)) found.add(SHORT_CITIES.get(two));
    if (SHORT_CITIES.has(w)) found.add(SHORT_CITIES.get(w));
  });
  return found;
}

/**
 * The events of `year` that a sheet's Events text names. Each one it names
 * clearly (the only event of that series in that city that year, or the only
 * event in a city given without a series) is `picked`; one that could be
 * several events is in `ask` with them, for a person to choose; one with no
 * event like it that year is in `none`. `events` carry id, name, location,
 * event_date, programme_year and series (as /api/portfolio-events gives them).
 */
function eventHint(textIn, events, year) {
  const pool = (Array.isArray(events) ? events : []).filter((ev) => year == null || eventYear(ev) === Number(year));
  const cities = new Map(pool.map((ev) => [ev.id, eventCities(ev)]));
  const picked = [], ask = [], none = [];
  for (const want of shorthandEvents(textIn)) {
    const inCity = pool.filter((ev) => cities.get(ev.id).has(want.city));
    let hits = want.series ? inCity.filter((ev) => ev.series === want.series) : inCity;
    let sure = true;
    // No event of that series there: what is there is offered, never taken
    if (want.series && !hits.length) { hits = inCity; sure = false; }
    if (hits.length === 1 && sure) { if (!picked.includes(hits[0].id)) picked.push(hits[0].id); }
    else if (hits.length) { if (!ask.some((a) => a.text.toLowerCase() === want.text.toLowerCase())) ask.push({ text: want.text, ids: hits.map((ev) => ev.id) }); }
    else if (!none.some((t) => t.toLowerCase() === want.text.toLowerCase())) none.push(want.text);
  }
  // A choice already settled by a pick elsewhere in the text is not asked again
  return { picked, ask: ask.filter((a) => !a.ids.some((id) => picked.includes(id))), none };
}

function countPlan(items) {
  const c = { new: 0, update: 0, same: 0, check: 0 };
  for (const it of items) c[it.status] += 1;
  return c;
}

module.exports = { planSheet, countPlan, cleanRow, changesFor, warningsFor, normCompany, monthText, dealYear, normInvoice,
  shorthandEvents, eventHint };
