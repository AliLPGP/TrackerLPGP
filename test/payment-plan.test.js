// Split payment: the months and amounts a client pays in. Checked as the server
// saves them, as the invoice lists them, and as the Deals page reads them back
// (which instalment is next, and how much is late).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');
const pp = require('../payment-plan');

// ── Saving: rows are checked, put in month order and rounded to pennies
assert.deepStrictEqual(pp.cleanPlan(null), { plan: [] });
assert.deepStrictEqual(pp.cleanPlan([]), { plan: [] });
assert.deepStrictEqual(pp.cleanPlan([{ month: '2027-02', amount: '£5,000.505' }, { month: '2027-1', amount: 5000 }, { month: '', amount: '' }]),
  { plan: [{ month: '2027-01', amount: 5000 }, { month: '2027-02', amount: 5000.51 }] });
assert.strictEqual(pp.cleanPlan([{ month: '2027-01', amount: 5000 }]).error, 'A split payment needs at least two months');
assert.strictEqual(pp.cleanPlan([{ month: '2027-13', amount: 1 }, { month: '2027-02', amount: 1 }]).error, 'Pick a month for each instalment');
assert.strictEqual(pp.cleanPlan([{ month: '2027-01', amount: 0 }, { month: '2027-02', amount: 1 }]).error, 'Enter how much is paid in each month');
assert.strictEqual(pp.cleanPlan([{ month: '2027-01', amount: 'five' }, { month: '2027-02', amount: 1 }]).error, 'Enter how much is paid in each month');
assert.ok(pp.cleanPlan(Array.from({ length: 37 }, (_, i) => ({ month: `2027-${(i % 12) + 1}`, amount: 1 }))).error);
assert.ok(pp.cleanPlan('2027-01').error, 'not a list');
// Two instalments in the same month are allowed, in the order typed
assert.deepStrictEqual(pp.cleanPlan([{ month: '2027-03', amount: 1 }, { month: '2027-01', amount: 2 }, { month: '2027-01', amount: 3 }]).plan.map(r => r.amount), [2, 3, 1]);

// ── Wording
assert.strictEqual(pp.planMonthName('2027-01'), 'January 2027');
assert.strictEqual(pp.planMonthEnd('2027-02'), '2027-02-28');
assert.strictEqual(pp.planMonthEnd('2028-02'), '2028-02-29');
assert.strictEqual(pp.planMonthEnd('2027-12'), '2027-12-31');
assert.strictEqual(pp.planMoney(5000), '5,000');
assert.strictEqual(pp.planMoney(5000.5), '5,000.50');
assert.deepStrictEqual(pp.planSchedule([{ month: '2027-01', amount: 15570 }, { month: '2027-02', amount: 15570.5 }]),
  [{ month: 'January 2027', amount: '15,570.00' }, { month: 'February 2027', amount: '15,570.50' }]);

// ── The invoice: one row per month in the Payment terms box, none without a split
const root = path.join(__dirname, '..');
const template = fs.readFileSync(path.join(root, 'public/invoice_template.docx'), 'binary');
function render(schedule, currency_symbol = '£') {
  const doc = new Docxtemplater(new PizZip(template), { delimiters: { start: '{{', end: '}}' }, paragraphLoop: true, linebreaks: true });
  doc.render({ currency_symbol, contact_name: 'Jane Example', company_name: 'Example Partners', invoice_number: 'INV-1', date: '01/12/2026',
    events: [], show_invoice: true, show_agreement: false, items_note: '', boxes: [], packages: [], notes_block: [],
    amount_ex_vat: '15,000', vat_amount: '', total_due: '15,000', has_vat: false, paid: false, total_label: 'TOTAL DUE',
    due_label: 'Payment due', due_value: schedule.length ? `In ${schedule.length} instalments` : 'Within 7 days',
    terms_main: schedule.length ? `Payment is due in ${schedule.length} instalments` : 'Payment is due within 7 days from invoice date',
    terms_extra: [], schedule });
  return doc.getZip().file('word/document.xml').asText();
}
const text = xml => xml.replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, '');
const three = pp.planSchedule(pp.cleanPlan([{ month: '2027-01', amount: 5000 }, { month: '2027-02', amount: 5000 }, { month: '2027-03', amount: 5000 }]).plan);
const withPlan = render(three);
assert.ok(!withPlan.includes('{{'), 'every placeholder filled');
assert.ok(text(withPlan).includes('Payment is due in 3 instalments'));
assert.ok(text(withPlan).includes('January 2027\t£5,000February 2027\t£5,000March 2027\t£5,000'), 'the months in order, each with its amount');
assert.strictEqual((withPlan.match(/<w:between /g) || []).length, 3, 'a ruled row per month');
// An invoice in another currency prints its sign on each instalment too
assert.ok(text(render(three, '$')).includes('January 2027\t$5,000February 2027\t$5,000March 2027\t$5,000'), 'instalments in the invoice currency');
const without = render([]);
assert.ok(!without.includes('{{'), 'every placeholder filled');
assert.strictEqual((without.match(/<w:between /g) || []).length, 0, 'no rows without a split payment');

// ── The Deals page's copy (public/app.js): the same wording, and which
// instalment is next and how much is late on a given day
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
function source(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} is in app.js`);
  let depth = 0, i = app.indexOf('{', start);
  for (; i < app.length; i++) {
    if (app[i] === '{') depth++;
    else if (app[i] === '}' && --depth === 0) break;
  }
  return app.slice(start, i + 1);
}
const months = app.match(/const PLAN_MONTHS = \[[^\]]+\];/)[0];
const sandbox = { today: '2027-02-10' };
vm.createContext(sandbox);
vm.runInContext(`${months}\nconst dealTodayIso = () => today;\n` +
  ['planMonthName', 'planMonthEnd', 'planMonthAdd', 'planMoney', 'dealPlan', 'dealPlanState'].map(source).join('\n') +
  '\nObject.assign(globalThis, { planMonthName, planMonthEnd, planMonthAdd, planMoney, dealPlan, dealPlanState });', sandbox);
for (const m of ['2027-01', '2027-02', '2028-02', '2027-12']) {
  assert.strictEqual(sandbox.planMonthName(m), pp.planMonthName(m));
  assert.strictEqual(sandbox.planMonthEnd(m), pp.planMonthEnd(m));
}
for (const n of [5000, 5000.5, 1234567.891, 0.1]) assert.strictEqual(sandbox.planMoney(n), pp.planMoney(n));
assert.strictEqual(sandbox.planMonthAdd('2027-12', 1), '2028-01');
assert.strictEqual(sandbox.planMonthName('2027-03', true), 'Mar 2027');

const deal = paid => ({ paid_inc_vat: paid, payment_plan: [{ month: '2027-03', amount: 5000 }, { month: '2027-01', amount: 5000 }, { month: '2027-02', amount: 5000 }] });
const state = paid => { const s = sandbox.dealPlanState(deal(paid)); return { next: s.next && s.next.n, due: s.next && s.next.due, late: s.late }; };
assert.deepStrictEqual(state(0), { next: 1, due: '2027-01-31', late: 5000 }, 'January unpaid on 10 February: late');
assert.deepStrictEqual(state(4000), { next: 1, due: '2027-01-31', late: 1000 }, 'January part paid');
assert.deepStrictEqual(state(5000), { next: 2, due: '2027-02-28', late: 0 }, 'January paid, February not yet due');
assert.deepStrictEqual(state(15000), { next: null, due: null, late: 0 }, 'all paid');
assert.strictEqual(sandbox.dealPlanState({ payment_plan: [{ month: '2027-01', amount: 5000 }] }), null, 'one month is not a split');
assert.strictEqual(sandbox.dealPlanState({ payment_plan: null }), null);
assert.strictEqual(sandbox.dealPlanState({ payment_plan: JSON.stringify(deal(0).payment_plan), paid_inc_vat: 0 }).count, 3, 'read from text too');

console.log('payment plan tests passed');
