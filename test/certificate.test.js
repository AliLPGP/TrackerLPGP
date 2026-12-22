'use strict';
// The certificate of employment. Made-up people only.
const assert = require('assert');
const { PDFDocument } = require('pdf-lib');
const { renderCertificatePdf, longDate } = require('../certificate-pdf');
(async () => {
  assert.strictEqual(longDate('2026-11-05'), '5 November 2026');
  const c = { full_name: 'Jane Q. Example', job_title: 'Designer', start_date: '2025-06-06', end_date: '2026-11-05', issue_date: '2026-11-05' };
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  for (const [person, signer] of [[c, { name: 'Sam Sample', title: 'Director', email: 'sam@example.test', signature: png }], [{ ...c, end_date: '', issue_date: '' }, {}], [{ ...c, full_name: 'Łucja Żółć' }, { name: 'S', title: 'T', signature: 'data:image/png;base64,AAAA' }],
    [{ ...c, full_name: 'Maximiliana '.repeat(9).trim(), job_title: 'Senior Something '.repeat(6).trim() }, {}]]) {
    const pdf = await PDFDocument.load(await renderCertificatePdf(person, signer));
    assert.strictEqual(pdf.getPageCount(), 1);
  }
  console.log('certificate: all passed');
})().catch(e => { console.error(e); process.exit(1); });
