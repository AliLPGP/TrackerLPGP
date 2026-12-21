'use strict';

/**
 * The confirmed 2027 programme.
 *
 * Source: "Events by Producer", the producer allocation for next year's
 * calendar (28 September 2026), with dates and names from the Event Calendar
 * of 26 October 2026. 25 events across 5 producer teams.
 * Five names were brought in line with the confirmed 2027 dates list in
 * December 2026 (edition numbers, and which CFO/COO conference two of them are).
 * The 2027 Events Schedule of December 2026 then moved four dates (Private
 * Debt New York and Chicago, both Sports Investing forums) and renamed five
 * events (Private Debt Europe, the two Women in Private Debt partnerships,
 * the Chicago edition number, and "Annual" for the Operational Fund Summit).
 * The Data & Tech sponsorship brochure of December 2026 put the Amsterdam
 * forum on 15 April, confirmed as the right date (it had been 22 April).
 * This is the list a deal is allocated against and the list the sales CRM
 * reads over the bridge; it is transcribed here once and nowhere else.
 *
 * Each event carries a stable `key`. Once a portfolio_events row is linked to
 * a key (see /api/programme/2027), renaming, re-dating or re-running the load
 * finds the same row again rather than guessing from its name -- so a deal
 * allocated to "OPS Miami" in September stays allocated after that row becomes
 * "2nd Annual Operating Partners Miami" in October.
 *
 * Dates: an exact day is stored as given. A month with the day still TBC is
 * stored as the 1st of that month with `tbc: 'day'`, and the UI says so
 * rather than showing a made-up 1st. No month at all is `date: null` with
 * `tbc: 'date'`; `year` keeps it filed under 2027 regardless.
 *
 * Series ids match the sales CRM's events catalogue, so the two apps agree on
 * which programme an event belongs to.
 */

const PROGRAMME_YEAR = 2027;

const PRODUCERS = ['Gio & Karam', 'Tara & Maryam', 'Fidak', 'Santos', 'Arj & Leena'];

// One CFO/COO portfolio: the Private Markets, Private Equity and Private Debt
// CFO/COO conferences are one series, not three. The order below is the
// display order in every chart, and it is not the order of importance: it is
// the one order in which each neighbouring pair of series hues stays apart
// under red-green colour blindness (validated with the dataviz palette
// checker on both apps' light and dark card surfaces). Every series keeps the
// hue it had, so nobody has to relearn which colour is which.
const SERIES = {
  'private-debt':       { code: '01', name: 'Private Debt Fundraising Series',      short: 'Private Debt',        chart: 1 },
  'cfo-coo':            { code: '02', name: 'CFO / COO Series',                     short: 'CFO / COO',           chart: 2 },
  'operational-fund':   { code: '03', name: 'Operational Fund Summit Series',       short: 'Operational Fund',    chart: 7 },
  'operating-partners': { code: '04', name: 'Operating Partners Conference Series', short: 'Operating Partners',  chart: 5 },
  'data-tech':          { code: '05', name: 'Data & Technology Forum Series',       short: 'Data & Technology',   chart: 6 },
  'sports-investing':   { code: '06', name: 'Sports Investing Forum Series',        short: 'Sports Investing',    chart: 4 },
};

// Ids that earlier versions of both apps stored. They all fold into the one
// CFO/COO series; anything still carrying them reads correctly.
const LEGACY_SERIES = { 'cfo-private-markets': 'cfo-coo', 'cfo-pe-debt': 'cfo-coo', 'cfo-pe': 'cfo-coo' };
function normaliseSeries(id) {
  if (!id) return null;
  if (SERIES[id]) return id;
  return LEGACY_SERIES[id] || null;
}

// key, name, producer, series, location, date (YYYY-MM-DD or null), tbc ('' | 'day' | 'date')
// `was`: the names the calendar gave this event before. An event already in the list under
// one of them takes the new name once, by itself (applyConfirmedDates in programme-routes.js).
const EVENTS = [
  // Gio & Karam -- 6
  { key: 'ops-miami',           name: '2nd Annual Operating Partners Miami',                                  producer: 'Gio & Karam',   series: 'operating-partners',  location: 'Miami, USA',          date: '2027-02-25', tbc: '', was: ['3rd Annual Operating Partners Miami'] },
  { key: 'dt-new-york',         name: '2nd Annual AI, Data & Technology in Private Markets New York',         producer: 'Gio & Karam',   series: 'data-tech',           location: 'New York, USA',       date: '2027-05-20', tbc: '', was: ['3rd Annual AI, Data & Technology in Private Markets New York'] },
  { key: 'ops-west-coast',      name: '3rd Annual Operating Partners West Coast - Los Angeles',               producer: 'Gio & Karam',   series: 'operating-partners',  location: 'Los Angeles, USA',    date: '2027-09-23', tbc: '' },
  { key: 'dt-london',           name: '2nd Annual AI, Data & Technology in Private Markets London',           producer: 'Gio & Karam',   series: 'data-tech',           location: 'London, UK',          date: '2027-10-07', tbc: '', was: ['3rd Annual AI, Data & Technology in Private Markets London'] },
  { key: 'sports-london',       name: '2nd Annual Sports Investing Forum London',                             producer: 'Gio & Karam',   series: 'sports-investing',    location: 'London, UK',          date: '2027-10-07', tbc: '' },
  { key: 'sports-new-york',     name: 'Sports Investing Forum New York',                                      producer: 'Gio & Karam',   series: 'sports-investing',    location: 'New York, USA',       date: '2027-11-09', tbc: '' },

  // Tara & Maryam -- 5
  { key: 'dt-europe',           name: 'AI, Data & Technology in Private Markets Europe - Amsterdam',          producer: 'Tara & Maryam', series: 'data-tech',           location: 'Amsterdam, Netherlands', date: '2027-04-15', tbc: '' },
  { key: 'ops-new-york',        name: '3rd Annual Operating Partners New York',                               producer: 'Tara & Maryam', series: 'operating-partners',  location: 'New York, USA',       date: '2027-05-19', tbc: '' },
  { key: 'dt-west-coast',       name: 'AI, Data & Technology in Private Markets West Coast - San Francisco',  producer: 'Tara & Maryam', series: 'data-tech',           location: 'San Francisco, USA',  date: '2027-05-04', tbc: '' },
  { key: 'ops-europe',          name: 'Operating Partners Europe - London',                                   producer: 'Tara & Maryam', series: 'operating-partners',  location: 'London, UK',          date: '2027-10-06', tbc: '' },
  { key: 'ops-retreat',         name: 'Operating Partners Retreat',                                           producer: 'Tara & Maryam', series: 'operating-partners',  location: '',                    date: '2027-11-01', tbc: 'day' },

  // Fidak -- 5
  { key: 'cfo-pm-miami',        name: '4th Annual CFO/COO Private Markets Miami',                             producer: 'Fidak',         series: 'cfo-coo', location: 'Miami, USA',          date: '2027-05-06', tbc: '' },
  { key: 'cfo-pd-london',       name: '9th Annual CFO/COO Private Debt London',                               producer: 'Fidak',         series: 'cfo-coo',                location: 'London, UK',          date: '2027-07-01', tbc: '' },
  { key: 'cfo-pm-los-angeles',  name: '4th Annual CFO/COO Private Markets Los Angeles',                       producer: 'Fidak',         series: 'cfo-coo', location: 'Los Angeles, USA',    date: '2027-10-27', tbc: '' },
  { key: 'cfo-pm-chicago',      name: '9th Annual CFO/COO Private Equity & Debt Chicago',                     producer: 'Fidak',         series: 'cfo-coo', location: 'Chicago, USA',        date: '2027-10-14', tbc: '', was: ['9th Annual CFO/COO Private Markets Chicago'] },
  { key: 'cfo-pd-new-york',     name: '8th Annual CFO/COO Private Debt New York',                             producer: 'Fidak',         series: 'cfo-coo',                location: 'New York, USA',       date: '2027-11-09', tbc: '' },

  // Santos -- 5
  { key: 'cfo-pm-switzerland',  name: '4th Annual CFO/COO Private Markets Switzerland',                       producer: 'Santos',        series: 'cfo-coo', location: 'Switzerland',         date: '2027-03-18', tbc: '' },
  { key: 'cfo-pm-san-francisco',name: '5th Annual CFO/COO Private Equity San Francisco',                      producer: 'Santos',        series: 'cfo-coo', location: 'San Francisco, USA',  date: '2027-06-24', tbc: '', was: ['5th Annual CFO/COO Private Markets San Francisco'] },
  { key: 'cfo-pe-london',       name: '9th Annual CFO/COO Private Equity London',                             producer: 'Santos',        series: 'cfo-coo',                location: 'London, UK',          date: '2027-07-01', tbc: '' },
  { key: 'cfo-pe-new-york',     name: '8th Annual CFO/COO Private Equity New York',                           producer: 'Santos',        series: 'cfo-coo',                location: 'New York, USA',       date: '2027-11-09', tbc: '' },
  { key: 'ofs-luxembourg',      name: '5th Annual Operational Fund Summit Luxembourg',                        producer: 'Santos',        series: 'operational-fund',    location: 'Luxembourg',          date: '2027-11-17', tbc: '', was: ['5th Operational Fund Summit Luxembourg'] },

  // Arj & Leena -- 4
  { key: 'pd-berlin',           name: '11th Annual Private Debt Europe - Berlin',                             producer: 'Arj & Leena',   series: 'private-debt',        location: 'Berlin, Germany',     date: '2027-03-18', tbc: '', was: ['11th Annual Private Debt Berlin'] },
  { key: 'pd-new-york',         name: '13th Annual Private Debt New York, in partnership with Women in Private Debt', producer: 'Arj & Leena', series: 'private-debt',  location: 'New York, USA',       date: '2027-04-14', tbc: '', was: ['13th Annual Private Debt New York'] },
  { key: 'pd-london',           name: '13th Annual Private Debt London, in partnership with Women in Private Debt', producer: 'Arj & Leena', series: 'private-debt',    location: 'London, UK',          date: '2027-09-23', tbc: '', was: ['13th Annual Private Debt London'] },
  { key: 'pd-chicago',          name: '11th Annual Private Debt Chicago',                                     producer: 'Arj & Leena',   series: 'private-debt',        location: 'Chicago, USA',        date: '2027-10-14', tbc: '', was: ['12th Annual Private Debt Chicago'] },
];

/** Not in next year's programme. Listed so nobody re-creates it by hand. */
const NOT_RUNNING = ['4th Annual Private Debt Los Angeles'];

// Sanity at load: the PDF says 25 across 5 teams with these counts.
const COUNTS = { 'Gio & Karam': 6, 'Tara & Maryam': 5, 'Fidak': 5, 'Santos': 5, 'Arj & Leena': 4 };
(function verify() {
  if (EVENTS.length !== 25) throw new Error(`programme-2027: expected 25 events, have ${EVENTS.length}`);
  const keys = new Set();
  for (const e of EVENTS) {
    if (keys.has(e.key)) throw new Error(`programme-2027: duplicate key ${e.key}`);
    keys.add(e.key);
    if (!PRODUCERS.includes(e.producer)) throw new Error(`programme-2027: unknown producer ${e.producer}`);
    if (!SERIES[e.series]) throw new Error(`programme-2027: unknown series ${e.series}`);
    if (e.date && !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) throw new Error(`programme-2027: bad date on ${e.key}`);
    if (!e.date && e.tbc !== 'date') throw new Error(`programme-2027: ${e.key} has no date but is not marked tbc`);
  }
  for (const [p, n] of Object.entries(COUNTS)) {
    const have = EVENTS.filter((e) => e.producer === p).length;
    if (have !== n) throw new Error(`programme-2027: ${p} should have ${n} events, has ${have}`);
  }
})();

/** `2027:ops-miami` -- the value stored in portfolio_events.programme_key. */
function programmeKey(e) {
  return `${PROGRAMME_YEAR}:${e.key}`;
}

/**
 * The words a human would use to recognise this event in a shorthand name
 * like "OPS Miami" or "PD NYC (Womens)". Used only to *suggest* an existing
 * row for a canonical event; a person confirms every match.
 */
const CITY_ALIASES = {
  'new york': ['new york', 'nyc', 'ny'],
  'london': ['london', 'ldn'],
  'los angeles': ['los angeles', 'la', 'west coast'],
  'san francisco': ['san francisco', 'sanfran', 'sf', 'west coast'],
  'miami': ['miami'],
  'chicago': ['chicago', 'chi'],
  'berlin': ['berlin'],
  'amsterdam': ['amsterdam', 'europe'],
  'switzerland': ['switzerland', 'zurich', 'geneva', 'swiss'],
  'luxembourg': ['luxembourg', 'lux'],
};
const SERIES_ALIASES = {
  'operating-partners': ['operating partners', 'ops', 'op summit'],
  'data-tech':          ['data', 'tech', 'ai'],
  'private-debt':       ['private debt', 'pd'],
  'sports-investing':   ['sports'],
  'cfo-coo':            ['cfo', 'coo', 'private markets'],
  'operational-fund':   ['operational fund', 'ofs', 'lux'],
};

function tokens(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9&]+/g, ' ').trim().split(/\s+/).filter(Boolean);
}
function hasPhrase(hay, phrase) {
  const h = ' ' + tokens(hay).join(' ') + ' ';
  return h.includes(' ' + tokens(phrase).join(' ') + ' ');
}

/**
 * How strongly an existing row looks like this canonical event.
 * Month agreement, a recognised city, and a recognised series word each count;
 * a different month in the same year counts against. Purely a ranking aid.
 */
function seriesWords(canon) {
  if (/sports investing/i.test(canon.name)) return ['sports'];
  return SERIES_ALIASES[canon.series] || [];
}

/**
 * A row's date as 'YYYY-MM-DD', whatever shape the driver handed it over in.
 * Neon parses a DATE column into a JavaScript Date, whose string form begins
 * "Mon Feb 01 2027", so slicing the year off the raw value silently yields
 * NaN and no row ever counts as this year's. Everything here goes through
 * this one function instead.
 */
function isoDate(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const m = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function rowYear(row) {
  if (row.programme_year != null && row.programme_year !== '') return Number(row.programme_year);
  const d = isoDate(row.event_date);
  return d ? Number(d.slice(0, 4)) : null;
}

function suggestionScore(canon, row) {
  const name = `${row.name || ''} ${row.location || ''}`;
  let score = 0;

  const cityKey = Object.keys(CITY_ALIASES).find((c) => hasPhrase(canon.location, c) || hasPhrase(canon.name, c));
  if (cityKey && CITY_ALIASES[cityKey].some((a) => hasPhrase(name, a))) score += 3;

  const sWords = seriesWords(canon);
  if (sWords.some((w) => hasPhrase(name, w))) score += 2;

  // Private Debt vs CFO/COO Private Debt: the CFO word decides.
  const canonIsCfo = /\bcfo\b/i.test(canon.name);
  const rowIsCfo = /\bcfo\b/i.test(name);
  if (canonIsCfo !== rowIsCfo) score -= 2;

  const rowDate = isoDate(row.event_date);
  if (canon.date && rowDate) {
    const cm = canon.date.slice(0, 7);
    const rm = rowDate.slice(0, 7);
    if (cm === rm) score += 2;
    else if (cm.slice(0, 4) === rm.slice(0, 4)) score -= 1;
  }
  return score;
}

/**
 * For every canonical event, the existing 2027 row it most likely already is.
 * Rows already linked by programme_key are matched by key and never
 * re-suggested elsewhere. Anything under the score floor gets no suggestion,
 * and the panel offers "create" instead.
 *
 * A linked event can still have an older row that is really the same event
 * under its shorthand name ("OPS Miami" beside "2nd Annual Operating Partners
 * Miami", once the latter was created rather than renamed). That row comes
 * back as the event's `duplicate`, for a person to merge in or dismiss.
 *
 * `ownRows` holds the ids of rows a person has said are events of their
 * own ("no, a different event"); they are never offered as a match again.
 */
function reconcile(existingRows, ownRows = new Set()) {
  const SUGGEST_FLOOR = 4;
  const byKey = new Map();
  for (const r of existingRows) if (r.programme_key) byKey.set(r.programme_key, r);

  // A row a person has called an event of its own is never offered as anything else
  const candidates = existingRows.filter((r) => !r.programme_key && rowYear(r) === PROGRAMME_YEAR && !ownRows.has(Number(r.id)));

  // Every (event, row) pair above the floor, best first, then take each pair
  // only if neither side is spoken for. This way "PD NYC" goes to the Private
  // Debt New York event it matches on three counts, not to the Sports forum
  // that merely shares its city and happened to be listed earlier. Linked
  // events take part too, so one row is never both a rename for one event
  // and a duplicate of another.
  const pairs = [];
  for (const canon of EVENTS) {
    for (const r of candidates) {
      const s = suggestionScore(canon, r);
      if (s >= SUGGEST_FLOOR) pairs.push({ canon, row: r, score: s });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  const chosen = new Map();   // canon.key -> { row, score }
  const takenRows = new Set();
  for (const pr of pairs) {
    if (chosen.has(pr.canon.key) || takenRows.has(pr.row.id)) continue;
    chosen.set(pr.canon.key, { row: pr.row, score: pr.score });
    takenRows.add(pr.row.id);
  }

  return EVENTS.map((canon) => {
    const key = programmeKey(canon);
    const linked = byKey.get(key);
    const best = chosen.get(canon.key) || null;
    if (linked) {
      return {
        ...canon, programme_key: key, status: 'linked', row: linked, suggestion: null, score: null,
        duplicate: best ? best.row : null, duplicate_score: best ? best.score : null,
      };
    }
    return {
      ...canon,
      programme_key: key,
      status: best ? 'suggested' : 'missing',
      row: null,
      suggestion: best ? best.row : null,
      score: best ? best.score : null,
    };
  });
}

module.exports = { PROGRAMME_YEAR, PRODUCERS, SERIES, LEGACY_SERIES, normaliseSeries, EVENTS, NOT_RUNNING, programmeKey, reconcile, suggestionScore, isoDate, rowYear };
