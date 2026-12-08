// The 2027 brochure packages: every package is usable on an invoice, every
// 2027 programme event of a brochure series finds its brochure, and the
// server's series guess agrees with the browser's.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { CATALOG_YEAR, CATALOG, guessSeries } = require('../packages-2027');
const programme = require('../programme-2027');

assert.strictEqual(CATALOG_YEAR, programme.PROGRAMME_YEAR, 'brochures and programme are for the same year');
assert.deepStrictEqual(Object.keys(CATALOG).sort(), ['cfo-coo', 'operating-partners', 'operational-fund', 'private-debt']);

for (const [series, c] of Object.entries(CATALOG)) {
  assert.ok(programme.SERIES[series], `${series} is a programme series`);
  assert.ok(c.brochure && c.packages.length >= 5, `${series} has its brochure packages`);
  for (const p of c.packages) {
    assert.ok(/^[a-z0-9-]+$/.test(p.id), `${series}/${p.id}: id`);
    assert.ok(['Event packages', 'Additional branding', 'Return on Insight podcast'].includes(p.group), `${p.id}: group`);
    if (p.price != null) assert.ok(Number.isInteger(p.price) && p.price >= 1000 && p.price <= 100000, `${p.id}: price ${p.price}`);
    else assert.ok(/^£[\d,]+ to £[\d,]+$/.test(p.price_text), `${p.id}: price range`);
    // Bullets go on the invoice one per line and through cleanPackageDetails (4000 chars)
    assert.ok(p.bullets.every((b) => typeof b === 'string' && !b.includes('\n') && b.trim() === b), `${p.id}: bullets`);
    assert.ok(p.bullets.join('\n').length <= 4000, `${p.id}: fits the package details field`);
  }
  const main = c.packages.filter((p) => p.group === 'Event packages');
  assert.ok(main.length >= 5, `${series}: event packages`);
  // Dearest first, as in the brochures
  const priced = main.filter((p) => p.price != null).map((p) => p.price);
  assert.deepStrictEqual(priced, [...priced].sort((a, b) => b - a), `${series}: event packages run dearest first`);
}

// A few prices the sales team quote most, straight from the brochures
const price = (s, name) => CATALOG[s].packages.find((p) => p.name === name).price;
assert.strictEqual(price('cfo-coo', 'Platinum Sponsor'), 44950);
assert.strictEqual(price('cfo-coo', 'Lead Sponsor'), 25950);
assert.strictEqual(price('private-debt', 'Exhibitor'), 8550);
assert.strictEqual(price('operating-partners', 'Headline Sponsor'), 55000);
assert.strictEqual(price('operational-fund', 'Exhibitor'), 5950);
assert.strictEqual(CATALOG['private-debt'].packages.find((p) => p.name === 'Meetings Package').price, null);

// Operating Partners: as the summary table has it, Headline, Lead and Co-sponsor
// have an exhibition space; Headline and Lead a 10-minute presentation, and
// Spotlight a 15-minute case study
const ops = (name) => CATALOG['operating-partners'].packages.find((p) => p.name === name).bullets;
for (const name of ['Headline Sponsor', 'Lead Sponsor', 'Co-sponsor', 'Exhibitor']) assert.ok(ops(name).some((b) => /exhibition space/.test(b)), name + ': exhibition space');
for (const name of ['Spotlight Presentation', 'Event Partner']) assert.ok(!ops(name).some((b) => /exhibition space/.test(b)), name + ': no exhibition space');
for (const name of ['Headline Sponsor', 'Lead Sponsor']) assert.ok(ops(name).includes('10-minute standalone showcase presentation'), name + ': 10-minute presentation');
assert.ok(!ops('Co-sponsor').some((b) => /minute/.test(b)), 'Co-sponsor: no presentation');
assert.ok(ops('Spotlight Presentation').includes('15-minute case study presentation'));
// Reception passes as in the table: 4, 3, 2, then 1 each
for (const [name, n] of [['Headline Sponsor', 4], ['Lead Sponsor', 3], ['Co-sponsor', 2]]) assert.ok(ops(name).includes(`${n} passes to the LPGP drinks and canapés reception`), name + ': reception passes');

// Every 2027 programme event either has a brochure or is a series without one
const noBrochure = new Set(['data-tech', 'sports-investing']);
for (const e of programme.EVENTS) {
  const s = programme.normaliseSeries ? (programme.normaliseSeries(e.series) || e.series) : e.series;
  assert.ok(CATALOG[s] || noBrochure.has(s), `${e.name}: series ${s}`);
}

// Same guess on both sides: compare with portGuessSeries from the browser code
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const start = app.indexOf('function portGuessSeries(');
const end = app.indexOf('\n}\n', start) + 3;
const ctx = {};
vm.runInNewContext(app.slice(start, end) + '\nthis.portGuessSeries = portGuessSeries;', ctx);
const names = [
  'CFO/COO Forum London', 'Private Debt Forum', 'CFO & COO Private Debt Summit', 'Operating Partners Summit',
  'Operational Fund Forum', 'Data & Tech Forum', 'AI and Data Summit', 'Sports Investing Forum', 'Ops NYC',
  'PD Berlin', 'Fundraising Forum', 'Berlin', 'Lux 2027', 'Zurich', 'Something else', '', null,
];
for (const n of names) assert.strictEqual(guessSeries(n), ctx.portGuessSeries(n), `same series for ${JSON.stringify(n)}`);
assert.strictEqual(guessSeries('CFO & COO Private Debt Summit'), 'cfo-coo');
assert.strictEqual(guessSeries('Example Private Debt Forum'), 'private-debt');

console.log('package tests passed');
