'use strict';
// The month's exchange rates: read once a month, kept, and never in the way when the feed is down
const assert = require('assert');
const { createFxRates, readFeed, BUILT_IN } = require('../fx-rates');

const feed = (over = {}) => ({ base: 'GBP', date: '2026-12-22', rates: { USD: 1.28, EUR: 1.2, CHF: 1.1, PHP: 80, CAD: 1.8, AUD: 2, ...over } });
const kit = (opts = {}) => {
  const s = { saved: opts.saved || '', asked: 0, day: opts.day || '2026-12-22T10:00:00Z', answer: opts.answer || (() => ({ ok: true, json: async () => feed() })) };
  s.rates = createFxRates({ load: async () => s.saved, save: async t => { s.saved = t; }, now: () => new Date(s.day),
    fetchImpl: async (url) => { s.asked++; s.url = url; return s.answer(); } });
  return s;
};

(async () => {
  const quiet = console.error; console.error = () => {};
  // One pound buys 80 pesos: a peso is 1.25p. The dirham follows the dollar.
  const r = readFeed(feed());
  assert.strictEqual(r.GBP, 1); assert.strictEqual(r.PHP, 0.0125); assert.strictEqual(480000 * r.PHP, 6000);
  assert.ok(Math.abs(r.AED - 1 / (1.28 * 3.6725)) < 1e-6);
  for (const bad of [null, {}, { base: 'EUR', rates: feed().rates }, feed({ PHP: 0 }), feed({ PHP: 'x' }), feed({ PHP: 20 }), feed({ USD: undefined })]) assert.throws(() => readFeed(bad));

  // Read once in a month, saved, then asked for again only when the month changes
  const a = kit();
  const first = await a.rates();
  assert.deepStrictEqual([first.month, first.checked, first.rates.PHP], ['2026-12', '2026-12-22', 0.0125]);
  await a.rates(); await Promise.all([a.rates(), a.rates()]);
  assert.strictEqual(a.asked, 1); assert.ok(!/@|name|key/i.test(a.url), 'only currency codes are sent');
  a.day = '2026-12-31T23:00:00Z'; await a.rates(); assert.strictEqual(a.asked, 1);
  a.day = '2027-01-04T09:00:00Z'; a.answer = () => ({ ok: true, json: async () => feed({ PHP: 82 }) });
  const jan = await a.rates();
  assert.deepStrictEqual([a.asked, jan.checked, jan.rates.PHP], [2, '2027-01-04', 0.0121951]);
  assert.deepStrictEqual(Object.keys(JSON.parse(a.saved)), ['2026-12', '2027-01'], 'earlier months are kept');

  // Another copy of the server uses what was saved without asking again
  const b = kit({ saved: a.saved, day: '2027-01-20T09:00:00Z' });
  assert.strictEqual((await b.rates()).rates.PHP, 0.0121951); assert.strictEqual(b.asked, 0);

  // The feed is down: last month's rates stay, with their own date; tried again after ten minutes
  const c = kit({ saved: a.saved, day: '2027-02-01T09:00:00Z', answer: () => { throw new Error('offline'); } });
  assert.deepStrictEqual([(await c.rates()).checked, c.asked], ['2027-01-04', 1]);
  await c.rates(); assert.strictEqual(c.asked, 1, 'not asked on every page');
  c.day = '2027-02-01T09:11:00Z'; c.answer = () => ({ ok: true, json: async () => feed({ PHP: 81 }) });
  assert.strictEqual((await c.rates()).checked, '2027-02-01');

  // Nothing saved and no feed, a refusal, or rubbish: the built-in rates
  for (const answer of [() => { throw new Error('offline'); }, () => ({ ok: false, status: 500 }), () => ({ ok: true, json: async () => feed({ PHP: 1 }) })]) {
    const d = await kit({ answer, saved: 'not json' }).rates();
    assert.deepStrictEqual([d.checked, d.rates.PHP], [null, BUILT_IN.PHP]);
  }
  console.error = quiet;
  console.log('exchange rate tests passed');
})().catch(e => { console.error(e); process.exit(1); });
