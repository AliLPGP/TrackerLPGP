'use strict';

/**
 * Email, sent through the mailbox named in the site's settings:
 *
 *   SMTP_HOST, SMTP_PORT (587), SMTP_SECURE ("true" for port 465), SMTP_USER, SMTP_PASS
 *   SMTP_FROM    the address people see it come from (defaults to SMTP_USER)
 *   ADMIN_EMAIL  where notes for the office go
 *   APP_URL      the site's address for links in emails (optional; otherwise the address
 *                the request came in on)
 *
 * With no SMTP_HOST nothing is sent: send() answers { sent: false, reason: 'not_set_up' }
 * so callers can say so instead of failing. A send never throws.
 */

const nodemailer = require('nodemailer');

const BRAND = 'LPGP Connect';
const ACCENT = '#1f6feb';
const SEND_LIMIT_MS = 8000;

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// One address only: nothing that could add a second recipient or a header
const isEmail = v => typeof v === 'string' && v.length <= 254 && /^[^\s@<>"',;:()\\]+@[^\s@<>"',;:()\\]+\.[^\s@<>"',;:()\\]{2,}$/.test(v);
const oneLine = (s, max = 200) => String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);

// "3 December 2026 at 14:05 (UK time)"
function whenText(d) {
  const at = d instanceof Date ? d : new Date(d);
  if (isNaN(at)) return '';
  const day = at.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/London' });
  return `${day} at ${time} (UK time)`;
}

/**
 * One plain, readable message in the company's colours, as HTML and as plain text.
 *   heading     the line at the top
 *   paragraphs  plain text; each becomes a paragraph
 *   facts       [[label, value]] shown as a short list
 *   button      { label, url }
 *   note        small print at the bottom
 */
function layout({ heading, paragraphs = [], facts = [], button = null, note = '' }) {
  const p = paragraphs.filter(Boolean);
  const f = facts.filter(x => x && x[1]);
  const link = button && /^https?:\/\//.test(button.url || '') ? button : null;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(heading)}</title></head>
<body style="margin:0;padding:0;background:#eef1f6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f6;padding:28px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #dfe4ec;">
<tr><td style="background:#0b0d12;padding:18px 28px;font-family:Arial,Helvetica,sans-serif;font-size:17px;font-weight:700;letter-spacing:0.4px;color:#ffffff;">LPGP <span style="font-weight:400;color:#9aa4b5;">Connect</span></td></tr>
<tr><td style="padding:30px 28px 8px;font-family:Arial,Helvetica,sans-serif;color:#111827;">
<h1 style="margin:0 0 16px;font-size:21px;line-height:1.3;font-weight:700;color:#0b0d12;">${esc(heading)}</h1>
${p.map(t => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#27303f;">${esc(t)}</p>`).join('\n')}
${f.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;border:1px solid #e3e8f0;border-radius:10px;">
${f.map(([k, v], i) => `<tr><td style="padding:11px 14px;font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#5b6677;width:38%;${i ? 'border-top:1px solid #e3e8f0;' : ''}">${esc(k)}</td><td style="padding:11px 14px;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:600;color:#111827;${i ? 'border-top:1px solid #e3e8f0;' : ''}">${esc(v)}</td></tr>`).join('\n')}
</table>` : ''}
${link ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;"><tr><td style="border-radius:9px;background:${ACCENT};"><a href="${esc(link.url)}" style="display:inline-block;padding:12px 22px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">${esc(link.label)}</a></td></tr></table>` : ''}
</td></tr>
<tr><td style="padding:16px 28px 26px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.55;color:#6b7686;border-top:1px solid #eef1f6;">${note ? esc(note) + '<br><br>' : ''}LPGPCONNECT.COM LTD · Surbiton, England KT9 1BD · www.lpgpconnect.com</td></tr>
</table>
</td></tr></table>
</body></html>`;
  const text = [heading, '', ...p.flatMap(t => [t, '']),
    ...(f.length ? [...f.map(([k, v]) => `${k}: ${v}`), ''] : []),
    ...(link ? [`${link.label}: ${link.url}`, ''] : []),
    ...(note ? [note, ''] : []),
    'LPGPCONNECT.COM LTD, Surbiton, England KT9 1BD, www.lpgpconnect.com'].join('\n');
  return { html, text };
}

const firstName = name => oneLine(String(name || '').trim().split(/\s+/)[0] || 'there', 60);

// ── The messages ──
const messages = {
  // To the person, with their signed copy attached
  signedCopy({ name, docLabel, signedName, signedAt, portalUrl }) {
    return {
      subject: `Your signed ${docLabel}`,
      ...layout({
        heading: `Your signed ${docLabel}`,
        paragraphs: [
          `Hi ${firstName(name)},`,
          `Thank you for signing your ${docLabel} with ${BRAND}. Your signed copy is attached to this email. Please keep it for your records.`,
          'You can also download it at any time from My Profile in the staff portal.',
        ],
        facts: [['Document', docLabel.charAt(0).toUpperCase() + docLabel.slice(1)], ['Signed by', signedName], ['Signed on', whenText(signedAt)]],
        button: portalUrl ? { label: 'Open the staff portal', url: portalUrl } : null,
        note: 'You are receiving this because this document was signed in the LPGP staff portal with your sign-in. If that was not you, reply to this email straight away.',
      }),
    };
  },
  // To the person: a contract is waiting for them
  readyToSign({ name, portalUrl, signInEmail, reminder }) {
    return {
      subject: reminder ? 'A reminder: your contract is ready to sign' : 'Your contract is ready to sign',
      ...layout({
        heading: 'Your contract is ready to sign',
        paragraphs: [
          `Hi ${firstName(name)},`,
          `Your employment contract with ${BRAND} is ready. Sign in to the staff portal to read it and sign it. It takes a few minutes, and you will be emailed your signed copy straight afterwards.`,
          'Choose "Staff Portal" on the sign-in page, then use your email address and the 6-digit PIN you were given.',
        ],
        facts: signInEmail ? [['Sign in with', signInEmail]] : [],
        button: portalUrl ? { label: 'Read and sign', url: portalUrl } : null,
        note: 'If you do not have a PIN yet, or anything in the contract looks wrong, reply to this email before signing.',
      }),
    };
  },
  // To the office (never carries the document itself)
  officeSigned({ name, docLabel, signedAt, emailedTo }) {
    return {
      subject: `${oneLine(name, 80)} signed their ${docLabel}`,
      ...layout({
        heading: `${oneLine(name, 80)} signed their ${docLabel}`,
        paragraphs: [
          'The signed copy is on their file in the tracker, under Documents on file.',
          emailedTo ? `A copy was emailed to them at ${emailedTo}.` : 'A copy was not emailed to them. They can download it from My Profile, or you can send it from their profile.',
        ],
        facts: [['Signed on', whenText(signedAt)]],
      }),
    };
  },
  test() {
    return {
      subject: 'Test email from the LPGP tracker',
      ...layout({
        heading: 'Email is working',
        paragraphs: ['This is a test from the LPGP tracker. Signed contracts will be emailed to staff from this address.'],
      }),
    };
  },
};

function createMailer(env = process.env, makeTransport = opts => nodemailer.createTransport(opts)) {
  const configured = () => !!String(env.SMTP_HOST || '').trim();
  const fromAddress = () => String(env.SMTP_FROM || env.SMTP_USER || '').trim();
  const adminAddress = () => String(env.ADMIN_EMAIL || '').trim();

  /** Sends one email. Answers { sent: true, to } or { sent: false, reason, error? }; never throws. */
  async function send({ to, subject, html, text, attachments, replyTo }) {
    if (!configured()) return { sent: false, reason: 'not_set_up' };
    const address = String(to || '').trim();
    if (!isEmail(address)) return { sent: false, reason: 'no_address' };
    const from = fromAddress();
    let timer;
    try {
      const transport = makeTransport({
        host: String(env.SMTP_HOST).trim(),
        port: parseInt(env.SMTP_PORT || '587', 10),
        secure: env.SMTP_SECURE === 'true',
        auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
        connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 8000,
      });
      // The signing screen waits for this, so a mail server that hangs is given up on
      await Promise.race([
        transport.sendMail({
          from: from.includes('<') ? from : { name: BRAND, address: from },
          to: address, subject: oneLine(subject), html, text,
          replyTo: isEmail(replyTo) ? replyTo : undefined,
          attachments: (attachments || []).map(a => ({ filename: oneLine(a.filename, 120), content: a.content, contentType: a.contentType || 'application/pdf' })),
        }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The mail server did not answer in time')), SEND_LIMIT_MS); }),
      ]);
      return { sent: true, to: address };
    } catch (e) {
      console.warn('Email send failed:', e.message);
      return { sent: false, reason: 'failed', error: oneLine(e.message, 300) };
    } finally {
      clearTimeout(timer);
    }
  }

  return { configured, fromAddress, adminAddress, send };
}

module.exports = { createMailer, layout, messages, isEmail, whenText, BRAND };
