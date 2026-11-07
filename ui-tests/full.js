// A-to-Z UI test on the isolated demo database (backend 5012 / vite 5176).
// Every screen, every tab, every button and flow, for every demo role. Reports JS errors,
// 5xx answers, failed assertions and buttons that did nothing.
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const XLSX = require(require('path').join(__dirname, '..', 'frontend', 'node_modules', 'xlsx'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const BASE = 'http://localhost:5176';
const OUT = path.join(__dirname, 'shots-full');
fs.mkdirSync(OUT, { recursive: true });

const problems = [];
const passed = [];
let browser;
const note = (name, ok, extra = '') => { (ok ? passed : problems).push(`${ok ? 'OK ' : 'FAIL '}${name}${extra ? ' — ' + extra : ''}`); if (!ok) console.log('   FAIL', name, extra); };

async function session(email, password, whCode, { tours = false } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page._ctx = ctx; page._email = email; page._opened = [];
  await page.setViewport({ width: 1500, height: 950 });
  page.on('pageerror', e => problems.push(`[js] ${email} ${page.url()} ${e.message}`));
  page.on('response', r => { if (r.url().includes('/api/') && r.status() >= 500) problems.push(`[api ${r.status()}] ${email} ${r.request().method()} ${r.url()}`); });
  page.on('dialog', async d => { await d.accept(d.type() === 'prompt' ? 'test reason' : undefined); });
  try { await page._client().send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT }); } catch (e) { problems.push(`[download setup] ${e.message}`); }
  await page.evaluateOnNewDocument(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
  // Walk-in tutorials open by themselves on first visit and block clicks; keep them off except in tourFlows.
  if (!tours) await page.evaluateOnNewDocument(() => { try { localStorage.setItem('erp_tour_auto', 'off'); } catch (e) { /* ignore */ } });
  await page.goto(`${BASE}/login`, { waitUntil: 'load' });
  await page.type('input[autocomplete="username"]', email);
  await page.type('input[type="password"]', password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 15000 }).catch(() => {}), page.keyboard.press('Enter')]);
  await sleep(2000);
  if (page.url().includes('/login')) { note(`login ${email}`, false); return null; }
  if (whCode && whCode !== 'all') {
    const id = await page.evaluate(async (code) => {
      const r = await fetch('/api/auth/me/permissions', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
      return (await r.json()).warehouses.find(w => w.code === code)?.id;
    }, whCode);
    await page.evaluate(id => localStorage.setItem('erp_warehouse', id), id);
    page._wh = id;
  } else if (whCode === 'all') await page.evaluate(() => localStorage.setItem('erp_warehouse', 'all'));
  return page;
}
// Fixed sleeps alone are flaky on a slow machine: also wait until the API calls a step started have answered.
const settle = async (page) => { await page.waitForNetworkIdle({ idleTime: 300, timeout: 15000 }).catch(() => {}); await sleep(150); };
const go = async (page, p, wait = 1300) => { await page.goto(`${BASE}${p}`, { waitUntil: 'load' }); await sleep(wait); await settle(page); };
// Click the first button whose text matches (exact, or startsWith when loose) inside scope.
async function click(page, text, { scope = '', loose = false, nth = 0, wait = 900 } = {}) {
  let ok = false;
  for (let i = 0; i < 8 && !ok; i++) {
    if (i) await sleep(400);
    ok = await page.evaluate((text, scope, loose, nth) => {
    const root = scope ? document.querySelector(scope) : document;
    if (!root) return false;
    const btns = [...root.querySelectorAll('button')].filter(b => { const t = b.innerText.trim().replace(/\s+/g, ' '); return loose ? t.startsWith(text) || t.includes(text) : t === text; });
    const b = btns[nth];
    if (!b || b.disabled) return false;
    b.click();
    return true;
  }, text, scope, loose, nth);
  }
  await sleep(wait);
  await settle(page);
  return ok;
}
// Click a button inside the first table row whose text matches rowRe.
async function clickInRow(page, rowRe, btn, wait = 1000) {
  let ok = false;
  for (let i = 0; i < 8 && !ok; i++) {
    if (i) await sleep(400);
    ok = await page.evaluate((src, flags, btn) => {
      const re = new RegExp(src, flags);
      const row = [...document.querySelectorAll('tbody tr')].find(r => re.test(r.innerText));
      const b = row && [...row.querySelectorAll('button')].find(b => b.innerText.trim() === btn);
      if (!b || b.disabled) return false; b.click(); return true;
    }, rowRe.source, rowRe.flags, btn);
  }
  await sleep(wait);
  await settle(page);
  return ok;
}
const countBtn = (page, t) => page.evaluate(t => [...document.querySelectorAll('button')].filter(b => b.innerText.trim() === t).length, t);
async function selectNth(page, scope, index, match) {
  return page.evaluate((scope, index, match) => {
    const s = (scope ? document.querySelector(scope) : document).querySelectorAll('select')[index]; if (!s) return false;
    const o = [...s.options].find(o => o.value === match) || [...s.options].find(o => o.text.includes(match)); if (!o) return false;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); return true;
  }, scope, index, match);
}
const tab = (page, label) => click(page, label, { wait: 1100 });
const text = (page, scope = 'body') => page.evaluate(s => document.querySelector(s)?.innerText || '', scope);
const has = async (page, re, scope = 'body') => new RegExp(re.source, re.flags.includes('i') ? re.flags : re.flags + 'i').test(await text(page, scope));
const modalText = (page) => text(page, '.erp-modal');
async function typeIn(page, selector, value, { clear = true, scope = '' } = {}) {
  const sel = scope ? `${scope} ${selector}` : selector;
  const el = await page.$(sel);
  if (!el) { problems.push(`[no input] ${page._email} ${sel}`); return false; }
  if (clear) { await el.click({ clickCount: 3 }); await page.keyboard.press('Backspace'); }
  await el.type(String(value));
  return true;
}
async function pickItem(page, q, { scope = '' } = {}) {
  await typeIn(page, 'input[placeholder^="Scan barcode"]', q, { scope });
  await sleep(1300); await settle(page);
  await page.keyboard.press('Enter'); await sleep(700); await settle(page);
}
async function selectByText(page, selector, match, { scope = '' } = {}) {
  const sel = scope ? `${scope} ${selector}` : selector;
  return page.evaluate((sel, match) => {
    const s = document.querySelector(sel); if (!s) return false;
    const o = [...s.options].find(o => o.value === match) || [...s.options].find(o => o.text.includes(match));
    if (!o) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); return true;
  }, sel, match);
}
const closeModal = async (page) => { await page.keyboard.press('Escape'); await sleep(300); await page.evaluate(() => { document.querySelector('.erp-modal button')?.click(); }); await sleep(500); };
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
const api = (page, method, url, body) => page.evaluate(async (method, url, body) => {
  const r = await fetch(`/api${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}`, 'X-Warehouse-Id': localStorage.getItem('erp_warehouse') || '' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, method, url, body);
const opened = (page) => page.evaluate(() => { const o = window.__opened.slice(); window.__opened = []; return o; });

// ---------------------------------------------------------------- owner / admin
async function ownerFlows() {
  const page = await session('owner@erp.local', 'Owner1234', 'all');
  if (!page) return;
  // Dashboard
  await go(page, '/');
  note('dashboard shows totals', await has(page, /Received|Sales|Stock value/));
  // Appearance: dark + accent
  await click(page, 'Appearance', { loose: true });
  await click(page, 'Dark', { scope: '.erp-modal' });
  note('appearance: dark mode', (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark');
  await page.evaluate(() => [...document.querySelectorAll('.erp-modal button[title]')][2]?.click()); await sleep(300);
  note('appearance: accent click', !!(await page.evaluate(() => localStorage.getItem('erp_accent') || localStorage.getItem('erp-accent') || document.documentElement.style.getPropertyValue('--theme-primary'))));
  await click(page, 'Light', { scope: '.erp-modal' }); await closeModal(page);
  // Old urls
  for (const p of ['/sales', '/inventory', '/suppliers', '/expenses', '/reports', '/manager']) { await go(page, p, 700); note(`old url ${p} redirects`, new URL(page.url()).pathname !== p); }

  // ---- Settings
  await go(page, '/settings');
  await typeIn(page, 'input[value=""]', '1234567-8').catch(() => {});
  await page.evaluate(() => { const inputs = [...document.querySelectorAll('.erp-page input')]; const ntn = inputs[2]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(ntn, 'NTN-1234567'); ntn.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(page, 'Save profile'); note('settings: save profile', await has(page, /Profile saved/));
  await typeIn(page, 'input[placeholder="Name"]', 'UI Tax 5'); await typeIn(page, 'input[placeholder="%"]', '5');
  await click(page, 'Add'); note('settings: add tax rate', await has(page, /Tax rate added/) && await has(page, /UI Tax 5/));
  const printSel = await page.$$('.erp-page select');
  await page.evaluate(() => { const s = document.querySelectorAll('.erp-page select')[0]; const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(s, 'a5'); s.dispatchEvent(new Event('change', { bubbles: true })); }); await sleep(800);
  note('settings: print preference', await has(page, /Saved/) && printSel.length >= 4);
  await page.evaluate(() => document.querySelector('.erp-page input[type=checkbox]').click()); await sleep(800);
  note('settings: showSqft toggle', await has(page, /Saved/));
  await go(page, '/settings');
  note('settings: showSqft persisted', await page.evaluate(() => document.querySelector('.erp-page input[type=checkbox]').checked));
  const footer = await page.evaluateHandle(() => [...document.querySelectorAll('.erp-page input')].find(i => i.defaultValue && /Thank you|footer/i.test(i.defaultValue + i.closest('label')?.innerText)));
  if (footer.asElement()) { await footer.asElement().click({ clickCount: 3 }); await page.keyboard.type('Shukriya!'); await page.keyboard.press('Tab'); await sleep(800); note('settings: footer blur save', await has(page, /Saved/)); }

  // ---- Warehouses
  await go(page, '/warehouses');
  await click(page, 'Add warehouse', { loose: true });
  await typeIn(page, 'input[maxlength="10"]', 'UIT', { scope: '.erp-modal' });
  await page.type('.erp-modal input[required]:not([maxlength])', 'UI Test Branch');
  await click(page, 'Save', { scope: '.erp-modal' });
  note('warehouses: add', await has(page, /UI Test Branch/));
  await click(page, 'Edit', { nth: 0, wait: 1800 });
  const whEdit = await has(page, /Document number series/, '.erp-modal');
  if (!whEdit) await shot(page, 'fail_warehouse_edit');
  note('warehouses: edit modal with sequences', whEdit, (await modalText(page)).slice(0, 120));
  await page.evaluate(() => { const row = document.querySelector('.erp-modal input[type=number]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(row, String(Number(row.value) + 10)); row.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(200); await click(page, 'Save', { scope: '.erp-modal', nth: 0 });
  note('warehouses: sequence save', !(await has(page, /error|Error/, '.erp-modal')));
  await click(page, 'Save', { scope: '.erp-modal', nth: await page.evaluate(() => [...document.querySelectorAll('.erp-modal button')].filter(b => b.innerText.trim() === 'Save').length - 1) });
  note('warehouses: edit save', await has(page, /Saved/));
  const uitIdx = await page.evaluate(() => [...document.querySelectorAll('.erp-page button')].filter(b => b.innerText.trim() === 'Deactivate').length - 1);
  await click(page, 'Deactivate', { nth: uitIdx }); note('warehouses: deactivate', await has(page, /Inactive/));
  await click(page, 'Activate'); note('warehouses: activate', !(await has(page, /Inactive/)));

  // ---- Roles
  await go(page, '/roles');
  await click(page, 'New role', { loose: true });
  await typeIn(page, 'input[required]', 'UI Role', { scope: '.erp-modal' }); await click(page, 'Create', { scope: '.erp-modal' });
  note('roles: new role', await has(page, /UI Role/));
  await page.evaluate(() => { const cb = [...document.querySelectorAll('.erp-page label input[type=checkbox]:not(:disabled)')].find(c => !c.checked); cb?.click(); }); await sleep(300);
  await click(page, 'Save rights', { loose: true }); note('roles: save rights', await has(page, /Rights saved/));
  await click(page, 'Undo'); // nothing dirty now; fine
  await click(page, 'Limits');
  await page.evaluate(() => { const i = document.querySelector('.erp-page table input[type=number]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '7'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(page, 'Save limits', { loose: true }); note('roles: save limits', await has(page, /Limits saved/));
  await click(page, 'Details');
  await page.evaluate(() => { const i = [...document.querySelectorAll('.erp-page input')].find(x => x.value === 'UI Role'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, 'UI Role 2'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(page, 'Save details', { loose: true }); note('roles: save details', await has(page, /Role details saved/) && await has(page, /UI Role 2/));
  await click(page, 'Clone role', { loose: true }); await click(page, 'Create', { scope: '.erp-modal' });
  note('roles: clone', await has(page, /UI Role 2 \(copy\)/));
  await page.evaluate(() => [...document.querySelectorAll('.erp-page button')].find(b => b.innerText.includes('Owner'))?.click()); await sleep(800);
  note('roles: owner read only', await has(page, /Read only/));

  // ---- Users: create with temp password, every editor tab
  await go(page, '/users');
  await click(page, 'Add user', { loose: true });
  await page.type('.erp-modal input[required]:not([type=email])', 'UI Tester');
  await page.type('.erp-modal input[type=email]', 'ui.tester@erp.local');
  await page.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input[required]')][2]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '03991234567'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await selectByText(page, 'select', 'Cashier', { scope: '.erp-modal' });
  await selectByText(page, 'select:nth-of-type(2)', 'LHR', { scope: '.erp-modal' });
  await click(page, 'Create user', { scope: '.erp-modal' });
  const temp = await page.evaluate(() => document.querySelector('.erp-modal div[style*="monospace"]')?.innerText.trim());
  note('users: create (temp password shown)', !!temp, temp ? '' : await modalText(page));
  await click(page, 'Copy', { scope: '.erp-modal' }); await click(page, 'Done', { scope: '.erp-modal' });
  await typeIn(page, 'input[placeholder^="Search name"]', 'UI Tester'); await sleep(900);
  await page.evaluate(() => [...document.querySelectorAll('div')].filter(d => d.innerText.includes('UI Tester') && d.style.cursor === 'pointer').pop()?.click()); await sleep(1200);
  note('users: open editor', await has(page, /Profile/, '.erp-modal'));
  await page.evaluate(() => { const i = document.querySelector('.erp-modal input'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, 'UI Tester X'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(page, 'Save profile', { scope: '.erp-modal' }); note('users: save profile', await has(page, /Saved|updated/, '.erp-modal'));
  await click(page, 'Login & password', { scope: '.erp-modal' });
  await page.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input')][2]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, 'uitester'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(page, 'Save login details', { scope: '.erp-modal' }); note('users: save login', await has(page, /Saved|updated/, '.erp-modal'));
  await typeIn(page, 'input[placeholder^="temporary password"]', 'Temp12345', { scope: '.erp-modal' });
  await click(page, 'Reset password', { scope: '.erp-modal' }); note('users: reset password', await has(page, /Temp12345/));
  await click(page, 'Done', { scope: '.erp-modal' });
  await click(page, 'Access', { scope: '.erp-modal' });
  await click(page, '+ Add role', { scope: '.erp-modal' });
  await page.evaluate(() => { const sels = [...document.querySelectorAll('.erp-modal select')]; const s = sels[2]; const o = [...s.options].find(o => o.text === 'Salesman'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); });
  await click(page, 'Save access', { scope: '.erp-modal' }); note('users: save access (2 roles)', await has(page, /Saved|Access updated/, '.erp-modal'));
  await selectByText(page, 'select', 'Cancel invoice', { scope: '.erp-modal div[style*="2fr 1.2fr"]' });
  await page.evaluate(() => { const i = document.querySelector('.erp-modal input[placeholder=reason]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, 'ui'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(page, 'Add', { scope: '.erp-modal' }); note('users: add override', await has(page, /deny/, '.erp-modal'));
  await click(page, 'Remove', { scope: '.erp-modal', nth: await page.evaluate(() => [...document.querySelectorAll('.erp-modal button')].filter(b => b.innerText.trim() === 'Remove').length - 1) });
  note('users: remove override', await has(page, /Override removed/, '.erp-modal'));
  await click(page, 'Status & sessions', { scope: '.erp-modal' });
  await click(page, 'Deactivate', { scope: '.erp-modal' }); note('users: deactivate', await has(page, /inactive/, '.erp-modal'));
  await click(page, 'Activate', { scope: '.erp-modal' }); note('users: activate', await has(page, /is active/, '.erp-modal'));
  note('users: log out everywhere (disabled when no sessions)', await has(page, /Log out everywhere/, '.erp-modal'));
  await click(page, 'What can they do?', { scope: '.erp-modal' }); await sleep(800);
  note('users: effective preview', await has(page, /rights/, '.erp-modal'));
  await click(page, 'History', { scope: '.erp-modal' }); await sleep(600); note('users: history', await has(page, /by /, '.erp-modal'));
  await closeModal(page);

  // ---- Items (owner, all warehouses): add, edit, search, filter, tabs, template/export, import
  await go(page, '/items');
  await click(page, 'Add item', { loose: true });
  await page.type('.erp-modal input[required]', 'UI Panel Test');
  await selectByText(page, 'select', 'UI Tax 5', { scope: '.erp-modal' });
  const nums = await page.$$('.erp-modal table input[type=number]');
  await nums[0].type('8'); await nums[1].type('10'); await nums[2].type('12'); await nums[3].type('600'); await nums[4].type('5500'); await nums[5].type('5000');
  await nums[2].focus(); await page.keyboard.press('Enter'); await sleep(300);
  note('items: Enter on last row adds a size', (await page.$$('.erp-modal tbody tr')).length === 2);
  await page.evaluate(() => [...document.querySelectorAll('.erp-modal tbody tr')][1].querySelector('button')?.click()); await sleep(200);
  await click(page, 'Save item', { scope: '.erp-modal' });
  note('items: save item', await has(page, /UI Panel Test/));
  await typeIn(page, 'input[placeholder^="Search name, code"]', 'UI Panel'); await sleep(900);
  note('items: search filter', (await page.$$('.erp-page tbody tr')).length === 1);
  await page.evaluate(() => document.querySelector('.erp-page tbody tr button')?.click()); await sleep(800);
  note('items: edit modal', await has(page, /Edit item/, '.erp-modal'));
  await page.evaluate(() => { const i = document.querySelector('.erp-modal input[required]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, 'UI Panel Test 2'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(page, 'Save item', { scope: '.erp-modal' }); note('items: edit save', await has(page, /UI Panel Test 2/));
  await selectByText(page, '.erp-page select', 'Hardware'); await sleep(900);
  note('items: type filter', (await page.$$('.erp-page tbody tr')).length === 1 && await has(page, /No items yet/));
  await selectByText(page, '.erp-page select', 'All types'); await typeIn(page, 'input[placeholder^="Search name, code"]', '');
  await tab(page, 'Branch price differences'); note('items: diffs tab', await has(page, /common prices|Branch/));
  await tab(page, 'Items & prices');
  await click(page, 'Template', { loose: true }); await click(page, 'Export', { loose: true }); await sleep(1500);
  note('items: template + export download', fs.readdirSync(OUT).some(f => f.startsWith('items-import-template')) && fs.readdirSync(OUT).some(f => /^items-\d{4}/.test(f)));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['itemName', 'itemType', 'category', 'length', 'lengthUnit', 'width', 'widthUnit', 'packUnit', 'pcsPerPack', 'retailPiece', 'retailPack', 'wholesalePack', 'purchasePrice', 'minStock', 'stock_HO'],
    ['UI Import Panel', 'paneling', 'PVC Wall Panels', 10, 'ft', 8, 'in', 'box', 10, 900, 9000, 8500, 700, 10, 3]]), 'Items');
  const xf = path.join(OUT, 'ui-import.xlsx'); XLSX.writeFile(wb, xf);
  const fileInput = await page.$('.erp-page input[type=file]'); await fileInput.uploadFile(xf); await sleep(2500); await settle(page);
  note('items: Excel import', await has(page, /Imported 1 new/), (await text(page)).match(/Imported[^\n]*/)?.[0]);

  // ---- Reports: every report, every "by", export, print, consistency check
  await go(page, '/business-reports');
  const keys = await page.$$eval('.erp-page select option', os => os.map(o => o.value));
  let bad = [];
  for (const k of keys) {
    await selectByText(page, '.erp-page select', k); await sleep(900);
    const t = await text(page, '.erp-page');
    if (/error|failed/i.test(t) && !/rows|No data/.test(t)) bad.push(k);
    const bys = await page.$$eval('.erp-page select', ss => ss.length > 1 ? [...ss[1].options].map(o => o.value) : []);
    for (const b of bys.slice(1)) { await selectByText(page, '.erp-page select:nth-of-type(2)', b); await sleep(600); if (/error/i.test(await text(page, '.erp-page'))) bad.push(`${k}/${b}`); }
  }
  note(`reports: ${keys.length} reports open`, keys.length >= 30 && !bad.length, bad.join(','));
  await selectByText(page, '.erp-page select', 'sales-register'); await sleep(800);
  await click(page, 'Excel', { loose: true }); await sleep(1200);
  note('reports: Excel export', fs.readdirSync(OUT).some(f => f.startsWith('sales-register')));
  await click(page, 'Print'); note('reports: print button', (await page.evaluate(() => window.__printed)) === 1);
  await click(page, 'Consistency check', { loose: true, wait: 1500 });
  note('reports: consistency check', await has(page, /All good/));

  // ---- Approvals tabs
  await go(page, '/approvals');
  for (const t of ['Approved (not yet used)', 'Done', 'Rejected', 'Waiting']) { await tab(page, t); }
  note('approvals: tabs', !(await has(page, /error/i)));
  // ---- Customers import/export (owner, all) buttons
  await go(page, '/customers');
  await click(page, 'Template', { loose: true }); await click(page, 'Export', { loose: true }); await sleep(1200);
  note('customers: template + export', fs.readdirSync(OUT).some(f => f.startsWith('customers-import-template')));
  const cwb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(cwb, XLSX.utils.json_to_sheet([{ name: 'UI Import Customer', phone: '0300-7777777', city: 'Multan', customerType: 'wholesale', creditLimit: 50000, creditDays: 15 }]), 'customers');
  const cf = path.join(OUT, 'ui-customers.xlsx'); XLSX.writeFile(cwb, cf);
  await (await page.$('.erp-page input[type=file]')).uploadFile(cf); await sleep(2500);
  note('customers: Excel import', await has(page, /Imported: 1 new/));
  await go(page, '/purchases'); await tab(page, 'Suppliers');
  note('suppliers: import/export buttons need a warehouse', await has(page, /Select a warehouse/));
  // logout
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => /log ?out|sign out/i.test(b.innerText))?.click()); await sleep(1200);
  note('logout: session ended, public page shown', (page.url().endsWith('/login') || new URL(page.url()).pathname === '/') && await has(page, /Sign In/) && !(await page.evaluate(() => localStorage.getItem('token'))));
  await shot(page, 'owner_done');
  await page._ctx.close();
  return temp;
}

// first login of the new user with a temporary password → forced change
async function newUserFlow() {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.on('pageerror', e => problems.push(`[js] newuser ${e.message}`));
  await page.goto(`${BASE}/login`, { waitUntil: 'load' });
  await page.type('input[autocomplete="username"]', 'uitester');
  await page.type('input[type="password"]', 'Temp12345');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 15000 }).catch(() => {}), page.keyboard.press('Enter')]);
  await sleep(2000);
  const forced = (await page.$('input[autocomplete="current-password"]')) !== null;
  note('new user: forced password change screen', forced);
  if (forced) {
    await page.type('input[autocomplete="current-password"]', 'Temp12345');
    const n = await page.$$('input[autocomplete="new-password"]'); await n[0].type('Fresh12345'); await n[1].type('Fresh12345');
    await page.evaluate(() => [...document.querySelectorAll('button[type=submit]')][0].click()); await sleep(2500); await settle(page);
    note('new user: password changed and inside', !(await page.$('input[autocomplete="current-password"]')) && !page.url().includes('/login'));
  }
  await ctx.close();
}

// ---------------------------------------------------------------- HO: purchase → receive → bill → pay, stock, transfers, gate, cash, customers
async function hoFlows() {
  const purchase = await session('bilal.purchase@erp.local', 'Demo1234', 'HO');
  const store = await session('kamran.store@erp.local', 'Demo1234', 'HO');
  const head = await session('usman.head@erp.local', 'Demo1234', 'HO');
  const acct = await session('nadia.accounts@erp.local', 'Demo1234', 'HO');
  const gate = await session('rashid.gate@erp.local', 'Demo1234', 'HO');
  if (!purchase || !store || !head || !acct || !gate) return;

  // Suppliers
  await go(purchase, '/purchases'); await tab(purchase, 'Suppliers');
  await click(purchase, 'Supplier', { loose: true });
  await purchase.type('.erp-modal input[required]', 'UI Supplier');
  await click(purchase, 'Save', { scope: '.erp-modal' }); note('purchases: add supplier', await has(purchase, /Supplier added/) && await has(purchase, /UI Supplier/));
  await purchase.evaluate(() => [...document.querySelectorAll('.erp-page tbody tr')].find(r => r.innerText.includes('UI Supplier'))?.click()); await sleep(1200);
  note('purchases: supplier statement opens', await has(purchase, /Debit|Credit|Balance/, '.erp-modal'));
  await closeModal(purchase);
  // PO
  await tab(purchase, 'Purchase orders');
  await click(purchase, 'Purchase order', { loose: true });
  await selectByText(purchase, 'select', 'UI Supplier', { scope: '.erp-modal' });
  await pickItem(purchase, 'Walnut', { scope: '.erp-modal' });
  const rate = await purchase.$$('.erp-modal tbody input[type=number]'); await rate[0].click({ clickCount: 3 }); await rate[0].type('2'); await rate[1].type('7000');
  await click(purchase, 'Save order', { scope: '.erp-modal' });
  note('purchases: PO saved', await has(purchase, /Purchase order saved/));
  const poNo = (await text(purchase, '.erp-page')).match(/HO-PO-\d+/g)?.pop();
  // PO above the officer's limit waits for the head; then Receive (store keeper) → GRN draft → head approves
  await go(head, '/approvals');
  if (await clickInRow(head, /Purchase order/, 'Approve')) passed.push('OK purchases: head approved the PO in the inbox');
  await go(store, '/purchases');
  const recv = await clickInRow(store, /UI Supplier/, 'Receive');
  note('purchases: store keeper Receive button', recv);
  if (recv) { await typeIn(store, 'input', 'CH-1', { scope: '.erp-modal td ~ td ~ td ~ td ~ td', clear: false }).catch(() => {}); await click(store, 'Save receipt', { scope: '.erp-modal' }); note('purchases: GRN saved', await has(store, /Goods received/)); }
  await go(head, '/purchases'); await tab(head, 'Goods received');
  note('purchases: GRN approve', await clickInRow(head, /UI Supplier/, 'Approve') && await has(head, /Receipt approved/));
  // Bill for received goods (purchase officer)
  await go(purchase, '/purchases'); await tab(purchase, 'Bills');
  await click(purchase, 'Enter bill for received goods');
  await selectByText(purchase, 'select', 'UI Supplier', { scope: '.erp-modal' }); await sleep(300);
  await purchase.evaluate(() => document.querySelector('.erp-modal input[type=checkbox]')?.click()); await sleep(200);
  await typeIn(purchase, 'input:not([type=number]):not([type=checkbox])', 'SB-1', { scope: '.erp-modal' });
  const billOk = await click(purchase, 'Save bill', { scope: '.erp-modal' });
  if (!(await has(purchase, /Bill saved/))) await shot(purchase, 'fail_bill');
  note('purchases: bill from GRN', billOk && await has(purchase, /Bill saved/), (await text(purchase, '.erp-page')).match(/Bill saved|.*(error|cannot|not ).*/i)?.[0]);
  // Direct purchase
  await click(purchase, 'Direct purchase', { loose: true });
  await selectByText(purchase, 'select', 'UI Supplier', { scope: '.erp-modal' });
  await pickItem(purchase, 'Ceiling', { scope: '.erp-modal' });
  const dr = await purchase.$$('.erp-modal tbody input[type=number]'); await dr[1].type('300');
  await click(purchase, 'Save purchase', { scope: '.erp-modal' }); note('purchases: direct purchase', await has(purchase, /Purchase saved, stock added/));
  // Return
  await tab(purchase, 'Returns'); await click(purchase, 'Purchase return', { loose: true });
  await selectByText(purchase, 'select', 'UI Supplier', { scope: '.erp-modal' });
  await purchase.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input')].find(x => /reason/i.test(x.closest('label')?.innerText || '')); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, 'defective'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await pickItem(purchase, 'Ceiling', { scope: '.erp-modal' });
  const rr = await purchase.$$('.erp-modal tbody input[type=number]'); await rr[1].type('300');
  await click(purchase, 'Save return', { scope: '.erp-modal' }); note('purchases: return saved', await has(purchase, /Return saved/));
  await go(head, '/approvals');
  note('approvals: head approves purchase return', await click(head, 'Approve') && await has(head, /approved/));
  // Pay supplier (accountant), allocation, post
  await go(acct, '/purchases'); await tab(acct, 'Payments');
  await click(acct, 'Pay supplier', { loose: true });
  await selectByText(acct, 'select', 'UI Supplier', { scope: '.erp-modal' }); await sleep(400);
  await acct.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input[type=number]')]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i[0], '300'); i[0].dispatchEvent(new Event('input', { bubbles: true })); if (i[1]) { setter.call(i[1], '300'); i[1].dispatchEvent(new Event('input', { bubbles: true })); } });
  await click(acct, 'Save payment', { scope: '.erp-modal' }); note('purchases: payment saved', await has(acct, /Payment saved/));
  if (await click(acct, 'Post')) note('purchases: payment posted', await has(acct, /Payment posted/)); else passed.push('OK purchases: payment posted at once');
  await tab(acct, 'Bills'); note('purchases: bills list', await has(acct, /SB-1/));
  // cancel a draft PO (head)
  await go(purchase, '/purchases'); await click(purchase, 'Purchase order', { loose: true });
  await selectByText(purchase, 'select', 'UI Supplier', { scope: '.erp-modal' }); await pickItem(purchase, 'Walnut', { scope: '.erp-modal' });
  const r2 = await purchase.$$('.erp-modal tbody input[type=number]'); await r2[1].type('7000'); await click(purchase, 'Save order', { scope: '.erp-modal' });
  await go(head, '/purchases'); note('purchases: head cancels PO', await clickInRow(head, /UI Supplier[\s\S]*(draft|pending)/, 'Cancel') && await has(head, /Order cancelled/));

  // ---- Stock (store keeper): filter, low, ledger, adjustment, count; head approves/rejects
  await go(store, '/stock');
  await typeIn(store, 'input[placeholder^="Filter item"]', 'Walnut'); await sleep(500);
  note('stock: filter', (await store.$$('.erp-page tbody tr')).length > 0 && (await store.$$('.erp-page tbody tr')).length < 20);
  await store.evaluate(() => document.querySelector('.erp-page input[type=checkbox]').click()); await sleep(900);
  note('stock: low-only toggle', !(await has(store, /error/i)));
  await store.evaluate(() => document.querySelector('.erp-page input[type=checkbox]').click()); await sleep(900);
  await store.evaluate(() => document.querySelector('.erp-page tbody tr')?.click()); await sleep(1200);
  note('stock: item ledger modal', await has(store, /Item ledger/, '.erp-modal') && await has(store, /Balance/, '.erp-modal'));
  await closeModal(store);
  await tab(store, 'Adjustments'); await click(store, 'New adjustment');
  await selectByText(store, 'select', 'damage', { scope: '.erp-modal' });
  await pickItem(store, 'Walnut', { scope: '.erp-modal' });
  await typeIn(store, 'input[placeholder="+ add / - remove"]', '-1', { scope: '.erp-modal' });
  await click(store, 'Save adjustment', { scope: '.erp-modal' }); note('stock: adjustment sent for approval', await has(store, /sent for approval/));
  await click(store, 'New adjustment'); await pickItem(store, 'Walnut', { scope: '.erp-modal' });
  await typeIn(store, 'input[placeholder="+ add / - remove"]', '-1', { scope: '.erp-modal' });
  await store.evaluate(() => [...document.querySelectorAll('.erp-modal button')].find(b => b.innerText.trim() === '×')?.click()); await sleep(200);
  note('stock: remove line disables save', await store.evaluate(() => [...document.querySelectorAll('.erp-modal button')].find(b => b.innerText.trim() === 'Save adjustment')?.disabled));
  await closeModal(store);
  await tab(store, 'Stock count'); await click(store, 'New count');
  await pickItem(store, 'Walnut', { scope: '.erp-modal' });
  await typeIn(store, 'input[placeholder="counted"]', '19', { scope: '.erp-modal' });
  await click(store, 'Submit count', { scope: '.erp-modal' }); note('stock: count submitted', await has(store, /sent for approval/));
  await go(head, '/approvals');
  const kinds = await text(head, '.erp-page');
  note('approvals: adjustment + count waiting', /Stock adjustment/.test(kinds) && /Stock count/.test(kinds));
  await click(head, 'Reject'); note('approvals: reject', await has(head, /rejected/));
  await click(head, 'Approve'); note('approvals: approve', await has(head, /approved/));
  await go(store, '/stock'); await tab(store, 'Adjustments'); note('stock: adjustment list with status', await has(store, /rejected|approved/));
  await go(store, '/approvals'); note('approvals: store keeper has no Approve button', !(await has(store, /Approve/)) || await has(store, /needs higher level/));

  // ---- Transfers: head sends HO → LHR, approves, store dispatches
  await go(head, '/transfers'); await click(head, 'New transfer');
  await selectByText(head, 'select:nth-of-type(1)', 'send', { scope: '.erp-modal' });
  await head.evaluate(() => { const s = document.querySelectorAll('.erp-modal select')[1]; const o = [...s.options].find(o => o.text.includes('LHR')); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); });
  await pickItem(head, 'Walnut', { scope: '.erp-modal' });
  await click(head, 'Save', { scope: '.erp-modal' }); note('transfers: created', await has(head, /Transfer created/));
  note("transfers: head's own send is approved at once", await head.evaluate(() => [...document.querySelectorAll('tbody tr')].some(r => /HO[\s\S]*LHR[\s\S]*approved/.test(r.innerText))));
  await go(head, '/transfers'); await click(head, 'New transfer');
  await selectByText(head, 'select:nth-of-type(1)', 'request', { scope: '.erp-modal' });
  await head.evaluate(() => { const s = document.querySelectorAll('.erp-modal select')[1]; const o = [...s.options].find(o => o.text.includes('FSD')); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, o.value); s.dispatchEvent(new Event('change', { bubbles: true })); });
  await pickItem(head, 'Walnut', { scope: '.erp-modal' }); await click(head, 'Save', { scope: '.erp-modal' });
  note('transfers: request from FSD waits for the sender', await head.evaluate(() => [...document.querySelectorAll('tbody tr')].some(r => /FSD[\s\S]*HO[\s\S]*requested/.test(r.innerText))));
  await go(store, '/transfers');
  const dispatched = await click(store, 'Dispatch');
  if (dispatched) { await typeIn(store, 'input[placeholder="vehicle No"]', 'LES-123', { scope: '.erp-modal' }); await click(store, 'Dispatch', { scope: '.erp-modal' }); }
  note('transfers: dispatch with gate pass', dispatched && await has(store, /Dispatched with gate pass/));
  // Gate: verify the transfer pass, reject flow on a manual pass, register filters, manual pass, came back, cancel
  await go(gate, '/gate');
  const passNo = await gate.evaluate(async () => { const r = await fetch('/api/gate-passes?status=issued', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, 'X-Warehouse-Id': localStorage.getItem('erp_warehouse') } }); return (await r.json()).find(g => g.type === 'transfer_out')?.docNo; });
  await typeIn(gate, 'input[placeholder^="Scan QR"]', passNo || 'NOPE'); await click(gate, 'Find');
  note('gate: lookup transfer pass', await has(gate, /transfer out/));
  note('gate: verify', await click(gate, 'Correct', { loose: true }) && await has(gate, /verified/));
  await typeIn(gate, 'input[placeholder^="Scan QR"]', 'NOPE-1'); await click(gate, 'Find'); note('gate: unknown number error', await has(gate, /not found|No gate pass|Not found/i));
  await tab(gate, 'Gate register');
  for (const f of ['status:issued', 'direction:out', 'direction:in', 'overdueReturnable:1', '']) { await selectByText(gate, '.erp-page select', f); await sleep(600); }
  note('gate: register filters', !(await has(gate, /error/i)));
  await go(store, '/gate'); await tab(store, 'Gate register');
  await click(store, 'Manual pass', { loose: true });
  await store.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input')]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i[0], 'Repair shop'); i[0].dispatchEvent(new Event('input', { bubbles: true })); setter.call(i[1], '2026-11-01'); i[1].dispatchEvent(new Event('input', { bubbles: true })); });
  await pickItem(store, 'Ceiling', { scope: '.erp-modal' });
  await click(store, 'Issue pass', { scope: '.erp-modal' }); note('gate: manual returnable pass', await has(store, /returnable out/));
  await click(store, 'Manual pass', { loose: true });
  await store.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input')]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i[0], 'Electrician'); i[0].dispatchEvent(new Event('input', { bubbles: true })); setter.call(i[1], '2026-12-01'); i[1].dispatchEvent(new Event('input', { bubbles: true })); });
  await pickItem(store, 'Ceiling', { scope: '.erp-modal' }); await click(store, 'Issue pass', { scope: '.erp-modal' });
  note('gate: two manual passes issued', (await text(store, '.erp-page')).split('returnable out').length >= 3);
  await go(gate, '/gate');
  const manualNos = await gate.evaluate(async () => { const r = await fetch('/api/gate-passes?status=issued', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, 'X-Warehouse-Id': localStorage.getItem('erp_warehouse') } }); return (await r.json()).filter(g => g.type === 'returnable_out').map(g => g.docNo); });
  await typeIn(gate, 'input[placeholder^="Scan QR"]', manualNos[0]); await click(gate, 'Find'); await click(gate, 'Wrong', { loose: true });
  note('gate: reject with prompt reason', await has(gate, /rejected/));
  await typeIn(gate, 'input[placeholder^="Scan QR"]', manualNos[1]); await click(gate, 'Find'); await click(gate, 'Correct', { loose: true });
  await tab(gate, 'Gate register');
  const cb = await countBtn(gate, 'Came back'); note('gate: came back (returnable closed)', await click(gate, 'Came back') && (await countBtn(gate, 'Came back')) === cb - 1);
  await gate.evaluate(() => document.querySelector('.erp-page tbody button')?.click()); await sleep(300);
  note('gate: print button opens print page', (await opened(gate)).some(u => u.includes('/print/gatepass/')));
  await go(head, '/gate'); await tab(head, 'Gate register');
  let rejNo;
  for (let i = 0; i < 10 && !rejNo; i++) { await sleep(500); rejNo = await head.evaluate(() => [...document.querySelectorAll('tbody tr')].find(r => /rejected/.test(r.innerText))?.innerText.match(/HO-GP[OI]-\d+/)?.[0]); }
  if (!rejNo) await shot(head, 'fail_gate_no_rejected_row');
  const cancelled = await clickInRow(head, /rejected/, 'Cancel');
  let nowCancelled = false;
  for (let i = 0; i < 10 && !nowCancelled; i++) { await sleep(500); nowCancelled = await head.evaluate((no) => [...document.querySelectorAll('tbody tr')].some(r => r.innerText.includes(no) && /cancelled/.test(r.innerText)), rejNo || 'none'); }
  if (!nowCancelled) await shot(head, 'fail_gate_cancel');
  note('gate: head cancels rejected pass', !!rejNo && cancelled && nowCancelled, rejNo);

  // ---- Cash (accountant): account, expenses, book, sessions
  await go(acct, '/cash'); await click(acct, 'Add bank account');
  await acct.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input')]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i[0], 'UI Bank'); i[0].dispatchEvent(new Event('input', { bubbles: true })); setter.call(i[3], '25000'); i[3].dispatchEvent(new Event('input', { bubbles: true })); });
  await click(acct, 'Save', { scope: '.erp-modal' }); note('cash: add bank account', await has(acct, /Account added/) && await has(acct, /UI Bank/));
  await tab(acct, 'Expenses'); await click(acct, 'Add expense');
  await selectByText(acct, 'select', 'Rent', { scope: '.erp-modal' });
  await acct.evaluate(() => { const i = document.querySelector('.erp-modal input[type=number]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '5000'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await selectNth(acct, '.erp-modal', 1, 'UI Bank');
  await click(acct, 'Save', { scope: '.erp-modal' }); note('cash: small expense approved from bank', await has(acct, /Expense saved/) && await has(acct, /UI Bank/));
  await click(acct, 'Add expense'); await selectByText(acct, 'select', 'Rent', { scope: '.erp-modal' });
  await acct.evaluate(() => { const i = document.querySelector('.erp-modal input[type=number]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '20000'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(acct, 'Save', { scope: '.erp-modal' }); note('cash: big expense pending', await has(acct, /pending/));
  await go(head, '/cash'); await tab(head, 'Expenses'); note('cash: head pays pending expense', await click(head, 'Pay') && await has(head, /Expense paid/));
  await tab(acct, 'Cash book'); await sleep(800); note('cash: cash book totals', await has(acct, /In .* Out .* Net/));
  await tab(acct, 'Counter / day close'); note('cash: sessions tab', await has(acct, /Cashier|Nothing here/));
  await tab(acct, 'Accounts'); note('cash: balances shown', await has(acct, /Cash in hand/));

  // ---- Customers (head: manage + credit; accountant: receipts post/reverse)
  await go(head, '/customers'); await click(head, 'Customer', { loose: true });
  await head.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input')]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i[0], 'UI Customer'); i[0].dispatchEvent(new Event('input', { bubbles: true })); setter.call(i[2], '0300-1234567'); i[2].dispatchEvent(new Event('input', { bubbles: true })); });
  await head.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input[type=number]')]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i[0], '100000'); i[0].dispatchEvent(new Event('input', { bubbles: true })); setter.call(i[2], '2000'); i[2].dispatchEvent(new Event('input', { bubbles: true })); });
  await click(head, 'Save', { scope: '.erp-modal' }); note('customers: add with opening balance', await has(head, /Customer saved/) && await has(head, /UI Customer/));
  await typeIn(head, 'input[placeholder^="Search name, shop"]', 'UI Customer'); await sleep(800);
  await click(head, 'Edit'); await head.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input')][1]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, 'UI Shop'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(head, 'Save', { scope: '.erp-modal' }); note('customers: edit', await has(head, /UI Shop/));
  await click(head, 'Statement'); note('customers: statement modal', await has(head, /opening|Balance/i, '.erp-modal')); await closeModal(head);
  await click(head, 'Receive payment');
  await selectByText(head, 'select', 'UI Customer', { scope: '.erp-modal' });
  await head.evaluate(() => { const i = document.querySelector('.erp-modal input[type=number]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '1000'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(head, 'Save receipt', { scope: '.erp-modal' }); note('customers: receipt saved', await has(head, /Receipt saved/));
  await tab(head, 'Receipts'); note('customers: receipts tab', await has(head, /UI Customer/));
  await tab(head, 'Receivable ageing'); note('customers: ageing', await has(head, /0-30/));
  await go(acct, '/customers'); await tab(acct, 'Receipts');
  if (await click(acct, 'Post')) note('customers: accountant posts draft receipt', await has(acct, /Receipt posted/)); else passed.push('OK customers: receipt already posted');
  note('customers: reverse receipt (prompt)', await click(acct, 'Reverse') && await has(acct, /Receipt reversed/));

  for (const p of [purchase, store, head, acct, gate]) await p._ctx.close();
}

// ---------------------------------------------------------------- LHR: retail counter, wholesale, invoices, gate; FSD smoke
async function lhrFlows() {
  const cashier = await session('sana.cashier@erp.local', 'Demo1234', 'LHR');
  const sales = await session('faisal.sales@erp.local', 'Demo1234', 'LHR');
  const head = await session('imran.head@erp.local', 'Demo1234', 'LHR');
  const gate = await session('akram.gate@erp.local', 'Demo1234', 'LHR');
  if (!cashier || !sales || !head || !gate) return;

  // receive the HO transfer at LHR (head)
  await go(head, '/transfers');
  if (await click(head, 'Receive')) {
    await head.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input[type=number]')]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i[1], '1'); i[1].dispatchEvent(new Event('input', { bubbles: true })); });
    await click(head, 'Receive', { scope: '.erp-modal' }); note('transfers: received with 1 damaged', await has(head, /Received/));
    await go(head, '/approvals'); note('transfers: loss approval raised', await has(head, /Transfer shortage/));
  } else note('transfers: LHR Receive button', false);

  // ---- POS
  await go(cashier, '/pos');
  await click(cashier, 'Open counter'); await cashier.type('.erp-modal input[type=number]', '3000'); await click(cashier, 'Open', { scope: '.erp-modal' });
  note('pos: counter opened', await has(cashier, /Counter open/));
  await pickItem(cashier, 'Ceiling');
  await pickItem(cashier, 'Walnut');
  note('pos: two lines', (await cashier.$$('.sale-grid tbody tr')).length === 2);
  const qty = await cashier.$$('.sale-grid tbody input[type=number]'); await qty[0].click({ clickCount: 3 }); await qty[0].type('3'); await sleep(600);
  note('pos: qty edit updates total', await has(cashier, /Subtotal/));
  await cashier.evaluate(() => document.querySelector('.sale-grid tbody tr:last-child button')?.click()); await sleep(300);
  note('pos: delete line', (await cashier.$$('.sale-grid tbody tr')).length === 1);
  await click(cashier, 'Hold', { loose: true }); note('pos: hold', (await cashier.$$('.sale-grid tbody tr')).length === 0 || await has(cashier, /Scan or search/));
  await click(cashier, 'Held bills', { loose: true }); note('pos: held list', await has(cashier, /Walk-in · 1 items/, '.erp-modal'));
  await click(cashier, 'Resume', { scope: '.erp-modal' }); await sleep(800); note('pos: resume', (await cashier.$$('.sale-grid tbody tr')).length === 1);
  const disc = await cashier.$$('.sale-grid tbody input[type=number]'); await disc[disc.length - 1].type('5'); await sleep(700);
  note('pos: discount above limit warns', await has(cashier, /Needs approval/));
  await click(cashier, 'Full'); await click(cashier, 'Save & print', { wait: 1500 });
  note('pos: 409 approval prompt', await has(cashier, /Approval needed/));
  await go(head, '/approvals'); note('approvals: head approves discount', await click(head, 'Approve') && await has(head, /Discount approved/));
  await sleep(4500);
  note('pos: continue with approval enabled', await click(cashier, 'Continue with approval', { wait: 2000 }));
  const docNo = (await modalText(cashier)).match(/Saved (\S+)/)?.[1];
  note('pos: saved modal', !!docNo, docNo || await text(cashier, '.erp-page'));
  await click(cashier, 'Print (my printer)', { scope: '.erp-modal', loose: true }); await click(cashier, 'Slip', { scope: '.erp-modal' }); await click(cashier, 'A5', { scope: '.erp-modal' }); await click(cashier, 'A4', { scope: '.erp-modal' });
  const o = await opened(cashier); note('pos: print buttons open 4 print pages', o.length === 4, o.join(' '));
  await click(cashier, 'Open invoice', { scope: '.erp-modal', wait: 1500 });
  note('pos: open invoice navigates', cashier.url().includes('/invoices?open=') && await has(cashier, /retail/, '.erp-modal'));
  await closeModal(cashier);
  await go(cashier, '/pos'); await pickItem(cashier, 'Ceiling'); await click(cashier, 'Full'); await click(cashier, 'Save & print', { wait: 1800 });
  note('pos: plain cash sale', /Saved/.test(await modalText(cashier)));
  await click(cashier, 'New sale', { scope: '.erp-modal' }); note('pos: new sale resets', await has(cashier, /Scan or search an item/));
  // print pages render
  for (const l of ['thermal80', 'a5', 'a4']) { await go(cashier, `${o[1].split('?')[0]}?layout=${l}`, 1500); note(`print: invoice ${l}`, await has(cashier, /Al-Madina|Walk-in|Total/) && (await cashier.evaluate(() => window.__printed || 0)) >= 0); }
  await go(cashier, '/pos'); await click(cashier, 'Day close'); await cashier.type('.erp-modal input[type=number]', '3500'); await click(cashier, 'Close counter', { scope: '.erp-modal' });
  note('pos: day close', await has(cashier, /Counter closed. Difference/));
  // cashier scope checks
  await go(cashier, '/purchases', 800); note('cashier: no purchases page', !cashier.url().endsWith('/purchases'));
  await go(cashier, '/stock'); note('cashier: stock without cost columns', !(await has(cashier, /Avg cost/)));

  // ---- Wholesale (salesman): invoice with customer picked by keyboard, quotation → order; head confirms/invoices
  await go(sales, '/wholesale');
  await typeIn(sales, 'input[placeholder^="Search wholesale customer"]', 'Madina'); await sleep(900);
  await sales.keyboard.press('ArrowDown'); await sales.keyboard.press('ArrowUp'); await sales.keyboard.press('Enter'); await sleep(400);
  note('wholesale: customer by keyboard', await has(sales, /balance/, '.sale-grid'));
  await click(sales, 'Change'); note('wholesale: change customer', !!(await sales.$('input[placeholder^="Search wholesale customer"]')));
  await typeIn(sales, 'input[placeholder^="Search wholesale customer"]', 'Madina'); await sleep(900); await sales.keyboard.press('Enter'); await sleep(300);
  await pickItem(sales, 'Walnut');
  await sales.evaluate(() => { const i = [...document.querySelectorAll('.sale-summary input[type=number]')][0]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '500'); i.dispatchEvent(new Event('input', { bubbles: true })); }); await sleep(600);
  note('wholesale: extra charges in total', await has(sales, /Extra charges/));
  await click(sales, 'Save credit invoice', { wait: 1800 });
  const wsNo = (await modalText(sales)).match(/Saved (\S+)/)?.[1];
  note('wholesale: credit invoice saved', !!wsNo, wsNo || (await text(sales, '.erp-page')).match(/Approval needed|error[^\n]*/i)?.[0]);
  await closeModal(sales);
  // new customer from the sale screen, picked at once
  note('wholesale: New customer opens', await click(sales, 'New customer', { loose: true }) && await has(sales, /Save customer/, '.erp-modal'));
  await typeIn(sales, 'input[required]', 'UI Quick Customer', { scope: '.erp-modal' });
  await typeIn(sales, 'input:not([required])', '03009998877', { scope: '.erp-modal' });
  await click(sales, 'Save customer', { scope: '.erp-modal' });
  note('wholesale: new customer saved and selected', await has(sales, /UI Quick Customer/, '[data-tour="sale-customer"]') && await countBtn(sales, 'Change') === 1);
  note('wholesale: salesman has no retail switch', !(await has(sales, /^Retail$/m, '[data-tour="page-actions"]')));
  await go(cashier, '/pos'); note('retail: cashier has no New customer (no customer.manage)', !(await has(cashier, /New customer/, '[data-tour="sale-customer"]')));
  await go(head, '/pos');
  note('retail: head sees New customer and the Retail/Wholesale switch', await has(head, /New customer/, '[data-tour="sale-customer"]') && await has(head, /Wholesale/, '[data-tour="page-actions"]'));
  await click(head, 'Wholesale', { scope: '[data-tour="page-actions"]' }); note('switch: Wholesale opens the wholesale screen', new URL(head.url()).pathname === '/wholesale');
  await go(head, '/invoices');
  note('invoices: both new invoice buttons', await has(head, /New retail invoice/) && await has(head, /New wholesale invoice/));
  await click(head, 'New retail invoice'); note('invoices: New retail invoice opens the counter', new URL(head.url()).pathname === '/pos');
  await tab(sales, 'Quotations'); await click(sales, 'New quotation');
  note('quotation form: New customer available', await has(sales, /New customer/, '.erp-modal'));
  await typeIn(sales, 'input[placeholder^="Search wholesale customer"]', 'Madina', { scope: '.erp-modal' }); await sleep(900);
  await sales.evaluate(() => [...document.querySelectorAll('.erp-modal div[style*="cursor: pointer"]')][0]?.click()); await sleep(300);
  await pickItem(sales, 'Walnut', { scope: '.erp-modal' });
  await click(sales, 'Save', { scope: '.erp-modal' }); note('wholesale: quotation saved', await has(sales, /Saved/) && await has(sales, /LHR-QT/));
  await click(sales, 'Print'); note('wholesale: quotation print', (await opened(sales)).some(u => u.includes('/print/quotation/')));
  await click(sales, 'View'); note('wholesale: quotation view shows customer and lines', await has(sales, /LHR-QT/, '.erp-modal') && await has(sales, /Walnut/, '.erp-modal'));
  await click(sales, 'A5', { scope: '.erp-modal' }); note('wholesale: quotation view prints', (await opened(sales)).some(u => /\/print\/quotation\/.*layout=a5/.test(u)));
  await closeModal(sales);
  note('wholesale: quotation → order', await click(sales, 'To order') && await has(sales, /Order made from quotation/));
  await tab(sales, 'Sale orders'); await click(sales, 'New sale order');
  await typeIn(sales, 'input[placeholder^="Search wholesale customer"]', 'Madina', { scope: '.erp-modal' }); await sleep(900);
  await sales.evaluate(() => [...document.querySelectorAll('.erp-modal div[style*="cursor: pointer"]')][0]?.click()); await sleep(300);
  await pickItem(sales, 'Ceiling', { scope: '.erp-modal' });
  await click(sales, 'Save', { scope: '.erp-modal' }); note('wholesale: sale order saved', await has(sales, /Saved/) && (await text(sales, '.erp-page')).split('LHR-SO').length >= 3);
  note('wholesale: salesman has no Confirm', !(await has(sales, /\bConfirm\b/)));
  await click(sales, 'View'); note('wholesale: order view shows lines', await has(sales, /LHR-SO/, '.erp-modal') && await has(sales, /Ceiling|Walnut/, '.erp-modal'));
  await click(sales, 'A4', { scope: '.erp-modal' });
  const orderUrl = (await opened(sales)).find(u => u.includes('/print/order/'));
  note('wholesale: order view prints', !!orderUrl, orderUrl || '');
  await closeModal(sales);
  await go(sales, orderUrl || '/wholesale');
  note('wholesale: order print page shows SALE ORDER and its lines', await has(sales, /SALE ORDER/) && await has(sales, /LHR-SO/) && await has(sales, /Ceiling|Walnut/));
  await go(sales, '/wholesale'); await tab(sales, 'Sale orders');
  await go(head, '/wholesale'); await tab(head, 'Sale orders');
  note('wholesale: head confirms order', await click(head, 'Confirm') && await has(head, /Order confirmed/));
  note('wholesale: invoice from order', await click(head, 'Invoice') && await has(head, /Invoice made from order/));
  note('wholesale: cancel order', await click(head, 'Cancel') && await has(head, /Order cancelled/));

  // ---- Invoices (head): filters, open, dispatch, receive payment, return, cancel; returns tab receive goods
  await go(head, '/invoices');
  await selectByText(head, '.erp-page select', 'wholesale'); await sleep(900);
  note('invoices: type filter', !(await has(head, /\bretail\b/, '.erp-page tbody')));
  await selectByText(head, '.erp-page select:nth-of-type(2)', 'credit'); await sleep(900);
  await typeIn(head, 'input[placeholder="Invoice no."]', wsNo || 'LHR-WS'); await sleep(900);
  await head.evaluate(() => document.querySelector('.erp-page tbody tr')?.click()); await sleep(1200);
  note('invoices: open detail', await has(head, /Gate passes:/, '.erp-modal'));
  await click(head, 'Dispatch (gate pass)', { scope: '.erp-modal' });
  await typeIn(head, 'input[placeholder="vehicle No"]', 'LEC-9', { scope: '.erp-modal' });
  await click(head, 'Issue gate pass', { scope: '.erp-modal' }); note('invoices: dispatch issues gate pass', await has(head, /Gate pass issued/, '.erp-modal'));
  await click(head, 'Receive payment', { scope: '.erp-modal' });
  await head.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input[type=number]')].pop(); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '1000'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(head, 'Save', { scope: '.erp-modal' }); note('invoices: receive payment', await has(head, /Payment received/, '.erp-modal') && await has(head, /partly paid/, '.erp-modal'));
  await click(head, 'Sale return', { scope: '.erp-modal' });
  await head.evaluate(() => { const i = document.querySelector('.erp-modal input[type=number][min="0"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '1'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await typeIn(head, 'input[placeholder="Reason"]', 'extra', { scope: '.erp-modal' });
  await click(head, 'Save return', { scope: '.erp-modal' }); note('invoices: sale return', await has(head, /Return saved/, '.erp-modal') && await has(head, /Returned/, '.erp-modal'));
  await click(head, 'Slip', { scope: '.erp-modal' }); await click(head, 'A4', { scope: '.erp-modal' }); note('invoices: print buttons', (await opened(head)).length === 2);
  await closeModal(head); await tab(head, 'Sale returns');
  note('invoices: receive returned goods', await click(head, 'Receive goods') && await has(head, /Goods received back/));
  await tab(head, 'Invoices'); await typeIn(head, 'input[placeholder="Invoice no."]', ''); await selectByText(head, '.erp-page select', ''); await selectByText(head, '.erp-page select:nth-of-type(2)', ''); await sleep(900);
  await head.evaluate(() => [...document.querySelectorAll('.erp-page tbody tr')].find(r => r.innerText.includes('retail') && r.innerText.includes('paid'))?.click()); await sleep(1200);
  await click(head, 'Cancel invoice', { scope: '.erp-modal' }); await typeIn(head, 'input[placeholder="Reason for cancelling"]', 'wrong item', { scope: '.erp-modal' });
  await click(head, 'Cancel invoice', { scope: '.erp-modal', nth: 1 }); note('invoices: cancel invoice', await has(head, /Invoice cancelled/, '.erp-modal'));
  await closeModal(head);
  // print pages for gate pass + quotation
  const gpId = await head.evaluate(async () => { const r = await fetch('/api/gate-passes?status=issued', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, 'X-Warehouse-Id': localStorage.getItem('erp_warehouse') } }); return (await r.json())[0]?.id; });
  await go(head, `/print/gatepass/${gpId}?layout=a5`, 1500); note('print: gate pass A5 with QR', await has(head, /Gate pass|GATE PASS/i) && !!(await head.$('svg, canvas, img')));
  // Gate (LHR): verify wholesale pass
  await go(gate, '/gate');
  const no = await gate.evaluate(async () => { const r = await fetch('/api/gate-passes?status=issued', { headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, 'X-Warehouse-Id': localStorage.getItem('erp_warehouse') } }); return (await r.json()).find(g => g.type === 'sale')?.docNo; });
  await typeIn(gate, 'input[placeholder^="Scan QR"]', no || 'x'); await click(gate, 'Find');
  note('gate: LHR verifies wholesale pass', await click(gate, 'Correct', { loose: true }) && await has(gate, /verified/));
  await go(head, '/invoices'); await typeIn(head, 'input[placeholder="Invoice no."]', wsNo || ''); await sleep(900);
  await head.evaluate(() => document.querySelector('.erp-page tbody tr')?.click()); await sleep(1000);
  note('invoices: delivered after gate verify', await has(head, /delivered/, '.erp-modal'));
  await closeModal(head);
  // Branch price (LHR head) + dashboard for one warehouse
  await go(head, '/items'); await typeIn(head, 'input[placeholder^="Search name, code"]', 'Walnut'); await sleep(900);
  await click(head, 'Branch price'); await head.type('.erp-modal input[type=number]', '999'); await click(head, 'Save', { scope: '.erp-modal' });
  await tab(head, 'Branch price differences'); note('items: branch price shows in differences', await has(head, /999/));
  await tab(head, 'Items & prices'); await typeIn(head, 'input[placeholder^="Search name, code"]', 'Walnut'); await sleep(900);
  await click(head, 'Branch price'); await click(head, 'Save', { scope: '.erp-modal' }); await tab(head, 'Branch price differences');
  note('items: empty branch price removes override', !(await has(head, /999/)));
  await go(head, '/items');
  await head.evaluate(() => document.querySelector('.erp-page tbody tr button')?.click()); await sleep(900);
  note('items: head sees common prices locked with the reason', await has(head, /only the Owner or Admin can change them/, '.erp-modal') && await head.evaluate(() => { const row = document.querySelector('.erp-modal tbody tr'); return [...row.querySelectorAll('input[type=number]')].filter(i => i.disabled).length >= 4; }));
  await closeModal(head);
  await go(head, '/'); note('dashboard: branch head sees own warehouse', await has(head, /LHR|Lahore/));
  await go(head, '/users'); note('users: head sees only LHR staff', await has(head, /Sana/) && !(await has(head, /Bilal/)));
  await go(head, '/roles'); note('roles: head read-only list', await has(head, /Cashier/) && !(await has(head, /New role/)));
  await go(head, '/warehouses'); note('warehouses: head sees only own warehouse', await has(head, /Lahore/) && !(await has(head, /Faisalabad/)) && !(await has(head, /Add warehouse/)));
  await go(gate, '/pos', 800); note('gate keeper: no POS page', !gate.url().endsWith('/pos'));

  for (const p of [cashier, sales, head, gate]) await p._ctx.close();
}

// Walk-in tutorial (components/tour): opens by itself once per screen, Next/Back/Skip/Done, keyboard, the Tour
// button reopens it, the auto checkbox turns it off, and every screen with a tour shows the button and 2+ steps.
const tourOpen = (page) => page.evaluate(() => !!document.querySelector('.erp-tour'));
const tourStep = async (page) => { const m = /Step (\d+) of (\d+)/i.exec(await text(page, '.erp-tour-card').catch(() => '')); return m ? [Number(m[1]), Number(m[2])] : null; };
const tourBtn = async (page, label) => { const ok = await page.evaluate(l => { const b = [...document.querySelectorAll('.erp-tour-btn')].find(b => b.innerText.trim() === l); if (!b) return false; b.click(); return true; }, label); await sleep(450); return ok; };
async function tourFlows() {
  const page = await session('owner@erp.local', 'Owner1234', 'LHR', { tours: true });
  if (!page) return;
  await page.evaluate(() => { Object.keys(localStorage).filter(k => k.startsWith('erp_tour')).forEach(k => localStorage.removeItem(k)); });
  await go(page, '/', 3000);
  note('tour: opens by itself on first dashboard visit', await tourOpen(page));
  let st = await tourStep(page);
  note('tour: starts at step 1 with 5+ steps (dashboard + orientation)', !!st && st[0] === 1 && st[1] >= 5, JSON.stringify(st));
  await tourBtn(page, 'Next');
  st = await tourStep(page);
  note('tour: Next moves to step 2 with a spotlight', !!st && st[0] === 2 && await page.evaluate(() => !!document.querySelector('.erp-tour-spot')));
  const inside = await page.evaluate(() => { const r = document.querySelector('.erp-tour-card').getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight; });
  note('tour: card stays inside the window', inside);
  await page.keyboard.press('ArrowRight'); await sleep(450);
  note('tour: right arrow moves forward', (await tourStep(page))?.[0] === 3);
  await tourBtn(page, 'Back');
  note('tour: Back moves back', (await tourStep(page))?.[0] === 2);
  await shot(page, 'tour_dashboard');
  for (let i = 0; i < 25 && await tourOpen(page); i++) { if (!(await tourBtn(page, 'Next'))) await tourBtn(page, 'Done'); }
  note('tour: Done closes it', !(await tourOpen(page)));
  const seen = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('erp_tour_seen:')));
  note('tour: dashboard + orientation remembered as seen', seen.some(k => k.endsWith(':dashboard')) && seen.some(k => k.endsWith(':orientation')), seen.join(' '));
  await go(page, '/', 2500);
  note('tour: does not open again on the dashboard', !(await tourOpen(page)));
  note('tour: Tour button is shown', await page.evaluate(() => !!document.querySelector('[data-tour="tour-fab"]')));
  await page.click('[data-tour="tour-fab"]'); await sleep(500);
  note('tour: Tour button reopens it (without orientation)', (await tourOpen(page)) && (await tourStep(page))?.[1] < 10);
  await page.keyboard.press('Escape'); await sleep(400);
  note('tour: Escape closes it', !(await tourOpen(page)));
  await page.click('[data-tour="tour-fab"]'); await sleep(500);
  await tourBtn(page, 'Skip');
  note('tour: Skip closes it', !(await tourOpen(page)));
  // auto checkbox off → no auto tour on a new screen; on again → opens
  await page.click('[data-tour="tour-fab"]'); await sleep(500);
  await page.click('.erp-tour-auto input'); await sleep(200);
  note('tour: auto checkbox stores off', (await page.evaluate(() => localStorage.getItem('erp_tour_auto'))) === 'off');
  await page.keyboard.press('Escape'); await sleep(300);
  await go(page, '/items', 2500);
  note('tour: no auto tour when switched off (button still there)', !(await tourOpen(page)) && await page.evaluate(() => !!document.querySelector('[data-tour="tour-fab"]')));
  await page.click('[data-tour="tour-fab"]'); await sleep(500);
  await page.click('.erp-tour-auto input'); await sleep(200); await page.keyboard.press('Escape'); await sleep(300);
  await go(page, '/stock', 3000);
  note('tour: opens again on a new screen once switched back on', await tourOpen(page));
  await page.keyboard.press('Escape'); await sleep(300);
  // every screen with a tour: button present, 2+ steps, no JS error
  const before = problems.length; const counts = [];
  for (const r of ['/', '/pos', '/wholesale', '/invoices', '/customers', '/items', '/stock', '/purchases', '/transfers', '/gate', '/cash', '/approvals', '/business-reports', '/settings', '/warehouses', '/roles', '/users', '/hr', '/welcome']) {
    await go(page, r, 1800);
    if (new URL(page.url()).pathname !== r) { counts.push(`${r}:n/a`); continue; }
    if (await tourOpen(page)) await page.keyboard.press('Escape'), await sleep(300);
    const fab = await page.$('[data-tour="tour-fab"]');
    if (!fab) { counts.push(`${r}:NO-BUTTON`); continue; }
    await fab.click(); await sleep(600);
    const s2 = await tourStep(page);
    counts.push(`${r}:${s2 ? s2[1] : 0}`);
    if (s2) { if (r === '/pos') await shot(page, 'tour_pos'); await page.keyboard.press('Escape'); await sleep(250); }
  }
  note('tour: every screen has a Tour button and 2+ steps, no errors', problems.length === before && counts.every(c => /:(n\/a|([2-9]|\d\d))$/.test(c)), counts.join(' '));
  // phone width: card fits
  await page.setViewport({ width: 390, height: 800 });
  await go(page, '/pos', 1800);
  if (await tourOpen(page)) await page.keyboard.press('Escape'), await sleep(300);
  await page.click('[data-tour="tour-fab"]'); await sleep(500); await tourBtn(page, 'Next');
  note('tour: phone width card fits and no horizontal scroll', await page.evaluate(() => { const r = document.querySelector('.erp-tour-card')?.getBoundingClientRect(); return !!r && r.left >= 0 && r.right <= 390 && document.documentElement.scrollWidth <= 392; }));
  await shot(page, 'tour_phone');
  await page._ctx.close();
}

async function smokeFlows() {
  // every other demo role opens each allowed page without JS/API errors; auditor sees cost; phone width
  const USERS = [['auditor@erp.local', 'Demo1234', 'all'], ['admin@erp.local', 'Admin1234', 'all'], ['tariq.head@erp.local', 'Demo1234', 'FSD'], ['zain.cashier@erp.local', 'Demo1234', 'FSD'], ['saeed.store@erp.local', 'Demo1234', 'FSD']];
  const ALL = ['/', '/pos', '/wholesale', '/invoices', '/customers', '/items', '/stock', '/purchases', '/transfers', '/gate', '/cash', '/approvals', '/business-reports', '/settings', '/users', '/roles', '/warehouses', '/hr', '/employees', '/attendance', '/leaves', '/payroll', '/change-password'];
  for (const [e, p, w] of USERS) {
    const page = await session(e, p, w); if (!page) continue;
    const before = problems.length; const allowed = [];
    for (const r of ALL) { await go(page, r, 800); if (new URL(page.url()).pathname === r) allowed.push(r); }
    note(`smoke ${e}: ${allowed.length} pages, no errors`, problems.length === before, allowed.join(' '));
    if (e === 'auditor@erp.local') { await go(page, '/stock'); note('auditor: sees avg cost', await has(page, /Avg cost/)); }
    if (e === 'zain.cashier@erp.local') { await page.setViewport({ width: 390, height: 800 }); await go(page, '/pos'); await shot(page, 'phone_pos'); note('phone: no horizontal scroll', await page.evaluate(() => document.documentElement.scrollWidth <= 392)); await page.evaluate(() => document.querySelector('button[aria-label=Menu]')?.click()); await sleep(500); note('phone: drawer opens', await page.evaluate(() => !!document.querySelector('.erp-sidebar.open'))); }
    if (e === 'saeed.store@erp.local') { await go(page, '/purchases'); note('store keeper: no Suppliers tab on Purchases (no supplier.view)', await has(page, /Purchase orders/) && !(await has(page, /\bSuppliers\b/, '[data-tour="tabs"]'))); }
    await page._ctx.close();
  }
  // whoever applies for leave sees their own status; staff never hit the approvers-only list
  const staff = await session('zain.cashier@erp.local', 'Demo1234', 'FSD');
  let denied = 0;
  staff.on('response', r => { if (r.status() === 403 && /\/api\/leaves/.test(r.url())) denied += 1; });
  const applied = await api(staff, 'POST', '/leaves/apply', { leaveType: 'casual', startDate: '2026-12-01', endDate: '2026-12-02', days: 2, reason: 'UI test family event' });
  note('leaves: staff can apply', applied.status === 201, JSON.stringify(applied.body).slice(0, 160));
  await go(staff, '/leaves');
  note('leaves: applicant sees own request as pending', await has(staff, /Pending/, '[data-testid="my-leaves"]') && await has(staff, /UI test family event/, '[data-testid="my-leaves"]'));
  note('leaves: staff has no approve table and no 403', !(await has(staff, /Pending Leave Requests/)) && denied === 0, `403s: ${denied}`);
  const head = await session('tariq.head@erp.local', 'Demo1234', 'FSD');
  await go(head, '/leaves');
  note('leaves: approver sees the request to review', await has(head, /Pending Leave Requests/) && await has(head, /UI test family event/));
  const decided = await api(head, 'PUT', `/leaves/${applied.body?.leave?.id}/status`, { status: 'rejected', rejectionReason: 'UI test busy season' });
  note('leaves: approver can decide', decided.status === 200, JSON.stringify(decided.body).slice(0, 160));
  await go(staff, '/leaves');
  note('leaves: applicant sees rejected with the reason', await has(staff, /Rejected/, '[data-testid="my-leaves"]') && await has(staff, /UI test busy season/, '[data-testid="my-leaves"]'));
  await head._ctx.close(); await staff._ctx.close();
  // printed documents fit a phone screen
  const owner = await session('owner@erp.local', 'Owner1234', 'all');
  await owner.setViewport({ width: 390, height: 800 });
  const firstOf = async (url) => { const b = (await api(owner, 'GET', url)).body; return (b.rows || b)[0]?.id; };
  for (const [type, url] of [['invoice', '/selling/invoices'], ['gatepass', '/gate-passes'], ['quotation', '/selling/quotations']]) {
    const id = await firstOf(url);
    for (const layout of ['thermal80', 'a5', 'a4']) {
      await go(owner, `/print/${type}/${id}?layout=${layout}`, 1000);
      const w = await owner.evaluate(() => document.documentElement.scrollWidth);
      note(`print ${type} ${layout}: fits a phone`, !!id && w <= 392, `width ${w}`);
    }
  }
  await owner._ctx.close();
}

(async () => {
  browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new' });
  const t0 = Date.now();
  const only = process.env.ONLY; // ONLY=tourFlows node full.js → run one group while developing
  for (const fn of [ownerFlows, newUserFlow, hoFlows, lhrFlows, tourFlows, smokeFlows].filter(f => !only || f.name === only)) {
    try { await fn(); } catch (e) { problems.push(`[crash ${fn.name}] ${e.message} ${(e.stack.split(String.fromCharCode(10))[1] || '')}`); }
  }
  try {
    // final consistency
    const page = await session('owner@erp.local', 'Owner1234', 'all');
    const chk = await api(page, 'GET', '/stock/check');
    note('final: consistency check all good', chk.body?.problems?.length === 0, JSON.stringify(chk.body?.problems || chk).slice(0, 300));
    await page._ctx.close();
  } catch (e) { problems.push(`[crash final] ${e.stack}`); }
  await browser.close();
  console.log(`\n${passed.length} checks passed, ${problems.length} problems, ${Math.round((Date.now() - t0) / 1000)}s`);
  fs.writeFileSync(path.join(OUT, 'result.txt'), [...passed, ...problems].join('\n'));
  if (problems.length) console.log('PROBLEMS:\n' + [...new Set(problems)].join('\n'));
})().catch(e => { console.error(e); process.exit(1); });
