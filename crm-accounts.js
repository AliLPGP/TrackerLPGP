// The sales CRM's accounts book, read for the Accounts page.
//
// The CRM answers GET /api/ops/accounts (every sponsor with each year its
// finance sheets hold, what is unpaid, the renewal, owner and a contact) and
// GET /api/ops/accounts/<id> (that sponsor's sheet lines). It checks the
// x-ops-key header against its own OPS_BRIDGE_KEY: the key it already uses to
// reach this tracker, so the tracker sends the bridge key it holds. No new
// secret.
//
//   CRM_URL   where the CRM lives (defaults to the CRM's address on Vercel)
//   CRM_KEY   optional: a key to send instead, if the CRM is given its own
//
// Read only. Answers are kept for a minute so a busy page does not hammer the
// CRM; a failure is never kept.

const DEFAULT_CRM_URL = 'https://crm-nine-tau-17.vercel.app';
const KEEP_MS = 60 * 1000;
const TIMEOUT_MS = 15 * 1000;

function createCrmAccounts({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  let kept = null; // { at, body }
  const keptLines = new Map(); // id -> { at, body }

  function base() {
    const raw = String(env.CRM_URL || DEFAULT_CRM_URL).trim().replace(/\/+$/, '');
    return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  }

  // The keys to try, the CRM's own first. A key the CRM refuses moves on to
  // the next, so it works whichever of the tracker's keys the CRM was given.
  function keys() {
    const out = [];
    for (const k of [env.CRM_KEY, env.OPS_BRIDGE_KEY, env.OPS_BRIDGE_DEALS_KEY]) {
      const v = String(k || '').trim();
      if (v && !out.includes(v)) out.push(v);
    }
    return out;
  }

  async function call(path) {
    const list = keys();
    if (!list.length) {
      return { ok: false, status: 503, error: 'The CRM is not connected: set OPS_BRIDGE_KEY on the tracker (the same key the CRM uses).' };
    }
    let last = null;
    for (const key of list) {
      let res;
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
        try {
          res = await fetchImpl(`${base()}${path}`, { headers: { 'x-ops-key': key, accept: 'application/json' }, signal: ctl.signal, redirect: 'manual' });
        } finally {
          clearTimeout(timer);
        }
      } catch (e) {
        return { ok: false, status: 502, error: `Could not reach the CRM (${e && e.name === 'AbortError' ? 'it took too long' : 'no answer'}).` };
      }
      // A CRM without the feed sends the tracker to its sign-in page (a redirect)
      // or answers with a page, not data: that is "not updated yet", never "no sponsors"
      const NO_FEED = { ok: false, status: 502, error: 'The CRM has no accounts feed yet: it needs the latest CRM update.' };
      if (res.status >= 300 && res.status < 400 || res.type === 'opaqueredirect') return NO_FEED;
      let body = null;
      try { body = await res.json(); } catch { body = null; }
      if (res.status === 401 || res.status === 403) { last = { ok: false, status: 401, error: "The CRM did not accept the tracker's key: OPS_BRIDGE_KEY must be the same on both." }; continue; }
      if (res.status === 404 && /^\/api\/ops\/accounts\/?$/.test(path)) return NO_FEED;
      if (res.ok && (!body || typeof body !== 'object')) return NO_FEED;
      if (!res.ok) return { ok: false, status: res.status === 404 ? 404 : 502, error: (body && body.error) || `The CRM answered ${res.status}.` };
      return { ok: true, status: 200, body };
    }
    return last;
  }

  async function accounts({ fresh = false } = {}) {
    if (!fresh && kept && now() - kept.at < KEEP_MS) return { ok: true, status: 200, body: kept.body };
    const r = await call('/api/ops/accounts');
    if (r.ok && !Array.isArray(r.body.accounts)) return { ok: false, status: 502, error: 'The CRM has no accounts feed yet: it needs the latest CRM update.' };
    if (r.ok) {
      const list = r.body.accounts;
      const body = { accounts: list, at: (r.body && r.body.at) || new Date(now()).toISOString(), url: base() };
      kept = { at: now(), body };
      return { ok: true, status: 200, body };
    }
    return r;
  }

  async function lines(id) {
    const key = String(id || '');
    if (!/^[\w-]{1,80}$/.test(key)) return { ok: false, status: 404, error: 'No such account in the CRM.' };
    const hit = keptLines.get(key);
    if (hit && now() - hit.at < KEEP_MS) return { ok: true, status: 200, body: hit.body };
    const r = await call(`/api/ops/accounts/${encodeURIComponent(key)}`);
    if (r.ok) {
      const body = { id: key, name: (r.body && r.body.name) || '', lines: Array.isArray(r.body && r.body.lines) ? r.body.lines : [] };
      if (keptLines.size > 200) keptLines.clear();
      keptLines.set(key, { at: now(), body });
      return { ok: true, status: 200, body };
    }
    return r;
  }

  return { accounts, lines, base };
}

module.exports = { createCrmAccounts, DEFAULT_CRM_URL };
