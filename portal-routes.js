'use strict';

const crypto = require('crypto');
const express = require('express');
const { PDFDocument } = require('pdf-lib');
const { builtInHolidays, regionFor, splitWorkingDays, addDays } = require('./holidays');
const { appendSignaturePage } = require('./pdf-sign');
const { renderContractPdf } = require('./contract-pdf');
const { STARTER_FORM, checkAnswers, starterDefaults } = require('./starter-form');
const { renderStarterPdf } = require('./starter-pdf');
const idCrypto = require('./id-crypto');
const { readPayslip, figuresToKeep, matchPerson, nameKey } = require('./payslip-read');
const { messages } = require('./mailer');

/**
 * Everything the staff portal needs beyond the original day-off buttons.
 *
 *   Onboarding   first login: personal details, an ID document, a signed NDA.
 *   Payslips     one PDF per person per month, uploaded by an admin.
 *   Holidays     bank holidays, and requests counted in working days that an
 *                employee can edit or cancel while they are still pending.
 *   Probation    who is due a probation review.
 *
 * Personal data lives in employee_onboarding, not on `employees`: that table is
 * sent to every logged-in user by the directory, so nothing private goes there.
 */

const fs = require('fs');
const path = require('path');

// The standard agreement every new team member signs (employees and contractors alike),
// used until an admin uploads a replacement under Onboarding files.
const BUILTIN_AGREEMENT = { file_name: 'Team Member Agreement.pdf', title: 'Team Member IP, Confidentiality and Non-Compete Agreement' };
let builtinAgreementBytes = null;
try { builtinAgreementBytes = fs.readFileSync(path.join(__dirname, 'assets', 'team-member-agreement.pdf')); }
catch (e) { console.warn('Built-in team member agreement missing:', e.message); }

const MAX_FILE_BYTES = 3 * 1024 * 1024; // Vercel caps a request body at 4.5 MB and base64 adds a third
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const REGIONS = ['ALL', 'GB', 'AE', 'PH'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const DEFAULT_NDA = `CONFIDENTIALITY AND NON-DISCLOSURE AGREEMENT

This agreement is between LPGP (the "Company") and the person signing below (the "Employee").

1. Confidential Information means all non-public information the Employee learns through their work for the Company, including client, sponsor and delegate lists, pricing, deals, contracts, invoices, event plans, financial information, software, processes and anything marked or reasonably understood to be confidential.

2. The Employee will keep Confidential Information secret, use it only to do their work for the Company, and will not copy, share, publish or pass it to anyone outside the Company without written permission.

3. This does not apply to information that is public through no fault of the Employee, or that the law requires them to disclose (in which case they will tell the Company first where the law allows).

4. The Employee will return or delete all Company materials when asked and when their work for the Company ends.

5. These obligations continue after the Employee stops working for the Company.

6. This agreement is governed by the laws of England and Wales.

By signing, the Employee confirms they have read, understood and agree to these terms.`;

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isoDay = v => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const today = () => new Date().toISOString().slice(0, 10);

// What kind of file a base64 string is, from its first bytes; null if it is none we accept
function sniff(base64) {
  const head = Buffer.from(String(base64).slice(0, 16), 'base64');
  if (head.subarray(0, 5).toString('latin1') === '%PDF-') return { ext: 'pdf', mime: 'application/pdf' };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (head[0] === 0x89 && head.subarray(1, 4).toString('latin1') === 'PNG') return { ext: 'png', mime: 'image/png' };
  return null;
}
const byteLength = base64 => Math.floor(String(base64).length * 3 / 4) - (String(base64).endsWith('==') ? 2 : String(base64).endsWith('=') ? 1 : 0);
const safeName = (name, fallback) => String(name || '').replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '').slice(0, 200) || fallback;

function createPortalRouter({ q, requireAuth, requireAdmin, requireAdminOrManager, allowanceFor, notifyAdmin, mailer }) {
  const router = express.Router();
  const staffOnly = (req, res, next) => (req.user && req.user.role === 'employee'
    ? next() : res.status(403).json({ error: 'Employees only' }));
  const fail = (res, e) => res.status(500).json({ error: e.message });

  async function getEmployee(id) {
    const { rows } = await q(
      `SELECT id, name, email, phone, currency, employment_type, start_date::TEXT AS start_date,
              termination_date::TEXT AS termination_date, job_title, annual_salary, working_pattern,
              work_arrangement, country, starter_form_required,
              probation_end_date::TEXT AS probation_end_date, probation_review_done_at::TEXT AS probation_review_done_at,
              (portal_pin IS NOT NULL AND portal_pin <> '') AS has_pin
       FROM employees WHERE id = ?`, [id]);
    return rows[0] || null;
  }

  // ── Email to staff (mailer.js). With no mailbox set up nothing is sent and callers are told so. ──
  const mail = mailer || { configured: () => false, fromAddress: () => '', adminAddress: () => '', send: async () => ({ sent: false, reason: 'not_set_up' }) };
  // The site's own address, for links in emails
  const siteUrl = req => {
    const fixed = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
    if (/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(fixed)) return fixed;
    const host = String((req && req.get && req.get('host')) || '').trim();
    if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return '';
    return `${/^(localhost|127\.)/.test(host) ? 'http' : 'https'}://${host}`;
  };
  const portalLink = req => { const site = siteUrl(req); return site ? `${site}/login.html?staff` : ''; };
  // Why an email did not go, in words for the screen
  const MAIL_WHY = {
    not_set_up: 'Email is not set up yet',
    no_address: 'There is no email address on their record',
    failed: 'The email could not be sent',
  };
  const mailOutcome = out => (out.sent ? { emailed: true, emailed_to: out.to }
    : { emailed: false, emailed_to: null, email_problem: MAIL_WHY[out.reason] || MAIL_WHY.failed });

  // Their signed copy, attached, to the address on their record
  async function emailSignedCopy(req, emp, { docLabel, fileName, bytes, signedName, signedAt }) {
    const m = messages.signedCopy({ name: emp.name, docLabel, signedName, signedAt, portalUrl: portalLink(req) });
    return mail.send({ to: emp.email, subject: m.subject, html: m.html, text: m.text,
      attachments: [{ filename: safeName(fileName, 'signed.pdf'), content: Buffer.from(bytes), contentType: 'application/pdf' }] });
  }
  // A note to the office that something was signed (never the document itself)
  async function tellOfficeSigned(emp, docLabel, signedAt, mailed) {
    if (!notifyAdmin) return;
    const m = messages.officeSigned({ name: emp.name, docLabel, signedAt, emailedTo: mailed && mailed.sent ? mailed.to : '' });
    await notifyAdmin(m.subject, m.html);
  }

  async function ndaText() {
    const { rows } = await q(`SELECT value FROM app_settings WHERE key = 'nda_text'`);
    return rows[0] && rows[0].value.trim() ? rows[0].value : DEFAULT_NDA;
  }

  // ISO date -> name for a region across the given range: built-in plus admin-added
  async function holidayMap(region, from, to) {
    const map = new Map();
    for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
      for (const h of builtInHolidays(region, y)) map.set(h.date, h.name);
    }
    const { rows } = await q(
      `SELECT holiday_date::TEXT AS d, name FROM bank_holidays
       WHERE region IN ('ALL', ?) AND holiday_date BETWEEN ? AND ?`, [region, from, to]);
    rows.forEach(r => map.set(r.d, r.name));
    return map;
  }

  // ═══ BANK HOLIDAYS ═══════════════════════════════════════════════════════

  router.get('/employee/bank-holidays', requireAuth, staffOnly, async (req, res) => {
    try {
      const year = parseInt(req.query.year, 10) || new Date().getFullYear();
      const emp = await getEmployee(req.user.employee_id);
      if (!emp) return res.status(404).json({ error: 'Not found' });
      const map = await holidayMap(regionFor(emp), `${year}-01-01`, `${year}-12-31`);
      res.json([...map].map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date)));
    } catch (e) { fail(res, e); }
  });

  // Admin view: every region, with ids for the ones that can be removed
  router.get('/bank-holidays', requireAuth, requireAdminOrManager, async (req, res) => {
    try {
      const year = parseInt(req.query.year, 10) || new Date().getFullYear();
      const { rows } = await q(
        `SELECT id, holiday_date::TEXT AS date, name, region FROM bank_holidays
         WHERE holiday_date BETWEEN ? AND ? ORDER BY holiday_date`, [`${year}-01-01`, `${year}-12-31`]);
      const all = [...builtInHolidays('GB', year).map(h => ({ ...h, id: null })), ...rows.map(r => ({ ...r, builtin: false }))];
      res.json(all.sort((a, b) => a.date.localeCompare(b.date)));
    } catch (e) { fail(res, e); }
  });

  router.post('/bank-holidays', requireAuth, requireAdmin, async (req, res) => {
    try {
      const date = String(req.body.date || '');
      const name = String(req.body.name || '').trim().slice(0, 80);
      const region = REGIONS.includes(req.body.region) ? req.body.region : 'ALL';
      if (!ISO_DATE.test(date) || Number.isNaN(Date.parse(date))) return res.status(400).json({ error: 'A valid date is required' });
      if (!name) return res.status(400).json({ error: 'A name is required' });
      const { rows } = await q(
        `INSERT INTO bank_holidays (holiday_date, name, region) VALUES (?, ?, ?)
         ON CONFLICT (holiday_date, region) DO UPDATE SET name = EXCLUDED.name RETURNING id`, [date, name, region]);
      res.json({ id: rows[0].id });
    } catch (e) { fail(res, e); }
  });

  router.delete('/bank-holidays/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      await q('DELETE FROM bank_holidays WHERE id = ?', [req.params.id]);
      res.json({ success: true });
    } catch (e) { fail(res, e); }
  });

  // ═══ HOLIDAY REQUESTS ════════════════════════════════════════════════════

  const KEY = /^[A-Za-z0-9_-]{1,40}$/;
  const groupKey = r => r.group_id || `r${r.id}`;

  // Validates the body shared by create and edit and works out which days it really books
  async function planRequest(emp, body) {
    const start = String(body.start || ''), end = String(body.end || body.start || '');
    if (!ISO_DATE.test(start) || !ISO_DATE.test(end)) return { error: 'Choose a start and end date' };
    if (end < start) return { error: 'The end date is before the start date' };
    if (Date.parse(end) - Date.parse(start) > 366 * 86400000) return { error: 'A request can cover at most a year' };
    const perDay = parseFloat(body.is_day_off) === 0.5 ? 0.5 : 1;
    const map = await holidayMap(regionFor(emp), start, end);
    const { working, skipped } = splitWorkingDays(start, end, map);
    return { start, end, perDay, working, skipped };
  }

  // Days in the plan the person already has booked (any non-declined request, or a day off on record)
  async function findClashes(empId, dates, ignoreKey) {
    if (!dates.length) return [];
    const { rows } = await q(
      `SELECT request_date::TEXT AS d, group_id, id FROM day_off_requests
       WHERE employee_id = ? AND status <> 'declined' AND request_date BETWEEN ? AND ?`,
      [empId, dates[0], dates[dates.length - 1]]);
    const { rows: recs } = await q(
      `SELECT record_date::TEXT AS d FROM daily_records
       WHERE employee_id = ? AND is_day_off > 0 AND record_date BETWEEN ? AND ?`,
      [empId, dates[0], dates[dates.length - 1]]);
    const taken = new Set(rows.filter(r => !ignoreKey || groupKey(r) !== ignoreKey).map(r => r.d));
    recs.forEach(r => taken.add(r.d));
    return dates.filter(d => taken.has(d));
  }

  async function allowanceSummary(emp, year, excludeKey) {
    const allowed = allowanceFor(emp, year);
    const { rows: used } = await q(
      `SELECT COALESCE(SUM(is_day_off), 0) AS n FROM daily_records
       WHERE employee_id = ? AND is_day_off > 0 AND EXTRACT(YEAR FROM record_date) = ?`, [emp.id, year]);
    const { rows: pend } = await q(
      `SELECT id, group_id, is_day_off FROM day_off_requests
       WHERE employee_id = ? AND status = 'pending' AND EXTRACT(YEAR FROM request_date) = ?`, [emp.id, year]);
    const pending = pend.filter(r => !excludeKey || groupKey(r) !== excludeKey)
      .reduce((a, r) => a + parseFloat(r.is_day_off), 0);
    const usedN = parseFloat(used[0].n);
    return { year, allowed, used: usedN, pending, remaining: allowed - usedN - pending };
  }

  // ═══ THE OFFICE BOOKS TIME OFF FOR SOMEONE ════════════════════════════════
  // A run of days in one go (dragging across the calendar). Weekends and that person's
  // bank holidays are left out, exactly as when staff ask for time off themselves.
  const officeOnly = (req, res, next) => (req.user && req.user.role !== 'employee'
    ? next() : res.status(403).json({ error: 'Not available in the staff portal' }));
  const dayLabel = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

  router.get('/time-off/preview', requireAuth, officeOnly, async (req, res) => {
    try {
      const empId = parseInt(req.query.employee_id, 10);
      const emp = Number.isInteger(empId) ? await getEmployee(empId) : null;
      if (!emp) return res.status(404).json({ error: 'Choose a person' });
      const plan = await planRequest(emp, { start: req.query.start, end: req.query.end, is_day_off: req.query.is_day_off });
      if (plan.error) return res.status(400).json({ error: plan.error });
      const { rows: already } = plan.working.length ? await q(
        `SELECT record_date::TEXT AS d FROM daily_records
         WHERE employee_id = ? AND is_day_off > 0 AND record_date BETWEEN ? AND ?`,
        [emp.id, plan.working[0], plan.working[plan.working.length - 1]]) : { rows: [] };
      const booked = new Set(already.map(r => r.d));
      const allowance = await allowanceSummary(emp, Number(plan.start.slice(0, 4)));
      res.json({
        working_days: plan.working, skipped: plan.skipped, days: plan.working.length * plan.perDay,
        already_off: plan.working.filter(d => booked.has(d)), allowance,
      });
    } catch (e) { fail(res, e); }
  });

  router.post('/time-off', requireAuth, officeOnly, async (req, res) => {
    try {
      const empId = parseInt(req.body.employee_id, 10);
      const emp = Number.isInteger(empId) ? await getEmployee(empId) : null;
      if (!emp) return res.status(400).json({ error: 'Choose a person' });
      const plan = await planRequest(emp, req.body);
      if (plan.error) return res.status(400).json({ error: plan.error });
      if (!plan.working.length) return res.status(400).json({ error: 'There are no working days in those dates' });
      if (plan.working.length > 120) return res.status(400).json({ error: 'That is more than 120 working days. Book it in shorter runs.' });
      // Whether a day comes off their pay is the admin's call alone. Anyone else books an
      // ordinary day off, and a day already on record keeps what the admin set.
      const isAdmin = req.user.role === 'admin';
      const noDeduct = isAdmin && req.body.no_deduction === true;
      const notes = String(req.body.notes || '').trim().slice(0, 300);
      // What was there before, so the booking can be undone exactly
      const marks = plan.working.map(() => '?').join(', ');
      const { rows: before } = await q(
        `SELECT id, is_day_off, notes, no_deduction FROM daily_records
         WHERE employee_id = ? AND record_date::TEXT IN (${marks})`, [emp.id, ...plan.working]);
      const values = plan.working.map(() => '(?, ?, ?, ?, ?, ?)').join(', ');
      const params = plan.working.flatMap(d => [emp.id, d, plan.perDay, notes, noDeduct, req.user.id || null]);
      const { rows } = await q(
        `INSERT INTO daily_records (employee_id, record_date, is_day_off, notes, no_deduction, created_by)
         VALUES ${values}
         ON CONFLICT (employee_id, record_date) DO UPDATE SET
           is_day_off = EXCLUDED.is_day_off,
           no_deduction = ${isAdmin ? 'EXCLUDED.no_deduction' : 'daily_records.no_deduction'},
           notes = CASE WHEN EXCLUDED.notes <> '' THEN EXCLUDED.notes ELSE daily_records.notes END,
           updated_at = NOW()
         RETURNING id, record_date::TEXT AS d, (xmax = 0) AS created`, params);
      // A request they had waiting for one of these days is now answered
      const { rows: answered } = await q(
        `UPDATE day_off_requests SET status = 'approved', reviewed_at = NOW(), reviewed_by = ?
         WHERE employee_id = ? AND status = 'pending' AND request_date::TEXT IN (${marks}) RETURNING id`,
        [req.user.username || 'office', emp.id, ...plan.working]);
      const n = plan.working.length, first = plan.working[0], last = plan.working[n - 1];
      const when = n === 1 ? dayLabel(first) : `${dayLabel(first)} to ${dayLabel(last)}`;
      const { rows: note } = await q('INSERT INTO emp_notifications (employee_id, message, type) VALUES (?, ?, ?) RETURNING id',
        [emp.id, `Time off booked for you: ${when} (${n * plan.perDay} day${n * plan.perDay === 1 ? '' : 's'}).`, 'approved']).catch(() => ({ rows: [] }));
      const createdIds = rows.filter(r => r.created).map(r => r.id);
      res.json({
        name: emp.name, days: n * plan.perDay, working_days: plan.working, skipped: plan.skipped,
        created_ids: createdIds,
        changed: rows.filter(r => !r.created).map(r => r.d),
        // Handed back to /time-off/undo if they change their mind straight away
        undo: {
          employee_id: emp.id, created_ids: createdIds,
          restore: before.map(r => ({ id: r.id, is_day_off: parseFloat(r.is_day_off), notes: r.notes || '', no_deduction: r.no_deduction === true })),
          request_ids: answered.map(r => r.id), notification_id: note[0] ? note[0].id : null,
        },
      });
    } catch (e) { fail(res, e); }
  });

  // Undo a booking just made: the days it added go, the days it changed go back to how
  // they were, a request it answered is waiting again, and the notice to them is removed.
  // (only what was booked in the last few minutes: this is an undo, not a way to edit old days)
  const JUST_NOW = col => `${col} > NOW() - INTERVAL '15 minutes'`;
  router.post('/time-off/undo', requireAuth, officeOnly, async (req, res) => {
    try {
      const u = req.body || {};
      const empId = parseInt(u.employee_id, 10);
      if (!empId) return res.status(400).json({ error: 'Nothing to undo' });
      const ids = list => (Array.isArray(list) ? list.map(Number).filter(Number.isInteger).slice(0, 400) : []);
      const created = ids(u.created_ids), requests = ids(u.request_ids);
      const restore = (Array.isArray(u.restore) ? u.restore : []).slice(0, 400)
        .filter(r => r && Number.isInteger(Number(r.id)) && [0, 0.5, 1].includes(Number(r.is_day_off)));
      if (created.length) {
        await q(`DELETE FROM daily_records WHERE employee_id = ? AND is_day_off > 0 AND ${JUST_NOW('updated_at')}
                 AND id IN (${created.map(() => '?').join(', ')})`, [empId, ...created]);
      }
      const isAdmin = req.user.role === 'admin';
      for (const r of restore) {
        // Whether a day comes off their pay stays the admin's call here too
        await q(
          `UPDATE daily_records SET is_day_off = ?, notes = ?, updated_at = NOW()${isAdmin ? ', no_deduction = ?' : ''}
           WHERE id = ? AND employee_id = ? AND ${JUST_NOW('updated_at')}`,
          [Number(r.is_day_off), String(r.notes || '').slice(0, 300), ...(isAdmin ? [r.no_deduction === true && Number(r.is_day_off) > 0] : []), Number(r.id), empId]);
      }
      if (requests.length) {
        await q(`UPDATE day_off_requests SET status = 'pending', reviewed_at = NULL, reviewed_by = NULL
                 WHERE employee_id = ? AND status = 'approved' AND ${JUST_NOW('reviewed_at')}
                   AND id IN (${requests.map(() => '?').join(', ')})`, [empId, ...requests]);
      }
      const noteId = parseInt(u.notification_id, 10);
      if (noteId) await q('DELETE FROM emp_notifications WHERE id = ? AND employee_id = ?', [noteId, empId]).catch(() => {});
      res.json({ success: true, removed: created.length, restored: restore.length });
    } catch (e) { fail(res, e); }
  });

  router.get('/employee/holiday-preview', requireAuth, staffOnly, async (req, res) => {
    try {
      const emp = await getEmployee(req.user.employee_id);
      if (!emp) return res.status(404).json({ error: 'Not found' });
      const plan = await planRequest(emp, { start: req.query.start, end: req.query.end, is_day_off: req.query.is_day_off });
      if (plan.error) return res.status(400).json({ error: plan.error });
      const exclude = KEY.test(req.query.exclude || '') ? req.query.exclude : null;
      const days = plan.working.length * plan.perDay;
      const clashes = await findClashes(emp.id, plan.working, exclude);
      const allowance = await allowanceSummary(emp, Number(plan.start.slice(0, 4)), exclude);
      res.json({
        working_days: plan.working, skipped: plan.skipped, days, clashes, allowance,
        spans_years: plan.start.slice(0, 4) !== plan.end.slice(0, 4),
        over_by: Math.max(0, days - Math.max(0, allowance.remaining)),
      });
    } catch (e) { fail(res, e); }
  });

  router.get('/employee/holiday-requests', requireAuth, staffOnly, async (req, res) => {
    try {
      const { rows } = await q(
        `SELECT id, group_id, request_date::TEXT AS d, is_day_off, status, reason, decline_reason, created_at
         FROM day_off_requests WHERE employee_id = ? ORDER BY request_date`, [req.user.employee_id]);
      const groups = new Map();
      for (const r of rows) {
        const k = groupKey(r);
        if (!groups.has(k)) groups.set(k, { key: k, rows: [] });
        groups.get(k).rows.push(r);
      }
      const todayStr = new Date().toLocaleDateString('en-CA');
      const { rows: asked } = await q(
        `SELECT id, group_key, kind, new_start::TEXT AS new_start, new_end::TEXT AS new_end, new_per_day, note, status, decline_reason
         FROM day_off_changes WHERE employee_id = ? AND status IN ('pending', 'declined') ORDER BY id`, [req.user.employee_id]);
      const changeOf = new Map(asked.map(c => [c.group_key, c]));   // the newest one for each request
      const out = [...groups.values()].map(({ key, rows: rs }) => {
        const statuses = new Set(rs.map(r => r.status));
        const status = statuses.size === 1 ? rs[0].status : 'mixed';
        const declined = rs.find(r => r.decline_reason);
        return {
          key,
          start: rs[0].d, end: rs[rs.length - 1].d,
          dates: rs.map(r => r.d),
          days: rs.reduce((a, r) => a + parseFloat(r.is_day_off), 0),
          is_day_off: parseFloat(rs[0].is_day_off),
          reason: rs[0].reason || '',
          decline_reason: declined ? declined.decline_reason : '',
          status,
          can_edit: status === 'pending',
          can_cancel: rs.some(r => r.status === 'pending'),
          // approved and not started yet: they can ask for it to be cancelled or moved
          can_change: status === 'approved' && rs[0].d >= todayStr,
          change: status === 'approved' && changeOf.has(key) ? (c => ({ kind: c.kind, start: c.new_start, end: c.new_end,
            is_day_off: c.new_per_day == null ? null : parseFloat(c.new_per_day), note: c.note, status: c.status, decline_reason: c.decline_reason || '' }))(changeOf.get(key)) : null,
          created_at: rs[0].created_at,
        };
      }).sort((a, b) => b.start.localeCompare(a.start));
      res.json(out);
    } catch (e) { fail(res, e); }
  });

  async function insertDays(empId, plan, reason, key, withCte) {
    const values = plan.working.map(() => '(?, ?, ?, ?, ?)').join(', ');
    const params = [];
    plan.working.forEach(d => params.push(empId, d, plan.perDay, reason, key));
    const insert = `INSERT INTO day_off_requests (employee_id, request_date, is_day_off, reason, group_id) VALUES ${values}`;
    if (!withCte) return q(insert, params);
    // Replace in ONE statement so a failure can never leave the old days deleted and the new ones missing
    return q(
      `WITH del AS (DELETE FROM day_off_requests
                    WHERE employee_id = ? AND status = 'pending' AND COALESCE(group_id, 'r' || id::text) = ?)
       ${insert}`, [empId, withCte, ...params]);
  }

  router.post('/employee/holiday-requests', requireAuth, staffOnly, async (req, res) => {
    try {
      const emp = await getEmployee(req.user.employee_id);
      if (!emp) return res.status(404).json({ error: 'Not found' });
      const reason = String(req.body.reason || '').trim().slice(0, 500);
      if (!reason) return res.status(400).json({ error: 'Please add a reason for your request' });
      const plan = await planRequest(emp, req.body);
      if (plan.error) return res.status(400).json({ error: plan.error });
      if (!plan.working.length) return res.status(400).json({ error: 'Those dates are all weekends or bank holidays, so there is nothing to book' });
      const clashes = await findClashes(emp.id, plan.working);
      if (clashes.length) return res.status(409).json({ error: `You already have time off booked on ${clashes.slice(0, 5).join(', ')}${clashes.length > 5 ? '…' : ''}`, clashes });
      const key = crypto.randomBytes(6).toString('hex');
      await insertDays(emp.id, plan, reason, key);
      res.json({ key, days: plan.working.length * plan.perDay, booked: plan.working, skipped: plan.skipped, status: 'pending' });
    } catch (e) { fail(res, e); }
  });

  async function ownGroup(empId, key) {
    const { rows } = await q(
      `SELECT id, group_id, status FROM day_off_requests
       WHERE employee_id = ? AND COALESCE(group_id, 'r' || id::text) = ?`, [empId, key]);
    return rows;
  }

  router.put('/employee/holiday-requests/:key', requireAuth, staffOnly, async (req, res) => {
    try {
      if (!KEY.test(req.params.key)) return res.status(400).json({ error: 'Bad request key' });
      const emp = await getEmployee(req.user.employee_id);
      if (!emp) return res.status(404).json({ error: 'Not found' });
      const rows = await ownGroup(emp.id, req.params.key);
      if (!rows.length) return res.status(404).json({ error: 'Request not found' });
      if (rows.some(r => r.status !== 'pending')) return res.status(409).json({ error: 'Only requests that are still pending can be edited' });
      const reason = String(req.body.reason || '').trim().slice(0, 500);
      if (!reason) return res.status(400).json({ error: 'Please add a reason for your request' });
      const plan = await planRequest(emp, req.body);
      if (plan.error) return res.status(400).json({ error: plan.error });
      if (!plan.working.length) return res.status(400).json({ error: 'Those dates are all weekends or bank holidays, so there is nothing to book' });
      const clashes = await findClashes(emp.id, plan.working, req.params.key);
      if (clashes.length) return res.status(409).json({ error: `You already have time off booked on ${clashes.slice(0, 5).join(', ')}${clashes.length > 5 ? '…' : ''}`, clashes });
      const key = crypto.randomBytes(6).toString('hex');
      await insertDays(emp.id, plan, reason, key, req.params.key);
      res.json({ key, days: plan.working.length * plan.perDay, booked: plan.working, skipped: plan.skipped, status: 'pending' });
    } catch (e) { fail(res, e); }
  });

  router.delete('/employee/holiday-requests/:key', requireAuth, staffOnly, async (req, res) => {
    try {
      if (!KEY.test(req.params.key)) return res.status(400).json({ error: 'Bad request key' });
      const rows = await ownGroup(req.user.employee_id, req.params.key);
      if (!rows.length) return res.status(404).json({ error: 'Request not found' });
      if (!rows.some(r => r.status === 'pending')) return res.status(409).json({ error: 'Only requests that are still pending can be cancelled' });
      await q(
        `DELETE FROM day_off_requests
         WHERE employee_id = ? AND status = 'pending' AND COALESCE(group_id, 'r' || id::text) = ?`,
        [req.user.employee_id, req.params.key]);
      res.json({ success: true, cancelled: rows.filter(r => r.status === 'pending').length });
    } catch (e) { fail(res, e); }
  });

  // ═══ CHANGES TO APPROVED TIME OFF ════════════════════════════════════════
  // Staff ask for approved time off to be cancelled or moved; nothing changes until the
  // admin says yes. A yes takes the old days off the calendar and, for a move, books the new ones.
  const rangeLabel = (a, b) => (a === b ? dayLabel(a) : `${dayLabel(a)} to ${dayLabel(b)}`);
  async function approvedGroup(empId, key) {
    const { rows } = await q(
      `SELECT id, request_date::TEXT AS d, is_day_off, reason, status FROM day_off_requests
       WHERE employee_id = ? AND COALESCE(group_id, 'r' || id::text) = ? ORDER BY request_date`, [empId, key]);
    return rows.length && rows.every(r => r.status === 'approved') ? rows : null;
  }
  // The new days of a move, checked against what else they have booked (their own old days aside)
  async function planMove(emp, key, oldDates, body) {
    const plan = await planRequest(emp, body);
    if (plan.error) return plan;
    if (!plan.working.length) return { error: 'Those dates are all weekends or bank holidays, so there is nothing to book' };
    if (plan.working.length > 120) return { error: 'That is more than 120 working days' };
    const old = new Set(oldDates);
    const clashes = (await findClashes(emp.id, plan.working, key)).filter(d => !old.has(d));
    if (clashes.length) return { error: `There is already time off booked on ${clashes.slice(0, 5).join(', ')}${clashes.length > 5 ? '…' : ''}` };
    if (plan.working.length === oldDates.length && plan.working.every((d, i) => d === oldDates[i]) && plan.perDay === body.oldPerDay) return { error: 'Those are the dates you already have' };
    return plan;
  }

  router.post('/employee/holiday-requests/:key/change', requireAuth, staffOnly, async (req, res) => {
    try {
      if (!KEY.test(req.params.key)) return res.status(400).json({ error: 'Bad request key' });
      const emp = await getEmployee(req.user.employee_id);
      if (!emp) return res.status(404).json({ error: 'Not found' });
      const rows = await approvedGroup(emp.id, req.params.key);
      if (!rows) return res.status(409).json({ error: 'Only approved time off can be changed this way' });
      if (rows[0].d < new Date().toLocaleDateString('en-CA')) return res.status(409).json({ error: 'This time off has already started, so speak to your manager' });
      const kind = req.body.kind === 'cancel' ? 'cancel' : req.body.kind === 'move' ? 'move' : null;
      if (!kind) return res.status(400).json({ error: 'Choose whether to cancel it or move it' });
      const note = String(req.body.note || '').trim().slice(0, 500);
      if (!note) return res.status(400).json({ error: 'Please say why you want to change it' });
      let plan = null;
      if (kind === 'move') {
        plan = await planMove(emp, req.params.key, rows.map(r => r.d), { ...req.body, oldPerDay: parseFloat(rows[0].is_day_off) });
        if (plan.error) return res.status(400).json({ error: plan.error });
      }
      // one question at a time for each request: a new one replaces the one still waiting
      await q(`DELETE FROM day_off_changes WHERE employee_id = ? AND group_key = ? AND status = 'pending'`, [emp.id, req.params.key]);
      await q(
        `INSERT INTO day_off_changes (employee_id, group_key, kind, old_start, old_end, new_start, new_end, new_per_day, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [emp.id, req.params.key, kind, rows[0].d, rows[rows.length - 1].d, plan ? plan.start : null, plan ? plan.end : null, plan ? plan.perDay : null, note]);
      res.json({ success: true, kind, days: plan ? plan.working.length * plan.perDay : 0, skipped: plan ? plan.skipped : [] });
    } catch (e) { fail(res, e); }
  });

  router.delete('/employee/holiday-requests/:key/change', requireAuth, staffOnly, async (req, res) => {
    try {
      if (!KEY.test(req.params.key)) return res.status(400).json({ error: 'Bad request key' });
      const { rows } = await q(`DELETE FROM day_off_changes WHERE employee_id = ? AND group_key = ? AND status = 'pending' RETURNING id`, [req.user.employee_id, req.params.key]);
      if (!rows.length) return res.status(404).json({ error: 'Nothing is waiting for an answer' });
      res.json({ success: true });
    } catch (e) { fail(res, e); }
  });

  // Admin: the changes waiting for an answer
  router.get('/day-off-changes', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q(
        `SELECT c.id, c.employee_id, e.name AS employee_name, c.kind, c.old_start::TEXT AS old_start, c.old_end::TEXT AS old_end,
                c.new_start::TEXT AS new_start, c.new_end::TEXT AS new_end, c.new_per_day, c.note, c.created_at,
                (SELECT COALESCE(SUM(r.is_day_off), 0) FROM day_off_requests r WHERE r.employee_id = c.employee_id AND COALESCE(r.group_id, 'r' || r.id::text) = c.group_key) AS old_days
         FROM day_off_changes c JOIN employees e ON e.id = c.employee_id WHERE c.status = 'pending' ORDER BY c.old_start, c.id`);
      res.json(rows.map(r => ({ ...r, old_days: parseFloat(r.old_days), new_per_day: r.new_per_day == null ? null : parseFloat(r.new_per_day) })));
    } catch (e) { fail(res, e); }
  });

  router.put('/day-off-changes/:id/approve', requireAuth, requireAdmin, async (req, res) => {
    try {
      const c = (await q(`SELECT *, new_start::TEXT AS ns, new_end::TEXT AS ne FROM day_off_changes WHERE id = ? AND status = 'pending'`, [req.params.id])).rows[0];
      if (!c) return res.status(404).json({ error: 'That change is no longer waiting' });
      const emp = await getEmployee(c.employee_id);
      const rows = emp && await approvedGroup(emp.id, c.group_key);
      if (!rows) {
        await q(`UPDATE day_off_changes SET status = 'declined', decline_reason = 'The time off it was about is no longer there', decided_at = NOW() WHERE id = ?`, [c.id]);
        return res.status(409).json({ error: 'The time off this was about is no longer there, so the change was closed' });
      }
      const oldDates = rows.map(r => r.d), who = req.user.username || 'admin';
      let plan = null;
      if (c.kind === 'move') {
        plan = await planMove(emp, c.group_key, oldDates, { start: c.ns, end: c.ne, is_day_off: c.new_per_day, oldPerDay: null });
        if (plan.error) return res.status(409).json({ error: plan.error });
      }
      const marks = oldDates.map(() => '?').join(', ');
      // whether the old days came off their pay carries over to the new ones
      const { rows: recs } = await q(`SELECT no_deduction FROM daily_records WHERE employee_id = ? AND is_day_off > 0 AND record_date::TEXT IN (${marks})`, [emp.id, ...oldDates]);
      const noDeduct = recs.length > 0 && recs.every(r => r.no_deduction === true);
      // The old days come off the calendar: a day with nothing else on it goes, any other day just stops being a day off
      await q(`DELETE FROM daily_records WHERE employee_id = ? AND is_day_off > 0 AND record_date::TEXT IN (${marks})
               AND break_minutes = 0 AND phone_minutes = 0 AND wasted_minutes = 0 AND late_minutes = 0`, [emp.id, ...oldDates]);
      await q(`UPDATE daily_records SET is_day_off = 0, no_deduction = false, updated_at = NOW() WHERE employee_id = ? AND is_day_off > 0 AND record_date::TEXT IN (${marks})`, [emp.id, ...oldDates]);
      await q(`DELETE FROM day_off_requests WHERE employee_id = ? AND COALESCE(group_id, 'r' || id::text) = ?`, [emp.id, c.group_key]);
      if (plan) {
        const key = crypto.randomBytes(6).toString('hex');
        await q(`INSERT INTO day_off_requests (employee_id, request_date, is_day_off, reason, group_id, status, reviewed_at, reviewed_by)
                 VALUES ${plan.working.map(() => "(?, ?, ?, ?, ?, 'approved', NOW(), ?)").join(', ')}`,
          plan.working.flatMap(d => [emp.id, d, plan.perDay, rows[0].reason || '', key, who]));
        await q(`INSERT INTO daily_records (employee_id, record_date, is_day_off, notes, no_deduction) VALUES ${plan.working.map(() => '(?, ?, ?, ?, ?)').join(', ')}
                 ON CONFLICT (employee_id, record_date) DO UPDATE SET is_day_off = EXCLUDED.is_day_off, no_deduction = EXCLUDED.no_deduction, updated_at = NOW()`,
          plan.working.flatMap(d => [emp.id, d, plan.perDay, 'Approved day off', noDeduct]));
      }
      await q(`UPDATE day_off_changes SET status = 'approved', decided_at = NOW(), decided_by = ? WHERE id = ?`, [who, c.id]);
      const was = rangeLabel(oldDates[0], oldDates[oldDates.length - 1]);
      await q('INSERT INTO emp_notifications (employee_id, message, type) VALUES (?, ?, ?)', [emp.id,
        plan ? `Your time off for ${was} has been moved to ${rangeLabel(plan.working[0], plan.working[plan.working.length - 1])}.` : `Your time off for ${was} has been cancelled, as you asked.`, 'approved']).catch(() => {});
      res.json({ success: true, kind: c.kind, name: emp.name });
    } catch (e) { fail(res, e); }
  });

  router.put('/day-off-changes/:id/decline', requireAuth, requireAdmin, async (req, res) => {
    try {
      const reason = String((req.body || {}).reason || '').trim().slice(0, 300);
      const { rows } = await q(
        `UPDATE day_off_changes SET status = 'declined', decline_reason = ?, decided_at = NOW(), decided_by = ? WHERE id = ? AND status = 'pending'
         RETURNING employee_id, kind, old_start::TEXT AS a, old_end::TEXT AS b`, [reason, req.user.username || 'admin', req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'That change is no longer waiting' });
      const c = rows[0];
      await q('INSERT INTO emp_notifications (employee_id, message, type) VALUES (?, ?, ?)', [c.employee_id,
        `Your request to ${c.kind === 'cancel' ? 'cancel' : 'move'} your time off for ${rangeLabel(c.a, c.b)} was declined${reason ? '. Reason: ' + reason : ''}. It stays as it was.`, 'declined']).catch(() => {});
      res.json({ success: true });
    } catch (e) { fail(res, e); }
  });

  // ═══ ONBOARDING ══════════════════════════════════════════════════════════

  const onboardingRow = async id => (await q('SELECT *, date_of_birth::TEXT AS dob_text FROM employee_onboarding WHERE employee_id = ?', [id])).rows[0] || null;

  // The company files staff are asked to read and sign (see onboarding_templates)
  // The starter form is built in (starter-form.js), so only the agreement is a file
  const TEMPLATE_KEYS = ['nda'];
  async function templateMeta() {
    const { rows } = await q('SELECT key, file_name, file_size, uploaded_by, updated_at FROM onboarding_templates');
    const out = { nda: null, starter: null };
    rows.forEach(r => { out[r.key] = { file_name: r.file_name, file_size: r.file_size, uploaded_by: r.uploaded_by, updated_at: r.updated_at }; });
    if (!out.nda && builtinAgreementBytes) out.nda = { file_name: BUILTIN_AGREEMENT.file_name, file_size: builtinAgreementBytes.length, builtin: true };
    return out;
  }
  async function templateBytes(key) {
    const { rows } = await q('SELECT file_data FROM onboarding_templates WHERE key = ?', [key]);
    if (rows[0]) return Buffer.from(rows[0].file_data, 'base64');
    return key === 'nda' ? builtinAgreementBytes : null;
  }

  // ── Employment contracts, in the LPGP contract design (contract-pdf.js) ──
  const longDate = iso => (iso && ISO_DATE.test(String(iso).slice(0, 10))
    ? new Date(String(iso).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : '');
  const money = n => Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const COUNTRY_BY_CURRENCY = { GBP: 'United Kingdom', PHP: 'Philippines', AED: 'United Arab Emirates' };
  // Working hours follow the employment type: self-employed PHP staff in the Philippines work
  // UK office hours (9 to 5); payroll and self-employed UK staff work 10 to 6 or 12 to 8, as
  // the Company schedules them, and that changes through the year with the work.
  const isPhpStaff = emp => emp.employment_type === 'self_employed' && emp.currency === 'PHP';
  const scheduleFor = (emp, pattern) => [
    'Monday to Friday',
    isPhpStaff(emp) ? '9:00 AM – 5:00 PM (UK Time)' : '10:00 AM – 6:00 PM or 12:00 PM – 8:00 PM (UK Time)',
    ...(pattern === 'part-time' ? [] : ['40 Hours per Week']),
  ].join('\n');
  // The position as the contract states it: co-production staff are contracted as producers
  const contractPosition = title => (/\bco[\s-]*produc/i.test(String(title || '')) ? 'Producer' : String(title || '').trim());

  // A contract is made for them automatically from their employee record, so it
  // needs these set there first
  const CONTRACT_NEEDS = { job_title: 'job title', start_date: 'start date', annual_salary: 'annual salary' };
  const contractMissing = emp => Object.keys(CONTRACT_NEEDS).filter(k => k === 'annual_salary' ? !(Number(emp.annual_salary) > 0) : !emp[k]).map(k => CONTRACT_NEEDS[k]);

  // The terms, from their employee record (frozen into the contract when they sign)
  function defaultContractFields(emp) {
    const start = isoDay(emp.start_date);
    const year = start && start > today() ? Number(start.slice(0, 4)) : new Date().getFullYear();
    const pattern = emp.working_pattern === 'part-time' ? 'part-time' : 'full-time';
    const currency = emp.currency || 'GBP';
    return {
      job_title: contractPosition(emp.job_title),
      working_pattern: pattern,
      work_arrangement: ['remote', 'office', 'hybrid'].includes(emp.work_arrangement) ? emp.work_arrangement : 'office',
      // From the employment type: Self-Employed PHP staff work from the Philippines
      country: isPhpStaff(emp) ? 'Philippines' : (COUNTRY_BY_CURRENCY[currency] || 'United Kingdom'),
      schedule: scheduleFor(emp, pattern),
      flexible_hours: !isPhpStaff(emp),
      employment_type: emp.employment_type === 'self_employed' ? 'self_employed' : 'payroll',
      start_date: start || '',
      annual_salary: Number(emp.annual_salary) || 0,
      currency,
      // A full year's allowance, not the part-year figure for the year they join
      holiday_days: allowanceFor ? allowanceFor({ ...emp, start_date: null, termination_date: null }, year) : 20,
      // On probation, passed it (review marked done), or never on probation
      probation: !emp.probation_end_date ? 'none' : emp.probation_review_done_at ? 'passed' : 'on',
      probation_end_date: isoDay(emp.probation_end_date) || '',
    };
  }

  // Whole months of probation, when the end date is a whole number of months after the start
  function probationMonths(start, end) {
    if (!start || !end) return null;
    const s = new Date(start + 'T12:00:00Z'), e = new Date(end + 'T12:00:00Z');
    const months = Math.round((e - s) / (30.44 * 86400000));
    const back = new Date(e); back.setUTCMonth(back.getUTCMonth() - months);
    return months > 0 && Math.abs(back - s) <= 3 * 86400000 ? months : null;
  }

  // What the contract shows. Name and address are read when it is shown, so it carries
  // what the person entered at onboarding. Only the employee signs.
  async function contractData(emp, row, f, { signedAt } = {}) {
    const fd = { ...defaultContractFields(emp), ...f };
    const arrangement = { remote: 'Remote', office: 'Office-based', hybrid: 'Hybrid' }[fd.work_arrangement] || 'Office-based';
    return {
      employee_name: emp.name,
      employee_address: String((row && row.address) || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).join(', '),
      position: contractPosition(fd.job_title),
      country: fd.country,
      employment_label: `${fd.working_pattern === 'part-time' ? 'Part-Time' : 'Full-Time'} ${arrangement}`,
      work_arrangement: fd.work_arrangement,
      schedule: String(fd.schedule).split(/\r?\n/).map(s => s.trim()).filter(Boolean),
      flexible_hours: fd.flexible_hours !== false,
      annual_salary: `${fd.currency} ${money(fd.annual_salary)}`,
      start_date: longDate(fd.start_date),
      employment_type: fd.employment_type,
      holiday_days: fd.holiday_days,
      probation: { state: fd.probation, months: probationMonths(fd.start_date, fd.probation_end_date), end: longDate(fd.probation_end_date) },
      signed_date: signedAt ? longDate(isoDay(signedAt)) : '',
    };
  }
  // The main points of their contract in plain words, shown above it on the signing screen
  // (the contract itself is the full wording)
  async function contractSummary(emp, row, fields) {
    const fd = { ...defaultContractFields(emp), ...(fields || {}) };
    const d = await contractData(emp, row, fd);
    const place = { office: 'In the office', hybrid: 'Hybrid: partly in the office, partly remote', remote: 'Remote' }[fd.work_arrangement] || 'In the office';
    return [
      ['Role', d.position],
      ['Start date', d.start_date],
      ['Salary', `${d.annual_salary} a year, before tax`],
      ['Hours', d.schedule.join(', ')],
      ['Place of work', d.country ? `${place} (${d.country})` : place],
      ['Holiday', `${fd.holiday_days} ${fd.employment_type === 'self_employed' ? 'paid leave days' : 'days paid holiday'} a year, plus UK bank holidays`],
      ...(fd.probation === 'on' && d.probation.end ? [['Probation', `Until ${d.probation.end}`]] : []),
    ].filter(r => r[1]);
  }

  // `fields` is null until they sign: the contract then reads from their record as it is now
  async function renderTemplateContract(empId, fields, { signaturePng, signedAt } = {}) {
    const emp = await getEmployee(empId);
    const row = await onboardingRow(empId);
    return renderContractPdf(await contractData(emp, row, fields || defaultContractFields(emp), { signedAt }), { signaturePng });
  }

  // Someone still onboarding gets their employment contract as a step, made from the
  // template, unless a contract has already been sent to them (or their record lacks the terms)
  async function ensureContract(emp, row) {
    if (row && row.completed_at) return;
    if (await latestContract(emp.id)) return;
    if (contractMissing(emp).length) return;
    await q(`INSERT INTO employee_contracts (employee_id, file_name, file_data, file_size, uploaded_by, source)
             VALUES (?, ?, NULL, 0, 'automatic', 'template')`, [emp.id, `Employment contract - ${emp.name}.pdf`]);
  }
  const sendPdf = (res, bytes, name, download) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName(name, 'contract.pdf')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(Buffer.from(bytes));
  };

  // steps.starter is null when it does not apply: self-employed staff, and payroll staff
  // who were on the system before the form (they handed in a starter sheet already)
  // The newest contract sent to this person to sign (without the file itself)
  async function latestContract(empId) {
    const { rows } = await q(
      `SELECT id, file_name, file_size, uploaded_by, created_at, signed_at, signed_name, signed_doc_id, source, fields,
              emailed_at, emailed_to, invited_at
       FROM employee_contracts WHERE employee_id = ? ORDER BY id DESC LIMIT 1`, [empId]);
    return rows[0] || null;
  }

  // steps.contract is null when no contract has been sent to them
  function onboardingState(row, emp, tpl = { nda: null, starter: null }, contract = null) {
    const needsStarter = emp.employment_type === 'payroll' && (!!emp.starter_form_required || !!(row && row.starter_done_at));
    const steps = {
      contract: contract ? !!contract.signed_at : null,
      details: !!(row && row.dob_text && String(row.address || '').trim() && String(emp.phone || '').trim()),
      id: !!(row && row.id_doc_name),
      starter: needsStarter ? !!(row && row.starter_done_at) : null,
      nda: !!(row && row.nda_signed_at),
    };
    const completed = !!(row && row.completed_at);
    return { steps, completed, needs_starter: needsStarter, required: !!(row && row.required) && !completed };
  }
  // The ID upload is asked for last and can be skipped for now, so it does not hold up completion
  const allStepsDone = st => st.steps.details && st.steps.starter !== false && st.steps.contract !== false && st.steps.nda;

  // Once every step is in, stamp it complete and tell the admin
  async function finishIfDone(empId) {
    const emp = await getEmployee(empId);
    const row = await onboardingRow(empId);
    const st = onboardingState(row, emp, await templateMeta(), await latestContract(empId));
    if (st.completed || !allStepsDone(st)) return st.completed;
    await q('UPDATE employee_onboarding SET completed_at = NOW(), updated_at = NOW() WHERE employee_id = ? AND completed_at IS NULL', [empId]);
    if (notifyAdmin) {
      await notifyAdmin(`${emp.name} completed onboarding`,
        `<p><strong>${esc(emp.name)}</strong> has entered their details${st.steps.contract ? ', signed their contract' : ''}${st.needs_starter ? ', completed the starter sheet' : ''} and signed the team member agreement.${st.steps.id ? '' : ' They have not uploaded their ID yet.'}</p><p>The signed documents are in their file in the tracker.</p>`);
    }
    return true;
  }

  // Saved starter answers (encrypted), to fill the form again if they reopen it
  function starterAnswers(row) {
    if (!row || !row.starter_answers) return {};
    try { return JSON.parse(idCrypto.open(row.starter_answers).toString('utf8')); } catch { return {}; }
  }

  // A PDF stored on the employee's file; returns its id. `sealed` encrypts it (starter forms).
  async function storeEmployeeDoc(empId, docType, fileName, bytes, uploadedBy, sealed) {
    const buf = Buffer.from(bytes);
    if (sealed) {
      const { rows } = await q(
        `INSERT INTO employee_documents (employee_id, doc_type, file_name, file_data, file_size, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
        [empId, docType, safeName(fileName, 'document.pdf'), idCrypto.seal(buf.toString('base64')), buf.length, uploadedBy]);
      return rows[0].id;
    }
    const { rows } = await q(
      `INSERT INTO employee_documents (employee_id, doc_type, file_name, file_data, file_size, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
      [empId, docType, safeName(fileName, 'document.pdf'), buf.toString('base64'), buf.length, uploadedBy]);
    return rows[0].id;
  }

  // The name, drawn signature and agreement every signing step needs
  function readSigning(b) {
    const name = String((b && b.signed_name) || '').trim().slice(0, 120);
    if (name.length < 3) return { error: 'Type your full name to sign' };
    if (!b || b.agree !== true) return { error: 'Tick the box to confirm you agree' };
    let signature = null;
    if (b.signature) {
      // Only a plain PNG data URL is accepted, so it is safe to put straight into a page or PDF later
      if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(b.signature) || b.signature.length > 300000) {
        return { error: 'The drawn signature could not be read, please draw it again' };
      }
      signature = b.signature;
    }
    return { name, signature };
  }

  router.get('/employee/onboarding', requireAuth, staffOnly, async (req, res) => {
    try {
      const emp = await getEmployee(req.user.employee_id);
      if (!emp) return res.status(404).json({ error: 'Not found' });
      const row = await onboardingRow(emp.id);
      await ensureContract(emp, row);
      const tpl = await templateMeta();
      const contract = await latestContract(emp.id);
      const st = onboardingState(row, emp, tpl, contract);

      // Someone who already had a login is not forced through onboarding; they get a
      // one-off notification asking them to complete their profile (the portal also shows a banner)
      if (!st.required && !st.completed && !(row && row.prompted_at)) {
        await q(
          `INSERT INTO employee_onboarding (employee_id, prompted_at) VALUES (?, NOW())
           ON CONFLICT (employee_id) DO UPDATE SET prompted_at = NOW()`, [emp.id]);
        await q('INSERT INTO emp_notifications (employee_id, message, type) VALUES (?, ?, ?)',
          [emp.id, 'Please complete your profile: add your details, upload your ID and sign your documents. It only takes a few minutes.', 'info']);
      }

      res.json({
        ...st,
        details: {
          date_of_birth: row ? row.dob_text : null,
          phone: emp.phone || '',
          address: row ? row.address : '',
          emergency_contact_name: row ? row.emergency_contact_name : '',
          emergency_contact_phone: row ? row.emergency_contact_phone : '',
        },
        id_doc: row && row.id_doc_name ? { type: row.id_doc_type, name: row.id_doc_name } : null,
        documents: {
          nda: tpl.nda ? { mode: 'pdf', file_name: tpl.nda.file_name } : { mode: 'text' },
          starter: st.needs_starter ? { form: STARTER_FORM, answers: { ...starterDefaults(emp, row), ...starterAnswers(row) } } : null,
          contract: contract ? { id: contract.id, file_name: contract.file_name, sent_at: contract.created_at, signed_at: contract.signed_at, generated: contract.source === 'template',
            // The main points, for a contract made from their record (an uploaded one is read as it is)
            summary: contract.source === 'template' && !contract.signed_at ? await contractSummary(emp, row, contract.fields) : null,
            emailed_to: contract.emailed_to || null } : null,
        },
        // Whether their signed copies are emailed to them, and where
        email: { on: mail.configured(), to: emp.email || '' },
        signed: { nda: !!(row && row.nda_doc_id), starter: !!(row && row.starter_doc_id), contract: !!(contract && contract.signed_doc_id) },
        nda: {
          text: row && row.nda_signed_at && row.nda_text ? row.nda_text : await ndaText(),
          signed_name: row ? row.nda_signed_name : null,
          signed_at: row ? row.nda_signed_at : null,
        },
      });
    } catch (e) { fail(res, e); }
  });

  // Also how a member of staff edits these details later from My Profile
  router.put('/employee/onboarding/details', requireAuth, staffOnly, async (req, res) => {
    try {
      const b = req.body || {};
      const dob = String(b.date_of_birth || '');
      if (!ISO_DATE.test(dob) || Number.isNaN(Date.parse(dob))) return res.status(400).json({ error: 'Enter your date of birth' });
      if (dob > today() || dob < '1900-01-01') return res.status(400).json({ error: 'That date of birth does not look right' });
      const empId = req.user.employee_id;
      // A phone number is optional here only when one is already on file
      const phone = b.phone != null ? String(b.phone).trim().slice(0, 40) : String((await getEmployee(empId) || {}).phone || '').trim();
      const address = String(b.address || '').trim().slice(0, 400);
      if (!phone) return res.status(400).json({ error: 'Enter a phone number' });
      if (!address) return res.status(400).json({ error: 'Enter your address' });
      await q(
        `INSERT INTO employee_onboarding (employee_id, date_of_birth, address, emergency_contact_name, emergency_contact_phone)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (employee_id) DO UPDATE SET date_of_birth = EXCLUDED.date_of_birth, address = EXCLUDED.address,
           emergency_contact_name = EXCLUDED.emergency_contact_name,
           emergency_contact_phone = EXCLUDED.emergency_contact_phone, updated_at = NOW()`,
        [empId, dob, address, String(b.emergency_contact_name || '').trim().slice(0, 100), String(b.emergency_contact_phone || '').trim().slice(0, 40)]);
      await q('UPDATE employees SET phone = ? WHERE id = ?', [phone, empId]);
      const completed = await finishIfDone(empId);
      res.json({ ok: true, completed });
    } catch (e) { fail(res, e); }
  });

  // Documents are only taken once the agreement is signed
  async function agreementSigned(empId) {
    const row = await onboardingRow(empId);
    return !!(row && row.nda_signed_at);
  }

  // ── Passport / driving licence ──
  // Stored encrypted (id-crypto), opened only by admins, and every upload, view and
  // deletion is written to id_doc_events.
  const clientIp = req => String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '').split(',')[0].trim().slice(0, 64);
  async function logIdEvent(empId, action, byName, req) {
    try { await q('INSERT INTO id_doc_events (employee_id, action, by_name, ip) VALUES (?, ?, ?, ?)', [empId, action, byName || null, clientIp(req)]); }
    catch (e) { console.warn('ID event not logged:', e.message); }
  }

  router.post('/employee/onboarding/id', requireAuth, staffOnly, async (req, res) => {
    try {
      if (!await agreementSigned(req.user.employee_id)) return res.status(409).json({ error: 'Please sign the team member agreement first' });
      const { file_name, file_data } = req.body || {};
      if (!file_data) return res.status(400).json({ error: 'Choose a file to upload' });
      if (!sniff(file_data)) return res.status(400).json({ error: 'Upload a PDF, JPG or PNG' });
      if (byteLength(file_data) > MAX_FILE_BYTES) return res.status(413).json({ error: 'The file must be under 3 MB' });
      const type = ['passport', 'driving_licence'].includes(req.body.id_doc_type) ? req.body.id_doc_type : 'other';
      const empId = req.user.employee_id;
      await q(
        `INSERT INTO employee_onboarding (employee_id, id_doc_type, id_doc_name, id_doc_data, id_uploaded_at)
         VALUES (?, ?, ?, ?, NOW())
         ON CONFLICT (employee_id) DO UPDATE SET id_doc_type = EXCLUDED.id_doc_type, id_doc_name = EXCLUDED.id_doc_name,
           id_doc_data = EXCLUDED.id_doc_data, id_uploaded_at = NOW(), updated_at = NOW()`,
        [empId, type, safeName(file_name, 'id-document'), idCrypto.seal(file_data)]);
      await logIdEvent(empId, 'uploaded', req.user.name || 'them', req);
      const completed = await finishIfDone(empId);
      res.json({ ok: true, completed });
    } catch (e) { fail(res, e); }
  });

  router.post('/employee/onboarding/sign', requireAuth, staffOnly, async (req, res) => {
    try {
      const sig = readSigning(req.body);
      if (sig.error) return res.status(400).json({ error: sig.error });
      const empId = req.user.employee_id;
      const emp = await getEmployee(empId);
      const signedAt = new Date();
      // If an NDA file has been uploaded, they sign that file: it is kept with a signature page
      // on their record. Otherwise they sign the NDA wording.
      const pdf = await templateBytes('nda');
      let docId = null, text = null, signed = null;
      if (pdf) {
        signed = await appendSignaturePage(pdf, { title: BUILTIN_AGREEMENT.title, signerName: sig.name, signaturePng: sig.signature, signedAt });
        docId = await storeEmployeeDoc(empId, 'nda', `Team Member Agreement (signed) - ${emp.name}.pdf`, signed, `${emp.name} (portal)`);
      } else {
        text = await ndaText();
      }
      await q(
        `INSERT INTO employee_onboarding (employee_id, nda_text, nda_signed_name, nda_signature, nda_signed_at, nda_doc_id)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (employee_id) DO UPDATE SET nda_text = EXCLUDED.nda_text, nda_signed_name = EXCLUDED.nda_signed_name,
           nda_signature = EXCLUDED.nda_signature, nda_signed_at = EXCLUDED.nda_signed_at, nda_doc_id = EXCLUDED.nda_doc_id, updated_at = NOW()`,
        [empId, text, sig.name, sig.signature, signedAt.toISOString(), docId]);
      // Their signed copy goes to them by email as well (when email is set up)
      const mailed = signed
        ? await emailSignedCopy(req, emp, { docLabel: 'team member agreement', fileName: `Team Member Agreement (signed) - ${emp.name}.pdf`, bytes: signed, signedName: sig.name, signedAt })
        : { sent: false, reason: 'not_set_up' };
      const completed = await finishIfDone(empId);
      res.json({ ok: true, completed, ...mailOutcome(mailed) });
    } catch (e) { fail(res, e); }
  });

  // The new starter form: answers checked against starter-form.js, made into a PDF for the
  // accountant, signed, and filed (encrypted) on their record
  router.post('/employee/onboarding/starter', requireAuth, staffOnly, async (req, res) => {
    try {
      const b = req.body || {};
      const sig = readSigning(b);
      if (sig.error) return res.status(400).json({ error: sig.error });
      const empId = req.user.employee_id;
      if (!await agreementSigned(empId)) return res.status(409).json({ error: 'Please sign the team member agreement first' });
      const emp = await getEmployee(empId);
      const row = await onboardingRow(empId);
      if (!onboardingState(row, emp).needs_starter) return res.status(400).json({ error: 'There is no starter form for you to complete' });
      const v = checkAnswers(b.answers);
      if (v.errors) return res.status(400).json({ error: 'Some answers need checking', fields: v.errors });
      const signedAt = new Date();
      const pdf = await renderStarterPdf(v.answers, { employeeName: emp.name, signedName: sig.name, signedAt, signaturePng: sig.signature });
      const docId = await storeEmployeeDoc(empId, 'starter_form', `New starter form - ${emp.name}.pdf`, pdf, `${emp.name} (portal)`, true);
      await q(
        `INSERT INTO employee_onboarding (employee_id, starter_done_at, starter_doc_id, starter_answers) VALUES (?, ?, ?, ?)
         ON CONFLICT (employee_id) DO UPDATE SET starter_done_at = EXCLUDED.starter_done_at, starter_doc_id = EXCLUDED.starter_doc_id,
           starter_answers = EXCLUDED.starter_answers, updated_at = NOW()`,
        [empId, signedAt.toISOString(), docId, idCrypto.seal(Buffer.from(JSON.stringify(v.answers)).toString('base64'))]);
      const completed = await finishIfDone(empId);
      res.json({ ok: true, completed });
    } catch (e) { fail(res, e); }
  });

  // A member of staff can always get their own signed copies back
  router.get('/employee/onboarding/signed/:which', requireAuth, staffOnly, async (req, res) => {
    try {
      const col = req.params.which === 'nda' ? 'nda_doc_id' : req.params.which === 'starter' ? 'starter_doc_id' : null;
      let docId = null;
      if (req.params.which === 'contract') docId = ((await latestContract(req.user.employee_id)) || {}).signed_doc_id || null;
      else if (col) docId = ((await onboardingRow(req.user.employee_id)) || {})[col] || null;
      else return res.status(404).json({ error: 'Not found' });
      if (!docId) return res.status(404).json({ error: 'Not signed yet' });
      const { rows } = await q('SELECT file_name, file_data FROM employee_documents WHERE id = ? AND employee_id = ?', [docId, req.user.employee_id]);
      if (!rows[0]) return res.status(404).json({ error: 'Not found' });
      rows[0].file_data = idCrypto.open(rows[0].file_data).toString('base64');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${safeName(rows[0].file_name, 'signed.pdf')}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(Buffer.from(rows[0].file_data, 'base64'));
    } catch (e) { fail(res, e); }
  });

  // ── Contracts: one person's contract to sign ──
  // The original as uploaded (admin, or the person it was sent to)
  router.get('/contracts/:id/file', requireAuth, async (req, res) => {
    try {
      const { rows } = await q('SELECT employee_id, file_name, file_data, source, fields FROM employee_contracts WHERE id = ?', [req.params.id]);
      const r = rows[0];
      const allowed = r && (req.user.role === 'admin' || (req.user.role === 'employee' && Number(req.user.employee_id) === Number(r.employee_id)));
      if (!allowed) return res.status(404).json({ error: 'Contract not found' });
      // Made from the template and not signed yet: drawn now, with their latest details
      if (!r.file_data && r.source === 'template') return sendPdf(res, await renderTemplateContract(r.employee_id, r.fields), r.file_name, req.query.download);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${safeName(r.file_name, 'contract.pdf')}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(Buffer.from(r.file_data, 'base64'));
    } catch (e) { fail(res, e); }
  });

  // Admin: every contract sent to this person, newest first
  router.get('/employees/:id/contracts', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q(
        `SELECT id, file_name, file_size, uploaded_by, created_at, signed_at, signed_name, signed_doc_id, source, fields,
                emailed_at, emailed_to, invited_at
         FROM employee_contracts WHERE employee_id = ? ORDER BY id DESC`, [req.params.id]);
      res.json(rows);
    } catch (e) { fail(res, e); }
  });

  // Puts a contract in someone's onboarding to sign. Replaces one still waiting for a
  // signature; after a signed one it starts a new signing. Reopens their onboarding and lets them know.
  // Emails someone that their contract is waiting (they need a portal PIN to sign in)
  async function inviteToSign(req, emp, contractId, reminder) {
    if (!emp.has_pin) return { sent: false, reason: 'no_pin' };
    const m = messages.readyToSign({ name: emp.name, portalUrl: portalLink(req), signInEmail: emp.email, reminder });
    const out = await mail.send({ to: emp.email, subject: m.subject, html: m.html, text: m.text });
    if (out.sent) await q('UPDATE employee_contracts SET invited_at = NOW() WHERE id = ?', [contractId]);
    return out;
  }
  const inviteOutcome = out => (out.sent ? { emailed: true, emailed_to: out.to }
    : { emailed: false, emailed_to: null, email_problem: out.reason === 'no_pin' ? 'They have no portal PIN yet' : (MAIL_WHY[out.reason] || MAIL_WHY.failed) });

  async function sendContract(req, emp, c, by) {
    const pending = await latestContract(emp.id);
    let id;
    if (pending && !pending.signed_at) {
      await q(`UPDATE employee_contracts SET file_name = ?, file_data = ?, file_size = ?, uploaded_by = ?, source = ?, fields = ?, created_at = NOW() WHERE id = ?`,
        [c.file_name, c.file_data, c.file_size, by || null, c.source, c.fields ? JSON.stringify(c.fields) : null, pending.id]);
      id = pending.id;
    } else {
      id = (await q(`INSERT INTO employee_contracts (employee_id, file_name, file_data, file_size, uploaded_by, source, fields) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [emp.id, c.file_name, c.file_data, c.file_size, by || null, c.source, c.fields ? JSON.stringify(c.fields) : null])).rows[0].id;
    }
    // Someone who already finished onboarding is asked (banner + notification), not forced
    // through it again; someone still on their first onboarding stays as they were.
    await q(`INSERT INTO employee_onboarding (employee_id) VALUES (?)
             ON CONFLICT (employee_id) DO UPDATE SET
               required = CASE WHEN employee_onboarding.completed_at IS NOT NULL THEN false ELSE employee_onboarding.required END,
               completed_at = NULL, updated_at = NOW()`, [emp.id]);
    await q('INSERT INTO emp_notifications (employee_id, message, type) VALUES (?, ?, ?)',
      [emp.id, 'You have a new contract to sign. Open your profile checklist to read and sign it.', 'info']);
    return { id, replaced: !!(pending && !pending.signed_at), ...inviteOutcome(await inviteToSign(req, emp, id, false)) };
  }

  // Admin: whether their contract can be made automatically, and what is missing
  router.get('/employees/:id/contract-status', requireAuth, requireAdmin, async (req, res) => {
    try {
      const emp = await getEmployee(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee not found' });
      const row = await onboardingRow(emp.id);
      res.json({ missing: contractMissing(emp), onboarding_completed: !!(row && row.completed_at), fields: defaultContractFields(emp),
                 email_on: mail.configured(), email: emp.email || '', has_pin: !!emp.has_pin, sign_in_url: portalLink(req) });
    } catch (e) { fail(res, e); }
  });

  // Admin: their contract as it reads now (their address shows once they enter it)
  router.get('/employees/:id/contracts/preview', requireAuth, requireAdmin, async (req, res) => {
    try {
      const emp = await getEmployee(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee not found' });
      sendPdf(res, await renderTemplateContract(emp.id, null), `Employment contract - ${emp.name}.pdf`, req.query.download);
    } catch (e) { fail(res, e); }
  });

  // Admin: ask someone who has finished onboarding to sign their contract (made from the template)
  router.post('/employees/:id/contracts/generate', requireAuth, requireAdmin, async (req, res) => {
    try {
      const emp = await getEmployee(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee not found' });
      const missing = contractMissing(emp);
      if (missing.length) return res.status(400).json({ error: `Add their ${missing.join(', ')} first (Edit details)` });
      const out = await sendContract(req, emp, { file_name: `Employment contract - ${emp.name}.pdf`, file_data: null, file_size: 0, source: 'template', fields: null }, req.admin.username);
      res.json({ ok: true, ...out });
    } catch (e) { fail(res, e); }
  });

  // Admin: send a contract to sign. Replaces one still waiting for a signature; after a
  // signed one it starts a new signing. Reopens their onboarding and lets them know.
  router.post('/employees/:id/contracts', requireAuth, requireAdmin, async (req, res) => {
    try {
      const emp = await getEmployee(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee not found' });
      const { file_name, file_data } = req.body || {};
      if (!file_data) return res.status(400).json({ error: 'file_data required' });
      const kind = sniff(file_data);
      if (!kind || kind.ext !== 'pdf') return res.status(400).json({ error: 'Only PDF files can be uploaded' });
      const size = byteLength(file_data);
      if (size > MAX_FILE_BYTES) return res.status(413).json({ error: 'The PDF must be under 3 MB' });
      try { await PDFDocument.load(Buffer.from(file_data, 'base64')); }
      catch { return res.status(400).json({ error: 'That PDF could not be read. If it is password protected, remove the password and try again.' }); }
      const out = await sendContract(req, emp, { file_name: safeName(file_name, 'contract.pdf'), file_data, file_size: size, source: 'upload', fields: null }, req.admin.username);
      res.json({ ok: true, ...out });
    } catch (e) { fail(res, e); }
  });

  // Admin: email them that their contract is waiting (the first time, or as a reminder)
  router.post('/employees/:id/contracts/invite', requireAuth, requireAdmin, async (req, res) => {
    try {
      const emp = await getEmployee(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee not found' });
      if (!emp.has_pin) return res.status(400).json({ error: 'Give them a portal PIN first (Edit details), so they can sign in' });
      // A new starter's contract is made when they first open onboarding; make it now so it can be tracked
      await ensureContract(emp, await onboardingRow(emp.id));
      const c = await latestContract(emp.id);
      if (!c || c.signed_at) return res.status(400).json({ error: 'There is no contract waiting for their signature' });
      res.json({ ok: true, ...inviteOutcome(await inviteToSign(req, emp, c.id, !!c.invited_at)) });
    } catch (e) { fail(res, e); }
  });

  // Admin: email someone their signed contract again (a new address, or email was not set up then)
  router.post('/employees/:id/contracts/:cid/email', requireAuth, requireAdmin, async (req, res) => {
    try {
      const emp = await getEmployee(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee not found' });
      const { rows } = await q(
        `SELECT c.id, c.signed_at, c.signed_name, c.source, d.file_name, d.file_data
         FROM employee_contracts c JOIN employee_documents d ON d.id = c.signed_doc_id AND d.employee_id = c.employee_id
         WHERE c.id = ? AND c.employee_id = ? AND c.signed_at IS NOT NULL`, [req.params.cid, emp.id]);
      const c = rows[0];
      if (!c) return res.status(404).json({ error: 'There is no signed copy of that contract on their file' });
      const mailed = await emailSignedCopy(req, emp, { docLabel: c.source === 'template' ? 'employment contract' : 'contract',
        fileName: c.file_name, bytes: idCrypto.open(c.file_data), signedName: c.signed_name, signedAt: c.signed_at });
      if (mailed.sent) await q('UPDATE employee_contracts SET emailed_at = NOW(), emailed_to = ? WHERE id = ?', [mailed.to, c.id]);
      res.json({ ok: true, ...mailOutcome(mailed) });
    } catch (e) { fail(res, e); }
  });

  // Admin: whether email is set up, and a test message to prove it works
  router.get('/email/status', requireAuth, requireAdmin, (req, res) => {
    res.json({ configured: mail.configured(), from: mail.fromAddress(), office: mail.adminAddress() });
  });
  router.post('/email/test', requireAuth, requireAdmin, async (req, res) => {
    try {
      const to = mail.adminAddress() || mail.fromAddress();
      const m = messages.test();
      const out = await mail.send({ to, subject: m.subject, html: m.html, text: m.text });
      res.json({ sent: out.sent, to: out.sent ? out.to : to, problem: out.sent ? null : (MAIL_WHY[out.reason] || MAIL_WHY.failed), detail: out.error || null });
    } catch (e) { fail(res, e); }
  });

  // Admin: withdraw a contract that has not been signed yet
  router.delete('/contracts/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q('DELETE FROM employee_contracts WHERE id = ? AND signed_at IS NULL RETURNING employee_id', [req.params.id]);
      if (!rows.length) return res.status(409).json({ error: 'Only a contract that has not been signed can be withdrawn' });
      await finishIfDone(rows[0].employee_id);
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  // Staff: sign the contract sent to them; the signed copy goes on their file
  router.post('/employee/onboarding/contract', requireAuth, staffOnly, async (req, res) => {
    try {
      const sig = readSigning(req.body);
      if (sig.error) return res.status(400).json({ error: sig.error });
      const empId = req.user.employee_id;
      const c = await latestContract(empId);
      if (!c || c.signed_at) return res.status(400).json({ error: 'There is no contract waiting for your signature' });
      const emp = await getEmployee(empId);
      const signedAt = new Date();
      let original;
      if (c.source === 'template') {
        // Their name and address go into the contract, so those come first
        const row = await onboardingRow(empId);
        if (!row || !String(row.address || '').trim()) return res.status(409).json({ error: 'Please add your details (including your address) first' });
        // The copy they read, kept as the original; the signed one carries their signature and the date
        // The terms are fixed at the moment they sign
        const fields = c.fields || defaultContractFields(emp);
        const unsigned = await renderTemplateContract(empId, fields);
        await q('UPDATE employee_contracts SET file_data = ?, file_size = ?, fields = ? WHERE id = ?',
          [Buffer.from(unsigned).toString('base64'), unsigned.length, JSON.stringify(fields), c.id]);
        original = await renderTemplateContract(empId, fields, { signaturePng: sig.signature, signedAt });
      } else {
        const { rows } = await q('SELECT file_data FROM employee_contracts WHERE id = ?', [c.id]);
        original = Buffer.from(rows[0].file_data, 'base64');
      }
      const signed = await appendSignaturePage(original,
        { title: 'Contract: ' + c.file_name.replace(/\.pdf$/i, ''), signerName: sig.name, signaturePng: sig.signature, signedAt });
      const docId = await storeEmployeeDoc(empId, 'contract_signed', `Contract (signed) - ${emp.name}.pdf`, signed, `${emp.name} (portal)`);
      await q('UPDATE employee_contracts SET signed_at = ?, signed_name = ?, signed_doc_id = ? WHERE id = ? AND signed_at IS NULL',
        [signedAt.toISOString(), sig.name, docId, c.id]);
      // Their signed copy goes to them by email straight away, and the office is told
      const docLabel = c.source === 'template' ? 'employment contract' : 'contract';
      const mailed = await emailSignedCopy(req, emp, { docLabel, fileName: `Contract (signed) - ${emp.name}.pdf`, bytes: signed, signedName: sig.name, signedAt });
      if (mailed.sent) await q('UPDATE employee_contracts SET emailed_at = NOW(), emailed_to = ? WHERE id = ?', [mailed.to, c.id]);
      // (a mail server that just failed is not waited on twice)
      const note = tellOfficeSigned(emp, docLabel, signedAt, mailed).catch(() => {});
      if (mailed.reason !== 'failed') await note;
      const completed = await finishIfDone(empId);
      res.json({ ok: true, completed, ...mailOutcome(mailed) });
    } catch (e) { fail(res, e); }
  });

  // ── Admin: the NDA and starter sheet files ──
  router.get('/onboarding/templates', requireAuth, requireAdmin, async (req, res) => {
    try { res.json(await templateMeta()); } catch (e) { fail(res, e); }
  });

  router.post('/onboarding/templates/:key', requireAuth, requireAdmin, async (req, res) => {
    try {
      const key = req.params.key;
      if (!TEMPLATE_KEYS.includes(key)) return res.status(404).json({ error: 'Unknown file' });
      const { file_name, file_data } = req.body || {};
      if (!file_data) return res.status(400).json({ error: 'file_data required' });
      const kind = sniff(file_data);
      if (!kind || kind.ext !== 'pdf') return res.status(400).json({ error: 'Only PDF files can be uploaded' });
      const size = byteLength(file_data);
      if (size > MAX_FILE_BYTES) return res.status(413).json({ error: 'The PDF must be under 3 MB' });
      const bytes = Buffer.from(file_data, 'base64');
      let pages;
      try { pages = (await PDFDocument.load(bytes)).getPageCount(); }
      catch { return res.status(400).json({ error: 'That PDF could not be read. If it is password protected, remove the password and try again.' }); }
      await q(
        `INSERT INTO onboarding_templates (key, file_name, file_data, file_size, uploaded_by, updated_at)
         VALUES (?, ?, ?, ?, ?, NOW())
         ON CONFLICT (key) DO UPDATE SET file_name = EXCLUDED.file_name, file_data = EXCLUDED.file_data,
           file_size = EXCLUDED.file_size, uploaded_by = EXCLUDED.uploaded_by, updated_at = NOW()`,
        [key, safeName(file_name, `${key}.pdf`), file_data, size, req.admin.username || null]);
      res.json({ ok: true, pages });
    } catch (e) { fail(res, e); }
  });

  router.delete('/onboarding/templates/:key', requireAuth, requireAdmin, async (req, res) => {
    try {
      if (!TEMPLATE_KEYS.includes(req.params.key)) return res.status(404).json({ error: 'Unknown file' });
      await q('DELETE FROM onboarding_templates WHERE key = ?', [req.params.key]);
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  // Staff read these in the wizard, so any signed-in user may fetch them
  router.get('/onboarding/templates/:key/file', requireAuth, async (req, res) => {
    try {
      if (!TEMPLATE_KEYS.includes(req.params.key)) return res.status(404).json({ error: 'Unknown file' });
      const { rows } = await q('SELECT file_name, file_data FROM onboarding_templates WHERE key = ?', [req.params.key]);
      const builtin = !rows[0] && req.params.key === 'nda' && builtinAgreementBytes;
      if (!rows[0] && !builtin) return res.status(404).json({ error: 'Not set up' });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${safeName(builtin ? BUILTIN_AGREEMENT.file_name : rows[0].file_name, 'document.pdf')}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(builtin ? builtinAgreementBytes : Buffer.from(rows[0].file_data, 'base64'));
    } catch (e) { fail(res, e); }
  });

  router.get('/nda-text', requireAuth, async (req, res) => {
    try { res.json({ text: await ndaText(), is_default: (await ndaText()) === DEFAULT_NDA }); } catch (e) { fail(res, e); }
  });

  router.put('/nda-text', requireAuth, requireAdmin, async (req, res) => {
    try {
      const text = String(req.body.text || '').trim().slice(0, 20000);
      await q(
        `INSERT INTO app_settings (key, value) VALUES ('nda_text', ?)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [text]);
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  // Admin: one line per current member of staff, with what they have signed or handed in.
  // Dates only: no ID file, address or pay goes out with this.
  router.get('/onboarding/checklist', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q(
        `SELECT e.id, e.name, e.phone, e.employment_type, e.starter_form_required,
                o.employee_id AS ob_id, o.date_of_birth::TEXT AS dob_text, o.address, o.id_doc_name, o.id_uploaded_at,
                o.nda_signed_at, o.starter_done_at, o.completed_at, o.required,
                c.id AS contract_id, c.signed_at AS contract_signed_at
         FROM employees e
         LEFT JOIN employee_onboarding o ON o.employee_id = e.id
         LEFT JOIN LATERAL (SELECT id, signed_at FROM employee_contracts WHERE employee_id = e.id ORDER BY id DESC LIMIT 1) c ON true
         WHERE e.active = 1
         ORDER BY LOWER(e.name)`);
      res.json(rows.map(r => {
        const st = onboardingState(r.ob_id ? r : null, r, undefined, r.contract_id ? { signed_at: r.contract_signed_at } : null);
        return {
          id: r.id, name: r.name, employment_type: r.employment_type,
          steps: st.steps, completed: st.completed,
          dates: { contract: r.contract_signed_at || null, nda: r.nda_signed_at || null, starter: r.starter_done_at || null, id: r.id_uploaded_at || null },
        };
      }));
    } catch (e) { fail(res, e); }
  });

  // Admin: how far along someone is, and what they gave us
  router.get('/employees/:id/onboarding', requireAuth, requireAdmin, async (req, res) => {
    try {
      const emp = await getEmployee(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Not found' });
      const row = await onboardingRow(emp.id);
      res.json({
        ...onboardingState(row, emp, await templateMeta(), await latestContract(emp.id)),
        started: !!row,
        date_of_birth: row ? row.dob_text : null,
        address: row ? row.address : '',
        emergency_contact_name: row ? row.emergency_contact_name : '',
        emergency_contact_phone: row ? row.emergency_contact_phone : '',
        id_doc: row && row.id_doc_name ? { type: row.id_doc_type, name: row.id_doc_name, uploaded_at: row.id_uploaded_at } : null,
        nda: row && row.nda_signed_at ? { signed_name: row.nda_signed_name, signed_at: row.nda_signed_at, doc_id: row.nda_doc_id || null } : null,
        starter: row && row.starter_done_at ? { signed_at: row.starter_done_at, doc_id: row.starter_doc_id || null } : null,
        completed_at: row ? row.completed_at : null,
      });
    } catch (e) { fail(res, e); }
  });

  router.get('/employees/:id/onboarding/id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q('SELECT id_doc_name, id_doc_data FROM employee_onboarding WHERE employee_id = ?', [req.params.id]);
      const r = rows[0];
      if (!r || !r.id_doc_data) return res.status(404).json({ error: 'No ID uploaded' });
      const bytes = idCrypto.open(r.id_doc_data);
      const kind = sniff(bytes.subarray(0, 16).toString('base64')) || { mime: 'application/octet-stream' };
      await logIdEvent(Number(req.params.id), 'viewed', req.admin && req.admin.username, req);
      res.setHeader('Content-Type', kind.mime);
      res.setHeader('Content-Disposition', `inline; filename="${safeName(r.id_doc_name, 'id-document')}"`);
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.send(bytes);
    } catch (e) { fail(res, e); }
  });

  // Admin: delete someone's ID (e.g. once it has been checked, or when they leave)
  router.delete('/employees/:id/onboarding/id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q(
        `UPDATE employee_onboarding SET id_doc_data = NULL, id_doc_name = NULL, id_doc_type = NULL, id_uploaded_at = NULL, updated_at = NOW()
         WHERE employee_id = ? AND id_doc_data IS NOT NULL RETURNING employee_id`, [req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'No ID on file' });
      await logIdEvent(Number(req.params.id), 'deleted', req.admin && req.admin.username, req);
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  // Admin: who uploaded, opened or deleted their ID, newest first
  router.get('/employees/:id/onboarding/id/history', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q('SELECT action, by_name, at FROM id_doc_events WHERE employee_id = ? ORDER BY at DESC LIMIT 20', [req.params.id]);
      res.json(rows);
    } catch (e) { res.json([]); }
  });

  // A printable copy of exactly what was signed; "Print > Save as PDF" makes the file
  router.get('/employees/:id/onboarding/nda', requireAuth, requireAdmin, async (req, res) => {
    try {
      const emp = await getEmployee(req.params.id);
      const row = emp && await onboardingRow(emp.id);
      if (!row || !row.nda_signed_at) return res.status(404).send('This person has not signed the NDA yet.');
      if (row.nda_doc_id) return res.redirect(`/api/employee-documents/${row.nda_doc_id}`);
      const when = new Date(row.nda_signed_at).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/London' });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Signed NDA – ${esc(emp.name)}</title>
<style>body{font:15px/1.6 Georgia,serif;max-width:720px;margin:40px auto;padding:0 20px;color:#111}
pre{white-space:pre-wrap;font:inherit}.sig{margin-top:36px;border-top:1px solid #999;padding-top:14px}
.sig img{display:block;max-width:320px;max-height:120px;margin:8px 0}.meta{color:#555;font-size:13px}
@media print{.noprint{display:none}}</style></head><body>
<p class="noprint meta"><a href="#" onclick="window.print();return false">Print or save as PDF</a></p>
<pre>${esc(row.nda_text)}</pre>
<div class="sig"><strong>Signed by:</strong> ${esc(row.nda_signed_name)}
${row.nda_signature ? `<img alt="Signature" src="${row.nda_signature}">` : ''}
<div class="meta">Employee record: ${esc(emp.name)} · Signed ${esc(when)}</div></div></body></html>`);
    } catch (e) { fail(res, e); }
  });

  // Make someone onboard (again): clears the signature so they re-sign, keeps their details
  router.post('/employees/:id/onboarding/require', requireAuth, requireAdmin, async (req, res) => {
    try {
      const emp = await getEmployee(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Not found' });
      await q(
        `INSERT INTO employee_onboarding (employee_id, required) VALUES (?, true)
         ON CONFLICT (employee_id) DO UPDATE SET required = true, completed_at = NULL,
           nda_signed_at = NULL, nda_signed_name = NULL, nda_signature = NULL, nda_text = NULL, nda_doc_id = NULL,
           starter_done_at = NULL, starter_doc_id = NULL, updated_at = NOW()`,
        [emp.id]);
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  // ═══ PAYSLIPS ════════════════════════════════════════════════════════════

  router.get('/employees/:id/payslips', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q(
        `SELECT id, pay_year, pay_month, file_name, file_size, uploaded_by, created_at, payment_amount
         FROM employee_payslips WHERE employee_id = ? ORDER BY pay_year DESC, pay_month DESC`, [req.params.id]);
      res.json(rows);
    } catch (e) { fail(res, e); }
  });

  router.post('/employees/:id/payslips', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { file_name, file_data } = req.body || {};
      const year = parseInt(req.body.pay_year, 10), month = parseInt(req.body.pay_month, 10);
      if (!(year >= 2000 && year <= 2100) || !(month >= 1 && month <= 12)) return res.status(400).json({ error: 'Choose the month this payslip is for' });
      if (!file_data) return res.status(400).json({ error: 'file_data required' });
      const kind = sniff(file_data);
      if (!kind || kind.ext !== 'pdf') return res.status(400).json({ error: 'Only PDF files can be uploaded' });
      const size = byteLength(file_data);
      if (size > MAX_FILE_BYTES) return res.status(413).json({ error: 'PDF must be under 3 MB' });
      const emp = await getEmployee(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee not found' });
      if (emp.employment_type !== 'payroll') return res.status(400).json({ error: 'Payslips are only for payroll staff' });
      // The figures on it are read and kept beside the file, so the Salary page can work out the months to come
      const slip = readPayslip(Buffer.from(file_data, 'base64'), file_name), figures = figuresToKeep(slip, year, month);
      if (slip.several) return res.status(400).json({ error: slip.problems[0] });
      // What is printed on it is checked against the month and the person it is being filed
      // for: a payslip under the wrong month sets the wrong month's pay, and under the wrong
      // person it is theirs to open. The page asks, and sends the answer back.
      if (slip.period && (slip.period.year !== year || slip.period.month !== month) && !req.body.confirm_month) {
        return res.status(409).json({ check: 'month', says: { year: slip.period.year, month: slip.period.month },
          error: `This payslip says it is for ${MONTH_NAMES[slip.period.month - 1]} ${slip.period.year}, not ${MONTH_NAMES[month - 1]} ${year}.` });
      }
      const printed = nameKey(slip.name);
      if (printed && !req.body.confirm_name && !matchPerson(slip.name, [{ id: emp.id, name: emp.name }]).id) {
        const { rows: known } = await q('SELECT employee_id FROM payslip_names WHERE name_key = ?', [printed]).catch(() => ({ rows: [] }));
        if (!known[0] || Number(known[0].employee_id) !== Number(emp.id)) {
          return res.status(409).json({ check: 'name', says_name: slip.name, error: `This payslip says \u201c${slip.name.slice(0, 80)}\u201d, not ${emp.name}.` });
        }
      }
      const { rows } = await q(
        `INSERT INTO employee_payslips (employee_id, pay_year, pay_month, file_name, file_data, file_size, uploaded_by, figures, payment_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (employee_id, pay_year, pay_month) DO UPDATE SET file_name = EXCLUDED.file_name,
           file_data = EXCLUDED.file_data, file_size = EXCLUDED.file_size, uploaded_by = EXCLUDED.uploaded_by,
           figures = EXCLUDED.figures, payment_amount = EXCLUDED.payment_amount, created_at = NOW()
         RETURNING id, pay_year, pay_month, file_name, file_size, uploaded_by, created_at, payment_amount`,
        [emp.id, year, month, safeName(file_name, 'payslip.pdf'), file_data, size, req.admin.username || null, figures ? JSON.stringify(figures) : null, slip.payment]);
      await q('INSERT INTO emp_notifications (employee_id, message, type) VALUES (?, ?, ?)',
        [emp.id, `Your payslip for ${MONTH_NAMES[month - 1]} ${year} is now available in Payslips.`, 'info']);
      // (the printed name is remembered against them, or forgotten when it is their own: as on the Salary page)
      if (printed && printed !== nameKey(emp.name)) await q(`INSERT INTO payslip_names (name_key, employee_id) VALUES (?, ?) ON CONFLICT (name_key) DO UPDATE SET employee_id = EXCLUDED.employee_id`, [printed, emp.id]).catch(() => {});
      else if (printed) await q('DELETE FROM payslip_names WHERE name_key = ?', [printed]).catch(() => {});
      res.json(rows[0]);
    } catch (e) { fail(res, e); }
  });

  router.delete('/payslips/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q('DELETE FROM employee_payslips WHERE id = ? RETURNING employee_id, pay_year, pay_month', [req.params.id]);
      // The notice telling them it was there goes too (it may have been filed against the wrong person)
      if (rows[0]) await q('DELETE FROM emp_notifications WHERE employee_id = ? AND message = ?',
        [rows[0].employee_id, `Your payslip for ${MONTH_NAMES[rows[0].pay_month - 1]} ${rows[0].pay_year} is now available in Payslips.`]).catch(() => {});
      // ...and so does any printed name remembered against them, so the next upload asks whose it is
      if (rows[0]) await q('DELETE FROM payslip_names WHERE employee_id = ?', [rows[0].employee_id]).catch(() => {});
      res.json({ success: true });
    } catch (e) { fail(res, e); }
  });

  // Admins can open any; staff only their own
  router.get('/payslips/:id/file', requireAuth, async (req, res) => {
    try {
      const { rows } = await q('SELECT employee_id, file_name, file_data FROM employee_payslips WHERE id = ?', [req.params.id]);
      const r = rows[0];
      const allowed = r && (req.user.role === 'admin' || (req.user.role === 'employee' && Number(req.user.employee_id) === Number(r.employee_id)));
      if (!r || !allowed) return res.status(404).json({ error: 'Payslip not found' });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${safeName(r.file_name, 'payslip.pdf')}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(Buffer.from(r.file_data, 'base64'));
    } catch (e) { fail(res, e); }
  });

  router.get('/employee/payslips', requireAuth, staffOnly, async (req, res) => {
    try {
      const { rows } = await q(
        `SELECT id, pay_year, pay_month, file_name, file_size, created_at FROM employee_payslips
         WHERE employee_id = ? ORDER BY pay_year DESC, pay_month DESC`, [req.user.employee_id]);
      res.json(rows);
    } catch (e) { fail(res, e); }
  });

  // ═══ WARNINGS ════════════════════════════════════════════════════════════

  const WARNING_LEVELS = { verbal: 'Verbal warning', written: 'Written warning', final: 'Final written warning' };
  const warningCols = `id, issued_on::TEXT AS issued_on, level, reason, issued_by, created_at`;

  router.get('/employees/:id/warnings', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q(`SELECT ${warningCols} FROM employee_warnings WHERE employee_id = ? ORDER BY issued_on DESC, id DESC`, [req.params.id]);
      res.json(rows);
    } catch (e) { fail(res, e); }
  });

  router.post('/employees/:id/warnings', requireAuth, requireAdmin, async (req, res) => {
    try {
      const reason = String((req.body || {}).reason || '').replace(/\r/g, '').trim().slice(0, 2000);
      const level = WARNING_LEVELS[req.body.level] ? req.body.level : 'written';
      const issuedOn = /^\d{4}-\d{2}-\d{2}$/.test(req.body.issued_on || '') ? req.body.issued_on : new Date().toISOString().slice(0, 10);
      if (!reason) return res.status(400).json({ error: 'Give the reason for the warning' });
      const emp = await getEmployee(req.params.id);
      if (!emp) return res.status(404).json({ error: 'Employee not found' });
      const { rows } = await q(
        `INSERT INTO employee_warnings (employee_id, issued_on, level, reason, issued_by) VALUES (?, ?, ?, ?, ?) RETURNING ${warningCols}`,
        [emp.id, issuedOn, level, reason, req.admin.username || null]);
      await q('INSERT INTO emp_notifications (employee_id, message, type) VALUES (?, ?, ?)',
        [emp.id, `You have received a ${WARNING_LEVELS[level].toLowerCase()}: ${reason}`, 'warning']);
      res.json(rows[0]);
    } catch (e) { fail(res, e); }
  });

  // Removing one (e.g. issued by mistake) takes it off their portal too
  router.delete('/warnings/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      await q('DELETE FROM employee_warnings WHERE id = ?', [req.params.id]);
      res.json({ success: true });
    } catch (e) { fail(res, e); }
  });

  router.get('/employee/warnings', requireAuth, staffOnly, async (req, res) => {
    try {
      const { rows } = await q(`SELECT id, issued_on::TEXT AS issued_on, level, reason FROM employee_warnings WHERE employee_id = ? ORDER BY issued_on DESC, id DESC`, [req.user.employee_id]);
      res.json(rows);
    } catch (e) { fail(res, e); }
  });

  // ═══ PROBATION ═══════════════════════════════════════════════════════════

  // Everyone whose probation review has not been marked done, soonest first
  router.get('/probation', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await q(
        `SELECT id, name, job_title, department, start_date::TEXT AS start_date,
                probation_end_date::TEXT AS probation_end_date
         FROM employees WHERE active = 1 AND probation_end_date IS NOT NULL AND probation_review_done_at IS NULL
         ORDER BY probation_end_date, name`);
      const now = Date.parse(today() + 'T00:00:00Z');
      res.json(rows.map(r => ({ ...r, days_left: Math.round((Date.parse(r.probation_end_date + 'T00:00:00Z') - now) / 86400000) })));
    } catch (e) { fail(res, e); }
  });

  router.post('/employees/:id/probation/complete', requireAuth, requireAdmin, async (req, res) => {
    try {
      const date = ISO_DATE.test(req.body && req.body.date) ? req.body.date : today();
      const { rows } = await q('UPDATE employees SET probation_review_done_at = ? WHERE id = ? RETURNING id', [date, req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'Not found' });
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  return router;
}

module.exports = { createPortalRouter, DEFAULT_NDA, sniff, byteLength, addDays };
