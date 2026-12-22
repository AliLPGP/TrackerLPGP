// The pages that bring things together: what needs you, the season, one event, deals to
// act on, and money in and out. Also what sits on top of older pages: the VAT and Companies
// charts, the sponsors as a table, a person's page, and every dated thing on the calendar.
// Loaded after app.js and built on its helpers. Every section is a bordered box (dashCard).

// ─── SHARED ──────────────────────────────────────────────────────────────────
const sxGBP = (v, cur) => (parseFloat(v) || 0) * (FX[cur || 'GBP'] || 1);
const sxP = v => (v < 0 ? '-£' : '£') + Math.abs(Math.round(v || 0)).toLocaleString('en-GB');
const sxK = v => (v < 0 ? '-' : '') + dashMoneyShort(Math.abs(v || 0));
const sxCur = (v, cur) => dealCurrencySymbol(cur || 'GBP') + Number(v || 0).toLocaleString('en-GB', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
const SX_NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];
const sxNum = n => SX_NUM[n] || String(n);
const sxPl = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
const sxDate = iso => new Date(String(iso).slice(0, 10) + 'T12:00:00');
const sxDays = iso => Math.round((Date.parse(String(iso).slice(0, 10) + 'T00:00:00Z') - Date.parse(dealTodayIso() + 'T00:00:00Z')) / 86400000);
const sxDay = iso => sxDate(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const sxDayS = iso => sxDate(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const sxDayY = iso => (String(iso).slice(0, 4) === dealTodayIso().slice(0, 4) ? sxDay(iso) : sxDate(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }));
const sxIn = n => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n > 0 ? `in ${n} days` : `${-n} days ago`);
const sxLate = n => `${sxPl(n, 'day')} late`;
const sxAddDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const sxAddMonth = (key, n) => { const [y, m] = key.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const sxMonthName = (key, long) => sxDate(key + '-01').toLocaleDateString('en-GB', { month: long ? 'long' : 'short' });
const sxJs = v => esc(JSON.stringify(v));
const sxSum = (list, f) => list.reduce((a, x) => a + (f ? f(x) : x), 0);
const sxCanEdit = () => ['admin', 'manager'].includes(currentUser?.role);
const sxEmpty = t => `<p class="sx-empty">${t}</p>`;
const sxSkeleton = (id, h = 420) => { const b = document.getElementById(id); if (b && !b.innerHTML) b.innerHTML = `<div class="skeleton" style="height:${h}px;border-radius:4px"></div>`; return b; };
// What a page this sign-in may open holds; nothing when it may not, or it could not be read
async function sxGet(pages, url, none = []) {
  if (pages.length && !pages.some(canOpen)) return none;
  const res = await fetch(url).catch(() => null);
  const data = res && res.ok ? await res.json().catch(() => null) : null;
  return data == null ? none : data;
}
async function sxSend(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'That did not save', 'error'); return null; }
  return data;
}
const sxOn = page => document.getElementById('page-' + page)?.classList.contains('active');
const sxHead = (title, sub) => { document.getElementById('pageTitle').textContent = title; document.getElementById('pageSub').textContent = sub; };
// A bordered box with its name on a tab, a line on the right of it, and its contents
const sxBox = (title, side, body, extra = '') => `<section class="db-card sx-box ${extra}"><header class="db-card-hd"><h3>${title}</h3>${side ? `<span class="sx-side">${side}</span>` : ''}</header><div class="db-card-bd">${body}</div></section>`;
const sxLink = (label, js) => `<button type="button" class="db-card-link" onclick="${js}">${label}</button>`;
const sxTile = (label, value, sub, o = {}) => `<${o.js ? `button type="button" onclick="${o.js}"` : 'div'} class="sx-tile${o.main ? ' is-main is-field' : ''}${o.on ? ' is-on' : ''}"><span>${label}</span><strong>${value}</strong><small>${sub || '&nbsp;'}</small></${o.js ? 'button' : 'div'}>`;
const sxBar = (pct, cls = '') => `<span class="sx-bar ${cls}"><i style="width:${Math.max(0, Math.min(100, pct || 0)).toFixed(1)}%"></i></span>`;

// Events: sold is what the Portfolio page calls deals won, before VAT
const evSold = e => parseFloat(e.total_pipeline) || 0;
const evTarget = e => parseFloat(e.revenue_target) || 0;
const evIso = e => (e.event_date && e.date_tbc !== 'date' ? String(e.event_date).slice(0, 10) : '');
const evInOrder = (a, b) => (evIso(a) || '9999').localeCompare(evIso(b) || '9999') || String(a.name).localeCompare(String(b.name));
const evKey = s => String(s || '').toLowerCase().replace(/\b20\d\d\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
// An event's rows on the Hotels page: same name (a year or punctuation aside), same year
const evHotels = (ev, hotels) => { const y = portRowYear(ev), k = evKey(ev.name); return (hotels || []).filter(h => evKey(h.event_name) === k && (!y || !h.event_year || Number(h.event_year) === y)); };
const eventLink = (id, name) => (canOpen('event') ? `<button type="button" class="sx-name" onclick="event.stopPropagation(); openEventPage(${Number(id)})">${esc(name)}</button>` : esc(name));
const soldBarHtml = e => { const t = evTarget(e), s = evSold(e); return `<span class="sx-sold">${sxBar(t > 0 ? s / t * 100 : 0)}<span><b>${sxK(s)}</b>${t > 0 ? ` of ${sxK(t)}` : ' sold'}</span></span>`; };

// What an event costs, from its rows on the Hotels page: agreed, paid and still to pay, worked
// out as that page does. Amounts keep their own currency; the pound figures are for adding up.
function evCosts(rows) {
  const lines = [];
  for (const r of rows) {
    const costs = r.costs || [], bill = hotelBill(r), cats = [...new Set(costs.map(c => c.category))];
    if (bill.amount !== null && !cats.includes('Hotel')) cats.unshift('Hotel');
    for (const cat of cats) {
      const list = costs.filter(c => c.category === cat), curs = [...new Set(list.map(c => c.currency || 'GBP'))];
      if (cat === 'Hotel' && bill.amount !== null && !curs.includes(bill.currency)) curs.push(bill.currency);
      for (const cur of curs) {
        const mine = list.filter(c => (c.currency || 'GBP') === cur), amt = c => parseFloat(c.amount) || 0;
        const paid = sxSum(mine.filter(c => c.paid), amt), all = sxSum(mine, amt);
        const rest = cat === 'Hotel' && bill.amount !== null && bill.currency === cur ? Math.max(0, bill.amount - all) : 0;
        const due = all - paid + rest;
        if (!(paid + due > 0) && !mine.length) continue;
        lines.push({ cat, cur, paid, due, agreed: paid + due, files: mine.filter(c => c.invoice_name), items: mine, hotel: cat === 'Hotel' ? r.hotel : '', row: r });
      }
    }
  }
  const gbp = k => sxSum(lines, l => sxGBP(l[k], l.cur));
  return { lines, agreed: gbp('agreed'), paid: gbp('paid'), due: gbp('due'), noBill: rows.filter(r => hotelBill(r).amount === null) };
}

// Deals: those still on, and what each needs
const dealLive = d => !d.stage_cancelled && d.stage !== 'Lost';
const dealNoInvoice = d => !String(d.invoice_number || '').trim() && !d.invoice_date && !d.invoice1_name;
const dealWho = d => String(d.company || d.title || 'A deal').trim();
const dealEvents = d => (d.events || []).map(e => e.event_name).filter(Boolean);
const dealEventsText = d => { const n = dealEvents(d); return n.length > 1 ? `${n[0]} and ${n.length - 1} more` : n[0] || 'No event'; };
// The deals that want something doing: late, waiting for an invoice, or due later
function dealSort(deals) {
  const t = dealTodayIso(), late = [], noInv = [], coming = [];
  for (const d of deals.filter(dealLive)) {
    const m = acctDealMoney(d, t);
    if (m.out <= 0.5) continue;
    const plan = dealPlanState(d, m.paid), x = { d, m, due: m.due, lateAmt: plan ? plan.late : m.out, days: m.due ? -sxDays(m.due) : 0 };
    if (m.overdue) late.push(x); else if (dealNoInvoice(d) && m.paid <= 0) noInv.push(x); else coming.push(x);
  }
  late.sort((a, b) => b.days - a.days);
  noInv.sort((a, b) => String(a.d.created_at).localeCompare(String(b.d.created_at)));
  coming.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || b.m.out - a.m.out);
  return { late, noInv, coming };
}

// ── A payment reminder: the message is written for you; you send it from your own email ──
function dealRemind(id) {
  const d = (_sx.deals || dealsData || []).find(x => x.id === id);
  if (!d) return;
  const m = acctDealMoney(d, dealTodayIso()), plan = dealPlanState(d, m.paid), amount = plan && plan.late > 0.5 ? plan.late : m.out;
  const first = String(d.contact_name || '').trim().split(/\s+/)[0] || '', ev = dealEvents(d);
  const due = m.due ? sxDate(m.due).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '', late = m.due && m.due < dealTodayIso();
  const subject = `Payment reminder${d.invoice_number ? `: invoice ${d.invoice_number}` : ''}${late ? ' (overdue)' : ''}`;
  const facts = [d.invoice_number && `Invoice number: ${d.invoice_number}`, `Amount due: ${dealCurrencySymbol(d.currency)}${fmt(amount)}`, due && `Due date: ${due}`].filter(Boolean);
  const text = [`Hello${first ? ' ' + first : ''},`,
    `I hope you are well. This is a friendly reminder that the payment below ${late ? 'is now overdue' : 'is still to be paid'}.`,
    'PAYMENT DETAILS\n' + facts.map(x => `• ${x}`).join('\n'),
    ev.length ? `${ev.length > 1 ? 'EVENTS' : 'EVENT'} COVERED\n` + ev.map(x => `• ${x}`).join('\n') : '',
    'Could you please let me know when we can expect the payment? If you have already sent it, please ignore this message.',
    'If you need a copy of the invoice or have any questions, just reply to this email.',
    'Kind regards,'].filter(Boolean).join('\n\n');
  payDialog('remindModal', `
    <div class="modal-header"><h2>Remind ${esc(dealWho(d))}</h2><button class="modal-close" onclick="closeModal('remindModal')" aria-label="Close">✕</button></div>
    <p class="sx-note">${d.reminded_on ? `Last reminded on ${sxDayY(dealIso(d.reminded_on))}. ` : ''}The tracker does not send emails itself. Open this in your email, or copy it, then mark it as sent.</p>
    <div class="form-group"><label for="rmTo">To</label><input class="form-control" id="rmTo" type="email" value="${esc(d.contact_email || '')}" placeholder="No email on this deal yet"></div>
    <div class="form-group"><label for="rmSubject">Subject</label><input class="form-control" id="rmSubject" value="${esc(subject)}"></div>
    <div class="form-group"><label for="rmText">Message</label><textarea class="form-control" id="rmText" rows="18">${esc(text)}</textarea></div>
    <div class="modal-footer sx-acts"><button class="btn btn-ghost" onclick="dealRemindCopy()">Copy the message</button><button class="btn btn-ghost" onclick="dealRemindMail()">Open in my email</button><button class="btn btn-primary" onclick="dealRemindDone(${d.id})">Mark as sent</button></div>`, 600);
}
const rmVal = id => document.getElementById(id).value;
function dealRemindCopy() { navigator.clipboard?.writeText(rmVal('rmText')).then(() => showToast('Message copied', 'success'), () => showToast('Could not copy', 'error')); }
function dealRemindMail() { window.location.href = `mailto:${encodeURIComponent(rmVal('rmTo').trim())}?subject=${encodeURIComponent(rmVal('rmSubject'))}&body=${encodeURIComponent(rmVal('rmText'))}`; }
async function dealRemindDone(id) {
  if (!await sxSend('PATCH', `/api/deals/${id}/field`, { field: 'reminded_on', value: dealTodayIso() })) return;
  closeModal('remindModal'); showToast('Marked as reminded today', 'success'); sxReload();
}
// A deal opens over the page it was opened from; that page reads its figures again once it closes
let _sx = { deals: null, wasOpen: false };
function sxReload() { const page = document.querySelector('.page.active')?.id.replace('page-', ''); if (page && PAGE_LOADERS[page]) PAGE_LOADERS[page](); }
async function sxOpenDeal(id, stay) {
  const got = (dealsData || []).some(d => d.id === id);
  if (!got) { const list = await sxGet(['deals'], '/api/deals', null); if (list) dealsData = list; }
  if (id && !dealsData.some(d => d.id === id)) { showToast('That deal is no longer there', 'error'); return; }
  await openDealModal(id || undefined);
  sxWatch('invoiceGenModal');
}
function sxWatch(id) {
  const t = setInterval(() => { if (document.getElementById(id)?.classList.contains('open')) return; clearInterval(t); if (['needsyou', 'event', 'chase', 'season', 'money'].some(sxOn)) sxReload(); }, 700);
}

// ─── ONE EVENT ───────────────────────────────────────────────────────────────
let _ev = { id: null, from: 'portfolio', data: null, addJob: false };
const eventMenuPage = () => (_ev.from === 'season' ? 'season' : 'portfolio');
function openEventPage(id) {
  if (!canOpen('event')) return;
  const from = document.querySelector('.page.active')?.id.replace('page-', '');
  if (from && from !== 'event') _ev.from = from;
  if (_ev.id !== Number(id)) { _ev.data = null; _ev.addJob = false; document.getElementById('eventBody').innerHTML = ''; }
  _ev.id = Number(id);
  navigate('event');
  if (history.state?.page === 'event') history.replaceState({ ...history.state, ev: _ev.id }, '');
  window.scrollTo({ top: 0 });
}
async function loadEventPage() {
  const id = _ev.id, box = sxSkeleton('eventBody');
  if (!id) { navigate('portfolio'); return; }
  const deals = canOpen('deals') ? sxGet(['deals'], '/api/deals', null) : sxGet(['portfolio'], `/api/portfolio-events/${id}/deals`, null);
  const [events, list, hotels, jobs, teams] = await Promise.all([sxGet([], '/api/portfolio-events', null), deals, sxGet(['hotels'], '/api/hotel-expenses', null),
    sxGet(['portfolio'], `/api/event-jobs?event_id=${id}`), sxGet(['portfolio'], '/api/producer-teams')]);
  if (_ev.id !== id) return;
  const ev = (events || []).find(e => e.id === id);
  if (!events || !ev) { box.innerHTML = `<div class="card sx-gone"><p>${events ? 'This event is no longer there.' : 'The event could not be loaded.'}</p><button class="btn btn-ghost" onclick="navigate('portfolio')">Go to Portfolio</button></div>`; return; }
  portfolioData = events; _portTeams = teams;
  if (canOpen('deals') && list) { dealsData = list; _sx.deals = list; }
  _ev.data = { ev, deals: list, hotels, jobs, teams };
  if (sxOn('event')) drawEventPage();
}
function drawEventPage() {
  const box = document.getElementById('eventBody'), { ev, deals, hotels, jobs, teams } = _ev.data;
  const iso = evIso(ev), days = iso ? sxDays(iso) : null, team = teams.find(t => t.key === portGroupKey(ev.producer));
  const lead = team && team.producer ? team.producer : '';
  sxHead(ev.name + (ev.location && !ev.name.toLowerCase().includes(ev.location.toLowerCase().split(',')[0]) ? `, ${ev.location}` : ''),
    `${iso ? `${sxDate(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${ev.date_tbc === 'day' ? ', day to be confirmed' : `, ${sxIn(days)}`}` : 'Date to be confirmed'}. ${lead ? `Led by ${lead}` : ev.producer ? `Run by ${ev.producer}` : 'No team yet'}.`);
  const rows = hotels ? evHotels(ev, hotels) : [], c = evCosts(rows), sold = evSold(ev), target = evTarget(ev);
  const left = sold - c.agreed, toSell = Math.max(0, target - sold), edit = sxCanEdit();

  // The blue box: what is left after costs, against the target
  const whole = Math.max(1, sold + toSell, c.agreed), costPct = Math.min(c.agreed, whole) / whole * 100, leftPct = Math.max(0, left) / whole * 100, sellPct = Math.max(0, toSell - Math.max(0, c.agreed - sold)) / whole * 100;
  const known = hotels && c.agreed > 0;
  const hero = `<section class="sx-hero is-field">
    <div class="sx-hero-top"><p><strong>${known ? sxP(left) : sxP(sold)}</strong><span>${known ? (left < 0 ? 'short of its costs so far' : 'left after every cost we know about') : 'sold so far, before any costs'}</span></p>
      <p class="sx-hero-side">${sxP(sold)} sold${target > 0 ? ` of ${sxP(target)}` : ''}${edit ? ` <button type="button" class="sx-hero-link" onclick="eventTarget()">${target > 0 ? 'Change the target' : 'Set a target'}</button>` : ''}</p></div>
    <div class="sx-split" role="img" aria-label="${sxP(c.agreed)} costs, ${sxP(left)} left, ${sxP(toSell)} still to sell">
      ${known ? `<i class="is-cost" style="flex-basis:${costPct}%"></i>` : ''}${leftPct > 0 ? `<i class="is-left" style="flex-basis:${leftPct}%"></i>` : ''}${sellPct > 0 ? `<i class="is-open" style="flex-basis:${sellPct}%"></i>` : ''}</div>
    <div class="sx-split-key">${known ? `<span><i class="is-cost"></i>${sxP(c.agreed)} costs</span>` : ''}${left > 0 || !known ? `<span><i class="is-left"></i>${known ? `${sxP(left)} left` : `${sxP(sold)} sold`}</span>` : ''}${target > 0 ? `<span><i class="is-open"></i>${toSell > 0 ? `${sxP(toSell)} still to sell` : 'Target reached'}</span>` : ''}</div>
  </section>`;

  // What it costs
  const nothing = '<span class="sx-dim">Nothing</span>';
  const paper = l => (l.files.length ? l.files.map(f => `<a class="sx-a" href="/api/hotel-costs/${f.id}/invoice" target="_blank" rel="noopener" title="${esc(f.invoice_name)}">${l.files.length > 1 && f.description ? esc(f.description) : 'Open invoice'}</a>`).join('<br>') : '<span class="sx-dim">No file yet</span>');
  const what = l => l.hotel || l.items.map(i => i.description).filter(Boolean).slice(0, 3).join(', ');
  const est = c.noBill.map(r => String(r.cost || '').trim()).filter(Boolean);
  const costBox = !hotels ? '' : sxBox('What it costs', c.lines.length ? `${sxP(c.paid)} paid, ${sxP(c.due)} to pay` : '', (c.lines.length ? `<div class="sx-scroll"><table class="sx-t"><thead><tr><th>Cost</th><th class="r">Agreed</th><th class="r">Paid</th><th class="r">Still to pay</th><th class="r sx-wide">Paperwork</th></tr></thead><tbody>
      ${c.lines.map(l => `<tr><td><b>${esc(l.cat)}</b>${what(l) ? `<small>${esc(what(l))}</small>` : ''}</td><td class="r">${sxCur(l.agreed, l.cur)}</td><td class="r">${l.paid > 0 ? sxCur(l.paid, l.cur) : nothing}</td><td class="r">${l.due > 0.005 ? `<b>${sxCur(l.due, l.cur)}</b>` : nothing}</td><td class="r sx-wide">${paper(l)}</td></tr>`).join('')}
      </tbody></table></div>` : sxEmpty(rows.length ? 'No costs entered for this event yet.' : 'This event has no row on the Hotels page yet, so its costs are not known.'))
    + (c.noBill.length && rows.length ? `<p class="sx-note">The hotel’s full cost has not been entered${est.length ? ` (estimate: ${esc(est.join(', '))})` : ''}, so only what is listed here is counted.</p>` : '')
    + (c.lines.some(l => l.cur !== 'GBP') ? '<p class="sx-note">Totals are in pounds at this month’s exchange rate.</p>' : '')
    + `<div class="sx-foot"><button class="btn btn-ghost btn-sm" onclick="eventHotels()">${rows.length ? 'Add or change costs' : 'Add its hotel row'}</button></div>`);

  // Jobs
  const open = jobs.filter(j => !j.done_on), jobRow = j => { const late = !j.done_on && j.due_date && sxDays(j.due_date) < 0;
    return `<li class="${j.done_on ? 'is-done' : ''}"><label><input type="checkbox" ${j.done_on ? 'checked' : ''} ${edit ? '' : 'disabled'} onchange="eventJobDone(${j.id}, this.checked)"><span><b>${esc(j.title)}</b><small class="${late ? 'sx-red' : ''}">${j.done_on ? `Done ${sxDayY(j.done_on)}` : [j.employee_name, j.due_date ? `by ${sxDayY(j.due_date)}` : ''].filter(Boolean).map(esc).join(', ') || 'No date'}${late ? `, ${sxLate(-sxDays(j.due_date))}` : ''}</small></span></label>${edit ? `<button type="button" class="sx-x" title="Remove this job" aria-label="Remove ${esc(j.title)}" onclick="eventJobDelete(${j.id})">✕</button>` : ''}</li>`; };
  const jobForm = !edit ? '' : _ev.addJob ? `<form class="sx-job-form" onsubmit="event.preventDefault(); eventJobAdd()">
      <input class="form-control" id="jobTitle" maxlength="200" placeholder="What needs doing" aria-label="What needs doing" required>
      <div><select class="form-control" id="jobWho" aria-label="Who does it"><option value="">Who does it</option>${(employees || []).map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select><input class="form-control" type="date" id="jobDue" aria-label="By when"></div>
      <div class="sx-acts"><button type="button" class="btn btn-ghost btn-sm" onclick="_ev.addJob = false; drawEventPage()">Close</button><button class="btn btn-primary btn-sm">Add job</button></div></form>`
    : `<div class="sx-foot"><button class="btn btn-ghost btn-sm" onclick="_ev.addJob = true; drawEventPage(); document.getElementById('jobTitle').focus()">Add a job</button></div>`;
  const jobBox = sxBox('Jobs', jobs.length ? (open.length ? `${open.length} open` : 'All done') : '', (jobs.length ? `<ul class="sx-jobs">${jobs.map(jobRow).join('')}</ul>` : sxEmpty('Nothing to do yet.')) + jobForm);

  // Who is sponsoring
  const t = dealTodayIso(), full = canOpen('deals');
  const mine = !deals ? [] : full ? deals.filter(d => (d.events || []).some(e => e.event_id === ev.id)).map(d => { const e = d.events.find(x => x.event_id === ev.id); return { d, value: parseFloat(e.allocated_amount) || 0, pack: e.package_label, m: acctDealMoney(d, t) }; })
    : deals.map(d => ({ d: { id: d.id, company: d.company, currency: d.currency }, value: parseFloat(d.amount) || 0, pack: d.package_label, m: { out: Math.max(0, (parseFloat(d.amount) || 0) + (parseFloat(d.tax_vat) || 0) - (parseFloat(d.paid_inc_vat) || 0)), paid: parseFloat(d.paid_inc_vat) || 0 } }));
  mine.sort((a, b) => sxGBP(b.value, b.d.currency) - sxGBP(a.value, a.d.currency));
  const pay = x => { const { d, m } = x;
    if (d.stage_cancelled) return ['<span class="sx-dim">Cancelled</span>', ''];
    if (m.out <= 0.5 && (m.paid > 0 || m.settled)) return ['<span class="sx-dim">Paid</span>', ''];
    if (m.overdue) return [`<span class="sx-red">${sxLate(-sxDays(m.due))}</span>`, `<button class="btn btn-ghost btn-sm" onclick="dealRemind(${d.id})">Remind</button>`];
    if (full && dealNoInvoice(d) && m.paid <= 0) return ['<span class="sx-red">No invoice yet</span>', `<button class="btn btn-ghost btn-sm" onclick="sxOpenDeal(${d.id})">Invoice</button>`];
    const part = m.paid > 0 ? `${sxCur(m.paid, d.currency)} in` : '';
    return [`<span class="sx-dim">${[part, m.due ? `due ${sxDayY(m.due)}` : part ? '' : 'Not paid yet'].filter(Boolean).join(', ')}</span>`, '']; };
  const bank = parseFloat(ev.total_won) || 0;
  const sponsorBox = sxBox('Who is sponsoring', mine.length ? `${sxPl(mine.length, 'sponsor')}, ${sxP(bank)} in the bank` : '', mine.length ? `<div class="sx-scroll"><table class="sx-t"><thead><tr><th>Sponsor</th><th class="sx-wide">Package</th><th class="r">Value</th><th class="r">Payment</th>${full ? '<th class="sx-wide"></th>' : ''}</tr></thead><tbody>
      ${mine.map(x => { const [say, btn] = pay(x); return `<tr><td>${full ? `<button type="button" class="sx-name" onclick="sxOpenDeal(${x.d.id})">${esc(dealWho(x.d))}</button>` : `<b>${esc(dealWho(x.d))}</b>`}</td><td class="sx-wide sx-dim">${esc(x.pack || 'Not set')}</td><td class="r">${sxCur(x.value, x.d.currency)}</td><td class="r">${say}</td>${full ? `<td class="r sx-wide sx-btn">${btn}</td>` : ''}</tr>`; }).join('')}
      </tbody></table></div><p class="sx-note">Values are before VAT. A deal over several events counts here with this event’s part.</p>` : sxEmpty(deals ? 'No sponsors yet.' : 'The sponsors could not be loaded.'));

  box.innerHTML = `<div class="sx-top"><button type="button" class="ep-back" onclick="eventBack()">← Back</button><span class="sx-acts">${edit ? `<button class="btn btn-ghost btn-sm" onclick="eventEdit()">Edit event</button>` : ''}${full ? '<button class="btn btn-primary btn-sm" onclick="sxOpenDeal()">Add a deal</button>' : ''}</span></div>
    ${hero}<div class="sx-cols${costBox ? '' : ' is-one'}">${costBox}${jobBox}</div>${sponsorBox}`;
}
function eventBack() { navigate(_ev.from && _ev.from !== 'event' && _ev.from !== 'employee' ? _ev.from : 'portfolio'); }
async function eventTarget() { const e = _ev.data.ev; await pfSetTarget(e.id, e.name, evTarget(e)); if (sxOn('event')) loadEventPage(); }
function eventEdit() { openPortfolioModal(_ev.id); sxWatch('portfolioModal'); }
function eventHotels() {
  const { ev, hotels } = _ev.data, row = evHotels(ev, hotels)[0], year = portRowYear(ev);
  _hotelYearFilter = String(year || _hotelYearFilter);
  navigate('hotels');
  if (!row) { openHotelModal(); document.getElementById('hotelEventName').value = ev.name; if (year) document.getElementById('hotelEventYear').value = String(year); }
}
async function eventJobAdd() {
  const job = await sxSend('POST', '/api/event-jobs', { event_id: _ev.id, title: document.getElementById('jobTitle').value, employee_id: document.getElementById('jobWho').value, due_date: document.getElementById('jobDue').value });
  if (!job) return;
  _ev.data.jobs.push(job); eventJobsOrder(); drawEventPage(); document.getElementById('jobTitle')?.focus();
}
const eventJobsOrder = () => _ev.data.jobs.sort((a, b) => !!a.done_on - !!b.done_on || (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.id - b.id);
async function eventJobDone(id, done) {
  const job = await sxSend('PATCH', `/api/event-jobs/${id}`, { done_on: done ? dealTodayIso() : null });
  if (!sxOn('event')) return sxReload();
  if (job) Object.assign(_ev.data.jobs.find(j => j.id === id), job);
  eventJobsOrder(); drawEventPage();
}
async function eventJobDelete(id) {
  if (!await showConfirm('Remove this job?') || !await sxSend('DELETE', `/api/event-jobs/${id}`)) return;
  _ev.data.jobs = _ev.data.jobs.filter(j => j.id !== id); drawEventPage();
}

// ─── THE SEASON ──────────────────────────────────────────────────────────────
let _season = { year: null, data: null };
async function loadSeason() {
  const box = sxSkeleton('seasonBody');
  const [events, hotels, teams] = await Promise.all([sxGet([], '/api/portfolio-events', null), sxGet(['hotels'], '/api/hotel-expenses', null), sxGet(['portfolio'], '/api/producer-teams')]);
  if (!events) { box.innerHTML = '<div class="card sx-gone"><p>The events could not be loaded.</p><button class="btn btn-ghost" onclick="loadSeason()">Try again</button></div>'; return; }
  portfolioData = events; _portTeams = teams; _season.data = { events, hotels, teams };
  if (!_season.year) {
    // This year while it still has events to come, else the next year that has any
    const t = dealTodayIso(), next = events.filter(e => evIso(e) >= t).sort(evInOrder)[0], ys = events.map(portRowYear).filter(Boolean);
    _season.year = next ? portRowYear(next) : ys.length ? Math.max(...ys) : new Date().getFullYear();
  }
  if (sxOn('season')) drawSeason();
}
// Pointing at a block (or reaching it with the keyboard) shows the event's full name and figures
function seasonCardHtml(e) {
  const sold = evSold(e), tg = evTarget(e), deals = parseInt(e.deal_count, 10) || 0, paid = parseFloat(e.total_won) || 0, iso = evIso(e), days = iso ? sxDays(iso) : null;
  const rows = [['Sold', tg ? `${sxP(sold)} of ${sxP(tg)}` : sxP(sold)], ['Target', tg ? (tg > sold ? `${sxP(tg - sold)} still to sell` : 'Reached') : 'Not set yet'],
    ['Deals', deals ? sxPl(deals, 'deal') : 'None yet'], ['Paid by sponsors', paid ? `${sxP(paid)} inc VAT` : 'Nothing yet']];
  if (_season.data.hotels) {
    const mine = evHotels(e, _season.data.hotels), c = evCosts(mine), h = mine.find(x => String(x.hotel || '').trim());
    rows.push(['Venue', h ? esc(h.hotel) : 'None yet'], ['Costs so far', c.agreed ? `${sxP(c.agreed)}, ${sxP(c.paid)} paid` : 'None yet']);
  }
  const when = iso && e.date_tbc !== 'day' ? `${sxDayY(iso)}${days >= 0 ? `, ${sxIn(days)}` : ''}` : 'Day to confirm';
  return `<b>${esc(e.name)}</b><small>${[esc(e.location || ''), when].filter(Boolean).join(' · ')}</small>${tg ? sxBar(sold / tg * 100) : ''}<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
}
function seasonCardHide() { document.getElementById('seasonCard')?.remove(); }
// The page moved or was drawn again under a still pointer: the card of the block it is on comes back
function seasonCardAgain() {
  const el = sxOn('season') && _season.at && !document.querySelector('.modal-overlay.open') && document.elementFromPoint(..._season.at)?.closest?.('.sx-block');
  if (el) seasonCardShow(el);
}
function seasonCardShow(el) {
  const e = _season.data?.events.find(x => x.id === Number(el.dataset.ev));
  if (!e) return;
  seasonCardHide();
  const c = document.createElement('div'); c.id = 'seasonCard'; c.className = 'sx-card'; c.setAttribute('role', 'tooltip'); c.innerHTML = seasonCardHtml(e); document.body.append(c);
  // Beside the block, on the side with room, and never off the screen
  const b = el.getBoundingClientRect(), w = c.offsetWidth, h = c.offsetHeight, right = b.right + 10 + w <= innerWidth - 8;
  c.style.left = `${Math.max(8, right ? b.right + 10 : b.left - 10 - w)}px`; c.style.top = `${Math.max(8, Math.min(b.top, innerHeight - h - 8))}px`;
}
{
  const block = e => e.target.closest?.('#seasonBody .sx-block');
  document.addEventListener('pointerover', e => { const el = e.pointerType !== 'touch' && block(e); if (el && !el.contains(e.relatedTarget)) seasonCardShow(el); });
  document.addEventListener('pointerout', e => { const el = block(e); if (el && !el.contains(e.relatedTarget)) seasonCardHide(); });
  document.addEventListener('focusin', e => { const el = block(e); if (el && el.matches(':focus-visible')) seasonCardShow(el); });
  document.addEventListener('focusout', e => { if (block(e)) seasonCardHide(); });
  document.addEventListener('click', seasonCardHide, true);
  document.addEventListener('scroll', () => { if (!document.getElementById('seasonCard')) return; seasonCardHide(); clearTimeout(_season.t); _season.t = setTimeout(seasonCardAgain, 120); }, true);
  document.addEventListener('pointermove', e => { _season.at = e.pointerType === 'touch' ? null : [e.clientX, e.clientY]; }, { passive: true });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') seasonCardHide(); });
}
function drawSeason() {
  seasonCardHide();
  const box = document.getElementById('seasonBody'), { events, hotels, teams } = _season.data, y = _season.year, t = dealTodayIso();
  const list = events.filter(e => portRowYear(e) === y).sort(evInOrder), years = [...new Set([...events.map(portRowYear).filter(Boolean), y])].sort();
  const sold = sxSum(list, evSold), target = sxSum(list, evTarget), next = list.find(e => evIso(e) >= t), noTarget = list.filter(e => !evTarget(e)).length;
  sxHead(`${y} season`, list.length ? `${sxNum(list.length)} event${list.length === 1 ? '' : 's'}. ${sxK(sold)} sold${target ? ` of a ${sxK(target)} target` : ''}${next ? `, with the ${next === list[0] ? 'first' : 'next'} ${sxIn(sxDays(evIso(next)))}` : ''}.` : 'No events in this year yet.');
  const top = Math.max(1, ...list.map(e => Math.max(evTarget(e), evSold(e)))), H = 120;
  const place = e => String(e.location || '').split(',')[0].trim() || e.name;
  const block = e => { const tg = evTarget(e), s = evSold(e), size = Math.max(tg, s), h = Math.max(26, Math.round(size / top * H)), pct = size ? Math.round(s / size * 100) : 0;
    return `<button type="button" class="sx-block${e === next ? ' is-next' : ''}${tg ? '' : ' no-target'}" onclick="openEventPage(${e.id})" data-ev="${e.id}" aria-label="${esc(e.name)}: ${sxP(s)} sold${tg ? ` of ${sxP(tg)}` : ', no target set'}"><b>${esc(place(e))}</b><small>${e.date_tbc === 'day' ? 'Day to confirm' : sxDayS(evIso(e))}</small><i style="height:${h}px"><u style="height:${pct}%"></u></i></button>`; };
  const months = Array.from({ length: 12 }, (_, i) => { const k = `${y}-${String(i + 1).padStart(2, '0')}`, mine = list.filter(e => evIso(e).slice(0, 7) === k); return `<div class="sx-month${mine.length ? '' : ' is-empty'}"><span>${sxMonthName(k)}</span><div>${mine.map(block).join('')}</div></div>`; }).join('');
  const venue = e => { const r = evHotels(e, hotels), h = r.find(x => String(x.hotel || '').trim()); if (!h) return '<span class="sx-red">No venue yet</span>'; const s = r.map(hotelEventStatus); return `<span class="sx-dim" title="${esc(h.hotel)}">${s.every(x => x === 'paid') ? 'Paid' : s.some(x => x !== 'pending') || evCosts(r).paid > 0 ? 'Part paid' : 'Booked'}</span>`; };
  const lead = e => { const team = teams.find(x => x.key === portGroupKey(e.producer)); return esc((team && team.producer || '').split(' ')[0] || e.producer || ''); };
  const undated = list.filter(e => !evIso(e)).length;
  box.innerHTML = `<div class="sx-top"><div class="deal-q-filters" role="group" aria-label="Year">${years.map(n => `<button class="deal-q-btn${n === y ? ' active' : ''}" onclick="_season.year = ${n}; drawSeason()">${n}</button>`).join('')}</div>${sxCanEdit() ? `<button class="btn btn-primary btn-sm" onclick="openPortfolioModal(); sxWatch('portfolioModal')">Add event</button>` : ''}</div>
    ${sxBox('The year', target ? `${Math.round(sold / target * 100)}% of the target` : '', list.length ? `<div class="sx-scroll"><div class="sx-months">${months}</div></div><p class="sx-note">Each block is an event. Its height is the sales target, and the filled part is what is sold.${noTarget ? ` A dashed block has no target yet (${noTarget}).` : ''}${undated ? ` ${sxNum(undated)} without a date ${undated === 1 ? 'is' : 'are'} only in the list below.` : ''}</p>` : sxEmpty('No events in this year yet.'))}
    ${list.length ? sxBox('Every event', sxPl(list.length, 'event'), `<div class="sx-scroll"><table class="sx-t"><thead><tr><th>Event</th><th>Date</th><th class="sx-wide">Led by</th><th class="sx-wide">Sold</th><th class="r">Still to sell</th>${hotels ? '<th class="r">Venue</th>' : ''}</tr></thead><tbody>
      ${list.map(e => { const tg = evTarget(e), rest = tg - evSold(e); return `<tr class="${evIso(e) && evIso(e) < t ? 'is-past' : ''}"><td>${eventLink(e.id, e.name)}</td><td class="sx-dim nw">${evIso(e) && e.date_tbc !== 'day' ? sxDayS(evIso(e)) : 'To confirm'}</td><td class="sx-wide">${lead(e)}</td><td class="sx-wide">${soldBarHtml(e)}</td><td class="r">${tg ? (rest > 0 ? sxK(rest) : 'Target reached') : sxCanEdit() ? `<button type="button" class="sx-a" onclick="seasonTarget(${e.id})">Set a target</button>` : '<span class="sx-dim">No target</span>'}</td>${hotels ? `<td class="r nw">${venue(e)}</td>` : ''}</tr>`; }).join('')}</tbody></table></div>`) : ''}`;
  seasonCardAgain();
}
async function seasonTarget(id) { const e = portfolioData.find(x => x.id === id); await pfSetTarget(id, e.name, evTarget(e)); if (sxOn('season')) loadSeason(); }

// ─── MONEY: what each month brought in and paid out, and what is expected (admin) ──
// In: what sponsors paid, on the day recorded; ahead, what is owed on its due date.
// Out: pay, company expenses, subscriptions and VAT. Ahead: invoices waiting to be paid,
// what is left of each hotel's bill (by the event), and pay at this month's level.
async function sxMoneyLoad() {
  const now = dealTodayIso().slice(0, 7), first = sxAddMonth(now, -3), last = sxAddMonth(now, 3);
  const [deals, exps, hotels, subs, vats, events] = await Promise.all([sxGet(['deals'], '/api/deals'), sxGet(['expenses'], '/api/expenses'), sxGet(['hotels'], '/api/hotel-expenses'),
    sxGet(['subscriptions'], '/api/subscriptions'), sxGet(['vat'], '/api/vat-returns'), sxGet([], '/api/portfolio-events'), payLoadYears([Number(first.slice(0, 4))]).catch(() => null)]);
  _sx.deals = deals; _sx.exps = exps;
  return sxMoneyBuild({ now, first, last, deals, exps, hotels, subs: subs.filter(s => s.active), vats, events, pay: _pay.data });
}
function sxMoneyBuild({ now, first, last, deals, exps, hotels, subs, vats, events, pay }) {
  const t = dealTodayIso(), months = [], by = {};
  for (let k = first; k <= last; k = sxAddMonth(k, 1)) months.push(by[k] = { key: k, future: k > now, now: k === now, in: 0, out: 0, inExp: 0, outExp: 0, items: [] });
  const put = (iso, side, amount, what, o = {}) => { const m = by[String(iso || '').slice(0, 7)]; if (!m || !(amount > 0.005)) return; const exp = !!o.exp; m[side + (exp ? 'Exp' : '')] += amount; m.items.push({ date: String(iso).slice(0, 10), side, amount, what, exp, ...o }); };
  const note = { undatedIn: 0, late: 0, noDue: 0, noDay: [] }, next = [];
  for (const d of deals.filter(x => !x.stage_cancelled)) {
    const m = acctDealMoney(d, t), cur = d.currency, plan = dealPlan(d), who = dealWho(d), o = { deal: d.id, kind: 'Sponsor' };
    if (m.paid > 0) {
      if (plan.length > 1) { let got = m.paid; plan.forEach((r, i) => { const a = i === plan.length - 1 ? got : Math.min(got, r.amount); got -= a; put(r.month > now ? t : planMonthEnd(r.month) > t ? t : planMonthEnd(r.month), 'in', sxGBP(a, cur), who, o); }); }
      else if (d.paid_date) put(dealIso(d.paid_date), 'in', sxGBP(m.paid, cur), who, o); else note.undatedIn += sxGBP(m.paid, cur);
    } else if (m.settled) put(dealIso(d.paid_date), 'in', sxGBP(m.amount + m.vat, cur), who, o);
    if (m.out <= 0.5) continue;
    if (plan.length > 1) { let sum = 0; plan.forEach(r => { sum += r.amount; const open = Math.min(r.amount, Math.max(0, sum - m.paid)), end = planMonthEnd(r.month); if (open <= 0.5) return; if (end < t) note.late += sxGBP(open, cur); else put(end, 'in', sxGBP(open, cur), who, { ...o, exp: true }); }); }
    else if (m.overdue) note.late += sxGBP(m.out, cur);
    else if (m.due) put(m.due, 'in', sxGBP(m.out, cur), who, { ...o, exp: true });
    else note.noDue += sxGBP(m.out, cur);
  }
  for (const e of exps) {
    const a = sxGBP(e.amount, e.currency), o = { exp_id: e.id, kind: 'Expense', row: e };
    if (e.day_unknown) note.noDay.push({ id: e.hotel_cost_id, what: e.description, amount: a, own: sxCur(e.amount, e.currency) });   // paid, but nobody has said when: in no month
    else if (e.status !== 'pending') put(dealIso(e.expense_date), 'out', a, e.description, o);
    else { const due = dealIso(e.due_date) || t, day = due < t ? t : due; put(day, 'out', a, e.description, { ...o, exp: true }); if (a > 0) next.push({ date: due, what: e.description, amount: a, pay: e.id }); }
  }
  for (const h of hotels) {
    const hotel = evCosts([h]).lines.filter(l => l.cat === 'Hotel' && l.due > 0), listed = l => sxSum(l.items.filter(c => !c.paid), c => parseFloat(c.amount) || 0);
    const ev = events.find(e => evHotels(e, [h]).length), day = ev && evIso(ev);
    for (const l of hotel) { const rest = sxGBP(l.due - listed(l), l.cur); if (rest > 1 && day && day >= t) { put(day, 'out', rest, `${h.event_name} hotel, the rest`, { exp: true, kind: 'Hotel' }); next.push({ date: day, what: `${h.event_name} hotel, the rest`, amount: rest, page: 'hotels' }); } }
  }
  // Pay: what was logged for each month; the month in hand still owes the rest; later months as this one
  const nowY = Number(now.slice(0, 4)), nowM = Number(now.slice(5));
  for (const m of months.filter(x => !x.future)) { const [y, n] = m.key.split('-').map(Number); let total = 0, people = 0;
    for (const r of pay[y] || []) for (const p of (r.payments || []).filter(q => Number(q.payment_month) === n)) { total += sxGBP(p.amount, p.currency || r.currency); people++; }
    put(m.now ? t : planMonthEnd(m.key), 'out', total, `Pay, ${sxPl(people, 'payment')}`, { kind: 'Pay', page: 'salary' }); }
  const rows = (pay[nowY] || []).filter(r => !r.is_terminated), mo = r => payMonthOf(r, nowM), left = sxSum(rows, r => sxGBP(Math.max(0, (mo(r) || {}).left || 0), r.currency)), dueAll = sxSum(rows, r => sxGBP(Math.max(0, (mo(r) || {}).due || 0), r.currency)), who = rows.filter(r => ((mo(r) || {}).left || 0) > 0.005).length;
  if (left > 1) { put(planMonthEnd(now), 'out', left, `Pay for ${sxPl(who, 'person', 'people')}`, { exp: true, kind: 'Pay', page: 'salary' }); next.push({ date: planMonthEnd(now), what: `${sxMonthName(now, true)} pay, ${sxPl(who, 'person', 'people')}`, amount: left, page: 'salary' }); }
  for (const m of months.filter(x => x.future)) put(planMonthEnd(m.key), 'out', dueAll, 'Pay, if it stays as this month', { exp: true, kind: 'Pay', page: 'salary' });
  // Subscriptions: spread evenly from when each was added
  for (const m of months) { const on = subs.filter(s => !s.created_at || String(s.created_at).slice(0, 7) <= m.key); put(m.now ? t : planMonthEnd(m.key), 'out', sxSum(on, s => subToGBPPerYear(s) / 12 || 0), `Subscriptions, ${on.length} (a month’s share)`, { exp: m.future, kind: 'Subscriptions', page: 'subscriptions' }); }
  for (const s of subs) if (s.renewal_date) { const d = dealIso(s.renewal_date), once = (parseFloat(s.amount) || 0) * Math.max(1, parseInt(s.quantity) || 1) * (FX[s.currency] || 1); if (d >= t && once) next.push({ date: d, what: `${s.name}, renews`, amount: once, page: 'subscriptions' }); }
  for (const r of vats) { const n = vatNet(r); if (n && n.kind !== 'nil' && n.kind !== 'net') put(vatDue(r.period_end), n.kind === 'pay' ? 'out' : 'in', n.amount, `VAT, ${vatPeriodLabel(r.period_end)}`, { exp: vatDue(r.period_end) > t, kind: 'VAT', page: 'vat' }); }
  const vat = vatQuarterSums(vats, deals, exps);
  if (vat && vat.net > 0 && !vats.some(r => r.period_end === vat.end)) { put(vat.due, 'out', vat.net, `VAT so far, ${vatPeriodLabel(vat.end)}`, { exp: true, kind: 'VAT', page: 'vat' }); next.push({ date: vat.due, what: 'VAT return, so far', amount: vat.net, page: 'vat' }); }
  next.sort((a, b) => a.date.localeCompare(b.date));
  return { months, next, note, vat, exps, events, hotels, deals };
}
let _money = { data: null, month: null };
async function loadMoneyPage() {
  const box = sxSkeleton('moneyBody');
  if (typeof renderMoneyTabs === 'function') renderMoneyTabs('money');
  try { _money.data = await sxMoneyLoad(); } catch (e) { console.error(e); box.innerHTML = '<div class="card sx-gone"><p>The figures could not be loaded.</p><button class="btn btn-ghost" onclick="loadMoneyPage()">Try again</button></div>'; return; }
  if (sxOn('money')) drawMoneyPage();
}
function drawMoneyPage() {
  const { months, next, note, vat } = _money.data, now = months.find(m => m.now), box = document.getElementById('moneyBody');
  const pick = months.find(m => m.key === _money.month) || now, ahead = months.filter(m => m.now || m.future);
  sxHead('Money in and out', `${sxK(sxSum(ahead, m => m.inExp))} is due in by the end of ${sxMonthName(months[months.length - 1].key, true)} and ${sxK(sxSum(ahead, m => m.outExp))} is due out.`);
  const H = 150, top = Math.max(1, ...months.map(m => m.in + m.inExp), ...months.map(m => m.out + m.outExp)), h = v => (v > 0 ? Math.max(2, Math.round(v / top * H)) : 0);
  const col = m => `<button type="button" class="sx-mcol${m === pick ? ' is-pick' : ''}" onclick="_money.month = '${m.key}'; drawMoneyPage()" aria-pressed="${m === pick}" aria-label="${sxMonthName(m.key, true)}: ${sxP(m.in + m.inExp)} in, ${sxP(m.out + m.outExp)} out">
      <span class="up"><em>${sxK(m.in + m.inExp)}</em><i class="is-exp" style="height:${h(m.inExp)}px"></i><i class="is-in" style="height:${h(m.in)}px"></i></span>
      <span class="down"><i class="is-out" style="height:${h(m.out)}px"></i><i class="is-exp" style="height:${h(m.outExp)}px"></i><em>${sxK(m.out + m.outExp)}</em></span><b>${sxMonthName(m.key)}</b></button>`;
  const items = [...pick.items].sort((a, b) => b.amount - a.amount), io = s => items.filter(i => i.side === s);
  const row = i => `<tr><td class="sx-dim nw">${sxDayS(i.date)}</td><td>${i.deal ? `<button type="button" class="sx-name" onclick="sxOpenDeal(${i.deal})">${esc(i.what)}</button>` : i.page ? `<button type="button" class="sx-name" onclick="navigate('${i.page}')">${esc(i.what)}</button>` : `<b>${esc(i.what)}</b>`}${i.exp ? '<small>Expected</small>' : i.row && !i.row.has_receipt && !i.row.hotel_cost_id ? '<small class="sx-red">No receipt</small>' : ''}</td><td class="r nw">${sxP(i.amount)}</td></tr>`;
  const table = (list, none) => (list.length ? `<div class="sx-scroll sx-tall"><table class="sx-t"><thead><tr><th>Date</th><th>${list[0].side === 'in' ? 'From' : 'What'}</th><th class="r">Amount</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>` : sxEmpty(none));
  const notes = [note.late > 0.5 ? `${sxP(note.late)} is late and has no new date` : '', note.noDue > 0.5 ? `${sxP(note.noDue)} is owed on deals with no due date` : '', note.undatedIn > 0.5 ? `${sxP(note.undatedIn)} was received with no date recorded` : ''].filter(Boolean);
  const name = sxMonthName(pick.key, true);
  box.innerHTML = `<div class="sx-cols sx-cols--wide">
    ${sxBox('Month by month', `<span class="sx-key"><i class="is-in"></i>In<i class="is-out"></i>Out<i class="is-exp"></i>Expected</span>`, `<div class="sx-scroll"><div class="sx-money">${months.map(col).join('')}</div></div><p class="sx-note">Pick a month to see what is in it. All in pounds, with VAT.${notes.length ? ` Not in the chart: ${notes.join(', ')}.` : ''} Yearly costs typed on the Spending page have no dates, so they are not here.</p>`)}
    ${vat ? `<section class="sx-hero sx-vat is-field"><p>VAT to ${vat.net < 0 ? 'claim back' : 'pay'}, ${esc(vatPeriodLabel(vat.end))}</p><strong>${sxP(Math.abs(vat.net))}</strong><p>So far. Due by ${sxDayY(vat.due)}</p><dl><div><dt>Charged to sponsors</dt><dd>${sxP(vat.b1)}</dd></div><div><dt>Claimed back on costs</dt><dd>${sxP(vat.b4)}</dd></div><div><dt>Receipts missing</dt><dd>${vat.missing.length}</dd></div></dl><button class="btn btn-primary" onclick="navigate('vat')">Open VAT returns</button></section>` : ''}
    </div>
    ${note.noDay.length ? sxBox('Paid, but on which day?', sxP(sxSum(note.noDay, x => x.amount)), `<p class="sx-note sx-days-note">These were brought into the tracker without the day they were paid, so they are not in any month above. Put the day in and each one moves to its month.</p><div class="sx-scroll sx-tall"><table class="sx-t sx-days"><thead><tr><th>What</th><th class="r">Amount</th><th class="r">Day paid</th></tr></thead><tbody>${[...note.noDay].sort((a, b) => b.amount - a.amount).map(x => `<tr><td><b>${esc(x.what.replace(/ · paid so far$/, ''))}</b></td><td class="r nw">${x.own}</td><td class="r nw"><input type="date" class="form-control" max="${dealTodayIso()}" aria-label="Day paid: ${esc(x.what)}" onchange="moneySetDay(${x.id}, this)"></td></tr>`).join('')}</tbody></table></div>`) : ''}
    <div class="sx-three">
    ${sxBox(`${pick.future ? 'Expected in' : 'In during'} ${name}`, sxP(pick.in + pick.inExp), table(io('in'), pick.future ? 'Nothing due this month.' : 'Nothing came in.'))}
    ${sxBox(`${pick.future ? 'Expected out in' : 'Out during'} ${name}`, sxP(pick.out + pick.outExp), table(io('out'), 'Nothing went out.'))}
    ${sxBox('Next to go out', '', next.length ? `<ul class="sx-next">${next.slice(0, 10).map(n => { const late = n.date < dealTodayIso(); return `<li><span class="${late ? 'sx-red' : 'sx-dim'}">${sxDayS(n.date)}</span><span>${esc(n.what)}${late ? '<small class="sx-red">Late</small>' : ''}</span><b>${sxP(n.amount)}</b>${n.pay ? `<button class="btn btn-ghost btn-sm" onclick="sxPaid(${n.pay})">Mark paid</button>` : ''}</li>`; }).join('')}</ul>` : sxEmpty('Nothing waiting to be paid.'))}
    </div>`;
}
// Each date saves as it is picked; the row goes once the page is drawn again, when the list is left
async function moneySetDay(costId, el) {
  const v = el.value;
  if (!v || v < '2000-01-01') return;   // (still typing the year)
  if (v > dealTodayIso()) { showToast('That day has not come yet', 'error'); return; }
  if (!await sxSend('PATCH', `/api/hotel-costs/${costId}`, { paid_on: v })) return;
  el.closest('tr').classList.add('is-past'); showToast(`Saved in ${sxMonthName(v.slice(0, 7), true)}`, 'success');
  clearTimeout(_money.t); _money.t = setTimeout(function again() { if (document.activeElement?.closest?.('.sx-days')) { _money.t = setTimeout(again, 1500); return; } if (sxOn('money')) sxReload(); }, 1500);
}
async function sxPaid(id) {
  const e = (_sx.exps || []).find(x => x.id === id), day = await askPaidDay(e ? `${sxCur(e.amount, e.currency)}, ${e.description}` : 'This invoice');
  if (day && await sxSend('PATCH', `/api/expenses/${id}/paid`, { paid_date: day })) { showToast('Marked as paid', 'success'); sxReload(); }
}

// ─── VAT: the quarter in hand, added up from invoices and expenses ───────────
// The return itself is made by the accountant; this is what the tracker holds so far
function vatQuarterSums(rows, deals, exps) {
  const t = dealTodayIso(), ends = (rows || []).map(r => String(r.period_end).slice(0, 10)).sort(), mod = ends.length ? +ends[0].slice(5, 7) % 3 : 1;   // quarters end in Jan, Apr, Jul and Oct unless the stored ones say otherwise
  let y = +t.slice(0, 4), m = +t.slice(5, 7); while (m % 3 !== mod) m++;
  const end = vatMonthEnd(y, m), from = vatAddMonths(end, -3), within = iso => iso > from && iso <= end;
  const inv = deals.filter(d => !d.stage_cancelled && d.invoice_date && within(dealIso(d.invoice_date))), cost = exps.filter(e => e.status !== 'pending' && !e.day_unknown && within(dealIso(e.expense_date)));
  const dv = d => sxGBP(d.tax_vat, d.currency), ev = e => (e.vat_status === 'vat' ? sxGBP(e.vat_amount, e.currency) : 0);
  const b1 = sxSum(inv, dv), b4 = sxSum(cost, ev);
  return { end, due: vatDue(end), b1, b4, net: b1 - b4, b6: sxSum(inv, d => sxGBP(d.amount, d.currency)), b7: sxSum(cost, e => sxGBP(e.amount, e.currency) - ev(e)), inv,
    waiting: deals.filter(d => dealLive(d) && dealNoInvoice(d) && dv(d) > 0), missing: cost.filter(e => !e.has_receipt && !e.hotel_cost_id) };
}
let _vatTop = { at: 0, deals: null, exps: null };
async function vatTopDraw() {
  const box = document.getElementById('vatTop');
  if (!box) return;
  const groups = new Set(_vat.rows.map(r => r.vat_number || r.business_name || ''));
  if (groups.size > 1) return;   // two businesses' figures are never put in one chart
  if (Date.now() - _vatTop.at > 20000) {
    const [deals, exps] = await Promise.all([sxGet(['deals'], '/api/deals', null), sxGet(['expenses'], '/api/expenses', null)]);
    _vatTop = { at: Date.now(), deals, exps };
  }
  const el = document.getElementById('vatTop'), { deals, exps } = _vatTop;
  if (!el) return;
  const q = deals && exps ? vatQuarterSums(_vat.rows, deals, exps) : null;
  const bars = [..._vat.rows].sort((a, b) => a.period_end.localeCompare(b.period_end)).filter(r => !q || r.period_end < q.end).slice(-3).map(r => { const n = vatNet(r); return { end: r.period_end, v: n ? n.amount : null, back: n && n.kind === 'refund', sub: r.submitted_at ? `Sent ${sxDayY(r.submitted_at.slice(0, 10))}` : `Due ${sxDayY(vatDue(r.period_end))}`, file: r.file_name ? r.id : null }; });
  if (q && !_vat.rows.some(r => r.period_end === q.end)) bars.push({ end: q.end, v: Math.abs(q.net), back: q.net < 0, sub: `Due ${sxDayY(q.due)}`, now: true });
  if (!bars.length) return;
  const top = Math.max(1, ...bars.map(b => b.v || 0)), pence = v => '£' + fmt(v);
  const line = (n, what, v, bold) => `<tr><td class="sx-dim">${n}</td><td>${bold ? `<b>${what}</b>` : what}</td><td class="r">${bold ? `<b>${pence(v)}</b>` : pence(v)}</td></tr>`;
  const from = q ? [...q.inv].filter(d => sxGBP(d.tax_vat, d.currency) > 0).sort((a, b) => sxGBP(b.tax_vat, b.currency) - sxGBP(a.tax_vat, a.currency)) : [];
  el.innerHTML = sxBox('How the quarters compare', q ? `${q.net < 0 ? 'A refund of ' : ''}${sxP(Math.abs(q.net))}${q.net < 0 ? '' : ' to pay'} so far` : '', `<div class="sx-vbars" style="--n:${bars.length}">${bars.map(b => `<div class="sx-vbar${b.now ? ' is-now' : ''}"><div><strong>${b.v == null ? 'No figures' : sxP(b.v)}${b.back ? ' <small>back</small>' : ''}</strong><i class="${b.back ? 'is-back' : ''}" style="height:${b.v ? Math.max(4, Math.round(b.v / top * 150)) : 0}px"></i></div><b>${esc(vatPeriodLabel(b.end))}</b><small>${esc(b.sub)}</small>${b.now ? '<small>Still adding up</small>' : b.file ? `<a class="sx-a" href="/api/vat-returns/${b.file}/file" target="_blank" rel="noopener">Open receipt</a>` : '<small class="sx-red">No receipt stored</small>'}</div>`).join('')}</div>`)
    + (q ? `<div class="sx-cols sx-half">${sxBox('This quarter, box by box', '<button type="button" class="db-card-link" onclick="vatCopyFigures()">Copy the figures</button>', `<table class="sx-t"><thead><tr><th>Box</th><th>What</th><th class="r">So far</th></tr></thead><tbody>${line(1, 'VAT on sales', q.b1)}${line(4, 'VAT claimed back', q.b4)}${line(5, q.net < 0 ? 'Refund from HMRC' : 'To pay HMRC', Math.abs(q.net), true)}${line(6, 'Sales before VAT', q.b6)}${line(7, 'Costs before VAT', q.b7)}</tbody></table>
        <p class="sx-note">Added up from the invoices and expenses in the tracker. Your accountant’s return is the real one.</p>${q.missing.length ? `<div class="sx-warn"><span>${sxNum(q.missing.length)} receipt${q.missing.length === 1 ? ' is' : 's are'} missing. Add ${q.missing.length === 1 ? 'it' : 'them'} before you file, in case there is VAT on ${q.missing.length === 1 ? 'it' : 'them'}.</span><button class="btn btn-ghost btn-sm" onclick="navigate('expenses')">See expenses</button></div>` : ''}`)}
      ${sxBox(`Where the ${sxP(q.b1)} comes from`, 'By sponsor', from.length || q.waiting.length ? `<div class="sx-scroll sx-tall"><table class="sx-t"><thead><tr><th>Sponsor</th><th>Invoice</th><th class="r">VAT</th></tr></thead><tbody>${from.map(d => `<tr><td><button type="button" class="sx-name" onclick="sxOpenDeal(${d.id})">${esc(dealWho(d))}</button></td><td class="sx-dim">${esc(d.invoice_number || 'No number')}</td><td class="r">${pence(sxGBP(d.tax_vat, d.currency))}</td></tr>`).join('')}${q.waiting.map(d => `<tr><td><button type="button" class="sx-name" onclick="sxOpenDeal(${d.id})">${esc(dealWho(d))}</button><small>Not counted until invoiced</small></td><td class="sx-red">Not made yet</td><td class="r sx-dim">${pence(sxGBP(d.tax_vat, d.currency))}</td></tr>`).join('')}</tbody></table></div>` : sxEmpty('No invoices with VAT this quarter yet.'))}</div>` : '');
  _vatTop.text = q ? `VAT ${vatPeriodLabel(q.end)}, so far\nBox 1, VAT on sales: ${pence(q.b1)}\nBox 4, VAT claimed back: ${pence(q.b4)}\nBox 5, ${q.net < 0 ? 'refund' : 'to pay'}: ${pence(Math.abs(q.net))}\nBox 6, sales before VAT: ${pence(q.b6)}\nBox 7, costs before VAT: ${pence(q.b7)}` : '';
}
function vatCopyFigures() { navigator.clipboard?.writeText(_vatTop.text).then(() => showToast('Figures copied', 'success'), () => showToast('Could not copy', 'error')); }

// ─── COMPANIES: a year of filings ────────────────────────────────────────────
const CO_SHORT = { 'Confirmation statement': 'Statement', 'Pay corporation tax': 'Pay tax', 'File tax return': 'Tax return', 'VAT return': 'VAT' };
function coYearHtml(list, deadlines) {
  if (!deadlines.length) return '';
  const first = dealTodayIso().slice(0, 7), keys = Array.from({ length: 12 }, (_, i) => sxAddMonth(first, i));
  const item = d => `<span class="sx-file is-${coState(d.days)}" title="${esc(d.what)}, ${coWhen(d.days).toLowerCase()}"><b>${esc(CO_SHORT[d.what] || d.what)}</b><small>${sxDayS(d.due)}${d.days < 0 ? ', late' : ''}</small></span>`;
  const later = deadlines.filter(d => d.due.slice(0, 7) > keys[11]).length;
  return `${sxBox('What is due over the next year', deadlines[0].days < 0 ? '<span class="sx-red">Something is overdue</span>' : `Next ${sxDayY(deadlines[0].due)}`, `<div class="sx-scroll"><div class="sx-year"><span></span>${keys.map(k => `<span class="sx-year-m">${sxMonthName(k)}${k.endsWith('-01') ? ` ${k.slice(0, 4)}` : ''}</span>`).join('')}${list.map(c => { const mine = deadlines.filter(d => d.company === c); return `<b class="sx-year-co">${esc(c.name)}</b>${keys.map((k, i) => `<div>${mine.filter(d => d.due.slice(0, 7) === k || (!i && d.due.slice(0, 7) < k)).map(item).join('')}</div>`).join('')}`; }).join('')}</div></div>${later ? `<p class="sx-note">${sxNum(later)} more ${later === 1 ? 'is' : 'are'} due after that, shown on the companies below.</p>` : ''}`)}`;
}

// ─── WHAT NEEDS YOU ──────────────────────────────────────────────────────────
let _needs = { all: {} };
async function loadNeedsYou() {
  const box = sxSkeleton('needsBody'), admin = currentUser.role === 'admin', t = dealTodayIso(), week = sxAddDays(t, 6);
  const mo = iso => sxGet(['calendar'], `/api/calendar?year=${+iso.slice(0, 4)}&month=${+iso.slice(5, 7)}`);
  const [deals, exps, hotels, events, jobs, asks, changes, cos, ending, off1, off2, hols, money] = await Promise.all([
    sxGet(['deals'], '/api/deals'), sxGet(['expenses'], '/api/expenses'), sxGet(['hotels'], '/api/hotel-expenses', null), sxGet([], '/api/portfolio-events'), sxGet(['portfolio'], '/api/event-jobs'),
    admin ? sxGet([], '/api/day-off-requests') : [], admin ? sxGet([], '/api/day-off-changes') : [], admin ? sxGet([], '/api/companies') : [], admin ? sxGet([], '/api/contracts/expiring?days=30') : [],
    mo(t), week.slice(0, 7) !== t.slice(0, 7) ? mo(week) : [], canOpen('calendar') ? calLoadHolidays(+t.slice(0, 4)) : [], admin ? sxMoneyLoad().catch(() => null) : null]);
  _sx.deals = deals; _sx.exps = exps; if (deals.length) dealsData = deals; if (canOpen('portfolio')) portfolioData = events;
  if (!sxOn('needsyou')) return;
  const { late, noInv } = dealSort(deals), now = payNow();
  const btn = (label, js, main) => `<button class="btn ${main ? 'btn-primary' : 'btn-ghost'} btn-sm" onclick="${js}">${label}</button>`;
  const sales = [], pay = [], people = [], todo = [];
  for (const x of late) sales.push({ t: `${dealWho(x.d)} owes ${sxCur(x.lateAmt, x.d.currency)}`, s: `Due ${sxDayY(x.due)}, ${sxLate(x.days)}. ${x.d.reminded_on ? `Last reminded ${sxDayY(dealIso(x.d.reminded_on))}` : `For ${dealEventsText(x.d)}`}`, red: true, a: sxCur(x.lateAmt, x.d.currency), b: btn('Send reminder', `dealRemind(${x.d.id})`, true), open: `sxOpenDeal(${x.d.id})` });
  for (const x of noInv) sales.push({ t: `${dealWho(x.d)} has no invoice yet`, s: `${dealEventsText(x.d)}. Added ${sxDayY(dealIso(x.d.created_at))}`, a: sxCur(x.m.amount, x.d.currency), b: btn('Make invoice', `sxOpenDeal(${x.d.id})`), open: `sxOpenDeal(${x.d.id})` });
  if (admin && _pay.data[now.year]) {
    const un = getUnpaidThisMonth(_pay.data[now.year], now.year, now.month), old = payAttention(payAttentionYears()), run = un.map(r => ({ r, m: payMonthOf(r, now.month) }));
    if (un.length && payWeekStarted()) pay.push({ t: `Pay ${sxPl(un.length, 'person', 'people')} for ${MONTHS[now.month]}`, s: 'Due at the end of the month', a: sxP(sxSum(run, x => sxGBP(x.m?.left, x.r.currency))), b: btn('Open pay run', "navigate('salary')") });
    if (old.length) pay.push({ t: `${sxPl(old.length, 'payment')} from earlier months to look at`, s: 'Missed, set aside or paid short', b: btn('Open pay run', "navigate('salary')") });
  }
  for (const e of exps.filter(e => e.status === 'pending' && (!e.due_date || dealIso(e.due_date) <= sxAddDays(t, 14))).sort((a, b) => dealIso(a.due_date).localeCompare(dealIso(b.due_date)))) { const d = dealIso(e.due_date), n = d ? sxDays(d) : 0; pay.push({ t: e.description, s: d ? (n < 0 ? `Was due ${sxDayY(d)}, ${sxLate(-n)}` : `Due ${sxDayY(d)}, ${sxIn(n)}`) : 'No due date', red: n < 0, a: sxCur(e.amount, e.currency), b: btn('Mark paid', `sxPaid(${e.id})`) }); }
  for (const h of hotels || []) { const ev = events.find(e => evHotels(e, [h]).length), iso = ev && evIso(ev); if (!iso || iso < t || sxDays(iso) > 45) continue; const c = evCosts([h]), listed = sxSum(c.lines.flatMap(l => l.items.filter(i => !i.paid)), i => sxGBP(i.amount, i.currency)), rest = c.due - listed; if (rest > 1) pay.push({ t: `${h.event_name}: the rest of the hotel`, s: `The event is ${sxIn(sxDays(iso))}`, a: sxP(rest), b: btn('Open event', `openEventPage(${ev.id})`) }); }
  const noRec = exps.filter(e => e.status !== 'pending' && !e.has_receipt && !e.hotel_cost_id && dealIso(e.expense_date) >= sxAddDays(t, -62));
  if (noRec.length) pay.push({ t: `${sxNum(noRec.length)} receipt${noRec.length === 1 ? ' is' : 's are'} missing`, s: `${noRec.slice(0, 2).map(e => e.description).join(' and ')}${noRec.length > 2 ? ` and ${noRec.length - 2} more` : ''}, from the last two months`, a: sxP(sxSum(noRec, e => sxGBP(e.amount, e.currency))), b: btn('Add receipts', "navigate('expenses')") });
  for (const r of asks) people.push({ t: `${r.employee_name} asks for ${sxDayY(dealIso(r.request_date))} off`, s: `${parseFloat(r.is_day_off) === 1 ? 'Full day' : 'Half day'}${r.reason ? `. ${r.reason}` : ''}`, b: btn('Decline', `needsLeave(${r.id}, false)`) + btn('Approve', `needsLeave(${r.id}, true)`) });
  const span = (a, b) => (a === b ? sxDayY(a) : `${sxDay(a)} to ${sxDayY(b)}`);
  for (const c of changes) people.push({ t: `${c.employee_name} wants to ${c.kind === 'cancel' ? 'cancel' : 'move'} ${sxPl(c.old_days, 'day')} off`, s: c.kind === 'cancel' ? span(c.old_start, c.old_end) : `From ${span(c.old_start, c.old_end)} to ${span(c.new_start, c.new_end)}`, b: btn('Decline', `answerLeaveChange(${c.id}, false).then(loadNeedsYou)`) + btn('Approve', `answerLeaveChange(${c.id}, true).then(loadNeedsYou)`) });
  for (const e of ending) people.push({ t: `${e.name}’s contract ${e.contract_end_date < t ? 'has ended' : `ends ${sxIn(sxDays(e.contract_end_date))}`}`, s: sxDayY(e.contract_end_date), red: e.contract_end_date < t, b: btn('Open', `openEmployeeProfile(${e.id})`) });
  if (admin) for (const e of (employees || []).filter(probationOpen)) { const n = probationDaysLeft(e); if (n <= 14) people.push({ t: `Probation review for ${e.name}`, s: probationLabel(n), red: n < 0, b: btn('Open', `openEmployeeProfile(${e.id})`) }); }
  for (const j of jobs.filter(j => !j.done_on && j.due_date && j.due_date <= sxAddDays(t, 7))) { const n = sxDays(j.due_date); todo.push({ t: j.title, s: `${j.event_name}. ${n < 0 ? sxLate(-n) : `By ${sxDayY(j.due_date)}`}${j.employee_name ? `, ${j.employee_name}` : ''}`, red: n < 0, b: (sxCanEdit() ? btn('Done', `eventJobDone(${j.id}, true)`) : '') + btn('Open event', `openEventPage(${j.event_id})`) }); }
  if (Array.isArray(cos)) for (const d of coDeadlines(cos).filter(d => d.days <= CO_SOON_DAYS)) todo.push({ t: `${d.what} for ${d.company.name}`, s: `${sxDayY(d.due)}, ${coWhen(d.days).toLowerCase()}`, red: d.days < 0, b: btn('Open', "navigate('companies')") });
  _needs.groups = [['sales', 'Sponsors', sales, 'chase', 'Deals to act on'], ['pay', 'To pay', pay, admin ? 'money' : 'expenses', admin ? 'Money' : 'Expenses'], ['people', 'People', people, 'calendar', 'Calendar'], ['todo', 'Jobs and filings', todo, 'season', 'Season']];
  const n = sales.length + pay.length + people.length + todo.length;
  sxHead(sxDate(t).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), n ? `${sxNum(n)} thing${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} you. Everything else is on track.` : 'Nothing needs you. Everything is on track.');

  // The next event
  const next = canOpen('event') ? events.filter(e => evIso(e) >= t).sort(evInOrder) : [], e = next[0];
  const c = e && hotels ? evCosts(evHotels(e, hotels)) : null, openJobs = e ? jobs.filter(j => j.event_id === e.id && !j.done_on).length : 0;
  const nextCard = e ? `<button type="button" class="sx-hero sx-nextev is-field" onclick="openEventPage(${e.id})"><span class="sx-pair"><small>Next event</small><small>${sxDate(evIso(e)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long' })}</small></span><strong>${esc(e.name)}</strong><small>${sxIn(sxDays(evIso(e))).replace(/^./, x => x.toUpperCase())}</small>
      <span class="sx-pair"><span>${sxP(evSold(e))} sold</span><small>${evTarget(e) ? `of ${sxP(evTarget(e))}` : 'No target set'}</small></span>${evTarget(e) ? sxBar(evSold(e) / evTarget(e) * 100) : ''}
      <span class="sx-pair"><span>${c && c.agreed ? `${sxP(evSold(e) - c.agreed)} left after costs` : ''}</span><small>${openJobs ? `${sxPl(openJobs, 'job')} open` : ''}</small></span></button>` : '';
  // Who is away over the next seven days, a line each
  const away = {}; for (const r of [...off1, ...off2].filter(r => r.record_date >= t && r.record_date <= week)) (away[r.employee_id] = away[r.employee_id] || { name: r.employee_name, days: [] }).days.push(r);
  const dayName = iso => (iso === t ? 'Today' : sxDate(iso).toLocaleDateString('en-GB', { weekday: 'long' }));
  const awayRows = [...Object.entries(away).map(([id, a]) => ({ who: empLink(id, a.name), on: a.days[0].record_date, when: a.days.length > 1 && sxDays(a.days[a.days.length - 1].record_date) - sxDays(a.days[0].record_date) === a.days.length - 1 ? `${dayName(a.days[0].record_date)} to ${dayName(a.days[a.days.length - 1].record_date)}` : a.days.map(d => dayName(d.record_date) + (parseFloat(d.is_day_off) === 0.5 ? ' (half day)' : '')).join(', ') })),
    ...(hols || []).filter(h => h.date >= t && h.date <= week).map(h => ({ who: esc(h.name), on: h.date, when: `${dayName(h.date)}, bank holiday` }))].sort((a, b) => a.on.localeCompare(b.on));
  const awayBox = canOpen('calendar') ? sxBox('Away in the next week', sxLink('Calendar', "navigate('calendar')"), awayRows.length ? `<ul class="sx-lines">${awayRows.map(a => `<li><b>${a.who}</b><span>${a.when}</span></li>`).join('')}</ul>` : sxEmpty('Everyone is in.')) : '';
  // Money in and out, this month and the next three
  let moneyBox = '';
  if (money) { const ms = money.months.filter(m => m.now || m.future), top = Math.max(1, ...ms.flatMap(m => [m.in + m.inExp, m.out + m.outExp])), bar = (v, w, cls) => `<span class="sx-io ${cls}"><i style="width:${(v / top * 68).toFixed(1)}%"></i>${sxK(v)} ${w}</span>`;
    moneyBox = sxBox('Money in and out', sxLink('Money', "navigate('money')"), `<div class="sx-ios">${ms.map(m => `<div><b>${sxMonthName(m.key, true)}</b><span>${bar(m.in + m.inExp, 'in', 'is-in')}${bar(m.out + m.outExp, 'out', 'is-out')}</span></div>`).join('')}</div><p class="sx-note">Includes what is expected.</p>`); }
  const later = next.slice(1, 6), evBox = later.length ? sxBox('Next events', sxLink('Season', "navigate('season')"), `<ul class="sx-evs">${later.map(x => `<li><span class="sx-dim">${sxDayS(evIso(x))}</span>${eventLink(x.id, x.name)}${soldBarHtml(x)}</li>`).join('')}</ul>`) : '';
  _needs.html = { nextCard, awayBox, bottom: moneyBox || evBox ? `<div class="sx-cols sx-half${moneyBox && evBox ? '' : ' is-one'}">${moneyBox}${evBox}</div>` : '' };
  drawNeeds();
}
const NEEDS_SHOW = 5;
function drawNeeds() {
  const box = document.getElementById('needsBody'), { nextCard, awayBox, bottom } = _needs.html;
  const row = i => `<li class="sx-need"><div>${i.open ? `<button type="button" class="sx-name" onclick="${i.open}">${esc(i.t)}</button>` : `<b>${esc(i.t)}</b>`}<small class="${i.red ? 'sx-red' : ''}">${esc(i.s)}</small></div>${i.a ? `<strong class="${i.red ? 'sx-red' : ''}">${i.a}</strong>` : ''}<span class="sx-acts">${i.b}</span></li>`;
  const cards = _needs.groups.filter(g => g[2].length).map(([k, title, items, page, label]) => { const all = _needs.all[k], show = all ? items : items.slice(0, NEEDS_SHOW);
    return sxBox(`${title} <em>${items.length}</em>`, canOpen(page) ? sxLink(label, `navigate('${page}')`) : '', `<ul class="sx-needs">${show.map(row).join('')}</ul>${items.length > NEEDS_SHOW ? `<div class="sx-foot"><button class="btn btn-ghost btn-sm" onclick="_needs.all.${k} = ${!all}; drawNeeds()">${all ? 'Show fewer' : `Show ${items.length - NEEDS_SHOW} more`}</button></div>` : ''}`, items.some(i => i.red) && k === 'sales' ? 'is-late' : ''); }).join('');
  box.innerHTML = `<div class="sx-cols sx-cols--wide"><div class="sx-stack">${cards || sxBox('All clear', '', sxEmpty('No late payments, nothing to pay, and no requests waiting.'))}</div><div class="sx-stack">${nextCard}${awayBox}</div></div>${bottom}`;
}
async function needsLeave(id, yes) { await (yes ? approveLeave(id) : declineLeave(id)); loadNeedsYou(); }

// ─── DEALS TO ACT ON ─────────────────────────────────────────────────────────
let _chase = { q: '', year: '', who: '', ev: '', all: {} };
async function loadChase() {
  const box = sxSkeleton('chaseBody'), deals = await sxGet(['deals'], '/api/deals', null);
  if (!deals) { box.innerHTML = '<div class="card sx-gone"><p>The deals could not be loaded.</p><button class="btn btn-ghost" onclick="loadChase()">Try again</button></div>'; return; }
  dealsData = _sx.deals = deals;
  if (sxOn('chase')) drawChase();
}
function drawChase() {
  const box = document.getElementById('chaseBody'), all = _sx.deals.filter(dealLive), uniq = l => [...new Set(l.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const need = _chase.q.trim().toLowerCase();
  const list = all.filter(d => (!_chase.year || dealYearOf(d) === _chase.year) && (!_chase.who || dealSellerName(d) === _chase.who) && (!_chase.ev || dealEvents(d).includes(_chase.ev)) && (!need || [dealWho(d), d.invoice_number, dealSellerName(d), ...dealEvents(d)].join(' ').toLowerCase().includes(need)));
  const t = dealTodayIso(), ms = list.map(d => ({ d, m: acctDealMoney(d, t) })), inc = x => sxGBP(x.m.amount + x.m.vat, x.d.currency), out = x => sxGBP(x.m.out, x.d.currency);
  const inv = ms.filter(x => !dealNoInvoice(x.d) || x.m.paid > 0 || x.m.settled), part = ms.filter(x => x.m.paid > 0 && x.m.out > 0.5), paid = ms.filter(x => x.m.out <= 0.5 && inc(x) > 0), { late, noInv, coming } = dealSort(list), lateSum = sxSum(late, x => sxGBP(x.lateAmt, x.d.currency));
  sxHead('Deals to act on', `${sxP(sxSum(ms, inc))} signed${_chase.year ? ` for ${_chase.year}` : ''}, with VAT. ${sxP(sxSum(ms, x => sxGBP(x.m.settled ? x.m.amount + x.m.vat : x.m.paid, x.d.currency)))} is in the bank${lateSum > 0.5 ? ` and ${sxP(lateSum)} is late` : ''}.`);
  const tiles = `<div class="sx-tiles">${sxTile(`Signed, ${ms.length}`, sxP(sxSum(ms, inc)), 'With VAT')}${sxTile(`Invoiced, ${inv.length}`, sxP(sxSum(inv, inc)), noInv.length ? `${sxNum(noInv.length)} to send` : 'All sent')}${sxTile(`Part paid, ${part.length}`, sxP(sxSum(part, inc)), `${sxP(sxSum(part, out))} to come`)}${sxTile(`Paid, ${paid.length}`, sxP(sxSum(paid, inc)), 'In full')}${sxTile(`Late, ${late.length}`, sxP(lateSum), late.length ? `Oldest ${sxPl(late[0].days, 'day')}` : 'Nothing late', { main: true })}</div>`;
  const sel = (k, label, opts) => `<select class="deal-select" aria-label="${label}" onchange="_chase.${k} = this.value; drawChase()"><option value="">${label}</option>${opts.map(o => `<option${o === _chase[k] ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  const bar = `<section class="dl-bar sx-filter" aria-label="Find deals"><div class="dl-row"><label class="dl-search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg><input type="search" id="chaseQ" class="deal-search-input" placeholder="Find a sponsor, event, seller or invoice number" aria-label="Find deals" value="${esc(_chase.q)}" oninput="_chase.q = this.value; drawChase()"></label>${sel('year', 'Every year', uniq(all.map(dealYearOf)).reverse())}${sel('ev', 'Every event', uniq(all.flatMap(dealEvents)))}${sel('who', 'Everyone', uniq(all.map(dealSellerName)))}<span class="dl-grow"></span><button class="btn btn-ghost" onclick="navigate('deals')">Full table</button><button class="btn btn-primary" onclick="sxOpenDeal()">New deal</button></div></section>`;
  const row = (x, kind) => { const { d, m } = x, tot = m.amount + m.vat, pack = (d.events || []).map(e => e.package_label).filter(Boolean)[0];
    const say = kind === 'late' ? `<small class="sx-red">${sxLate(x.days)}${d.reminded_on ? `, reminded ${sxDayS(dealIso(d.reminded_on))}` : ''}</small>` : kind === 'inv' ? `<small>Added ${sxDayY(dealIso(d.created_at))}</small>` : `<small>${m.due ? `${m.paid > 0 ? 'Rest due' : 'Due'} ${sxDayY(m.due)}` : 'No due date set'}</small>`;
    const b = kind === 'late' ? `<button class="btn btn-primary btn-sm" onclick="dealRemind(${d.id})">Send reminder</button>` : `<button class="btn btn-ghost btn-sm" onclick="sxOpenDeal(${d.id})">${kind === 'inv' ? 'Make invoice' : 'Open'}</button>`;
    return `<tr><td><button type="button" class="sx-name" onclick="sxOpenDeal(${d.id})">${esc(dealWho(d))}</button>${say}</td><td class="sx-wide">${esc(dealEventsText(d))}</td><td class="sx-wide sx-dim">${esc(pack || 'Not set')}</td><td class="sx-wide">${esc(dealSellerName(d) || '')}</td><td class="r"><b>${sxCur(tot, d.currency)}</b></td><td class="sx-wide sx-paid"><small>${m.paid > 0 ? `${sxCur(m.paid, d.currency)} in` : 'Nothing yet'}</small>${sxBar(tot ? m.paid / tot * 100 : 0)}</td><td class="r sx-btn">${b}</td></tr>`; };
  const sect = (k, title, items, sum, none) => { const max = 8, show = _chase.all[k] ? items : items.slice(0, max);
    return sxBox(`${title} <em>${items.length}</em>`, items.length ? sxP(sum) : '', items.length ? `<div class="sx-scroll"><table class="sx-t sx-fixed"><thead><tr><th>Sponsor</th><th class="sx-wide">Event</th><th class="sx-wide">Package</th><th class="sx-wide">Sold by</th><th class="r">Value</th><th class="sx-wide">Paid</th><th></th></tr></thead><tbody>${show.map(x => row(x, k)).join('')}</tbody></table></div>${items.length > max ? `<div class="sx-foot"><button class="btn btn-ghost btn-sm" onclick="_chase.all.${k} = ${!_chase.all[k]}; drawChase()">${_chase.all[k] ? 'Show fewer' : `Show ${items.length - max} more`}</button></div>` : ''}` : sxEmpty(none), k === 'late' && items.length ? 'is-late' : ''); };
  const pos = document.activeElement?.id === 'chaseQ' ? document.activeElement.selectionStart : null;
  box.innerHTML = tiles + bar + sect('late', 'Late', late, lateSum, 'Nothing is late.') + sect('inv', 'Waiting for an invoice', noInv, sxSum(noInv, out), 'Every deal has its invoice.') + sect('coming', 'Coming in', coming, sxSum(coming, out), 'Nothing else is due.');
  if (pos != null) { const i = document.getElementById('chaseQ'); i.focus(); try { i.setSelectionRange(pos, pos); } catch {} }
}

// ─── SPONSORS AS A TABLE, with the chosen one's details beside it ────────────
const ACCT_VIEW_KEY = 'lpgp-sponsors-view';
let _acctView = null, _acctPick = null;
const acctAsTable = () => { if (!_acctView) { try { _acctView = localStorage.getItem(ACCT_VIEW_KEY); } catch {} _acctView = _acctView || 'table'; } return _acctView === 'table'; };
const acctViewHtml = () => `<span class="deal-q-filters sx-view" role="group" aria-label="Show sponsors as">${[['table', 'Table'], ['cards', 'Cards']].map(([k, l]) => `<button type="button" class="deal-q-btn${(acctAsTable() ? 'table' : 'cards') === k ? ' active' : ''}" onclick="acctSetView('${k}')">${l}</button>`).join('')}</span>`;
function acctSetView(v) { _acctView = v; try { localStorage.setItem(ACCT_VIEW_KEY, v); } catch {} acctDraw(); }
function acctTableHtml(rows) {
  const ys = _acct.span.slice(-3), shown = rows.slice(0, Math.max(_acct.shown, 30)), pick = shown.find(a => a.key === _acctPick) || shown[0], lead = a => a.latest?.cur || 'GBP';
  const tone = a => (a.status === 'due' ? '<span class="sx-red">Not back yet</span>' : a.status === 'current' ? (a.since === _acct.year ? 'New this year' : 'Signed') : a.latest ? `Last in ${a.latest.year}` : 'No amount yet');
  const sum = v => dealCurrencySymbol(v[0]) + (v[1] >= 1000 ? +(v[1] / 1000).toFixed(v[1] >= 100000 ? 0 : 1) + 'k' : Math.round(v[1]));
  const row = a => `<tr class="${a === pick ? 'is-pick' : ''}" onclick="acctPick(${sxJs(a.key)})"><td><button type="button" class="sx-name" aria-pressed="${a === pick}">${esc(a.name)}</button></td>${ys.map(y => { const v = a.years.get(y)?.get(lead(a)); return `<td class="r${y === _acct.year ? '' : ' sx-wide'}">${v ? (y === _acct.year ? `<b>${sum([lead(a), v])}</b>` : sum([lead(a), v])) : '<span class="sx-dim">None</span>'}</td>`; }).join('')}<td class="r">${a.owed.size || a.sheetOwed ? `<span class="${a.overdue ? 'sx-red' : ''}">${a.owed.size ? [...a.owed].map(sum).join(', ') : sum(['GBP', a.sheetOwed.amount])}</span>` : '<span class="sx-dim">Nothing</span>'}</td><td class="sx-wide">${esc(a.seller || '')}</td><td class="r sx-wide sx-dim">${tone(a)}</td></tr>`;
  return `<div class="sx-cols sx-cols--wide sx-sponsors">${sxBox('Sponsors', sxPl(rows.length, 'sponsor'), `<div class="sx-scroll"><table class="sx-t"><thead><tr><th>Sponsor</th>${ys.map(y => `<th class="r${y === _acct.year ? '' : ' sx-wide'}">${y}</th>`).join('')}<th class="r">Unpaid</th><th class="sx-wide">Last sold by</th><th class="r sx-wide">Status</th></tr></thead><tbody>${shown.map(row).join('')}</tbody></table></div>${rows.length > shown.length ? `<div class="sx-foot"><button class="btn btn-ghost btn-sm" onclick="_acct.shown = Math.max(_acct.shown, 30); acctMore()">Show ${Math.min(ACCT_PAGE, rows.length - shown.length)} more</button></div>` : ''}`)}
    <div id="acctSide" class="sx-aside">${acctSideHtml(pick)}</div></div>`;
}
function acctSideHtml(a) {
  const cur = a.latest?.cur || 'GBP', ys = [...a.years.keys()].filter(y => a.years.get(y).get(cur) > 0).sort().slice(-5), max = Math.max(1, ...ys.map(y => a.years.get(y).get(cur)));
  const bought = a.deals.slice(0, 6).map(d => `<li><span>${esc(dealEventsText(d))}${d._acctYear ? `, ${d._acctYear}` : ''}</span><b>${acctMoney(d.amount, d.currency || 'GBP')}</b></li>`).join(''), c = a.contact;
  return sxBox(esc(a.name), '', `<p class="sx-lead">${a.total ? `${acctMoney(a.total, cur)}${a.since ? ` since ${a.since}` : ''}` : 'No amount recorded yet'}</p>
    ${ys.length ? `<div class="sx-ybars">${ys.map(y => `<div><small>${sxK(a.years.get(y).get(cur)).replace('£', dealCurrencySymbol(cur))}</small><i class="${y === _acct.year ? 'is-now' : ''}" style="height:${Math.max(4, Math.round(a.years.get(y).get(cur) / max * 90))}px"></i><span>${y}</span></div>`).join('')}</div>` : ''}
    <h4>What they bought</h4>${bought ? `<ul class="sx-lines">${bought}</ul>` : sxEmpty('No deals in the tracker, only on the finance sheets.')}
    <h4>Contact</h4>${c ? `<p class="sx-contact"><b>${esc(c.name || c.email)}</b>${c.title ? `<br>${esc(c.title)}` : ''}${c.name && c.email ? `<br>${esc(c.email)}` : ''}${c.phone ? `<br>${esc(c.phone)}` : ''}</p>` : sxEmpty('No contact on file.')}
    <div class="sx-acts sx-foot">${c && c.email ? `<button class="btn btn-ghost btn-sm" onclick="coCopy(${sxJs(c.email)}, 'Email')">Copy email</button>` : ''}<button class="btn btn-primary btn-sm" onclick="acctOpen(${sxJs(a.key)})">See everything</button></div>`);
}
function acctPick(key) {
  _acctPick = key;
  if (window.matchMedia('(max-width: 1100px)').matches) { acctOpen(key); return; }   // no room beside the table: the full details open
  acctDraw();
}

// ─── ONE PERSON: the top of their page ───────────────────────────────────────
async function personTopDraw(emp, { owed, stats, year, paidYear }) {
  const box = document.getElementById('epTop'), admin = currentUser.role === 'admin', id = emp.id;
  if (!box) return;
  const [deals, ob, docs] = await Promise.all([sxGet(['deals'], '/api/deals', null), admin ? sxGet([], `/api/employees/${id}/onboarding`, null) : null, admin ? sxGet([], `/api/employees/${id}/documents`) : []]);
  if (_profileEmpId !== id || !document.getElementById('epTop')) return;
  const cur = emp.currency || 'GBP', sold = (deals || []).filter(d => d.sales_employee_id === id && dealLive(d)), sy = sold.length ? sold.map(d => +dealYearOf(d) || 0).reduce((a, b) => Math.max(a, b)) : 0, mine = sold.filter(d => +dealYearOf(d) === sy);
  const tiles = [admin && emp.annual_salary > 0 ? sxTile('Salary', fmtMoney(emp.annual_salary, cur), 'A year. Only admins see this', { main: true }) : '',
    admin ? sxTile(`Paid in ${year}`, fmtMoney(paidYear, cur), 'Taken home so far') : '',
    stats ? sxTile('Days off left', `${stats.remaining_allowance} of ${stats.allowance_days}`, stats.excess_days > 0 ? `${stats.excess_days} over the allowance` : 'Until 31 December') : '',
    mine.length ? sxTile(`Sold for ${sy || 'this year'}`, sxP(sxSum(mine, d => sxGBP(d.amount, d.currency))), `${sxPl(mine.length, 'deal')}, before VAT`) : ''].filter(Boolean);
  // Pay, month by month: a month opens what was paid for it
  let payBox = '';
  const months = owed && Array.isArray(owed.months) ? owed.months : [];
  if (admin && months.some(m => m.logged > 0 || m.due > 0)) {
    const top = Math.max(1, ...months.map(m => Math.max(m.logged || 0, m.due || 0))), nowM = new Date().getMonth() + 1, k = v => { const s = dealCurrencySymbol(cur); return s + (v >= 1000 ? (v / 1000).toFixed(v >= 100000 ? 0 : 2) + 'k' : Math.round(v)); };
    payBox = sxBox(`Pay in ${year}`, 'Paid for each month', `<div class="sx-pay">${months.map(m => { const v = m.logged || 0; return `<button type="button" class="${m.month === nowM ? 'is-now' : ''}" onclick="personMonth(${id}, ${year}, ${m.month})" aria-label="${MONTHS[m.month]}: ${v ? fmtMoney(v, cur) : 'nothing paid'}"><small>${v ? k(v) : ''}</small><i class="${v ? '' : 'is-none'}" style="height:${v ? Math.max(4, Math.round(v / top * 120)) : m.due > 0 ? Math.round(m.due / top * 120) : 2}px"></i><span>${MONTHS[m.month].slice(0, 3)}</span></button>`; }).join('')}</div><p class="sx-note">Pick a month to see its payment and payslip. An outlined month has not been paid.</p>`);
  }
  let paper = '';
  if (ob) {
    const doc = re => (Array.isArray(docs) ? docs : []).find(d => re.test(`${d.doc_type || ''} ${d.title || ''} ${d.file_name || ''}`)), day = x => (x ? sxDayY(String(x).slice(0, 10)) : '');
    const go = sel => `personShow('${sel}')`, S = ob.steps || {}, list = [
      ['Contract', S.contract, S.contract ? 'Signed' : 'Not signed yet', '#epContract'],
      ['Confidentiality agreement', S.nda, S.nda ? `Signed ${day(ob.nda?.signed_at)}` : 'Not signed yet', '#epOnboarding'],
      ['ID', S.id, ob.id_doc ? `Uploaded ${day(ob.id_doc.uploaded_at)}` : 'Not uploaded', '#epOnboarding'],
      S.starter === null || S.starter === undefined ? null : ['Starter form', S.starter, S.starter ? `Signed ${day(ob.starter?.signed_at)}` : 'Not filled in', '#epOnboarding'],
      ['Emergency contact', !!ob.emergency_contact_name, ob.emergency_contact_name ? esc(ob.emergency_contact_name) : 'Not filled in', '#epOnboarding']].filter(Boolean), done = list.filter(x => x[1]).length;
    paper = sxBox('Paperwork', done === list.length ? 'All done' : `${done} of ${list.length} done`, `<ul class="sx-paper">${list.map(([n, ok, s, sel]) => `<li><i class="${ok ? 'is-ok' : ''}" aria-hidden="true">${ok ? '✓' : ''}</i><span><b>${n}</b><small class="${ok ? '' : 'sx-red'}">${s}</small></span><button class="btn btn-ghost btn-sm" onclick="${go(sel)}">View</button></li>`).join('')}</ul>`);
  }
  box.innerHTML = `${tiles.length ? `<div class="sx-tiles">${tiles.join('')}</div>` : ''}${payBox || paper ? `<div class="sx-cols sx-cols--wide${payBox && paper ? '' : ' is-one'}">${payBox}${paper}</div>` : ''}`;
}
function personShow(sel) { const el = document.querySelector('#page-employee ' + sel); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }
async function personMonth(id, year, month) { if (!_pay.data[year]) { try { await payFetchYear(year); } catch { showToast('Could not load the pay figures', 'error'); return; } } payOpenPersonMonth(id, year, month); }

// ─── THE CALENDAR: money, filings, events and reminders beside the days off ──
let _dates = { at: 0, all: [], show: 'all', day: '' };
const DATE_KINDS = [['all', 'Everything'], ['off', 'Days off'], ['money', 'Money'], ['rem', 'Reminders'], ['file', 'Filings'], ['event', 'Events']];
async function calDatesLoad() {
  const admin = currentUser.role === 'admin', out = [], add = (date, kind, text, o = {}) => { if (date) out.push({ date, kind, text, ...o }); };
  const [deals, exps, subs, vats, cos, events] = await Promise.all([sxGet(['deals'], '/api/deals'), sxGet(['expenses'], '/api/expenses'), sxGet(['subscriptions'], '/api/subscriptions'), sxGet(['vat'], '/api/vat-returns', null), admin ? sxGet([], '/api/companies') : [], sxGet(['portfolio'], '/api/portfolio-events')]);
  _sx.deals = deals;
  for (const d of deals.filter(dealLive)) {
    const m = acctDealMoney(d, dealTodayIso()), plan = dealPlan(d); if (m.out <= 0.5) continue;
    const say = (iso, a) => add(iso, 'money', `${dealWho(d)} pays ${sxCur(a, d.currency)}`, { sub: `Sponsor payment${d.invoice_number ? `, invoice ${d.invoice_number}` : ''}`, js: `closeModal('dayModal'); sxOpenDeal(${d.id})`, btn: 'Open deal' });
    if (plan.length > 1) { let sum = 0; plan.forEach(r => { sum += r.amount; const open = Math.min(r.amount, Math.max(0, sum - m.paid)); if (open > 0.5) say(planMonthEnd(r.month), open); }); } else if (d.payment_due) say(dealIso(d.payment_due), m.out);
  }
  for (const e of exps.filter(e => e.status === 'pending')) add(dealIso(e.due_date), 'money', `Pay ${e.description} ${sxCur(e.amount, e.currency)}`, { sub: 'Invoice waiting to be paid', js: `closeModal('dayModal'); sxPaid(${e.id})`, btn: 'Mark paid' });
  for (const s of subs.filter(s => s.active && s.renewal_date)) add(dealIso(s.renewal_date), 'money', `${s.name} renews ${sxCur((parseFloat(s.amount) || 0) * Math.max(1, parseInt(s.quantity) || 1), s.currency)}`, { sub: 'Subscription', js: "navigate('subscriptions')", btn: 'Open' });
  if (Array.isArray(cos)) for (const d of coDeadlines(cos)) add(d.due, 'file', `${CO_SHORT[d.what] || d.what} due`, { sub: `${d.what} for ${d.company.name}`, js: "navigate('companies')", btn: 'Open' });
  if (vats) { const q = vatQuarterSums(vats, [], []); add(q.end, 'file', 'VAT quarter ends', { sub: vatPeriodLabel(q.end), js: "navigate('vat')", btn: 'Open' }); add(q.due, 'file', 'VAT return due', { sub: `For ${vatPeriodLabel(q.end)}`, js: "navigate('vat')", btn: 'Open' }); for (const m of vatMissing(vats).filter(m => m.period_end !== q.end)) add(m.due, 'file', 'VAT return due', { sub: `For ${vatPeriodLabel(m.period_end)}`, js: "navigate('vat')", btn: 'Open' }); }
  for (const e of events) if (evIso(e) && e.date_tbc !== 'day') add(evIso(e), 'event', e.name, { sub: 'Event', js: `closeModal('dayModal'); openEventPage(${e.id})`, btn: 'Open event' });
  // A VAT deadline kept on the company and worked out from the returns is the same one
  _dates.all = out.filter((x, i) => !(x.text === 'VAT return due' && out.some(y => y.date === x.date && (y.text === 'VAT due' || (y.text === x.text && out.indexOf(y) < i))))); _dates.at = Date.now();
}
const calDatesOf = iso => { const list = _dates.all.filter(x => x.date === iso); const [y, m] = iso.split('-').map(Number); if (currentUser.role === 'admin' && iso === planMonthEnd(`${y}-${String(m).padStart(2, '0')}`)) list.push({ date: iso, kind: 'money', text: 'Payday', sub: 'The month’s pay is due', js: "navigate('salary')", btn: 'Open pay run' }); return list; };
async function calDatesDraw() {
  if (!currentUser || currentUser.role === 'employee' || !sxOn('calendar')) return;
  const page = document.getElementById('page-calendar');
  if (!document.getElementById('calKinds')) {
    page.querySelector('.cal-legend').insertAdjacentHTML('beforebegin', '<div id="calKinds" class="deal-q-filters sx-kinds" role="group" aria-label="Show on the calendar"></div>');
    const wrap = page.querySelector('.cal-grid-wrap'), row = document.createElement('div');
    row.className = 'sx-cal'; wrap.before(row); row.append(wrap); row.insertAdjacentHTML('beforeend', '<aside id="calSide" class="sx-aside"></aside>');
    page.querySelector('.cal-key--rem')?.parentElement.insertAdjacentHTML('afterend', '<span><i class="sx-dkey is-money"></i>Money</span><span><i class="sx-dkey is-file"></i>Filing</span><span><i class="sx-dkey is-event"></i>Event</span>');
  }
  const kinds = DATE_KINDS.filter(([k]) => k !== 'money' || ['deals', 'expenses', 'subscriptions'].some(canOpen)).filter(([k]) => k !== 'file' || canOpen('vat') || canOpen('companies')).filter(([k]) => k !== 'event' || canOpen('portfolio'));
  document.getElementById('calKinds').innerHTML = kinds.map(([k, l]) => `<button type="button" class="deal-q-btn${_dates.show === k ? ' active' : ''}" aria-pressed="${_dates.show === k}" onclick="_dates.show = '${k}'; calDatesDraw()">${l}</button>`).join('');
  const grid = document.getElementById('calGrid'); grid.dataset.show = _dates.show;
  if (Date.now() - _dates.at > 15000) { try { await calDatesLoad(); } catch (e) { console.error('calendar dates:', e); } }
  grid.querySelectorAll('.sx-dates').forEach(x => x.remove());
  for (const cell of grid.querySelectorAll('.cal-cell[data-date]')) {
    const iso = cell.dataset.date, list = [...(_calDays[iso]?.reminders || []).map(r => ({ kind: 'rem', text: r.title })), ...calDatesOf(iso)].filter(x => _dates.show === 'all' || x.kind === _dates.show);
    if (!list.length) continue;
    const max = _dates.show === 'all' ? 2 : 4;
    cell.insertAdjacentHTML('beforeend', `<div class="sx-dates">${list.slice(0, max).map(x => `<span class="is-${x.kind}" title="${esc(x.text)}">${esc(x.text)}</span>`).join('')}${list.length > max ? `<small>+${list.length - max} more</small>` : ''}</div>`);
  }
  // Beside the month: the chosen day, today to begin with
  const m = `${calYear}-${String(calMonth).padStart(2, '0')}`;
  if (!_dates.day.startsWith(m)) _dates.day = dealTodayIso().startsWith(m) ? dealTodayIso() : m + '-01';
  if (calSideShown() && _calDays[_dates.day]) calOpenDay(_dates.day);
}
function calDatesDayHtml(iso) {
  const list = currentUser.role === 'employee' ? [] : calDatesOf(iso);
  return list.length ? `<div class="sx-day">${list.map(x => `<div><b>${esc(x.text)}</b><small>${esc(x.sub || '')}</small>${x.btn ? `<button class="btn btn-ghost btn-sm" onclick="${esc(x.js)}">${x.btn}</button>` : ''}</div>`).join('')}</div>` : '';
}
const calSideShown = () => { const s = document.getElementById('calSide'); return !!s && getComputedStyle(s).display !== 'none' && sxOn('calendar'); };
function calSideDraw(iso, content) {
  if (!calSideShown()) return false;
  _dates.day = iso;
  document.querySelectorAll('#calGrid .cal-cell.is-day').forEach(c => c.classList.remove('is-day'));
  document.querySelector(`#calGrid .cal-cell[data-date="${iso}"]`)?.classList.add('is-day');
  const d = _calDays[iso] || { entries: [], reminders: [], holidays: [] }, n = d.entries.length + d.reminders.length + d.holidays.length + calDatesOf(iso).length;
  document.getElementById('calSide').innerHTML = sxBox(sxDate(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), '', `<p class="sx-lead">${n ? `${sxNum(n)} thing${n === 1 ? '' : 's'}` : 'Nothing on this day'}</p>${n ? content : ''}<div class="sx-acts sx-foot"><button class="btn btn-ghost btn-sm" onclick="openTimeOff({ start: '${iso}', end: '${iso}', employeeId: document.getElementById('calEmpFilter')?.value || '' })">Book someone off</button><button class="btn btn-ghost btn-sm" onclick="openCalReminderModal('${iso}')">Add reminder</button></div>`);
  return true;
}

// ─── CERTIFICATE OF EMPLOYMENT ───────────────────────────────────────────────
// Filled in from the person's record; Download makes the PDF. Who signs is kept for next time.
let _cert = { signer: null, id: null };
async function openCertificate(id) {
  const signer = await sxGet([], '/api/certificate-signer', null);
  if (!signer) { showToast('Could not open the certificate', 'error'); return; }
  _cert = { signer, id: id || null };
  const people = [...employees].sort((a, b) => !!b.active - !!a.active || a.name.localeCompare(b.name));
  const field = (fid, label, attrs, hint = '') => `<div class="form-group"><label for="${fid}">${label}</label><input class="form-control" id="${fid}" ${attrs}>${hint ? `<small class="sx-hint">${hint}</small>` : ''}</div>`;
  payDialog('certModal', `
    <div class="modal-header"><h2>Certificate of employment</h2><button class="modal-close" onclick="closeModal('certModal')" aria-label="Close">✕</button></div>
    <div class="form-group"><label for="certWho">Who is it for</label><select class="form-control" id="certWho" data-search="person" onchange="certFill(this.value)"><option value="">Pick a person</option>${people.map(e => `<option value="${e.id}"${e.id === id ? ' selected' : ''}>${esc(e.name)}${e.active ? '' : ' (left)'}</option>`).join('')}</select></div>
    <div class="sx-form2">${field('certName', 'Full name, as it should appear', 'maxlength="120"')}${field('certJob', 'Job title', 'maxlength="120"')}
      ${field('certStart', 'First day', 'type="date"')}${field('certEnd', 'Last day', 'type="date"', 'Leave empty if they still work here')}${field('certIssue', 'Date of issue', 'type="date"', 'Leave empty to leave it off')}</div>
    <fieldset class="sx-signer"><legend>Signed by</legend><div class="sx-form2">${field('certBy', 'Name', `maxlength="100" value="${esc(signer.name)}"`)}${field('certByJob', 'Job title', `maxlength="100" value="${esc(signer.title)}"`)}${field('certByEmail', 'Email', `type="email" maxlength="100" value="${esc(signer.email || '')}"`)}</div><div id="certSig"></div></fieldset>
    <label class="sx-check"><input type="checkbox" id="certSave" checked> Keep a copy in their documents</label>
    <div class="modal-footer sx-acts"><button class="btn btn-ghost" onclick="certMake(true)">Preview</button><button class="btn btn-primary" onclick="certMake()">Download PDF</button></div>`, 620);
  certSigDraw(); certFill(id);
}
function certFill(id) {
  const e = employees.find(x => x.id === Number(id)); _cert.id = e ? e.id : null;
  const set = (f, v) => { document.getElementById(f).value = v || ''; }, day = v => (v ? String(v).slice(0, 10) : '');
  set('certName', e?.name); set('certJob', e?.job_title); set('certStart', day(e?.start_date)); set('certEnd', e && !e.active ? day(e.termination_date) : '');
}
function certSigDraw() {
  const s = _cert.signer.signature;
  document.getElementById('certSig').innerHTML = `${s ? `<img class="sx-sig" src="${s}" alt="Signature">` : '<p class="sx-note">No signature added, so the certificate leaves a line to sign on. Add a picture of it once and it is kept for next time.</p>'}
    <span class="sx-acts"><label class="btn btn-ghost btn-sm">${s ? 'Change signature' : 'Add signature picture'}<input type="file" accept="image/png,image/jpeg" hidden onchange="certSigPick(this)"></label>${s ? '<button type="button" class="btn btn-ghost btn-sm" onclick="_cert.signer.signature = \'\'; certSigDraw()">Remove</button>' : ''}</span>`;
}
function certSigPick(input) {
  const f = input.files[0];
  if (!f) return;
  if (!/^image\/(png|jpeg)$/.test(f.type) || f.size > 1000000) { showToast('Use a PNG or JPG picture under 1 MB', 'error'); return; }
  const r = new FileReader(); r.onload = () => { _cert.signer.signature = r.result; certSigDraw(); }; r.readAsDataURL(f);
}
async function certMake(preview) {
  const v = f => document.getElementById(f).value.trim();
  if (!_cert.id) { showToast('Pick who it is for', 'error'); return; }
  const tab = preview ? window.open('', '_blank') : null, stop = msg => { tab?.close(); if (msg) showToast(msg, 'error'); };   // (opened now, so it is not blocked as a pop-up)
  if (!await sxSend('PUT', '/api/certificate-signer', { name: v('certBy'), title: v('certByJob'), email: v('certByEmail'), signature: _cert.signer.signature })) return stop();
  const res = await fetch(`/api/employees/${_cert.id}/certificate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ full_name: v('certName'), job_title: v('certJob'), start_date: v('certStart'), end_date: v('certEnd'), issue_date: v('certIssue'), save: !preview && document.getElementById('certSave').checked }) }).catch(() => null);
  if (!res || !res.ok) return stop((await res?.json().catch(() => null))?.error || 'Could not make the certificate');
  const url = URL.createObjectURL(await res.blob());
  if (preview) { if (tab) tab.location = url; else showToast('Allow pop-ups to see the preview', 'error'); return; }
  const a = document.createElement('a'); a.href = url; a.download = `Certificate of Employment - ${v('certName')}.pdf`; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  closeModal('certModal'); showToast('Certificate downloaded', 'success');
  if (_profileEmpId === _cert.id && document.getElementById('epDocs')) loadEmpDocs(_cert.id);
}
