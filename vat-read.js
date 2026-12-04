'use strict';
// Reads a VAT return's submission receipt: the one-page PDF the accountant's software
// prints once HMRC has taken the return. It says which business and period the return is
// for, the nine boxes, when HMRC received it and HMRC's receipt ID.
//
// readVatReturn(buffer, fileName) -> {
//   read          true when the file is a PDF with text on it
//   period_end    'YYYY-MM-DD', the last day of the period, or null when it cannot be told
//   business_name, vat_number, receipt_id, filed_by    '' when not printed
//   boxes         { 1: 1234.56, ... } for the boxes that were found
//   submitted_at  'YYYY-MM-DD HH:MM:SS' as printed (UK time), or null
// }
// When the page does not say the period, the file's name is looked at too
// ("VatReport_31-10-2026.pdf"). Nothing is guessed: what is not printed stays empty and
// the person filing it is asked.

const { readPdfText } = require('./pdf-text');
const { money } = require('./payslip-read');

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const pad = n => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();   // m: 1-12
const okYear = y => y >= 2010 && y <= 2100;
// "Oct", "October", "Sept" -> 10, 10, 9; anything else -> 0
const monthNo = word => {
  const w = String(word || '').toLowerCase().replace(/\.$/, '');
  return w.length < 3 ? 0 : MONTHS.findIndex(m => m.startsWith(w) || (w === 'sept' && m === 'september')) + 1;
};
const monthEnd = (y, m) => (okYear(y) && m >= 1 && m <= 12 ? `${y}-${pad(m)}-${pad(lastDay(y, m))}` : null);

const DMY = /(\d{1,2})[\/.\-_](\d{1,2})[\/.\-_](\d{4}|\d{2})(?!\d)/;
const D_MON_Y = /(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?([A-Za-z]{3,9})\.?,?\s+(\d{4})(?!\d)/g;

// A date written out in the text: { y, m, d } (d is 0 when only the month is given)
function dateIn(text) {
  const t = String(text || '');
  // (a word before a year is only a date when the word is a month: "Return 2026" is not)
  for (const w of t.matchAll(D_MON_Y)) {
    const mo = monthNo(w[2]), y = +w[3], d = w[1] ? +w[1] : 0;
    if (mo && okYear(y) && d <= lastDay(y, mo)) return { y, m: mo, d };
  }
  const m = DMY.exec(t);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3], mo = +m[2], d = +m[1];
    if (okYear(y) && mo >= 1 && mo <= 12 && d >= 1 && d <= lastDay(y, mo)) return { y, m: mo, d };
  }
  return null;
}
const periodIn = text => { const d = dateIn(text); return d ? monthEnd(d.y, d.m) : null; };

// The figure at the end of a line: after a tab, or after the label's last word
const AMOUNT_TAIL = /(?:^|[\s:])([-−–(]?\s?£?\s?\d[\d,]*\.\d{2}\)?(?:\s?CR)?)\s*$/i;
function amountOn(line) {
  const cells = String(line).split('\t').map(c => c.trim()).filter(Boolean);
  const last = cells.length ? money(cells[cells.length - 1]) : null;
  if (last !== null && (cells.length > 1 || !/^box/i.test(cells[0]))) return last;
  const m = AMOUNT_TAIL.exec(String(line).replace(/\t/g, ' '));
  return m ? money(m[1]) : null;
}

function readVatReturn(buffer, fileName = '') {
  const out = { read: false, period_end: null, business_name: '', vat_number: '', boxes: {}, submitted_at: null, receipt_id: '', filed_by: '' };
  const text = readPdfText(buffer);
  const lines = text && text.ok ? text.lines.map(l => String(l)) : [];
  out.read = lines.some(l => l.trim());
  const flat = l => l.replace(/\t/g, ' ').replace(/\s+/g, ' ').trim();

  lines.forEach((raw, i) => {
    const line = flat(raw);
    let m;
    if (!out.business_name && (m = /^(?:business|company|trading)\s+name\s*:?\s*(.+)$/i.exec(line))) out.business_name = m[1].trim().slice(0, 160);
    if (!out.vat_number && (m = /vat\s*(?:reg(?:istration)?\.?)?\s*(?:no\.?|number|num\.?)\s*:?\s*(?:GB)?\s*((?:\d\s?){9}(?:(?:\d\s?){3})?)(?!\d)/i.exec(line))) out.vat_number = m[1].replace(/\D/g, '');
    // "VAT Period Ending October 2026", "Period: 01/08/2026 to 31/10/2026", "Period end 31 Oct 2026"
    if (!out.period_end && /period/i.test(line)) {
      if ((m = /period\s*(?:end(?:ing|ed|s)?)\s*(?:date)?\s*:?\s*(.+)$/i.exec(line))) out.period_end = periodIn(m[1]);
      else if ((m = /\b(?:to|until|through)\b\s*(.+)$/i.exec(line)) || (m = /\d\s*[–—-]\s+(.+)$/.exec(line))) out.period_end = periodIn(m[1]);
    }
    if ((m = /^box\s*([1-9])\b/i.exec(line)) && out.boxes[m[1]] === undefined) {
      let amount = amountOn(raw);
      // A long label runs onto the next line, with the figure on the line after
      for (let k = i + 1; amount === null && k <= i + 3 && k < lines.length && !/^\s*box\s*[1-9]\b/i.test(lines[k]); k++) {
        const cells = lines[k].split('\t').map(c => c.trim()).filter(Boolean);
        if (cells.length) amount = money(cells[cells.length - 1]);
      }
      if (amount !== null) out.boxes[m[1]] = amount;
    }
    if (!out.submitted_at && (m = /(?:submission\s+received|submitted\s+(?:on|at)|submitted|date\s+(?:of\s+)?submission|received\s+by\s+hmrc)\s*(?:on|at)?\s*:?\s*(.+)$/i.exec(line))) {
      const d = dateIn(m[1]);
      if (d && d.d) {
        const t = /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(m[1].replace(DMY, ' '));
        const time = t && +t[1] < 24 && +t[2] < 60 ? `${pad(+t[1])}:${t[2]}:${t[3] && +t[3] < 60 ? t[3] : '00'}` : '00:00:00';
        out.submitted_at = `${d.y}-${pad(d.m)}-${pad(d.d)} ${time}`;
      }
    }
    if (!out.receipt_id && (m = /receipt\s*(?:id|ref(?:erence)?|number|no\.?)?\s*:?\s*([A-Za-z0-9][A-Za-z0-9-]{7,79})\s*$/i.exec(line)) && /\d/.test(m[1])) out.receipt_id = m[1];
    if (!out.filed_by && (m = /^(?:filed|submitted)\s+by\s*:?\s*(.+)$/i.exec(line)) && !dateIn(m[1])) out.filed_by = m[1].trim().slice(0, 160);
  });

  // Not on the page: the file's own name often carries the period ("VatReport_31-10-2026")
  if (!out.period_end) out.period_end = periodIn(String(fileName || '').replace(/\.[A-Za-z0-9]+$/, '').replace(/_/g, ' ').replace(/(\d)-(?=\d)/g, '$1/'));
  return out;
}

module.exports = { readVatReturn, dateIn, periodIn };
