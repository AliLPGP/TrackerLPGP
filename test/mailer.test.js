// Email: nothing is sent without a mailbox, one address only, and the messages carry
// what they should (and never pay or sign-in PINs). Made-up people only.
const assert = require('assert');
const { createMailer, layout, messages, isEmail, whenText } = require('../mailer');

(async () => {
  // One address, nothing that could add another recipient or a header
  for (const ok of ['jane@example.test', 'jane.example+hr@mail.example.test']) assert.strictEqual(isEmail(ok), true, ok);
  for (const bad of ['', null, undefined, 'jane', 'jane@', 'jane@example', 'a@b.test, c@d.test', 'a@b.test;c@d.test', 'a@b.test\nBcc: c@d.test', 'Jane <jane@example.test>', 'a b@example.test'])
    assert.strictEqual(isEmail(bad), false, String(bad));

  // No mailbox set up: nothing is sent, and the caller is told why
  const sentWith = [];
  const fake = opts => ({ sendMail: async m => { sentWith.push({ opts, m }); } });
  assert.deepStrictEqual(await createMailer({}, fake).send({ to: 'jane@example.test', subject: 'x', html: 'x' }), { sent: false, reason: 'not_set_up' });
  assert.strictEqual(createMailer({}).configured(), false);
  assert.strictEqual(sentWith.length, 0);

  // Set up: it goes to the one address, from the company, with the PDF attached
  const env = { SMTP_HOST: 'mail.example.test', SMTP_PORT: '465', SMTP_SECURE: 'true', SMTP_USER: 'hr@example.test', SMTP_PASS: 'not-a-real-password', ADMIN_EMAIL: 'office@example.test' };
  const mailer = createMailer(env, fake);
  assert.deepStrictEqual([mailer.configured(), mailer.fromAddress(), mailer.adminAddress()], [true, 'hr@example.test', 'office@example.test']);
  assert.deepStrictEqual(await mailer.send({ to: 'nobody', subject: 'x', html: 'x' }), { sent: false, reason: 'no_address' });
  const pdf = Buffer.from('%PDF-1.7 made-up');
  const out = await mailer.send({ to: ' jane@example.test ', subject: 'Your signed\r\nBcc: someone@example.test contract', html: '<p>x</p>', text: 'x', attachments: [{ filename: 'Contract (signed) - Jane Example.pdf', content: pdf }] });
  assert.deepStrictEqual(out, { sent: true, to: 'jane@example.test' });
  const { opts, m } = sentWith[0];
  assert.deepStrictEqual([opts.host, opts.port, opts.secure, opts.auth.user], ['mail.example.test', 465, true, 'hr@example.test']);
  assert.ok(opts.connectionTimeout <= 10000 && opts.socketTimeout <= 10000, 'a mail server that hangs is given up on');
  assert.deepStrictEqual(m.from, { name: 'LPGP Connect', address: 'hr@example.test' });
  assert.strictEqual(m.to, 'jane@example.test');
  assert.ok(!/[\r\n]/.test(m.subject), 'the subject stays on one line');
  assert.deepStrictEqual(m.attachments, [{ filename: 'Contract (signed) - Jane Example.pdf', content: pdf, contentType: 'application/pdf' }]);
  // An address that already carries a name is used as it is
  assert.strictEqual((await (async () => { const got = []; await createMailer({ ...env, SMTP_FROM: 'People Team <people@example.test>' }, () => ({ sendMail: async x => got.push(x) })).send({ to: 'jane@example.test', subject: 's', html: 'h' }); return got[0]; })()).from, 'People Team <people@example.test>');

  // A failing mail server never throws into the signing screen
  const broken = createMailer(env, () => ({ sendMail: async () => { throw new Error('Invalid login: 535 nope'); } }));
  const failed = await broken.send({ to: 'jane@example.test', subject: 's', html: 'h' });
  assert.deepStrictEqual([failed.sent, failed.reason], [false, 'failed']);
  assert.ok(failed.error.includes('Invalid login'));

  // The layout escapes what it is given, and has a plain-text version
  const l = layout({ heading: 'Hello <b>you</b>', paragraphs: ['Tom & Jerry <script>'], facts: [['Signed by', 'Jane "JJ" Example'], ['Empty', '']], button: { label: 'Open', url: 'https://example.test/login.html?staff' } });
  assert.ok(l.html.includes('Hello &lt;b&gt;you&lt;/b&gt;') && l.html.includes('Tom &amp; Jerry &lt;script&gt;') && !l.html.includes('<script>'));
  assert.ok(l.html.includes('href="https://example.test/login.html?staff"') && !l.html.includes('Empty'));
  assert.ok(l.text.includes('Signed by: Jane "JJ" Example') && l.text.includes('Open: https://example.test/login.html?staff'));
  // Only a real web address becomes a button
  assert.ok(!layout({ heading: 'x', button: { label: 'Go', url: 'javascript:alert(1)' } }).html.includes('javascript:'));

  // Winter and summer times, as the UK reads them
  assert.strictEqual(whenText(new Date('2026-12-03T14:05:00Z')), '3 December 2026 at 14:05 (UK time)');
  assert.strictEqual(whenText(new Date('2026-07-01T14:05:00Z')), '1 July 2026 at 15:05 (UK time)');
  assert.strictEqual(whenText('not a date'), '');

  // The messages
  const signed = messages.signedCopy({ name: 'Jane Example', docLabel: 'employment contract', signedName: 'Jane Example', signedAt: new Date('2026-12-03T14:05:00Z'), portalUrl: 'https://example.test/login.html?staff' });
  assert.strictEqual(signed.subject, 'Your signed employment contract');
  assert.ok(signed.text.includes('Hi Jane,') && signed.text.includes('attached') && signed.text.includes('Signed on: 3 December 2026 at 14:05 (UK time)'));
  const ready = messages.readyToSign({ name: 'Jane Example', portalUrl: 'https://example.test/login.html?staff', signInEmail: 'jane@example.test' });
  assert.strictEqual(ready.subject, 'Your contract is ready to sign');
  assert.ok(ready.text.includes('Sign in with: jane@example.test') && ready.text.includes('6-digit PIN you were given'));
  assert.strictEqual(messages.readyToSign({ name: 'Jane Example', reminder: true }).subject, 'A reminder: your contract is ready to sign');
  const office = messages.officeSigned({ name: 'Jane Example', docLabel: 'employment contract', signedAt: new Date('2026-12-03T14:05:00Z'), emailedTo: 'jane@example.test' });
  assert.strictEqual(office.subject, 'Jane Example signed their employment contract');
  assert.ok(office.text.includes('A copy was emailed to them at jane@example.test'));
  assert.ok(messages.officeSigned({ name: 'Jane Example', docLabel: 'contract', signedAt: new Date(), emailedTo: '' }).text.includes('A copy was not emailed to them'));
  // None of them has anywhere to put pay or a PIN
  for (const msg of [signed, ready, office, messages.test()]) assert.ok(!/salary|£|GBP|PHP \d/i.test(msg.text), msg.subject);

  console.log('mailer tests passed');
})().catch(e => { console.error(e); process.exit(1); });
