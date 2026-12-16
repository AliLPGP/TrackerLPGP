'use strict';
// The VAT read off a supplier's invoice. Made-up invoices only.
const assert = require('assert');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const { vatFromLines, readInvoiceVat } = require('../invoice-vat');

(async () => {
  assert.strictEqual(vatFromLines(['Net 2,000.00', 'VAT @ 20% 400.00', 'Total 2,400.00'], 2400), 400);
  assert.strictEqual(vatFromLines(['Total VAT\t3,846.00', 'Total incl. VAT 23,076.00'], 23076), 3846);
  // the registration number and the totals that only mention VAT are not the VAT
  assert.strictEqual(vatFromLines(['VAT Reg No: GB 000 0000 00', 'Total excl. VAT 1,000.00', 'Total inc VAT 1,200.00'], 1200), null);
  // several rates listed, then the total
  assert.strictEqual(vatFromLines(['VAT 20.00% 150.00', 'VAT 0.00% 0.00', 'VAT Total 150.00'], 1500), 150);
  // net, VAT and total on one line
  assert.strictEqual(vatFromLines(['Net 500.00\tVAT 100.00\tTotal 600.00'], 600), 100);
  // a figure bigger than a sixth of the amount is not the VAT
  assert.strictEqual(vatFromLines(['VAT 1,200.00'], 1200), null);
  // no amount on the expense yet: the clear line is still read
  assert.strictEqual(vatFromLines(['Total VAT 75.50'], null), 75.5);
  assert.strictEqual(vatFromLines(['Thank you for staying with us'], 100), null);
  assert.strictEqual(vatFromLines([], 100), null);

  const doc = await PDFDocument.create(); const page = doc.addPage([400, 400]); const font = await doc.embedFont(StandardFonts.Helvetica);
  ['Sample Hotel Ltd', 'Rooms 2,000.00', 'VAT @ 20% 400.00', 'Total 2,400.00'].forEach((t, i) => page.drawText(t, { x: 40, y: 340 - i * 24, size: 12, font }));
  assert.strictEqual(readInvoiceVat(Buffer.from(await doc.save()), 2400), 400);
  assert.strictEqual(readInvoiceVat(Buffer.from('not a pdf'), 2400), null);
  console.log('invoice VAT tests passed');
})().catch(e => { console.error(e); process.exit(1); });
