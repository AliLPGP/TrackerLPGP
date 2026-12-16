'use strict';
// Reads the VAT charged off a supplier's invoice (a PDF with text on it), so an
// expense's VAT figure can come from the invoice instead of an estimate.
//
//   readInvoiceVat(buffer, gross) -> number | null
//
// `gross` is the expense's amount including VAT, when known: VAT at 20% is a
// sixth of it, so a figure larger than that is not the VAT and is passed over.
// Nothing is guessed: when no line clearly gives the VAT, the answer is null and
// the figure already on the expense stays.

const { readPdfText } = require('./pdf-text');

// 1,234.56 or 1234.56, not a percentage (20.00%)
const AMOUNT = /(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})(?![\d])(?!\s*%)/g;
const amountsIn = text => [...String(text).matchAll(AMOUNT)].map(m => parseFloat(m[1].replace(/,/g, '') + '.' + m[2]));

// The VAT on a list of lines of text
function vatFromLines(lines, gross) {
  const cap = gross > 0 ? gross / 6 + 0.05 : Infinity;
  const strong = [], weak = [];
  for (const raw of lines || []) {
    const line = String(raw).replace(/\s+/g, ' ').trim();
    const at = line.search(/\bV\.?A\.?T\b|value added tax/i);
    if (at < 0) continue;
    // a registration number, or a total that only mentions VAT ("Total incl. VAT")
    if (/\bV\.?A\.?T\.?\s*(reg|registration|no\b|no\.|number|id\b)/i.test(line)) continue;
    if (/\b(excl|excluding|exc|ex|before|net of|incl|including|inc|gross)\b\.?\s*(of\s+)?V\.?A\.?T/i.test(line)) continue;
    const found = amountsIn(line.slice(at)).filter(v => v > 0 && v <= cap);
    if (!found.length) continue;
    // one line holding net, VAT and total: the VAT is the first figure after the word
    const best = /\b(total|net|gross|subtotal|sub-total)\b/i.test(line.slice(at + 3)) ? found[0] : Math.max(...found);
    (/total\s+V\.?A\.?T|V\.?A\.?T\s+(total|amount|charged|due)|total\s+tax|^V\.?A\.?T\b/i.test(line) ? strong : weak).push(best);
  }
  const pick = strong.length ? strong : weak;
  return pick.length ? Math.round(Math.max(...pick) * 100) / 100 : null;
}

function readInvoiceVat(buffer, gross) {
  try {
    const out = readPdfText(buffer);
    return out && out.ok ? vatFromLines(out.lines, gross) : null;
  } catch { return null; }
}

module.exports = { readInvoiceVat, vatFromLines };
