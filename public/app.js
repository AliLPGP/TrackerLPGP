// ─── THEME (data-theme system) — dark is the default brand experience ─────────
(function applyStoredTheme() {
  const saved = localStorage.getItem('emptracker-theme');
  if (saved !== 'light') {
    document.documentElement.setAttribute('data-theme', 'dark');
    document.addEventListener('DOMContentLoaded', () => _updateThemeBtn('dark'));
  }
})();
let currentUser = null;
let employees = [];
let allEmployeesData = [];
let currentAdjRecord = null;

const SHIFT_MINS = 480;
const ALLOWED_BREAK = 40;
const MONTHS = ['','January','February','March','April','May','June',
                'July','August','September','October','November','December'];

function currencySymbol(c) { return c === 'AED' ? 'AED ' : c === 'PHP' ? '₱' : '£'; }

/**
 * How an event's date reads, honestly. A confirmed day prints as a day; a
 * month with the day still to be confirmed prints as the month; no date at
 * all prints as the programme year with "date TBC". The 1st of the month is
 * how a TBC month is stored, never how it is shown.
 *   opts.long  -> "25 Feb 2027" / "Sep 2027 · day TBC" / "2027 · date TBC"
 *   default    -> "Feb 27" / "Sep 27 · TBC" / "2027 TBC"
 */
const EVENT_MONTHS_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function fmtEventDate(ev, opts = {}) {
  const tbc  = ev.date_tbc || '';
  const year = ev.programme_year || (ev.event_date ? String(ev.event_date).slice(0, 4) : '');
  // "date TBC" means the stored date, if any, is a placeholder: show the year only.
  if (!ev.event_date || tbc === 'date') {
    return year ? `${year}${opts.long ? ' \u00b7 date TBC' : ' TBC'}` : (opts.long ? 'Date TBC' : 'TBC');
  }
  const m = String(ev.event_date).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return opts.long ? 'Date TBC' : 'TBC';
  const y = m[1], mon = EVENT_MONTHS_SHORT[parseInt(m[2], 10) - 1] || '', day = parseInt(m[3], 10);
  if (tbc === 'day') return opts.long ? `${mon} ${y} \u00b7 day TBC` : `${mon} ${y.slice(2)} \u00b7 TBC`;
  return opts.long ? `${day} ${mon} ${y}` : `${mon} ${y.slice(2)}`;
}

// Salary FX. One table, used by both the overview band and the summary table
// below it, so the two can never quote different rates for the same money.
const SAL_FX = { GBP: 1, AED: 1 / 4.67, PHP: 0.0138 };
const salFxToGBP = (v, c) => v * (SAL_FX[c] || 1);
const poundsWhole = v => '£' + Math.round(v || 0).toLocaleString('en-GB');

function fmtMoney(amount, currency) { return currencySymbol(currency) + Number(amount || 0).toLocaleString('en-GB', {minimumFractionDigits:2}); }
function fmt(n) { return Number(n||0).toLocaleString('en-GB', {minimumFractionDigits:2, maximumFractionDigits:2}); }

// ─── THEME ───────────────────────────────────────────────────────────────────
(function applyStoredTheme() {
  const saved = localStorage.getItem('emptracker-theme');
  if (saved !== 'light') {
    document.documentElement.setAttribute('data-theme', 'dark');
    // update button once DOM is ready
    document.addEventListener('DOMContentLoaded', () => _updateThemeBtn('dark'));
  }
})();

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  if (next === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  localStorage.setItem('emptracker-theme', next);
  _updateThemeBtn(next);
}

function _updateThemeBtn(theme) {
  const icon  = document.getElementById('themeToggleIcon');
  const label = document.getElementById('themeToggleLabel');
  if (!icon || !label) return;
  if (theme === 'dark') {
    icon.textContent  = '☀️';
    label.textContent = 'Light mode';
  } else {
    icon.textContent  = '🌙';
    label.textContent = 'Dark mode';
  }
}

// ─── SIDEBAR COLLAPSE ─────────────────────────────────────────────────────────
function toggleSidebar() {
  const collapsed = document.body.classList.toggle('sidebar-collapsed');
  localStorage.setItem('sidebar-collapsed', collapsed ? '1' : '0');
}
(function applySidebarState() {
  if (localStorage.getItem('sidebar-collapsed') === '1') {
    document.body.classList.add('sidebar-collapsed');
  }
})();

// ─── INIT ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  const res = await fetch('/api/me');
  if (!res.ok) { window.location.href = '/login.html'; return; }
  currentUser = await res.json();
  window.currentUser = currentUser;

  // Check user role before initializing
  if (currentUser.role === 'employee') {
    await initEmployeePortal(currentUser);
    return;
  }
  const initials = currentUser.username.slice(0,2).toUpperCase();
  document.getElementById('userLabel').innerHTML = `<div class="sidebar-user-pill"><div class="sidebar-user-avatar">${esc(initials)}</div><span class="sidebar-user-name">${esc(currentUser.username)}</span><span class="sidebar-user-role">${esc(currentUser.role)}</span></div>`;
  document.getElementById('todayDate').textContent = formatDate(today());

  if (currentUser.role === 'admin') {
    document.querySelectorAll('.admin-only').forEach(el => el.classList.remove('hidden'));
  }
  if (['admin', 'manager', 'accounts'].includes(currentUser.role)) {
    document.querySelectorAll('.admin-manager-only').forEach(el => el.classList.remove('hidden'));
  }
  document.body.dataset.role = currentUser.role; // lets the page hide controls a role cannot use
  // The menu shows what this sign-in can open: the admin decides that for the manager and accounts (Admin page)
  applyMenuAccess();

  const m = thisMonth();
  document.getElementById('trackMonth').value = m.from.slice(0, 7);

  document.querySelectorAll('.nav-item').forEach(el => {
    el.addEventListener('click', () => { navigate(el.dataset.page); closeMobileNav(); });
  });

  // Mobile bottom nav
  document.querySelectorAll('.bottom-nav-item').forEach(el => {
    el.addEventListener('click', () => navigate(el.dataset.page));
  });

  // Hamburger / drawer
  document.getElementById('hamburgerBtn')?.addEventListener('click', toggleMobileNav);
  document.getElementById('navOverlay')?.addEventListener('click', closeMobileNav);
  initSidebarCollapse();

  document.getElementById('logoutBtn')?.addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST' });
    window.location.href = '/login.html';
  });

  await loadEmployees().catch(err => console.error('loadEmployees failed:', err));
  loadDashboard();
  refreshCalendarBadge();
  refreshCompaniesBadge();

  // Deep-link / PWA shortcut support: /?page=salary opens that page directly
  try {
    const startPage = new URLSearchParams(window.location.search).get('page');
    const validPages = ['dashboard','salary','employees','calendar','admins','hotels','expenses','subscriptions','vat','portfolio','deals','spending','companies'];
    if (startPage && validPages.includes(startPage)) {
      navigate(startPage);
      // tidy the URL so a manual refresh doesn't re-trigger
      window.history.replaceState({}, '', '/');
    }
  } catch (e) { /* no-op */ }

  // Notification bell — admin only
  if (currentUser.role === 'admin') {
    document.getElementById('notifBellWrap').style.display = 'block';
    refreshNotifBadge();
    setInterval(refreshNotifBadge, 60000);
  }

  // Initial badge — silent, non-blocking (pay is admin-only)
  if (currentUser.role === 'admin') payLoadYears().then(paySetBadge).catch(() => {});
});

function toggleMobileNav() {
  const open = document.querySelector('.sidebar').classList.toggle('open');
  document.getElementById('hamburgerBtn').classList.toggle('open', open);
  document.getElementById('navOverlay').classList.toggle('open', open);
}
function closeMobileNav() {
  document.querySelector('.sidebar').classList.remove('open');
  document.getElementById('hamburgerBtn').classList.remove('open');
  document.getElementById('navOverlay').classList.remove('open');
}

// ─── SIDEBAR COLLAPSE ─────────────────────────────────────────────────────────
// ── Sliding pill in the top menu (computer layout) ──
// One highlight that moves between the pages: it first stretches from the old pill
// to the new one, then settles on the new one with a slight spring, like a bubble.
function initNavPill() {
  const nav = document.querySelector('.sidebar .sidebar-nav');
  if (!nav || nav.querySelector('.nav-pill')) return;
  const pill = document.createElement('span');
  pill.className = 'nav-pill';
  nav.prepend(pill);
  let last = null, timer = null;
  const desktop = () => window.matchMedia('(min-width: 769px)').matches;
  const box = el => ({ x: el.offsetLeft, w: el.offsetWidth, y: el.offsetTop, h: el.offsetHeight });
  const place = (b, instant) => {
    pill.classList.toggle('no-anim', !!instant);
    pill.style.width = b.w + 'px'; pill.style.height = b.h + 'px';
    pill.style.transform = `translate(${b.x}px, ${b.y}px)`;
  };
  const move = instant => {
    const active = nav.querySelector('.nav-item.active');
    if (!active || !desktop() || active.offsetParent === null) { pill.style.opacity = '0'; last = null; return; }
    const to = box(active);
    pill.style.opacity = '1';
    clearTimeout(timer);
    if (instant || !last || last === active || last.offsetParent === null) { place(to, instant); last = active; return; }
    // Stretch over both pills, then settle on the new one
    const from = box(last), x = Math.min(from.x, to.x);
    place({ x, w: Math.max(from.x + from.w, to.x + to.w) - x, y: to.y, h: to.h });
    pill.classList.add('is-stretching');
    timer = setTimeout(() => { pill.classList.remove('is-stretching'); place(to); }, 170);
    last = active;
    // Keep the new page's pill in view when the row scrolls
    active.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  };
  // Only a page becoming active moves it; the pill's own class changes are ignored
  new MutationObserver(list => { if (list.some(m => m.target !== pill)) move(false); })
    .observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
  // Re-measure once the menu has been laid out again (window resized, fonts loaded)
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => move(true));
    ro.observe(nav);
    nav.querySelectorAll('.nav-item').forEach(el => ro.observe(el));
  }
  window.addEventListener('resize', () => requestAnimationFrame(() => move(true)));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => move(true));
  requestAnimationFrame(() => move(true));
}

function initSidebarCollapse() {
  initNavPill();
  const sidebar = document.querySelector('.sidebar');
  const btn = document.getElementById('sidebarCollapseBtn');
  if (!sidebar || !btn) return;
  const collapsed = localStorage.getItem('sidebarCollapsed') === '1';
  if (collapsed) sidebar.classList.add('collapsed');
  btn.addEventListener('click', () => {
    const isNowCollapsed = sidebar.classList.toggle('collapsed');
    localStorage.setItem('sidebarCollapsed', isNowCollapsed ? '1' : '0');
  });
}

// ─── NAVIGATION ──────────────────────────────────────────────────────────────
// Who can open what. The admin opens everything. Salary, Employees, Spending, Companies and
// the Admin page are the admin's alone. Every other page is open to a manager or an accounts
// sign-in when the admin has switched it on for that role (Admin page, "What each role can do");
// the server sends the list at sign-in (currentUser.pages) and enforces it on every request.
const ADMIN_ONLY_PAGES = ['salary', 'employees', 'spending', 'companies', 'admins'];
function canOpen(page) {
  const role = currentUser?.role;
  if (!role || role === 'admin' || role === 'employee') return true;   // staff have their own menu (initEmployeePortal)
  if (page === 'dashboard') return true;
  if (page === 'employee') return role === 'manager';                  // an employee's own page opens from a name, for a manager
  if (ADMIN_ONLY_PAGES.includes(page)) return false;
  return (currentUser.pages || []).includes(page);
}
// Hide the menu entries this sign-in cannot open, and show again the ones it now can
function applyMenuAccess() {
  const role = currentUser?.role;
  if (role !== 'manager' && role !== 'accounts') return;
  document.querySelectorAll('.nav-item[data-page], .bottom-nav-item[data-page]').forEach(el => {
    if (el.classList.contains('employee-only') || el.classList.contains('sales-only') || el.classList.contains('admin-only')) return;
    el.classList.toggle('hidden', !canOpen(el.dataset.page));
  });
}
// The admin may change the list while someone is signed in: it is read again whenever the
// open page refreshes itself, and a page that has been switched off gives way to the dashboard
async function refreshAccess() {
  const role = currentUser?.role;
  if (role !== 'manager' && role !== 'accounts') return;
  try {
    const res = await fetch('/api/me');
    if (!res.ok) return;
    const me = await res.json();
    const before = (currentUser.pages || []).join(), after = (me.pages || []).join();
    if (before === after) return;
    currentUser.pages = me.pages || [];
    applyMenuAccess();
    const open = document.querySelector('.page.active')?.id.replace('page-', '');
    if (open && !canOpen(open)) { navigate('dashboard'); showToast('That page is no longer open to this sign-in', 'info', 6000); return 'moved'; }
    if (open && MONEY_PAGES.includes(open)) renderMoneyTabs(open);
  } catch { /* offline: the list in hand stays */ }
}

// Subscriptions and Spending sit inside Expenses: one entry in the menu, and the same row of tabs on all three
const MONEY_ICON = d => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const MONEY_VIEWS = [
  { page: 'expenses', label: 'Expenses', icon: MONEY_ICON('<path d="M4 4h16v16H4z"/><path d="M9 9h6M9 13h6M9 17h3"/>') },
  { page: 'subscriptions', label: 'Subscriptions', icon: MONEY_ICON('<rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/>') },
  { page: 'vat', label: 'VAT returns', icon: MONEY_ICON('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><polyline points="9 15 11 17 15 13"/>') },
  { page: 'spending', label: 'Spending', icon: MONEY_ICON('<line x1="4" y1="20" x2="4" y2="10"/><line x1="10" y1="20" x2="10" y2="4"/><line x1="16" y1="20" x2="16" y2="13"/><line x1="22" y1="20" x2="2" y2="20"/>') },
];
const MONEY_PAGES = MONEY_VIEWS.map(v => v.page);
// The entry in the menu a page belongs to
const menuPage = page => (MONEY_PAGES.includes(page) ? 'expenses' : page);
// The tabs this person can open (Spending is the admin's; the others follow what the admin switched on)
const moneyViews = () => MONEY_VIEWS.filter(v => canOpen(v.page));

function renderMoneyTabs(page) {
  const html = moneyViews().map(v => `<button type="button" class="money-tab${v.page === page ? ' is-active' : ''}" data-view="${v.page}"${v.page === page ? ' aria-current="page"' : ''} onclick="moneyGo('${v.page}')"><span class="money-tab-ico" aria-hidden="true">${v.icon}</span><span class="money-tab-label">${v.label}</span></button>`).join('');
  document.querySelectorAll(`#page-${page} .money-tabs`).forEach(el => { el.innerHTML = html; });
}

// Switch tab and keep the keyboard on the tab that was chosen
function moneyGo(page) {
  navigate(page);
  document.querySelector(`#page-${page} .money-tab.is-active`)?.focus({ preventScroll: true });
}

// Left and right arrows move along the tabs
document.addEventListener('keydown', e => {
  const tab = e.target.closest?.('.money-tab');
  if (!tab || e.ctrlKey || e.metaKey || e.altKey) return;
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  const pages = moneyViews().map(v => v.page);
  const to = e.key === 'Home' ? pages[0] : e.key === 'End' ? pages[pages.length - 1] : step ? pages[pages.indexOf(tab.dataset.view) + step] : null;
  if (!to) return;
  e.preventDefault();
  if (to !== tab.dataset.view) moneyGo(to);
});

function navigate(page) {
  // Daily tracking, Reports and Event kit were retired; old links land on the dashboard
  if (page === 'tracking' || page === 'reports' || page === 'eventkit') page = 'dashboard';
  // Only what this sign-in can open (see canOpen)
  if (!canOpen(page)) return;
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  document.querySelectorAll('.bottom-nav-item').forEach(n => n.classList.remove('active'));
  document.getElementById('page-' + page).classList.add('active');
  // An employee's own page keeps the menu on the page it was opened from
  const navPage = menuPage(page === 'employee' ? _empPageReturn : page);
  if (page !== 'employee' && _profileMode === 'page') { _profileEmpId = null; const pb = document.getElementById('empPageBody'); if (pb) pb.innerHTML = ''; }
  document.querySelector(`.nav-item[data-page="${navPage}"]`)?.classList.add('active');
  document.querySelector(`.bottom-nav-item[data-page="${navPage}"]`)?.classList.add('active');
  const titles = { dashboard:'Dashboard', salary:'Salary', employees:'Employees', calendar:'Calendar', admins:'Admin', hotels:'Hotels', expenses:'Expenses', subscriptions:'Expenses', vat:'Expenses', portfolio:'Portfolio', deals:'Deals', employee:'Employee', spending:'Expenses', companies:'Companies', mydeals:'My deals', profile:'My profile', payslips:'Payslips', directory:'Team' };
  // One plain line under the page name saying what the page is for (the dashboard keeps its own look)
  const subs = {
    salary: 'Who to pay this month, and what has been paid',
    employees: 'Everyone who works here, and their details',
    calendar: 'Days off, bank holidays and reminders',
    admins: 'Who can sign in, and what they can do',
    hotels: 'What each event costs, and what has been paid',
    expenses: 'Company costs, receipts and invoices waiting to be paid',
    subscriptions: 'What the company pays for regularly',
    vat: 'Each quarter\u2019s VAT return, with its receipt from HMRC',
    portfolio: 'The events programme, team by team',
    deals: 'Sponsorship deals, invoices and what has been paid',
    spending: 'The year\u2019s costs in one place',
    companies: 'Filing deadlines for each company',
  };
  const subEl = document.getElementById('pageSub');
  if (subEl) subEl.textContent = subs[page] || '';
  document.getElementById('pageTitle').textContent = titles[page] || page;
  if (MONEY_PAGES.includes(page)) renderMoneyTabs(page);
  // Opening a page always fetches it fresh, so what colleagues changed shows up
  if (page !== 'employee' && PAGE_LOADERS[page]) PAGE_LOADERS[page]();
  _lastPageRefresh = Date.now();
}

// ─── SPENDING (admin) ────────────────────────────────────────────────────────
// The year's costs in one place. Staff salaries (every active person's salary, in GBP),
// hotels (paid for that year's events) and active subscriptions come from the tracker; everything else is
// typed in here (rent, cars, taxes, office, loans...).
let _spendYear = new Date().getFullYear();
let _spendEditId = null;
async function loadSpendingPage() {
  const box = document.getElementById('spendingBody');
  if (!box) return;
  if (!box.innerHTML) box.innerHTML = '<div class="skeleton" style="height:320px;border-radius:6px"></div>';
  const [itemsRes, empRes, hotelRes, subRes] = await Promise.all([fetch('/api/spending-items'), fetch('/api/employees/all'), fetch('/api/hotel-expenses'), fetch('/api/subscriptions')].map(p => p.catch(() => null)));
  const items = itemsRes && itemsRes.ok ? await itemsRes.json() : [];
  const emps = empRes && empRes.ok ? await empRes.json() : [];
  const hotels = hotelRes && hotelRes.ok ? await hotelRes.json() : [];
  const subs = (subRes && subRes.ok ? await subRes.json() : []).filter(x => x.active);
  const active = emps.filter(e => e.active);
  const salaries = active.reduce((a, e) => a + gbpSalary(e), 0);
  const years = [...new Set([new Date().getFullYear(), ...hotels.map(h => parseInt(h.event_year)).filter(Boolean)])].sort((a, b) => b - a);
  if (!years.includes(_spendYear)) _spendYear = years[0];
  const hotelsPaid = hotelPaidGBP(hotels, _spendYear);

  const rows = [
    { auto: true, name: 'Staff salaries', amount: salaries, note: `${active.length} active staff, all salaries added together (in GBP)`, page: 'salary' },
    { auto: true, name: 'Hotels', amount: hotelsPaid, note: `Paid for ${_spendYear} events so far`, page: 'hotels' },
    { auto: true, name: 'Subscriptions', amount: subs.reduce((a, x) => a + subToGBPPerYear(x), 0), note: `${subs.length} active, a year's cost (in GBP)`, page: 'subscriptions' },
    ...items.map(i => ({ id: i.id, name: i.name, amount: i.annual_amount, note: i.notes })),
  ].sort((a, b) => b.amount - a.amount);
  const total = rows.reduce((a, r) => a + r.amount, 0);
  const max = Math.max(1, ...rows.map(r => r.amount));

  const row = r => (r.id && r.id === _spendEditId) ? `
    <div class="sp-row sp-row--edit">
      <input class="form-control" id="spEditName" value="${esc(r.name)}" maxlength="120" aria-label="Cost name">
      <input class="form-control" id="spEditAmount" type="number" min="0" step="0.01" value="${r.amount}" aria-label="Amount a year (£)">
      <input class="form-control" id="spEditNotes" value="${esc(r.note || '')}" maxlength="300" placeholder="Note (optional)" aria-label="Note">
      <span class="sp-row-btns"><button class="btn btn-ghost btn-sm" onclick="spEdit(null)">Cancel</button><button class="btn btn-primary btn-sm" onclick="spSave(${r.id})">Save</button></span>
    </div>` : `
    <div class="sp-row">
      <div class="sp-row-top">
        <span class="sp-name">${esc(r.name)}${r.auto ? '<span class="sp-auto">from the tracker</span>' : ''}${r.note ? `<small>${esc(r.note)}</small>` : ''}</span>
        <span class="sp-amt">${poundsWhole(r.amount)}</span>
        <span class="sp-row-btns">${r.auto
          ? `<button class="btn btn-ghost btn-sm" onclick="navigate('${r.page}')">View</button>`
          : `<button class="btn btn-ghost btn-sm" onclick="spEdit(${r.id})">Edit</button><button class="btn btn-ghost btn-sm ep-danger" onclick="spDelete(${r.id}, ${esc(JSON.stringify(r.name))})" aria-label="Remove ${esc(r.name)}">×</button>`}</span>
      </div>
      <div class="sp-bar"><span style="width:${(r.amount / max * 100).toFixed(1)}%"></span></div>
    </div>`;

  box.innerHTML = `
    <section class="card sp-card">
      <header class="sp-head">
        <div>
          <div class="sp-eyebrow">Total annual expenditure</div>
          <div class="sp-total">${poundsWhole(total)}</div>
          <div class="sp-sub">About ${poundsWhole(total / 12)} a month</div>
        </div>
        <label class="sp-year" title="Only the hotels figure changes with the year; the rest are yearly amounts">Year
          <select onchange="_spendYear = parseInt(this.value, 10); loadSpendingPage()">${years.map(y => `<option${y === _spendYear ? ' selected' : ''}>${y}</option>`).join('')}</select>
        </label>
      </header>
      <h3 class="sp-title">Expenditure breakdown</h3>
      <div class="sp-list">${rows.map(row).join('')}</div>
      <div class="sp-add">
        <input class="form-control" id="spNewName" maxlength="120" placeholder="Cost, e.g. Office rent">
        <input class="form-control" id="spNewAmount" type="number" min="0" step="0.01" placeholder="£ a year">
        <input class="form-control" id="spNewNotes" maxlength="300" placeholder="Note (optional)">
        <button class="btn btn-primary" onclick="spAdd()">Add cost</button>
      </div>
      <p class="sp-foot">Salaries, hotels and subscriptions update by themselves. Everything else is what you enter here, as a yearly amount in pounds.</p>
    </section>`;
}
async function spSend(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  if (!res || !res.ok) { const e = res ? await res.json().catch(() => ({})) : {}; showToast(e.error || 'Could not save', 'error'); return false; }
  return true;
}
async function spAdd() {
  const name = document.getElementById('spNewName').value.trim();
  if (!name) { showToast('Give the cost a name', 'error'); return; }
  if (await spSend('POST', '/api/spending-items', { name, annual_amount: document.getElementById('spNewAmount').value, notes: document.getElementById('spNewNotes').value })) loadSpendingPage();
}
function spEdit(id) { _spendEditId = id; loadSpendingPage(); }
async function spSave(id) {
  if (await spSend('PUT', `/api/spending-items/${id}`, { name: document.getElementById('spEditName').value, annual_amount: document.getElementById('spEditAmount').value, notes: document.getElementById('spEditNotes').value })) { _spendEditId = null; loadSpendingPage(); }
}
async function spDelete(id, name) {
  if (!await showConfirm(`Remove ${name} from your spending?`)) return;
  if (await spSend('DELETE', `/api/spending-items/${id}`)) loadSpendingPage();
}

// ─── VAT RETURNS (admin and accounts) ────────────────────────────────────────
// Each quarter's VAT return, with the submission receipt the accountant sends once HMRC
// has taken it. A receipt dropped here is read by the server (the quarter, the nine boxes,
// when it was sent, HMRC's receipt ID) and filed under its quarter; one that cannot be
// read is filed under the quarter the person picks. Quarters with nothing stored show as
// gaps, so a missing receipt is noticed. Quarters from before the first stored one can be
// added too, and a quarter with no receipt to hand can be typed in by hand (vatTypeIn).
let _vat = { rows: [], busy: 0, fresh: null, hint: null, suggest: null, like: null, open: new Set(), drawn: '' };
const VAT_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const VAT_MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const VAT_BOXES = [
  [1, 'VAT due on sales'], [2, 'VAT due on goods bought from the EU (Northern Ireland)'], [3, 'Total VAT due'],
  [4, 'VAT reclaimed on purchases'], [5, 'Net VAT to pay or reclaim'], [6, 'Total sales, before VAT'], [7, 'Total purchases, before VAT'],
  [8, 'Goods supplied to the EU from Northern Ireland, before VAT'], [9, 'Goods bought from the EU in Northern Ireland, before VAT'],
];
const VAT_ICON = {
  up: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
  ok: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
  clock: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
};
const vatMoney = v => '£' + fmt(v);
// The last day of a month ("2026-10-31"); m is 1 to 12 and may run over into other years
const vatMonthEnd = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
const vatAddMonths = (end, n) => vatMonthEnd(+end.slice(0, 4), +end.slice(5, 7) + n);
// A return is due one month and seven days after its quarter ends
const vatDue = end => { const d = new Date(vatAddMonths(end, 1) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 7); return d.toISOString().slice(0, 10); };
// "2026-10-31" -> "Aug – Oct 2026"; over the new year -> "Nov 2026 – Jan 2027"
function vatPeriodLabel(end) {
  const y = +end.slice(0, 4), m = +end.slice(5, 7), from = new Date(Date.UTC(y, m - 3, 1));
  return `${VAT_MON[from.getUTCMonth()]}${from.getUTCFullYear() !== y ? ' ' + from.getUTCFullYear() : ''} \u2013 ${VAT_MON[m - 1]} ${y}`;
}
// The quarter names the Expenses filters use (Q1 is Nov to Jan), for a business on those quarters
const vatQuarterTag = end => ({ 1: 'Q1', 4: 'Q2', 7: 'Q3', 10: 'Q4' })[+end.slice(5, 7)] || '';

// What the return comes to: money to pay HMRC, or a refund from it
function vatNet(r) {
  const b = r.boxes || {}, has = k => typeof b[k] === 'number';
  if (has(3) && has(4)) {
    const d = Math.round((b[3] - b[4]) * 100) / 100;
    return d > 0 ? { kind: 'pay', label: 'To pay HMRC', amount: d } : d < 0 ? { kind: 'refund', label: 'Refund from HMRC', amount: -d } : { kind: 'nil', label: 'Nothing to pay', amount: 0 };
  }
  return has(5) ? { kind: 'net', label: 'Net VAT', amount: Math.abs(b[5]) } : null;
}
const vatNetWords = net => (!net ? '' : net.kind === 'pay' ? `${vatMoney(net.amount)} to pay` : net.kind === 'refund' ? `a refund of ${vatMoney(net.amount)}` : net.kind === 'nil' ? 'nothing to pay' : `net VAT of ${vatMoney(net.amount)}`);

// The quarters with nothing stored: gaps between stored ones, and those since the latest
function vatMissing(rows) {
  const ends = rows.map(r => r.period_end).sort();
  if (!ends.length) return [];
  const mod = +ends[0].slice(5, 7) % 3;
  if (ends.some(e => +e.slice(5, 7) % 3 !== mod)) return [];   // not filed in quarters: nothing to work out
  const have = new Set(ends), t = today(), out = [];
  for (let e = vatAddMonths(ends[0], 3), n = 0; n < 80; e = vatAddMonths(e, 3), n++) {
    const due = vatDue(e);
    if (!have.has(e)) out.push({ period_end: e, due, state: e >= t ? 'open' : due >= t ? 'due' : 'missing' });
    if (e >= t) break;
  }
  return out;
}

async function loadVatPage() {
  const box = document.getElementById('vatBody');
  if (!box) return;
  if (!box.innerHTML) box.innerHTML = '<div class="vat-wrap"><div class="skeleton" style="height:96px;border-radius:6px"></div><div class="skeleton" style="height:240px;border-radius:6px"></div></div>';
  const res = await fetch('/api/vat-returns').catch(() => null);
  if (!res || !res.ok) {
    if (!_vat.drawn) box.innerHTML = '<div class="vat-wrap"><div class="card vat-fail"><p>The VAT returns could not be loaded.</p><button class="btn btn-ghost btn-sm" onclick="loadVatPage()">Try again</button></div></div>';
    return;
  }
  const rows = await res.json().catch(() => []);
  _vat.rows = Array.isArray(rows) ? rows : [];
  renderVat();
}

function vatCard(r, many) {
  const net = vatNet(r), b = r.boxes || {}, tag = vatQuarterTag(r.period_end);
  const fig = (label, k) => (typeof b[k] === 'number' ? `<div><dt>${label}</dt><dd>${vatMoney(b[k])}</dd></div>` : '');
  const figs = fig('VAT on sales', 1) + fig('VAT reclaimed', 4) + fig('Sales before VAT', 6) + fig('Purchases before VAT', 7);
  let chips = '';
  if (r.submitted_at) {
    const day = r.submitted_at.slice(0, 10), time = r.submitted_at.slice(11, 16);
    const late = Math.round((new Date(day + 'T00:00:00Z') - new Date(r.due + 'T00:00:00Z')) / 86400000);
    chips = `<span class="vat-chip vat-chip--ok">${VAT_ICON.ok}Sent to HMRC on ${esc(fmtDateShort(day))}${time && time !== '00:00' ? ' at ' + esc(time) : ''}</span>`
      + (late > 0 ? `<span class="vat-chip vat-chip--late">${VAT_ICON.clock}${late} day${late === 1 ? '' : 's'} after the deadline of ${esc(fmtDateShort(r.due))}</span>`
        : `<span class="vat-chip">${VAT_ICON.clock}On time, it was due by ${esc(fmtDateShort(r.due))}</span>`);
  } else {
    chips = `<span class="vat-chip">${VAT_ICON.clock}${r.due < today() ? 'It was due by' : 'Due by'} ${esc(fmtDateShort(r.due))}</span>`;
  }
  const boxes = VAT_BOXES.filter(([k]) => typeof b[k] === 'number');
  const typed = !r.file_name;   // typed in by hand: figures but no receipt
  const meta = [
    typed ? '<span class="vat-typed">Typed in by hand, no receipt stored</span>' : '',
    r.receipt_id ? `<span>HMRC receipt <code>${esc(r.receipt_id)}</code><button type="button" class="vat-copy" onclick="vatCopy(${r.id})">Copy</button></span>` : '',
    r.filed_by ? `<span>Filed by ${esc(r.filed_by)}</span>` : '',
    r.notes ? `<span class="vat-note">Note: ${esc(r.notes)}</span>` : '',
  ].filter(Boolean).join('');
  return `<article class="card vat-card${_vat.fresh === r.id ? ' is-new' : ''}" data-id="${r.id}" data-end="${r.period_end}">
    <header class="vat-card-hd">
      <div class="vat-when"><h3>${esc(vatPeriodLabel(r.period_end))}</h3>${tag ? `<span class="vat-q">${tag}</span>` : ''}${many && r.business_name ? `<span class="vat-biz">${esc(r.business_name)}</span>` : ''}</div>
      ${net ? `<div class="vat-net vat-net--${net.kind}"><small>${net.label}</small><b>${vatMoney(net.amount)}</b></div>` : '<div class="vat-net vat-net--none"><small>Figures</small><b>Not read</b></div>'}
    </header>
    <div class="vat-chips">${chips}</div>
    ${figs ? `<dl class="vat-figs">${figs}</dl>` : `<p class="vat-nofigs">The figures could not be read from this file. Open the receipt to see them.</p>`}
    ${meta ? `<div class="vat-meta">${meta}</div>` : ''}
    ${boxes.length ? `<details class="vat-boxes"${_vat.open.has(r.id) ? ' open' : ''} ontoggle="this.open ? _vat.open.add(${r.id}) : _vat.open.delete(${r.id})"><summary>${boxes.length === VAT_BOXES.length ? 'All nine boxes' : 'Box by box'}</summary>
      <div class="vat-box-list">${boxes.map(([k, label]) => `<div><span>${k}</span><span>${label}</span><b>${vatMoney(b[k])}</b></div>`).join('')}</div></details>` : ''}
    <footer class="vat-acts">
      ${typed ? `<button type="button" class="btn btn-ghost btn-sm" onclick="vatChoose('${r.period_end}', null, ${r.id})">Add the receipt</button>`
        : `<a class="btn btn-ghost btn-sm" href="/api/vat-returns/${r.id}/file" target="_blank" rel="noopener">View receipt</a>`}
      <button type="button" class="btn btn-ghost btn-sm" onclick="vatEdit(${r.id})">Edit</button>
      <button type="button" class="btn btn-ghost btn-sm ep-danger" onclick="vatRemove(${r.id})">Remove</button>
      ${typed ? '' : `<span class="vat-file">${esc(r.file_name)}</span>`}
    </footer>
  </article>`;
}

function vatGap(m, like) {
  const tag = vatQuarterTag(m.period_end);
  const says = m.state === 'open' ? `This quarter ends on ${fmtDateShort(m.period_end)}. Its return is due by ${fmtDateShort(m.due)}.`
    : m.state === 'due' ? `The quarter has ended. Its return is due by ${fmtDateShort(m.due)}; add the receipt here once it is sent.`
    : `Nothing is stored for this quarter. Its return was due by ${fmtDateShort(m.due)}.`;
  return `<article class="vat-gap vat-gap--${m.state}" data-end="${m.period_end}">
    <div class="vat-gap-text"><div class="vat-when"><h3>${esc(vatPeriodLabel(m.period_end))}</h3>${tag ? `<span class="vat-q">${tag}</span>` : ''}</div><p>${esc(says)}</p></div>
    ${m.state === 'open' ? '' : `<div class="vat-gap-acts"><button type="button" class="btn btn-ghost btn-sm" onclick="vatChoose('${m.period_end}', null, ${like})">Add the receipt</button>
      <button type="button" class="btn btn-ghost btn-sm" onclick="vatTypeIn({ like: ${like}, period_end: '${m.period_end}' })">Type the figures in</button></div>`}
  </article>`;
}

// Under the oldest stored return: the way in for the quarters before it
function vatEarlier(mine) {
  const first = mine.map(r => r.period_end).sort()[0], before = vatAddMonths(first, -3), like = mine[0].id;
  const from = new Date(Date.UTC(+first.slice(0, 4), +first.slice(5, 7) - 3, 1));
  return `<section class="vat-earlier" data-before="${before}">
    <div class="vat-earlier-text"><h3>Earlier quarters</h3><p>Returns from before ${VAT_MON[from.getUTCMonth()]} ${from.getUTCFullYear()} can be kept here too. Add each receipt, or type the figures in if there is no receipt to hand.</p></div>
    <div class="vat-gap-acts"><button type="button" class="btn btn-ghost btn-sm" onclick="vatChoose(null, '${before}', ${like})">Add a receipt</button>
      <button type="button" class="btn btn-ghost btn-sm" onclick="vatTypeIn({ like: ${like}, period_end: '${before}' })">Type the figures in</button></div>
  </section>`;
}

function renderVat() {
  const box = document.getElementById('vatBody');
  if (!box) return;
  const rows = _vat.rows, busy = _vat.busy;
  // Drawn again only when something changed, so an open list of boxes is not shut by the regular refresh
  const sig = JSON.stringify([rows, busy, _vat.fresh, today()]);
  if (sig === _vat.drawn && box.querySelector('.vat-wrap')) return;
  _vat.drawn = sig;
  const key = r => r.vat_number || r.business_name || '';
  const groups = [...new Set(rows.map(key))];
  const many = groups.length > 1;
  const list = mine => [...mine.map(r => ({ end: r.period_end, html: vatCard(r, many) })), ...vatMissing(mine).map(m => ({ end: m.period_end, html: vatGap(m, mine[0].id) }))]
    .sort((a, b) => b.end.localeCompare(a.end)).map(x => x.html).join('') + vatEarlier(mine);
  const body = !rows.length
    ? `<div class="card vat-empty"><div class="empty-title">No VAT returns stored yet</div><div class="empty-hint">Add the first receipt above. Each quarter then has its own row here, and a quarter with no receipt is pointed out.</div></div>`
    : groups.map(g => {
      const mine = rows.filter(r => key(r) === g);
      return (many ? `<h3 class="vat-group">${esc(mine[0].business_name || 'Other returns')}</h3>` : '') + list(mine);
    }).join('');
  box.innerHTML = `<div class="vat-wrap">
    <section class="card vat-drop${busy ? ' is-busy' : ''}" id="vatDrop">
      <div class="vat-drop-ico">${VAT_ICON.up}</div>
      <div class="vat-drop-text">
        <h3>${busy ? 'Reading the receipt\u2026' : 'Add a VAT return'}</h3>
        <p>Drop the receipt your accountant sends after each quarter here, or choose the file. The tracker reads the quarter and the figures from it and files it in the right place, earlier quarters too.</p>
      </div>
      <button type="button" class="btn btn-primary" onclick="vatChoose()"${busy ? ' disabled' : ''}>Choose file</button>
    </section>
    ${rows.length ? `<div class="vat-list-hd"><h3>Quarter by quarter</h3><span>${rows.length} return${rows.length === 1 ? '' : 's'} stored</span></div>` : ''}
    <div class="vat-list">${body}</div>
  </div>`;
  if (_vat.fresh) {
    box.querySelector('.vat-card.is-new')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    _vat.fresh = null;
  }
}

// Open the file chooser. `hint` is the quarter to file under when the file itself does not
// say; `suggest` is only the quarter to offer first when it has to be asked; `like` is a
// return of the business it is for, when the file does not name one.
function vatChoose(hint, suggest, like) {
  if (_vat.busy) return;
  _vat.hint = hint || null; _vat.suggest = suggest || null; _vat.like = like || null;
  const input = document.getElementById('vatFile');
  if (input) { input.value = ''; input.click(); }
}

async function vatTakeFiles(list) {
  const files = [...(list || [])], { hint, suggest, like } = _vat, input = document.getElementById('vatFile');
  _vat.hint = _vat.suggest = _vat.like = null;
  if (input) input.value = '';   // so choosing the same file again is noticed
  if (!files.length || _vat.busy) return;
  _vat.busy = files.length; renderVat();
  let last = null;
  for (const f of files) { const out = await vatStore(f, { ...(hint && files.length === 1 ? { period_hint: hint } : {}), ...(like ? { like_id: like } : {}) }, suggest); if (out) last = out; }
  _vat.busy = 0;
  if (last) _vat.fresh = last.id;
  await loadVatPage();
  renderVat();   // (already drawn when the list loaded; this clears "Reading" if it did not)
}

// Send one file to be read and stored. Asks for the quarter when it cannot be read, and before replacing one already stored.
async function vatStore(file, extra = {}, suggest = null) {
  if (file.size > 3 * 1024 * 1024) { showToast(`${file.name} is over 3 MB. Save a smaller copy and try again.`, 'error', 6000); return null; }
  const file_data = await new Promise(done => { const r = new FileReader(); r.onload = () => done(String(r.result).replace(/^data:[^,]*,/, '')); r.onerror = () => done(''); r.readAsDataURL(file); });
  if (!file_data) { showToast(`${file.name} could not be opened`, 'error'); return null; }
  let body = { file_name: file.name, file_data, ...extra };
  for (let tries = 0; tries < 4; tries++) {
    const res = await fetch('/api/vat-returns', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    if (res && res.ok) {
      const what = vatNetWords(vatNet(out));
      showToast(`${out.added ? 'Receipt added to' : out.replaced ? 'Replaced the return for' : 'Stored under'} ${vatPeriodLabel(out.period_end)}${what ? ', ' + what : ''}.`
        + (out.ticked && currentUser?.role === 'admin' ? ' Its VAT deadline on the Companies page is ticked off too.' : ''), 'success', 6000);
      return out;
    }
    if (res && res.status === 422 && out.need === 'period') {
      const pick = await vatAskQuarter({ title: 'Which quarter is this for?', lead: `The quarter could not be read from ${file.name}. Choose it and the file is stored there.`, ok: 'Store it', period_end: suggest || undefined });
      if (!pick) return null;
      body = { ...body, period_end: pick.period_end, notes: pick.notes };
      continue;
    }
    if (res && res.status === 409 && out.check === 'exists') {
      if (!await showConfirm(out.error)) return null;
      body = { ...body, replace: true };
      continue;
    }
    showToast(out.error || 'The return could not be stored. Try again.', 'error', 6000);
    return null;
  }
  return null;
}

// The quarter to offer first: the latest ended quarter with nothing stored, else the last month that has ended
function vatDefaultQuarter() {
  const t = today(), key = r => r.vat_number || r.business_name || '';
  const mine = _vat.rows.filter(r => key(r) === key(_vat.rows[0] || {}));
  const gaps = vatMissing(mine).filter(m => m.state !== 'open').map(m => m.period_end).sort();
  return gaps.length ? gaps[gaps.length - 1] : vatMonthEnd(+t.slice(0, 4), +t.slice(5, 7) - 1);
}

// The month and year a quarter ends in, as two pickers starting on `start`
function vatQuarterFields(start) {
  const nowY = +today().slice(0, 4);
  return `<div class="vat-ask-row">
          <div class="form-group"><label for="vatAskMonth">The quarter ends in</label>
            <select id="vatAskMonth" class="form-control">${VAT_MONTHS_LONG.map((m, i) => `<option value="${i + 1}"${i + 1 === +start.slice(5, 7) ? ' selected' : ''}>${m}</option>`).join('')}</select></div>
          <div class="form-group"><label for="vatAskYear">Year</label>
            <select id="vatAskYear" class="form-control">${Array.from({ length: 8 }, (_, k) => nowY - k).concat(+start.slice(0, 4) < nowY - 7 ? [+start.slice(0, 4)] : []).map(y => `<option${y === +start.slice(0, 4) ? ' selected' : ''}>${y}</option>`).join('')}</select></div>
        </div>`;
}

// A small dialog to pick the quarter a return is for, and a note. Resolves to { period_end, notes } or null.
function vatAskQuarter({ title, lead, ok, period_end, notes }) {
  return new Promise(resolve => {
    const t = today(), start = period_end || vatDefaultQuarter();
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open';
    overlay.id = 'vatAskModal';
    overlay.innerHTML = `<div class="modal" style="max-width:440px" role="dialog" aria-modal="true" aria-labelledby="vatAskTitle">
      <div class="modal-header"><h2 id="vatAskTitle">${esc(title)}</h2><button type="button" class="modal-close" aria-label="Close" data-x>✕</button></div>
      <div class="vat-ask">
        <p class="vat-ask-lead">${esc(lead)}</p>
        ${vatQuarterFields(start)}
        <p class="vat-ask-says" id="vatAskSays" aria-live="polite"></p>
        <div class="form-group"><label for="vatAskNotes">Note (optional)</label><input id="vatAskNotes" class="form-control" maxlength="500" autocomplete="off" value="${esc(notes || '')}"></div>
        <div class="vat-ask-acts"><button type="button" class="btn btn-ghost" data-x>Cancel</button><button type="button" class="btn btn-primary" id="vatAskOk">${esc(ok)}</button></div>
      </div>
    </div>`;
    document.body.appendChild(overlay);
    const el = id => overlay.querySelector('#' + id);
    const chosen = () => vatMonthEnd(+el('vatAskYear').value, +el('vatAskMonth').value);
    const say = () => {
      const end = chosen(), future = end > t;
      el('vatAskSays').textContent = future ? 'That quarter has not ended yet.' : `That is the quarter ${vatPeriodLabel(end)}.`;
      el('vatAskSays').classList.toggle('is-bad', future);
      el('vatAskOk').disabled = future;
    };
    let done = false;
    const close = val => { if (done) return; done = true; overlay.remove(); resolve(val); };
    // Esc closes the dialog by taking "open" off it: that is a Cancel
    new MutationObserver(() => { if (!overlay.classList.contains('open')) close(null); }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
    overlay.addEventListener('click', e => { if (e.target === overlay || e.target.closest('[data-x]')) close(null); });
    el('vatAskMonth').onchange = say; el('vatAskYear').onchange = say;
    el('vatAskOk').onclick = () => close({ period_end: chosen(), notes: el('vatAskNotes').value.trim() });
    el('vatAskNotes').addEventListener('keydown', e => { if (e.key === 'Enter' && !el('vatAskOk').disabled) el('vatAskOk').click(); });
    say();
    el('vatAskMonth').focus();
  });
}

// A quarter typed in by hand, for when there is no receipt to hand: the quarter, the
// figures off the return, and the day it was sent if that is known. `row` is a typed-in
// return to put right; `like` is a return of the business the new one belongs to.
function vatTypeIn({ like, period_end, row } = {}) {
  if (document.getElementById('vatTypeModal')) return;
  const t = today(), start = (row && row.period_end) || period_end || vatDefaultQuarter();
  const b = (row && row.boxes) || {};
  const field = (k, label) => `<div class="form-group"><label for="vatBox${k}">${label} <small>box ${k}</small></label>
        <input id="vatBox${k}" class="form-control" type="text" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${typeof b[k] === 'number' ? b[k].toFixed(2) : ''}"></div>`;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay open';
  overlay.id = 'vatTypeModal';
  overlay.innerHTML = `<div class="modal" style="max-width:520px" role="dialog" aria-modal="true" aria-labelledby="vatTypeTitle">
    <div class="modal-header"><h2 id="vatTypeTitle">${row ? 'Edit this return' : 'Type a quarter in'}</h2><button type="button" class="modal-close" aria-label="Close" data-x>✕</button></div>
    <form class="vat-ask vat-type" novalidate>
      <p class="vat-ask-lead">${row ? 'These figures were typed in by hand. Put right whatever is wrong.' : 'For a quarter with no receipt to hand. Copy the figures off the return. The receipt can be added to it later.'}</p>
      ${vatQuarterFields(start)}
      <p class="vat-ask-says" id="vatAskSays" aria-live="polite"></p>
      <div class="vat-type-grid">${field(1, 'VAT on sales')}${field(4, 'VAT reclaimed')}${field(6, 'Sales before VAT')}${field(7, 'Purchases before VAT')}</div>
      <p class="vat-type-net" id="vatTypeNet" aria-live="polite"></p>
      <details class="vat-type-more"${[2, 8, 9].some(k => b[k]) ? ' open' : ''}><summary>Other boxes, usually nil</summary>
        <div class="vat-type-grid">${field(2, 'VAT on goods bought from the EU')}${field(8, 'Goods supplied to the EU')}${field(9, 'Goods bought from the EU')}</div>
        <p class="vat-type-hint">These are for goods moving between Northern Ireland and the EU. Leave them empty when the return shows nil.</p>
      </details>
      <div class="vat-type-grid">
        <div class="form-group"><label for="vatTypeSent">Sent to HMRC on <small>optional</small></label><input type="date" id="vatTypeSent" class="form-control" max="${t}" value="${row && row.submitted_at ? esc(row.submitted_at.slice(0, 10)) : ''}"></div>
        <div class="form-group"><label for="vatAskNotes">Note <small>optional</small></label><input id="vatAskNotes" class="form-control" maxlength="500" autocomplete="off" value="${esc((row && row.notes) || '')}"></div>
      </div>
      <p class="vat-type-err" id="vatTypeErr" role="alert" hidden></p>
      <div class="vat-ask-acts"><button type="button" class="btn btn-ghost" data-x>Cancel</button><button type="submit" class="btn btn-primary" id="vatTypeOk">${row ? 'Save' : 'Save the quarter'}</button></div>
    </form>
  </div>`;
  document.body.appendChild(overlay);
  const el = id => overlay.querySelector('#' + id);
  // "1,250.00" or "£1,250.00" -> 1250; nothing typed -> null; anything else -> NaN
  const amount = v => { const raw = String(v).replace(/[£,\s]/g, ''); if (!raw) return null; const n = Number(raw); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
  const chosen = () => vatMonthEnd(+el('vatAskYear').value, +el('vatAskMonth').value);
  let busy = false;
  const say = () => {
    const end = chosen(), future = end > t;
    el('vatAskSays').textContent = future ? 'That quarter has not ended yet.' : `That is the quarter ${vatPeriodLabel(end)}.`;
    el('vatAskSays').classList.toggle('is-bad', future);
    el('vatTypeOk').disabled = future || busy;
  };
  const sum = () => {
    const sales = amount(el('vatBox1').value), back = amount(el('vatBox4').value), eu = amount(el('vatBox2').value) || 0;
    const net = typeof sales === 'number' && typeof back === 'number' && !Number.isNaN(sales) && !Number.isNaN(back) ? vatNet({ boxes: { 3: sales + eu, 4: back } }) : null;
    el('vatTypeNet').textContent = !net ? '' : net.kind === 'pay' ? `That is ${vatMoney(net.amount)} to pay HMRC.` : net.kind === 'refund' ? `That is a refund of ${vatMoney(net.amount)} from HMRC.` : 'That is nothing to pay.';
  };
  const fail = (msg, at) => { el('vatTypeErr').textContent = msg; el('vatTypeErr').hidden = false; if (at) { if (el(at).closest('details')) el(at).closest('details').open = true; el(at).focus(); } };
  let done = false;
  const close = () => { if (done) return; done = true; overlay.remove(); };
  // Esc closes the dialog by taking "open" off it. A click outside does not: the figures typed so far would be lost.
  new MutationObserver(() => { if (!overlay.classList.contains('open')) close(); }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
  overlay.addEventListener('click', e => { if (e.target.closest('[data-x]')) close(); });
  el('vatAskMonth').onchange = say; el('vatAskYear').onchange = say;
  for (const k of [1, 2, 4]) el('vatBox' + k).addEventListener('input', sum);
  overlay.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy || el('vatTypeOk').disabled) return;
    el('vatTypeErr').hidden = true;
    const end = chosen(), boxes = {};
    for (const k of [1, 4, 6, 7, 2, 8, 9]) {
      const n = amount(el('vatBox' + k).value);
      if (Number.isNaN(n)) return fail(`Box ${k} is not an amount. Type it in pounds and pence, like 1250.00.`, 'vatBox' + k);
      if (n !== null) boxes[k] = n;
    }
    if (boxes[1] === undefined) return fail('Type in the VAT on sales (box 1). Use 0 if there was none.', 'vatBox1');
    if (boxes[4] === undefined) return fail('Type in the VAT reclaimed (box 4). Use 0 if there was none.', 'vatBox4');
    const sent_on = el('vatTypeSent').value, notes = el('vatAskNotes').value.trim();
    if (sent_on && (sent_on <= end || sent_on > t)) return fail('The day it was sent to HMRC must be after the quarter ended, and not after today.', 'vatTypeSent');
    busy = true; say();
    const body = { period_end: end, boxes, sent_on, notes };
    const res = await fetch(row ? `/api/vat-returns/${row.id}` : '/api/vat-returns', { method: row ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(row ? body : { ...body, typed: true, like_id: like || undefined }) }).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    busy = false; say();
    if (!res || !res.ok) return fail(out.error || 'Could not save. Try again.');
    close();
    const what = vatNetWords(vatNet(out));
    showToast(row ? (end !== row.period_end ? `Moved to ${vatPeriodLabel(end)}` : 'Saved')
      : `Stored ${vatPeriodLabel(out.period_end)}${what ? ', ' + what : ''}.` + (out.ticked && currentUser?.role === 'admin' ? ' Its VAT deadline on the Companies page is ticked off too.' : ''), 'success', row ? undefined : 6000);
    _vat.fresh = out.id;
    loadVatPage();
  });
  say(); sum();
  el(row ? 'vatBox1' : 'vatAskMonth').focus();
}

async function vatEdit(id) {
  const r = _vat.rows.find(x => x.id === id);
  if (!r) return;
  if (!r.file_name) { vatTypeIn({ row: r }); return; }
  const pick = await vatAskQuarter({ title: 'Edit this return', lead: 'Change the quarter it is filed under, or its note. The stored receipt stays as it is.', ok: 'Save', period_end: r.period_end, notes: r.notes });
  if (!pick || (pick.period_end === r.period_end && pick.notes === (r.notes || ''))) return;
  const res = await fetch(`/api/vat-returns/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pick) }).catch(() => null);
  if (!res || !res.ok) { const e = res ? await res.json().catch(() => ({})) : {}; showToast(e.error || 'Could not save', 'error', 6000); return; }
  showToast(pick.period_end !== r.period_end ? `Moved to ${vatPeriodLabel(pick.period_end)}` : 'Note saved', 'success');
  _vat.fresh = id;
  loadVatPage();
}

async function vatRemove(id) {
  const r = _vat.rows.find(x => x.id === id);
  if (!r || !await showConfirm(r.file_name ? `Remove the VAT return for ${vatPeriodLabel(r.period_end)}? Its stored receipt is deleted.` : `Remove the VAT return for ${vatPeriodLabel(r.period_end)}? The figures typed in for it are deleted.`)) return;
  const res = await fetch(`/api/vat-returns/${id}`, { method: 'DELETE' }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not remove it. Try again.', 'error'); return; }
  showToast(`Removed the return for ${vatPeriodLabel(r.period_end)}`, 'success');
  loadVatPage();
}

async function vatCopy(id) {
  const r = _vat.rows.find(x => x.id === id);
  if (!r || !r.receipt_id) return;
  try { await navigator.clipboard.writeText(r.receipt_id); showToast('Receipt ID copied', 'success', 2500); }
  catch { showToast('Could not copy. Select the receipt ID and copy it by hand.', 'error'); }
}

// A receipt dropped anywhere on the VAT returns tab
const vatOnPage = () => !!document.getElementById('page-vat')?.classList.contains('active');
document.addEventListener('dragover', e => {
  if (!vatOnPage() || !e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  document.getElementById('vatDrop')?.classList.add('is-over');
});
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.getElementById('vatDrop')?.classList.remove('is-over'); });
document.addEventListener('drop', e => {
  if (!vatOnPage() || !e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault();
  document.getElementById('vatDrop')?.classList.remove('is-over');
  if (document.querySelector('.modal-overlay.open')) return;
  vatTakeFiles(e.dataTransfer.files);
});

// ─── COMPANIES (admin) ────────────────────────────────────────────────────────
// The owner's companies and when each one's confirmation statement and accounts are due
// at Companies House. The dates are read from Companies House by the server; this page
// asks for a fresh read when what it holds is more than half a day old.
let _companies = [], _coEditId = null, _coByHand = false, _coRefreshing = false;
let _coEditCode = '', _coShown = {}, _coOwner = { has: false, shown: null, editing: false };
// The numbers and codes kept on each company. The authentication code stays hidden until asked for.
const CO_DETAILS = [
  ['utr', 'Corporation Tax UTR', '10 digits, on HMRC letters'],
  ['vat_number', 'VAT number', 'If VAT registered'],
  ['paye_ref', 'PAYE reference', 'If it runs payroll, e.g. 123/AB45678'],
  ['accounts_office_ref', 'Accounts Office reference', 'For paying PAYE to HMRC'],
  ['gateway_id', 'HMRC user ID', 'Government Gateway ID, never the password'],
  ['accountant', 'Who files it', 'Accountant or person'],
];
const coCopy = (text, what) => navigator.clipboard?.writeText(text).then(() => showToast(`${what} copied`, 'success')).catch(() => {});
const CO_SOON_DAYS = 30;        // a deadline this close is flagged, on the page and on the menu
const CO_STALE_MS = 12 * 3600 * 1000;

const coDaysLeft = iso => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.parse(new Date().toLocaleDateString('en-CA') + 'T00:00:00Z')) / 86400000);
const coWhen = days => days < -1 ? `${-days} days overdue` : days === -1 ? '1 day overdue' : days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow'
  : days <= 90 ? `In ${days} days` : `In about ${Math.round(days / 30.4)} months`;
const coState = days => (days < 0 ? 'late' : days <= CO_SOON_DAYS ? 'soon' : 'ok');
// Every deadline of every company, soonest first
const CO_HMRC = { ct_pay: 'Pay corporation tax', ct_return: 'File tax return', vat: 'VAT return' };
const CO_VAT = { '': 'Not VAT registered', 1: 'Quarters ending Mar, Jun, Sep, Dec', 2: 'Quarters ending Jan, Apr, Jul, Oct', 3: 'Quarters ending Feb, May, Aug, Nov', monthly: 'Every month' };
const coDeadlines = list => list.flatMap(c => [
  c.statement_due && { company: c, what: 'Confirmation statement', due: c.statement_due },
  c.accounts_due && { company: c, what: 'Accounts', due: c.accounts_due },
  ...(c.hmrc || []).map(h => ({ company: c, what: CO_HMRC[h.kind], due: h.due })),
].filter(Boolean)).map(d => ({ ...d, days: coDaysLeft(d.due) })).sort((a, b) => a.days - b.days);

function coSetBadge(list) {
  const n = coDeadlines(list).filter(d => d.days <= CO_SOON_DAYS).length;
  const el = document.getElementById('companiesNavBadge');
  if (el) { el.textContent = n || ''; el.classList.toggle('hidden', !n); el.title = n ? `${n} filing${n > 1 ? 's' : ''} overdue or due within ${CO_SOON_DAYS} days` : ''; }
}
// On sign-in: the menu shows a count when a filing is close, without opening the page
async function refreshCompaniesBadge() {
  if (currentUser?.role !== 'admin') return;
  const res = await fetch('/api/companies').catch(() => null);
  if (res && res.ok) coSetBadge(await res.json());
}

async function loadCompaniesPage() {
  const box = document.getElementById('companiesBody');
  if (!box) return;
  if (!box.innerHTML) box.innerHTML = '<div class="skeleton" style="height:320px;border-radius:6px"></div>';
  const res = await fetch('/api/companies').catch(() => null);
  if (!res || !res.ok) { box.innerHTML = '<div class="card co-card"><div class="ep-empty">Could not load your companies. Try again in a moment.</div></div>'; return; }
  _companies = await res.json();
  const own = await fetch('/api/company-owner').catch(() => null);
  if (own && own.ok) _coOwner.has = (await own.json()).has_personal_code;
  renderCompanies();
  // Dates older than half a day are read again from Companies House, quietly
  const stale = _companies.some(c => c.company_number && (!c.checked_at || Date.now() - Date.parse(c.checked_at) > CO_STALE_MS));
  if (stale && !_coRefreshing) coRefresh(true);
}

function renderCompanies() {
  const box = document.getElementById('companiesBody');
  if (!box) return;
  const list = _companies, deadlines = coDeadlines(list), next = deadlines[0];
  coSetBadge(list);
  const chip = d => `<span class="co-chip is-${coState(d.days)}">${coWhen(d.days)}</span>`;
  const due = (c, label, date, basis) => `<div class="co-due">
      <span class="co-due-lbl">${label}${basis ? `<small>${basis}</small>` : ''}</span>
      ${date ? `<strong>${fmtDateShort(date)}</strong>${chip({ days: coDaysLeft(date) })}`
        : `<strong class="co-none">${c.company_number ? 'None shown' : 'Not set'}</strong>`}
    </div>`;
  // An HMRC deadline has a tick: nobody can look up whether it was paid or filed
  const hmrcRow = (c, h) => `<div class="co-due">
      <span class="co-due-lbl">${CO_HMRC[h.kind]}<small>${h.kind === 'vat' ? 'Period' : 'Year'} to ${fmtDateShort(h.period_end)}</small></span>
      <strong>${fmtDateShort(h.due)}</strong>${chip({ days: coDaysLeft(h.due) })}
      <button class="co-tick" onclick="coDone(${c.id}, '${h.kind}', '${h.due}')" title="Tick when this is ${h.kind === 'ct_pay' ? 'paid' : 'filed'}: the next one then shows" aria-label="Mark ${CO_HMRC[h.kind]} due ${fmtDateShort(h.due)} as done">✓</button>
    </div>`;
  // Reference numbers, folded away until wanted. Click a value to copy it.
  const refs = c => {
    const have = CO_DETAILS.filter(([k]) => (c.details || {})[k]), n = have.length + (c.has_auth_code ? 1 : 0);
    if (!n) return `<button type="button" class="co-refs-add" onclick="coEdit(${c.id})">+ Add UTR, VAT number and codes</button>`;
    const code = _coShown[c.id];
    return `<details class="co-refs"${_coShown[c.id] !== undefined || _coRefsOpen[c.id] ? ' open' : ''} ontoggle="_coRefsOpen[${c.id}] = this.open">
      <summary>Numbers and codes <span>${n}</span></summary>
      ${have.map(([k, label]) => `<div class="co-ref"><span>${label}</span><button type="button" class="co-ref-val" title="Copy" onclick="coCopy(${esc(JSON.stringify(c.details[k]))}, ${esc(JSON.stringify(label))})">${esc(c.details[k])}</button></div>`).join('')}
      ${c.has_auth_code ? `<div class="co-ref"><span>Authentication code</span>${code !== undefined
        ? `<span><button type="button" class="co-ref-val" title="Copy" onclick="coCopy(${esc(JSON.stringify(code))}, 'Authentication code')">${esc(code)}</button> <button type="button" class="co-link" onclick="delete _coShown[${c.id}]; renderCompanies()">Hide</button></span>`
        : `<span>•••••• <button type="button" class="co-link" onclick="coShowCode(${c.id})">Show</button></span>`}</div>` : ''}
    </details>`;
  };
  const allDue = c => [c.statement_due, c.accounts_due, ...(c.hmrc || []).map(h => h.due)].filter(Boolean).map(coDaysLeft);
  const worst = c => { const d = allDue(c); return d.length ? coState(Math.min(...d)) : 'none'; };
  const card = c => c.id === _coEditId ? `
    <div class="co-item co-item--edit">
      ${c.company_number ? `<div class="co-name">${esc(c.name)}</div>` : `
      <label class="co-field">Company name<input class="form-control" id="coEditName" value="${esc(c.name)}" maxlength="160"></label>
      <label class="co-field">Confirmation statement due<input class="form-control" type="date" id="coEditStatement" value="${c.statement_due || ''}"></label>
      <label class="co-field">Accounts due<input class="form-control" type="date" id="coEditAccounts" value="${c.accounts_due || ''}"></label>`}
      <label class="co-field co-field--wide">VAT returns<select class="form-control" id="coEditVat">${Object.entries(CO_VAT).map(([k, v]) => `<option value="${k}"${String(c.vat || '') === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      ${CO_DETAILS.map(([k, label, hint]) => `<label class="co-field">${label}<input class="form-control" id="coEdit_${k}" value="${esc((c.details || {})[k] || '')}" maxlength="120" placeholder="${hint}" autocomplete="off"></label>`).join('')}
      <label class="co-field">Companies House authentication code<input class="form-control" id="coEdit_auth_code" value="${esc(_coEditCode)}" maxlength="20" placeholder="6 characters, for filing at Companies House" autocomplete="off"></label>
      <label class="co-field co-field--wide">Note<input class="form-control" id="coEditNotes" value="${esc(c.notes || '')}" maxlength="500" placeholder="Anything else worth remembering"></label>
      <span class="sp-row-btns"><button class="btn btn-ghost btn-sm" onclick="coEdit(null)">Cancel</button><button class="btn btn-primary btn-sm" onclick="coSave(${c.id})">Save</button></span>
    </div>` : `
    <div class="co-item is-${worst(c)}">
      <div class="co-name">${esc(c.name)}
        <small>${c.company_number ? esc(c.company_number) : 'Kept by hand'}${c.status && !/^active$/i.test(c.status) ? ` · <span class="co-warn">${esc(c.status)}</span>` : ''}</small>
      </div>
      <div class="co-dues">
        ${due(c, 'Confirmation statement', c.statement_due, '')}
        ${due(c, 'Accounts', c.accounts_due, c.accounts_made_up_to ? `Year to ${fmtDateShort(c.accounts_made_up_to)}` : '')}
      </div>
      ${(c.hmrc || []).length ? `<div class="co-group">HMRC <span>worked out from the year end; tick each when done</span></div>
      <div class="co-dues co-dues--hmrc">${c.hmrc.map(h => hmrcRow(c, h)).join('')}</div>` : ''}
      ${refs(c)}
      ${c.notes ? `<p class="co-note">${esc(c.notes)}</p>` : ''}
      <div class="co-actions">
        ${c.url ? `<a class="co-link" href="${esc(c.url)}" target="_blank" rel="noopener" title="Open this company on Companies House, where the filings are made">Open on Companies House ↗</a>` : '<span></span>'}
        <span class="sp-row-btns">${c.can_undo ? `<button class="btn btn-ghost btn-sm" onclick="coUndo(${c.id})" title="Take back the last tick on this company">Undo tick</button>` : ''}<button class="btn btn-ghost btn-sm" onclick="coEdit(${c.id})">Edit</button>
          <button class="btn btn-ghost btn-sm ep-danger" onclick="coDelete(${c.id}, ${esc(JSON.stringify(c.name))})" aria-label="Remove ${esc(c.name)}">×</button></span>
      </div>
    </div>`;

  // Companies in the order of their nearest deadline; one with no dates goes last
  const nearest = c => Math.min(...allDue(c), Infinity);
  const sorted = [...list].sort((a, b) => nearest(a) - nearest(b) || a.name.localeCompare(b.name));
  const checked = list.map(c => c.checked_at).filter(Boolean).sort()[0];
  const late = deadlines.filter(d => d.days < 0).length, soon = deadlines.filter(d => d.days >= 0 && d.days <= CO_SOON_DAYS).length;

  box.innerHTML = `
    <section class="card co-card">
      <header class="sp-head">
        <div>
          <div class="sp-eyebrow">Next filing due</div>
          ${next ? `<div class="co-next is-${coState(next.days)}">${fmtDateShort(next.due)}</div>
          <div class="sp-sub">${esc(next.what)} for ${esc(next.company.name)} · ${coWhen(next.days).toLowerCase()}</div>`
            : `<div class="co-next">Nothing yet</div><div class="sp-sub">${list.length ? 'None of your companies has a date' : 'Add your first company below'}</div>`}
        </div>
        <div class="co-head-side">
          <div class="co-counts">${late ? `<span class="co-chip is-late">${late} overdue</span>` : ''}${soon ? `<span class="co-chip is-soon">${soon} due within ${CO_SOON_DAYS} days</span>` : ''}${list.length && !late && !soon ? '<span class="co-chip is-ok">Nothing due soon</span>' : ''}</div>
          ${list.some(c => c.company_number) ? `<button class="btn btn-sm" onclick="coRefresh()" ${_coRefreshing ? 'disabled' : ''}>${_coRefreshing ? 'Checking…' : 'Check for updates'}</button>` : ''}
        </div>
      </header>

      <div class="co-owner">
        <span class="co-owner-lbl">Your Companies House personal code<small>The same for every company you are a director of</small></span>
        ${_coOwner.editing ? `<input class="form-control" id="coOwnerCode" value="${esc(_coOwner.shown || '')}" maxlength="40" placeholder="11 characters" autocomplete="off">
          <span class="sp-row-btns"><button class="btn btn-ghost btn-sm" onclick="_coOwner.editing = false; renderCompanies()">Cancel</button><button class="btn btn-primary btn-sm" onclick="coOwnerSave()">Save</button></span>`
          : !_coOwner.has ? `<button class="btn btn-sm" onclick="coOwnerEdit()">Add it</button>`
          : _coOwner.shown ? `<span class="co-owner-val"><button type="button" class="co-ref-val" title="Copy" onclick="coCopy(${esc(JSON.stringify(_coOwner.shown))}, 'Personal code')">${esc(_coOwner.shown)}</button> <button type="button" class="co-link" onclick="_coOwner.shown = null; renderCompanies()">Hide</button> · <button type="button" class="co-link" onclick="coOwnerEdit()">Change</button></span>`
          : `<span class="co-owner-val">••••••••••• <button type="button" class="co-link" onclick="coOwnerShow()">Show</button></span>`}
      </div>

      <h3 class="sp-title">Your companies <span class="co-n">${list.length || ''}</span></h3>
      <div class="co-list">${sorted.map(card).join('') || '<div class="ep-empty">No companies yet. Add one by its company number and the dates fill in from Companies House.</div>'}</div>

      ${_coByHand ? `<div class="co-add co-add--hand">
        <input class="form-control" id="coNewName" maxlength="160" placeholder="Company name">
        <label class="co-field">Confirmation statement due<input class="form-control" type="date" id="coNewStatement"></label>
        <label class="co-field">Accounts due<input class="form-control" type="date" id="coNewAccounts"></label>
        <button class="btn btn-primary" onclick="coAdd()">Add company</button>
      </div>` : `<div class="co-add">
        <input class="form-control" id="coNewNumber" maxlength="12" placeholder="Company number, e.g. 01234567" onkeydown="if(event.key==='Enter')coAdd()">
        <button class="btn btn-primary" id="coAddBtn" onclick="coAdd()">Add company</button>
      </div>`}
      <p class="sp-foot">${_coByHand ? 'For a company that is not on Companies House.' : 'Companies House dates update by themselves after you file. HMRC dates are worked out, so tick them off yourself; turn on VAT with Edit. Numbers and codes are stored encrypted; keep passwords in a password manager, not here.'}
        <button type="button" class="co-link" onclick="_coByHand = !_coByHand; renderCompanies()">${_coByHand ? 'Add by company number instead' : 'Add one by hand'}</button>${checked ? ` · Checked ${new Date(checked).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''} · Only admins see this page.</p>
    </section>`;
}

async function coAdd() {
  const val = id => document.getElementById(id)?.value.trim() || '';
  const body = _coByHand ? { name: val('coNewName'), statement_due: val('coNewStatement'), accounts_due: val('coNewAccounts') } : { company_number: val('coNewNumber') };
  if (!(_coByHand ? body.name : body.company_number)) { showToast(_coByHand ? 'Enter the company name' : 'Enter the company number', 'error'); return; }
  const btn = document.getElementById('coAddBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Looking it up…'; }
  const res = await fetch('/api/companies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  const out = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(out.error || 'Could not add the company', 'error'); if (btn) { btn.disabled = false; btn.textContent = 'Add company'; } return; }
  showToast(`${out.name} added`, 'success');
  _coByHand = false;
  loadCompaniesPage();
}
let _coRefsOpen = {};
const coSecret = async url => { const res = await fetch(url).catch(() => null); if (!res || !res.ok) { showToast('Could not fetch it', 'error'); return null; } return res.json(); };
// Edit opens with the authentication code filled in, so saving without touching it keeps it
async function coEdit(id) {
  const c = _companies.find(x => x.id === id);
  _coEditCode = c && c.has_auth_code ? ((await coSecret(`/api/companies/${id}/auth-code`)) || {}).auth_code || '' : '';
  _coEditId = id; renderCompanies();
}
async function coShowCode(id) { const out = await coSecret(`/api/companies/${id}/auth-code`); if (out) { _coShown[id] = out.auth_code; renderCompanies(); } }
async function coOwnerShow() { const out = await coSecret('/api/company-owner?show=1'); if (out) { _coOwner.shown = out.personal_code; renderCompanies(); } }
async function coOwnerEdit() {
  if (_coOwner.has && !_coOwner.shown) { const out = await coSecret('/api/company-owner?show=1'); if (!out) return; _coOwner.shown = out.personal_code; }
  _coOwner.editing = true; renderCompanies();
}
async function coOwnerSave() {
  const code = document.getElementById('coOwnerCode').value.trim();
  if (await spSend('PUT', '/api/company-owner', { personal_code: code })) { _coOwner = { has: !!code, shown: null, editing: false }; renderCompanies(); showToast(code ? 'Personal code saved' : 'Personal code removed', 'success'); }
}
async function coSave(id) {
  const val = elId => document.getElementById(elId)?.value.trim() || '';
  if (await spSend('PUT', `/api/companies/${id}`, { name: val('coEditName'), statement_due: val('coEditStatement'), accounts_due: val('coEditAccounts'), notes: val('coEditNotes'), vat: val('coEditVat'),
    details: Object.fromEntries([...CO_DETAILS.map(([k]) => k), 'auth_code'].map(k => [k, val('coEdit_' + k)])) })) { _coEditId = null; _coEditCode = ''; delete _coShown[id]; loadCompaniesPage(); }
}
async function coDone(id, kind, due) {
  if (!await showConfirm(`${kind === 'ct_pay' ? 'Corporation tax' : kind === 'vat' ? 'VAT return' : 'Company tax return'} due ${fmtDateShort(due)}: mark it as ${kind === 'ct_pay' ? 'paid' : 'filed'}? The next one will show instead.`)) return;
  if (await spSend('POST', `/api/companies/${id}/done`, { kind, due })) loadCompaniesPage();
}
async function coUndo(id) { if (await spSend('DELETE', `/api/companies/${id}/done`)) loadCompaniesPage(); }
async function coDelete(id, name) {
  if (!await showConfirm(`Remove ${name} from your list? Nothing changes at Companies House.`)) return;
  if (await spSend('DELETE', `/api/companies/${id}`)) loadCompaniesPage();
}
// quiet: the page's own top-up, which says nothing unless it is asked to
async function coRefresh(quiet) {
  if (_coRefreshing) return;
  _coRefreshing = true; if (!quiet) renderCompanies();
  const res = await fetch('/api/companies/refresh', { method: 'POST' }).catch(() => null);
  const out = res && res.ok ? await res.json().catch(() => null) : null;
  _coRefreshing = false;
  if (!quiet) showToast(!out ? 'Companies House could not be reached' : out.failed ? `${out.updated} updated, ${out.failed} could not be read` : 'Dates are up to date', out && !out.failed ? 'success' : 'error');
  const list = await fetch('/api/companies').catch(() => null);
  if (list && list.ok) { _companies = await list.json(); if (_coEditId === null) renderCompanies(); else coSetBadge(_companies); }
}

// What each page fetches to show itself. Used when it is opened and to keep it up to date.
const PAGE_LOADERS = {
  dashboard: () => loadDashboard(),
  tracking: () => { if (document.getElementById('trackEmp')?.value) loadEmployeeRecords(); },
  employees: () => loadEmpTable(),
  admins: () => loadAdmins(),
  calendar: () => loadCalendar(),
  salary: () => loadSalaryPage(),
  hotels: () => loadHotelExpenses(),
  expenses: () => loadExpenses(),
  subscriptions: () => loadSubscriptions(),
  portfolio: () => loadPortfolio(),
  deals: () => loadDeals(),
  spending: () => loadSpendingPage(),
  vat: () => loadVatPage(),
  companies: () => loadCompaniesPage(),
  employee: () => { if (_profileEmpId) openEmployeeProfile(_profileEmpId); },
};

// ── Staying up to date while colleagues work ──
// Several people use the tracker at once. The open page fetches itself again when you
// come back to the tab, and every couple of minutes while you are not using it, so a
// colleague's changes appear without reloading. It never refreshes under you: not while
// a dialog is open, you are typing or editing a cell, or you used the page in the last minute.
let _lastPageRefresh = Date.now(), _lastUserActivity = Date.now();
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, () => { _lastUserActivity = Date.now(); }, { passive: true }));
function pageRefreshIsSafe() {
  if (document.hidden || !currentUser || currentUser.role === 'employee') return false;
  if (document.querySelector('.modal-overlay.open, #empDrawer.open')) return false;
  const a = document.activeElement;
  if (a && (a.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName))) return false;
  if (document.querySelector('.page.active td input, .page.active td select, .page.active td textarea')) return false; // an inline edit
  return true;
}
function refreshActivePage() {
  const page = document.querySelector('.page.active')?.id.replace('page-', '');
  if (!page || !PAGE_LOADERS[page] || !pageRefreshIsSafe()) return;
  _lastPageRefresh = Date.now();
  // What this sign-in may open is read again first: a page the admin has just switched off
  // is left for the dashboard, not asked for again
  refreshAccess().then(moved => {
    const now = document.querySelector('.page.active')?.id.replace('page-', '');
    if (!moved && now && PAGE_LOADERS[now] && canOpen(now)) PAGE_LOADERS[now]();
  });
  if (typeof refreshNotifBadge === 'function' && document.getElementById('notifBellWrap')?.style.display === 'block') refreshNotifBadge();
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() - _lastPageRefresh > 15000) refreshActivePage();
});
setInterval(() => {
  if (Date.now() - _lastUserActivity > 60000 && Date.now() - _lastPageRefresh > 120000) refreshActivePage();
}, 20000);

// ─── EMPLOYEES ───────────────────────────────────────────────────────────────
async function loadEmployees() {
  const res = await fetch('/api/employees');
  const raw = await res.json();
  employees = Array.isArray(raw) ? raw : [];
  ['trackEmp', 'calEmpFilter'].forEach(id => {
    const sel = document.getElementById(id);
    const prev = sel.value;
    if (id === 'trackEmp') sel.innerHTML = '<option value="">Choose a person</option>';
    else sel.innerHTML = '<option value="">Everyone</option>';
    employees.forEach(e => {
      const opt = document.createElement('option');
      opt.value = e.id; opt.textContent = e.name; sel.appendChild(opt);
    });
    if (prev) sel.value = prev;
  });
}

// Employees page filters: department chip, type and status switches, search.
const _empFilter = { dept: '', type: '', status: 'active', view: 'dept' };

async function loadEmpTable() {
  const res = await fetch('/api/employees/all');
  allEmployeesData = await res.json();
  const active = allEmployeesData.filter(e => e.active);
  const payroll = active.filter(e => e.employment_type === 'payroll').length;
  const sub = document.getElementById('empSub');
  if (sub) sub.innerHTML = `<strong>${active.length}</strong> active · ${payroll} payroll · ${active.length - payroll} self-employed` +
    (allEmployeesData.length > active.length ? ` · ${allEmployeesData.length - active.length} left` : '');
  renderEmpTable();
  // Someone's own page is open: show their saved changes there too
  if (_profileMode === 'page' && _profileEmpId && document.getElementById('page-employee')?.classList.contains('active')) openEmployeeProfile(_profileEmpId);
}

// Everyone in one list, highest salary first (compared in GBP, so ₱ and AED rank fairly)
const gbpSalary = e => salFxToGBP(parseFloat(e.annual_salary) || 0, e.currency || 'GBP');
const EMP_TABLE_HEAD = '<tr><th>Name</th><th>Department</th><th>Type</th><th class="dt-r">Salary</th><th>Started</th><th>Status</th><th></th></tr>';
function restoreEmpTableHead() {
  const head = document.querySelector('#page-employees .emp-table thead');
  if (head && head.dataset.view !== 'dept') { head.innerHTML = EMP_TABLE_HEAD; head.dataset.view = 'dept'; }
}
// Which of the two layouts is on the page: the department boxes, or the one list by salary
function empShowLayout(view) {
  document.getElementById('empBoxes')?.classList.toggle('hidden', view !== 'dept');
  document.getElementById('empListCard')?.classList.toggle('hidden', view === 'dept');
}
function renderEmpSalaryList(base) {
  empShowLayout('salary');
  const list = base.filter(e => !_empFilter.dept || (e.department || 'No department') === _empFilter.dept)
    .sort((a, b) => gbpSalary(b) - gbpSalary(a) || a.name.localeCompare(b.name));
  const head = document.querySelector('#page-employees .emp-table thead');
  if (head) { head.innerHTML = '<tr><th class="dt-c">#</th><th>Name</th><th>Department</th><th>Type</th><th class="dt-r">Salary</th><th class="dt-r">In GBP</th><th class="dt-r">Monthly (GBP)</th></tr>'; head.dataset.view = 'salary'; }
  const tbody = document.getElementById('empTable');
  if (!list.length) { tbody.innerHTML = '<tr><td colspan="7"><div class="emp-empty">Nobody matches these filters.</div></td></tr>'; return; }
  const total = list.reduce((a, e) => a + gbpSalary(e), 0);
  tbody.innerHTML = `<tr class="emp-group emp-sal-total"><td colspan="5">${list.length} ${list.length === 1 ? 'person' : 'people'}, all salaries together</td>
      <td class="dt-r">${poundsWhole(total)}</td><td class="dt-r">${poundsWhole(total / 12)}</td></tr>` +
    list.map((emp, i) => `<tr class="emp-row${emp.active ? '' : ' is-left'}" onclick="openEmployeeProfile(${emp.id})">
      <td class="dt-c emp-rank">${i + 1}</td>
      <td><div class="emp-name-cell"><span class="emp-avatar">${esc(empInitials(emp.name))}</span>
        <span><span class="emp-name">${esc(emp.name)}</span><small>${esc(emp.job_title || '')}</small></span></div></td>
      <td>${esc(emp.department || '—')}</td>
      <td>${emp.employment_type === 'self_employed' ? 'Self-employed' : 'Payroll'}${emp.currency && emp.currency !== 'GBP' ? ` <span class="es-cur">${esc(emp.currency)}</span>` : ''}</td>
      <td class="dt-r emp-sal">${emp.annual_salary > 0 ? fmtMoney(emp.annual_salary, emp.currency).replace(/\.00$/, '') : '—'}</td>
      <td class="dt-r">${emp.annual_salary > 0 ? poundsWhole(gbpSalary(emp)) : '—'}</td>
      <td class="dt-r emp-muted">${emp.annual_salary > 0 ? poundsWhole(gbpSalary(emp) / 12) : '—'}</td>
    </tr>`).join('');
}

function setEmpFilter(key, value) {
  _empFilter[key] = value;
  renderEmpTable();
}

function filterEmpTable() {
  renderEmpTable();
}

function renderEmpTable() {
  const search = (document.getElementById('empSearch')?.value || '').trim().toLowerCase();
  const byStatus = e => !_empFilter.status || (_empFilter.status === 'active' ? e.active : !e.active);
  const byType = e => !_empFilter.type || e.employment_type === _empFilter.type;
  const bySearch = e => !search || [e.name, e.job_title, e.department, e.email].some(v => (v || '').toLowerCase().includes(search));
  const base = (allEmployeesData || []).filter(e => byStatus(e) && byType(e) && bySearch(e));

  // Department chips count what the other filters leave.
  const counts = {};
  base.forEach(e => { const d = e.department || 'No department'; counts[d] = (counts[d] || 0) + 1; });
  if (_empFilter.dept && !counts[_empFilter.dept]) _empFilter.dept = '';
  const chips = document.getElementById('empDeptChips');
  if (chips) chips.innerHTML = [['', 'All departments', base.length], ...Object.keys(counts).sort().map(d => [d, d, counts[d]])]
    .map(([v, label, n]) => `<button type="button" class="emp-chip${_empFilter.dept === v ? ' active' : ''}" data-dept="${esc(v)}" onclick="setEmpFilter('dept', this.dataset.dept)">${esc(label)}<span>${n}</span></button>`).join('');
  document.querySelectorAll('#empTypeSeg button').forEach(b => b.classList.toggle('active', b.dataset.v === _empFilter.type));
  document.querySelectorAll('#empStatusSeg button').forEach(b => b.classList.toggle('active', b.dataset.v === _empFilter.status));
  document.querySelectorAll('#empViewSeg button').forEach(b => b.classList.toggle('active', b.dataset.v === _empFilter.view));
  if (_empFilter.view === 'salary') return renderEmpSalaryList(base);
  restoreEmpTableHead();
  renderEmpBoxes(base, search);
}

// By department: each department in a box of its own, the people in it highest salary
// first (compared in GBP so ₱ and AED rank fairly against £). Salaries and the box's
// total are the admin's only; everyone else gets the same boxes without them.
const EMP_BOX_TONES = 8;
// Each department keeps one colour: its place in the A to Z of every department, so
// neighbours differ and the colour does not change with the filters
function empDeptTone(name) {
  const all = [...new Set((allEmployeesData || []).map(e => e.department).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return Math.max(0, all.indexOf(name)) % EMP_BOX_TONES;
}
const empDeptMark = name => { const w = String(name).trim().split(/\s+/).filter(Boolean); return ((w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2))).toUpperCase(); };
function renderEmpBoxes(base, search) {
  empShowLayout('dept');
  const box = document.getElementById('empBoxes');
  if (!box) return;
  const NONE = 'No department';
  const list = base.filter(e => !_empFilter.dept || (e.department || NONE) === _empFilter.dept);
  if (!list.length) {
    box.className = 'emp-boxes is-one';
    box.innerHTML = `<div class="card emp-card"><div class="emp-empty">${search || _empFilter.dept || _empFilter.type ? 'Nobody matches these filters.' : 'No employees yet.'}</div></div>`;
    return;
  }
  const isAdmin = currentUser && currentUser.role === 'admin';
  const groups = {};
  list.forEach(e => { const d = e.department || NONE; (groups[d] = groups[d] || []).push(e); });
  const names = Object.keys(groups).sort((a, b) => (a === NONE) - (b === NONE) || a.localeCompare(b));
  const EDIT = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
  box.className = 'emp-boxes' + (names.length === 1 ? ' is-one' : '');
  box.innerHTML = names.map(dept => {
    const people = groups[dept].slice().sort((a, b) => gbpSalary(b) - gbpSalary(a) || a.name.localeCompare(b.name));
    const here = people.filter(e => e.active), n = people.length;
    const payroll = here.filter(e => e.employment_type !== 'self_employed').length, self = here.length - payroll, gone = n - here.length;
    const made = [payroll ? `${payroll} payroll` : '', self ? `${self} self-employed` : '', gone ? `${gone} left` : ''].filter(Boolean).join(' · ');
    const total = here.reduce((a, e) => a + gbpSalary(e), 0), mixed = here.some(e => e.currency && e.currency !== 'GBP' && e.annual_salary > 0);
    return `<section class="emp-box${dept === NONE ? ' is-none' : ` is-t${empDeptTone(dept)}`}" data-dept="${esc(dept)}">
      <header class="emp-box-head">
        <span class="emp-box-ico" aria-hidden="true">${dept === NONE ? '–' : esc(empDeptMark(dept))}</span>
        <div class="emp-box-title"><h3>${esc(dept)}</h3><p>${n} ${n === 1 ? 'person' : 'people'}${made ? ` · ${made}` : ''}</p></div>
        ${isAdmin && total > 0 ? `<div class="emp-box-total"><strong>${mixed ? 'about ' : ''}${poundsWhole(total)}</strong> <span>a year</span></div>` : ''}
      </header>
      <ul class="emp-box-list">${people.map(emp => {
        const type = emp.employment_type === 'self_employed' ? 'Self-employed' : 'Payroll';
        const when = emp.active ? (emp.start_date ? `since ${fmtDateShort(emp.start_date)}` : '') : (emp.termination_date ? `left ${fmtDateShort(emp.termination_date)}` : 'no longer active');
        const pay = isAdmin && emp.annual_salary > 0 ? fmtMoney(emp.annual_salary, emp.currency).replace(/\.00$/, '') : '';
        return `<li class="emp-row${emp.active ? '' : ' is-left'}" role="button" tabindex="0" onclick="openEmployeeProfile(${emp.id})" onkeydown="if (event.target === this && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openEmployeeProfile(${emp.id}); }">
          <span class="emp-avatar">${esc(empInitials(emp.name))}</span>
          <div class="emp-box-who"><span class="emp-name">${esc(emp.name)}${probationOpen(emp) ? ' <span class="emp-probation" title="On probation">Probation</span>' : ''}</span><small>${esc(emp.job_title || emp.email || '')}</small></div>
          <div class="emp-box-meta">${pay ? `<strong>${pay}</strong>` : ''}<small>${type}${when ? ` · ${when}` : ''}</small></div>
          <button type="button" class="emp-box-edit" title="Edit ${esc(emp.name)}" aria-label="Edit ${esc(emp.name)}" onclick="event.stopPropagation();epEdit(${emp.id})">${EDIT}</button>
        </li>`;
      }).join('')}</ul>
    </section>`;
  }).join('');
}

// ── Probation fields in the edit modal ──
// Whole months after a date, clamped so 31 Jan + 1 month is 28/29 Feb, not 3 March
function addMonthsIso(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

function empProbationChange() {
  const sel = document.getElementById('empProbation').value;
  document.getElementById('empProbationEndWrap').style.display = sel ? '' : 'none';
  const endEl = document.getElementById('empProbationEnd');
  if (!sel) { endEl.value = ''; return; }
  const start = document.getElementById('empStartDate').value;
  if (sel !== 'custom' && start) endEl.value = addMonthsIso(start, Number(sel));
}

function empProbationInit(emp) {
  const end = emp && emp.probation_end_date ? String(emp.probation_end_date).slice(0, 10) : '';
  const start = emp && emp.start_date ? String(emp.start_date).slice(0, 10) : '';
  let sel = end ? 'custom' : '';
  if (end && start) for (const n of [1, 2, 3, 6]) if (addMonthsIso(start, n) === end) sel = String(n);
  document.getElementById('empProbation').value = sel;
  document.getElementById('empProbationEnd').value = end;
  document.getElementById('empProbationEndWrap').style.display = sel ? '' : 'none';
}

// People paid in pesos are based in the Philippines: an "In the office" contract would name
// the UK office as their place of work, so point it out (it is still the admin's choice)
function empArrangementHint() {
  const hint = document.getElementById('empArrangementHint');
  if (!hint) return;
  const away = document.getElementById('empType').value === 'self_employed_php' && document.getElementById('empArrangement').value === 'office';
  hint.hidden = !away;
  hint.innerHTML = away ? 'Based in the Philippines? <button type="button" class="field-hint-link" onclick="document.getElementById(\'empArrangement\').value=\'remote\';empArrangementHint()">Choose Remote</button> so their contract does not name the UK office as their place of work.' : '';
}

// Department: pick one already in use, or add a new one (the text box then appears)
function empDeptFill(current) {
  const depts = [...new Set([...(employees || []), ...(allEmployeesData || [])].map(e => String(e.department || '').trim()).concat(current ? [current] : []).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const sel = document.getElementById('empDeptSelect');
  sel.innerHTML = '<option value="">Choose a department\u2026</option>' +
    depts.map(d => `<option value="${esc(d)}"${d === current ? ' selected' : ''}>${esc(d)}</option>`).join('') +
    '<option value="__new__">+ Add new department\u2026</option>';
  const input = document.getElementById('empDepartment');
  input.value = current;
  input.classList.add('hidden');
}

function empDeptChange() {
  const sel = document.getElementById('empDeptSelect'), input = document.getElementById('empDepartment');
  if (sel.value === '__new__') { input.value = ''; input.classList.remove('hidden'); input.focus(); }
  else { input.value = sel.value; input.classList.add('hidden'); }
}

function openEmpModal(emp = null) {
  document.getElementById('empId').value = emp ? emp.id : '';
  document.getElementById('empName').value = emp ? emp.name : '';
  // The API sends DATE columns as full timestamps; a date input only accepts YYYY-MM-DD
  document.getElementById('empStartDate').value = emp ? String(emp.start_date || '').slice(0, 10) : today();
  // Self-employed staff are UK or Philippines-based; the PHP ones are paid in pesos
  document.getElementById('empType').value = !emp || emp.employment_type !== 'self_employed' ? 'payroll'
    : emp.currency === 'PHP' ? 'self_employed_php' : 'self_employed_uk';
  document.getElementById('empHours').value = emp && emp.working_pattern === 'part-time' ? 'part-time' : 'full-time';
  // New people work in the office unless you say otherwise; someone already saved keeps their own
  document.getElementById('empArrangement').value = emp && ['remote', 'hybrid', 'office'].includes(emp.work_arrangement) ? emp.work_arrangement : 'office';
  document.getElementById('empCurrency').value = emp ? (emp.currency || 'GBP') : 'GBP';
  document.getElementById('empAnnualSalary').value = emp ? emp.annual_salary : 0;
  document.getElementById('empPensionRate').value = emp && emp.pension_rate != null ? emp.pension_rate : '';
  document.getElementById('empJobTitle').value = emp ? (emp.job_title || '') : '';
  empDeptFill(emp ? (emp.department || '') : '');
  document.getElementById('empPhone').value = emp ? (emp.phone || '') : '';
  document.getElementById('empEmail').value = emp ? (emp.email || '') : '';
  document.getElementById('empContractEnd').value = emp ? String(emp.contract_end_date || '').slice(0, 10) : '';
  document.getElementById('empSalaryEffective').value = today();
  document.getElementById('empSalaryReason').value = '';
  // Don't prefill a legacy bcrypt-hashed PIN (starts with $2) — would mangle on save
  document.getElementById('empPin').value = (emp && emp.portal_pin && !String(emp.portal_pin).startsWith('$2')) ? emp.portal_pin : '';
  document.getElementById('salaryChangeFields').classList.add('hidden');
  const kindChange = document.querySelector('input[name="empSalaryKind"][value="change"]');
  if (kindChange) { kindChange.checked = true; empSalaryKindChanged(); }
  empProbationInit(emp);
  document.getElementById('empModalTitle').textContent = emp ? 'Edit employee' : 'Add employee';
  const prWrap = document.getElementById('empPortfolioWrap');
  if (prWrap) {
    const canSee = emp && ['admin', 'manager'].includes(currentUser && currentUser.role);
    prWrap.classList.toggle('hidden', !canSee);
    if (canSee) loadEmpPortfolioRoles(emp.id);
  }

  const togglePensionField = () => {
    const isPayroll = document.getElementById('empType').value === 'payroll';
    document.getElementById('pensionRateField').style.display = isPayroll ? '' : 'none';
  };
  // PHP staff are paid in pesos; switching someone away from PHP puts them back on pounds
  document.getElementById('empType').onchange = () => {
    const t = document.getElementById('empType').value, cur = document.getElementById('empCurrency');
    if (t === 'self_employed_php') cur.value = 'PHP';
    else if (cur.value === 'PHP') cur.value = 'GBP';
    togglePensionField();
    empArrangementHint();
  };
  document.getElementById('empArrangement').onchange = empArrangementHint;
  togglePensionField();
  empArrangementHint();

  // Show raise fields when salary value changes
  const salaryInput = document.getElementById('empAnnualSalary');
  const originalSalary = emp ? parseFloat(emp.annual_salary) : 0;
  salaryInput.oninput = () => {
    const changed = parseFloat(salaryInput.value) !== originalSalary && !!emp;
    document.getElementById('salaryChangeFields').classList.toggle('hidden', !changed);
  };
  openModal('empModal');
}

// A new salary is either a pay change from a date, or a correction of a figure that was wrong
function empSalaryKindChanged() {
  const corr = document.querySelector('input[name="empSalaryKind"]:checked')?.value === 'correction';
  document.getElementById('salaryChangeWhen')?.classList.toggle('hidden', corr);
}

async function saveEmployee() {
  const id = document.getElementById('empId').value;
  const name = document.getElementById('empName').value.trim();
  const start_date = document.getElementById('empStartDate').value || null;
  const typeChoice = document.getElementById('empType').value;
  const employment_type = typeChoice === 'payroll' ? 'payroll' : 'self_employed';
  // The type decides the currency for PHP staff; UK staff are never paid in pesos
  const pickedCurrency = document.getElementById('empCurrency').value;
  const currency = typeChoice === 'self_employed_php' ? 'PHP' : (pickedCurrency === 'PHP' ? 'GBP' : pickedCurrency);
  const annual_salary = parseFloat(document.getElementById('empAnnualSalary').value) || 0;
  const salary_reason = document.getElementById('empSalaryReason').value.trim();
  const salary_effective = document.getElementById('empSalaryEffective').value;
  const salary_correction = !document.getElementById('salaryChangeFields').classList.contains('hidden') &&
    document.querySelector('input[name="empSalaryKind"]:checked')?.value === 'correction';
  const pensionRateVal = document.getElementById('empPensionRate').value;
  const pension_rate = employment_type === 'payroll' && pensionRateVal !== '' ? parseFloat(pensionRateVal) : 0;
  const job_title = document.getElementById('empJobTitle').value.trim();
  const department = document.getElementById('empDepartment').value.trim();
  const phone = document.getElementById('empPhone').value.trim();
  const email = document.getElementById('empEmail').value.trim();
  const contract_end_date = document.getElementById('empContractEnd').value || null;
  const portal_pin = document.getElementById('empPin').value.replace(/\D/g,'').slice(0,6) || null;
  if (!name) return showToast('Name is required', 'error');
  // Their employment contract is made from these three; without them onboarding has no contract step
  const contractGaps = [!job_title && 'job title', !start_date && 'start date', !(annual_salary > 0) && 'annual salary'].filter(Boolean);
  if (contractGaps.length && !await showConfirm(`No ${contractGaps.length > 1 ? contractGaps.slice(0, -1).join(', ') + ' or ' + contractGaps[contractGaps.length - 1] : contractGaps[0]} yet, so their contract cannot be made and will not be in their onboarding until you add ${contractGaps.length === 1 ? 'it' : 'them'}. Save anyway?`)) return;
  // Always sent (null clears it), so an edit never leaves a stale probation behind
  const probationOn = !!document.getElementById('empProbation').value;
  const probation_end_date = probationOn ? (document.getElementById('empProbationEnd').value || null) : null;
  if (probationOn && !probation_end_date) return showToast(start_date ? 'Choose the probation end date' : 'Set a start date first so the probation end can be worked out', 'error');

  const working_pattern = document.getElementById('empHours').value;
  const work_arrangement = document.getElementById('empArrangement').value;
  const payload = { name, employment_type, annual_salary, currency, start_date, pension_rate,
                    job_title, department, phone, email, contract_end_date, probation_end_date, portal_pin, working_pattern,
                    work_arrangement };
  if (id) {
    await fetch(`/api/employees/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, salary_reason, salary_effective, salary_correction })
    });
  } else {
    // Their documents come from onboarding, and extra ones are added on their profile
    await fetch('/api/employees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(() => null);
  }
  closeModal('empModal');
  await loadEmployees();
  loadEmpTable();
}

function openTerminateModal(id, name) {
  document.getElementById('termEmpId').value = id;
  document.getElementById('termEmpName').textContent = name;
  document.getElementById('termDate').value = today();
  document.getElementById('termReason').value = 'Resigned';
  document.getElementById('termNotes').value = '';
  openModal('terminateModal');
}

async function confirmTerminate() {
  const id     = document.getElementById('termEmpId').value;
  const date   = document.getElementById('termDate').value;
  const reason = document.getElementById('termReason').value;
  const notes  = document.getElementById('termNotes').value.trim();
  if (!date) return showToast('Please select a termination date', 'error');
  const fullReason = notes ? `${reason} — ${notes}` : reason;
  const res = await fetch(`/api/employees/${id}/terminate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ termination_date: date, termination_reason: fullReason })
  });
  if (!res.ok) { const e = await res.json(); return showToast(e.error, 'error'); }
  closeModal('terminateModal');
  await loadEmployees();
  loadEmpTable();
}

async function openAddPinModal(id, name) {
  const pin = prompt(`Set portal PIN for ${name} (4–6 digits):`);
  if (pin === null) return;
  const cleaned = pin.replace(/\D/g,'').slice(0,6);
  if (cleaned.length < 4) { showToast('PIN must be 4–6 digits', 'error'); return; }
  const res = await fetch(`/api/employees/${id}/portal-pin`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: cleaned })
  });
  if (!res.ok) { showToast('Failed to set PIN', 'error'); return; }
  showToast(`PIN set for ${name}`, 'success');
  await loadEmployees();
  loadEmpTable();
}

async function reactivateEmployee(id) {
  if (!await showConfirm('Reactivate this employee? This clears the termination date.')) return;
  await fetch(`/api/employees/${id}/reactivate`, { method: 'POST' });
  await loadEmployees();
  loadEmpTable();
}

// Asks for the name typed out; resolves true only when it matches and they press Delete.
function confirmEmployeeDelete(name) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open';
    overlay.innerHTML = `
      <div class="modal" style="max-width:460px" role="dialog" aria-modal="true" aria-labelledby="_delTitle">
        <div class="modal-header"><span class="modal-title" id="_delTitle">Delete ${esc(name)}?</span></div>
        <div class="modal-body">
          <p style="margin:0 0 10px">This permanently removes them and everything about them:</p>
          <ul style="margin:0 0 12px;padding-left:18px;line-height:1.6;color:var(--text-2)">
            <li>daily records, days off and holiday requests</li>
            <li>payments, salary history, bonuses and deductions</li>
            <li>payslips, contracts, documents, onboarding and ID</li>
            <li>warnings, notes and their portal login</li>
          </ul>
          <p style="margin:0 0 14px;color:var(--muted)">Deals and event teams they were on are kept, without their name. If they have left the company, use <b>Terminate</b> instead to keep their history. This cannot be undone.</p>
          <label for="_delName" style="display:block;margin-bottom:6px">Type <b>${esc(name)}</b> to confirm</label>
          <input id="_delName" class="form-control" autocomplete="off" style="margin-bottom:16px">
          <div style="display:flex;gap:10px;justify-content:flex-end">
            <button class="btn btn-ghost" id="_delCancel">Cancel</button>
            <button class="btn btn-danger" id="_delOk" disabled>Delete permanently</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const input = overlay.querySelector('#_delName'), ok = overlay.querySelector('#_delOk');
    const matches = () => input.value.trim().toLowerCase() === String(name).trim().toLowerCase();
    const done = val => { overlay.remove(); resolve(val); };
    input.addEventListener('input', () => { ok.disabled = !matches(); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && matches()) done(true); if (e.key === 'Escape') done(false); });
    ok.onclick = () => matches() && done(true);
    overlay.querySelector('#_delCancel').onclick = () => done(false);
    overlay.addEventListener('click', e => { if (e.target === overlay) done(false); });
    input.focus();
  });
}

// Deleting is for someone added by mistake or a test record. People who leave are
// terminated instead, which keeps their pay history. Typing the name guards against a slip.
async function hardDeleteEmployee(id, name) {
  if (!await confirmEmployeeDelete(name)) return;
  const res = await fetch(`/api/employees/${id}/hard`, { method: 'DELETE' }).catch(() => null);
  if (!res || !res.ok) { const e = res ? await res.json().catch(() => ({})) : {}; showToast(e.error || 'Delete failed', 'error'); return; }
  showToast(`${name} deleted`, 'success');
  allEmployeesData = (allEmployeesData || []).filter(e => e.id !== id);
  if (_profileMode === 'page' && _profileEmpId === id) closeEmployeePage();
  else closeEmployeeProfile();
  await loadEmployees();
  loadEmpTable();
}

// ─── DASHBOARD ───────────────────────────────────────────────────────────────
// The dashboard only asks for what this sign-in can open: a page switched off for a role
// (Admin page) leaves its figures and its card off that role's dashboard
const dashGet = (pages, url) => (pages.some(canOpen) ? fetch(url) : Promise.resolve({ ok: false }));
async function loadDashboard() {
  try {
  const year = new Date().getFullYear();
  const now = new Date();
  const month = now.getMonth() + 1;

  document.getElementById('dashStats').innerHTML = `
    <div class="db-kpis">${'<div class="skeleton db-skel"></div>'.repeat(4)}</div>`;

  const [summaryRes, salaryRes, upcomingRes, expiringRes, allEmpRes, hotelRes, dealsRes, evtRevRes, calCurRes, calNextRes] = await Promise.all([
    fetch(`/api/summary?from=${year}-01-01&to=${year}-12-31`),
    currentUser.role === 'admin' ? payLoadYears().then(() => true, () => false) : false, // pay is admin-only; the same years the Salary page counts from
    dashGet(['calendar'], `/api/calendar-reminders/upcoming?days=30`),
    fetch(`/api/contracts/expiring?days=60`),
    fetch(`/api/employees/all`),
    dashGet(['hotels'], `/api/hotel-expenses`),
    dashGet(['deals'], `/api/deals`),
    dashGet(['deals', 'portfolio'], `/api/deals/revenue-by-event`),
    dashGet(['calendar'], `/api/calendar?year=${year}&month=${month}`),
    dashGet(['calendar'], `/api/calendar?year=${month === 12 ? year + 1 : year}&month=${month === 12 ? 1 : month + 1}`),
  ]);

  const summary       = summaryRes.ok   ? await summaryRes.json()   : [];
  const salaryData    = salaryRes ? (_pay.data[year] || []) : [];
  const upcoming      = upcomingRes.ok  ? await upcomingRes.json()  : [];
  const expiring      = expiringRes.ok  ? await expiringRes.json()  : [];
  const allEmps       = allEmpRes.ok    ? await allEmpRes.json()    : [];
  const dashDeals     = dealsRes.ok     ? await dealsRes.json()     : [];
  const hotelData     = hotelRes.ok     ? await hotelRes.json()     : [];
  const evtRevData    = evtRevRes.ok    ? await evtRevRes.json()    : [];
  const calCur        = calCurRes.ok    ? await calCurRes.json()    : [];
  const calNext       = calNextRes.ok   ? await calNextRes.json()   : [];
  const todayStr      = now.toISOString().slice(0,10);
  const upcomingDayOffs = [...(Array.isArray(calCur) ? calCur : []), ...(Array.isArray(calNext) ? calNext : [])]
    .filter(r => r.record_date >= todayStr && parseFloat(r.is_day_off) > 0)
    .sort((a,b) => a.record_date.localeCompare(b.record_date));

  const activeEmps    = allEmps.filter(e => e.active);
  const unpaidCount   = getUnpaidThisMonth(salaryData, year, month).length;
  const payLeftOver   = salaryRes ? payAttention(payAttentionYears()).length : 0;   // missed, set aside or short, from earlier months
  if (salaryRes) paySetBadge();

  const totalHeadcount  = activeEmps.length;
  const payrollCount    = activeEmps.filter(e => e.employment_type === 'payroll').length;
  const seCount         = activeEmps.filter(e => e.employment_type === 'self_employed').length;

  // Total salary remaining to pay this year — all currencies converted to GBP
  const SALARY_FX = { GBP: 1, AED: 1/4.67, PHP: 0.0138 };
  const salToGBP = (v, c) => v * (SALARY_FX[c] || 1);
  const totalGBPRemaining = salaryData
    .filter(e => !e.is_terminated)
    .reduce((a, e) => {
      const r = Math.max(0, parseFloat(e.net_remaining) || 0);
      return a + salToGBP(r, e.currency || 'GBP');
    }, 0);

  renderDashOverview({ year, activeEmps, totalHeadcount, payrollCount, seCount, unpaidCount, payLeftOver,
    totalGBPRemaining, deals: dashDeals, evtRevData, hotelData, expiring,
    upcoming, dayOffs: upcomingDayOffs });

  // Activity feed

  const tbody = document.getElementById('dashTable');
  tbody.innerHTML = '';
  const salById = {};
  salaryData.forEach(s => { salById[s.employee_id] = s; });
  const esCounts = { all: 0, se: 0, payroll: 0, intl: 0 };

  summary.forEach(row => {
    const emp = allEmps.find(e => e.id === row.employee_id);
    const sal = salById[row.employee_id] || {};
    const currency = sal.currency || emp?.currency || 'GBP';
    const isIntl   = currency !== 'GBP';
    // Mutually exclusive grouping: international takes precedence, else by employment type
    const group = isIntl ? 'intl' : (row.employment_type === 'self_employed' ? 'se' : 'payroll');
    esCounts.all++; esCounts[group]++;

    const typeLabel = row.employment_type === 'self_employed' ? 'Self-employed' : 'Payroll';
    // Red only when the excess actually costs them — days over the allowance that
    // are all marked "no deduct" are approved leave, not an overrun
    const daysColor = (parseFloat(row.excess_day_deduction) || 0) > 0 ? 'text-danger fw-bold' : '';
    const exemptTip = (parseFloat(row.exempt_days) || 0) > 0
      ? ` title="${row.exempt_days} day(s) marked 'no deduct' — logged but never charged"` : '';
    const typeCell  = `<span class="es-type">${typeLabel}</span>` +
      (isIntl ? ` <span class="es-cur">${esc(currency)}</span>` : '');

    // Annual salary left to pay (net of deductions) + % paid bar
    const annual    = parseFloat(sal.annual_salary != null ? sal.annual_salary : row.annual_salary) || 0;
    const remaining = sal.net_remaining != null ? parseFloat(sal.net_remaining) : null;
    const pctPaid   = sal.pct_paid != null ? Math.min(100, Math.round(parseFloat(sal.pct_paid))) : null;
    let annualCell;
    if (annual <= 0 || remaining === null) {
      annualCell = '<span style="color:var(--muted)">—</span>';
    } else if (remaining <= 0) {
      annualCell = `<div class="es-left es-left--done">${remaining < 0 ? 'Overpaid' : 'Fully paid'}</div>
        <div class="es-prog"><div class="es-prog-fill" style="width:100%"></div></div>`;
    } else {
      annualCell = `<div class="es-left">${fmtMoney(remaining, currency)}</div>
        <div class="es-prog"><div class="es-prog-fill" style="width:${pctPaid || 0}%"></div></div>
        <div class="es-prog-lbl">${pctPaid != null ? pctPaid : 0}% paid</div>`;
    }

    // Last payment recorded (most recent by year+month)
    const pays = Array.isArray(sal.payments) ? sal.payments : [];
    let lastCell = '<span style="color:var(--muted)">—</span>';
    if (pays.length) {
      const last = pays.reduce((a, b) => {
        const aKey = (Number(a.payment_year) || 0) * 100 + (Number(a.payment_month) || 0);
        const bKey = (Number(b.payment_year) || 0) * 100 + (Number(b.payment_month) || 0);
        return bKey > aKey ? b : a;
      }, pays[0]);
      const m = MONTHS[Number(last.payment_month)] || '';
      const yr = last.payment_year ? ` ${last.payment_year}` : '';
      lastCell = `<div class="es-last-pay">
        <span class="es-last-pay-amt">${fmtMoney(last.amount, currency)}</span>
        <span class="es-last-pay-date">${m}${yr}</span>
      </div>`;
    }

    const tr = document.createElement('tr');
    tr.dataset.group = group;
    tr.dataset.name = `${row.name || ''} ${emp?.department || ''} ${emp?.job_title || ''}`.toLowerCase();
    tr.innerHTML = `
      <td>
        <div style="font-weight:600">${empLink(row.employee_id, row.name)}</div>
        ${emp?.job_title ? `<div style="font-size:0.73rem;color:var(--muted)">${esc(emp.job_title)}</div>` : ''}
      </td>
      <td>${emp?.department ? `<span style="font-size:0.82rem;font-weight:600">${esc(emp.department)}</span>` : '<span style="color:var(--muted)">—</span>'}</td>
      <td>${typeCell}</td>
      <td class="${daysColor}"${exemptTip}>${row.year_days_off} / ${row.allowance_days}${(parseFloat(row.exempt_days)||0) > 0 ? ` <span class="badge badge-green" style="font-size:0.62rem">${row.exempt_days} free</span>` : ''}</td>
      <td class="${row.total_deduction > 0 ? 'text-danger fw-bold' : ''}">${row.total_deduction > 0 ? fmtMoney(row.total_deduction, currency) : '<span style="color:var(--muted)">—</span>'}</td>
      <td>${annualCell}</td>
      <td>${lastCell}</td>
      <td><button class="btn btn-ghost btn-sm" onclick="openEmployeeProfile(${row.employee_id})">View</button></td>
    `;
    tbody.appendChild(tr);
  });

  // Update tab counts and re-apply the active filter
  document.querySelectorAll('#esTabs .es-tab-count').forEach(el => {
    el.textContent = esCounts[el.dataset.count] || 0;
  });
  filterEmpSummary(window._esFilter || 'all');
  } catch(e) {
    console.error('loadDashboard error:', e);
    const el = document.getElementById('dashStats');
    if (el) el.innerHTML = `<div style="padding:20px;color:var(--negative);font-family:var(--font-mono);font-size:12px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius)">Dashboard error: ${e.message}</div>`;
  }
}

// Tab filter for the dashboard Employee Summary table (all / se / payroll / intl)
function filterEmpSummary(tab, btn) {
  if (tab) window._esFilter = tab;
  applyEmpSummaryFilters();
}

function searchEmpSummary() {
  applyEmpSummaryFilters();
}

function applyEmpSummaryFilters() {
  const tab = window._esFilter || 'all';
  const q = (document.getElementById('esSearch')?.value || '').trim().toLowerCase();
  document.querySelectorAll('#esTabs .es-tab').forEach(t =>
    t.classList.toggle('es-tab--active', t.dataset.tab === tab));
  let visible = 0;
  document.querySelectorAll('#dashTable tr').forEach(r => {
    const matchTab = tab === 'all' || r.dataset.group === tab;
    const matchSearch = !q || (r.dataset.name || '').includes(q);
    const show = matchTab && matchSearch;
    r.style.display = show ? '' : 'none';
    if (show) visible++;
  });
  const empty = document.getElementById('dashTableEmpty');
  if (empty) {
    empty.style.display = visible === 0 ? '' : 'none';
    empty.textContent = q ? 'No employees match your search.' : 'No employees in this group.';
  }
}

// ─── DASHBOARD OVERVIEW ─────────────────────────────────────────────────────
// Four headline figures, then a chart and a few short lists. Each card answers
// one question and links to the page that holds the detail.

// What a deal has brought in, net of the VAT on what was paid.
// A deal's money. What is left to pay is the invoice total (the deal plus its VAT)
// less what has come in, which includes VAT.
function dashDealMoney(d) {
  const amount = parseFloat(d.amount) || 0;
  const vat    = parseFloat(d.tax_vat) || 0;
  const paid   = parseFloat(d.paid_inc_vat) || 0;
  const due    = amount + vat;
  return { amount, vat, due, paid, out: Math.max(0, due - paid) };
}

function dashDealStatus(d) {
  const { paid, out } = dashDealMoney(d);
  if (paid <= 0) return 'unpaid';
  return out > 0.5 ? 'partial' : 'paid';
}

// Round a chart maximum up to 1, 2, 2.5 or 5 × a power of ten.
function dashNiceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const step = [1, 2, 2.5, 5, 10].find(s => s * p >= v);
  return step * p;
}

// £1.2k / £150k / £2.5M: a short amount for axes and headline figures.
function dashMoneyShort(v) {
  if (v >= 1_000_000) return '£' + +(v / 1_000_000).toFixed(2) + 'M';
  if (v >= 1000) return '£' + +(v / 1000).toFixed(v >= 100000 ? 0 : 1) + 'k';
  return '£' + Math.round(v).toLocaleString('en-GB');
}

function dashCard(title, link, body, extra) {
  const linkHtml = link && canOpen(link.page) ? `<button type="button" class="db-card-link" onclick="navigate('${link.page}')">${link.label}</button>` : '';
  return `<section class="db-card ${extra || ''}">
    <header class="db-card-hd"><h3>${title}</h3>${linkHtml}</header>
    ${body}
  </section>`;
}

function dashEmpty(text) {
  return `<div class="db-empty">${text}</div>`;
}

function renderDashOverview(o) {
  const el = document.getElementById('dashStats');
  if (!el) return;
  const now = new Date();
  const monthName = MONTHS[now.getMonth() + 1];
  const deals = Array.isArray(o.deals) ? o.deals : [];

  // ── Headline figures
  const totals = deals.reduce((t, d) => {
    const m = dashDealMoney(d);
    t.due += m.due; t.paid += m.paid; t.out += m.out;
    return t;
  }, { due: 0, paid: 0, out: 0 });
  // Everything here includes VAT: what has come in, what is still to come, and the share collected
  const pctCollected = totals.due > 0 ? Math.round((totals.due - totals.out) / totals.due * 100) : 0;
  const pounds = v => '£' + Math.round(v).toLocaleString('en-GB');

  const kpi = (label, value, sub, page, tone) => `
    <button type="button" class="db-kpi" onclick="navigate('${page}')">
      <span class="db-kpi-label">${label}</span>
      <span class="db-kpi-value">${value}</span>
      <span class="db-kpi-sub ${tone || ''}">${sub}</span>
    </button>`;

  const dealsKpi = canOpen('deals');
  const kpis = `<div class="db-kpis${dealsKpi ? '' : ' is-3'}">
    ${kpi('Active staff', o.totalHeadcount, `${o.payrollCount} payroll · ${o.seCount} self-employed`, 'employees')}
    ${kpi(`To pay for ${monthName}`, o.unpaidCount,
          [o.unpaidCount > 0 ? (payWeekStarted() ? `${o.unpaidCount === 1 ? '1 person' : o.unpaidCount + ' people'} still to pay` : 'Due at the end of the month') : 'Everyone is paid',
            o.payLeftOver > 0 ? `${o.payLeftOver} from earlier months` : ''].filter(Boolean).join(' · '),
          'salary', (o.unpaidCount > 0 && payWeekStarted()) || o.payLeftOver > 0 ? 'is-alert' : o.unpaidCount > 0 ? '' : 'is-good')}
    ${kpi(`Salary left in ${o.year}`, pounds(o.totalGBPRemaining), 'All currencies, in GBP', 'salary')}
    ${dealsKpi ? kpi('Deals to collect', pounds(totals.out), `of ${pounds(totals.due)} inc VAT · ${pctCollected}% collected`, 'deals') : ''}
  </div>`;

  // ── Deals signed, by month (last 12 months)
  const months = [];
  for (let i = 11; i >= 0; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ month: dt.getMonth() + 1, year: dt.getFullYear(), total: 0, count: 0 });
  }
  deals.forEach(d => {
    const p = parseDealMonth(d.deal_month);
    if (!p) return;
    const slot = months.find(m => m.month === p.month && m.year === p.year);
    if (slot) { slot.total += parseFloat(d.amount) || 0; slot.count++; }
  });
  const maxVal = dashNiceMax(Math.max(...months.map(m => m.total)));
  const thisMonth = months[months.length - 1];
  const ticks = [maxVal, maxVal / 2, 0];
  const chartBody = months.some(m => m.total > 0) ? `
    <div class="db-chart" role="img" aria-label="Deal value signed per month, last 12 months">
      <div class="db-chart-grid">${ticks.map(t => `<div class="db-chart-line"><span>${dashMoneyShort(t)}</span></div>`).join('')}</div>
      <div class="db-chart-bars">
        ${months.map(m => {
          const label = `${DEAL_MONTHS[m.month - 1]} ${String(m.year).slice(2)}`;
          const h = m.total > 0 ? Math.max(1.5, m.total / maxVal * 100) : 0;
          return `<div class="db-bar-col" tabindex="0">
            <div class="db-bar" style="height:${h}%"></div>
            <div class="db-bar-tip"><span>${label}</span><strong>£${fmt(m.total)}</strong><span>${m.count} deal${m.count === 1 ? '' : 's'}</span></div>
            <div class="db-bar-x">${DEAL_MONTHS[m.month - 1]}</div>
          </div>`;
        }).join('')}
      </div>
    </div>` : dashEmpty('No deals signed in the last 12 months.');
  const chartCard = dashCard('Deals signed', null,
    `<div class="db-card-meta">This month: £${fmt(thisMonth.total)}</div>${chartBody}`, 'db-span-2');

  // ── Team by department: donut + legend
  const depts = {};
  o.activeEmps.forEach(e => { const d = e.department || 'Unassigned'; depts[d] = (depts[d] || 0) + 1; });
  let deptRows = Object.entries(depts).sort((a, b) => b[1] - a[1]);
  if (deptRows.length > 7) {
    const other = deptRows.slice(6).reduce((s, r) => s + r[1], 0);
    deptRows = deptRows.slice(0, 6).concat([['Other', other]]);
  }
  // A department keeps its colour whatever its rank: colours go by name.
  const byName = deptRows.map(r => r[0]).filter(n => n !== 'Other').sort();
  const deptColour = name => name === 'Other' ? 'var(--dim)' : `var(--chart-${byName.indexOf(name) + 1})`;
  const R = 15.915, totalStaff = o.activeEmps.length || 1;
  let offset = 25;
  const arcs = deptRows.map(([name, n]) => {
    const len = n / totalStaff * 100;
    const gap = deptRows.length > 1 ? Math.min(1.2, len / 3) : 0;
    const arc = `<circle cx="21" cy="21" r="${R}" fill="none" stroke="${deptColour(name)}" stroke-width="5"
      stroke-dasharray="${Math.max(0, len - gap)} ${100 - Math.max(0, len - gap)}" stroke-dashoffset="${offset}"><title>${esc(name)}: ${n}</title></circle>`;
    offset -= len;
    return arc;
  }).join('');
  const teamCard = dashCard('Team by department', { page: 'employees', label: 'Employees' }, deptRows.length ? `
    <div class="db-donut-wrap">
      <div class="db-donut">
        <svg viewBox="0 0 42 42" aria-hidden="true">${arcs}</svg>
        <div class="db-donut-c"><strong>${o.activeEmps.length}</strong><span>people</span></div>
      </div>
      <ul class="db-legend">
        ${deptRows.map(([name, n]) => `<li><i style="background:${deptColour(name)}"></i><span>${esc(name)}</span><b>${n}</b></li>`).join('')}
      </ul>
    </div>` : dashEmpty('No active staff.'));

  // ── Events by revenue
  const evRows = (o.evtRevData || []).filter(ev => Number(ev.deal_count) > 0).map(ev => {
    const amt = parseFloat(ev.total_amount) || 0;
    const paidEx = Math.max(0, (parseFloat(ev.total_paid) || 0) - (parseFloat(ev.total_vat_collected) || 0));
    return { ev, amt, paidEx, pct: amt > 0 ? Math.min(100, Math.round(paidEx / amt * 100)) : 0 };
  }).sort((a, b) => b.amt - a.amt);
  const eventsCard = dashCard('Revenue by event', { page: 'portfolio', label: 'Portfolio' }, evRows.length ? `
    <ul class="db-list">
      ${evRows.slice(0, 5).map(r => `<li class="db-ev">
        <div class="db-ev-top"><span class="db-list-name">${esc(r.ev.event_name)}</span><span class="db-list-amt">£${fmtK(r.amt)}</span></div>
        <div class="db-ev-bar"><span style="width:${r.pct}%"></span></div>
        <div class="db-ev-sub">${(r.ev.event_date || r.ev.programme_year) ? fmtEventDate(r.ev) + ' · ' : ''}${r.pct}% collected</div>
      </li>`).join('')}
    </ul>` : dashEmpty('No deals linked to events yet.'));

  // ── Collections: what has come in, what is still owed, and who owes it, in one card
  const counts = { paid: 0, partial: 0, unpaid: 0 };
  deals.forEach(d => { counts[dashDealStatus(d)]++; });
  const owing = deals.map(d => ({ d, m: dashDealMoney(d), status: dashDealStatus(d) }))
    .filter(x => x.m.out > 0.5).sort((a, b) => b.m.out - a.m.out);
  const collectedPct = Math.min(100, pctCollected);
  const collectCard = dashCard('Collections', { page: 'deals', label: 'Deals' }, deals.length ? `
    <div class="db-coll-figs">
      <div><span>Received</span><strong>£${fmtK(totals.paid)}</strong><small>inc VAT</small></div>
      <div><span>Still to collect</span><strong class="db-coll-out">£${fmtK(totals.out)}</strong><small>inc VAT</small></div>
    </div>
    <div class="db-coll-bar" role="img" aria-label="${collectedPct}% collected"><span style="width:${collectedPct}%"></span></div>
    <div class="db-coll-counts"><b>${collectedPct}%</b> collected · ${counts.paid} paid · ${counts.partial} part paid · ${counts.unpaid} not paid</div>
    ${owing.length ? `<ul class="db-list db-coll-list">
      ${owing.slice(0, 5).map(x => `<li class="db-row">
        <span class="db-list-name">${esc(x.d.company || x.d.title || 'Deal')}</span>
        <span class="db-list-amt">£${fmt(x.m.out)}</span>
        <span class="db-tag ${x.status === 'partial' ? 'is-warn' : ''}">${x.status === 'partial' ? 'Part paid' : 'Unpaid'}</span>
      </li>`).join('')}
    </ul>${owing.length > 5 ? `<div class="db-coll-more">and ${owing.length - 5} more in the Deal Tracker</div>` : ''}`
    : '<div class="db-coll-more">Every deal is paid.</div>'}` : dashEmpty('No deals yet.'));

  // ── Hotels still to pay, and contracts ending
  // Each says which year's event it is for, the nearest year first
  const hotelsOpen = (o.hotelData || []).filter(h => h.status !== 'paid')
    .map((h, i) => ({ h, i, yr: parseInt(h.event_year, 10) || 0 }))
    .sort((a, b) => (a.yr || 9999) - (b.yr || 9999) || a.i - b.i);
  const hotelsCard = dashCard('Hotels to pay', { page: 'hotels', label: 'Hotels' }, hotelsOpen.length ? `
    <ul class="db-list">
      ${hotelsOpen.slice(0, 5).map(({ h, yr }) => `<li class="db-row">
        <span class="db-list-name"><span class="db-name-line"><span class="db-name-text">${esc(h.event_name || '')}</span>${yr ? `<span class="db-yr" title="For the ${yr} event">${yr}</span>` : ''}</span><small>${esc(h.hotel || '')}</small></span>
        <span class="db-tag ${h.status === 'partial' ? 'is-warn' : ''}">${h.status === 'partial' ? 'Part paid' : 'Pending'}</span>
      </li>`).join('')}
    </ul>${hotelsOpen.length > 5 ? `<div class="db-coll-more">and ${hotelsOpen.length - 5} more on the Hotels page</div>` : ''}` : dashEmpty('All hotel bills are settled.'));

  const today = now.toISOString().slice(0, 10);
  const expiring = Array.isArray(o.expiring) ? o.expiring : [];
  const contractsCard = expiring.length ? dashCard('Contracts ending', { page: 'employees', label: 'Employees' }, `
    <ul class="db-list">
      ${expiring.slice(0, 5).map(e => {
        const expired = e.contract_end_date < today;
        return `<li class="db-row">
          <span class="db-list-name">${empLink(e.id, e.name)}${(e.job_title || e.department) ? `<small>${esc(e.job_title || e.department)}</small>` : ''}</span>
          <span class="db-tag ${expired ? 'is-alert' : 'is-warn'}">${expired ? 'Expired' : 'Ends ' + fmtDateShort(e.contract_end_date)}</span>
        </li>`;
      }).join('')}
    </ul>`) : '';

  // ── Coming up: reminders and days off in the next 30 days
  const soon = [
    ...(o.upcoming || []).map(r => ({ date: String(r.virtual_date || '').slice(0, 10), name: r.title || '', note: r.category || 'Reminder' })),
    ...(o.dayOffs || []).map(r => ({ date: r.record_date || '', name: r.employee_name || 'Employee', empId: r.employee_id,
      note: parseFloat(r.is_day_off) === 0.5 ? 'Half day off' : 'Day off' })),
  ].filter(x => x.date).sort((a, b) => a.date.localeCompare(b.date));
  const soonCard = dashCard('Coming up', { page: 'calendar', label: 'Calendar' }, soon.length ? `
    <ul class="db-list">
      ${soon.slice(0, 5).map(x => {
        const d = new Date(x.date + 'T00:00:00');
        return `<li class="db-row">
          <span class="db-date"><b>${d.getDate()}</b>${DEAL_MONTHS[d.getMonth()]}</span>
          <span class="db-list-name">${x.empId ? empLink(x.empId, x.name) : esc(x.name)}<small>${esc(x.note)}</small></span>
        </li>`;
      }).join('')}
    </ul>` : dashEmpty('Nothing in the next 30 days.'));

  // ── Probation reviews still to hold (admin only), soonest first
  const onProbation = (currentUser && currentUser.role === 'admin' ? (o.activeEmps || []) : [])
    .filter(probationOpen)
    .map(e => ({ e, days: probationDaysLeft(e) }))
    .sort((a, b) => a.days - b.days);
  const probationCard = onProbation.length ? dashCard('Probation reviews', { page: 'employees', label: 'Employees' }, `
    <ul class="db-list">
      ${onProbation.slice(0, 5).map(({ e, days }) => `<li class="db-row">
        <span class="db-list-name">${empLink(e.id, e.name)}<small>Ends ${fmtDateShort(e.probation_end_date)}</small></span>
        <span class="db-tag ${days < 0 ? 'is-alert' : days <= 14 ? 'is-warn' : ''}">${probationLabel(days)}</span>
      </li>`).join('')}
    </ul>`) : '';
  // A card belongs to a page: with that page switched off for this sign-in, the card is not drawn
  const midRow = [teamCard, canOpen('deals') || canOpen('portfolio') ? eventsCard : '', canOpen('hotels') ? hotelsCard : ''].filter(Boolean);
  const lastRow = [canOpen('calendar') ? soonCard : '', contractsCard, probationCard].filter(Boolean);
  const cols = n => (n >= 3 ? 'db-grid-3' : n === 2 ? 'db-grid-2' : '');

  el.innerHTML = `${kpis}
    ${canOpen('deals') ? `<div class="db-grid db-grid-3">${chartCard}${collectCard}</div>` : ''}
    <div class="db-grid ${cols(midRow.length)}">${midRow.join('')}</div>
    ${lastRow.length ? `<div class="db-grid ${cols(lastRow.length)}">${lastRow.join('')}</div>` : ''}`;
}

// Probation: an end date with no review recorded yet
function probationOpen(e) { return !!(e && e.active && e.probation_end_date && !e.probation_review_done_at); }
function probationDaysLeft(e) {
  const end = Date.parse(String(e.probation_end_date).slice(0, 10) + 'T00:00:00Z');
  return Math.round((end - Date.parse(new Date().toISOString().slice(0, 10) + 'T00:00:00Z')) / 86400000);
}
function probationLabel(days) {
  if (days < 0) return `${-days} day${days === -1 ? '' : 's'} overdue`;
  if (days === 0) return 'Review today';
  return days === 1 ? 'Review tomorrow' : `In ${days} days`;
}

function fmtDateShort(iso) {
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
  return isNaN(d) ? String(iso) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}


function goToTracking(empId) {
  navigate('tracking');
  document.getElementById('trackEmp').value = empId;
  loadEmployeeRecords();
}

// Open the Employees page and pop the clicked employee's record
// Clicking an employee's name anywhere opens their profile.
function goToEmployee(empId) {
  openEmployeeProfile(empId);
}

// A name that opens the employee's profile. Plain text when there is no id.
function empLink(id, name, cls = '') {
  if (!id) return esc(name || '');
  return `<button type="button" class="emp-link ${cls}" onclick="event.stopPropagation();openEmployeeProfile(${Number(id)})">${esc(name || '')}</button>`;
}

// ─── EMPLOYEE PROFILE (slide-in panel) ───────────────────────────────────────
// Everything about one person in one place: who they are, how to reach them,
// this year's pay and days off, their producer teams and events. Opens over
// any page, so a name can link to it wherever it appears.
let _profileEmpId = null;

function empInitials(name) {
  return (name || '?').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
}

function ensureProfileDrawer() {
  let el = document.getElementById('empDrawer');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'empDrawer';
  el.className = 'ep-overlay';
  el.innerHTML = '<aside class="ep-panel" role="dialog" aria-modal="true" aria-labelledby="epName"><div id="epBody"></div></aside>';
  el.addEventListener('click', e => { if (e.target === el) closeEmployeeProfile(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && el.classList.contains('open') && !document.querySelector('.modal-overlay.open')) closeEmployeeProfile();
  });
  document.body.appendChild(el);
  return el;
}

function closeEmployeeProfile() {
  document.getElementById('empDrawer')?.classList.remove('open');
  // On their own page the profile stays open behind any dialog opened from it
  if (_profileMode !== 'page') _profileEmpId = null;
}

// Admins and managers get the person's own page (everything about them, laid out in two
// columns); staff viewing a teammate get the side panel. Both are filled by the same code,
// so the sections never drift apart. Only one of the two holds the content at a time.
let _profileMode = 'drawer';
let _empPageReturn = 'employees';

function closeEmployeePage() {
  const back = _empPageReturn && _empPageReturn !== 'employee' ? _empPageReturn : 'employees';
  _profileEmpId = null;
  navigate(back);
}

async function openEmployeeProfile(empId, opts = {}) {
  empId = Number(empId);
  if (!empId) return;
  const isAdmin = currentUser && currentUser.role === 'admin';
  const canManage = currentUser && ['admin', 'manager'].includes(currentUser.role);
  const asPage = canManage && !opts.drawer && !!document.getElementById('page-employee');
  if (!(allEmployeesData || []).some(e => e.id === empId)) {
    try { const r = await fetch('/api/employees/all'); if (r.ok) allEmployeesData = await r.json(); } catch {}
  }
  const emp = (allEmployeesData || []).find(e => e.id === empId);
  if (!emp) { showToast('Employee not found', 'error'); return; }

  let body;
  if (asPage) {
    document.getElementById('empDrawer')?.classList.remove('open');
    const db = document.getElementById('epBody'); if (db) db.innerHTML = '';
    body = document.getElementById('empPageBody');
    const pageEl = document.getElementById('page-employee');
    if (!pageEl.classList.contains('active')) {
      _empPageReturn = document.querySelector('.page.active')?.id.replace('page-', '') || 'employees';
      navigate('employee');
      window.scrollTo({ top: 0 });
    }
  } else {
    const drawer = ensureProfileDrawer();
    const pb = document.getElementById('empPageBody'); if (pb) pb.innerHTML = '';
    body = document.getElementById('epBody');
    drawer.classList.add('open');
  }
  _profileMode = asPage ? 'page' : 'drawer';
  _profileEmpId = empId;
  if (asPage) document.getElementById('pageTitle').textContent = 'Employee profile';

  const year = new Date().getFullYear();
  const typeLabel = emp.employment_type === 'self_employed' ? (emp.currency === 'PHP' ? 'Self-employed PHP' : 'Self-employed UK') : 'Payroll';
  const status = emp.active
    ? '<span class="ep-status ep-status--on">Active</span>'
    : `<span class="ep-status">${emp.termination_date ? 'Left ' + fmtDateShort(emp.termination_date) : 'Inactive'}</span>`;
  const detail = (label, value) => `<div class="ep-detail"><span>${label}</span><strong>${value || '<em>—</em>'}</strong></div>`;
  // Hours follow the employment type, as on their contract
  const shift = emp.employment_type === 'self_employed' && emp.currency === 'PHP' ? '9am to 5pm (UK time)' : '10am to 6pm or 12pm to 8pm (UK time)';

  const head = `
    <header class="ep-head">
      <div class="ep-avatar">${esc(empInitials(emp.name))}</div>
      <div class="ep-who">
        <h2 id="epName">${esc(emp.name)}</h2>
        <p>${esc([emp.job_title, emp.department].filter(Boolean).join(' · ') || 'No role set')}</p>
        <div class="ep-chips">${status}<span class="ep-chip">${typeLabel}</span>${emp.currency && emp.currency !== 'GBP' ? `<span class="ep-chip">${esc(emp.currency)}</span>` : ''}${emp.working_pattern === 'part-time' ? '<span class="ep-chip">Part-time</span>' : ''}</div>
      </div>
      ${asPage ? '' : '<button class="modal-close ep-close" onclick="closeEmployeeProfile()" aria-label="Close">✕</button>'}
    </header>`;
  const actions = canManage ? `<div class="ep-actions">
      ${isAdmin ? `<button class="btn btn-sm" onclick="epEdit(${emp.id})">Edit details</button>` : ''}
      ${isAdmin ? `<button class="btn btn-sm" onclick="closeEmployeeProfile();openAddPinModal(${emp.id}, ${esc(JSON.stringify(emp.name))})">${emp.portal_pin ? 'Change PIN' : 'Add portal PIN'}</button>` : ''}
      ${isAdmin ? (emp.active
        ? `<button class="btn btn-sm ep-danger" onclick="closeEmployeeProfile();openTerminateModal(${emp.id}, ${esc(JSON.stringify(emp.name))})">Terminate</button>`
        : `<button class="btn btn-sm" onclick="closeEmployeeProfile();reactivateEmployee(${emp.id})">Reactivate</button>`) : ''}
      ${isAdmin ? `<button class="btn btn-sm ep-danger" onclick="hardDeleteEmployee(${emp.id}, ${esc(JSON.stringify(emp.name))})">Delete</button>` : ''}
    </div>` : '';

  const secDetails = `<section class="ep-sec">
      <h3>Details</h3>
      <div class="ep-details">
        ${detail('Email', emp.email ? `<a href="mailto:${esc(emp.email)}">${esc(emp.email)}</a>` : '')}
        ${detail('Phone', emp.phone ? `<a href="tel:${esc(emp.phone)}">${esc(emp.phone)}</a>` : '')}
        ${detail('Started', emp.start_date ? fmtDateShort(emp.start_date) : '')}
        ${detail('Contract ends', emp.contract_end_date ? fmtDateShort(emp.contract_end_date) : (emp.active ? 'Permanent' : ''))}
        ${asPage ? detail('Employment', typeLabel + (emp.working_pattern === 'part-time' ? ', part-time' : ', full-time')) : ''}
        ${asPage && shift ? detail('Hours', esc(shift)) : ''}
        ${asPage && emp.work_arrangement ? detail('Works', ({ remote: 'Remotely', office: 'In the office', hybrid: 'Hybrid' })[emp.work_arrangement] || esc(emp.work_arrangement)) : ''}
        ${isAdmin ? detail('Annual salary', emp.annual_salary > 0 ? fmtMoney(emp.annual_salary, emp.currency) : '') : ''}
        ${isAdmin && emp.employment_type === 'payroll' ? detail('Pension', emp.pension_rate ? emp.pension_rate + '%' : 'None') : ''}
        ${isAdmin && emp.probation_end_date ? detail('Probation', probationDetailHtml(emp)) : ''}
      </div>
    </section>`;
  const secYear = `<section class="ep-sec">
      <h3>${year} so far</h3>
      <div class="ep-tiles" id="epTiles"><div class="ep-loading">Loading…</div></div>
    </section>`;
  const secLeft = isAdmin ? `<section class="ep-sec ep-left" id="epLeft">
      <h3>Left to pay in ${year}</h3>
      <div class="ep-loading">Loading…</div>
    </section>` : '';
  const secDaysOff = asPage ? `<section class="ep-sec">
      <h3>Days off in ${year}</h3>
      <div id="epDaysOff" class="ep-list"><div class="ep-loading">Loading…</div></div>
    </section>` : '';
  const secWarnings = isAdmin ? `<section class="ep-sec">
      <div class="ep-sec-head">
        <div><h3>Warnings <span class="ep-count" id="epWarnCount"></span></h3><p class="ep-sec-note">They see each warning and its reason in their portal, and get a notification when one is added.</p></div>
        <button class="btn btn-sm" onclick="epToggleWarningForm(true)">Add warning</button>
      </div>
      <div id="epWarnForm" class="ep-warn-form hidden">
        <div class="ep-warn-row">
          <select id="epWarnLevel" class="ep-doc-type" aria-label="Warning type">
            <option value="verbal">Verbal warning</option>
            <option value="written" selected>Written warning</option>
            <option value="final">Final written warning</option>
          </select>
          <input type="date" id="epWarnDate" class="ep-doc-type" value="${new Date().toISOString().slice(0, 10)}" aria-label="Date issued">
        </div>
        <textarea id="epWarnReason" rows="3" maxlength="2000" placeholder="Reason, e.g. Late to work three times in October without notice"></textarea>
        <div class="ep-warn-row ep-warn-actions">
          <button class="btn btn-ghost btn-sm" onclick="epToggleWarningForm(false)">Cancel</button>
          <button class="btn btn-primary btn-sm" onclick="epAddWarning(${emp.id})">Save warning</button>
        </div>
      </div>
      <div id="epWarnings" class="ep-list"><div class="ep-loading">Loading…</div></div>
    </section>` : '';
  const secContract = isAdmin ? `<section class="ep-sec ep-sec--sign">
      <div class="ep-sec-head">
        <div><h3>Contract</h3><p class="ep-sec-note">Their employment contract is made from your template and their details. They read and sign it in their portal; the signed copy is filed below, and they can download it from their portal at any time.</p></div>
      </div>
      <div id="epContract"><div class="ep-loading">Loading…</div></div>
    </section>` : '';
  const secDocs = isAdmin ? `<section class="ep-sec">
      <div class="ep-sec-head">
        <div><h3>Documents on file</h3><p class="ep-sec-note">Files you already have, such as signed contracts. Staff are not asked to sign these.</p></div>
        <div class="ep-doc-add">
          <select id="epDocType" class="ep-doc-type" aria-label="Document type">
            ${docTypeOptions()}
          </select>
          <label class="btn btn-sm">Upload PDF<input type="file" accept=".pdf,application/pdf" hidden onchange="epUploadDoc(${emp.id},this)"></label>
        </div>
      </div>
      <div id="epDocs" class="ep-list"><div class="ep-loading">Loading…</div></div>
    </section>` : '';
  const secOnboarding = isAdmin ? `<section class="ep-sec">
      <div id="epOnboarding"><div class="ep-loading">Loading…</div></div>
    </section>` : '';
  const secPayslips = isAdmin && emp.employment_type === 'payroll' ? `<section class="ep-sec">
      <div class="ep-sec-head">
        <h3>Payslips</h3>
        <div class="ep-doc-add">
          <input type="month" id="epSlipMonth" class="ep-doc-type" value="${new Date().toISOString().slice(0, 7)}" aria-label="Payslip month">
          <label class="btn btn-sm">Upload PDF<input type="file" accept=".pdf,application/pdf" multiple hidden onchange="epUploadPayslip(${emp.id},this)"></label>
        </div>
      </div>
      <div id="epPayslips" class="ep-list"><div class="ep-loading">Loading…</div></div>
    </section>` : '';
  const secPayments = isAdmin ? `<section class="ep-sec">
      <h3>${asPage ? 'Payment history' : 'Recent payments'}</h3>
      <div id="epPayments" class="ep-list"><div class="ep-loading">Loading…</div></div>
    </section>` : '';
  const secEvents = canManage ? `<section class="ep-sec">
      <h3>Events</h3>
      <div id="epEvents" class="ep-list"><div class="ep-loading">Loading…</div></div>
    </section>` : '';
  const secTeams = canManage ? `<section class="ep-sec">
      <h3>Producer teams</h3>
      <div id="epPortfolio" class="epr-list"></div>
    </section>` : '';

  body.innerHTML = asPage
    ? `<button type="button" class="ep-back" onclick="closeEmployeePage()">← Back to ${esc(({ salary: 'Salary', employees: 'Employees', dashboard: 'Dashboard', deals: 'Deals', portfolio: 'Portfolio', tracking: 'Daily Tracking', calendar: 'Calendar' })[_empPageReturn] || 'Employees')}</button>
      <div class="card ep-card ep-card--head">${head}${actions}</div>
      <div class="ep-cols">
        <div class="ep-col">
          <div class="card ep-card">${secDetails}</div>
          <div class="card ep-card">${secYear}${secLeft}${secDaysOff}</div>
          ${secPayments ? `<div class="card ep-card">${secPayments}</div>` : ''}
          ${canManage ? `<div class="card ep-card">${secEvents}${secTeams}</div>` : ''}
        </div>
        <div class="ep-col">
          ${isAdmin ? `<div class="card ep-card">${secOnboarding}</div>
          <div class="card ep-card">${secContract}</div>
          <div class="card ep-card">${secWarnings}</div>
          <div class="card ep-card">${secDocs}${secPayslips}</div>` : ''}
        </div>
      </div>`
    : head + actions + secDetails + secYear + secLeft + secWarnings + secContract + secDocs + secOnboarding + secPayslips + secPayments + secEvents + secTeams;

  // Figures that need their own calls; each fills its section when ready.
  const [statsRes, payRes, recRes, owedRes] = await Promise.all([
    fetch(`/api/employees/${empId}/year-stats?year=${year}`).catch(() => null),
    isAdmin ? fetch(`/api/payments/${empId}`).catch(() => null) : null,
    asPage ? fetch(`/api/records/${empId}?from=${year}-01-01&to=${year}-12-31`).catch(() => null) : null,
    isAdmin ? fetch(`/api/salary-overview/${empId}?year=${year}`).catch(() => null) : null,
  ]);
  if (_profileEmpId !== empId) return;
  const stats = statsRes && statsRes.ok ? await statsRes.json() : null;
  const pays = payRes && payRes.ok ? await payRes.json() : [];
  const records = recRes && recRes.ok ? await recRes.json() : [];
  const owed = owedRes && owedRes.ok ? await owedRes.json() : null;
  if (_profileEmpId !== empId) return;
  const paysYear = pays.filter(p => Number(p.payment_year) === year);
  const paidYear = paysYear.reduce((a, p) => a + (parseFloat(p.amount) || 0), 0);
  const last = pays[0];
  const tile = (label, value, sub) => `<div class="ep-tile"><span>${label}</span><strong>${value}</strong>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const tilesEl = document.getElementById('epTiles');
  if (tilesEl) tilesEl.innerHTML =
    (isAdmin ? tile('Paid', fmtMoney(paidYear, emp.currency), `${paysYear.length} payment${paysYear.length === 1 ? '' : 's'}`) : '') +
    (isAdmin ? tile('Last payment', last ? fmtMoney(last.amount, last.currency || emp.currency) : '—', last ? `${MONTHS[Number(last.payment_month)]} ${last.payment_year}` : 'None yet') : '') +
    (stats ? tile('Days off', `${stats.total_days_off} / ${stats.allowance_days}`, stats.excess_days > 0 ? `${stats.excess_days} over allowance` : `${stats.remaining_allowance} left`) : '') +
    (stats && isAdmin ? tile('Day-off deductions', stats.excess_deduction > 0 ? fmtMoney(stats.excess_deduction, emp.currency) : 'None', '') : '');
  const leftEl = document.getElementById('epLeft');
  if (leftEl) leftEl.innerHTML = empLeftToPayHtml(owed, year);
  const offEl = document.getElementById('epDaysOff');
  if (offEl) {
    const off = records.filter(r => r.is_day_off > 0);
    offEl.innerHTML = off.length
      ? off.map(r => `<div class="ep-row"><span>${fmtDateShort(r.record_date)}${r.notes ? `<small>${esc(r.notes)}</small>` : ''}</span><strong>${r.is_day_off === 1 ? 'Full day' : 'Half day'}${r.no_deduction ? ' <span class="ep-chip">Not deducted</span>' : ''}</strong></div>`).join('')
      : '<div class="ep-empty">No days off recorded this year.</div>';
  }
  const payEl = document.getElementById('epPayments');
  if (payEl) payEl.innerHTML = pays.length
    ? pays.slice(0, asPage ? 24 : 6).map(p => `<div class="ep-row"><span>${MONTHS[Number(p.payment_month)]} ${p.payment_year}${p.notes ? `<small>${esc(p.notes)}</small>` : ''}</span><strong>${fmtMoney(p.amount, p.currency || emp.currency)}</strong></div>`).join('')
    : '<div class="ep-empty">No payments recorded.</div>';
  if (isAdmin) { loadEmpWarnings(empId); loadEmpContract(empId); loadEmpDocs(empId); loadEmpOnboarding(empId); if (emp.employment_type === 'payroll') loadEmpPayslips(empId); }
  if (canManage) {
    loadEmpPortfolioRoles(empId, 'epPortfolio');
    loadEmpEvents(empId, 'epEvents');
  }
}

// "Left to pay" on a person's own page (admin only). `row` is their row of the Salary page
// (/api/salary-overview/:id), so the figure is the one on their salary card; under it is
// what it is made of: the months still to pay (payroll) or the year's pay less what was
// paid (self-employed), then any deductions.
function empLeftToPayHtml(row, year) {
  const title = `<h3>Left to pay in ${year}</h3>`;
  if (!row) return title + '<div class="ep-empty">Could not work out what is left to pay.</div>';
  if (!(parseFloat(row.annual_salary) > 0)) return title + '<div class="ep-empty">No salary set yet. Add it in Edit details and this fills in.</div>';

  const sym = currencySymbol(row.currency || 'GBP');
  const money = v => sym + Math.abs(v).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const line = (label, value, note) => `<div class="ep-row"><span>${label}${note ? `<small>${note}</small>` : ''}</span><strong>${value}</strong></div>`;
  const left = parseFloat(row.net_remaining) || 0;
  const paid = parseFloat(row.total_paid) || 0, count = (row.payments || []).length;
  const inYear = d => (d && String(d).startsWith(year + '-') ? { month: Number(String(d).slice(5, 7)), day: Number(String(d).slice(8, 10)) } : null);
  const start = inYear(row.start_date), end = inYear(row.termination_date);

  let summary, strip = '', rows, foot = '', figure = left > 0 ? money(left) : 'Nothing left';
  if (Array.isArray(row.pay_months) && row.pay_months.length) {
    // Payroll: one row for each month with no payment logged
    const m = payrollCardMonths(row, year), toPay = row.pay_months.filter(x => !x.paid && x.status !== 'none');
    const now = new Date(), lateBefore = year < now.getFullYear() ? 13 : year === now.getFullYear() ? now.getMonth() + 1 : 0;
    summary = [m.headline, m.count].filter(Boolean).join(' · ');
    strip = `<div class="sc-mo-strip" role="img" aria-label="${summary}">${m.strip}</div>`;
    rows = toPay.map(x => line(MONTHS[x.month], money(x.due), [
      start && start.month === x.month && start.day > 1 ? `Part month: started ${fmtDateShort(row.start_date)}` : '',
      end && end.month === x.month ? `Part month: left ${fmtDateShort(row.termination_date)}` : '',
      x.status === 'later' ? 'Set aside to pay later' : x.month < lateBefore ? 'No payment logged for it' : '',
    ].filter(Boolean).join(' · '))).join('');
    rows += row.pay_months.filter(x => x.short > 0).map(x => line(`${MONTHS[x.month]} top-up`, money(x.short),
      x.source === 'payslip' ? `Paid ${money(x.logged)}. The payslip says ${money(x.due)}`
        : `Paid ${money(x.logged)}, the amount before the pay rise. It should have been ${money(x.due)}`)).join('');
    if (!rows) rows = line('Every month is paid', money(0));
    else foot = row.pay_exact ? 'Each month is worked out from their payslips, the way the payroll software does it, so it can differ by a few pence from one month to the next.'
      : `A whole month is ${money(parseFloat(row.monthly_pay) || 0)}: ${row.monthly_pay_from === 'payslip'
      ? 'their usual payslip, leaving out one-off extras such as a bonus or a refund.' : 'the take-home worked out from their salary, until a payslip is uploaded.'}`;
  } else {
    // Self-employed: the year's pay, less what has been paid
    const target = parseFloat(row.salary_target) || 0;
    summary = `${parseFloat(row.pct_paid) || 0}% paid`;
    rows = line(`Pay for ${year}`, money(target), row.is_terminated && end ? `Up to ${fmtDateShort(row.termination_date)}, when they left`
        : start ? `From ${fmtDateShort(row.start_date)}, when they started` : '')
      + line('Paid so far', (paid > 0 ? '−' : '') + money(paid), `${count} payment${count === 1 ? '' : 's'}`);
    if (left < 0) figure = `Overpaid by ${money(left)}`;
  }
  const dayOff = parseFloat(row.excess_deduction) || 0, office = parseFloat(row.total_office_deductions) || 0;
  if (dayOff > 0) rows += line('Day-off deductions', '−' + money(dayOff), `${parseFloat(row.excess_days) || 0} day${row.excess_days == 1 ? '' : 's'} over the allowance`);
  if (office > 0) rows += line('Office deductions', '−' + money(office));
  // Self-employed: a payment within half a percent of a month's pay settles that month, and
  // the pounds or pence either way are let go. Shown when they come to anything, so the
  // lines above still add up to the figure.
  const letGo = parseFloat(row.pay_rounding) || 0;
  if (Math.abs(letGo) >= 0.5) rows += line('Small differences let go', (letGo > 0 ? '−' : '+') + money(letGo), 'A payment within half a percent of a month’s pay counts as that month paid');

  return `<div class="ep-left-head">
      <div>${title}<p class="ep-sec-note">${summary}</p></div>
      <strong class="ep-left-fig${left > 0 ? '' : ' is-none'}">${figure}</strong>
    </div>
    ${strip}
    <div class="ep-list">${rows}</div>
    ${foot ? `<p class="ep-left-foot">${foot}</p>` : ''}`;
}

// Starter forms, contracts and other PDFs kept on the profile (admin only).
const EMP_DOC_TYPES = { starter_form: 'Starter form', contract: 'Contract (already signed)', id: 'ID / right to work', nda: 'Agreement (signed in portal)', contract_signed: 'Contract (signed in portal)', other: 'Other' };
// Types the portal files itself when someone signs; not offered for manual uploads
const PORTAL_DOC_TYPES = ['nda', 'contract_signed'];

const docTypeOptions = () => Object.entries(EMP_DOC_TYPES).filter(([k]) => !PORTAL_DOC_TYPES.includes(k)).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
const docKb = b => b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1) + ' MB';

// boxId: the element to fill (profile panel or edit modal). stillOpen: bail if the
// view was closed or switched to someone else while the request was in flight.
async function loadEmpDocs(empId, boxId = 'epDocs', stillOpen = () => _profileEmpId === empId) {
  const box = document.getElementById(boxId);
  if (!box) return;
  try {
    const res = await fetch(`/api/employees/${empId}/documents`);
    if (!res.ok) throw new Error();
    const docs = await res.json();
    if (!stillOpen()) return;
    box.innerHTML = docs.length ? docs.map(d => `<div class="ep-row">
        <span><a class="ep-doc-link" href="/api/employee-documents/${d.id}" target="_blank" rel="noopener">${esc(d.file_name)}</a>
          <small>${esc(EMP_DOC_TYPES[d.doc_type] || 'Other')} · ${docKb(d.file_size)} · ${fmtDateShort(String(d.created_at).slice(0, 10))}${d.uploaded_by ? ' · ' + esc(d.uploaded_by) : ''}</small></span>
        <span class="ep-doc-btns">
          <a class="btn btn-ghost btn-sm" href="/api/employee-documents/${d.id}?download=1">Download</a>
          <button class="btn btn-ghost btn-sm ep-danger" onclick="epDeleteDoc(${empId},${d.id},'${boxId}')">Delete</button>
        </span>
      </div>`).join('')
      : '<div class="ep-empty">No documents yet. Upload a starter form or contract as a PDF.</div>';
  } catch { box.innerHTML = '<div class="ep-empty">Could not load documents.</div>'; }
}

// Reads a chosen PDF and checks it client-side; resolves to {file_name, file_data} or null.
function readPdfFile(file) {
  return new Promise(resolve => {
    if (!file) return resolve(null);
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { showToast('Only PDF files can be uploaded', 'error'); return resolve(null); }
    if (file.size > 3 * 1024 * 1024) { showToast('PDF must be under 3 MB', 'error'); return resolve(null); }
    const reader = new FileReader();
    reader.onload = e => resolve({ file_name: file.name, file_data: e.target.result.split(',')[1] });
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

async function postEmpDoc(empId, doc, doc_type) {
  const res = await fetch(`/api/employees/${empId}/documents`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...doc, doc_type })
  }).catch(() => null);
  if (res && res.ok) return true;
  const err = res ? await res.json().catch(() => ({})) : {};
  showToast(err.error || 'Upload failed', 'error');
  return false;
}

async function epUploadDoc(empId, input) {
  const file = input.files[0];
  input.value = '';
  const doc = await readPdfFile(file);
  if (!doc) return;
  if (await postEmpDoc(empId, doc, document.getElementById('epDocType')?.value || 'other')) {
    showToast('Document uploaded', 'success');
    loadEmpDocs(empId);
  }
}

async function epDeleteDoc(empId, docId, boxId = 'epDocs') {
  if (!await showConfirm('Delete this document? This cannot be undone.')) return;
  const res = await fetch(`/api/employee-documents/${docId}`, { method: 'DELETE' }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not delete document', 'error'); return; }
  showToast('Document deleted', 'success');
  loadEmpDocs(empId, boxId, () => _profileEmpId === empId);
}

// ── Contract (admin) ──
// Their employment contract is made automatically from the template and their record, and
// they read and sign it during onboarding, after entering their details. A PDF can be
// uploaded instead for anyone who needs a different contract. Once signed, the signed copy
// is filed under Documents on file.
let _epContract = {};
async function loadEmpContract(empId) {
  const box = document.getElementById('epContract');
  if (!box) return;
  try {
    const [res, stRes] = await Promise.all([fetch(`/api/employees/${empId}/contracts`), fetch(`/api/employees/${empId}/contract-status`)]);
    if (!res.ok || !stRes.ok) throw new Error();
    const list = await res.json(), st = await stRes.json();
    if (_profileEmpId !== empId) return;
    const cur = list[0];
    const emp = (allEmployeesData || []).find(e => e.id === empId) || {};
    _epContract = { empId, name: emp.name || '', email: st.email || '', url: st.sign_in_url || (location.origin + '/login.html?staff') };
    const day = d => fmtDateShort(String(d).slice(0, 10));
    const upload = label => `<label class="btn btn-ghost btn-sm">${label}<input type="file" accept=".pdf,application/pdf" hidden onchange="epUploadContract(${empId},this)"></label>`;
    const preview = `<a class="btn btn-ghost btn-sm" href="/api/employees/${empId}/contracts/preview" target="_blank" rel="noopener">Preview</a>`;
    const f = st.fields;
    const terms = `<small>${esc(f.job_title || '—')} · ${f.working_pattern === 'part-time' ? 'Part-time' : 'Full-time'} ${({ remote: 'remote', office: 'in the office', hybrid: 'hybrid' })[f.work_arrangement] || 'in the office'} · ${esc(f.country)} · ${f.employment_type === 'self_employed' ? `${f.holiday_days} paid leave days` : `${f.holiday_days} days paid holiday`} · ${f.probation === 'on' ? `probation until ${fmtDateShort(f.probation_end_date)}` : f.probation === 'passed' ? 'probation passed' : 'no probation'}</small>`;
    const missing = st.missing.length ? `<div class="ep-empty">Add their ${esc(st.missing.join(', '))} (Edit details) so their contract can be made.</div>` : '';
    const row = (title, sub, badge) => `<div class="ep-row${badge ? ' ep-contract-wait' : ''}"><span>${title}<small>${sub}</small></span>${badge || ''}</div>`;
    const actions = html => `<div class="ep-actions" style="padding:10px 0 0;border:none">${html}</div>`;
    // Where it has got to: ready, signed, and their copy with them (in their portal, or emailed when email is set up)
    const step = (label, sub, state) => `<li class="is-${state}"><span class="ep-step-dot">${state === 'done' ? '✓' : ''}</span><span class="ep-step-text"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span></li>`;
    const steps = (...items) => `<ol class="ep-steps">${items.join('')}</ol>`;
    const told = cur && cur.invited_at ? `They were emailed the link ${day(cur.invited_at)}` : st.email_on ? 'They have not been emailed about it' : 'They see it when they sign in';
    const third = signed => st.email_on
      ? (cur && cur.emailed_at ? step('Their copy emailed', `${day(cur.emailed_at)} to ${esc(cur.emailed_to || '')}`, 'done') : step('Their copy emailed', signed ? 'Not sent' : '', 'todo'))
      : step('Their copy in their portal', signed ? 'Under My documents on their profile, to download' : '', signed ? 'done' : 'todo');
    const copyBtn = `<button class="btn btn-ghost btn-sm" onclick="epCopyInvite()">Copy a message to send them</button>`;
    const inviteBtn = again => st.has_pin && st.email_on
      ? `<button class="btn btn-sm${again ? ' btn-ghost' : ' btn-primary'}" onclick="epInviteContract(${empId})">${again ? 'Email a reminder' : 'Email them the link'}</button>` : '';
    const noPin = st.has_pin ? '' : '<div class="ep-note">They have no portal PIN yet, so they cannot sign in. Set one under Edit details.</div>';
    let html;
    if (!cur) {
      html = missing || (st.onboarding_completed
        ? row('Employment contract', 'Not part of their onboarding (they finished it before contracts were added)') + `<div style="margin-top:6px">${terms}</div>` +
          actions(`<button class="btn btn-sm btn-primary" onclick="epSendTemplateContract(${empId})">Ask them to sign it</button>${preview}`)
        : row('Employment contract', 'Made from their record. They read and sign it the first time they sign in.', '<span class="ep-status ep-status--wait">Awaiting signature</span>') +
          `<div style="margin-top:6px">${terms}</div>` +
          steps(step('Ready in their portal', told, 'done'), step('Signed', '', 'todo'), third(false)) +
          actions(`${inviteBtn(false)}${copyBtn}${preview}`) + noPin);
      html += actions(upload('Upload a different contract (PDF)'));
    } else if (!cur.signed_at) {
      const auto = cur.source === 'template';
      html = row(`<a class="ep-doc-link" href="/api/contracts/${cur.id}/file" target="_blank" rel="noopener">${esc(cur.file_name)}</a>`,
          `${auto ? 'Made from their record' : 'Uploaded ' + day(cur.created_at)} · waiting for them to sign in their portal`, '<span class="ep-status ep-status--wait">Awaiting signature</span>') +
        (auto ? `<div style="margin-top:6px">${terms}</div>` : '') +
        steps(step('Ready in their portal', told, 'done'), step('Signed', '', 'todo'), third(false)) +
        actions(`${inviteBtn(!!cur.invited_at)}${copyBtn}${upload(auto ? 'Upload a different contract (PDF)' : 'Replace with a new PDF')}${auto ? '' : `<button class="btn btn-ghost btn-sm ep-danger" onclick="epWithdrawContract(${empId},${cur.id})">Withdraw</button>`}`) +
        noPin;
    } else {
      const signedCopy = cur.signed_doc_id ? `/api/employee-documents/${cur.signed_doc_id}` : `/api/contracts/${cur.id}/file`;
      html = row(`<a class="ep-doc-link" href="${signedCopy}" target="_blank" rel="noopener">${esc(cur.file_name)}</a>`,
          `Signed by ${esc(cur.signed_name || '')} · the signed copy is also under Documents on file`, '<span class="ep-status ep-status--on">Signed</span>') +
        steps(step('Ready in their portal', '', 'done'), step('Signed', day(cur.signed_at), 'done'), third(true)) +
        actions(`<a class="btn btn-ghost btn-sm" href="${signedCopy}" target="_blank" rel="noopener">Open the signed copy</a>` +
          (cur.signed_doc_id && st.email_on ? `<button class="btn btn-sm${cur.emailed_at ? ' btn-ghost' : ' btn-primary'}" onclick="epEmailSigned(${empId},${cur.id})">${cur.emailed_at ? 'Email it to them again' : 'Email it to them'}</button>` : '') +
          `${st.missing.length ? '' : `<button class="btn btn-ghost btn-sm" onclick="epSendTemplateContract(${empId})">Ask them to sign a new one</button>`}${upload('Send a different contract (PDF)')}`);
    }
    box.innerHTML = html;
  } catch { box.innerHTML = '<div class="ep-empty">Could not load the contract.</div>'; }
}

// What happened to the email, as a message for the admin
function epMailToast(data, sentText) {
  if (data.emailed) showToast(`${sentText} ${data.emailed_to}`, 'success');
  else showToast(`${data.email_problem || 'The email could not be sent'}.`, 'info', 6000);
}

// Emails them that their contract is waiting (or reminds them)
async function epInviteContract(empId) {
  const res = await fetch(`/api/employees/${empId}/contracts/invite`, { method: 'POST' }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'Could not send it', 'error'); return; }
  epMailToast(data, 'Emailed to');
  loadEmpContract(empId);
}

// A ready-made message with the sign-in link, to paste into an email or chat
async function epCopyInvite() {
  const c = _epContract, first = String(c.name || '').trim().split(/\s+/)[0] || 'there';
  const text = `Hi ${first}, your LPGP contract is ready to read and sign.\n\n1. Go to ${c.url}\n2. Choose "Staff Portal" and sign in with ${c.email || 'your email address'} and your 6-digit PIN (I will send that separately).\n3. Add your details, then read and sign your contract. It takes a few minutes.`;
  try { await navigator.clipboard.writeText(text); showToast('Message copied. Paste it into an email or chat.', 'success'); }
  catch { showToast('Could not copy it. Their sign-in page is ' + c.url, 'info', 8000); }
}

// Emails them their signed contract (again)
async function epEmailSigned(empId, contractId) {
  const res = await fetch(`/api/employees/${empId}/contracts/${contractId}/email`, { method: 'POST' }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'Could not send it', 'error'); return; }
  epMailToast(data, 'Signed copy emailed to');
  loadEmpContract(empId);
}

// For someone who finished onboarding without one: puts the template contract in their checklist
async function epSendTemplateContract(empId) {
  if (!await showConfirm('Ask them to sign their employment contract? It appears in their profile checklist, made from their record.')) return;
  const res = await fetch(`/api/employees/${empId}/contracts/generate`, { method: 'POST' }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'Could not send it', 'error'); return; }
  showToast(data.emailed ? `Sent. It is in their profile checklist, and they were emailed at ${data.emailed_to}.` : 'Sent. It is in their profile checklist to sign.', 'success');
  loadEmpContract(empId);
  loadEmpOnboarding(empId);
}

async function epUploadContract(empId, input) {
  const file = input.files[0];
  input.value = '';
  const doc = await readPdfFile(file);
  if (!doc) return;
  const res = await fetch(`/api/employees/${empId}/contracts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(doc) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'Upload failed', 'error'); return; }
  showToast((data.replaced ? 'Contract replaced. They will sign the new version.' : 'Contract sent. It is now in their onboarding to sign.') + (data.emailed ? ` They were emailed at ${data.emailed_to}.` : ''), 'success');
  loadEmpContract(empId);
  loadEmpOnboarding(empId);
}

async function epWithdrawContract(empId, id) {
  if (!await showConfirm('Withdraw this contract? It will be removed from their onboarding.')) return;
  const res = await fetch(`/api/contracts/${id}`, { method: 'DELETE' }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'Could not withdraw it', 'error'); return; }
  showToast('Contract withdrawn', 'success');
  loadEmpContract(empId);
  loadEmpOnboarding(empId);
}

// ── Probation, onboarding and payslips on the profile panel (admin only) ──
function probationDetailHtml(emp) {
  if (emp.probation_review_done_at) return `Review done ${fmtDateShort(emp.probation_review_done_at)}`;
  const days = probationDaysLeft(emp);
  const cls = days < 0 ? 'is-alert' : days <= 14 ? 'is-warn' : '';
  return `Ends ${fmtDateShort(emp.probation_end_date)} <span class="db-tag ${cls}">${probationLabel(days)}</span>
    <button type="button" class="btn btn-sm" style="margin-top:8px;display:block" onclick="epProbationDone(${emp.id})">Mark review done</button>`;
}

async function epProbationDone(empId) {
  const res = await fetch(`/api/employees/${empId}/probation/complete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not save', 'error'); return; }
  showToast('Probation review marked done', 'success');
  await loadEmpTable();
  if (_profileMode !== 'page') openEmployeeProfile(empId);
}

const ID_TYPE_LABEL = { passport: 'Passport', driving_licence: 'Driving licence', other: 'ID document' };

async function loadEmpOnboarding(empId) {
  const box = document.getElementById('epOnboarding');
  if (!box) return;
  const emp = (allEmployeesData || []).find(e => e.id === empId) || {};
  try {
    const res = await fetch(`/api/employees/${empId}/onboarding`);
    if (!res.ok) throw new Error();
    const o = await res.json();
    if (_profileEmpId !== empId) return;
    const applicable = Object.keys(o.steps).filter(k => o.steps[k] !== null);
    const done = applicable.filter(k => o.steps[k]).length;
    const status = o.completed ? `<span class="ep-status ep-status--on">Completed ${fmtDateShort(String(o.completed_at).slice(0, 10))}</span>`
      : o.required ? `<span class="ep-status ep-status--wait">Waiting for them · ${done}/${applicable.length} done</span>`
      : done ? `<span class="ep-status">${done}/${applicable.length} filled in</span>` : '<span class="ep-status">Not required</span>';
    const detail = (label, value, wide) => `<div class="ep-detail"${wide ? ' style="grid-column:1/-1"' : ''}><span>${label}</span><strong style="white-space:pre-line">${value || '<em>—</em>'}</strong></div>`;
    // Collapsed by default: what they entered at onboarding, plus their ID. Signed documents
    // are listed once, under Documents on file.
    box.innerHTML = `<details class="ep-pd"${_profileMode === 'page' ? ' open' : ''}>
      <summary><h3>Personal details</h3>${status}</summary>
      ${o.started ? `<div class="ep-details" style="margin:12px 0">
        ${detail('Date of birth', o.date_of_birth ? fmtDateShort(o.date_of_birth) : '')}
        ${detail('Emergency contact', [o.emergency_contact_name, o.emergency_contact_phone].filter(Boolean).map(esc).join(' · '))}
        ${detail('Address', esc(o.address), true)}
      </div>
      <div class="ep-row"><span>${o.id_doc ? esc(ID_TYPE_LABEL[o.id_doc.type] || 'ID document') : 'ID document'}<small>${o.id_doc ? esc(o.id_doc.name) + ' · encrypted · every view is logged' : 'Not uploaded'}</small></span>
        ${o.id_doc ? `<span class="ep-id-actions"><a class="btn btn-ghost btn-sm" href="/api/employees/${empId}/onboarding/id" target="_blank" rel="noopener" onclick="setTimeout(() => loadIdHistory(${empId}), 1500)">View</a>
          <button class="btn btn-ghost btn-sm ep-danger" onclick="epDeleteId(${empId})">Delete</button></span>` : ''}</div>
      <div id="epIdHistory" class="ep-id-history"></div>`
      : `<div class="ep-empty" style="margin-top:10px">${emp.portal_pin || emp.has_pin ? 'Nothing entered yet. They are asked to complete their profile when they sign in.' : 'No portal login yet.'}</div>`}
    </details>`;
    loadIdHistory(empId);
  } catch { box.innerHTML = '<div class="ep-empty">Could not load onboarding.</div>'; }
}

// Who uploaded, opened or deleted their ID
async function loadIdHistory(empId) {
  const el = document.getElementById('epIdHistory');
  if (!el) return;
  const res = await fetch(`/api/employees/${empId}/onboarding/id/history`).catch(() => null);
  const list = res && res.ok ? await res.json() : [];
  if (_profileEmpId !== empId) return;
  const when = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  el.innerHTML = list.length ? '<b>ID access history</b>' + list.slice(0, 8).map(e =>
    `<div>${esc({ uploaded: 'Uploaded', viewed: 'Viewed', deleted: 'Deleted' }[e.action] || e.action)}${e.by_name ? ' by ' + esc(e.by_name) : ''} · ${when(e.at)}</div>`).join('') : '';
}

async function epDeleteId(empId) {
  if (!await showConfirm('Delete their ID document? It is removed for good. They can upload a new one from their profile.')) return;
  const res = await fetch(`/api/employees/${empId}/onboarding/id`, { method: 'DELETE' }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not delete it', 'error'); return; }
  showToast('ID deleted', 'success');
  loadEmpOnboarding(empId);
}

// ── Place of work: where everyone works, set for several people in one go (admin) ──
// It is what a contract says under Location of Employment. One that is already signed keeps
// its wording; one still waiting for a signature follows what is chosen here.
const WORK_PLACES = [['office', 'In the office'], ['hybrid', 'Hybrid'], ['remote', 'Remote']];
let _wp = null;   // { q, rows: [{ id, name, sub, was, now }] }
const wpChanged = () => (_wp ? _wp.rows.filter(r => r.now !== r.was) : []);

async function openWorkPlaces() {
  const res = await fetch('/api/employees/all').catch(() => null);
  if (!res || !res.ok) { showToast('Could not load the list of people', 'error'); return; }
  const all = await res.json().catch(() => []);
  const here = (Array.isArray(all) ? all : []).filter(e => e.active).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  _wp = { q: '', rows: here.map(e => ({ id: Number(e.id), name: e.name || '',
    sub: [e.employment_type === 'self_employed' && e.currency === 'PHP' ? 'Philippines-based' : '', e.job_title || e.department || ''].filter(Boolean).join(' · '),
    was: ['office', 'hybrid', 'remote'].includes(e.work_arrangement) ? e.work_arrangement : 'office' })) };
  _wp.rows.forEach(r => { r.now = r.was; });
  let m = document.getElementById('workPlacesModal');
  if (!m) {
    m = document.createElement('div');
    m.className = 'modal-overlay';
    m.id = 'workPlacesModal';
    // (a click outside closes it only while nothing has been changed, so choices are not lost by a slip)
    m.addEventListener('click', e => { if (e.target === m && !wpChanged().length) closeModal('workPlacesModal'); });
    document.body.appendChild(m);
  }
  m.innerHTML = `<div class="modal wp-modal" style="max-width:640px">
    <div class="modal-header"><h2>Place of work</h2><button class="modal-close" aria-label="Close" onclick="closeModal('workPlacesModal')">✕</button></div>
    <p class="wp-lead">Where each person works. Their contract says this under Location of Employment.</p>
    <div class="wp-bar">
      <span class="wp-sum" id="wpSum"></span>
      ${_wp.rows.length > 8 ? '<input type="search" class="wp-search" id="wpSearch" placeholder="Search a name" autocomplete="off" aria-label="Search a name" oninput="_wp.q=this.value;wpDraw()">' : ''}
    </div>
    <div><div class="wp-list" id="wpList"></div></div>
    <p class="obf-foot wp-foot">A contract that is already signed stays exactly as it was signed. One still waiting for a signature follows what you choose here.</p>
    <div class="modal-footer">
      <button class="btn btn-ghost" onclick="closeModal('workPlacesModal')">Cancel</button>
      <button class="btn btn-primary" id="wpSave" onclick="saveWorkPlaces()" disabled>Save</button>
    </div>
  </div>`;
  wpDraw();
  openModal('workPlacesModal');
}

function wpDraw() {
  const list = document.getElementById('wpList');
  if (!list || !_wp) return;
  const q = (_wp.q || '').trim().toLowerCase(), shown = _wp.rows.filter(r => !q || r.name.toLowerCase().includes(q));
  list.innerHTML = shown.length ? shown.map(r => `<div class="wp-row${r.now !== r.was ? ' is-changed' : ''}">
      <span class="emp-avatar" aria-hidden="true">${esc(empInitials(r.name))}</span>
      <span class="wp-who"><b>${esc(r.name)}</b>${r.sub ? `<small title="${esc(r.sub)}">${esc(r.sub)}</small>` : ''}</span>
      <span class="emp-seg wp-seg" role="group" aria-label="Where ${esc(r.name)} works">${WORK_PLACES.map(([v, label]) =>
        `<button type="button" class="${r.now === v ? 'active' : ''}" aria-pressed="${r.now === v}" onclick="wpSet(${r.id}, '${v}')">${label}</button>`).join('')}</span>
    </div>`).join('') : `<p class="wp-none">${_wp.rows.length ? 'Nobody by that name.' : 'There is nobody on the books yet.'}</p>`;
  const count = v => _wp.rows.filter(r => r.now === v).length, n = wpChanged().length;
  const sum = document.getElementById('wpSum'), save = document.getElementById('wpSave');
  if (sum) sum.textContent = `${count('office')} in the office · ${count('hybrid')} hybrid · ${count('remote')} remote`;
  if (save) { save.disabled = !n; save.textContent = n ? `Save ${n} ${n === 1 ? 'change' : 'changes'}` : 'Save'; }
}

function wpSet(id, where) {
  const r = _wp && _wp.rows.find(x => x.id === id);
  if (!r || r.now === where) return;
  r.now = where;
  const top = document.getElementById('wpList') ? document.getElementById('wpList').scrollTop : 0;
  wpDraw();
  if (document.getElementById('wpList')) document.getElementById('wpList').scrollTop = top;
}

async function saveWorkPlaces() {
  const changes = wpChanged().map(r => ({ id: r.id, work_arrangement: r.now }));
  if (!changes.length) return;
  const btn = document.getElementById('wpSave');
  if (btn) btn.disabled = true;
  const res = await fetch('/api/employees/work-arrangements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ changes }) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { if (btn) btn.disabled = false; showToast(data.error || 'Could not save. Check the connection and try again.', 'error'); return; }
  closeModal('workPlacesModal');
  showToast(`Place of work saved for ${changes.length} ${changes.length === 1 ? 'person' : 'people'}`, 'success');
  _wp = null;
  loadEmpTable();
}

// ── Onboarding files: the company's own NDA and starter sheet (admin) ──
const OB_FILES = {
  nda: { title: 'Team member agreement', who: 'Everyone signs this: employees and contractors', empty: 'Upload the agreement as a PDF. Staff read it in the platform and sign it; a signed copy goes on their employee file.' },
};

async function openOnboardingFiles() {
  const [res, mailRes] = await Promise.all([fetch('/api/onboarding/templates').catch(() => null), fetch('/api/email/status').catch(() => null)]);
  if (!res || !res.ok) { showToast('Could not load the onboarding files', 'error'); return; }
  const meta = await res.json();
  const mail = mailRes && mailRes.ok ? await mailRes.json() : { configured: false };
  let m = document.getElementById('obFilesModal');
  if (!m) {
    m = document.createElement('div');
    m.className = 'modal-overlay';
    m.id = 'obFilesModal';
    m.addEventListener('click', e => { if (e.target === m) closeModal('obFilesModal'); });
    document.body.appendChild(m);
  }
  const kb = b => b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
  const slot = key => {
    const f = meta[key], o = OB_FILES[key];
    return `<div class="obf-slot">
      <div class="obf-head"><div><h3>${o.title}</h3><small>${o.who}</small></div>
        ${f ? '<span class="ep-status ep-status--on">In use</span>' : '<span class="ep-status">Not set</span>'}</div>
      ${f ? `<div class="obf-file"><span class="ob-pdf-badge">PDF</span>
          <div><strong>${esc(f.file_name)}</strong><small>${f.builtin ? 'The standard agreement, worded for employees and contractors alike' : `${kb(f.file_size)} · updated ${fmtDateShort(String(f.updated_at).slice(0, 10))}${f.uploaded_by ? ' by ' + esc(f.uploaded_by) : ''}`}</small></div></div>`
        : `<p class="obf-empty">${o.empty}</p>`}
      <div class="obf-actions">
        ${f ? `<a class="btn btn-ghost btn-sm" href="/api/onboarding/templates/${key}/file" target="_blank" rel="noopener">View</a>` : ''}
        <label class="btn btn-sm">${f ? 'Upload a new version' : 'Upload PDF'}<input type="file" accept=".pdf,application/pdf" hidden onchange="uploadOnboardingFile('${key}', this)"></label>
        ${f && !f.builtin ? `<button class="btn btn-ghost btn-sm ep-danger" onclick="removeOnboardingFile('${key}')">${key === 'nda' ? 'Go back to the standard agreement' : 'Remove'}</button>` : ''}
      </div>
      <div class="obf-note" id="obfNote-${key}"></div>
    </div>`;
  };
  m.innerHTML = `<div class="modal" style="max-width:600px">
    <div class="modal-header"><h2>Onboarding files</h2><button class="modal-close" onclick="closeModal('obFilesModal')">✕</button></div>
    <p style="font-size:0.82rem;color:var(--muted);margin:0 0 14px">These are shown to staff in the onboarding screen. They read each one in full, then sign, and the signed PDF is stored on their employee file. PDFs up to 3 MB.</p>
    ${slot('nda')}
    <div class="obf-slot"><div class="obf-head"><div><h3>New starter form</h3><small>Payroll staff added from now on</small></div><span class="ep-status ep-status--on">Built in</span></div>
      <p class="obf-empty">New payroll staff answer HMRC's starter checklist questions and give their bank details in onboarding. A PDF for your accountant is saved under Documents on file.</p></div>
    <div class="obf-slot"><div class="obf-head"><div><h3>${mail.configured ? 'Emails to staff' : 'Signed copies'}</h3><small>${mail.configured ? 'Their signed contract and agreement, sent to them the moment they sign' : 'Where staff find what they have signed'}</small></div>
        ${mail.configured ? '<span class="ep-status ep-status--on">On</span>' : '<span class="ep-status ep-status--on">In their portal</span>'}</div>
      <p class="obf-empty">${mail.configured
        ? `Sent from ${esc(mail.from || 'the site mailbox')}. ${mail.office ? `Notes for the office (someone signed, someone finished onboarding) go to ${esc(mail.office)}.` : 'No office address is set, so the office is not emailed when someone signs.'}`
        : 'Staff open and download their signed contract, agreement and starter form under My documents on their profile in the staff portal. Nothing is emailed.'}</p>
      ${mail.configured ? '<div class="obf-actions"><button class="btn btn-sm" onclick="sendTestEmail(this)">Send a test email</button></div>' : ''}
      <div class="obf-note" id="obfNote-email"></div></div>
    <div class="obf-foot">A new version applies to everyone who signs from now on. Copies people already signed stay on their files unchanged; to have someone sign the new version, open their profile and choose "Make them onboard again".</div>
  </div>`;
  openModal('obFilesModal');
}

// Proves the mailbox works: a test message to the office address
async function sendTestEmail(btn) {
  const note = document.getElementById('obfNote-email');
  btn.disabled = true;
  const res = await fetch('/api/email/test', { method: 'POST' }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  btn.disabled = false;
  if (!note) return;
  const ok = !!(res && res.ok && data.sent);
  note.className = 'obf-note ' + (ok ? 'is-ok' : 'is-bad');
  note.textContent = ok ? `Test email sent to ${data.to}. Check that inbox (and the junk folder).`
    : `${data.problem || data.error || 'The test email could not be sent'}${data.detail ? ': ' + data.detail : ''}.`;
}

async function uploadOnboardingFile(key, input) {
  const f = input.files[0];
  input.value = '';
  const doc = await readPdfFile(f);
  if (!doc) return;
  const res = await fetch('/api/onboarding/templates/' + key, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(doc) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'Upload failed', 'error'); return; }
  await openOnboardingFiles();
  const note = document.getElementById('obfNote-' + key);
  if (note) {
    note.className = 'obf-note is-ok';
    note.textContent = `Uploaded (${data.pages} page${data.pages === 1 ? '' : 's'}). New signatures will be on this file.`;
  }
  showToast(OB_FILES[key].title + ' uploaded', 'success');
}

async function removeOnboardingFile(key) {
  if (!await showConfirm(key === 'nda'
    ? 'Go back to the standard team member agreement? Copies people already signed stay on their files.'
    : `Remove the ${OB_FILES[key].title} file? Documents people already signed stay on their files.`)) return;
  const res = await fetch('/api/onboarding/templates/' + key, { method: 'DELETE' }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not remove it', 'error'); return; }
  showToast('Removed', 'success');
  openOnboardingFiles();
}

async function openNdaEditor() {
  const res = await fetch('/api/nda-text').catch(() => null);
  const d = res && res.ok ? await res.json() : { text: '' };
  let m = document.getElementById('ndaEditModal');
  if (!m) {
    m = document.createElement('div');
    m.className = 'modal-overlay';
    m.id = 'ndaEditModal';
    m.addEventListener('click', e => { if (e.target === m) closeModal('ndaEditModal'); });
    document.body.appendChild(m);
  }
  m.innerHTML = `<div class="modal" style="max-width:640px">
    <div class="modal-header"><h2>NDA wording</h2><button class="modal-close" onclick="closeModal('ndaEditModal')">✕</button></div>
    <p style="font-size:0.8rem;color:var(--muted);margin:0 0 10px">${d.is_default ? 'This is a generic starting point. Replace it with wording your solicitor has approved.' : 'This is what new starters read and sign.'} Changes apply to people who sign from now on; signed copies keep the text they signed.</p>
    <textarea id="ndaEditText" class="form-control" rows="16" style="width:100%;font:13px/1.5 var(--font-sans)">${esc(d.text)}</textarea>
    <div style="display:flex;gap:10px;justify-content:space-between;margin-top:14px">
      <button class="btn btn-ghost" onclick="saveNdaText(true)">Reset to default</button>
      <span style="display:flex;gap:10px"><button class="btn btn-ghost" onclick="closeModal('ndaEditModal')">Cancel</button><button class="btn btn-primary" onclick="saveNdaText(false)">Save</button></span>
    </div></div>`;
  openModal('ndaEditModal');
}

async function saveNdaText(reset) {
  const text = reset ? '' : document.getElementById('ndaEditText').value;
  if (!reset && text.trim().length < 20) { showToast('The NDA text looks too short', 'error'); return; }
  const res = await fetch('/api/nda-text', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not save', 'error'); return; }
  showToast(reset ? 'Reset to the default wording' : 'NDA wording saved', 'success');
  closeModal('ndaEditModal');
}

// ── Warnings (admin) ──
const WARNING_LABEL = { verbal: 'Verbal warning', written: 'Written warning', final: 'Final written warning' };

async function loadEmpWarnings(empId) {
  const box = document.getElementById('epWarnings');
  if (!box) return;
  try {
    const res = await fetch(`/api/employees/${empId}/warnings`);
    if (!res.ok) throw new Error();
    const list = await res.json();
    if (_profileEmpId !== empId) return;
    const count = document.getElementById('epWarnCount');
    if (count) count.textContent = list.length ? String(list.length) : '';
    box.innerHTML = list.length ? list.map(w => `<div class="ep-row ep-warn">
        <span><b>${esc(WARNING_LABEL[w.level] || 'Warning')}</b> · ${fmtDateShort(w.issued_on)}
          <small class="ep-warn-reason">${esc(w.reason)}</small>${w.issued_by ? `<small>Added by ${esc(w.issued_by)}</small>` : ''}</span>
        <button class="btn btn-ghost btn-sm ep-danger" onclick="epDeleteWarning(${empId},${w.id})">Remove</button>
      </div>`).join('')
      : '<div class="ep-empty">No warnings.</div>';
  } catch { box.innerHTML = '<div class="ep-empty">Could not load warnings.</div>'; }
}

function epToggleWarningForm(show) {
  const f = document.getElementById('epWarnForm');
  if (!f) return;
  f.classList.toggle('hidden', !show);
  if (show) document.getElementById('epWarnReason').focus();
  else { document.getElementById('epWarnReason').value = ''; document.getElementById('epWarnLevel').value = 'written'; }
}

async function epAddWarning(empId) {
  const reason = document.getElementById('epWarnReason').value.trim();
  if (!reason) { showToast('Give the reason for the warning', 'error'); return; }
  const res = await fetch(`/api/employees/${empId}/warnings`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason, level: document.getElementById('epWarnLevel').value, issued_on: document.getElementById('epWarnDate').value }),
  }).catch(() => null);
  if (!res || !res.ok) {
    const err = res ? await res.json().catch(() => ({})) : {};
    showToast(err.error || 'Could not save the warning', 'error');
    return;
  }
  showToast('Warning added. They have been notified.', 'success');
  epToggleWarningForm(false);
  loadEmpWarnings(empId);
}

async function epDeleteWarning(empId, id) {
  if (!await showConfirm('Remove this warning? It disappears from their portal too.')) return;
  const res = await fetch(`/api/warnings/${id}`, { method: 'DELETE' }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not remove', 'error'); return; }
  showToast('Warning removed', 'success');
  loadEmpWarnings(empId);
}

async function loadEmpPayslips(empId) {
  const box = document.getElementById('epPayslips');
  if (!box) return;
  try {
    const res = await fetch(`/api/employees/${empId}/payslips`);
    if (!res.ok) throw new Error();
    const slips = await res.json();
    if (_profileEmpId !== empId) return;
    box.innerHTML = slips.length ? slips.map(p => `<div class="ep-row">
        <span><a class="ep-doc-link" href="/api/payslips/${p.id}/file" target="_blank" rel="noopener">${MONTHS[p.pay_month]} ${p.pay_year}</a>
          <small>${esc(p.file_name)} · ${docKb(p.file_size)} · uploaded ${fmtDateShort(String(p.created_at).slice(0, 10))}</small></span>
        <button class="btn btn-ghost btn-sm ep-danger" onclick="epDeletePayslip(${empId},${p.id})">Delete</button>
      </div>`).join('')
      : '<div class="ep-empty">No payslips yet. Upload the PDF: the month and the amount paid are read from it, the payment is logged, and they will see it in their portal.</div>';
  } catch { box.innerHTML = '<div class="ep-empty">Could not load payslips.</div>'; }
}

// Payslips added from a person's profile go through the same steps as on the Salary page:
// each is read, checked against the name and the month printed on it, filed, and the
// payment logged if the month has none. The month box is only for one that cannot be read.
async function epUploadPayslip(empId, input) {
  const files = [...input.files];
  input.value = '';
  if (!files.length) return;
  const ym = document.getElementById('epSlipMonth').value, now = payNow();
  const [year, month] = /^\d{4}-\d{2}$/.test(ym) ? ym.split('-').map(Number) : [now.year, now.month];
  if (!_pay.data[year]) { try { await payFetchYear(year); } catch {} }
  _pay.afterSlips = () => { if (_profileEmpId === empId) openEmployeeProfile(empId); };   // (their pay figures changed too, not only the list)
  payTakeFiles(files, { id: empId, year, month });
}

async function epDeletePayslip(empId, id) {
  if (!await showConfirm('Delete this payslip? They will no longer see it. Any payment logged for that month stays logged: change or delete it from their year on the Salary page.')) return;
  const res = await fetch(`/api/payslips/${id}`, { method: 'DELETE' }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not delete', 'error'); return; }
  showToast('Payslip deleted', 'success');
  loadEmpPayslips(empId);
}

// ── Bank holidays (admin calendar) ──
let _bhYear = new Date().getFullYear();

async function openBankHolidaysModal(year) {
  if (year) _bhYear = year;
  const isAdmin = currentUser && currentUser.role === 'admin';
  const res = await fetch(`/api/bank-holidays?year=${_bhYear}`).catch(() => null);
  const list = res && res.ok ? await res.json() : [];
  let m = document.getElementById('bankHolidaysModal');
  if (!m) {
    m = document.createElement('div');
    m.className = 'modal-overlay';
    m.id = 'bankHolidaysModal';
    m.addEventListener('click', e => { if (e.target === m) closeModal('bankHolidaysModal'); });
    document.body.appendChild(m);
  }
  const region = { GB: 'England & Wales', AE: 'UAE', PH: 'Philippines', ALL: 'Everyone' };
  const fmt = d => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  m.innerHTML = `<div class="modal" style="max-width:560px">
    <div class="modal-header"><h2>Bank holidays</h2><button class="modal-close" onclick="closeModal('bankHolidaysModal')">✕</button></div>
    <p style="font-size:0.8rem;color:var(--muted);margin:0 0 10px">Staff see these in their portal calendar, and they never count against a holiday request. England &amp; Wales dates are worked out automatically; add any others (another country, a company closure).</p>
    <div style="display:flex;align-items:center;justify-content:center;gap:14px;margin-bottom:8px">
      <button class="btn btn-ghost btn-sm" onclick="openBankHolidaysModal(${_bhYear - 1})">‹</button><strong>${_bhYear}</strong>
      <button class="btn btn-ghost btn-sm" onclick="openBankHolidaysModal(${_bhYear + 1})">›</button>
    </div>
    <div class="ep-list" style="max-height:300px;overflow:auto">
      ${list.length ? list.map(h => `<div class="ep-row"><span>${esc(h.name)}<small>${fmt(h.date)} · ${region[h.region] || h.region}${h.builtin ? '' : ' · added by you'}</small></span>
        ${!h.builtin && isAdmin ? `<button class="btn btn-ghost btn-sm ep-danger" onclick="deleteBankHoliday(${h.id})">Remove</button>` : ''}</div>`).join('')
        : '<div class="ep-empty">No holidays for this year.</div>'}
    </div>
    ${isAdmin ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px;align-items:flex-end">
      <div class="form-group" style="margin:0"><label>Date</label><input type="date" id="bhDate" value="${_bhYear}-01-01"></div>
      <div class="form-group" style="margin:0;flex:1;min-width:140px"><label>Name</label><input type="text" id="bhName" placeholder="e.g. Eid al-Fitr" maxlength="80"></div>
      <div class="form-group" style="margin:0"><label>Applies to</label><select id="bhRegion"><option value="ALL">Everyone</option><option value="GB">England &amp; Wales (£ staff)</option><option value="AE">UAE (AED staff)</option><option value="PH">Philippines (₱ staff)</option></select></div>
      <button class="btn btn-primary" onclick="addBankHoliday()">Add</button>
    </div>` : ''}
  </div>`;
  openModal('bankHolidaysModal');
}

async function addBankHoliday() {
  const date = document.getElementById('bhDate').value, name = document.getElementById('bhName').value.trim();
  const region = document.getElementById('bhRegion').value;
  if (!date || !name) { showToast('Enter a date and a name', 'error'); return; }
  const res = await fetch('/api/bank-holidays', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, name, region }) }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not add', 'error'); return; }
  showToast('Bank holiday added', 'success');
  _calHolidays = {};
  if (document.getElementById('page-calendar')?.classList.contains('active')) loadCalendar();
  openBankHolidaysModal(Number(date.slice(0, 4)));
}

async function deleteBankHoliday(id) {
  const res = await fetch(`/api/bank-holidays/${id}`, { method: 'DELETE' }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not remove', 'error'); return; }
  _calHolidays = {};
  if (document.getElementById('page-calendar')?.classList.contains('active')) loadCalendar();
  openBankHolidaysModal();
}

function epEdit(empId) {
  const emp = (allEmployeesData || []).find(e => e.id === empId);
  closeEmployeeProfile();
  if (emp) openEmpModal(emp);
}

// Events this person is on the team for: the events of the producer teams they are on,
// with their role on each. Teams are set on the Portfolio page.
async function loadEmpEvents(empId, boxId) {
  const box = document.getElementById(boxId);
  if (!box) return;
  try {
    const [rolesRes, evRes] = await Promise.all([
      fetch(`/api/employees/${empId}/producer-teams`),
      portfolioData.length || !canOpen('portfolio') ? null : fetch('/api/portfolio-events'),
    ]);
    const roles = rolesRes.ok ? await rolesRes.json() : [];
    if (evRes && evRes.ok) { const d = await evRes.json(); if (Array.isArray(d) && !portfolioData.length) portfolioData = d; }
    const rolesOn = e => PORT_TEAM_ROLES.filter(r => roles.some(x => x.key === portGroupKey(e.producer) && x.role === r.key)).map(r => r.label);
    const when = e => (e.event_date ? String(e.event_date).slice(0, 10) : e.programme_year ? `${e.programme_year}-12-32` : '9999');
    const mine = portfolioData.filter(e => rolesOn(e).length).sort((a, b) => when(a).localeCompare(when(b)) || String(a.name).localeCompare(String(b.name)));
    box.innerHTML = mine.length ? mine.map(e => `<div class="ep-row">
        <span>${esc(e.name)}<small>${(e.event_date || e.programme_year) ? esc(fmtEventDate(e, { long: true })) : 'Date TBC'}</small></span>
        <span class="epr-roles">${rolesOn(e).map(esc).join(' · ')}</span>
      </div>`).join('')
      : '<div class="ep-empty">Not on any event team yet. Teams are set on the Portfolio page.</div>';
  } catch { box.innerHTML = '<div class="ep-empty">Could not load events.</div>'; }
}

// ─── TRACKING ────────────────────────────────────────────────────────────────
async function loadEmployeeRecords() {
  const empId = document.getElementById('trackEmp').value;
  if (!empId) return;

  const month = document.getElementById('trackMonth').value;
  let from = '', to = '';
  if (month) {
    from = month + '-01';
    const d = new Date(month + '-01');
    d.setMonth(d.getMonth() + 1); d.setDate(0);
    to = d.toISOString().slice(0, 10);
  }

  const params = new URLSearchParams();
  if (from) params.append('from', from);
  if (to) params.append('to', to);

  const [recRes, yearStatsRes] = await Promise.all([
    fetch(`/api/records/${empId}?${params}`),
    fetch(`/api/employees/${empId}/year-stats?year=${(from || today()).slice(0,4)}`)
  ]);
  const records = await recRes.json();
  const yearStats = await yearStatsRes.json();
  const emp = employees.find(e => e.id === parseInt(empId));

  document.getElementById('trackTableTitle').textContent =
    emp ? `${emp.name} – ${month || 'All'}` : 'Records';

  // Days-off allowance banner
  const banner = document.getElementById('daysOffBanner');
  if (emp) {
    const allowance  = yearStats.allowance_days;
    const used       = yearStats.total_days_off;
    const remaining  = yearStats.remaining_allowance;
    const excess     = yearStats.excess_days;
    const dailyRate  = yearStats.daily_rate || emp.daily_rate || 0;
    const deduction  = yearStats.excess_deduction || 0;
    const exemptDays = yearStats.exempt_days || 0;
    const chargedDays = yearStats.charged_days != null ? yearStats.charged_days : excess;
    const waived     = yearStats.waived_deduction || 0;
    const typeLabel  = emp.employment_type === 'self_employed' ? 'Self-Employed' : 'Payroll';
    const exemptNote = exemptDays > 0
      ? `<span style="opacity:0.4">·</span><span style="color:var(--positive)">${exemptDays} day(s) marked <strong>no deduct</strong></span>`
      : '';

    if (excess > 0) {
      // Excess days that are all exempt cost nothing — don't shout about them
      banner.className = deduction > 0 ? 'alert alert-error' : 'alert alert-success';
      const breakdown = yearStats.breakdown || [];
      const breakdownHtml = breakdown.map(b => {
        const exemptPart = b.exempt_days > 0
          ? ` <small style="opacity:0.85;color:var(--positive)">+${b.exempt_days}d no deduct</small>`
          : '';
        return `<span>${MONTHS[b.month]}: ${b.days}d × £${parseFloat(b.rate).toFixed(2)} = <strong>£${b.deduction.toFixed(2)}</strong>${exemptPart}
         <small style="opacity:0.7">(${b.working_days} working days)</small></span>`;
      }).join('<span style="opacity:0.4">·</span>');
      banner.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:6px;width:100%">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
            <span><strong>${typeLabel} — Days Off ${yearStats.year}:</strong>
              ${used} used / ${allowance} allowed &nbsp;·&nbsp;
              <strong>${excess} excess day(s)</strong>
              ${exemptNote}
            </span>
            <span style="font-size:1rem;font-weight:800;color:${deduction > 0 ? 'var(--danger)' : 'var(--positive)'}">
              ${deduction > 0 ? `−£${deduction.toFixed(2)} deduction` : 'No deduction'}
            </span>
          </div>
          <div style="font-size:0.78rem;background:var(--surface-2);border-radius:3px;padding:6px 10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <span>📐</span>
            <span>${used} used − ${allowance} free = <strong>${excess} excess</strong>${chargedDays !== excess ? `, <strong>${chargedDays}</strong> chargeable` : ''}</span>
            ${waived > 0 ? `<span style="opacity:0.4">·</span><span style="color:var(--positive)">£${waived.toFixed(2)} waived on no-deduct days</span>` : ''}
            <span style="opacity:0.4">·</span>
            <span>Rate = annual ÷ 12 ÷ working days in month</span>
            <span style="opacity:0.4">·</span>
            ${breakdownHtml}
          </div>
        </div>`;
    } else {
      banner.className = 'alert alert-success';
      banner.innerHTML = `<strong>${typeLabel} — Days Off ${yearStats.year}:</strong>
        ${used} used / ${allowance} allowed &nbsp;|&nbsp; <strong>${remaining} day(s) remaining</strong>
        ${exemptDays > 0 ? `&nbsp;|&nbsp; <span style="color:var(--positive)">${exemptDays} marked no deduct</span>` : ''}`;
    }
    banner.classList.remove('hidden');
  }

  // Stats bar
  const statsBar = document.getElementById('empStatsBar');
  if (records.length && emp) {
    const refTotal = records.reduce((a, b) => a + (b.ref_amount || 0), 0);
    const fullDays = records.filter(r => r.is_day_off === 1).length;
    const halfDays = records.filter(r => r.is_day_off === 0.5).length;
    statsBar.innerHTML = `
      <div class="stat-card"><div class="stat-label">Break (total)</div><div class="stat-value">${records.filter(r=>!r.is_day_off).reduce((a,b)=>a+b.break_minutes,0)}m</div></div>
      <div class="stat-card yellow"><div class="stat-label">Phone Time</div><div class="stat-value">${records.reduce((a,b)=>a+b.phone_minutes,0)}m</div></div>
      <div class="stat-card yellow"><div class="stat-label">Wasted Time</div><div class="stat-value">${records.reduce((a,b)=>a+b.wasted_minutes,0)}m</div></div>
      <div class="stat-card yellow"><div class="stat-label">Late Arrivals</div><div class="stat-value">${records.reduce((a,b)=>a+b.late_minutes,0)}m</div></div>
      <div class="stat-card red"><div class="stat-label">Full Days Off</div><div class="stat-value">${fullDays}</div></div>
      <div class="stat-card red"><div class="stat-label">Half Days Off</div><div class="stat-value">${halfDays}</div></div>
      <div class="stat-card blue"><div class="stat-label">Ref. Potential (not deducted)</div><div class="stat-value" style="font-size:1.3rem">£${refTotal.toFixed(2)}</div></div>
    `;
    statsBar.classList.remove('hidden');
  } else {
    statsBar.classList.add('hidden');
  }

  // Records table
  const tbody = document.getElementById('trackTable');
  const empty = document.getElementById('trackEmpty');
  tbody.innerHTML = '';
  if (!records.length) { empty.classList.remove('hidden'); }
  else {
    empty.classList.add('hidden');
    records.forEach(r => {
      const tr = document.createElement('tr');
      if (r.is_day_off > 0) tr.classList.add('day-off-row');
      const excessBreak = Math.max(0, r.break_minutes - ALLOWED_BREAK);
      const adjSign = r.manual_adj_minutes > 0 ? '+' : '';
      const dayOffLabel = r.is_day_off === 1 ? '<span class="badge badge-red">Full day</span>'
                        : r.is_day_off === 0.5 ? '<span class="badge badge-yellow">Half day</span>'
                        : '—';
      const noDeductBadge = r.is_day_off > 0 && r.no_deduction
        ? ' <span class="badge badge-green" title="Logged as a day off, but never deducted from salary">No deduct</span>'
        : '';
      tr.innerHTML = `
        <td><strong>${r.record_date}</strong></td>
        <td>${r.break_minutes}m ${excessBreak > 0 ? `<span class="badge badge-red">+${excessBreak}m</span>` : '<span class="badge badge-green">OK</span>'}</td>
        <td>${r.phone_minutes > 0 ? `<span class="badge badge-yellow">${r.phone_minutes}m</span>` : '—'}</td>
        <td>${r.wasted_minutes > 0 ? `<span class="badge badge-yellow">${r.wasted_minutes}m</span>` : '—'}</td>
        <td>${r.late_minutes > 0 ? `<span class="badge badge-red">${r.late_minutes}m</span>` : '—'}</td>
        <td>${dayOffLabel}${noDeductBadge}</td>
        <td>
          ${r.manual_adj_minutes !== 0 ? `<span class="badge ${r.manual_adj_minutes > 0 ? 'badge-red' : 'badge-green'}">${adjSign}${r.manual_adj_minutes}m</span>` : ''}
          <button class="btn btn-ghost btn-sm" onclick="openAdjModal(${r.employee_id},'${r.record_date}')">Adj</button>
        </td>
        <td style="color:var(--muted)">${r.ref_minutes || 0}m</td>
        <td style="color:var(--primary);font-size:0.8rem" title="Reference only — not deducted from salary">£${(r.ref_amount||0).toFixed(2)} <span style="opacity:0.5;font-size:0.68rem">ref</span></td>
        <td style="max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.notes||'')}">${esc(r.notes||'')||'—'}</td>
        <td style="white-space:nowrap">
          <button class="btn btn-ghost btn-sm" onclick="openEditRecord(${r.id},${r.employee_id},'${r.record_date}',${r.break_minutes},${r.phone_minutes},${r.wasted_minutes},${r.late_minutes},${r.is_day_off},${esc(JSON.stringify(r.notes || ''))},${!!r.no_deduction})">Edit</button>
          <button class="btn btn-danger btn-sm" onclick="deleteRecord(${r.id})">Del</button>
        </td>`;
      tbody.appendChild(tr);
    });
  }

  // Payments section kept hidden — salary management is in the Salary page
  document.getElementById('paymentsSection')?.classList.add('hidden');
}

// ─── RECORD MODAL ────────────────────────────────────────────────────────────
function openRecordModal() {
  const empId = document.getElementById('trackEmp').value;
  if (!empId) return showToast('Please select an employee first', 'info');
  document.getElementById('recId').value = '';
  document.getElementById('recEmpId').value = empId;
  document.getElementById('recEmpRow').classList.add('hidden');
  document.getElementById('recDate').value = today();
  document.getElementById('recBreak').value = 40;
  document.getElementById('recPhone').value = 0;
  document.getElementById('recWasted').value = 0;
  document.getElementById('recLate').value = 0;
  document.getElementById('recDayOff').value = '0';
  document.getElementById('recNoDeduction').checked = false;
  document.getElementById('recNotes').value = '';
  document.getElementById('recFields').style.display = '';
  document.getElementById('recNoDeductRow').style.display = 'none';
  document.getElementById('recordModalTitle').textContent = 'Add record';
  document.getElementById('recPreview').classList.add('hidden');
  updatePreview();
  openModal('recordModal');
}

function openEditRecord(id, empId, date, brk, phone, wasted, late, dayOff, notes, noDeduction) {
  document.getElementById('recId').value = id;
  document.getElementById('recEmpId').value = empId;
  document.getElementById('recEmpRow').classList.add('hidden');
  document.getElementById('recDate').value = date;
  document.getElementById('recBreak').value = brk;
  document.getElementById('recPhone').value = phone;
  document.getElementById('recWasted').value = wasted;
  document.getElementById('recLate').value = late;
  document.getElementById('recDayOff').value = String(dayOff);
  document.getElementById('recNoDeduction').checked = !!noDeduction;
  document.getElementById('recNotes').value = notes;
  document.getElementById('recFields').style.display = dayOff > 0 ? 'none' : '';
  document.getElementById('recNoDeductRow').style.display = dayOff > 0 ? '' : 'none';
  document.getElementById('recordModalTitle').textContent = 'Edit record';
  updatePreview();
  openModal('recordModal');
}

function toggleDayOff() {
  const dayOff = parseFloat(document.getElementById('recDayOff').value);
  document.getElementById('recFields').style.display = dayOff > 0 ? 'none' : '';
  // The exemption only means anything for a day off
  document.getElementById('recNoDeductRow').style.display = dayOff > 0 ? '' : 'none';
  if (!(dayOff > 0)) document.getElementById('recNoDeduction').checked = false;
  updatePreview();
}

function updatePreview() {
  const empId = document.getElementById('recEmpId').value;
  const emp = employees.find(e => e.id === parseInt(empId));
  const dayOff = parseFloat(document.getElementById('recDayOff').value) || 0;
  const box = document.getElementById('recPreview');
  if (!emp) { box.classList.add('hidden'); return; }

  const rate = emp.daily_rate;
  const ratePerMin = rate / SHIFT_MINS;

  let html = '';
  if (dayOff > 0) {
    const label = dayOff === 1 ? 'Full day off' : 'Half day off';
    const typeNote = emp.employment_type === 'self_employed'
      ? ' (check year allowance — self-employed: 5 days a year, pro-rated in the year they start or leave)'
      : ' (check year allowance — payroll: 20 days a year, pro-rated in the year they start or leave)';
    const noDeduct = document.getElementById('recNoDeduction')?.checked;
    html = `<h3>Day off note</h3>
      <div class="deduction-row"><span>${label}${typeNote}</span></div>
      <div class="deduction-row" style="font-size:0.8rem;color:var(--muted)">Day-off deductions are calculated at year level based on your allowance.</div>
      ${noDeduct ? `<div class="deduction-row" style="font-size:0.8rem;color:var(--positive);font-weight:600">✓ Not deducted: this day is logged and counts in the days-used total, but will never be deducted from salary.</div>` : ''}`;
  } else {
    const brk = parseInt(document.getElementById('recBreak').value) || 0;
    const phone = parseInt(document.getElementById('recPhone').value) || 0;
    const wasted = parseInt(document.getElementById('recWasted').value) || 0;
    const late = parseInt(document.getElementById('recLate').value) || 0;
    const excessBreak = Math.max(0, brk - ALLOWED_BREAK);
    const total = excessBreak + phone + wasted + late;
    if (total === 0) { box.classList.add('hidden'); return; }

    html = `<h3>Reference preview <span style="font-size:0.72rem;font-weight:500;opacity:0.7">(for your records — not deducted from salary)</span></h3>`;
    if (excessBreak > 0) html += `<div class="deduction-row"><span>Excess break (${brk}m – ${ALLOWED_BREAK}m)</span><span>${excessBreak}m / £${(excessBreak*ratePerMin).toFixed(2)}</span></div>`;
    if (phone > 0)  html += `<div class="deduction-row"><span>Phone time</span><span>${phone}m / £${(phone*ratePerMin).toFixed(2)}</span></div>`;
    if (wasted > 0) html += `<div class="deduction-row"><span>Wasted time</span><span>${wasted}m / £${(wasted*ratePerMin).toFixed(2)}</span></div>`;
    if (late > 0)   html += `<div class="deduction-row"><span>Late arrival</span><span>${late}m / £${(late*ratePerMin).toFixed(2)}</span></div>`;
    html += `<div class="deduction-row total"><span>Total (reference only)</span><span>${total}m / £${(total*ratePerMin).toFixed(2)}</span></div>`;
  }
  box.innerHTML = html;
  box.classList.remove('hidden');
}

async function saveRecord() {
  const id = document.getElementById('recId').value;
  const body = {
    employee_id: parseInt(document.getElementById('recEmpId').value),
    record_date: document.getElementById('recDate').value,
    break_minutes: parseInt(document.getElementById('recBreak').value) || 0,
    phone_minutes: parseInt(document.getElementById('recPhone').value) || 0,
    wasted_minutes: parseInt(document.getElementById('recWasted').value) || 0,
    late_minutes: parseInt(document.getElementById('recLate').value) || 0,
    is_day_off: parseFloat(document.getElementById('recDayOff').value) || 0,
    no_deduction: document.getElementById('recNoDeduction').checked,
    notes: document.getElementById('recNotes').value
  };
  const res = await fetch(id ? `/api/records/${id}` : '/api/records', {
    method: id ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  if (!res.ok) { const e = await res.json(); return showToast(e.error, 'error'); }
  showToast('Record saved', 'success');
  closeModal('recordModal');
  const calPage = document.getElementById('page-calendar');
  if (calPage && calPage.classList.contains('active')) loadCalendar();
  else loadEmployeeRecords();
}

async function deleteRecord(id) {
  if (!await showConfirm('Delete this record?')) return;
  await fetch(`/api/records/${id}`, { method: 'DELETE' });
  const calPage = document.getElementById('page-calendar');
  if (calPage && calPage.classList.contains('active')) loadCalendar();
  else loadEmployeeRecords();
}

// ─── ADJUSTMENTS ─────────────────────────────────────────────────────────────
async function openAdjModal(empId, date) {
  currentAdjRecord = { empId, date };
  document.getElementById('adjModalSubtitle').textContent =
    `${employees.find(e=>e.id===parseInt(empId))?.name || 'Employee'} – ${date}`;
  document.getElementById('adjMinutes').value = '';
  document.getElementById('adjReason').value = '';
  await loadAdjList();
  openModal('adjModal');
}

async function loadAdjList() {
  if (!currentAdjRecord) return;
  const { empId, date } = currentAdjRecord;
  const res = await fetch(`/api/adjustments/${empId}?date=${date}`);
  const adjs = await res.json();
  const list = document.getElementById('adjList');
  if (!adjs.length) { list.innerHTML = '<div style="color:var(--muted);font-size:0.85rem">No adjustments yet.</div>'; return; }
  list.innerHTML = adjs.map(a => `
    <div class="adj-item">
      <div>
        <span class="adj-amount ${a.adjustment_minutes > 0 ? 'positive' : 'negative'}">${a.adjustment_minutes > 0 ? '+' : ''}${a.adjustment_minutes}m</span>
        &nbsp;${esc(a.reason)}
        <small style="color:var(--muted)"> – by ${esc(a.username||'unknown')} on ${a.created_at.slice(0,10)}</small>
      </div>
      <button class="btn btn-danger btn-sm" onclick="deleteAdj(${a.id})">✕</button>
    </div>`).join('');
}

async function saveAdjustment() {
  const mins = parseInt(document.getElementById('adjMinutes').value);
  const reason = document.getElementById('adjReason').value.trim();
  if (isNaN(mins)) return showToast('Enter a number of minutes', 'error');
  if (!reason) return showToast('Reason is required', 'error');
  await fetch('/api/adjustments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employee_id: currentAdjRecord.empId, record_date: currentAdjRecord.date, adjustment_minutes: mins, reason })
  });
  document.getElementById('adjMinutes').value = '';
  document.getElementById('adjReason').value = '';
  await loadAdjList();
  loadEmployeeRecords();
}

async function deleteAdj(id) {
  if (!await showConfirm('Remove this adjustment?')) return;
  await fetch(`/api/adjustments/${id}`, { method: 'DELETE' });
  await loadAdjList();
  loadEmployeeRecords();
}

// ─── MONTHLY PAYMENTS ────────────────────────────────────────────────────────
async function loadPaymentsSection(empId, emp) {
  const section = document.getElementById('paymentsSection');
  if (!emp || emp.annual_salary <= 0) { section.classList.add('hidden'); return; }
  section.classList.remove('hidden');

  const year = new Date().getFullYear();
  const sym  = currencySymbol(emp.currency || 'GBP');

  // Fetch payments, year-stats (day-off deductions), and office deductions in parallel
  const [paymentsRes, yearStatsRes, officeRes] = await Promise.all([
    fetch(`/api/payments/${empId}?year=${year}`),
    fetch(`/api/employees/${empId}/year-stats?year=${year}`),
    fetch(`/api/office-deductions/${empId}`)
  ]);
  const payments   = paymentsRes.ok   ? await paymentsRes.json()   : [];
  const yearStats  = yearStatsRes.ok  ? await yearStatsRes.json()  : {};
  const officeRows = officeRes.ok     ? await officeRes.json()     : [];

  const annual       = parseFloat(emp.annual_salary) || 0;
  const totalPaid    = payments.reduce((a, b) => a + parseFloat(b.amount || 0), 0);
  const dayOffDeduct = parseFloat(yearStats.excess_deduction) || 0;
  const officeDeduct = officeRows.reduce((a, b) => a + parseFloat(b.amount || 0), 0);

  // Pro-rated only applies if employee started this year — fetch from overview to get salary_target
  const startDate = emp.start_date ? emp.start_date.slice(0,10) : null;
  const startedThisYear = startDate && startDate.startsWith(String(year));
  let proRatedHtml = '';
  let salaryTargetForYear = annual; // default to full annual
  if (startedThisYear) {
    const res2 = await fetch(`/api/salary-overview?year=${year}`);
    if (res2.ok) {
      const overview = await res2.json();
      const empData = Array.isArray(overview) ? overview.find(e => e.employee_id === parseInt(empId)) : null;
      if (empData) {
        // Use the server-computed salary_target (pro-rated to Dec 31)
        salaryTargetForYear = parseFloat(empData.salary_target ?? empData.annual_salary) || annual;
        const pr = empData.pro_rated;
        if (pr) {
          proRatedHtml = `
          <div style="margin-top:14px;background:var(--positive-soft);border:1px solid rgba(22,163,74,0.30);border-radius:4px;padding:14px 16px">
            <div style="font-size:0.72rem;font-weight:700;color:var(--positive);margin-bottom:8px">Pro-Rated Reference · Started ${pr.start_date}</div>
            <div style="font-size:0.85rem;display:flex;justify-content:space-between;font-weight:600">
              <span style="color:var(--muted)">Expected to date</span>
              <span style="color:#059669;font-weight:800">${sym}${pr.total_expected.toLocaleString('en-GB',{minimumFractionDigits:2})}</span>
            </div>
          </div>`;
        }
      }
    }
  }

  const remaining = salaryTargetForYear - totalPaid - dayOffDeduct - officeDeduct;

  document.getElementById('salaryInfo').innerHTML = `
    <div class="stat-card blue"><div class="stat-label">Annual salary</div><div class="stat-value">${sym}${annual.toLocaleString('en-GB',{minimumFractionDigits:2})}</div></div>
    ${startedThisYear ? `<div class="stat-card yellow"><div class="stat-label">Target for ${year}</div><div class="stat-value">${sym}${salaryTargetForYear.toLocaleString('en-GB',{minimumFractionDigits:2})}</div></div>` : ''}
    ${startDate ? `<div class="stat-card blue"><div class="stat-label">Start date</div><div class="stat-value" style="font-size:1.1rem">${startDate}</div></div>` : ''}
    <div class="stat-card green"><div class="stat-label">Paid this year</div><div class="stat-value">${sym}${totalPaid.toLocaleString('en-GB',{minimumFractionDigits:2})}</div></div>
    ${dayOffDeduct > 0 ? `<div class="stat-card red"><div class="stat-label">Day off deductions</div><div class="stat-value">−${sym}${dayOffDeduct.toLocaleString('en-GB',{minimumFractionDigits:2})}</div></div>` : ''}
    ${officeDeduct > 0 ? `<div class="stat-card red"><div class="stat-label">Office items</div><div class="stat-value">−${sym}${officeDeduct.toLocaleString('en-GB',{minimumFractionDigits:2})}</div></div>` : ''}
    <div class="stat-card ${remaining < 0 ? 'green' : 'red'}"><div class="stat-label">Remaining to pay</div><div class="stat-value">${remaining < 0 ? '+' : ''}${sym}${Math.abs(remaining).toLocaleString('en-GB',{minimumFractionDigits:2})}</div></div>
  `;

  // Append pro-rated block below stats
  if (proRatedHtml) document.getElementById('salaryInfo').insertAdjacentHTML('afterend', proRatedHtml);

  const tbody = document.getElementById('paymentsTable');
  const empty = document.getElementById('paymentsEmpty');
  tbody.innerHTML = '';
  if (!payments.length) { empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');
  payments.forEach(p => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${MONTHS[p.payment_month]} ${p.payment_year}</td>
      <td class="fw-bold">${sym}${parseFloat(p.amount).toLocaleString('en-GB',{minimumFractionDigits:2})}</td>
      <td>${esc(p.notes || '') || '—'}</td>
      <td><button class="btn btn-danger btn-sm" onclick="deletePayment(${p.id})">Del</button></td>`;
    tbody.appendChild(tr);
  });
}

function openPaymentModal() {
  const empId = document.getElementById('trackEmp').value;
  if (!empId) return;
  const now = new Date();
  document.getElementById('payEmpId').value = empId;
  document.getElementById('payYear').value = now.getFullYear();
  document.getElementById('payMonth').value = now.getMonth() + 1;
  document.getElementById('payAmount').value = '';
  document.getElementById('payNotes').value = '';
  openModal('paymentModal');
}

async function savePayment() {
  const employee_id = document.getElementById('payEmpId').value;
  const payment_year = document.getElementById('payYear').value;
  const payment_month = document.getElementById('payMonth').value;
  const amount = document.getElementById('payAmount').value;
  const notes = document.getElementById('payNotes').value;
  if (!amount) return showToast('Amount is required', 'error');
  const res = await fetch('/api/payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // In the employee's own currency (it was left out, so it was stored as GBP)
    body: JSON.stringify({ employee_id, payment_year, payment_month, amount, notes,
      currency: ([...(employees || []), ...(allEmployeesData || [])].find(e => String(e.id) === String(employee_id)) || {}).currency || 'GBP' })
  });
  if (!res.ok) { const e = await res.json(); return showToast(e.error, 'error'); }
  closeModal('paymentModal');
  loadEmployeeRecords();
}

async function deletePayment(id) {
  if (!await showConfirm('Delete this payment record?')) return;
  await fetch(`/api/payments/${id}`, { method: 'DELETE' });
  loadEmployeeRecords();
}

// ─── ADMINS ──────────────────────────────────────────────────────────────────
async function loadAdmins() {
  const res = await fetch('/api/admins');
  if (!res.ok) return;
  const admins = await res.json();

  // Update adminSub
  const adminCount = admins.length;
  const adminRoleCount = admins.filter(a => a.role === 'admin').length;
  const managerCount = admins.filter(a => a.role === 'manager').length;
  const accountsCount = admins.filter(a => a.role === 'accounts').length;
  const adminSub = document.getElementById('adminSub');
  if (adminSub) adminSub.textContent = `${adminCount} account${adminCount !== 1 ? 's' : ''} · ${adminRoleCount} admin · ${managerCount} manager` + (accountsCount ? ` · ${accountsCount} accounts` : '');

  const tbody = document.getElementById('adminTable');
  tbody.innerHTML = '';
  admins.forEach(a => {
    const initials = (a.username || '?').slice(0, 2).toUpperCase();
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>
        <div style="display:flex;align-items:center;gap:10px">
          <div style="width:28px;height:28px;border-radius:3px;background:var(--accent-soft);border:1px solid var(--accent-line);color:var(--accent);font:700 10px/1 var(--font-mono);display:grid;place-items:center;flex-shrink:0">${initials}</div>
          <strong>${esc(a.username)}</strong>
        </div>
      </td>
      <td><span class="badge ${a.role==='admin'?'badge-green':a.role==='accounts'?'badge-teal':'badge-blue'}">${a.role.charAt(0).toUpperCase() + a.role.slice(1)}</span></td>
      <td>${fmtDateShort(a.created_at)}</td>
      <td style="text-align:right">
        <button class="btn btn-ghost btn-sm" onclick="resetPw(${a.id})">Reset password</button>
        <button class="btn btn-danger btn-sm" onclick="deleteAdmin(${a.id})">Remove</button>
      </td>`;
    tbody.appendChild(tr);
  });

  // What the manager and the accounts sign-in can open (redrawn each time the list loads)
  _roleAccessCounts = { manager: managerCount, accounts: accountsCount };
  let extraSection = document.getElementById('adminExtraSection');
  if (!extraSection) {
    extraSection = document.createElement('div');
    extraSection.id = 'adminExtraSection';
    const adminPage = document.getElementById('page-admins');
    if (adminPage) adminPage.appendChild(extraSection);
  }
  loadRoleAccess();
}

// ─── WHAT EACH ROLE CAN OPEN ─────────────────────────────────────────────────
// A switch per page for the Manager and the Accounts sign-ins. Each switch saves by itself.
// Salaries, staff records, spending, companies and this page are never on offer.
let _roleAccess = null;                               // { pages, roles: { manager: [...], accounts: [...] }, usual }
let _roleAccessCounts = { manager: 0, accounts: 0 };  // how many sign-ins each role has
let _roleAccessBusy = false;
const _roleAccessHeld = { manager: {}, accounts: {} }; // the tabs that were on when Expenses was switched off
const ROLE_ACCESS_ROLES = [
  { key: 'manager', label: 'Manager', badge: 'badge-blue' },
  { key: 'accounts', label: 'Accounts', badge: 'badge-teal' },
];

async function loadRoleAccess() {
  const box = document.getElementById('adminExtraSection');
  if (!box) return;
  try {
    const res = await fetch('/api/role-access');
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not load');
    _roleAccess = await res.json();
    renderRoleAccess();
  } catch {
    box.innerHTML = `
      <div class="card role-card">
        <div class="card-header"><span class="card-title">What each role can do</span></div>
        <p class="ra-lead">This could not be loaded just now. <button type="button" class="pf-text-btn" onclick="loadRoleAccess()">Try again</button></p>
      </div>`;
  }
}

function renderRoleAccess() {
  const box = document.getElementById('adminExtraSection');
  if (!box || !_roleAccess) return;
  const { pages, roles, usual } = _roleAccess;
  const has = (role, key) => (roles[role] || []).includes(key);
  const asUsual = ROLE_ACCESS_ROLES.every(r => (roles[r.key] || []).join() === (usual[r.key] || []).join());
  const people = n => (n === 1 ? '1 sign-in' : n ? `${n} sign-ins` : 'No sign-ins yet');

  const cell = (r, p) => {
    const on = has(r.key, p.key);
    const blocked = !!p.inside && !has(r.key, p.inside);
    const parent = p.inside ? (pages.find(x => x.key === p.inside) || {}).label : '';
    const note = p.key === 'portfolio' && r.key === 'accounts' && on ? '<span class="ra-cell-note">Can look, not change</span>' : '';
    return `
      <div class="ra-cell" data-label="${r.label}">
        <button type="button" role="switch" class="ra-switch" aria-checked="${on}" ${blocked ? 'disabled' : ''}
          data-role="${r.key}" data-page="${p.key}"
          aria-label="${esc(r.label)} can open ${esc(p.label)}"
          title="${blocked ? `Switch on ${esc(parent)} for ${esc(r.label)} first` : `${esc(r.label)}: ${on ? 'can open' : 'cannot open'} ${esc(p.label)}`}"
          onclick="toggleRoleAccess('${r.key}','${p.key}')"><span></span></button>
        ${note}
      </div>`;
  };
  const row = p => `
    <div class="ra-row${p.inside ? ' is-inside' : ''}" data-page="${p.key}">
      <div class="ra-page"><strong>${esc(p.label)}</strong><span>${p.inside ? 'A tab inside ' + esc((pages.find(x => x.key === p.inside) || {}).label || '') + ' · ' : ''}${esc(p.about)}</span></div>
      ${ROLE_ACCESS_ROLES.map(r => cell(r, p)).join('')}
    </div>`;

  box.innerHTML = `
    <div class="card role-card" id="roleAccessCard">
      <div class="card-header">
        <span class="card-title">What each role can do</span>
        <span class="card-actions">${asUsual ? '' : '<button type="button" class="btn btn-ghost btn-sm" id="raReset" onclick="resetRoleAccess()">Reset to the usual settings</button>'}</span>
      </div>
      <p class="ra-lead">Switch a page on or off for each kind of sign-in. A change saves by itself and reaches people who are signed in within a few seconds. <strong>The admin can open everything, always.</strong></p>
      <div class="ra-table${_roleAccessBusy ? ' is-saving' : ''}" id="raTable">
        <div class="ra-row ra-head">
          <div class="ra-page">Page</div>
          ${ROLE_ACCESS_ROLES.map(r => `<div class="ra-cell"><span class="badge ${r.badge}">${r.label}</span><span class="ra-people">${people(_roleAccessCounts[r.key] || 0)}</span></div>`).join('')}
        </div>
        <div class="ra-row" data-page="dashboard">
          <div class="ra-page"><strong>Dashboard</strong><span>The front page. It only shows figures from the pages that are switched on</span></div>
          ${ROLE_ACCESS_ROLES.map(r => `<div class="ra-cell" data-label="${r.label}"><span class="ra-always">Always</span></div>`).join('')}
        </div>
        ${pages.map(row).join('')}
      </div>
      <p class="ra-locked">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>
        <span><strong>Admin only, always:</strong> salaries, staff records, spending, companies and who can sign in. These cannot be switched on for anyone else.</span>
      </p>
    </div>`;
}

const raList = names => (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0] || '');

async function saveRoleAccess(change, doneMsg) {
  if (_roleAccessBusy || !_roleAccess) return false;
  const before = _roleAccess;
  _roleAccessBusy = true;
  // Shown straight away; put back if the save does not go through
  _roleAccess = { ...before, roles: { ...before.roles, ...change } };
  renderRoleAccess();
  let ok = false;
  try {
    const res = await fetch('/api/role-access', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save');
    _roleAccess = await res.json();
    ok = true;
  } catch (e) {
    _roleAccess = before;
    showToast(`Not saved: ${e.message || 'please try again'}`, 'error');
  }
  _roleAccessBusy = false;
  renderRoleAccess();
  if (ok && doneMsg) showToast(doneMsg, 'success');
  return ok;
}

async function toggleRoleAccess(role, key) {
  if (_roleAccessBusy || !_roleAccess) return;
  const { pages, roles } = _roleAccess;
  const page = pages.find(p => p.key === key);
  const who = (ROLE_ACCESS_ROLES.find(r => r.key === role) || {}).label;
  if (!page || !who) return;
  const set = new Set(roles[role] || []);
  const turningOn = !set.has(key);
  let also = [];
  if (turningOn) {
    if (page.inside && !set.has(page.inside)) return;
    set.add(key);
    // Its tabs come back as they were when it was switched off
    also = (_roleAccessHeld[role][key] || []).filter(k => !set.has(k));
    also.forEach(k => set.add(k));
  } else {
    set.delete(key);
    also = pages.filter(p => p.inside === key && set.has(p.key)).map(p => p.key);
    also.forEach(k => set.delete(k));
  }
  const alsoNames = also.map(k => (pages.find(p => p.key === k) || {}).label).filter(Boolean);
  const tail = alsoNames.length ? ` (${raList(alsoNames)} ${turningOn ? (alsoNames.length > 1 ? 'come' : 'comes') + ' back with it' : (alsoNames.length > 1 ? 'go' : 'goes') + ' with it'})` : '';
  const saved = await saveRoleAccess({ [role]: pages.filter(p => set.has(p.key)).map(p => p.key) },
    `${who} can ${turningOn ? 'now' : 'no longer'} open ${page.label}${tail}`);
  if (saved) {
    if (turningOn) delete _roleAccessHeld[role][key];
    else if (pages.some(p => p.inside === key)) _roleAccessHeld[role][key] = also;
  }
  // Back to the switch that was pressed, for the keyboard
  document.querySelector(`.ra-switch[data-role="${role}"][data-page="${key}"]`)?.focus({ preventScroll: true });
}

async function resetRoleAccess() {
  if (_roleAccessBusy || !_roleAccess) return;
  if (!await showConfirm('Put the Manager and Accounts sign-ins back to the usual pages?')) return;
  const { usual } = _roleAccess;
  const saved = await saveRoleAccess({ manager: usual.manager, accounts: usual.accounts }, 'Back to the usual settings');
  if (saved) { _roleAccessHeld.manager = {}; _roleAccessHeld.accounts = {}; }
}

function openAdminModal() { openModal('adminModal'); }

async function saveAdmin() {
  const username = document.getElementById('newAdminUser').value.trim();
  const password = document.getElementById('newAdminPass').value;
  const role = document.getElementById('newAdminRole').value;
  if (!username || !password) return showToast('Username and password required', 'error');
  const res = await fetch('/api/admins', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, role })
  });
  if (!res.ok) { const e = await res.json(); return showToast(e.error, 'error'); }
  closeModal('adminModal');
  loadAdmins();
}

async function deleteAdmin(id) {
  if (!await showConfirm('Remove this user?')) return;
  const res = await fetch(`/api/admins/${id}`, { method: 'DELETE' });
  if (!res.ok) { const e = await res.json(); return showToast(e.error, 'error'); }
  loadAdmins();
}

async function resetPw(id) {
  const pw = await showPrompt('New password:', 'Enter new password');
  if (!pw) return;
  await fetch(`/api/admins/${id}/password`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: pw })
  });
  showToast('Password updated', 'success');
}

// ─── SALARY PAGE ─────────────────────────────────────────────────────────────

// ── Payroll card: the year in months ──
// Payroll staff are paid monthly, so their card counts months rather than a yearly target:
// which months have a payment logged, which are still to pay, and what those come to at
// the person's real monthly pay, less deductions (the server works it out: payrollYear).
function payrollCardMonths(emp, year) {
  const months = emp.pay_months, sym = currencySymbol(emp.currency || 'GBP');
  const money = v => sym + v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const paid = months.filter(m => m.paid), toPay = months.filter(m => !m.paid && m.status !== 'none');
  const lastPaid = paid.length ? paid[paid.length - 1].month : 0;
  const missed = toPay.filter(m => m.month < lastPaid);
  // A month still to pay is late once it is over: every month of a past year, and the ones before this month
  const now = new Date(), y = Number(year);
  const lateBefore = y < now.getFullYear() ? 13 : y === now.getFullYear() ? now.getMonth() + 1 : 0;
  const headline = !paid.length ? 'No months paid yet' : !toPay.length ? `Paid for all of ${year}`
    : `Paid to ${MONTHS[lastPaid]}${missed.length ? `, except ${missed.map(m => MONTHS[m.month].slice(0, 3)).join(', ')}` : ''}`;
  const shortMonths = months.filter(m => m.short > 0), shortSum = shortMonths.reduce((a, m) => a + m.short, 0);
  const count = [toPay.length ? `${toPay.length} month${toPay.length > 1 ? 's' : ''} to pay` : '',
    shortMonths.length ? `${shortMonths.map(m => MONTHS[m.month].slice(0, 3)).join(', ')} ${money(shortSum)} short` : ''].filter(Boolean).join(' · ');
  const strip = MONTHS.slice(1).map((name, i) => {
    const m = months.find(x => x.month === i + 1);
    const state = !m || m.status === 'none' ? 'off' : m.short > 0 ? 'late' : m.paid ? 'paid' : m.month < lateBefore ? 'late' : 'due';
    const tip = !m ? `${name}: not on the payroll` : m.status === 'none' ? `${name}: nothing owed` : m.short > 0 ? `${name}: ${money(m.logged)} paid, ${money(m.short)} short` : m.paid ? `${name}: ${money(m.logged)} paid` : `${name}: ${money(m.due)} to pay${m.status === 'later' ? ', set aside to pay later' : state === 'late' ? ', overdue' : ''}`;
    return `<span class="sc-mo is-${state}" title="${tip}">${name[0]}</span>`;
  }).join('');

  const left = parseFloat(emp.net_remaining) || 0;
  const ded = (parseFloat(emp.excess_deduction) || 0) + (parseFloat(emp.total_office_deductions) || 0);
  const sameDue = toPay.every(m => Math.abs(m.due - toPay[0].due) < 0.005);
  const sum = !toPay.length ? (ded > 0 ? `${money(ded)} of deductions not taken off` : 'Every month is paid')
    : (toPay.length === 1 ? `${MONTHS[toPay[0].month]} at ${money(toPay[0].due)}` : sameDue ? `${toPay.length} months × ${money(toPay[0].due)}` : `${toPay.length} months`)
      + (ded > 0 ? `, less ${money(ded)} deductions` : '');
  const sumAll = shortMonths.length ? `${toPay.length ? sum.replace(/, less .*$/, '') + ', plus ' : ''}${money(shortSum)} short for ${shortMonths.map(m => MONTHS[m.month]).join(', ')}${toPay.length && ded > 0 ? `, less ${money(ded)} deductions` : ''}` : sum;
  return { headline, count, strip, sum: sumAll, left: left > 0 ? money(left) : 'Nothing left', owing: left > 0 };
}

// ─── SALARY PAGE ──────────────────────────────────────────────────────────────
// One month at a time: who to pay, how much, and who is done. The amounts come from the
// server (/api/salary-overview: each person's `months`), which works payroll pay out from
// the payslips on file the way the accountant's software does. Payslip PDFs dropped on the
// page are read, matched to the person and month, filed, and logged as the payment.
//
// A month can be set aside: "pay later" keeps it owed and on the list of things that need
// attention; "nothing owed" takes it off what the person is owed. Both are kept on the
// server, so every device shows the same thing, and both can be undone.
let _pay = { year: 0, month: 0, view: 'month', data: {}, person: null, open: {}, slips: [], bulk: null };

const payNow = () => { const d = new Date(); return { year: d.getFullYear(), month: d.getMonth() + 1 }; };
function payMoney(v, cur) {
  const n = Number(v) || 0;
  return (n < 0 ? '−' : '') + currencySymbol(cur || 'GBP') + Math.abs(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
const payRows = year => _pay.data[year] || [];
const payPerson = (id, year = _pay.year) => payRows(year).find(r => Number(r.employee_id) === Number(id)) || null;
const payMonthOf = (row, month) => (row && Array.isArray(row.months) ? row.months.find(m => m.month === month) : null) || null;
const payCur = row => (row && row.currency) || 'GBP';
const payIsPayroll = row => !!row && row.employment_type === 'payroll';

// The groups people are listed in: payroll first, then the self-employed by currency. Each
// has a look of its own (`tone`, an icon and a line saying how its people are paid), so the
// sections are told apart at a glance.
const PAY_CUR_NAMES = { GBP: 'pounds', PHP: 'Philippine pesos', AED: 'UAE dirhams', USD: 'US dollars', EUR: 'euros' };
const PAY_ICONS = {
  payroll: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/></svg>',
  self: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 8l-4 4 4 4M6 12h9"/></svg>',
};
function payGroupOf(row) {
  const cur = payCur(row), other = cur !== 'GBP', inCur = PAY_CUR_NAMES[cur] || cur;
  if (payIsPayroll(row)) return { key: 'payroll' + (other ? '_' + cur : ''), label: 'Payroll', tag: other ? cur : '', tone: 'payroll', icon: PAY_ICONS.payroll, order: 0,
    sub: `Paid by payslip, after tax${other ? `, in ${inCur}` : ''}` };
  return { key: 'self_' + cur, label: 'Self-employed', tag: other ? cur : '', tone: other ? 'abroad' : 'self', icon: other ? `<b>${esc(currencySymbol(cur).trim().slice(0, 3))}</b>` : PAY_ICONS.self, order: other ? 2 : 1,
    sub: `Paid without a payslip, in ${inCur}` };
}
const PAY_GROUP_LEFT = { key: 'zz_left', label: 'Left', tag: '', tone: 'left', icon: PAY_ICONS.left, order: 9, sub: 'People who no longer work here' };
// Sections can be minimised to their heading. Which ones are shut is remembered on this
// device. While a search or one person is picked, every section shows, so nothing found is hidden.
const PAY_SHUT_KEY = 'lpgp:payShut';
function payShutSet() {
  try { return new Set((JSON.parse(localStorage.getItem(PAY_SHUT_KEY)) || []).map(String)); } catch { return new Set(); }
}
const payShut = key => !_pay.emp && !(_pay.q || '').trim() && payShutSet().has(String(key));
function payToggleGroup(key) {
  const shut = payShutSet(), sec = [...document.querySelectorAll('#page-salary .pay-group')].find(el => el.dataset.group === String(key));
  const now = sec ? !sec.classList.contains('is-shut') : !shut.has(String(key));
  if (now) shut.add(String(key)); else shut.delete(String(key));
  try { localStorage.setItem(PAY_SHUT_KEY, JSON.stringify([...shut])); } catch { /* it still shuts until the page is reloaded */ }
  if (!sec) return;
  sec.classList.toggle('is-shut', now);
  const btn = sec.querySelector('.pay-group-toggle');
  if (btn) { btn.setAttribute('aria-expanded', now ? 'false' : 'true'); btn.title = now ? 'Show the people' : 'Minimise'; }
}
// A click anywhere on the heading opens or shuts it, except on a button in it
function payGroupHeadClick(e, key) {
  if (e.target.closest('button, a, label, input, select')) return;
  payToggleGroup(key);
}
// The heading of a section: what it is on the left, how it stands on the right
function payGroupHead(g, stats, action = '') {
  const shut = payShut(g.key), key = esc(g.key);
  return `<header class="pay-group-head${action ? '' : ' no-act'}" onclick="payGroupHeadClick(event, '${key}')">
      <span class="pay-group-icon">${g.icon}</span>
      <div class="pay-group-title"><h3>${esc(g.label)}${g.tag ? ` <span class="pay-group-tag">${esc(g.tag)}</span>` : ''}</h3><p>${esc(g.sub)}</p></div>
      <button type="button" class="pay-group-toggle" aria-expanded="${shut ? 'false' : 'true'}" aria-label="${esc(g.label)}${g.tag ? ' ' + esc(g.tag) : ''}: show or minimise" title="${shut ? 'Show the people' : 'Minimise'}" onclick="event.stopPropagation();payToggleGroup('${key}')"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg></button>
      <div class="pay-group-stats">${stats}</div>
      ${action}
    </header>`;
}
const payInitials = name => String(name || '').trim().split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '?';
// Whole pounds (or pesos), for the small print under a bar
function payMoneyShort(v, cur) {
  const n = Math.round(Number(v) || 0);
  return (n < 0 ? '−' : '') + currencySymbol(cur || 'GBP') + Math.abs(n).toLocaleString('en-GB');
}
// [3, 6] -> "March and June"; more than three months is said as `many` ("earlier months")
function payMonthNames(list, many = '') {
  const names = (list || []).map(m => MONTHS[m]).filter(Boolean);
  if (many && (names.length > 3 || !names.length)) return many;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] || '';
}

// The month a year's bars are drawn as of: this month in the year we are in, December in a
// year gone by, and none in a year to come (nothing is owed yet). The bars are of the year as
// it stands today, whichever month the page is showing.
function payAsOf(year) { const now = payNow(); return year < now.year ? 12 : year === now.year ? now.month : 0; }
// How far through the year's pay someone is, as of `month`:
//   paid     what has been paid in the year
//   worth    what the year comes to after deductions (what `paid` is a share of: `pct`)
//   owed     what is owed now: the months up to and including `month` not yet settled
//   late     the part of that from months before `month` (`lateIn`)
//   ahead    how far ahead the account is: what has been paid or deducted beyond the months
//            up to `month` (`aheadPaid`: the part of what was paid that this is; `towards`:
//            the months to come it already covers)
//   over     what was paid and deducted beyond the whole year's pay. It is "overpaid" when
//            that is money alone, and the account being "ahead" when deductions are part of it.
//   pending  payroll: deductions not yet taken off a payment
// `rem` is what is left for the year: for payroll the months still to pay as their payslips
// say, so nobody on payroll reads as paid up while a month is still to pay.
function payProgress(row, month) {
  const payroll = payIsPayroll(row), paid = parseFloat(row.total_paid) || 0, months = row.months || [];
  const live = months.filter(m => m.status !== 'none'), upTo = live.filter(m => m.month <= month), here = upTo.length ? upTo[upTo.length - 1] : null;
  const sum = list => list.reduce((a, m) => a + (m.left > 0.005 ? m.left : 0), 0);
  // What the rest of the year comes to. Self-employed: the server's figure, which their
  // months add up to. Payroll: the months still to pay as the payslips say (a deduction not
  // yet taken off is taken when the month is paid, and makes nobody "overpaid").
  const rem = payroll ? sum(live) : parseFloat(row.net_remaining) || 0;
  const worth = paid + rem, total = Math.max(paid, worth);
  const owed = Math.min(Math.max(0, rem), sum(upTo));
  const lateIn = upTo.filter(m => m.month < month && m.left > 0.005).map(m => m.month), late = Math.min(owed, sum(upTo.filter(m => m.month < month)));
  const over = !payroll && rem < -0.005 ? -rem : 0;
  const ahead = payroll ? 0 : Math.max(over, here && here.balance > 0.005 ? here.balance : 0);
  // (the months to come that what is ahead goes towards: not one that only a few pence reached)
  const towards = payroll || over > 0.005 ? [] : months.filter(m => m.month > month && m.advance > Math.max(1, (m.due || 0) * 0.005)).map(m => m.month);
  // Payroll: deductions not yet taken off (the server's figure is the months less these)
  const pending = payroll ? Math.max(0, Math.round((rem - (parseFloat(row.net_remaining) || 0)) * 100) / 100) : 0;
  const pct = worth > 0.005 ? (rem > 0.005 ? Math.min(99, Math.floor(paid / worth * 100)) : 100) : (months.length ? 100 : 0);
  const ded = (parseFloat(row.excess_deduction) || 0) + (parseFloat(row.total_office_deductions) || 0);
  return { paid, worth, total, rem, owed, late, lateIn, ahead, aheadPaid: Math.min(paid, ahead), towards, over, overpaid: over > 0.005 && !(ded > 0.005), pending, pct };
}
// The bar: paid so far (the part that already covers months to come drawn striped), what is
// owed now, and the rest of the year still to come
function payBarHtml(p, cur, year, { staff = false } = {}) {
  const share = v => (p.total > 0.005 ? Math.max(0, Math.min(100, v / p.total * 100)) : 0);
  const aheadW = share(p.aheadPaid), paidW = Math.max(0, share(p.paid) - aheadW), owedW = Math.min(100 - paidW - aheadW, share(p.owed));
  const done = p.rem <= 0.005, to = payMonthNames(p.towards, 'the months to come');
  const flag = p.over > 0.005 ? (staff ? ['is-ahead', `${year} fully paid`] : p.overpaid ? ['is-over', `${payMoneyShort(p.over, cur)} overpaid`] : ['is-ahead', `${payMoneyShort(p.over, cur)} ahead for the year`])
    : p.ahead > 0.005 ? ['is-ahead', `${payMoneyShort(p.ahead, cur)} of ${to} already paid`]
      : p.pending > 0.005 ? ['is-over', `${payMoneyShort(p.pending, cur)} of deductions to take off`] : null;
  const words = p.over > 0.005 && staff ? `${year} fully paid: ${payMoneyShort(p.paid, cur)} received` : p.over > 0.005 ? (p.overpaid ? `Paid ${payMoneyShort(p.paid, cur)}, ${payMoneyShort(p.over, cur)} more than the ${payMoneyShort(p.worth, cur)} that ${year} comes to`
      : `${payMoneyShort(p.paid, cur)} paid: with deductions, ${payMoneyShort(p.over, cur)} more than ${year} comes to`)
    : `${p.pct}% of ${year} paid: ${payMoneyShort(p.paid, cur)} of ${payMoneyShort(p.worth, cur)}${p.owed > 0.005 ? `, ${payMoneyShort(p.owed, cur)} owed now` : ''}${p.late > 0.005 ? `, ${payMoneyShort(p.late, cur)} of it from ${payMonthNames(p.lateIn, 'earlier months')}` : ''}${p.ahead > 0.005 ? `, ${payMoneyShort(p.ahead, cur)} of ${to} already paid` : ''}`;
  return `<div class="pay-meter${done ? ' is-done' : ''}" role="img" aria-label="${esc(words)}" title="${esc(words)}">
      <div class="pay-meter-track">${paidW > 0 ? `<i class="is-paid" style="width:${paidW.toFixed(2)}%"></i>` : ''}${aheadW > 0 ? `<i class="is-ahead" style="width:${aheadW.toFixed(2)}%"></i>` : ''}${owedW > 0 ? `<i class="is-owed${p.late > 0.005 ? ' is-late' : ''}" style="width:${owedW.toFixed(2)}%"></i>` : ''}</div>
      <div class="pay-meter-text"><b>${p.pct}%</b><span>${p.worth > 0.005 || p.paid > 0.005 ? `${payMoneyShort(p.paid, cur)} of ${payMoneyShort(Math.max(0, p.worth), cur)}` : 'Nothing owed'}</span>${flag ? `<span class="pay-meter-flag ${flag[0]}">${esc(flag[1])}</span>` : ''}</div>
    </div>`;
}
// A staff member's own months, in plain words: what they received in the month, and whether
// that month's pay is settled (by its own payment, or by their other payments and deductions,
// which go to the oldest month owing first). Nothing here that is for the admin alone: no
// month-by-month deductions.
function payStaffMonthsHtml(s) {
  const cur = s.currency || 'GBP', year = Number(s.year), now = payNow();
  const rows = (s.months || []).map(m => {
    const gone = year < now.year || (year === now.year && m.month < now.month);
    const got = m.logged > 0.005 ? payMoney(m.logged, cur) : '—';
    let chip, note = '';
    if (m.status === 'none') chip = '<span class="co-chip">Nothing due</span>';
    else if (m.status === 'rolled') chip = '<span class="co-chip">Nothing paid</span>';
    else if (m.short > 0.005) { chip = `<span class="co-chip ${gone ? 'is-late' : 'is-soon'}">Part paid</span>`; note = `${payMoney(m.left, cur)} still to come`; }
    else if (m.paid) { chip = '<span class="co-chip is-ok">Paid</span>'; if (!(m.logged > 0.005)) note = 'covered by your other payments'; }
    else { chip = `<span class="co-chip ${gone ? 'is-late' : 'is-soon'}">${gone ? 'Not paid yet' : 'To come'}</span>`; note = `${payMoney(m.left, cur)} due${m.arrears > 0.005 ? `, including ${payMoney(m.arrears, cur)} from earlier months` : ''}`; }
    return `<div class="emp-pay-month"><b>${MONTHS[m.month]}</b><span>${esc(note)}</span><strong>${got}</strong>${chip}</div>`;
  }).join('');
  return rows ? `<details class="emp-pay-months"><summary>Month by month</summary><div class="emp-pay-month emp-pay-month--head"><b>Month</b><span></span><strong>Received</strong><span>Pay for the month</span></div>${rows}</details>` : '';
}
// What the parts of a bar mean
const PAY_BAR_KEY = '<span><i class="pay-key-bar is-paid"></i>Paid so far</span><span><i class="pay-key-bar is-ahead"></i>Already paid for months to come</span><span><i class="pay-key-bar is-owed"></i>Owed now</span><span><i class="pay-key-bar is-owed is-late"></i>Owed from earlier months</span>';
// How a self-employed month's pay was met, in plain words (their months are a running
// account: see the server's contractorYear). `full` is for the person's own year, where
// every line is given; in a list, the pounds and pence that merely rolled on to the next
// month are not worth a line on a month that is settled.
function payMonthStory(row, m, cur, full) {
  const out = [];
  if (!m || m.status === 'none') return out;
  const open = m.left > 0.005, name = MONTHS[m.month], p2 = v => Math.round(v * 100) / 100;
  // (nothing follows their last month with pay: a month after it that is worth nothing asks for nothing)
  const paying = ((row && row.months) || []).filter(x => x.status !== 'none' && x.due > 0.005), last = paying.length > 0 && paying[paying.length - 1].month === m.month;
  const small = v => !full && !open && v <= Math.max(1, (m.due || 0) * 0.005);
  // Pounds or pence still owed from earlier months: said where they are asked for or picked
  // up, not on every month they merely pass through
  const brought = m.brought || 0, passed = m.passed || 0;
  if (brought > 0.005 && (open || (full && brought - passed > 0.005))) out.push(`includes ${payMoney(brought, cur)} rolled over from ${payMonthNames(m.brought_from, 'earlier months')}`);
  // What the month did not need: part of a deduction, money paid over, or both. It goes to
  // older months still owing, then to later months; after their last month there are none,
  // and it is simply more than the year needed.
  const offSpare = Math.max(0, p2((m.deduction || 0) - (m.taken || 0))), moneySpare = Math.max(0, p2((m.back || 0) + (m.ahead || 0) - offSpare));
  const older = m.back > 0.005 ? payMonthNames(m.back_to, 'earlier months') : '', on = m.ahead > 0.005;
  const where = [older, on && !last ? 'later months' : ''].filter(Boolean).join(', then '), beyond = on && last ? 'more than the year needed' : '';
  if (m.deduction > 0.005) out.push(offSpare > 0.005 && (where || beyond)
    ? `${payMoney(m.deduction, cur)} deduction${m.taken > 0.005 ? `: ${payMoney(m.taken, cur)} for ${name}, ${payMoney(offSpare, cur)}` : ''} ${[where ? `counts towards ${where}` : '', beyond ? `is ${beyond}` : ''].filter(Boolean).join(', and the rest ')}`
    : `${payMoney(m.deduction, cur)} deduction taken off`);
  if (m.advance > 0.005 && !small(m.advance)) out.push(`${payMoney(m.advance, cur)} ${open ? 'already ' : ''}covered from ${payMonthNames(m.from, 'earlier months')}`);
  if (m.made_up > 0.005 && !small(m.made_up)) out.push(`${payMoney(m.made_up, cur)} made up in ${payMonthNames(m.made_up_in, 'later months')}`);
  // (a payment goes to the oldest months still owing first, then to its own month, and what
  // is over after that goes on)
  const moneyBack = Math.min(m.back || 0, Math.max(0, p2((m.logged || 0) - (m.applied || 0)))), moneyOn = Math.max(0, p2(moneySpare - moneyBack));
  if (moneyBack > 0.005 && older && !small(moneyBack)) out.push(`${payMoney(moneyBack, cur)} of the ${payMoney(m.logged, cur)} logged in ${name} went to ${older} first`);
  const ahead = on && !last ? 'later months' : '';
  if (moneyOn > 0.005 && (ahead || beyond) && !small(moneyOn)) out.push(`${payMoney(moneyOn, cur)} more than ${name} needed${ahead ? ` went towards ${ahead}` : ''}${beyond ? `${ahead ? ', and the rest is' : ', and'} ${beyond}` : ''}`);
  // Pounds or pence under: the month's own are asked for with a later month. After the last
  // month there is none, and they are let go, whether its own or brought to it from earlier.
  const own = Math.max(0, p2(passed - brought)), theirs = p2(passed - own);
  if (full && last && theirs > 0.005) out.push(`${payMoney(theirs, cur)} rolled over from ${payMonthNames(m.brought_from, 'earlier months')}, let go as a rounding difference`);
  if (full && own > 0.005) out.push(last ? `${payMoney(own, cur)} under, let go as a rounding difference` : `${payMoney(own, cur)} rolled over to the next month`);
  return out;
}

// Where a payroll month's figure comes from, in plain words
function paySourceNote(row, m) {
  if (!payIsPayroll(row)) return '';
  if (m.source === 'payslip') return 'From this month’s payslip';
  if (m.source === 'worked') return 'Worked out from their payslips';
  if (m.source === 'rough') return 'Estimate from their last payslip';
  if (m.source === 'usual') return 'Their usual pay';
  return 'Estimate until a payslip is uploaded';
}

// Someone who no longer works here. They are kept out of the month's list, its total and the
// reminders, and have a tab of their own (as the page before this one had).
const payHasLeft = row => !row.active || !!row.is_terminated;
// Everyone still here with something to show for a month: { row, m }
function payMonthList(year, month) {
  return payRows(year).filter(row => !payHasLeft(row)).map(row => ({ row, m: payMonthOf(row, month) })).filter(x => x.m);
}
// The tab, the person picker and the search box, applied to a list of people
function payFilter(rows, tab = _pay.tab || 'all') {
  const q = (_pay.q || '').trim().toLowerCase(), emp = Number(_pay.emp) || 0;
  return rows.filter(r => (tab === 'left' ? payHasLeft(r) : !payHasLeft(r) && (tab === 'all' || r.employment_type === tab))
    && (!emp || Number(r.employee_id) === emp) && (!q || String(r.name || '').toLowerCase().includes(q)));
}
// The month reminders start from, as a count of months (0 when not known)
const paySince = () => (/^\d{4}-\d{2}$/.test(_pay.since || '') ? Number(_pay.since.slice(0, 4)) * 12 + Number(_pay.since.slice(5, 7)) : 0);
// What someone who has left is still owed for `year`: months gone by (or this one) that the
// page was keeping watch over, not paid and not marked nothing owed
// (Everyone who has left has been paid what they were owed: the owner settles final pay when
// they go. So nobody who has left is shown as owed anything, nor chased.)
function payLeaverOwed() { return 0; }

// Whether last year still counts towards what needs attention. Everyone should be paid up by
// the end of December and nothing rolls into January, so what a year ended still owing stays
// on the list all through the next year, until it is paid or marked nothing owed. That holds
// for a year this page was keeping watch over (`_pay.since`); when that is not known, last
// year counts until the end of March, as it always has.
function payLastYearCounts() {
  const now = payNow(), since = paySince();
  return since ? since <= (now.year - 1) * 12 + 12 : now.month <= 3;
}
// What still needs dealing with as of today: months that have gone by unpaid, months set
// aside to pay later, and months paid short or only in part. Newest first. Unpaid and short months are
// looked for in this year and in last year (see payLastYearCounts), and only from the
// month this page began keeping watch (`_pay.since`): what went before is history, kept in
// the year view, not a list of jobs. A month set aside to pay later stays on the list from
// any year, until it is paid or marked nothing owed. People who have left are not chased
// here: what they are still owed is under the Left tab. Someone self-employed paid less
// than a month's pay is not listed either: the rest is asked for with the next month's pay
// (the month's row says "includes ... from earlier months"). That stops at the year end:
// what they are still owed for last year is listed, and is no part of January's pay.
function payAttention(overviews) {
  const now = payNow(), items = [], since = paySince(), lastYear = payLastYearCounts();
  Object.keys(overviews || {}).map(Number).sort().forEach(year => {
    if (year > now.year) return;
    const recent = year === now.year || (year === now.year - 1 && lastYear);
    (overviews[year] || []).filter(row => !payHasLeft(row)).forEach(row => (row.months || []).forEach(m => {
      // (self-employed: a month paid less rolls onto the next one and is paid with it, so what
      // rolled over is part of the month in hand and no job of its own. Only what a year gone
      // by ended still owing is listed.)
      if (!payIsPayroll(row)) {
        if (year < now.year && recent && m.left > 0.005 && m.status !== 'none') items.push({ kind: 'missed', row, m, year, amount: m.left });
        return;
      }
      const past = year < now.year || m.month < now.month, unpaid = past && !m.paid && m.status !== 'none' && m.left > 0.005;
      const watched = recent && year * 12 + m.month >= since;
      // (someone self-employed is often paid a month in parts, so this month's is not chased
      // until the month is over; a payslip month paid short is wrong as soon as it is logged)
      if (watched && m.short > 0.005 && (past || (m.month === now.month && payIsPayroll(row)))) items.push({ kind: 'short', row, m, year, amount: m.short });
      else if (unpaid && m.status === 'later') items.push({ kind: 'later', row, m, year, amount: m.left });
      else if (unpaid && watched) items.push({ kind: 'missed', row, m, year, amount: m.left });
    }));
  });
  return items.sort((a, b) => (b.year - a.year) || (b.m.month - a.m.month) || String(a.row.name).localeCompare(String(b.row.name)));
}
// How many months set aside to pay later in earlier years are still unpaid, and which
// years they are in (for the places that only have this year's figures to hand)
async function payLaterBefore() {
  try { const res = await fetch('/api/pay-skips/later'); if (res.ok) { const d = await res.json(); return { years: Array.isArray(d.years) ? d.years : [], count: Number(d.count) || 0, since: d.since || null }; } } catch {}
  return { years: [], count: 0, since: null };
}

// People still to pay for a month (not counting anyone set aside). Used by the nav badge
// and the dashboard as well as this page.
function getUnpaidThisMonth(overview, year, month) {
  return (overview || []).filter(row => {
    if (payHasLeft(row)) return false;
    // (someone self-employed paid part of the month is still to pay the rest; a payslip month
    // paid short is counted with what needs attention instead: see payAttention)
    if (Array.isArray(row.months)) { const m = payMonthOf(row, month); return !!m && m.left > 0.005 && (m.status === 'due' || (m.status === 'short' && !payIsPayroll(row))); }
    // (an answer from before the server sent months)
    if (row.is_terminated || !(parseFloat(row.annual_salary) > 0)) return false;
    if (row.start_date) { const [sy, sm] = row.start_date.slice(0, 7).split('-').map(Number); if (sy > year || (sy === year && sm > month)) return false; }
    return !(row.payments || []).some(p => parseInt(p.payment_year) === year && parseInt(p.payment_month) === month);
  });
}
// Payday is the end of the month, so this month's pay only counts as "to pay now" from the
// 25th. Before that the page lists it, but nothing nags.
const PAY_WEEK_FROM = 25;
const payWeekStarted = () => new Date().getDate() >= PAY_WEEK_FROM;
// How many things want doing now: people to pay this month (once payday week has started),
// plus anything left over from earlier months. The Salary badge and the dashboard use it.
function payToDoCount(overviews) {
  const now = payNow(), rows = overviews[now.year] || [];
  return (payWeekStarted() ? getUnpaidThisMonth(rows, now.year, now.month).length : 0) + payAttention(overviews).length;
}
// The years that count towards what needs attention now: this year, last year (see
// payLastYearCounts), and an earlier year with a month still set aside (as last fetched)
function payAttentionYears() {
  const now = payNow(), lastYear = payLastYearCounts();
  return Object.fromEntries(Object.entries(_pay.data).filter(([y]) => Number(y) === now.year || (Number(y) === now.year - 1 && lastYear) || (_pay.laterYears || []).includes(Number(y))));
}
function paySetBadge() {
  if (!_pay.data[payNow().year]) return;
  updateSalaryBadge(payToDoCount(payAttentionYears()));
}
// Tap an amount to copy it (for the banking app): the plain number, no pound sign or commas
function payCopy(amount) {
  const text = Number(amount).toFixed(2);
  const done = () => showToast(`Copied ${text}`, 'success', 1800);
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => showToast('Could not copy', 'error'));
  else showToast('Could not copy', 'error');
}

async function payFetchYear(year) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(`/api/salary-overview?year=${year}`, { signal: ctrl.signal });
    if (!res.ok) { let msg = `Server error ${res.status}`; try { msg = (await res.json()).error || msg; } catch {} throw new Error(msg); }
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Unexpected response from server');
    _pay.data[year] = data;
  } finally { clearTimeout(timer); }
}

// This year's figures, last year's while it still counts (see payLastYearCounts), and any
// earlier year with a month still set aside to pay later: what the badge, the dashboard and
// the reminders count from. `more` are other years on show somewhere (the page, an open
// dialog); a year that only one of those needs does not stop the rest loading.
async function payLoadYears(more = []) {
  const now = payNow(), core = [now.year, ...(now.month <= 3 ? [now.year - 1] : [])];
  const extra = [...new Set(more)].filter(y => y && !core.includes(y));
  // (whether last year counts after March is known once `since` is; it is fetched alongside
  // the rest as soon as that answer is in, not after them)
  const laterAsk = payLaterBefore().then(later => { _pay.laterYears = later.years; _pay.since = later.since || null; return later; });
  const lastYear = laterAsk.then(() => (!core.includes(now.year - 1) && payLastYearCounts() ? payFetchYear(now.year - 1).then(() => [now.year - 1]) : []));
  const [later, last] = await Promise.all([laterAsk, lastYear, ...core.map(payFetchYear), ...extra.map(y => payFetchYear(y).catch(() => {}))]);
  const have = [...core, ...last, ...extra];
  await Promise.all(later.years.filter(y => !have.includes(y)).map(y => payFetchYear(y).catch(() => {})));
  return [...new Set([...have, ...later.years])];
}

// The page this one replaced kept "skip for this month" in the browser. Anyone skipped
// there for the month in hand is carried over once as "pay later", so they are neither
// asked for again as if nothing had been said nor quietly dropped.
async function payCarrySkips() {
  try {
    const now = payNow(), prefix = `paySkip_${now.year}_${now.month}_`, old = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('paySkip_')) old.push(k); }
    for (const k of old) {
      const id = k.startsWith(prefix) ? parseInt(k.slice(prefix.length), 10) : 0;
      if (id > 0) await fetch('/api/pay-skips', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employee_id: id, pay_year: now.year, pay_month: now.month, kind: 'later', note: 'Skipped on the old Salary page' }) }).catch(() => null);
      localStorage.removeItem(k);
    }
  } catch { /* no storage to read: nothing to carry */ }
}

async function loadSalaryPage() {
  const page = document.getElementById('page-salary');
  if (!page) return;
  let body = document.getElementById('salaryBody');
  if (!body) { page.innerHTML = '<div id="salaryBody"></div>'; body = document.getElementById('salaryBody'); }
  const now = payNow();
  if (!_pay.year) { _pay.year = now.year; _pay.month = now.month; }
  if (!body.innerHTML) body.innerHTML = '<div class="skeleton" style="height:360px;border-radius:6px"></div>';
  const isOpen = id => !!document.getElementById(id)?.classList.contains('open');
  try {
    // Every year that is on show is read again, so nothing on screen is left behind after a
    // change: the page's own, the year of an open person view, and those of open dialogs
    const shown = [_pay.year];
    if (_pay.person && isOpen('payPersonModal')) shown.push(_pay.person.year);
    if (_payOne && isOpen('payOneModal')) shown.push(_payOne.year);
    if (isOpen('paySlipsModal')) _pay.slips.forEach(x => shown.push(x.year));
    const want = _pay.year;
    await payCarrySkips();
    const fresh = await payLoadYears(shown);
    if (!_pay.data[want]) throw new Error('that year could not be loaded');
    // (and any other year held from earlier is dropped, to be read afresh when next opened)
    Object.keys(_pay.data).forEach(y => { if (!fresh.includes(Number(y)) && Number(y) !== _pay.year) delete _pay.data[y]; });
  } catch (e) {
    console.error('loadSalaryPage error:', e);
    body.innerHTML = `<div class="card pay-card"><div class="ep-empty">Could not load the salary page: ${esc(e.message || 'no connection')}. <button class="co-link" onclick="loadSalaryPage()">Try again</button></div></div>`;
    return;
  }
  paySetBadge();
  renderSalaryPage();
  if (_pay.person && isOpen('payPersonModal')) renderPayPerson();
}

function paySetMonth(year, month) {
  while (month < 1) { month += 12; year--; }
  while (month > 12) { month -= 12; year++; }
  _pay.year = year; _pay.month = month;
  renderSalaryPage();
  loadSalaryPage();
}
function payStep(by) { if (_pay.view === 'year') paySetMonth(_pay.year + by, _pay.month); else paySetMonth(_pay.year, _pay.month + by); }
function payGoNow() { const n = payNow(); _pay.view = 'month'; paySetMonth(n.year, n.month); }
function paySetView(view) { _pay.view = view; renderSalaryPage(); }
function exportPayrollCSV() {
  const a = document.createElement('a');
  a.href = `/api/export/payroll-csv?year=${_pay.year || payNow().year}`;
  a.download = `payroll-${_pay.year || payNow().year}.csv`;
  a.click();
}

// ── The page: a bar of controls, the filters, then the list beside a summary column ──
function renderSalaryPage() {
  const body = document.getElementById('salaryBody');
  if (!body) return;
  const now = payNow(), { year, month } = _pay, isNow = year === now.year && month === now.month;
  // Currencies other than pounds with more than one person still to pay: paid in one go
  const bulk = {};
  if (_pay.view === 'month') payMonthList(year, month).forEach(x => { const c = payCur(x.row); if (c !== 'GBP' && x.m.status === 'due' && x.m.left > 0.005) bulk[c] = (bulk[c] || 0) + 1; });
  const years = [];
  for (let y = now.year + 1; y >= now.year - 4; y--) years.push(y);
  if (!years.includes(year)) years.push(year);
  const people = payRows(year).filter(r => (r.months || []).length || (r.payments || []).length).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const tabs = [['all', 'All'], ['payroll', 'Payroll'], ['self_employed', 'Self-employed'], ['left', 'Left']];
  body.innerHTML = `<div class="pay-top">
      <div class="pay-switch">
        <button class="pay-arrow" onclick="payStep(-1)" aria-label="${_pay.view === 'year' ? 'Previous year' : 'Previous month'}">‹</button>
        <h2>${_pay.view === 'year' ? year : `${MONTHS[month]} ${year}`}</h2>
        <button class="pay-arrow" onclick="payStep(1)" aria-label="${_pay.view === 'year' ? 'Next year' : 'Next month'}">›</button>
        ${isNow && _pay.view === 'month' ? '' : `<button class="co-link pay-back" onclick="payGoNow()">Back to ${MONTHS[now.month]}</button>`}
      </div>
      <div class="emp-seg pay-seg" role="group" aria-label="View">
        <button type="button" class="${_pay.view === 'month' ? 'active' : ''}" onclick="paySetView('month')">Month</button>
        <button type="button" class="${_pay.view === 'year' ? 'active' : ''}" onclick="paySetView('year')">Year</button>
      </div>
      <div class="pay-acts">
        <label class="btn btn-primary" ${PAY_PICK_KEYS}>Upload payslips<input type="file" accept=".pdf,application/pdf" multiple hidden onchange="payTakeFiles(this.files);this.value=''"></label>
        ${_pay.view === 'year' ? Object.keys(bulk).sort().filter(c => bulk[c] > 1).map(c => `<button class="btn btn-ghost" onclick="openPayAll('cur:${c}')">Pay all ${c} <span class="pay-count">${bulk[c]}</span></button>`).join('') : ''}
        <button class="btn btn-ghost" onclick="openPayModal({})">Log a payment</button>
        <button class="btn btn-ghost" onclick="exportPayrollCSV()" title="Download ${year} as a spreadsheet">Export</button>
      </div>
    </div>
    <div class="pay-filters">
      <div class="pay-tabs" role="tablist" aria-label="Who to show">
        ${tabs.map(([key, label]) => `<button type="button" role="tab" class="pay-tab${(_pay.tab || 'all') === key ? ' active' : ''}" aria-selected="${(_pay.tab || 'all') === key}" data-tab="${key}" onclick="paySetTab('${key}')">${label} <span class="pay-count" id="payCount_${key}"></span></button>`).join('')}
      </div>
      <select id="payEmp" class="form-control pay-pick" data-search="person" aria-label="Employee" onchange="_pay.emp=this.value;payDrawBody()">
        <option value="">All employees</option>${people.map(r => `<option value="${Number(r.employee_id)}"${Number(_pay.emp) === Number(r.employee_id) ? ' selected' : ''}>${esc(r.name || '')}${payHasLeft(r) ? ' (left)' : ''}</option>`).join('')}
      </select>
      <input id="payQ" class="form-control pay-search" type="search" placeholder="Search by name…" autocomplete="off" aria-label="Search by name" value="${esc(_pay.q || '')}" oninput="_pay.q=this.value;payDrawBody()">
      <select id="payYearPick" class="form-control pay-pick pay-pick--year" aria-label="Year" onchange="paySetMonth(Number(this.value), _pay.month)">
        ${years.sort((a, b) => b - a).map(y => `<option value="${y}"${y === year ? ' selected' : ''}>${y}</option>`).join('')}
      </select>
    </div>
    <div id="payBody"></div>`;
  // (the tiles sit above the filters, and are redrawn with the list)
  body.querySelector('.pay-filters').insertAdjacentHTML('beforebegin', '<div id="payKpis"></div>');
  body.querySelector('.pay-tabs').insertAdjacentHTML('afterend', `<div class="emp-seg pay-status" role="group" aria-label="Show">
      ${[['any', 'Everyone'], ['due', 'To pay'], ['paid', 'Paid'], ...(_pay.view === 'year' ? [] : [['aside', 'Set aside']])].map(([key, label]) => `<button type="button" class="${(_pay.status || 'any') === key ? 'active' : ''}" data-status="${key}" onclick="paySetStatus('${key}')">${label}</button>`).join('')}
    </div>`);
  payDrawBody();
}
// Show everyone, or only the people still to pay, already paid, or set aside
function paySetStatus(status) {
  _pay.status = (_pay.status || 'any') === status && status !== 'any' ? 'any' : status;   // (pressing the one that is on turns it off)
  if (_pay.status !== 'any' && _pay.tab === 'left') _pay.tab = 'all';
  renderSalaryPage();
}
// Does a month row pass the status filter?
function payStatusOk(m) {
  const st = _pay.status || 'any';
  if (st === 'any' || !m) return true;
  if (st === 'due') return (m.status === 'due' || m.status === 'short') && m.left > 0.005;
  if (st === 'paid') return !!m.paid && m.status !== 'short';
  return m.status === 'later' || m.status === 'none';
}
function paySetTab(tab) {
  _pay.tab = tab;
  // (somebody picked by name who is not under the tab now chosen would leave it looking empty)
  const picked = _pay.emp ? payPerson(_pay.emp) : null;
  if (picked && (tab === 'left') !== payHasLeft(picked)) _pay.emp = '';
  renderSalaryPage();
}
// The list and the summary beside it. Redrawn on its own while a name is typed in the
// search box, so the box keeps the cursor.
function payDrawBody() {
  const box = document.getElementById('payBody');
  if (!box) return;
  const now = payNow(), { year, month } = _pay, isNow = year === now.year && month === now.month;
  if (!_pay.data[year]) { box.innerHTML = '<div class="card pay-card"><div class="skeleton" style="height:260px;border-radius:4px" aria-label="Loading"></div></div>'; return; }
  const attention = payAttention(payAttentionYears());
  const drawn = _pay.view === 'year' ? payYearHtml(year) : payMonthHtml(year, month, attention, isNow);
  box.innerHTML = drawn.body;
  const kpis = document.getElementById('payKpis');
  if (kpis) kpis.innerHTML = drawn.kpis;
  // How many people each tab holds, after the search and the person picker
  const shown = _pay.view === 'year' ? payRows(year).filter(r => (r.months || []).length || (r.payments || []).length)
    : payRows(year).filter(r => (payHasLeft(r) ? (r.months || []).length || (r.payments || []).length : payMonthOf(r, month)));
  ['all', 'payroll', 'self_employed', 'left'].forEach(tab => { const el = document.getElementById('payCount_' + tab); if (el) el.textContent = payFilter(shown, tab).length; });
}

// A tile in the row above the list, in the dashboard's style. `filter` makes it a button
// that narrows the list.
function payKpi(label, value, sub, { tone = '', filter = '', wide = false, bar = null, on = false } = {}) {
  const inner = `<span class="db-kpi-label">${label}</span><span class="db-kpi-value">${value}</span><span class="db-kpi-sub ${tone}">${sub}</span>${bar !== null ? `<span class="pay-bar" role="img" aria-label="${bar}% of people paid"><span style="width:${bar}%"></span></span>` : ''}`;
  return filter ? `<button type="button" class="db-kpi pay-kpi${wide ? ' is-wide' : ''}${on ? ' is-on' : ''}" onclick="${filter}">${inner}</button>` : `<div class="db-kpi pay-kpi${wide ? ' is-wide' : ''}">${inner}</div>`;
}

// ── Month view ──
function payMonthHtml(year, month, attention, isNow) {
  const everyone = payMonthList(year, month), label = `${MONTHS[month]} ${year}`, tab = _pay.tab || 'all', status = _pay.status || 'any';
  // The tiles are of the whole month, whatever the filters are showing.
  // Still owed: people not paid, and the rest owed to anyone paid in part. Someone set
  // aside to pay later is owed too, but is kept off the total on purpose.
  const due = everyone.filter(x => (x.m.status === 'due' || x.m.status === 'short') && x.m.left > 0.005);
  const paidUp = everyone.filter(x => x.m.paid && x.m.status !== 'short'), part = everyone.filter(x => x.m.status === 'short').length;
  const later = everyone.filter(x => x.m.status === 'later').length, none = everyone.filter(x => x.m.status === 'none').length;
  // Totals by currency, and all of it in pounds when there is more than one
  const totals = (items, pick) => { const by = {}; items.forEach(x => { const c = payCur(x.row); by[c] = (by[c] || 0) + pick(x.m); }); return by; };
  const money = by => Object.keys(by).sort((a, b) => (a === 'GBP' ? -1 : b === 'GBP' ? 1 : a.localeCompare(b))).map(c => payMoney(by[c], c));
  const owed = totals(due, m => m.left), paidBy = totals(everyone.filter(x => x.m.logged > 0), m => m.logged);
  const gbp = Object.keys(owed).reduce((a, c) => a + salFxToGBP(owed[c], c), 0);
  // Owed in more than pounds: each currency on its own line, one under the other, then
  // what it all comes to in pounds beneath a rule, like a column of figures and its total
  const owedCodes = Object.keys(owed).sort((a, b) => (a === 'GBP' ? -1 : b === 'GBP' ? 1 : a.localeCompare(b)));
  const stacked = owedCodes.some(c => c !== 'GBP');
  const owedHtml = !stacked ? money(owed).join('<i> + </i>')
    : owedCodes.map(c => `<span class="pay-run-line"><span class="pay-run-fig">${payMoney(owed[c], c)}</span>${c !== 'GBP' && owedCodes.length > 1 ? ` <small>about ${poundsWhole(salFxToGBP(owed[c], c))}</small>` : ''}</span>`).join('') +
      `<span class="pay-run-sum"><span>About</span> <b>${poundsWhole(gbp)}</b> <span>${owedCodes.length > 1 ? 'in all' : 'in pounds'}</span></span>`;
  const hero = !everyone.length ? 'Nobody to pay' : due.length ? owedHtml : later ? `All paid except ${later} set aside` : 'All paid';
  const sub = !everyone.length ? `Nobody is on the books for ${label}.`
    : [`${paidUp.length} of ${everyone.length} ${everyone.length === 1 ? 'person' : 'people'} paid`, part ? `${part} paid in part` : '', none ? `${none} with nothing owed` : ''].filter(Boolean).join(' · ');
  const done = everyone.length ? Math.round(paidUp.length / everyone.length * 100) : 0;
  // The pay run: what is still to pay, and the steps to get there
  const groupOf = key => everyone.filter(x => payGroupOf(x.row).key === key);
  const isDone = x => x.m.status === 'none' || (x.m.paid && x.m.status !== 'short');
  const keys = [...new Set(everyone.map(x => payGroupOf(x.row).key))].sort((a, b) => (payGroupOf(groupOf(a)[0].row).order - payGroupOf(groupOf(b)[0].row).order) || a.localeCompare(b));
  const step = (n, done, title, sub, action = '') => `<li class="pay-step${done ? ' is-done' : ''}">
      <span class="pay-step-n" aria-hidden="true">${done ? '✓' : n}</span>
      <div class="pay-step-text"><b>${title}</b><small>${sub}</small></div>${action}
    </li>`;
  const steps = [];
  if (isNow) steps.push(step(steps.length + 1, !attention.length, 'Earlier months', attention.length ? `${attention.length} ${attention.length === 1 ? 'thing' : 'things'} to sort out` : 'Nothing outstanding',
    attention.length ? `<button class="btn btn-ghost btn-sm" onclick="document.getElementById('payAttention')?.scrollIntoView({ behavior: 'smooth', block: 'start' })">Review</button>` : ''));
  keys.forEach(key => {
    const items = groupOf(key), g = payGroupOf(items[0].row), left = items.filter(x => !isDone(x)), payroll = key.startsWith('payroll');
    const toPay = items.filter(x => x.m.status === 'due' && x.m.left > 0.005 && !(x.m.logged > 0));
    const title = `${g.label}${g.tag ? ' ' + esc(g.tag) : ''}`, sub = `${items.length - left.length} of ${items.length} paid`;
    const action = !left.length ? '' : payroll
      ? `<label class="btn btn-primary btn-sm" ${PAY_PICK_KEYS}>Upload payslips<input type="file" accept=".pdf,application/pdf" multiple hidden onchange="payTakeFiles(this.files);this.value=''"></label>`
      : toPay.length > 1 ? `<button class="btn btn-primary btn-sm" onclick="openPayAll('${key}')">Pay ${toPay.length}</button>` : '';
    steps.push(step(steps.length + 1, !left.length, title, sub + (payroll && left.length ? ' · or drop the PDFs anywhere' : ''), action));
  });
  const kpis = `<section class="card pay-run" id="payDrop">
      <div class="pay-run-total">
        <span class="pay-run-label">${due.length ? 'Still to pay for' : 'Pay for'} ${esc(label)}</span>
        <div class="pay-run-amount${due.length || later ? '' : ' is-done'}${due.length && stacked ? ' is-stacked' : ''}">${hero}</div>
        <span class="pay-run-meta">${sub}</span>
        ${everyone.length ? `<span class="pay-run-bar" role="img" aria-label="${done}% of people paid"><span style="width:${done}%"></span></span>` : ''}
      </div>
      ${steps.length ? `<ol class="pay-steps">${steps.join('')}</ol>` : ''}
    </section>`;
  const list = tab === 'left' ? [] : everyone.filter(x => payFilter([x.row], tab).length && payStatusOk(x.m));
  const main = tab === 'left' ? payLeftHtml(year, month)
    : list.length ? payGroupsHtml(list, year, month, status !== 'any' || !!_pay.emp || !!(_pay.q || '').trim())
      : `<div class="card pay-card ep-empty pay-empty">${!everyone.length ? `Nobody is on the books for ${esc(label)}.` : status === 'due' && !due.length ? `Everyone is paid for ${esc(label)}.` : 'Nobody here matches. Clear the search or choose another filter.'}</div>`;
  const nudge = !isNow && attention.length ? `<p class="pay-nudge"><b>${attention.length}</b> ${attention.length === 1 ? 'thing needs' : 'things need'} attention from other months. <button class="co-link" onclick="payGoNow()">Show ${attention.length === 1 ? 'it' : 'them'}</button></p>` : '';
  const feet = tab === 'left' ? '' : payNoSalaryHtml(year) + payDiffersHtml(year);
  const body = `<div class="pay-main">
      ${isNow && tab !== 'left' ? payAttentionHtml(attention) : ''}${nudge}
      ${main}
      ${tab !== 'left' && list.length ? `<div class="pay-key">${PAY_BAR_KEY}<span class="pay-key-note">The bar is how much of each person’s ${year} pay has gone out.</span></div>` : ''}
      ${feet ? `<div class="pay-feet">${feet}</div>` : ''}
    </div>`;
  return { kpis, body };
}

function payAttentionHtml(all) {
  if (!all.length) return '';
  const items = _pay.attAll || all.length <= 6 ? all : all.slice(0, 5);
  const rows = items.map(it => {
    const { row, m, year } = it, cur = payCur(row), when = `${MONTHS[m.month]}${year !== _pay.year ? ' ' + year : ''}`, id = Number(row.employee_id);
    let text, btns;
    if (it.kind === 'short') {
      text = m.payslip && m.source === 'payslip' ? `${when}: paid ${payMoney(m.logged, cur)}, the payslip says ${payMoney(m.due, cur)}`
        : !payIsPayroll(row) ? [`${when}: ${payMoney(m.applied ?? m.logged, cur)} of ${payMoney(m.due, cur)} paid`, ...payMonthStory(row, m, cur)].join(' · ')
          : `${when}: paid ${payMoney(m.logged, cur)} at the amount from before the pay rise`;
      btns = `<button class="btn btn-primary btn-sm" onclick="openPayModal({ id: ${id}, year: ${year}, month: ${m.month}, topUp: true })">Pay the rest</button>
        <button class="btn btn-ghost btn-sm" onclick="payFixShort(${id}, ${year}, ${m.month})" title="The full amount did go out: correct what was logged">It was paid in full</button>
        <button class="btn btn-ghost btn-sm" onclick="payNothingMore(${id}, ${year}, ${m.month})" title="What was paid is right and nothing more is owed for this month">Nothing more owed</button>`;
    } else {
      text = it.kind === 'later' ? `${when}: set aside to pay later` : !payIsPayroll(row) ? `Still owed for ${year}` : `${when}: no payment logged`;
      // (someone self-employed: what the year ended still owing is one figure across its months,
      // so "nothing owed" settles the whole of it, not only the last month's own pay)
      btns = `<button class="btn btn-primary btn-sm" onclick="openPayModal({ id: ${id}, year: ${year}, month: ${m.month} })">Mark paid</button>`
        + (it.kind === 'missed' && !payIsPayroll(row)
          ? `<button class="btn btn-ghost btn-sm" onclick="payNothingMoreYear(${id}, ${year}, ${m.month})" title="Nothing more is owed for ${year}">Nothing owed</button>`
          : `<button class="btn btn-ghost btn-sm" onclick="paySkip(${id}, ${year}, ${m.month}, 'none')">Nothing owed</button>`);
    }
    return `<div class="pay-att is-${it.kind}">
        <div class="pay-who"><button class="emp-link" onclick="openPayPerson(${id}, ${year})">${esc(row.name || '')}</button><small>${esc(text)}</small></div>
        <strong class="pay-fig">${payMoney(it.amount, cur)}${it.kind === 'short' ? `<small>${payIsPayroll(row) ? 'short' : 'still owed'}</small>` : ''}</strong>
        <div class="pay-btns">${btns}</div>
      </div>`;
  }).join('');
  return `<section class="card pay-card pay-attention" id="payAttention">
      <h3>Needs attention <span class="ep-count">${all.length}</span></h3>
      ${_pay.undo ? `<p class="pay-undo">${esc(_pay.undo.text)} <button class="co-link" onclick="payUndoLast()">Undo</button></p>` : ''}
      <div class="pay-att-grid">${rows}</div>
      ${items.length < all.length ? `<button class="co-refs-add" onclick="_pay.attAll=true;payDrawBody()">Show all ${all.length}</button>` : ''}
    </section>`;
}

// The month's list, a section for each kind of person. `partial` says the filters are
// hiding somebody, so a section's figures are of the people shown.
function payGroupsHtml(list, year, month, partial) {
  if (!list.length) return '';
  const groups = {};
  list.forEach(x => { const g = payGroupOf(x.row); (groups[g.key] = groups[g.key] || { ...g, items: [] }).items.push(x); });
  return Object.values(groups).sort((a, b) => (a.order - b.order) || a.key.localeCompare(b.key)).map(g => {
    const cur = payCur(g.items[0].row), n = g.items.length, people = n === 1 ? 'person' : 'people';
    const due = g.items.filter(x => x.m.status === 'due' && x.m.left > 0.005 && !(x.m.logged > 0));
    const owing = g.items.filter(x => (x.m.status === 'due' || x.m.status === 'short') && x.m.left > 0.005), later = g.items.filter(x => x.m.status === 'later').length;
    const done = g.items.filter(x => x.m.status === 'none' || (x.m.paid && x.m.status !== 'short')).length;
    const total = owing.reduce((a, x) => a + x.m.left, 0);
    const order = { due: 0, short: 0, later: 1, paid: 2, none: 3 };
    const rows = g.items.slice().sort((a, b) => (order[a.m.status] - order[b.m.status]) || String(a.row.name).localeCompare(String(b.row.name)))
      .map(x => payRowHtml(x.row, x.m, year, month)).join('');
    const stats = `<div class="pay-group-sum"><strong${owing.length ? '' : ' class="is-done"'}>${owing.length ? payMoney(total, cur) : later ? `${later} set aside` : 'All paid'}</strong><span>${owing.length ? `to pay for ${MONTHS[month]}` : later ? 'to pay later' : `for ${MONTHS[month]}`}</span></div>
      <div class="pay-group-prog">${partial ? `<small>${n} ${people} shown</small>` : `<span class="pay-bar" role="img" aria-label="${done} of ${n} ${people} done"><span style="width:${Math.round(done / n * 100)}%"></span></span><small>${done} of ${n} ${people} done</small>`}</div>`;
    // (people paid in part are topped up one by one: when there are any, the button says what it covers)
    const dueSum = due.reduce((a, x) => a + x.m.left, 0);
    const action = due.length > 1 ? `<button class="btn btn-ghost btn-sm pay-group-act" onclick="openPayAll('${g.key}')">${due.length === owing.length ? `Mark all ${due.length} paid` : `Mark ${due.length} paid (${payMoney(dueSum, cur)})`}</button>` : '';
    return `<section class="pay-group is-${g.tone}${payShut(g.key) ? ' is-shut' : ''}" data-group="${esc(g.key)}">${payGroupHead(g, stats, action)}<div class="pay-rows">${rows}</div></section>`;
  }).join('');
}

// People who have left: what they were paid in the year, and anything still owed
function payLeftHtml(year, month) {
  const rows = payFilter(payRows(year).filter(r => (r.months || []).length || (r.payments || []).length), 'left').sort((a, b) => String(b.termination_date || '').localeCompare(String(a.termination_date || '')) || String(a.name).localeCompare(String(b.name)));
  if (!rows.length) return `<div class="card pay-card ep-empty pay-empty">Nobody who has left has pay recorded for ${year}.</div>`;
  let owedTo = 0;
  const body = rows.map(r => {
    const cur = payCur(r), id = Number(r.employee_id), owed = payLeaverOwed(r, year), m = payMonthOf(r, month);
    if (owed > 0.005) owedTo++;
    // Their final month, when it is the one on the page and still open, is paid from here like anyone's
    if (m && (m.status === 'due' || m.status === 'short' || m.status === 'later') && m.left > 0.005) return payRowHtml(r, m, year, month);
    const when = r.termination_date ? `Left ${fmtDateShort(r.termination_date)}${r.termination_reason ? ` · ${r.termination_reason}` : ''}` : 'No longer active (no leaving date recorded)';
    return `<div class="pay-row is-${owed > 0.005 ? 'due' : 'paid'}">
        <span class="pay-av" aria-hidden="true">${esc(payInitials(r.name))}</span>
        <div class="pay-who"><button class="emp-link" onclick="openPayPerson(${id}, ${year})">${esc(r.name || '')}</button><small>${esc(when)}</small></div>
        <div class="pay-prog"><span class="pay-prog-note">Paid in ${year}</span></div>
        <div class="pay-amt"><strong class="pay-fig">${payMoney(parseFloat(r.total_paid) || 0, cur)}</strong>
          <div class="pay-state">${owed > 0.005 ? `<span class="co-chip is-late">${payMoney(owed, cur)} owed</span>` : '<span class="co-chip">Nothing owed</span>'}</div></div>
        <div class="pay-btns"><button class="btn btn-ghost btn-sm" onclick="openPayPerson(${id}, ${year})">Open their ${year}</button></div>
      </div>`;
  }).join('');
  const stats = `<div class="pay-group-sum"><strong${owedTo ? '' : ' class="is-done"'}>${owedTo ? `${owedTo} still owed` : 'Nothing owed'}</strong><span>${rows.length} ${rows.length === 1 ? 'person' : 'people'} with pay in ${year}</span></div>`;
  return `<section class="pay-group is-left${payShut(PAY_GROUP_LEFT.key) ? ' is-shut' : ''}" data-group="${PAY_GROUP_LEFT.key}">${payGroupHead(PAY_GROUP_LEFT, stats)}<div class="pay-rows">${body}</div></section>`;
}

// Someone self-employed who ended last year with more paid and deducted than that year came
// to: each year is counted on its own, so it is said, not silently lost. Said for a year to
// come and in the first three months of this one, while it is still news. (Null otherwise,
// or when last year is not loaded, or they ended it level or owed.)
function payOverLastYear(row, year) {
  const now = payNow();
  if (!(year > now.year || (year === now.year && now.month <= 3))) return null;
  const before = !payIsPayroll(row) && _pay.data[year - 1] ? payPerson(row.employee_id, year - 1) : null;
  const rem = before && (before.months || []).length ? parseFloat(before.net_remaining) || 0 : 0;
  return rem < -0.005 ? `Ended ${year - 1} ${payMoney(-rem, payCur(row))} ahead, which is not taken off ${year}` : null;
}

// One person's row for the month: who, how far through the year's pay they are, what is
// still to send (or what was paid), and what can be done about it
// Someone self-employed in the month list. Their pay is not a fixed amount a month, so a
// month is not judged on its own: a month gone by shows what was paid in it, and the month in
// hand shows everything owed now, including what rolled over from earlier months.
function paySelfRowHtml(row, m, year, month) {
  const cur = payCur(row), id = Number(row.employee_id), notes = [];
  const mine = (row.payments || []).filter(p => Number(p.payment_month) === month);
  const change = mine.length ? `<button class="btn btn-ghost btn-sm" onclick="${mine.length === 1 ? `openPayModal({ id: ${id}, year: ${year}, month: ${month}, editId: ${Number(mine[0].id)} })` : `_pay.open={m${month}:true};openPayPerson(${id}, ${year}, true)`}" title="Change or delete what was logged">Change</button>` : '';
  const owing = m.status !== 'none' && m.left > 0.005;
  let fig, chip, btns = '';
  if (m.status === 'none') { fig = '—'; chip = '<span class="co-chip">Nothing owed</span>'; if (m.skip_note) notes.push(m.skip_note); btns = m.skip_id ? `<button class="btn btn-ghost btn-sm" onclick="payUnskip(${m.skip_id})">Undo</button>` : ''; }
  else if (owing) {
    fig = payMoney(m.left, cur);
    chip = m.status === 'later' ? '<span class="co-chip is-soon">Pay later</span>' : '<span class="co-chip is-soon">To pay</span>';
    if (m.arrears > 0.005) notes.push(`includes ${payMoney(m.arrears, cur)} from earlier months`);
    if (m.logged > 0.005) notes.push(`${payMoney(m.logged, cur)} paid so far this month`);
    if (m.skip_note && m.status === 'later') notes.push(m.skip_note);
    btns = `<button class="btn btn-primary btn-sm" onclick="openPayModal({ id: ${id}, year: ${year}, month: ${month} })">Mark paid</button>`
      + (m.status === 'later' ? `<button class="btn btn-ghost btn-sm" onclick="payUnskip(${m.skip_id})">Undo</button>` : `<button class="btn btn-ghost btn-sm" onclick="openPaySkip(${id}, ${year}, ${month})">Skip</button>`) + change;
  } else if (m.logged > 0.005) { fig = payMoney(m.logged, cur); chip = '<span class="co-chip is-ok">Paid</span>'; btns = change; }
  else {
    fig = '—'; chip = m.status === 'rolled' ? '<span class="co-chip">Nothing paid</span>' : '<span class="co-chip is-ok">Already paid</span>';
    btns = `<button class="btn btn-ghost btn-sm" onclick="openPayModal({ id: ${id}, year: ${year}, month: ${month}, log: true })">Log payment</button>`;
  }
  return `<div class="pay-row is-${owing ? 'due' : m.status === 'none' ? 'none' : 'paid'}">
      <span class="pay-av" aria-hidden="true">${esc(payInitials(row.name))}</span>
      <div class="pay-who"><button class="emp-link" onclick="openPayPerson(${id}, ${year})">${esc(row.name || '')}</button>${notes.length ? `<small>${notes.map(n => esc(n)).join(' · ')}</small>` : ''}</div>
      <div class="pay-prog">${payBarHtml(payProgress(row, payAsOf(year)), cur, year)}</div>
      <div class="pay-amt">${owing ? `<button class="pay-fig pay-copy" onclick="payCopy(${m.left})" title="Copy the amount">${fig}</button>` : `<strong class="pay-fig">${fig}</strong>`}
        <div class="pay-state">${chip}</div></div>
      <div class="pay-btns">${btns}</div>
    </div>`;
}

function payRowHtml(row, m, year, month) {
  if (!payIsPayroll(row)) return paySelfRowHtml(row, m, year, month);
  const cur = payCur(row), id = Number(row.employee_id), payroll = payIsPayroll(row);
  const ym = `${year}-${String(month).padStart(2, '0')}`, now = payNow(), gone = year < now.year || (year === now.year && month < now.month);
  const notes = [];
  if (row.start_date && row.start_date.startsWith(ym) && Number(row.start_date.slice(8, 10)) > 1) notes.push(`Part month: started ${fmtDateShort(row.start_date)}`);
  if (row.termination_date && row.termination_date.startsWith(ym)) notes.push(`Final pay: left ${fmtDateShort(row.termination_date)}`);
  const slipLink = m.payslip ? `<a class="pay-slip" href="/api/payslips/${m.payslip.id}/file" target="_blank" rel="noopener" title="Open the payslip">Payslip</a>` : '';
  const mine = (row.payments || []).filter(p => Number(p.payment_month) === month);
  // A payment logged wrongly is put right from the row: the one payment, or the month's list of them
  const change = mine.length ? `<button class="btn btn-ghost btn-sm" onclick="${mine.length === 1 ? `openPayModal({ id: ${id}, year: ${year}, month: ${month}, editId: ${Number(mine[0].id)} })` : `_pay.open={m${month}:true};openPayPerson(${id}, ${year}, true)`}" title="Change or delete what was logged">Change</button>` : '';
  const owing = m.status !== 'none' && m.left > 0.005;
  const carriedOver = month <= 3 ? payOverLastYear(row, year) : null;
  if (carriedOver) notes.push(carriedOver);
  let fig, chip, btns = '', state = m.status;
  if (m.status === 'none') {
    fig = '—'; chip = '<span class="co-chip">Nothing owed</span>';
    if (m.skip_note) notes.push(m.skip_note);
    if (!m.skip_id && m.payslip) notes.push('The payslip pays nothing');
    btns = m.skip_id ? `<button class="btn btn-ghost btn-sm" onclick="payUnskip(${m.skip_id})">Undo</button>` : '';
  } else if (m.paid && owing) {
    // Paid in part: the figure is what is still to send
    fig = payMoney(m.left, cur); state = 'short';
    if (payroll) {
      chip = '<span class="co-chip is-late">Paid short</span>';
      notes.push(m.source === 'payslip' ? `${payMoney(m.logged, cur)} paid, the payslip says ${payMoney(m.due, cur)}` : `${payMoney(m.logged, cur)} paid, the amount from before the pay rise`);
    } else {
      chip = `<span class="co-chip ${gone ? 'is-late' : 'is-soon'}">Part paid</span>`;
      notes.push(`${payMoney(m.applied ?? m.logged, cur)} of ${payMoney(m.due, cur)} paid`, ...payMonthStory(row, m, cur));
    }
    btns = `<button class="btn btn-primary btn-sm" onclick="openPayModal({ id: ${id}, year: ${year}, month: ${month}, topUp: true })">Pay the rest</button>` + change;
  } else if (m.paid) {
    state = 'paid';
    // (a month met without a payment of its own: by what was carried forward, a deduction, or a later payment)
    fig = payMoney(m.covered ? 0 : m.logged || 0, cur);
    chip = `<span class="co-chip is-ok">${m.covered ? 'Covered' : 'Paid'}</span>`;
    if (m.over > 0.005) notes.push(`${payMoney(m.over, cur)} more than the payslip says`);
    if (!payroll) notes.push(...payMonthStory(row, m, cur));
    else if (m.taken > 0.005) notes.push(`${payMoney(m.taken, cur)} taken off for days off or deductions`);
    if (mine.length > 1) notes.push(`${mine.length} payments this month`);
    if (payroll && !m.payslip && !m.covered) btns += `<label class="btn btn-ghost btn-sm" ${PAY_PICK_KEYS} title="File the payslip for this month">Add payslip<input type="file" accept=".pdf,application/pdf" hidden onchange="payTakeFiles(this.files, { id: ${id}, year: ${year}, month: ${month} });this.value=''"></label>`;
    btns += change;
  } else {
    fig = (payroll && (m.source === 'estimate' || m.source === 'rough') ? '<span class="pay-about">about</span> ' : '') + payMoney(m.left, cur);
    if (m.status === 'later') { chip = '<span class="co-chip is-soon">Pay later</span>'; if (m.skip_note) notes.push(m.skip_note); }
    else chip = gone ? '<span class="co-chip is-late">Not paid</span>' : '<span class="co-chip is-soon">To pay</span>';
    const src = paySourceNote(row, m);
    if (src) notes.push(src);
    // (a payslip's figure knows nothing of the tracker's deductions, so those are offered to
    // take off; a self-employed month's figure already has them, and any advance, taken off)
    if (payroll) { if (m.deduction > 0.005) notes.push(`${payMoney(m.deduction, cur)} to take off for days off or deductions`); }
    else if (Math.abs(m.left - m.due) > 0.005 || m.logged > 0.005) notes.push(...(Math.abs(m.left - m.due) > 0.005 ? [`${payMoney(m.due, cur)} a month`] : []), ...payMonthStory(row, m, cur));
    btns = `<button class="btn btn-primary btn-sm" onclick="openPayModal({ id: ${id}, year: ${year}, month: ${month} })">Mark paid</button>`
      + (m.status === 'later' ? `<button class="btn btn-ghost btn-sm" onclick="payUnskip(${m.skip_id})">Undo</button>`
        : `<button class="btn btn-ghost btn-sm" onclick="openPaySkip(${id}, ${year}, ${month})">Skip</button>`);
  }
  return `<div class="pay-row is-${state}">
      <span class="pay-av" aria-hidden="true">${esc(payInitials(row.name))}</span>
      <div class="pay-who"><button class="emp-link" onclick="openPayPerson(${id}, ${year})">${esc(row.name || '')}</button>${notes.length ? `<small>${notes.map(n => esc(n)).join(' · ')}</small>` : ''}</div>
      <div class="pay-prog">${payBarHtml(payProgress(row, payAsOf(year)), cur, year)}</div>
      <div class="pay-amt">${owing ? `<button class="pay-fig pay-copy" onclick="payCopy(${m.left})" title="Copy the amount">${fig}</button>` : `<strong class="pay-fig">${fig}</strong>`}
        <div class="pay-state">${chip}${slipLink}</div></div>
      <div class="pay-btns">${btns}</div>
    </div>`;
}

// People with no salary set never appear in a month, which looks like nothing is wrong
function payNoSalaryHtml(year) {
  const none = payRows(year).filter(r => !r.is_terminated && r.active && !(parseFloat(r.annual_salary) > 0));
  if (!none.length) return '';
  return `<p class="sp-foot">No salary is set for ${none.map(r => empLink(r.employee_id, r.name || '')).join(', ')}, so ${none.length === 1 ? 'they are' : 'they are'} not listed. Set it on their profile.</p>`;
}

// A payslip whose monthly pay is not what the salary on record gives: worth a look
function payDiffersHtml(year) {
  return payRows(year).filter(r => (r.pay_differs || r.pay_behind) && !r.is_terminated).map(r => {
    const cur = payCur(r), look = `<button class="co-link" onclick="openPayPerson(${Number(r.employee_id)}, ${year})">Take a look</button>`;
    if (r.pay_behind) {
      const d = r.pay_behind;
      return `<p class="sp-foot">${esc(r.name || '')}’s ${MONTHS[d.month]} payslip is at ${payMoney(d.payslip, cur)} a month, the pay from before their rise. On the salary on record ${MONTHS[d.month]} should have been ${payMoney(d.tracker, cur)}, so ${payMoney(d.tracker - d.payslip, cur)} before tax is still owed for it. Payroll usually adds it to the next payslip. ${look}</p>`;
    }
    const d = r.pay_differs;
    return `<p class="sp-foot">${esc(r.name || '')}’s ${MONTHS[d.month]} payslip pays ${payMoney(d.payslip, cur)} a month before tax, but the salary on record gives ${payMoney(d.tracker, cur)}. ${d.used === 'record'
      ? 'One payslip out of line with the ones before it is taken for a one-off, so the salary on record is still used. If their pay has changed, update it on their profile.' : 'The payslip is used.'} ${look}</p>`;
  }).join('');
}

// ── Year view: every month for everyone ──
function payYearHtml(year) {
  const everyone = payRows(year).filter(r => (r.months || []).length || (r.payments || []).length), tab = _pay.tab || 'all', status = _pay.status || 'any';
  const now = payNow();
  // What is left for someone: the months still to pay for payroll (a deduction not yet taken
  // off is said beside it, and never makes them look paid up), the year's figure for the
  // self-employed, and for someone who has left what they are still owed
  const leftOf = r => (payHasLeft(r) ? payLeaverOwed(r, year) : payIsPayroll(r) ? (r.months || []).reduce((a, m) => a + (m.status !== 'none' && m.left > 0.005 ? m.left : 0), 0) : parseFloat(r.net_remaining) || 0);
  const rows = payFilter(everyone, tab).filter(r => status === 'any' || status === 'aside' || (status === 'due') === (leftOf(r) > 0.5));
  // The tiles are of everyone still here, whatever the filters are showing
  const here = everyone.filter(r => !payHasLeft(r));
  const sum = (list, pick) => list.reduce((a, r) => a + salFxToGBP(pick(r), payCur(r)), 0);
  const paid = sum(here, r => parseFloat(r.total_paid) || 0), left = sum(here, r => Math.max(0, leftOf(r)));
  const mixed = here.some(r => payCur(r) !== 'GBP'), owing = here.filter(r => leftOf(r) > 0.5).length;
  const groups = {};
  rows.forEach(r => { const g = payHasLeft(r) ? PAY_GROUP_LEFT : payGroupOf(r); (groups[g.key] = groups[g.key] || { ...g, items: [] }).items.push(r); });
  const asOf = payAsOf(year);
  const strip = r => MONTHS.slice(1).map((name, i) => {
    const m = payMonthOf(r, i + 1), cur = payCur(r);
    const late = m && !m.paid && m.status !== 'none' && (year < now.year || (year === now.year && m.month < now.month));
    const part = m && m.short > 0.005;
    const state = !m ? 'off' : m.status === 'none' ? 'off' : m.status === 'rolled' ? 'due' : part ? 'late' : m.paid ? 'paid' : late ? 'late' : 'due';
    const tip = !m ? `${name}: not on the books` : m.status === 'none' ? `${name}: nothing owed` : m.status === 'rolled' ? `${name}: nothing paid`
      : !payIsPayroll(r) && m.paid ? `${name}: ${m.logged > 0.005 ? payMoney(m.logged, cur) + ' paid' : 'already paid'}`
      : part ? `${name}: ${payMoney(payIsPayroll(r) ? m.logged : m.applied ?? m.logged, cur)} paid, ${payMoney(m.short, cur)} ${payIsPayroll(r) ? 'short' : 'still to pay'}`
      : m.covered ? `${name}: nothing to pay, ${m.advance > 0.005 ? `covered from ${payMonthNames(m.from, 'earlier months')}` : m.made_up > 0.005 ? `made up in ${payMonthNames(m.made_up_in, 'later months')}` : 'covered by a deduction'}` : m.paid ? `${name}: ${payMoney(m.logged, cur)} paid`
      : `${name}: ${payMoney(m.left, cur)} to pay${m.status === 'later' ? ', set aside to pay later' : late ? ', no payment logged' : ''}`;
    return `<button class="sc-mo is-${state} pay-dot" title="${esc(tip)}" aria-label="${esc(tip)}" onclick="event.stopPropagation();_pay.view='month';paySetMonth(${year}, ${i + 1})">${name[0]}</button>`;
  }).join('');
  const list = Object.values(groups).sort((a, b) => (a.order - b.order) || a.key.localeCompare(b.key)).map(g => {
    const gone = g.key === PAY_GROUP_LEFT.key, cur = payCur(g.items[0]), n = g.items.length, people = n === 1 ? 'person' : 'people';
    const owed = g.items.filter(r => leftOf(r) > 0.5).length, leftSum = g.items.reduce((a, r) => a + Math.max(0, leftOf(r)), 0), paidSum = g.items.reduce((a, r) => a + (parseFloat(r.total_paid) || 0), 0);
    // (people who have left are in several currencies, so their section counts people, not money)
    const stats = gone ? `<div class="pay-group-sum"><strong${owed ? '' : ' class="is-done"'}>${owed ? `${owed} still owed` : 'Nothing owed'}</strong><span>${n} ${people} with pay in ${year}</span></div>`
      : `<div class="pay-group-sum"><strong${leftSum > 0.5 ? '' : ' class="is-done"'}>${leftSum > 0.5 ? payMoney(leftSum, cur) : 'All paid'}</strong><span>${leftSum > 0.5 ? `left to pay in ${year}` : `for ${year}`}</span></div>
        <div class="pay-group-prog"><span class="pay-bar" role="img" aria-label="${payMoneyShort(paidSum, cur)} paid so far"><span style="width:${paidSum + leftSum > 0.5 ? Math.round(paidSum / (paidSum + leftSum) * 100) : 0}%"></span></span><small>${payMoneyShort(paidSum, cur)} paid · ${n} ${people}</small></div>`;
    return `<section class="pay-group is-${g.tone}${payShut(g.key) ? ' is-shut' : ''}" data-group="${esc(g.key)}">${payGroupHead(g, stats)}
        <div class="pay-rows">${g.items.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).map(r => {
          const cur = payCur(r), left = payHasLeft(r), rem = leftOf(r), onBooks = (r.months || []).length > 0, prog = left || !onBooks ? null : payProgress(r, asOf);
          // The last column: what is left; for someone who has left, what they are still owed;
          // for someone paid with no month of work in the year, what they were paid; and when
          // more went out than the year comes to, by how much
          const [numLabel, numValue, numClass] = left ? ['Owed', rem, rem > 0.005 ? '' : 'is-none'] : !onBooks ? ['Paid', parseFloat(r.total_paid) || 0, '']
            : prog.over > 0.005 ? [prog.overpaid ? 'Overpaid by' : 'Ahead by', prog.over, prog.overpaid ? 'is-over' : 'is-ahead'] : ['Left', Math.max(0, rem), rem > 0.005 ? '' : 'is-none'];
          return `<div class="pay-yrow" onclick="openPayPerson(${Number(r.employee_id)}, ${year})">
            <span class="pay-av" aria-hidden="true">${esc(payInitials(r.name))}</span>
            <div class="pay-who"><button class="emp-link" onclick="event.stopPropagation();openPayPerson(${Number(r.employee_id)}, ${year})">${esc(r.name || '')}</button>${left && r.termination_date ? `<small>Left ${esc(fmtDateShort(r.termination_date))}</small>` : ''}</div>
            <div class="sc-mo-strip pay-strip" role="group" aria-label="Months of ${year}">${strip(r)}</div>
            <div class="pay-prog">${left ? `<span class="pay-prog-note">${payMoneyShort(parseFloat(r.total_paid) || 0, cur)} paid in ${year}</span>` : !onBooks ? `<span class="pay-prog-note">Not on the books in ${year}</span>` : payBarHtml(prog, cur, year)}</div>
            <div class="pay-ynum"><small>${numLabel}</small><strong class="${numClass}">${payMoney(numValue, cur)}</strong></div>
          </div>`;
        }).join('')}</div>
      </section>`;
  }).join('');
  const kpis = `<div class="db-kpis pay-kpis">
      ${payKpi(`Left to pay in ${year}`, `<span class="pay-hero${left > 0.5 ? '' : ' is-done'}">${left > 0.5 ? poundsWhole(left) : 'All paid'}</span>`, `${here.length} ${here.length === 1 ? 'person' : 'people'} on the books${mixed ? ' · totals are in pounds' : ''}`, { wide: true })}
      ${payKpi('Still owed', owing, owing ? 'Show only them' : 'Nobody', { filter: "paySetStatus('due')", on: status === 'due' })}
      ${payKpi('Paid up', here.length - owing, 'For the year so far', { filter: "paySetStatus('paid')", on: status === 'paid' })}
      ${payKpi('Paid so far', poundsWhole(paid), `in ${year}`)}
    </div>`;
  const body = `<div class="pay-layout is-single">
      <div class="pay-main">
        ${rows.length ? list : `<div class="card pay-card ep-empty pay-empty">${everyone.length ? 'Nobody here matches. Clear the search or choose another filter.' : `Nobody has pay recorded for ${year}.`}</div>`}
        <div class="pay-key">
          <span><i class="sc-mo is-paid"></i>Paid</span><span><i class="sc-mo is-due"></i>To pay</span><span><i class="sc-mo is-late"></i>Not logged, or paid in part</span>
          ${PAY_BAR_KEY}
          <span class="pay-key-note">Press a month to open it, or a name for that person’s year.</span>
        </div>
      </div>
    </div>`;
  return { kpis, body };
}

// ── Setting a month aside, and undoing it ──
const PAY_KEEP_OPEN = ['paySlipsModal', 'payOneModal', 'payAllModal', 'timeOffModal'];
function payDialog(id, html, width = 540) {
  let m = document.getElementById(id);
  if (!m) {
    m = document.createElement('div');
    m.className = 'modal-overlay'; m.id = id;
    // A click on the dimmed area closes a dialog that holds nothing typed (a person's year,
    // the skip choices), and only a real click there: not a drag that began inside and
    // ended outside. The dialogs with work in them close by their own buttons.
    let downOnDim = false;
    m.addEventListener('mousedown', e => { downOnDim = e.target === m; });
    m.addEventListener('click', e => { if (e.target === m && downOnDim && !PAY_KEEP_OPEN.includes(id)) closeModal(id); downOnDim = false; });
    document.body.appendChild(m);
  }
  m.innerHTML = `<div class="modal" style="width:${width}px;max-width:100%">${html}</div>`;
  openModal(id);
  return m;
}

function openPaySkip(id, year, month) {
  const row = payPerson(id, year), m = payMonthOf(row, month);
  if (!row || !m) return;
  payDialog('paySkipModal', `
    <div class="modal-header"><h2>Skip ${esc(row.name || '')} for ${MONTHS[month]}</h2><button class="modal-close" onclick="closeModal('paySkipModal')">✕</button></div>
    <p class="pay-lead">${payMoney(m.left, payCur(row))} is due for ${MONTHS[month]} ${year}. Which is it?</p>
    <div class="pay-choices">
      <label class="pay-choice"><input type="radio" name="paySkipKind" value="later" onchange="document.getElementById('paySkipGo').disabled=false"><span><b>Pay later</b>They are still owed it. It stays on your list as needing attention until it is paid.</span></label>
      <label class="pay-choice"><input type="radio" name="paySkipKind" value="none" onchange="document.getElementById('paySkipGo').disabled=false"><span><b>Nothing owed this month</b>For example unpaid leave, or they had not started. It comes off what they are owed for the year.</span></label>
    </div>
    <div class="form-group"><label>Note <span class="dm-opt">optional</span></label><input id="paySkipNote" class="form-control" type="text" maxlength="200" placeholder="e.g. Paying with December"></div>
    <div><button class="btn btn-ghost" onclick="closeModal('paySkipModal')">Cancel</button><button class="btn btn-primary" id="paySkipGo" disabled onclick="paySkip(${Number(id)}, ${year}, ${month}, document.querySelector('input[name=paySkipKind]:checked')?.value)">Skip ${MONTHS[month]}</button></div>`);
}

// Set a month aside. From the Skip box the kind was chosen there; "Nothing owed" on a month
// that has already gone by asks first.
async function paySkip(id, year, month, kind) {
  if (kind !== 'later' && kind !== 'none') return;
  const fromBox = document.getElementById('paySkipModal')?.classList.contains('open');
  const note = fromBox ? document.getElementById('paySkipNote')?.value.trim() || '' : '';
  if (kind === 'none' && !fromBox) {
    const row = payPerson(id, year);
    if (!await showConfirm(`Mark ${MONTHS[month]} ${year} as nothing owed for ${row ? row.name : 'them'}? It comes off what they are owed for the year. You can undo this.`)) return;
  }
  const res = await fetch('/api/pay-skips', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employee_id: id, pay_year: year, pay_month: month, kind, note }) }).catch(() => null);
  const out = res ? await res.json().catch(() => null) : null;
  if (!res || !res.ok || !out) { showToast((out && out.error) || 'Could not save', 'error'); return; }
  if (fromBox) closeModal('paySkipModal');
  showToast(kind === 'later' ? `${MONTHS[month]} set aside to pay later` : `${MONTHS[month]} marked as nothing owed`, 'success');
  // (the row has gone from the list it was pressed in: leave a way back on the screen)
  const who = payPerson(id, year);
  _pay.undo = { skipId: out.id, text: `${MONTHS[month]}${year !== payNow().year ? ' ' + year : ''} ${kind === 'later' ? 'set aside to pay later' : 'marked as nothing owed'} for ${who ? who.name : 'them'}.` };
  loadSalaryPage();
}

async function payUnskip(skipId) {
  if (!skipId) return;
  if (_pay.undo && Number(_pay.undo.skipId) === Number(skipId)) _pay.undo = null;
  if (await spSend('DELETE', `/api/pay-skips/${skipId}`)) loadSalaryPage();
}
function payUndoLast() { if (_pay.undo) payUnskip(_pay.undo.skipId); }

// What was paid for a short month is right and nothing more is owed: the difference is
// recorded as a deduction for that month, which settles it and leaves the payment as logged
async function payNothingMore(id, year, month) {
  const row = payPerson(id, year), m = payMonthOf(row, month);
  if (!row || !m || !(m.short > 0.005)) return;
  const cur = payCur(row);
  if (!await showConfirm(`Nothing more is owed to ${row.name} for ${MONTHS[month]} ${year}? The ${payMoney(m.short, cur)} difference is recorded as a deduction for that month. You can delete it from their year.`)) return;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (await spSend('POST', '/api/office-deductions', { employee_id: id, amount: m.short, description: `Nothing more owed for ${MONTHS[month]} ${year}`,
    deduction_date: `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`, notes: 'Agreed on the Salary page: what was paid is right' })) { showToast(`${MONTHS[month]} settled`, 'success'); loadSalaryPage(); }
}

// Someone self-employed whose year ended still owed something that is not owed after all.
// The whole of it is settled the way a month paid short is: a deduction on the year's last
// month, which can be deleted from their year. (Marking that month "nothing owed" would only
// take off the month's own pay and leave what rolled onto it from the months before.)
async function payNothingMoreYear(id, year, month) {
  const row = payPerson(id, year), m = payMonthOf(row, month);
  if (!row || !m || !(m.left > 0.005)) return;
  const cur = payCur(row);
  if (!await showConfirm(`Nothing more is owed to ${row.name} for ${year}? The ${payMoney(m.left, cur)} still owed is recorded as a deduction for ${MONTHS[month]} ${year}. You can delete it from their year.`)) return;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (await spSend('POST', '/api/office-deductions', { employee_id: id, amount: m.left, description: `Nothing more owed for ${year}`,
    deduction_date: `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`, notes: 'Agreed on the Salary page: nothing more is owed for the year' })) { showToast(`${year} settled for ${row.name}`, 'success'); loadSalaryPage(); }
}

// A month flagged short where the full amount did go out: correct what was logged. For a
// payslip month that is the payslip's figure. For someone self-employed it is the month's
// own pay: pounds or pence still owed from earlier months are not part of what "went out".
async function payFixShort(id, year, month) {
  const row = payPerson(id, year), m = payMonthOf(row, month);
  if (!row || !m) return;
  const pays = (row.payments || []).filter(p => Number(p.payment_month) === month);
  if (!pays.length) return;
  const cur = payCur(row), last = pays[pays.length - 1];
  const more = payIsPayroll(row) ? m.short : Math.min(m.short, Math.max(0, Math.round((m.due - (m.applied ?? m.logged)) * 100) / 100));
  if (!(more > 0.005)) { showToast(`${MONTHS[month]}’s own pay is logged in full. What is owed is from earlier months.`, 'warning'); return; }
  if (!await showConfirm(`Change ${row.name}’s ${MONTHS[month]} payment from ${payMoney(m.logged, cur)} to ${payMoney(m.logged + more, cur)}? Only do this if the full amount really was paid.`)) return;
  if (await spSend('PUT', `/api/payments/${last.id}`, { amount: Math.round((parseFloat(last.amount) + more) * 100) / 100 })) { showToast('Payment corrected', 'success'); loadSalaryPage(); }
}

// ── Paying one person (or logging any payment by hand) ──
// opts: { id, year, month, topUp, editId }
// Lets a label that wraps a hidden file input be reached with Tab and opened with Enter or Space
const PAY_PICK_KEYS = `tabindex="0" role="button" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.querySelector('input').click()}"`;
let _payOne = null;
// "2026-11", "11/2026", "Nov 2026" or "November 2026" -> { year, month }, else null. (A
// browser with no month picker shows a plain box, where a month may be typed any of these ways.)
function payParseMonth(text) {
  const t = String(text || '').trim(), ok = (year, month) => (year >= 2000 && year <= 2100 && month >= 1 && month <= 12 ? { year, month } : null);
  let m = /^(\d{4})-(\d{1,2})$/.exec(t);
  if (m) return ok(Number(m[1]), Number(m[2]));
  m = /^(\d{1,2})[\/.\- ](\d{4})$/.exec(t);
  if (m) return ok(Number(m[2]), Number(m[1]));
  m = /^([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(t);
  const named = m ? MONTHS.findIndex((n, i) => i > 0 && n.toLowerCase().startsWith(m[1].toLowerCase().slice(0, 3))) : -1;
  return named > 0 ? ok(Number(m[2]), named) : null;
}
const payPeopleOptions = year => payRows(year).filter(r => (r.months || []).length || !r.is_terminated).sort((a, b) => String(a.name).localeCompare(String(b.name)))
  .map(r => `<option value="${Number(r.employee_id)}">${esc(r.name || '')}</option>`).join('');

function openPayModal(opts) {
  const now = payNow(), year = opts.year || _pay.year || now.year;
  // With no month asked for, the month is the owner's to choose. It starts on the person's
  // earliest month still owing, else the month on the page, else the end of a year gone by.
  const owing = opts.id && !opts.month ? ((payPerson(opts.id, year) || {}).months || []).find(x => ['due', 'later', 'short'].includes(x.status) && x.left > 0.005 && (year < now.year || x.month <= now.month)) : null;
  const month = opts.month || (owing ? owing.month : year === _pay.year ? _pay.month : year < now.year ? 12 : now.month) || now.month;
  _payOne = { id: opts.id || null, year, month, topUp: !!opts.topUp, editId: opts.editId || null, slip: null, fixed: !!opts.id, failed: {}, listYear: year };
  const row = opts.id ? payPerson(opts.id, year) : null;
  const pay = opts.editId && row ? (row.payments || []).find(p => Number(p.id) === Number(opts.editId)) : null;
  const anyMonth = !!row && !opts.month && !pay && !opts.topUp;
  const logOnly = !!opts.log && !pay && !opts.topUp;   // a month that is not waiting to be paid
  const title = pay ? 'Change a payment' : opts.topUp ? 'Pay the rest' : row && !anyMonth && !logOnly ? `Mark ${esc(row.name || '')} as paid` : 'Log a payment';
  const monthBox = change => `<div class="form-group"><label>Month</label><input id="payOneMonth" class="form-control" type="month" placeholder="e.g. ${now.year}-${String(now.month).padStart(2, '0')}" value="${year}-${String(month).padStart(2, '0')}"${change ? ' onchange="payOneChanged()"' : ''}></div>`;
  payDialog('payOneModal', `
    <div class="modal-header"><h2>${title}</h2><button class="modal-close" onclick="closeModal('payOneModal')">✕</button></div>
    ${row && _payOne.fixed ? (anyMonth ? `<p class="pay-lead">${esc(row.name || '')}</p>${monthBox(true)}` : `<p class="pay-lead">${pay || opts.topUp || logOnly ? esc(row.name || '') + ' · ' : ''}${MONTHS[month]} ${year}</p>`) : `
    <div class="form-row">
      <div class="form-group"><label>Person</label><select id="payOneWho" class="form-control" data-search="person" onchange="payOneChanged()"><option value="">Choose…</option>${payPeopleOptions(year)}</select></div>
      ${monthBox(true)}
    </div>`}
    ${pay ? monthBox(false) : ''}
    <div class="form-group"><label>Amount paid <span id="payOneCur" class="dm-opt"></span></label><input id="payOneAmount" class="form-control pay-big-in" type="number" min="0" step="0.01" inputmode="decimal" value="${pay ? Number(pay.amount).toFixed(2) : ''}"></div>
    <p class="pay-hint" id="payOneHint"></p>
    ${pay ? '' : `<div class="pay-attach" id="payOneAttach"></div>`}
    <div class="form-group"><label>Note <span class="dm-opt">optional</span></label><input id="payOneNote" class="form-control" type="text" maxlength="200" value="${pay ? esc(pay.notes || '') : ''}" placeholder="e.g. Bank transfer"></div>
    <div><button class="btn btn-ghost" onclick="closeModal('payOneModal')">Cancel</button><button class="btn btn-primary" id="payOneGo" onclick="submitPayOne()">${pay ? 'Save' : row && !opts.topUp && !anyMonth && !logOnly ? 'Mark as paid' : 'Log payment'}</button></div>`);
  if (!pay) payOneChanged(true);
  setTimeout(() => document.getElementById(row || pay ? 'payOneAmount' : 'payOneWho')?.focus(), 60);
}

// The person or month changed (or the form just opened): fill in what is due
function payOneChanged(first) {
  const o = _payOne;
  if (!o) return;
  const who = document.getElementById('payOneWho'), when = document.getElementById('payOneMonth');
  if (who) o.id = Number(who.value) || null;
  const picked = when ? payParseMonth(when.value) : null;
  if (picked) { o.year = picked.year; o.month = picked.month; }
  const hint = document.getElementById('payOneHint'), amount = document.getElementById('payOneAmount'), attach = document.getElementById('payOneAttach');
  // A month in a year that has not been looked at yet: fetch that year, then fill in.
  // (Once only: a year the server cannot give is not asked for again and again.)
  if (!_pay.data[o.year] && !o.fetching && !o.failed[o.year]) {
    const year = o.year;
    o.fetching = true;
    payFetchYear(year).catch(() => { o.failed[year] = true; }).then(() => { o.fetching = false; if (_payOne === o && document.getElementById('payOneModal')?.classList.contains('open')) payOneChanged(); });
  }
  // The people to choose from are the ones on the books in the year of the month box
  if (who && o.listYear !== o.year && _pay.data[o.year]) {
    who.innerHTML = '<option value="">Choose…</option>' + payPeopleOptions(o.year);
    who.value = o.id ? String(o.id) : '';
    o.id = Number(who.value) || null;
    o.listYear = o.year;
  }
  // A payslip was checked against the person and month it was attached for. Change
  // either and it comes off, with the amount read from it.
  if (o.slip && !(o.slipFor.id === o.id && o.slipFor.year === o.year && o.slipFor.month === o.month)) {
    o.slip = null; o.slipConfirmed = false; o.touched = false;
    showToast('The payslip was taken off: it was attached for a different person or month', 'warning');
  }
  const row = o.id ? payPerson(o.id, o.year) : null, m = payMonthOf(row, o.month), cur = payCur(row);
  document.getElementById('payOneCur').textContent = row ? `in ${cur}` : '';
  let text = '', owed = 0;
  if (when && !picked) text = 'Choose the month, for example 2026-11 or November 2026.';
  else if (o.id && !_pay.data[o.year]) text = o.fetching ? 'Looking up that month…' : 'That year could not be loaded, so type the amount.';
  else if (row && m) {
    owed = o.topUp ? m.short : m.left;
    // (the rest can be paid here, or agreed away: what was paid is right and nothing more is owed)
    if (o.topUp) text = `${payMoney(m.logged, cur)} is logged for ${MONTHS[o.month]}; ${payMoney(m.short, cur)} is still owed.${m.short > 0.005 ? ` <button type="button" class="dm-link" onclick="closeModal('payOneModal');payNothingMore(${Number(o.id)}, ${o.year}, ${o.month})">Nothing more is owed for it</button>` : ''}`;
    else if (m.paid && !m.covered) text = `${payMoney(m.logged, cur)} is already logged for ${MONTHS[o.month]}. This adds a second payment.`;
    else if (m.status === 'none') text = `${MONTHS[o.month]} is marked as nothing owed. Logging a payment undoes that.`;
    // (a payslip's figure knows nothing of the tracker's deductions, so they are offered to
    // take off; a self-employed month's figure already has them, and any advance, taken off)
    else if (!payIsPayroll(row) && m.status === 'rolled') text = `Nothing is logged for ${MONTHS[o.month]}. Their pay is ${payMoney(m.due, cur)} a month; a payment logged here counts towards what they are owed.`;
    else if (payIsPayroll(row)) text = [paySourceNote(row, m), m.deduction > 0.005 ? `${payMoney(m.deduction, cur)} to take off for days off or deductions: <button type="button" class="dm-link" onclick="payOneTakeOff(${m.deduction})">take it off</button>` : ''].filter(Boolean).join('. ') + '.';
    else text = Math.abs(m.left - m.due) > 0.005 ? esc([`${payMoney(m.due, cur)} a month`, ...payMonthStory(row, m, cur)].join(' · ')) + '.' : 'Their monthly pay.';
  } else if (row) text = `${esc(row.name || '')} is not on the books for ${MONTHS[o.month]} ${o.year}. You can still log a payment.`;
  // What is owed goes in the box until the owner types a figure of their own; with nothing
  // owed the box is empty, never a figure left over from the person chosen before
  if (first || !o.touched) amount.value = owed > 0.005 ? owed.toFixed(2) : '';
  hint.innerHTML = text;
  amount.oninput = () => { o.touched = true; };
  // (a month holds one payslip, and a payslip is only filed with the month's first payment:
  // one attached to a second payment would replace the month's own and log nothing)
  const canAttach = row && payIsPayroll(row) && !o.topUp && !(m && m.paid && !m.covered) && !(when && !picked);
  if (!canAttach) o.slip = null;
  if (attach) attach.innerHTML = canAttach
    ? (o.slip ? `<span class="pay-attached">${esc(o.slip.file_name)} <button type="button" class="dm-link" onclick="_payOne.slip=null;payOneChanged()">remove</button></span>${m && m.payslip ? '<span class="pay-attach-note">Replaces the payslip already on file for this month.</span>' : ''}`
      : `<label class="btn btn-ghost btn-sm" ${PAY_PICK_KEYS}>Attach the payslip<input type="file" accept=".pdf,application/pdf" hidden onchange="payOneAttach(this.files[0]);this.value=''"></label><span class="pay-attach-note">The amount is read from it.</span>`)
    : '';
}
function payOneTakeOff(amount) {
  const el = document.getElementById('payOneAmount');
  el.value = Math.max(0, (parseFloat(el.value) || 0) - amount).toFixed(2);
  _payOne.touched = true;
}

// A payslip attached while paying one person: read it, and take the amount from it
async function payOneAttach(file) {
  const o = _payOne, read = await payReadFile(file);
  if (!o || !read) return;
  if (read.error) { showToast(read.error, 'error'); return; }
  const forWhom = { id: o.id, year: o.year, month: o.month };
  const res = await fetch('/api/payslips/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(read) }).catch(() => null);
  const info = res && res.ok ? await res.json().catch(() => null) : null;
  if (!info) { showToast('Could not read that payslip', 'error'); return; }
  const row = payPerson(o.id, o.year), who = row ? row.name : 'this person';
  if (info.several) { showToast('That file has more than one payslip in it. Upload one payslip per file.', 'error'); return; }
  if (info.year && (info.year !== o.year || info.month !== o.month)) { showToast(`That payslip is for ${MONTHS[info.month]} ${info.year}, not ${MONTHS[o.month]} ${o.year}`, 'error'); return; }
  // Somebody else's name is on it: refused. A name that is only a guess at this person, that
  // was filed under somebody else before, or that fits nobody: asked, because filing it puts
  // it in this person's portal (and a wrong answer given before can be put right here).
  const theirs = Number(info.employee_id) === Number(o.id);
  if (info.employee_id && !theirs && info.sure && info.named) { showToast(`That payslip is for ${info.name}, not ${who}`, 'error'); return; }
  let confirmed = false;
  if (!(theirs && info.sure)) {
    if (!await showConfirm(info.name ? `This payslip says “${info.name}”. Is it ${who}’s? It will be filed where they can open it.` : `The name on this payslip could not be read. Is it ${who}’s? It will be filed where they can open it.`)) return;
    confirmed = true;
  }
  // (the box may have been closed, or pointed at someone else, while it was being read)
  if (_payOne !== o || o.id !== forWhom.id || o.year !== forWhom.year || o.month !== forWhom.month) return;
  o.slip = read; o.slipFor = forWhom; o.slipConfirmed = confirmed;
  if (info.amount > 0) {
    document.getElementById('payOneAmount').value = Number(info.amount).toFixed(2); o.touched = true;
    if (info.adds_up === false) showToast('The figures on that payslip do not add up to the amount paid, so check the amount', 'warning');
    else if (info.printed === false) showToast('The amount paid is not printed on that payslip, so it was worked out from the other figures: check it', 'warning');
  } else showToast('The amount could not be read from that payslip, so type it in', 'warning');
  payOneChanged();
}

async function submitPayOne() {
  const o = _payOne;
  if (!o) return;
  const amount = Math.round((parseFloat(document.getElementById('payOneAmount').value) || 0) * 100) / 100, notes = document.getElementById('payOneNote').value.trim();
  const when = document.getElementById('payOneMonth');
  if (when) {
    const picked = payParseMonth(when.value);
    if (!picked) return showToast('Choose the month', 'error');
    o.year = picked.year; o.month = picked.month;
  }
  if (!o.id) return showToast('Choose who the payment is for', 'error');
  if (!(amount > 0)) return showToast('Enter the amount paid', 'error');
  if (o.slip && !(o.slipFor.id === o.id && o.slipFor.year === o.year && o.slipFor.month === o.month)) { payOneChanged(); return; }   // (taken off, and said so)
  const btn = document.getElementById('payOneGo');
  btn.disabled = true;
  let ok, said = o.editId ? 'Payment changed' : `Payment logged for ${MONTHS[o.month]} ${o.year}`, tone = 'success';
  if (o.editId) ok = await spSend('PUT', `/api/payments/${o.editId}`, { amount, payment_year: o.year, payment_month: o.month, notes });
  else if (o.slip) {
    const res = await fetch('/api/payslips/file', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...o.slip, employee_id: o.id, pay_year: o.year, pay_month: o.month, amount, pay: 'log', notes, even_if_later: true, confirmed_person: !!o.slipConfirmed }) }).catch(() => null);
    const out = res ? await res.json().catch(() => null) : null;
    ok = !!(res && res.ok && out);
    if (!ok) showToast((out && out.error) || 'Could not save', 'error');
    // (somebody may have logged this month in the meantime: say what really happened)
    else if (out.payment.action === 'already') said = `Payslip filed. ${MONTHS[o.month]} was already logged as paid.`;
    else if (out.payment.action !== 'logged') { said = `Payslip filed, but no payment was logged: ${payMoney(out.payment.total, payCur(payPerson(o.id, o.year)))} is already logged for ${MONTHS[o.month]}.`; tone = 'warning'; }
  } else {
    const row = payPerson(o.id, o.year), m = payMonthOf(row, o.month);
    // A month still to pay is paid once, and a top-up only on top of what this page saw
    // logged; anything else (a second payment) is deliberate
    ok = await spSend('POST', '/api/payments', { employee_id: o.id, payment_year: o.year, payment_month: o.month, amount, notes,
      only_if_unpaid: !!(m && !m.paid && !o.topUp && !(m.logged > 0)), ...(m && (o.topUp || (!m.paid && m.logged > 0)) ? { only_if_total: m.logged } : {}) });
  }
  btn.disabled = false;
  if (!ok) { if (o.topUp) loadSalaryPage(); return; }
  closeModal('payOneModal');
  showToast(said, tone);
  loadSalaryPage();
}

async function deleteSalaryPayment(id) {
  if (!await showConfirm('Delete this payment? The month goes back to not paid.')) return;
  if (await spSend('DELETE', `/api/payments/${id}`)) loadSalaryPage();
}

// ── Paying a whole group at once (people without payslips) ──
function openPayAll(groupKey) {
  const { year, month } = _pay;
  // (`groupKey` is one of the page's groups, or 'cur:PHP' for everyone paid in that currency)
  const wanted = x => (String(groupKey).startsWith('cur:') ? payCur(x.row) === groupKey.slice(4) : payGroupOf(x.row).key === groupKey);
  const items = payMonthList(year, month).filter(x => wanted(x) && x.m.status === 'due' && x.m.left > 0.005 && !(x.m.logged > 0))
    .sort((a, b) => String(a.row.name).localeCompare(String(b.row.name)));
  if (!items.length) return;
  const cur = payCur(items[0].row);
  _pay.bulk = { cur, items };
  payDialog('payAllModal', `
    <div class="modal-header"><h2>Mark all paid · ${esc(String(groupKey).startsWith('cur:') ? cur : payGroupOf(items[0].row).label + (payGroupOf(items[0].row).tag ? ' ' + payGroupOf(items[0].row).tag : ''))} · ${MONTHS[month]} ${year}</h2><button class="modal-close" onclick="closeModal('payAllModal')">✕</button></div>
    <p class="pay-lead">These are logged as paid. Change any amount that was different this month, and untick anyone you have not paid.</p>
    <div><div class="bp-list">${items.map((x, i) => `<label class="bp-row"><input type="checkbox" class="bp-check" data-i="${i}" checked onchange="payAllTotal()">
        <div class="bp-who"><b>${esc(x.row.name || '')}</b><small>${payIsPayroll(x.row) && x.m.deduction > 0.005 ? `<span class="bp-ded">${payMoney(x.m.deduction, cur)} to take off <button type="button" class="dm-link" onclick="event.preventDefault();payAllTakeOff(${i})">take it off</button></span>`
          : esc(payMoney(x.m.due, cur) + ' a month' + (payIsPayroll(x.row) ? '' : x.m.left + 0.005 < x.m.due ? `, ${payMoney(x.m.due - x.m.left, cur)} already covered or taken off` : x.m.left > x.m.due + 0.005 ? `, and ${payMoney(x.m.left - x.m.due, cur)} rolled over from before` : ''))}</small></div>
        <span class="bp-amt">${esc(currencySymbol(cur).trim())}<input type="number" min="0" step="0.01" inputmode="decimal" id="payAllAmt${i}" value="${x.m.left.toFixed(2)}" oninput="payAllTotal()"></span>
      </label>`).join('')}</div></div>
    <div class="form-group pay-note"><label>Note <span class="dm-opt">optional</span></label><input id="payAllNote" class="form-control" type="text" maxlength="200" placeholder="e.g. Paid via Wise"></div>
    <div><span id="payAllSum" class="pay-sum"></span><button class="btn btn-ghost" onclick="closeModal('payAllModal')">Cancel</button><button class="btn btn-primary" id="payAllGo" onclick="submitPayAll()">Mark as paid</button></div>`, 620);
  payAllTotal();
}
function payAllPicked() {
  return [...document.querySelectorAll('#payAllModal input.bp-check:checked')].map(cb => {
    const i = Number(cb.dataset.i);
    return { employee_id: _pay.bulk.items[i].row.employee_id, amount: Math.round((parseFloat(document.getElementById('payAllAmt' + i).value) || 0) * 100) / 100 };
  }).filter(p => p.amount > 0);
}
function payAllTakeOff(i) {
  const x = _pay.bulk.items[i];
  document.getElementById('payAllAmt' + i).value = Math.max(0, x.m.left - x.m.deduction).toFixed(2);
  payAllTotal();
}
function payAllTotal() {
  const picked = payAllPicked(), total = picked.reduce((a, p) => a + p.amount, 0), btn = document.getElementById('payAllGo');
  document.getElementById('payAllSum').innerHTML = picked.length ? `<b>${picked.length}</b> ${picked.length === 1 ? 'person' : 'people'} · <b>${payMoney(total, _pay.bulk.cur)}</b>` : 'Nobody ticked';
  btn.disabled = !picked.length;
  btn.textContent = picked.length ? `Mark ${picked.length} as paid` : 'Mark as paid';
}
async function submitPayAll() {
  const payments = payAllPicked();
  if (!payments.length) return;
  const btn = document.getElementById('payAllGo');
  btn.disabled = true;
  const res = await fetch('/api/payments/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payment_year: _pay.year, payment_month: _pay.month, payments, notes: document.getElementById('payAllNote').value.trim() }) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  btn.disabled = false;
  if (!res || !res.ok) { showToast(data.error || 'Could not log the payments', 'error'); return; }
  closeModal('payAllModal');
  showToast(`Logged ${data.created.length} payment${data.created.length === 1 ? '' : 's'} for ${MONTHS[_pay.month]} ${_pay.year}` + (data.skipped.length ? ` (${data.skipped.length} already paid, left alone)` : ''), 'success');
  loadSalaryPage();
}

// ── Payslips: read, check, file, and log the payments ──
function payReadFile(file) {
  return new Promise(resolve => {
    if (!file) return resolve(null);
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return resolve({ file_name: file.name, error: 'Not a PDF' });
    if (file.size > 3 * 1024 * 1024) return resolve({ file_name: file.name, error: 'Over 3 MB' });
    const reader = new FileReader();
    reader.onload = e => resolve({ file_name: file.name, file_data: String(e.target.result).split(',')[1] });
    reader.onerror = () => resolve({ file_name: file.name, error: 'Could not be opened' });
    reader.readAsDataURL(file);
  });
}

// Files chosen or dropped. `forMonth` ({ id, year, month }) pins them to one person and month.
async function payTakeFiles(files, forMonth) {
  const list = [...(files || [])];
  if (!list.length) return;
  // A new list starts empty, and with "Log these as paid" ticked whatever the last one was left at
  if (!document.getElementById('paySlipsModal')?.classList.contains('open')) { _pay.slips = []; _pay.slipsLog = true; }
  const fresh = list.map(f => ({ file: f, file_name: f.name, state: 'reading', log: true }));
  _pay.slips.push(...fresh);
  renderPaySlips(true);
  for (const item of fresh) {
    const gone = () => !_pay.slips.includes(item);   // taken out of the list, or the list closed, while it was being read
    const read = await payReadFile(item.file);
    delete item.file;
    if (gone()) continue;
    if (!read || read.error) { item.state = 'bad'; item.problem = (read && read.error) || 'Could not be opened'; renderPaySlips(); continue; }
    item.file_data = read.file_data;
    const res = await fetch('/api/payslips/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(read) }).catch(() => null);
    const info = res ? await res.json().catch(() => null) : null;
    if (gone()) continue;
    if (!res || !res.ok || !info) { item.state = 'bad'; item.problem = (info && info.error) || 'Could not be read'; renderPaySlips(); continue; }
    if (info.several) { item.state = 'bad'; item.problem = 'It has more than one payslip in it. Upload one payslip per file, so nobody is shown someone else’s'; renderPaySlips(); continue; }
    Object.assign(item, { state: 'ready', name: info.name || '', problems: info.problems || [], readable: !!info.ok, sure: !!info.sure, adds_up: info.adds_up, printed: info.printed !== false, named: !!info.named,
      id: info.employee_id || null, year: info.year || null, month: info.month || null, amount: info.amount > 0 ? info.amount : null, candidates: info.candidates || [],
      zero: !!info.ok && info.amount === 0 });
    if (forMonth) {
      // Added to one person's month: it is for them, unless the name on it plainly says
      // somebody else. (A match that rests only on who it was filed under before does not
      // count as plain: this is where a wrong answer given once gets put right.) When the
      // name on it fits them, that settles it; when it does not, they are asked.
      const mine = Number(item.id) === Number(forMonth.id);
      if (!(item.id && item.sure && item.named && !mine)) {
        item.sure = mine || item.candidates.map(Number).includes(Number(forMonth.id));
        item.id = forMonth.id;
      }
      if (!item.year) { item.year = forMonth.year; item.month = forMonth.month; }
      const other = payPerson(item.id, item.year) || payPerson(item.id);
      if (Number(item.id) !== Number(forMonth.id)) item.aside = `This one is ${other ? other.name + '’s' : 'someone else’s'}, so it is filed for them.`;
      else if (item.year !== forMonth.year || item.month !== forMonth.month) item.aside = `This one is for ${MONTHS[item.month]} ${item.year}, not ${MONTHS[forMonth.month]} ${forMonth.year}, so it is filed under ${MONTHS[item.month]}.`;
    }
    if (item.year && !_pay.data[item.year]) { try { await payFetchYear(item.year); } catch {} }
    renderPaySlips();
  }
}

// What will happen to one payslip, given what is already on record for that person and month.
// (One whose save failed is planned like any other, so pressing the button tries it again.)
function paySlipPlan(item) {
  if (['reading', 'bad', 'done'].includes(item.state)) return { kind: item.state };
  if (!item.id) return { kind: 'who' };
  // A guess at whose it is has to be confirmed: filed under the wrong person, they could open it
  if (!item.sure) return { kind: 'confirm', row: payPerson(item.id, item.year) || payPerson(item.id) || Object.values(_pay.data).flat().find(r => Number(r.employee_id) === Number(item.id)) || null };
  if (!item.year || !item.month) return { kind: 'when' };
  const row = payPerson(item.id, item.year), m = payMonthOf(row, item.month), cur = payCur(row);
  if (!(item.amount > 0)) return item.zero ? { kind: 'zero', row, cur, replaces: !!(m && m.payslip) } : { kind: 'amount', row, cur };
  // An amount the reader itself doubts waits for the owner to look at it
  if (item.readable && (item.adds_up === false || !item.printed) && !item.amountOk) return { kind: 'doubt', row, cur };
  const logged = row ? (row.payments || []).filter(p => Number(p.payment_month) === item.month) : [];
  const total = Math.round(logged.reduce((a, p) => a + (parseFloat(p.amount) || 0), 0) * 100) / 100;
  const twin = _pay.slips.find(s => s !== item && ['ready', 'failed'].includes(s.state) && Number(s.id) === Number(item.id) && s.year === item.year && s.month === item.month && _pay.slips.indexOf(s) < _pay.slips.indexOf(item));
  const plan = { kind: 'log', row, cur, total, logged, twin: !!twin, replaces: !!(m && m.payslip), expected: m && m.source !== 'payslip' && !m.paid && m.due > 0 ? m.due : null, source: m ? m.source : null,
    later: !!(m && m.status === 'later' && !logged.length), deduction: m ? m.deduction || 0 : 0 };
  if (logged.length) plan.kind = Math.abs(total - item.amount) <= 0.005 ? 'already' : 'differs';
  return plan;
}
// An amount typed in the list is the owner's word for the amount once they leave the box.
// (While they are in it the list is not redrawn under them: see renderPaySlips.)
function paySlipAmount(i, text) {
  const item = _pay.slips[i];
  if (!item) return;
  item.amount = Math.round((parseFloat(text) || 0) * 100) / 100 || null;
  item.typed = true; item.amountOk = item.amount > 0;
  _pay.slipsStale = false;
  renderPaySlips(false, true);
}
// Leaving an amount box: catch up on anything that changed while it was being typed in
function paySlipLeft() { if (_pay.slipsStale) { _pay.slipsStale = false; setTimeout(() => renderPaySlips(), 0); } }
function paySlipWho(i, value) {
  const item = _pay.slips[i];
  if (!item) return;
  item.id = Number(value) || null; item.sure = !!item.id; item.picked = !!item.id; item.aside = '';
  renderPaySlips();
}

// Draws the list. `open` brings the dialog up; otherwise a list that has been closed stays
// closed. While an amount is being typed the list is left alone (a file finishing reading
// must not wipe half a figure) and catches up when the box is left; `leaving` is that moment.
function renderPaySlips(open, leaving) {
  const dialog = document.getElementById('paySlipsModal'), isOpen = !!dialog?.classList.contains('open');
  if (!isOpen && !open) return;
  const typing = isOpen && document.activeElement && dialog.contains(document.activeElement) && document.activeElement.classList.contains('pay-slip-amt');
  if (typing && !leaving) { _pay.slipsStale = true; return; }
  const items = _pay.slips, people = Object.values(_pay.data).flat().filter(r => payIsPayroll(r))
    .filter((r, i, all) => all.findIndex(x => Number(x.employee_id) === Number(r.employee_id)) === i).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const reading = items.filter(i => i.state === 'reading').length;
  let toLog = 0, sum = 0, ready = 0, blocked = 0;
  const rows = items.map((item, i) => {
    const plan = paySlipPlan(item), cur = plan.cur || 'GBP';
    const who = `<select class="form-control pay-slip-who" data-search="person" aria-label="Whose payslip" data-i="${i}" onchange="paySlipWho(${i}, this.value)"><option value="">Whose is it?</option>${people.map(r => `<option value="${Number(r.employee_id)}"${Number(r.employee_id) === Number(item.id) ? ' selected' : ''}>${esc(r.name || '')}</option>`).join('')}</select>`;
    const when = `<input class="form-control pay-slip-when" data-i="${i}" type="month" placeholder="e.g. 2026-11" value="${item.year && item.month ? `${item.year}-${String(item.month).padStart(2, '0')}` : ''}" onchange="paySlipMonth(${i}, this.value)">`;
    const amt = `<input class="form-control pay-slip-amt" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Amount paid" value="${item.amount > 0 ? Number(item.amount).toFixed(2) : ''}" onchange="paySlipAmount(${i}, this.value)" onblur="paySlipLeft()">`;
    const remove = _pay.slipsBusy ? '' : `<button class="pay-x" onclick="_pay.slips.splice(${i},1);renderPaySlips()" aria-label="Remove this file" title="Remove">×</button>`;
    if (item.state === 'reading') return `<div class="pay-slip-item"><div class="pay-slip-main"><b>${esc(item.file_name)}</b><small>Reading…</small></div>${remove}</div>`;
    if (item.state === 'bad') { return `<div class="pay-slip-item is-bad"><div class="pay-slip-main"><b>${esc(item.file_name)}</b><small>${esc(item.problem)}. It will be left out.</small></div>${remove}</div>`; }
    if (item.state === 'done') return `<div class="pay-slip-item is-done"><div class="pay-slip-main"><b>${esc(item.doneName || item.file_name)}</b><small>${esc(item.doneText)}</small></div><span class="co-chip is-ok">Done</span></div>`;
    // What was read, and anything that needs the owner's eye
    const notes = [];
    let chip = '', fields = '';
    const person = plan.row ? esc(plan.row.name || '') : '';
    const title = person ? `${person} · ${MONTHS[item.month] || '?'} ${item.year || ''}` : esc(item.file_name);
    const doubt = item.adds_up === false ? 'The figures on it do not add up to the amount paid, so check the amount.'
      : !item.printed && item.amount > 0 && !item.typed ? 'The amount paid is not printed on it, so it was worked out from the other figures: check it.' : '';
    if (!item.readable) notes.push(item.problems[0] || 'This payslip could not be read.');
    else if (doubt && plan.kind !== 'doubt') notes.push(doubt);
    if (plan.kind === 'who') { chip = '<span class="co-chip is-late">Whose is it?</span>'; notes.push(item.name ? `It says “${item.name}”, which matches nobody on payroll.` : 'Choose whose payslip this is.'); fields = who + (item.year ? '' : when) + (item.amount > 0 ? '' : amt); blocked++; }
    else if (plan.kind === 'confirm') {
      chip = '<span class="co-chip is-late">Check who</span>';
      notes.push(item.name ? `It says “${item.name}”. Is this ${plan.row ? plan.row.name + '’s' : 'their'} payslip?` : `The name on it could not be read. Is this ${plan.row ? plan.row.name + '’s' : 'their'} payslip?`);
      fields = `<button class="btn btn-primary btn-sm" onclick="_pay.slips[${i}].sure=true;_pay.slips[${i}].picked=true;renderPaySlips()">Yes${plan.row ? ', ' + person : ''}</button>` + who;
      blocked++;
    }
    else if (plan.kind === 'when') { chip = '<span class="co-chip is-late">Which month?</span>'; fields = when + (item.amount > 0 ? '' : amt); blocked++; }
    else if (plan.kind === 'amount') { chip = '<span class="co-chip is-late">How much?</span>'; notes.push('Type the amount that was paid.'); fields = amt; blocked++; }
    else if (plan.kind === 'doubt') {
      // Read, but the reader is not sure of the amount: it waits for a yes, or the right figure
      chip = '<span class="co-chip is-late">Check amount</span>';
      notes.push(doubt || 'Check the amount.');
      fields = amt + `<button class="btn btn-primary btn-sm" onclick="_pay.slips[${i}].amountOk=true;renderPaySlips()">${payMoney(item.amount, cur)} is right</button>`;
      blocked++;
    }
    else {
      ready++;
      if (item.aside) notes.push(item.aside);
      // (whose it was taken to be is always on show, so a wrong match can be seen and changed)
      if (item.name && plan.row && item.name.replace(/\s+/g, ' ').trim().toLowerCase() !== String(plan.row.name || '').replace(/\s+/g, ' ').trim().toLowerCase()) notes.push(`The payslip says “${item.name}”.`);
      if (plan.twin) notes.push('Another file in this list is for the same person and month; the later one is kept.');
      if (plan.replaces) notes.push('Replaces the payslip already on file for that month.');
      if (item.typed || !item.readable) fields = amt;
      if (item.pickWhen) fields += when;
      if (plan.kind === 'zero') { chip = '<span class="co-chip">File only</span>'; notes.push('This payslip pays nothing, so it is filed and no payment is logged.'); }
      else if (plan.kind === 'already') { chip = '<span class="co-chip is-ok">Already paid</span>'; notes.push(`${payMoney(plan.total, cur)} is already logged, so only the payslip is filed.`); }
      else if (plan.kind === 'differs') {
        chip = '<span class="co-chip is-soon">Check</span>';
        // (paid less by no more than the month's deductions is the deduction having been taken)
        const diff = item.amount - plan.total, owed = Math.round(Math.max(0, diff - plan.deduction) * 100) / 100;
        notes.push(`${payMoney(plan.total, cur)} is already logged for this month; the payslip says ${payMoney(item.amount, cur)}.`);
        fields += `<div class="pay-slip-pick">
            <label><input type="radio" name="paySlipFix${i}" ${item.fix ? '' : 'checked'} onchange="_pay.slips[${i}].fix=false;renderPaySlips()"> Leave ${payMoney(plan.total, cur)} as logged${owed > 0.005 ? ` (${payMoney(owed, cur)} will show as still owed)` : diff > 0.005 ? ' (the difference is this month’s deduction, already taken off)' : ''}</label>
            <label><input type="radio" name="paySlipFix${i}" ${item.fix ? 'checked' : ''} onchange="_pay.slips[${i}].fix=true;renderPaySlips()"> ${payMoney(item.amount, cur)} is what was really paid: correct it</label>
          </div>`;
      } else if (plan.later && !item.evenIfLater) {
        // Set aside to pay later: a payslip arriving does not mean the money has gone
        chip = '<span class="co-chip is-soon">Pay later</span>';
        notes.push(`${MONTHS[item.month]} is set aside to pay later, so the payslip is filed and nothing is logged.`);
        fields += `<button class="dm-link" onclick="_pay.slips[${i}].evenIfLater=true;renderPaySlips()">It has been paid: log it</button>`;
      } else {
        chip = item.log && _pay.slipsLog !== false ? '<span class="co-chip is-ok">Will be logged</span>' : '<span class="co-chip">File only</span>';
        if (plan.expected !== null) notes.push(Math.abs(plan.expected - item.amount) <= 0.005 ? 'Matches what the tracker expected.' : `The tracker expected ${payMoney(plan.expected, cur)}; the payslip is what counts.`);
        if (_pay.slipsLog !== false) { toLog++; sum += item.amount; }
      }
    }
    if (item.state === 'failed') notes.unshift(`Not saved: ${item.problem}. Press the button below to try again.`);
    const change = plan.row && !['who', 'confirm'].includes(plan.kind) && !_pay.slipsBusy
      ? `<span class="pay-slip-change"><button class="dm-link" onclick="_pay.slips[${i}].id=null;renderPaySlips()">Not ${person}?</button>${item.month && !item.pickWhen ? `<button class="dm-link" onclick="_pay.slips[${i}].pickWhen=true;renderPaySlips()">Not ${MONTHS[item.month]}?</button>` : ''}</span>` : '';
    return `<div class="pay-slip-item${['log', 'already', 'zero'].includes(plan.kind) ? '' : ' is-check'}${item.state === 'failed' ? ' is-bad' : ''}">
        <div class="pay-slip-main"><b>${title}</b>${notes.length ? `<small>${notes.map(n => esc(n)).join(' ')}</small>` : ''}${fields ? `<div class="pay-slip-fields">${fields}</div>` : ''}
          ${change}</div>
        <strong class="pay-fig">${item.amount > 0 ? payMoney(item.amount, cur) : ''}</strong>${chip}${remove}
      </div>`;
  }).join('');
  // The ones that are ready can go ahead; any that still need an answer stay in the list
  const canGo = ready > 0 && !reading && !_pay.slipsBusy;
  const goText = _pay.slipsBusy ? 'Saving…' : reading ? 'Reading…' : toLog ? `File ${ready} and log ${toLog} payment${toLog === 1 ? '' : 's'}` : `File ${ready || ''} payslip${ready === 1 ? '' : 's'}`;
  const allDone = items.length && items.every(i => i.state === 'done' || i.state === 'bad');
  const html = `
    <div class="modal-header"><h2>Payslips</h2><button class="modal-close" onclick="closePaySlips()"${_pay.slipsBusy ? ' disabled title="Saving…"' : ''}>✕</button></div>
    <p class="pay-lead">${allDone ? 'All done.' : 'Check each one is the right person, month and amount. Each payslip is filed where they can see it in their own portal.'}</p>
    <div><div class="pay-slips">${rows || '<div class="ep-empty">No files yet.</div>'}</div></div>
    ${allDone ? '' : `<label class="pay-slips-log"><input type="checkbox" ${_pay.slipsLog !== false ? 'checked' : ''} onchange="_pay.slipsLog=this.checked;renderPaySlips()"> Log these as paid <span>Untick to file the payslips now and log the payments once the money has gone.</span></label>`}
    <div><span class="pay-sum">${allDone ? '' : [toLog ? `<b>${toLog}</b> payment${toLog === 1 ? '' : 's'} · <b>${payMoney(sum, 'GBP')}</b>` : '', blocked ? `${blocked} still need${blocked === 1 ? 's' : ''} an answer` : ''].filter(Boolean).join(' · ')}</span>
      ${allDone ? `<button class="btn btn-primary" onclick="closePaySlips()">Close</button>`
        : `<label class="btn btn-ghost" ${PAY_PICK_KEYS}>Add more<input type="file" accept=".pdf,application/pdf" multiple hidden onchange="payTakeFiles(this.files);this.value=''"></label><button class="btn btn-primary" ${canGo ? '' : 'disabled'} onclick="submitPaySlips()">${goText}</button>`}</div>`;
  if (!isOpen) { payDialog('paySlipsModal', html, 680); return; }
  // Redrawn in place: the list stays where it was scrolled to, and the keyboard stays on the
  // person or month box that was just changed
  const modal = dialog.querySelector('.modal'), box = modal.querySelector('.pay-slips'), top = box ? box.scrollTop : 0, at = document.activeElement;
  const held = at && modal.contains(at) && at.dataset && at.dataset.i !== undefined ? { i: at.dataset.i, cls: at.className } : null;
  modal.innerHTML = html;
  const again = modal.querySelector('.pay-slips');
  if (again) again.scrollTop = top;
  if (held) [...modal.querySelectorAll('[data-i]')].find(e => e.dataset.i === held.i && e.className === held.cls)?.focus();
}
function paySlipMonth(i, value) {
  const item = _pay.slips[i], picked = payParseMonth(value);
  if (!item) return;
  item.year = picked ? picked.year : null; item.month = picked ? picked.month : null; item.aside = '';
  if (item.year && !_pay.data[item.year]) payFetchYear(item.year).then(() => renderPaySlips(), () => renderPaySlips());
  renderPaySlips();
}
// Closing the list. While it is saving it stays up, so every result can be seen; with
// payslips still waiting to be filed it asks first, since closing throws the answers away.
async function closePaySlips() {
  if (_pay.slipsBusy) return;
  const waiting = _pay.slips.filter(x => !['done', 'bad'].includes(x.state)).length;
  if (waiting && !await showConfirm(`Close without filing ${waiting === 1 ? 'this payslip' : `these ${waiting} payslips`}?`)) return;
  closeModal('paySlipsModal');
  _pay.slips = []; _pay.slipsBusy = false; _pay.afterSlips = null; _pay.slipsLog = true;
}

async function submitPaySlips() {
  if (_pay.slipsBusy) return;
  _pay.slipsBusy = true;
  renderPaySlips();
  let filed = 0, logged = 0, total = 0;
  for (const item of [..._pay.slips]) {
    if (item.state !== 'ready' && item.state !== 'failed') continue;
    const plan = paySlipPlan(item);
    if (!['log', 'already', 'differs', 'zero'].includes(plan.kind)) continue;
    const pay = _pay.slipsLog === false || plan.kind === 'zero' || (plan.later && !item.evenIfLater) ? 'none' : plan.kind === 'differs' && item.fix ? 'fix' : 'log';
    const body = { file_name: item.file_name, file_data: item.file_data, employee_id: item.id, pay_year: item.year, pay_month: item.month, pay };
    // (an amount typed here is the owner putting the payslip's own figure right)
    if (item.typed || !item.readable) { body.amount = item.amount; body.amount_is_payslip = true; }
    if (item.evenIfLater) body.even_if_later = true;
    if (item.picked) body.confirmed_person = true;
    const res = await fetch('/api/payslips/file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const out = res ? await res.json().catch(() => null) : null;
    if (!res || !res.ok || !out) {
      item.state = 'failed'; item.problem = (out && out.error) || 'no connection';
      // (the server will not file it under this person with another's name on it: ask again)
      if (out && out.check === 'name') { item.sure = false; item.picked = false; }
      renderPaySlips(); continue;
    }
    filed++;
    const cur = plan.cur || 'GBP', act = out.payment.action;
    if (act === 'logged') { logged++; total += out.payment.amount; }
    item.state = 'done';
    item.doneName = `${out.name} · ${MONTHS[item.month]} ${item.year}`;
    item.doneText = act === 'logged' ? `Payslip filed and ${payMoney(out.payment.amount, cur)} logged as paid.`
      : act === 'corrected' ? `Payslip filed and the payment corrected to ${payMoney(out.payment.amount, cur)}.`
      : act === 'differs' ? `Payslip filed. ${payMoney(out.payment.total, cur)} stays logged${out.payment.amount - out.payment.total > plan.deduction + 0.005 ? '; the difference shows under Needs attention' : ''}.`
      : act === 'already' ? 'Payslip filed. The payment was already logged.'
      : act === 'later' || (plan.later && !item.evenIfLater) ? 'Payslip filed. The month is still set aside to pay later.' : 'Payslip filed. No payment logged.';
    delete item.file_data;
    renderPaySlips();
  }
  _pay.slipsBusy = false;
  renderPaySlips();
  if (filed) showToast(`${filed} payslip${filed === 1 ? '' : 's'} filed` + (logged ? `, ${logged} payment${logged === 1 ? '' : 's'} logged (${payMoney(total, 'GBP')})` : ''), 'success');
  if (_pay.afterSlips) _pay.afterSlips();   // (opened from somewhere else, which has its own figures to refresh)
  await loadSalaryPage();
  renderPaySlips();
}

// Payslips dropped anywhere on the Salary page
document.addEventListener('dragover', e => {
  if (!document.getElementById('page-salary')?.classList.contains('active') || !e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  document.getElementById('payDrop')?.classList.add('is-over');
});
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.getElementById('payDrop')?.classList.remove('is-over'); });
document.addEventListener('drop', e => {
  if (!document.getElementById('page-salary')?.classList.contains('active') || !e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault();
  document.getElementById('payDrop')?.classList.remove('is-over');
  if (document.querySelector('.modal-overlay.open:not(#paySlipsModal)')) return;
  payTakeFiles(e.dataTransfer.files);
});

// ── One person's year ──
function openPayPerson(id, year, keepOpen) {
  _pay.person = { id: Number(id), year: year || _pay.year };
  if (!keepOpen) _pay.open = {};
  payDialog('payPersonModal', '<div class="ep-loading" style="padding:24px">Loading…</div>', 780);
  if (_pay.data[_pay.person.year]) renderPayPerson();
  else payFetchYear(_pay.person.year).then(renderPayPerson, () => { document.querySelector('#payPersonModal .modal').innerHTML = `<div class="modal-header"><h2>${_pay.person.year}</h2><button class="modal-close" onclick="closeModal('payPersonModal')">✕</button></div><div class="ep-empty" style="padding:24px">Could not load that year. <button class="co-link" onclick="openPayPerson(${_pay.person.id}, ${_pay.person.year})">Try again</button></div>`; });
}
function payPersonYear(by) { _pay.person.year += by; openPayPerson(_pay.person.id, _pay.person.year); }
function payToggle(key) {
  _pay.open[key] = !_pay.open[key];
  renderPayPerson();
  if (key === 'notes' && _pay.open.notes) loadNotesList(_pay.person.id);
  if (key === 'log' && _pay.open.log) payLoadLog();
  // (the dialog was redrawn: put the keyboard back on the row or heading that was pressed)
  document.querySelector(`#payPersonModal [data-key="${key}"]`)?.focus();
}
// A month row opened from the keyboard: Enter or Space, and only when the key was pressed
// on the row itself, not on a button inside it
function payRowKey(event, key) {
  if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  payToggle(key);
}

function renderPayPerson() {
  const box = document.querySelector('#payPersonModal .modal');
  if (!box || !_pay.person) return;
  const { id, year } = _pay.person, row = payPerson(id, year);
  if (!row) { box.innerHTML = `<div class="modal-header"><h2>${year}</h2><button class="modal-close" onclick="closeModal('payPersonModal')">✕</button></div><div class="ep-empty">Nothing recorded for ${year}.</div><div class="pay-foot"><button class="btn btn-ghost" onclick="payPersonYear(${payNow().year - year})">Back to ${payNow().year}</button></div>`; return; }
  const cur = payCur(row), payroll = payIsPayroll(row), now = payNow();
  const annual = parseFloat(row.annual_salary) || 0, rem = parseFloat(row.net_remaining) || 0;
  const monthly = payroll ? parseFloat(row.monthly_pay) || 0 : annual / 12;
  const monthlyNote = !payroll ? 'before tax, they invoice' : row.pay_exact ? 'worked out from their payslips' : row.monthly_pay_from === 'payslip' ? 'going by what they have been paid' : 'an estimate until a payslip is uploaded';
  const ded = (parseFloat(row.excess_deduction) || 0) + (parseFloat(row.total_office_deductions) || 0);
  const pays = row.payments || [];
  // Where the year stands today (to this month in the year we are in), in a bar and a sentence
  const asOf = payAsOf(year), prog = payProgress(row, asOf);
  const onBooks = (row.months || []).length > 0, toCome = payMonthNames(prog.towards, 'the months to come');
  // (payroll: a deduction not yet taken off comes off when the month is paid)
  const pending = payroll ? Math.max(0, Math.round((prog.rem - rem) * 100) / 100) : 0;
  const progSays = [prog.over > 0.005 ? (prog.overpaid ? `Everything for ${year} is paid, and ${payMoney(prog.over, cur)} more: they are overpaid by that much.`
        : `Nothing more is owed for ${year}: what was paid and deducted comes to ${payMoney(prog.over, cur)} more than the year’s pay.`)
      : prog.rem <= 0.005 ? `Everything for ${year} is paid.`
      : [prog.owed > 0.005 ? `${payMoney(prog.owed, cur)} is owed now${prog.late > 0.005 ? `, ${payMoney(prog.late, cur)} of it from ${payMonthNames(prog.lateIn, 'earlier months')}` : ''}.`
          : prog.ahead > 0.005 ? `Nothing is owed now, and ${payMoney(prog.ahead, cur)} of ${toCome} is already covered.` : asOf ? 'Nothing is owed now.' : '',
        prog.rem - prog.owed > 0.005 ? `${payMoney(prog.rem - prog.owed, cur)} ${prog.owed > 0.005 || prog.ahead > 0.005 ? 'more ' : ''}is needed for the rest of ${year}.` : ''].filter(Boolean).join(' '),
    pending > 0.005 ? `${payMoney(pending, cur)} of deductions is still to take off.` : ''].filter(Boolean).join(' ');
  // Each year is counted on its own: say so when last year ended with more paid than it came to
  const lastYear = payOverLastYear(row, year);
  let anyOther = false;   // (a month met some other way than by a payment in it: the small bars then need their key)
  // The last tile: what is left, or by how much they are over
  const overTile = prog.over > 0.005;
  const leftTile = !onBooks ? [`Left in ${year}`, payMoney(0, cur), 'is-none', 'not on the books this year']
    : overTile ? [`${prog.overpaid ? 'Overpaid' : 'Ahead'} for ${year} by`, payMoney(prog.over, cur), prog.overpaid ? 'is-over' : 'is-ahead', ded > 0.005 ? `after ${payMoney(ded, cur)} of deductions` : 'more than the year comes to']
      : payroll ? [`Left in ${year}`, payMoney(prog.rem, cur), prog.rem > 0.005 ? '' : 'is-none',
        pending > 0.005 ? `${payMoney(pending, cur)} of deductions still to take off` : prog.rem > 0.005 ? 'still to pay' : 'nothing left']
        : [`Left in ${year}`, payMoney(Math.max(0, rem), cur), rem > 0.005 ? '' : 'is-none', ded > 0.005 ? `after ${payMoney(ded, cur)} of deductions` : rem > 0.005 ? 'still to pay' : 'nothing left'];
  const letGo = Math.abs(parseFloat(row.pay_rounding) || 0);
  const months = (row.months || []).map(m => {
    const mine = pays.filter(p => Number(p.payment_month) === m.month), late = payroll && !m.paid && m.status !== 'none' && (year < now.year || (year === now.year && m.month < now.month));
    // (someone self-employed is often paid a month in parts: this month's part payment is not late)
    const part = m.short > 0.005, partLate = part && (payroll || year < now.year || (year === now.year && m.month < now.month));
    let chip = m.status === 'none' ? '<span class="co-chip">Nothing owed</span>'
      : part ? `<span class="co-chip ${partLate ? 'is-late' : 'is-soon'}">${payMoney(m.short, cur)} ${payroll ? 'short' : 'to pay'}</span>`
      : m.covered ? '<span class="co-chip is-ok">Covered</span>' : m.paid ? '<span class="co-chip is-ok">Paid</span>'
      : m.status === 'later' ? '<span class="co-chip is-soon">Pay later</span>' : late ? '<span class="co-chip is-late">Not paid</span>' : '<span class="co-chip is-soon">To pay</span>';
    let fig = m.status === 'none' ? '—' : payMoney(m.covered ? 0 : m.paid ? m.logged : m.left, cur);
    // Self-employed: what was paid each month, and on the month in hand what is owed now
    const owingSelf = !payroll && m.status !== 'none' && m.left > 0.005;
    if (!payroll) {
      fig = m.status === 'none' ? '—' : owingSelf ? payMoney(m.left, cur) : m.logged > 0.005 ? payMoney(m.logged, cur) : '—';
      chip = m.status === 'none' ? '<span class="co-chip">Nothing owed</span>' : owingSelf ? (m.status === 'later' ? '<span class="co-chip is-soon">Pay later</span>' : '<span class="co-chip is-soon">To pay</span>')
        : m.logged > 0.005 ? '<span class="co-chip is-ok">Paid</span>' : m.status === 'rolled' ? '<span class="co-chip">Nothing paid</span>' : '<span class="co-chip is-ok">Already paid</span>';
    }
    // Self-employed: how the month's pay was met, and where the account stood at the end of it
    const story = payroll ? [] : [m.arrears > 0.005 && owingSelf ? `includes ${payMoney(m.arrears, cur)} from earlier months` : '', owingSelf && m.logged > 0.005 ? `${payMoney(m.logged, cur)} paid so far this month` : ''].filter(Boolean);
    const come = year < now.year || (year === now.year && m.month <= now.month);
    const account = story.length ? `<div class="pay-how">${esc(story.join(' · '))}</div>` : '';
    // The month's pay as a small bar: paid in the month, met another way, still to pay
    const met = payroll && m.due > 0.005 && m.status !== 'none' ? { own: Math.min((payroll ? m.logged : m.applied ?? m.logged) || 0, m.due), other: payroll ? (m.taken || 0) : (m.taken || 0) + (m.advance || 0) + (m.made_up || 0), left: m.left > 0.005 ? m.left : 0 } : null;
    const w = v => Math.max(0, Math.min(100, v / m.due * 100)).toFixed(1);
    if (met && met.other > 0.005) anyOther = true;
    const mini = met ? `<span class="pay-mini" aria-hidden="true">${met.own > 0.005 ? `<i class="is-paid" style="width:${w(met.own)}%"></i>` : ''}${met.other > 0.005 ? `<i class="is-ahead" style="width:${w(met.other)}%"></i>` : ''}${met.left > 0.005 && come ? `<i class="is-owed${late || partLate ? ' is-late' : ''}" style="width:${w(met.left)}%"></i>` : ''}</span>` : '<span class="pay-mini is-off" aria-hidden="true"></span>';
    const act = m.status === 'none' ? (m.skip_id ? `<button class="btn btn-ghost btn-sm" onclick="event.stopPropagation();payUnskip(${m.skip_id})">Undo</button>` : '')
      : !payroll ? (owingSelf ? `<button class="btn btn-primary btn-sm" onclick="event.stopPropagation();openPayModal({ id: ${id}, year: ${year}, month: ${m.month} })">Mark paid</button>`
        // (nothing was logged in the month: it can still take a payment)
        : m.logged > 0.005 ? '' : `<button class="btn btn-ghost btn-sm" onclick="event.stopPropagation();openPayModal({ id: ${id}, year: ${year}, month: ${m.month}, log: true })">Log payment</button>`)
      : part ? `<button class="btn btn-primary btn-sm" onclick="event.stopPropagation();openPayModal({ id: ${id}, year: ${year}, month: ${m.month}, topUp: true })">Pay the rest</button>`
      : !m.paid ? `<button class="btn btn-primary btn-sm" onclick="event.stopPropagation();openPayModal({ id: ${id}, year: ${year}, month: ${m.month} })">Mark paid</button>` : '';
    const f = m.figures;
    // Why an unpaid month is the figure it is: always on show. The rest folds away.
    const how = payroll && f && !m.paid && m.status !== 'none' ? `<div class="pay-how">${payMoney(f.gross, cur)} pay, less tax ${payMoney(f.tax, cur)}, National Insurance ${payMoney(f.ni, cur)}${f.student_loan ? `, student loan ${payMoney(f.student_loan, cur)}` : ''}${f.postgrad_loan ? `, postgraduate loan ${payMoney(f.postgrad_loan, cur)}` : ''}${f.pension ? `, pension ${payMoney(f.pension, cur)}` : ''}</div>` : '';
    const note = m.skip_note && (m.status === 'none' || m.status === 'later') ? `<div class="pay-how">${esc(m.skip_note)}</div>` : '';
    const lines = mine.map(p => `<div class="pay-line"><span>${payMoney(p.amount, cur)}${p.notes ? ` · ${esc(p.notes)}` : ''}<small>entered ${p.created_at ? new Date(p.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}</small></span>
        <span><button class="dm-link" onclick="openPayModal({ id: ${id}, year: ${year}, month: ${m.month}, editId: ${Number(p.id)} })">Change</button><button class="dm-link pay-del" onclick="deleteSalaryPayment(${Number(p.id)})">Delete</button></span></div>`).join('');
    const slip = m.payslip ? `<div class="pay-line"><span><a class="pay-slip" href="/api/payslips/${m.payslip.id}/file" target="_blank" rel="noopener">Open the payslip</a>${m.payslip.amount != null ? ` · it says ${payMoney(m.payslip.amount, cur)}` : m.payslip.read ? '' : ' · it could not be read'}</span>
        <span><button class="dm-link pay-del" onclick="payDeleteSlip(${m.payslip.id})">Remove</button></span></div>`
      : payroll && m.status !== 'none' ? `<div class="pay-line"><span class="pay-dim">No payslip on file</span><span><label class="dm-link">Add it<input type="file" accept=".pdf,application/pdf" hidden onchange="payTakeFiles(this.files, { id: ${id}, year: ${year}, month: ${m.month} });this.value=''"></label></span></div>` : '';
    const more = m.paid && !m.covered && !part ? `<div class="pay-line"><span></span><span><button class="dm-link" onclick="openPayModal({ id: ${id}, year: ${year}, month: ${m.month} })">Add another payment</button></span></div>` : '';
    const detail = lines + slip + more, open = !!_pay.open['m' + m.month];
    return `<div class="pay-month is-${m.status}${late ? ' is-late' : ''}${open ? ' open' : ''}">
        <div class="pay-month-top${detail ? ' can-open' : ''}"${detail ? ` data-key="m${m.month}" onclick="payToggle('m${m.month}')" role="button" tabindex="0" aria-expanded="${open}" onkeydown="payRowKey(event, 'm${m.month}')"` : ''}>
          <b>${MONTHS[m.month]}${m.payslip ? '<i class="pay-has-slip">payslip</i>' : ''}</b>${mini}<strong class="pay-fig">${fig}</strong>${chip}<span class="pay-btns">${act}</span><span class="pay-chev">${detail ? '›' : ''}</span>
        </div>
        ${note}${how}${account}${open ? `<div class="pay-month-more">${detail}</div>` : ''}
      </div>`;
  }).join('');
  // Payments logged against a month they were not on the books for
  const stray = pays.filter(p => !(row.months || []).some(m => m.month === Number(p.payment_month)));
  const strayHtml = stray.map(p => `<div class="pay-month"><div class="pay-month-top"><b>${MONTHS[p.payment_month] || p.payment_month}</b><span class="pay-mini is-off" aria-hidden="true"></span><strong class="pay-fig">${payMoney(p.amount, cur)}</strong><span class="co-chip">Outside their dates</span><span class="pay-btns"></span></div>
      <div class="pay-line"><span>${esc(p.notes || '')}</span><span><button class="dm-link" onclick="openPayModal({ id: ${id}, year: ${year}, month: ${Number(p.payment_month)}, editId: ${Number(p.id)} })">Change</button><button class="dm-link pay-del" onclick="deleteSalaryPayment(${Number(p.id)})">Delete</button></span></div></div>`).join('');

  const bonuses = (row.bonuses || []).filter(b => String(b.bonus_date || '').startsWith(year + '-'));
  const offices = (row.office_deductions || []).filter(o => String(o.deduction_date || '').startsWith(year + '-'));
  const history = row.salary_history || [];
  const sec = (key, title, count, inner) => `<div class="pay-sec${_pay.open[key] ? ' open' : ''}">
      <button class="pay-sec-head" data-key="${key}" onclick="payToggle('${key}')"><span>${title}${count !== null ? ` <i>${count}</i>` : ''}</span><span class="pay-chev">›</span></button>
      ${_pay.open[key] ? `<div class="pay-sec-body">${inner}</div>` : ''}
    </div>`;
  const excess = parseFloat(row.excess_deduction) || 0;
  const sections = [
    sec('ded', 'Deductions', offices.length + (excess > 0 ? 1 : 0), `
      ${excess > 0 ? `<div class="pay-line"><span>Days off over the allowance (${parseFloat(row.excess_days) || 0} day${row.excess_days == 1 ? '' : 's'})</span><span>${payMoney(-excess, cur)}</span></div>` : ''}
      ${offices.map(o => `<div class="pay-line"><span>${esc(o.description || 'Deduction')}<small>${esc(o.deduction_date || '')}${o.notes ? ' · ' + esc(o.notes) : ''}</small></span><span>${payMoney(-(parseFloat(o.amount) || 0), cur)} <button class="dm-link pay-del" onclick="deleteOfficeDeduction(${Number(o.id)})">Delete</button></span></div>`).join('')}
      ${!offices.length && !(excess > 0) ? '<div class="pay-dim">Nothing taken off this year.</div>' : ''}
      <button class="btn btn-ghost btn-sm" onclick="openOfficeDeductModal(${id})">Add a deduction</button>`),
    sec('bonus', 'Bonuses', bonuses.length, `
      ${bonuses.map(b => `<div class="pay-line"><span>${esc(b.reason || 'Bonus')}<small>${esc(b.bonus_date || '')}${b.notes ? ' · ' + esc(b.notes) : ''}</small></span><span>${payMoney(parseFloat(b.amount) || 0, cur)} <button class="dm-link pay-del" onclick="deleteBonus(${Number(b.id)})">Delete</button></span></div>`).join('') || '<div class="pay-dim">No bonuses this year.</div>'}
      <button class="btn btn-ghost btn-sm" onclick="openBonusModal(${id})">Add a bonus</button>`),
    history.length ? sec('hist', 'Salary changes', history.length, `
      ${history.map(h => `<div class="pay-line"><span>${payMoney(parseFloat(h.annual_salary) || 0, h.currency || cur)} a year<small>from ${esc(fmtDateShort(h.effective_from || ''))}${h.reason ? ' · ' + esc(h.reason) : ''}</small></span><span><button class="dm-link pay-del" onclick="deleteSalaryHistory(${Number(h.id)})">Delete</button></span></div>`).join('')}
      <div class="pay-dim">Each line is a salary and the day it started. If an earlier figure was simply wrong (not a real rise or cut): <button class="dm-link" onclick="correctSalaryHistory(${id}, ${esc(JSON.stringify(row.name || ''))}, ${esc(JSON.stringify(payMoney(annual, cur)))})">use ${payMoney(annual, cur)} for the whole time</button>.</div>`) : '',
    sec('notes', 'Notes', null, `<div id="notes-list-${id}" class="sc-notes-list"><div class="sc-empty">Loading…</div></div><button class="btn btn-ghost btn-sm" onclick="openNoteModal(${id})">Add a note</button>`),
    sec('log', 'Changes to payments', null, `<div id="payLogBox"><div class="pay-dim">Loading…</div></div>`),
  ].join('');

  const differs = row.pay_differs;
  box.innerHTML = `
    <div class="modal-header"><h2>${esc(row.name || '')}</h2><button class="modal-close" onclick="closeModal('payPersonModal')">✕</button></div>
    <div class="pay-person-sub">
      <span>${payroll ? 'Payroll' : 'Self-employed'}${annual > 0 ? ` · ${payMoney(annual, cur)} a year` : ' · no salary set'}${row.is_terminated ? ` · left ${esc(fmtDateShort(row.termination_date || ''))}` : ''}</span>
      <span class="pay-year-switch"><button class="pay-arrow" onclick="payPersonYear(-1)" aria-label="Previous year">‹</button><b>${year}</b><button class="pay-arrow" onclick="payPersonYear(1)" aria-label="Next year">›</button></span>
    </div>
    <div class="pay-tiles">
      <div class="pay-tile"><small>${payroll ? 'Monthly pay' : 'A month'}</small><strong>${payMoney(monthly, cur)}</strong><span>${monthlyNote}</span></div>
      <div class="pay-tile"><small>Paid in ${year}</small><strong>${payMoney(parseFloat(row.total_paid) || 0, cur)}</strong><span>${pays.length} payment${pays.length === 1 ? '' : 's'}</span></div>
      <div class="pay-tile"><small>${leftTile[0]}</small><strong class="${leftTile[2]}">${leftTile[1]}</strong><span>${leftTile[3]}${letGo >= 0.5 ? ` · ${payMoney(letGo, cur)} of small differences let go` : ''}</span></div>
    </div>
    ${onBooks ? `<div><div class="pay-yearbar">${payBarHtml(prog, cur, year)}
      <p>${esc(progSays)}</p></div></div>` : ''}
    ${lastYear ? `<p class="pay-warn">${esc(lastYear)}. If it should come off this year’s pay, add it as a deduction below.</p>` : ''}
    ${differs ? `<p class="pay-warn">The ${MONTHS[differs.month]} payslip pays ${payMoney(differs.payslip, cur)} a month before tax, but the salary on record gives ${payMoney(differs.tracker, cur)}. The payslip figure is used. If their pay has changed, update the salary on their profile.</p>` : ''}
    <div><div class="pay-months">${months || '<div class="ep-empty">Not on the books this year.</div>'}${strayHtml}</div>
      ${anyOther ? '<p class="pay-key pay-months-key"><span><i class="pay-key-bar is-paid"></i>Paid that month</span><span><i class="pay-key-bar is-ahead"></i>Covered another way: by other months’ pay or a deduction</span><span><i class="pay-key-bar is-owed"></i>Still to pay</span></p>' : ''}</div>
    <div><div class="pay-secs">${sections}</div></div>
    <div class="pay-foot"><button class="btn btn-ghost" onclick="closeModal('payPersonModal');openEmployeeProfile(${id})">Open their profile</button><button class="btn btn-ghost" onclick="openPayModal({ id: ${id}, year: ${year} })">Log a payment</button></div>`;
  if (_pay.open.notes) loadNotesList(id);
  if (_pay.open.log) payLoadLog();
}

async function payDeleteSlip(slipId) {
  if (!await showConfirm('Remove this payslip? They will no longer see it in their portal. The payment stays logged.')) return;
  if (await spSend('DELETE', `/api/payslips/${slipId}`)) loadSalaryPage();
}

// What has happened to this person's payments: added, changed, removed
async function payLoadLog() {
  const box = document.getElementById('payLogBox');
  if (!box || !_pay.person) return;
  const res = await fetch(`/api/payment-log/${_pay.person.id}`).catch(() => null);
  const rows = res && res.ok ? await res.json().catch(() => null) : null;
  const here = document.getElementById('payLogBox');
  if (!here) return;
  if (!rows) { here.innerHTML = '<div class="pay-dim">Could not load.</div>'; return; }
  const row = payPerson(_pay.person.id, _pay.person.year), cur = payCur(row);
  const when = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  here.innerHTML = rows.length ? rows.map(r => {
    const month = `${MONTHS[r.pay_month] || ''} ${r.pay_year || ''}`.trim();
    const what = r.action === 'added' ? `Logged ${payMoney(r.amount, cur)} for ${month}`
      : r.action === 'removed' ? `Deleted the ${payMoney(r.amount, cur)} payment for ${month}`
      : `Changed ${MONTHS[r.was_month] || ''} ${r.was_year || ''} ${payMoney(r.was_amount, cur)} to ${month} ${payMoney(r.amount, cur)}`;
    return `<div class="pay-line"><span>${esc(what)}<small>${when(r.at)}${r.by_name ? ' · ' + esc(r.by_name) : ''}</small></span></div>`;
  }).join('') : '<div class="pay-dim">Nothing yet. Payments added, changed or deleted from now on are listed here.</div>';
}

// ─── HR NOTES ─────────────────────────────────────────────────────────────────
async function loadNotesList(empId) {
  const container = document.getElementById(`notes-list-${empId}`);
  if (!container) return;
  const res = await fetch(`/api/employee-notes/${empId}`);
  if (!res.ok) { container.innerHTML = '<div class="sc-empty">Failed to load notes.</div>'; return; }
  const notes = await res.json();
  if (!notes.length) { container.innerHTML = '<div class="sc-empty">No notes yet.</div>'; return; }
  const NOTE_COLORS = { general: 'badge-grey', performance: 'badge-blue', hr: 'badge-purple', warning: 'badge-red' };
  container.innerHTML = notes.map(n => `
    <div class="sc-note-item">
      <div class="sc-note-meta">
        <span class="badge ${NOTE_COLORS[n.note_type] || 'badge-grey'}" style="font-size:0.62rem">${n.note_type}</span>
        <span class="sc-note-date">${new Date(n.created_at).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'})}</span>
        ${n.created_by_name ? `<span class="sc-note-author">by ${esc(n.created_by_name)}</span>` : ''}
        <button class="btn btn-danger btn-sm" style="margin-left:auto;padding:2px 8px" onclick="deleteNote(${n.id},${empId})">×</button>
      </div>
      <div class="sc-note-text">${esc(n.note)}</div>
    </div>`).join('');
}

function openNoteModal(empId) {
  document.getElementById('noteEmpId').value = empId;
  document.getElementById('noteType').value = 'general';
  document.getElementById('noteText').value = '';
  openModal('noteModal');
}

async function saveNote() {
  const employee_id = document.getElementById('noteEmpId').value;
  const note_type   = document.getElementById('noteType').value;
  const note        = document.getElementById('noteText').value.trim();
  if (!note) return showToast('Note text is required', 'error');
  const res = await fetch('/api/employee-notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employee_id, note, note_type })
  });
  if (!res.ok) { const e = await res.json(); return showToast(e.error, 'error'); }
  closeModal('noteModal');
  showToast('Note saved', 'success');
  await loadNotesList(employee_id);
}

async function deleteNote(id, empId) {
  if (!await showConfirm('Delete this note?')) return;
  await fetch(`/api/employee-notes/${id}`, { method: 'DELETE' });
  await loadNotesList(empId);
}

function openOfficeDeductModal(empId) {
  document.getElementById('odEmpId').value = empId;
  document.getElementById('odDescription').value = '';
  document.getElementById('odAmount').value = '';
  document.getElementById('odDate').value = today();
  document.getElementById('odNotes').value = '';
  openModal('officeDeductModal');
}

async function saveOfficeDeduction() {
  const employee_id   = document.getElementById('odEmpId').value;
  const description   = document.getElementById('odDescription').value.trim();
  const amount        = document.getElementById('odAmount').value;
  const deduction_date = document.getElementById('odDate').value;
  const notes         = document.getElementById('odNotes').value;
  if (!description) return showToast('Description is required', 'error');
  if (!amount || parseFloat(amount) <= 0) return showToast('Enter a valid amount', 'error');
  const res = await fetch('/api/office-deductions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employee_id, description, amount, deduction_date, notes })
  });
  if (!res.ok) { const e = await res.json(); return showToast(e.error, 'error'); }
  closeModal('officeDeductModal');
  loadSalaryPage();
}

async function deleteOfficeDeduction(id) {
  if (!await showConfirm('Remove this deduction?')) return;
  await fetch(`/api/office-deductions/${id}`, { method: 'DELETE' });
  loadSalaryPage();
}

function openBonusModal(empId) {
  document.getElementById('bonusEmpId').value = empId;
  document.getElementById('bonusAmount').value = '';
  document.getElementById('bonusDate').value = today();
  document.getElementById('bonusReason').value = '';
  document.getElementById('bonusNotes').value = '';
  openModal('bonusModal');
}

async function saveBonusRecord() {
  const employee_id = document.getElementById('bonusEmpId').value;
  const amount      = document.getElementById('bonusAmount').value;
  const bonus_date  = document.getElementById('bonusDate').value;
  const reason      = document.getElementById('bonusReason').value.trim();
  const notes       = document.getElementById('bonusNotes').value.trim();
  if (!amount || parseFloat(amount) <= 0) return showToast('Enter a valid bonus amount', 'error');
  const res = await fetch('/api/bonuses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employee_id, amount, bonus_date, reason, notes })
  });
  if (!res.ok) { const e = await res.json(); return showToast(e.error, 'error'); }
  closeModal('bonusModal');
  loadSalaryPage();
}

async function deleteBonus(id) {
  if (!await showConfirm('Remove this bonus record?')) return;
  await fetch(`/api/bonuses/${id}`, { method: 'DELETE' });
  loadSalaryPage();
}

// Clears the salary history so the current salary counts for every month (a correction)
async function correctSalaryHistory(empId, name, amount) {
  if (!await showConfirm(`Use ${amount} a year for ${name} for the whole time? Their earlier salaries are removed from the history, and this year's target and what is left to pay are worked out at ${amount}. Only do this if an earlier figure was wrong, not for a real raise or cut.`)) return;
  const res = await fetch(`/api/employees/${empId}/salary-correction`, { method: 'POST' }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not correct the salary', 'error'); return; }
  showToast(`${name} is now on ${amount} for the whole time`, 'success');
  loadSalaryPage();
}

async function deleteSalaryHistory(id) {
  if (!await showConfirm('Remove this salary history entry?')) return;
  await fetch(`/api/salary-history/${id}`, { method: 'DELETE' });
  loadSalaryPage();
}

function fmtK(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k';
  return n.toFixed(2);
}

// ─── CALENDAR ────────────────────────────────────────────────────────────────
let calYear  = new Date().getFullYear();
let calMonth = new Date().getMonth() + 1; // 1-based
let calData  = []; // raw rows from /api/calendar

let calReminders = [];

async function loadCalendar() {
  document.getElementById('calMonthLabel').textContent = `${MONTHS[calMonth]} ${calYear}`;

  const empFilter = document.getElementById('calEmpFilter').value;

  const [calRes, remRes, pendingRes, holidays] = await Promise.all([
    fetch(`/api/calendar?year=${calYear}&month=${calMonth}`),
    fetch(`/api/calendar-reminders?year=${calYear}&month=${calMonth}`),
    currentUser.role === 'admin' ? fetch(`/api/day-off-requests`) : null, // admins approve requests
    calLoadHolidays(calYear),
  ]);
  calData = await calRes.json();
  calReminders = remRes.ok ? await remRes.json() : [];
  const pendingRequests = pendingRes && pendingRes.ok ? await pendingRes.json() : [];
  renderDayOffRequestsBanner(pendingRequests);
  updateCalendarBadge(pendingRequests.length);

  // Update calSub
  const calSub = document.getElementById('calSub');
  if (calSub) {
    const daysOffCount = calData.length;
    const reminderCount = calReminders.length;
    calSub.textContent = `// ${MONTHS[calMonth]} ${calYear} · ${daysOffCount} day${daysOffCount !== 1 ? 's' : ''} off · ${reminderCount} reminder${reminderCount !== 1 ? 's' : ''}`;
  }

  const byDate = {};
  calData.forEach(r => { if (!byDate[r.record_date]) byDate[r.record_date] = []; byDate[r.record_date].push(r); });

  const remindersByDate = {};
  calReminders.forEach(r => { if (!remindersByDate[r.virtual_date]) remindersByDate[r.virtual_date] = []; remindersByDate[r.virtual_date].push(r); });

  const holidaysByDate = {};
  holidays.forEach(h => { (holidaysByDate[h.date] = holidaysByDate[h.date] || []).push(h); });

  const grid = document.getElementById('calGrid');
  grid.innerHTML = '';
  calInitGrid();
  _calDays = {};

  const firstDow = (new Date(calYear, calMonth - 1, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(calYear, calMonth, 0).getDate();
  const prevDays  = new Date(calYear, calMonth - 1, 0).getDate();
  const todayStr  = today();

  for (let i = 0; i < firstDow; i++) {
    const cell = document.createElement('div');
    cell.className = 'cal-cell other-month';
    cell.innerHTML = `<div class="cal-date">${prevDays - firstDow + i + 1}</div>`;
    grid.appendChild(cell);
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${calYear}-${String(calMonth).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const dow = (new Date(calYear, calMonth - 1, d).getDay() + 6) % 7;
    const entries = (byDate[dateStr] || []).filter(r => !empFilter || String(r.employee_id) === empFilter);
    const remindersToday = remindersByDate[dateStr] || [];
    const holidaysToday = holidaysByDate[dateStr] || [];
    _calDays[dateStr] = { entries, reminders: remindersToday, holidays: holidaysToday };

    const cell = document.createElement('div');
    const classes = ['cal-cell'];
    if (dateStr === todayStr) classes.push('today');
    if (dow >= 5) classes.push('weekend');
    if (entries.length) classes.push('has-offs');
    if (remindersToday.length) classes.push('has-reminders');
    if (holidaysToday.length) classes.push('has-holiday');
    cell.className = classes.join(' ');
    // One day is in the tab order; the arrow keys move between the rest
    cell.dataset.date = dateStr;
    cell.tabIndex = (dateStr === todayStr || (d === 1 && !todayStr.startsWith(dateStr.slice(0, 7)))) ? 0 : -1;
    cell.setAttribute('role', 'button');
    cell.setAttribute('aria-label', `${formatDate(dateStr)}${holidaysToday.length ? `, ${holidaysToday.map(h => h.name).join(', ')}` : ''}${entries.length ? `, ${entries.length} off` : ''}${remindersToday.length ? `, ${remindersToday.length} reminder${remindersToday.length === 1 ? '' : 's'}` : ''}`);

    const maxShow = 2;
    const chips = entries.slice(0, maxShow).map(r => {
      const cls = parseFloat(r.is_day_off) === 1 ? 'chip-full' : 'chip-half';
      return `<span class="cal-chip ${cls}">${esc(r.employee_name)}</span>`;
    }).join('');
    const more = entries.length > maxShow ? `<div class="cal-more">+${entries.length - maxShow} more</div>` : '';
    const dots = remindersToday.length
      ? `<div class="cal-reminder-dots">${remindersToday.map(r => `<span class="cal-reminder-dot cat-${r.category}" title="${esc(r.title)}"></span>`).join('')}</div>`
      : '';

    const bank = holidaysToday.length
      ? `<div class="cal-bh" title="${esc(holidaysToday.map(calHolidayLabel).join(', '))}">${esc(holidaysToday[0].name)}${holidaysToday.length > 1 ? ` +${holidaysToday.length - 1}` : ''}</div>`
      : '';
    cell.innerHTML = `<div class="cal-date">${d}</div>${bank}<div class="cal-chips">${chips}${more}</div>${dots}`;
    grid.appendChild(cell);
  }

  const totalCells = firstDow + daysInMonth;
  const trailing = (7 - (totalCells % 7)) % 7;
  for (let i = 1; i <= trailing; i++) {
    const cell = document.createElement('div');
    cell.className = 'cal-cell other-month';
    cell.innerHTML = `<div class="cal-date">${i}</div>`;
    grid.appendChild(cell);
  }

  renderCalSummary(byDate, empFilter);
}

async function renderCalSummary(byDate, empFilter) {
  const summary = document.getElementById('calSummary');
  const CAT_ICONS = { rent:'🏠', subscription:'📦', deposit:'💳', utility:'⚡', other:'📌' };

  // Fetch upcoming reminders (next 60 days)
  let reminders = [];
  try {
    const r = await fetch('/api/calendar-reminders/upcoming?days=60');
    if (r.ok) reminders = await r.json();
  } catch {}

  const dates = Object.keys(byDate).sort();
  let daysHtml = '';
  let fullDaysTotal = 0, halfDaysTotal = 0;
  dates.forEach(date => {
    const entries = byDate[date].filter(r => !empFilter || String(r.employee_id) === empFilter);
    if (!entries.length) return;
    entries.forEach(r => {
      const v = parseFloat(r.is_day_off);
      if (v === 1) fullDaysTotal++;
      else if (v === 0.5) halfDaysTotal++;
    });
    const chips = entries.map(r => {
      const cls = parseFloat(r.is_day_off) === 1 ? 'chip-full' : 'chip-half';
      const label = parseFloat(r.is_day_off) === 1 ? 'Full' : 'Half';
      return `<div class="cal-sum-row"><span class="cal-chip ${cls}">${label}</span><span class="cal-sum-name">${esc(r.employee_name)}</span></div>`;
    }).join('');
    daysHtml += `<div class="cal-sum-item"><div class="cal-sum-date">${formatDate(date)}</div>${chips}</div>`;
  });

  let remHtml = '';
  reminders.forEach(r => {
    const sym = r.currency === 'AED' ? 'AED ' : r.currency === 'EUR' ? '€' : '£';
    const amt = r.amount ? `<span class="cal-sum-amt">${sym}${parseFloat(r.amount).toLocaleString('en-GB',{minimumFractionDigits:2})}</span>` : '';
    remHtml += `<div class="cal-sum-item">
      <div class="cal-sum-date">${r.virtual_date}</div>
      <div class="cal-sum-row">${CAT_ICONS[r.category] || '📌'} <span class="cal-sum-name">${esc(r.title)}</span>${amt}</div>
    </div>`;
  });

  summary.classList.add('hidden');

  // ── Upcoming panel (next 60 days) ──
  const upcoming = document.getElementById('calUpcoming');
  if (!upcoming) return;

  const MONS_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const todayD = new Date(); todayD.setHours(0,0,0,0);
  const in60 = new Date(todayD); in60.setDate(in60.getDate() + 60);

  // Future day-offs (all employees, next 60 days)
  let upcomingDayOffs = [];
  try {
    const r = await fetch(`/api/calendar?year=${todayD.getFullYear()}&month=${todayD.getMonth()+1}`);
    const d2r = await fetch(`/api/calendar?year=${in60.getFullYear()}&month=${in60.getMonth()+1}`);
    const d1 = r.ok ? await r.json() : [];
    const d2 = d2r.ok ? await d2r.json() : [];
    upcomingDayOffs = [...d1, ...d2].filter(r => {
      const d = new Date(r.record_date); d.setHours(0,0,0,0);
      return d >= todayD && d <= in60;
    }).sort((a,b) => a.record_date.localeCompare(b.record_date));
  } catch {}

  const dayOffItems = upcomingDayOffs.slice(0,10).map(r => {
    const d = new Date(r.record_date);
    const typeLabel = parseFloat(r.is_day_off) === 1 ? 'Full day' : 'Half day';
    const cls = parseFloat(r.is_day_off) === 1 ? 'chip-full' : 'chip-half';
    return `<div class="cal-upcoming-item">
      <div class="cal-upcoming-badge">
        <div class="cal-upcoming-badge-day">${d.getUTCDate()}</div>
        <div class="cal-upcoming-badge-mon">${MONS_SHORT[d.getUTCMonth()]}</div>
      </div>
      <div style="flex:1;min-width:0">
        <div class="cal-upcoming-name">${empLink(r.employee_id, r.employee_name)}</div>
        <div class="cal-upcoming-sub"><span class="cal-chip ${cls}" style="font-size:9px;padding:1px 5px">${typeLabel}</span></div>
      </div>
    </div>`;
  }).join('') || '<div class="cal-upcoming-empty">No days off in the next 60 days</div>';

  const remItems = reminders.slice(0,10).map(r => {
    const d = new Date(r.virtual_date);
    const sym = r.currency === 'AED' ? 'AED ' : r.currency === 'EUR' ? '€' : '£';
    const amt = r.amount ? `<div class="cal-upcoming-amt">${sym}${parseFloat(r.amount).toLocaleString('en-GB',{minimumFractionDigits:2})}</div>` : '';
    const daysUntil = Math.round((d - todayD) / 86400000);
    const urgency = daysUntil <= 7 ? 'color:var(--negative);font-weight:700' : daysUntil <= 14 ? 'color:var(--warning);font-weight:600' : 'color:var(--muted)';
    return `<div class="cal-upcoming-item">
      <div class="cal-upcoming-badge">
        <div class="cal-upcoming-badge-day">${d.getUTCDate()}</div>
        <div class="cal-upcoming-badge-mon">${MONS_SHORT[d.getUTCMonth()]}</div>
      </div>
      <div style="flex:1;min-width:0">
        <div class="cal-upcoming-name">${esc(r.title)}</div>
        <div class="cal-upcoming-sub" style="${urgency}">${daysUntil === 0 ? 'Today' : daysUntil === 1 ? 'Tomorrow' : `in ${daysUntil} days`}</div>
      </div>
      ${amt}
    </div>`;
  }).join('') || '<div class="cal-upcoming-empty">No upcoming expense reminders</div>';

  upcoming.innerHTML = `
    <div class="cal-upcoming-section">
      <div class="cal-upcoming-head"><span class="cal-upcoming-icon">🏖</span> Upcoming days off</div>
      ${dayOffItems}
    </div>
    <div class="cal-upcoming-section">
      <div class="cal-upcoming-head"><span class="cal-upcoming-icon">🔔</span> Upcoming expenses</div>
      ${remItems}
    </div>`;
}

function renderDayOffRequestsBanner(pending) {
  let banner = document.getElementById('dayOffRequestsBanner');
  if (!banner) {
    const calPage = document.getElementById('page-calendar');
    if (!calPage) return;
    banner = document.createElement('div');
    banner.id = 'dayOffRequestsBanner';
    calPage.insertBefore(banner, calPage.firstChild);
  }
  if (!pending.length) { banner.innerHTML = ''; return; }

  const MONS = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
  const rows = pending.map(r => {
    const d = new Date(r.request_date);
    const typeLabel = parseFloat(r.is_day_off) === 1 ? 'Full day' : 'Half day';
    return '<div style="display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid var(--border)">' +
      '<div style="width:36px;text-align:center;background:var(--accent);border:1px solid var(--accent);border-radius:3px;padding:5px 0;flex-shrink:0">' +
        '<div style="font:800 13px/1 var(--font-mono);color:#fff">' + d.getUTCDate() + '</div>' +
        '<div style="font:600 9px/1 var(--font-mono);color:rgba(255,255,255,0.75)">' + MONS[d.getUTCMonth()] + '</div>' +
      '</div>' +
      '<div style="flex:1">' +
        '<div style="font:600 13px/1 var(--font-sans);color:var(--text)">' + esc(r.employee_name) + '</div>' +
        '<div style="font:500 11px/1 var(--font-mono);color:var(--muted);margin-top:3px">' + typeLabel + (r.department ? ' · ' + esc(r.department) : '') + '</div>' +
        (r.reason ? '<div style="font:500 11px/1.4 var(--font-sans);color:var(--text-2);margin-top:4px;padding:4px 8px;background:var(--surface);border-radius:3px;border-left:2px solid var(--warning)">' + esc(r.reason) + '</div>' : '') +
      '</div>' +
      '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px">' +
        '<div style="display:flex;gap:6px">' +
          '<button class="btn btn-primary btn-sm" onclick="approveLeave(' + r.id + ')">Approve</button>' +
          '<button class="btn btn-danger btn-sm" onclick="declineLeave(' + r.id + ')">Decline</button>' +
        '</div>' +
        // Whether a day off is deducted from salary is the admin's call, and theirs alone to see
        (currentUser.role === 'admin'
          ? '<label style="display:flex;align-items:center;gap:5px;font:500 10.5px/1 var(--font-sans);color:var(--muted);cursor:pointer;white-space:nowrap">' +
              '<input type="checkbox" id="dor-nodeduct-' + r.id + '" style="width:13px;height:13px;cursor:pointer">' +
              'No deduct' +
            '</label>'
          : '') +
      '</div>' +
    '</div>';
  }).join('');

  banner.innerHTML =
    '<div class="card" style="margin-bottom:16px;border:1px solid var(--warning)">' +
      '<div class="card-header" style="background:var(--warning)22">' +
        '<span class="card-title">Day off requests waiting</span>' +
        '<span style="font:700 11px/1 var(--font-mono);color:var(--muted)">' + pending.length + ' pending</span>' +
      '</div>' +
      '<div>' + rows + '</div>' +
    '</div>';
}

async function approveLeave(id) {
  const noDeduct = document.getElementById('dor-nodeduct-' + id)?.checked || false;
  const res = await fetch('/api/day-off-requests/' + id + '/approve', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ no_deduction: noDeduct })
  });
  if (res.ok) { showToast(noDeduct ? 'Day off approved (no deduct)' : 'Day off approved', 'success'); loadCalendar(); }
  else showToast('Failed to approve', 'error');
}

async function declineLeave(id) {
  const reason = prompt('Reason for declining (optional):') ?? '';
  const res = await fetch('/api/day-off-requests/' + id + '/decline', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason })
  });
  if (res.ok) { showToast('Request declined', 'success'); loadCalendar(); }
  else showToast('Failed to decline', 'error');
}

let _dayModalEntries = [];   // the days off listed in the open day popup, for editDayOffEntry
function openDayModal(dateStr, entries, remindersToday = []) {
  document.getElementById('dayModalTitle').textContent = formatDate(dateStr);
  const CAT_ICONS = { rent:'🏠', subscription:'📦', deposit:'💳', utility:'⚡', other:'📌' };
  const REC_LABEL = { none:'one-time', monthly:'monthly', yearly:'yearly' };

  let content = '';

  const holidaysToday = (_calDays[dateStr] && _calDays[dateStr].holidays) || [];
  if (holidaysToday.length) {
    content += `<div class="day-bh">${holidaysToday.map(h => `<div><b>${esc(h.name)}</b><span>Bank holiday${h.region && h.region !== 'ALL' ? ` · ${esc(CAL_REGIONS[h.region] || h.region)}` : ''}</span></div>`).join('')}</div>`;
  }

  if (remindersToday.length) {
    content += `<div style="margin-bottom:14px">
      <div style="font-size:0.72rem;font-weight:700;color:var(--warning);margin-bottom:8px">Expense reminders</div>
      ${remindersToday.map(r => `
        <div class="cal-reminder-entry">
          <span style="font-size:1.1rem;flex-shrink:0">${CAT_ICONS[r.category] || '📌'}</span>
          <div style="flex:1;min-width:0">
            <div style="font-weight:700">${esc(r.title)}${r.amount ? ` <span style="color:var(--warning);font-weight:800;margin-left:6px">${currencySymbol(r.currency)}${parseFloat(r.amount).toLocaleString('en-GB',{minimumFractionDigits:2})}</span>` : ''}</div>
            <div style="font-size:0.75rem;color:var(--muted);margin-top:2px">${REC_LABEL[r.recurrence] || 'one-time'}${r.notes ? ' · ' + esc(r.notes) : ''}</div>
          </div>
          <button class="btn btn-danger btn-sm" onclick="deleteCalReminder(${r.id})">Del</button>
        </div>`).join('')}
    </div>`;
  }

  _dayModalEntries = entries;
  const canEdit = ['admin', 'manager'].includes(currentUser.role);   // "Not deducted" itself only reaches an admin
  if (entries.length) {
    content += `<div style="font-size:0.72rem;font-weight:700;color:var(--muted);margin-bottom:8px">Days off</div>`;
    content += entries.map((r, i) => {
      const label = parseFloat(r.is_day_off) === 1 ? 'Full Day' : 'Half Day';
      const cls   = parseFloat(r.is_day_off) === 1 ? 'chip-full' : 'chip-half';
      const typeLabel = r.employment_type === 'self_employed' ? 'Self-Emp' : 'Payroll';
      return `<div class="day-off-entry">
        <span class="cal-chip ${cls}">${label}</span>
        <strong>${esc(r.employee_name)}</strong>
        <span class="badge badge-grey" style="font-size:0.72rem">${typeLabel}</span>
        ${r.no_deduction ? '<span class="badge badge-green" style="font-size:0.72rem" title="Logged as a day off, but never deducted from salary">Not deducted</span>' : ''}
        ${r.notes ? `<span style="color:var(--muted);font-size:0.8rem">${esc(r.notes)}</span>` : ''}
        <span class="day-off-actions">
          ${canEdit ? `<button class="btn btn-ghost btn-sm" onclick="editDayOffEntry(${i})">Edit</button>` : ''}
          <button class="btn btn-danger btn-sm" onclick="deleteRecord(${r.record_id});closeModal('dayModal')">Remove</button>
        </span>
      </div>`;
    }).join('');
  }

  if (!content) {
    content = `<p style="color:var(--muted);font-size:0.88rem">No entries for this date.</p>`;
  }

  document.getElementById('dayModalContent').innerHTML = content;
  document.getElementById('dayModalBookBtn').onclick = () => {
    closeModal('dayModal');
    openTimeOff({ start: dateStr, end: dateStr, employeeId: document.getElementById('calEmpFilter')?.value || '' });
  };
  openModal('dayModal');
}

// Edit a day off from the calendar's day popup: full or half day, the note, and whether
// it is deducted from salary. The record form does the saving, then the calendar reloads.
function editDayOffEntry(i) {
  const r = _dayModalEntries[i];
  if (!r) return;
  closeModal('dayModal');
  openEditRecord(r.record_id, r.employee_id, r.record_date, r.break_minutes, r.phone_minutes, r.wasted_minutes, r.late_minutes,
    parseFloat(r.is_day_off), r.notes || '', !!r.no_deduction);
  document.getElementById('recordModalTitle').textContent = `Edit day off – ${r.employee_name}`;
}

function openRecordModalForDate(dateStr) {
  document.getElementById('recId').value = '';
  document.getElementById('recEmpId').value = '';
  document.getElementById('recDate').value = dateStr;
  document.getElementById('recBreak').value = 40;
  document.getElementById('recPhone').value = 0;
  document.getElementById('recWasted').value = 0;
  document.getElementById('recLate').value = 0;
  document.getElementById('recDayOff').value = '1';
  document.getElementById('recNoDeduction').checked = false;
  document.getElementById('recNotes').value = '';
  document.getElementById('recFields').style.display = 'none';
  document.getElementById('recNoDeductRow').style.display = '';
  document.getElementById('recordModalTitle').textContent = 'Book a day off – ' + dateStr;

  // Show employee selector and populate it
  const empRow = document.getElementById('recEmpRow');
  const empSel = document.getElementById('recEmpSelect');
  empSel.innerHTML = '<option value="">Choose a person</option>';
  employees.forEach(e => {
    const opt = document.createElement('option');
    opt.value = e.id; opt.textContent = e.name;
    empSel.appendChild(opt);
  });
  empRow.classList.remove('hidden');

  updatePreview();
  openModal('recordModal');
}

function calPrevMonth() {
  calMonth--;
  if (calMonth < 1) { calMonth = 12; calYear--; }
  loadCalendar();
}

function calGoToday() {
  const now = new Date();
  calYear = now.getFullYear();
  calMonth = now.getMonth() + 1;
  loadCalendar();
}

function calNextMonth() {
  calMonth++;
  if (calMonth > 12) { calMonth = 1; calYear++; }
  loadCalendar();
}

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }

// Esc closes the topmost open modal (covers class-based and inline-display overlays)
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const overlays = Array.from(document.querySelectorAll('.modal-overlay')).filter(m =>
    m.classList.contains('open') || m.classList.contains('active') || m.style.display === 'flex');
  // (on top: the highest layer, and among equals the one opened last, which is later in the page)
  const layer = m => Number(getComputedStyle(m).zIndex) || 0;
  const top = overlays.reduce((best, m) => (!best || layer(m) >= layer(best) ? m : best), null);
  if (!top) return;
  if (top.id === 'paySlipsModal') { closePaySlips(); return; }
  if (top.classList.contains('open')) top.classList.remove('open');
  else if (top.classList.contains('active')) top.remove();
  else top.style.display = 'none';
});
function today() { return new Date().toISOString().slice(0, 10); }
function formatDate(d) {
  return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday:'long', year:'numeric', month:'long', day:'numeric' });
}
function thisMonth() {
  const now = new Date();
  const from = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-01`;
  const last = new Date(now.getFullYear(), now.getMonth()+1, 0);
  return { from, to: last.toISOString().slice(0,10) };
}
function esc(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

// ─── TOAST NOTIFICATIONS ─────────────────────────────────────────────────────
function showToast(msg, type = 'info', duration = 4000, action = null) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.style.setProperty('--toast-dur', duration + 'ms');
  toast.innerHTML = `
    <div class="toast-body">
      <span class="toast-msg">${esc(String(msg))}</span>
      ${action ? `<button type="button" class="toast-action">${esc(action.label)}</button>` : ''}
      <button class="toast-close" onclick="dismissToast(this.parentElement.parentElement)">✕</button>
    </div>
    <div class="toast-progress"></div>`;
  // One thing to do about it, e.g. Undo
  if (action) toast.querySelector('.toast-action').addEventListener('click', () => { dismissToast(toast); action.run(); });
  container.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('visible'));
  const timer = setTimeout(() => dismissToast(toast), duration);
  toast._timer = timer;
}

function dismissToast(toast) {
  if (!toast || toast._dismissing) return;
  toast._dismissing = true;
  clearTimeout(toast._timer);
  toast.classList.add('dismissing');
  toast.addEventListener('animationend', () => toast.remove(), { once: true });
  setTimeout(() => toast.remove(), 600);
}

// ─── CONFIRM / PROMPT DIALOGS ─────────────────────────────────────────────────
function showConfirm(msg) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open';
    overlay.innerHTML = `
      <div class="modal" style="max-width:380px">
        <div class="modal-header"><span class="modal-title">Confirm</span></div>
        <div class="modal-body"><p style="margin:0 0 20px;font-size:0.92rem">${esc(msg)}</p>
          <div style="display:flex;gap:10px;justify-content:flex-end">
            <button class="btn btn-ghost" id="_cfCancel">Cancel</button>
            <button class="btn btn-danger" id="_cfOk">Confirm</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const cleanup = (val) => { overlay.remove(); resolve(val); };
    // Esc closes the dialog by taking "open" off it: that is a Cancel
    new MutationObserver(() => { if (!overlay.classList.contains('open')) cleanup(false); }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
    overlay.querySelector('#_cfOk').onclick     = () => cleanup(true);
    overlay.querySelector('#_cfCancel').onclick  = () => cleanup(false);
    overlay.addEventListener('click', e => { if (e.target === overlay) cleanup(false); });
  });
}

function showPrompt(msg, placeholder = '') {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open';
    overlay.innerHTML = `
      <div class="modal" style="max-width:380px">
        <div class="modal-header"><span class="modal-title">${esc(msg)}</span></div>
        <div class="modal-body">
          <input id="_promptInput" class="form-control" placeholder="${esc(placeholder)}" style="margin-bottom:16px">
          <div style="display:flex;gap:10px;justify-content:flex-end">
            <button class="btn btn-ghost" id="_prCancel">Cancel</button>
            <button class="btn btn-primary" id="_prOk">OK</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const input = overlay.querySelector('#_promptInput');
    input.focus();
    const cleanup = (val) => { overlay.remove(); resolve(val); };
    overlay.querySelector('#_prOk').onclick     = () => cleanup(input.value.trim() || null);
    overlay.querySelector('#_prCancel').onclick  = () => cleanup(null);
    overlay.addEventListener('click', e => { if (e.target === overlay) cleanup(null); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') cleanup(input.value.trim() || null); });
  });
}

// ─── SALARY BADGE ─────────────────────────────────────────────────────────────
function updateSalaryBadge(count) {
  ['salaryNavBadge', 'salaryBottomBadge'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (count > 0) { el.textContent = count; el.classList.remove('hidden'); }
    else el.classList.add('hidden');
  });
}

function updateCalendarBadge(count) {
  ['calNavBadge', 'calBellBadge'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (count > 0) { el.textContent = count; el.classList.remove('hidden'); }
    else el.classList.add('hidden');
  });
}

async function refreshCalendarBadge() {
  if (!currentUser || currentUser.role !== 'admin') return; // day-off requests are approved by admins
  try {
    const res = await fetch('/api/day-off-requests');
    if (res.ok) updateCalendarBadge((await res.json()).length);
  } catch {}
}

// ─── CALENDAR REMINDERS ───────────────────────────────────────────────────────
function openCalReminderModal(dateStr = null) {
  document.getElementById('crTitle').value    = '';
  document.getElementById('crCategory').value = 'other';
  document.getElementById('crDate').value     = dateStr || today();
  document.getElementById('crRecurrence').value = 'none';
  document.getElementById('crAmount').value   = '';
  document.getElementById('crCurrency').value = 'GBP';
  document.getElementById('crNotes').value    = '';
  document.getElementById('crVisibleToStaff').checked = false;
  openModal('calReminderModal');
}

async function saveCalReminder() {
  const title      = document.getElementById('crTitle').value.trim();
  const category   = document.getElementById('crCategory').value;
  const reminderDate = document.getElementById('crDate').value;
  const recurrence = document.getElementById('crRecurrence').value;
  const amount     = document.getElementById('crAmount').value;
  const currency   = document.getElementById('crCurrency').value;
  const notes      = document.getElementById('crNotes').value.trim();
  if (!title)        return showToast('Title is required', 'error');
  if (!reminderDate) return showToast('Date is required', 'error');
  const res = await fetch('/api/calendar-reminders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, category, reminder_date: reminderDate, recurrence, amount: amount || null, currency, notes, visible_to_staff: document.getElementById('crVisibleToStaff').checked })
  });
  if (!res.ok) { const e = await res.json(); return showToast(e.error || 'Save failed', 'error'); }
  closeModal('calReminderModal');
  showToast('Reminder saved', 'success');
  loadCalendar();
}

async function deleteCalReminder(id) {
  if (!await showConfirm('Delete this reminder? All recurrences will be removed.')) return;
  const res = await fetch(`/api/calendar-reminders/${id}`, { method: 'DELETE' });
  if (!res.ok) { showToast('Delete failed', 'error'); return; }
  showToast('Reminder deleted', 'success');
  closeModal('dayModal');
  loadCalendar();
}

// ─── DASHBOARD UPCOMING WIDGET ────────────────────────────────────────────────
function renderUpcomingWidget(upcoming) {
  const stats = document.getElementById('dashStats');
  if (!stats) return;
  const existing = document.getElementById('upcomingWidget');
  if (existing) existing.remove();
  if (!upcoming || !upcoming.length) return;

  const CAT_ICONS = { rent:'🏠', subscription:'📦', deposit:'💳', utility:'⚡', other:'📌' };
  const widget = document.createElement('div');
  widget.id = 'upcomingWidget';
  widget.className = 'dashboard-widget';
  widget.innerHTML = `
    <div class="dashboard-widget-header">Reminders in the next 7 days</div>
    <div class="dashboard-widget-body">
      ${upcoming.map(r => `
        <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)">
          <span style="font-size:1.1rem">${CAT_ICONS[r.category] || '📌'}</span>
          <div style="flex:1;min-width:0">
            <div style="font-weight:600;font-size:0.88rem">${esc(r.title)}</div>
            <div style="font-size:0.75rem;color:var(--muted)">${r.virtual_date}${r.amount ? ' · ' + currencySymbol(r.currency) + parseFloat(r.amount).toLocaleString('en-GB',{minimumFractionDigits:2}) : ''}</div>
          </div>
        </div>`).join('')}
    </div>`;
  stats.insertAdjacentElement('afterend', widget);
}

// ─── HOTEL EXPENSES ──────────────────────────────────────────────────────────

let hotelData = [];
// One year at a time: this year if it has a tab, otherwise the newest tab
let _hotelYearFilter = String([2025, 2026, 2027].includes(new Date().getFullYear()) ? new Date().getFullYear() : 2027);
const HOTEL_YEARS = [2025, 2026, 2027, 2028];

async function loadHotelExpenses() {
  const res = await fetch('/api/hotel-expenses');
  if (!res.ok) { showToast('Failed to load hotel expenses', 'error'); return; }
  hotelData = await res.json();
  document.querySelectorAll('#hotelYearFilters .deal-q-btn').forEach(b => b.classList.toggle('active', b.dataset.hyr === _hotelYearFilter));
  renderHotelSummary();
  renderHotelTable();
}

function setHotelYear(btn, yr) {
  _hotelYearFilter = yr;
  document.querySelectorAll('#hotelYearFilters .deal-q-btn').forEach(b => b.classList.toggle('active', b.dataset.hyr === yr));
  renderHotelSummary();
  renderHotelTable();
}

function hotelYearFiltered() {
  if (_hotelYearFilter === 'all') return hotelData;
  const yr = parseInt(_hotelYearFilter);
  return hotelData.filter(r => parseInt(r.event_year) === yr);
}

// Year a newly added event should default to: the year tab you're looking at,
// falling back to the current calendar year on "All Years".
function hotelDefaultYear() {
  const yr = parseInt(_hotelYearFilter);
  return Number.isFinite(yr) ? yr : new Date().getFullYear();
}

function hotelCurrencySymbol(c) {
  if (c === 'GBP') return '£';
  if (c === 'EUR') return '€';
  if (c === 'CHF') return 'CHF ';
  if (c === 'AED') return 'AED ';
  return '$';
}

function fmtHotelNum(v) {
  if (v == null || v === '') return '—';
  return parseFloat(v).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtHotelAmount(v) {
  if (v >= 1000000) return (v / 1000000).toFixed(1) + 'M';
  if (v >= 1000)    return (v / 1000).toFixed(1) + 'k';
  return v.toFixed(0);
}

// GBP conversion rates for hotel bills (approximate)
const HOTEL_TO_GBP = { GBP: 1, USD: 0.787, EUR: 0.855, CHF: 0.885, AED: 0.2141, PHP: 0.0138 };
// What was paid to hotels for a year's events, in GBP
const hotelPaidGBP = (rows, year) => rows.filter(r => parseInt(r.event_year) === parseInt(year))
  .reduce((a, r) => a + (parseFloat(r.paid_amount) || 0) * (HOTEL_TO_GBP[r.paid_currency || 'USD'] || HOTEL_TO_GBP.USD), 0);

function renderHotelSummary() {
  const yearData = hotelYearFiltered();

  const byCur = {};
  function ensureCur(c) { byCur[c] = byCur[c] || { paid: 0, av: 0 }; }
  yearData.forEach(r => {
    const paidCur = r.paid_currency || r.currency || 'USD';
    const avCur   = r.av_currency   || r.currency || 'USD';
    ensureCur(paidCur);
    if (r.paid_amount != null) byCur[paidCur].paid += parseFloat(r.paid_amount) || 0;
    if (r.av_amount != null && r.av_billing !== 'included') {
      ensureCur(avCur);
      byCur[avCur].av += parseFloat(r.av_amount) || 0;
    }
  });

  const total  = yearData.length;
  const unpaid = yearData.filter(r => r.status !== 'paid').length;
  const fmtN = n => n.toLocaleString('en-GB', {minimumFractionDigits:2, maximumFractionDigits:2});

  let gbpPaid = 0, gbpAv = 0;
  Object.entries(byCur).forEach(([cur, sums]) => {
    const rate = HOTEL_TO_GBP[cur] || HOTEL_TO_GBP.USD;
    gbpPaid += sums.paid * rate;
    gbpAv   += sums.av   * rate;
  });
  const yr = _hotelYearFilter !== 'all' ? ` · ${_hotelYearFilter}` : '';
  const partial = yearData.filter(r => r.status === 'partial').length;
  const notStarted = unpaid - partial;

  // Headline figures: money in GBP, and how many events are still to pay. (The hotel cost
  // column is free text, so it is not totalled here.)
  const card = (label, value, sub, extra = '') => `
    <div class="deal-stat-card ${extra}">
      <div class="deal-stat-label">${label}</div>
      <div class="deal-stat-value">${value}</div>
      <div class="deal-stat-sub">${sub}</div>
    </div>`;
  const cards = `<div class="deal-stat-cards hotel-stat-cards">
    ${card(`AV cost${yr}`, '£' + fmtN(gbpAv), 'Billed separately')}
    ${card('Paid so far', '£' + fmtN(gbpPaid), `${total - unpaid} of ${total} fully paid`)}
    ${card('Left to pay', unpaid > 0 ? `${unpaid} event${unpaid === 1 ? '' : 's'}` : 'None',
           unpaid > 0 ? `${notStarted} not paid · ${partial} part paid` : 'All settled',
           unpaid > 0 ? 'ds--remaining' : 'ds--remaining is-clear')}
  </div>`;

  const curRows = Object.entries(byCur).filter(([, s]) => s.av || s.paid).map(([cur, sums]) => {
    const sym = hotelCurrencySymbol(cur);
    return `<tr>
      <td><strong>${cur}</strong></td>
      <td class="dt-r">${sym}${fmtN(sums.av)}</td>
      <td class="dt-r">${sym}${fmtN(sums.paid)}</td>
    </tr>`;
  }).join('');
  const byCurrency = curRows ? `
    <div class="card hotel-cur-card">
      <div class="card-header"><span class="card-title">By currency</span>
        <span class="hotel-cur-rates">GBP figures use USD×0.787 · EUR×0.855 · CHF×0.885 · AED×0.214</span></div>
      <div class="table-wrap"><table class="hotel-cur-table">
        <thead><tr><th>Currency</th><th class="dt-r">AV cost</th><th class="dt-r">Paid</th></tr></thead>
        <tbody>${curRows}</tbody>
      </table></div>
    </div>` : '';

  document.getElementById('hotelSummary').innerHTML = cards + byCurrency;
}

function renderHotelTable() {
  const search = (document.getElementById('hotelSearch')?.value || '').toLowerCase();
  const statusF = document.getElementById('hotelStatusFilter')?.value || '';
  const yearData = hotelYearFiltered();
  const filtered = yearData.filter(r => {
    const matchSearch = !search || r.event_name.toLowerCase().includes(search) || (r.hotel||'').toLowerCase().includes(search);
    const matchStatus = !statusF || r.status === statusF;
    return matchSearch && matchStatus;
  });

  const tbody = document.getElementById('hotelTableBody');
  const empty = document.getElementById('hotelEmpty');
  document.getElementById('hotelRowCount').textContent = `${filtered.length} event${filtered.length !== 1 ? 's' : ''}`;

  if (!filtered.length) {
    tbody.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  const STATUS_BADGE = {
    paid:    '<span class="badge badge-green">Paid</span>',
    partial: '<span class="badge badge-yellow">Partial</span>',
    pending: '<span class="badge badge-grey">Pending</span>'
  };

  const CURRENCIES = ['USD','GBP','EUR','CHF','AED','CAD','AUD'];
  const curOpts = CURRENCIES.map(c => `<option>${c}</option>`).join('');

  tbody.innerHTML = filtered.map(r => {
    const rowClass = r.status === 'paid' ? 'hotel-row-paid' : r.status === 'partial' ? 'hotel-row-partial' : '';
    const rowCur  = r.currency || r.paid_currency || 'USD';
    const avSym   = hotelCurrencySymbol(rowCur);
    const paidSym = hotelCurrencySymbol(rowCur);

    function cellText(field, val, style='') {
      const display = val != null && val !== '' ? esc(String(val)) : '<span class="ht-empty">—</span>';
      return `<td class="ht-cell" data-id="${r.id}" data-field="${field}" data-val="${val != null ? esc(String(val)) : ''}" onclick="htEditCell(this)" style="${style}">${display}</td>`;
    }
    function cellNum(field, val, style='') {
      const display = val != null ? fmtHotelNum(val) : '<span class="ht-empty">—</span>';
      return `<td class="ht-cell ht-num" data-id="${r.id}" data-field="${field}" data-val="${val != null ? val : ''}" onclick="htEditCell(this)" style="${style}">${display}</td>`;
    }
    function cellCur(field, val) {
      return `<td class="ht-cell ht-cur-sel" data-id="${r.id}" data-field="${field}" data-val="${val||'USD'}">
        <select class="ht-select" onchange="htPatchField(${r.id},'${field}',this.value)" onclick="event.stopPropagation()">
          ${CURRENCIES.map(c=>`<option${c===(val||'USD')?' selected':''}>${c}</option>`).join('')}
        </select>
      </td>`;
    }

    const avBilling = r.av_billing === 'included'
      ? `<span class="hotel-incl-badge" style="margin-left:4px">incl.</span>`
      : '';

    const hasInvoice = !!r.invoice_name;
    const invoiceCell = hasInvoice
      ? `<div style="display:flex;gap:4px;align-items:center">
           <a href="/api/hotel-expenses/${r.id}/invoice" target="_blank" class="btn btn-ghost btn-sm" style="font-size:0.72rem;padding:3px 7px" title="${esc(r.invoice_name)}">📄 View</a>
           <button class="btn btn-danger btn-sm" style="padding:3px 6px" onclick="htDeleteInvoice(${r.id})" title="Remove invoice">×</button>
         </div>`
      : `<label class="ht-upload-btn" title="Upload invoice">
           📎 Upload
           <input type="file" accept=".pdf,.png,.jpg,.jpeg" style="display:none" onchange="htUploadInvoice(${r.id},this)">
         </label>`;

    // Names open the full edit modal (like the deal tracker's company cell);
    // the figures stay click-to-edit in place.
    function cellOpen(val, style='') {
      const display = val ? esc(String(val)) : '<span class="ht-empty">—</span>';
      return `<td class="ht-cell ht-open" onclick="openHotelModal(${r.id})" title="Click to edit this event" style="${style}">${display}</td>`;
    }

    return `<tr class="${rowClass}" id="htr-${r.id}">
      ${cellOpen(r.event_name, 'font-weight:700')}
      ${cellOpen(r.hotel||'')}
      ${cellText('cost', r.cost||'')}
      ${cellCur('currency', r.currency || r.paid_currency || 'USD')}
      ${cellNum('av_amount', r.av_amount)}
      <td class="ht-cell ht-cur-sel" data-id="${r.id}" data-field="av_billing" data-val="${r.av_billing||'separate'}">
        <select class="ht-select" onchange="htPatchField(${r.id},'av_billing',this.value)" onclick="event.stopPropagation()">
          <option value="separate"${(r.av_billing||'separate')==='separate'?' selected':''}>Sep.</option>
          <option value="included"${r.av_billing==='included'?' selected':''}>Incl.</option>
        </select>
      </td>
      ${cellNum('paid_amount', r.paid_amount, 'font-weight:600')}
      <td class="ht-cell ht-cur-sel" data-id="${r.id}" data-field="status">
        <select class="ht-select ht-status-sel" onchange="htPatchField(${r.id},'status',this.value);htUpdateRowClass(${r.id},this.value)" onclick="event.stopPropagation()">
          <option value="pending"${(r.status||'pending')==='pending'?' selected':''}>Pending</option>
          <option value="partial"${r.status==='partial'?' selected':''}>Partial</option>
          <option value="paid"${r.status==='paid'?' selected':''}>Paid</option>
        </select>
      </td>
      <td class="ht-cell ht-cur-sel" data-id="${r.id}" data-field="event_year" data-val="${r.event_year || ''}">
        <select class="ht-select" onchange="htMoveYear(${r.id},this.value)" onclick="event.stopPropagation()" title="Move this event to another year">
          <option value=""${!r.event_year ? ' selected' : ''}>—</option>
          ${HOTEL_YEARS.map(y=>`<option value="${y}"${parseInt(r.event_year)===y?' selected':''}>${y}</option>`).join('')}
        </select>
      </td>
      <td style="padding:4px 8px">${invoiceCell}</td>
      <td><button class="btn btn-danger btn-sm" onclick="deleteHotelExpense(${r.id})">×</button></td>
      <td style="padding:4px 6px;text-align:center">
        <button class="ht-notes-btn${r.notes ? ' ht-notes-btn--has' : ''}" onclick="toggleHotelNotes(${r.id})" title="${r.notes ? 'View/edit notes' : 'Add notes'}">📝</button>
      </td>
    </tr>
    <tr id="hotel-notes-row-${r.id}" class="hotel-notes-row" style="display:none">
      <td colspan="12" style="padding:0">
        <div class="hotel-notes-panel">
          <textarea id="hotel-notes-ta-${r.id}" class="hotel-notes-ta" placeholder="Add notes for this event…" onblur="saveHotelNotes(${r.id})">${esc(r.notes || '')}</textarea>
          <div class="hotel-notes-hint">Changes save automatically when you click away</div>
        </div>
      </td>
    </tr>`;
  }).join('');
}

function toggleHotelDetail(id) {
  const detail = document.getElementById('hotel-detail-' + id);
  const chev   = document.getElementById('hotel-chev-' + id);
  if (!detail) return;
  const open = detail.style.display !== 'none';
  detail.style.display = open ? 'none' : 'table-row';
  if (chev) chev.style.transform = open ? '' : 'rotate(90deg)';
}

function toggleHotelNotes(id) {
  const row = document.getElementById('hotel-notes-row-' + id);
  if (!row) return;
  const open = row.style.display !== 'none';
  row.style.display = open ? 'none' : 'table-row';
  if (!open) {
    const ta = document.getElementById('hotel-notes-ta-' + id);
    if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }
}

async function saveHotelNotes(id) {
  const ta = document.getElementById('hotel-notes-ta-' + id);
  if (!ta) return;
  const notes = ta.value;
  await htPatchField(id, 'notes', notes);
  const btn = document.querySelector(`#htr-${id} .ht-notes-btn`);
  if (btn) {
    btn.classList.toggle('ht-notes-btn--has', !!notes.trim());
    btn.title = notes.trim() ? 'View/edit notes' : 'Add notes';
  }
  const rec = hotelData.find(h => h.id === id);
  if (rec) rec.notes = notes;
}

function openHotelModal(id) {
  const r = id ? hotelData.find(x => x.id === id) : null;
  document.getElementById('hotelModalTitle').textContent = r ? 'Edit hotel event' : 'Add hotel event';
  document.getElementById('hotelEditId').value = r ? r.id : '';
  document.getElementById('hotelEventName').value  = r ? r.event_name : '';
  document.getElementById('hotelHotelName').value  = r ? (r.hotel || '') : '';
  document.getElementById('hotelCost').value        = r ? (r.cost || '') : '';
  document.getElementById('hotelStatus').value      = r ? r.status : 'pending';
  document.getElementById('hotelRowCurrency').value = r ? (r.currency || r.paid_currency || 'USD') : 'USD';
  document.getElementById('hotelAvAmount').value    = r && r.av_amount != null ? r.av_amount : '';
  document.getElementById('hotelAvBilling').value   = r ? (r.av_billing || 'separate') : 'separate';
  document.getElementById('hotelPaidAmount').value  = r && r.paid_amount != null ? r.paid_amount : '';
  document.getElementById('hotelStaffHotel').value  = r && r.staff_hotel != null ? r.staff_hotel : '';
  document.getElementById('hotelFlights').value     = r && r.flights    != null ? r.flights    : '';
  document.getElementById('hotelPrinting').value    = r && r.printing   != null ? r.printing   : '';
  document.getElementById('hotelNotes').value       = r ? (r.notes || '') : '';
  document.getElementById('hotelEventYear').value   = r
    ? (r.event_year ? String(r.event_year) : '')
    : String(hotelDefaultYear());
  document.getElementById('hotelModal').classList.add('open');
}

function closeHotelModal() {
  document.getElementById('hotelModal').classList.remove('open');
}

async function saveHotelExpense() {
  const id = document.getElementById('hotelEditId').value;
  const payload = {
    event_name:    document.getElementById('hotelEventName').value.trim(),
    hotel:         document.getElementById('hotelHotelName').value.trim(),
    cost:          document.getElementById('hotelCost').value.trim(),
    status:        document.getElementById('hotelStatus').value,
    currency:      document.getElementById('hotelRowCurrency').value,
    av_amount:     document.getElementById('hotelAvAmount').value || null,
    av_billing:    document.getElementById('hotelAvBilling').value,
    paid_amount:   document.getElementById('hotelPaidAmount').value || null,
    staff_hotel:    document.getElementById('hotelStaffHotel').value || null,
    flights:        document.getElementById('hotelFlights').value || null,
    printing:       document.getElementById('hotelPrinting').value || null,
    notes:          document.getElementById('hotelNotes').value.trim(),
    event_year:     document.getElementById('hotelEventYear').value || null
  };
  if (!payload.event_name) { showToast('Event name is required', 'error'); return; }
  const method = id ? 'PUT' : 'POST';
  const url    = id ? `/api/hotel-expenses/${id}` : '/api/hotel-expenses';
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  if (!res.ok) { const e = await res.json(); showToast(e.error || 'Save failed', 'error'); return; }
  showToast(id ? 'Updated' : 'Added', 'success');
  closeHotelModal();
  loadHotelExpenses();
}

async function deleteHotelExpense(id) {
  if (!confirm('Delete this hotel expense record?')) return;
  const res = await fetch(`/api/hotel-expenses/${id}`, { method: 'DELETE' });
  if (!res.ok) { showToast('Delete failed', 'error'); return; }
  showToast('Deleted', 'success');
  loadHotelExpenses();
}

// ─── Hotel inline editing ─────────────────────────────────────────────────────

function htEditCell(td) {
  if (td.querySelector('input')) return; // already editing
  const id    = td.dataset.id;
  const field = td.dataset.field;
  const val   = td.dataset.val;
  const isNum = td.classList.contains('ht-num');

  const input = document.createElement('input');
  input.type  = isNum ? 'number' : 'text';
  input.value = val;
  input.className = 'ht-input';
  if (isNum) { input.step = '0.01'; input.min = '0'; }
  td.innerHTML = '';
  td.appendChild(input);
  input.focus();
  input.select();

  function commit() {
    const newVal = input.value.trim();
    if (newVal !== val) htPatchField(parseInt(id), field, newVal === '' ? null : (isNum ? parseFloat(newVal) : newVal));
    td.dataset.val = newVal;
    td.innerHTML = newVal !== '' ? esc(isNum ? fmtHotelNum(newVal) : newVal) : '<span class="ht-empty">—</span>';
  }
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { td.innerHTML = val !== '' ? esc(isNum ? fmtHotelNum(val) : val) : '<span class="ht-empty">—</span>'; } });
}

async function htPatchField(id, field, value) {
  try {
    const res = await fetch(`/api/hotel-expenses/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [field]: value })
    });
    if (!res.ok) { showToast('Save failed', 'error'); return; }
    // Update local data
    const updated = await res.json();
    const idx = hotelData.findIndex(r => r.id === id);
    if (idx !== -1) hotelData[idx] = updated;
    renderHotelSummary();
    if (field === 'cost' || field === 'paid_amount' || field === 'currency' || field === 'event_year') {
      renderHotelTable();
    }
  } catch { showToast('Save failed', 'error'); }
}

// Move a single event to another year straight from the table
async function htMoveYear(id, value) {
  const rec  = hotelData.find(r => r.id === id);
  const name = rec ? rec.event_name : 'Event';
  await htPatchField(id, 'event_year', value === '' ? null : parseInt(value));
  showToast(value ? `${name} moved to ${value}` : `${name} year cleared`, 'success');
}

function htUpdateRowClass(id, status) {
  const tr = document.getElementById(`htr-${id}`);
  if (!tr) return;
  tr.className = status === 'paid' ? 'hotel-row-paid' : status === 'partial' ? 'hotel-row-partial' : '';
}

async function htUploadInvoice(id, input) {
  const file = input.files[0];
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) { showToast('File must be under 8 MB', 'error'); return; }
  const reader = new FileReader();
  reader.onload = async e => {
    const base64 = e.target.result.split(',')[1];
    const res = await fetch(`/api/hotel-expenses/${id}/invoice`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoice_name: file.name, invoice_data: base64 })
    });
    if (!res.ok) { showToast('Upload failed', 'error'); return; }
    showToast('Invoice saved', 'success');
    const idx = hotelData.findIndex(r => r.id === id);
    if (idx !== -1) hotelData[idx].invoice_name = file.name;
    renderHotelTable();
  };
  reader.readAsDataURL(file);
}

async function htDeleteInvoice(id) {
  if (!confirm('Remove stored invoice?')) return;
  const res = await fetch(`/api/hotel-expenses/${id}/invoice`, { method: 'DELETE' });
  if (!res.ok) { showToast('Failed', 'error'); return; }
  showToast('Invoice removed', 'success');
  const idx = hotelData.findIndex(r => r.id === id);
  if (idx !== -1) { hotelData[idx].invoice_name = null; hotelData[idx].invoice_data = null; }
  renderHotelTable();
}

// ─── HOLIDAY REQUEST NOTIFICATIONS ───────────────────────────────────────────

async function refreshNotifBadge() {
  try {
    const [hrRes, pdRes] = await Promise.all([
      fetch('/api/holiday-requests/count'),
      fetch('/api/deals/portal-new')
    ]);
    const { count: hrCount } = hrRes.ok ? await hrRes.json() : { count: 0 };
    const pdItems = pdRes.ok ? await pdRes.json() : [];
    const total = hrCount + pdItems.length;
    const badge = document.getElementById('notifBadge');
    badge.textContent = total;
    badge.classList.toggle('hidden', total === 0);
    document.getElementById('notifBellBtn').classList.toggle('notif-has-pending', total > 0);
  } catch {}
}

function toggleNotifPanel() {
  const panel = document.getElementById('notifPanel');
  const isHidden = panel.classList.toggle('hidden');
  if (!isHidden) loadNotifPanel();
}

document.addEventListener('click', e => {
  const wrap = document.getElementById('notifBellWrap');
  if (wrap && !wrap.contains(e.target)) {
    document.getElementById('notifPanel')?.classList.add('hidden');
  }
});

async function loadNotifPanel() {
  const list = document.getElementById('notifList');
  list.innerHTML = '<div class="notif-empty">Loading…</div>';
  try {
    const [hrRes, pdRes] = await Promise.all([
      fetch('/api/holiday-requests?status=pending'),
      fetch('/api/deals/portal-new')
    ]);
    const hrItems = hrRes.ok ? await hrRes.json() : [];
    const pdItems = pdRes.ok ? await pdRes.json() : [];
    if (!hrItems.length && !pdItems.length) { list.innerHTML = '<div class="notif-empty">No pending notifications</div>'; return; }
    const dealHtml = pdItems.map(d => {
      const since = new Date(d.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      return `<div class="notif-item" id="pd-notif-${d.id}">
        <div class="notif-item-name">Deal from ${esc(d.sales_name || 'the sales team')}</div>
        <div class="notif-item-meta">${esc(d.company)} · ${mdMoney(d.amount, d.currency)} · ${since}</div>
        <div class="notif-item-actions">
          <button class="notif-approve-btn" onclick="openPortalDeal(${d.id})">Open</button>
          <button class="notif-deny-btn" onclick="dismissPortalDeal(${d.id})">Dismiss</button>
        </div>
      </div>`;
    }).join('');
    const hrHtml = hrItems.map(r => {
      const d = new Date(r.request_date);
      const dateStr = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      const typeStr = r.day_type === 'half' ? 'Half Day' : 'Full Day';
      const since = new Date(r.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      return `<div class="notif-item" id="notif-item-${r.id}">
        <div class="notif-item-name">${esc(r.employee_name)}</div>
        <div class="notif-item-meta">${dateStr} · ${typeStr} · Requested ${since}</div>
        ${r.note ? `<div class="notif-item-note">"${esc(r.note)}"</div>` : ''}
        ${currentUser.role === 'admin' ? `<label style="display:flex;align-items:center;gap:5px;font:500 11px/1 var(--font-sans);color:var(--muted);cursor:pointer;margin-top:4px">
          <input type="checkbox" id="hr-nodeduct-${r.id}" style="width:13px;height:13px;cursor:pointer">
          Don't deduct this day from salary
        </label>` : ''}
        <div class="notif-item-actions">
          <button class="notif-approve-btn" onclick="reviewHolidayRequest(${r.id},'approve')">✓ Approve</button>
          <button class="notif-deny-btn" onclick="reviewHolidayRequest(${r.id},'deny')">✕ Deny</button>
        </div>
      </div>`;
    }).join('');
    list.innerHTML = dealHtml + hrHtml;
  } catch { list.innerHTML = '<div class="notif-empty">Failed to load</div>'; }
}

// A deal the sales team added from the staff portal: open it in the tracker,
// or just mark it seen.
async function markPortalDealSeen(id) {
  await fetch(`/api/deals/${id}/seen`, { method: 'PATCH' }).catch(() => {});
  const d = typeof dealsData !== 'undefined' && dealsData.find(x => x.id === id);
  if (d) d.office_seen = true;
  document.getElementById(`pd-notif-${id}`)?.remove();
  if (!document.querySelectorAll('#notifList .notif-item').length) {
    const l = document.getElementById('notifList');
    if (l) l.innerHTML = '<div class="notif-empty">No pending notifications</div>';
  }
  refreshNotifBadge();
}
async function dismissPortalDeal(id) {
  await markPortalDealSeen(id);
  if (document.getElementById('page-deals')?.classList.contains('active')) renderDealsTable();
}
async function openPortalDeal(id) {
  document.getElementById('notifPanel')?.classList.add('hidden');
  navigate('deals');
  for (let i = 0; i < 40 && !(dealsData || []).some(x => x.id === id); i++) await new Promise(r => setTimeout(r, 100));
  if ((dealsData || []).some(x => x.id === id)) openDealModal(id);
  else markPortalDealSeen(id);
}

async function reviewHolidayRequest(id, action) {
  const noDeduct = action === 'approve' && (document.getElementById('hr-nodeduct-' + id)?.checked || false);
  const res = await fetch(`/api/holiday-requests/${id}/${action}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ no_deduction: noDeduct })
  });
  if (!res.ok) { const e = await res.json(); showToast(e.error || 'Failed', 'error'); return; }
  showToast(action === 'approve' ? 'Request approved' : 'Request denied', action === 'approve' ? 'success' : 'error');
  document.getElementById(`notif-item-${id}`)?.remove();
  const remaining = document.querySelectorAll('#notifList .notif-item').length;
  if (!remaining) document.getElementById('notifList').innerHTML = '<div class="notif-empty">No pending requests</div>';
  refreshNotifBadge();
}

// ─── COMPANY EXPENSES ─────────────────────────────────────────────────────────
let expData = [];
let _expQuarter = 'all';
let _expVat = 'all';
let _expReceiptBase64 = null;
let _expReceiptName = null;

const EXP_CATEGORY_LABEL = { office:'Office', travel:'Travel', marketing:'Marketing', software:'Software', staff:'Staff / HR', event:'Event Costs', legal:'Legal / Professional', other:'Other' };

function expQuarterOf(dateStr) {
  if (!dateStr) return null;
  const m = parseInt(String(dateStr).slice(5, 7), 10);
  if (m === 11 || m === 12 || m === 1) return 'Q1';
  if (m === 2 || m === 3 || m === 4)   return 'Q2';
  if (m === 5 || m === 6 || m === 7)   return 'Q3';
  if (m === 8 || m === 9 || m === 10)  return 'Q4';
  return null;
}

async function loadExpenses() {
  const res = await fetch('/api/expenses');
  if (!res.ok) { showToast('Failed to load expenses', 'error'); return; }
  expData = await res.json();
  renderExpPending();
  renderExpSummary();
  renderExpTable();
}

// ── Invoices waiting to be paid ─────────────────────────────────────────
function renderExpPending() {
  const listEl = document.getElementById('expPendingList');
  const countEl = document.getElementById('expPendingCount');
  if (!listEl) return;
  const pending = expData.filter(r => r.status === 'pending')
    .sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')));
  if (countEl) {
    countEl.textContent = pending.length || '';
    countEl.style.display = pending.length ? '' : 'none';
  }
  if (!pending.length) {
    listEl.innerHTML = `<div class="exp-pending-empty">
      <div class="epe-icon">✓</div>
      <div>
        <div class="epe-title">All settled — nothing waiting to be paid</div>
        <div class="epe-sub">Log an invoice you still owe with + Add Invoice, then tick it off once it's paid and it joins your expenses automatically.</div>
      </div>
    </div>`;
    return;
  }
  const todayStr = new Date().toISOString().slice(0, 10);
  const soonStr = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  listEl.innerHTML = pending.map(r => {
    const due = (r.due_date || '').slice(0, 10);
    const overdue = due && due < todayStr;
    const dueSoon = !overdue && due && due <= soonStr;
    const dueChip = due
      ? `<span class="exp-due-chip${overdue ? ' exp-due-overdue' : dueSoon ? ' exp-due-soon' : ''}">${overdue ? 'OVERDUE ' : 'DUE '}${due}</span>`
      : '';
    return `<div class="exp-pend-row">
      <button class="exp-pend-check" title="Mark as paid" onclick="markExpensePaid(${r.id})"></button>
      <div style="flex:1;min-width:0">
        <div style="font:600 13px/1.3 var(--font-sans);color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.description)}</div>
        <div style="display:flex;gap:8px;align-items:center;margin-top:4px;flex-wrap:wrap">
          <span class="badge badge-grey" style="font-size:0.62rem">${esc(EXP_CATEGORY_LABEL[r.category] || r.category)}</span>
          ${r.vat_status === 'vat' ? '<span class="badge badge-blue" style="font-size:0.62rem">VAT</span>' : ''}
          ${dueChip}
        </div>
      </div>
      <div style="font:700 13.5px/1 var(--font-mono);color:var(--text);white-space:nowrap">${expCurSymbol(r.currency)}${parseFloat(r.amount || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
      ${r.has_receipt ? `<a href="/api/expenses/${r.id}/receipt" target="_blank" class="badge badge-green" style="text-decoration:none;flex-shrink:0">📄 Invoice</a>` : ''}
      <div style="display:flex;gap:4px;flex-shrink:0">
        <button class="btn btn-ghost btn-sm" onclick="openExpModal(${r.id},'pending')">Edit</button>
        <button class="btn btn-danger btn-sm" onclick="deleteExpense(${r.id})">✕</button>
      </div>
    </div>`;
  }).join('');
}

async function markExpensePaid(id) {
  const r = expData.find(x => x.id === id);
  if (!r) return;
  if (!confirm(`Mark "${r.description}" as paid today? It will move into your expenses under today's date and quarter.`)) return;
  const res = await fetch(`/api/expenses/${id}/paid`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paid_date: new Date().toISOString().slice(0, 10) })
  });
  if (!res.ok) { showToast('Failed to mark paid', 'error'); return; }
  showToast('Paid — allocated to today\'s expenses', 'success');
  loadExpenses();
}

function setExpQuarter(btn, q) {
  _expQuarter = q;
  document.querySelectorAll('#expQFilters .deal-q-btn').forEach(b => b.classList.toggle('active', b.dataset.eq === q));
  renderExpSummary();
  renderExpTable();
}

function setExpVat(btn, v) {
  _expVat = v;
  document.querySelectorAll('#expVatFilters .deal-q-btn').forEach(b => b.classList.toggle('active', b.dataset.ev === v));
  renderExpSummary();
  renderExpTable();
}

function expFiltered() {
  return expData.filter(r => {
    if (r.status === 'pending') return false; // unpaid invoices live in their own section
    if (_expQuarter !== 'all' && expQuarterOf(r.expense_date) !== _expQuarter) return false;
    if (_expVat !== 'all' && r.vat_status !== _expVat) return false;
    return true;
  });
}

function expCurSymbol(c) {
  if (c === 'GBP') return '£';
  if (c === 'EUR') return '€';
  if (c === 'AED') return 'AED ';
  return '$';
}

function renderExpSummary() {
  const rows = expFiltered();
  const byCur = {};
  rows.forEach(r => {
    const cur = r.currency || 'GBP';
    byCur[cur] = byCur[cur] || { vat: 0, nonVat: 0, total: 0, vatPortion: 0 };
    const amt = parseFloat(r.amount) || 0;
    byCur[cur].total += amt;
    if (r.vat_status === 'vat') {
      byCur[cur].vat += amt;
      byCur[cur].vatPortion += parseFloat(r.vat_amount) || 0;
    } else {
      byCur[cur].nonVat += amt;
    }
  });
  const fmtN = n => n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const cards = Object.entries(byCur).map(([cur, s]) => `
    <div class="hotel-fin-card">
      <div class="hotel-fin-currency">${cur}</div>
      <div class="hotel-fin-row"><span class="hotel-fin-lbl">Vatable expenses</span><span class="hotel-fin-val">${expCurSymbol(cur)}${fmtN(s.vat)}</span></div>
      <div class="hotel-fin-row"><span class="hotel-fin-lbl">Of which VAT</span><span class="hotel-fin-val hotel-fin-green">${expCurSymbol(cur)}${fmtN(s.vatPortion)}</span></div>
      <div class="hotel-fin-row hotel-fin-total-row"><span class="hotel-fin-lbl">Total expenses</span><span class="hotel-fin-val hotel-fin-blue">${expCurSymbol(cur)}${fmtN(s.total)}</span></div>
    </div>`).join('');
  const qLabel = _expQuarter !== 'all' ? ` · ${_expQuarter}` : '';
  const vLabel = _expVat !== 'all' ? ` · ${_expVat === 'vat' ? 'VAT' : 'Non-VAT'}` : '';
  document.getElementById('expSummary').innerHTML = `
    <div class="hotel-fin-strip">
      ${cards || `<div class="hotel-fin-card"><div class="hotel-fin-currency">Totals${qLabel}${vLabel}</div><div class="hotel-fin-row"><span class="hotel-fin-lbl">Nothing logged for this filter yet</span></div></div>`}
      <div class="hotel-fin-card hotel-fin-card--status">
        <div class="hotel-fin-currency">Receipts${qLabel}${vLabel}</div>
        <div class="hotel-fin-row"><span class="hotel-fin-lbl">Line items</span><span class="hotel-fin-val">${rows.length}</span></div>
        <div class="hotel-fin-row"><span class="hotel-fin-lbl">With receipt</span><span class="hotel-fin-val hotel-fin-green">${rows.filter(r=>r.has_receipt).length}</span></div>
        <div class="hotel-fin-row hotel-fin-total-row"><span class="hotel-fin-lbl">Missing receipt</span><span class="hotel-fin-val hotel-fin-red">${rows.filter(r=>!r.has_receipt).length}</span></div>
      </div>
    </div>`;
}

function renderExpTable() {
  const search = (document.getElementById('expSearch')?.value || '').toLowerCase();
  const rows = expFiltered().filter(r => !search || (r.description||'').toLowerCase().includes(search) || (r.category||'').toLowerCase().includes(search));
  const tbody = document.getElementById('expTableBody');
  const empty = document.getElementById('expEmpty');
  document.getElementById('expRowCount').textContent = `${rows.length} item${rows.length !== 1 ? 's' : ''}`;
  if (!rows.length) { tbody.innerHTML = ''; empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');
  tbody.innerHTML = rows.map(r => `
    <tr>
      <td>${r.expense_date ? r.expense_date.slice(0,10) : '—'}</td>
      <td><span class="badge badge-grey">${esc(EXP_CATEGORY_LABEL[r.category] || r.category)}</span></td>
      <td>${esc(r.description)}</td>
      <td>${r.vat_status === 'vat'
        ? '<span class="badge badge-blue">VAT</span>' + (r.vat_amount != null && parseFloat(r.vat_amount) > 0 ? `<div style="font:600 10px/1 var(--font-mono);color:var(--muted);margin-top:3px">${expCurSymbol(r.currency)}${parseFloat(r.vat_amount).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2})} VAT</div>` : '')
        : '<span class="badge badge-yellow">Non-VAT</span>'}</td>
      <td style="text-align:right;font-family:var(--font-mono);font-weight:600">${expCurSymbol(r.currency)}${parseFloat(r.amount||0).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
      <td>${r.has_receipt ? `<a href="/api/expenses/${r.id}/receipt" target="_blank" class="badge badge-green" style="text-decoration:none">🧾 View</a>` : '<span style="color:var(--muted)">—</span>'}</td>
      <td style="text-align:right;white-space:nowrap">
        <button class="btn btn-ghost btn-sm" onclick="openExpModal(${r.id})">Edit</button>
        <button class="btn btn-danger btn-sm" onclick="deleteExpense(${r.id})">✕</button>
      </td>
    </tr>`).join('');
}

// VAT expenses: Amount is the gross total and the VAT portion is entered separately
function expVatToggle() {
  const isVat = document.getElementById('expVatStatus').value === 'vat';
  document.getElementById('expVatAmountRow').classList.toggle('hidden', !isVat);
  document.getElementById('expAmountLbl').textContent = isVat ? 'Total amount (inc VAT)' : 'Amount';
  if (!isVat) document.getElementById('expVatAmount').value = '';
}

let _expModalMode = 'paid'; // 'paid' = normal expense, 'pending' = invoice to pay

function openExpModal(id, mode) {
  const r = id ? expData.find(x => x.id === id) : null;
  _expModalMode = r ? (r.status === 'pending' ? 'pending' : 'paid') : (mode === 'pending' ? 'pending' : 'paid');
  const isPending = _expModalMode === 'pending';
  document.getElementById('expModalTitle').textContent = isPending
    ? (r ? 'Edit Invoice to Pay' : 'Add Invoice to Pay')
    : (r ? 'Edit Expense' : 'Add Expense');
  document.getElementById('expDateLbl').textContent = isPending ? 'Due date *' : 'Date *';
  document.getElementById('expReceiptLbl').textContent = isPending ? 'Invoice file' : 'Receipt';
  document.getElementById('expEditId').value = r ? r.id : '';
  document.getElementById('expDate').value = r
    ? ((isPending ? r.due_date : r.expense_date) || r.expense_date || '').slice(0,10)
    : today();
  document.getElementById('expCategory').value = r ? r.category : 'other';
  document.getElementById('expDescription').value = r ? r.description : '';
  document.getElementById('expAmount').value = r ? r.amount : '';
  document.getElementById('expCurrency').value = r ? (r.currency || 'GBP') : 'GBP';
  document.getElementById('expVatStatus').value = r ? r.vat_status : 'non_vat';
  document.getElementById('expVatAmount').value = r && r.vat_amount != null ? r.vat_amount : '';
  expVatToggle();
  document.getElementById('expNotes').value = r ? (r.notes || '') : '';
  document.getElementById('expReceiptFile').value = '';
  _expReceiptBase64 = null; _expReceiptName = null;
  const cur = document.getElementById('expReceiptCurrent');
  if (r && r.has_receipt) {
    cur.classList.remove('hidden');
    document.getElementById('expReceiptLink').href = `/api/expenses/${r.id}/receipt`;
    document.getElementById('expReceiptLink').textContent = r.receipt_name || 'View receipt';
  } else {
    cur.classList.add('hidden');
  }
  openModal('expModal');
}

function expReceiptPreview(input) {
  const file = input.files[0];
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) { showToast('File must be under 8 MB', 'error'); input.value = ''; return; }
  const reader = new FileReader();
  reader.onload = e => {
    _expReceiptBase64 = e.target.result.split(',')[1];
    _expReceiptName = file.name;
    showToast('Receipt ready — will attach on save', 'success');
  };
  reader.readAsDataURL(file);
}

async function expRemoveReceipt() {
  const id = document.getElementById('expEditId').value;
  if (id) {
    if (!confirm('Remove stored receipt?')) return;
    const res = await fetch(`/api/expenses/${id}/receipt`, { method: 'DELETE' });
    if (!res.ok) { showToast('Failed', 'error'); return; }
    const idx = expData.findIndex(r => r.id == id);
    if (idx !== -1) expData[idx].has_receipt = false;
  }
  document.getElementById('expReceiptCurrent').classList.add('hidden');
}

async function saveExpense() {
  const id = document.getElementById('expEditId').value;
  const isVat = document.getElementById('expVatStatus').value === 'vat';
  const isPending = _expModalMode === 'pending';
  const dateVal = document.getElementById('expDate').value;
  const payload = {
    category: document.getElementById('expCategory').value,
    description: document.getElementById('expDescription').value.trim(),
    vat_status: document.getElementById('expVatStatus').value,
    amount: parseFloat(document.getElementById('expAmount').value) || 0,
    vat_amount: isVat ? (parseFloat(document.getElementById('expVatAmount').value) || 0) : null,
    currency: document.getElementById('expCurrency').value,
    expense_date: dateVal,
    status: isPending ? 'pending' : 'paid',
    due_date: isPending ? dateVal : null,
    notes: document.getElementById('expNotes').value.trim()
  };
  if (!payload.expense_date) { showToast('Date is required', 'error'); return; }
  if (!payload.description) { showToast('Description is required', 'error'); return; }
  if (isVat && !payload.vat_amount) { showToast('Enter the VAT amount included in the total', 'error'); return; }
  if (isVat && payload.vat_amount >= payload.amount) { showToast('VAT amount must be less than the total (the total should include VAT)', 'error'); return; }
  if (!id && _expReceiptBase64) { payload.receipt_name = _expReceiptName; payload.receipt_data = _expReceiptBase64; }
  const method = id ? 'PUT' : 'POST';
  const url = id ? `/api/expenses/${id}` : '/api/expenses';
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  if (!res.ok) { const e = await res.json(); showToast(e.error || 'Save failed', 'error'); return; }
  const saved = await res.json();
  if (id && _expReceiptBase64) {
    await fetch(`/api/expenses/${id}/receipt`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receipt_name: _expReceiptName, receipt_data: _expReceiptBase64 })
    });
  }
  showToast(id ? 'Updated' : 'Added', 'success');
  closeModal('expModal');
  loadExpenses();
}

async function deleteExpense(id) {
  if (!confirm('Delete this expense?')) return;
  const res = await fetch(`/api/expenses/${id}`, { method: 'DELETE' });
  if (!res.ok) { showToast('Delete failed', 'error'); return; }
  showToast('Deleted', 'success');
  loadExpenses();
}

// ─── SUBSCRIPTIONS ────────────────────────────────────────────────────────────

const SUB_FX = { GBP: 1, USD: 0.79, AED: 1/4.67, PHP: 0.014 };
const CYCLE_MONTHS = { monthly: 1, quarterly: 3, annually: 12, one_off: 0 };
let subsData = [];
let _subCycleFilter = 'all';

function setSubFilter(cycle) {
  _subCycleFilter = cycle;
  document.querySelectorAll('#subCycleFilters .deal-q-btn').forEach(b => b.classList.toggle('active', b.dataset.cycle === cycle));
  renderSubTable();
}

function subToGBPPerMonth(s) {
  const rate = SUB_FX[s.currency] || 1;
  const months = CYCLE_MONTHS[s.billing_cycle];
  const qty = Math.max(1, parseInt(s.quantity) || 1);
  if (!months) return 0;
  return (parseFloat(s.amount) * qty * rate) / months;
}

// A subscription's cost for a year in GBP (a one-off counts once), as Subscriptions totals it
function subToGBPPerYear(s) {
  const months = CYCLE_MONTHS[s.billing_cycle];
  const qty = Math.max(1, parseInt(s.quantity) || 1);
  const once = (parseFloat(s.amount) || 0) * qty * (SUB_FX[s.currency] || 1);
  return months ? once * (12 / months) : once;
}

async function loadSubscriptions() {
  try {
    const res = await fetch('/api/subscriptions');
    subsData = await res.json();
    renderSubTotals();
    renderSubTable();
  } catch { showToast('Failed to load subscriptions', 'error'); }
}

function renderSubTotals() {
  const activeOnlyChk = document.getElementById('subActiveOnly');
  const activeOnly = !activeOnlyChk || activeOnlyChk.checked;
  let filtered = _subCycleFilter === 'all' ? subsData : subsData.filter(s => s.billing_cycle === _subCycleFilter);
  const active = activeOnly ? filtered.filter(s => s.active) : filtered;
  const perMonth = active.reduce((a, s) => a + subToGBPPerMonth(s), 0);
  const perYear = active.reduce((a, s) => a + subToGBPPerYear(s), 0);
  const tile = (label, value, sub) => `<div class="deal-stat-card"><div class="deal-stat-label">${label}</div><div class="deal-stat-value">${value}</div><div class="deal-stat-sub">${sub}</div></div>`;
  document.getElementById('subTotals').innerHTML = `
    <div class="deal-stat-cards hotel-stat-cards">
      ${tile('Cost a month', '£' + fmt(perMonth), 'In pounds, all currencies added up')}
      ${tile('Cost a year', '£' + fmt(perYear), 'If nothing changes')}
      ${tile(activeOnly ? 'Active subscriptions' : 'Subscriptions', active.length, _subCycleFilter === 'all' ? 'All billing cycles' : 'In this filter')}
    </div>`;
}

function renderSubTable() {
  const tbody = document.getElementById('subTableBody');
  const empty = document.getElementById('subEmpty');
  const count = document.getElementById('subCount');
  const activeOnlyChk = document.getElementById('subActiveOnly');
  const activeOnly = !activeOnlyChk || activeOnlyChk.checked;
  let filtered = _subCycleFilter === 'all' ? subsData : subsData.filter(s => s.billing_cycle === _subCycleFilter);
  if (activeOnly) filtered = filtered.filter(s => s.active);
  count.textContent = `${filtered.length} of ${subsData.length} subscription${subsData.length !== 1 ? 's' : ''}`;
  if (!filtered.length) { tbody.innerHTML = ''; empty.classList.remove('hidden'); return; }
  empty.classList.add('hidden');
  const symMap = { GBP:'£', USD:'$', AED:'AED ', PHP:'₱' };
  const now = new Date(); now.setHours(0,0,0,0);
  const in30 = new Date(now); in30.setDate(in30.getDate() + 30);
  tbody.innerHTML = filtered.map(s => {
    const sym = symMap[s.currency] || '';
    const qty = Math.max(1, parseInt(s.quantity) || 1);
    const unitAmt = parseFloat(s.amount);
    const totalAmt = unitAmt * qty;
    const perMonth = subToGBPPerMonth(s);
    const months = CYCLE_MONTHS[s.billing_cycle];
    const perYear = months ? perMonth * 12 : totalAmt * (SUB_FX[s.currency] || 1);
    const cycleLabel = { monthly:'Monthly', quarterly:'Quarterly', annually:'Annually', one_off:'One-Off' }[s.billing_cycle] || s.billing_cycle;
    let renewalHtml = '—';
    if (s.renewal_date) {
      const rd = new Date(s.renewal_date); rd.setHours(0,0,0,0);
      const renewalStr = rd.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
      if (rd < now) {
        renewalHtml = `<span class="sub-renewal-overdue">${renewalStr}</span>`;
      } else if (rd <= in30) {
        renewalHtml = `<span class="sub-renewal-warn">${renewalStr}</span>`;
      } else {
        renewalHtml = renewalStr;
      }
    }
    const activeDot = s.active
      ? '<span style="color:var(--success);font-size:1.1em;vertical-align:middle">●</span>'
      : '<span style="color:var(--muted);font-size:1.1em;vertical-align:middle">●</span>';
    const rowCycleClass = `sub-row-${s.billing_cycle}`;
    let nameCell = `${activeDot} ${esc(s.name)}`;
    if (!s.active) {
      const deDate = s.deactivated_at
        ? new Date(s.deactivated_at).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})
        : null;
      nameCell += `<div class="sub-inactive-tag">Inactive${deDate ? ` · since ${deDate}` : ''}</div>`;
    }
    return `<tr class="${rowCycleClass}${s.active ? '' : ' sub-inactive'}">
      <td>${nameCell}</td>
      <td>${qty > 1 ? `${sym}${fmt(unitAmt)} <span style="color:var(--muted);font-size:0.78rem">× ${qty}</span> = ${sym}${fmt(totalAmt)}` : `${sym}${fmt(unitAmt)}`}</td>
      <td>${cycleLabel}</td>
      <td>£${fmt(perMonth)}</td>
      <td>£${fmt(perYear)}</td>
      <td>${renewalHtml}</td>
      <td style="max-width:160px;white-space:normal;font-size:0.8rem;color:var(--muted)">${esc(s.notes||'')}</td>
      <td>
        <div class="sub-actions">
          <button class="sub-action-btn" title="Edit" onclick="openSubModal(${s.id})">✏️ Edit</button>
          <button class="sub-action-btn ${s.active ? 'sub-action-btn--pause' : 'sub-action-btn--play'}" title="${s.active ? 'Deactivate' : 'Activate'}" onclick="toggleSubActive(${s.id},${!s.active})">
            ${s.active ? '⏸ Deactivate' : '▶ Activate'}
          </button>
          <button class="sub-action-btn sub-action-btn--danger" title="Delete" onclick="deleteSub(${s.id})">🗑 Delete</button>
        </div>
      </td>
    </tr>`;
  }).join('');
}

function openSubModal(id) {
  document.getElementById('subEditId').value = id || '';
  document.getElementById('subModalTitle').textContent = id ? 'Edit subscription' : 'Add subscription';
  if (id) {
    const s = subsData.find(x => x.id === id);
    if (!s) return;
    document.getElementById('subName').value = s.name;
    document.getElementById('subCurrency').value = s.currency;
    document.getElementById('subAmount').value = s.amount;
    document.getElementById('subQty').value = Math.max(1, parseInt(s.quantity) || 1);
    document.getElementById('subCycle').value = s.billing_cycle;
    document.getElementById('subRenewal').value = s.renewal_date ? s.renewal_date.split('T')[0] : '';
    document.getElementById('subNotes').value = s.notes || '';
  } else {
    document.getElementById('subName').value = '';
    document.getElementById('subCurrency').value = 'GBP';
    document.getElementById('subAmount').value = '';
    document.getElementById('subQty').value = '1';
    document.getElementById('subCycle').value = 'monthly';
    document.getElementById('subRenewal').value = '';
    document.getElementById('subNotes').value = '';
  }
  openModal('subModal');
}

async function saveSub() {
  const id = document.getElementById('subEditId').value;
  const name = document.getElementById('subName').value.trim();
  if (!name) { showToast('Name is required', 'error'); return; }
  const amount = parseFloat(document.getElementById('subAmount').value);
  if (isNaN(amount) || amount < 0) { showToast('Enter a valid amount', 'error'); return; }
  const quantity = Math.max(1, parseInt(document.getElementById('subQty').value) || 1);
  const body = {
    name, vendor: '',
    currency: document.getElementById('subCurrency').value,
    amount, quantity,
    billing_cycle: document.getElementById('subCycle').value,
    renewal_date: document.getElementById('subRenewal').value || null,
    notes: document.getElementById('subNotes').value.trim()
  };
  const method = id ? 'PUT' : 'POST';
  const url = id ? `/api/subscriptions/${id}` : '/api/subscriptions';
  const res = await fetch(url, { method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
  if (!res.ok) { const e = await res.json(); showToast(e.error || 'Save failed', 'error'); return; }
  showToast(id ? 'Subscription updated' : 'Subscription added', 'success');
  closeModal('subModal');
  loadSubscriptions();
}

async function toggleSubActive(id, active) {
  const sub = subsData.find(s => s.id === id);
  if (!active && !confirm(`Deactivate "${sub ? sub.name : 'this subscription'}"? It stays on record but won't count towards your totals.`)) return;
  const res = await fetch(`/api/subscriptions/${id}/active`, { method: 'PATCH', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ active }) });
  if (!res.ok) { showToast('Update failed', 'error'); return; }
  const updated = await res.json().catch(() => null);
  const idx = subsData.findIndex(s => s.id === id);
  if (idx !== -1) {
    subsData[idx].active = active;
    subsData[idx].deactivated_at = updated ? updated.deactivated_at : (active ? null : new Date().toISOString());
  }
  showToast(active ? 'Subscription reactivated' : 'Subscription deactivated', 'success');
  renderSubTotals();
  renderSubTable();
}

async function deleteSub(id) {
  if (!confirm('Delete this subscription?')) return;
  const res = await fetch(`/api/subscriptions/${id}`, { method: 'DELETE' });
  if (!res.ok) { showToast('Delete failed', 'error'); return; }
  showToast('Subscription deleted', 'success');
  loadSubscriptions();
}

// ─── PORTFOLIO ────────────────────────────────────────────────────────────────
//
// The admin Portfolio page reads like the sales CRM's Event Performance page:
// a headline figure with a meter, a KPI row, revenue by series, then the event
// list grouped by producer team. Money here is GBP as the tracker stores it on
// portfolio_events (total_pipeline = allocated, total_won = paid).

let portfolioData = [];
let _portTeams = [];   // [{ key, name, producer, co_producer, sales, delegates, <role>_id }]
let _portYearFilter = String(new Date().getFullYear() + 1); // default to next year (2027)
let _portExtraYears = new Set();
let _portSearch = '';

// The 2027 programme, as /api/programme/2027 last reported it. Nothing in it
// is applied by reading it; decisions are collected here and only sent when
// the person presses Apply.
let _programme2027 = { status: 'idle', data: null, error: null };
let _programmeDecisions = {};       // key -> 'create' | 'rename' | 'skip' | 'merge' | 'leave'
// The 2027 calendar panel only helps fill the events list. While the calendar
// has events that are not in the list, a one-line notice says so and the panel
// opens from it (or from the toolbar); once it has nothing left to offer,
// neither is shown. Whether the panel is open is remembered per browser.
let _portShowProgramme = false;   // the 2027 calendar panel: opened from its strip when something needs an answer, never by itself

// How the event list at the foot of the page is laid out: a section for each producer team,
// or every event in date order with a section for each month. Remembered per browser.
let _portListView = (() => { try { return localStorage.getItem('portListView') === 'timeline' ? 'timeline' : 'team'; } catch { return 'team'; } })();
// The event list is redrawn in place: its heading stays where it was on the screen, and the
// keyboard stays on the button that was pressed
function portRedrawList(focusSel) {
  const head = () => document.querySelector('#portfolioGrid .pf-list--events .pf-list-hd');
  const was = head() ? head().getBoundingClientRect().top : null;
  renderPortfolioGrid();
  const now = head();
  if (was != null && now) {
    const by = now.getBoundingClientRect().top - was;
    let box = now.parentElement;
    while (box && box !== document.body && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    if (Math.abs(by) > 1) { if (box && box !== document.body) box.scrollTop += by; else window.scrollBy(0, by); }
  }
  const on = focusSel && document.querySelector(focusSel);
  if (on) on.focus({ preventScroll: true });
}
function setPortListView(view) {
  const v = view === 'timeline' ? 'timeline' : 'team';
  if (v === _portListView) return;
  _portListView = v;
  try { localStorage.setItem('portListView', v); } catch { /* private mode: not remembered */ }
  portRedrawList(`#portfolioGrid .pf-view-seg button[data-v="${v}"]`);
}
// The event list narrowed to one producer team ('' is every team). Pressing the team that
// is already chosen goes back to every team.
const PORT_NO_TEAM = '~none';
let _portTeamFilter = '';
function setPortTeam(key) {
  _portTeamFilter = key && key !== _portTeamFilter ? key : '';
  portRedrawList(`#portfolioGrid .pf-teams button[data-team="${CSS.escape(_portTeamFilter)}"]`);
}

const PORT_PRODUCERS = ['Gio & Karam', 'Tara & Maryam', 'Fidak', 'Santos', 'Arj & Leena'];

// Series ids match the sales CRM's events catalogue, so the two apps agree on
// which portfolio an event belongs to. The chart index is the series' hue
// (--chart-N) and follows the entity everywhere: never cycled, never repainted.
// One CFO/COO portfolio, not three. The order is the display order in every
// chart and it is the one order in which each neighbouring pair of hues stays
// apart under red-green colour blindness (validated on both card surfaces);
// every series keeps the hue it always had.
const PORT_SERIES = [
  { id: 'private-debt',       code: '01', name: 'Private Debt Fundraising Series',      short: 'Private Debt',       chart: 1 },
  { id: 'cfo-coo',            code: '02', name: 'CFO / COO Series',                     short: 'CFO / COO',          chart: 2 },
  { id: 'operational-fund',   code: '03', name: 'Operational Fund Summit Series',       short: 'Operational Fund',   chart: 7 },
  { id: 'operating-partners', code: '04', name: 'Operating Partners Conference Series', short: 'Operating Partners', chart: 5 },
  { id: 'data-tech',          code: '05', name: 'Data & Technology Forum Series',       short: 'Data & Technology',  chart: 6 },
  { id: 'sports-investing',   code: '06', name: 'Sports Investing Forum Series',        short: 'Sports Investing',   chart: 4 },
];
// Ids stored by earlier versions all fold into the one CFO/COO series.
const PORT_LEGACY_SERIES = { 'cfo-private-markets': 'cfo-coo', 'cfo-pe-debt': 'cfo-coo', 'cfo-pe': 'cfo-coo' };
function portNormaliseSeries(id) {
  if (!id) return null;
  if (PORT_SERIES_MAP[id]) return id;
  return PORT_LEGACY_SERIES[id] || null;
}
const PORT_SERIES_MAP = Object.fromEntries(PORT_SERIES.map(s => [s.id, s]));

/**
 * Series from an event's name. A port of the sales CRM's guessSeries -- the
 * rules must stay identical in both apps. Order matters; first match wins.
 * Used only when a row carries no programme key.
 */
function portGuessSeries(eventName) {
  const n = String(eventName || '').toLowerCase();
  if (n.includes('operational fund')) return 'operational-fund';
  if (n.includes('operating partners')) return 'operating-partners';
  if (n.includes('data') && (n.includes('tech') || n.includes('ai'))) return 'data-tech';
  // Every CFO/COO conference -- Private Markets, Private Equity or Private
  // Debt -- is the one CFO/COO series, and the word decides before the
  // "private debt" rule can claim a CFO/COO Private Debt event for fundraising.
  if (/\bcfo\b/.test(n) || /\bcoo\b/.test(n)) return 'cfo-coo';
  if (n.includes('sports')) return 'sports-investing';
  if (n.includes('private debt')) return 'private-debt';
  // tracker shorthand
  if (/\bops\b/.test(n)) return 'operating-partners';
  if (/\bdata\s*tech\b/.test(n)) return 'data-tech';
  if (/\bpd\b/.test(n) || n.includes('fundraising')) return 'private-debt';
  // cities hosting exactly one 2027 event
  if (n.includes('berlin')) return 'private-debt';
  if (n.includes('lux')) return 'operational-fund';
  if (n.includes('switzerland') || n.includes('zurich')) return 'cfo-coo';
  return null;
}

/** The series a row belongs to: its programme key if linked, else a guess from its name. */
function portSeriesFor(ev) {
  const items = _programme2027.data && _programme2027.data.items;
  if (ev.programme_key && items) {
    const it = items.find(i => i.programme_key === ev.programme_key);
    if (it && it.series) return portNormaliseSeries(it.series) || it.series;
  }
  return portGuessSeries(ev.name);
}

/** A row belongs to its programme year even when its date is still TBC. */
function portRowYear(ev) {
  if (ev.programme_year) return Number(ev.programme_year);
  if (ev.event_date) {
    const y = parseInt(String(ev.event_date).slice(0, 4), 10);
    if (!isNaN(y)) return y;
  }
  return null;
}

/** Whole pounds for figures and bar labels; the deals expander keeps pence. */
function fmtGBP(n) { return '£' + Math.round(Number(n) || 0).toLocaleString('en-GB'); }

function setPortYear(y) {
  _portYearFilter = y;
  renderPortfolioGrid();
}

function addPortYear() {
  const input = prompt('Enter year to add (e.g. 2028):');
  if (!input) return;
  const y = parseInt(input.trim());
  if (isNaN(y) || y < 2000 || y > 2100) { showToast('Invalid year', 'error'); return; }
  _portExtraYears.add(y);
  _portYearFilter = String(y);
  renderPortfolioGrid();
}

async function loadPortfolio() {
  try {
    const teamsRes = await fetch('/api/producer-teams').catch(() => null);
    _portTeams = teamsRes && teamsRes.ok ? await teamsRes.json() : [];
  } catch { _portTeams = []; }
  try {
    const res = await fetch('/api/portfolio-events');
    if (!res.ok) { showToast('Failed to load portfolio events', 'error'); return; }
    portfolioData = await res.json();
    if (!Array.isArray(portfolioData)) portfolioData = [];
    renderPortfolioGrid();
  } catch { showToast('Failed to load portfolio', 'error'); }
  // The series of a linked row comes from the programme, so it is fetched
  // alongside and refreshed on every reload: a row edited or deleted here
  // must not leave the panel holding a stale suggestion or row id.
  if (_programme2027.status !== 'loading') loadProgramme2027();
}

async function loadProgramme2027() {
  // Matching events to the programme is a manager's job; the accounts login only reads the Portfolio
  if (currentUser && currentUser.role === 'accounts') { _programme2027 = { status: 'ready', data: null, error: null }; return; }
  _programme2027 = { status: 'loading', data: null, error: null };
  try {
    const res = await fetch('/api/programme/2027');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    _programme2027 = { status: 'ready', data, error: null };
    // Decisions are reset when the reconcile changes underneath them.
    _programmeDecisions = {};
  } catch (e) {
    _programme2027 = { status: 'error', data: null, error: e.message || 'Could not load the programme' };
  }
  renderPortfolioGrid();
}

function portFilterCards(q) {
  _portSearch = (q || '').toLowerCase().trim();
  document.querySelectorAll('#portfolioGrid .pec-card').forEach(c => {
    const hay = c.dataset.name || '';
    c.style.display = !_portSearch || hay.includes(_portSearch) ? '' : 'none';
  });
  // A team with nothing showing hides its header too.
  document.querySelectorAll('#portfolioGrid .pf-group').forEach(g => {
    const any = [...g.querySelectorAll('.pec-card')].some(c => c.style.display !== 'none');
    g.style.display = any || !_portSearch ? '' : 'none';
  });
}

function togglePortfolioProgramme(bringIntoView) {
  _portShowProgramme = !_portShowProgramme;
  renderPortfolioGrid();
  if (_portShowProgramme && bringIntoView) document.getElementById('pfProgramme')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

// What the 2027 calendar still needs from a person, from the last check.
function programmePending() {
  const p = _programme2027;
  if (p.status !== 'ready' || !p.data) return null;
  const c = p.data.counts || {};
  const suggested = c.suggested || 0, missing = c.missing || 0, duplicates = c.duplicates || 0;
  return { suggested, missing, duplicates, total: suggested + missing + duplicates };
}

// The panel folded to one line: shown only while something needs deciding.
function renderProgrammeNotice() {
  const p = _programme2027;
  if (p.status === 'error') {
    return `<div class="pf-prog-notice" id="pfCalStrip"><span class="pf-prog-dot pf-prog-dot--missing"></span><span>The 2027 calendar could not be checked: ${esc(p.error || '')}</span><button class="btn btn-ghost btn-sm" onclick="loadProgramme2027()">Retry</button></div>`;
  }
  const pend = programmePending();
  if (!pend || !pend.total) return '';
  const parts = [
    pend.missing ? `${pend.missing} event${pend.missing === 1 ? ' is' : 's are'} not in your list yet` : '',
    pend.suggested ? `${pend.suggested} may already be in your list under another name` : '',
    pend.duplicates ? `${pend.duplicates} older entr${pend.duplicates === 1 ? 'y looks' : 'ies look'} like ${pend.duplicates === 1 ? 'an event' : 'events'} you already have` : '',
  ].filter(Boolean).join(' · ');
  return `<div class="pf-prog-notice" id="pfCalStrip"><span class="pf-prog-dot pf-prog-dot--suggested"></span><span><b>2027 calendar</b> · ${parts}</span><button class="btn btn-ghost btn-sm" onclick="togglePortfolioProgramme()">Review</button></div>`;
}

// Dates and names the list took from the confirmed calendar since anyone last looked: said once, then put away
function renderConfirmedDatesNote() {
  const data = _programme2027.status === 'ready' ? _programme2027.data : null;
  const ups = ((data && data.date_updates) || []).filter(u => u && (u.to || u.was || u.hotels));
  if (!ups.length) return '';
  const when = x => fmtEventDate({ event_date: x && x.date, date_tbc: x && x.tbc, programme_year: data.year }, { long: true });
  const rows = ups.map(u => {
    const renamed = u.was ? ` <span class="pf-dates-was">(was ${esc(u.was)})</span>` : '';
    const dated = u.to ? ` is now ${esc(when(u.to))} <span class="pf-dates-was">(was ${esc(when(u.from))})</span>` : '';
    // the same event's rows on the Hotels page took the new name as well
    const hotels = u.hotels ? ` <span class="pf-dates-was">· ${u.was && !u.hotels_only ? 'on the Hotels page too' : 'renamed on the Hotels page'}</span>` : '';
    return `<li><b>${esc(u.name)}</b>${renamed}${dated}${hotels}</li>`;
  }).join('');
  const dates = ups.filter(u => u.to).length, names = ups.filter(u => u.was).length;
  const count = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
  const what = dates && names ? count(ups.length, 'event', 'events') : names ? count(names, 'name', 'names') : count(dates, 'date', 'dates');
  return `<div class="pf-prog-notice pf-dates-note" id="pfDatesNote"><span class="pf-prog-dot pf-prog-dot--linked"></span>` +
    `<div class="pf-dates-body"><b>${what} updated from your confirmed 2027 calendar</b><ul>${rows}</ul></div>` +
    `<button class="btn btn-ghost btn-sm" onclick="dismissConfirmedDates()">OK</button></div>`;
}
async function dismissConfirmedDates() {
  if (_programme2027.data) _programme2027.data.date_updates = [];
  renderPortfolioGrid();
  try { await fetch('/api/programme/2027/dates-seen', { method: 'POST' }); } catch { /* it is shown again next time: no harm */ }
}

// Events still ahead with no confirmed day: said in one quiet line above the list, so none
// sits there undated without anyone noticing. With every date in, the line is not there.
function renderUndatedNote(events) {
  const now = new Date(), curYear = now.getFullYear(), curMonth = `${curYear}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const ahead = e => (e.event_date && e.date_tbc === 'day')
    ? String(e.event_date).slice(0, 7) >= curMonth            // month known: still to come, or this month
    : (portRowYear(e) || curYear) >= curYear;                 // no date at all: filed under this year or later
  const undated = events.filter(e => (!e.event_date || e.date_tbc) && ahead(e))
    .sort((a, b) => String(a.event_date || '9999').localeCompare(String(b.event_date || '9999')) || String(a.name).localeCompare(String(b.name)));
  if (!undated.length) return '';
  const canEdit = !!currentUser && ['admin', 'manager'].includes(currentUser.role);
  const SHOWN = 8;
  const rows = undated.slice(0, SHOWN).map(e =>
    `<li>${canEdit ? `<button type="button" class="pf-text-btn pf-undated-name" onclick="openPortfolioModal(${e.id})">${esc(e.name)}</button>` : `<b>${esc(e.name)}</b>`} <span class="pf-dates-was">${esc(fmtEventDate(e, { long: true }))}</span></li>`).join('');
  const more = undated.length > SHOWN ? `<li class="pf-dates-was">and ${undated.length - SHOWN} more, marked TBC in the list below</li>` : '';
  return `<div class="pf-prog-notice pf-dates-note" id="pfUndatedNote"><span class="pf-prog-dot pf-prog-dot--suggested"></span>` +
    `<div class="pf-dates-body"><b>${undated.length === 1 ? '1 event has' : `${undated.length} events have`} no confirmed date yet</b>${canEdit ? ' · click a name to set it' : ''}<ul>${rows}${more}</ul></div></div>`;
}

// Calendar events left out of the list on purpose: one quiet line under the list, in case one is wanted after all
function renderLeftOutLine() {
  const pend = programmePending();
  const out = programmeOpenItems().filter(it => it.left_out).length;
  if (_portShowProgramme || !out || (pend && pend.total)) return '';
  return `<p class="pf-left-out" id="pfLeftOut">${out === 1 ? '1 event' : `${out} events`} from the 2027 calendar ${out === 1 ? 'is' : 'are'} left out of your list. ` +
    `<button type="button" class="pf-text-btn" onclick="togglePortfolioProgramme(true)">Show ${out === 1 ? 'it' : 'them'}</button></p>`;
}

function renderPortfolioGrid() {
  const grid  = document.getElementById('portfolioGrid');
  const empty = document.getElementById('portfolioEmpty');
  if (!grid) return;

  // Year tabs: always this year and next, plus any year a row belongs to.
  const curYear = new Date().getFullYear();
  const yearsSet = new Set([curYear, curYear + 1]);
  portfolioData.forEach(e => { const y = portRowYear(e); if (y) yearsSet.add(y); });
  _portExtraYears.forEach(y => yearsSet.add(y));
  const years = [...yearsSet].sort((a, b) => b - a);
  if (_portYearFilter !== 'all' && !years.includes(parseInt(_portYearFilter))) _portYearFilter = String(years[0] || curYear);

  const filtered = _portYearFilter === 'all'
    ? portfolioData
    : portfolioData.filter(e => (portRowYear(e) || curYear) === parseInt(_portYearFilter));

  const yearLabel = _portYearFilter === 'all' ? 'All years' : `${_portYearFilter} programme`;

  const toolbarHtml =
    `<div class="deal-filter-card" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px">` +
      `<div class="deal-q-filters">` +
        years.map(y => `<button class="deal-q-btn${_portYearFilter === String(y) ? ' active' : ''}" onclick="setPortYear('${y}')">${y}</button>`).join('') +
        `<button class="deal-q-btn${_portYearFilter === 'all' ? ' active' : ''}" onclick="setPortYear('all')">All</button>` +
        `<button class="deal-q-btn" onclick="addPortYear()" title="Add year">+</button>` +
      `</div>` +
      `<input class="port-search" id="portSearch" style="width:260px" placeholder="Search events, cities, teams" oninput="portFilterCards(this.value)" value="${esc(_portSearch)}">` +
      `<span style="flex:1"></span>` +
      `<button class="btn btn-ghost btn-sm" onclick="openPortTeamModal(null)">+ New team</button>` +
      `<button class="btn btn-primary btn-sm" onclick="openPortfolioModal()">+ Add event</button>` +
    `</div>`;

  // Nothing left on the calendar to add or confirm: no panel, no strip, just the events list
  const programmeHtml = renderConfirmedDatesNote() + (_portShowProgramme && programmeOpenItems().length ? renderProgrammePanel() : renderProgrammeNotice());
  const leftOutHtml = renderLeftOutLine();

  const teamsWithoutEvents = _portTeams.filter(t => !portfolioData.some(e => portGroupKey(e.producer) === t.key));
  if (!filtered.length) {
    const teamsHtml = teamsWithoutEvents.length
      ? `<section class="pf-list"><div class="pf-list-hd"><h2 class="pf-panel-title">Teams</h2><span class="pf-panel-aside">${teamsWithoutEvents.length} new team${teamsWithoutEvents.length === 1 ? '' : 's'}</span></div>` +
        teamsWithoutEvents.map(t => `<div class="pf-group" data-producer="${esc(t.name.toLowerCase())}"><div class="pf-group-hd"><span class="pf-group-name">${esc(t.name)}</span><span class="pf-group-n">New team · no events yet</span></div>${renderGroupTeam(t.name)}<div class="pf-group-empty">Add an event and choose this team as its producer group. <button type="button" class="btn btn-ghost btn-sm" onclick="openPortAssign(${esc(JSON.stringify(t.name))})">+ Add events</button></div></div>`).join('') + `</section>`
      : '';
    grid.innerHTML = toolbarHtml + programmeHtml + teamsHtml + leftOutHtml;
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');

  // ── Roll-ups ──
  const num = (v) => parseFloat(v) || 0;
  const allocated   = filtered.reduce((a, e) => a + num(e.total_pipeline), 0);
  const paid        = filtered.reduce((a, e) => a + num(e.total_won), 0);
  // What is owed includes VAT, as what has been paid does: the deals plus their VAT, less payments
  const due         = allocated + filtered.reduce((a, e) => a + num(e.total_vat), 0);
  const outstanding = Math.max(0, due - paid);
  const deals       = filtered.reduce((a, e) => a + (parseInt(e.deal_count) || 0), 0);
  const collectPct  = due > 0 ? Math.min(100, Math.round(paid / due * 100)) : 0;
  const meterPct    = due > 0 ? Math.min(100, paid / due * 100) : 0;

  const heroHtml =
    `<section class="pf-panel pf-hero">
      <p class="pf-eyebrow">${esc(yearLabel)} · deals won to date</p>
      <div class="pf-hero-row">
        <p class="pf-hero-fig">${fmtGBP(allocated)}</p>
        <p class="pf-hero-sub">of which <b>${fmtGBP(paid)}</b> paid</p>
      </div>
      <div class="pf-meter" role="img" aria-label="${collectPct}% of deals won is paid"><div class="pf-meter-fill pf-anim" data-pct="${meterPct}"></div></div>
      <p class="pf-hero-note">${allocated > 0
        ? `<b>${collectPct}%</b> collected · ${fmtGBP(outstanding)} outstanding, inc VAT, across ${filtered.length} event${filtered.length === 1 ? '' : 's'}`
        : `No deals won yet across ${filtered.length} event${filtered.length === 1 ? '' : 's'}`}</p>
    </section>`;

  const kpi = (label, value, sub, tone) =>
    `<div class="dss-card dss-card--${tone}"><div class="dss-label">${label}</div><div class="dss-value">${value}</div><div class="pf-kpi-sub">${sub}</div></div>`;
  const kpiHtml =
    `<div class="pf-kpis">` +
      kpi('Events', filtered.length, `${deals} deal${deals === 1 ? '' : 's'} won`, 'neutral') +
      kpi('Deals won', fmtGBP(allocated), 'sponsor deals won for these events', 'accent') +
      kpi('Paid', fmtGBP(paid), 'invoiced and received', 'ok') +
      kpi('Outstanding', fmtGBP(outstanding), outstanding > 0 ? 'won, not yet paid, inc VAT' : 'nothing owed', outstanding > 0 ? 'warn' : 'neutral') +
      kpi('Collected', `${collectPct}%`, allocated > 0 ? 'of deals won is paid, with VAT' : 'no deals won yet', 'neutral') +
    `</div>`;

  // ── Revenue by portfolio ──
  const bySeries = new Map();
  filtered.forEach(e => {
    const id = portSeriesFor(e) || 'unassigned';
    if (!bySeries.has(id)) bySeries.set(id, { id, allocated: 0, paid: 0, vat: 0, events: 0, deals: 0, list: [], target: 0, withTarget: 0, wonTargeted: 0 });
    const b = bySeries.get(id);
    // The series is measured against its events' targets, counting deals for those events only
    if (num(e.revenue_target) > 0) { b.target += num(e.revenue_target); b.withTarget += 1; b.wonTargeted += num(e.total_pipeline); }
    b.allocated += num(e.total_pipeline); b.paid += num(e.total_won); b.vat += num(e.total_vat); b.events += 1; b.deals += parseInt(e.deal_count) || 0;
    b.list.push(e);
  });
  const seriesRows = [
    ...PORT_SERIES.filter(s => bySeries.has(s.id)).map(s => ({ ...bySeries.get(s.id), short: s.short, name: s.name, color: `var(--chart-${s.chart})` })),
    ...(bySeries.has('unassigned') ? [{ ...bySeries.get('unassigned'), short: 'Unassigned', name: 'No series yet', color: 'var(--dim)' }] : []),
  ];
  const seriesHtml =
    `<section class="pf-panel">
      <div class="pf-panel-hd">
        <div>
          <h2 class="pf-panel-title">Revenue by series</h2>
          <p class="pf-panel-desc">What each programme series has brought in: the sponsor deals won for its events, how much of it is paid, and what is still owed. Click a series to see each event.</p>
        </div>
        <p class="pf-panel-aside">Amounts in GBP</p>
      </div>
      ${seriesRows.length ? `<div class="pf-st">
        <div class="pf-st-row pf-st-head"><span>Series</span><span>Events</span><span>Deals won</span><span>Paid</span><span>Owed inc VAT</span><span>Target</span></div>
        ${seriesRows.map(r => {
          // Its events, biggest first, each with the same figures; the row opens to show them
          const evs = [...r.list].sort((a, b) => num(b.total_pipeline) - num(a.total_pipeline) || String(a.name).localeCompare(String(b.name)));
          const open = _pfOpenSeries.has(r.id);
          return `<div class="pf-st-group${open ? ' open' : ''}" data-series="${esc(r.id)}">
            <button type="button" class="pf-st-row pf-st-toggle" onclick="pfToggleSeries(this)" aria-expanded="${open}">
              <span class="pf-st-name"><span class="pf-st-chev">${PF_ICON_CHEV}</span><span class="pf-chip" style="background:${r.color}"></span><span><b>${esc(r.short)}</b>${r.name && r.name !== r.short ? `<small>${esc(r.name)}</small>` : ''}</span></span>
              <span class="pf-st-num" data-l="Events">${r.events}<small>${r.deals} deal${r.deals === 1 ? '' : 's'}</small></span>
              ${pfMoneyCells(r.allocated, r.paid, true, r.vat)}
              ${pfTargetCell(r.wonTargeted, r.target, { note: r.withTarget && r.withTarget < r.events ? `${r.withTarget} of ${r.events} events have a target` : '' })}
            </button>
            <div class="pf-st-sub">${evs.map(e => {
              const n = parseInt(e.deal_count) || 0;
              const cells = `<span class="pf-st-name">${n ? `<span class="pf-st-chev">${PF_ICON_CHEV}</span>` : '<span class="pf-st-chev-gap"></span>'}<span><b>${esc(e.name)}</b><small>${esc([fmtEventDate(e, { long: true }), e.location].filter(Boolean).join(' · '))}</small></span></span>
                <span class="pf-st-num" data-l="Deals">${n}<small>deal${n === 1 ? '' : 's'}</small></span>
                ${pfMoneyCells(num(e.total_pipeline), num(e.total_won), false, num(e.total_vat))}
                ${pfTargetCell(num(e.total_pipeline), num(e.revenue_target), { eventId: e.id, name: e.name })}`;
              return n
                ? `<div class="pf-st-evgroup" data-event="${e.id}"><button type="button" class="pf-st-row pf-st-ev pf-st-toggle" onclick="pfToggleEventDeals(this, ${e.id})" aria-expanded="false">${cells}</button><div class="pf-st-deals"></div></div>`
                : `<div class="pf-st-row pf-st-ev">${cells}</div>`;
            }).join('')}</div>
          </div>`;
        }).join('')}
      </div>` : '<div class="pf-empty">No deals won yet.</div>'}
    </section>`;

  // ── Event list by producer team ──
  const producerRank = (p) => { const i = PORT_PRODUCERS.map(portGroupKey).indexOf(portGroupKey(p)); return i === -1 ? PORT_PRODUCERS.length : i; };
  // The teams as pills, to show one team's events at a time (in either layout)
  const teamKeyOf = e => (e.producer ? portGroupKey(e.producer) : PORT_NO_TEAM);
  const teamPills = new Map();
  filtered.forEach(e => {
    const k = teamKeyOf(e);
    if (!teamPills.has(k)) teamPills.set(k, { key: k, name: e.producer || 'Other events', n: 0 });
    teamPills.get(k).n++;
  });
  _portTeams.filter(t => !teamPills.has(t.key) && !portfolioData.some(e => portGroupKey(e.producer) === t.key)).forEach(t => teamPills.set(t.key, { key: t.key, name: t.name, n: 0 }));
  if (_portTeamFilter && !teamPills.has(_portTeamFilter)) _portTeamFilter = '';
  const pills = [...teamPills.values()].sort((a, b) => (a.key === PORT_NO_TEAM) - (b.key === PORT_NO_TEAM) || producerRank(a.name) - producerRank(b.name) || a.name.localeCompare(b.name));
  const listed = _portTeamFilter ? filtered.filter(e => teamKeyOf(e) === _portTeamFilter) : filtered;
  const teamPillsHtml = pills.length > 1 ? `<div class="pf-teams" role="group" aria-label="Show one team's events">
          ${[{ key: '', name: 'All teams', n: filtered.length }, ...pills].map(t => `<button type="button" class="emp-chip${_portTeamFilter === t.key ? ' active' : ''}" data-team="${esc(t.key)}" aria-pressed="${_portTeamFilter === t.key}" onclick="setPortTeam(this.dataset.team)">${esc(t.name)}<span>${t.n}</span></button>`).join('')}
        </div>` : '';
  const byProducer = new Map();
  listed.forEach(e => {
    const k = e.producer || '';
    if (!byProducer.has(k)) byProducer.set(k, []);
    byProducer.get(k).push(e);
  });
  const producers = [...byProducer.keys()].sort((a, b) => {
    if (!a) return 1; if (!b) return -1;
    return producerRank(a) - producerRank(b) || a.localeCompare(b);
  });
  // Teams with no events anywhere yet (just created) still get a place in the list
  const listedKeys = new Set(producers.map(portGroupKey));
  const newTeams = _portTeams
    .filter(t => !listedKeys.has(t.key) && !portfolioData.some(e => portGroupKey(e.producer) === t.key))
    .filter(t => !_portTeamFilter || t.key === _portTeamFilter)
    .sort((a, b) => a.name.localeCompare(b.name));
  // Dated first, soonest first; a month with the day TBC keeps its month;
  // no date at all goes last.
  const byDate = (a, b) => {
    const ad = a.event_date && a.date_tbc !== 'date' ? String(a.event_date).slice(0, 10) : '';
    const bd = b.event_date && b.date_tbc !== 'date' ? String(b.event_date).slice(0, 10) : '';
    if (!ad && !bd) return String(a.name).localeCompare(String(b.name));
    if (!ad) return 1;
    if (!bd) return -1;
    return ad.localeCompare(bd) || String(a.name).localeCompare(String(b.name));
  };
  const groupTotal = evs => {
    const a = evs.reduce((t, e) => t + num(e.total_pipeline), 0), pd = evs.reduce((t, e) => t + num(e.total_won), 0);
    const v = evs.reduce((t, e) => t + num(e.total_vat), 0);
    return `<span class="pf-group-total"><small>Deals won</small> ${fmtGBP(a)} <small>· Paid</small> ${fmtGBP(pd)} <small>· Owed</small> ${fmtGBP(Math.max(0, a + v - pd))}</span>`;
  };
  const count = n => `${n} event${n === 1 ? '' : 's'}`;
  const teamGroups = () => producers.map(p => {
    const evs = byProducer.get(p).sort(byDate);
    return `<div class="pf-group" data-producer="${esc(p.toLowerCase())}">
          <div class="pf-group-hd">
            <span class="pf-group-name">${p ? esc(p) : 'Other events'}</span>
            <span class="pf-group-n">${count(evs.length)}</span>
            ${groupTotal(evs)}
          </div>
          ${p ? renderGroupTeam(p) : ''}
          ${evs.map(e => renderPortfolioEventCard(e)).join('')}
        </div>`;
  }).join('');
  // In date order: a section for each month, soonest first. An event whose day is still to be
  // confirmed keeps its month, after that month's dated events; one with no date goes last.
  const monthGroups = () => {
    const monthOf = e => (e.event_date && e.date_tbc !== 'date' ? String(e.event_date).slice(0, 7) : '');
    const day = e => String(e.event_date || '').slice(0, 10);
    const inOrder = [...listed].sort((a, b) => {
      const am = monthOf(a), bm = monthOf(b);
      if (am !== bm) return !am ? 1 : !bm ? -1 : am.localeCompare(bm);
      return ((a.date_tbc === 'day' ? 1 : 0) - (b.date_tbc === 'day' ? 1 : 0)) || day(a).localeCompare(day(b)) || String(a.name).localeCompare(String(b.name));
    });
    const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    // (the first event still to come, when some have already been: it shows where the year has got to)
    const exact = e => !!e.event_date && !e.date_tbc;
    const next = inOrder.some(e => exact(e) && day(e) < today) ? inOrder.find(e => exact(e) && day(e) >= today) : null;
    const months = [];
    inOrder.forEach(e => { const k = monthOf(e); if (!months.length || months[months.length - 1].key !== k) months.push({ key: k, evs: [] }); months[months.length - 1].evs.push(e); });
    return months.map(g => `<div class="pf-group pf-group--month" data-month="${esc(g.key || 'tbc')}">
          <div class="pf-group-hd">
            <span class="pf-group-name">${g.key ? `${MONTHS[parseInt(g.key.slice(5, 7), 10)]} ${g.key.slice(0, 4)}` : 'Date to be confirmed'}</span>
            <span class="pf-group-n">${count(g.evs.length)}</span>
            ${groupTotal(g.evs)}
          </div>
          ${g.evs.map(e => renderPortfolioEventCard(e, { timeline: true, next: !!next && e.id === next.id })).join('')}
        </div>`).join('');
  };
  const timeline = _portListView === 'timeline';
  const listHtml =
    `<section class="pf-list pf-list--events${timeline ? ' pf-list--timeline' : ''}">
      <div class="pf-list-hd${teamPillsHtml ? ' has-teams' : ''}">
        <h2 class="pf-panel-title">${timeline ? 'Events in date order' : 'Events by producer team'}</h2>
        ${teamPillsHtml}
        <span class="pf-panel-aside">${_portTeamFilter ? `${listed.length} of ${count(filtered.length)}` : count(filtered.length)} · see each event's deals under Revenue by series</span>
        <div class="emp-seg pf-view-seg" role="group" aria-label="How the events are listed">
          <button type="button" data-v="team" class="${timeline ? '' : 'active'}" aria-pressed="${!timeline}" onclick="setPortListView('team')">By producer team</button>
          <button type="button" data-v="timeline" class="${timeline ? 'active' : ''}" aria-pressed="${timeline}" onclick="setPortListView('timeline')">In date order</button>
        </div>
      </div>
      ${timeline ? monthGroups() : teamGroups()}
      ${newTeams.map(t => `<div class="pf-group" data-producer="${esc(t.name.toLowerCase())}">
          <div class="pf-group-hd">
            <span class="pf-group-name">${esc(t.name)}</span>
            <span class="pf-group-n">New team · no events yet</span>
          </div>
          ${renderGroupTeam(t.name)}
          <div class="pf-group-empty">Add an event and choose this team as its producer group.
            <button type="button" class="btn btn-ghost btn-sm" onclick="openPortAssign(${esc(JSON.stringify(t.name))})">+ Add events</button></div>
        </div>`).join('')}
    </section>`;

  grid.innerHTML = toolbarHtml + heroHtml + kpiHtml + seriesHtml + programmeHtml + renderUndatedNote(filtered) + listHtml + leftOutHtml;

  // Bars grow in after paint.
  requestAnimationFrame(() => setTimeout(() => {
    grid.querySelectorAll('.pf-anim').forEach(b => { b.style.width = Math.max(b.dataset.pct > 0 ? 1.5 : 0, Number(b.dataset.pct) || 0) + '%'; });
  }, 40));

  if (_portSearch) portFilterCards(_portSearch);
}

// ── Producer teams ──
// Each producer group (the producer label on events, e.g. "GIO & KARAM") has
// a producer, co-producer, sales and delegates person. Their team shows on the
// group's header in the event list, and is the team of every event in the
// group. `dept` picks the department whose staff are offered first.
const PORT_TEAM_ROLES = [
  { key: 'producer',    label: 'Producer',    dept: /produc/i },
  { key: 'co_producer', label: 'Co-producer', dept: /produc/i },
  { key: 'sales',       label: 'Sales',       dept: /sales/i },
  { key: 'delegates',   label: 'Delegates',   dept: /delegat/i },
];
const PORT_TEAM_OUTSIDE = 'outside';
const PORT_TEAM_NEW = '__new__';
const portGroupKey = name => String(name || '').trim().replace(/\s+/g, ' ').toUpperCase();

function portTeamFor(groupName) {
  const k = portGroupKey(groupName);
  return k ? _portTeams.find(t => t.key === k) || null : null;
}

// The team line on a producer group's header.
function renderGroupTeam(groupName) {
  const t = portTeamFor(groupName);
  const people = PORT_TEAM_ROLES.map(r => {
    const name = t && t[r.key];
    if (!name) return '';
    const id = t[`${r.key}_id`];
    const nameHtml = id
      ? `<button type="button" class="pf-gt-name emp-link" onclick="openEmployeeProfile(${Number(id)})">${esc(name)}</button>`
      : `<span class="pf-gt-name">${esc(name)}</span>`;
    return `<span class="pf-gt-person"><span class="pf-gt-role">${r.label}</span>${nameHtml}${id && t[`${r.key}_active`] === false ? '<span class="pf-team-tag">left</span>' : ''}</span>`;
  }).filter(Boolean);
  const btn = `<button type="button" class="btn btn-ghost btn-sm pf-gt-edit" onclick="openPortAssign(${esc(JSON.stringify(groupName))})">+ Add events</button>` +
    `<button type="button" class="btn btn-ghost btn-sm" onclick="openPortTeamModal(${esc(JSON.stringify(groupName))})">${t ? 'Edit team' : 'Set team'}</button>`;
  return `<div class="pf-gt">${people.length ? people.join('') : '<span class="pf-gt-none">No team set</span>'}${btn}</div>`;
}

// Producer groups the event form offers: every group on an event or with a
// team (the usual ones only when there are none yet, so a renamed group does
// not come back), one entry per group whatever the casing.
function portProducerOptions(current) {
  const seen = new Map();
  const add = n => { const k = portGroupKey(n); if (k && !seen.has(k)) seen.set(k, String(n).trim()); };
  portfolioData.forEach(e => add(e.producer));
  _portTeams.forEach(t => add(t.name));
  if (!seen.size) PORT_PRODUCERS.forEach(add);
  if (current) add(current);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

let _portTeamStaff = [];

// One role's picker: that department's staff first, then everyone else, then
// "someone outside the company". A saved person who has since left stays
// selectable so the record is not silently changed.
function portTeamFillPicker(role, team) {
  const sel = document.getElementById(`portTeam_${role.key}_sel`);
  const other = document.getElementById(`portTeam_${role.key}`);
  const savedId = team && team[`${role.key}_id`] ? Number(team[`${role.key}_id`]) : null;
  const savedName = team && team[role.key] ? team[role.key] : '';
  const staff = _portTeamStaff.filter(e => e.active || e.id === savedId);
  const inDept = staff.filter(e => role.dept.test(e.department || ''));
  const rest = staff.filter(e => !role.dept.test(e.department || ''));
  const opt = e => `<option value="${e.id}">${esc(e.name)}${e.active ? '' : ' (left)'}${e.department && !role.dept.test(e.department) ? ` · ${esc(e.department)}` : ''}</option>`;
  const deptNames = [...new Set(inDept.map(e => e.department))].join(' / ');
  sel.innerHTML = '<option value="">Nobody yet</option>' +
    (inDept.length ? `<optgroup label="${esc(deptNames)} team">${inDept.map(opt).join('')}</optgroup>` : '') +
    (rest.length ? `<optgroup label="${inDept.length ? 'Everyone else' : 'Staff'}">${rest.map(opt).join('')}</optgroup>` : '') +
    `<option value="${PORT_TEAM_NEW}">+ Add a new staff member…</option>` +
    `<option value="${PORT_TEAM_OUTSIDE}">Someone outside the company…</option>`;
  if (savedId) sel.value = String(savedId);
  else if (savedName) sel.value = PORT_TEAM_OUTSIDE;
  else sel.value = '';
  sel.dataset.prev = sel.value;
  other.value = savedId ? '' : savedName;
  other.classList.toggle('hidden', sel.value !== PORT_TEAM_OUTSIDE);
}

function portTeamPick(roleKey) {
  const sel = document.getElementById(`portTeam_${roleKey}_sel`);
  const other = document.getElementById(`portTeam_${roleKey}`);
  if (sel.value === PORT_TEAM_NEW) {
    // Hand over to the add-staff form; keep the previous choice until someone is added
    sel.value = sel.dataset.prev || '';
    openPortStaffModal(roleKey);
    return;
  }
  sel.dataset.prev = sel.value;
  const outside = sel.value === PORT_TEAM_OUTSIDE;
  other.classList.toggle('hidden', !outside);
  if (outside) other.focus();
  portTeamAutoName();
}

async function openPortTeamModal(groupName) {
  const creating = !groupName;
  const t = creating ? {} : (portTeamFor(groupName) || {});
  const n = creating ? 0 : portfolioData.filter(e => portGroupKey(e.producer) === portGroupKey(groupName)).length;
  document.getElementById('portTeamSeries').value = creating ? '' : groupName;
  document.getElementById('portTeamTitle').textContent = creating ? 'New team' : `${groupName} team`;
  document.getElementById('portTeamSub').textContent = creating
    ? 'Pick who is on it. The name fills in from the producer and co-producer.'
    : `${n} event${n === 1 ? '' : 's'} in this group`;
  document.getElementById('portTeamSave').textContent = creating ? 'Create team' : 'Save team';
  // A team with no events can be removed (a typo, or one that was never used)
  document.getElementById('portTeamRemove').classList.toggle('hidden', creating || n > 0 || !portTeamFor(groupName));
  const nameEl = document.getElementById('portTeamName');
  nameEl.value = creating ? '' : groupName;
  delete nameEl.dataset.touched;
  document.getElementById('portTeamNameHint').textContent = '';
  try {
    const res = await fetch('/api/employees/all');
    _portTeamStaff = res.ok ? await res.json() : [];
  } catch { _portTeamStaff = []; }
  _portTeamStaff.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  PORT_TEAM_ROLES.forEach(r => portTeamFillPicker(r, t));
  openModal('portTeamModal');
  document.getElementById('portTeam_producer_sel').focus();
}

// The person's short name for the group label: first name, upper-cased.
function portTeamShort(roleKey) {
  const sel = document.getElementById(`portTeam_${roleKey}_sel`);
  if (!sel || !sel.value) return '';
  const full = sel.value === PORT_TEAM_OUTSIDE
    ? document.getElementById(`portTeam_${roleKey}`).value
    : (_portTeamStaff.find(e => String(e.id) === sel.value) || {}).name;
  return String(full || '').trim().split(/\s+/)[0].toUpperCase();
}

// Changing the producer or co-producer suggests a new group name (unless the
// name was typed by hand), and says what a rename does.
function portTeamAutoName() {
  const nameEl = document.getElementById('portTeamName');
  const old = document.getElementById('portTeamSeries').value;
  if (!nameEl.dataset.touched) {
    const parts = [portTeamShort('producer'), portTeamShort('co_producer')].filter(Boolean);
    if (parts.length) nameEl.value = parts.join(' & ');
  }
  const hint = document.getElementById('portTeamNameHint');
  const n = portfolioData.filter(e => portGroupKey(e.producer) === portGroupKey(old)).length;
  hint.textContent = old && portGroupKey(nameEl.value) && portGroupKey(nameEl.value) !== portGroupKey(old)
    ? `Renames ${old} to ${nameEl.value.trim()} on ${n} event${n === 1 ? '' : 's'}.` : '';
}

async function savePortTeam() {
  const oldName = document.getElementById('portTeamSeries').value;
  const name = document.getElementById('portTeamName').value.trim();
  if (!name) { showToast('Give the group a name', 'error'); return; }
  const body = { old_name: oldName, name };
  if (!oldName) body.create = true;
  for (const r of PORT_TEAM_ROLES) {
    const v = document.getElementById(`portTeam_${r.key}_sel`).value;
    if (v === PORT_TEAM_OUTSIDE) {
      const name = document.getElementById(`portTeam_${r.key}`).value.trim();
      if (!name) { showToast(`Type a name for ${r.label}, or pick someone from the list`, 'error'); return; }
      body[r.key] = name;
    } else if (v) {
      body[`${r.key}_id`] = parseInt(v, 10);
    }
  }
  const res = await fetch('/api/producer-teams', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); showToast(e.error || 'Could not save the team', 'error'); return; }
  const saved = await res.json();
  _portTeams = _portTeams.filter(t => t.key !== saved.key && t.key !== portGroupKey(oldName)).concat(saved);
  closeModal('portTeamModal');
  if (body.create) {
    showToast(`Team ${saved.name} created. Add events to it from Add event.`, 'success');
  } else if (saved.renamed_from) {
    portfolioData.forEach(e => { if (portGroupKey(e.producer) === portGroupKey(oldName)) e.producer = saved.name; });
    showToast(`Team saved · events moved to ${saved.name}`, 'success');
  } else showToast('Team saved', 'success');
  renderPortfolioGrid();
}

// ── Add existing events to a team ──
// Lists every event not already in the team. One with no team is added straight away;
// one in another team asks before moving it. A brand-new event can still be created.
let _portAssignTeam = '';

function openPortAssign(teamName) {
  _portAssignTeam = teamName;
  let m = document.getElementById('portAssignModal');
  if (!m) {
    m = document.createElement('div');
    m.className = 'modal-overlay';
    m.id = 'portAssignModal';
    m.addEventListener('click', e => { if (e.target === m) closeModal('portAssignModal'); });
    document.body.appendChild(m);
  }
  m.innerHTML = `<div class="modal" style="width:560px">
    <div class="modal-header"><div><h2>Add events to ${esc(teamName)}</h2>
      <p class="dm-sub">Pick events from the programme. Ones already in another team can be moved here.</p></div>
      <button class="modal-close" onclick="closeModal('portAssignModal')" aria-label="Close">✕</button></div>
    <div class="pt-body">
      <input type="search" id="portAssignSearch" class="form-control" placeholder="Search events, cities or teams" oninput="renderPortAssign()" autocomplete="off">
      <div id="portAssignList" class="pa-list"></div>
    </div>
    <div class="pt-foot" style="justify-content:space-between">
      <button class="btn btn-ghost" onclick="closeModal('portAssignModal');openPortfolioModal(null, ${esc(JSON.stringify(teamName))})">+ Create a new event instead</button>
      <button class="btn btn-primary" onclick="closeModal('portAssignModal')">Done</button>
    </div></div>`;
  renderPortAssign();
  openModal('portAssignModal');
  document.getElementById('portAssignSearch').focus();
}

function renderPortAssign() {
  const box = document.getElementById('portAssignList');
  if (!box) return;
  const key = portGroupKey(_portAssignTeam);
  const term = (document.getElementById('portAssignSearch').value || '').trim().toLowerCase();
  const dateOf = e => e.event_date && e.date_tbc !== 'date' ? String(e.event_date).slice(0, 10) : '';
  const evs = portfolioData
    .filter(e => portGroupKey(e.producer) !== key)
    .filter(e => !term || [e.name, e.location, e.producer].some(v => String(v || '').toLowerCase().includes(term)))
    .sort((a, b) => (dateOf(a) || '9999').localeCompare(dateOf(b) || '9999') || String(a.name).localeCompare(String(b.name)));
  const row = e => {
    const when = dateOf(e) ? fmtDateShort(dateOf(e)) : (e.programme_year ? `${e.programme_year} · date TBC` : 'Date TBC');
    const other = (e.producer || '').trim();
    return `<div class="pa-row">
      <div class="pa-main"><strong>${esc(e.name)}</strong><small>${esc(when)}${e.location ? ' · ' + esc(e.location) : ''}</small></div>
      ${other ? `<span class="pa-team" title="Currently in ${esc(other)}">${esc(other)}</span>` : ''}
      <button class="btn btn-sm ${other ? 'btn-ghost' : 'btn-primary'}" onclick="portAssignEvent(${e.id})">${other ? 'Move to this team' : 'Add'}</button>
    </div>`;
  };
  const free = evs.filter(e => !(e.producer || '').trim()), taken = evs.filter(e => (e.producer || '').trim());
  box.innerHTML = (free.length ? `<div class="pa-head">Not in a team</div>${free.map(row).join('')}` : '') +
    (taken.length ? `<div class="pa-head">In another team</div>${taken.map(row).join('')}` : '') ||
    `<div class="ep-empty" style="padding:18px 0">${term ? 'No events match.' : 'Every event is already in this team.'}</div>`;
}

async function portAssignEvent(id) {
  const ev = portfolioData.find(e => e.id === id);
  if (!ev) return;
  const other = (ev.producer || '').trim();
  if (other && !await showConfirm(`"${ev.name}" is in ${other}'s team. Move it to ${_portAssignTeam}?`)) return;
  const res = await fetch(`/api/portfolio-events/${id}/producer`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ producer: _portAssignTeam }) }).catch(() => null);
  if (!res || !res.ok) { showToast('Could not update the event', 'error'); return; }
  ev.producer = _portAssignTeam;
  showToast(other ? `Moved to ${_portAssignTeam}` : `Added to ${_portAssignTeam}`, 'success');
  renderPortAssign();
  renderPortfolioGrid();
}

async function removePortTeam() {
  const name = document.getElementById('portTeamSeries').value;
  if (!name || !await showConfirm(`Remove the team ${name}? It has no events.`)) return;
  const res = await fetch('/api/producer-teams/' + encodeURIComponent(portGroupKey(name)), { method: 'DELETE' }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'Could not remove the team', 'error'); return; }
  _portTeams = _portTeams.filter(t => t.key !== portGroupKey(name));
  closeModal('portTeamModal');
  showToast('Team removed', 'success');
  renderPortfolioGrid();
}

// ── Add a new staff member from the team picker ──
function openPortStaffModal(roleKey) {
  const role = PORT_TEAM_ROLES.find(r => r.key === roleKey);
  document.getElementById('portStaffRole').value = roleKey;
  document.getElementById('portStaffSub').textContent = `They will be picked as ${role.label.toLowerCase()} for this team.`;
  ['portStaffName', 'portStaffTitle', 'portStaffEmail', 'portStaffSalary'].forEach(id => { document.getElementById(id).value = ''; });
  // Suggest the department this role usually sits in, from the departments already in use
  const depts = [...new Set(_portTeamStaff.map(e => (e.department || '').trim()).filter(Boolean))].sort();
  document.getElementById('portStaffDepts').innerHTML = depts.map(d => `<option value="${esc(d)}">`).join('');
  document.getElementById('portStaffDept').value = depts.find(d => role.dept.test(d)) || '';
  document.getElementById('portStaffType').value = 'payroll';
  document.getElementById('portStaffStart').value = today();
  // Managers do not see pay, so they are not asked for it
  document.getElementById('portStaffSalaryWrap').classList.toggle('hidden', !(currentUser && currentUser.role === 'admin'));
  openModal('portStaffModal');
  document.getElementById('portStaffName').focus();
}

async function savePortStaff() {
  const name = document.getElementById('portStaffName').value.trim();
  if (!name) { showToast('Enter their name', 'error'); return; }
  const roleKey = document.getElementById('portStaffRole').value;
  if (_portTeamStaff.some(e => e.active && e.name.trim().toLowerCase() === name.toLowerCase())
      && !await showConfirm(`There is already someone called ${name} on staff. Add another?`)) return;
  const btn = document.getElementById('portStaffSave');
  btn.disabled = true;
  const body = {
    name,
    job_title: document.getElementById('portStaffTitle').value.trim(),
    department: document.getElementById('portStaffDept').value.trim(),
    email: document.getElementById('portStaffEmail').value.trim(),
    employment_type: document.getElementById('portStaffType').value,
    start_date: document.getElementById('portStaffStart').value || null,
    annual_salary: parseFloat(document.getElementById('portStaffSalary').value) || 0,
    currency: 'GBP',
  };
  const res = await fetch('/api/employees', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  btn.disabled = false;
  if (!res || !res.ok || !data.id) { showToast(data.error || 'Could not add them', 'error'); return; }

  _portTeamStaff.push({ id: data.id, name, active: 1, department: body.department, job_title: body.job_title, employment_type: body.employment_type });
  _portTeamStaff.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  // Refill every picker with the new person in it, keeping what was already chosen
  const keep = Object.fromEntries(PORT_TEAM_ROLES.map(r => [r.key, {
    sel: document.getElementById(`portTeam_${r.key}_sel`).value, other: document.getElementById(`portTeam_${r.key}`).value }]));
  PORT_TEAM_ROLES.forEach(r => {
    portTeamFillPicker(r, {});
    const sel = document.getElementById(`portTeam_${r.key}_sel`), other = document.getElementById(`portTeam_${r.key}`);
    const want = r.key === roleKey ? String(data.id) : keep[r.key].sel;
    if ([...sel.options].some(o => o.value === want)) sel.value = want;
    sel.dataset.prev = sel.value;
    other.value = keep[r.key].other;
    other.classList.toggle('hidden', sel.value !== PORT_TEAM_OUTSIDE);
  });
  portTeamAutoName();
  closeModal('portStaffModal');
  loadEmployees().catch(() => {});
  showToast(`${name} added to staff. Finish their details in Employees when ready.`, 'success');
}

// ── An employee's producer teams, for their record ──
// Each group they are on and their role, with how the group's events did:
// events, money allocated against them and paid.
async function loadEmpPortfolioRoles(empId, boxId = 'empPortfolioRoles') {
  const box = document.getElementById(boxId);
  if (!box) return;
  box.innerHTML = '<div class="epr-empty">Loading…</div>';
  try {
    const [rolesRes, evRes] = await Promise.all([
      fetch(`/api/employees/${empId}/producer-teams`),
      portfolioData.length ? null : fetch('/api/portfolio-events'),
    ]);
    if (!rolesRes.ok) { box.innerHTML = ''; return; }
    const roles = await rolesRes.json();
    if (evRes && evRes.ok) { const d = await evRes.json(); if (Array.isArray(d)) portfolioData = d; }
    if (!roles.length) { box.innerHTML = '<div class="epr-empty">Not on a producer team yet. Teams are set on the Portfolio page.</div>'; return; }

    const roleLabel = k => (PORT_TEAM_ROLES.find(r => r.key === k) || {}).label || k;
    const grouped = new Map();
    roles.forEach(r => {
      if (!grouped.has(r.key)) grouped.set(r.key, { ...r, roles: [] });
      grouped.get(r.key).roles.push(roleLabel(r.role));
    });
    const total = { allocated: 0, paid: 0 };
    const rows = [...grouped.values()].map(g => {
      const st = portfolioData.filter(e => portGroupKey(e.producer) === g.key)
        .reduce((t, e) => { t.events++; t.allocated += parseFloat(e.total_pipeline) || 0; t.paid += parseFloat(e.total_won) || 0; return t; },
                { events: 0, allocated: 0, paid: 0 });
      total.allocated += st.allocated; total.paid += st.paid;
      return `<div class="epr-row">
        <div class="epr-main">
          <span class="epr-series">${esc(g.name)}</span>
          <span class="epr-roles">${g.roles.map(esc).join(' · ')}</span>
        </div>
        <div class="epr-stats">${st.events} event${st.events === 1 ? '' : 's'} · ${fmtGBP(st.allocated)} won · ${fmtGBP(st.paid)} paid</div>
      </div>`;
    }).join('');
    box.innerHTML = rows + (grouped.size > 1 ? `<div class="epr-total">Across these groups: ${fmtGBP(total.allocated)} won, ${fmtGBP(total.paid)} paid</div>` : '');
  } catch {
    box.innerHTML = '<div class="epr-empty">Could not load producer teams.</div>';
  }
}

// Programme data without re-rendering the Portfolio page.
async function loadProgramme2027Quiet() {
  if (currentUser && currentUser.role === 'accounts') return;
  try {
    const res = await fetch('/api/programme/2027');
    if (res.ok) _programme2027 = { status: 'ready', data: await res.json(), error: null };
  } catch { /* series fall back to guessing from the event name */ }
}

const PF_ICON_PIN   = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>';
const PF_ICON_USERS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
const PF_ICON_CHEV  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';

/** Series chip: colour square plus the short name in muted ink. Text never wears the hue. */
function renderSeriesChip(seriesId) {
  const s = seriesId && PORT_SERIES_MAP[seriesId];
  if (!s) return `<span class="pf-series-chip"><span class="pf-chip"></span>Unassigned</span>`;
  return `<span class="pf-series-chip" title="${esc(s.code)} · ${esc(s.name)}"><span class="pf-chip" style="background:var(--chart-${s.chart})"></span>${esc(s.short)}</span>`;
}

/**
 * One event row. `scale` is the largest allocation in the visible list so
 * bar lengths are comparable; the bar is one hue because the series chip
 * already carries identity.
 */
// Series rows opened on the Portfolio page (kept open when the page redraws)
const _pfOpenSeries = new Set();
function pfToggleSeries(btn) {
  const g = btn.closest('.pf-st-group');
  const open = g.classList.toggle('open');
  btn.setAttribute('aria-expanded', String(open));
  if (open) _pfOpenSeries.add(g.dataset.series); else _pfOpenSeries.delete(g.dataset.series);
  g.querySelectorAll('.pf-st-sub .pf-anim').forEach(b => { b.style.width = (Number(b.dataset.pct) || 0) + '%'; });
}

// An event in the series drop-down opens to list its deals, with the same columns
async function pfToggleEventDeals(btn, eventId) {
  const g = btn.closest('.pf-st-evgroup');
  const box = g.querySelector('.pf-st-deals');
  const open = g.classList.toggle('open');
  btn.setAttribute('aria-expanded', String(open));
  if (!open || box.dataset.loaded) return;
  const ev = portfolioData.find(x => x.id === eventId) || {};
  box.innerHTML = '<div class="pf-st-dmsg">Loading deals…</div>';
  try {
    const res = await fetch(`/api/portfolio-events/${eventId}/deals`);
    if (!res.ok) throw new Error();
    const deals = await res.json();
    box.dataset.loaded = '1';
    const symMap = { GBP: '£', USD: '$', AED: 'AED ', PHP: '₱', EUR: '€', CHF: 'CHF ' };
    box.innerHTML = (deals.length ? deals.map(d => {
      const sym = symMap[d.currency] || '£';
      const amt = parseFloat(d.amount) || 0;
      // Paid is this event's share of the deal's payments (split in proportion, like the deal),
      // and includes VAT, so what is owed is this share of the deal plus its VAT, less that
      const due = amt + (parseFloat(d.tax_vat) || 0);
      const paid = Math.min(due, parseFloat(d.paid_inc_vat) || 0);
      const split = (parseInt(d.event_count) || 1) > 1;
      const owed = Math.max(0, due - paid);
      const money = v => sym + Math.round(v).toLocaleString('en-GB');
      return `<div class="pf-st-row pf-st-deal">
        <span class="pf-st-name"><span><b>${esc(d.company || 'Untitled deal')}</b>${d.package_label || split ? `<small>${esc([d.package_label, split ? `this event's share of a ${money(parseFloat(d.deal_amount) || 0)} deal over ${d.event_count} events` : ''].filter(Boolean).join(' · '))}</small>` : ''}</span></span>
        <span class="pf-st-num"></span>
        <span class="pf-st-num" data-l="Deal">${money(amt)}</span>
        <span class="pf-st-num ${paid > 0 ? 'pf-st-paid' : 'pf-st-zero'}" data-l="Paid">${money(paid)}</span>
        <span class="pf-st-num${owed > 0 ? ' pf-st-owed' : ''}" data-l="Owed">${owed > 0 ? money(owed) : '—'}</span>
        <span class="pf-st-prog pf-st-status" data-l="Status"><span class="db-tag ${owed < 0.5 && due > 0 ? 'is-ok' : paid > 0 ? 'is-warn' : ''}">${owed < 0.5 && due > 0 ? 'Paid' : paid > 0 ? 'Part paid' : 'Awaiting payment'}</span></span>
      </div>`;
    }).join('') : '<div class="pf-st-dmsg">No deals on this event yet.</div>') +
      `<div class="pf-st-dmsg"><button type="button" class="pf-st-link" onclick="viewEventDeals(${eventId}, ${esc(JSON.stringify(ev.name || ''))})">Open in Deals →</button></div>`;
  } catch { box.innerHTML = '<div class="pf-st-dmsg">Could not load the deals.</div>'; }
}

// Deals won, Paid and Owed cells for a row of the Revenue by series table. Paid includes
// VAT, so Owed does too: the deals won plus their VAT, less what has been paid.
function pfMoneyCells(won, paid, big, vat = 0) {
  const owed = Math.max(0, won + vat - paid);
  return `<span class="pf-st-num${big ? ' pf-st-big' : ''}${won > 0 ? '' : ' pf-st-zero'}" data-l="Deals won">${fmtGBP(won)}</span>
    <span class="pf-st-num ${paid > 0 ? 'pf-st-paid' : 'pf-st-zero'}" data-l="Paid">${fmtGBP(paid)}</span>
    <span class="pf-st-num${owed > 0 ? ' pf-st-owed' : ''}" data-l="Owed">${owed > 0 ? fmtGBP(owed) : '—'}</span>`;
}

// How close deals won are to the target. Events get a "Set target" link (admins and
// managers); a series' target is the total of its events' targets.
function pfTargetCell(won, target, { eventId, name, note } = {}) {
  const canSet = eventId && currentUser && ['admin', 'manager'].includes(currentUser.role);
  const setLink = label => canSet ? `<span role="button" tabindex="0" class="pf-st-link pf-tg-set" onclick="event.stopPropagation(); pfSetTarget(${eventId}, ${esc(JSON.stringify(name || ''))}, ${target || 0})" onkeydown="if (event.key === 'Enter') { event.stopPropagation(); this.click(); }">${label}</span>` : '';
  if (!(target > 0)) return `<span class="pf-st-prog pf-tg" data-l="Target">${canSet ? setLink('Set target') : '<small>no target set</small>'}</span>`;
  const pct = Math.round(won / target * 100);
  const hit = won >= target;
  return `<span class="pf-st-prog pf-tg${hit ? ' is-hit' : ''}" data-l="Target">
    <span class="pf-tg-top"><b>${hit ? 'Target hit' : pct + '%'}</b><small>of ${fmtGBP(target)}${hit && won > target ? ` · ${fmtGBP(won - target)} over` : !hit ? ` · ${fmtGBP(target - won)} to go` : ''}</small>${setLink('Edit')}</span>
    <span class="pf-paidbar pf-tg-bar"><span class="pf-anim" data-pct="${Math.min(100, pct)}"></span></span>
    ${note ? `<small class="pf-tg-note">${esc(note)}</small>` : ''}
  </span>`;
}

async function pfSetTarget(eventId, name, current) {
  const val = await showPrompt(`Target for ${name} in £ (0 removes it)`, current ? String(current) : 'e.g. 60000');
  if (val === null) return;
  const res = await fetch(`/api/portfolio-events/${eventId}/target`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: val }) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'Could not save the target', 'error'); return; }
  const ev = portfolioData.find(x => x.id === eventId);
  if (ev) ev.revenue_target = data.target;
  showToast(data.target ? `Target for ${name} set to £${Math.round(data.target).toLocaleString('en-GB')}` : `Target for ${name} removed`, 'success');
  renderPortfolioGrid();
}

// `opts.timeline`: the list is in date order, so the card leads with the day and says which
// team runs it (in the team view the section says that). `opts.next`: the next one to come.
function renderPortfolioEventCard(ev, opts = {}) {
  const won         = parseFloat(ev.total_won) || 0;
  const pipeline    = parseFloat(ev.total_pipeline) || 0;
  // Owed includes VAT, as Paid does
  const due         = pipeline + (parseFloat(ev.total_vat) || 0);
  const outstanding = Math.max(0, due - won);
  const dealCount   = parseInt(ev.deal_count) || 0;
  const paidPct     = due > 0 ? Math.min(100, Math.round(won / due * 100)) : 0;
  const series      = portSeriesFor(ev);
  const when        = fmtEventDate(ev, { long: true });
  const isTbc       = !!ev.date_tbc || !ev.event_date;
  const looksLike   = ev.programme_key ? '' : programmeLooksLike(ev.id);
  const hay         = [ev.name, ev.location, ev.producer, series && PORT_SERIES_MAP[series] ? PORT_SERIES_MAP[series].short : ''].join(' ').toLowerCase();
  // The day, as a block at the start of the row (date order only): "12 Fri", or TBC
  const dm = !isTbc && String(ev.event_date).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const dayBlock = !opts.timeline ? '' : dm
    ? `<span class="pf-row-date" aria-hidden="true"><b>${parseInt(dm[3], 10)}</b><small>${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(+dm[1], +dm[2] - 1, +dm[3])).getUTCDay()]}</small></span>`
    : `<span class="pf-row-date is-tbc" aria-hidden="true"><b>–</b><small>TBC</small></span>`;

  return `<div class="pec-card pf-row" data-name="${esc(hay)}" data-id="${ev.id}">
    <div class="pf-row-main">
      <div class="pf-row-id">
        <div class="pf-row-btn pf-row-static">
          ${dayBlock}
          <span class="pf-row-txt">
            <span class="pf-row-name">${esc(ev.name)}</span>
            <span class="pf-row-meta">
              ${opts.next ? '<span class="pf-meta-item pf-meta-next">Next up</span>' : ''}
              ${opts.timeline ? `<span class="pf-meta-item pf-meta-team">${ev.producer ? esc(ev.producer) : 'No team yet'}</span>` : ''}
              ${renderSeriesChip(series)}
              ${ev.location ? `<span class="pf-meta-item">${PF_ICON_PIN}${esc(ev.location)}</span>` : ''}
              <span class="pf-meta-item${isTbc ? ' pf-meta-tbc' : ''}">${esc(when)}</span>
              <span class="pf-meta-item">${PF_ICON_USERS}${dealCount}</span>
              ${looksLike ? `<span class="pf-meta-item pf-meta-dup" title="The 2027 calendar panel above can make these one event">looks like ${esc(looksLike)}</span>` : ''}
            </span>
          </span>
        </div>
      </div>
      <div class="pf-row-figs-wrap">
        ${pipeline > 0 ? `<div class="pf-money">
          <span><small>Deals won</small><b>${fmtGBP(pipeline)}</b></span>
          <span class="${won > 0 ? 'pf-st-paid' : 'pf-st-zero'}"><small>Paid</small><b>${fmtGBP(won)}</b></span>
          <span class="${outstanding > 0.5 ? 'pf-st-owed' : ''}"><small>Owed inc VAT</small><b>${outstanding > 0.5 ? fmtGBP(outstanding) : '—'}</b></span>
        </div>
        <div class="pf-paidline"><span class="pf-paidbar"><span class="pf-anim" data-pct="${paidPct}"></span></span><em>${outstanding > 0.5 ? `${paidPct}% paid` : 'Fully paid'}</em></div>`
        : '<div class="pf-money-none">No deals won yet</div>'}
      </div>
      <div class="pf-row-actions sub-actions">
        <button class="sub-action-btn" onclick="openPortfolioModal(${ev.id})">Edit</button>
        <button class="sub-action-btn sub-action-btn--danger" onclick="deletePortfolioEvent(${ev.id})">Delete</button>
      </div>
    </div>
  </div>`;
}

function viewEventDeals(eventId, eventName) {
  _dealEventFilter = String(eventId);
  navigate('deals');
  // Ensure deals are loaded then apply filter
  const apply = () => {
    const sel = document.getElementById('dealEventFilter');
    if (sel) {
      // Ensure the option exists (loadDeals populates it)
      let opt = Array.from(sel.options).find(o => o.value === String(eventId));
      if (!opt) {
        opt = new Option(eventName, String(eventId));
        sel.add(opt);
      }
      sel.value = String(eventId);
    }
    renderDealsTable();
  };
  if (dealsData.length) { apply(); }
  else { loadDeals().then(apply); }
}

// ── 2027 calendar: events not in the list yet ──
//
// The events list on this page is the one set of events and dates. The 2027
// calendar that came with the app only helps fill it: it offers its events
// that are not in the list yet, and asks before treating an event already in
// the list as one of its own. Once an event is in the list, its name and date
// are whatever the list says; the calendar never changes them.

/** The calendar entries a person can still do something about. */
function programmeOpenItems() {
  const items = (_programme2027.status === 'ready' && _programme2027.data && _programme2027.data.items) || [];
  return items.filter(it => it.status !== 'linked' || it.duplicate);
}
function programmeDefaultDecision(item) {
  if (item.status === 'linked') return '';                  // an older entry looks like it: a person must choose
  if (item.left_out) return 'skip';                         // left out before, and remembered
  return item.status === 'missing' ? 'create' : '';         // a likely match needs a person to choose
}
function programmeNeedsChoice(item) {
  return item.status === 'linked' ? !!item.duplicate : (item.status === 'suggested' && !!item.suggestion && !item.left_out);
}
function programmeDecision(item) {
  return _programmeDecisions[item.key] || programmeDefaultDecision(item);
}
function programmeUndecided() {
  return programmeOpenItems().filter(it => programmeNeedsChoice(it) && !programmeDecision(it)).length;
}
function acceptAllSuggestedRenames() {
  programmeOpenItems().forEach(it => {
    if (it.status === 'suggested' && it.suggestion) _programmeDecisions[it.key] = 'rename';
    else if (it.status === 'linked' && it.duplicate) _programmeDecisions[it.key] = 'merge';
  });
  renderPortfolioGrid();
}
function programmeApplyLabel(t, undecided) {
  if (undecided) return `Choose for ${undecided} possible match${undecided === 1 ? '' : 'es'} first`;
  if (!t.total) return 'Nothing to save';
  if (t.adds === t.total) return `Add ${t.adds} event${t.adds === 1 ? '' : 's'} to my list`;
  return `Save ${t.total} choice${t.total === 1 ? '' : 's'}`;
}
function setProgrammeDecision(key, action, el) {
  _programmeDecisions[key] = action;
  if (el) el.classList.toggle('pf-prog-select--undecided', !action);   // answered: the amber outline goes
  // Only the count on the button changes; no need to redraw the page.
  const btn = document.getElementById('pfApplyBtn');
  const status = document.getElementById('pfApplyStatus');
  const t = programmeTally(), undecided = programmeUndecided();
  if (btn) { btn.textContent = programmeApplyLabel(t, undecided); btn.disabled = !t.total || undecided > 0; }
  if (status) status.innerHTML = programmeTallyText(t);
}
/** What pressing the button would do: events to add, matches to confirm, older entries to merge, and what is left alone. */
function programmeTally() {
  const t = { adds: 0, same: 0, merges: 0, out: 0, apart: 0, total: 0 };
  programmeOpenItems().forEach(it => {
    const d = programmeDecision(it);
    if (it.status === 'linked') { if (d === 'merge') t.merges++; else if (d === 'leave') t.apart++; return; }
    if (d === 'rename' && it.suggestion) t.same++;
    else if (d === 'create') t.adds++;
    else if (d === 'skip' && !it.left_out) t.out++;
  });
  t.total = t.adds + t.same + t.merges + t.out + t.apart;
  return t;
}
function programmeTallyText(t) {
  if (!t.total) return 'Nothing to save';
  const n = (k, one, many) => (k ? `<b>${k}</b> ${k === 1 ? one : many}` : '');
  return [
    n(t.adds, 'event to add', 'events to add'),
    n(t.same, 'match to confirm', 'matches to confirm'),
    n(t.merges, 'older entry to merge', 'older entries to merge'),
    n(t.out, 'to leave out', 'to leave out'),
    n(t.apart, 'kept as a separate event', 'kept as separate events'),
  ].filter(Boolean).join(' · ');
}

// The calendar event a row in the list seems to be, per the last check: a
// likely match, or an older entry of an event that is already in the list.
function programmeLooksLike(rowId) {
  const it = programmeOpenItems().find(i => (i.suggestion && i.suggestion.id === rowId && !i.left_out) || (i.duplicate && i.duplicate.id === rowId));
  return it ? it.name : '';
}

function renderProgrammePanel() {
  const data = _programme2027.data;
  const open = programmeOpenItems();
  const c = data.counts || {};
  const dups = c.duplicates || 0;
  const total = (data.items || []).length;
  const year = data.year || 2027;
  const seriesShort = (id) => (data.series && data.series[id] && data.series[id].short) || (PORT_SERIES_MAP[id] && PORT_SERIES_MAP[id].short) || id;
  const dot = (kind) => `<span class="pf-prog-dot pf-prog-dot--${kind}"></span>`;
  const statusLine = `<p class="pf-prog-status">` + [
    `${dot('linked')}<b>${c.linked || 0}</b> of the calendar's ${total} events ${c.linked === 1 ? 'is' : 'are'} in your list`,
    c.missing ? `${dot('missing')}<b>${c.missing}</b> not in it yet` : '',
    c.suggested ? `${dot('suggested')}<b>${c.suggested}</b> may already be there under another name` : '',
    dups ? `${dot('suggested')}<b>${dups}</b> older entr${dups === 1 ? 'y looks' : 'ies look'} like ${dups === 1 ? 'an event' : 'events'} already in it` : '',
    c.left_out ? `<b>${c.left_out}</b> left out` : '',
  ].filter(Boolean).join(' &nbsp;·&nbsp; ') + `</p>`;

  const deals = (n) => `${n} deal${n === 1 ? '' : 's'}`;
  const decisionCell = (it) => {
    const d = programmeDecision(it);
    const opt = (v, label) => `<option value="${v}"${d === v ? ' selected' : ''}>${label}</option>`;
    const select = (options, undecided) => `<select class="pf-prog-select${undecided ? ' pf-prog-select--undecided' : ''}" aria-label="What to do with ${esc(it.name)}" onchange="setProgrammeDecision('${esc(it.key)}', this.value, this)">${options}</select>`;
    // Already in the list, but an older entry under a shorthand name sits beside it
    if (it.status === 'linked') {
      const dup = it.duplicate, n = parseInt(dup.deal_count) || 0;
      return `<div class="pf-prog-dup">` +
        `<span class="pf-prog-dup-lbl">Already in your list. So is <b>${esc(dup.name)}</b> (${deals(n)}), which looks like the same event.</span>` +
        select(opt('', 'Same event? Choose…') +
          opt('merge', `Yes: move its ${deals(n)} here and remove "${esc(dup.name)}"`) +
          opt('leave', 'No: a different event, keep both'), !d) +
        `</div>`;
    }
    if (it.status === 'suggested' && it.suggestion) {
      const s = it.suggestion, n = parseInt(s.deal_count) || 0;
      const takes = it.takes ? fmtEventDate({ event_date: it.takes.date, date_tbc: it.takes.tbc, programme_year: year }, { long: true }) : '';
      return select(
        opt('', `Is this "${esc(s.name)}" in your list? Choose…`) +
        opt('rename', `Yes, the same event: it takes this name${takes ? `, dated ${esc(takes)},` : ''} and keeps its ${deals(n)}`) +
        opt('create', 'No: add this as a new event') +
        opt('skip', 'Leave it out'), !d);
    }
    return select(opt('create', 'Add to my list') + opt('skip', 'Leave it out'), false);
  };

  // By date through the year; month-only (day TBC) after the dated events in that
  // month, and anything with no date at all last.
  const sortKey = (it) => (it.date || '9999-12-31') + (it.tbc === 'day' ? 'z' : it.tbc === 'date' ? 'zz' : '');
  const sorted = open.slice().sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || String(a.name).localeCompare(String(b.name)));
  const where = { linked: 'In your list', suggested: 'May already be in your list', missing: 'Not in your list' };
  const rows = sorted.map(it => {
    const sid = it.series;
    const s = PORT_SERIES_MAP[sid];
    const chip = s
      ? `<span class="pf-series-chip"><span class="pf-chip" style="background:var(--chart-${s.chart})"></span>${esc(seriesShort(sid))}</span>`
      : renderSeriesChip(null);
    return `<tr${it.left_out ? ' class="is-out"' : ''}>
      <td class="pf-td-name"><span class="pf-prog-dot pf-prog-dot--${esc(it.status)}" title="${where[it.status] || ''}"></span>${esc(it.name)}<div class="pf-row-meta">${chip}${it.location ? `<span class="pf-meta-item">${PF_ICON_PIN}${esc(it.location)}</span>` : ''}</div></td>
      <td class="pf-td-muted">${esc(it.producer)}</td>
      <td class="pf-td-muted">${esc(fmtEventDate({ event_date: it.date, date_tbc: it.tbc, programme_year: year }, { long: true }))}</td>
      <td>${decisionCell(it)}</td>
    </tr>`;
  }).join('');

  const t = programmeTally();
  const undecided = programmeUndecided();
  const matches = (c.suggested || 0) + dups;
  const notRunning = (data.not_running || []);
  return `<section class="pf-panel" id="pfProgramme">
    <div class="pf-panel-hd">
      <div>
        <h2 class="pf-panel-title">On the ${year} calendar, not in your list</h2>
        <p class="pf-panel-desc">Your events list below is the one place events and their dates are kept. This only helps fill it: add the events you want and leave out the rest. After that, change a name or a date in the list itself, like any other event.</p>
      </div>
      <div class="pf-panel-aside"><button class="btn btn-ghost btn-sm" onclick="togglePortfolioProgramme()">Hide</button></div>
    </div>
    ${statusLine}
    <div class="pf-prog-scroll"><table class="pf-prog-table">
      <thead><tr><th>Event</th><th>Team</th><th>Date</th><th>What to do</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="pf-prog-actions">
      <span class="pf-prog-status" id="pfApplyStatus">${programmeTallyText(t)}</span>
      ${matches > 1 ? `<button class="btn btn-ghost btn-sm" onclick="acceptAllSuggestedRenames()" title="Answers Yes for every possible match. You can still change any of them before saving.">Yes to all ${matches} matches</button>` : ''}
      <button class="btn btn-primary btn-sm" id="pfApplyBtn" onclick="applyProgramme2027()"${(!t.total || undecided > 0) ? ' disabled' : ''}>${programmeApplyLabel(t, undecided)}</button>
    </div>
    ${notRunning.length ? `<p class="pf-prog-foot">Not running in ${year}: ${notRunning.map(esc).join(', ')}. Listed so nobody adds ${notRunning.length === 1 ? 'it' : 'them'} by hand.</p>` : ''}
  </section>`;
}

async function applyProgramme2027() {
  const decisions = [];
  programmeOpenItems().forEach(it => {
    const d = programmeDecision(it);
    if (it.status === 'linked') {
      if (d === 'merge' || d === 'leave') decisions.push({ key: it.key, action: d, row_id: it.duplicate.id });
      return;
    }
    if (d === 'rename' && it.suggestion) decisions.push({ key: it.key, action: 'rename', row_id: it.suggestion.id });
    else if (d === 'create') decisions.push({ key: it.key, action: 'create', ...(it.suggestion ? { not_row: it.suggestion.id } : {}) });
    else if (d === 'skip' && !it.left_out) decisions.push({ key: it.key, action: 'skip' });
  });
  if (!decisions.length) { showToast('Nothing to save', 'info'); return; }
  const t = programmeTally();
  // Adding and leaving out are easy to undo by hand; changing events already in the list is asked about first
  if (t.same || t.merges) {
    const what = [
      t.same ? `${t.same} event${t.same === 1 ? '' : 's'} already in your list take${t.same === 1 ? 's' : ''} the calendar's name (${t.same === 1 ? 'its' : 'their'} deals stay)` : '',
      t.merges ? `${t.merges} older entr${t.merges === 1 ? 'y is' : 'ies are'} merged into the event${t.merges === 1 ? '' : 's'} already in your list (the deals move across and the older entr${t.merges === 1 ? 'y is' : 'ies are'} removed)` : '',
    ].filter(Boolean).join(', and ');
    if (!await showConfirm(`${what.charAt(0).toUpperCase()}${what.slice(1)}. Continue?`)) return;
  }

  const btn = document.getElementById('pfApplyBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  try {
    const res = await fetch('/api/programme/2027/apply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decisions }),
    });
    const out = await res.json().catch(() => ({}));
    const results = Array.isArray(out.results) ? out.results : [];
    const count = (o) => results.filter(r => r.outcome === o).length;
    const movedDeals = results.filter(r => r.outcome === 'merged').reduce((a, r) => a + (Number(r.deals_moved) || 0), 0);
    const done = [
      count('created') ? `${count('created')} added to your list` : '',
      count('renamed') ? `${count('renamed')} matched` : '',
      count('merged') ? `${count('merged')} merged (${movedDeals} deal${movedDeals === 1 ? '' : 's'} moved)` : '',
      count('skipped') ? `${count('skipped')} left out` : '',
      count('left') ? `${count('left')} kept separate` : '',
    ].filter(Boolean).join(', ') || 'nothing changed';
    if (!res.ok || !out.ok) {
      showToast(`Stopped part way: ${out.error || `HTTP ${res.status}`} (${done})`, 'error', 7000);
    } else {
      const held = count('row-wrong-year') + count('row-changed-underneath') + count('row-already-linked') + count('not-linked') + count('row-not-found');
      showToast(`${done.charAt(0).toUpperCase()}${done.slice(1)}${held ? `. ${held} could not be done because the event changed in the meantime; check and try again` : ''}`, held ? 'warning' : 'success', 7000);
    }
  } catch (e) {
    showToast('Could not save: ' + e.message, 'error');
  }
  _programmeDecisions = {};
  await loadPortfolio();
  await loadProgramme2027();
  // Nothing left to decide: the panel folds away and the events list is what remains
  const pend = programmePending();
  if (_portShowProgramme && pend && !pend.total) togglePortfolioProgramme();
}

// ── Edit form ──

function portDateChanged() {
  const tbc  = document.getElementById('portDateTbc');
  const date = document.getElementById('portDate');
  const hint = document.getElementById('portDateHint');
  if (!tbc || !date || !hint) return;
  const preview = fmtEventDate({ event_date: date.value || null, date_tbc: tbc.value, programme_year: parseInt(document.getElementById('portYear').value, 10) || null }, { long: true });
  hint.textContent = tbc.value === 'date'
    ? `Shown as "${preview}". The date is optional until it is confirmed.`
    : tbc.value === 'day'
      ? `Shown as "${preview}". Pick any day in the month; only the month is shown.`
      : (date.value ? `Shown as "${preview}".` : '');
}

function openPortfolioModal(id, presetProducer) {
  document.getElementById('portEditId').value = id || '';
  document.getElementById('portfolioModalTitle').textContent = id ? 'Edit event' : 'Add event';
  const producerSel = document.getElementById('portProducer');
  const ev = id ? portfolioData.find(x => x.id === id) : null;
  if (id && !ev) return;
  producerSel.innerHTML = '<option value="">No producer</option>'
    + portProducerOptions(ev && ev.producer).map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  // Match the event's group whatever its casing.
  const evKey = ev && portGroupKey(ev.producer);
  document.getElementById('portName').value     = ev ? ev.name : '';
  document.getElementById('portDate').value     = ev && ev.event_date ? String(ev.event_date).slice(0, 10) : '';
  document.getElementById('portDateTbc').value  = ev ? (ev.date_tbc || '') : '';
  producerSel.value = evKey ? ([...producerSel.options].find(o => portGroupKey(o.value) === evKey)?.value || '') : '';
  if (!id && presetProducer) producerSel.value = [...producerSel.options].find(o => portGroupKey(o.value) === portGroupKey(presetProducer))?.value || '';
  document.getElementById('portYear').value     = ev ? (ev.programme_year || '') : (_portYearFilter !== 'all' ? _portYearFilter : '');
  document.getElementById('portLocation').value = ev ? (ev.location || '') : '';
  document.getElementById('portNotes').value    = ev ? (ev.notes || '') : '';
  portDateChanged();
  openModal('portfolioModal');
}

async function savePortfolioEvent() {
  const id = document.getElementById('portEditId').value;
  const name = document.getElementById('portName').value.trim();
  if (!name) { showToast('Event name is required', 'error'); return; }
  const dateTbc = document.getElementById('portDateTbc').value;
  const picked = document.getElementById('portDate').value || null;
  if (!picked && dateTbc !== 'date') { showToast('Pick a date, or mark the date as TBC', 'error'); return; }
  // "Date TBC" means there is no date. A day left in the box is not sent, so
  // no placeholder can ever be printed as a booking; its year still counts.
  const date = dateTbc === 'date' ? null : picked;
  const yearRaw = document.getElementById('portYear').value || (dateTbc === 'date' && picked ? picked.slice(0, 4) : '');
  const year = yearRaw ? parseInt(yearRaw, 10) : null;
  if (yearRaw && (isNaN(year) || year < 2000 || year > 2100)) { showToast('Programme year must be a four-digit year', 'error'); return; }
  if (!date && !year) { showToast('An event with no date needs a programme year to be filed under', 'error'); return; }

  const saveBtn = document.querySelector('#portfolioModal .btn-primary');
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving…'; }
  const body = {
    name,
    event_date: date,
    location: document.getElementById('portLocation').value.trim(),
    notes: document.getElementById('portNotes').value.trim(),
    producer: document.getElementById('portProducer').value || '',
    date_tbc: dateTbc,
    programme_year: year,
  };
  const method = id ? 'PUT' : 'POST';
  const url = id ? `/api/portfolio-events/${id}` : '/api/portfolio-events';
  try {
    const res = await fetch(url, { method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
    if (!res.ok) { const e = await res.json().catch(() => ({})); showToast(e.error || 'Save failed', 'error'); return; }
    showToast(id ? 'Event updated' : 'Event added', 'success');
    const savedYear = year || (date ? parseInt(date.slice(0, 4), 10) : null);
    if (savedYear) _portYearFilter = String(savedYear);
    closeModal('portfolioModal');
    loadPortfolio();
  } catch (e) {
    showToast('Could not save event: ' + e.message, 'error');
  } finally {
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save'; }
  }
}

async function deletePortfolioEvent(id) {
  if (!confirm('Delete this event? Associated deal allocations will also be removed.')) return;
  const res = await fetch(`/api/portfolio-events/${id}`, { method: 'DELETE' });
  if (!res.ok) { showToast('Delete failed', 'error'); return; }
  showToast('Event deleted', 'success');
  loadPortfolio();
}

// ─── DEAL TRACKER ─────────────────────────────────────────────────────────────

const DEAL_STAGES = ['Prospect','Qualified','Proposal','Negotiation','Won','Lost'];
const DEAL_STAGE_COLOR = { Prospect:'#64748b', Qualified:'#7c3aed', Proposal:'#2563eb', Negotiation:'#d97706', Won:'#16a34a', Lost:'#dc2626' };
const DEAL_VAT_QUARTERS = {
  Q1: [11, 12, 1],   // Nov, Dec, Jan
  Q2: [2, 3, 4],     // Feb, Mar, Apr
  Q3: [5, 6, 7],     // May, Jun, Jul
  Q4: [8, 9, 10]     // Aug, Sep, Oct
};
let dealsData = [];
let _dealInv1 = null;
let _dealInv2 = null;
let _dealPackageMode = false;
let _dealPackages = {}; // { [eventId]: { amount, label, details } }
let _dealQFilter = 'all';
let _dealYearFilter = 'all';
let _dealEventFilter = '';
let _dealRangeFrom = '';  // YYYY-MM
let _dealRangeTo   = '';  // YYYY-MM
let _selectedDealIds = new Set();
let _lastInvoiceId = null;
let _nextInvoiceNum = null;

/** Deals filed under a different year from their events, offered as one fix. */
async function checkDealsToRefile() {
  const el = document.getElementById('dealRefileBanner');
  if (!el) return;
  try {
    const res = await fetch('/api/deals/refile-by-events');
    if (!res.ok) { el.classList.add('hidden'); return; }
    const { deals } = await res.json();
    if (!deals || !deals.length) { el.classList.add('hidden'); return; }
    const sample = deals.slice(0, 3).map(d => `${esc(d.company)} (${d.fiscal_year || 'no year'} \u2192 ${d.events_year})`).join(', ');
    el.innerHTML = `<span class="deal-refile-text"><b>${deals.length}</b> deal${deals.length === 1 ? ' is' : 's are'} filed under a different year from ${deals.length === 1 ? 'its' : 'their'} events: ${sample}${deals.length > 3 ? ` and ${deals.length - 3} more` : ''}.</span>` +
      `<button class="btn btn-primary btn-sm" onclick="refileDealsByEvents(${deals.length})">Refile ${deals.length} by ${deals.length === 1 ? 'its' : 'their'} events</button>`;
    el.classList.remove('hidden');
  } catch { el.classList.add('hidden'); }
}
async function refileDealsByEvents(n) {
  if (!confirm(`Refile ${n} deal${n === 1 ? '' : 's'} under the year of ${n === 1 ? 'its' : 'their'} events?\n\nOnly the year tab changes. The month signed, the amounts and the allocations stay as they are.`)) return;
  try {
    const res = await fetch('/api/deals/refile-by-events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(out.error || 'Could not refile', 'error'); return; }
    showToast(`${(out.refiled || []).length} deal${(out.refiled || []).length === 1 ? '' : 's'} refiled by ${(out.refiled || []).length === 1 ? 'its' : 'their'} events`, 'success');
  } catch (e) { showToast('Could not refile: ' + e.message, 'error'); }
  loadDeals();
}

async function loadDeals() {
  checkDealsToRefile();
  dealStaffLoad();   // ready for the Sold by picker
  try {
    const [dealsRes, invRes] = await Promise.all([
      fetch('/api/deals'),
      fetch('/api/deals/last-invoice')
    ]);
    dealsData = await dealsRes.json();
    // Populate event filter dropdown from deals' events arrays
    const evtSel = document.getElementById('dealEventFilter');
    if (evtSel) {
      const evtMap = {};
      dealsData.forEach(d => (d.events||[]).forEach(ev => { if (ev.event_id) evtMap[ev.event_id] = ev.event_name; }));
      const current = evtSel.value;
      evtSel.innerHTML = '<option value="">All events</option>' +
        Object.entries(evtMap).map(([id,name]) => `<option value="${id}"${String(id)===current?'selected':''}>${esc(name)}</option>`).join('');
    }
    const invData = await invRes.json();
    _lastInvoiceId = invData.id;
    _nextInvoiceNum = invData.next_number;
    // Update last invoice banner
    const banner = document.getElementById('dealLastInvoice');
    const link = document.getElementById('dealLastInvLink');
    const nextEl = document.getElementById('dealNextInvNum');
    if (invData.invoice_number) {
      banner.style.display = 'flex';
      link.textContent = invData.invoice_number;
      link.dataset.dealId = invData.id;
      // Build prefix + next
      const prefix = invData.invoice_number.replace(/\d+$/, '');
      const nextNum = invData.next_number;
      nextEl.textContent = prefix + String(nextNum).padStart(3, '0');
      document.getElementById('dealNextInvNum').dataset.prefix = prefix;
      document.getElementById('dealNextInvNum').dataset.num = nextNum;
    } else {
      banner.style.display = 'none';
    }
    renderDealYears();
    renderDealMonths();
    renderDealsTable();
    dealAutoLinkSellers();
  } catch { showToast('Failed to load deals', 'error'); }
}

function scrollToLastInvoice(e) {
  e.preventDefault();
  if (!_lastInvoiceId) return;
  const row = document.getElementById(`deal-row-${_lastInvoiceId}`);
  if (row) {
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.add('deal-row-highlight');
    setTimeout(() => row.classList.remove('deal-row-highlight'), 2000);
  }
}

function copyNextInvoice() {
  const el = document.getElementById('dealNextInvNum');
  if (!el || !el.textContent) return;
  const done = () => showToast(`Copied ${el.textContent}`, 'success');
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(el.textContent).then(done, () => showToast('Could not copy. The number is ' + el.textContent, 'error'));
  else showToast('The next number is ' + el.textContent, 'info');
}

// Years added with + are remembered on this device, so the tab is still there next time
const DEAL_YEARS_KEY = 'lpgp:dealYears';
function dealExtraYears() {
  try { return (JSON.parse(localStorage.getItem(DEAL_YEARS_KEY)) || []).map(String).filter(y => /^\d{4}$/.test(y)); } catch { return []; }
}
// The year tabs: every year a deal is filed under, any year added with +, and 2027
function renderDealYears() {
  const box = document.getElementById('dealYearFilters');
  if (!box) return;
  const years = new Set(['2027', ...dealExtraYears()]);
  dealsData.forEach(d => { const y = dealYearOf(d); if (y) years.add(y); });
  if (_dealYearFilter !== 'all') years.add(_dealYearFilter);
  const tab = (yr, label) => `<button class="deal-q-btn${_dealYearFilter === yr ? ' active' : ''}" data-yr="${yr}" onclick="setDealYear(this,'${yr}')">${label}</button>`;
  box.innerHTML = tab('all', 'All') + [...years].sort((a, b) => b.localeCompare(a)).map(y => tab(y, y)).join('') +
    '<button class="deal-q-btn deal-q-add" onclick="addDealYear()" title="Add a year" aria-label="Add a year">+</button>';
}

function setDealYear(btn, yr) {
  _dealYearFilter = yr;
  document.querySelectorAll('#dealYearFilters .deal-q-btn').forEach(b => b.classList.toggle('active', b.dataset.yr === yr));
  renderDealsTable();
}

// + turns into a small box to type the year in; Enter adds it, Esc leaves it
function addDealYear() {
  const box = document.getElementById('dealYearFilters');
  const add = box?.querySelector('.deal-q-add');
  if (!add || box.querySelector('.deal-q-yearin')) return;
  const input = document.createElement('input');
  input.className = 'deal-q-yearin'; input.type = 'text'; input.inputMode = 'numeric'; input.maxLength = 4;
  input.placeholder = 'Year'; input.setAttribute('aria-label', 'Year to add');
  let done = false;
  const finish = keep => {
    if (done) return;
    done = true;
    const yr = input.value.trim();
    if (keep && /^20\d{2}$/.test(yr)) {
      try { localStorage.setItem(DEAL_YEARS_KEY, JSON.stringify([...new Set([...dealExtraYears(), yr])])); } catch { /* the tab still shows until the page is reloaded */ }
      _dealYearFilter = yr;
      renderDealYears();
      renderDealsTable();
      document.querySelector(`#dealYearFilters [data-yr="${yr}"]`)?.focus();
      return;
    }
    if (keep && yr) showToast('Type the year as four digits, like 2028', 'error');
    renderDealYears();
    document.querySelector('#dealYearFilters .deal-q-add')?.focus();
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur', () => finish(!!input.value.trim()));
  add.replaceWith(input);
  input.focus();
}

function setDealQ(btn, q) {
  _dealQFilter = q;
  document.querySelectorAll('#page-deals [data-q]').forEach(b => b.classList.toggle('active', b.dataset.q === q));
  renderDealsTable();
}

// The two month lists run from the first month any deal belongs to, to the last
function renderDealMonths() {
  const from = document.getElementById('dealRangeFrom'), to = document.getElementById('dealRangeTo');
  if (!from || !to) return;
  const keys = dealsData.map(dealMonthKey).filter(Boolean).concat([_dealRangeFrom, _dealRangeTo].filter(Boolean)).sort();
  const months = [];
  if (keys.length) {
    let [y, m] = keys[0].split('-').map(Number);
    const [ly, lm] = keys[keys.length - 1].split('-').map(Number);
    for (let i = 0; i < 240 && (y < ly || (y === ly && m <= lm)); i++) {
      months.push(`${y}-${String(m).padStart(2, '0')}`);
      if (++m > 12) { m = 1; y++; }
    }
  }
  const label = k => `${DEAL_MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}`;
  const fill = (sel, any, cur, list) => {
    sel.innerHTML = `<option value="">${any}</option>` + list.map(k => `<option value="${k}"${k === cur ? ' selected' : ''}>${label(k)}</option>`).join('');
    sel.classList.toggle('is-set', !!cur);
  };
  fill(from, 'From any month', _dealRangeFrom, months);
  fill(to, 'any month', _dealRangeTo, [...months].reverse());
}

function setDealRange() {
  _dealRangeFrom = document.getElementById('dealRangeFrom')?.value || '';
  _dealRangeTo   = document.getElementById('dealRangeTo')?.value   || '';
  // Chosen the wrong way round: read it as the same two months in order
  if (_dealRangeFrom && _dealRangeTo && _dealRangeFrom > _dealRangeTo) [_dealRangeFrom, _dealRangeTo] = [_dealRangeTo, _dealRangeFrom];
  const active = _dealRangeFrom || _dealRangeTo;
  document.getElementById('dealRangeClear')?.classList.toggle('hidden', !active);
  // When a range is active, clear Q/year filters so they don't conflict
  if (active) {
    _dealQFilter = 'all';
    _dealYearFilter = 'all';
    document.querySelectorAll('#page-deals [data-q]').forEach(b => b.classList.toggle('active', b.dataset.q === 'all'));
    document.querySelectorAll('#page-deals [data-yr]').forEach(b => b.classList.toggle('active', b.dataset.yr === 'all'));
  }
  renderDealMonths();
  renderDealsTable();
}

function clearDealRange() {
  _dealRangeFrom = ''; _dealRangeTo = '';
  document.getElementById('dealRangeClear')?.classList.add('hidden');
  renderDealMonths();
  renderDealsTable();
}

// Back to every deal: the search, the rep, the event, the year, the quarter and the months
function clearDealFilters() {
  const search = document.getElementById('dealSearch'), by = document.getElementById('dealByFilter'), ev = document.getElementById('dealEventFilter');
  if (search) search.value = '';
  if (by) by.value = '';
  if (ev) ev.value = '';
  _dealEventFilter = ''; _dealQFilter = 'all'; _dealYearFilter = 'all'; _dealRangeFrom = ''; _dealRangeTo = '';
  document.getElementById('dealRangeClear')?.classList.add('hidden');
  document.querySelectorAll('#page-deals [data-q]').forEach(b => b.classList.toggle('active', b.dataset.q === 'all'));
  renderDealYears();
  renderDealMonths();
  renderDealsTable();
}

// Under the figures: how many deals are listed and what narrowed them, with one way back
function renderDealShown(filtered) {
  const el = document.getElementById('dealShown');
  if (!el) return;
  const total = dealsData.length, n = filtered.length;
  const search = (document.getElementById('dealSearch')?.value || '').trim();
  const by = document.getElementById('dealByFilter')?.value || '';
  const evSel = document.getElementById('dealEventFilter');
  const evName = _dealEventFilter ? [...(evSel?.options || [])].find(o => o.value === String(_dealEventFilter))?.textContent || 'one event' : '';
  const mLabel = k => `${DEAL_MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}`;
  const Q_WORDS = { Q1: 'Nov to Jan', Q2: 'Feb to Apr', Q3: 'May to Jul', Q4: 'Aug to Oct' };
  const chips = [];
  if (_dealRangeFrom || _dealRangeTo) chips.push(_dealRangeFrom && _dealRangeTo ? (_dealRangeFrom === _dealRangeTo ? mLabel(_dealRangeFrom) : `${mLabel(_dealRangeFrom)} to ${mLabel(_dealRangeTo)}`) : _dealRangeFrom ? `From ${mLabel(_dealRangeFrom)}` : `Up to ${mLabel(_dealRangeTo)}`);
  if (_dealYearFilter !== 'all') chips.push(_dealYearFilter);
  if (_dealQFilter !== 'all') chips.push(`${_dealQFilter} (${Q_WORDS[_dealQFilter]})`);
  if (by) chips.push(`Sold by ${[...(document.getElementById('dealByFilter')?.options || [])].find(o => o.value === by)?.textContent || by}`);
  if (evName) chips.push(evName);
  if (search) chips.push(`\u201c${search}\u201d`);
  const count = !chips.length || n === total ? `${n} deal${n === 1 ? '' : 's'}` : `${n} of ${total} deal${total === 1 ? '' : 's'}`;
  el.innerHTML = `<b>${count}</b>` + chips.map(c => `<span class="dl-chip">${esc(c)}</span>`).join('') +
    (chips.length ? '<button type="button" class="dl-link" onclick="clearDealFilters()">Clear filters</button>' : '');
  const all = document.getElementById('dealSelectAll');
  if (all) {
    const every = n > 0 && filtered.every(d => _selectedDealIds.has(d.id));
    all.hidden = !n;
    all.classList.toggle('is-on', every);
    all.setAttribute('aria-pressed', every ? 'true' : 'false');
    all.querySelector('span').textContent = every ? 'Clear selection' : 'Select all';
  }
}

function setDealEvent(eventId) {
  _dealEventFilter = eventId;
  renderDealsTable();
}

// The month a deal belongs to as YYYY-MM: its business month ("26 - Sep"), or
// failing that the month of its invoice. null when neither is known.
function dealMonthKey(d) {
  const raw = (d.deal_month || '').trim();
  if (!raw) return d.invoice_date ? String(d.invoice_date).slice(0, 7) : null;
  const m = raw.match(/^(\d{2})\s*[-–]\s*([A-Za-z]{3})/);
  if (!m) return null;
  const yr2 = parseInt(m[1], 10);
  const mo = DEAL_MONTHS.findIndex(mn => mn.toLowerCase() === m[2].toLowerCase()) + 1;
  return mo ? `${yr2 >= 50 ? 1900 + yr2 : 2000 + yr2}-${String(mo).padStart(2, '0')}` : null;
}
// The year tab a deal sits under: the year it is filed for, else its invoice's
// year, else the year of its business month.
function dealYearOf(d) {
  if (d.fiscal_year) return String(d.fiscal_year);
  if (d.invoice_date) return String(d.invoice_date).slice(0, 4);
  const mk = dealMonthKey(d);
  return mk ? mk.slice(0, 4) : null;
}

function dealPassesFilter(d) {
  const q = _dealQFilter;
  const yr = _dealYearFilter;
  const search = (document.getElementById('dealSearch')?.value || '').trim().toLowerCase();
  const byFilter = document.getElementById('dealByFilter')?.value || '';
  if (search && ![(d.company||''),(d.title||''),(d.contact_name||''),(d.invoice_number||'')].some(s => s.toLowerCase().includes(search))) return false;
  if (byFilter && dealRepKey(d) !== byFilter) return false;
  if (_dealEventFilter) {
    const evtId = String(_dealEventFilter);
    if (!Array.isArray(d.events) || !d.events.some(ev => String(ev.event_id) === evtId)) return false;
  }
  // Q1/Q2/Q3/Q4 and Year tabs → invoice_date (tax purposes)
  const invDateStr   = d.invoice_date ? String(d.invoice_date).slice(0, 10) : null;
  const invMonthNum  = invDateStr ? parseInt(invDateStr.slice(5, 7), 10) : null;
  // Range filter → deal_month field (business month, independent of invoice date)
  const dealMonthStr = dealMonthKey(d);
  if (_dealRangeFrom || _dealRangeTo) {
    if (!dealMonthStr) return false;
    if (_dealRangeFrom && dealMonthStr < _dealRangeFrom) return false;
    if (_dealRangeTo   && dealMonthStr > _dealRangeTo)   return false;
    return true;
  }
  if (yr !== 'all') {
    // fiscal_year takes priority; then invoice_date's calendar year; then the
    // year encoded in the business month ("26 - Sep"), so a deal entered with
    // neither an explicit year nor an invoice date still lands on a year tab
    // instead of only showing under All Years.
    const dealYear = dealYearOf(d);
    if (!dealYear || dealYear !== yr) return false;
  }
  if (q !== 'all') {
    const months = DEAL_VAT_QUARTERS[q];
    if (!invMonthNum) return false;
    if (!months.includes(invMonthNum)) return false;
  }
  return true;
}

// With one event chosen, a deal split over several events shows only that event's share:
// its part of the deal value, and the same part of what was paid and of the VAT.
// The share is the event's allocation over all the deal's allocations.
function dealEventShare(d) {
  if (!_dealEventFilter || !Array.isArray(d.events) || d.events.length < 2) return null;
  const ev = d.events.find(e => String(e.event_id) === String(_dealEventFilter));
  if (!ev) return null;
  const sum = d.events.reduce((a, e) => a + (parseFloat(e.allocated_amount) || 0), 0);
  const ratio = sum > 0 ? (parseFloat(ev.allocated_amount) || 0) / sum : 1 / d.events.length;
  const part = v => (v == null || v === '' ? v : Math.round(parseFloat(v) * ratio * 100) / 100);
  return { ratio, eventName: ev.event_name || 'this event', count: d.events.length,
    amount: sum > 0 ? parseFloat(ev.allocated_amount) || 0 : part(d.amount),
    paid_inc_vat: part(d.paid_inc_vat), tax_vat: part(d.tax_vat) };
}

function renderDealsTable() {
  const filtered = dealsData.filter(dealPassesFilter);
  const tbody = document.getElementById('dealsTableBody');
  const empty = document.getElementById('dealsEmpty');
  const tfoot = document.getElementById('dealsTfoot');

  if (!filtered.length) {
    tbody.innerHTML = ''; tfoot.innerHTML = '';
    window._dealCurrentFiltered = [];
    // Nothing matches the filters is not the same as no deals at all
    const narrowed = dealsData.length > 0;
    empty.querySelector('.empty-title').textContent = narrowed ? 'No deals match' : 'No deals here yet';
    empty.querySelector('.empty-hint').textContent = narrowed ? 'Nothing fits the search and filters above. Clear them to see every deal.' : 'Add a deal, or bring them in with Update from spreadsheet.';
    empty.querySelector('[data-empty="add"]').hidden = narrowed;
    empty.querySelector('[data-empty="clear"]').hidden = !narrowed;
    empty.classList.remove('hidden');
    renderDealTotals([], tfoot);
    renderDealShown([]);
    return;
  }
  empty.classList.add('hidden');

  // The rep filter: the people deals are down to, by name, then any initials
  // typed on deals that are not linked to anyone on the staff list
  const byEl = document.getElementById('dealByFilter');
  if (byEl) {
    const currentBy = byEl.value;
    const reps = new Map();
    dealsData.forEach(d => {
      const k = dealRepKey(d);
      if (k && !reps.has(k)) reps.set(k, d.sales_employee_id ? (d.sales_name || d.initials || 'Someone') : k.slice(1));
    });
    const sorted = [...reps].sort((a, b) => a[1].localeCompare(b[1]));
    const opts = list => list.map(([k, label]) => `<option value="${esc(k)}"${k === currentBy ? ' selected' : ''}>${esc(label)}</option>`).join('');
    const people = sorted.filter(([k]) => k[0] === 'p'), loose = sorted.filter(([k]) => k[0] === 'i');
    byEl.innerHTML = '<option value="">All reps</option>'
      + (people.length && loose.length ? `<optgroup label="Staff">${opts(people)}</optgroup><optgroup label="Initials only">${opts(loose)}</optgroup>` : opts(people) + opts(loose));
    if (currentBy && !reps.has(currentBy)) byEl.value = '';
  }

  const symMap = { GBP:'£', USD:'$', AED:'AED ', PHP:'₱', EUR:'€' };
  const dash = '<span class="deal-muted">—</span>';
  const FLAG_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>';
  const CLIP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>';
  const TICK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  const DOC_SVG  = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
  const TRASH_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>';

  tbody.innerHTML = filtered.map(d => {
    const sym = symMap[d.currency] || '£';
    const share     = dealEventShare(d);
    const paidAmt   = parseFloat(share ? share.paid_inc_vat : d.paid_inc_vat) || 0;
    const dealAmt   = parseFloat(share ? share.amount : d.amount) || 0;
    const taxAmt    = parseFloat(share ? share.tax_vat : d.tax_vat) || 0;
    const hasPaid   = d.paid_inc_vat != null && paidAmt > 0;
    // Paid in full means the deal value plus its VAT. Anything else that has
    // been paid (short or over) gets a yellow cell so someone looks at it.
    const expectedAmt = dealAmt + taxAmt;
    const paidOff     = hasPaid && Math.abs(paidAmt - expectedAmt) >= 0.01;
    const isFlagged = !!d.is_flagged;
    const isSelected = _selectedDealIds.has(d.id);
    // A flagged row wears the flag tint whatever its payment state.
    const rowClass = ['deal-row', isFlagged ? 'deal-row-flagged' : (hasPaid ? 'deal-row-paid' : ''), isSelected ? 'deal-row-selected' : '']
      .filter(Boolean).join(' ');

    // Editable cell. `cls` joins the cell's own classes; `extra` is any
    // further attribute (a context-menu hook, say).
    const ec = (field, type, val, display, cls = '', extra = '') => {
      const hlKey = `dhl:${d.id}-${field}`;
      const isHl = localStorage.getItem(hlKey) === '1';
      return `<td class="deal-cell-edit${cls ? ' ' + cls : ''}${isHl ? ' deal-cell-orange' : ''}" data-id="${d.id}" data-field="${field}" data-type="${type}" data-val="${String(val ?? '').replace(/"/g, '&quot;')}" data-hlkey="${hlKey}" onclick="dealCellClick(this)" ${extra}>${display}</td>`;
    };

    const paidDisplay = !hasPaid ? dash : `<span class="${paidOff ? 'deal-paid-off' : 'deal-paid-fig'}">${sym}${fmt(paidAmt)}</span>`;
    const paidTitle   = paidOff
      ? ` title="Paid ${sym}${fmt(paidAmt)}, expected ${sym}${fmt(expectedAmt)} (deal value + VAT) · ${paidAmt < expectedAmt ? sym + fmt(expectedAmt - paidAmt) + ' short' : sym + fmt(paidAmt - expectedAmt) + ' over'}"`
      : '';
    const dateCell = (iso) => iso ? dealShortDate(iso) : dash;
    const notesDisplay = d.notes ? `<span class="deal-notes-cell" title="${esc(d.notes)}">${esc(d.notes)}</span>` : dash;
    const coHlKey = `dhl:${d.id}-company`;
    const coHl = localStorage.getItem(coHlKey) === '1';

    // Paperwork, in one glyph: how many files are on record, or an amber "!"
    // when the invoice still has to be sent. The signed copy has its own tick.
    const st = dealAgreementStatus(d);
    const nFiles = (d.invoice1_name ? 1 : 0) + (d.invoice2_name ? 1 : 0);
    const filesCls  = nFiles ? '' : (st.key === 'need_invoice' ? ' is-todo' : ' is-none');
    const filesGlyph = nFiles ? `${CLIP_SVG}${nFiles > 1 ? nFiles : ''}` : (st.key === 'need_invoice' ? '!' : '—');

    return `<tr id="deal-row-${d.id}" class="${rowClass}">
      <td class="deal-td-mark">
        <input type="checkbox" class="deal-select-cb" ${isSelected ? 'checked' : ''} onclick="event.stopPropagation();toggleDealSelect(${d.id})" title="Select">
        <button type="button" class="deal-flag${isFlagged ? ' is-on' : ''}" onclick="event.stopPropagation();dealToggleFlag(${d.id})" title="${isFlagged ? 'Flagged — click to clear' : 'Flag this row'}">${FLAG_SVG}</button>
      </td>
      ${ec('deal_month', 'period', d.deal_month || '', dealPeriodDisplayHtml(d), 'deal-td-month')}
      <td class="deal-cell-company${coHl ? ' deal-cell-orange' : ''}" data-id="${d.id}" data-hlkey="${coHlKey}" onclick="dealCompanyClick(event,${d.id},this)" title="Open the deal · Shift+click to highlight"><span class="deal-co-link">${esc(d.company || d.title)}</span>${d.office_seen === false ? `<span class="deal-new" title="Added by ${esc(d.sales_name || 'the sales team')} from the staff portal">New</span>` : ''}</td>
      ${share
        // This event's share: worked out from the whole deal, so not edited here (open the deal to change it)
        ? `<td class="deal-num dt-r deal-share" title="${esc(share.eventName)}'s share (${Math.round(share.ratio * 100)}%) of a deal split over ${share.count} events · whole deal ${sym}${fmt(parseFloat(d.amount) || 0)}"><span class="deal-figure">${sym}${fmt(dealAmt)}</span><small>of ${sym}${fmt(parseFloat(d.amount) || 0)}</small></td>
          <td class="deal-num dt-r deal-share" title="${esc(share.eventName)}'s share of ${sym}${fmt(parseFloat(d.paid_inc_vat) || 0)} paid on the whole deal">${paidDisplay}${hasPaid ? `<small>of ${sym}${fmt(parseFloat(d.paid_inc_vat) || 0)}</small>` : ''}</td>
          <td class="deal-num dt-r deal-share">${taxAmt ? `${sym}${fmt(taxAmt)}` : dash}</td>`
        : `${ec('amount', 'number', d.amount || 0, `<span class="deal-figure">${sym}${fmt(dealAmt)}</span>`, 'deal-num dt-r')}
      ${ec('paid_inc_vat', 'number', d.paid_inc_vat ?? '', paidDisplay, `deal-num dt-r${paidOff ? ' deal-cell-check' : ''}`, `oncontextmenu="dealCellContextMenu(event,this)"${paidTitle}`)}
      ${ec('tax_vat', 'number', d.tax_vat ?? '', d.tax_vat ? `${sym}${fmt(parseFloat(d.tax_vat))}` : dash, 'deal-num dt-r')}`}
      ${ec('invoice_date', 'date', d.invoice_date || '', dateCell(d.invoice_date), 'deal-td-date')}
      ${ec('paid_date', 'paydates', d.paid_date || '', dealPaidOnHtml(d, paidAmt >= expectedAmt - 0.01 && hasPaid, dash), 'deal-td-date deal-td-paid', `title="${esc(dealPaidOnTitle(d, paidAmt >= expectedAmt - 0.01 && hasPaid))}"`)}
      ${ec('bank', 'select-bank', d.bank || '', esc(d.bank || '') || dash, 'deal-td-bank')}
      ${ec('invoice_number', 'text', d.invoice_number || '', d.invoice_number ? `<span class="deal-inv-num">${esc(d.invoice_number)}</span>` : dash)}
      <td class="deal-td-files" onclick="openDealInvoicePanel(${d.id})" title="${esc(st.title)} · click to view or upload"><span class="deal-files${filesCls}">${filesGlyph}</span></td>
      <td class="deal-cell-toggle deal-td-signed" onclick="dealToggleBool(${d.id},'signature_received',${!!d.signature_received})" title="${d.signature_received ? 'Signed copy received — click to clear' : 'Click when the signed copy arrives'}">${d.signature_received ? `<span class="deal-tick">${TICK_SVG}</span>` : dash}</td>
      ${ec('sales_employee_id', 'person', d.sales_employee_id || '', dealSoldByShort(d) ? `<span class="deal-by${d.sales_employee_id ? '' : ' is-loose'}">${esc(dealSoldByShort(d))}</span>` : dash, 'dt-c deal-td-by', `title="${esc(dealSoldByTitle(d))}"`)}
      ${ec('notes', 'textarea', d.notes || '', notesDisplay, 'deal-td-notes')}
      <td class="deal-act-cell">
        <button class="deal-act-invoice" onclick="event.stopPropagation();openInvoiceGenModal(${d.id})" title="Make the invoice for this deal">${DOC_SVG}<span>Generate invoice</span></button>
        <button class="deal-act-del" onclick="event.stopPropagation();deleteDeal(${d.id})" title="Delete deal">${TRASH_SVG}</button>
      </td>
    </tr>`;
  }).join('');

  window._dealCurrentFiltered = filtered;
  // Totals for one event count only its share of split deals
  renderDealTotals(filtered.map(d => { const sh = dealEventShare(d); return sh ? { ...d, amount: sh.amount, paid_inc_vat: sh.paid_inc_vat, tax_vat: sh.tax_vat } : d; }), tfoot);
  renderDealsByInitials(filtered);
  renderDealShown(filtered);
  updateDealSelectionUI();
}

let _dealCellMenuTd = null;
function dealCellContextMenu(evt, td) {
  evt.preventDefault();
  _dealCellMenuTd = td;
  const menu = document.getElementById('dealCellMenu');
  const isHl = td.classList.contains('deal-cell-orange');
  document.getElementById('dealCellMenuHL').style.display = isHl ? 'none' : 'block';
  document.getElementById('dealCellMenuClear').style.display = isHl ? 'block' : 'none';
  menu.style.display = 'block';
  const x = Math.min(evt.clientX, window.innerWidth - 200);
  const y = Math.min(evt.clientY, window.innerHeight - 80);
  menu.style.left = x + 'px';
  menu.style.top  = y + 'px';
  const close = () => { menu.style.display = 'none'; document.removeEventListener('click', close); document.removeEventListener('contextmenu', close); };
  setTimeout(() => { document.addEventListener('click', close); document.addEventListener('contextmenu', close); }, 0);
}
function dealCellMenuAction(action) {
  const td = _dealCellMenuTd;
  if (!td) return;
  const hlKey = td.dataset.hlkey;
  if (!hlKey) return;
  if (action === 'hl') { localStorage.setItem(hlKey, '1'); td.classList.add('deal-cell-orange'); }
  else { localStorage.removeItem(hlKey); td.classList.remove('deal-cell-orange'); }
  document.getElementById('dealCellMenu').style.display = 'none';
}

function dealCompanyClick(evt, id, td) {
  if (evt.shiftKey) {
    const hlKey = td.dataset.hlkey || `dhl:${id}-company`;
    const isHl = localStorage.getItem(hlKey) === '1';
    if (isHl) { localStorage.removeItem(hlKey); td.classList.remove('deal-cell-orange'); }
    else { localStorage.setItem(hlKey, '1'); td.classList.add('deal-cell-orange'); }
    return;
  }
  openDealModal(id);
}

function dealCellClick(td) {
  // Don't open editor if clicking a link/button inside the cell
  if (event.target.tagName === 'A' || event.target.tagName === 'BUTTON' || event.target.closest('a,button')) return;
  // Shift+click = toggle orange highlight
  if (event.shiftKey) {
    const hlKey = td.dataset.hlkey;
    if (hlKey) {
      const isHl = localStorage.getItem(hlKey) === '1';
      if (isHl) { localStorage.removeItem(hlKey); td.classList.remove('deal-cell-orange'); }
      else { localStorage.setItem(hlKey, '1'); td.classList.add('deal-cell-orange'); }
    }
    return;
  }
  // Already editing
  if (td.querySelector('input,select')) return;
  if (td.dataset.type === 'person') { dealSoldByCellEdit(td); return; }
  if (td.dataset.type === 'paydates') { dealPayDatesEdit(td); return; }
  const id = parseInt(td.dataset.id);
  const field = td.dataset.field;
  const type = td.dataset.type;
  const val = td.dataset.val;
  const originalHTML = td.innerHTML;

  let input;
  let periodMonth, periodYear; // the two selects of a period editor
  if (type === 'period') {
    // Month + year pickers, like the deal form. Focus moving between the two
    // must not commit, so the container's focusout is what commits (below).
    const deal = dealsData.find(x => x.id === id) || {};
    const parsed = parseDealMonth(val);
    const fallbackDt = new Date(deal.invoice_date || deal.created_at || Date.now());
    input = document.createElement('span');
    input.className = 'deal-inline-period';
    periodMonth = document.createElement('select');
    periodYear  = document.createElement('select');
    periodMonth.className = periodYear.className = 'deal-inline-select';
    fillPeriodSelects(periodMonth, periodYear,
      parsed ? parsed.month : fallbackDt.getMonth() + 1,
      dealYearOf(deal) || String(fallbackDt.getFullYear()));
    input.append(periodMonth, periodYear);
  } else if (type === 'select') {
    input = document.createElement('select');
    input.className = 'deal-inline-select';
    DEAL_STAGES.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s; opt.textContent = s;
      if (s === val) opt.selected = true;
      input.appendChild(opt);
    });
  } else if (type === 'select-bank') {
    input = document.createElement('select');
    input.className = 'deal-inline-select';
    ['','HSBC','Stripe'].forEach(s => {
      const opt = document.createElement('option');
      opt.value = s; opt.textContent = s || '—';
      if (s === val) opt.selected = true;
      input.appendChild(opt);
    });
  } else if (type === 'textarea') {
    input = document.createElement('textarea');
    input.className = 'deal-inline-input';
    input.value = val;
    input.rows = 2;
    input.style.resize = 'vertical';
    input.style.minHeight = '48px';
  } else {
    input = document.createElement('input');
    input.className = 'deal-inline-input';
    input.type = type === 'number' ? 'number' : type === 'date' ? 'date' : 'text';
    input.value = val;
    if (type === 'number') { input.step = '0.01'; input.min = '0'; }
    if (field === 'initials') { input.maxLength = 4; input.style.textTransform = 'uppercase'; input.style.width = '46px'; }
    if (field === 'invoice_number') input.style.fontFamily = 'monospace';
  }

  td.innerHTML = '';
  td.appendChild(input);
  if (type === 'period') periodMonth.focus(); else input.focus();
  if (input.tagName !== 'TEXTAREA' && (input.type === 'text' || input.type === 'number')) input.select();

  if (type === 'period') {
    let done = false;
    const commitPeriod = async () => {
      if (done) return; done = true;
      const month = parseInt(periodMonth.value, 10), year = parseInt(periodYear.value, 10);
      td.innerHTML = originalHTML;
      // The month signed is one fact; the programme year (the year tab) is
      // another and is not touched here. A deal with no programme year yet
      // takes this year, so it still lands on a tab.
      const cur = dealsData.find(d => d.id === id);
      const ok = await dealPatchField(id, 'deal_month', dealMonthText(month, year))
              && (cur && cur.fiscal_year ? true : await dealPatchField(id, 'fiscal_year', year));
      if (ok) {
        const idx = dealsData.findIndex(d => d.id === id);
        if (idx !== -1) { dealsData[idx].deal_month = dealMonthText(month, year); if (!dealsData[idx].fiscal_year) dealsData[idx].fiscal_year = year; }
        renderDealsTable();
      }
    };
    const cancelPeriod = () => { done = true; td.innerHTML = originalHTML; };
    // Only commit when focus leaves the editor entirely, not when it hops between the two selects
    input.addEventListener('focusout', e => { if (!input.contains(e.relatedTarget)) commitPeriod(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter')  { e.preventDefault(); commitPeriod(); }
      if (e.key === 'Escape') { cancelPeriod(); }
    });
    return;
  }

  const commit = async () => {
    let newVal = input.value;
    if (field === 'initials') newVal = newVal.toUpperCase();
    if (type === 'number') newVal = newVal === '' ? null : parseFloat(newVal);
    if (type === 'date') newVal = newVal || null;
    td.innerHTML = originalHTML; // restore immediately for snappy feel
    const ok = await dealPatchField(id, field, newVal);
    if (ok) {
      const idx = dealsData.findIndex(d => d.id === id);
      if (idx !== -1) dealsData[idx][field] = newVal;
      // Instantly update row green/white when paid amount changes
      if (field === 'paid_inc_vat') {
        const row = document.getElementById(`deal-row-${id}`);
        if (row) {
          const paid = parseFloat(newVal) || 0;
          row.classList.toggle('deal-row-paid', paid > 0);
        }
      }
      renderDealsTable();
    }
  };

  const cancel = () => { td.innerHTML = originalHTML; };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (type !== 'textarea' || e.ctrlKey || e.metaKey)) { e.preventDefault(); input.blur(); }
    if (e.key === 'Escape') { input.removeEventListener('blur', commit); cancel(); }
  });
}

/**
 * Where a deal stands on paperwork. Mirrors agreementStatus() in bridge.js, so
 * the tracker and the sales CRM say the same thing about the same deal.
 *
 * Keyed off the FILE, not the "sent" tick: a deal can be marked sent with
 * nothing filed, and that still means someone has to produce the document.
 */
function dealAgreementStatus(d) {
  if (d.signature_received) {
    return { key: 'signed', label: '✓ Signed', cls: 'deal-inv-filed-badge', title: d.invoice2_name || 'Signed copy received' };
  }
  if (!d.invoice1_name) {
    return {
      key: 'need_invoice',
      label: '! Need to send invoice',
      cls: 'deal-inv-todo-badge',
      title: d.invoice_agreement_sent
        ? 'Marked sent, but no document is on file — upload it here'
        : 'No agreement or invoice on file yet — send one and upload it here',
    };
  }
  return {
    key: 'awaiting_signature',
    label: '⧗ Awaiting signature',
    cls: 'deal-inv-await-badge',
    title: `Sent: ${d.invoice1_name} — waiting on the signed copy`,
  };
}

function openDealInvoicePanel(dealId) {
  const deal = dealsData.find(d => d.id === dealId);
  if (!deal) return;
  const body = document.getElementById('dealInvoicePanelBody');

  // Slot 1 is what we send the client; slot 2 is what comes back signed.
  function slotHtml(n) {
    const name = n === 1 ? deal.invoice1_name : deal.invoice2_name;
    const label = n === 1 ? 'Agreement / invoice sent' : 'Signed copy';
    const emptyHint = n === 1
      ? "Nothing on file — send the client their agreement, then upload it here"
      : "Upload the countersigned copy once it comes back";
    return `<div id="dealInvSlot${n}" style="border:1px solid ${name ? 'rgba(95,211,150,0.35)' : 'var(--border)'};background:${name ? 'var(--positive-soft)' : 'transparent'};border-radius:4px;padding:14px 16px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">
        <div style="font:700 12px/1 var(--font-mono);color:var(--muted)">${label}</div>
        ${name ? '<span style="font:700 10px/1.6 var(--font-mono);color:var(--positive);background:rgba(95,211,150,0.18);padding:2px 8px;border-radius:6px">✓ ON FILE</span>' : ''}
      </div>
      ${name
        ? `<div style="display:flex;align-items:center;gap:10px">
            <a href="/api/deals/${dealId}/invoice/${n}" target="_blank" style="font-size:13px;font-weight:600;color:var(--positive);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(name)}">📄 ${esc(name)}</a>
            <button class="btn btn-ghost btn-sm" style="color:var(--negative);flex-shrink:0" onclick="dealInvoiceDelete(${dealId},${n})">Remove</button>
          </div>`
        : `<label style="display:flex;align-items:center;gap:10px;cursor:pointer">
            <span style="font-size:13px;color:var(--muted);flex:1">${emptyHint}</span>
            <input type="file" accept=".pdf,.doc,.docx" style="display:none" onchange="dealInvoiceUpload(event,${dealId},${n})">
            <button class="btn btn-ghost btn-sm" style="flex-shrink:0" onclick="this.previousElementSibling.click()">Upload PDF / Word</button>
          </label>`
      }
      ${n === 2 ? `
      <label style="display:flex;align-items:center;gap:8px;margin-top:12px;padding-top:12px;border-top:1px solid var(--border);cursor:pointer">
        <input type="checkbox" id="dealSignedTick" ${deal.signature_received ? 'checked' : ''}
               onchange="dealSetSigned(${dealId}, this.checked)" style="width:15px;height:15px;cursor:pointer">
        <span style="font-size:13px;font-weight:600">Signed</span>
        <span style="font-size:12px;color:var(--muted)">— tick once they've signed and returned it</span>
      </label>` : ''}
    </div>`;
  }

  const st = dealAgreementStatus(deal);
  const banner = st.key === 'need_invoice'
    ? `<div style="border:1px solid rgba(234,88,12,0.35);background:rgba(234,88,12,0.12);border-radius:4px;padding:12px 14px;font-size:13px;color:#f59e0b">
         <strong>Need to send invoice.</strong> ${esc(deal.company || deal.title || 'This deal')} has no agreement on file${deal.invoice_agreement_sent ? ' despite being marked sent' : ''} — send it, then upload it below.
       </div>`
    : st.key === 'awaiting_signature'
      ? `<div style="border:1px solid var(--border);background:var(--surface-2);border-radius:4px;padding:12px 14px;font-size:13px;color:var(--muted)">
           Agreement sent. Waiting on the signed copy — upload it and tick <strong>Signed</strong> when it arrives.
         </div>`
      : '';

  body.innerHTML = banner + slotHtml(1) + slotHtml(2);
  openModal('dealInvoicePanel');
}

/** Tick/untick the signature on a deal from the invoice panel. */
async function dealSetSigned(dealId, signed) {
  const ok = await dealPatchField(dealId, 'signature_received', signed);
  if (!ok) { showToast('Could not update', 'error'); return; }
  const idx = dealsData.findIndex(d => d.id === dealId);
  if (idx !== -1) dealsData[idx].signature_received = signed;
  showToast(signed ? 'Marked as signed' : 'Signature cleared', 'success');
  openDealInvoicePanel(dealId);
  renderDealsTable();
}

async function dealInvoiceUpload(evt, dealId, n) {
  const file = evt.target.files[0];
  if (!file) return;
  const allowed = ['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
  if (!allowed.includes(file.type)) { showToast('Only PDF or Word files allowed', 'error'); return; }
  const reader = new FileReader();
  reader.onload = async e => {
    const base64 = e.target.result.split(',')[1];
    const res = await fetch(`/api/deals/${dealId}/invoice/${n}`, {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ invoice_name: file.name, invoice_data: base64 })
    });
    if (!res.ok) { showToast('Upload failed', 'error'); return; }
    showToast(n === 1 ? 'Agreement uploaded' : 'Signed copy uploaded', 'success');
    const idx = dealsData.findIndex(d => d.id === dealId);
    if (idx !== -1) {
      if (n === 1) { dealsData[idx].invoice1_name = file.name; dealsData[idx].invoice1_data = base64; }
      else         { dealsData[idx].invoice2_name = file.name; dealsData[idx].invoice2_data = base64; }
    }
    // Uploading the signed copy is the moment it's signed — tick it in the
    // same motion rather than leaving the deal reading "awaiting signature".
    if (n === 2 && idx !== -1 && !dealsData[idx].signature_received) {
      await dealSetSigned(dealId, true);
      return;
    }
    openDealInvoicePanel(dealId);
    renderDealsTable();
  };
  reader.readAsDataURL(file);
}

async function dealInvoiceDelete(dealId, n) {
  if (!confirm(`Remove invoice ${n}?`)) return;
  const res = await fetch(`/api/deals/${dealId}/invoice/${n}`, { method: 'DELETE' });
  if (!res.ok) { showToast('Remove failed', 'error'); return; }
  showToast('Invoice removed', 'success');
  const idx = dealsData.findIndex(d => d.id === dealId);
  if (idx !== -1) {
    if (n === 1) { dealsData[idx].invoice1_name = null; dealsData[idx].invoice1_data = null; }
    else         { dealsData[idx].invoice2_name = null; dealsData[idx].invoice2_data = null; }
  }
  openDealInvoicePanel(dealId);
  renderDealsTable();
}

async function dealToggleFlag(id) {
  const idx = dealsData.findIndex(d => d.id === id);
  if (idx === -1) return;
  const newVal = !dealsData[idx].is_flagged;
  const ok = await dealPatchField(id, 'is_flagged', newVal);
  if (ok) {
    dealsData[idx].is_flagged = newVal;
    const row = document.getElementById(`deal-row-${id}`);
    if (row) {
      const paid = parseFloat(dealsData[idx].paid_inc_vat) || 0;
      row.classList.toggle('deal-row-flagged', newVal);
      row.classList.toggle('deal-row-paid', !newVal && paid > 0);
      const btn = row.querySelector('.deal-flag');
      if (btn) { btn.classList.toggle('is-on', newVal); btn.title = newVal ? 'Flagged \u2014 click to clear' : 'Flag this row'; }
    }
  }
}

async function dealToggleBool(id, field, currentVal) {
  const newVal = !currentVal;
  const ok = await dealPatchField(id, field, newVal);
  if (ok) {
    const idx = dealsData.findIndex(d => d.id === id);
    if (idx !== -1) dealsData[idx][field] = newVal;
    renderDealsTable();
  }
}

// ── Paid on, and when payment is due ────────────────────────────────────────
// A deal can carry the date its client was asked to pay by. Until it is paid,
// the Paid on cell shows that date: "due", or "overdue" once it has passed.
const dealIso = v => (v ? String(v).slice(0, 10) : '');
const dealTodayIso = () => new Date().toLocaleDateString('en-CA');
function dealPaidOnHtml(d, paidInFull, dash) {
  if (d.paid_date) return dealShortDate(d.paid_date);
  const due = dealIso(d.payment_due);
  if (!due || paidInFull) return dash;
  const late = due < dealTodayIso();
  return `<span class="deal-due${late ? ' is-late' : ''}"><span>${dealShortDate(due)}</span><small>${late ? 'overdue' : 'due'}</small></span>`;
}
function dealPaidOnTitle(d, paidInFull) {
  const due = dealIso(d.payment_due);
  if (d.paid_date) return `Paid on ${dealShortDate(d.paid_date)}${due ? ` · was due by ${dealShortDate(due)}` : ''} · click to change`;
  if (due && !paidInFull) return `Payment due by ${dealShortDate(due)}${due < dealTodayIso() ? ', now overdue' : ''} · click to change it or add the paid date`;
  return 'Click to add the paid date, or the date payment is due';
}

// Click the Paid on cell: the paid date and the due date, side by side.
// Saved when you click away or press Enter; Escape leaves both as they were.
// The box floats on the page (the table's card would clip it), over the cell.
function dealPayDatesEdit(td) {
  const id = parseInt(td.dataset.id, 10);
  const d = dealsData.find(x => x.id === id);
  if (!d || td.classList.contains('is-editing')) return;
  td.classList.add('is-editing');
  const box = document.createElement('div');
  box.className = 'deal-paydates';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Paid on and payment due');
  const field = (key, label, val) => `<div class="deal-paydates-f"><label for="dpd-${key}">${label}</label>
      <div class="deal-paydates-in"><input type="date" id="dpd-${key}" data-k="${key}" value="${val}"><button type="button" class="deal-paydates-x" data-clear="${key}" title="Clear ${label.toLowerCase()}" aria-label="Clear ${label.toLowerCase()}">✕</button></div></div>`;
  box.innerHTML = field('paid_date', 'Paid on', dealIso(d.paid_date)) + field('payment_due', 'Payment due', dealIso(d.payment_due));
  document.body.appendChild(box);
  const place = () => {
    const r = td.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    const fitsDown = window.innerHeight - r.top - 8 >= h;
    box.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + 'px';
    box.style.top = (fitsDown ? r.top : Math.max(8, r.bottom - h)) + 'px';
  };
  place();
  window.addEventListener('scroll', place, true);
  window.addEventListener('resize', place);
  const inputs = [...box.querySelectorAll('input')];
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    window.removeEventListener('scroll', place, true);
    window.removeEventListener('resize', place);
    const now = Object.fromEntries(inputs.map(i => [i.dataset.k, i.value || null]));
    box.remove();
    td.classList.remove('is-editing');
    if (!save) return;
    const changed = Object.keys(now).filter(k => (now[k] || '') !== dealIso(d[k]));
    for (const k of changed) {
      if (!(await dealPatchField(id, k, now[k]))) { renderDealsTable(); return; }
      d[k] = now[k];
    }
    if (changed.length) renderDealsTable();
  };
  // A click on the box itself (not a date) keeps the date it was in
  box.addEventListener('mousedown', e => { if (!e.target.closest('input')) e.preventDefault(); });
  box.addEventListener('click', e => {
    const k = e.target.closest('[data-clear]')?.dataset.clear;
    if (!k) return;
    const inp = inputs.find(i => i.dataset.k === k);
    inp.value = '';
    inp.focus();
  });
  // Only when focus has left the whole box, not when it moves between its fields
  box.addEventListener('focusout', () => setTimeout(() => { if (!box.contains(document.activeElement)) finish(true); }, 0));
  box.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  (d.paid_date || !d.payment_due ? inputs[0] : inputs[1]).focus();
}

async function dealPatchField(id, field, value) {
  try {
    const res = await fetch(`/api/deals/${id}/field`, {
      method: 'PATCH', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ field, value })
    });
    if (!res.ok) { const e = await res.json(); showToast(e.error || 'Save failed', 'error'); return false; }
    return true;
  } catch { showToast('Save failed', 'error'); return false; }
}

function showDealColorPicker(e, id) {
  e.stopPropagation();
  document.querySelectorAll('.deal-color-picker').forEach(el => el.remove());
  const colors = [
    { status:'none',    label:'Clear',   bg:'transparent', border:'var(--border-bright)', icon:'⬜' },
    { status:'paid',    label:'Paid',    bg:'#16a34a',      icon:'🟢' },
    { status:'flagged', label:'Flag',    bg:'#ca8a04',      icon:'🚩' },
    { status:'issue',   label:'Issue',   bg:'#ea580c',      icon:'🟠' },
    { status:'urgent',  label:'Urgent',  bg:'#dc2626',      icon:'🔴' },
  ];
  const picker = document.createElement('div');
  picker.className = 'deal-color-picker';
  picker.innerHTML = colors.map(c => `
    <button class="dcp-btn" title="${c.label}"
      style="background:${c.bg};border:2px solid ${c.border||c.bg}"
      onclick="cycleDealStatus(${id},'${c.status}');document.querySelectorAll('.deal-color-picker').forEach(el=>el.remove())">
      <span>${c.icon}</span>
      <span class="dcp-label">${c.label}</span>
    </button>`).join('');
  const rect = e.currentTarget.getBoundingClientRect();
  picker.style.position = 'fixed';
  picker.style.top = (rect.bottom + 6) + 'px';
  picker.style.left = Math.max(4, rect.left - 60) + 'px';
  document.body.appendChild(picker);
  setTimeout(() => document.addEventListener('click', () => document.querySelectorAll('.deal-color-picker').forEach(el=>el.remove()), { once: true }), 10);
}

function renderDealTotals(filtered, tfoot) {
  const totalPaid = filtered.reduce((a, d) => a + (parseFloat(d.paid_inc_vat) || 0), 0);
  const totalDeal = filtered.reduce((a, d) => a + (parseFloat(d.amount) || 0), 0);
  const totalTax  = filtered.reduce((a, d) => a + (parseFloat(d.tax_vat) || 0), 0);
  // What is left to pay includes VAT: each deal's value plus its VAT, less what it has paid.
  // Added up deal by deal, so one deal paid over does not hide what another still owes.
  const remaining = filtered.reduce((a, d) => a + Math.max(0, (parseFloat(d.amount) || 0) + (parseFloat(d.tax_vat) || 0) - (parseFloat(d.paid_inc_vat) || 0)), 0);
  tfoot.innerHTML = filtered.length ? `<tr class="deal-totals-row">
    <td colspan="3">${filtered.length} deal${filtered.length === 1 ? '' : 's'}</td>
    <td class="dt-r"><span class="deal-figure">£${fmt(totalDeal)}</span></td>
    <td class="dt-r"><span class="deal-figure">£${fmt(totalPaid)}</span></td>
    <td class="dt-r">£${fmt(totalTax)}</td>
    <td colspan="9">${remaining > 0.005 ? `Remaining <span class="deal-figure" style="color:var(--warning)">£${fmt(remaining)}</span> inc VAT` : 'Nothing outstanding'}</td>
  </tr>` : '';

  // Store filtered for VAT breakdown
  window._dealTotalsFiltered = filtered;

  const paidCount = filtered.filter(d => (parseFloat(d.paid_inc_vat) || 0) > 0).length;
  const n = filtered.length;
  const ICON = d => `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const cell = (cls, icon, label, value, sub, tag = 'div', attrs = '') => `
      <${tag} class="dl-sum-cell ${cls}" ${attrs}>
        <span class="dl-sum-k">${ICON(icon)}${label}</span>
        <span class="dl-sum-v">${value}</span>
        <span class="dl-sum-s">${sub}</span>
      </${tag}>`;
  const share = n ? Math.round((paidCount / n) * 100) : 0;
  document.getElementById('dealTotals').innerHTML = `
    <div class="dl-sum">
      ${cell('dl-sum--value', '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
             'Deal value', `£${fmt(totalDeal)}`, `${n} deal${n === 1 ? '' : 's'}`)}
      ${cell('dl-sum--paid', '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
             'Paid inc VAT', `£${fmt(totalPaid)}`,
             `<span class="dl-meter" role="img" aria-label="${paidCount} of ${n} deals have paid"><i style="width:${share}%"></i></span><span>${paidCount} of ${n} deal${n === 1 ? ' has' : 's have'} paid</span>`)}
      ${cell('dl-sum--vat', '<line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
             `Tax / VAT${_dealQFilter !== 'all' ? ` · ${_dealQFilter}` : ''}`, `£${fmt(totalTax)}`,
             '<span class="deal-stat-link">By company ›</span>', 'button', 'type="button" onclick="openVatBreakdown()" title="See the VAT company by company"')}
      ${cell(remaining > 0.005 ? 'dl-sum--left' : 'dl-sum--left is-clear', '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
             'Remaining', `£${fmt(remaining)}`, remaining > 0.005 ? 'Still to collect, inc VAT' : 'Nothing outstanding')}
    </div>`;
}

function openVatBreakdown() {
  const filtered = window._dealTotalsFiltered || [];
  const withVat = filtered.filter(d => parseFloat(d.tax_vat) > 0)
    .sort((a,b) => {
      const da = a.invoice_date || '';
      const db = b.invoice_date || '';
      return da < db ? -1 : da > db ? 1 : 0;
    });
  const totalTax = filtered.reduce((a,d) => a + (parseFloat(d.tax_vat)||0), 0);

  const rows = withVat.map(d => {
    const vat = parseFloat(d.tax_vat);
    const pct = totalTax > 0 ? ((vat / totalTax) * 100).toFixed(1) : 0;
    const invDate = d.invoice_date ? new Date(d.invoice_date).toLocaleDateString('en-GB',{month:'short',year:'2-digit'}) : '—';
    return `<div style="display:flex;align-items:center;justify-content:space-between;padding:9px 0;border-bottom:1px solid var(--border)">
      <div>
        <div style="font:600 13px/1.3 var(--font-sans);color:var(--text)">${esc(d.company||d.title)}</div>
        <div style="font:500 11px/1 var(--font-mono);color:var(--muted);margin-top:3px">${invDate}${d.invoice_number ? ' · ' + esc(d.invoice_number) : ''}</div>
      </div>
      <div style="text-align:right;flex-shrink:0;margin-left:16px">
        <div style="font:700 14px/1 var(--font-sans);color:var(--accent)">£${fmt(vat)}</div>
        <div style="font:500 10px/1 var(--font-mono);color:var(--muted);margin-top:3px">${pct}%</div>
      </div>
    </div>`;
  }).join('');

  const label = _dealQFilter !== 'all' ? `VAT ${_dealQFilter}` : 'VAT Total';
  document.getElementById('vatBreakdownTitle').textContent = `${label} — Company Breakdown`;
  document.getElementById('vatBreakdownBody').innerHTML = rows +
    `<div style="display:flex;justify-content:space-between;padding:12px 0 0;font:700 14px/1 var(--font-sans)">
      <span>Total</span><span style="color:var(--accent)">£${fmt(totalTax)}</span>
    </div>`;
  openModal('vatBreakdownModal');
}

// ─── EMPLOYEE PORTAL ──────────────────────────────────────────────────────────
async function checkUserRole() {
  try {
    const res = await fetch('/api/me');
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

async function initEmployeePortal(user) {
  window.currentUser = user;
  document.body.classList.add('is-staff');

  initSidebarCollapse();

  // Wire logout
  document.getElementById('logoutBtn')?.addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST' });
    window.location.href = '/login.html';
  });

  // Reveal employee-only nav items (e.g. My Profile)
  document.querySelectorAll('.employee-only').forEach(el => el.classList.remove('hidden'));

  // Hide non-allowed nav items. Payslips are for payroll staff only.
  const EMP_PAGES = ['dashboard', 'calendar', 'portfolio', 'mydeals', 'profile', 'payslips', 'directory']
    .filter(p => p !== 'payslips' || user.employment_type === 'payroll');
  document.querySelectorAll('.nav-item').forEach(el => {
    if (!EMP_PAGES.includes(el.dataset.page)) el.style.display = 'none';
  });
  const addEmpBtn = document.getElementById('addEmpBtn');
  if (addEmpBtn) addEmpBtn.style.display = 'none';

  document.title = 'LPGP – My Portal';
  // The tabs along the bottom of a phone, and the bell. "Deals" joins the tabs once we know they sell.
  _sp.allowed = EMP_PAGES;
  spShell();
  mdCheckAccess().then(spBuildNav);

  // Override navigate
  window.navigate = function(page) {
    if (!EMP_PAGES.includes(page)) return;
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.nav-item, .bottom-nav-item').forEach(n => n.classList.remove('active'));
    const pageEl = document.getElementById('page-' + page);
    if (pageEl) pageEl.classList.add('active');
    document.querySelectorAll('[data-page="' + page + '"]').forEach(n => n.classList.add('active'));
    const empTitles = { dashboard: 'Home', calendar: 'Calendar', portfolio: 'Portfolio', mydeals: 'My deals', profile: 'My profile', payslips: 'Payslips', directory: 'Team' };
    const empSubs = { calendar: 'Your days off and the team\u2019s', portfolio: 'The events you are working on', mydeals: 'Deals you have brought in', profile: 'Your details and your sign-in', payslips: 'Your payslips, month by month', directory: 'Everyone on the team' };
    const titleEl = document.getElementById('pageTitle');
    if (titleEl) titleEl.textContent = page === 'dashboard' ? spGreeting(user) : empTitles[page] || page;
    const subEl = document.getElementById('pageSub');
    if (subEl) subEl.textContent = page === 'dashboard' ? new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : empSubs[page] || '';
    if (page === 'dashboard')  loadEmployeeDashboard(user);
    if (page === 'calendar')   loadEmployeeCalendar();
    if (page === 'portfolio')  loadEmployeePortfolio();
    if (page === 'mydeals')    loadMyDealsPage();
    if (page === 'profile')    loadEmployeeProfile();
    if (page === 'payslips')   loadEmployeePayslips();
    if (page === 'directory')  loadEmployeeDirectory();
    spAfterNavigate(page);
  };

  // Attach click handlers since admin init was skipped
  document.querySelectorAll('.nav-item').forEach(el => {
    el.addEventListener('click', () => window.navigate(el.dataset.page));
  });

  // Poll notifications
  loadEmpNotifications();
  setInterval(loadEmpNotifications, 30000);

  // A brand-new login is walked through onboarding before anything else
  try {
    const obRes = await fetch('/api/employee/onboarding');
    const ob = obRes.ok ? await obRes.json() : null;
    if (ob && ob.required) await runOnboarding(ob);
    else if (ob && !ob.completed) obShowBanner();
  } catch (e) { console.warn('Onboarding check failed:', e); }

  // Show dashboard
  window.navigate('dashboard');
}

// ─── STAFF PORTAL: the frame around every screen ────────────────────────────
// Staff mostly open the portal on their phones, where it is installed like an app. So on a
// phone it works like one: tabs along the bottom (never more than five, so they cannot wrap
// onto a second line), a "More" sheet for everything else, and a bell at the top. On a
// computer the menu down the side stays, with the same bell.
const SP_SVG = d => '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
const SP_ICON = {
  dashboard: SP_SVG('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>'),
  calendar: SP_SVG('<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>'),
  payslips: SP_SVG('<path d="M6 2.5h9l4 4v15H6z"/><path d="M14.5 2.5V7H19M9 12h6M9 16h6"/>'),
  mydeals: SP_SVG('<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>'),
  directory: SP_SVG('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20.5c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 15.6c1.7.8 2.7 2.4 3 4.9"/>'),
  profile: SP_SVG('<circle cx="12" cy="8" r="4"/><path d="M4 21c.8-4.2 4-6.5 8-6.5s7.2 2.3 8 6.5"/>'),
  more: SP_SVG('<path d="M4 6.5h16M4 12h16M4 17.5h16"/>'),
  bell: SP_SVG('<path d="M6 9.5a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15.5 6 9.5z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>'),
  moon: SP_SVG('<path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11z"/>'),
  sun: SP_SVG('<circle cx="12" cy="12" r="4"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/>'),
  out: SP_SVG('<path d="M9.5 21h-4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9.5"/>'),
  install: SP_SVG('<path d="M12 3v12M7.5 10.5 12 15l4.5-4.5"/><path d="M4.5 17.5v2A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5v-2"/>'),
  chev: SP_SVG('<path d="m9 5 7 7-7 7"/>'),
  x: SP_SVG('<path d="M6 6l12 12M18 6 6 18"/>'),
  mail: SP_SVG('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7.5 8.5 6 8.5-6"/>'),
  phone: SP_SVG('<path d="M5.5 3.5H9l1.5 4.5-2 1.5a12 12 0 0 0 5 5l1.5-2 4.5 1.5v3.5a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.5 5.7a2 2 0 0 1 2-2.2z"/>'),
  check: SP_SVG('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  plus: SP_SVG('<path d="M12 5v14M5 12h14"/>'),
  download: SP_SVG('<path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 20h14"/>'),
  search: SP_SVG('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
};
const SP_NAME = { dashboard: 'Home', calendar: 'Calendar', mydeals: 'Deals', payslips: 'Payslips', directory: 'Team', profile: 'Profile' };
const SP_ORDER = ['dashboard', 'calendar', 'mydeals', 'payslips', 'directory', 'profile'];
const SP_TABS = 4;   // pages in the bar; "More" is always the fifth
const _sp = { allowed: [], notifs: [], unread: 0 };

// What this person can open, in the order of the tabs. Deals is for people who sell.
function spPages() {
  const sells = _md.canAdd || (_md.deals || []).length > 0;
  return SP_ORDER.filter(p => _sp.allowed.includes(p) && (p !== 'mydeals' || sells));
}
const spCurrentPage = () => (document.querySelector('.page.active') || { id: 'page-dashboard' }).id.replace('page-', '');

function spBuildNav() {
  const nav = document.getElementById('bottomNav');
  if (!nav) return;
  const bar = spPages().slice(0, SP_TABS), cur = spCurrentPage();
  nav.classList.add('stf-tabs');
  nav.setAttribute('aria-label', 'Main');
  nav.innerHTML = bar.map(p =>
    `<button type="button" class="bottom-nav-item stf-tab${p === cur ? ' active' : ''}" data-page="${p}" onclick="navigate('${p}')"${p === cur ? ' aria-current="page"' : ''}>${SP_ICON[p]}<span class="bottom-nav-label">${SP_NAME[p]}</span></button>`).join('') +
    `<button type="button" class="bottom-nav-item stf-tab${bar.includes(cur) ? '' : ' active'}" id="spMoreTab" onclick="spOpenMore()" aria-haspopup="dialog">${SP_ICON.more}<span class="bottom-nav-label">More</span></button>`;
}

// After every change of page: the right tab is lit, any sheet is put away, and the new page starts at its top
function spAfterNavigate(page) {
  const bar = spPages().slice(0, SP_TABS);
  document.querySelectorAll('#bottomNav .stf-tab[data-page]').forEach(b => { if (b.dataset.page === page) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  document.getElementById('spMoreTab')?.classList.toggle('active', !bar.includes(page));
  document.body.dataset.stfPage = page;
  spCloseSheet();
  if (window.scrollY > 0) window.scrollTo(0, 0);
  document.querySelector('.main')?.scrollTo?.(0, 0);
}

function spShell() {
  document.body.classList.add('is-staff');
  spBuildNav();
  const right = document.querySelector('.topbar-right');
  if (right && !document.getElementById('spBell')) {
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'spBell'; b.className = 'stf-bell';
    b.setAttribute('aria-label', 'Notifications');
    b.innerHTML = SP_ICON.bell + '<span class="stf-bell-count hidden" id="spBellCount"></span>';
    b.onclick = () => spOpenNotifs();
    right.appendChild(b);
  }
  const bar = document.querySelector('.topbar');
  if (bar && !bar.querySelector('.stf-brand')) bar.insertAdjacentHTML('afterbegin', '<span class="stf-brand" aria-hidden="true"><img src="logo-mark.png" alt=""></span>');
  const home = document.querySelector('.sidebar-nav .nav-item[data-page="dashboard"] .nav-label');
  if (home) home.textContent = 'Home';
  const crumb = document.querySelector('.topbar-breadcrumb');
  if (crumb) crumb.textContent = 'My portal';
}

async function loadEmpNotifications() {
  const res = await fetch('/api/employee/notifications').catch(() => null);
  if (!res || !res.ok) return;
  _sp.notifs = await res.json();
  _sp.unread = _sp.notifs.filter(n => !n.is_read).length;
  const count = document.getElementById('spBellCount'), bell = document.getElementById('spBell');
  if (count) { count.textContent = _sp.unread > 9 ? '9+' : String(_sp.unread); count.classList.toggle('hidden', !_sp.unread); }
  if (bell) bell.setAttribute('aria-label', _sp.unread ? `Notifications, ${_sp.unread} new` : 'Notifications');
}

// A sheet: it slides up from the bottom of a phone, and is a box in the middle of a computer screen
function spSheet(name, title, body) {
  spCloseSheet();
  const ov = document.createElement('div');
  ov.id = 'spSheet'; ov.className = 'stf-sheet-overlay'; ov.dataset.sheet = name;
  ov.innerHTML = `<div class="stf-sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1">
    <div class="stf-sheet-grip" aria-hidden="true"></div>
    <div class="stf-sheet-head"><h2>${esc(title)}</h2><button type="button" class="stf-sheet-x" aria-label="Close" onclick="spCloseSheet()">${SP_ICON.x}</button></div>
    <div class="stf-sheet-body">${body}</div>
  </div>`;
  ov.addEventListener('click', e => { if (e.target === ov) spCloseSheet(); });
  document.body.appendChild(ov);
  document.body.classList.add('stf-sheet-open');
  ov.querySelector('.stf-sheet').focus({ preventScroll: true });
}
function spCloseSheet() {
  document.getElementById('spSheet')?.remove();
  document.body.classList.remove('stf-sheet-open');
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.getElementById('spSheet')) spCloseSheet(); });

function spOpenMore() {
  const u = window.currentUser || {}, rest = spPages().slice(SP_TABS), cur = spCurrentPage();
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const canInstall = !document.getElementById('installAppBtn')?.classList.contains('hidden');
  const row = (icon, label, action, extra = '', cls = '') =>
    `<button type="button" class="stf-row${cls ? ' ' + cls : ''}" onclick="${action}"><span class="stf-row-ico">${icon}</span><span class="stf-row-label">${label}</span>${extra}</button>`;
  const chev = `<span class="stf-row-chev">${SP_ICON.chev}</span>`;
  spSheet('more', 'More',
    `<div class="stf-me"><span class="stf-avatar">${esc(empInitials(u.name))}</span><div><b>${esc(u.name || '')}</b><small>${esc(u.email || '')}</small></div></div>
    <div class="stf-rows">` +
      rest.map(p => row(SP_ICON[p], p === 'profile' ? 'My profile' : SP_NAME[p], `navigate('${p}')`, chev, p === cur ? 'is-current' : '')).join('') +
      row(SP_ICON.bell, 'Notifications', 'spOpenNotifs()', (_sp.unread ? `<span class="stf-row-count">${_sp.unread}</span>` : '') + chev) +
      row(dark ? SP_ICON.sun : SP_ICON.moon, dark ? 'Switch to light' : 'Switch to dark', 'toggleTheme();spOpenMore()') +
      (canInstall ? row(SP_ICON.install, 'Install the app', 'spCloseSheet();installApp()') : '') +
    `</div>
    <div class="stf-rows">${row(SP_ICON.out, 'Sign out', 'spSignOut()', '', 'is-out')}</div>`);
}

async function spSignOut() {
  await fetch('/api/logout', { method: 'POST' }).catch(() => null);
  window.location.href = '/login.html';
}

function spOpenNotifs() {
  const list = _sp.notifs || [];
  const WORD = { approved: 'Approved', declined: 'Declined', info: 'For you', warning: 'Please read' };
  const rows = list.map(n => {
    const kind = WORD[n.type] ? n.type : 'info';
    return `<li class="stf-note is-${kind}${n.is_read ? '' : ' is-new'}">
      <span class="stf-note-mark" aria-hidden="true"></span>
      <div><div class="stf-note-top"><b>${WORD[kind]}</b><time>${esc(fmtDateShort(n.created_at))}</time></div><p>${esc(n.message)}</p></div>
    </li>`;
  }).join('');
  spSheet('notifs', 'Notifications', rows ? `<ul class="stf-notes">${rows}</ul>`
    : '<div class="stf-empty"><b>Nothing new</b><span>When a request is approved or a payslip arrives, you will see it here.</span></div>');
  if (_sp.unread) fetch('/api/employee/notifications/read-all', { method: 'PUT' }).then(loadEmpNotifications).catch(() => null);
}

// "Request time off" from anywhere in the portal, without having to open the calendar first
function spRequestTimeOff() {
  empEnsureRequestModal();
  openEmpDayOffModal();
}

// ─── STAFF PORTAL: Home ──────────────────────────────────────────────────────
// What someone wants to know when they open the portal: how much time off is left (and a
// button to ask for some), what is coming up, the latest payslip, their own reminders, and
// how their pay for the year stands.
const spISO = d => d.toLocaleDateString('en-CA');
// Colleagues' days off as one line for each stretch away (a weekend in the middle is the same stretch)
function spAwayItems(dayOffs, from, until) {
  const away = {}, out = [];
  (dayOffs || []).forEach(r => { const d = String(r.date).slice(0, 10); if (d >= from && d <= until) (away[r.employee_name] = away[r.employee_name] || []).push(d); });
  Object.entries(away).forEach(([name, dates]) => {
    const days = [...new Set(dates)].sort();
    let start = days[0], end = days[0];
    const add = () => out.push({ date: start, title: name, sub: start === end ? 'Away for the day' : 'Away until ' + empShort(end), cls: 'is-team' });
    days.slice(1).forEach(d => { if ((new Date(d) - new Date(end)) / 864e5 <= 3) end = d; else { add(); start = end = d; } });
    add();
  });
  return out;
}
function spGreeting(user) {
  const first = String((user || window.currentUser || {}).name || '').trim().split(/\s+/)[0];
  const hour = new Date().getHours(), hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return first ? hello + ', ' + first : hello;
}
const spDays = n => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const spDateTile = iso => {
  const d = new Date(String(iso).slice(0, 10) + 'T12:00:00');
  return `<span class="stf-date"><b>${d.getDate()}</b><i>${d.toLocaleDateString('en-GB', { month: 'short' })}</i></span>`;
};

async function loadEmployeeDashboard(user) {
  const el = document.getElementById('dashStats');
  if (!el) return;
  if (!el.querySelector('.stf-home')) el.innerHTML = '<div class="skeleton" style="height:220px;border-radius:6px"></div>';
  try {
    const payroll = (user || window.currentUser || {}).employment_type === 'payroll';
    const now = new Date(), todayStr = spISO(now);
    const get = url => fetch(url).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const [profileGot, remindersGot, sal, warningsGot, groupsGot, slipsGot, upcomingGot, bhNow, bhNext] = await Promise.all([
      get('/api/employee/profile'), get('/api/employee/reminders'), get('/api/employee/salary'), get('/api/employee/warnings'),
      get('/api/employee/holiday-requests'), payroll ? get('/api/employee/payslips') : null, get('/api/employee/upcoming?days=30'),
      empBankHolidays(now.getFullYear()), now.getMonth() === 11 ? empBankHolidays(now.getFullYear() + 1) : null,
    ]);
    const profile = profileGot || {}, warnings = warningsGot || [], groups = Array.isArray(groupsGot) ? groupsGot : [], slips = Array.isArray(slipsGot) ? slipsGot : [];
    window._empReminders = remindersGot || [];

    // Time off
    const used = parseFloat(profile.days_used) || 0, allowance = Number(profile.allowance_days ?? 20);
    const over = parseFloat(profile.excess_days) || 0, overCost = parseFloat(profile.excess_deduction) || 0;
    const left = Math.max(0, allowance - used);
    const pct = allowance > 0 ? Math.min(100, Math.round(used / allowance * 100)) : (used > 0 ? 100 : 0);
    const waiting = groups.filter(g => (g.status === 'pending' || g.status === 'mixed') && g.end >= todayStr).length;
    const leaveHtml = `<section class="stf-card stf-leave">
      <div class="stf-card-top"><h2>Time off</h2><span class="stf-card-tag">${profile.year || now.getFullYear()}</span></div>
      <div class="stf-leave-num${over > 0 ? ' is-over' : ''}"><strong>${spDays(over > 0 ? over : left)}</strong><span>${over > 0 ? (over === 1 ? 'day' : 'days') + ' over your allowance' : (left === 1 ? 'day' : 'days') + ' left'}<small>${spDays(used)} taken of ${spDays(allowance)}</small></span></div>
      <div class="stf-meter${pct >= 100 ? ' is-full' : ''}" role="img" aria-label="${spDays(used)} of ${spDays(allowance)} days taken"><i style="width:${pct}%"></i></div>
      ${over > 0 ? `<p class="stf-flag is-bad">${overCost > 0 ? '£' + fmt(overCost) + ' is taken from your pay for the extra ' + (over === 1 ? 'day' : 'days') + '.' : 'The extra days are worked out against your pay at the end of the year.'}</p>` : ''}
      ${waiting ? `<button type="button" class="stf-flag is-wait" onclick="navigate('calendar')"><span>${waiting === 1 ? '1 request is' : waiting + ' requests are'} waiting for approval</span>${SP_ICON.chev}</button>` : ''}
      <div class="stf-card-actions"><button type="button" class="btn btn-primary" onclick="spRequestTimeOff()">Request time off</button><button type="button" class="btn btn-ghost" onclick="navigate('calendar')">Open calendar</button></div>
    </section>`;

    // Coming up: their own time off, bank holidays, colleagues who are away, dates from the office
    const until = spISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 30));
    const soon = [];
    groups.filter(g => g.status !== 'declined' && g.end >= todayStr && g.start <= until).forEach(g => soon.push({
      date: g.start < todayStr ? todayStr : g.start, title: 'Your time off', cls: g.status === 'approved' ? 'is-mine' : 'is-wait',
      sub: (g.start === g.end ? empShort(g.start) : empShort(g.start) + ' to ' + empShort(g.end)) + ' · ' + (g.status === 'approved' ? 'approved' : 'waiting for approval'),
    }));
    [bhNow, bhNext].forEach(map => map && map.forEach((name, date) => { if (date >= todayStr && date <= until) soon.push({ date, title: name, sub: 'Bank holiday', cls: 'is-bh' }); }));
    soon.push(...spAwayItems((upcomingGot || {}).dayOffs, todayStr, until));
    ((upcomingGot || {}).reminders || []).forEach(r => { const d = String(r.virtual_date || '').slice(0, 10); if (d >= todayStr && d <= until) soon.push({ date: d, title: r.title, sub: 'From the office', cls: 'is-office' }); });
    soon.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
    const soonHtml = `<section class="stf-card stf-soon">
      <div class="stf-card-top"><h2>Coming up</h2><span class="stf-card-tag">Next 30 days</span></div>
      ${soon.length ? `<ul class="stf-list">${soon.slice(0, 5).map(x => `<li class="${x.cls}">${spDateTile(x.date)}<div><b>${esc(x.title)}</b><small>${esc(x.sub)}</small></div></li>`).join('')}</ul>` : '<p class="stf-none">Nothing in the diary for the next 30 days.</p>'}
      ${soon.length > 5 ? `<button type="button" class="stf-link" onclick="navigate('calendar')">${soon.length - 5} more in the calendar</button>` : ''}
    </section>`;

    // Latest payslip (payroll staff)
    const latest = slips.slice().sort((a, b) => (b.pay_year * 100 + b.pay_month) - (a.pay_year * 100 + a.pay_month))[0];
    const slipHtml = !payroll ? '' : `<section class="stf-card stf-slip">
      <div class="stf-card-top"><h2>Latest payslip</h2>${slips.length > 1 ? `<button type="button" class="stf-link" onclick="navigate('payslips')">See all ${slips.length}</button>` : ''}</div>
      ${latest ? `<div class="stf-slip-row"><span class="stf-slip-ico">${SP_ICON.payslips}</span><div><b>${MONTHS[latest.pay_month]} ${latest.pay_year}</b><small>Added ${esc(fmtDateShort(latest.created_at))}</small></div><a class="btn btn-primary btn-sm" href="/api/payslips/${latest.id}/file" target="_blank" rel="noopener">View</a></div>`
        : '<p class="stf-none">No payslips yet. When one is ready it appears here, and you get a notification.</p>'}
    </section>`;

    el.innerHTML = `<div class="stf-home">
      <div class="stf-col">${leaveHtml}${slipHtml}${spPayCard(sal)}</div>
      <div class="stf-col">${soonHtml}<section class="stf-card stf-remind" id="empRemindersCard">${spRemindersHtml()}</section>${myWarningsCard(warnings)}</div>
    </div>`;

    // The office's dashboard panels are not for the staff portal
    ['contractExpiryPanel', 'headcountPanel', 'upcomingPanel', 'activityPanel'].forEach(id => { const e = document.getElementById(id); if (e) e.innerHTML = ''; });
    const table = document.getElementById('dashTable');
    if (table) { const card = table.closest('.card'); if (card) card.style.display = 'none'; }
  } catch (e) {
    el.innerHTML = '<div class="alert alert-error">Your home page did not load: ' + esc(e.message) + '</div>';
  }
}

// Their pay for the year, read-only: the same reading of the year as the admin's Salary page
// (a bar of what has gone out, and each month and where it stands), then the figures
// people ask about, with the detail folded away until it is wanted.
function spPayCard(s) {
  if (!s || !(s.annual_salary > 0)) return '';
  const cur = s.currency || 'GBP', paye = s.paye_breakdown;
  const payments = Array.isArray(s.payments) ? s.payments : [];
  // Payroll: the usual payslip when one is logged, else the tax estimate
  const fromPayslip = s.monthly_pay_from === 'payslip';
  const monthly = fromPayslip ? s.monthly_pay : paye ? paye.net_monthly : s.annual_salary / 12;
  const monthlyNote = fromPayslip ? 'as last paid' : paye ? 'after tax and National Insurance' + (paye.pension > 0 ? ', and pension' : '') : payMoneyShort(s.annual_salary, cur) + ' a year';
  const prog = Array.isArray(s.months) && s.months.length ? payProgress(s, payAsOf(Number(s.year))) : null;
  const netRemaining = parseFloat(s.net_remaining) || 0;
  const left = prog ? Math.max(0, prog.rem) : Math.max(0, netRemaining), settled = prog ? prog.rem <= 0.005 : netRemaining <= 0;
  // Someone who started part-way through a month is due part of that month
  const fm = s.first_month_full, partFirst = fm && fm.first_month_days < fm.first_month_total_days;
  const netShare = paye && s.annual_salary > 0 ? paye.net_annual / s.annual_salary : 1;
  const firstDue = partFirst && !(netRemaining < 0) ? Math.round(fm.first_month_pay * netShare) : null;
  // Latest by year and month; payments in the same month tie-break on id
  const key = p => (Number(p.payment_year) || 0) * 100 + (Number(p.payment_month) || 0);
  const last = payments.reduce((a, b) => (!a || key(b) > key(a) || (key(b) === key(a) && (Number(b.id) || 0) > (Number(a.id) || 0)) ? b : a), null);

  const fact = (label, note, value, cls = '') => `<div class="stf-fact"><dt>${label}${note ? `<small>${note}</small>` : ''}</dt><dd${cls ? ` class="${cls}"` : ''}>${value}</dd></div>`;
  const line = (label, note, value, cls = '') => `<li><div><b>${label}</b>${note ? `<small>${note}</small>` : ''}</div><span${cls ? ` class="${cls}"` : ''}>${value}</span></li>`;
  const fold = (title, total, body) => `<details class="stf-fold"><summary><span>${title}</span>${total ? `<b>${total}</b>` : ''}</summary>${body}</details>`;
  const day = d => (d ? esc(fmtDateShort(d)) : '');
  const bonuses = Array.isArray(s.bonuses) ? s.bonuses : [], totalBonuses = parseFloat(s.total_bonuses) || 0;
  const officeDeds = Array.isArray(s.office_deductions) ? s.office_deductions : [];
  const overCost = parseFloat(s.excess_deduction) || 0, overDays = parseFloat(s.excess_days) || 0;
  const totalDeds = (parseFloat(s.total_office_deductions) || 0) + overCost;

  return `<section class="stf-card stf-pay">
    <div class="stf-card-top"><h2>My pay</h2><span class="stf-card-tag">${s.year} · ${s.employment_type === 'self_employed' ? 'Self-employed' : 'Payroll'}</span></div>
    ${prog ? `<div class="stf-pay-year"><div class="emp-pay-head"><span>Paid so far in ${s.year}</span><b>${settled ? 'Fully paid' : payMoney(left, cur) + ' still to come'}</b></div>${payBarHtml(prog, cur, Number(s.year), { staff: true })}</div>`
      : `<div class="stf-pay-year"><div class="emp-pay-head"><span>Paid so far in ${s.year}</span><b>${payMoney(parseFloat(s.total_paid) || 0, cur)}</b></div><div class="stf-meter"><i style="width:${Math.min(100, parseInt(s.pct_paid) || 0)}%"></i></div></div>`}
    <dl class="stf-facts">
      ${fact(paye ? 'Take-home each month' : 'Monthly pay', monthlyNote, payMoneyShort(monthly, cur))}
      ${firstDue !== null ? fact('First month due', `${fm.first_month_days} of ${fm.first_month_total_days} days in ${MONTHS[parseInt(String(fm.first_month).split('-')[1])] || esc(fm.first_month)}`, payMoneyShort(firstDue, cur), 'is-warn') : ''}
      ${fact('Last payment', last ? `${MONTHS[Number(last.payment_month)] || ''} ${last.payment_year || ''}`.trim() : 'Nothing yet this year', last ? payMoneyShort(last.amount, cur) : '—')}
      ${prog ? '' : fact('Still to come this year', '', settled ? 'Paid in full' : payMoneyShort(left, cur), settled ? 'is-pos' : '')}
    </dl>
    ${prog ? payStaffMonthsHtml(s) : ''}
    ${paye ? fold('Tax and National Insurance', '', `<dl class="stf-facts">${fact('Income tax', 'a year', payMoneyShort(paye.income_tax, cur))}${fact('National Insurance', 'a year', payMoneyShort(paye.national_insurance, cur))}${fact('Take-home', 'a year', payMoneyShort(paye.net_annual, cur), 'is-pos')}</dl>`) : ''}
    ${fold(`Payments received (${payments.length})`, '', payments.length ? `<ul class="stf-lines">${payments.map(p => line(`${MONTHS[p.payment_month] || esc(p.payment_month)} ${esc(p.payment_year)}`, '', payMoney(p.amount, cur))).join('')}</ul>` : '<p class="stf-none">No payments yet this year.</p>')}
    ${bonuses.length ? fold(`Bonuses (${bonuses.length})`, '+' + payMoney(totalBonuses, cur), `<ul class="stf-lines">${bonuses.map(b => line(esc(b.reason || 'Bonus'), day(b.bonus_date), '+' + payMoney(b.amount, cur), 'is-pos')).join('')}</ul>`) : ''}
    ${totalDeds > 0 ? fold('Deductions', '−' + payMoney(totalDeds, cur), `<ul class="stf-lines">${officeDeds.map(d => line(esc(d.description || 'Office deduction'), day(d.deduction_date), '−' + payMoney(d.amount, cur), 'is-neg')).join('')}${overCost > 0 ? line('Extra days off', `${spDays(overDays)} ${overDays === 1 ? 'day' : 'days'} over your allowance`, '−' + payMoney(overCost, cur), 'is-neg') : ''}</ul><p class="stf-none">These are already taken off the amount still to come.</p>`) : ''}
  </section>`;
}

// ─── STAFF PORTAL: my reminders ──────────────────────────────────────────────
function spRemindersHtml() {
  const all = window._empReminders || [], todo = all.filter(r => !r.is_done), done = all.filter(r => r.is_done);
  const todayStr = spISO(new Date());
  const item = r => {
    const late = !r.is_done && r.reminder_date && String(r.reminder_date).slice(0, 10) < todayStr;
    return `<li class="stf-todo${r.is_done ? ' is-done' : ''}">
      <button type="button" class="stf-tick" role="checkbox" aria-checked="${r.is_done ? 'true' : 'false'}" aria-label="${esc(r.title)}" onclick="empToggleReminder(${r.id})">${r.is_done ? SP_ICON.check : ''}</button>
      <div><b>${esc(r.title)}</b>${r.reminder_date ? `<small${late ? ' class="is-late"' : ''}>${esc(fmtDateShort(r.reminder_date))}${late ? ' · overdue' : ''}</small>` : ''}</div>
      <button type="button" class="stf-todo-x" aria-label="Delete the reminder: ${esc(r.title)}" onclick="empDeleteReminder(${r.id})">${SP_ICON.x}</button>
    </li>`;
  };
  // To do first, then what is done; a long list shows its first few until asked for the rest
  const list = [...todo, ...done], shown = window._empRemindersAll ? list : [...todo.slice(0, 5), ...done.slice(0, todo.length < 4 ? 2 : 0)];
  const hidden = list.length - shown.length;
  return `<div class="stf-card-top"><h2>My reminders</h2><span class="stf-card-tag">${todo.length ? todo.length + ' to do' : 'Only you see these'}</span></div>
    <div id="empRemindersList">${all.length ? `<ul class="stf-todos">${shown.map(item).join('')}</ul>${hidden > 0 ? `<button type="button" class="stf-link" onclick="window._empRemindersAll = true; spReloadReminders()">Show ${hidden} more</button>` : ''}` : '<p class="stf-none">Nothing to remember yet. Add a note to yourself below.</p>'}</div>
    <form class="stf-todo-add" onsubmit="event.preventDefault();empAddReminder()">
      <input id="empReminderInput" class="form-control" type="text" maxlength="200" placeholder="Remind me to…" enterkeyhint="done" aria-label="New reminder">
      <input id="empReminderDate" class="form-control" type="date" aria-label="On a date (optional)">
      <button type="submit" class="btn btn-primary">Add</button>
    </form>`;
}
async function spReloadReminders(fallback) {
  const res = await fetch('/api/employee/reminders').catch(() => null);
  window._empReminders = res && res.ok ? await res.json() : (fallback || window._empReminders);
  const card = document.getElementById('empRemindersCard');
  if (card) card.innerHTML = spRemindersHtml();
}
async function empToggleReminder(id) {
  try { await fetch('/api/employee/reminders/' + id + '/done', { method: 'PATCH' }); await spReloadReminders(); }
  catch (e) { console.warn('Toggle reminder failed', e); }
}
async function empDeleteReminder(id) {
  try { await fetch('/api/employee/reminders/' + id, { method: 'DELETE' }); await spReloadReminders((window._empReminders || []).filter(r => r.id !== id)); }
  catch (e) { console.warn('Delete reminder failed', e); }
}
async function empAddReminder() {
  const inp = document.getElementById('empReminderInput'), dt = document.getElementById('empReminderDate');
  const title = inp ? inp.value.trim() : '';
  if (!title) { inp?.focus(); return; }
  try {
    await fetch('/api/employee/reminders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, reminder_date: (dt && dt.value) || null }) });
    await spReloadReminders();
  } catch (e) { console.warn('Add reminder failed', e); }
}

// ─── EMPLOYEE PROFILE (staff portal) ──────────────────────────────────────────
async function loadEmployeeProfile() {
  const el = document.getElementById('profileContent');
  if (!el) return;
  el.innerHTML = '<div class="skeleton" style="height:300px;border-radius:6px"></div>';
  try {
    const [res, obRes, warnRes] = await Promise.all([fetch('/api/employee/profile'), fetch('/api/employee/onboarding').catch(() => null), fetch('/api/employee/warnings').catch(() => null)]);
    const p = res.ok ? await res.json() : {};
    const ob = obRes && obRes.ok ? await obRes.json() : null;
    const warnings = warnRes && warnRes.ok ? await warnRes.json() : [];
    const fact = (label, val) => `<div class="stf-fact"><dt>${label}</dt><dd>${val ? esc(String(val)) : '—'}</dd></div>`;
    // (a PIN set long ago may have letters in it, so only the new one asks for the number keypad)
    const pin = (id, label, hint, auto) => `<label for="${id}">${label}</label><input id="${id}" class="form-control" type="password"${auto === 'new-password' ? ' inputmode="numeric" maxlength="6"' : ''} placeholder="${hint}" autocomplete="${auto}">`;
    el.innerHTML = `<div class="stf-profile">
      <section class="stf-card stf-id">
        <div class="stf-me is-big"><span class="stf-avatar">${esc(empInitials(p.name))}</span><div><b>${esc(p.name || '')}</b><small>${esc([p.job_title, p.department].filter(Boolean).join(' · '))}</small></div></div>
        <dl class="stf-facts">${fact('Email', p.email)}${fact('Department', p.department)}${fact('Started', p.start_date ? fmtDateShort(p.start_date) : '')}</dl>
        <p class="stf-none">If any of this is wrong, tell the office and they will correct it.</p>
      </section>
      ${ob ? myDocumentsCard(ob) : ''}
      <section class="stf-card">
        <div class="stf-card-top"><h2>Job title and phone</h2></div>
        <form class="stf-form" onsubmit="event.preventDefault();saveProfileDetails()">
          <label for="profJobTitle">Job title</label>
          <input id="profJobTitle" class="form-control" type="text" maxlength="80" placeholder="e.g. Event Coordinator" value="${esc(p.job_title || '')}">
          <label for="profPhone">Phone number</label>
          <input id="profPhone" class="form-control" type="tel" inputmode="tel" autocomplete="tel" maxlength="40" placeholder="Add your phone number" value="${esc(p.phone || '')}">
          <button type="submit" class="btn btn-primary">Save</button>
        </form>
      </section>
      ${myWarningsCard(warnings)}
      ${ob ? onboardingCard(ob) + personalDetailsCard(ob) : ''}
      <section class="stf-card">
        <div class="stf-card-top"><h2>Sign-in PIN</h2></div>
        <p class="stf-lead">You sign in with your email and this PIN. It is 4 to 6 digits.</p>
        ${p.has_pin ? '' : '<p class="stf-flag is-wait"><span>You have no PIN yet. Set one below to keep your account safe.</span></p>'}
        <form class="stf-form" onsubmit="event.preventDefault();changeMyPin(${p.has_pin ? 'true' : 'false'})">
          ${p.has_pin ? pin('profCurrentPin', 'Current PIN', 'Your PIN now', 'current-password') : ''}
          ${pin('profNewPin', 'New PIN', '4 to 6 digits', 'new-password')}
          ${pin('profNewPin2', 'New PIN again', 'The same digits once more', 'new-password')}
          <button type="submit" class="btn btn-primary">Update PIN</button>
        </form>
      </section>
    </div>`;
  } catch (e) {
    el.innerHTML = '<div class="alert alert-error">Your profile did not load: ' + esc(e.message) + '</div>';
  }
}

// Warnings on their record, newest first. Shown only once there is one.
function myWarningsCard(list) {
  if (!list || !list.length) return '';
  const n = list.length;
  return '<section class="stf-card my-warnings">' +
    '<div class="stf-card-top"><h2>Warnings</h2><span class="my-warnings-count">' + n + ' warning' + (n === 1 ? '' : 's') + '</span></div>' +
    '<p class="stf-lead">If you have questions about a warning, speak to your manager.</p>' +
    list.map(w =>
      '<div class="my-warning">' +
        '<div class="my-warning-top"><b>' + esc(WARNING_LABEL[w.level] || 'Warning') + '</b><span>' + esc(fmtDateShort(w.issued_on)) + '</span></div>' +
        '<div class="my-warning-reason">' + esc(w.reason) + '</div>' +
      '</div>').join('') +
  '</section>';
}

// Date of birth, address and emergency contact: shared with onboarding, editable any time
function personalDetailsCard(ob) {
  const d = ob.details || {};
  return `<section class="stf-card">
    <div class="stf-card-top"><h2>Personal details</h2></div>
    <p class="stf-lead">Only you and the office see these.</p>
    <form class="stf-form" onsubmit="event.preventDefault();savePersonalDetails()">
      <label for="pdDob">Date of birth</label>
      <input id="pdDob" class="form-control" type="date" autocomplete="bday" max="${new Date().toISOString().slice(0, 10)}" value="${esc(d.date_of_birth || '')}">
      <label for="pdAddress">Home address</label>
      <textarea id="pdAddress" class="form-control" rows="3" autocomplete="street-address" placeholder="Street, town, postcode">${esc(d.address || '')}</textarea>
      <div class="stf-form-pair">
        <div><label for="pdEcName">Emergency contact</label><input id="pdEcName" class="form-control" type="text" maxlength="100" placeholder="Their name" value="${esc(d.emergency_contact_name || '')}"></div>
        <div><label for="pdEcPhone">Their phone number</label><input id="pdEcPhone" class="form-control" type="tel" inputmode="tel" maxlength="40" value="${esc(d.emergency_contact_phone || '')}"></div>
      </div>
      <button type="submit" class="btn btn-primary">Save personal details</button>
    </form>
  </section>`;
}

async function savePersonalDetails() {
  const body = {
    date_of_birth: document.getElementById('pdDob').value,
    address: document.getElementById('pdAddress').value.trim(),
    emergency_contact_name: document.getElementById('pdEcName').value.trim(),
    emergency_contact_phone: document.getElementById('pdEcPhone').value.trim(),
  };
  const res = await fetch('/api/employee/onboarding/details', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'Could not save', 'error'); return; }
  showToast('Personal details saved', 'success');
}

async function saveProfileDetails() {
  const phone = document.getElementById('profPhone').value.trim();
  const job_title = document.getElementById('profJobTitle').value.trim();
  try {
    const res = await fetch('/api/employee/profile', {
      method: 'PATCH', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ phone, job_title })
    });
    if (!res.ok) { const e = await res.json().catch(() => ({})); showToast(e.error || 'Could not save', 'error'); return; }
    showToast('Details saved', 'success');
    loadEmployeeProfile();
  } catch (e) { showToast('Could not save: ' + e.message, 'error'); }
}

async function changeMyPin(hasPin) {
  const current = document.getElementById('profCurrentPin')?.value || '';
  const newPin  = document.getElementById('profNewPin').value;
  const newPin2 = document.getElementById('profNewPin2').value;
  if (hasPin && !current) { showToast('Enter your current PIN', 'error'); return; }
  if (!/^\d{4,6}$/.test(newPin)) { showToast('New PIN must be 4–6 digits', 'error'); return; }
  if (newPin !== newPin2) { showToast('New PINs do not match', 'error'); return; }
  try {
    const res = await fetch('/api/employee/change-pin', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ current_pin: current, new_pin: newPin })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || 'Could not change PIN', 'error'); return; }
    showToast('PIN updated successfully', 'success');
    loadEmployeeProfile();
  } catch (e) { showToast('Could not change PIN: ' + e.message, 'error'); }
}

// ─── PAYSLIPS (staff portal) ─────────────────────────────────────────────────
async function loadEmployeePayslips() {
  const el = document.getElementById('payslipsContent');
  if (!el) return;
  el.innerHTML = '<div class="skeleton" style="height:240px;border-radius:6px"></div>';
  try {
    const res = await fetch('/api/employee/payslips');
    if (!res.ok) throw new Error('Could not load payslips');
    const slips = await res.json();
    if (!slips.length) {
      el.innerHTML = '<div class="stf-card stf-empty"><b>No payslips yet</b><span>When one is ready it appears here, and you get a notification.</span></div>';
      return;
    }
    const key = p => p.pay_year * 100 + p.pay_month;
    slips.sort((a, b) => key(b) - key(a));
    const byYear = {};
    slips.forEach(p => { (byYear[p.pay_year] = byYear[p.pay_year] || []).push(p); });
    const row = (p, i) => {
      const when = MONTHS[p.pay_month] + ' ' + p.pay_year, first = p === slips[0];
      return `<li class="stf-slip-row ps-row${first ? ' is-latest' : ''}">
        <span class="stf-slip-ico">${SP_ICON.payslips}</span>
        <div><b class="ps-month">${MONTHS[p.pay_month]}${first ? ' <i>Latest</i>' : ''}</b><small class="ps-sub">Added ${esc(fmtDateShort(String(p.created_at).slice(0, 10)))}</small></div>
        <a class="btn ${first ? 'btn-primary' : 'btn-ghost'} btn-sm" href="/api/payslips/${p.id}/file" target="_blank" rel="noopener" aria-label="View the payslip for ${when}">View</a>
        <a class="stf-icon-btn" href="/api/payslips/${p.id}/file?download=1" aria-label="Download the payslip for ${when}" title="Download">${SP_ICON.download}</a>
      </li>`;
    };
    el.innerHTML = '<div class="stf-slips">' + Object.keys(byYear).sort((a, b) => b - a).map(y =>
      `<section class="stf-card"><div class="stf-card-top"><h2>${y}</h2><span class="stf-card-tag">${byYear[y].length} ${byYear[y].length === 1 ? 'payslip' : 'payslips'}</span></div><ul class="stf-slip-list">${byYear[y].map(row).join('')}</ul></section>`).join('') + '</div>';
  } catch (e) {
    el.innerHTML = '<div class="alert alert-error">' + esc(e.message) + '</div>';
  }
}

// ─── ONBOARDING (staff portal) ───────────────────────────────────────────────
// A new login is walked through this before anything else (it cannot be closed);
// someone who already had a login gets a banner and can open it, do part, and
// come back later. Progress is saved at every step.
//
// Steps: your details -> contract (made from their record, or one uploaded for them)
// -> the team member agreement (IP, confidentiality, non-compete) -> new starter form
// (payroll staff added from now on) -> ID, last, which can be skipped for now. The agreement is
// signed before anything is uploaded. It and the starter sheet are PDFs shown here page
// by page; the person reads to the end, fills in (starter sheet) and signs, and a
// signed copy is stored on their employee file.
const OB = { data: null, key: 'details', resolve: null, closable: false, ink: [], reads: {} };

const OB_ICON = {
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  id: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M14 10h4M14 14h4M6 16c.6-1.2 1.7-2 3-2s2.4.8 3 2"/></svg>',
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="13" y2="17"/></svg>',
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
};
const OB_STEP = {
  details: { label: 'Your details', icon: 'user' },
  id: { label: 'ID', icon: 'id' },
  starter: { label: 'Starter form', icon: 'doc' },
  nda: { label: 'Agreement', icon: 'pen' },
  contract: { label: 'Contract', icon: 'doc' },
};

// Details come first: their contract (made from the template) carries their name and address
const obKeys = () => ['details', ...(OB.data.documents.contract ? ['contract'] : []), 'nda', ...(OB.data.needs_starter ? ['starter'] : []), 'id'];
const obIsDone = k => !!OB.data.steps[k];
// The ID upload can be skipped for now; it is asked for last
const obFirstOpen = () => obKeys().find(k => !obIsDone(k) && !(k === 'id' && OB.idSkipped)) || null;
const obFirstName = () => String(((window.currentUser || {}).name || '').split(' ')[0] || 'there');
const obInitials = () => String((window.currentUser || {}).name || '').trim().split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase() || '·';
const obEl = id => document.getElementById(id);

// Used on first sign-in: resolves once everything is done. Cannot be closed.
function runOnboarding(data) {
  return new Promise(resolve => { OB.resolve = resolve; obOpen(data, false); });
}

// Used from the banner and My Profile: can be closed and resumed later.
async function startOnboarding() {
  const res = await fetch('/api/employee/onboarding').catch(() => null);
  if (!res || !res.ok) { showToast('Could not open your profile checklist', 'error'); return; }
  OB.resolve = null;
  obOpen(await res.json(), true);
}

function obOpen(data, closable) {
  OB.data = data; OB.closable = closable; OB.reads = {}; OB.idSkipped = false;
  let ov = obEl('obOverlay');
  if (!ov) { ov = document.createElement('div'); ov.id = 'obOverlay'; ov.className = 'ob-overlay'; document.body.appendChild(ov); }
  document.body.classList.add('ob-open');
  window.removeEventListener('resize', obOnResize);
  window.addEventListener('resize', obOnResize);
  ov.innerHTML =
    '<div class="ob-wrap"><div class="ob-card">' +
      '<div class="ob-top">' +
        '<div class="ob-hello"><span class="ob-avatar" aria-hidden="true">' + esc(obInitials()) + '</span><div>' +
          '<h1>' + (closable ? 'Complete your profile' : 'Welcome, ' + esc(obFirstName())) + '</h1>' +
          '<p id="obSub"></p></div></div>' +
        '<div class="ob-top-actions">' +
          (closable ? '<button type="button" class="btn btn-ghost btn-sm" onclick="obClose()">Do this later</button>' : '') +
          '<button type="button" class="btn btn-ghost btn-sm" onclick="obSignOut()">Sign out</button>' +
        '</div>' +
      '</div>' +
      '<div class="ob-progress" aria-hidden="true"><div class="ob-progress-bar" id="obBar"></div></div>' +
      '<div class="ob-steps" id="obSteps"></div>' +
      '<p class="ob-where" id="obWhere"></p>' +
      '<div id="obBody" class="ob-body"></div>' +
    '</div></div>';
  obGo(obFirstOpen() || 'done');
}

function obClose() {
  obEl('obOverlay')?.remove();
  document.body.classList.remove('ob-open');
  window.removeEventListener('resize', obOnResize);
}

// Turning a phone sideways changes the width the pages were drawn for
let _obResizeTimer = null, _obLastWidth = 0;
function obOnResize() {
  clearTimeout(_obResizeTimer);
  _obResizeTimer = setTimeout(() => {
    const sc = obEl('obDocScroll');
    if (!sc || !_obPdf.doc || _obPdf.key !== OB.key) return;
    if (Math.abs(sc.clientWidth - _obLastWidth) > 30) obPaintPages();
  }, 250);
}

async function obSignOut() {
  await fetch('/api/logout', { method: 'POST' });
  window.location.href = '/login.html';
}

async function obRefresh() {
  const res = await fetch('/api/employee/onboarding');
  if (res.ok) OB.data = await res.json();
  return OB.data;
}

function obChrome() {
  const keys = obKeys(), done = keys.filter(obIsDone).length;
  obEl('obBar').style.width = Math.round(done / keys.length * 100) + '%';
  obEl('obSub').textContent = done === keys.length ? 'Everything is in. Thank you!'
    : OB.key === 'done' ? 'Thank you. One thing is left for later.'
    : (done ? done + ' of ' + keys.length + ' steps done. ' : '') + 'It takes a few minutes and your progress is saved as you go.';
  const open = obFirstOpen();
  obEl('obSteps').innerHTML = keys.map((k, i) => {
    const m = OB_STEP[k], d = obIsDone(k), active = OB.key === k;
    // Finished steps can be revisited; the next open step is reachable; later ones wait
    const reachable = d || k === open;
    return '<button type="button" class="ob-step' + (active ? ' is-active' : '') + (d ? ' is-done' : '') + (reachable ? '' : ' is-locked') + '"' +
      (reachable ? ' onclick="obGo(\'' + k + '\')"' : ' disabled') + ' aria-label="Step ' + (i + 1) + ': ' + m.label + (d ? ', done' : '') + '"' + (active ? ' aria-current="step"' : '') + '>' +
      '<span class="ob-dot">' + (d ? OB_ICON.check : OB_ICON[m.icon]) + '</span><span class="ob-steplabel">' + (i + 1) + '. ' + m.label + '</span></button>';
  }).join('');
  // On a phone the steps are squares with a picture in them, so this line says which one is open
  const at = keys.indexOf(OB.key), where = obEl('obWhere');
  if (where) where.textContent = at >= 0 ? 'Step ' + (at + 1) + ' of ' + keys.length + ': ' + OB_STEP[OB.key].label : '';
}

function obGo(key) {
  OB.key = key;
  obChrome();
  const body = obEl('obBody');
  body.classList.remove('ob-in'); void body.offsetWidth; body.classList.add('ob-in');
  obEl('obOverlay').querySelector('.ob-card').scrollIntoView({ block: 'start' });
  ({ details: obStepDetails, id: obStepId, starter: obStepStarter, nda: obStepDoc, contract: obStepDoc, done: obDone })[key](key);
  if (OB.flash && OB.flash.key !== key) { body.insertAdjacentHTML('afterbegin', obFlashHtml(OB.flash)); OB.flash = null; }
}

// "Contract signed. A copy has been emailed to ..." with their copy to download
function obFlashHtml(f) {
  const what = { contract: 'Contract signed', nda: 'Agreement signed' }[f.key] || 'Signed';
  const copy = f.emailed && f.emailed_to ? 'A copy has been emailed to ' + esc(f.emailed_to) + '.'
    : OB.data.signed[f.key] ? 'Your signed copy is saved on your file and ready to download.' : 'It is saved on your file.';
  return '<div class="ob-flash" role="status"><span class="ob-flash-tick">' + OB_ICON.check + '</span>' +
    '<div class="ob-flash-text"><b>' + what + '</b><span>' + copy + '</span></div>' +
    (OB.data.signed[f.key] ? '<a class="btn btn-ghost btn-sm" href="/api/employee/onboarding/signed/' + f.key + '?download=1">Download</a>' : '') + '</div>';
}

// Tiny helpers for inline validation
function obField(id, label, input, hint) {
  return '<div class="ob-field" id="f-' + id + '"><label for="' + id + '">' + label + '</label>' + input +
    '<div class="ob-err" id="e-' + id + '"></div>' + (hint ? '<small>' + hint + '</small>' : '') + '</div>';
}
function obErr(id, msg) {
  const f = obEl('f-' + id), e = obEl('e-' + id);
  if (!f) return;
  f.classList.toggle('has-error', !!msg);
  e.textContent = msg || '';
}
function obClearOnInput(ids) {
  ids.forEach(id => { const el = obEl(id); if (el) el.addEventListener('input', () => obErr(id, '')); });
}

// ── Step 1: details ──
function obStepDetails() {
  const d = OB.data.details;
  obEl('obBody').innerHTML =
    '<h2>' + OB_ICON.user + ' About you</h2>' +
    '<p class="ob-help">We keep this on your employee file. Only the admin team can see it.</p>' +
    '<div class="ob-grid">' +
      obField('obDob', 'Date of birth', '<input id="obDob" class="form-control" type="date" max="' + new Date().toISOString().slice(0, 10) + '" value="' + esc(d.date_of_birth || '') + '">') +
      obField('obPhone', 'Phone number', '<input id="obPhone" class="form-control" type="tel" inputmode="tel" maxlength="40" placeholder="e.g. 07700 900123" value="' + esc(d.phone || '') + '">') +
      '<div class="ob-span">' + obField('obAddress', 'Home address', '<textarea id="obAddress" class="form-control" rows="3" placeholder="House number and street&#10;Town&#10;Postcode">' + esc(d.address || '') + '</textarea>') + '</div>' +
    '</div>' +
    '<div class="ob-subhead">Emergency contact <span>(optional, but really helpful)</span></div>' +
    '<div class="ob-grid">' +
      obField('obEcName', 'Their name', '<input id="obEcName" class="form-control" type="text" maxlength="100" value="' + esc(d.emergency_contact_name || '') + '">') +
      obField('obEcPhone', 'Their phone number', '<input id="obEcPhone" class="form-control" type="tel" inputmode="tel" maxlength="40" value="' + esc(d.emergency_contact_phone || '') + '">') +
    '</div>' +
    '<div class="ob-actions">' + (obKeys()[0] === 'details' ? '' : '<button class="btn btn-ghost" onclick="obGo(\'' + obKeys()[obKeys().indexOf('details') - 1] + '\')">Back</button>') +
      '<button class="btn btn-primary ob-primary" id="obNext" onclick="obSaveDetails(this)">Save and continue</button></div>';
  obClearOnInput(['obDob', 'obPhone', 'obAddress']);
}

async function obSaveDetails(btn) {
  const body = {
    date_of_birth: obEl('obDob').value,
    phone: obEl('obPhone').value.trim(),
    address: obEl('obAddress').value.trim(),
    emergency_contact_name: obEl('obEcName').value.trim(),
    emergency_contact_phone: obEl('obEcPhone').value.trim(),
  };
  let bad = false;
  if (!body.date_of_birth) { obErr('obDob', 'Enter your date of birth'); bad = true; }
  else if (body.date_of_birth > new Date().toISOString().slice(0, 10)) { obErr('obDob', 'That date is in the future'); bad = true; }
  if (!body.phone) { obErr('obPhone', 'Enter a phone number we can reach you on'); bad = true; }
  if (!body.address) { obErr('obAddress', 'Enter your home address'); bad = true; }
  if (bad) return;
  btn.disabled = true; btn.classList.add('is-busy');
  const res = await fetch('/api/employee/onboarding/details', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  btn.disabled = false; btn.classList.remove('is-busy');
  if (!res || !res.ok) return showToast(data.error || 'Could not save, please try again', 'error');
  await obAfterStep();
}

// After any step is saved: all done -> finish screen, otherwise on to the next open step
async function obAfterStep() {
  await obRefresh();
  obGo(obFirstOpen() || 'done');
}

// ── Step 2: ID ──
// Phone photos are often 4-8 MB; shrink them so the upload fits
function obShrinkImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 1800 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve({ file_name: file.name.replace(/\.\w+$/, '') + '.jpg', file_data: c.toDataURL('image/jpeg', 0.85).split(',')[1] });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That image could not be read')); };
    img.src = url;
  });
}

// Turn a chosen file (PDF or photo) into {file_name, file_data} or throw a readable error
async function obPrepareFile(f, maxMb) {
  if (/^image\//.test(f.type)) return obShrinkImage(f);
  if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
    if (f.size > maxMb * 1024 * 1024) throw new Error('That PDF is over ' + maxMb + ' MB. Try a smaller scan.');
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = e => resolve({ file_name: f.name, file_data: e.target.result.split(',')[1] });
      r.onerror = () => reject(new Error('That file could not be read'));
      r.readAsDataURL(f);
    });
  }
  throw new Error('Upload a PDF, JPG or PNG');
}

// A drag-and-drop box that reports the chosen file; shows a thumbnail for photos
function obDropZone(id, onFile) {
  const zone = obEl(id), input = zone.querySelector('input[type=file]');
  const show = f => {
    if (!f) return;
    const prev = zone.querySelector('.ob-drop-preview');
    const isImg = /^image\//.test(f.type);
    prev.innerHTML = (isImg ? '<img alt="" src="' + URL.createObjectURL(f) + '">' : '<span class="ob-pdf-badge">PDF</span>') +
      '<div><strong>' + esc(f.name) + '</strong><small>' + (f.size / 1048576 < 0.1 ? Math.max(1, Math.round(f.size / 1024)) + ' KB' : (f.size / 1048576).toFixed(1) + ' MB') + ' · click to change</small></div>';
    zone.classList.add('has-file');
    onFile(f);
  };
  input.addEventListener('change', () => show(input.files[0]));
  ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove('is-over'); }));
  zone.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) { try { input.files = e.dataTransfer.files; } catch {} show(f); } });
}

function obStepId() {
  const cur = OB.data.id_doc;
  obEl('obBody').innerHTML =
    '<h2>' + OB_ICON.id + ' Proof of ID</h2>' +
    '<p class="ob-help">Last step. Upload a clear photo or scan of your passport or driving licence. You can skip this for now and add it later from My Profile.</p>' +
    // How the ID is protected, in plain terms; each point matches what the app actually does
    '<div class="ob-secure">' +
      '<div class="ob-secure-hd">' + OB_ICON.lock + '<b>How your ID is kept safe</b></div>' +
      '<ul>' +
        '<li><b>Encrypted in transit.</b> It travels to us over a secure HTTPS connection (TLS), so it cannot be read on the way.</li>' +
        '<li><b>Encrypted in storage.</b> Before it is saved it is locked with AES-256-GCM, the encryption standard used by banks and governments. The key is held separately from the database, so a copy of the database on its own shows nothing readable, and any tampering with the file is detected.</li>' +
        '<li><b>Admins only.</b> Only the admin team can open it, after signing in. Managers and other staff cannot, and there is no public or shareable link to it.</li>' +
        '<li><b>Every access recorded.</b> Each time it is uploaded, opened or deleted, who did it and when is logged.</li>' +
        '<li><b>Hidden details removed.</b> Photos are re-saved on your device before upload, which strips hidden data such as your location.</li>' +
        '<li><b>Protected sign-in.</b> Accounts lock for 15 minutes after repeated wrong passwords or PINs, so they cannot be guessed.</li>' +
        '<li><b>Deleted when no longer needed.</b> It can be permanently deleted at any time; ask the admin team if you want yours removed.</li>' +
      '</ul></div>' +
    (cur ? '<div class="ob-ok">' + OB_ICON.check + '<span>Already uploaded: ' + esc(cur.name) + '. Add a new one only if you want to replace it.</span></div>' : '') +
    '<div class="ob-choice" role="radiogroup" aria-label="Type of ID">' +
      '<label class="ob-card-opt"><input type="radio" name="obIdType" value="passport" checked><span>' + OB_ICON.doc + '<b>Passport</b></span></label>' +
      '<label class="ob-card-opt"><input type="radio" name="obIdType" value="driving_licence"><span>' + OB_ICON.id + '<b>Driving licence</b></span></label>' +
    '</div>' +
    '<label class="ob-drop" id="obIdDrop"><input id="obIdFile" type="file" accept=".pdf,.jpg,.jpeg,.png,image/*,application/pdf">' +
      '<div class="ob-drop-empty">' + OB_ICON.upload + '<b>Drop your file here</b><small>or click to choose one. On a phone you can take a photo.</small></div>' +
      '<div class="ob-drop-preview"></div></label>' +
    '<div class="ob-err" id="obIdErr"></div>' +
    '<div class="ob-actions">' +
      '<button class="btn btn-ghost" onclick="obGo(\'' + obKeys()[obKeys().indexOf('id') - 1] + '\')">Back</button>' +
      (cur ? '<button class="btn btn-ghost" onclick="obGo(obFirstOpen() || \'done\')">Keep this one</button>' : '<button class="btn btn-ghost" onclick="obSkipId()">Skip for now</button>') +
      '<button class="btn btn-primary ob-primary" id="obIdBtn" onclick="obUploadId(this)" disabled>Upload and continue</button></div>';
  obDropZone('obIdDrop', () => { obEl('obIdBtn').disabled = false; obEl('obIdErr').textContent = ''; });
}

function obSkipId() {
  OB.idSkipped = true;
  obGo(obFirstOpen() || 'done');
}

async function obUploadId(btn) {
  const f = obEl('obIdFile').files[0];
  if (!f) return;
  btn.disabled = true; btn.classList.add('is-busy');
  try {
    const doc = await obPrepareFile(f, 3);
    const id_doc_type = (document.querySelector('input[name="obIdType"]:checked') || {}).value || 'other';
    const res = await fetch('/api/employee/onboarding/id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...doc, id_doc_type }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Upload failed');
    await obAfterStep();
  } catch (e) {
    obEl('obIdErr').textContent = e.message;
    btn.disabled = false; btn.classList.remove('is-busy');
  }
}

// ── PDF viewer (pdf.js, served from this site) ──
let _pdfjsPromise = null;
function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!_pdfjsPromise) {
    _pdfjsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/pdfjs/pdf.min.js';
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js'; resolve(window.pdfjsLib); };
      s.onerror = () => { _pdfjsPromise = null; reject(new Error('The document viewer could not load')); };
      document.head.appendChild(s);
    });
  }
  return _pdfjsPromise;
}

const OB_DOC = {
  nda: { url: '/api/onboarding/templates/nda/file', title: 'Team member agreement', icon: 'pen',
         help: 'Everyone who joins the team signs this. It covers intellectual property, confidentiality and non-compete. Read it to the end, then sign.', cta: 'Sign the agreement' },
};
let _obPdf = { key: null, doc: null, info: null, zoom: 0 };
let _obPaintSeq = 0;
const OB_ZOOMS = [1, 1.3, 1.6, 2];

// Where their signed copy goes once they sign
const obCopyNote = () => {
  const m = OB.data.email || {};
  return m.on && m.to ? 'Your signed copy is emailed to ' + esc(m.to) + ' straight away.' : 'You can download your signed copy straight away.';
};

// The contract is per person, so its address comes from their onboarding state
function obDocMeta(key) {
  if (key !== 'contract') return { ...OB_DOC[key], help: OB_DOC[key].help + ' ' + obCopyNote() };
  const c = OB.data.documents.contract;
  return { url: '/api/contracts/' + c.id + '/file', title: 'Your contract', icon: 'doc',
           help: (c.summary ? 'Check the main points, read the contract to the end, then sign.' : 'This is the contract prepared for you. Read it to the end, then sign.') + ' ' + obCopyNote(), cta: 'Sign my contract' };
}

// The main points of a contract made from their record, in plain words above the document
function obTermsCard(c) {
  if (!c || !c.summary || !c.summary.length) return '';
  return '<div class="ob-terms"><div class="ob-terms-head"><b>The main points</b><span>The full terms are in the contract below</span></div>' +
    '<dl class="ob-terms-grid">' + c.summary.map(r => '<div><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd></div>').join('') + '</dl>' +
    '<p class="ob-terms-foot">Something not right? Do not sign yet. Tell the office and they will put it right. ' +
    '<button type="button" class="ob-link" onclick="obGo(\'details\')">Change my address</button></p></div>';
}

// Read (and fill in) a company document, then sign it
async function obStepDoc(key) {
  const meta = obDocMeta(key);
  const textMode = key === 'nda' && OB.data.documents.nda.mode === 'text';
  const prev = obKeys()[obKeys().indexOf(key) - 1];
  const todayText = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const what = { nda: 'agreement', contract: 'contract' }[key] || 'declaration';
  obEl('obBody').innerHTML =
    '<h2>' + OB_ICON[meta.icon] + ' ' + meta.title + '</h2>' +
    '<p class="ob-help">' + meta.help + '</p>' +
    (key === 'contract' ? obTermsCard(OB.data.documents.contract) : '') +
    '<div id="obDocTop"></div>' +
    '<div class="ob-doc">' +
      '<div class="ob-doc-bar"><span id="obDocPage">' + (textMode ? 'Agreement' : 'Loading the document…') + '</span>' +
        (textMode ? '' : '<span class="ob-doc-tools">' +
          '<button type="button" class="ob-zoom" id="obZoomOut" onclick="obZoom(-1)" aria-label="Make the text smaller" title="Smaller" disabled>−</button>' +
          '<button type="button" class="ob-zoom" id="obZoomIn" onclick="obZoom(1)" aria-label="Make the text larger" title="Larger">+</button>' +
          '<a class="ob-link" href="' + meta.url + '" target="_blank" rel="noopener">Open in a new tab</a></span>') + '</div>' +
      '<div class="ob-doc-scroll" id="obDocScroll">' +
        (textMode ? '<div class="ob-nda">' + esc(OB.data.nda.text) + '</div>' : '<div class="ob-doc-pages" id="obDocPages"><div class="ob-doc-loading"><span class="ob-spinner"></span></div></div>') +
      '</div>' +
      '<div class="ob-read" id="obRead"><div class="ob-read-bar"><span id="obReadFill"></span></div><span id="obReadMsg">Scroll to the end to unlock signing</span></div>' +
    '</div>' +
    '<div id="obAlt"></div>' +
    '<div class="ob-sign is-locked" id="obSignBox">' +
      '<div class="ob-lockmsg" id="obLockMsg">' + OB_ICON.lock + '<span>Read to the end of the document to unlock signing</span></div>' +
      '<div class="ob-sign-head"><b>' + OB_ICON.pen + ' Sign the ' + what + '</b><span>' + esc(todayText) + '</span></div>' +
      obField('obSignName', 'Your full name', '<input id="obSignName" class="form-control" type="text" maxlength="120" autocomplete="name" value="' + esc((window.currentUser || {}).name || '') + '">') +
      obSignatureField() +
      '<label class="ob-agree" id="f-obAgree"><input id="obAgree" type="checkbox"> <span>I have read and agree to this ' + what + '.</span></label><div class="ob-err" id="e-obAgree"></div>' +
      '<p class="ob-legal">Signing here is as binding as signing on paper. The date and time are recorded with your signature.</p>' +
      '<div class="ob-actions">' + (prev ? '<button class="btn btn-ghost" onclick="obGo(\'' + prev + '\')">Back</button>' : '') +
      '<button class="btn btn-primary ob-primary" id="obSignBtn" onclick="obSubmitDoc(\'' + key + '\', this)">' + meta.cta + '</button></div>' +
    '</div>';
  obInitSig();
  obClearOnInput(['obSignName']);
  obEl('obAgree').addEventListener('change', () => { obEl('e-obAgree').textContent = ''; });
  OB.reads[key] = OB.reads[key] || false;
  obWatchReading(key, textMode);
  if (textMode) return;

  try {
    const pdfjsLib = await loadPdfJs();
    if (OB.key !== key) return;
    const buf = await (await fetch(meta.url)).arrayBuffer();
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    _obPdf = { key, doc, zoom: 0 };
    if (OB.key !== key) return;
    await obPaintPages();
  } catch (e) {
    // Never block signing because the viewer failed; offer the file directly
    obEl('obDocPages').innerHTML = '<div class="ob-doc-fail">The document could not be shown here. <a class="ob-link" href="' + meta.url + '" target="_blank" rel="noopener">Open it in a new tab</a> to read it, then come back to sign.</div>';
    obEl('obDocPage').textContent = 'Document';
    obMarkRead(key, true);
  }
}

// Draw every page to a canvas: at the width available, or larger when zoomed in
async function obPaintPages() {
  const { key, doc } = _obPdf;
  const host = obEl('obDocPages'), sc = obEl('obDocScroll');
  if (!host || !sc || OB.key !== key) return;
  const seq = ++_obPaintSeq;
  const stale = () => seq !== _obPaintSeq || OB.key !== key || !host.isConnected;
  const fit = Math.max(260, Math.floor(sc.clientWidth - 2));
  const width = Math.round(fit * OB_ZOOMS[_obPdf.zoom || 0]);
  _obLastWidth = sc.clientWidth;
  // Keep their place in the document when the size changes
  const place = sc.scrollHeight > sc.clientHeight ? sc.scrollTop / (sc.scrollHeight - sc.clientHeight) : 0;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const frag = document.createDocumentFragment(), jobs = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    if (stale()) return;
    const base = page.getViewport({ scale: 1 });
    const scale = width / base.width;
    const vp = page.getViewport({ scale: scale * dpr });
    const wrap = document.createElement('div');
    wrap.className = 'ob-page';
    wrap.dataset.page = n;
    wrap.style.width = width + 'px'; wrap.style.height = Math.round(base.height * scale) + 'px';
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    canvas.style.width = '100%'; canvas.style.height = '100%';
    wrap.appendChild(canvas);
    frag.appendChild(wrap);
    jobs.push([page, canvas, vp]);
  }
  host.innerHTML = '';
  host.appendChild(frag);
  host.classList.toggle('is-zoomed', (_obPdf.zoom || 0) > 0);
  sc.style.scrollBehavior = 'auto';
  sc.scrollTop = place * Math.max(0, sc.scrollHeight - sc.clientHeight);
  sc.style.scrollBehavior = '';
  for (const [page, canvas, vp] of jobs) {
    if (stale()) return;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise.catch(() => {});
  }
  sc.dispatchEvent(new Event('scroll'));
}

// Larger or smaller text in the document (useful on a phone)
function obZoom(step) {
  if (!_obPdf.doc || _obPdf.key !== OB.key) return;
  const z = Math.max(0, Math.min(OB_ZOOMS.length - 1, (_obPdf.zoom || 0) + step));
  if (z === (_obPdf.zoom || 0)) return;
  _obPdf.zoom = z;
  const out = obEl('obZoomOut'), into = obEl('obZoomIn');
  if (out) out.disabled = z === 0;
  if (into) into.disabled = z === OB_ZOOMS.length - 1;
  obPaintPages();
}

// Unlock signing once the end of the document has been reached
function obWatchReading(key, textMode) {
  const sc = obEl('obDocScroll');
  const fill = obEl('obReadFill'), msg = obEl('obReadMsg');
  const update = () => {
    const max = sc.scrollHeight - sc.clientHeight;
    const pct = max <= 8 ? 100 : Math.min(100, Math.round(sc.scrollTop / max * 100));
    fill.style.width = pct + '%';
    const pages = sc.querySelectorAll('.ob-page');
    if (pages.length) {
      let cur = 1;
      pages.forEach(p => { if (p.offsetTop - sc.scrollTop < sc.clientHeight * 0.6) cur = Number(p.dataset.page); });
      obEl('obDocPage').textContent = 'Page ' + cur + ' of ' + pages.length;
    }
    if (pct >= 98 && sc.scrollHeight > 0 && (pages.length || textMode)) obMarkRead(key, true);
    msg.textContent = OB.reads[key] ? 'You have reached the end' : 'Scroll to the end to unlock signing';
  };
  sc.addEventListener('scroll', update, { passive: true });
  OB._readUpdate = update;
  if (OB.reads[key]) obMarkRead(key, true);
  update();
}

function obMarkRead(key, v) {
  OB.reads[key] = v;
  const box = obEl('obSignBox');
  if (!box || OB.key !== key) return;
  const wasLocked = box.classList.contains('is-locked');
  box.classList.toggle('is-locked', !v);
  // First time it opens: bring the signing box into view so it is obvious what comes next
  if (v && wasLocked) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  obEl('obRead')?.classList.toggle('is-done', v);
  if (v) { const m = obEl('obReadMsg'); if (m) m.textContent = 'You have reached the end'; }
}

// ── Signature: drawn, or their typed name in a handwriting style ──
// The box every signing step uses (below the "Your full name" field, id obSignName)
function obSignatureField() {
  return '<div class="ob-field" id="f-obSig"><label><span>Your signature</span>' +
      '<span class="ob-sigmode" role="group" aria-label="How to sign">' +
        '<button type="button" id="obModeDraw" class="is-on" aria-pressed="true" onclick="obSigMode(\'draw\')">Draw</button>' +
        '<button type="button" id="obModeType" aria-pressed="false" onclick="obSigMode(\'type\')">Type</button></span></label>' +
    '<div class="ob-sig-wrap"><canvas id="obSig" class="ob-sig" height="150" aria-label="Your signature"></canvas><span class="ob-sig-line" aria-hidden="true"></span></div>' +
    '<div class="ob-err" id="e-obSig"></div>' +
    '<div class="ob-sig-foot"><small id="obSigHint">Draw with your finger or mouse.</small>' +
      '<span class="ob-sigtools" id="obSigTools"><button type="button" class="ob-link" onclick="obUndoSig()">Undo</button><button type="button" class="ob-link" onclick="obClearSig()">Clear</button></span></div></div>';
}

function obInitSig() {
  const c = obEl('obSig');
  if (!c) return;
  OB.ink = [];
  // Each signing step starts on Draw, whatever the last one used
  OB.sigMode = 'draw';
  obEl('obSignName')?.addEventListener('input', () => { if (OB.sigMode === 'type') { obDrawTyped(); obErr('obSig', ''); } });
  const ratio = window.devicePixelRatio || 1;
  const w = c.clientWidth || 500;
  c.width = w * ratio; c.height = 150 * ratio;
  const ctx = c.getContext('2d');
  ctx.scale(ratio, ratio);
  const redraw = () => {
    ctx.clearRect(0, 0, c.width, c.height);
    if (OB.sigMode === 'type') return obDrawTyped();
    ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
    OB.ink.forEach(s => { ctx.beginPath(); s.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); if (s.length === 1) ctx.lineTo(s[0].x + 0.1, s[0].y); ctx.stroke(); });
  };
  OB._redrawSig = redraw;
  let drawing = false;
  const pos = e => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  c.addEventListener('pointerdown', e => { if (OB.sigMode === 'type') return; drawing = true; OB.ink.push([pos(e)]); c.setPointerCapture(e.pointerId); e.preventDefault(); });
  c.addEventListener('pointermove', e => { if (!drawing) return; OB.ink[OB.ink.length - 1].push(pos(e)); redraw(); obErr('obSig', ''); });
  const stop = () => { drawing = false; };
  c.addEventListener('pointerup', stop); c.addEventListener('pointercancel', stop);
}
function obClearSig() { OB.ink = []; OB._redrawSig && OB._redrawSig(); }
function obUndoSig() { OB.ink.pop(); OB._redrawSig && OB._redrawSig(); }

// Their typed name as the signature, sized to fit the box
function obDrawTyped() {
  const c = obEl('obSig');
  if (!c) return;
  const ctx = c.getContext('2d'), ratio = window.devicePixelRatio || 1;
  const w = c.width / ratio, h = c.height / ratio;
  ctx.clearRect(0, 0, c.width, c.height);
  const name = obEl('obSignName').value.trim();
  if (!name) return;
  const family = '"Snell Roundhand", "Segoe Script", "Brush Script MT", "Lucida Handwriting", "Apple Chancery", cursive';
  let size = 56;
  do { size -= 2; ctx.font = 'italic ' + size + 'px ' + family; } while (ctx.measureText(name).width > w - 74 && size > 18);
  ctx.fillStyle = '#111'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(name, 46, h * 0.68);
}

function obSigMode(mode) {
  OB.sigMode = mode === 'type' ? 'type' : 'draw';
  const typed = OB.sigMode === 'type';
  obEl('obModeDraw').classList.toggle('is-on', !typed); obEl('obModeDraw').setAttribute('aria-pressed', String(!typed));
  obEl('obModeType').classList.toggle('is-on', typed); obEl('obModeType').setAttribute('aria-pressed', String(typed));
  obEl('obSig').classList.toggle('is-typed', typed);
  obEl('obSigTools').hidden = typed;
  obEl('obSigHint').textContent = typed ? 'Your name above is used as your signature.' : 'Draw with your finger or mouse.';
  obErr('obSig', '');
  OB._redrawSig && OB._redrawSig();
}
// Whether there is a signature to send, and the signature itself as a PNG
const obHasSignature = () => (OB.sigMode === 'type' ? obEl('obSignName').value.trim().length >= 3 : OB.ink.length > 0);
const obSignaturePng = () => { if (OB.sigMode === 'type') obDrawTyped(); return obEl('obSig').toDataURL('image/png'); };
const obSignatureMissing = () => (OB.sigMode === 'type' ? 'Type your full name above' : 'Draw your signature in the box, or choose Type');

// ── New starter form (payroll) ──
// Drawn from the questions the server sends (starter-form.js): HMRC's starter checklist and
// bank details. Questions appear only once the answers before them make them relevant.
function sfVal(f) {
  if (f.type === 'tick') { const el = obEl('sf_' + f.key); return el && el.checked ? 'Yes' : ''; }
  if (f.type === 'checkboxes') return [...document.querySelectorAll('[name="sf_' + f.key + '"]:checked')].map(i => i.value);
  if (f.type === 'radio' || f.type === 'choice') return (document.querySelector('[name="sf_' + f.key + '"]:checked') || {}).value || '';
  const el = obEl('sf_' + f.key); return el ? el.value.trim() : '';
}
function sfAnswers() {
  const a = {};
  OB.data.documents.starter.form.forEach(sec => sec.fields.forEach(f => { if (sfShown(f, a)) a[f.key] = sfVal(f); }));
  return a;
}
const sfShown = (f, a) => !f.show || Object.entries(f.show).every(([k, v]) => a[k] === v);
function sfRefresh() {
  const a = sfAnswers();
  // No NI number yet: the box is greyed out and not asked for
  const ni = obEl('sf_ni_number'), noNi = a.no_ni === 'Yes';
  if (ni) { ni.disabled = noNi; if (noNi) { ni.value = ''; obEl('sfw_ni_number')?.classList.remove('has-error'); const e = obEl('sfe_ni_number'); if (e) e.textContent = ''; } }
  OB.data.documents.starter.form.forEach(sec => sec.fields.forEach(f => { const w = obEl('sfw_' + f.key); if (w) w.hidden = !sfShown(f, a); }));
}
function sfInput(f, v) {
  const nm = 'sf_' + f.key;
  if (f.type === 'radio') return '<div class="sf-seg">' + f.options.map(o => '<label><input type="radio" name="' + nm + '" value="' + esc(o) + '"' + (v === o ? ' checked' : '') + '><span>' + esc(o) + '</span></label>').join('') + '</div>';
  if (f.type === 'choice') return '<div class="sf-choices">' + f.options.map(o => '<label class="sf-choice"><input type="radio" name="' + nm + '" value="' + esc(o.value) + '"' + (v === o.value ? ' checked' : '') + '><span><b>' + esc(o.label) + '</b>' + esc(o.text) + '</span></label>').join('') + '</div>';
  if (f.type === 'tick') return '<label class="sf-tick"><input type="checkbox" id="' + nm + '"' + (v === 'Yes' ? ' checked' : '') + '><span>' + esc(f.label) + '</span></label>';
  if (f.type === 'checkboxes') return '<div class="sf-seg sf-multi">' + f.options.map(o => '<label><input type="checkbox" name="' + nm + '" value="' + esc(o) + '"' + ((v || []).includes(o) ? ' checked' : '') + '><span>' + esc(o) + '</span></label>').join('') + '</div>';
  if (f.type === 'textarea') return '<textarea id="' + nm + '" class="form-control" rows="3" maxlength="' + (f.max || 300) + '">' + esc(v || '') + '</textarea>';
  return '<input id="' + nm + '" class="form-control" type="' + (f.type === 'date' ? 'date' : 'text') + '"' + (f.max ? ' maxlength="' + f.max + '"' : '') + ' value="' + esc(v || '') + '"' +
    (f.key === 'sort_code' || f.key === 'account_number' ? ' inputmode="numeric" autocomplete="off"' : '') + (f.key === 'ni_number' ? ' autocapitalize="characters" autocomplete="off"' : '') + '>';
}

function obStepStarter() {
  const st = OB.data.documents.starter, a = st.answers || {};
  const prev = obKeys()[obKeys().indexOf('starter') - 1];
  obEl('obBody').innerHTML =
    '<h2>' + OB_ICON.doc + ' New starter form</h2>' +
    '<p class="ob-help">Our accountant uses this to set up your pay, tax code and any student loan repayments. We have filled in what we already know; check it and answer the rest. It takes about three minutes.</p>' +
    st.form.map((sec, i) =>
      '<div class="sf-sec"><div class="sf-sec-hd"><span>' + (i + 1) + '</span><div><b>' + esc(sec.title) + '</b>' + (sec.note ? '<small>' + esc(sec.note) + '</small>' : '') + '</div></div>' +
      sec.fields.map(f => '<div class="ob-field sf-field' + (f.type === 'tick' ? ' sf-field--tick' : '') + '" id="sfw_' + f.key + '">' + (f.type === 'tick' ? '' : '<label' + (['radio', 'choice', 'checkboxes'].includes(f.type) ? '' : ' for="sf_' + f.key + '"') + '>' + esc(f.label) + (f.required || f.requiredUnless ? '' : ' <span class="sf-opt">optional</span>') + '</label>') +
        sfInput(f, a[f.key]) + '<div class="ob-err" id="sfe_' + f.key + '"></div>' + (f.hint ? '<small>' + esc(f.hint) + '</small>' : '') + '</div>').join('') +
      '</div>').join('') +
    '<div class="ob-secure">' + '<div class="ob-secure-hd">' + OB_ICON.lock + '<b>Your answers are kept private</b></div>' +
      '<ul><li>Your National Insurance number and bank details are encrypted when stored, and only the admin team and our accountant see them.</li></ul></div>' +
    '<div class="ob-sign" id="obSignBox">' +
      obField('obSignName', 'Your full name', '<input id="obSignName" class="form-control" type="text" maxlength="120" autocomplete="name" value="' + esc((window.currentUser || {}).name || '') + '">') +
      obSignatureField() +
      '<label class="ob-agree" id="f-obAgree"><input id="obAgree" type="checkbox"> <span>I confirm that the information I have given on this form is correct.</span></label><div class="ob-err" id="e-obAgree"></div>' +
      '<div class="ob-actions">' + (prev ? '<button class="btn btn-ghost" onclick="obGo(\'' + prev + '\')">Back</button>' : '') +
      '<button class="btn btn-primary ob-primary" id="obSignBtn" onclick="obSubmitStarter(this)">Sign and submit</button></div>' +
    '</div>';
  obEl('obBody').querySelectorAll('input, textarea').forEach(el => el.addEventListener(el.type === 'radio' || el.type === 'checkbox' ? 'change' : 'input', () => {
    const key = (el.name || el.id || '').replace(/^sf_/, '');
    const e = obEl('sfe_' + key); if (e) { e.textContent = ''; obEl('sfw_' + key)?.classList.remove('has-error'); }
    sfRefresh();
  }));
  sfRefresh();
  obInitSig();
  obClearOnInput(['obSignName']);
  obEl('obAgree').addEventListener('change', () => { obEl('e-obAgree').textContent = ''; });
}

async function obSubmitStarter(btn) {
  const answers = sfAnswers();
  let bad = false, first = null;
  const flag = (key, msg) => { const e = obEl('sfe_' + key); if (e) e.textContent = msg; obEl('sfw_' + key)?.classList.add('has-error'); first = first || obEl('sfw_' + key); bad = true; };
  OB.data.documents.starter.form.forEach(sec => sec.fields.forEach(f => {
    if (!sfShown(f, answers)) return;
    const v = answers[f.key];
    if (f.requiredUnless && Object.entries(f.requiredUnless).every(([k, x]) => answers[k] === x)) return;
    if (f.required && (Array.isArray(v) ? !v.length : !v)) flag(f.key, f.type === 'checkboxes' ? 'Tick at least one' : f.options ? 'Choose an answer' : 'Fill this in');
    else if (v && f.pattern && !new RegExp(f.pattern, 'i').test(v)) flag(f.key, f.patternMessage);
  }));
  const signed_name = obEl('obSignName').value.trim();
  if (signed_name.length < 3) { obErr('obSignName', 'Type your full name'); bad = true; }
  if (!obHasSignature()) { obErr('obSig', obSignatureMissing()); bad = true; }
  const agree = obEl('obAgree').checked;
  if (!agree) { obEl('e-obAgree').textContent = 'Tick the box to confirm'; bad = true; }
  if (bad) { if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  btn.disabled = true; btn.classList.add('is-busy');
  try {
    const res = await fetch('/api/employee/onboarding/starter', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers, signed_name, agree, signature: obSignaturePng() }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.fields) Object.entries(data.fields).forEach(([k, m]) => flag(k, m));
      if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      throw new Error(data.error || 'Could not save the form');
    }
    await obAfterStep();
  } catch (e) {
    showToast(e.message, 'error');
    btn.disabled = false; btn.classList.remove('is-busy');
  }
}

// ── Sign and submit (agreement or contract) ──
async function obSubmitDoc(key, btn) {
  const signed_name = obEl('obSignName').value.trim();
  let bad = false;
  if (!OB.reads[key]) { showToast('Scroll to the end of the document first', 'info'); return; }
  if (signed_name.length < 3) { obErr('obSignName', 'Type your full name'); bad = true; }
  if (!obHasSignature()) { obErr('obSig', obSignatureMissing()); bad = true; }
  const agree = obEl('obAgree').checked;
  if (!agree) { obEl('e-obAgree').textContent = 'Tick the box to confirm'; bad = true; } else obEl('e-obAgree').textContent = '';

  const payload = { signed_name, agree, signature: null };
  if (bad) return;

  btn.disabled = true; btn.classList.add('is-busy');
  try {
    // The signature as a PNG (the drawing, or their typed name)
    payload.signature = obSignaturePng();
    const res = await fetch({ nda: '/api/employee/onboarding/sign', contract: '/api/employee/onboarding/contract' }[key], {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not save your signature');
    OB.flash = { key, emailed: !!data.emailed, emailed_to: data.emailed_to || '' };
    await obAfterStep();
  } catch (e) {
    // The connection can drop after the signature was saved: check before asking them to sign again
    await obRefresh().catch(() => {});
    if (obIsDone(key)) { OB.flash = { key, emailed: false, emailed_to: '' }; obGo(obFirstOpen() || 'done'); return; }
    showToast(e.message, 'error');
    btn.disabled = false; btn.classList.remove('is-busy');
  }
}

// ── All done ──
function obDone() {
  const d = OB.data;
  const items = obKeys().map(k => obIsDone(k)
    ? '<li><span class="ob-tick-sm">' + OB_ICON.check + '</span>' + OB_STEP[k].label + '</li>'
    : '<li class="is-later"><span class="ob-tick-sm">…</span>' + OB_STEP[k].label + ' (add it later from My Profile)</li>').join('');
  const links = [d.signed.contract ? '<a class="btn btn-ghost btn-sm" href="/api/employee/onboarding/signed/contract?download=1">Download your signed contract</a>' : '',
                 d.signed.nda ? '<a class="btn btn-ghost btn-sm" href="/api/employee/onboarding/signed/nda?download=1">Download your signed agreement</a>' : '',
                 d.signed.starter ? '<a class="btn btn-ghost btn-sm" href="/api/employee/onboarding/signed/starter?download=1">Download your starter form</a>' : ''].join('');
  obEl('obBody').innerHTML =
    '<div class="ob-done"><div class="ob-tick"><svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24" fill="none" stroke="currentColor" stroke-width="3"/><path d="M15 27l8 8 14-16" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg></div>' +
    '<h2>You are all set, ' + esc(obFirstName()) + '</h2><p>Everything has been saved to your employee file.' +
      ((d.documents.contract || {}).emailed_to ? ' Your signed contract was emailed to ' + esc(d.documents.contract.emailed_to) + '.' : '') +
      (links ? ' Your signed copies are below, and always under My documents on your profile.' : '') + '</p>' +
    '<ul class="ob-summary">' + items + '</ul>' + (links ? '<div class="ob-links">' + links + '</div>' : '') +
    '<button class="btn btn-primary ob-primary" onclick="obFinish()">Go to my portal</button></div>';
}

function obFinish() {
  obClose();
  document.getElementById('obBanner')?.remove();
  showToast('Welcome aboard!', 'success');
  const done = OB.resolve; OB.resolve = null;
  if (done) done();
  else if (typeof loadEmployeeProfile === 'function' && document.getElementById('page-profile')?.classList.contains('active')) loadEmployeeProfile();
}

// ── "Complete your profile" banner for people who already had a login ──
function obShowBanner() {
  if (document.getElementById('obBanner') || sessionStorage.getItem('obBannerHidden')) return;
  const main = document.querySelector('.page')?.parentElement;
  if (!main) return;
  const b = document.createElement('div');
  b.id = 'obBanner';
  b.className = 'ob-banner';
  b.innerHTML = '<span class="ob-banner-icon">' + OB_ICON.user + '</span>' +
    '<div class="ob-banner-text"><b>Please complete your profile</b><span>Add your details, sign your documents and upload your ID. It only takes a few minutes.</span></div>' +
    '<button class="btn btn-primary btn-sm" onclick="startOnboarding()">Complete now</button>' +
    '<button class="ob-banner-x" aria-label="Hide for now" onclick="try{sessionStorage.setItem(\'obBannerHidden\',\'1\')}catch(e){};document.getElementById(\'obBanner\').remove()">×</button>';
  main.insertBefore(b, main.firstChild);
}

// A card on My Profile: progress, a way back into the checklist, and the person's signed copies
function onboardingCard(ob) {
  const keys = ['details', ...(ob.documents && ob.documents.contract ? ['contract'] : []), 'nda', ...(ob.needs_starter ? ['starter'] : []), 'id'];
  const done = keys.filter(k => ob.steps[k]).length;
  const labels = { details: 'Your details', id: 'ID (passport or driving licence)', starter: 'New starter form', nda: 'Team member agreement', contract: 'Contract' };
  const pct = Math.round(done / keys.length * 100), left = keys.filter(k => !ob.steps[k]);
  return `<section class="stf-card stf-check">
    <div class="stf-card-top"><h2>Profile checklist</h2><span class="stf-card-tag">${left.length ? done + ' of ' + keys.length + ' done' : 'All done'}</span></div>
    <div class="stf-meter" role="img" aria-label="${done} of ${keys.length} steps done"><i style="width:${pct}%"></i></div>
    <ul class="stf-steps">${keys.map(k => `<li class="${ob.steps[k] ? 'is-done' : ''}"><span aria-hidden="true">${ob.steps[k] ? SP_ICON.check : ''}</span>${labels[k]}<small>${ob.steps[k] ? 'Done' : 'To do'}</small></li>`).join('')}</ul>
    ${left.length ? `<div class="stf-card-actions"><button type="button" class="btn btn-primary" onclick="startOnboarding()">${left.join() === 'id' ? 'Upload my ID' : 'Complete my profile'}</button></div>` : ''}
  </section>`;
}

// What they have signed, to open or keep. Nothing is emailed, so this is where their copies are.
function myDocumentsCard(ob) {
  const s = ob.signed || {}, c = (ob.documents || {}).contract || {};
  const docs = [
    s.contract && { kind: 'contract', name: 'Employment contract', sub: c.signed_at ? 'Signed ' + fmtDateShort(String(c.signed_at).slice(0, 10)) : 'Signed' },
    s.nda && { kind: 'nda', name: 'Team member agreement', sub: (ob.nda || {}).signed_at ? 'Signed ' + fmtDateShort(String(ob.nda.signed_at).slice(0, 10)) : 'Signed' },
    s.starter && { kind: 'starter', name: 'New starter form', sub: 'Filled in and sent to the office' },
  ].filter(Boolean);
  if (!docs.length) return '';
  return `<section class="stf-card stf-docs">
    <div class="stf-card-top"><h2>My documents</h2><span class="stf-card-tag">${docs.length} to keep</span></div>
    <ul class="stf-slip-list">${docs.map(d => `<li class="stf-slip-row">
      <span class="stf-slip-ico">${SP_ICON.payslips}</span>
      <div><b>${d.name}</b><small>${esc(d.sub)}</small></div>
      <a class="btn btn-ghost btn-sm" href="/api/employee/onboarding/signed/${d.kind}" target="_blank" rel="noopener" aria-label="Open your ${d.name.toLowerCase()}">View</a>
      <a class="stf-icon-btn" href="/api/employee/onboarding/signed/${d.kind}?download=1" aria-label="Download your ${d.name.toLowerCase()}" title="Download">${SP_ICON.download}</a>
    </li>`).join('')}</ul>
  </section>`;
}

// ─── EMPLOYEE DIRECTORY (staff portal) ────────────────────────────────────────
// ─── STAFF PORTAL: Team ──────────────────────────────────────────────────────
// Everyone who works here, by department, with a search box and a button to email each one
let _spTeam = [];
async function loadEmployeeDirectory() {
  const el = document.getElementById('directoryContent');
  if (!el) return;
  el.innerHTML = '<div class="skeleton" style="height:300px;border-radius:6px"></div>';
  try {
    const res = await fetch('/api/employees/all');
    const all = res.ok ? await res.json() : [];
    _spTeam = all.filter(e => e.active);
    el.innerHTML = `<div class="stf-team">
      <label class="stf-search">${SP_ICON.search}<input id="spTeamSearch" type="search" placeholder="Search ${_spTeam.length} ${_spTeam.length === 1 ? 'person' : 'people'}" autocomplete="off" autocapitalize="off" enterkeyhint="search" oninput="spPaintTeam()" aria-label="Search the team by name, job or department"></label>
      <div id="spTeamList"></div>
    </div>`;
    spPaintTeam();
  } catch (e) {
    el.innerHTML = '<div class="alert alert-error">The team list did not load: ' + esc(e.message) + '</div>';
  }
}
function spPaintTeam() {
  const box = document.getElementById('spTeamList');
  if (!box) return;
  const q = (document.getElementById('spTeamSearch')?.value || '').trim().toLowerCase();
  const me = Number((window.currentUser || {}).employee_id);
  const list = _spTeam.filter(e => !q || [e.name, e.job_title, e.department].some(v => String(v || '').toLowerCase().includes(q)));
  if (!list.length) {
    box.innerHTML = `<div class="stf-card stf-empty"><b>${q ? 'Nobody matches “' + esc(q) + '”' : 'Nobody is listed yet'}</b><span>${q ? 'Try a first name, a job title or a department.' : 'People appear here once the office adds them.'}</span></div>`;
    return;
  }
  const groups = {};
  list.forEach(e => { const d = (e.department || '').trim() || 'Other'; (groups[d] = groups[d] || []).push(e); });
  const names = Object.keys(groups).sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b));
  box.innerHTML = names.map(d => `<section class="stf-card stf-team-dept">
    <div class="stf-card-top"><h2>${esc(d)}</h2><span class="stf-card-tag">${groups[d].length} ${groups[d].length === 1 ? 'person' : 'people'}</span></div>
    <ul class="stf-people">${groups[d].map(e => `<li>
      <span class="stf-avatar">${esc(empInitials(e.name))}</span>
      <div><b>${esc(e.name)}${Number(e.id) === me ? ' <i>You</i>' : ''}</b><small>${esc(e.job_title || '')}</small></div>
      ${e.email && Number(e.id) !== me ? `<a class="stf-person-mail" href="mailto:${esc(e.email)}">${esc(e.email)}</a><a class="stf-icon-btn" href="mailto:${esc(e.email)}" aria-label="Email ${esc(e.name)}" title="Email ${esc(e.name)}">${SP_ICON.mail}</a>` : ''}
    </li>`).join('')}</ul>
  </section>`).join('');
}

// ─── DEAL TRACKER ─────────────────────────────────────────────────────────────
let _dealData      = [];
let _dealFromMonth = '';
let _dealToMonth   = '';
let _dealSearch    = '';
let _dealYear      = '';

async function loadDealTracker() {
  const page = document.getElementById('page-deals');
  if (!page) return;
  page.innerHTML = '<div class="skeleton" style="height:500px;border-radius:6px;margin:24px"></div>';
  try {
    const res = await fetch('/api/deal-tracker');
    _dealData = res.ok ? await res.json() : [];
    renderDealTracker();
  } catch(e) {
    page.innerHTML = '<div style="padding:24px"><div class="alert alert-error">Failed to load deals: ' + e.message + '</div></div>';
  }
}

function renderDealTracker() {
  const page = document.getElementById('page-deals');
  if (!page) return;

  const ROW_COLORS = {
    green:  { bg: 'rgba(34,197,94,0.12)',  dot: '#22c55e' },
    orange: { bg: 'rgba(251,146,60,0.14)', dot: '#fb923c' },
    red:    { bg: 'rgba(239,68,68,0.14)',  dot: '#ef4444' },
    yellow: { bg: 'rgba(250,204,21,0.18)', dot: '#facc15' },
    none:   { bg: 'transparent',           dot: 'var(--border)' },
  };

  const fmtAmt = v => (v == null || v === '') ? '' : '£' + parseFloat(v).toLocaleString('en-GB', {minimumFractionDigits:2, maximumFractionDigits:2});
  const fmtDate = d => { if (!d) return ''; const dt = new Date(String(d).slice(0,10)+'T12:00:00'); return isNaN(dt)?'':dt.toLocaleDateString('en-GB',{day:'2-digit',month:'2-digit',year:'2-digit'}); };

  const allActive = _dealData.filter(r => r.status !== 'cancelled');
  const cancelled = _dealData.filter(r => r.status === 'cancelled');

  // Apply filters
  const active = allActive.filter(r => {
    // Text search
    if (_dealSearch) {
      const q = _dealSearch.toLowerCase();
      const hay = ((r.company||'') + ' ' + (r.invoice_number||'') + ' ' + (r.bank||'') + ' ' + (r.notes||'')).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    // Date range filter
    if (_dealFromMonth || _dealToMonth) {
      const m = r.date_invoice_issued ? String(r.date_invoice_issued).slice(0,7) : null;
      if (!m) return false;
      if (_dealFromMonth && m < _dealFromMonth) return false;
      if (_dealToMonth   && m > _dealToMonth)   return false;
    }
    return true;
  });

  // Collect years present in data for the year dropdown
  const yearsInData = [...new Set(allActive.map(r => r.date_invoice_issued ? String(r.date_invoice_issued).slice(0,4) : null).filter(Boolean))].sort();

  // Totals (active filtered only)
  const totalPaid  = active.reduce((s,r) => s + (parseFloat(r.paid_inc_vat)||0), 0);
  const totalDeal  = active.reduce((s,r) => s + (parseFloat(r.deal_amount)||0), 0);
  const totalVat   = active.reduce((s,r) => s + (parseFloat(r.tax_vat)||0), 0);
  const remaining  = totalDeal - totalPaid;

  // Latest invoice number (scan all deals, not just filtered)
  let _lastInvNum = '', _nextInvNum = '';
  (function() {
    let maxN = -1, maxRaw = '';
    _dealData.forEach(r => {
      if (!r.invoice_number) return;
      const m = String(r.invoice_number).match(/(\d+)\s*$/);
      if (m) { const n = parseInt(m[1]); if (n > maxN) { maxN = n; maxRaw = r.invoice_number; } }
    });
    if (maxN >= 0) {
      _lastInvNum = maxRaw;
      _nextInvNum = maxRaw.replace(/\d+$/, String(maxN + 1));
    }
  })();

  const colW = ['80px','200px','110px','110px','90px','90px','90px','90px','160px','200px','90px','80px','55px'];
  const colH = ['Month','Company','Paid inc VAT','Deal','Tax/VAT','Invoice Date','Date Paid','Bank','Invoice Number','Notes','Sent','Signed','Init'];
  const headerCols =
    '<div style="width:36px;min-width:36px;border-right:1px solid var(--border);flex-shrink:0"></div>' +
    colH.map((h,i) => '<div style="width:' + colW[i] + ';min-width:' + colW[i] + ';padding:8px 10px;font:700 10px/1 var(--font-mono);color:var(--muted);border-right:1px solid var(--border);flex-shrink:0">' + h + '</div>').join('');

  const buildRows = list => list.map(r => {
    const effectiveColor = r.is_flagged ? 'yellow' : (r.row_color || 'none');
    const c = ROW_COLORS[effectiveColor] || ROW_COLORS.none;
    const flagged = r.is_flagged;
    const flagBtn =
      '<div style="width:36px;min-width:36px;border-right:1px solid var(--border);flex-shrink:0;display:flex;align-items:center;justify-content:center">' +
        '<button onclick="toggleDealFlag(' + r.id + ',event)" title="' + (flagged?'Remove flag':'Flag row') + '" style="background:none;border:none;cursor:pointer;padding:4px;font-size:15px;line-height:1;color:' + (flagged?'#facc15':'var(--dim)') + ';transition:color .15s">⚑</button>' +
      '</div>';

    const mkCell = (w, content, onclick, cursor) =>
      '<div onclick="' + onclick + '" style="width:' + w + ';min-width:' + w + ';padding:10px;border-right:1px solid var(--border);flex-shrink:0;display:flex;align-items:center;cursor:' + (cursor||'text') + '">' + content + '</div>';
    const ie = field => 'startDealInlineEdit(' + r.id + ',\'' + field + '\',event)';

    return '<div style="display:flex;align-items:stretch;border-bottom:1px solid var(--border);background:' + c.bg + ';border-left:3px solid ' + c.dot + ';transition:filter .15s" onmouseenter="this.style.filter=\'brightness(1.08)\'" onmouseleave="this.style.filter=\'\'">' +
      flagBtn +
      mkCell(colW[0],  '<span style="font:600 11px/1.3 var(--font-mono);color:var(--muted)">' + esc(r.month_label||'') + '</span>', ie('month_label')) +
      mkCell(colW[1],  '<span style="font:600 13px/1.3 var(--font-sans);color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block">' + esc(r.company) + '</span>', 'accOpenDealModal(' + r.id + ')', 'pointer') +
      mkCell(colW[2],  '<span style="font:700 12px/1 var(--font-mono);color:var(--text)">' + esc(fmtAmt(r.paid_inc_vat)) + '</span>', ie('paid_inc_vat')) +
      mkCell(colW[3],  '<span style="font:600 12px/1 var(--font-mono);color:var(--muted)">' + esc(fmtAmt(r.deal_amount)) + '</span>', ie('deal_amount')) +
      mkCell(colW[4],  '<span style="font:500 11px/1 var(--font-mono);color:var(--muted)">' + esc(fmtAmt(r.tax_vat)) + '</span>', ie('tax_vat')) +
      mkCell(colW[5],  '<span style="font:500 11px/1 var(--font-mono);color:var(--muted)">' + esc(fmtDate(r.date_invoice_issued)) + '</span>', ie('date_invoice_issued')) +
      mkCell(colW[6],  '<span style="font:600 11px/1 var(--font-mono);color:' + (r.date_paid?'var(--positive)':'var(--muted)') + '">' + esc(fmtDate(r.date_paid)) + '</span>', ie('date_paid')) +
      mkCell(colW[7],  '<span style="font:500 11px/1 var(--font-mono);color:var(--muted)">' + esc(r.bank||'') + '</span>', ie('bank')) +
      mkCell(colW[8],  r.invoice_number
        ? '<span style="font:500 10px/1.3 var(--font-mono);color:var(--primary);text-decoration:underline;text-underline-offset:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block">' + esc(r.invoice_number) + ' 📎</span>'
        : '<span style="font:500 10px/1.3 var(--font-mono);color:var(--dim)">+ upload</span>',
        'openInvoiceModal(' + r.id + ',event)', 'pointer') +
      mkCell(colW[9],  '<span style="font:500 11px/1.4 var(--font-sans);color:var(--text);overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">' + esc(r.notes||'') + '</span>', ie('notes')) +
      mkCell(colW[10], '<span style="font:600 10px/1 var(--font-mono);color:' + (r.invoice_sent&&r.invoice_sent!=='no'?'var(--positive)':'var(--muted)') + '">' + esc(r.invoice_sent==='no'?'—':r.invoice_sent) + '</span>', ie('invoice_sent'), 'pointer') +
      mkCell(colW[11], '<span style="font:600 10px/1 var(--font-mono);color:' + (r.signature_received==='yes'?'var(--positive)':'var(--muted)') + '">' + esc(r.signature_received==='yes'?'yes':'—') + '</span>', ie('signature_received'), 'pointer') +
      mkCell(colW[12], '<span style="font:700 11px/1 var(--font-mono);color:var(--text)">' + esc(r.initials||'') + '</span>', ie('initials')) +
    '</div>';
  }).join('');

  const rowsHtml       = buildRows(active);
  const cancelledHtml  = buildRows(cancelled);

  const fmtTotal = v => '£' + v.toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});

  page.innerHTML =
    '<div style="padding:20px 24px 0;display:flex;align-items:center;gap:12px;flex-wrap:wrap">' +
      '<h2 style="font:700 20px/1 var(--font-sans);color:var(--text);flex:1">Deal Tracker</h2>' +
      '<button class="btn btn-ghost btn-sm" onclick="dealAutoColour()" title="Set green where paid, no colour where unpaid">Auto-colour rows</button>' +
      '<button class="btn btn-ghost btn-sm" onclick="accOpenDealImport()" style="gap:6px"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg> Import Excel / CSV</button>' +
      '<button class="btn btn-primary btn-sm" onclick="accOpenDealModal(null)">+ Add deal</button>' +
    '</div>' +

    // Summary cards
    '<div style="padding:16px 24px;display:flex;gap:12px;flex-wrap:wrap">' +
      '<div style="flex:1;min-width:140px;background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:14px 16px">' +
        '<div style="font:600 9px/1 var(--font-mono);color:var(--muted);margin-bottom:6px">Total paid</div>' +
        '<div style="font:700 18px/1 var(--font-sans);color:var(--positive)">' + fmtTotal(totalPaid) + '</div>' +
      '</div>' +
      '<div style="flex:1;min-width:140px;background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:14px 16px">' +
        '<div style="font:600 9px/1 var(--font-mono);color:var(--muted);margin-bottom:6px">Total deal value</div>' +
        '<div style="font:700 18px/1 var(--font-sans);color:var(--text)">' + fmtTotal(totalDeal) + '</div>' +
      '</div>' +
      '<div style="flex:1;min-width:140px;background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:14px 16px">' +
        '<div style="font:600 9px/1 var(--font-mono);color:var(--muted);margin-bottom:6px">Tax / VAT</div>' +
        '<div style="font:700 18px/1 var(--font-sans);color:var(--text)">' + fmtTotal(totalVat) + '</div>' +
      '</div>' +
      '<div style="flex:1;min-width:140px;background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:14px 16px">' +
        '<div style="font:600 9px/1 var(--font-mono);color:var(--muted);margin-bottom:6px">Remaining</div>' +
        '<div style="font:700 18px/1 var(--font-sans);color:' + (remaining > 0 ? 'var(--negative)' : 'var(--positive)') + '">' + fmtTotal(remaining) + '</div>' +
      '</div>' +
      (_lastInvNum ? (
        '<div style="flex:1;min-width:180px;background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:14px 16px">' +
          '<div style="font:600 9px/1 var(--font-mono);color:var(--muted);margin-bottom:6px">Last invoice</div>' +
          '<div style="font:600 11px/1.3 var(--font-mono);color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="' + esc(_lastInvNum) + '">' + esc(_lastInvNum) + '</div>' +
          '<div style="font:500 10px/1 var(--font-mono);color:var(--primary);margin-top:8px">Next → ' + esc(_nextInvNum) + '</div>' +
        '</div>'
      ) : '') +
    '</div>' +

    // Filter bar
    (function(){
      const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      const monthOpts = (selected, placeholder) =>
        '<option value="">' + placeholder + '</option>' +
        MONTHS.map((m,i) => { const v = String(i+1).padStart(2,'0'); return '<option value="' + v + '"' + (selected===v?' selected':'') + '>' + m + '</option>'; }).join('');
      const yearOpts = yearsInData.map(y => '<option value="' + y + '"' + (_dealYear===y?' selected':'') + '>' + y + '</option>').join('');

      const fromMo = _dealFromMonth ? _dealFromMonth.slice(5,7) : '';
      const toMo   = _dealToMonth   ? _dealToMonth.slice(5,7)   : '';
      const isFiltered = _dealFromMonth || _dealToMonth || _dealSearch;

      return '<div style="padding:0 24px 14px">' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 14px;background:var(--surface);border:1px solid var(--border);border-radius:4px">' +
          // Text search
          '<input id="dealSearchInput" class="form-control" style="width:180px;font-size:12px;padding:6px 10px" placeholder="Search company, invoice…" value="' + esc(_dealSearch) + '" oninput="_dealSearch=this.value;renderDealTracker()">' +
          '<div style="width:1px;height:24px;background:var(--border);margin:0 4px"></div>' +
          // Year
          '<select class="form-control" style="width:90px;font-size:12px;padding:6px 8px" onchange="dealSetYear(this.value)"><option value="">All years</option>' + yearOpts + '</select>' +
          // Quick quarters (fiscal: Q1=Nov-Jan, Q2=Feb-Apr, Q3=May-Jul, Q4=Aug-Oct)
          (function(){
            const aq = _activeQuarter();
            const qLabels = ['Q1 Nov–Jan','Q2 Feb–Apr','Q3 May–Jul','Q4 Aug–Oct'];
            return '<div style="display:flex;gap:4px">' +
              qLabels.map((lbl,i) => {
                const isActive = aq === i+1;
                return '<button onclick="dealSetQuarter(' + (i+1) + ')" title="' + lbl + '" style="padding:5px 10px;font:700 11px/1 var(--font-mono);border-radius:3px;border:1px solid var(--border);background:' + (isActive?'var(--primary)':'var(--surface)') + ';color:' + (isActive?'#fff':'var(--text)') + ';cursor:pointer;white-space:nowrap">' + lbl + '</button>';
              }).join('') +
            '</div>';
          })()+
          '<div style="width:1px;height:24px;background:var(--border);margin:0 4px"></div>' +
          // Custom from/to month
          '<span style="font:600 10px/1 var(--font-mono);color:var(--muted)">FROM</span>' +
          '<select class="form-control" style="width:80px;font-size:12px;padding:6px 8px" onchange="dealSetFromMonth(this.value)">' + monthOpts(fromMo,'Month') + '</select>' +
          '<span style="font:600 10px/1 var(--font-mono);color:var(--muted)">TO</span>' +
          '<select class="form-control" style="width:80px;font-size:12px;padding:6px 8px" onchange="dealSetToMonth(this.value)">' + monthOpts(toMo,'Month') + '</select>' +
          (isFiltered
            ? '<button class="btn btn-ghost btn-sm" onclick="dealClearFilters()" style="color:var(--negative)">✕ Clear</button>' +
              '<span style="font:600 11px/1 var(--font-mono);color:var(--primary)">' + active.length + ' / ' + allActive.length + ' deals</span>'
            : '') +
        '</div>' +
      '</div>';
    })()+

    // Table
    '<div style="padding:0 24px 32px">' +
      '<div style="border:1px solid var(--border);border-radius:4px;overflow:hidden">' +
        '<div style="overflow-x:auto">' +
          '<div style="min-width:1400px">' +
            // Header
            '<div style="display:flex;background:var(--surface-2,var(--surface));border-bottom:2px solid var(--border)">' + headerCols + '</div>' +
            // Rows
            (rowsHtml || '<div style="padding:40px;text-align:center;color:var(--muted);font:500 13px/1 var(--font-mono)">No deals yet. Click "+ Add Deal" to get started.</div>') +
            // Totals
            (rowsHtml ? '<div style="display:flex;align-items:stretch;border-top:2px solid var(--border);background:rgba(250,204,21,0.06)">' +
              // flag spacer
              '<div style="width:36px;min-width:36px;border-right:1px solid var(--border);flex-shrink:0"></div>' +
              // TOTAL label in Month col
              '<div style="width:80px;min-width:80px;padding:10px 10px;border-right:1px solid var(--border);flex-shrink:0;display:flex;align-items:center"><span style="font:800 11px/1 var(--font-mono);color:var(--warning);letter-spacing:.5px">TOTAL</span></div>' +
              // Company col empty
              '<div style="width:200px;min-width:200px;border-right:1px solid var(--border);flex-shrink:0"></div>' +
              // Paid inc VAT
              '<div style="width:110px;min-width:110px;padding:8px 10px;border-right:1px solid var(--border);flex-shrink:0">' +
                '<div style="font:600 8px/1 var(--font-mono);color:var(--muted);margin-bottom:5px">Paid amount</div>' +
                '<div style="font:800 12px/1 var(--font-mono);color:var(--text)">' + fmtTotal(totalPaid) + '</div>' +
              '</div>' +
              // Deal Amount
              '<div style="width:110px;min-width:110px;padding:8px 10px;border-right:1px solid var(--border);flex-shrink:0">' +
                '<div style="font:600 8px/1 var(--font-mono);color:var(--muted);margin-bottom:5px">Deal amount</div>' +
                '<div style="font:800 12px/1 var(--font-mono);color:var(--text)">' + fmtTotal(totalDeal) + '</div>' +
              '</div>' +
              // VAT
              '<div style="width:90px;min-width:90px;padding:8px 10px;border-right:1px solid var(--border);flex-shrink:0">' +
                '<div style="font:600 8px/1 var(--font-mono);color:var(--muted);margin-bottom:5px">VAT amount</div>' +
                '<div style="font:800 12px/1 var(--font-mono);color:var(--text)">' + fmtTotal(totalVat) + '</div>' +
              '</div>' +
              // Remaining spans the rest
              '<div style="flex:1;padding:8px 16px;display:flex;align-items:center">' +
                '<div>' +
                  '<div style="font:600 8px/1 var(--font-mono);color:var(--muted);margin-bottom:5px">Remaining</div>' +
                  '<div style="font:800 15px/1 var(--font-mono);color:' + (remaining>0?'var(--negative)':'var(--positive)') + '">' + fmtTotal(remaining) + '</div>' +
                '</div>' +
              '</div>' +
            '</div>' : '') +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>' +

    // Cancelled section
    (cancelled.length ?
      '<div style="padding:0 24px 32px">' +
        '<details>' +
          '<summary style="cursor:pointer;list-style:none;display:flex;align-items:center;gap:10px;padding:12px 16px;border:1px solid var(--border);border-radius:4px;background:var(--surface);font:600 13px/1 var(--font-sans);color:var(--muted);user-select:none">' +
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>' +
            '<span style="flex:1">Cancelled deals</span>' +
            '<span style="font:700 11px/1 var(--font-mono);background:rgba(239,68,68,0.12);color:var(--negative);padding:3px 8px;border-radius:6px">' + cancelled.length + '</span>' +
          '</summary>' +
          '<div style="margin-top:8px;border:1px solid var(--border);border-radius:4px;overflow:hidden">' +
            '<div style="overflow-x:auto"><div style="min-width:1400px;opacity:.7">' +
              '<div style="display:flex;background:var(--surface-2,var(--surface));border-bottom:2px solid var(--border)">' + headerCols + '</div>' +
              cancelledHtml +
            '</div></div>' +
          '</div>' +
        '</details>' +
      '</div>'
    : '') ;
}

function dealSetYear(y) {
  _dealYear = y;
  if (y) { _dealFromMonth = (parseInt(y)-1) + '-11'; _dealToMonth = y + '-10'; }
  else    { _dealFromMonth = ''; _dealToMonth = ''; }
  renderDealTracker();
}
// Fiscal quarters: Q1=Nov-Jan, Q2=Feb-Apr, Q3=May-Jul, Q4=Aug-Oct
function dealSetQuarter(q) {
  const y = parseInt(_dealYear || String(new Date().getFullYear()));
  _dealYear = String(y);
  if      (q === 1) { _dealFromMonth = (y-1) + '-11'; _dealToMonth = y + '-01'; }
  else if (q === 2) { _dealFromMonth = y + '-02';      _dealToMonth = y + '-04'; }
  else if (q === 3) { _dealFromMonth = y + '-05';      _dealToMonth = y + '-07'; }
  else              { _dealFromMonth = y + '-08';      _dealToMonth = y + '-10'; }
  renderDealTracker();
}
function _activeQuarter() {
  if (!_dealFromMonth || !_dealToMonth) return 0;
  const y = parseInt(_dealYear || _dealFromMonth.slice(0,4));
  if (_dealFromMonth === (y-1)+'-11' && _dealToMonth === y+'-01') return 1;
  if (_dealFromMonth === y+'-02'     && _dealToMonth === y+'-04') return 2;
  if (_dealFromMonth === y+'-05'     && _dealToMonth === y+'-07') return 3;
  if (_dealFromMonth === y+'-08'     && _dealToMonth === y+'-10') return 4;
  return 0;
}
function dealSetFromMonth(mo) {
  const y = _dealYear || String(new Date().getFullYear());
  _dealYear      = y;
  _dealFromMonth = mo ? y + '-' + mo : '';
  renderDealTracker();
}
function dealSetToMonth(mo) {
  const y = _dealYear || String(new Date().getFullYear());
  _dealYear      = y;
  _dealToMonth   = mo ? y + '-' + mo : '';
  renderDealTracker();
}
function dealClearFilters() {
  _dealFromMonth = ''; _dealToMonth = ''; _dealSearch = ''; _dealYear = '';
  renderDealTracker();
}

function accOpenDealModal(id) {
  const deal = id ? _dealData.find(d => d.id === id) : null;
  const v = k => deal ? (deal[k] != null ? deal[k] : '') : '';
  const fmtDateInput = d => { if (!d) return ''; return String(d).slice(0,10); };

  const colorOpts = [
    { val:'green',  label:'Green — Paid' },
    { val:'orange', label:'Orange — partial / incomplete' },
    { val:'red',    label:'Red — overdue / problem' },
    { val:'none',   label:'No colour' },
  ];
  const colorSel = colorOpts.map(o => '<option value="' + o.val + '"' + (v('row_color')===o.val||(!v('row_color')&&o.val==='green')?' selected':'') + '>' + o.label + '</option>').join('');
  const sentOpts = ['no','yes','yes-pdf'].map(o => '<option value="' + o + '"' + (v('invoice_sent')===o?' selected':'') + '>' + (o==='no'?'No':o==='yes'?'Yes':'Yes (PDF)') + '</option>').join('');
  const sigOpts  = ['no','yes'].map(o => '<option value="' + o + '"' + (v('signature_received')===o?' selected':'') + '>' + (o==='no'?'No':'Yes') + '</option>').join('');
  const statusSel = ['active','cancelled'].map(o => '<option value="' + o + '"' + ((v('status')||'active')===o?' selected':'') + '>' + (o==='active'?'Active':'Cancelled') + '</option>').join('');

  const html =
    '<div class="modal-overlay active" id="accDealModal" onclick="if(event.target===this)accCloseDealModal()">' +
    '<div class="modal" style="max-width:680px;width:95vw">' +
    '<div class="modal-header">' +
      '<h2>' + (deal ? 'Edit deal' : 'Add deal') + '</h2>' +
      '<button class="modal-close" onclick="accCloseDealModal()">✕</button>' +
    '</div>' +
    '<div style="padding:20px;display:grid;grid-template-columns:1fr 1fr;gap:14px">' +
      '<div class="form-group" style="grid-column:1/-1">' +
        '<label class="form-label">Company *</label>' +
        '<input id="dlCompany" class="form-control" value="' + esc(v('company')) + '" placeholder="Company name">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Month label</label>' +
        '<input id="dlMonth" class="form-control" value="' + esc(v('month_label')) + '" placeholder="e.g. 26-Jan">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Row colour</label>' +
        '<select id="dlColor" class="form-control">' + colorSel + '</select>' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Status</label>' +
        '<select id="dlStatus" class="form-control">' + statusSel + '</select>' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Deal amount (£)</label>' +
        '<input id="dlDeal" class="form-control" type="number" step="0.01" value="' + esc(v('deal_amount')) + '" placeholder="0.00">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Paid inc VAT (£)</label>' +
        '<input id="dlPaid" class="form-control" type="number" step="0.01" value="' + esc(v('paid_inc_vat')) + '" placeholder="0.00">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Tax / VAT (£)</label>' +
        '<input id="dlVat" class="form-control" type="number" step="0.01" value="' + esc(v('tax_vat')) + '" placeholder="0.00">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Invoice date</label>' +
        '<input id="dlInvDate" class="form-control" type="date" value="' + esc(fmtDateInput(v('date_invoice_issued'))) + '">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Date paid</label>' +
        '<input id="dlPaidDate" class="form-control" type="date" value="' + esc(fmtDateInput(v('date_paid'))) + '">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Bank / Payment via</label>' +
        '<input id="dlBank" class="form-control" value="' + esc(v('bank')) + '" placeholder="HSBC / Stripe / etc.">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Invoice number</label>' +
        '<input id="dlInvNum" class="form-control" value="' + esc(v('invoice_number')) + '" placeholder="LPGPCONNECTCOMLTD…">' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Invoice &amp; agreement sent</label>' +
        '<select id="dlSent" class="form-control">' + sentOpts + '</select>' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Signature received</label>' +
        '<select id="dlSig" class="form-control">' + sigOpts + '</select>' +
      '</div>' +
      '<div class="form-group">' +
        '<label class="form-label">Initials</label>' +
        '<input id="dlInitials" class="form-control" value="' + esc(v('initials')) + '" placeholder="MR / CS">' +
      '</div>' +
      '<div class="form-group" style="grid-column:1/-1">' +
        '<label class="form-label">Notes</label>' +
        '<textarea id="dlNotes" class="form-control" rows="3" placeholder="Any notes…">' + esc(v('notes')) + '</textarea>' +
      '</div>' +
    '</div>' +
    '<div style="padding:0 20px 20px;display:flex;gap:10px;justify-content:flex-end">' +
      (deal ? '<button class="btn btn-ghost btn-sm" style="color:var(--negative)" onclick="accDeleteDeal(' + id + ')">Delete</button><span style="flex:1"></span>' : '') +
      '<button class="btn btn-ghost btn-sm" onclick="accCloseDealModal()">Cancel</button>' +
      '<button class="btn btn-primary btn-sm" onclick="accSaveDeal(' + (id||'null') + ')">Save</button>' +
    '</div>' +
    '</div></div>';

  let existing = document.getElementById('accDealModal');
  if (existing) existing.remove();
  document.body.insertAdjacentHTML('beforeend', html);
  document.getElementById('dlCompany').focus();
}

function accCloseDealModal() {
  const m = document.getElementById('accDealModal');
  if (m) m.remove();
}

async function accSaveDeal(id) {
  const company = document.getElementById('dlCompany').value.trim();
  if (!company) { showToast('Company name is required', 'error'); return; }
  const payload = {
    company,
    month_label:        document.getElementById('dlMonth').value.trim(),
    row_color:          document.getElementById('dlColor').value,
    status:             document.getElementById('dlStatus').value,
    deal_amount:        document.getElementById('dlDeal').value || null,
    paid_inc_vat:       document.getElementById('dlPaid').value || null,
    tax_vat:            document.getElementById('dlVat').value || null,
    date_invoice_issued:document.getElementById('dlInvDate').value || null,
    date_paid:          document.getElementById('dlPaidDate').value || null,
    bank:               document.getElementById('dlBank').value.trim(),
    invoice_number:     document.getElementById('dlInvNum').value.trim(),
    invoice_sent:       document.getElementById('dlSent').value,
    signature_received: document.getElementById('dlSig').value,
    initials:           document.getElementById('dlInitials').value.trim(),
    notes:              document.getElementById('dlNotes').value.trim(),
  };
  try {
    const url  = id ? '/api/deal-tracker/' + id : '/api/deal-tracker';
    const meth = id ? 'PUT' : 'POST';
    const res  = await fetch(url, { method: meth, headers: { 'Content-Type':'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Save failed');
    if (id) {
      const idx = _dealData.findIndex(d => d.id === id);
      if (idx !== -1) _dealData[idx] = data; else _dealData.push(data);
    } else {
      _dealData.push(data);
    }
    accCloseDealModal();
    renderDealTracker();
    showToast(id ? 'Deal updated' : 'Deal added', 'success');
  } catch(e) { showToast('Error: ' + e.message, 'error'); }
}

async function accDeleteDeal(id) {
  if (!confirm('Delete this deal?')) return;
  try {
    const res = await fetch('/api/deal-tracker/' + id, { method: 'DELETE' });
    if (!res.ok) throw new Error('Delete failed');
    _dealData = _dealData.filter(d => d.id !== id);
    accCloseDealModal();
    renderDealTracker();
    showToast('Deal deleted', 'success');
  } catch(e) { showToast('Error: ' + e.message, 'error'); }
}

async function dealAutoColour() {
  try {
    const res  = await fetch('/api/deal-tracker/auto-colour', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed');
    await loadDealTracker();
    showToast('Colours updated: ' + data.updated + ' rows changed', 'success');
  } catch(e) { showToast('Error: ' + e.message, 'error'); }
}

async function toggleDealFlag(id, event) {
  event.stopPropagation();
  const deal = _dealData.find(d => d.id === id);
  if (!deal) return;
  const payload = Object.assign({}, deal, { is_flagged: !deal.is_flagged });
  try {
    const res  = await fetch('/api/deal-tracker/' + id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    let updated;
    try { updated = JSON.parse(text); } catch(e) { throw new Error('Server returned: ' + text.slice(0,120)); }
    if (!res.ok) throw new Error(updated.error || 'Save failed');
    const idx = _dealData.findIndex(d => d.id === id);
    if (idx !== -1) _dealData[idx] = updated;
    renderDealTracker();
  } catch(e) { showToast('Error: ' + e.message, 'error'); }
}

function startDealInlineEdit(id, field, event) {
  event.stopPropagation();
  const deal = _dealData.find(d => d.id === id);
  if (!deal) return;
  const cell = event.currentTarget;
  const origHtml = cell.innerHTML;

  const iBase = 'width:100%;background:transparent;border:none;border-bottom:2px solid var(--primary);outline:none;color:var(--text);padding:2px 0;font:inherit';
  const numFields  = ['paid_inc_vat','deal_amount','tax_vat'];
  const dateFields = ['date_invoice_issued','date_paid'];

  let inp;
  if (numFields.includes(field)) {
    inp = document.createElement('input');
    inp.type = 'number'; inp.step = '0.01';
    inp.value = deal[field] != null ? parseFloat(deal[field]) : '';
    inp.style.cssText = iBase + ';font:700 12px/1 var(--font-mono)';
  } else if (dateFields.includes(field)) {
    inp = document.createElement('input');
    inp.type = 'date';
    inp.value = deal[field] ? String(deal[field]).slice(0,10) : '';
    inp.style.cssText = iBase + ';font:500 11px/1 var(--font-mono)';
  } else if (field === 'invoice_sent') {
    inp = document.createElement('select');
    inp.style.cssText = iBase + ';font:600 10px/1 var(--font-mono)';
    [['no','No'],['yes','Yes'],['yes-pdf','Yes (PDF)']].forEach(([v,l]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = l;
      if (deal[field] === v) o.selected = true;
      inp.appendChild(o);
    });
  } else if (field === 'signature_received') {
    inp = document.createElement('select');
    inp.style.cssText = iBase + ';font:600 10px/1 var(--font-mono)';
    [['no','No'],['yes','Yes']].forEach(([v,l]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = l;
      if (deal[field] === v) o.selected = true;
      inp.appendChild(o);
    });
  } else {
    inp = document.createElement('input');
    inp.type = 'text';
    inp.value = deal[field] || '';
    inp.style.cssText = iBase + ';font:500 12px/1 var(--font-mono)';
  }
  inp.style.width = '100%';

  cell.innerHTML = '';
  cell.appendChild(inp);
  inp.focus();
  if (inp.select && inp.type !== 'date') inp.select();

  let done = false;
  const save = async () => {
    if (done) return; done = true;
    let val = inp.value;
    if (numFields.includes(field))  val = val === '' ? null : parseFloat(val);
    if (dateFields.includes(field)) val = val === '' ? null : val;
    const payload = Object.assign({}, deal, { [field]: val });
    try {
      const res  = await fetch('/api/deal-tracker/' + id, { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
      const text = await res.text();
      let updated; try { updated = JSON.parse(text); } catch(e) { throw new Error(text.slice(0,120)); }
      if (!res.ok) throw new Error(updated.error || 'Save failed');
      const idx = _dealData.findIndex(d => d.id === id);
      if (idx !== -1) _dealData[idx] = updated;
      renderDealTracker();
    } catch(e) { showToast('Error: ' + e.message, 'error'); cell.innerHTML = origHtml; }
  };
  const cancel = () => { done = true; cell.innerHTML = origHtml; };

  if (inp.tagName === 'SELECT') {
    inp.addEventListener('change', () => { inp.blur(); });
    inp.addEventListener('blur', save);
  } else {
    inp.addEventListener('blur', save);
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter')  { e.preventDefault(); inp.blur(); }
      if (e.key === 'Escape') { cancel(); }
    });
  }
}

// ─── INVOICE DOCUMENTS ────────────────────────────────────────────────────────
async function openInvoiceModal(dealId, event) {
  if (event) event.stopPropagation();
  const deal = _dealData.find(d => d.id === dealId);
  let existing = document.getElementById('invoiceDocModal');
  if (existing) existing.remove();

  const html =
    '<div class="modal-overlay active" id="invoiceDocModal" onclick="if(event.target===this)closeInvoiceModal()">' +
    '<div class="modal" style="max-width:520px;width:95vw">' +
    '<div class="modal-header">' +
      '<div>' +
        '<h2 style="margin:0">Invoice documents</h2>' +
        (deal && deal.invoice_number ? '<div style="font:500 11px/1 var(--font-mono);color:var(--muted);margin-top:4px">' + esc(deal.invoice_number) + '</div>' : '') +
      '</div>' +
      '<button class="modal-close" onclick="closeInvoiceModal()">✕</button>' +
    '</div>' +
    '<div style="padding:20px">' +
      '<div id="invoiceDocList"><div style="text-align:center;padding:20px;color:var(--muted);font:500 12px/1 var(--font-mono)">Loading…</div></div>' +
      '<div style="margin-top:18px;padding-top:18px;border-top:1px solid var(--border)">' +
        '<div style="font:600 11px/1 var(--font-mono);color:var(--muted);margin-bottom:10px">Upload</div>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap">' +
          '<label style="flex:1;min-width:140px;display:flex;align-items:center;justify-content:center;gap:8px;padding:12px;border:2px dashed var(--border);border-radius:3px;cursor:pointer;font:600 12px/1 var(--font-sans);color:var(--text);transition:border-color .2s" onmouseenter="this.style.borderColor=\'var(--primary)\'" onmouseleave="this.style.borderColor=\'\'">' +
            '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>' +
            'Upload PDF' +
            '<input type="file" accept=".pdf,application/pdf" style="display:none" onchange="uploadInvoiceFile(' + dealId + ',this,\'pdf\')">' +
          '</label>' +
          '<label style="flex:1;min-width:140px;display:flex;align-items:center;justify-content:center;gap:8px;padding:12px;border:2px dashed var(--border);border-radius:3px;cursor:pointer;font:600 12px/1 var(--font-sans);color:var(--text);transition:border-color .2s" onmouseenter="this.style.borderColor=\'var(--primary)\'" onmouseleave="this.style.borderColor=\'\'">' +
            '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>' +
            'Upload Word Doc' +
            '<input type="file" accept=".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" style="display:none" onchange="uploadInvoiceFile(' + dealId + ',this,\'word\')">' +
          '</label>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '</div></div>';

  document.body.insertAdjacentHTML('beforeend', html);
  loadInvoiceFiles(dealId);
}

function closeInvoiceModal() {
  const m = document.getElementById('invoiceDocModal');
  if (m) m.remove();
}

async function loadInvoiceFiles(dealId) {
  const list = document.getElementById('invoiceDocList');
  if (!list) return;
  try {
    const res  = await fetch('/api/deal-tracker/' + dealId + '/invoices');
    const docs = res.ok ? await res.json() : [];
    if (!docs.length) {
      list.innerHTML = '<div style="text-align:center;padding:20px;color:var(--muted);font:500 12px/1.5 var(--font-mono)">No documents uploaded yet.</div>';
      return;
    }
    const fmtSize = b => b < 1024 ? b + ' B' : b < 1048576 ? (b/1024).toFixed(0) + ' KB' : (b/1048576).toFixed(1) + ' MB';
    const icon = t => t === 'pdf'
      ? '<div style="width:32px;height:32px;background:rgba(239,68,68,0.12);border-radius:3px;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:14px">📄</div>'
      : '<div style="width:32px;height:32px;background:rgba(59,130,246,0.12);border-radius:3px;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:14px">📝</div>';
    list.innerHTML = docs.map(d =>
      '<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border)">' +
        icon(d.file_type) +
        '<div style="flex:1;min-width:0">' +
          '<div style="font:600 12px/1 var(--font-sans);color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(d.file_name) + '</div>' +
          '<div style="font:500 10px/1 var(--font-mono);color:var(--muted);margin-top:3px">' + fmtSize(d.file_size||0) + ' · ' + d.file_type.toUpperCase() + '</div>' +
        '</div>' +
        '<button onclick="downloadInvoiceFile(' + d.id + ',\'' + esc(d.file_name) + '\',\'' + d.file_type + '\')" style="background:none;border:1px solid var(--border);border-radius:3px;padding:5px 10px;cursor:pointer;font:600 11px/1 var(--font-mono);color:var(--text)">↓ Download</button>' +
        '<button onclick="deleteInvoiceFile(' + d.id + ',' + dealId + ')" style="background:none;border:none;color:var(--dim);cursor:pointer;font-size:16px;padding:4px">×</button>' +
      '</div>'
    ).join('');
  } catch(e) {
    list.innerHTML = '<div style="color:var(--negative);font:500 12px/1 var(--font-mono);padding:10px">Failed to load: ' + esc(e.message) + '</div>';
  }
}

async function uploadInvoiceFile(dealId, input, fileType) {
  const file = (input.files||[])[0];
  if (!file) return;
  const MAX = 10 * 1024 * 1024;
  if (file.size > MAX) { showToast('File too large (max 10 MB)', 'error'); return; }
  const list = document.getElementById('invoiceDocList');
  if (list) list.innerHTML = '<div style="text-align:center;padding:20px;color:var(--muted);font:500 12px/1 var(--font-mono)">Uploading…</div>';
  try {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => resolve(e.target.result.split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const res = await fetch('/api/deal-tracker/' + dealId + '/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_name: file.name, file_type: fileType, file_data: base64, file_size: file.size })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Upload failed');
    showToast('Uploaded: ' + file.name, 'success');
    loadInvoiceFiles(dealId);
  } catch(e) { showToast('Upload failed: ' + e.message, 'error'); if (list) loadInvoiceFiles(dealId); }
  input.value = '';
}

async function downloadInvoiceFile(id, fileName, fileType) {
  try {
    const res  = await fetch('/api/deal-invoices/' + id + '/download');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Download failed');
    const mimeMap = { pdf: 'application/pdf', word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
    const mime = mimeMap[fileType] || 'application/octet-stream';
    const link = document.createElement('a');
    link.href = 'data:' + mime + ';base64,' + data.file_data;
    link.download = data.file_name || fileName;
    document.body.appendChild(link); link.click(); document.body.removeChild(link);
  } catch(e) { showToast('Download failed: ' + e.message, 'error'); }
}

async function deleteInvoiceFile(id, dealId) {
  if (!confirm('Delete this document?')) return;
  try {
    const res = await fetch('/api/deal-invoices/' + id, { method: 'DELETE' });
    if (!res.ok) throw new Error('Delete failed');
    showToast('Document deleted', 'success');
    loadInvoiceFiles(dealId);
  } catch(e) { showToast('Error: ' + e.message, 'error'); }
}

// ─── DEAL IMPORT ──────────────────────────────────────────────────────────────
function accOpenDealImport() {
  let existing = document.getElementById('accDealImportModal');
  if (existing) existing.remove();
  const html =
    '<div class="modal-overlay active" id="accDealImportModal" onclick="if(event.target===this)closeDealImport()">' +
    '<div class="modal" style="max-width:560px;width:95vw">' +
    '<div class="modal-header"><h2>Import from Excel / CSV</h2><button class="modal-close" onclick="closeDealImport()">✕</button></div>' +
    '<div style="padding:20px">' +
      '<p style="font:500 13px/1.6 var(--font-sans);color:var(--muted);margin-bottom:16px">Select your Excel (.xlsx) or CSV file. Columns are matched automatically by header name.</p>' +
      '<div style="border:2px dashed var(--border);border-radius:4px;padding:36px;text-align:center;cursor:pointer;transition:border-color .2s" id="accDealDropZone" onclick="document.getElementById(\'accDealImportFile\').click()" ondragover="event.preventDefault();this.style.borderColor=\'var(--primary)\'" ondragleave="this.style.borderColor=\'\'" ondrop="event.preventDefault();this.style.borderColor=\'\';processDealImportFile({files:event.dataTransfer.files})">' +
        '<div style="font-size:36px;margin-bottom:8px">📂</div>' +
        '<div style="font:600 13px/1 var(--font-sans);color:var(--text)">Click to choose file or drag &amp; drop</div>' +
        '<div style="font:500 11px/1 var(--font-mono);color:var(--muted);margin-top:6px">.xlsx · .xls · .csv</div>' +
      '</div>' +
      '<input type="file" id="accDealImportFile" accept=".xlsx,.xls,.csv" style="display:none" onchange="processDealImportFile(this)">' +
      '<div id="accDealImportPreview" style="margin-top:16px"></div>' +
    '</div></div></div>';
  document.body.insertAdjacentHTML('beforeend', html);
}

function closeDealImport() {
  const m = document.getElementById('accDealImportModal');
  if (m) m.remove();
}

async function processDealImportFile(input) {
  const file = (input.files||[])[0];
  if (!file) return;
  const preview = document.getElementById('accDealImportPreview');
  preview.innerHTML = '<div style="text-align:center;padding:16px;color:var(--muted);font:500 12px/1 var(--font-mono)">Parsing file…</div>';

  // Lazy-load SheetJS
  if (!window.XLSX) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  const reader = new FileReader();
  reader.onload = e => {
    try {
      const wb = window.XLSX.read(e.target.result, { type: 'array', cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const raw = window.XLSX.utils.sheet_to_json(ws, { raw: false, defval: '' });
      const mapped = raw.map(mapDealImportRow).filter(r => r.company && !['total','remaining'].includes((r.company+'').toLowerCase().trim()));
      showDealImportPreview(mapped);
    } catch(err) {
      preview.innerHTML = '<div class="alert alert-error">Could not parse file: ' + esc(err.message) + '</div>';
    }
  };
  reader.readAsArrayBuffer(file);
}

function mapDealImportRow(row) {
  const find = (...keys) => {
    for (const k of keys) {
      const match = Object.keys(row).find(rk => rk.toLowerCase().replace(/[^a-z0-9]/g,'') === k.toLowerCase().replace(/[^a-z0-9]/g,''));
      if (match !== undefined) return row[match];
    }
    return '';
  };
  const parseAmt = v => {
    if (v == null || v === '') return null;
    const n = parseFloat(String(v).replace(/[£$€,\s]/g,''));
    return isNaN(n) ? null : n;
  };
  const parseDate = v => {
    if (!v) return null;
    if (v instanceof Date) return isNaN(v)?null:v.toISOString().slice(0,10);
    const s = String(v).trim();
    if (!s) return null;
    // DD/MM/YY or DD/MM/YYYY
    const m1 = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{2,4})$/);
    if (m1) {
      const [, d, mo, y] = m1;
      const year = y.length === 2 ? '20' + y : y;
      const dt = new Date(year + '-' + mo.padStart(2,'0') + '-' + d.padStart(2,'0'));
      if (!isNaN(dt)) return dt.toISOString().slice(0,10);
    }
    const dt = new Date(s);
    return isNaN(dt) ? null : dt.toISOString().slice(0,10);
  };
  const normSent = v => {
    const s = String(v||'').toLowerCase().trim();
    if (s.includes('pdf')) return 'yes-pdf';
    if (s === 'yes' || s === 'y') return 'yes';
    return 'no';
  };
  const normSig = v => {
    const s = String(v||'').toLowerCase().trim();
    return (s === 'yes' || s === 'y') ? 'yes' : 'no';
  };
  return {
    month_label:         String(find('month','month label') || ''),
    company:             String(find('company') || ''),
    paid_inc_vat:        parseAmt(find('paidincvat','paid inc vat','paid','paid inc. vat')),
    deal_amount:         parseAmt(find('deal','deal amount','dealamount')),
    tax_vat:             parseAmt(find('taxvat','tax/vat','tax vat','tax','vat')),
    date_invoice_issued: parseDate(find('dateinvoiceissued','date invoice issued','invoice date','invoicedate')),
    date_paid:           parseDate(find('datepaid','date paid','paiddate')),
    bank:                String(find('bari','bank','payment via','paymentvia','payment method') || ''),
    invoice_number:      String(find('invoicenumber','invoice number','invoice no','invoice#') || ''),
    notes:               String(find('notes','note') || ''),
    invoice_sent:        normSent(find('invoice&agreementsent','invoiceagreementsent','invoice sent','invoicesent','sent')),
    signature_received:  normSig(find('signaturereceived','signature received','signature','signed')),
    initials:            String(find('initials','initial') || ''),
    row_color:           (parseAmt(find('paidincvat','paid inc vat','paid','paid inc. vat')) ? 'green' : 'none'),
  };
}

function showDealImportPreview(rows) {
  const preview = document.getElementById('accDealImportPreview');
  if (!rows.length) {
    preview.innerHTML = '<div class="alert alert-error">No valid rows found. Make sure your file has a "Company" column header.</div>';
    return;
  }
  window._dealImportRows = rows;
  const fmtA = v => v != null ? '£' + parseFloat(v).toLocaleString('en-GB',{minimumFractionDigits:2}) : '—';
  const sample = rows.slice(0,6);
  const tableRows = sample.map(r =>
    '<tr>' +
    '<td style="padding:6px 8px;border-bottom:1px solid var(--border)">' + esc(r.month_label) + '</td>' +
    '<td style="padding:6px 8px;border-bottom:1px solid var(--border);font-weight:600">' + esc(r.company) + '</td>' +
    '<td style="padding:6px 8px;border-bottom:1px solid var(--border)">' + fmtA(r.paid_inc_vat) + '</td>' +
    '<td style="padding:6px 8px;border-bottom:1px solid var(--border)">' + fmtA(r.deal_amount) + '</td>' +
    '<td style="padding:6px 8px;border-bottom:1px solid var(--border);color:var(--muted)">' + esc(r.bank) + '</td>' +
    '</tr>'
  ).join('');
  preview.innerHTML =
    '<div style="margin-bottom:10px;padding:10px 14px;background:rgba(34,197,94,0.1);border-radius:3px;font:600 12px/1 var(--font-mono);color:var(--positive)">' +
      rows.length + ' rows ready to import' + (rows.length > 6 ? ' (showing first 6 below)' : '') +
    '</div>' +
    '<div style="overflow-x:auto;border-radius:3px;border:1px solid var(--border);margin-bottom:14px">' +
    '<table style="width:100%;border-collapse:collapse;font:500 11px/1 var(--font-mono)">' +
    '<thead><tr style="background:var(--surface)">' +
      '<th style="padding:8px;text-align:left;border-bottom:2px solid var(--border)">Month</th>' +
      '<th style="padding:8px;text-align:left;border-bottom:2px solid var(--border)">Company</th>' +
      '<th style="padding:8px;text-align:left;border-bottom:2px solid var(--border)">Paid</th>' +
      '<th style="padding:8px;text-align:left;border-bottom:2px solid var(--border)">Deal</th>' +
      '<th style="padding:8px;text-align:left;border-bottom:2px solid var(--border)">Bank</th>' +
    '</tr></thead>' +
    '<tbody>' + tableRows + '</tbody>' +
    '</table></div>' +
    '<div style="display:flex;gap:10px;justify-content:flex-end">' +
      '<button class="btn btn-ghost btn-sm" onclick="closeDealImport()">Cancel</button>' +
      '<button class="btn btn-primary btn-sm" onclick="confirmDealImport()">Import ' + rows.length + ' rows</button>' +
    '</div>';
}

async function confirmDealImport() {
  const rows = window._dealImportRows || [];
  if (!rows.length) return;
  const btn = document.querySelector('#accDealImportModal .btn-primary');
  if (btn) { btn.disabled = true; btn.textContent = 'Importing…'; }
  try {
    const res = await fetch('/api/deal-tracker/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deals: rows })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Import failed');
    closeDealImport();
    await loadDealTracker();
    showToast('Imported ' + (data.count || rows.length) + ' deals successfully', 'success');
  } catch(e) {
    showToast('Import failed: ' + e.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = 'Import ' + rows.length + ' rows'; }
  }
}

function renderDealsByInitials(filtered) {
  // Build summary by initials — shown in totals if any
}

async function cycleDealStatus(id, newStatus) {
  const res = await fetch(`/api/deals/${id}/row-status`, {
    method: 'PATCH', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ row_status: newStatus })
  });
  if (!res.ok) { showToast('Failed', 'error'); return; }
  const idx = dealsData.findIndex(d => d.id === id);
  if (idx !== -1) dealsData[idx].row_status = newStatus;
  renderDealsTable();
}

// "Sold by" links the deal to a staff record; picking someone fills the Rep
// initials. Sales staff are listed first.
let _dealStaffCache = null;
let _dealStaffLoading = null;
function dealStaffLoad() {
  if (_dealStaffCache) return Promise.resolve(_dealStaffCache);
  if (!_dealStaffLoading) {
    _dealStaffLoading = fetch('/api/employees/all')
      .then(r => (r.ok ? r.json() : []))
      .catch(() => [])
      .then(list => { _dealStaffLoading = null; return (_dealStaffCache = Array.isArray(list) ? list : []); });
  }
  return _dealStaffLoading;
}
// The choices for who sold a deal: no one, the sales team, then everyone else
function dealSoldByOptions(selectedId) {
  const sid = Number(selectedId) || null;
  const staff = (_dealStaffCache || []).filter(e => e.active || e.id === sid).sort((a, b) => a.name.localeCompare(b.name));
  const sales = staff.filter(e => /sales/i.test(e.department || ''));
  const rest = staff.filter(e => !/sales/i.test(e.department || ''));
  const opt = e => `<option value="${e.id}">${esc(e.name)}</option>`;
  return '<option value="">Not set</option>'
    + (sales.length ? `<optgroup label="Sales">${sales.map(opt).join('')}</optgroup>` : '')
    + (rest.length ? `<optgroup label="${sales.length ? 'Everyone else' : 'Staff'}">${rest.map(opt).join('')}</optgroup>` : '');
}
async function dealFillSoldBy(selectedId) {
  const sel = document.getElementById('dealSoldBy');
  if (!sel) return;
  await dealStaffLoad();
  sel.innerHTML = dealSoldByOptions(selectedId);
  sel.value = selectedId ? String(selectedId) : '';
  dealSoldByHint();
}

// Who a deal is down to, for the rep filter: the person it is linked to, else its initials
function dealRepKey(d) {
  if (d.sales_employee_id) return 'p' + d.sales_employee_id;
  const i = String(d.initials || '').trim().toUpperCase();
  return i ? 'i' + i : '';
}
// What the Sold by cell shows, and says when you point at it
function dealSoldByShort(d) {
  return String(d.initials || '').trim().toUpperCase() || (d.sales_name ? empInitials(d.sales_name) : '');
}
function dealSoldByTitle(d) {
  if (d.sales_employee_id) return `Sold by ${d.sales_name || 'someone on the staff list'} · click to change`;
  if (dealSoldByShort(d)) return `${dealSoldByShort(d)} is typed in but not linked to anyone on the staff list · click to choose who sold it`;
  return 'Click to choose who sold it';
}

// The Sold by cell in the table: a list of staff you can type in, sales
// first. Picking someone saves them and their initials together.
async function dealSoldByCellEdit(td) {
  const id = parseInt(td.dataset.id, 10);
  const deal = dealsData.find(d => d.id === id);
  if (!deal || td.classList.contains('is-editing')) return;
  td.classList.add('is-editing');
  await dealStaffLoad();
  const originalHTML = td.innerHTML;
  const sel = document.createElement('select');
  sel.dataset.search = 'person';
  sel.setAttribute('aria-label', 'Sold by');
  sel.innerHTML = dealSoldByOptions(deal.sales_employee_id);
  td.innerHTML = '';
  td.appendChild(sel);
  cbxEnhance(sel);
  sel.value = deal.sales_employee_id ? String(deal.sales_employee_id) : '';
  const st = _cbxOf.get(sel);
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const pick = sel.value;
    td.classList.remove('is-editing');
    td.innerHTML = originalHTML;
    if (save && pick !== String(deal.sales_employee_id || '')) dealSetSoldBy(id, pick ? parseInt(pick, 10) : null);
  };
  sel.addEventListener('change', () => finish(true));
  // The box's own blur handling goes first (a full name typed counts as picking them)
  st.input.addEventListener('blur', () => setTimeout(() => finish(false), 0));
  st.input.addEventListener('keydown', e => { if (e.key === 'Escape') finish(false); });
  st.input.focus();
  cbxShow(st);
}

async function dealSetSoldBy(id, empId) {
  try {
    const r = await fetch(`/api/deals/${id}/sold-by`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ employee_id: empId }),
    });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error || 'Could not save who sold it');
    const d = dealsData.find(x => x.id === id);
    if (d) Object.assign(d, { sales_employee_id: out.sales_employee_id, sales_name: out.sales_name, initials: out.initials });
    renderDealsTable();
    showToast(out.sales_name ? `Sold by ${out.sales_name}` : 'Cleared who sold it', 'success');
  } catch (e) { showToast(e.message, 'error'); }
}
// Picking someone sets the initials the table shows; "Not set" clears them
const dealNameInitials = name => String(name || '').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 3).toUpperCase();
function dealSoldByChanged() {
  const sel = document.getElementById('dealSoldBy');
  const e = (_dealStaffCache || []).find(x => String(x.id) === sel.value);
  document.getElementById('dealInitials').value = e ? dealNameInitials(e.name) : '';
  dealSoldByHint();
}
// Who typed initials clearly point to: the one person on the staff list with
// them, or, when several share them, the one in sales (the server's rule too)
function dealSellerGuess(initials) {
  const key = String(initials || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (!key) return { guess: null, count: 0 };
  const all = (_dealStaffCache || []).filter(e => dealNameInitials(e.name) === key);
  const sales = all.filter(e => /sales/i.test(e.department || ''));
  return { guess: all.length === 1 ? all[0] : sales.length === 1 ? sales[0] : null, count: all.length };
}
// A deal with only initials typed in keeps them until someone is picked; the
// hint says why it could not be linked on its own
function dealSoldByHint() {
  const hint = document.getElementById('dealSoldByHint');
  if (!hint) return;
  const ini = document.getElementById('dealInitials').value.trim().toUpperCase();
  if (document.getElementById('dealSoldBy').value || !ini) { hint.innerHTML = ''; return; }
  const { guess, count } = dealSellerGuess(ini);
  hint.innerHTML = guess
    ? `Marked ${esc(ini)}, not linked to anyone yet. <button type="button" class="dm-link" onclick="dealSoldByUse(${guess.id})">It was ${esc(guess.name)}</button>`
    : count > 1 ? `Marked ${esc(ini)}. More than one person has these initials, so choose who it was.`
    : `Marked ${esc(ini)}. No one on the staff list has these initials, so choose who it was.`;
}
// Deals with only initials typed in (older ones, or from a spreadsheet) are
// linked to the person they clearly belong to. Unclear ones are left alone.
let _dealLinking = false;
async function dealAutoLinkSellers() {
  const loose = () => dealsData.filter(d => !d.sales_employee_id && String(d.initials || '').trim());
  if (_dealLinking || !loose().length) return;
  await dealStaffLoad();
  if (!loose().some(d => dealSellerGuess(d.initials).guess)) return;
  _dealLinking = true;
  try {
    const r = await fetch('/api/deals/link-sellers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const out = await r.json().catch(() => ({}));
    const linked = r.ok && Array.isArray(out.linked) ? out.linked : [];
    linked.forEach(l => {
      const d = dealsData.find(x => x.id === l.id);
      if (d) Object.assign(d, { sales_employee_id: l.sales_employee_id, sales_name: l.sales_name, initials: l.initials });
    });
    if (linked.length) {
      renderDealsTable();
      showToast(linked.length === 1
        ? `Linked 1 deal to ${linked[0].sales_name} from its initials`
        : `Linked ${linked.length} deals to who sold them, going by their initials`, 'success');
    }
  } catch { /* stays as it was; tried again next time */ }
  finally { _dealLinking = false; }
}
function dealSoldByUse(id) {
  document.getElementById('dealSoldBy').value = String(id);
  dealSoldByChanged();
}

// The events to tick, in date order and grouped by month, as in the deal
// window and the invoice window. onchange names the function a tick calls.
function eventChecklistHtml(evs, selectedIds, onchange) {
  // Date order, grouped by month, so the list reads like
  // a calendar. The producer team rides along on each row (and search still
  // matches it). Events whose day is TBC sit at the end of their month; events
  // with no usable date at all sit together at the very end under "Date TBC".
  // A "date TBC" event's stored date is a placeholder, so it has no month.
  const evMonthKey = (ev) => {
    const m = ev.date_tbc === 'date' ? null : String(ev.event_date || '').match(/^(\d{4})-(\d{2})/);
    return m ? `${m[1]}-${m[2]}` : '';
  };
  const byMonth = new Map();
  for (const ev of evs) {
    const key = evMonthKey(ev);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(ev);
  }
  const monthOrder = [...byMonth.keys()].sort((a, b) => {
    if (!a) return 1; if (!b) return -1;             // undated group last
    return a.localeCompare(b);
  });
  const byDate = (a, b) => {
    const ad = a.date_tbc === 'day' ? '9' : String(a.event_date || '');
    const bd = b.date_tbc === 'day' ? '9' : String(b.event_date || '');
    return ad.localeCompare(bd) || a.name.localeCompare(b.name);
  };
  const undatedOrder = (a, b) =>
    (a.programme_year || 9999) - (b.programme_year || 9999) || a.name.localeCompare(b.name);
  const monthLabel = (key) => {
    if (!key) return 'Date TBC';
    const [y, m] = key.split('-');
    return `${EVENT_MONTHS_SHORT[parseInt(m, 10) - 1] || ''} ${y}`;
  };
  // The first <span> inside each label is the event's name. The package
  // rows and the split preview read it, so the team and date come after.
  const item = (ev) => {
    const on = selectedIds.includes(ev.id);
    return `<label class="deal-event-check-item${on ? ' selected' : ''}" data-name="${esc(ev.name.toLowerCase())}" data-producer="${esc((ev.producer || '').toLowerCase())}">
      <input type="checkbox" value="${ev.id}" ${on ? 'checked' : ''} onchange="${onchange}(this)">
      <span>${esc(ev.name)}</span>
      ${ev.producer ? `<span class="deal-event-team">${esc(ev.producer)}</span>` : ''}
      <span class="deal-event-when${ev.date_tbc ? ' deal-event-when--tbc' : ''}">${esc(fmtEventDate(ev, { long: true }))}</span>
    </label>`;
  };
  return monthOrder.map(key => {
    const evs = byMonth.get(key).sort(key ? byDate : undatedOrder);
    return `<div class="deal-event-group">
      <div class="deal-event-group-hd">
        <span>${monthLabel(key)}</span>
        <span class="deal-event-group-n">${evs.length}</span>
      </div>
      ${evs.map(item).join('')}
    </div>`;
  }).join('') || '<div style="padding:12px;font:500 12px/1 var(--font-mono);color:var(--muted)">No events yet — add one in Portfolio first.</div>';
}

async function openDealModal(id, defaultStage) {
  _dealInv1 = null; _dealInv2 = null;
  _dealPeriodTouched = false;
  _dealPackageMode = false;
  _dealPackages = {};
  document.getElementById('dealEditId').value = id || '';
  document.getElementById('dealModalTitle').textContent = id ? 'Edit deal' : 'Add deal';
  document.querySelector('#dealModal .modal').classList.toggle('deal-modal-editing', !!id);
  document.getElementById('dealInv1Preview').textContent = '';
  document.getElementById('dealInv2Preview').textContent = '';
  document.getElementById('dealInv1File').value = '';
  document.getElementById('dealInv2File').value = '';
  document.getElementById('dealPackageRows').classList.add('hidden');
  document.getElementById('dealPackageRows').innerHTML = '';
  document.getElementById('dealSplitPreview').classList.remove('hidden');
  document.getElementById('dealPackageSingle').classList.remove('hidden');
  document.getElementById('dealPackageLabel').value = '';
  document.getElementById('dealPackageDetails').value = '';
  const pkgBtn = document.getElementById('dealPackageToggleBtn');
  if (pkgBtn) { pkgBtn.textContent = 'Custom package split'; pkgBtn.classList.remove('active'); }

  // Load events into checkbox picker
  let _evs = [];
  let _selectedEvIds = [];
  try {
    const [evRes] = await Promise.all([fetch('/api/portfolio-events'), pkgLoad()]);
    _evs = await evRes.json();
  } catch { _evs = []; }
  _dealEvsCache = Array.isArray(_evs) ? _evs : [];
  const brochureWrap = document.getElementById('dealBrochureWrap');
  if (brochureWrap) { brochureWrap.dataset.series = ''; brochureWrap.hidden = true; document.getElementById('dealBrochureNote').textContent = ''; }
  document.getElementById('dealAmount').dataset.auto = '';

  dealFillSoldBy(id ? (dealsData.find(x => x.id === id)?.sales_employee_id || null) : null);
  if (id) {
    const d = dealsData.find(x => x.id === id);
    if (!d) return;
    if (d.office_seen === false) markPortalDealSeen(id).then(() => renderDealsTable());
    document.getElementById('dealTitle').value = d.title || d.company || '';
    document.getElementById('dealCompany').value = d.company || '';
    document.getElementById('dealInitials').value = d.initials || '';
    document.getElementById('dealStage').value = d.stage || 'Prospect';
    document.getElementById('dealCurrency').value = d.currency || 'GBP';
    document.getElementById('dealAmount').value = d.amount;
    document.getElementById('dealTaxVat').value = d.tax_vat || '';
    document.getElementById('dealInvoiceNumber').value = d.invoice_number || '';
    document.getElementById('dealInvoiceDate').value = d.invoice_date ? d.invoice_date.split('T')[0] : '';
    document.getElementById('dealPaymentDue').value = d.payment_due ? String(d.payment_due).slice(0, 10) : '';
    // Period: month from the stored business month (falling back to the invoice
    // date, then when the deal was created); year from wherever the tab comes from
    const parsed = parseDealMonth(d.deal_month);
    const fallbackDt = new Date(d.invoice_date || d.created_at || Date.now());
    // Signed month/year come from deal_month. The programme year it is filed
    // under is kept unless the events linked to it say otherwise.
    _dealStoredYear = d.fiscal_year ? parseInt(d.fiscal_year, 10) : null;
    setDealPeriod(parsed ? parsed.month : fallbackDt.getMonth() + 1,
                  parsed ? String(parsed.year) : (dealYearOf(d) || String(fallbackDt.getFullYear())));
    document.getElementById('dealInvSent').value = d.invoice_agreement_sent ? 'true' : 'false';
    document.getElementById('dealSigReceived').value = d.signature_received ? 'true' : 'false';
    document.getElementById('dealNotes').value = d.notes || '';
    _selectedEvIds = Array.isArray(d.events) ? d.events.map(e => e.event_id).filter(Boolean) : [];
    // One package on an even split fills the Package field; anything else
    // (different packages, or uneven amounts) restores custom package mode.
    if (Array.isArray(d.events) && d.events.some(e => e.package_label || e.package_details)) {
      if (dealIsSinglePackage(d)) {
        document.getElementById('dealPackageLabel').value = d.events[0].package_label || '';
        document.getElementById('dealPackageDetails').value = d.events[0].package_details || '';
      } else {
        _dealPackageMode = true;
        d.events.forEach(e => { _dealPackages[e.event_id] = { amount: e.allocated_amount, label: e.package_label || '', details: e.package_details || '' }; });
      }
    }
    if (d.invoice1_name) document.getElementById('dealInv1Preview').textContent = `Current: ${d.invoice1_name}`;
    if (d.invoice2_name) document.getElementById('dealInv2Preview').textContent = `Current: ${d.invoice2_name}`;
    setDealPayment(d.bank === 'Stripe' ? 'Stripe' : d.bank ? 'HSBC' : '');
  } else {
    document.getElementById('dealTitle').value = '';
    document.getElementById('dealCompany').value = '';
    document.getElementById('dealInitials').value = '';
    document.getElementById('dealStage').value = defaultStage || 'Prospect';
    document.getElementById('dealCurrency').value = 'GBP';
    document.getElementById('dealAmount').value = '';
    document.getElementById('dealTaxVat').value = '';
    document.getElementById('dealInvoiceNumber').value = '';
    document.getElementById('dealInvoiceDate').value = '';
    document.getElementById('dealPaymentDue').value = '';
    // Period defaults to this month, in whichever year tab is open — so a deal
    // added while viewing 2027 lands in 2027, not only under All Years
    const now = new Date();
    _dealStoredYear = null;
    // Signed month is now; the programme year follows the events once picked
    // (and the open year tab until then).
    setDealPeriod(now.getMonth() + 1, String(now.getFullYear()));
    document.getElementById('dealInvSent').value = 'false';
    document.getElementById('dealSigReceived').value = 'false';
    document.getElementById('dealNotes').value = '';
    _selectedEvIds = [];
    setDealPayment('');
  }

  const container = document.getElementById('dealEventsCheckboxes');
  if (container) container.innerHTML = eventChecklistHtml(_evs, _selectedEvIds, 'onDealEventCheck');
  const searchEl = document.getElementById('dealEventsSearch');
  if (searchEl) searchEl.value = '';
  updateDealSplitPreview();
  updateDealProgrammeYear();
  if (_dealPackageMode) { _dealPackageMode = false; toggleDealPackageMode(); }
  dealSyncBrochure();
  updateDealMoneySummary();
  openModal('dealModal');
}

// Which year tab a deal currently falls under, using the same precedence as
// dealPassesFilter: explicit fiscal_year, then invoice_date, then business month.
function dealYearOf(d) {
  if (d.fiscal_year) return String(d.fiscal_year);
  if (d.invoice_date) return String(d.invoice_date).slice(0, 4);
  const m = (d.deal_month || '').trim().match(/^(\d{2})\s*[-–]/);
  if (m) { const yr2 = parseInt(m[1], 10); return String(yr2 >= 50 ? 1900 + yr2 : 2000 + yr2); }
  return '';
}

// ── Deal period ──────────────────────────────────────────────────────────────
// A deal's period is one thing to the user — "the month and year this deal is
// for" — but it is stored as two columns: deal_month, the "YY - Mon" text the
// range filter and CSV import read, and fiscal_year, the year tab. The helpers
// below keep those two in step so they can never disagree again.

const DEAL_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
// "18 Sep 26": the form a ledger column can hold without wrapping.
function dealShortDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return `${parseInt(m[3], 10)} ${DEAL_MONTHS[parseInt(m[2], 10) - 1]} ${m[1].slice(2)}`;
}
let _dealPeriodTouched = false; // user picked a period by hand; don't let the invoice date overwrite it

// "26 - Sep" → { month: 9, year: 2026 }; anything unparseable → null
function parseDealMonth(text) {
  const m = (text || '').trim().match(/^(\d{2})\s*[-–]\s*([A-Za-z]{3})/);
  if (!m) return null;
  const month = DEAL_MONTHS.findIndex(mn => mn.toLowerCase() === m[2].toLowerCase()) + 1;
  if (!month) return null;
  const yr2 = parseInt(m[1], 10);
  return { month, year: yr2 >= 50 ? 1900 + yr2 : 2000 + yr2 };
}

// (9, 2026) → "26 - Sep", the stored deal_month format
function dealMonthText(month, year) {
  return String(year).slice(2) + ' - ' + DEAL_MONTHS[month - 1];
}

// The year options are the year tabs on the deals screen (including any added
// via +), plus the current year and the year being selected.
function dealYearOptions(selected) {
  const years = new Set();
  document.querySelectorAll('#dealYearFilters .deal-q-btn').forEach(b => {
    if (b.dataset.yr && b.dataset.yr !== 'all') years.add(b.dataset.yr);
  });
  years.add(String(new Date().getFullYear()));
  if (selected) years.add(String(selected));
  return [...years].sort((a, b) => b.localeCompare(a));
}

function fillPeriodSelects(monthSel, yearSel, month, year) {
  monthSel.innerHTML = DEAL_MONTHS.map((mn, i) => `<option value="${i + 1}">${mn}</option>`).join('');
  monthSel.value = String(month);
  yearSel.innerHTML = dealYearOptions(year).map(y => `<option value="${y}">${y}</option>`).join('');
  yearSel.value = String(year);
}

// A deal has two years that are usually the same and sometimes are not: the
// month it was signed ("Sep 2026", stored as deal_month) and the programme
// year it is for (2027, stored as fiscal_year -- the year tab). A deal signed
// in September 2026 for a 2027 event is a 2027 deal. The programme year is
// derived from the events picked and can be overridden; the signed month
// never decides it once an event is picked.
let _dealStoredYear = null;         // the programme year an existing deal is filed under
let _dealEvsCache = [];             // the events the picker was rendered from

function setDealPeriod(month, year) {
  fillPeriodSelects(document.getElementById('dealPeriodMonth'), document.getElementById('dealPeriodYear'), month, year);
  updateDealPeriodHint();
  updateDealProgrammeYear();
}

function getDealPeriod() {
  const month = parseInt(document.getElementById('dealPeriodMonth').value, 10);
  const year  = parseInt(document.getElementById('dealPeriodYear').value, 10);
  const progSel = document.getElementById('dealProgrammeYear');
  const prog = progSel && progSel.value ? parseInt(progSel.value, 10) : year;
  return { month, year, deal_month: dealMonthText(month, year), fiscal_year: prog };
}

function updateDealPeriodHint() {
  const hint = document.getElementById('dealPeriodHint');
  if (!hint) return;
  const { month, year, fiscal_year } = getDealPeriod();
  hint.innerHTML = `Signed ${DEAL_MONTHS[month - 1]} ${year}` +
    (fiscal_year && fiscal_year !== year ? ` · shows under <b>${fiscal_year}</b>` : '');
}

function onDealPeriodChange() {
  _dealPeriodTouched = true;
  updateDealPeriodHint();
  updateDealProgrammeYear();
}

/** The year the picked events agree on, or null when none / they disagree. */
function dealProgrammeYearFromEvents() {
  const ids = Array.from(document.querySelectorAll('#dealEventsCheckboxes input[type="checkbox"]:checked')).map(cb => parseInt(cb.value, 10));
  const years = new Set();
  ids.forEach(id => {
    const ev = _dealEvsCache.find(e => e.id === id);
    if (!ev) return;
    const y = ev.programme_year || (ev.event_date ? parseInt(String(ev.event_date).slice(0, 4), 10) : null);
    if (y) years.add(y);
  });
  return { year: years.size === 1 ? [...years][0] : null, picked: ids.length, spread: years.size > 1 };
}

/**
 * Work out the programme year (the year tab) the deal is filed under: the
 * year its linked events share, else the year it is already filed under,
 * else the year tab that is open, else the year it was signed. There is no
 * field for it; the signed-month hint says where it will show.
 */
function updateDealProgrammeYear() {
  const sel = document.getElementById('dealProgrammeYear');
  if (!sel) return;
  const signedYear = parseInt(document.getElementById('dealPeriodYear').value, 10);
  const tabYear = _dealYearFilter !== 'all' ? parseInt(_dealYearFilter, 10) : null;
  const value = dealProgrammeYearFromEvents().year || _dealStoredYear || tabYear || signedYear;
  sel.innerHTML = `<option value="${value}">${value}</option>`;
  sel.value = String(value);
  updateDealPeriodHint();
}

// Entering an invoice date proposes its month and year as the period — unless
// the user has already chosen one (a Sep 2026 invoice for a 2027 deal is normal).
function autofillDealMonth() {
  const dateVal = document.getElementById('dealInvoiceDate').value;
  if (!dateVal || _dealPeriodTouched) return;
  const dt = new Date(dateVal + 'T12:00:00');
  if (isNaN(dt.getTime())) return;
  setDealPeriod(dt.getMonth() + 1, String(dt.getFullYear()));
}

// Table cell: "Sep 2026" with the year muted. The month comes from the business
// month (falling back to the invoice date); the year is whichever one puts the
// deal on its tab, so the cell always agrees with the tab the row is under.
function dealPeriodDisplayHtml(d) {
  const parsed = parseDealMonth(d.deal_month);
  const monthNum = parsed ? parsed.month : (d.invoice_date ? parseInt(String(d.invoice_date).slice(5, 7), 10) : 0);
  if (!monthNum) return d.deal_month ? `<span class="deal-month-disp">${esc(d.deal_month)}</span>` : '<span style="color:var(--muted)">—</span>';
  const signedYear = parsed ? parsed.year : (d.invoice_date ? parseInt(String(d.invoice_date).slice(0, 4), 10) : null);
  const progYear = dealYearOf(d);
  // "for 2027" only earns its place under All Years; on a year tab every row
  // is already that year's.
  const differs = _dealYearFilter === 'all' && signedYear && progYear && String(signedYear) !== String(progYear);
  return `<span class="deal-month-disp"><span>${DEAL_MONTHS[monthNum - 1]}${signedYear ? ` <span class="deal-month-yr">${String(signedYear).slice(2)}</span>` : ''}</span>` +
    (differs ? `<span class="deal-month-for" title="Signed ${DEAL_MONTHS[monthNum - 1]} ${signedYear}, for the ${progYear} programme">for ${progYear}</span>` : '') +
    `</span>`;
}

function setDealPayment(value) {
  document.getElementById('dealBank').value = value || '';
  document.getElementById('dealPayBank')?.classList.toggle('active', value === 'HSBC');
  document.getElementById('dealPayStripe')?.classList.toggle('active', value === 'Stripe');
}
function selectDealPayment(method) {
  // Clicking the already-active method unsets it — no payment method by default
  const cur = document.getElementById('dealBank').value;
  setDealPayment(cur === method ? '' : method);
}

function fillNextInvoiceNumber() {
  const el = document.getElementById('dealNextInvNum');
  if (!el) return;
  document.getElementById('dealInvoiceNumber').value = el.textContent;
}

// Notes pop-out: a full-size editor over the deal modal for long notes. It
// edits the same text as the inline box, which is what saveDeal reads.
function openDealNotesPopup() {
  const company = document.getElementById('dealCompany')?.value.trim();
  document.getElementById('dealNotesPopupTitle').textContent = company ? `Notes · ${company}` : 'Deal Notes';
  const big = document.getElementById('dealNotesPopupText');
  big.value = document.getElementById('dealNotes').value;
  openModal('dealNotesModal');
  big.focus();
  big.setSelectionRange(big.value.length, big.value.length);
  big.scrollTop = 0;
}
function syncDealNotesPopup() {
  document.getElementById('dealNotes').value = document.getElementById('dealNotesPopupText').value;
}
function closeDealNotesPopup() {
  syncDealNotesPopup();
  closeModal('dealNotesModal');
}

// ─── BROCHURE PACKAGES ─────────────────────────────────────────────────────────
// The packages in each series' sponsorship brochure (packages-2027.js on the
// server). Once an event is picked, its brochure's packages are offered; picking
// one fills the package name, its bullet points and its price, all still editable.
let _pkgCatalog = null;   // { year, series: { id: { name, brochure, packages } } }

async function pkgLoad() {
  if (_pkgCatalog) return _pkgCatalog;
  try {
    const r = await fetch('/api/packages');
    const data = r.ok ? await r.json() : null;
    if (data && data.series) _pkgCatalog = data;
  } catch { /* no packages on offer: the boxes work as before */ }
  return _pkgCatalog;
}

// The series whose brochure an event's packages come from, or null. An event
// of an earlier year than the brochures keeps the prices it was sold at.
function pkgSeriesId(ev) {
  if (!_pkgCatalog || !ev) return null;
  const id = ev.series || portGuessSeries(ev.name);
  if (!id || !_pkgCatalog.series[id]) return null;
  const y = portRowYear(ev);
  return y && y < _pkgCatalog.year ? null : id;
}

function pkgFind(seriesId, pkgId) {
  const s = _pkgCatalog && _pkgCatalog.series[seriesId];
  return (s && s.packages.find(p => p.id === pkgId)) || null;
}

const pkgPrice = p => p.price ? '£' + Number(p.price).toLocaleString('en-GB') : (p.price_text || '');

// The options of a package box: grouped as the brochure groups them, each with
// its price; the package already named on the line is the one shown
function pkgOptions(seriesId, current) {
  const s = _pkgCatalog.series[seriesId];
  const now = String(current || '').trim().toLowerCase();
  const groups = [];
  for (const p of s.packages) {
    let g = groups.find(x => x.title === p.group);
    if (!g) groups.push(g = { title: p.group, list: [] });
    g.list.push(p);
  }
  return `<option value="">Choose a package from the ${esc(s.short)} brochure</option>` + groups.map(g =>
    `<optgroup label="${esc(g.title)}">${g.list.map(p =>
      `<option value="${esc(p.id)}" data-sub="${esc([pkgPrice(p) + ' + VAT', p.note].filter(Boolean).join(' · '))}"${p.name.toLowerCase() === now ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>`).join('');
}

function onDealEventCheck(cb) {
  const item = cb.closest('.deal-event-check-item');
  if (item) item.classList.toggle('selected', cb.checked);
  updateDealSplitPreview();
  updateDealProgrammeYear();
  dealSyncBrochure();
}

// ── The deal window: one package for every event ──
// Offered when the events picked all come from one brochure. The price fills an
// empty deal value (or one a package filled); a value typed by hand is kept.
function dealBrochureState() {
  const ids = Array.from(document.querySelectorAll('#dealEventsCheckboxes input[type="checkbox"]:checked')).map(cb => parseInt(cb.value, 10));
  const evs = ids.map(id => _dealEvsCache.find(e => e.id === id)).filter(Boolean);
  const series = [...new Set(evs.map(pkgSeriesId))];
  if (!evs.length || (series.length === 1 && !series[0])) return { id: null, n: evs.length };
  if (series.length === 1) return { id: series[0], n: evs.length };
  return { id: null, n: evs.length, mixed: true };
}

function dealSyncBrochure() {
  const wrap = document.getElementById('dealBrochureWrap');
  const sel = document.getElementById('dealBrochurePkg');
  if (!wrap || !sel) return;
  const st = _pkgCatalog ? dealBrochureState() : { id: null };
  const note = document.getElementById('dealBrochureNote');
  wrap.hidden = !st.id && !st.mixed;
  wrap.querySelector('.deal-brochure-pick').hidden = !st.id;
  if (st.mixed) {
    note.textContent = 'These events come from different brochures. To pick a package for each one, use Custom package split.';
    wrap.dataset.series = '';
    return;
  }
  if (!st.id) { wrap.dataset.series = ''; return; }
  if (wrap.dataset.series !== st.id) {
    wrap.dataset.series = st.id;
    wrap.dataset.n = st.n;
    sel.innerHTML = pkgOptions(st.id, document.getElementById('dealPackageLabel').value);
    note.textContent = '';
    return;
  }
  // Another event of the same brochure ticked or unticked: the price follows
  // the number of events, while the package and its details stay as they are
  if (String(st.n) !== wrap.dataset.n) {
    wrap.dataset.n = st.n;
    dealBrochureRecheck();
  }
}

// The package picked from the brochure, while the Package box still names it
function dealBrochureRecheck() {
  const wrap = document.getElementById('dealBrochureWrap');
  if (!wrap || wrap.hidden || !wrap.dataset.series) return;
  const p = pkgFind(wrap.dataset.series, document.getElementById('dealBrochurePkg').value);
  if (p && p.name === document.getElementById('dealPackageLabel').value.trim()) dealBrochurePrice(p);
}

function dealUseBrochurePackage(pkgId, force) {
  const seriesId = document.getElementById('dealBrochureWrap').dataset.series;
  const p = pkgFind(seriesId, pkgId);
  if (!p) return;
  if (!force) {
    document.getElementById('dealPackageLabel').value = p.name;
    document.getElementById('dealPackageDetails').value = p.bullets.join('\n');
  }
  dealBrochurePrice(p, force);
}

// The deal value from a brochure package: its price for each event ticked. It
// fills an empty value or one it filled before; a value typed by hand is kept
// and a button offers the brochure total instead.
function dealBrochurePrice(p, force) {
  const n = Math.max(1, dealBrochureState().n);
  const amountEl = document.getElementById('dealAmount');
  const cur = document.getElementById('dealCurrency').value;
  const note = document.getElementById('dealBrochureNote');
  const was = parseFloat(amountEl.value) || 0;
  const autoNow = amountEl.dataset.auto && was === parseFloat(amountEl.dataset.auto);
  note.innerHTML = '';
  if (!p.price) {
    if (autoNow) amountEl.value = '';
    amountEl.dataset.auto = '';
    note.textContent = `${p.price_text} + VAT per event: type the agreed price as the deal value.`;
  } else if (cur !== 'GBP') {
    // A price in pounds is not a value in another currency: one it filled goes
    if (autoNow) amountEl.value = '';
    amountEl.dataset.auto = '';
    note.textContent = `The brochure price is ${pkgPrice(p)} per event, in pounds. Type the deal value in ${cur}.`;
  } else {
    const total = p.price * n;
    if (force || !was || autoNow) {
      amountEl.value = total;
      amountEl.dataset.auto = String(total);
      note.textContent = n > 1 ? `Deal value set to ${pkgPrice(p)} per event for ${n} events.` : '';
    } else if (Math.abs(was - total) >= 0.005) {
      note.innerHTML = `The brochure price is ${esc(pkgPrice(p))} per event${n > 1 ? esc(`, £${Number(total).toLocaleString('en-GB')} for ${n} events`) : ''}. The deal value you typed is kept. <button type="button" class="dm-link" onclick="dealUseBrochurePackage('${esc(p.id)}', true)">Use ${esc('£' + Number(total).toLocaleString('en-GB'))}</button>`;
    }
  }
  updateDealSplitPreview();
  updateDealMoneySummary();
}

// ── The deal window: a package for each event (Custom package split) ──
function dealUseRowPackage(evId, seriesId, pkgId) {
  const p = pkgFind(seriesId, pkgId);
  if (!p) return;
  const row = _dealPackages[evId] || (_dealPackages[evId] = {});
  row.label = p.name;
  row.details = p.bullets.join('\n');
  // The price fills the amount in pounds; an amount an earlier pick filled goes
  // when this package has no single price or the deal is in another currency
  const filledBefore = row.auto != null && String(row.amount) === String(row.auto);
  const gbp = document.getElementById('dealCurrency').value === 'GBP';
  if (p.price && gbp) { row.amount = p.price; row.auto = p.price; }
  else if (filledBefore) { row.amount = ''; row.auto = null; }
  renderDealPackageRows();
  if (!p.price) showToast(`${p.name} is ${p.price_text} + VAT: type the agreed amount for this event.`);
  else if (!gbp) showToast(`The brochure price is ${pkgPrice(p)}, in pounds. Type the amount in this deal's currency.`);
}

function filterDealEvents() {
  filterEventChecks('#dealEventsCheckboxes', document.getElementById('dealEventsSearch')?.value);
}
function filterEventChecks(listSel, text) {
  const q = String(text || '').toLowerCase().trim();
  document.querySelectorAll(`${listSel} .deal-event-group`).forEach(group => {
    let shown = 0;
    group.querySelectorAll('.deal-event-check-item').forEach(item => {
      // Matches on the event's name or its producer team, so "fidak" lists
      // that team's five events.
      const hit = !q || (item.dataset.name || '').includes(q) || (item.dataset.producer || '').includes(q);
      item.style.display = hit ? '' : 'none';
      if (hit) shown++;
    });
    group.style.display = shown ? '' : 'none';
  });
}

function updateDealSplitPreview() {
  const checked = Array.from(document.querySelectorAll('#dealEventsCheckboxes input[type="checkbox"]:checked'));
  const countEl = document.getElementById('dealEventsCount');
  if (countEl) countEl.textContent = checked.length ? `${checked.length} selected` : '';
  if (_dealPackageMode) { renderDealPackageRows(); return; }
  const amount = parseFloat(document.getElementById('dealAmount').value) || 0;
  const sym = { GBP:'£', USD:'$', AED:'AED ', PHP:'₱', EUR:'€' }[document.getElementById('dealCurrency')?.value] || '';
  const preview = document.getElementById('dealSplitPreview');
  if (checked.length > 1 && amount > 0) {
    const each = amount / checked.length;
    preview.textContent = `${sym}${fmt(each)} allocated to each of ${checked.length} events`;
  } else if (checked.length === 1 && amount > 0) {
    const label = checked[0].closest('label')?.querySelector('span')?.textContent || '';
    preview.textContent = `${sym}${fmt(amount)} allocated to ${label}`;
  } else {
    preview.textContent = '';
  }
}

// The even split the server makes when no custom amounts are sent.
function dealEvenShare(amount, n) {
  return n ? parseFloat((parseFloat(amount) / n).toFixed(2)) : 0;
}

// True when every linked event carries the same package on an even split,
// so the deal can be shown with the single Package field.
function dealIsSinglePackage(d) {
  const evs = d.events || [];
  if (!evs.length) return false;
  const label = evs[0].package_label || '';
  const details = evs[0].package_details || '';
  const share = dealEvenShare(d.amount, evs.length);
  return evs.every(e => (e.package_label || '') === label && (e.package_details || '') === details
    && Math.abs((parseFloat(e.allocated_amount) || 0) - share) < 0.01);
}

// One line under the money fields: what the invoice comes to with VAT, and
// (when editing) how much of it is still to come in.
function updateDealMoneySummary() {
  const el = document.getElementById('dealMoneySummary');
  if (!el) return;
  const amount = parseFloat(document.getElementById('dealAmount').value) || 0;
  const vat    = parseFloat(document.getElementById('dealTaxVat').value) || 0;
  if (amount <= 0) { el.innerHTML = ''; return; }
  // What has come in is recorded in the table's Paid column
  const editId = document.getElementById('dealEditId').value;
  const paid = parseFloat(editId ? dealsData.find(x => String(x.id) === editId)?.paid_inc_vat : 0) || 0;
  const sym = { GBP:'£', USD:'$', AED:'AED ', PHP:'₱', EUR:'€' }[document.getElementById('dealCurrency').value] || '';
  const total = amount + vat;
  const left  = total - paid;
  const editing = !!document.getElementById('dealEditId').value;
  const leftHtml = !editing ? '' : left > 0.005
    ? `<span class="dm-sum-left">${sym}${fmt(left)} left to pay</span>`
    : left < -0.005 ? `<span class="dm-sum-over">${sym}${fmt(-left)} overpaid</span>`
    : '<span class="dm-sum-done">Paid in full</span>';
  el.innerHTML = `<span>Invoice total <strong>${sym}${fmt(total)}</strong>${vat > 0 ? ' inc VAT' : ''}</span>${leftHtml}`;
}

function toggleDealPackageMode() {
  _dealPackageMode = !_dealPackageMode;
  const btn = document.getElementById('dealPackageToggleBtn');
  const rows = document.getElementById('dealPackageRows');
  const preview = document.getElementById('dealSplitPreview');
  const single = document.getElementById('dealPackageSingle');
  const singleInput = document.getElementById('dealPackageLabel');
  if (_dealPackageMode) {
    // Start each event from what an even split would give it, and carry the
    // single package across, so only the events that differ need touching.
    const label = singleInput.value.trim();
    const details = document.getElementById('dealPackageDetails').value.trim();
    const checked = document.querySelectorAll('#dealEventsCheckboxes input[type="checkbox"]:checked');
    const share = dealEvenShare(document.getElementById('dealAmount').value, checked.length);
    checked.forEach(cb => {
      const evId = parseInt(cb.value);
      if (!_dealPackages[evId]) _dealPackages[evId] = {};
      if (label && !_dealPackages[evId].label) _dealPackages[evId].label = label;
      if (details && !_dealPackages[evId].details) _dealPackages[evId].details = details;
      if ((_dealPackages[evId].amount == null || _dealPackages[evId].amount === '') && share > 0) _dealPackages[evId].amount = share;
    });
    btn.textContent = 'Use even split';
    btn.classList.add('active');
    rows.classList.remove('hidden');
    preview.classList.add('hidden');
    single.classList.add('hidden');
    renderDealPackageRows();
  } else {
    // Back to one package: keep it when every event had the same one.
    const labels = [...new Set(Object.values(_dealPackages).map(p => (p.label || '').trim()).filter(Boolean))];
    if (labels.length === 1) singleInput.value = labels[0];
    const detailSets = [...new Set(Object.values(_dealPackages).map(p => (p.details || '').trim()).filter(Boolean))];
    if (detailSets.length === 1) document.getElementById('dealPackageDetails').value = detailSets[0];
    btn.textContent = 'Custom package split';
    btn.classList.remove('active');
    rows.classList.add('hidden');
    preview.classList.remove('hidden');
    single.classList.remove('hidden');
    updateDealSplitPreview();
    const wrap = document.getElementById('dealBrochureWrap');
    if (wrap) wrap.dataset.series = '';
    dealSyncBrochure();
  }
}

function renderDealPackageRows() {
  const rows = document.getElementById('dealPackageRows');
  if (!rows) return;
  const checked = Array.from(document.querySelectorAll('#dealEventsCheckboxes input[type="checkbox"]:checked'));
  const sym = { GBP:'£', USD:'$', AED:'AED ', PHP:'₱', EUR:'€' }[document.getElementById('dealCurrency')?.value] || '';
  if (!checked.length) {
    rows.innerHTML = '<div style="font:500 12px/1 var(--font-mono);color:var(--muted);padding:6px 0">Select events above to allocate a custom package to each.</div>';
    return;
  }
  rows.innerHTML = checked.map(cb => {
    const evId = parseInt(cb.value);
    const label = cb.closest('label')?.querySelector('span')?.textContent || '';
    const existing = _dealPackages[evId] || {};
    const seriesId = pkgSeriesId(_dealEvsCache.find(e => e.id === evId));
    const brochure = seriesId ? `<div class="dpr-brochure"><span class="pkg-pick-lbl" aria-hidden="true">Brochure package</span><select data-search aria-label="Package from the brochure for ${esc(label)}" onchange="dealUseRowPackage(${evId}, '${esc(seriesId)}', this.value)">${pkgOptions(seriesId, existing.label)}</select></div>` : '';
    return `<div class="deal-package-item"><div class="deal-package-row">
      <span class="dpr-name" title="${esc(label)}">${esc(label)}</span>
      <input type="text" placeholder="Package e.g. Exhibitor" value="${esc(existing.label || '')}"
        style="width:150px" oninput="dealPackageEdit(${evId},'label',this.value)">
      <span style="font:600 12px/1 var(--font-mono);color:var(--muted)">${sym}</span>
      <input type="number" min="0" step="0.01" placeholder="0.00" value="${existing.amount != null ? existing.amount : ''}"
        style="width:100px" oninput="dealPackageEdit(${evId},'amount',this.value)">
    </div>${brochure}
    <textarea class="dpr-details" rows="2" placeholder="Package details for this event, one per line (goes on the invoice)"
      oninput="dealPackageEdit(${evId},'details',this.value)">${esc(existing.details || '')}</textarea></div>`;
  }).join('');
  const total = Object.values(_dealPackages).reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
  const dealAmount = parseFloat(document.getElementById('dealAmount').value) || 0;
  const diff = dealAmount - total;
  rows.innerHTML += `<div style="font:600 11px/1 var(--font-mono);color:${Math.abs(diff) < 0.01 ? 'var(--positive)' : 'var(--warning)'};padding:2px 2px 0">
    Allocated ${sym}${fmt(total)} of ${sym}${fmt(dealAmount)} deal value ${Math.abs(diff) >= 0.01 ? `(${diff > 0 ? sym+fmt(diff)+' unallocated' : 'over-allocated by '+sym+fmt(Math.abs(diff))})` : '— fully allocated'}
  </div>`;
}

function dealPackageEdit(evId, field, value) {
  if (!_dealPackages[evId]) _dealPackages[evId] = {};
  _dealPackages[evId][field] = field === 'amount' ? value : value;
  // Re-render just the totals line without losing focus: recompute totals only
  const rows = document.getElementById('dealPackageRows');
  const totalLine = rows?.lastElementChild;
  const sym = { GBP:'£', USD:'$', AED:'AED ', PHP:'₱', EUR:'€' }[document.getElementById('dealCurrency')?.value] || '';
  const total = Object.values(_dealPackages).reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
  const dealAmount = parseFloat(document.getElementById('dealAmount').value) || 0;
  const diff = dealAmount - total;
  if (totalLine && totalLine.tagName === 'DIV' && totalLine.textContent.includes('Allocated')) {
    totalLine.style.color = Math.abs(diff) < 0.01 ? 'var(--positive)' : 'var(--warning)';
    totalLine.textContent = `Allocated ${sym}${fmt(total)} of ${sym}${fmt(dealAmount)} deal value ${Math.abs(diff) >= 0.01 ? `(${diff > 0 ? sym+fmt(diff)+' unallocated' : 'over-allocated by '+sym+fmt(Math.abs(diff))})` : '— fully allocated'}`;
  }
}

function dealFilePreview(n, input) {
  const file = input.files[0];
  const previewEl = document.getElementById(`dealInv${n}Preview`);
  if (!file) { previewEl.textContent = ''; return; }
  if (file.size > 8 * 1024 * 1024) { showToast('File must be under 8 MB', 'error'); input.value = ''; return; }
  previewEl.textContent = `Selected: ${file.name}`;
  const reader = new FileReader();
  reader.onload = e => {
    const base64 = e.target.result.split(',')[1];
    if (n === 1) _dealInv1 = { name: file.name, data: base64 };
    else _dealInv2 = { name: file.name, data: base64 };
  };
  reader.readAsDataURL(file);
}

async function saveDeal() {
  const id = document.getElementById('dealEditId').value;
  const company = document.getElementById('dealCompany').value.trim();
  if (!company) { showToast('Company name is required', 'error'); return; }
  const amount = parseFloat(document.getElementById('dealAmount').value);
  if (isNaN(amount) || amount < 0) { showToast('Enter a valid deal value', 'error'); return; }
  const event_ids = Array.from(document.querySelectorAll('#dealEventsCheckboxes input[type="checkbox"]:checked'))
    .map(cb => parseInt(cb.value)).filter(Boolean);
  const taxVat = document.getElementById('dealTaxVat').value;
  // Use company as title if no explicit title stored
  const existingTitle = document.getElementById('dealTitle').value.trim();
  const body = {
    title: existingTitle || company,
    company,
    contact_name: '', initials: document.getElementById('dealInitials').value.trim().toUpperCase(),
    currency: document.getElementById('dealCurrency').value,
    amount, stage: document.getElementById('dealStage').value || 'Prospect',
    tax_vat: taxVat ? parseFloat(taxVat) : null,
    invoice_number: document.getElementById('dealInvoiceNumber').value.trim(),
    invoice_date: document.getElementById('dealInvoiceDate').value || null,
    deal_month: getDealPeriod().deal_month,
    fiscal_year: getDealPeriod().fiscal_year,
    // The paid date is set in the table (Paid on); the window leaves it as it is
    payment_due: document.getElementById('dealPaymentDue').value || null,
    bank: document.getElementById('dealBank').value,
    invoice_agreement_sent: document.getElementById('dealInvSent').value === 'true',
    signature_received: document.getElementById('dealSigReceived').value === 'true',
    notes: document.getElementById('dealNotes').value.trim(),
    sales_employee_id: parseInt(document.getElementById('dealSoldBy').value, 10) || null,
    event_ids
  };
  if (_dealPackageMode) {
    body.event_packages = event_ids.map(evId => ({
      event_id: evId,
      amount: parseFloat(_dealPackages[evId]?.amount) || 0,
      package_label: (_dealPackages[evId]?.label || '').trim(),
      package_details: (_dealPackages[evId]?.details || '').trim()
    }));
  } else {
    // An even split still carries the package name and details, on every linked event.
    const label = document.getElementById('dealPackageLabel').value.trim();
    const details = document.getElementById('dealPackageDetails').value.trim();
    if (event_ids.length) {
      const share = dealEvenShare(amount, event_ids.length);
      body.event_packages = event_ids.map(evId => ({ event_id: evId, amount: share, package_label: label, package_details: details }));
    }
  }
  if (_dealInv1) { body.invoice1_name = _dealInv1.name; body.invoice1_data = _dealInv1.data; }
  if (_dealInv2) { body.invoice2_name = _dealInv2.name; body.invoice2_data = _dealInv2.data; }

  const method = id ? 'PUT' : 'POST';
  const url = id ? `/api/deals/${id}` : '/api/deals';
  const res = await fetch(url, { method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
  if (!res.ok) { const e = await res.json(); showToast(e.error || 'Save failed', 'error'); return; }
  showToast(id ? 'Deal updated' : 'Deal added', 'success');
  closeModal('dealModal');
  loadDeals();
  loadPortfolio();
}

async function deleteDeal(id) {
  if (!confirm('Delete this deal?')) return;
  const res = await fetch(`/api/deals/${id}`, { method: 'DELETE' });
  if (!res.ok) { showToast('Delete failed', 'error'); return; }
  _selectedDealIds.delete(id);
  showToast('Deal deleted', 'success');
  loadDeals();
  loadPortfolio();
}

function toggleDealSelect(id) {
  if (_selectedDealIds.has(id)) _selectedDealIds.delete(id);
  else _selectedDealIds.add(id);
  updateDealSelectionUI();
  renderDealsTable();
}

function selectAllDeals() {
  const filtered = window._dealCurrentFiltered || [];
  const allSelected = filtered.every(d => _selectedDealIds.has(d.id));
  if (allSelected) filtered.forEach(d => _selectedDealIds.delete(d.id));
  else filtered.forEach(d => _selectedDealIds.add(d.id));
  updateDealSelectionUI();
  renderDealsTable();
}

function updateDealSelectionUI() {
  const n = _selectedDealIds.size;
  const delBtn = document.getElementById('deleteSelectedDealsBtn');
  const moveBtn = document.getElementById('moveYearDealsBtn');
  document.getElementById('dealsTableBody')?.classList.toggle('has-selection', n > 0);
  if (n > 0) {
    if (delBtn)  { delBtn.textContent = `Delete selected (${n})`; delBtn.style.display = 'inline-flex'; }
    if (moveBtn) { moveBtn.textContent = `Move to year (${n})`;  moveBtn.style.display = 'inline-flex'; }
  } else {
    if (delBtn)  delBtn.style.display = 'none';
    if (moveBtn) moveBtn.style.display = 'none';
  }
}

async function moveDealsToYear() {
  const ids = [..._selectedDealIds];
  if (!ids.length) return;
  const yr = prompt('Move selected deals to which fiscal year? (e.g. 2026)');
  if (!yr || !/^\d{4}$/.test(yr.trim())) return;
  const res = await fetch('/api/deals/bulk-year', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, fiscal_year: parseInt(yr) })
  });
  if (!res.ok) { showToast('Move failed', 'error'); return; }
  _selectedDealIds.clear();
  updateDealSelectionUI();
  showToast(`${ids.length} deal${ids.length > 1 ? 's' : ''} moved to ${yr}`, 'success');
  loadDeals();
}

async function deleteSelectedDeals() {
  const ids = [..._selectedDealIds];
  if (!ids.length) return;
  if (!confirm(`Delete ${ids.length} selected deal${ids.length > 1 ? 's' : ''}? This cannot be undone.`)) return;
  const res = await fetch('/api/deals/bulk', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids })
  });
  if (!res.ok) { showToast('Bulk delete failed', 'error'); return; }
  _selectedDealIds.clear();
  updateDealSelectionUI();
  showToast(`${ids.length} deal${ids.length > 1 ? 's' : ''} deleted`, 'success');
  loadDeals();
  loadPortfolio();
}

// ─── DEALS: UPDATE FROM SPREADSHEET ───────────────────────────────────────────
// The office keeps its deals in a spreadsheet too. A newer copy is set beside the
// Deals list: rows that are already here are matched to their deal (by invoice
// number, else by name in the same year), so nothing is added twice. The window
// shows what would be added and changed, and nothing is saved until the person
// says so. A blank cell never wipes what the tracker holds.
const DS_MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const DS_SYM = { GBP: '£', USD: '$', EUR: '€' };
let _ds = null;
let _dsEvents = [];   // the events a new deal can be linked to, loaded when the window opens

function loadSheetJS() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (window._sheetJSLoading) return window._sheetJSLoading;
  window._sheetJSLoading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => { window._sheetJSLoading = null; s.remove(); reject(new Error('Could not load the spreadsheet reader')); };
    document.head.appendChild(s);
  });
  return window._sheetJSLoading;
}

function dsYears() {
  const years = new Set([String(new Date().getFullYear()), ...dealExtraYears()]);
  (dealsData || []).forEach(d => { const y = dealYearOf(d); if (y) years.add(String(y)); });
  return [...years].sort((a, b) => b.localeCompare(a));
}

function openDealSheet() {
  const years = dsYears();
  const withDeals = (dealsData || []).map(dealYearOf).filter(Boolean).map(String).sort().pop();
  const year = _dealYearFilter !== 'all' ? _dealYearFilter : (withDeals || String(new Date().getFullYear()));
  _ds = { year, book: null, tab: '', fileName: '', rows: [], items: null, dec: new Map(), picks: new Map(), busy: false, done: null };
  dsLoadEvents();
  const sel = document.getElementById('dsYear');
  sel.innerHTML = (years.includes(year) ? years : [year, ...years]).map(y => `<option value="${y}"${y === year ? ' selected' : ''}>${y}</option>`).join('');
  dsRender();
  openModal('dealSheetModal');
}

function closeDealSheet() {
  closeModal('dealSheetModal');
  _ds = null;
}

function dsSetYear(y) {
  if (!_ds) return;
  _ds.year = y;
  if (_ds.rows.length) dsPreview();
}

function dsSetTab(name) {
  if (!_ds || !_ds.book) return;
  _ds.tab = name;
  _ds.picks = new Map();
  dsReadTab();
}

async function dsPickFile(input) {
  const file = input.files && input.files[0];
  if (!file || !_ds) return;
  try { if (input.tagName) input.value = ''; } catch {}
  _ds.fileName = file.name; _ds.book = null; _ds.picks = new Map();
  _ds.items = null; _ds.rows = []; _ds.error = ''; _ds.busy = 'Reading the spreadsheet…';
  dsRender();
  // A CSV is read as the text it is: the spreadsheet reader would guess at its
  // dates (month first) and misread a £ saved as UTF-8
  const isCsv = /\.csv$/i.test(file.name) || file.type === 'text/csv';
  try {
    if (!isCsv) {
      const XLSX = await loadSheetJS().catch(() => { throw new Error('The spreadsheet reader did not load. Check the connection, or save the sheet as CSV and try again.'); });
      const buf = await file.arrayBuffer();
      _ds.book = XLSX.read(buf, { type: 'array', cellStyles: true, cellNF: true, cellDates: false });
      const names = _ds.book.SheetNames;
      // The tab named after the year, if there is one; else the first
      _ds.tab = names.find(n => n.includes(_ds.year)) || names[0];
      const ym = _ds.tab.match(/\b(20\d{2})\b/);
      if (ym && ym[1] !== _ds.year) dsUseYear(ym[1]);
      dsReadTab();
    } else {
      _ds.book = null; _ds.tab = '';
      _ds.rows = dsRowsFromGrid(dsCsvGrid((await file.text()).replace(/^\uFEFF/, '')));
      dsAfterRead();
    }
  } catch (e) {
    _ds.busy = false; _ds.error = e.message || 'Could not read this file.';
    dsRender();
  }
}

function dsUseYear(y) {
  const sel = document.getElementById('dsYear');
  if (![...sel.options].some(o => o.value === y)) sel.insertAdjacentHTML('afterbegin', `<option value="${y}">${y}</option>`);
  sel.value = y; _ds.year = y;
}

function dsReadTab() {
  const XLSX = window.XLSX;
  const ws = _ds.book.Sheets[_ds.tab];
  const grid = [];
  if (ws && ws['!ref']) {
    const r = XLSX.utils.decode_range(ws['!ref']);
    for (let R = r.s.r; R <= Math.min(r.e.r, r.s.r + 5000); R++) {
      const line = [];
      for (let C = r.s.c; C <= Math.min(r.e.c, r.s.c + 60); C++) line.push(ws[XLSX.utils.encode_cell({ r: R, c: C })] || null);
      grid.push({ n: R + 1, cells: line });
    }
    // A merged block (a month written once for several rows) reads as its top-left
    // cell's value; its fill stays with the row it is on
    for (const m of ws['!merges'] || []) {
      const cell = ws[XLSX.utils.encode_cell(m.s)];
      if (!cell) continue;
      const top = { t: cell.t, v: cell.v, w: cell.w, z: cell.z };
      for (let R = m.s.r; R <= m.e.r; R++) for (let C = m.s.c; C <= m.e.c; C++) {
        const g = grid[R - r.s.r];
        if (g && C - r.s.c < g.cells.length && !g.cells[C - r.s.c]) g.cells[C - r.s.c] = top;
      }
    }
  }
  _ds.rows = dsRowsFromGrid(grid);
  dsAfterRead();
}

function dsAfterRead() {
  _ds.busy = false;
  if (!_ds.rows.length) {
    _ds.error = _ds.headerFound
      ? 'The sheet has a Company column, but no rows with a company in them.'
      : 'No “Company” column was found. The first rows of the sheet need a heading row with Company in it.';
    dsRender();
    return;
  }
  dsPreview();
}

// A plain CSV, for when the spreadsheet reader cannot load: every cell is text
function dsCsvGrid(text) {
  const out = []; let row = [], cur = '', q = false, n = 1;
  const push = () => { row.push(cur.trim() ? { t: 's', v: cur.trim(), w: cur.trim() } : null); cur = ''; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; continue; }
    if (c === '"') q = true;
    else if (c === ',') push();
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; push(); out.push({ n: n++, cells: row }); row = []; }
    else cur += c;
  }
  if (cur || row.length) { push(); out.push({ n: n++, cells: row }); }
  return out;
}

// Which tracker field a column heading is
function dsField(head) {
  const h = String(head || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
  if (!h) return null;
  if (h.includes('month')) return 'deal_month';
  if (h.includes('company') || h === 'client' || h === 'clientname') return 'company';
  if (h.includes('signature') || h === 'signed') return 'signature_received';
  if (h.includes('agreement') || h === 'sent' || h === 'invoicesent') return 'invoice_agreement_sent';
  if ((h.includes('paid') && h.includes('date')) || h === 'paymentdate') return 'paid_date';
  if (h.includes('invoice') && (h.includes('date') || h.includes('issued'))) return 'invoice_date';
  if (h.includes('invoice') && (h.includes('number') || h.includes('num') || h.endsWith('no') || h === 'invoice')) return 'invoice_number';
  if (h.includes('paid')) return 'paid_inc_vat';
  if (h.includes('vat') || h === 'tax') return 'tax_vat';
  if (h.startsWith('deal') || h.includes('amount') || h === 'net' || h === 'value') return 'amount';
  if (h.includes('bank') || h === 'paymentvia' || h === 'bari' || h === 'method') return 'bank';
  if (h.startsWith('note') || h.startsWith('comment')) return 'notes';
  if (h.startsWith('initial') || h === 'by' || h === 'rep') return 'initials';
  if (h === 'currency' || h === 'ccy') return 'currency';
  return null;
}

const dsText = c => (c == null ? '' : String(c.w != null ? c.w : c.v == null ? '' : c.v)).replace(/\s+/g, ' ').trim();
const dsIsDate = c => c && c.t === 'n' && window.XLSX && c.z && window.XLSX.SSF.is_date(c.z);
const dsPad = n => String(n).padStart(2, '0');

function dsMoney(c) {
  if (!c) return null;
  if (c.t === 'n' && !dsIsDate(c)) return Math.round(c.v * 100) / 100;
  const s = dsText(c).replace(/[^0-9.()\-]/g, '');
  if (!s || s === '-') return null;
  const n = parseFloat(s.replace(/^\((.*)\)$/, '-$1'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function dsCurrency(...cells) {
  for (const c of cells) {
    const s = c ? `${c.z || ''} ${dsText(c)}` : '';
    if (s.includes('£') || /GBP/i.test(s)) return 'GBP';
    if (s.includes('€') || /EUR/i.test(s)) return 'EUR';
    if (s.includes('$') || /USD/i.test(s)) return 'USD';
  }
  return '';
}

// A real date cell is read exactly; a date typed as text is read day first
// unless it cannot be (13/..), and is flagged when the sheet mixes both ways.
function dsDateParts(c) {
  if (!c) return null;
  if (dsIsDate(c)) { const p = window.XLSX.SSF.parse_date_code(c.v); return p ? { y: p.y, m: p.m, d: p.d, exact: true } : null; }
  const s = dsText(c);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return { y: +m[1], m: +m[2], d: +m[3], exact: true };
  m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})$/);
  if (m) return { a: +m[1], b: +m[2], y: m[3].length === 2 ? 2000 + +m[3] : +m[3], text: s };
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([A-Za-z]{3})[a-z]*\.?,?[\s\-]+(\d{2}|\d{4})$/);
  if (m) { const i = DS_MON.findIndex(x => x.toLowerCase() === m[2].toLowerCase()); if (i >= 0) return { y: m[3].length === 2 ? 2000 + +m[3] : +m[3], m: i + 1, d: +m[1], exact: true }; }
  m = s.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (m) { const i = DS_MON.findIndex(x => x.toLowerCase() === m[1].toLowerCase()); if (i >= 0) return { y: +m[3], m: i + 1, d: +m[2], exact: true }; }
  return null;
}

function dsMonthOf(c) {
  if (!c) return '';
  const s = dsText(c);
  // "26-Oct", "26 - Oct", "Oct-26", "October 2026": the server reads these
  if (/^\d{2}\s*[-–/ ]\s*[A-Za-z]{3}/.test(s) || /^[A-Za-z]{3}/.test(s)) return s;
  if (dsIsDate(c)) { const p = window.XLSX.SSF.parse_date_code(c.v); if (p) return `${String(p.y).slice(2)} - ${DS_MON[p.m - 1]}`; }
  return s;
}

// A fill colour is green when its hue is green and it has some colour in it:
// Excel's light and dark greens, its "Good" style and Google's pale greens all are
function dsIsGreenHex(hex) {
  if (!/^[0-9a-f]{6}$/i.test(hex || '')) return false;
  const r = parseInt(hex.slice(0, 2), 16) / 255, g = parseInt(hex.slice(2, 4), 16) / 255, b = parseInt(hex.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min || max !== g) return false;
  const sat = (max - min) / (l > 0.5 ? 2 - max - min : max + min);
  const hue = 60 * ((b - r) / (max - min) + 2);
  return hue >= 75 && hue <= 165 && sat >= 0.15 && l <= 0.96;
}

// A theme colour, looked up in the workbook's own theme (the reader lists it in
// Excel's order: light 1, dark 1, light 2, dark 2, then the six accents)
function dsThemeHex(i) {
  const scheme = _ds.book && _ds.book.Themes && _ds.book.Themes.themeElements && _ds.book.Themes.themeElements.clrScheme;
  const fromBook = scheme && scheme[i] && scheme[i].rgb;
  if (fromBook) return String(fromBook).slice(-6);
  return ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47'][i] || '';
}

function dsGreen(c) {
  const s = c && c.s;
  if (!s || (s.patternType && s.patternType === 'none')) return false;
  const fg = s.fgColor || (s.fill && s.fill.fgColor) || null;
  if (!fg) return false;
  if (fg.rgb) return dsIsGreenHex(String(fg.rgb).slice(-6));
  if (fg.theme != null) return dsIsGreenHex(dsThemeHex(+fg.theme));
  return false;
}

function dsYes(c) {
  const s = dsText(c).toLowerCase();
  return /^(y|yes|true|done|sent|signed|received|x)$/.test(s) || s.startsWith('yes') || /^[✓✔✅☑]/.test(s);
}

function dsRowsFromGrid(grid) {
  _ds.headerFound = false;
  const hi = grid.slice(0, 25).findIndex(r => r.cells.some(c => dsField(dsText(c)) === 'company'));
  if (hi < 0) return [];
  _ds.headerFound = true;
  const cols = {};
  grid[hi].cells.forEach((c, i) => { const f = dsField(dsText(c)); if (f && !(f in cols)) cols[f] = i; });
  const rows = [];
  const dateCells = [];
  for (const r of grid.slice(hi + 1)) {
    const cell = f => (f in cols ? r.cells[cols[f]] : null);
    const company = dsText(cell('company'));
    if (!company || /^(total|totals|remaining|grand total)$/i.test(company)) continue;
    const row = {
      line: r.n, company,
      deal_month: dsMonthOf(cell('deal_month')),
      amount: dsMoney(cell('amount')),
      tax_vat: dsMoney(cell('tax_vat')),
      paid_inc_vat: dsMoney(cell('paid_inc_vat')),
      bank: dsText(cell('bank')),
      invoice_number: dsText(cell('invoice_number')),
      notes: dsText(cell('notes')),
      invoice_agreement_sent: dsYes(cell('invoice_agreement_sent')),
      signature_received: dsYes(cell('signature_received')),
      initials: dsText(cell('initials')),
      currency: dsText(cell('currency')).toUpperCase() || dsCurrency(cell('amount'), cell('paid_inc_vat'), cell('tax_vat')),
      green: [cell('company'), cell('paid_inc_vat'), r.cells[0]].some(dsGreen),
      unclear_dates: [],
    };
    for (const f of ['invoice_date', 'paid_date']) {
      const p = dsDateParts(cell(f));
      if (p) dateCells.push({ row, f, p });
    }
    rows.push(row);
  }
  // Day first or month first: what the sheet's own unambiguous dates say
  const dmy = dateCells.some(x => x.p.a > 12), mdy = dateCells.some(x => x.p.b > 12);
  for (const { row, f, p } of dateCells) {
    let y = p.y, m = p.m, d = p.d;
    if (!p.exact) {
      if (p.a > 12) { d = p.a; m = p.b; } else if (p.b > 12) { m = p.a; d = p.b; } else if (mdy && !dmy) { m = p.a; d = p.b; } else { d = p.a; m = p.b; }
      if (dmy && mdy && p.a <= 12 && p.b <= 12 && p.a !== p.b) row.unclear_dates.push(`“${p.text}” read as ${d} ${DS_MON[m - 1]} ${y}`);
    }
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) row[f] = `${y}-${dsPad(m)}-${dsPad(d)}`;
  }
  return rows;
}

async function dsPreview() {
  _ds.busy = 'Comparing with the deals already here…'; _ds.error = ''; _ds.items = null;
  dsRender();
  try {
    const res = await fetch('/api/deals/sheet/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year: _ds.year, rows: _ds.rows }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not compare the sheet');
    _ds.items = data.items; _ds.counts = data.counts;
    _ds.dec = new Map();
    for (const it of data.items) {
      if (it.status === 'new') _ds.dec.set(it.line, { action: 'new' });
      else if (it.status === 'update') _ds.dec.set(it.line, { action: 'update', deal_id: it.deal.id });
      else if (it.status === 'check') _ds.dec.set(it.line, it.suggest ? { action: 'update', deal_id: it.suggest } : { action: 'new' });
    }
    _ds.busy = false;
  } catch (e) { _ds.busy = false; _ds.error = e.message; }
  dsRender();
}

const dsFmtMoney = (n, cur) => n == null ? '—' : (DS_SYM[cur] || (cur ? cur + ' ' : '£')) + Number(n).toLocaleString('en-GB', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const dsFmtDate = s => { const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${+m[3]} ${DS_MON[+m[2] - 1]} ${m[1]}` : '—'; };
function dsFmtValue(field, v, cur) {
  if (['amount', 'tax_vat', 'paid_inc_vat'].includes(field)) return dsFmtMoney(v, cur);
  if (['paid_date', 'invoice_date'].includes(field)) return dsFmtDate(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  const s = String(v == null ? '' : v);
  return s ? (s.length > 90 ? s.slice(0, 88) + '…' : s) : '—';
}

function dsChangeList(changes, cur) {
  if (!changes.length) return '<p class="ds-quiet">Nothing in this row differs from the deal.</p>';
  return '<ul class="ds-changes">' + changes.map(c =>
    `<li><span class="ds-k">${esc(c.label)}</span><span class="ds-from">${esc(dsFmtValue(c.field, c.from, cur))}</span><span class="ds-arrow" aria-hidden="true">→</span><b>${esc(dsFmtValue(c.field, c.to, cur))}</b></li>`).join('') + '</ul>';
}

function dsWarnings(it, warnings, cur) {
  const dec = _ds.dec.get(it.line) || {};
  return warnings.map(w => {
    if (w.kind === 'short') {
      const lower = Math.max(0, Math.round((w.paid - (w.vat || 0)) * 100) / 100);
      return `<div class="ds-warn">
        <p>Paid ${dsFmtMoney(w.paid, cur)} of ${dsFmtMoney(w.due, cur)} with VAT, so ${dsFmtMoney(w.left, cur)} would still show as owed.${w.green ? ' The sheet marks it as paid.' : ''}</p>
        <label class="ds-tick"><input type="checkbox" ${dec.paid_in_full ? 'checked' : ''} onchange="dsPaidInFull(${it.line}, this.checked)"> They have paid in full: lower the deal to ${dsFmtMoney(lower, cur)}</label>
      </div>`;
    }
    const msg = {
      over: `Paid ${dsFmtMoney(w.paid, cur)}, more than the ${dsFmtMoney(w.due, cur)} due with VAT.`,
      'green-unpaid': 'Green in the sheet, but the row has no amount paid, so it will not show as paid.',
      cancelled: 'This deal is cancelled in the tracker.',
      'unclear-date': `Date ${w.text}. Check it is right.`,
    }[w.kind];
    return msg ? `<div class="ds-warn"><p>${esc(msg)}</p></div>` : '';
  }).join('');
}

function dsRowMeta(r) {
  return [r.deal_month, r.amount != null ? dsFmtMoney(r.amount, r.currency || 'GBP') : '', r.invoice_number, `row ${r.line}`].filter(Boolean).map(esc).join(' · ');
}

function dsItem(it) {
  const r = it.row, dec = _ds.dec.get(it.line) || { action: 'skip' };
  const on = dec.action !== 'skip';
  if (it.status === 'check') {
    const opts = it.candidates.map(c => `<option value="u${c.id}"${dec.action === 'update' && dec.deal_id === c.id ? ' selected' : ''}>Same as: ${esc(c.company)} · ${esc(dsFmtMoney(c.amount, c.currency))}${c.deal_month ? ' · ' + esc(c.deal_month) : ''}${c.year ? ' · filed under ' + c.year : ''}${c.cancelled ? ' · cancelled' : ''}</option>`).join('');
    const picked = dec.action === 'update' ? it.candidates.find(c => c.id === dec.deal_id) : null;
    return `<div class="ds-item ds-item--check${on ? '' : ' is-off'}">
      <div class="ds-main">
        <div class="ds-top"><b>${esc(r.company)}</b><span class="ds-meta">${dsRowMeta(r)}</span></div>
        <label class="ds-choose"><span>Is this a deal that is already here?</span>
          <select onchange="dsChoose(${it.line}, this.value)">
            ${opts}
            <option value="new"${dec.action === 'new' ? ' selected' : ''}>No, add it as a new deal</option>
            <option value="skip"${dec.action === 'skip' ? ' selected' : ''}>Leave this row out</option>
          </select></label>
        ${picked ? dsChangeList(picked.changes, picked.currency) + dsWarnings(it, picked.warnings, picked.currency) : dec.action === 'new' ? dsWarnings(it, it.warnings, r.currency || 'GBP') + dsEventsBox(it) : ''}
      </div></div>`;
  }
  const cur = it.deal ? it.deal.currency : (r.currency || 'GBP');
  const head = it.status === 'new'
    ? `<div class="ds-top"><b>${esc(r.company)}</b><span class="ds-meta">${dsRowMeta(r)}</span></div>
       <p class="ds-quiet">${[r.paid_inc_vat ? `Paid ${dsFmtMoney(r.paid_inc_vat, cur)}${r.paid_date ? ' on ' + dsFmtDate(r.paid_date) : ''}` : 'Not paid yet', r.invoice_date ? 'invoiced ' + dsFmtDate(r.invoice_date) : '', r.initials ? 'by ' + esc(r.initials) : ''].filter(Boolean).join(' · ')}</p>`
    : `<div class="ds-top"><b>${esc(it.deal.company)}</b><span class="ds-meta">${it.how === 'invoice' ? 'Matched by invoice number' : 'Matched by name'} · row ${r.line}</span></div>${dsChangeList(it.changes, cur)}`;
  return `<div class="ds-item${on ? '' : ' is-off'}">
    <label class="ds-inc" title="Include this row"><input type="checkbox" ${on ? 'checked' : ''} onchange="dsInclude(${it.line}, this.checked)" aria-label="Include ${esc(r.company)}"></label>
    <div class="ds-main">${head}${dsWarnings(it, it.warnings, cur)}${it.status === 'new' && on ? dsEventsBox(it) : ''}</div></div>`;
}

// The events a new deal is for. Optional: a deal can be brought in without any and
// have its events picked later. Each pick is typed to search, this year's first.
async function dsLoadEvents() {
  try {
    const r = await fetch('/api/portfolio-events');
    const list = r.ok ? await r.json() : [];
    _dsEvents = Array.isArray(list) ? list : [];
  } catch { _dsEvents = []; }
  if (_ds && _ds.items && !_ds.done && !_ds.busy) dsRender();
}

function dsNewAmount(it) {
  const r = it.row, dec = _ds.dec.get(it.line) || {};
  return dec.paid_in_full && r.paid_inc_vat > 0 ? Math.max(0, r.paid_inc_vat - (r.tax_vat || 0)) : (r.amount || 0);
}

function dsEventsBox(it) {
  if (!_dsEvents.length) return '';
  const line = it.line;
  const evs = (_ds.picks.get(line) || []).map(id => _dsEvents.find(e => e.id === id)).filter(Boolean);
  const amt = dsNewAmount(it), cur = it.row.currency || 'GBP';
  return `<div class="ds-evs" data-line="${line}">
    <span class="ds-evs-k">Events</span>
    <div class="ds-evs-list">
      ${evs.map(ev => `<span class="ds-ev"><span class="ds-ev-name">${esc(ev.name)}</span><span class="ds-ev-when">${esc(fmtEventDate(ev))}</span><button type="button" class="ds-ev-x" onclick="dsDropEvent(${line}, ${ev.id})" aria-label="Remove ${esc(ev.name)}" title="Remove">✕</button></span>`).join('')}
      <button type="button" class="ds-ev-add" onclick="dsOpenEventPick(${line}, this)">+ ${evs.length ? 'Another event' : 'Add event'}</button>
      ${evs.length ? '' : '<span class="ds-ev-opt">Optional</span>'}
    </div>
    ${evs.length > 1 && amt > 0 ? `<p class="ds-evs-split">The amount is split evenly: ${esc(dsFmtMoney(Math.round(amt / evs.length * 100) / 100, cur))} for each. The split can be changed on the deal later.</p>` : ''}
  </div>`;
}

function dsEventOptions(taken) {
  const yearOf = ev => String(ev.programme_year || String(ev.event_date || '').slice(0, 4) || '') || 'No date yet';
  const when = ev => (ev.date_tbc === 'date' || !ev.event_date) ? '9999' : String(ev.event_date).slice(0, 10);
  const groups = new Map();
  for (const ev of _dsEvents) {
    if (taken.has(ev.id)) continue;
    const y = yearOf(ev);
    if (!groups.has(y)) groups.set(y, []);
    groups.get(y).push(ev);
  }
  // The sheet's year first, then the newest; events with no date yet last
  const rank = y => (y === String(_ds.year) ? 0 : y === 'No date yet' ? 2 : 1);
  const years = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || b.localeCompare(a));
  const opt = ev => `<option value="${ev.id}" data-sub="${esc([fmtEventDate(ev, { long: true }), ev.location].filter(Boolean).join(' · '))}">${esc(ev.name)}</option>`;
  return '<option value="">Type to search the events</option>' + years.map(y =>
    `<optgroup label="${esc(y)}">${groups.get(y).sort((a, b) => when(a).localeCompare(when(b)) || a.name.localeCompare(b.name)).map(opt).join('')}</optgroup>`).join('');
}

function dsOpenEventPick(line, btn) {
  const sel = document.createElement('select');
  sel.dataset.search = '';
  sel.className = 'ds-ev-pick';
  sel.setAttribute('aria-label', 'Event');
  sel.innerHTML = dsEventOptions(new Set(_ds.picks.get(line) || []));
  btn.replaceWith(sel);
  sel.closest('.ds-evs')?.querySelector('.ds-ev-opt')?.remove();
  cbxEnhance(sel);
  sel.addEventListener('change', () => { const id = parseInt(sel.value, 10); if (id) dsAddEvent(line, id); });
  const st = _cbxOf.get(sel);
  if (!st) return;
  // Left without picking one: the button comes back
  st.input.addEventListener('blur', () => setTimeout(() => { if (sel.isConnected && !sel.value && _cbxOpen !== st) dsRedrawEvents(line, false); }, 120));
  st.input.focus();
  cbxShow(st);
}

function dsRedrawEvents(line, focusAdd) {
  const box = document.querySelector(`#dsResult .ds-evs[data-line="${line}"]`);
  const it = _ds && _ds.items && _ds.items.find(x => x.line === line);
  if (!box || !it) return;
  box.outerHTML = dsEventsBox(it);
  if (focusAdd) document.querySelector(`#dsResult .ds-evs[data-line="${line}"] .ds-ev-add`)?.focus();
}

function dsAddEvent(line, id) {
  const ids = _ds.picks.get(line) || [];
  if (!ids.includes(id)) _ds.picks.set(line, [...ids, id]);
  dsRedrawEvents(line, true);
}

function dsDropEvent(line, id) {
  _ds.picks.set(line, (_ds.picks.get(line) || []).filter(x => x !== id));
  dsRedrawEvents(line, true);
}

function dsInclude(line, on) {
  const it = _ds.items.find(x => x.line === line);
  if (!it) return;
  const keep = _ds.dec.get(line) || {};
  _ds.dec.set(line, on ? (it.status === 'new' ? { action: 'new', paid_in_full: keep.paid_in_full } : { action: 'update', deal_id: it.deal.id, paid_in_full: keep.paid_in_full }) : { action: 'skip', paid_in_full: keep.paid_in_full });
  dsRender();
}

function dsChoose(line, v) {
  const keep = _ds.dec.get(line) || {};
  _ds.dec.set(line, v === 'new' ? { action: 'new', paid_in_full: keep.paid_in_full } : v === 'skip' ? { action: 'skip' } : { action: 'update', deal_id: parseInt(v.slice(1), 10), paid_in_full: keep.paid_in_full });
  dsRender();
}

function dsPaidInFull(line, on) {
  const d = _ds.dec.get(line);
  if (d) { d.paid_in_full = on; dsRender(); }
}

function dsToApply() {
  if (!_ds || !_ds.items) return 0;
  return _ds.items.filter(it => { const d = _ds.dec.get(it.line); return d && d.action !== 'skip' && it.status !== 'same'; }).length;
}

function dsRender() {
  const body = document.getElementById('dsResult');
  const drop = document.getElementById('dsDrop');
  const btn = document.getElementById('dsApply');
  const note = document.getElementById('dsFootNote');
  const cancel = document.getElementById('dsCancel');
  if (!body || !_ds) return;
  document.getElementById('dsPick').style.display = _ds.done ? 'none' : '';
  drop.classList.toggle('is-busy', !!_ds.busy);
  drop.querySelector('h3').textContent = _ds.fileName ? _ds.fileName : 'Drop the deals spreadsheet here';
  drop.querySelector('p').textContent = _ds.fileName
    ? 'Choose another file to compare that one instead.'
    : 'Excel or CSV, with a heading row that has Company in it. Rows already here are matched to their deal, so nothing is added twice.';
  drop.querySelector('.btn').textContent = _ds.fileName ? 'Choose another' : 'Choose file';
  cancel.textContent = _ds.done ? 'Close' : 'Cancel';

  if (_ds.done) {
    const d = _ds.done;
    const bits = [d.added && `${d.added} deal${d.added === 1 ? '' : 's'} added`, d.updated && `${d.updated} updated`, d.already && `${d.already} already here, not added again`].filter(Boolean);
    body.innerHTML = `<div class="ds-done">
      <h3>${bits.length ? esc(bits.join(' · ')) : 'Nothing was changed'}</h3>
      ${d.no_events ? `<p>${d.no_events === d.added ? (d.added === 1 ? 'The new deal has' : 'The new deals have') : (d.no_events === 1 ? 'One new deal has' : d.no_events + ' new deals have')} no events yet. Open ${d.no_events === 1 ? 'it' : 'each one'} in the list to pick the events when you know them.</p>` : ''}
      ${d.errors && d.errors.length ? `<p class="ds-err">${d.errors.length} row${d.errors.length === 1 ? '' : 's'} could not be saved: ${d.errors.map(e => 'row ' + e.line + ' (' + esc(e.error) + ')').join(', ')}</p>` : ''}
    </div>`;
    btn.style.display = 'none'; note.textContent = '';
    return;
  }
  btn.style.display = '';
  if (_ds.busy) { body.innerHTML = `<p class="ds-quiet ds-busy">${esc(_ds.busy)}</p>`; btn.disabled = true; note.textContent = ''; return; }
  if (_ds.error) { body.innerHTML = `<div class="ds-warn ds-warn--err"><p>${esc(_ds.error)}</p></div>`; btn.disabled = true; note.textContent = ''; return; }
  if (!_ds.items) { body.innerHTML = ''; btn.disabled = true; note.textContent = 'Nothing is saved until you confirm.'; btn.textContent = 'Apply changes'; return; }

  const by = s => _ds.items.filter(it => it.status === s);
  const check = by('check'), add = by('new'), upd = by('update'), same = by('same');
  const tabs = _ds.book && _ds.book.SheetNames.length > 1
    ? `<label class="ds-tab"><span>Tab</span><select onchange="dsSetTab(this.value)">${_ds.book.SheetNames.map(n => `<option${n === _ds.tab ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : '';
  const chip = (n, label, mod) => `<span class="ds-chip${mod ? ' ds-chip--' + mod : ''}"><b>${n}</b> ${label}</span>`;
  const section = (title, hint, list) => list.length ? `<section class="ds-sec"><h3>${title}</h3>${hint ? `<p class="ds-hint">${hint}</p>` : ''}${list.map(dsItem).join('')}</section>` : '';
  body.innerHTML = `
    <div class="ds-sum">
      ${chip(add.length, 'to add')}${chip(upd.length, 'to update')}${check.length ? chip(check.length, 'to check', 'check') : ''}${chip(same.length, 'already up to date', 'quiet')}
      ${tabs}
    </div>
    ${section('Check these', 'A deal with this name is already here, but it is not certain it is the same one. Pick what each row is.', check)}
    ${section('New deals', 'Not in the tracker yet. They are added under ' + esc(_ds.year) + '. Pick the events each one is for if you know them, or leave it for later.', add)}
    ${section('Changes to deals already here', 'Only what the sheet fills in or corrects. A blank cell never clears anything.', upd)}
    ${same.length ? `<details class="ds-same"><summary>${same.length} row${same.length === 1 ? '' : 's'} already up to date</summary><p>${same.map(it => esc(it.deal.company)).join(', ')}</p></details>` : ''}
    ${!check.length && !add.length && !upd.length ? '<p class="ds-quiet">Everything in the sheet is already in the tracker.</p>' : ''}`;
  const n = dsToApply();
  btn.disabled = !n;
  btn.textContent = n ? `Apply ${n} change${n === 1 ? '' : 's'}` : 'Apply changes';
  note.textContent = n ? 'Nothing is saved until you click Apply.' : '';
}

async function dsApply() {
  if (!_ds || !_ds.items || _ds.busy) return;
  const decisions = [..._ds.dec.entries()].map(([line, d]) => ({ line, ...d, ...(d.action === 'new' ? { event_ids: _ds.picks.get(line) || [] } : {}) }));
  const btn = document.getElementById('dsApply');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    const res = await fetch('/api/deals/sheet/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year: _ds.year, rows: _ds.rows, decisions }) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not save');
    _ds.done = data;
    dsRender();
    showToast(`Deals updated from the spreadsheet${data.added ? ` · ${data.added} added` : ''}${data.updated ? ` · ${data.updated} updated` : ''}`, 'success');
    loadDeals();
  } catch (e) {
    showToast('Could not save: ' + e.message, 'error');
    dsRender();
  }
}

function dsDrag(e, over) {
  e.preventDefault();
  document.getElementById('dsDrop').classList.toggle('is-over', over);
}
function dsDropFile(e) {
  dsDrag(e, false);
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) dsPickFile({ files: [f] });
}

let _portfolioEvents = [];
let _portfolioYear   = new Date().getFullYear();

async function loadEmployeePortfolio() {
  const page = document.getElementById('page-portfolio');
  if (!page) return;
  page.innerHTML = '<div class="skeleton" style="height:300px;border-radius:6px;margin:24px"></div>';
  try {
    const res = await fetch('/api/employee/portfolio');
    _portfolioEvents = res.ok ? await res.json() : [];
    renderPortfolioPage();
  } catch(e) {
    page.innerHTML = '<div style="padding:24px"><div class="alert alert-error">Failed to load portfolio: ' + e.message + '</div></div>';
  }
}

function renderPortfolioPage() {
  const page = document.getElementById('page-portfolio');
  if (!page) return;

  const eventYears = new Set(_portfolioEvents.map(e => e.event_date ? new Date(e.event_date).getFullYear() : null).filter(Boolean));
  const curYear = new Date().getFullYear();
  [2025, 2026, 2027, 2028].forEach(y => eventYears.add(y));
  const years = [...eventYears].sort((a,b) => b-a);
  if (!years.includes(_portfolioYear)) _portfolioYear = curYear;

  const filtered = _portfolioEvents.filter(e => {
    if (!e.event_date) return false;
    return new Date(e.event_date).getFullYear() === _portfolioYear;
  });
  const undated  = _portfolioYear === curYear ? _portfolioEvents.filter(e => !e.event_date) : [];

  const yearTabs = years.map(y =>
    `<button onclick="portfolioSetYear(${y})" style="padding:6px 16px;border-radius:6px;border:1px solid ${y===_portfolioYear?'var(--accent)':'var(--border)'};background:${y===_portfolioYear?'var(--accent)':'transparent'};color:${y===_portfolioYear?'#fff':'var(--muted)'};font:600 12px/1 var(--font-mono);cursor:pointer">${y}</button>`
  ).join('');

  const evtCard = (r) => {
    const dateStr = r.event_date ? new Date(r.event_date).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}) : 'No date';
    const byAdmin = r.added_by === 'admin';
    return `<div class="card" style="margin-bottom:10px;padding:16px 20px;display:flex;align-items:center;gap:16px">
      <div style="flex:1;min-width:0">
        <div style="font:700 14px/1 var(--font-sans);color:var(--text)">${esc(r.event_name)}</div>
        <div style="font:500 11px/1.5 var(--font-mono);color:var(--muted);margin-top:4px">${dateStr}${byAdmin?' · <span style="color:#f59e0b">allocated by admin</span>':''}</div>
        ${r.notes ? `<div style="font:500 11px/1.4 var(--font-mono);color:var(--text-2);margin-top:6px;border-top:1px solid var(--border);padding-top:6px">${esc(r.notes)}</div>` : ''}
      </div>
      ${!byAdmin ? `<button class="btn btn-ghost btn-sm" onclick="deleteEmployeePortfolioEvent(${r.id})" style="color:var(--danger);flex-shrink:0">×</button>` : ''}
    </div>`;
  };

  const allCards = [...filtered, ...undated].map(evtCard).join('');

  page.innerHTML = `
    <div style="padding:24px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
        <div>
          <h2 style="font:700 20px/1 var(--font-sans);color:var(--text);margin:0">My portfolio</h2>
          <div style="font:500 11px/1 var(--font-mono);color:var(--muted);margin-top:6px">${_portfolioEvents.length} event${_portfolioEvents.length!==1?'s':''} total</div>
        </div>
        <button class="btn btn-primary" onclick="openAddPortfolioEvent()">+ Add event</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:20px">${yearTabs}</div>
      ${allCards || `<div style="text-align:center;padding:40px 20px;color:var(--muted);font:500 12px/1.6 var(--font-mono)">No events in ${_portfolioYear}.<br>Click <strong>+ Add event</strong> to log one.</div>`}
    </div>
    <!-- Add Event Modal -->
    <div id="portfolioModal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:1000;align-items:center;justify-content:center">
      <div style="background:var(--surface-2);border:1px solid var(--border);border-radius:6px;padding:28px;width:100%;max-width:440px;margin:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px">
          <h3 style="font:700 16px/1 var(--font-sans);color:var(--text);margin:0">Add portfolio event</h3>
          <button onclick="closePortfolioModal()" style="background:none;border:none;color:var(--muted);font-size:18px;cursor:pointer;padding:0">✕</button>
        </div>
        <div class="form-group" style="margin-bottom:14px">
          <label class="form-label">Event name *</label>
          <input id="pfEventName" class="form-control" type="text" placeholder="e.g. CFO NYC 2026">
        </div>
        <div class="form-group" style="margin-bottom:14px">
          <label class="form-label">Event date</label>
          <input id="pfEventDate" class="form-control" type="date">
        </div>
        <div class="form-group" style="margin-bottom:20px">
          <label class="form-label">Notes (optional)</label>
          <textarea id="pfNotes" class="form-control" rows="3" placeholder="Any additional details..."></textarea>
        </div>
        <div style="display:flex;gap:10px;justify-content:flex-end">
          <button class="btn btn-ghost" onclick="closePortfolioModal()">Cancel</button>
          <button class="btn btn-primary" onclick="saveEmpPortfolioEvent()">Save event</button>
        </div>
      </div>
    </div>`;
}

function portfolioSetYear(y) {
  _portfolioYear = y;
  renderPortfolioPage();
}

function openAddPortfolioEvent() {
  document.getElementById('pfEventName').value = '';
  document.getElementById('pfEventDate').value = '';
  document.getElementById('pfNotes').value = '';
  document.getElementById('portfolioModal').style.display = 'flex';
}

function closePortfolioModal() {
  document.getElementById('portfolioModal').style.display = 'none';
}

async function saveEmpPortfolioEvent() {
  const name  = document.getElementById('pfEventName').value.trim();
  const date  = document.getElementById('pfEventDate').value;
  const notes = document.getElementById('pfNotes').value.trim();
  if (!name) { alert('Please enter an event name'); return; }
  const res = await fetch('/api/employee/portfolio', {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ event_name: name, event_date: date || null, notes })
  });
  if (res.ok) {
    closePortfolioModal();
    await loadEmployeePortfolio();
  } else {
    const err = await res.json();
    alert('Error: ' + (err.error || 'Failed to save'));
  }
}

async function deleteEmployeePortfolioEvent(id) {
  if (!confirm('Remove this event from your portfolio?')) return;
  const res = await fetch('/api/employee/portfolio/' + id, { method: 'DELETE' });
  if (res.ok) await loadEmployeePortfolio();
}

let empCalYear  = new Date().getFullYear();
let empCalMonth = new Date().getMonth() + 1;

// The "Request time off" window. It lives at the end of the page (so it covers everything)
// and is made the first time it is wanted: from the calendar, or from Home.
function empEnsureRequestModal() {
  if (document.getElementById('empDayOffModal')) return;
  const m = document.createElement('div');
  m.className = 'modal-overlay';
  m.id = 'empDayOffModal';
  m.innerHTML = `<div class="modal stf-modal" role="dialog" aria-modal="true" aria-labelledby="empReqTitle">
      <div class="stf-sheet-grip" aria-hidden="true"></div>
      <div class="stf-sheet-head"><h2 id="empReqTitle">Request time off</h2><button type="button" class="stf-sheet-x" aria-label="Close" onclick="closeModal('empDayOffModal')">${SP_ICON.x}</button></div>
      <form class="stf-form stf-request" onsubmit="event.preventDefault();submitEmpDayOff()">
        <div class="stf-form-pair is-two">
          <div><label for="empDayOffDate">From</label><input class="form-control" type="date" id="empDayOffDate" onchange="empDayOffSyncEnd();empRequestPreview()"></div>
          <div><label for="empDayOffEndDate">To</label><input class="form-control" type="date" id="empDayOffEndDate" onchange="empRequestPreview()"></div>
        </div>
        <label for="empDayOffType">Full or half days</label>
        <select class="form-control" id="empDayOffType" onchange="empRequestPreview()"><option value="1">Full days</option><option value="0.5">Half days</option></select>
        <div id="empReqPreview" class="hr-preview" aria-live="polite"></div>
        <label for="empDayOffReason">Reason <span>(the office sees this)</span></label>
        <textarea id="empDayOffReason" class="form-control" rows="3" maxlength="500" placeholder="e.g. Annual leave, medical appointment"></textarea>
        <button type="submit" class="btn btn-primary" id="empReqSubmit">Submit request</button>
      </form>
    </div>`;
  m.addEventListener('click', function(e) { if (e.target === m) closeModal('empDayOffModal'); });
  document.body.appendChild(m);
}

// ─── STAFF PORTAL: Calendar ──────────────────────────────────────────────────
// One month at a time. A day says what it is with a mark, not with tiny writing: their own
// time off is filled in blue, a request still waiting is outlined, a bank holiday is shaded,
// and a dot means someone else is away. Tapping a day says what is on it and offers to ask
// for it off. Beside the month (under it on a phone): their requests, and who is away soon.
let _empCalSeq = 0;
async function loadEmployeeCalendar() {
  const page = document.getElementById('page-calendar');
  if (!page) return;
  let container = document.getElementById('empCalContainer');
  if (!container) {
    page.innerHTML = '<div id="empCalContainer"></div>';
    container = document.getElementById('empCalContainer');
  }
  empEnsureRequestModal();
  if (!container.querySelector('.stf-cal')) container.innerHTML = '<div class="skeleton" style="height:400px;border-radius:4px"></div>';
  const seq = ++_empCalSeq;

  try {
    const [requestsRes, teamRes, upcomingRes, groupsRes, bhMap] = await Promise.all([
      fetch('/api/employee/day-off-requests'),
      fetch('/api/calendar?year=' + empCalYear + '&month=' + empCalMonth),
      fetch('/api/employee/upcoming?days=60'),
      fetch('/api/employee/holiday-requests'),
      empBankHolidays(empCalYear)
    ]);
    const allRequests = requestsRes.ok ? await requestsRes.json() : [];
    const reqGroups = groupsRes.ok ? await groupsRes.json() : [];
    const teamRecords = teamRes.ok ? await teamRes.json() : [];
    const upcomingData = upcomingRes.ok ? await upcomingRes.json() : { dayOffs: [], reminders: [] };
    if (seq !== _empCalSeq) return; // a newer month was asked for while this one loaded
    window._empReqGroups = {}; window._empReqByDate = {};
    reqGroups.forEach(g => { window._empReqGroups[g.key] = g; g.dates.forEach(d => { window._empReqByDate[d] = g; }); });
    window._empBH = bhMap;

    // Their own requests this month: date → request
    const monthPrefix = empCalYear + '-' + String(empCalMonth).padStart(2, '0');
    const myMap = {};
    allRequests.filter(r => (r.request_date || '').startsWith(monthPrefix)).forEach(r => { myMap[r.request_date.slice(0, 10)] = r; });

    // Everyone else's days off: date → [names]
    const teamMap = {};
    const myEmpId = String((window.currentUser || {}).employee_id || '');
    (Array.isArray(teamRecords) ? teamRecords : []).forEach(r => {
      if (String(r.employee_id) === myEmpId || !(parseFloat(r.is_day_off) > 0)) return;
      const d = (r.record_date || '').slice(0, 10);
      if (!d.startsWith(monthPrefix)) return;
      const name = r.employee_name || r.name || 'Someone';
      if (!(teamMap[d] = teamMap[d] || []).find(n => n.full === name)) teamMap[d].push({ full: name, first: name.split(' ')[0] });
    });

    const now = new Date(), todayStr = now.toLocaleDateString('en-CA');
    window._empCalMyMap = myMap; window._empCalTeamMap = teamMap; window._empCalTodayStr = todayStr;
    const thisMonth = empCalYear === now.getFullYear() && empCalMonth === now.getMonth() + 1;

    // The month
    const daysInMonth = new Date(empCalYear, empCalMonth, 0).getDate();
    const startDow = (new Date(empCalYear, empCalMonth - 1, 1).getDay() + 6) % 7; // Monday first
    const cells = [];
    for (let i = 0; i < startDow; i++) cells.push('<span class="stf-day is-blank" aria-hidden="true"></span>');
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = monthPrefix + '-' + String(d).padStart(2, '0');
      const rec = myMap[dateStr], team = teamMap[dateStr] || [], status = rec ? rec.status : '';
      const half = rec && parseFloat(rec.is_day_off) === 0.5;
      const weekend = (startDow + d - 1) % 7 >= 5, bh = bhMap.get(dateStr) || '';
      const cls = ['stf-day', 'emp-cal-day'];
      if (dateStr === todayStr) cls.push('is-today');
      if (dateStr < todayStr) cls.push('is-past');
      if (weekend) cls.push('is-weekend');
      if (bh) cls.push('is-bh');
      if (status === 'approved') cls.push('is-mine'); else if (status === 'pending') cls.push('is-wait'); else if (status === 'declined') cls.push('is-declined');
      const tag = status === 'approved' ? (half ? 'Half day' : 'Off') : status === 'pending' ? 'Waiting' : status === 'declined' ? 'Declined' : bh;
      const said = [new Date(dateStr + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }),
        dateStr === todayStr ? 'today' : '', bh ? 'bank holiday: ' + bh : '',
        status === 'approved' ? 'your time off' : status === 'pending' ? 'your request, waiting for approval' : status === 'declined' ? 'your request was declined' : '',
        team.length ? 'away: ' + team.map(n => n.full).join(', ') : ''].filter(Boolean).join(', ');
      cells.push(`<button type="button" class="${cls.join(' ')}" data-date="${dateStr}" aria-label="${esc(said)}" onpointerdown="empDayPointerDown(event,'${dateStr}')" onmouseenter="empDayMouseEnter('${dateStr}')" onclick="empDayTap(event,'${dateStr}')">
        <b>${d}</b>${tag ? `<i class="stf-day-tag">${esc(tag)}</i>` : ''}
        ${team.length ? `<span class="stf-day-away">${team.slice(0, 3).map(n => `<em>${esc(n.first)}</em>`).join('')}${team.length > 3 ? `<em class="is-more">+${team.length - 3}</em>` : ''}</span>` : ''}
      </button>`);
    }

    // Who is away soon, and dates from the office
    const until = spISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 60));
    const soon = spAwayItems(upcomingData.dayOffs, todayStr, until);
    (upcomingData.reminders || []).forEach(r => { const d = String(r.virtual_date || '').slice(0, 10); if (d >= todayStr && d <= until) soon.push({ date: d, title: r.title, sub: 'From the office', cls: 'is-office' }); });
    soon.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));

    container.innerHTML = `<div class="stf-cal">
      <div class="stf-cal-bar">
        <div class="stf-cal-nav">
          <button type="button" class="stf-icon-btn is-prev" onclick="empCalPrev()" aria-label="Previous month">${SP_ICON.chev}</button>
          <h2 aria-live="polite">${MONTHS[empCalMonth]} ${empCalYear}</h2>
          <button type="button" class="stf-icon-btn" onclick="empCalNext()" aria-label="Next month">${SP_ICON.chev}</button>
        </div>
        ${thisMonth ? '' : '<button type="button" class="btn btn-ghost stf-cal-today" onclick="empCalToday()">Today</button>'}
        <button type="button" class="btn btn-primary stf-cal-ask" onclick="openEmpDayOffModal()">Request time off</button>
      </div>
      <div class="stf-cal-cols">
        <section class="stf-card stf-cal-card">
          <div class="stf-week" aria-hidden="true">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(w => `<span>${w}</span>`).join('')}</div>
          <div class="stf-month">${cells.join('')}</div>
          <ul class="stf-cal-key">
            <li><i class="is-mine"></i>Your time off</li><li><i class="is-wait"></i>Waiting for approval</li>
            <li><i class="is-bh"></i>Bank holiday</li><li><i class="is-away"></i>Someone is away</li>
          </ul>
          <p class="stf-none stf-cal-hint"><span class="stf-by-mouse">Click a date to see what is on it or to ask for it off. Drag across several to ask for them all at once.</span><span class="stf-by-touch">Tap a date to see what is on it or to ask for it off.</span> Weekends and bank holidays never count against your allowance.</p>
        </section>
        <div class="stf-cal-side">
          ${empRequestsCard(reqGroups)}
          <section class="stf-card stf-soon">
            <div class="stf-card-top"><h2>Who is away</h2><span class="stf-card-tag">Next 60 days</span></div>
            ${soon.length ? `<ul class="stf-list">${soon.slice(0, 8).map(x => `<li class="${x.cls}">${spDateTile(x.date)}<div><b>${esc(x.title)}</b><small>${esc(x.sub)}</small></div></li>`).join('')}</ul>${soon.length > 8 ? `<p class="stf-none stf-more">and ${soon.length - 8} more after that.</p>` : ''}`
              : '<p class="stf-none">Nobody else is away in the next 60 days.</p>'}
          </section>
        </div>
      </div>
    </div>`;
  } catch (e) {
    container.innerHTML = '<div class="alert alert-error">The calendar did not load: ' + esc(e.message) + '</div>';
  }
}

// What is on one day, and what can be done about it
function empDayClick(dateStr) {
  const rec = (window._empCalMyMap || {})[dateStr], team = (window._empCalTeamMap || {})[dateStr] || [];
  const todayStr = window._empCalTodayStr || new Date().toLocaleDateString('en-CA');
  const status = rec ? rec.status : '', isPast = dateStr < todayStr;
  const dt = new Date(dateStr + 'T12:00:00');
  const bhName = (window._empBH && window._empBH.get(dateStr)) || '';
  const weekend = dt.getDay() === 0 || dt.getDay() === 6, nonWorking = !!bhName || weekend;
  const grp = (window._empReqByDate || {})[dateStr];
  let body = '';
  if (bhName) body += `<p class="stf-flag is-plain"><span><b>Bank holiday: ${esc(bhName)}.</b> It is not counted against your allowance.</span></p>`;
  else if (weekend) body += '<p class="stf-flag is-plain"><span><b>Weekend.</b> It is not counted against your allowance.</span></p>';
  if (rec) {
    const words = status === 'approved' ? 'Your time off is approved' : status === 'pending' ? 'Your request is waiting for approval' : 'Your request was declined';
    body += `<div class="stf-dayreq is-${esc(status)}"><b>${words}</b><small>${parseFloat(rec.is_day_off) === 0.5 ? 'Half day' : 'Full day'}${rec.reason ? ' · ' + esc(rec.reason) : ''}</small>
      ${status === 'declined' && rec.decline_reason ? `<small class="is-why">Why: ${esc(rec.decline_reason)}</small>` : ''}
      ${grp && grp.dates.length > 1 ? `<small>Part of your request for ${empShort(grp.dates[0])} to ${empShort(grp.dates[grp.dates.length - 1])}.</small>` : ''}</div>`;
  }
  if (team.length) body += `<h3 class="stf-sub">Away that day</h3><ul class="stf-people">${team.map(n => `<li><span class="stf-avatar">${esc(empInitials(n.full))}</span><div><b>${esc(n.full)}</b></div></li>`).join('')}</ul>`;
  if (!rec && !team.length && !nonWorking) body += `<p class="stf-none">${isPast ? 'Nothing was booked on this day.' : 'Nothing is booked on this day yet.'}</p>`;
  let actions = '';
  if (!isPast && !rec && !nonWorking) actions = `<button type="button" class="btn btn-primary" onclick="closeEmpDayModal();openEmpDayOffModalDate('${dateStr}')">Ask for this day off</button>`;
  else if (status === 'pending' && grp && grp.can_edit) actions = `<button type="button" class="btn btn-ghost" onclick="closeEmpDayModal();editEmpRequest('${grp.key}')">Edit request</button><button type="button" class="btn btn-ghost is-danger" onclick="closeEmpDayModal();cancelEmpRequest('${grp.key}')">Cancel request</button>`;
  else if (status === 'pending') actions = `<button type="button" class="btn btn-ghost is-danger" onclick="closeEmpDayModal();cancelEmpDayOff('${dateStr}')">Cancel my request</button>`;
  spSheet('day', dt.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), `<div class="stf-dayinfo">${body}</div>${actions ? `<div class="stf-card-actions">${actions}</div>` : ''}`);
}
function closeEmpDayModal() { spCloseSheet(); }

function empCalPrev() { empCalMonth--; if (empCalMonth < 1) { empCalMonth = 12; empCalYear--; } loadEmployeeCalendar(); }
function empCalNext() { empCalMonth++; if (empCalMonth > 12) { empCalMonth = 1; empCalYear++; } loadEmployeeCalendar(); }
function empCalToday() { const n = new Date(); empCalYear = n.getFullYear(); empCalMonth = n.getMonth() + 1; loadEmployeeCalendar(); }

// ─── Time-off requests (staff portal) ────────────────────────────────────────
// A request is a date range. The server books only its working days (no
// weekends, no bank holidays), and a request can be edited or cancelled while
// it is still pending. The preview below shows exactly what will be booked.
let _empReqEditKey = null, _empPrevTimer = null, _empPrevSeq = 0, _empPrev = null;
const _empBHCache = {};

async function empBankHolidays(year) {
  if (_empBHCache[year]) return _empBHCache[year];
  let list = [];
  try { const r = await fetch('/api/employee/bank-holidays?year=' + year); if (r.ok) list = await r.json(); } catch {}
  const map = new Map(list.map(h => [h.date, h.name]));
  _empBHCache[year] = map;
  return map;
}

function empOpenRequestModal(start, end, opts = {}) {
  empEnsureRequestModal();
  _empReqEditKey = opts.key || null;
  document.getElementById('empReqTitle').textContent = opts.key ? 'Edit request' : 'Request time off';
  document.getElementById('empReqSubmit').textContent = opts.key ? 'Save changes' : 'Submit request';
  document.getElementById('empDayOffDate').value = start;
  document.getElementById('empDayOffEndDate').value = end || start;
  document.getElementById('empDayOffType').value = String(opts.type || 1);
  document.getElementById('empDayOffReason').value = opts.reason || '';
  openModal('empDayOffModal');
  empRequestPreview();
}
function openEmpDayOffModal() { const d = new Date().toLocaleDateString('en-CA'); empOpenRequestModal(d, d); }
function openEmpDayOffModalDate(date) { empOpenRequestModal(date, date); }
function openEmpDayOffModalRange(startDate, endDate) { empOpenRequestModal(startDate, endDate); }
function editEmpRequest(key) {
  const g = (window._empReqGroups || {})[key];
  if (!g) return;
  empOpenRequestModal(g.start, g.end, { key, type: g.is_day_off, reason: g.reason });
}

const empShort = d => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const empDays = n => n + ' day' + (n === 1 ? '' : 's');

function empRequestPreview() {
  clearTimeout(_empPrevTimer);
  const box = document.getElementById('empReqPreview');
  const btn = document.getElementById('empReqSubmit');
  const start = document.getElementById('empDayOffDate').value;
  const end = document.getElementById('empDayOffEndDate').value || start;
  const type = document.getElementById('empDayOffType').value;
  _empPrev = null;
  if (!start) { box.innerHTML = '<span class="hr-muted">Choose your dates.</span>'; btn.disabled = true; return; }
  box.innerHTML = '<span class="hr-muted">Checking your dates…</span>';
  btn.disabled = true;
  _empPrevTimer = setTimeout(async () => {
    const seq = ++_empPrevSeq;
    const params = new URLSearchParams({ start, end, is_day_off: type });
    if (_empReqEditKey) params.set('exclude', _empReqEditKey);
    let res, d;
    try { res = await fetch('/api/employee/holiday-preview?' + params); d = await res.json(); } catch { res = null; }
    if (seq !== _empPrevSeq) return;
    if (!res || !res.ok) { box.innerHTML = '<div class="hr-warn">' + esc((d && d.error) || 'Could not check those dates') + '</div>'; return; }
    _empPrev = d;
    const a = d.allowance;
    const after = a.remaining - d.days;
    let html = d.working_days.length
      ? '<div class="hr-big">' + empDays(d.days) + (parseFloat(type) === 0.5 ? ' <span class="hr-muted">(half days)</span>' : '') + '</div>' +
        '<div class="hr-muted">' + empShort(d.working_days[0]) + (d.working_days.length > 1 ? ' → ' + empShort(d.working_days[d.working_days.length - 1]) : '') + '</div>'
      : '<div class="hr-warn">Those dates are all weekends or bank holidays, so there is nothing to book.</div>';
    if (d.skipped.length) {
      html += '<div class="hr-skip"><span class="hr-muted">Not counted:</span> ' + d.skipped.map(x =>
        '<span class="hr-chip' + (x.bank_holiday ? ' hr-chip--bh' : '') + '">' + empShort(x.date) + ' · ' + esc(x.reason) + '</span>').join('') + '</div>';
    }
    if (d.working_days.length) {
      html += '<div class="hr-allow">' + a.year + ' allowance: <b>' + a.allowed + '</b> · used ' + a.used + ' · pending ' + a.pending +
        ' · <b class="' + (after < 0 ? 'hr-neg' : '') + '">' + (after < 0 ? 'over by ' + (-after) : after + ' left after this') + '</b></div>';
      if (after < 0) html += '<div class="hr-warn">This goes over your allowance by ' + (-after) + ' day' + (after === -1 ? '' : 's') + '. Extra days can be deducted from your pay.</div>';
    }
    if (d.spans_years) html += '<div class="hr-muted">This spans two years; the allowance shown is for ' + a.year + '.</div>';
    if (d.clashes.length) html += '<div class="hr-warn">You already have time off booked on ' + d.clashes.slice(0, 4).map(empShort).join(', ') + (d.clashes.length > 4 ? '…' : '') + '.</div>';
    box.innerHTML = html;
    btn.disabled = !d.working_days.length || d.clashes.length > 0;
  }, 250);
}

function empDayOffSyncEnd() {
  const start = document.getElementById('empDayOffDate').value;
  const endEl = document.getElementById('empDayOffEndDate');
  if (start && (!endEl.value || endEl.value < start)) endEl.value = start;
}
function empDateRange(start, end) {
  const dates = [];
  let d = new Date(start + 'T12:00:00');
  const last = new Date(end + 'T12:00:00');
  while (d <= last) {
    dates.push(d.toISOString().slice(0,10));
    d.setDate(d.getDate() + 1);
  }
  return dates;
}

async function submitEmpDayOff() {
  const start = document.getElementById('empDayOffDate').value;
  const end = document.getElementById('empDayOffEndDate').value || start;
  const is_day_off = document.getElementById('empDayOffType').value;
  const reason = (document.getElementById('empDayOffReason').value || '').trim();
  if (!start) return showToast('Please select a date', 'error');
  if (!reason) return showToast('Please add a reason for your request', 'error');
  const editing = !!_empReqEditKey;
  const btn = document.getElementById('empReqSubmit');
  btn.disabled = true;
  const res = await fetch('/api/employee/holiday-requests' + (editing ? '/' + _empReqEditKey : ''), {
    method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ start, end: end >= start ? end : start, is_day_off, reason })
  }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  btn.disabled = false;
  if (!res || !res.ok) { showToast(data.error || 'Request failed', 'error'); return; }
  closeModal('empDayOffModal');
  const skipped = (data.skipped || []).length;
  showToast((editing ? 'Request updated: ' : 'Request sent: ') + empDays(data.days) +
    (skipped ? ` (${skipped} weekend/bank-holiday day${skipped === 1 ? '' : 's'} not counted)` : ''), 'success');
  loadEmployeeCalendar();
  if (document.getElementById('page-dashboard')?.classList.contains('active')) loadEmployeeDashboard(window.currentUser);
}

// "My Requests": every request, with edit and cancel while it is still pending
function empRequestsCard(groups) {
  const todayStr = new Date().toLocaleDateString('en-CA');
  const label = { pending: 'Waiting', approved: 'Approved', declined: 'Declined', mixed: 'Part approved' };
  const open = groups.filter(g => (g.status === 'pending' || g.status === 'mixed') && g.end >= todayStr).length;
  const rows = groups.slice(0, 30).map(g => {
    const past = g.end < todayStr;
    const range = g.start === g.end ? empShort(g.start) : empShort(g.start) + ' to ' + empShort(g.end);
    const year = g.start.slice(0, 4) !== String(new Date().getFullYear()) ? ' ' + g.start.slice(0, 4) : '';
    let note = '';
    if (g.status === 'declined') note = `<small class="is-why">Declined${g.decline_reason ? ': ' + esc(g.decline_reason) : ''}</small>`;
    else if (g.status === 'approved' && !past) note = '<small>To change it, ask your manager.</small>';
    else if (g.status === 'mixed') note = '<small>Some days are already approved, so this can no longer be edited. You can still cancel the days that are waiting.</small>';
    return `<li class="stf-req hr-req is-${g.status}${past ? ' is-past' : ''}">
      <div class="stf-req-main"><b>${range}${year}</b><span class="hr-badge hr-badge--${g.status}">${label[g.status] || esc(g.status)}</span>
        <small>${empDays(g.days)}${g.is_day_off === 0.5 ? ' (half days)' : ''}${g.reason ? ' · ' + esc(g.reason) : ''}</small>${note}</div>
      ${g.can_edit || g.can_cancel ? `<div class="stf-req-actions">${g.can_edit ? `<button type="button" class="btn btn-ghost btn-sm" onclick="editEmpRequest('${g.key}')">Edit</button>` : ''}${g.can_cancel ? `<button type="button" class="btn btn-ghost btn-sm hr-cancel is-danger" onclick="cancelEmpRequest('${g.key}')">Cancel</button>` : ''}</div>` : ''}
    </li>`;
  }).join('');
  return `<section class="stf-card stf-reqs">
    <div class="stf-card-top"><h2>My requests</h2><span class="stf-card-tag">${open ? open + ' waiting' : groups.length ? groups.length + ' in all' : ''}</span></div>
    ${rows ? `<ul class="stf-req-list">${rows}</ul>` : '<p class="stf-none">You have not asked for any time off yet. Choose a date in the calendar to start.</p>'}
  </section>`;
}

async function cancelEmpRequest(key) {
  const g = (window._empReqGroups || {})[key];
  const what = g ? (g.start === g.end ? empShort(g.start) : empShort(g.start) + ' to ' + empShort(g.end)) : 'this request';
  if (!await showConfirm('Cancel your request for ' + what + '? You can always make a new one.')) return;
  const res = await fetch('/api/employee/holiday-requests/' + key, { method: 'DELETE' }).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  if (!res || !res.ok) { showToast(data.error || 'Could not cancel', 'error'); return; }
  showToast('Request cancelled', 'success');
  loadEmployeeCalendar();
}

// ─── Calendar: choosing days ────────────────────────────────────────────────
// With a mouse: click a day, or press on one and drag to another to ask for the whole stretch.
// With a finger: a tap, and nothing else. A finger that starts on the calendar is usually
// scrolling the page, and must never open a window at the end of the scroll.
let _empDragAnchor = null, _empDragCurrent = null, _empDragActive = false, _empDragListenersBound = false, _empPointer = '';

function empDayPointerDown(e, dateStr) {
  _empPointer = e.pointerType || 'mouse';
  if (_empPointer !== 'mouse' || e.button !== 0) return;
  _empDragAnchor = dateStr; _empDragCurrent = dateStr; _empDragActive = true;
  empUpdateDragHighlight();
  if (!_empDragListenersBound) {
    _empDragListenersBound = true;
    document.addEventListener('mouseup', empDragFinish);
  }
}
// A tap with a finger or a pen, or Enter on the keyboard. (A mouse click is finished by the drag code.)
function empDayTap(e, dateStr) {
  if (_empPointer === 'mouse' && e.detail !== 0) return;
  empDayClick(dateStr);
}
function empDayMouseEnter(dateStr) {
  if (!_empDragActive) return;
  _empDragCurrent = dateStr;
  empUpdateDragHighlight();
}
function empUpdateDragHighlight() {
  if (!_empDragActive || !_empDragAnchor || !_empDragCurrent) return;
  const a = _empDragAnchor < _empDragCurrent ? _empDragAnchor : _empDragCurrent;
  const b = _empDragAnchor < _empDragCurrent ? _empDragCurrent : _empDragAnchor;
  document.querySelectorAll('.emp-cal-day').forEach(el => {
    const d = el.dataset.date;
    el.classList.toggle('emp-cal-day-dragsel', !!d && d >= a && d <= b);
  });
}
function empDragFinish() {
  if (!_empDragActive) return;
  _empDragActive = false;
  document.querySelectorAll('.emp-cal-day-dragsel').forEach(el => el.classList.remove('emp-cal-day-dragsel'));
  const a = _empDragAnchor, b = _empDragCurrent;
  _empDragAnchor = null; _empDragCurrent = null;
  if (!a) return;
  if (a === b) { empDayClick(a); return; }
  const start = a < b ? a : b, end = a < b ? b : a;
  openEmpDayOffModalRange(start, end);
}

async function cancelEmpDayOff(date) {
  const grp = (window._empReqByDate || {})[date];
  if (grp && grp.can_cancel) return cancelEmpRequest(grp.key);
  if (!await showConfirm('Cancel your pending day off request for ' + date + '?')) return;
  const res = await fetch('/api/employee/day-off/' + date, { method:'DELETE' });
  if (res.ok) { showToast('Request cancelled', 'success'); loadEmployeeCalendar(); }
  else showToast('Failed to cancel', 'error');
}

function openSetPinModal(empId, empName) {
  // simple prompt approach
  const pin = prompt('Set portal PIN for ' + empName + ' (min 4 characters):');
  if (!pin || pin.length < 4) { showToast('PIN must be at least 4 characters', 'error'); return; }
  fetch('/api/employees/' + empId + '/portal-pin', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin })
  }).then(r => r.json()).then(d => {
    if (d.success) showToast('Portal PIN set for ' + empName, 'success');
    else showToast(d.error || 'Failed', 'error');
  });
}

// ─── MY DEALS (staff portal, sales team) ─────────────────────────────────────
// Sellers add the deals they sign. Each one lands in the main Deal Tracker
// under their name and the office is notified; the seller can change or
// withdraw it until the office invoices it, then follows it to paid here.
const MD_SYM = { GBP: '£', USD: '$', EUR: '€', AED: 'AED ', PHP: '₱' };
const MD_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
let _md = { deals: [], events: [], currencies: ['GBP'], canAdd: false, year: null, picked: new Set(), custom: false, pkgs: {} };

function mdMoney(n, cur) {
  const v = Number(n || 0);
  return (MD_SYM[cur] || cur + ' ') + v.toLocaleString('en-GB', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

// Where a deal is: with the office, invoiced, part paid, paid, or cancelled.
function mdStatus(d) {
  if (d.cancelled) return { key: 'cancelled', label: 'Cancelled', step: 0 };
  const expected = d.amount + (d.tax_vat || 0);
  if (d.paid_inc_vat > 0) return d.paid_inc_vat >= expected - 0.5
    ? { key: 'paid', label: 'Paid', step: 3 } : { key: 'part', label: 'Part paid', step: 2.5 };
  if (d.invoice_number || d.invoice_date) return { key: 'invoiced', label: 'Invoiced', step: 2 };
  return { key: 'submitted', label: 'With the office', step: 1 };
}

function mdYearOf(d) {
  if (d.fiscal_year) return parseInt(d.fiscal_year, 10);
  const m = (d.deal_month || '').match(/^(\d{2})/);
  return m ? 2000 + parseInt(m[1], 10) : new Date(d.created_at).getFullYear();
}

// Sales staff (or anyone who already has deals) get the My Deals page.
async function mdCheckAccess() {
  try {
    const res = await fetch('/api/my-deals');
    if (!res.ok) return;
    const data = await res.json();
    mdTake(data);
    if (data.can_add || data.deals.length) document.querySelectorAll('.sales-only').forEach(el => el.classList.remove('hidden'));
  } catch {}
}

function mdTake(data) {
  _md.deals = data.deals || [];
  _md.events = data.events || [];
  _md.currencies = data.currencies || ['GBP'];
  _md.canAdd = !!data.can_add;
}

async function loadMyDealsPage() {
  const root = document.getElementById('mdRoot');
  if (!root) return;
  if (!_md.deals.length && !_md.events.length) root.innerHTML = '<div class="md-loading">Loading…</div>';
  try {
    const res = await fetch('/api/my-deals');
    if (!res.ok) throw new Error();
    mdTake(await res.json());
    mdRender();
  } catch { root.innerHTML = '<div class="md-loading">Could not load your deals.</div>'; }
}

function mdRender() {
  const root = document.getElementById('mdRoot');
  if (!root) return;
  const years = [...new Set(_md.deals.map(mdYearOf).concat(new Date().getFullYear() + (new Date().getMonth() >= 8 ? 1 : 0)))].sort((a, b) => b - a);
  if (!_md.year || !years.includes(_md.year)) _md.year = years[0];
  const list = _md.deals.filter(d => mdYearOf(d) === _md.year);
  const live = list.filter(d => !d.cancelled);

  // Totals per currency, shown side by side when a seller works in several.
  const sumBy = (rows, f) => {
    const m = {};
    rows.forEach(d => { const v = f(d); if (v) m[d.currency] = (m[d.currency] || 0) + v; });
    const parts = Object.entries(m).sort((a, b) => b[1] - a[1]).map(([c, v]) => mdMoney(v, c));
    return parts.length ? parts.join(' · ') : mdMoney(0, live[0]?.currency || 'GBP');
  };
  const signed = sumBy(live, d => d.amount);
  const paid = sumBy(live, d => d.paid_inc_vat || 0);
  const awaiting = sumBy(live.filter(d => mdStatus(d).key !== 'paid'), d => Math.max(0, d.amount + (d.tax_vat || 0) - (d.paid_inc_vat || 0)));
  const withOffice = live.filter(d => mdStatus(d).key === 'submitted').length;

  root.innerHTML = `
    <div class="md-head">
      <div class="emp-seg" role="group" aria-label="Programme year">
        ${years.map(y => `<button type="button" class="${y === _md.year ? 'active' : ''}" onclick="_md.year=${y};mdRender()">${y}</button>`).join('')}
      </div>
      ${_md.canAdd ? '<button class="btn btn-primary" onclick="mdOpen()">+ Add deal</button>' : ''}
    </div>

    <div class="md-tiles">
      <div class="md-tile"><span>Signed</span><strong>${signed}</strong><small>${live.length} deal${live.length === 1 ? '' : 's'}</small></div>
      <div class="md-tile"><span>Paid</span><strong>${paid}</strong><small>inc VAT</small></div>
      <div class="md-tile"><span>Still to come in</span><strong>${awaiting}</strong><small>inc VAT where invoiced</small></div>
      <div class="md-tile"><span>With the office</span><strong>${withOffice}</strong><small>waiting to be invoiced</small></div>
    </div>

    <div class="md-flow" aria-hidden="true">
      <span><i>1</i>You add the deal</span><b></b>
      <span><i>2</i>The office invoices it</span><b></b>
      <span><i>3</i>The client pays</span>
    </div>

    <div class="md-card">
      ${list.length ? `<table class="md-table">
        <thead><tr><th>Company</th><th>Events</th><th>Signed</th><th class="dt-r">Value</th><th>Status</th><th></th></tr></thead>
        <tbody>${list.map(mdRowHtml).join('')}</tbody>
      </table>` : `<div class="md-empty">
        <strong>No deals for ${_md.year} yet</strong>
        <span>${_md.canAdd ? 'Add a deal when it is signed. The office sees it in the Deal Tracker straight away.' : 'Deals you sell appear here.'}</span>
        ${_md.canAdd ? '<button class="btn btn-primary btn-sm" onclick="mdOpen()">+ Add your first deal</button>' : ''}
      </div>`}
    </div>`;
}

function mdRowHtml(d) {
  const s = mdStatus(d);
  const evs = d.events || [];
  const evTxt = evs.length ? esc(evs[0].event_name) + (evs.length > 1 ? ` <span class="md-more">+${evs.length - 1}</span>` : '') : '<span class="md-muted">—</span>';
  const pkg = evs.find(e => e.package_label)?.package_label;
  const pm = parseDealMonth(d.deal_month);
  const month = pm ? `${MD_MONTHS[pm.month - 1]} ${pm.year}` : (d.deal_month || '—');
  const paidLine = s.key === 'part' ? `<small>${mdMoney(d.paid_inc_vat, d.currency)} of ${mdMoney(d.amount + (d.tax_vat || 0), d.currency)} in</small>` : '';
  return `<tr class="md-row${d.locked ? ' is-locked' : ''}" ${d.locked ? `title="The office has invoiced this deal. Ask them if something needs changing."` : `onclick="mdOpen(${d.id})" tabindex="0" onkeydown="if(event.key==='Enter')mdOpen(${d.id})"`}>
    <td><span class="md-co">${esc(d.company)}</span>${d.contact_name ? `<small>${esc(d.contact_name)}</small>` : ''}</td>
    <td class="md-evs" title="${esc(evs.map(e => e.event_name).join(', '))}">${evTxt}${pkg ? `<small>${esc(pkg)}</small>` : ''}</td>
    <td class="md-when">${esc(month)}</td>
    <td class="dt-r md-val">${mdMoney(d.amount, d.currency)}${paidLine}</td>
    <td><span class="md-pill md-pill--${s.key}">${s.label}</span>${d.invoice_number ? `<small class="md-inv">${esc(d.invoice_number)}</small>` : ''}</td>
    <td class="md-act">${d.locked ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="Locked"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>' : '<span class="md-edit">Edit</span>'}</td>
  </tr>`;
}

function mdOpen(id) {
  const d = id ? _md.deals.find(x => x.id === id) : null;
  if (id && (!d || d.locked)) return;
  document.getElementById('mdEditId').value = d ? d.id : '';
  document.getElementById('mdModalTitle').textContent = d ? 'Edit deal' : 'Add a deal';
  document.getElementById('mdSaveBtn').textContent = d ? 'Save changes' : 'Add deal';
  document.getElementById('mdDeleteBtn').classList.toggle('hidden', !d);
  document.getElementById('mdCompany').value = d ? d.company : '';
  document.getElementById('mdContact').value = d ? d.contact_name : '';
  document.getElementById('mdAmount').value = d ? d.amount : '';
  document.getElementById('mdVat').value = d && d.tax_vat != null ? d.tax_vat : '';
  document.getElementById('mdNotes').value = d ? d.notes : '';
  // A saved deal with different amounts or packages per event reopens in
  // custom split; one package on an even split fills the Package field.
  const evs = d ? (d.events || []) : [];
  const share = evs.length ? d.amount / evs.length : 0;
  const label0 = evs[0] ? (evs[0].package_label || '') : '';
  _md.custom = evs.length > 1 && !evs.every(e => (e.package_label || '') === label0 && Math.abs((parseFloat(e.allocated_amount) || 0) - share) <= 0.011);
  _md.pkgs = {};
  evs.forEach(e => { _md.pkgs[e.event_id] = { amount: parseFloat(e.allocated_amount) || 0, label: e.package_label || '' }; });
  document.getElementById('mdPackage').value = _md.custom ? '' : label0;
  document.getElementById('mdCurrency').innerHTML = _md.currencies.map(c => `<option value="${c}">${(MD_SYM[c] || '').trim() && MD_SYM[c].trim() !== c ? MD_SYM[c] + ' ' : ''}${c}</option>`).join('');
  document.getElementById('mdCurrency').value = d ? d.currency : 'GBP';

  // Month signed: the last 18 months and the next 3, newest first.
  const now = new Date();
  const opts = [];
  for (let i = 3; i >= -18; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth() + i, 1);
    opts.push({ v: dealMonthText(dt.getMonth() + 1, dt.getFullYear()), t: `${MD_MONTHS[dt.getMonth()]} ${dt.getFullYear()}` });
  }
  const cur = d ? d.deal_month : dealMonthText(now.getMonth() + 1, now.getFullYear());
  if (cur && !opts.some(o => o.v === cur)) opts.push({ v: cur, t: cur });
  const sel = document.getElementById('mdMonth');
  sel.innerHTML = opts.map(o => `<option value="${esc(o.v)}">${esc(o.t)}</option>`).join('');
  sel.value = cur;

  _md.picked = new Set(d ? (d.events || []).map(e => e.event_id) : []);
  document.getElementById('mdEvSearch').value = '';
  mdRenderEventPicker();
  openModal('myDealModal');
  setTimeout(() => document.getElementById('mdCompany').focus(), 50);
}

function mdRenderEventPicker() {
  const q = (document.getElementById('mdEvSearch').value || '').trim().toLowerCase();
  const nowIso = today();
  const evs = _md.events.filter(e => {
    const past = e.event_date && e.date_tbc !== 'date' && String(e.event_date).slice(0, 10) < nowIso;
    return (_md.picked.has(e.id) || !past) && (!q || e.name.toLowerCase().includes(q) || (e.location || '').toLowerCase().includes(q));
  });
  document.getElementById('mdEvList').innerHTML = evs.map(e => `
    <label class="md-ev${_md.picked.has(e.id) ? ' on' : ''}">
      <input type="checkbox" ${_md.picked.has(e.id) ? 'checked' : ''} onchange="mdToggleEvent(${e.id}, this.checked)">
      <span class="md-ev-name">${esc(e.name)}</span>
      <span class="md-ev-meta">${(e.event_date || e.programme_year) ? esc(fmtEventDate(e)) : 'Date TBC'}${e.location ? ' · ' + esc(e.location) : ''}</span>
    </label>`).join('') || '<div class="md-muted md-ev-none">No upcoming events match.</div>';
  mdUpdateSplit();
}

function mdToggleEvent(id, on) {
  if (on) _md.picked.add(id); else _md.picked.delete(id);
  if (_md.picked.size < 2) _md.custom = false;
  mdRenderEventPicker();
}

function mdSetSplitMode(custom) {
  _md.custom = custom;
  if (custom) {
    // Start from the even split, keeping anything already typed.
    const amt = parseFloat(document.getElementById('mdAmount').value) || 0;
    const ids = [..._md.picked];
    const label = document.getElementById('mdPackage').value.trim();
    ids.forEach(id => {
      const p = _md.pkgs[id] || (_md.pkgs[id] = { amount: 0, label: '' });
      if (!p.amount) p.amount = Math.round(amt / ids.length * 100) / 100;
      if (!p.label) p.label = label;
    });
  }
  mdUpdateSplit();
}

function mdPkgInput(id, field, value) {
  const p = _md.pkgs[id] || (_md.pkgs[id] = { amount: 0, label: '' });
  if (field === 'amount') p.amount = parseFloat(value) || 0; else p.label = value;
  mdUpdateSplitLeft();
}

// Money line, split switch and (in custom mode) one row per picked event.
function mdUpdateSplit() {
  const el = document.getElementById('mdSplit');
  if (!el) return;
  const n = _md.picked.size;
  const amt = parseFloat(document.getElementById('mdAmount').value) || 0;
  const vat = parseFloat(document.getElementById('mdVat').value) || 0;
  const cur = document.getElementById('mdCurrency').value || 'GBP';
  el.textContent = !n ? 'Pick the events it covers'
    : n === 1 ? '1 event'
    : _md.custom ? `${n} events · custom split`
    : `${n} events${amt > 0 ? ` · ${mdMoney(amt / n, cur)} each` : ''}`;

  document.getElementById('mdTotal').innerHTML = amt > 0
    ? `Invoice total <strong>${mdMoney(amt + vat, cur)}</strong>${vat ? ` <span class="md-muted">(${mdMoney(amt, cur)} + ${mdMoney(vat, cur)} VAT)</span>` : ''}` : '';

  const multi = n > 1;
  document.getElementById('mdSplitMode').classList.toggle('hidden', !multi);
  document.querySelectorAll('#mdSplitMode button').forEach(b => b.classList.toggle('active', (b.dataset.v === 'custom') === _md.custom));
  document.getElementById('mdPackageWrap').classList.toggle('md-off', _md.custom && multi);
  const box = document.getElementById('mdPkgs');
  const custom = multi && _md.custom;
  box.classList.toggle('hidden', !custom);
  if (custom) {
    const sym = (MD_SYM[cur] || cur + ' ').trim();
    box.innerHTML = [..._md.picked].map(id => {
      const e = _md.events.find(x => x.id === id);
      const p = _md.pkgs[id] || { amount: 0, label: '' };
      return `<div class="md-pkg">
        <div class="md-pkg-name">${esc(e ? e.name : 'Event')}</div>
        <div class="md-pkg-fields">
          <label class="md-pkg-amt"><span>${esc(sym)}</span><input type="number" min="0" step="0.01" value="${p.amount || ''}" placeholder="0.00" aria-label="Amount for ${esc(e ? e.name : 'event')}" oninput="mdPkgInput(${id},'amount',this.value)"></label>
          <input type="text" maxlength="80" value="${esc(p.label || '')}" placeholder="Package" aria-label="Package for ${esc(e ? e.name : 'event')}" oninput="mdPkgInput(${id},'label',this.value)">
        </div>
      </div>`;
    }).join('');
  }
  mdUpdateSplitLeft();
}

// How much of the deal value is still to allocate in a custom split.
function mdUpdateSplitLeft() {
  const el = document.getElementById('mdSplitLeft');
  if (!el) return;
  if (!_md.custom || _md.picked.size < 2) { el.textContent = ''; el.className = 'md-split-left'; return; }
  const amt = parseFloat(document.getElementById('mdAmount').value) || 0;
  const cur = document.getElementById('mdCurrency').value || 'GBP';
  const sum = [..._md.picked].reduce((t, id) => t + ((_md.pkgs[id] && _md.pkgs[id].amount) || 0), 0);
  const left = Math.round((amt - sum) * 100) / 100;
  el.className = 'md-split-left ' + (Math.abs(left) < 0.01 ? 'is-ok' : 'is-off');
  el.textContent = Math.abs(left) < 0.01 ? 'Adds up' : left > 0 ? `${mdMoney(left, cur)} left to allocate` : `${mdMoney(-left, cur)} over`;
}

async function mdSave() {
  const id = document.getElementById('mdEditId').value;
  const body = {
    company: document.getElementById('mdCompany').value.trim(),
    contact_name: document.getElementById('mdContact').value.trim(),
    amount: parseFloat(document.getElementById('mdAmount').value),
    currency: document.getElementById('mdCurrency').value,
    deal_month: document.getElementById('mdMonth').value,
    tax_vat: document.getElementById('mdVat').value === '' ? null : parseFloat(document.getElementById('mdVat').value),
    package_label: document.getElementById('mdPackage').value.trim(),
    notes: document.getElementById('mdNotes').value.trim(),
    event_ids: [..._md.picked],
  };
  if (_md.custom && body.event_ids.length > 1) {
    body.packages = body.event_ids.map(id => ({ event_id: id, amount: (_md.pkgs[id] && _md.pkgs[id].amount) || 0, package_label: ((_md.pkgs[id] && _md.pkgs[id].label) || '').trim() }));
    const sum = body.packages.reduce((t, p) => t + p.amount, 0);
    if (Math.abs(sum - body.amount) > 0.01) { showToast('The split has to add up to the deal value', 'error'); return; }
  }
  if (body.tax_vat !== null && !(body.tax_vat >= 0)) { showToast('VAT must be a positive number', 'error'); return; }
  if (!body.company) { showToast('Add the company', 'error'); return; }
  if (!(body.amount > 0)) { showToast('Add the deal value', 'error'); return; }
  if (!body.event_ids.length) { showToast('Pick at least one event', 'error'); return; }
  const btn = document.getElementById('mdSaveBtn');
  btn.disabled = true;
  try {
    const res = await fetch(id ? `/api/my-deals/${id}` : '/api/my-deals', {
      method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || 'Could not save the deal', 'error'); return; }
    const i = _md.deals.findIndex(x => x.id === data.id);
    if (i >= 0) _md.deals[i] = data; else _md.deals.unshift(data);
    _md.year = mdYearOf(data);
    closeModal('myDealModal');
    showToast(id ? 'Deal updated · the office has been told' : 'Deal added · it is in the Deal Tracker', 'success');
    mdRender();
  } finally { btn.disabled = false; }
}

async function mdDelete() {
  const id = parseInt(document.getElementById('mdEditId').value, 10);
  const d = _md.deals.find(x => x.id === id);
  if (!d || !await showConfirm(`Withdraw the ${d.company} deal? It is removed from the Deal Tracker.`)) return;
  const res = await fetch(`/api/my-deals/${id}`, { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { showToast(data.error || 'Could not withdraw the deal', 'error'); return; }
  _md.deals = _md.deals.filter(x => x.id !== id);
  closeModal('myDealModal');
  showToast('Deal withdrawn', 'success');
  mdRender();
}

// ── Invoice Generator ──────────────────────────────────────────────────────────
// Add an event card to the invoice generator. Each event carries its own
// package and its own benefit bullet points — mirroring the deal tracker's
// custom package split (e.g. London = Exhibitor, Miami = Delegate Tickets).
// ── The invoice window's events and package, laid out as in the deal window ──
// Tick the events; one package and its details cover them all, or Custom
// package split gives each event its own package, amount and details.
let _igEvents = [];   // the events to choose from, loaded when the window opens
let _igSplit = false; // a package for each event
let _igRows = {};     // in a split, per event: { label, details, amount, auto }
let _igOther = 0;     // numbers the events typed in by hand
let _igEventsLoaded = false; // the events list came in, so the ticks can be saved

const igSym = () => document.getElementById('igEventsChecks')?.dataset.sym || '£';
const igLines = v => String(v || '').split('\n').map(x => x.trim()).filter(Boolean);
const igMoney = n => Number(n).toLocaleString('en-GB', { maximumFractionDigits: 2 });

// The events on the invoice: those ticked, in date order, then any typed in
function igSelected() {
  const out = Array.from(document.querySelectorAll('#igEventsChecks input[type="checkbox"]:checked')).map(cb => {
    const ev = _igEvents.find(e => e.id === parseInt(cb.value, 10));
    return { key: 'e' + cb.value, name: ev ? ev.name : '', ev };
  });
  document.querySelectorAll('#igOtherEvents input').forEach(i => {
    if (i.value.trim()) out.push({ key: i.dataset.key, name: i.value.trim(), ev: null });
  });
  return out;
}

function igOnEventCheck(cb) {
  const item = cb.closest('.deal-event-check-item');
  if (item) item.classList.toggle('selected', cb.checked);
  igEventsChanged();
}

function igEventsChanged() {
  const n = igSelected().length;
  document.getElementById('igEventsCount').textContent = n ? `${n} selected` : '';
  if (_igSplit) igRenderRows(); else igSyncBrochure();
  igRecalcTotals(true);
}

// An event the list does not have (an older invoice's wording, say)
function igAddOtherEvent(name) {
  const key = 'o' + (++_igOther);
  const row = document.createElement('div');
  row.className = 'ig-other';
  const input = document.createElement('input');
  input.type = 'text'; input.dataset.key = key; input.value = name || '';
  input.placeholder = 'Event name as it should read on the invoice';
  input.setAttribute('aria-label', 'Event not in the list');
  input.addEventListener('input', igEventsChanged);
  const x = document.createElement('button');
  x.type = 'button'; x.className = 'ig-ev-del'; x.title = 'Remove event'; x.textContent = '✕';
  x.onclick = () => { row.remove(); delete _igRows[key]; igEventsChanged(); };
  row.append(input, x);
  document.getElementById('igOtherEvents').appendChild(row);
  if (!name) input.focus();
  return key;
}

function igToggleSplit() {
  _igSplit = !_igSplit;
  const label = document.getElementById('igPackageLabel');
  const details = document.getElementById('igPackageDetails');
  const sel = igSelected();
  if (_igSplit) {
    // Each event starts from an even share and the one package, so only the
    // events that differ need touching
    const share = sel.length ? Math.round(igParseMoney(document.getElementById('igAmountExVat').value) / sel.length * 100) / 100 : 0;
    sel.forEach(s => {
      const r = _igRows[s.key] || (_igRows[s.key] = {});
      if (label.value.trim() && !r.label) r.label = label.value.trim();
      if (details.value.trim() && !r.details) r.details = details.value.trim();
      if ((r.amount == null || r.amount === '') && share > 0) r.amount = share;
    });
  } else {
    // Back to one package: kept when every event had the same one
    const labels = [...new Set(sel.map(s => (_igRows[s.key]?.label || '').trim()).filter(Boolean))];
    if (labels.length === 1) label.value = labels[0];
    const sets = [...new Set(sel.map(s => (_igRows[s.key]?.details || '').trim()).filter(Boolean))];
    if (sets.length === 1) details.value = sets[0];
  }
  igApplySplit();
}

function igApplySplit() {
  const btn = document.getElementById('igSplitBtn');
  btn.textContent = _igSplit ? 'Use even split' : 'Custom package split';
  btn.classList.toggle('active', _igSplit);
  document.getElementById('igPackageRows').classList.toggle('hidden', !_igSplit);
  document.getElementById('igPackageSingle').classList.toggle('hidden', _igSplit);
  if (_igSplit) igRenderRows();
  else { document.getElementById('igBrochureWrap').dataset.series = ''; igSyncBrochure(); }
  igRecalcTotals(true);
}

// Custom package split: a package, amount and details for each event
function igRenderRows() {
  const rows = document.getElementById('igPackageRows');
  const sel = igSelected();
  if (!sel.length) { rows.innerHTML = '<div class="ig-rows-empty">Tick events above to give each its own package.</div>'; return; }
  const sym = igSym().trim();
  rows.innerHTML = sel.map(s => {
    const r = _igRows[s.key] || {};
    const seriesId = s.ev ? pkgSeriesId(s.ev) : null;
    const brochure = seriesId ? `<div class="dpr-brochure"><span class="pkg-pick-lbl" aria-hidden="true">Brochure package</span><select data-search aria-label="Package from the brochure for ${esc(s.name)}" onchange="igUseRowPackage('${s.key}', '${esc(seriesId)}', this.value)">${pkgOptions(seriesId, r.label)}</select></div>` : '';
    return `<div class="deal-package-item" data-key="${s.key}"><div class="deal-package-row">
      <span class="dpr-name" title="${esc(s.name)}">${esc(s.name)}</span>
      <input type="text" class="igr-label" placeholder="Package e.g. Exhibitor" value="${esc(r.label || '')}" oninput="igRowEdit('${s.key}','label',this.value)">
      <span class="dpr-sym">${esc(sym)}</span>
      <input type="number" class="igr-amount" min="0" step="0.01" placeholder="0.00" value="${r.amount != null ? esc(String(r.amount)) : ''}" oninput="igRowEdit('${s.key}','amount',this.value)">
    </div>${brochure}
    <textarea class="dpr-details igr-details" rows="2" placeholder="Package details for this event, one per line (goes on the invoice)" oninput="igRowEdit('${s.key}','details',this.value)">${esc(r.details || '')}</textarea></div>`;
  }).join('');
}

function igRowEdit(key, field, value) {
  (_igRows[key] || (_igRows[key] = {}))[field] = value;
  if (field === 'amount') igRecalcTotals(true);
}

// A brochure package picked for one event: its name, details and price
function igUseRowPackage(key, seriesId, pkgId) {
  const p = pkgFind(seriesId, pkgId);
  if (!p) return;
  const r = _igRows[key] || (_igRows[key] = {});
  r.label = p.name;
  r.details = p.bullets.join('\n');
  const filledBefore = r.auto != null && String(r.amount) === String(r.auto);
  const gbp = igSym() === '£';
  if (p.price && gbp) { r.amount = p.price; r.auto = p.price; }
  else if (filledBefore) { r.amount = ''; r.auto = null; }
  igRenderRows();
  igRecalcTotals(true);
  if (!p.price) showToast(`${p.name} is ${p.price_text} + VAT: type the agreed amount for this event.`);
  else if (!gbp) showToast(`The brochure price is ${pkgPrice(p)}, in pounds. Type the amount in this deal's currency.`);
}

// One package for every event: offered from the brochure when the events
// ticked all come from one. The price fills an empty amount (or one a package
// filled); an amount typed by hand is kept.
function igBrochureState() {
  const sel = igSelected();
  const series = [...new Set(sel.map(s => (s.ev ? pkgSeriesId(s.ev) : null)))];
  if (!sel.length || (series.length === 1 && !series[0])) return { id: null, n: sel.length };
  if (series.length === 1) return { id: series[0], n: sel.length };
  return { id: null, n: sel.length, mixed: true };
}

function igSyncBrochure() {
  const wrap = document.getElementById('igBrochureWrap');
  const sel = document.getElementById('igBrochurePkg');
  const note = document.getElementById('igBrochureNote');
  const st = _pkgCatalog ? igBrochureState() : { id: null };
  wrap.hidden = !st.id && !st.mixed;
  wrap.querySelector('.deal-brochure-pick').hidden = !st.id;
  if (st.mixed) {
    note.textContent = 'These events come from different brochures. To pick a package for each one, use Custom package split.';
    wrap.dataset.series = '';
    return;
  }
  if (!st.id) { wrap.dataset.series = ''; note.textContent = ''; return; }
  if (wrap.dataset.series !== st.id) {
    wrap.dataset.series = st.id;
    wrap.dataset.n = st.n;
    sel.innerHTML = pkgOptions(st.id, document.getElementById('igPackageLabel').value);
    note.textContent = '';
    return;
  }
  if (String(st.n) !== wrap.dataset.n) {
    wrap.dataset.n = st.n;
    const p = pkgFind(st.id, sel.value);
    if (p && p.name === document.getElementById('igPackageLabel').value.trim()) igBrochurePrice(p);
  }
}

function igUseBrochurePackage(pkgId, force) {
  const p = pkgFind(document.getElementById('igBrochureWrap').dataset.series, pkgId);
  if (!p) return;
  if (!force) {
    document.getElementById('igPackageLabel').value = p.name;
    document.getElementById('igPackageDetails').value = p.bullets.join('\n');
  }
  igBrochurePrice(p, force);
}

function igBrochurePrice(p, force) {
  const n = Math.max(1, igBrochureState().n);
  const amountEl = document.getElementById('igAmountExVat');
  const note = document.getElementById('igBrochureNote');
  const was = igParseMoney(amountEl.value);
  const autoNow = amountEl.dataset.auto && amountEl.value === amountEl.dataset.auto;
  note.innerHTML = '';
  if (!p.price) {
    if (autoNow) amountEl.value = '';
    amountEl.dataset.auto = '';
    note.textContent = `${p.price_text} + VAT per event: type the agreed amount.`;
  } else if (igSym() !== '£') {
    if (autoNow) amountEl.value = '';
    amountEl.dataset.auto = '';
    note.textContent = `The brochure price is ${pkgPrice(p)} per event, in pounds. Type the amount in this deal's currency.`;
  } else {
    const total = p.price * n;
    if (force || !was || autoNow) {
      amountEl.value = igMoney(total);
      amountEl.dataset.auto = amountEl.value;
      note.textContent = n > 1 ? `Amount set to ${pkgPrice(p)} per event for ${n} events.` : '';
    } else if (Math.abs(was - total) >= 0.005) {
      note.innerHTML = `The brochure price is ${esc(pkgPrice(p))} per event${n > 1 ? esc(`, £${igMoney(total)} for ${n} events`) : ''}. The amount you typed is kept. <button type="button" class="dm-link" onclick="igUseBrochurePackage('${esc(p.id)}', true)">Use ${esc('£' + igMoney(total))}</button>`;
    }
  }
  igRecalcTotals(false);
}

// Fill the generator's invoice number with the next in sequence,
// same as the deal modal's Use Next
async function igUseNextInvoice() {
  try {
    const res = await fetch('/api/deals/last-invoice');
    const d = res.ok ? await res.json() : {};
    if (d.invoice_number && d.next_number) {
      const prefix = d.invoice_number.replace(/\d+$/, '');
      document.getElementById('igInvoiceNum').value = prefix + String(d.next_number).padStart(3, '0');
      return;
    }
  } catch { /* fall through to cached value */ }
  const el = document.getElementById('dealNextInvNum');
  if (el && el.textContent) document.getElementById('igInvoiceNum').value = el.textContent;
  else showToast('No previous invoice number found', 'error');
}

// VAT at 20% of the amount (ex VAT), the rate the invoice shows.
function igAddVat20() {
  const ex = igParseMoney(document.getElementById('igAmountExVat').value);
  if (!ex) { showToast('Enter the amount first', 'error'); return; }
  document.getElementById('igVatAmount').value = (Math.round(ex * 0.2 * 100) / 100).toLocaleString('en-GB', { maximumFractionDigits: 2 });
  igRecalcTotals(false);
}

function igParseMoney(v) {
  return parseFloat(String(v || '').replace(/[^0-9.\-]/g, '')) || 0;
}

// Single source of truth for money: per-event amounts sum into Amount (ex VAT),
// and Total Due is always amount + VAT.
function igRecalcTotals(fromEvents) {
  // In a custom split the events' amounts add up to the amount
  const amts = _igSplit ? igSelected().map(s => String(_igRows[s.key]?.amount ?? '').trim()).filter(Boolean) : [];
  if (fromEvents && amts.length) {
    const sum = amts.reduce((s, v) => s + igParseMoney(v), 0);
    document.getElementById('igAmountExVat').value = sum ? sum.toLocaleString('en-GB', { maximumFractionDigits: 2 }) : '';
  }
  const ex = igParseMoney(document.getElementById('igAmountExVat').value);
  const vat = igParseMoney(document.getElementById('igVatAmount').value);
  document.getElementById('igTotalDue').value = (ex || vat) ? (ex + vat).toLocaleString('en-GB', { maximumFractionDigits: 2 }) : '';
}

function igCollectEventObjs() {
  const label = document.getElementById('igPackageLabel').value.trim();
  const details = igLines(document.getElementById('igPackageDetails').value);
  return igSelected().map(s => {
    const r = _igRows[s.key] || {};
    return _igSplit
      ? { name: s.name, pkg: String(r.label || '').trim(), amount: String(r.amount ?? '').trim(), benefits: igLines(r.details) }
      : { name: s.name, pkg: label, amount: '', benefits: details };
  });
}

async function openInvoiceGenModal(dealId) {
  const deal = dealsData.find(d => d.id === dealId);
  if (!deal) return;
  try {
    _igEventsLoaded = false;
    const [r] = await Promise.all([fetch('/api/portfolio-events'), pkgLoad()]);
    const list = r.ok ? await r.json() : null;
    if (Array.isArray(list)) { _igEvents = list.filter(ev => ev && ev.name); _igEventsLoaded = true; }
  } catch { /* the list from last time; the deal's events are not saved from it */ }
  const sym = { GBP:'£', USD:'$', AED:'AED ', PHP:'₱', EUR:'€' }[deal.currency] || '£';
  const amtEx = deal.amount || '';
  const vatAmt = deal.tax_vat ? String(parseFloat(deal.tax_vat).toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 0 })) : '';
  const totalDue = (deal.amount && deal.tax_vat)
    ? (parseFloat(deal.amount) + parseFloat(deal.tax_vat)).toLocaleString('en-GB', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
    : '';

  document.getElementById('igDealId').value = dealId;
  document.getElementById('igContact').value = '';
  document.getElementById('igCompany').value = deal.company || deal.title || '';
  document.getElementById('igAddress').value = '';
  document.getElementById('igEmail').value = '';
  document.getElementById('igInvoiceNum').value = deal.invoice_number || '';
  document.getElementById('igDate').value = new Date().toLocaleDateString('en-GB');
  document.getElementById('igPaymentDue').value = dealIso(deal.payment_due);
  // The deal's events come ticked, with its package: one for them all, or a
  // custom split when the deal has one
  _igSplit = false; _igRows = {}; _igOther = 0;
  const checks = document.getElementById('igEventsChecks');
  checks.dataset.sym = sym;
  const linked = Array.isArray(deal.events) ? deal.events.filter(e => e.event_name) : [];
  const ids = linked.map(e => e.event_id).filter(id => _igEvents.some(ev => ev.id === id));
  checks.innerHTML = eventChecklistHtml(_igEvents, ids, 'igOnEventCheck');
  document.getElementById('igEventsSearch').value = '';
  document.getElementById('igOtherEvents').innerHTML = '';
  const keys = linked.map(e => (ids.includes(e.event_id) ? 'e' + e.event_id : igAddOtherEvent(e.event_name)));
  document.getElementById('igPackageLabel').value = '';
  document.getElementById('igPackageDetails').value = '';
  if (linked.some(e => e.package_label || e.package_details)) {
    if (dealIsSinglePackage(deal)) {
      document.getElementById('igPackageLabel').value = linked[0].package_label || '';
      document.getElementById('igPackageDetails').value = linked[0].package_details || '';
    } else {
      _igSplit = true;
      linked.forEach((e, i) => {
        const alloc = parseFloat(e.allocated_amount) || 0;
        _igRows[keys[i]] = { label: e.package_label || '', details: e.package_details || '', amount: alloc > 0 ? alloc : '' };
      });
    }
  }
  document.getElementById('igAmountExVat').value = amtEx ? Number(amtEx).toLocaleString('en-GB') : '';
  document.getElementById('igAmountExVat').dataset.auto = '';
  document.getElementById('igBrochureNote').textContent = '';
  document.getElementById('igEventsCount').textContent = keys.length ? `${keys.length} selected` : '';
  document.getElementById('igVatAmount').value = vatAmt;
  document.getElementById('igTotalDue').value = totalDue;
  document.getElementById('igAdditionalNotes').value = '';
  // A deal with money in starts as a paid copy, dated and sourced from the deal.
  const paidIn = parseFloat(deal.paid_inc_vat) > 0;
  document.getElementById('igPaid').checked = paidIn;
  document.getElementById('igPaidDate').value = deal.paid_date ? String(deal.paid_date).slice(0, 10) : (paidIn ? today() : '');
  document.getElementById('igPaidMethod').value = /stripe/i.test(deal.bank || '') ? 'Stripe' : deal.bank ? 'bank transfer' : 'Stripe';
  igPaidChanged();
  igApplySplit();
  igRecalcTotals(false);
  document.getElementById('invoiceGenModal').classList.add('open');
}

function closeInvoiceGenModal() {
  document.getElementById('invoiceGenModal').classList.remove('open');
}

function igCollectPayload() {
  const evs = igCollectEventObjs();

  // Events list on page 2: event names only — the price belongs on the
  // Total Cost line, not beside each event
  const eventLines = evs.map(e => e.name);

  // Packages: "Event Partner:" with its bullet points underneath. Events on the
  // same package with the same details share one block; the events are only
  // named beside a package when the invoice has more than one, so each block
  // says which events it covers.
  const groups = [];
  evs.filter(e => e.pkg || e.benefits.length).forEach(e => {
    const g = groups.find(x => x.pkg === e.pkg && x.benefits.join('\n') === e.benefits.join('\n'));
    if (g) g.names.push(e.name); else groups.push({ pkg: e.pkg, benefits: e.benefits, names: [e.name] });
  });
  const packages = groups.map(g => {
    const label = g.pkg || 'Package';
    return { title: groups.length > 1 ? `${label} (${g.names.join(', ')}):` : `${label}:`, items: g.benefits };
  });

  return {
    contact_name:   document.getElementById('igContact').value.trim(),
    company_name:   document.getElementById('igCompany').value.trim(),
    address:        document.getElementById('igAddress').value.trim(),
    email:          document.getElementById('igEmail').value.trim(),
    invoice_number: document.getElementById('igInvoiceNum').value.trim(),
    date:           document.getElementById('igDate').value.trim(),
    event_name:     eventLines.join('\n'),
    package_name:   '',
    amount_ex_vat:  document.getElementById('igAmountExVat').value.trim(),
    // With no VAT the invoice leaves the VAT row out.
    vat_amount:     document.getElementById('igVatAmount').value.trim(),
    total_due:      document.getElementById('igTotalDue').value.trim() || document.getElementById('igAmountExVat').value.trim(),
    // The agreement is signed in the company's name, so the signature line uses it.
    client_name:    document.getElementById('igCompany').value.trim(),
    packages,
    additional_notes: document.getElementById('igAdditionalNotes').value.trim(),
    paid:           document.getElementById('igPaid').checked,
    paid_date:      igUkDate(document.getElementById('igPaidDate').value),
    paid_method:    document.getElementById('igPaidMethod').value,
    payment_due:    document.getElementById('igPaymentDue').value,
  };
}

// "2027-01-15" → "15 January 2027": how the invoice spells out a due date
function igLongDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
}
// Under the Payment due box: what the invoice will say about when to pay
function igDueHint() {
  const el = document.getElementById('igDueHint');
  if (!el) return;
  const due = document.getElementById('igPaymentDue').value;
  el.textContent = document.getElementById('igPaid').checked ? 'Not shown on a paid copy'
    : due ? `The invoice will say: due by ${igLongDate(due)}`
    : 'Empty: the invoice says due within 7 days';
}

// On-screen replica of invoice_template.docx populated with the exact values
// that will be sent to it, so details can be checked before generating.
function previewInvoice() {
  const p = igCollectPayload();
  const amt = esc(p.amount_ex_vat || '—');
  const hasVat = igParseMoney(p.vat_amount) > 0;
  const due = p.payment_due ? igLongDate(p.payment_due) : '';
  const lines = v => esc(v).replace(/\n/g, '<br>');
  const missing = t => `<div class="ig-party-missing">${t}</div>`;

  // Each page has the template's header (logo, company) and footer (address, page number)
  const head = `<div class="ig-head"><img src="/logo-mark.png" alt="LPGP">
    <div class="ig-head-co"><b>LPGP CONNECT LIMITED</b>lpgpconnect.com</div></div>`;
  const foot = n => `<div class="ig-foot"><span>LPGPCONNECT.COM LTD · 1 Oakcroft Road, Trident Court, Studio 111, KT9 1BD · accounts@lpgpconnect.com</span><span>Page ${n} of 3</span></div>`;

  const page1 = `<div class="ig-page">
    ${head}
    <div class="ig-body">
      <div class="ig-top">
        <div class="ig-inv-title">INVOICE${p.paid ? '<span class="ig-paid-stamp">PAID</span>' : ''}</div>
        <table class="ig-facts"><tbody>
          <tr><td>Invoice number</td><td>${esc(p.invoice_number || '—')}</td></tr>
          <tr><td>Invoice date</td><td>${esc(p.date || '—')}</td></tr>
          <tr>${p.paid ? `<td>Paid</td><td>${esc(p.paid_date || 'In full')}</td>` : `<td>Payment due</td><td>${esc(due || 'Within 7 days')}</td>`}</tr>
        </tbody></table>
      </div>
      <div class="ig-parties">
        <div class="ig-party"><div class="ig-lbl">Billed to</div>
          ${p.contact_name ? `<b>${esc(p.contact_name)}</b>` : missing('No contact name')}
          ${p.company_name ? `<div>${esc(p.company_name)}</div>` : missing('No company')}
          ${p.address ? `<div>${lines(p.address)}</div>` : ''}
          ${p.email ? `<div>${esc(p.email)}</div>` : ''}
        </div>
        <div class="ig-party"><div class="ig-lbl">From</div>
          <b>LPGPCONNECT.COM LTD</b><div>1 Oakcroft Road</div><div>Trident Court</div><div>Studio 111</div><div>KT9 1BD</div>
        </div>
      </div>
      <table class="ig-items">
        <colgroup><col style="width:59.5%"><col style="width:20.3%"><col style="width:20.2%"></colgroup>
        <thead><tr><th>DESCRIPTION</th><th>UNIT PRICE</th><th>TOTAL</th></tr></thead>
        <tbody>
          <tr class="ig-line">
            <td><b>Sponsorship &amp; benefits</b><small>Please refer to your sponsorship &amp; benefits on page 2</small></td>
            <td>£${amt}</td><td>£${amt}</td>
          </tr>
          <tr class="ig-sum"><td class="ig-gap"></td><td class="ig-sum-lbl">SUBTOTAL</td><td>£${amt}</td></tr>
          ${hasVat ? `<tr class="ig-sum"><td class="ig-gap"></td><td class="ig-sum-lbl">VAT 20%</td><td>£${esc(p.vat_amount)}</td></tr>` : ''}
          <tr class="ig-sum ig-sum--total"><td class="ig-gap"></td><td class="ig-sum-lbl">${p.paid ? 'TOTAL PAID' : 'TOTAL DUE'}</td><td>£${esc(p.total_due || '—')}</td></tr>
        </tbody>
      </table>
      <div class="ig-pay">
        <div class="ig-bank"><div class="ig-lbl">Payment details</div>
          <dl>
            <dt>Account name</dt><dd>LPGPCONNECT.COM LTD</dd>
            <dt>Account number</dt><dd>42247054</dd>
            <dt>Sort code</dt><dd>40-26-12</dd>
            <dt>Swift/BIC</dt><dd>HBUKGB4B</dd>
            <dt>IBAN</dt><dd>GB32 HBUK40261242247054</dd>
            <dt>Payment reference</dt><dd>Your company name</dd>
            <dt>VAT number</dt><dd>371409111</dd>
          </dl>
        </div>
        <div class="ig-terms"><div class="ig-lbl">Payment terms</div>
          ${p.paid
            ? `<p class="ig-terms-main">Paid in full${p.paid_date ? ` on ${esc(p.paid_date)}` : ''}${p.paid_method ? ` by ${esc(p.paid_method)}` : ''}. Thank you.</p><p>This invoice is your receipt.</p>`
            : due
            ? `<p class="ig-terms-main">Payment is due by ${esc(due)}</p>`
            : `<p class="ig-terms-main">Payment is due within 7 days from invoice date</p>
               <p>Immediate payment is due if booking has been made 30 days prior to the start of the conference date.</p>`}
          <p class="ig-ask">If you have any questions concerning this invoice, contact <b>accounts@lpgpconnect.com</b></p>
        </div>
      </div>
    </div>
    ${foot(1)}
  </div>`;

  const events = String(p.event_name || '').split('\n').map(s => s.trim()).filter(Boolean);
  const page2 = `<div class="ig-page">
    ${head}
    <div class="ig-body">
      <div class="ig-lbl">Agreement · Sponsorship &amp; benefits</div>
      <div class="ig-doc-title">LPGP Connect Agreement 2026</div>
      <div class="ig-doc-meta">${p.company_name ? `Prepared for ${esc(p.company_name)} · ` : ''}Invoice ${esc(p.invoice_number || '—')} · ${esc(p.date || '—')}</div>
      <div class="ig-h">Events</div>
      ${events.length ? `<ul class="ig-bul">${events.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '<div class="ig-muted">No events picked</div>'}
      ${p.packages.length
        ? p.packages.map(g => `<div class="ig-h">${esc(g.title)}</div>` +
            (g.items.length ? `<ul class="ig-bul">${g.items.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : '')).join('')
        : '<div class="ig-h ig-muted">No package details listed</div>'}
      <div class="ig-total-cost"><span>TOTAL COST</span><strong>£${amt}${hasVat ? ' plus VAT' : ''}</strong></div>
      ${p.additional_notes
        ? `<div class="ig-notes"><div class="ig-lbl">Additional comments</div><div class="ig-comments">${esc(p.additional_notes)}</div></div>`
        : ''}
    </div>
    ${foot(2)}
  </div>`;

  // The full Terms & Conditions, word for word as in invoice_template.docx
  // (test/invoice-terms.test.js fails if the two drift apart).
  const page3 = `<div class="ig-page">
    ${head}
    <div class="ig-body">
      <div class="ig-lbl">Agreement · Terms</div>
      <div class="ig-doc-title ig-doc-title--rule">LPGP Connect Limited Terms &amp; Conditions</div>
      <ol class="ig-tc">
        <li><div class="ig-tc-hd"><span>1.</span>Scope of Agreement</div><p>These are the conditions of the contract between you, the Sponsoring Client and LPGP Connect Limited. The above package includes the benefits to each event you are solicitated to (listed above)</p><p>This agreement constitutes the entire agreement between LPGP Connect Limited and you</p></li>
        <li><div class="ig-tc-hd"><span>2.</span>Cancellations</div><p>Subject to the terms hereof, in the event of your cancellation 100% of the Total Fee is payable and non-refundable unless otherwise agreed to by LPGP Connect Limited. All cancellation requests must be submitted to us in writing. If we agree to your cancellation then all cancellation fees, if any, are payable immediately after the acceptance of your cancellation in writing by us. Note, that your package/price reflects scheduled in-person events. If such events are not held in person, you have the right to cancel its attendance and receive a full refund for amounts paid or the agreed upon allocation of amounts paid with respect to any specific cancelled event.</p></li>
        <li><div class="ig-tc-hd"><span>3.</span>Force Majeure</div>
          <p class="ig-tc-sub"><span>3.1</span>In the event that a party is prevented, hindered or delayed in or from performing any of its obligations under this agreement (the “Affected Party”) for any reason beyond its reasonable control, including without limitation by acts of God, flood, drought, earthquake or other natural disaster, epidemic or pandemic or any other widespread disease, terrorist attack, civil war, civil commotion or riots, war, threat of or preparation for war, armed conflict, imposition of sanctions, embargo, or breaking off of diplomatic relations, nuclear, chemical or biological contamination or sonic boom, any law or any action taken by a government or public authority, including without limitation imposing an export or import restriction, quota or prohibition, or failing to grant a necessary license or consent, collapse of buildings, fire, explosion or accident (“Force Majeure Event”), the Affected Party shall not be in breach of this agreement.</p>
          <p class="ig-tc-sub"><span>3.2</span>If the Force Majeure Event prevents, hinders or delays the Affected Party’s performance of its obligations for a continuous period of more than 365 days, the other party not affected by the Force Majeure Event may terminate this agreement by giving written notice to the Affected Party at the end of that period, and such party shall be entitled to a full refund of the fees paid to the Affected Party under this agreement.  Client may cancel its attendance at any specific event as a result of a Force Majeure Event, and Client shall be entitled to either attend another event within a one-year period of such cancelled event, or a full refund of the fees paid with respect to such event promptly after any such cancellation.</p></li>
      </ol>
      <div class="ig-sig">
        <div class="ig-lbl">Signed on behalf of</div>
        <div class="ig-sig-name">${esc(p.client_name || '—')}</div>
        <div class="ig-sig-lines"><div>Name</div><div>Signature</div><div>Date</div></div>
      </div>
    </div>
    ${foot(3)}
  </div>`;

  document.getElementById('igPreviewSheet').innerHTML =
    `<div class="ig-pageno">Page 1 — Invoice</div>${page1}` +
    `<div class="ig-pageno">Page 2 — Sponsorship &amp; Benefits</div>${page2}` +
    `<div class="ig-pageno">Page 3 — Terms &amp; Signature</div>${page3}`;
  openModal('invoicePreviewModal');
}

function igPaidChanged() {
  const on = document.getElementById('igPaid').checked;
  document.getElementById('igPaidFields').classList.toggle('hidden', !on);
  document.getElementById('igPaidBox').classList.toggle('is-on', on);
  if (on && !document.getElementById('igPaidDate').value) document.getElementById('igPaidDate').value = today();
  const btn = document.getElementById('igGenerateBtn');
  if (btn && !btn.disabled) btn.textContent = on ? 'Paid copy only' : 'Generate only';
  const pbtn = document.getElementById('igPreviewGenBtn');
  if (pbtn) pbtn.textContent = on ? 'Paid copy only' : 'Generate only';
  igDueHint();
}

// "2026-10-12" → "12/10/2026", the date style the invoice uses.
function igUkDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

// "08/12/2026" → "2026-12-08"; '' when it is not a date
function igIsoDate(uk) {
  const m = String(uk || '').trim().match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/);
  if (!m) return '';
  const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  return d.getUTCMonth() === +m[2] - 1 ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
}

// Save & generate: what the invoice says goes back on the deal. Events typed
// in by hand are on the invoice only (the deal links to events in the list).
async function igSaveToDeal(p) {
  const dealId = parseInt(document.getElementById('igDealId').value, 10);
  const amount = igParseMoney(document.getElementById('igAmountExVat').value);
  const vat = document.getElementById('igVatAmount').value.trim();
  const body = { invoice_number: p.invoice_number, amount, tax_vat: vat ? igParseMoney(vat) : null };
  if (igIsoDate(p.date)) body.invoice_date = igIsoDate(p.date);
  if (!p.paid) body.payment_due = p.payment_due || null;
  if (_igEventsLoaded) {
    const sel = igSelected().filter(s => s.ev);
    const label = document.getElementById('igPackageLabel').value.trim();
    const details = document.getElementById('igPackageDetails').value.trim();
    body.event_packages = sel.map(s => {
      const r = _igRows[s.key] || {};
      return _igSplit
        ? { event_id: s.ev.id, amount: parseFloat(r.amount) || 0, package_label: String(r.label || '').trim(), package_details: String(r.details || '').trim() }
        : { event_id: s.ev.id, amount: dealEvenShare(amount, sel.length), package_label: label, package_details: details };
    });
  }
  const r = await fetch(`/api/deals/${dealId}/invoice-details`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => null);
  const out = r ? await r.json().catch(() => ({})) : {};
  if (!r || !r.ok) { showToast(out.error || 'Could not save to the deal', 'error'); return false; }
  return true;
}

async function generateInvoice(save) {
  const btns = ['igGenerateBtn', 'igSaveGenBtn'].map(x => document.getElementById(x));
  const btn = btns[save ? 1 : 0];
  const label = btn.textContent;
  btns.forEach(b => { b.disabled = true; });
  btn.textContent = save ? 'Saving…' : 'Generating…';

  const payload = igCollectPayload();

  try {
    if (save && !(await igSaveToDeal(payload))) return;
    if (save) btn.textContent = 'Generating…';
    const res = await fetch('/api/generate-invoice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) { showToast(save ? 'Saved to the deal, but the invoice could not be made' : 'Generation failed', 'error'); if (save) loadDeals(); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LPGPCONNECTCOMLTD${payload.invoice_number || 'DRAFT'}${payload.paid ? '-PAID' : ''}.docx`;
    a.click();
    URL.revokeObjectURL(url);
    const made = payload.paid ? 'Paid copy downloaded' : 'Invoice downloaded';
    showToast(save ? `Saved to the deal. ${made}` : made, 'success');
    closeInvoiceGenModal();
    if (save) loadDeals();
  } catch { showToast('Generation failed', 'error'); }
  finally {
    btns.forEach(b => { b.disabled = false; });
    btn.textContent = label;
    igPaidChanged();
  }
}

// ══════════════════════════════════════════
//  WASTEMAN — the tracker's assistant (admin only)
// ══════════════════════════════════════════
// Type a question or talk to it. Voice chat is hands-free: it listens, answers out loud in
// the most natural voice the device has, then listens again until you tap the mic to stop.
window._wmHistory = window._wmHistory || [];   // [{role, content}]
window._wmBusy = false;
const wmStore = {
  get: (k, fallback) => { try { const v = localStorage.getItem(k); return v === null ? fallback : v; } catch { return fallback; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: not remembered */ } },
};
window._wmSpeak = wmStore.get('wmSpeak', '0') === '1';   // read typed answers aloud too
let _wmRecognition = null;
let _wmListening = false;
let _wmVoiceChat = false;     // the hands-free conversation is running
let _wmSilences = 0;          // times in a row it heard nothing
let _wmSpeakRun = 0;          // identifies the answer being spoken, so a cancelled one stays quiet
let _wmSpeaking = false;      // an answer is being read out (true through the pauses between sentences too)

function wmToggle() {
  const panel = document.getElementById('wmPanel');
  const launcher = document.getElementById('wmLauncher');
  if (!panel) return;
  const open = panel.classList.toggle('wm-open');
  if (launcher) launcher.classList.toggle('wm-hidden', open);
  if (open) { wmSyncSpeakButton(); if (window._wmSpeak) wmNaturalStart(); setTimeout(() => document.getElementById('wmInput')?.focus(), 80); }
  else { wmStopVoiceChat(); document.getElementById('wmVoiceMenu')?.classList.add('hidden'); }
}

function wmClear() {
  window._wmHistory = [];
  const body = document.getElementById('wmBody');
  if (body) body.querySelectorAll('.wm-msg').forEach(m => m.remove());
  const empty = document.getElementById('wmEmpty');
  if (empty) empty.style.display = '';
  wmStopVoiceChat();
}

function wmSyncSpeakButton() {
  const btn = document.getElementById('wmSpeakToggle');
  if (!btn) return;
  btn.textContent = window._wmSpeak ? '🔊' : '🔇';
  btn.classList.toggle('wm-on', window._wmSpeak);
  btn.title = window._wmSpeak ? 'Answers are read aloud. Click to mute.' : 'Read answers aloud';
}
function wmToggleSpeak() {
  window._wmSpeak = !window._wmSpeak;
  wmStore.set('wmSpeak', window._wmSpeak ? '1' : '0');
  wmSyncSpeakButton();
  if (!window._wmSpeak) wmStopSpeaking();
  else { wmNaturalUnlock(); wmNaturalStart(); }
}

function wmAppend(role, text) {
  const body = document.getElementById('wmBody');
  const empty = document.getElementById('wmEmpty');
  if (empty) empty.style.display = 'none';
  const el = document.createElement('div');
  el.className = `wm-msg wm-msg--${role}`;
  el.textContent = text;
  body.appendChild(el);
  body.scrollTop = body.scrollHeight;
  return el;
}

function wmAsk(text) {
  const input = document.getElementById('wmInput');
  if (input) input.value = text;
  wmSend();
}

async function wmSend() {
  const input = document.getElementById('wmInput');
  if (!input || window._wmBusy) return;
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  wmStopSpeaking();
  if (window._wmSpeak || _wmVoiceChat) wmNaturalUnlock();
  wmAppend('user', q);

  window._wmBusy = true;
  const sendBtn = document.getElementById('wmSend');
  if (sendBtn) sendBtn.disabled = true;
  const thinking = wmAppend('bot', '…');
  thinking.classList.add('wm-thinking');
  wmVoiceState('thinking');

  // Abort if the server doesn't respond within 90 seconds
  const ctrl = new AbortController();
  const tmOut = setTimeout(() => ctrl.abort(), 90000);

  // Only add to history now — after we know we're actually sending
  window._wmHistory.push({ role: 'user', content: q });

  let spoken = '';
  try {
    const res = await fetch('/api/wasteman', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: window._wmHistory }),
      signal: ctrl.signal
    });
    clearTimeout(tmOut);
    const data = await res.json();
    thinking.remove();
    if (!res.ok) {
      window._wmHistory.pop(); // remove the failed user message so history stays clean
      wmAppend('bot', data.error || 'Something went wrong.');
      spoken = 'Sorry, something went wrong there.';
    } else {
      wmAppend('bot', data.reply);
      window._wmHistory.push({ role: 'assistant', content: data.reply });
      spoken = data.reply;
    }
  } catch (e) {
    clearTimeout(tmOut);
    thinking.remove();
    window._wmHistory.pop(); // remove failed user message
    wmAppend('bot', e.name === 'AbortError'
      ? 'Wasteman took too long to respond — try again or ask a simpler question.'
      : 'Could not reach Wasteman. Check your connection.');
    spoken = 'Sorry, I could not get an answer just then.';
  } finally {
    window._wmBusy = false;
    if (sendBtn) sendBtn.disabled = false;
    if (!_wmVoiceChat) document.getElementById('wmInput')?.focus();
  }
  // In voice chat every answer is spoken, then it listens again; typed answers follow the speaker button
  if (_wmVoiceChat) wmSpeak(spoken, () => { if (_wmVoiceChat) wmListen(); });
  else { wmVoiceState(''); if (window._wmSpeak) wmSpeak(spoken); }
}

// ── Wasteman's voice ──
// How human a voice sounds: 2 = neural (Edge's "Natural", Apple's premium and enhanced
// voices), 1 = decent (Google's), 0 = the old robotic kind.
function wmVoiceGrade(v) { return /natural|neural|premium|enhanced|siri/i.test(v.name) ? 2 : /google/i.test(v.name) ? 1 : 0; }
// English voices on this device, most human first
function wmVoices() {
  if (!window.speechSynthesis) return [];
  const score = v => (/natural|neural/i.test(v.name) ? 60 : 0) + (/premium|enhanced|siri/i.test(v.name) ? 50 : 0)
    + (/google/i.test(v.name) ? 40 : 0) + (/online/i.test(v.name) ? 10 : 0)
    + (/^en[-_]GB/i.test(v.lang) ? 25 : /^en[-_](US|AU|IE)/i.test(v.lang) ? 8 : 0)
    + (/\b(sonia|ryan|libby|thomas|maisie|oliver|daniel|kate|serena|arthur|stephanie|jamie)\b/i.test(v.name) ? 6 : 0)
    - (/compact|eloquence|novelty|albert|bad news|bells|boing|bubbles|cellos|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|ralph|junior|kathy/i.test(v.name) ? 80 : 0);
  return window.speechSynthesis.getVoices().filter(v => /^en([-_]|$)/i.test(v.lang)).sort((a, b) => score(b) - score(a));
}
function wmVoice() {
  const voices = wmVoices(), saved = wmStore.get('wmVoice', '');
  return voices.find(v => v.name === saved) || voices[0] || null;
}

// People do not talk the way they write. Said aloud, "has not" is "hasn't", "it is" is
// "it's" and "12 Nov 2026" is "the 12th of November 2026".
const WM_SAID = [
  [/\bcan ?not\b/gi, "can't"], [/\bwill not\b/gi, "won't"],
  [/\b(is|are|was|were|has|have|had|do|does|did|would|could|should) not\b/gi, "$1n't"],
  [/\bI am\b/g, "I'm"], [/\blet us\b/gi, "let's"],
  [/\b(it|that|there|here|what|who|he|she) is\b(?= [a-z])/gi, "$1's"],
  [/\b(you|we|they) are\b(?= [a-z])/gi, "$1're"],
  [/\b(I|you|we|they|he|she|it|that) will\b(?= [a-z])/gi, "$1'll"],
  [/\b(I|you|we|they|he|she) would\b(?= [a-z])/gi, "$1'd"],
  [/\b(I|you|we|they) have\b(?= (?:been|got|only|just|never|no|taken|found|cut|put|left)\b)/gi, "$1've"],
];
const WM_MONTH = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const WM_MONTH_NAME = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', May: 'May', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December' };
const wmNth = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

// What is said is not always what is shown: currencies and dates read as words, list rows
// as phrases, and a long list is cut short (the full list is on screen).
function wmSpeakable(text) {
  let lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length > 7) lines = [...lines.slice(0, 6), `and ${lines.length - 6} more, which are on your screen`];
  return lines.map(l => WM_SAID.reduce((said, [written, spoken]) => said.replace(written, spoken), l)
    .replace(/[\u{1F000}-\u{1FAFF}\u{2190}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/AED\s?([\d,]+(?:\.\d+)?)/g, '$1 dirhams').replace(/₱\s?([\d,]+(?:\.\d+)?)/g, '$1 pesos')
    .replace(/£(\d+(?:\.\d+)?)k\b/gi, '$1 thousand pounds').replace(/\s&\s/g, ' and ')
    .replace(new RegExp(`\\b(\\d{1,2}) ${WM_MONTH}\\b`, 'g'), (m, day, month) => `the ${wmNth(Number(day))} of ${WM_MONTH_NAME[month.slice(0, 3)]}`)
    .replace(new RegExp(`\\b${WM_MONTH} (\\d{4})\\b`, 'g'), (m, month, year) => `${WM_MONTH_NAME[month.slice(0, 3)]} ${year}`)
    .replace(/^(\d+)\.\s/, '$1, ').replace(/^[•*-]\s+/, '').replace(/["“”]/g, '').replace(/\+\s/g, '')
    .replace(/:\s*$/, '.').replace(/:\s/g, ', ').replace(/\s\(([^)]*)\)/g, ', $1,').replace(/,\s*([.!?])/g, '$1')
    .replace(/\s+([.,!?])/g, '$1').trim().replace(/([^.!?])$/, '$1.')).join(' ');
}

function wmStopSpeaking() {
  const run = _wmSpeakRun++; _wmSpeaking = false;
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  wmNaturalHush(run);
}

// Reads an answer the way a person would: one sentence at a time with a breath between
// them, and a longer beat before a short last line (where the joke usually is).
// In the natural voice when that is switched on, else the browser's own.
// `done` runs when it has finished or cannot speak.
function wmSpeak(text, done) {
  const synth = window.speechSynthesis, natural = wmNaturalOn();
  const finish = () => { _wmSpeaking = false; wmVoiceState(_wmVoiceChat ? 'listening' : ''); if (done) done(); };
  wmNaturalHush(_wmSpeakRun);
  if (synth) synth.cancel();
  const run = ++_wmSpeakRun, voice = wmVoice(), rate = parseFloat(wmStore.get('wmRate', '1')) || 1;
  const sentences = text ? wmSpeakable(text).replace(/([.!?])\s+/g, '$1\u0001').split('\u0001').filter(s => s.trim()) : [];
  if (!sentences.length || (!synth && !natural)) { finish(); return; }
  _wmSpeaking = true;
  wmVoiceState('speaking');
  const last = sentences.length - 1, punchline = last > 0 && sentences[last].length <= 110;
  const gapAfter = i => (i === last ? 0 : punchline && i === last - 1 ? 420 : 160);
  const sayFrom = i => {
    if (run !== _wmSpeakRun) return;   // cut off, or another answer has started
    if (i > last || !synth) { finish(); return; }
    const u = new SpeechSynthesisUtterance(sentences[i]);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'en-GB';
    u.rate = rate; u.pitch = 1;
    let moved = false;
    const next = () => {
      if (moved) return;
      moved = true; clearTimeout(stuck);
      setTimeout(() => sayFrom(i + 1), gapAfter(i));
    };
    // Some browsers never report that a sentence has ended: move on regardless once it must have
    const stuck = setTimeout(next, 4000 + sentences[i].length * 110 / Math.min(rate, 1));
    u.onend = u.onerror = next;
    window._wmUtterance = u;   // kept alive: Chrome drops the "ended" event of an utterance nothing refers to
    synth.speak(u);
  };
  if (!natural) { sayFrom(0); return; }
  // If the natural voice is not there in time, the browser's voice takes over from that sentence
  const pieces = sentences.flatMap((sentence, i) => {
    const cut = wmNaturalPieces(sentence);
    return cut.map((words, k) => ({ text: words, sentence: i, gap: k === cut.length - 1 ? gapAfter(i) : 60 }));
  });
  wmNaturalSay(pieces, run, rate, finish, piece => sayFrom(pieces[piece].sentence));
}

// ── The natural voice (built in) ──
// An optional voice that sounds human in any browser: the Kokoro model, run on this device
// by /wasteman-voice.js, so nothing said or typed leaves it. It is switched on by choice
// because it needs a one-off download of about 115 MB, and because it takes a moment to
// make each phrase. The browser's own voice stays as the backup.
const WM_NATURAL_VOICES = [['bm_george', 'George', 'British'], ['bf_emma', 'Emma', 'British'], ['bm_fable', 'Fable', 'British'],
  ['af_heart', 'Heart', 'American'], ['af_bella', 'Bella', 'American'], ['am_michael', 'Michael', 'American']];
// `pace` is the seconds this computer needs to make one second of speech (measured when the
// voice loads). Past WM_NATURAL_SLOW it cannot keep up with itself, so the browser's voice is
// used unless the admin chooses "Use it anyway".
const WM_NATURAL_SLOW = 2;
// state: off (not started in this visit), loading, ready, slow or failed
const _wmNat = { worker: null, state: 'off', step: '', pct: null, pace: null, error: '', ctx: null, source: null, made: new Map(), waiting: new Map(), greet: false };

// A computer found too slow keeps that verdict between visits, rather than loading it all to find out again
{
  const pace = parseFloat(wmStore.get('wmNaturalPace', ''));
  if (pace > WM_NATURAL_SLOW && wmStore.get('wmNaturalAnyway', '0') !== '1') Object.assign(_wmNat, { state: 'slow', pace });
}

const wmNaturalCan = () => !!(window.Worker && window.WebAssembly && (window.AudioContext || window.webkitAudioContext));
const wmNaturalOn = () => wmStore.get('wmNatural', '0') === '1' && wmNaturalCan() && _wmNat.state !== 'failed' && _wmNat.state !== 'slow';
const wmNaturalVoiceId = () => { const id = wmStore.get('wmNaturalVoice', ''); return WM_NATURAL_VOICES.some(v => v[0] === id) ? id : WM_NATURAL_VOICES[0][0]; };

// Sound may only start from a tap or a key press, so the output is opened during one
function wmNaturalUnlock() {
  if (!wmNaturalOn()) return;
  try {
    _wmNat.ctx = _wmNat.ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (_wmNat.ctx.state !== 'running') _wmNat.ctx.resume().catch(() => {});
  } catch { /* no audio output: the backup voice is used */ }
}

// Loads the voice, the first time by downloading it, afterwards from the browser's own store
function wmNaturalStart() {
  if (_wmNat.worker || !wmNaturalOn()) return;
  try { _wmNat.worker = new Worker('/wasteman-voice.js', { type: 'module' }); }
  catch { wmNaturalFailed('This browser cannot run the natural voice.'); return; }
  Object.assign(_wmNat, { state: 'loading', step: '', pct: null, pace: null, error: '' });
  _wmNat.worker.onerror = () => wmNaturalFailed('This browser could not start the natural voice.');
  _wmNat.worker.onmessage = ({ data }) => {
    const key = `${data.run}:${data.index}`, waiter = _wmNat.waiting.get(key);
    if (data.type === 'loading') { _wmNat.step = data.step; _wmNat.pct = data.pct ?? null; }
    else if (data.type === 'ready') {
      _wmNat.pace = data.pace;
      wmStore.set('wmNaturalPace', String(data.pace));
      if (data.pace > WM_NATURAL_SLOW && wmStore.get('wmNaturalAnyway', '0') !== '1') {
        // Too slow to be worth the wait: the browser's voice does the talking, and the engine is let go
        _wmNat.worker.terminate();
        Object.assign(_wmNat, { worker: null, state: 'slow', greet: false });
      } else {
        _wmNat.state = 'ready';
        if (_wmNat.greet) { _wmNat.greet = false; wmNaturalSample(); }
      }
    }
    else if (data.type === 'error') { wmNaturalFailed(data.message); return; }
    else if (data.type === 'audio') { if (waiter) waiter.resolve(data); else if (data.run === _wmSpeakRun) _wmNat.made.set(key, data); }
    else if (data.type === 'failed' && waiter) waiter.reject(new Error(data.message));
    if (data.type === 'audio' || data.type === 'failed') _wmNat.waiting.delete(key);
    else wmNaturalShow();
  };
  _wmNat.worker.postMessage({ type: 'load', voice: wmNaturalVoiceId(), pace: parseFloat(wmStore.get('wmNaturalPace', '')) || null });
  wmNaturalShow();
}

function wmNaturalFailed(message) {
  if (_wmNat.worker) _wmNat.worker.terminate();
  _wmNat.waiting.forEach(w => w.reject(new Error(message)));
  // A download that did not arrive is the usual reason, and "Failed to fetch" says that badly
  const error = /fetch|network|download/i.test(message || '') ? 'It needs the internet the first time: check the connection and try again.' : message || '';
  Object.assign(_wmNat, { worker: null, state: 'failed', error, greet: false });
  _wmNat.waiting.clear(); _wmNat.made.clear();
  wmNaturalShow();
}

// Quiet, now: stops the phrase being played and drops the rest of that answer
function wmNaturalHush(run) {
  const src = _wmNat.source;
  if (src) { src.onended = null; try { src.stop(); } catch { /* already ended */ } }
  _wmNat.source = null;
  _wmNat.waiting.forEach(w => w.reject(new Error('stopped')));
  _wmNat.waiting.clear(); _wmNat.made.clear();
  if (_wmNat.worker) _wmNat.worker.postMessage({ type: 'stop', run });
}

// The natural voice takes a moment to make each piece, so a long sentence is cut at its
// commas: the first words are heard sooner, and any wait falls where a speaker would pause.
function wmNaturalPieces(sentence) {
  if (sentence.length <= 70) return [sentence];
  const out = []; let piece = '';
  for (const part of sentence.replace(/([,;])\s+/g, '$1\u0001').split('\u0001')) {
    piece = piece ? `${piece} ${part}` : part;
    if (piece.length >= 30) { out.push(piece); piece = ''; }
  }
  if (piece) { if (out.length) out[out.length - 1] += ' ' + piece; else out.push(piece); }
  return out;
}

// Speaks `pieces` ([{ text, gap }]) in order, each as soon as it has been made. If one is
// not ready in time, or cannot be played, `backup(i)` carries on from that piece.
function wmNaturalSay(pieces, run, rate, finish, backup) {
  wmNaturalStart();
  const nat = _wmNat, voice = wmNaturalVoiceId();
  if (!nat.worker) { backup(0); return; }
  pieces.forEach((p, index) => nat.worker.postMessage({ type: 'say', run, index, text: p.text, voice, speed: rate }));
  // How long a piece may take before the backup voice steps in: a few seconds while the voice
  // is still loading, otherwise twice what this computer should need for that many words
  const patience = i => (nat.state !== 'ready' ? 6000 : 8000 + 2 * (nat.pace || 1) * pieces[i].text.length * 75);
  const made = i => new Promise((resolve, reject) => {
    const key = `${run}:${i}`, ready = nat.made.get(key);
    if (ready) { nat.made.delete(key); resolve(ready); return; }
    const timer = setTimeout(() => { nat.waiting.delete(key); reject(new Error('too slow')); }, patience(i));
    nat.waiting.set(key, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
  });
  const playFrom = async i => {
    if (run !== _wmSpeakRun) return;
    if (i >= pieces.length) { finish(); return; }
    let audio;
    try {
      audio = await made(i);
      if (nat.ctx && nat.ctx.state !== 'running') await nat.ctx.resume().catch(() => {});
      if (!nat.ctx || nat.ctx.state !== 'running') throw new Error('no sound output');
    } catch {
      if (run !== _wmSpeakRun) return;
      nat.waiting.clear(); nat.made.clear();
      if (nat.worker) nat.worker.postMessage({ type: 'stop', run });
      backup(i);
      return;
    }
    if (run !== _wmSpeakRun) return;
    const buffer = nat.ctx.createBuffer(1, audio.samples.length, audio.rate);
    buffer.getChannelData(0).set(audio.samples);
    const src = nat.ctx.createBufferSource();
    src.buffer = buffer; src.connect(nat.ctx.destination);
    let moved = false;
    const next = () => {
      if (moved) return;
      moved = true; clearTimeout(stuck);
      if (nat.source === src) nat.source = null;
      setTimeout(() => playFrom(i + 1), pieces[i].gap);
    };
    const stuck = setTimeout(next, buffer.duration * 1000 + 1500);   // in case the "ended" event never comes
    src.onended = next;
    nat.source = src;
    src.start();
  };
  playFrom(0);
}

const wmNaturalSample = () => wmSpeak('This is how I sound. Not bad for someone who lives in a spreadsheet.');
function wmNaturalTurnOn() {
  wmStore.set('wmNatural', '1');
  _wmNat.state = 'off'; _wmNat.greet = true;   // says hello once it is ready
  wmNaturalUnlock(); wmNaturalStart(); wmNaturalShow();
}
// "Use it anyway", on a computer too slow to keep up: their choice, remembered
function wmNaturalAnyway() { wmStore.set('wmNaturalAnyway', '1'); wmNaturalTurnOn(); }
function wmNaturalTurnOff() {
  wmStopSpeaking();
  wmStore.set('wmNatural', '0'); wmStore.set('wmNaturalAnyway', '0'); wmStore.set('wmNaturalPace', '');
  if (_wmNat.worker) _wmNat.worker.terminate();
  Object.assign(_wmNat, { worker: null, state: 'off', greet: false });
  wmNaturalShow();
}
function wmPickNatural(id) { wmStore.set('wmNaturalVoice', id); wmNaturalUnlock(); wmNaturalSample(); }

// The natural voice's part of the voice menu: the offer, the download, then the choice of voice
function wmNaturalShow() {
  const box = document.getElementById('wmNatural');
  if (!box) return;
  box.classList.toggle('hidden', !wmNaturalCan());
  const wanted = wmStore.get('wmNatural', '0') === '1', nat = _wmNat, picked = wmNaturalVoiceId();
  const off = '<button type="button" class="wm-natural-link" onclick="wmNaturalTurnOff()">Turn off</button>';
  box.innerHTML = !wanted
    ? `<div class="wm-natural-head"><b>Natural voice</b><button type="button" class="btn btn-primary btn-sm" onclick="wmNaturalTurnOn()">Turn on</button></div>
       <p>A human-sounding voice built into Wasteman, the same in every browser. It is a one-off download of about 115 MB and then runs on this computer. It takes a moment to start speaking, so it suits a computer better than a phone.</p>`
    : nat.state === 'failed'
    ? `<div class="wm-natural-head"><b>Natural voice</b><span><button type="button" class="wm-natural-link" onclick="wmNaturalTurnOn()">Try again</button> · ${off}</span></div>
       <p>It could not be loaded, so the voice below is being used. ${esc(nat.error)}</p>`
    : nat.state === 'slow'
    ? `<div class="wm-natural-head"><b>Natural voice</b><span><button type="button" class="wm-natural-link" onclick="wmNaturalAnyway()">Use it anyway</button> · ${off}</span></div>
       <p>This computer needs about ${Math.round(nat.pace)} seconds to make each second of speech, which is too slow to hold a conversation, so the voice below is being used instead.</p>`
    : nat.state === 'ready'
    ? `<div class="wm-natural-head"><b>Natural voice</b>${off}</div>
       <select id="wmNaturalVoice" aria-label="Natural voice" onchange="wmPickNatural(this.value)">${WM_NATURAL_VOICES.map(([id, name, accent]) =>
         `<option value="${id}"${id === picked ? ' selected' : ''}>${name} (${accent})</option>`).join('')}</select>
       <p>Wasteman speaks in this voice. ${nat.pace > 1.2 ? 'On this computer it will pause between phrases while it works out the next one.' : 'The one below is only the backup.'}</p>`
    : `<div class="wm-natural-head"><b>Natural voice</b>${off}</div>
       <div class="wm-natural-bar"><i style="width:${nat.pct ?? 4}%"></i></div>
       <p>${nat.step === 'pace' ? 'Checking how quickly this computer can speak…' : nat.pct != null && nat.pct < 100 ? `Downloading the voice… ${nat.pct}%` : 'Getting the voice ready…'} You can carry on; the voice below is used until it is ready.</p>`;
  // While the natural voice does the talking, the browser's voices are just the backup
  const inUse = wanted && nat.state === 'ready', label = document.querySelector('label[for="wmVoiceSelect"]');
  if (label) label.textContent = inUse ? 'Backup' : 'Voice';
  document.getElementById('wmVoiceHint')?.classList.toggle('hidden', inUse);
}

// Voice menu: choose the voice and how fast it talks
function wmToggleVoiceMenu() {
  const menu = document.getElementById('wmVoiceMenu');
  if (!menu) return;
  const show = menu.classList.toggle('hidden') === false;
  if (!show) return;
  wmNaturalShow();
  const voices = wmVoices(), current = wmVoice(), sel = document.getElementById('wmVoiceSelect');
  const option = v => `<option value="${esc(v.name)}"${current && v.name === current.name ? ' selected' : ''}>${esc(v.name.replace(/^(Microsoft|Google)\s+/, '').replace(/\s+Online \(Natural\)/, ' (natural)'))}</option>`;
  const group = (label, list) => (list.length ? `<optgroup label="${label}">${list.map(option).join('')}</optgroup>` : '');
  sel.innerHTML = voices.length
    ? group('Most human', voices.filter(v => wmVoiceGrade(v) === 2)) + group('Standard', voices.filter(v => wmVoiceGrade(v) < 2))
    : '<option value="">No voices on this device</option>';
  document.getElementById('wmRate').value = wmStore.get('wmRate', '1');
  // The voices belong to the browser and the device, so say how to get a better one
  const apple = /Mac|iPhone|iPad/.test(navigator.userAgent), phone = /iPhone|iPad|Android/.test(navigator.userAgent);
  document.getElementById('wmVoiceHint').textContent = voices.some(v => wmVoiceGrade(v) === 2)
    ? 'The voices under "Most human" are the natural ones on this device.'
    : phone && !apple ? 'These voices come from your phone. On a computer, Microsoft Edge has free, properly human ones.'
    : apple ? 'For a properly human voice, add an Enhanced or Premium English voice in Settings, Accessibility, Spoken Content' + (phone ? '.' : ', or open the tracker in Microsoft Edge.')
    : 'This browser only has basic voices. For a properly human one, open the tracker in Microsoft Edge: its natural voices are free and Wasteman picks one by itself.';
}
function wmPickVoice(name) {
  wmStore.set('wmVoice', name);
  wmSpeak('This is how I sound. Not bad for someone who lives in a spreadsheet.');
}
function wmSetRate(v) { wmStore.set('wmRate', String(v)); }
if (window.speechSynthesis && window.speechSynthesis.addEventListener) window.speechSynthesis.addEventListener('voiceschanged', () => {
  if (!document.getElementById('wmVoiceMenu')?.classList.contains('hidden')) { document.getElementById('wmVoiceMenu').classList.add('hidden'); wmToggleVoiceMenu(); }
});

// The strip under the header: what the voice chat is doing right now
function wmVoiceState(state) {
  const bar = document.getElementById('wmVoiceBar'), mic = document.getElementById('wmMic');
  mic?.classList.toggle('wm-mic--live', state === 'listening');
  mic?.classList.toggle('wm-mic--on', _wmVoiceChat && state !== 'listening');
  if (!bar) return;
  bar.className = 'wm-voicebar' + (_wmVoiceChat && state ? ` is-${state}` : ' hidden');
  const label = { listening: 'Listening… ask away', thinking: 'Thinking…', speaking: 'Speaking… tap the mic to cut in' }[state] || '';
  bar.querySelector('.wm-voicebar-text').textContent = label;
}

function wmStopVoiceChat() {
  _wmVoiceChat = false; _wmSilences = 0;
  if (_wmRecognition) { try { _wmRecognition.abort(); } catch { /* not running */ } }
  _wmListening = false;
  wmStopSpeaking();
  wmVoiceState('');
}

// The mic button: starts the voice chat; while Wasteman is talking it cuts in; otherwise it stops
async function wmToggleMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (_wmVoiceChat) {
    if (_wmSpeaking && !_wmListening) { wmStopSpeaking(); wmListen(); }
    else wmStopVoiceChat();
    return;
  }
  // Firefox and others simply don't implement the API
  if (!SR) {
    showToast('Voice chat isn\'t supported in this browser. Use Chrome, Edge or Safari, or type your question.', 'error', 6000);
    return;
  }
  // Brave exposes SpeechRecognition but disables Google's speech service for
  // privacy, so it never returns a transcript. Detect it and tell the user.
  try {
    if (navigator.brave && await navigator.brave.isBrave()) {
      showToast('Brave blocks voice recognition for privacy, so it can\'t convert speech here. Type your question, or use Chrome/Edge/Safari for voice.', 'error', 7000);
      return;
    }
  } catch { /* isBrave() unavailable — carry on */ }
  _wmVoiceChat = true; _wmSilences = 0;
  // Phones only let a page talk after a tap: say nothing, now, so later answers may be spoken
  if (window.speechSynthesis) { const hush = new SpeechSynthesisUtterance(' '); hush.volume = 0; window.speechSynthesis.speak(hush); }
  wmNaturalUnlock(); wmNaturalStart();
  wmListen();
}

// Listens for one question and sends it
function wmListen() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR || !_wmVoiceChat || _wmListening || window._wmBusy) return;
  _wmRecognition = new SR();
  _wmRecognition.lang = 'en-GB';
  _wmRecognition.interimResults = true;
  _wmRecognition.continuous = false;

  let sent = false, transcript = '', failed = false;
  const send = () => {
    if (sent) return;
    sent = true; _wmSilences = 0;
    const input = document.getElementById('wmInput');
    if (input && transcript) input.value = transcript;
    setTimeout(() => wmSend(), 80);
  };

  _wmRecognition.onstart = () => { _wmListening = true; wmVoiceState('listening'); };
  _wmRecognition.onresult = (ev) => {
    transcript = Array.from(ev.results).map(r => r[0].transcript).join('');
    const input = document.getElementById('wmInput');
    if (input) input.value = transcript;
    // Send as soon as we get a final result; onend will catch it if isFinal never fires
    if (ev.results[ev.results.length - 1].isFinal) send();
  };
  _wmRecognition.onend = () => {
    _wmListening = false;
    // Chrome desktop can fire onend before onresult delivers the final transcript.
    if (transcript.trim()) { send(); return; }
    if (sent || failed || !_wmVoiceChat) return;
    // Heard nothing: listen once more, then pause so the mic is not left open
    if (++_wmSilences < 2) { wmListen(); return; }
    wmStopVoiceChat();
    showToast('Voice chat paused. Tap the mic to carry on.', 'info');
  };
  _wmRecognition.onerror = (ev) => {
    _wmListening = false;
    if (ev?.error === 'no-speech' || ev?.error === 'aborted') return; // onend decides what happens next
    failed = true;
    const reasons = {
      'not-allowed':         'Microphone blocked — click the padlock in the address bar and allow microphone access, then reload.',
      'service-not-allowed': 'Microphone blocked — allow mic access for this site in browser settings.',
      'audio-capture':       'No microphone found. Check your mic is connected and enabled.',
      'network':             'This browser couldn\'t reach a speech service (Brave and some browsers block it). Type your question, or use Chrome/Edge/Safari for voice.',
    };
    wmStopVoiceChat();
    showToast(reasons[ev?.error] ?? `Voice input error: ${ev?.error || 'unknown'}`, 'error');
  };
  try {
    _wmRecognition.start();
  } catch (e) {
    // start() throws if called while already running, or on insecure (non-HTTPS) origins
    wmStopVoiceChat();
    showToast(location.protocol === 'https:' || location.hostname === 'localhost'
      ? 'Couldn\'t start the microphone — try again.'
      : 'Voice chat needs a secure (HTTPS) connection.', 'error');
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// TYPE-TO-SEARCH DROPDOWNS
// Any <select data-search> gets a box you can type in. The real select stays in the
// page (out of sight) and keeps its value and its change event, so nothing that reads
// it had to change. data-search="person" lists people with their initials and job.
// ═════════════════════════════════════════════════════════════════════════════
const _cbxOf = new WeakMap();   // select -> its search box
let _cbxOpen = null;            // the box whose list is showing
let _cbxList = null;            // the one floating list, shared by every box
const _cbxValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
const _cbxIndex = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex');
const cbxFold = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Whoever an option stands for, from whichever staff list is loaded
function cbxPerson(value) {
  const id = Number(value);
  if (!id) return null;
  for (const pool of [employees, _dealStaffCache, _portTeamStaff]) {
    const hit = Array.isArray(pool) && pool.find(e => Number(e.id) === id);
    if (hit) return hit;
  }
  return null;
}

function cbxOptions(st) {
  const out = [];
  const add = (o, group) => {
    const label = o.textContent.trim();
    const who = st.person && /^\d+$/.test(o.value) ? cbxPerson(o.value) : null;
    let sub = o.dataset.sub || '';
    if (!sub && who) sub = [who.job_title, who.department].filter(Boolean).filter(x => !label.includes(x)).join(' · ');
    out.push({
      value: o.value, label, sub, group, blank: o.value === '',
      always: /^\+\s|…$/.test(label),                    // "+ Add a new…", "Someone outside…" stay on offer
      person: st.person && /^\d+$/.test(o.value),
    });
  };
  Array.from(st.sel.children).forEach(n => {
    if (n.tagName === 'OPTGROUP') Array.from(n.children).forEach(o => { if (!o.disabled) add(o, n.label); });
    else if (n.tagName === 'OPTION' && !n.disabled) add(n, '');
  });
  return out;
}

// Best first: the name starts with it, then a word in the name does, then it is somewhere in the name or job
function cbxScore(o, q, words) {
  const name = cbxFold(o.label);
  if (name.startsWith(q)) return 0;
  const parts = name.split(/[\s\-'(),.·/&]+/).filter(Boolean);
  if (parts.some(p => p.startsWith(q))) return 1;
  if (words.length > 1 && words.every(w => parts.some(p => p.startsWith(w)))) return 1;
  if (name.includes(q)) return 2;
  const all = name + ' ' + cbxFold(o.sub);
  return words.every(w => all.includes(w)) ? 3 : -1;
}

function cbxMark(label, q) {
  const folded = cbxFold(label);
  const at = q ? folded.indexOf(q) : -1;
  if (at < 0 || folded.length !== label.length) return esc(label);
  return esc(label.slice(0, at)) + '<mark>' + esc(label.slice(at, at + q.length)) + '</mark>' + esc(label.slice(at + q.length));
}

function cbxListEl() {
  if (_cbxList) return _cbxList;
  const list = document.createElement('div');
  list.id = 'cbxList'; list.className = 'cbx-list'; list.hidden = true;
  list.setAttribute('role', 'listbox');
  // Keep the typing box focused while the list is clicked or scrolled
  list.addEventListener('mousedown', e => e.preventDefault());
  list.addEventListener('click', e => {
    const row = e.target.closest('.cbx-opt');
    const st = _cbxOpen;
    if (row && st && st.rows[Number(row.dataset.i)]) cbxPick(st, st.rows[Number(row.dataset.i)].value);
  });
  list.addEventListener('mousemove', e => {
    const row = e.target.closest('.cbx-opt');
    const st = _cbxOpen;
    if (!row || !st || Number(row.dataset.i) === st.active) return;
    st.active = Number(row.dataset.i);
    cbxShowActive(st, false);
  });
  document.body.appendChild(list);
  window.addEventListener('resize', () => { if (_cbxOpen) cbxPlace(_cbxOpen); });
  document.addEventListener('scroll', e => { if (_cbxOpen && e.target !== list) cbxPlace(_cbxOpen); }, true);
  return (_cbxList = list);
}

function cbxDraw(st) {
  const list = cbxListEl();
  const typed = st.typing ? st.input.value.trim() : '';
  const q = cbxFold(typed), words = q.split(/\s+/).filter(Boolean);
  const opts = cbxOptions(st);
  const cur = _cbxValue.get.call(st.sel);
  if (!q) {
    st.rows = opts;
    st.active = opts.findIndex(o => o.value === cur);
  } else {
    const hits = [];
    opts.forEach((o, i) => {
      if (o.blank || o.always) return;
      const s = cbxScore(o, q, words);
      if (s >= 0) hits.push({ o, s, i });
    });
    hits.sort((a, b) => a.s - b.s || a.i - b.i);
    st.rows = hits.map(h => h.o).concat(opts.filter(o => o.always));
    st.active = hits.length ? 0 : -1;
  }
  let html = '', group = '';
  if (q && !st.rows.some(o => !o.always)) html += `<div class="cbx-none">${st.person ? 'Nobody' : 'Nothing'} matches “${esc(typed)}”</div>`;
  st.rows.forEach((o, i) => {
    if (!q && o.group !== group) { group = o.group; if (group) html += `<div class="cbx-group">${esc(group)}</div>`; }
    const av = o.person ? `<span class="cbx-av" aria-hidden="true">${esc(empInitials(o.label.replace(/\(.*?\)/g, ' ')))}</span>` : '';
    const mark = !q ? '' : cbxFold(o.label).includes(q) ? q : words[0];
    html += `<div class="cbx-opt${o.value === cur ? ' is-current' : ''}${o.blank ? ' cbx-opt--blank' : ''}${o.always ? ' cbx-opt--action' : ''}" role="option" id="cbxOpt${i}" data-i="${i}" aria-selected="${o.value === cur}">${av}<span class="cbx-text"><span class="cbx-name">${cbxMark(o.label, mark)}</span>${o.sub ? `<span class="cbx-sub">${esc(o.sub)}</span>` : ''}</span></div>`;
  });
  list.innerHTML = html;
  list.classList.toggle('cbx-list--person', st.person);
  cbxShowActive(st, true);
}

function cbxShowActive(st, scroll) {
  const list = _cbxList;
  if (!list) return;
  list.querySelectorAll('.cbx-opt.is-active').forEach(r => r.classList.remove('is-active'));
  const row = st.active >= 0 ? list.querySelector(`#cbxOpt${st.active}`) : null;
  if (row) {
    row.classList.add('is-active');
    st.input.setAttribute('aria-activedescendant', row.id);
    if (scroll) row.scrollIntoView({ block: 'nearest' });
  } else {
    st.input.removeAttribute('aria-activedescendant');
    if (scroll) list.scrollTop = 0;
  }
}

function cbxPlace(st) {
  const list = _cbxList;
  if (!list || list.hidden) return;
  if (!st.sel.isConnected) { cbxHide(st); return; }
  const r = st.input.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  const width = Math.min(Math.max(r.width, 270), vw - 16);
  const below = vh - r.bottom - 10, above = r.top - 10;
  const up = below < 190 && above > below;
  list.style.width = width + 'px';
  list.style.left = Math.max(8, Math.min(r.left, vw - width - 8)) + 'px';
  list.style.maxHeight = Math.max(110, Math.min(320, up ? above : below)) + 'px';
  list.style.top = up ? '' : (r.bottom + 4) + 'px';
  list.style.bottom = up ? (window.innerHeight - r.top + 4) + 'px' : '';
}

function cbxShow(st) {
  if (st.sel.disabled) return;
  if (_cbxOpen && _cbxOpen !== st) cbxHide(_cbxOpen);
  _cbxOpen = st;
  cbxListEl().hidden = false;
  st.input.setAttribute('aria-expanded', 'true');
  st.wrap.classList.add('is-open');
  cbxDraw(st);
  cbxPlace(st);
  cbxShowActive(st, true);
}

function cbxHide(st) {
  if (_cbxOpen === st) { _cbxOpen = null; if (_cbxList) _cbxList.hidden = true; }
  st.typing = false;
  st.wrap.classList.remove('is-open');
  st.input.setAttribute('aria-expanded', 'false');
  st.input.removeAttribute('aria-activedescendant');
  cbxSync(st);
}

function cbxPick(st, value) {
  const before = _cbxValue.get.call(st.sel);
  _cbxValue.set.call(st.sel, value);
  cbxHide(st);
  if (_cbxValue.get.call(st.sel) !== before) st.sel.dispatchEvent(new Event('change', { bubbles: true }));
}

// Show what the select holds: its chosen option's words, or the empty choice as a hint
function cbxSync(st) {
  const sel = st.sel;
  const opt = sel.options[_cbxIndex.get.call(sel)];
  const blankOpt = Array.from(sel.options).find(o => o.value === '');
  const isBlank = !opt || opt.value === '';
  st.input.placeholder = blankOpt ? blankOpt.textContent.trim() : (st.person ? 'Type a name' : 'Type to search');
  if (!(st.typing && _cbxOpen === st)) st.input.value = isBlank ? '' : opt.textContent.trim();
  st.wrap.classList.toggle('cbx--clearable', !isBlank && !!blankOpt && !sel.disabled);
  st.input.disabled = sel.disabled;
  st.wrap.style.display = sel.hidden || sel.style.display === 'none' || sel.classList.contains('hidden') ? 'none' : '';
}

function cbxEnhance(sel) {
  if (_cbxOf.has(sel) || sel.multiple) return;
  const person = sel.dataset.search === 'person';
  const wrap = document.createElement('span');
  wrap.className = 'cbx' + (person ? ' cbx--person' : '');
  const labelEl = (sel.id && document.querySelector(`label[for="${CSS.escape(sel.id)}"]`)) || sel.closest('.form-group')?.querySelector('label');
  const label = sel.getAttribute('aria-label') || (labelEl ? labelEl.textContent.trim() : '') || (person ? 'Person' : 'Choose');
  wrap.innerHTML = `<input type="text" class="cbx-input" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false" aria-controls="cbxList" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="${esc(label)}"><button type="button" class="cbx-clear" tabindex="-1" aria-label="Clear">✕</button><span class="cbx-caret" aria-hidden="true"></span>`;
  sel.before(wrap);
  wrap.appendChild(sel);
  sel.classList.add('cbx-native');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');
  const input = wrap.querySelector('.cbx-input');
  const st = { sel, wrap, input, person, typing: false, active: -1, rows: [] };
  _cbxOf.set(sel, st);

  // Code that sets the select's value, or fills it again, shows up in the box
  Object.defineProperty(sel, 'value', { configurable: true, get() { return _cbxValue.get.call(sel); }, set(v) { _cbxValue.set.call(sel, v); cbxSync(st); } });
  Object.defineProperty(sel, 'selectedIndex', { configurable: true, get() { return _cbxIndex.get.call(sel); }, set(v) { _cbxIndex.set.call(sel, v); cbxSync(st); } });
  new MutationObserver(() => { cbxSync(st); if (_cbxOpen === st) { cbxDraw(st); cbxPlace(st); } })
    .observe(sel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'disabled', 'hidden'] });
  sel.addEventListener('change', () => cbxSync(st));
  // Focus meant for the select goes to the box (and never leaves it, if it is there already)
  sel.focus = opts => input.focus(opts);
  sel.addEventListener('focus', () => input.focus());

  input.addEventListener('focus', () => { cbxSync(st); input.select(); });
  input.addEventListener('click', () => { if (_cbxOpen !== st) { cbxShow(st); if (!st.typing) input.select(); } });
  input.addEventListener('input', () => {
    st.typing = true;
    if (_cbxOpen !== st) cbxShow(st); else { cbxDraw(st); cbxPlace(st); }
  });
  input.addEventListener('keydown', e => {
    const open = _cbxOpen === st;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { cbxShow(st); return; }
      const n = st.rows.length;
      if (!n) return;
      st.active = st.active < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (st.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      cbxShowActive(st, true);
    } else if (e.key === 'Enter' && open) {
      e.preventDefault(); e.stopPropagation();
      const o = st.rows[st.active];
      if (o) cbxPick(st, o.value); else cbxHide(st);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault(); e.stopPropagation();
      cbxHide(st);
      input.select();
    }
  });
  input.addEventListener('blur', () => {
    if (_cbxOpen !== st && !st.typing) return;
    // Left with the box emptied means "none"; left with a full name typed means that person
    const typed = cbxFold(input.value).trim();
    const opts = st.typing ? cbxOptions(st) : [];
    const exact = typed ? opts.filter(o => !o.blank && cbxFold(o.label) === typed) : [];
    if (st.typing && !typed && opts.some(o => o.blank)) cbxPick(st, '');
    else if (exact.length === 1) cbxPick(st, exact[0].value);
    else cbxHide(st);
  });
  wrap.querySelector('.cbx-clear').addEventListener('mousedown', e => e.preventDefault());
  wrap.querySelector('.cbx-clear').addEventListener('click', () => { cbxPick(st, ''); input.focus(); });
  if (labelEl && labelEl.getAttribute('for') !== sel.id) labelEl.addEventListener('click', () => input.focus());
  cbxSync(st);
}

function cbxScan() {
  document.querySelectorAll('select[data-search]').forEach(sel => { if (!_cbxOf.has(sel)) cbxEnhance(sel); });
  if (_cbxOpen && !_cbxOpen.sel.isConnected) { _cbxOpen = null; if (_cbxList) _cbxList.hidden = true; }
}
new MutationObserver(muts => { if (muts.some(m => m.addedNodes.length || m.removedNodes.length)) cbxScan(); })
  .observe(document.body, { childList: true, subtree: true });
cbxScan();

// ═════════════════════════════════════════════════════════════════════════════
// CALENDAR: DRAG ACROSS DAYS TO BOOK TIME OFF
// A click on a day still opens that day. Press and drag across days (press and hold
// first on a phone) to pick a run of them, then say who is off.
// ═════════════════════════════════════════════════════════════════════════════
let _calDays = {};          // date -> { entries, reminders, holidays } for the month on screen
let _calHolidays = {};      // year -> the bank holidays, fetched once
let _calDrag = null;        // the drag under way
let _calSkipClick = false;  // the click that ends a drag is not a click on a day

async function calLoadHolidays(year) {
  if (_calHolidays[year]) return _calHolidays[year];
  let list = [];
  try { const r = await fetch(`/api/bank-holidays?year=${year}`); if (r.ok) list = await r.json(); } catch {}
  return (_calHolidays[year] = Array.isArray(list) ? list : []);
}
const CAL_REGIONS = { GB: 'England & Wales', AE: 'UAE', PH: 'Philippines', ALL: 'everyone' };
const calHolidayLabel = h => `${h.name}${h.region && h.region !== 'ALL' ? ` (${CAL_REGIONS[h.region] || h.region})` : ''}`;
const calDayLabel = (d, opts) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', opts || { weekday: 'short', day: 'numeric', month: 'short' });
const calDaysText = n => `${n} day${n === 1 ? '' : 's'}`;

function calDragRange() {
  const d = _calDrag;
  return d.start <= d.end ? [d.start, d.end] : [d.end, d.start];
}

function calPaintDrag(x, y) {
  const [a, b] = calDragRange();
  let weekdays = 0;
  document.querySelectorAll('#calGrid .cal-cell[data-date]').forEach(c => {
    const on = c.dataset.date >= a && c.dataset.date <= b;
    c.classList.toggle('cal-sel', on);
    if (on && !c.classList.contains('weekend')) weekdays++;
  });
  let tip = document.getElementById('calDragTip');
  if (!tip) { tip = document.createElement('div'); tip.id = 'calDragTip'; tip.className = 'cal-drag-tip'; document.body.appendChild(tip); }
  const short = { day: 'numeric', month: 'short' };
  tip.textContent = `${a === b ? calDayLabel(a, short) : `${calDayLabel(a, short)} to ${calDayLabel(b, short)}`} · ${weekdays} weekday${weekdays === 1 ? '' : 's'}`;
  tip.hidden = false;
  const w = tip.offsetWidth;
  tip.style.left = Math.max(8, Math.min(x + 14, window.innerWidth - w - 8)) + 'px';
  tip.style.top = Math.max(8, y - 40) + 'px';
}

function calEndDrag() {
  if (_calDrag) clearTimeout(_calDrag.timer);
  _calDrag = null;
  document.querySelectorAll('#calGrid .cal-sel').forEach(c => c.classList.remove('cal-sel'));
  document.getElementById('calGrid')?.classList.remove('is-dragging');
  const tip = document.getElementById('calDragTip');
  if (tip) tip.hidden = true;
}

function calOpenDay(date) {
  const day = _calDays[date];
  if (day) openDayModal(date, day.entries, day.reminders);
}

function calInitGrid() {
  const grid = document.getElementById('calGrid');
  if (!grid || grid.dataset.ready) return;
  grid.dataset.ready = '1';
  const canBook = () => currentUser && currentUser.role !== 'employee';

  grid.addEventListener('pointerdown', e => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0) || !canBook()) return;
    const cell = e.target.closest('.cal-cell[data-date]');
    if (!cell) return;
    calEndDrag();
    const touch = e.pointerType === 'touch';
    const d = _calDrag = { start: cell.dataset.date, end: cell.dataset.date, id: e.pointerId, x: e.clientX, y: e.clientY, touch, live: !touch, ranged: false };
    // A finger scrolls the month sideways; holding still for a moment starts picking days instead
    if (touch) d.timer = setTimeout(() => {
      if (_calDrag !== d) return;
      d.live = d.ranged = true;
      grid.classList.add('is-dragging');
      if (navigator.vibrate) navigator.vibrate(12);
      calPaintDrag(d.x, d.y);
    }, 380);
  });

  window.addEventListener('pointermove', e => {
    const d = _calDrag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.live) { if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) calEndDrag(); return; }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const cell = el ? el.closest('#calGrid .cal-cell[data-date]') : null;
    if (cell && cell.dataset.date !== d.end) { d.end = cell.dataset.date; d.ranged = true; grid.classList.add('is-dragging'); }
    if (d.ranged) calPaintDrag(e.clientX, e.clientY);
  });

  window.addEventListener('pointerup', e => {
    const d = _calDrag;
    if (!d || e.pointerId !== d.id) return;
    const picked = d.live && d.ranged ? calDragRange() : null;
    calEndDrag();
    if (!picked) return;                         // a plain click: the click handler opens the day
    _calSkipClick = true;
    setTimeout(() => { _calSkipClick = false; }, 400);
    const who = document.getElementById('calEmpFilter')?.value || '';
    setTimeout(() => openTimeOff({ start: picked[0], end: picked[1], employeeId: who }), d.touch ? 60 : 0);
  });
  window.addEventListener('pointercancel', e => { if (_calDrag && e.pointerId === _calDrag.id) calEndDrag(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && _calDrag) calEndDrag(); });
  // Once days are being picked with a finger, the page must not scroll under it
  grid.addEventListener('touchmove', e => { if (_calDrag && _calDrag.live && e.cancelable) e.preventDefault(); }, { passive: false });
  grid.addEventListener('contextmenu', e => { if (_calDrag && _calDrag.touch) e.preventDefault(); });
  grid.addEventListener('dragstart', e => e.preventDefault());

  grid.addEventListener('click', e => {
    if (_calSkipClick) { _calSkipClick = false; return; }
    const cell = e.target.closest('.cal-cell[data-date]');
    if (cell) calOpenDay(cell.dataset.date);
  });
  // Keyboard: arrows move between days, Enter opens the day, B books time off from it
  grid.addEventListener('keydown', e => {
    const cell = e.target.closest('.cal-cell[data-date]');
    if (!cell) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) {
      const cells = Array.from(grid.querySelectorAll('.cal-cell[data-date]'));
      const next = cells[cells.indexOf(cell) + step];
      if (next) { e.preventDefault(); cells.forEach(c => { c.tabIndex = c === next ? 0 : -1; }); next.focus(); }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault(); calOpenDay(cell.dataset.date);
    } else if ((e.key === 'b' || e.key === 'B') && canBook() && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault(); openTimeOff({ start: cell.dataset.date, end: cell.dataset.date, employeeId: document.getElementById('calEmpFilter')?.value || '' });
    }
  });
}

// ─── Book time off for someone: one day or a run of days ─────────────────────
let _timeOff = null;

function openTimeOff(opts = {}) {
  if (!currentUser || currentUser.role === 'employee') return;
  const start = opts.start || today();
  const end = opts.end && opts.end >= start ? opts.end : start;
  const t = _timeOff = { perDay: 1, seq: 0, preview: null, saving: false };
  const who = opts.employeeId ? String(opts.employeeId) : '';
  payDialog('timeOffModal', `
    <div class="modal-header"><h2>Book time off</h2><button class="modal-close" onclick="closeModal('timeOffModal')">✕</button></div>
    <div class="form-group to-gap">
      <label for="toWho">Who is off</label>
      <select id="toWho" data-search="person" onchange="timeOffChanged()">
        <option value="">Choose a person</option>${employees.map(e => `<option value="${Number(e.id)}"${String(e.id) === who ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}
      </select>
    </div>
    <div class="form-row">
      <div class="form-group"><label for="toStart">First day</label><input type="date" id="toStart" value="${start}" onchange="timeOffChanged('start')"></div>
      <div class="form-group"><label for="toEnd">Last day</label><input type="date" id="toEnd" value="${end}" min="${start}" onchange="timeOffChanged('end')"></div>
    </div>
    <div class="to-opts">
      <div class="emp-seg" role="group" aria-label="Full or half days">
        <button type="button" class="active" data-v="1" onclick="timeOffKind(1)">Full days</button>
        <button type="button" data-v="0.5" onclick="timeOffKind(0.5)">Half days</button>
      </div>
      ${currentUser.role === 'admin' ? `<label class="to-check" title="The days are still logged and still count in their days used. They just never reduce their pay."><input type="checkbox" id="toNoDeduct"> Don’t take these off their pay</label>` : ''}
    </div>
    <div class="form-group to-gap"><label for="toNote">Note <span class="dm-opt">optional</span></label><input type="text" id="toNote" maxlength="300" placeholder="e.g. Annual leave" autocomplete="off"></div>
    <div class="to-sum-wrap"><div class="to-summary" id="toSummary" aria-live="polite"></div></div>
    <div class="modal-footer"><button class="btn btn-ghost" onclick="closeModal('timeOffModal')">Cancel</button><button class="btn btn-primary" id="toGo" onclick="saveTimeOff()" disabled>Book time off</button></div>`, 500);
  timeOffChanged();
  if (!who) setTimeout(() => { if (_timeOff === t) document.getElementById('toWho')?.focus(); }, 80);
}

function timeOffKind(v) {
  if (!_timeOff) return;
  _timeOff.perDay = v === 0.5 ? 0.5 : 1;
  document.querySelectorAll('#timeOffModal .emp-seg button').forEach(b => b.classList.toggle('active', Number(b.dataset.v) === _timeOff.perDay));
  timeOffChanged();
}

// Anything changed: ask the server which days that really is for this person
function timeOffChanged(which) {
  const t = _timeOff;
  const who = document.getElementById('toWho'), s = document.getElementById('toStart'), e = document.getElementById('toEnd');
  const box = document.getElementById('toSummary'), go = document.getElementById('toGo');
  if (!t || !who || !box) return;
  if (which === 'start' && s.value && (!e.value || e.value < s.value)) e.value = s.value;
  if (which === 'end' && e.value && s.value && e.value < s.value) s.value = e.value;
  e.min = s.value || '';
  t.preview = null;
  go.disabled = true; go.textContent = 'Book time off';
  const seq = ++t.seq;
  if (!who.value) { box.innerHTML = '<p class="to-hint">Choose who is off, and the days are worked out for you.</p>'; return; }
  if (!s.value || !e.value) { box.innerHTML = '<p class="to-hint">Choose the first and last day.</p>'; return; }
  box.classList.add('is-loading');
  fetch(`/api/time-off/preview?employee_id=${encodeURIComponent(who.value)}&start=${s.value}&end=${e.value}&is_day_off=${t.perDay}`)
    .then(async r => ({ ok: r.ok, body: await r.json().catch(() => ({})) }))
    .catch(() => ({ ok: false, body: {} }))
    .then(({ ok, body }) => {
      if (_timeOff !== t || seq !== t.seq) return;      // an older answer, or the form has gone
      box.classList.remove('is-loading');
      if (!ok) { box.innerHTML = `<p class="to-hint to-bad">${esc(body.error || 'Could not work out the days. Check the dates and try again.')}</p>`; return; }
      t.preview = body;
      timeOffDraw();
    });
}

function timeOffDraw() {
  const t = _timeOff, p = t && t.preview;
  const box = document.getElementById('toSummary'), go = document.getElementById('toGo');
  if (!p || !box) return;
  const whoId = document.getElementById('toWho').value;
  const person = employees.find(x => String(x.id) === whoId);
  const first = ((person && person.name) || '').trim().split(/\s+/)[0] || 'They';
  const days = p.working_days, n = days.length;
  const skippedDays = p.skipped || [];
  const weekend = skippedDays.filter(x => x.weekend).length;
  const holidays = skippedDays.filter(x => x.bank_holiday);
  const left = [];
  if (weekend) left.push(`${weekend} weekend day${weekend === 1 ? '' : 's'}`);
  holidays.forEach(h => left.push(`${esc(h.reason)} (${calDayLabel(h.date, { day: 'numeric', month: 'short' })})`));
  if (!n) {
    box.innerHTML = `<p class="to-hint to-bad">There are no working days in those dates${left.length ? `: ${left.join(', ')}` : ''}.</p>`;
    go.disabled = true;
    return;
  }
  const total = n * t.perDay;
  const range = n === 1 ? calDayLabel(days[0]) : `${calDayLabel(days[0])} to ${calDayLabel(days[n - 1])}`;
  let html = `<div class="to-total"><b>${calDaysText(total)} off</b><span>${range}${t.perDay === 0.5 ? ` · ${n} half day${n === 1 ? '' : 's'}` : ''}</span></div>`;
  if (left.length) html += `<p class="to-line">Left out: ${left.join(', ')}.</p>`;
  const already = p.already_off || [];
  if (already.length) {
    const shown = already.slice(0, 4).map(d => calDayLabel(d, { day: 'numeric', month: 'short' })).join(', ') + (already.length > 4 ? ` and ${already.length - 4} more` : '');
    html += `<p class="to-line to-warn">${esc(first)} is already off on ${shown}. ${already.length === 1 ? 'That day is' : 'Those days are'} updated, not counted twice.</p>`;
  }
  const a = p.allowance;
  if (a && typeof a.remaining === 'number') {
    const fresh = (n - already.length) * t.perDay;
    const after = a.remaining - fresh;
    html += `<p class="to-line${after < 0 ? ' to-warn' : ''}">${a.year} allowance: ${calDaysText(a.remaining)} left now, ${after < 0 ? `<b>${calDaysText(-after)} over</b>` : `<b>${calDaysText(after)}</b> left`} after this.</p>`;
  }
  box.innerHTML = html;
  go.disabled = !!t.saving;
  go.textContent = `${already.length === n ? 'Update' : 'Book'} ${calDaysText(total)} for ${first}`;
}

async function saveTimeOff() {
  const t = _timeOff;
  if (!t || !t.preview || t.saving) return;
  const go = document.getElementById('toGo');
  const body = {
    employee_id: Number(document.getElementById('toWho').value),
    start: document.getElementById('toStart').value, end: document.getElementById('toEnd').value,
    is_day_off: t.perDay,
    no_deduction: !!document.getElementById('toNoDeduct')?.checked,
    notes: document.getElementById('toNote').value.trim(),
  };
  t.saving = true; go.disabled = true; go.textContent = 'Booking…';
  let res = null, data = {};
  try {
    res = await fetch('/api/time-off', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    data = await res.json().catch(() => ({}));
  } catch {}
  t.saving = false;
  if (!res || !res.ok) {
    showToast(data.error || 'Could not book that. Check your connection and try again.', 'error');
    timeOffDraw();
    return;
  }
  closeModal('timeOffModal');
  _timeOff = null;
  // Show the month the time off starts in
  if (document.getElementById('page-calendar')?.classList.contains('active')) {
    calYear = Number(body.start.slice(0, 4)); calMonth = Number(body.start.slice(5, 7));
    loadCalendar();
  }
  const changed = (data.changed || []).length;
  showToast(`${calDaysText(data.days)} off booked for ${data.name}${changed ? ` (${changed} already on the calendar, updated)` : ''}`, 'success', 9000,
    data.undo ? { label: 'Undo', run: () => undoTimeOff(data.undo, data.name) } : null);
}

async function undoTimeOff(undo, name) {
  let ok = false;
  try {
    const res = await fetch('/api/time-off/undo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(undo) });
    ok = res.ok;
  } catch {}
  showToast(ok ? `Undone. ${name}’s calendar is back as it was.` : 'Could not undo that. Open the days on the calendar to remove them.', ok ? 'info' : 'error');
  if (ok && document.getElementById('page-calendar')?.classList.contains('active')) loadCalendar();
}

// ═════════════════════════════════════════════════════════════════════════════
// QUICK SEARCH  (Ctrl or ⌘ + K, or the Search button at the top)
// Jump to a page, find a person, or start a common job, from anywhere. It only ever
// offers what this sign-in's own menu shows.
// ═════════════════════════════════════════════════════════════════════════════
let _qs = null;
const QS_ICON = {
  search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
  plus: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  bolt: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
};
// Other words people use for a page or a job
const QS_WORDS = {
  dashboard: 'home overview', calendar: 'holiday leave days off time off bank holidays reminders', salary: 'pay payroll wages payslips',
  employees: 'staff people team', hotels: 'events rooms', deals: 'sponsorship sales invoices',
  portfolio: 'events programme teams', expenses: 'costs receipts invoices', subscriptions: 'recurring software', spending: 'costs year budget', vat: 'vat return hmrc quarter tax submission receipt',
  companies: 'filing deadlines companies house hmrc', admins: 'users sign in logins passwords', mydeals: 'sales',
  profile: 'my details', payslips: 'pay', directory: 'team people',
};

function qsPageShown(page) {
  // Subscriptions and Spending are tabs inside Expenses
  if (page !== 'expenses' && MONEY_PAGES.includes(page)) return qsPageShown('expenses') && moneyViews().some(v => v.page === page);
  const n = document.querySelector(`.sidebar-nav .nav-item[data-page="${page}"]`);
  return !!n && !n.classList.contains('hidden') && n.style.display !== 'none';
}

function qsItems() {
  const items = [];
  const role = currentUser && currentUser.role;
  const office = !!role && role !== 'employee';
  document.querySelectorAll('.sidebar-nav .nav-item[data-page]').forEach(n => {
    const page = n.dataset.page, label = n.querySelector('.nav-label')?.textContent.trim();
    if (!label || !qsPageShown(page)) return;
    items.push({ kind: 'Go to', label, words: QS_WORDS[page] || '', icon: n.querySelector('.icon')?.innerHTML || '', run: () => { navigate(page); closeMobileNav(); } });
    if (page === 'expenses') moneyViews().filter(v => v.page !== 'expenses').forEach(v => items.push({ kind: 'Go to', label: v.label, sub: 'In Expenses', words: QS_WORDS[v.page] || '', icon: v.icon, run: () => { navigate(v.page); closeMobileNav(); } }));
  });
  if (office) {
    const job = (label, words, page, run) => { if (qsPageShown(page)) items.push({ kind: 'Do', label, words, icon: QS_ICON.plus, run: () => { navigate(page); run(); } }); };
    job('Book time off', 'holiday leave day off annual sick absence', 'calendar', () => openTimeOff());
    job('Add a reminder', 'rent bill due', 'calendar', () => openCalReminderModal());
    job('Add an employee', 'new starter staff hire', 'employees', () => openEmpModal());
    job('Log a payment', 'pay salary paid payslip', 'salary', () => openPayModal({}));
    job('Add an expense', 'cost receipt invoice', 'expenses', () => openExpModal());
    job('Add a deal', 'sponsorship sale', 'deals', () => openDealModal());
    job('Add a hotel event', 'rooms booking', 'hotels', () => openHotelModal());
    job('Add a subscription', 'recurring software', 'subscriptions', () => openSubModal());
    job('Add a VAT return', 'vat hmrc quarter tax submission receipt', 'vat', () => vatChoose());
    // People: admins and managers open the person; anyone else in the office can book their time off
    const opensPerson = ['admin', 'manager'].includes(role);
    if (opensPerson || qsPageShown('calendar')) (employees || []).forEach(e => items.push({
      kind: 'People', label: e.name, sub: [e.job_title, e.department].filter(Boolean).join(' · '), person: true,
      hint: opensPerson ? 'Open' : 'Book time off',
      run: () => (opensPerson ? openEmployeeProfile(e.id) : (navigate('calendar'), openTimeOff({ employeeId: e.id }))),
    }));
  }
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  items.push({ kind: 'Do', label: dark ? 'Switch to light mode' : 'Switch to dark mode', words: 'theme colours appearance night', icon: QS_ICON.bolt, run: () => toggleTheme() });
  items.push({ kind: 'Do', label: 'Sign out', words: 'log out logout leave', icon: QS_ICON.bolt, run: () => document.getElementById('logoutBtn')?.click() });
  return items;
}

function qsCanOpen() {
  if (!currentUser) return false;
  const ob = document.querySelector('.ob-overlay');
  if (ob && ob.offsetParent !== null) return false;                       // a new starter's sign-up is a single task
  return !Array.from(document.querySelectorAll('.modal-overlay')).some(m => m.classList.contains('open') || m.classList.contains('active') || m.style.display === 'flex');
}

function qsOpen() {
  if (_qs || !qsCanOpen()) return;
  let el = document.getElementById('qsOverlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'qsOverlay'; el.className = 'qs-overlay';
    el.innerHTML = `<div class="qs" role="dialog" aria-modal="true" aria-label="Quick search">
      <div class="qs-top">${QS_ICON.search}<input id="qsInput" type="text" placeholder="Search pages, people and things to do" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="qsList" aria-label="Quick search"><kbd>Esc</kbd></div>
      <div class="qs-list" id="qsList" role="listbox"></div>
      <div class="qs-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>Enter</kbd> open</span><span class="qs-foot-tip">Type a name to find someone</span></div>
    </div>`;
    document.body.appendChild(el);
    el.addEventListener('mousedown', e => { if (e.target === el) qsClose(); });
    const input = el.querySelector('#qsInput'), list = el.querySelector('#qsList');
    input.addEventListener('input', qsDraw);
    input.addEventListener('keydown', e => {
      if (!_qs) return;
      const n = _qs.rows.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (n) { _qs.active = (_qs.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; qsMark(true); }
      } else if (e.key === 'Enter') {
        e.preventDefault(); qsRun(_qs.active);
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation(); qsClose();
      } else if (e.key === 'Tab') {
        e.preventDefault();
      }
    });
    list.addEventListener('mousedown', e => e.preventDefault());
    list.addEventListener('click', e => { const row = e.target.closest('.qs-row'); if (row) qsRun(Number(row.dataset.i)); });
    list.addEventListener('mousemove', e => {
      const row = e.target.closest('.qs-row');
      if (row && _qs && Number(row.dataset.i) !== _qs.active) { _qs.active = Number(row.dataset.i); qsMark(false); }
    });
  }
  _qs = { items: qsItems(), rows: [], active: 0, back: document.activeElement };
  el.classList.add('open');
  const input = el.querySelector('#qsInput');
  input.value = '';
  qsDraw();
  input.focus();
}

function qsClose() {
  if (!_qs) return;
  const back = _qs.back;
  _qs = null;
  document.getElementById('qsOverlay')?.classList.remove('open');
  if (back && back.isConnected && back.focus && back !== document.body) { try { back.focus({ preventScroll: true }); } catch {} }
}

function qsRun(i) {
  const item = _qs && _qs.rows[i];
  if (!item) return;
  _qs.back = null;
  qsClose();
  item.run();
}

function qsDraw() {
  if (!_qs) return;
  const list = document.getElementById('qsList');
  const typed = document.getElementById('qsInput').value.trim();
  const q = cbxFold(typed), words = q.split(/\s+/).filter(Boolean);
  // Nothing typed: the jobs and the pages (people appear once a name is typed).
  // Typed: each kind together, the kind with the closest match first.
  const kinds = ['Do', 'Go to', 'People'];
  let hits;
  if (!q) hits = _qs.items.filter(it => it.kind !== 'People').map((it, i) => ({ it, s: kinds.indexOf(it.kind), i }));
  else {
    hits = [];
    _qs.items.forEach((it, i) => {
      let s = cbxScore({ label: it.label, sub: it.sub || '' }, q, words);
      if (s < 0 && it.words && words.every(w => (' ' + it.words).includes(' ' + w))) s = 4;
      if (s >= 0) hits.push({ it, s, i });
    });
    hits.sort((a, b) => a.s - b.s || a.i - b.i);
  }
  const best = k => Math.min(...hits.filter(h => h.it.kind === k).map(h => h.s));
  const order = kinds.filter(k => hits.some(h => h.it.kind === k)).sort((a, b) => best(a) - best(b));
  _qs.rows = order.flatMap(k => hits.filter(h => h.it.kind === k).slice(0, k === 'People' ? 7 : 99).map(h => h.it));
  _qs.active = 0;
  let html = '', kind = '';
  _qs.rows.forEach((r, i) => {
    if (r.kind !== kind) { kind = r.kind; html += `<div class="qs-kind">${esc(kind)}</div>`; }
    const icon = r.person ? `<span class="cbx-av" aria-hidden="true">${esc(empInitials(r.label))}</span>` : `<span class="qs-ico" aria-hidden="true">${r.icon || ''}</span>`;
    const mark = !q ? '' : cbxFold(r.label).includes(q) ? q : words[0];
    html += `<div class="qs-row" role="option" id="qsRow${i}" data-i="${i}">${icon}<span class="qs-text"><span class="qs-label">${cbxMark(r.label, mark)}</span>${r.sub ? `<span class="qs-sub">${esc(r.sub)}</span>` : ''}</span>${r.hint ? `<span class="qs-hint">${esc(r.hint)}</span>` : ''}</div>`;
  });
  list.innerHTML = html || `<div class="qs-none">Nothing matches “${esc(typed)}”. Try a page name, a person, or a job like “book time off”.</div>`;
  qsMark(true);
}

function qsMark(scroll) {
  const list = document.getElementById('qsList');
  list.querySelectorAll('.qs-row.is-active').forEach(r => r.classList.remove('is-active'));
  const row = _qs ? list.querySelector(`#qsRow${_qs.active}`) : null;
  const input = document.getElementById('qsInput');
  if (!row) { input.removeAttribute('aria-activedescendant'); return; }
  row.classList.add('is-active');
  input.setAttribute('aria-activedescendant', row.id);
  if (scroll) { if (_qs.active === 0) list.scrollTop = 0; else row.scrollIntoView({ block: 'nearest' }); }
}

document.addEventListener('keydown', e => {
  const k = (e.key || '').toLowerCase();
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && k === 'k') {
    if (!currentUser) return;
    e.preventDefault();
    if (_qs) qsClose(); else qsOpen();
    return;
  }
  // "/" starts a search too, when nothing is being typed
  if (k === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !_qs && !e.target.closest?.('input, textarea, select, [contenteditable]') && qsCanOpen()) {
    e.preventDefault();
    qsOpen();
  }
});
// The button at the top shows the right keys for this computer
(() => {
  const k = document.getElementById('qsBtnKeys');
  if (k) k.textContent = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '') ? '⌘K' : 'Ctrl K';
})();
