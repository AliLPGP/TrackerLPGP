// Split payment: a deal paid in instalments, each with its month and how much.
// Saved on the deal as [{ month: '2027-01', amount: 5000 }, …] and listed in
// the Payment terms box of the invoice. public/app.js keeps its own copy of the
// few helpers the window needs (the browser loads no modules from here).
'use strict';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MAX_INSTALMENTS = 36;

// "2027-01" (or "2027-1"); anything else is not a month
function planMonth(v) {
  const m = String(v == null ? '' : v).trim().match(/^(\d{4})-(\d{1,2})$/);
  if (!m) return '';
  const y = +m[1], mo = +m[2];
  return y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 ? `${y}-${String(mo).padStart(2, '0')}` : '';
}

// 5000, "5000", "£5,000.50" → a number of pounds; NaN when it is not one
function planAmount(v) {
  if (typeof v === 'number') return v;
  const s = String(v == null ? '' : v).replace(/[£$€,\s]/g, '');
  return /^\d+(\.\d+)?$/.test(s) ? parseFloat(s) : NaN;
}

// The instalments as sent from the invoice window, checked and in month order
// (two in the same month keep the order they were typed in). Rows left empty
// are dropped. { plan } when it can be saved, { error } when it cannot.
// No rows at all is { plan: [] }: no split payment.
function cleanPlan(rows) {
  if (rows == null || rows === '') return { plan: [] };
  if (!Array.isArray(rows)) return { error: 'The split payment is not a list of months' };
  const plan = [];
  for (const r of rows) {
    const rawMonth = r && r.month, rawAmount = r && r.amount;
    const blank = v => v == null || String(v).trim() === '';
    if (blank(rawMonth) && blank(rawAmount)) continue;
    const month = planMonth(rawMonth);
    if (!month) return { error: 'Pick a month for each instalment' };
    const amount = planAmount(rawAmount);
    if (!(amount > 0)) return { error: 'Enter how much is paid in each month' };
    plan.push({ month, amount: Math.round(amount * 100) / 100 });
  }
  if (plan.length > MAX_INSTALMENTS) return { error: `A split payment can have up to ${MAX_INSTALMENTS} months` };
  if (plan.length === 1) return { error: 'A split payment needs at least two months' };
  plan.sort((a, b) => a.month.localeCompare(b.month));
  return { plan };
}

// "2027-01" → "January 2027"
function planMonthName(month) {
  const m = planMonth(month);
  return m ? `${MONTH_NAMES[+m.slice(5) - 1]} ${m.slice(0, 4)}` : '';
}

// The last day of the month: when that month's instalment is due by
function planMonthEnd(month) {
  const m = planMonth(month);
  if (!m) return '';
  const last = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
  return `${m}-${String(last).padStart(2, '0')}`;
}

// 5000 → "5,000"; 5000.5 → "5,000.50" (how the invoice writes its amounts).
// pence: show the pence even on a whole amount, so a column of them lines up.
function planMoney(n, pence) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const two = pence || !Number.isInteger(v);
  return v.toLocaleString('en-GB', { minimumFractionDigits: two ? 2 : 0, maximumFractionDigits: 2 });
}

const planTotal = plan => Math.round(plan.reduce((t, r) => t + r.amount, 0) * 100) / 100;

// The rows of the Payment terms box: "January 2027" and "5,000" (the template
// adds the £). When one amount has pence, they all show them.
function planSchedule(plan) {
  const pence = plan.some(r => !Number.isInteger(Math.round(r.amount * 100) / 100));
  return plan.map(r => ({ month: planMonthName(r.month), amount: planMoney(r.amount, pence) }));
}

module.exports = { cleanPlan, planMonth, planAmount, planMonthName, planMonthEnd, planMoney, planTotal, planSchedule, MAX_INSTALMENTS };
