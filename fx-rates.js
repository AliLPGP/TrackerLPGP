'use strict';
// What one of each currency is worth in pounds. Read from the European Central Bank's
// daily rates (api.frankfurter.dev, free and with no key; only currency codes are sent)
// the first time the tracker is used in a month, then kept for that month, so every page
// shows the same figure. If the rates cannot be read, the last ones that could stay in use.

const FEED = 'https://api.frankfurter.dev/v1/latest?base=GBP&symbols=USD,EUR,CHF,PHP,CAD,AUD';
const CURRENCIES = ['USD', 'EUR', 'CHF', 'AED', 'PHP', 'CAD', 'AUD'];
// The dirham is fixed to the dollar, and the feed does not list it
const AED_PER_USD = 3.6725;
// Only until the first check succeeds: the rates of 22 December 2026
const BUILT_IN = { GBP: 1, USD: 0.7821, EUR: 0.8361, CHF: 0.9042, AED: 0.21296, PHP: 0.012177, CAD: 0.5439, AUD: 0.5076 };
const RETRY_MS = 10 * 60 * 1000, WAIT_MS = 3000;

const round = n => Number(n.toPrecision(6));

// The feed says how much of each currency one pound buys; this turns it round. A rate that
// is missing, or less than half or more than twice what it last was, is not believed.
function readFeed(json, last = BUILT_IN) {
  const per = { ...((json && json.rates) || {}) };
  if (json?.base !== 'GBP') throw new Error('not rates for the pound');
  per.AED = Number(per.USD) * AED_PER_USD;
  const rates = { GBP: 1 };
  for (const c of CURRENCIES) {
    const r = 1 / Number(per[c]), was = last[c] || BUILT_IN[c];
    if (!Number.isFinite(r) || r < was / 2 || r > was * 2) throw new Error(`no usable rate for ${c}`);
    rates[c] = round(r);
  }
  return rates;
}

// load() gives the saved text (or nothing), save(text) keeps it: { "2026-12": { checked, rates }, … }
function createFxRates({ load, save, fetchImpl = (...a) => fetch(...a), now = () => new Date() }) {
  let kept = null, triedAt = -Infinity, busy = null;

  async function check() {
    const today = now().toISOString().slice(0, 10), month = today.slice(0, 7);
    let all = {};
    try { const v = JSON.parse((await load()) || '{}'); if (v && typeof v === 'object') all = v; } catch { /* nothing readable saved yet */ }
    const latest = Object.keys(all).filter(m => /^\d{4}-\d{2}$/.test(m) && m <= month && all[m]?.rates).sort().pop();
    const last = latest ? { month: latest, checked: all[latest].checked, rates: { ...BUILT_IN, ...all[latest].rates } } : { month: null, checked: null, rates: BUILT_IN };
    if (latest === month || now().getTime() - triedAt < RETRY_MS) return last;
    triedAt = now().getTime();
    try {
      const res = await fetchImpl(FEED, { signal: AbortSignal.timeout(WAIT_MS), headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('answered ' + res.status);
      const rates = readFeed(await res.json(), last.rates);
      all[month] = { checked: today, rates };
      try { await save(JSON.stringify(all)); } catch (e) { console.error('Exchange rates not saved:', e.message); }
      return { month, checked: today, rates };
    } catch (e) {
      console.error('Exchange rates not read:', e.message);
      return last;
    }
  }

  // This month's rates; never fails, so nothing that shows money depends on the feed
  return async function fxRates() {
    const month = now().toISOString().slice(0, 7);
    if (kept && kept.month === month) return kept;
    if (!busy) busy = check().finally(() => { busy = null; });
    kept = await busy;
    return kept;
  };
}

module.exports = { createFxRates, readFeed, BUILT_IN };
