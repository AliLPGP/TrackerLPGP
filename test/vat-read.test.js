'use strict';
// Reading VAT return receipts. Every receipt here is made up and drawn by the test
// itself, laid out the way the accountant's software prints one: a label on the left and
// its figure on the right, with the long labels (boxes 2, 8 and 9) running onto a second
// line and their figure sitting between the two.
const assert = require('assert');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { readVatReturn, periodIn, dateIn } = require('../vat-read');

const RECEIPT = {
  head: ['Business Name EXAMPLE EVENTS LTD', 'Vat Reg No 123456789', 'VAT Period Ending October 2026'],
  boxes: [
    ['Box 1: VAT Due on Sales', '11,200.50'],
    ['Box 2: VAT Due on EU Acquisitions made in', '0.00', 'Northern Ireland'],
    ['Box 3: Total VAT Due', '11,200.50'],
    ['Box 4: VAT Reclaimed Current Period', '14,010.25'],
    ['Box 5: Net VAT Due/Refundable', '2,809.75'],
    ['Box 6: Total Value of Sales', '56,002.00'],
    ['Box 7: Total Value of Purchases', '70,051.00'],
    ['Box 8: Total Value EU Goods Supplied from', '0.00', 'Northern Ireland'],
    ['Box 9: Total EU Acquisitions made in Northern', '0.00', 'Ireland'],
  ],
  foot: [['Submission Received', '20/11/2026 14:36:09'], ['HMRC Receipt ID', 'a1b2c3d4-0000-4111-8222-123456789abc'], ['Filed by Jane Example from Example Accounts Limited', '']],
};

async function drawReceipt({ head = RECEIPT.head, boxes = RECEIPT.boxes, foot = RECEIPT.foot } = {}) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 780;
  const text = (t, x, yy) => page.drawText(t, { x, y: yy, size: 10, font });
  for (const line of head) { text(line, 60, y); y -= 22; }
  for (const [label, amount, more] of boxes) {
    text(label, 60, y);
    if (more) { text(more, 60, y - 12); text(amount, 400, y - 26); y -= 44; }
    else { text(amount, 400, y); y -= 22; }
  }
  for (const [label, value] of foot) { text(label, 60, y); if (value) text(value, 300, y); y -= 22; }
  return Buffer.from(await doc.save());
}

(async () => {
  // 1. A whole receipt
  const full = readVatReturn(await drawReceipt(), 'VatReport_31-10-2026.pdf');
  assert.strictEqual(full.read, true);
  assert.strictEqual(full.period_end, '2026-10-31');
  assert.strictEqual(full.business_name, 'EXAMPLE EVENTS LTD');
  assert.strictEqual(full.vat_number, '123456789');
  assert.deepStrictEqual(full.boxes, { 1: 11200.5, 2: 0, 3: 11200.5, 4: 14010.25, 5: 2809.75, 6: 56002, 7: 70051, 8: 0, 9: 0 });
  assert.strictEqual(full.submitted_at, '2026-11-20 14:36:09');
  assert.strictEqual(full.receipt_id, 'a1b2c3d4-0000-4111-8222-123456789abc');
  assert.strictEqual(full.filed_by, 'Jane Example from Example Accounts Limited');

  // 2. The period written as a range, and a VAT number with GB and spaces
  const ranged = readVatReturn(await drawReceipt({ head: ['Company Name: EXAMPLE EVENTS LTD', 'VAT Registration Number: GB 123 4567 89', 'Period: 01/11/2026 to 31/01/2027'] }), 'receipt.pdf');
  assert.strictEqual(ranged.period_end, '2027-01-31');
  assert.strictEqual(ranged.vat_number, '123456789');
  assert.strictEqual(ranged.business_name, 'EXAMPLE EVENTS LTD');

  // 3. No period on the page: the file's name says it
  const named = readVatReturn(await drawReceipt({ head: ['Business Name EXAMPLE EVENTS LTD'] }), 'VatReport_30-04-2026_2.pdf');
  assert.strictEqual(named.period_end, '2026-04-30');
  assert.strictEqual(Object.keys(named.boxes).length, 9);

  // 4. No period anywhere: nothing is guessed, even with other dates on the page
  const none = readVatReturn(await drawReceipt({ head: ['Business Name EXAMPLE EVENTS LTD'] }), 'scan.pdf');
  assert.strictEqual(none.period_end, null);
  assert.strictEqual(none.submitted_at, '2026-11-20 14:36:09');

  // 5. "Submitted by" is who filed it, not when
  const who = readVatReturn(await drawReceipt({ foot: [['Submitted on', '5 March 2027 09:05'], ['Submitted by Jane Example', '']] }), 'x.pdf');
  assert.strictEqual(who.submitted_at, '2027-03-05 09:05:00');
  assert.strictEqual(who.filed_by, 'Jane Example');
  assert.strictEqual(who.receipt_id, '');

  // 6. Money owed rather than a refund, with pound signs
  const owed = readVatReturn(await drawReceipt({ boxes: [['Box 3: Total VAT Due', '£9,000.00'], ['Box 4: VAT Reclaimed Current Period', '£2,500.40'], ['Box 5: Net VAT Due/Refundable', '£6,499.60']] }), 'x.pdf');
  assert.deepStrictEqual(owed.boxes, { 3: 9000, 4: 2500.4, 5: 6499.6 });

  // 7. Not a PDF at all
  const junk = readVatReturn(Buffer.from('not a pdf'), 'photo.jpg');
  assert.strictEqual(junk.read, false);
  assert.strictEqual(junk.period_end, null);
  assert.deepStrictEqual(junk.boxes, {});
  const photoNamed = readVatReturn(Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), 'VAT Jan 2027.jpg');
  assert.strictEqual(photoNamed.period_end, '2027-01-31');

  // Dates on their own
  assert.strictEqual(periodIn('October 2026'), '2026-10-31');
  assert.strictEqual(periodIn('Sept 2026'), '2026-09-30');
  assert.strictEqual(periodIn('31.01.27'), '2027-01-31');
  assert.strictEqual(periodIn('29 February 2028'), '2028-02-29');
  assert.strictEqual(periodIn('31/13/2026'), null);
  assert.strictEqual(periodIn('Total 2026'), null);
  assert.strictEqual(periodIn('Return 2026 for October 2026'), '2026-10-31');
  assert.strictEqual(periodIn(''), null);
  assert.deepStrictEqual(dateIn('4 December 2026 14:36'), { y: 2026, m: 12, d: 4 });
  assert.strictEqual(dateIn('32/01/2026'), null);

  console.log('vat return reader tests passed');
})().catch(e => { console.error(e); process.exit(1); });
