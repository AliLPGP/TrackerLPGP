'use strict';
// The certificate of employment: one page in the LPGP document style (black band, contact
// footer), naming the person, their job and their dates, signed by whoever the office set.

const { StandardFonts, rgb } = require('pdf-lib');
const { createBrandDoc } = require('./brand-pdf');

const FOOTER = 'The information in this document may be confidential and is intended solely for its recipient. If you are not the intended recipient, any review, disclosure, copying, distribution, or use of this document is prohibited. If received in error, please notify the sender immediately and delete all copies.';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// "2026-11-05" as "5 November 2026"
const longDate = iso => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

/**
 * The certificate as a PDF.
 * `c`: full_name, job_title, start_date, end_date ('' while they still work here), issue_date ('' to leave it off)
 * `signer`: name, title, email, signature (a PNG or JPEG data URL; space to sign by hand without one)
 */
async function renderCertificatePdf(c, signer = {}) {
  const d = await createBrandDoc({ footerNote: FOOTER, footerNoteSize: 6.5 });
  const { pdf, fonts, H } = d, page = d.coverPage(), L = 60, R = 536;
  const plain = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold), INK = rgb(0, 0, 0);
  // Helvetica covers western European letters; a name with any other is set in Geist
  const all = [c.full_name, c.job_title, signer.name, signer.title, signer.email].join('');
  const can = (() => { try { plain.encodeText(all.replace(/\n/g, ' ')); return true; } catch { return false; } })();
  const F = can ? { r: plain, b: bold } : { r: fonts.sans, b: fonts.sansBold };
  const put = (s, x, base, font, size) => page.drawText(can ? String(s) : d.clean(s), { x, y: H - base, size, font, color: INK });
  // A line made of plain and bold pieces, wrapped on spaces. Returns the last baseline.
  const rich = (parts, x, base, width, size, lead) => {
    let cx = x, y = base;
    for (const [s, font] of parts) for (const word of (can ? s : d.clean(s)).split(/(\s+)/).filter(Boolean)) {
      const w = font.widthOfTextAtSize(word, size);
      if (!/^\s/.test(word) && cx + w > x + width && cx > x) { cx = x; y += lead; }
      if (/^\s/.test(word) && cx === x) continue;
      if (!/^\s/.test(word)) put(word, cx, y, font, size);
      cx += w;
    }
    return y;
  };

  const title = 'CERTIFICATE OF EMPLOYMENT', S = 10.6;
  put(title, (d.W - F.b.widthOfTextAtSize(title, 19.4)) / 2, 134, F.b, 19.4);
  const start = longDate(c.start_date), period = `${start} – ${c.end_date ? longDate(c.end_date) : 'Present'}`;
  let y = 170;
  if (c.issue_date) { put(`Date of issue: ${longDate(c.issue_date)}`, L, y, F.b, S); y += 29; }
  put('TO WHOM IT MAY CONCERN', L, y, F.b, S);
  y = rich([['This is to certify that ', F.r], [c.full_name, F.b],
    [c.end_date ? ` was employed by LPGP Connect as ${c.job_title} from ${period}.` : ` has been employed by LPGP Connect as ${c.job_title} since ${start}.`, F.r]], L, y + 31, R - L - 20, S, 14.8);

  y += 29;
  put('Employment Details', L, y, F.b, S);
  page.drawLine({ start: { x: L, y: H - y - 1.8 }, end: { x: L + F.b.widthOfTextAtSize('Employment Details', S), y: H - y - 1.8 }, thickness: 0.9, color: INK });
  y += 21;
  const split = 211.5, top = y, line = (x1, y1, x2, y2) => page.drawLine({ start: { x: x1, y: H - y1 }, end: { x: x2, y: H - y2 }, thickness: 0.8, color: INK });
  for (const [label, value] of [['Employee Full Name', c.full_name], ['Position / Job Title', c.job_title], ['Employment Period', period]]) {
    line(L - 1, y, R + 1, y);
    put(label, L + 4, y + 16, F.b, 10);
    y = Math.max(y, rich([[value, F.r]], split + 5, y + 16, R - split - 10, 10, 13) - 16) + 25;
  }
  line(L - 1, y, R + 1, y);
  for (const x of [L - 1, split, R + 1]) line(x, top, x, y);

  y = rich([['This certificate is issued upon the employee’s request for whatever lawful purpose it may serve.', F.r]], L, y + 30, R - L, S, 14.8);
  y = rich([['For employment verification, please contact us using the details provided below.', F.r]], L, y + 29.5, R - L, S, 14.8);

  // The signature sits clear above the name; without one there is a line to sign on
  const m = String(signer.signature || '').match(/^data:image\/(png|jpeg);base64,(.+)$/);
  let img = null;
  if (m) { try { img = await (m[1] === 'png' ? pdf.embedPng(Buffer.from(m[2], 'base64')) : pdf.embedJpg(Buffer.from(m[2], 'base64'))); } catch { img = null; } }
  y += img ? 92 : 75;
  if (img) { const k = Math.min(64 / img.height, 170 / img.width); page.drawImage(img, { x: L + 4, y: H - y + 14, width: img.width * k, height: img.height * k }); }
  else page.drawLine({ start: { x: L, y: H - y + 14 }, end: { x: L + 170, y: H - y + 14 }, thickness: 0.6, color: rgb(0.45, 0.45, 0.45) });
  if (signer.name) put(signer.name, L, y, F.b, S);
  for (const s of [signer.title, signer.email].filter(Boolean)) put(s, L, y += 14.8, F.r, S);

  pdf.setTitle(`Certificate of Employment, ${c.full_name}`);
  return pdf.save();
}

module.exports = { renderCertificatePdf, longDate };
