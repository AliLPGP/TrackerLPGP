'use strict';

const express = require('express');
const programme = require('./programme-2027');

/**
 * The 2027 calendar that came with the app, set beside the events list.
 *
 * The events list (portfolio_events) is the one set of events and dates. The
 * calendar is the confirmed 2027 programme the office sent, and it fills the
 * list: it offers its events that are not in the list yet, and asks before
 * treating an event already there as one of its own.
 *
 * Its dates are confirmed, so nobody is asked about those. An event in the
 * list that came from the calendar takes its confirmed date by itself, once
 * (applyConfirmedDates, run when the server starts). After that the list is
 * what counts: a date somebody changes there stays as they set it, until the
 * calendar itself names a new date for that event. Names are never touched.
 *
 *   GET  /api/programme/2027        every calendar event with where it stands:
 *                                   linked (in the list, carrying the
 *                                   calendar's key), suggested (an event in
 *                                   the list looks like it; a person decides)
 *                                   or missing (not in the list).
 *   POST /api/programme/2027/apply  the person's decisions, one per event:
 *                                   { key, action: 'create' | 'rename' | 'merge' | 'skip' | 'leave', row_id? }
 *   POST /api/programme/2027/dates-seen   the note saying which dates were
 *                                   brought in line has been read
 *
 * Nothing is ever renamed without a decision in the request body. A rename
 * keeps the row's id, so every deal allocated to it stays allocated.
 * Re-running with the same decisions is a no-op: a row that already carries
 * the key is left alone.
 *
 * A merge is for the other way round: the event already has its linked row
 * and an older shorthand row ("OPS Miami") still sits beside it with deals
 * on it. The deals move to the linked row, the linked row keeps its id, and
 * the old row goes. Money never sits nowhere: each step leaves every
 * allocation on one row or the other, and a step that finds nothing to do
 * is a no-op, so a merge that failed half way can simply be applied again.
 *
 * "Leave it out" (skip) and "a different event" (leave, or a create beside a
 * row that looked like it) are remembered, so the panel asks about an event
 * once and takes no for an answer.
 */

// What a person has already said: the calendar entries to leave out of the
// list, and the rows in the list that are events of their own, not a match
// for anything on the calendar.
const CHOICES_KEY = 'programme_2027_choices';
const CALENDAR_KEYS = new Set(programme.EVENTS.map((e) => e.key));
async function loadChoices(q) {
  let saved = {};
  try {
    const { rows } = await q(`SELECT value FROM app_settings WHERE key = ?`, [CHOICES_KEY]);
    saved = rows.length ? JSON.parse(rows[0].value || '{}') : {};
  } catch { saved = {}; }
  const list = (v) => (Array.isArray(v) ? v.map(String) : []);
  return {
    leftOut: new Set(list(saved && saved.left_out).filter((k) => CALENDAR_KEYS.has(k))),
    ownRows: new Set(list(saved && saved.own_rows).map(Number).filter(Number.isInteger)),
  };
}
async function saveChoices(q, c) {
  await q(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [CHOICES_KEY, JSON.stringify({ left_out: [...c.leftOut].sort(), own_rows: [...c.ownRows].sort((a, b) => a - b) })]);
}

// Which date survives when a row takes on a programme entry (a rename), is
// folded into one (a merge) or is given its confirmed date. The entry wins
// when it names a day. When it only says "May TBC" and the row already holds
// a real day in that month (15 April, not a 1st-of-the-month placeholder),
// the row knows more than the entry does, and its day is kept.
function keptDate(target, row) {
  const rowDate = programme.isoDate(row.event_date);
  const rowIsPlaceholder = !rowDate || row.date_tbc || rowDate.endsWith('-01');
  if (rowIsPlaceholder) return { date: target.date, tbc: target.tbc };
  if (target.tbc === 'date' || !target.date) return { date: rowDate, tbc: '' };
  if (target.tbc === 'day' && target.date.slice(0, 7) === rowDate.slice(0, 7)) {
    return { date: rowDate, tbc: '' };
  }
  return { date: target.date, tbc: target.tbc };
}

// The confirmed dates that have been given to the list already, one mark per
// calendar event ("2027-04-22|"), and the changes that made which nobody has
// read about yet. A mark is what lets a later edit in the list stand: the
// same confirmed date is never applied twice.
// `named` does the same for an event the calendar has renamed (its `was`): the
// name the list was last given, so a name somebody types afterwards stands too.
// `hotels` is that again for the Hotels page, which files its rows by a typed
// event name and a year rather than by a link to the list.
const CONFIRMED_KEY = 'programme_2027_confirmed';
const dateMark = (e) => `${e.date || ''}|${e.tbc || ''}`;
const sameName = (a, b) => String(a || '').trim().replace(/\s+/g, ' ').toLowerCase() === String(b || '').trim().replace(/\s+/g, ' ').toLowerCase();
async function loadConfirmed(q) {
  let saved = {};
  try {
    const { rows } = await q(`SELECT value FROM app_settings WHERE key = ?`, [CONFIRMED_KEY]);
    saved = rows.length ? JSON.parse(rows[0].value || '{}') : {};
  } catch { saved = {}; }
  const marks = (from) => {
    const out = {};
    if (from && typeof from === 'object') for (const [k, v] of Object.entries(from)) if (CALENDAR_KEYS.has(k)) out[k] = String(v);
    return out;
  };
  return {
    applied: marks(saved && saved.applied), named: marks(saved && saved.named), hotels: marks(saved && saved.hotels),
    updates: Array.isArray(saved && saved.updates) ? saved.updates : [],
  };
}
async function saveConfirmed(q, state) {
  await q(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [CONFIRMED_KEY, JSON.stringify({ applied: state.applied, named: state.named || {}, hotels: state.hotels || {}, updates: state.updates.slice(-50) })]);
}

/**
 * Give every event in the list its confirmed date from the calendar, where it
 * has not had that date already, and its confirmed name where the calendar
 * has renamed it. A renamed event's hotel rows for the year take the new name
 * as well. Returns the changes made this time; they are also kept until
 * somebody has read them (GET /2027 hands them out).
 *
 * Safe to run on every start: an event whose confirmed date (and name) has
 * been applied is skipped without a look at the list, and with nothing to do
 * it costs one read of app_settings.
 */
async function applyConfirmedDates(q) {
  const state = await loadConfirmed(q);
  const due = programme.EVENTS.filter((e) => state.applied[e.key] !== dateMark(e));
  // Only an event the calendar has renamed is ever given a name: the others keep whatever they are called
  const dueNames = programme.EVENTS.filter((e) => Array.isArray(e.was) && e.was.length && state.named[e.key] !== e.name);
  const dueHotels = programme.EVENTS.filter((e) => Array.isArray(e.was) && e.was.length && state.hotels[e.key] !== e.name);
  if (!due.length && !dueNames.length && !dueHotels.length) return [];
  const { rows } = (due.length || dueNames.length) ? await q(
    `SELECT id, name, notes, to_char(event_date, 'YYYY-MM-DD') AS event_date, date_tbc, programme_key
       FROM portfolio_events WHERE programme_key IS NOT NULL`) : { rows: [] };
  const byKey = new Map(rows.map((r) => [r.programme_key, r]));
  const made = [];
  let marked = false;

  // Names first, so a date change reported below carries the event's new name
  for (const e of dueNames) {
    const pkey = programme.programmeKey(e);
    const row = byKey.get(pkey);
    if (!row) continue;                       // not in the list (yet): it is given the new name when it is added
    const had = String(row.name || '').trim();
    if (had !== e.name) {
      // A name somebody typed themselves is kept in the notes; the calendar's own earlier name is not worth keeping
      const typed = had && !sameName(had, e.name) && !e.was.some((w) => sameName(w, had));
      const notes = typed ? [row.notes, `Previously "${had}"`].filter(Boolean).join(' · ') : (row.notes || '');
      const { rows: done } = await q(
        `UPDATE portfolio_events SET name = ?, notes = ? WHERE id = ? AND programme_key = ? RETURNING id`,
        [e.name, notes, row.id, pkey]);
      if (!done.length) continue;             // the row went or was unlinked meanwhile: nothing to mark
      if (!sameName(had, e.name)) made.push({ key: e.key, id: row.id, name: e.name, was: had });
      row.name = e.name; row.notes = notes;
    }
    state.named[e.key] = e.name;
    marked = true;
  }

  for (const e of due) {
    const pkey = programme.programmeKey(e);
    const row = byKey.get(pkey);
    if (!row) continue;                       // not in the list (yet): it takes the date when it is added
    const want = keptDate({ date: e.date, tbc: e.tbc }, row);
    const have = { date: programme.isoDate(row.event_date), tbc: row.date_tbc || '' };
    if (have.date !== want.date || have.tbc !== (want.tbc || '')) {
      const { rows: done } = await q(
        `UPDATE portfolio_events SET event_date = ?, date_tbc = ? WHERE id = ? AND programme_key = ? RETURNING id`,
        [want.date, want.tbc || '', row.id, pkey]);
      if (!done.length) continue;             // the row went or was unlinked meanwhile: nothing to mark
      made.push({ key: e.key, id: row.id, name: row.name || e.name, from: have, to: { date: want.date, tbc: want.tbc || '' } });
    }
    state.applied[e.key] = dateMark(e);
    marked = true;
  }

  // The Hotels page has no link to the list: a row there is an event name somebody typed and
  // a year. A row of this programme's year still under the calendar's earlier name is that
  // event, so it takes the new name too. Rows of other years are other editions and are left
  // alone, as is any row under a name of somebody's own.
  const hotelsOnly = [];
  for (const e of dueHotels) {
    let n = 0;
    try {
      for (const old of e.was) {
        const { rows: done } = await q(
          `UPDATE hotel_expenses SET event_name = ? WHERE event_year = ? AND lower(btrim(event_name)) = lower(btrim(?)) RETURNING id`,
          [e.name, programme.PROGRAMME_YEAR, old]);
        n += done.length;
      }
    } catch (err) {
      console.warn(`Hotel rows for ${e.key} not renamed:`, err.message);
      continue;                               // not marked: tried again at the next start
    }
    state.hotels[e.key] = e.name;
    marked = true;
    if (!n) continue;
    const told = made.find((m) => m.key === e.key && m.was);
    if (told) told.hotels = n;
    else hotelsOnly.push({ key: e.key, name: e.name, was: e.was[0], hotels: n });
  }

  if (marked) {
    // One note per event: a newer change of the same kind replaces the older one,
    // and a new name and a new date for the same event are told together.
    const notes = new Map(state.updates.filter((u) => u && u.key).map((u) => [u.key, u]));
    for (const m of made) notes.set(m.key, { ...(notes.get(m.key) || {}), ...m });
    for (const h of hotelsOnly) {
      const have = notes.get(h.key);
      notes.set(h.key, have ? { ...have, hotels: h.hotels } : { ...h, hotels_only: true });
    }
    state.updates = [...notes.values()];
    await saveConfirmed(q, state);
  }
  return [...made, ...hotelsOnly];
}

/**
 * An event from the calendar was deleted from the list on purpose: remember
 * to leave it out, so it is not offered again as "not in your list yet".
 */
async function leaveOutProgrammeEntry(q, programmeKey) {
  const key = String(programmeKey || '').replace(`${programme.PROGRAMME_YEAR}:`, '');
  if (!CALENDAR_KEYS.has(key)) return false;
  const choices = await loadChoices(q);
  if (choices.leftOut.has(key)) return false;
  choices.leftOut.add(key);
  await saveChoices(q, choices);
  return true;
}

function createProgrammeRouter({ q, requireAuth, requireAdminOrManager }) {
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));

  const guards = [requireAuth, requireAdminOrManager].filter(Boolean);

  // The year a row belongs to: its programme year when set, else the year of
  // its date. A row with neither belongs to no year and can never be renamed
  // into the programme -- only created rows and dated rows can.
  const { rowYear, isoDate } = programme;

  async function loadRows() {
    const { rows } = await q(`
      SELECT pe.id, pe.name, to_char(pe.event_date, 'YYYY-MM-DD') AS event_date, pe.location, pe.notes, pe.producer,
             pe.date_tbc, pe.programme_year, pe.programme_key,
             COUNT(DISTINCT de.deal_id) AS deal_count
      FROM portfolio_events pe
      LEFT JOIN deal_events de ON de.event_id = pe.id
      GROUP BY pe.id
      ORDER BY pe.event_date NULLS LAST, pe.name`);
    return rows.map((r) => ({ ...r, deal_count: Number(r.deal_count) || 0 }));
  }

  router.get('/2027', ...guards, async (_req, res) => {
    try {
      const rows = await loadRows();
      const choices = await loadChoices(q);
      const items = programme.reconcile(rows, choices.ownRows).map((it) => {
        if (it.status === 'linked') return it;
        // `takes`: the date the matched row would carry if a person says "same event"
        const takes = it.suggestion ? keptDate({ date: it.date, tbc: it.tbc }, it.suggestion) : null;
        return { ...it, left_out: choices.leftOut.has(it.key), ...(takes ? { takes: { date: takes.date, tbc: takes.tbc || '' } } : {}) };
      });
      const open = items.filter((i) => i.status !== 'linked' && !i.left_out);
      res.json({
        year: programme.PROGRAMME_YEAR,
        producers: programme.PRODUCERS,
        series: programme.SERIES,
        not_running: programme.NOT_RUNNING,
        counts: {
          linked: items.filter((i) => i.status === 'linked').length,
          suggested: open.filter((i) => i.status === 'suggested').length,
          missing: open.filter((i) => i.status === 'missing').length,
          duplicates: items.filter((i) => i.status === 'linked' && i.duplicate).length,
          left_out: items.filter((i) => i.left_out).length,
        },
        items,
        // Dates brought in line with the confirmed calendar that nobody has read about yet
        date_updates: (await loadConfirmed(q)).updates,
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  router.post('/2027/apply', ...guards, async (req, res) => {
    const decisions = Array.isArray(req.body && req.body.decisions) ? req.body.decisions : null;
    if (!decisions) return res.status(400).json({ error: 'decisions[] is required' });

    const byKey = new Map(programme.EVENTS.map((e) => [e.key, e]));
    const results = [];
    try {
      const existing = await loadRows();
      const linked = new Set(existing.filter((r) => r.programme_key).map((r) => r.programme_key));
      // Remembered as each decision lands, so a failure further down loses nothing
      const choices = await loadChoices(q);
      const remember = async (set, value, on = true) => {
        if (set.has(value) === on) return;
        if (on) set.add(value); else set.delete(value);
        await saveChoices(q, choices);
      };
      // An event that enters the list here has its confirmed date from this moment:
      // marked, so a date somebody gives it afterwards is not put back at the next start.
      const confirmed = await loadConfirmed(q);
      const markDated = async (canon) => {
        const renamed = Array.isArray(canon.was) && canon.was.length > 0;
        if (confirmed.applied[canon.key] === dateMark(canon) && (!renamed || confirmed.named[canon.key] === canon.name)) return;
        confirmed.applied[canon.key] = dateMark(canon);
        if (renamed) confirmed.named[canon.key] = canon.name;   // it was just given this name: a later edit stands
        await saveConfirmed(q, confirmed);
      };

      for (const d of decisions) {
        const canon = byKey.get(d && d.key);
        if (!canon) { results.push({ key: d && d.key, outcome: 'unknown-key' }); continue; }
        const pkey = programme.programmeKey(canon);
        // "A different event": the older row beside a linked event stays as it is, and is not asked about again.
        if (d.action === 'leave') {
          const rowId = Number.parseInt(d.row_id, 10);
          if (!Number.isInteger(rowId)) { results.push({ key: canon.key, outcome: 'row-not-found' }); continue; }
          await remember(choices.ownRows, rowId);
          results.push({ key: canon.key, outcome: 'left', id: rowId });
          continue;
        }
        // A merge is the one other action that wants the event already linked.
        if (linked.has(pkey) && d.action !== 'merge') { results.push({ key: canon.key, outcome: 'already-linked' }); continue; }

        const fields = [
          canon.name, canon.date, canon.location, canon.producer, canon.tbc,
          programme.PROGRAMME_YEAR, pkey,
        ];

        if (d.action === 'rename') {
          const rowId = Number.parseInt(d.row_id, 10);
          const row = existing.find((r) => r.id === rowId);
          if (!row) { results.push({ key: canon.key, outcome: 'row-not-found' }); continue; }
          if (row.programme_key) { results.push({ key: canon.key, outcome: 'row-already-linked' }); continue; }
          // Only a row from the programme's own year can become one of its
          // events. A 2026 row carries 2026 deals; renaming it would move
          // last year's money into next year's programme.
          if (rowYear(row) !== programme.PROGRAMME_YEAR) {
            results.push({ key: canon.key, outcome: 'row-wrong-year', id: rowId });
            continue;
          }
          // The old name is kept in notes, so nobody has to remember that
          // "OPS Miami" is what this event used to be called.
          const note = row.name && row.name !== canon.name
            ? [row.notes, `Previously "${row.name}"`].filter(Boolean).join(' · ')
            : row.notes || '';
          // The same two guards again, inside the statement: a row that was
          // linked or re-dated since this request's snapshot is left alone,
          // and zero rows back means exactly that.
          const kept = keptDate({ date: canon.date, tbc: canon.tbc }, row);
          const { rows } = await q(
            `UPDATE portfolio_events
               SET name=?, event_date=?, location=CASE WHEN COALESCE(location,'')='' THEN ? ELSE location END,
                   producer=?, date_tbc=?, programme_year=?, programme_key=?, notes=?
             WHERE id=? AND programme_key IS NULL
               AND COALESCE(programme_year, EXTRACT(YEAR FROM event_date)::int) = ?
             RETURNING id`,
            [fields[0], kept.date, fields[2], fields[3], kept.tbc, fields[5], fields[6], note, rowId, programme.PROGRAMME_YEAR]
          );
          if (!rows.length) { results.push({ key: canon.key, outcome: 'row-changed-underneath', id: rowId }); continue; }
          linked.add(pkey);
          await remember(choices.leftOut, canon.key, false);
          await markDated(canon);
          results.push({ key: canon.key, outcome: 'renamed', id: rows[0].id, deals_kept: row.deal_count });
        } else if (d.action === 'create') {
          const { rows } = await q(
            `INSERT INTO portfolio_events (name, event_date, location, producer, date_tbc, programme_year, programme_key, created_by)
             VALUES (?,?,?,?,?,?,?,?) RETURNING id`,
            [...fields, req.admin ? req.admin.id : null]
          );
          linked.add(pkey);
          await remember(choices.leftOut, canon.key, false);
          await markDated(canon);
          // Added as new although a row in the list looked like it: that row is an event of its own
          const notRow = Number.parseInt(d.not_row, 10);
          if (Number.isInteger(notRow)) await remember(choices.ownRows, notRow);
          results.push({ key: canon.key, outcome: 'created', id: rows[0] && rows[0].id });
        } else if (d.action === 'merge') {
          const rowId = Number.parseInt(d.row_id, 10);
          const row = existing.find((r) => r.id === rowId);
          const into = existing.find((r) => r.programme_key === pkey);
          if (!into) { results.push({ key: canon.key, outcome: 'not-linked', id: rowId }); continue; }
          if (!row) { results.push({ key: canon.key, outcome: 'row-not-found', id: rowId }); continue; }
          if (row.programme_key || row.id === into.id) { results.push({ key: canon.key, outcome: 'row-already-linked', id: rowId }); continue; }
          if (rowYear(row) !== programme.PROGRAMME_YEAR) {
            results.push({ key: canon.key, outcome: 'row-wrong-year', id: rowId });
            continue;
          }
          // A deal allocated to both rows becomes one allocation with the
          // amounts added, in a single statement so it can never be counted
          // twice or lost between two.
          const { rows: joined } = await q(
            `WITH gone AS (
               DELETE FROM deal_events o
                WHERE o.event_id = ?
                  AND EXISTS (SELECT 1 FROM deal_events s WHERE s.event_id = ? AND s.deal_id = o.deal_id)
                RETURNING o.deal_id, o.allocated_amount, o.package_label)
             UPDATE deal_events s
                SET allocated_amount = s.allocated_amount + g.allocated_amount,
                    package_label = CASE WHEN COALESCE(s.package_label,'')='' THEN g.package_label ELSE s.package_label END
               FROM gone g
              WHERE s.event_id = ? AND s.deal_id = g.deal_id
              RETURNING s.deal_id`,
            [rowId, into.id, into.id]
          );
          // Every other allocation moves as it is.
          const { rows: moved } = await q(
            `UPDATE deal_events SET event_id = ? WHERE event_id = ? RETURNING deal_id`,
            [into.id, rowId]
          );
          // The survivor learns what the old row knew: a real day when it
          // only had the month, a location when it had none, and the old
          // name, so "OPS Miami" is still findable.
          const kept = keptDate({ date: isoDate(into.event_date), tbc: into.date_tbc || '' }, row);
          const marker = `Merged "${row.name}" (#${row.id}`;
          const note = String(into.notes || '').includes(marker)
            ? into.notes
            : [into.notes, `${marker}, ${row.deal_count} deal${row.deal_count === 1 ? '' : 's'})`].filter(Boolean).join(' · ');
          await q(
            `UPDATE portfolio_events
               SET event_date=?, date_tbc=?, location=CASE WHEN COALESCE(location,'')='' THEN ? ELSE location END, notes=?
             WHERE id=? AND programme_key=?`,
            [kept.date, kept.tbc, row.location || '', note, into.id, pkey]
          );
          // The old row goes only once nothing is allocated to it any more:
          // a deal added to it in the meantime stays, and so does the row.
          const { rows } = await q(
            `DELETE FROM portfolio_events
              WHERE id = ? AND programme_key IS NULL
                AND NOT EXISTS (SELECT 1 FROM deal_events WHERE event_id = ?)
              RETURNING id`,
            [rowId, rowId]
          );
          if (!rows.length) { results.push({ key: canon.key, outcome: 'row-changed-underneath', id: rowId, deals_moved: joined.length + moved.length }); continue; }
          results.push({ key: canon.key, outcome: 'merged', id: into.id, from_id: rowId, from_name: row.name, deals_moved: joined.length + moved.length });
        } else {
          // Left out of the list, and remembered so it is not offered again
          await remember(choices.leftOut, canon.key);
          results.push({ key: canon.key, outcome: 'skipped' });
        }
      }
      res.json({ ok: true, results });
    } catch (e) {
      // Partial progress is reported rather than hidden: each decision is its
      // own statement, so whatever ran before the failure has really run.
      res.status(500).json({ error: e.message, results });
    }
  });

  // The note listing which dates were brought in line has been read: it is not shown again
  router.post('/2027/dates-seen', ...guards, async (_req, res) => {
    try {
      const state = await loadConfirmed(q);
      if (state.updates.length) { state.updates = []; await saveConfirmed(q, state); }
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return router;
}

module.exports = { createProgrammeRouter, leaveOutProgrammeEntry, applyConfirmedDates };
