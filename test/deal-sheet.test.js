'use strict';
// The deals spreadsheet set beside the Deals list: every row is matched to the
// deal it already is before anything would be added, and an update only fills
// in or corrects what the sheet states. Made-up companies throughout.
const assert = require('assert');
const { planSheet, countPlan, cleanRow, changesFor, normCompany, monthText, dealYear, normInvoice } = require('../deal-sheet');

// Reading the sheet's cells
assert.strictEqual(monthText('26-Oct'), '26 - Oct');
assert.strictEqual(monthText('26 - Oct'), '26 - Oct');
assert.strictEqual(monthText('25-May'), '25 - May');
assert.strictEqual(monthText('Oct-26'), '26 - Oct');
assert.strictEqual(monthText('October 2026'), '26 - Oct');
assert.strictEqual(monthText('2026-10'), '26 - Oct');
assert.strictEqual(monthText('next spring'), '');
assert.strictEqual(normCompany('Example Partners Ltd.'), 'example partners');
assert.strictEqual(normCompany('Sample & Co'), 'sample and');
assert.strictEqual(normInvoice('inv-0042 '), 'INV0042');
assert.strictEqual(dealYear({ fiscal_year: 2027, deal_month: '26 - Oct' }), 2027, 'the year tab wins over the signed month');
assert.strictEqual(dealYear({ deal_month: '26 - Oct' }), 2026);

assert.strictEqual(cleanRow({ company: 'Total' }), null, 'the sheet\'s total line is not a deal');
assert.strictEqual(cleanRow({ company: '  ' }), null);
const c = cleanRow({ line: 4, company: ' Demo  Group ', amount: '£12,000.00', tax_vat: '2,400', invoice_agreement_sent: true,
  signature_received: 'yes', initials: 'ab', currency: 'XYZ', invoice_date: '2026-10-28', paid_date: 'soon' });
assert.strictEqual(c.company, 'Demo Group');
assert.strictEqual(c.amount, 12000);
assert.strictEqual(c.tax_vat, 2400);
assert.strictEqual(c.invoice_agreement_sent, true);
assert.strictEqual(c.signature_received, null, 'only a real yes counts');
assert.strictEqual(c.initials, 'AB');
assert.strictEqual(c.currency, '');
assert.strictEqual(c.invoice_date, '2026-10-28');
assert.strictEqual(c.paid_date, null);

// The deals already in the tracker
const DEALS = [
  { id: 1, title: 'Example Partners', company: 'Example Partners', amount: '10000.00', currency: 'GBP', tax_vat: '2000', paid_inc_vat: null,
    paid_date: null, bank: '', invoice_number: 'INV-7001', invoice_date: '2026-10-01', notes: '', invoice_agreement_sent: true,
    signature_received: false, initials: 'JE', deal_month: '26 - Sep', fiscal_year: 2027, stage_cancelled: false },
  { id: 2, title: 'Sample Holdings', company: 'Sample Holdings Ltd', amount: '5000', currency: 'GBP', tax_vat: '1000', paid_inc_vat: '6000',
    paid_date: '2026-11-02', bank: 'Wise', invoice_number: '', invoice_date: null, notes: 'Two events', invoice_agreement_sent: true,
    signature_received: true, initials: 'JE', deal_month: '26 - Oct', fiscal_year: 2027, stage_cancelled: false },
  // Last year's edition of a company that is back this year
  { id: 3, title: 'Demo Group', company: 'Demo Group', amount: '8000', currency: 'GBP', tax_vat: '1600', paid_inc_vat: '9600',
    paid_date: '2026-03-01', bank: 'Wise', invoice_number: 'INV-6001', invoice_date: '2026-02-01', notes: '', invoice_agreement_sent: true,
    signature_received: true, initials: 'KL', deal_month: '25 - Nov', fiscal_year: 2026, stage_cancelled: false },
  // Two deals of the same company this year: which row is which is a person's call
  { id: 4, title: 'Example Forum', company: 'Example Forum Leeds', amount: '3000', currency: 'GBP', tax_vat: '600', paid_inc_vat: null,
    paid_date: null, bank: '', invoice_number: '', invoice_date: null, notes: '', invoice_agreement_sent: false,
    signature_received: false, initials: '', deal_month: '26 - Aug', fiscal_year: 2027, stage_cancelled: false },
  { id: 5, title: 'Example Forum', company: 'Example Forum Leeds', amount: '3000', currency: 'GBP', tax_vat: '600', paid_inc_vat: null,
    paid_date: null, bank: '', invoice_number: '', invoice_date: null, notes: '', invoice_agreement_sent: false,
    signature_received: false, initials: '', deal_month: '26 - Aug', fiscal_year: 2027, stage_cancelled: false },
  // A cancelled deal under a look-alike name
  { id: 6, title: 'Northwind Advisory', company: 'Northwind Advisory', amount: '4000', currency: 'USD', tax_vat: '0', paid_inc_vat: null,
    paid_date: null, bank: '', invoice_number: '', invoice_date: null, notes: '', invoice_agreement_sent: false,
    signature_received: false, initials: '', deal_month: '26 - Jul', fiscal_year: 2027, stage_cancelled: true },
];

const ROWS = [
  // 1: same invoice number, now paid (green), with a different spelling of the name
  { line: 5, company: 'Example Partners LLP', amount: 10000, tax_vat: 2000, paid_inc_vat: 12000, paid_date: '2026-11-20',
    bank: 'Wise', invoice_number: 'inv 7001', green: true, deal_month: '26 - Sep' },
  // 2: same name, same year, nothing new except a note
  { line: 6, company: 'Sample Holdings', amount: 5000, tax_vat: 1000, paid_inc_vat: 6000, paid_date: '2026-11-02', bank: 'wise',
    notes: 'Two events', invoice_agreement_sent: true, signature_received: true, deal_month: '26-Oct' },
  // 3: back this year: last year's deal is offered, never taken by itself
  { line: 7, company: 'Demo Group', amount: 9000, tax_vat: 1800, deal_month: '26 - Nov' },
  // 4 and 5: two rows for the two forum deals
  { line: 8, company: 'Example Forum Leeds', amount: 3000, tax_vat: 600, deal_month: '26 - Aug', initials: 'MN' },
  { line: 9, company: 'Example Forum Leeds', amount: 3000, tax_vat: 600, deal_month: '26 - Aug' },
  // 6: a brand-new company, paid short of the full amount
  { line: 10, company: 'Fresh Ventures', amount: 7000, tax_vat: 1400, paid_inc_vat: 8000, paid_date: '2026-12-01', green: true },
  // 7: look-alike of the cancelled deal with the same amount
  { line: 11, company: 'Northwind', amount: 4000 },
  // 8: the sheet's total line
  { line: 12, company: 'TOTAL', amount: 99999 },
];

const plan = planSheet(ROWS, DEALS, 2027);
const at = (line) => plan.find((p) => p.line === line);
assert.strictEqual(plan.length, 7, 'the total line is left out');

let p = at(5);
assert.strictEqual(p.status, 'update');
assert.strictEqual(p.how, 'invoice');
assert.strictEqual(p.deal.id, 1);
assert.deepStrictEqual(p.changes.map((x) => x.field).sort(), ['bank', 'paid_date', 'paid_inc_vat']);
assert.strictEqual(p.changes.find((x) => x.field === 'paid_inc_vat').to, 12000);
assert.ok(!p.changes.some((x) => x.field === 'invoice_number'), 'an invoice number written differently is the same number');
assert.deepStrictEqual(p.warnings, [], 'paid in full: nothing to warn about');

p = at(6);
assert.strictEqual(p.status, 'same', 'nothing differs: no update');
assert.strictEqual(p.deal.id, 2);

p = at(7);
assert.strictEqual(p.status, 'check', 'a deal of another year is offered, not taken');
assert.deepStrictEqual(p.candidates.map((x) => x.id), [3]);
assert.strictEqual(p.suggest, null, 'and not suggested: last year\'s edition is most often not this one');

// Two deals equally close: neither is taken by itself, both are offered
p = at(8);
assert.strictEqual(p.status, 'check');
assert.deepStrictEqual(p.candidates.map((x) => x.id).sort(), [4, 5]);
assert.ok(p.suggest === 4 || p.suggest === 5);
assert.strictEqual(at(9).status, 'check');
assert.ok(at(9).suggest === 4 || at(9).suggest === 5);
assert.notStrictEqual(at(8).suggest, at(9).suggest, 'two rows are not both pointed at one deal');

p = at(10);
assert.strictEqual(p.status, 'new');
const short = p.warnings.find((w) => w.kind === 'short');
assert.ok(short, 'paid less than the deal and its VAT');
assert.strictEqual(short.left, 400);
assert.strictEqual(short.green, true);

p = at(11);
assert.strictEqual(p.status, 'check', 'a look-alike name with the same amount is only offered');
assert.deepStrictEqual(p.candidates.map((x) => x.id), [6]);
assert.ok(p.candidates[0].warnings.some((w) => w.kind === 'cancelled'));

assert.deepStrictEqual(countPlan(plan), { new: 1, update: 1, same: 1, check: 4 });

// A look-alike name without the same amount is not even offered
const lone = planSheet([{ line: 2, company: 'Northwind', amount: 1234 }], DEALS, 2027);
assert.strictEqual(lone[0].status, 'new');

// One deal is the match for one row at most: the second identical row is not given it again
const twice = planSheet([
  { line: 2, company: 'Sample Holdings', amount: 5000 },
  { line: 3, company: 'Sample Holdings', amount: 5000 },
], DEALS, 2027);
assert.strictEqual(twice[0].deal.id, 2);
assert.ok(twice[1].status === 'new', 'the second row has no deal left to be');

// A blank or zero cell never takes anything away; "no" never un-ticks
const kept = changesFor(
  cleanRow({ company: 'Sample Holdings', amount: null, tax_vat: null, paid_inc_vat: 0, bank: '', notes: '', invoice_agreement_sent: false, initials: 'ZZ' }),
  DEALS[1]);
assert.deepStrictEqual(kept, [], 'initials already set are kept as they are');

// A note the deal does not have yet is added to what is there
const noted = changesFor(cleanRow({ company: 'Sample Holdings', notes: 'Paid by card' }), DEALS[1]);
assert.deepStrictEqual(noted, [{ field: 'notes', label: 'Notes', from: 'Two events', to: 'Two events · Paid by card' }]);

// Under another year, the same sheet row matches the deal filed there
const lastYear = planSheet([{ line: 2, company: 'Demo Group', amount: 8000, tax_vat: 1600 }], DEALS, 2026);
assert.strictEqual(lastYear[0].status, 'same');
assert.strictEqual(lastYear[0].deal.id, 3);

// Settled at what was paid ("paid in full" to a short payment): the sheet's larger
// amount with the same payment does not reopen it; a different payment does
const settled = { ...DEALS[1], amount: '4800', tax_vat: '1000', paid_inc_vat: '5800' };
const again = planSheet([{ line: 2, company: 'Sample Holdings', amount: 5000, tax_vat: 1000, paid_inc_vat: 5800 }], [settled], 2027);
assert.strictEqual(again[0].status, 'same', JSON.stringify(again[0].changes));
assert.deepStrictEqual(again[0].warnings, [], 'and nothing shows as owed');
const more = planSheet([{ line: 2, company: 'Sample Holdings', amount: 5000, tax_vat: 1000, paid_inc_vat: 6000 }], [settled], 2027);
assert.deepStrictEqual(more[0].changes.map((x) => x.field).sort(), ['amount', 'paid_inc_vat']);
const lower = changesFor(cleanRow({ company: 'Sample Holdings', amount: 4000 }), settled);
assert.deepStrictEqual(lower.map((x) => x.field), ['amount'], 'a smaller amount is still offered');

// A company with two deals in the year, the new one first in the sheet: the row with
// the same amount gets the deal that is here, and the other is new
const one = [{ ...DEALS[1], id: 20 }];
const order = planSheet([
  { line: 2, company: 'Sample Holdings', amount: 2500 },
  { line: 3, company: 'Sample Holdings', amount: 5000 },
], one, 2027);
assert.strictEqual(order[0].status, 'new', JSON.stringify(order[0]));
assert.strictEqual(order[1].deal.id, 20);
assert.deepStrictEqual(order[1].changes.filter((x) => x.field === 'amount'), []);

// ─── The sheet's Events column ───────────────────────────────────────────────
const { shorthandEvents, eventHint } = require('../deal-sheet');

// Kept as written, and never a change to a deal that is here
const ev = cleanRow({ company: 'Sample Holdings', events_text: '  OPS   nyc ', amount: 5000 });
assert.strictEqual(ev.events_text, 'OPS nyc');
assert.strictEqual(cleanRow({ company: 'Sample Holdings', events_text: 'x'.repeat(400) }).events_text.length, 300);
assert.deepStrictEqual(changesFor(cleanRow({ company: 'Sample Holdings', amount: 5000, tax_vat: 1000, events_text: 'CFO SF' }), DEALS[1]), [],
  'what the Events column says changes nothing on a deal that is here');

// The office's shorthand: a series word holds for the cities after it
const said = (t) => shorthandEvents(t).map((x) => `${x.series || '-'}@${x.city}`);
assert.deepStrictEqual(said('OPS nyc'), ['operating-partners@new york']);
assert.deepStrictEqual(said('Ops Miami / ops nyc'), ['operating-partners@miami', 'operating-partners@new york']);
assert.deepStrictEqual(said('OPS MIAMI/NYC data NYC/SF/LDN'),
  ['operating-partners@miami', 'operating-partners@new york', 'data-tech@new york', 'data-tech@san francisco', 'data-tech@london']);
assert.deepStrictEqual(said('SF CFO'), ['cfo-coo@san francisco'], 'a series word after the first cities is theirs');
assert.deepStrictEqual(said('MIAMI NYC LA'), ['-@miami', '-@new york', '-@los angeles'], 'no series word: none is made up');
assert.deepStrictEqual(said('pd new york / chicago'), ['private-debt@new york', 'private-debt@chicago']);
assert.deepStrictEqual(said('CFO SWISS'), ['cfo-coo@switzerland']);
assert.deepStrictEqual(said(''), []);
assert.deepStrictEqual(said('to be confirmed'), []);
assert.strictEqual(shorthandEvents('SF CFO')[0].text, 'CFO SF');
assert.strictEqual(shorthandEvents('cfo LDN/CHI')[1].text, 'cfo CHI');

// Made-up events: two of the same series in one city, and another year's edition
const EVENTS = [
  { id: 1, name: 'Example Operating Partners Miami', location: 'Miami, USA', event_date: '2027-02-25', programme_year: 2027, series: 'operating-partners' },
  { id: 2, name: 'Example Operating Partners New York', location: 'New York, USA', event_date: '2027-05-19', programme_year: 2027, series: 'operating-partners' },
  { id: 3, name: 'Example CFO Forum London (Debt)', location: 'London, UK', event_date: '2027-07-01', programme_year: 2027, series: 'cfo-coo' },
  { id: 4, name: 'Example CFO Forum London (Equity)', location: 'London, UK', event_date: '2027-07-01', programme_year: 2027, series: 'cfo-coo' },
  { id: 5, name: 'Example Debt Summit Berlin', location: 'Berlin, Germany', event_date: new Date('2027-03-18T00:00:00Z'), programme_year: null, series: 'private-debt' },
  { id: 6, name: 'Example Fund Summit Luxembourg', location: 'Luxembourg', event_date: '2027-11-17', programme_year: 2027, series: 'operational-fund' },
  { id: 7, name: 'Example Operating Partners New York', location: 'New York, USA', event_date: '2026-05-20', programme_year: 2026, series: 'operating-partners' },
  { id: 8, name: 'OPS SF', location: '', event_date: null, programme_year: 2027, series: 'operating-partners' },
];
let h = eventHint('Ops Miami / ops nyc', EVENTS, 2027);
assert.deepStrictEqual(h.picked, [1, 2], 'this year\'s edition, not last year\'s');
assert.deepStrictEqual(h.ask, []);
h = eventHint('CFO LDN', EVENTS, 2027);
assert.deepStrictEqual(h.picked, [], 'two CFO events in London: not guessed');
assert.deepStrictEqual(h.ask, [{ text: 'CFO LDN', ids: [3, 4] }]);
h = eventHint('BERLIN & LDN', EVENTS, 2027);
assert.deepStrictEqual(h.picked, [5], 'the only event in Berlin that year (its year from its date)');
assert.deepStrictEqual(h.ask, [{ text: 'LDN', ids: [3, 4] }]);
h = eventHint('cfo LUX', EVENTS, 2027);
assert.deepStrictEqual(h.picked, [], 'no CFO event there: the one that is there is offered, not taken');
assert.deepStrictEqual(h.ask, [{ text: 'cfo LUX', ids: [6] }]);
h = eventHint('data Amsterdam', EVENTS, 2027);
assert.deepStrictEqual(h, { picked: [], ask: [], none: ['data Amsterdam'] });
assert.deepStrictEqual(eventHint('ops sf', EVENTS, 2027).picked, [8], 'a shorthand event name is read the same way');
assert.deepStrictEqual(eventHint('OPS NYC', EVENTS, 2026).picked, [7]);
assert.deepStrictEqual(eventHint('OPS NYC / ops new york', EVENTS, 2027).picked, [2], 'one event named twice is picked once');

// The plan carries the hint for rows that may be added, not for deals that are here
const withEv = planSheet([
  { line: 2, company: 'Fresh Ventures', amount: 7000, events_text: 'OPS nyc' },
  { line: 3, company: 'Sample Holdings', amount: 5000, tax_vat: 1000, events_text: 'OPS nyc' },
], DEALS, 2027, EVENTS);
assert.deepStrictEqual(withEv[0].event_hint.picked, [2]);
assert.strictEqual(withEv[1].status, 'same');
assert.strictEqual(withEv[1].event_hint, undefined);
assert.strictEqual(planSheet([{ line: 2, company: 'Fresh Ventures', events_text: 'OPS nyc' }], DEALS, 2027)[0].event_hint, undefined,
  'no events given: no hint');

// What a row that may be a deal here has in common with each one
p = plan.find((x) => x.line === 7).candidates[0];
assert.deepStrictEqual([p.exact, p.same_amount, p.same_year, p.same_month], [true, false, false, false]);
p = plan.find((x) => x.line === 8).candidates.find((x) => x.id === 4);
assert.deepStrictEqual([p.exact, p.same_amount, p.same_year, p.same_month], [true, true, true, true]);

// A row that would be added beside a deal of the same name: the deal is named with
// it, and which row of the sheet it is
const two = planSheet([
  { line: 2, company: 'Sample Holdings', amount: 5000, tax_vat: 1000, deal_month: '26 - Oct' },
  { line: 3, company: 'Sample Holdings', amount: 2500, deal_month: '26 - Nov' },
  { line: 4, company: 'Fresh Ventures', amount: 100 },
], DEALS, 2027);
assert.strictEqual(two[1].status, 'new');
assert.deepStrictEqual(two[1].related.map((d) => [d.id, d.row]), [[2, 2]]);
assert.strictEqual(two[1].related[0].same_name, true);
assert.strictEqual(two[2].related, undefined, 'nothing here under that name');
// A name written another way, with another amount, is not a match but is named with
// the row; a name that only shares a word or two with another is not
const kin = planSheet([
  { line: 2, company: 'Example & Partners', amount: 999 },
  { line: 3, company: 'Example Ventures', amount: 999 },
], DEALS, 2027);
assert.strictEqual(kin[0].status, 'new');
assert.deepStrictEqual(kin[0].related.map((d) => [d.id, d.same_name, d.row]), [[1, false, null]]);
assert.strictEqual(kin[1].related, undefined);
// A name a letter or two apart is the same name spelt another way: offered to
// check when the amount is the same, named with the row when it is not
const typos = planSheet([
  { line: 2, company: 'Exampel Partners', amount: 10000 },
  { line: 3, company: 'Sample Holdngs', amount: 777 },
], DEALS, 2027);
assert.strictEqual(typos[0].status, 'check');
assert.deepStrictEqual(typos[0].candidates.map((c) => [c.id, c.exact, c.same_amount]), [[1, false, true]]);
assert.strictEqual(typos[1].status, 'new');
assert.deepStrictEqual(typos[1].related.map((d) => [d.id, d.same_name]), [[2, false]]);
const shortName = planSheet([{ line: 2, company: 'Acne', amount: 10000 }],
  [{ ...DEALS[0], id: 9, company: 'Acme', title: 'Acme', invoice_number: '' }], 2027);
assert.strictEqual(shortName[0].status, 'new', 'a short name a letter apart is another word');
assert.strictEqual(shortName[0].related, undefined);
// Each word a letter apart, and a word more on the deal here: the same amount
// and month make it one to ask about
const words = planSheet([{ line: 2, company: 'Dane Dema', amount: 5000, deal_month: '26 - Oct' }],
  [{ ...DEALS[0], id: 9, company: 'Dana Demo Consulting', title: 'Dana Demo Consulting', invoice_number: '', amount: '5000', deal_month: '26 - Oct' }], 2027);
assert.strictEqual(words[0].status, 'check');
assert.deepStrictEqual(words[0].candidates.map((c) => [c.id, c.same_amount, c.same_month]), [[9, true, true]]);
const otherAmount = planSheet([{ line: 2, company: 'Dane Dema', amount: 777 }],
  [{ ...DEALS[0], id: 9, company: 'Dana Demo Consulting', title: 'Dana Demo Consulting', invoice_number: '' }], 2027);
assert.strictEqual(otherAmount[0].status, 'new', 'a near name alone is not enough');
// The same name with other spaces and stops is the same name
const spaced = planSheet([{ line: 2, company: 'Example-Partners.', amount: 10000, deal_month: '26 - Sep' }], DEALS, 2027);
assert.strictEqual(spaced[0].status, 'same');
assert.strictEqual(spaced[0].deal.id, 1);

console.log('deal sheet: all passed');
