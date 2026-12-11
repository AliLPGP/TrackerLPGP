// The CRM accounts reader: which key it sends, what it keeps, how it fails.
// Run: node test/crm-accounts.test.js
const assert = require('assert');
const { createCrmAccounts, DEFAULT_CRM_URL } = require('../crm-accounts');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`FAIL ${name}\n  ${e.message}`); }
}

const SAMPLE = { accounts: [{ id: 'a-1', name: 'Example Partners', years: [{ year: 2025, currency: 'GBP', amount: 10000, lines: 1 }] }], at: '2026-01-01T00:00:00.000Z' };

// A stand-in CRM: accepts one key, records what it was sent.
function fakeCrm({ accept = 'good-key', status = 200, body = SAMPLE, lineBody = null, throws = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, key: opts.headers['x-ops-key'] });
    if (throws) throw new Error('offline');
    if (opts.headers['x-ops-key'] !== accept) return { status: 401, ok: false, json: async () => ({ error: 'Not allowed' }) };
    if (/\/api\/ops\/accounts\/[^/]+$/.test(url)) {
      if (!lineBody) return { status: 404, ok: false, json: async () => ({ error: 'No such account' }) };
      return { status: 200, ok: true, json: async () => lineBody };
    }
    return { status, ok: status >= 200 && status < 300, json: async () => body };
  };
  return { calls, fetchImpl };
}

(async () => {
  await test('sends the bridge key to the default CRM address', async () => {
    const crm = fakeCrm();
    const r = await createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'good-key' }, fetchImpl: crm.fetchImpl }).accounts();
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.body.accounts.length, 1);
    assert.strictEqual(crm.calls[0].url, `${DEFAULT_CRM_URL}/api/ops/accounts`);
    assert.strictEqual(crm.calls[0].key, 'good-key');
  });

  await test('CRM_URL wins, with or without https and a trailing slash', async () => {
    const crm = fakeCrm();
    await createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'good-key', CRM_URL: 'crm.example.test/' }, fetchImpl: crm.fetchImpl }).accounts();
    assert.strictEqual(crm.calls[0].url, 'https://crm.example.test/api/ops/accounts');
  });

  await test('a refused key moves on to the deals-only key', async () => {
    const crm = fakeCrm({ accept: 'deals-key' });
    const r = await createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'main-key', OPS_BRIDGE_DEALS_KEY: 'deals-key' }, fetchImpl: crm.fetchImpl }).accounts();
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(crm.calls.map((c) => c.key), ['main-key', 'deals-key']);
  });

  await test('CRM_KEY is tried first', async () => {
    const crm = fakeCrm({ accept: 'own-key' });
    const r = await createCrmAccounts({ env: { CRM_KEY: 'own-key', OPS_BRIDGE_KEY: 'main-key' }, fetchImpl: crm.fetchImpl }).accounts();
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(crm.calls.map((c) => c.key), ['own-key']);
  });

  await test('no key at all: 503 and the CRM is never called', async () => {
    const crm = fakeCrm();
    const r = await createCrmAccounts({ env: {}, fetchImpl: crm.fetchImpl }).accounts();
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.status, 503);
    assert.strictEqual(crm.calls.length, 0);
  });

  await test('every key refused: 401 with a plain reason', async () => {
    const crm = fakeCrm({ accept: 'other' });
    const r = await createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'main-key' }, fetchImpl: crm.fetchImpl }).accounts();
    assert.strictEqual(r.status, 401);
    assert.match(r.error, /same on both/);
  });

  await test('a CRM without the feed: says it needs updating', async () => {
    const crm = fakeCrm({ status: 404, body: { error: 'nope' } });
    const r = await createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'good-key' }, fetchImpl: crm.fetchImpl }).accounts();
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /latest CRM update/);
  });

  await test('a CRM that sends the tracker to its sign-in page: not updated yet, never "no sponsors"', async () => {
    const calls = [];
    const fetchImpl = async (url, opts) => { calls.push(opts.redirect); return { status: 307, ok: false, json: async () => { throw new Error('not json'); } }; };
    const r = await createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'good-key' }, fetchImpl }).accounts();
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /latest CRM update/);
    assert.deepStrictEqual(calls, ['manual'], 'redirects are not followed');
  });

  await test('a page instead of data: not updated yet', async () => {
    const page = async () => ({ status: 200, ok: true, json: async () => { throw new Error('<html>'); } });
    const r = await createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'good-key' }, fetchImpl: page }).accounts();
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /latest CRM update/);
    const other = async () => ({ status: 200, ok: true, json: async () => ({ hello: 'there' }) });
    const r2 = await createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'good-key' }, fetchImpl: other }).accounts();
    assert.strictEqual(r2.ok, false);
  });

  await test('unreachable CRM: 502, and the failure is not kept', async () => {
    const down = fakeCrm({ throws: true });
    const reader = createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'good-key' }, fetchImpl: down.fetchImpl });
    const r = await reader.accounts();
    assert.strictEqual(r.status, 502);
    await reader.accounts();
    assert.strictEqual(down.calls.length, 2);
  });

  await test('an answer is kept for a minute, then fetched again', async () => {
    const crm = fakeCrm();
    let t = 1000;
    const reader = createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'good-key' }, fetchImpl: crm.fetchImpl, now: () => t });
    await reader.accounts();
    t += 30 * 1000;
    await reader.accounts();
    assert.strictEqual(crm.calls.length, 1);
    await reader.accounts({ fresh: true });
    assert.strictEqual(crm.calls.length, 2);
    t += 61 * 1000;
    await reader.accounts();
    assert.strictEqual(crm.calls.length, 3);
  });

  await test('sheet lines for one account; a strange id never reaches the CRM', async () => {
    const crm = fakeCrm({ lineBody: { id: 'a-1', name: 'Example Partners', lines: [{ year: 2025, item: 'Example Forum', amount: 10000 }] } });
    const reader = createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'good-key' }, fetchImpl: crm.fetchImpl });
    const r = await reader.lines('a-1');
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.body.lines.length, 1);
    const bad = await reader.lines('../../x');
    assert.strictEqual(bad.status, 404);
    assert.strictEqual(crm.calls.length, 1);
  });

  await test('an account the CRM does not have: 404', async () => {
    const crm = fakeCrm();
    const r = await createCrmAccounts({ env: { OPS_BRIDGE_KEY: 'good-key' }, fetchImpl: crm.fetchImpl }).lines('a-missing');
    assert.strictEqual(r.status, 404);
  });

  console.log(`crm accounts: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();
