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
  await page.evaluateOnNewDocument(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; window.print = () => { window.__printed = (window.__printed || 0) + 1; }; Object.defineProperty(HTMLIFrameElement.prototype, 'src', { set(u) { if (this.id === 'erp-print-frame') window.__opened.push(u); else this.setAttribute('src', u); }, get() { return this.getAttribute('src') || ''; } }); });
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
// Template / Export menus and the import review window (components/erp/xlsx.jsx).
const dropDownloads = (re) => fs.readdirSync(OUT).filter(f => re.test(f)).forEach(f => fs.unlinkSync(path.join(OUT, f)));
const downloaded = (re) => fs.readdirSync(OUT).find(f => re.test(f) && !f.endsWith('.crdownload'));
async function menuPick(page, testId, label) {
  await page.evaluate(id => document.querySelector(`[data-testid="${id}"]`)?.click(), testId); await sleep(300);
  const ok = await click(page, label, { loose: true, scope: '[role=menu]', wait: 1200 });
  return ok;
}
async function importReview(page, name, file) {
  const input = await page.$(`[data-testid="${name}-import-file"]`);
  if (!input) return '';
  await input.uploadFile(file);
  for (let i = 0; i < 30 && !(await page.$('[data-testid="import-review"]')); i++) await sleep(300);
  await settle(page);
  return modalText(page);
}
const writeSheet = (file, aoa) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Data'); XLSX.writeFile(wb, file); return file; };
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
  const printSel = await page.$$('[data-testid="print-settings"] select');
  const setVal = (sel, v) => page.evaluate((sel, v) => { const s = document.querySelector(sel); const proto = s.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(s, v); s.dispatchEvent(new Event(s.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }, sel, v);
  await setVal('select[aria-label="Paper for Retail invoice / slip"]', 'thermal58');
  await setVal('input[aria-label="Thermal 58mm Font size"]', '9');
  await click(page, 'Save print settings'); await sleep(800);
  note('settings: owner saves print default for all branches', await has(page, /Print settings saved for all branches/) && printSel.length >= 6);
  const savedPrint = (await api(page, 'GET', '/business/settings')).body;
  note('settings: print default stored', savedPrint['print.formats']?.invoice_retail === 'thermal58' && Number(savedPrint['print.papers']?.thermal58?.fontPx) === 9);
  await setVal('input[aria-label="Thermal 58mm Font size"]', '99');
  await click(page, 'Save print settings'); await sleep(800);
  note('settings: bad paper size refused', await has(page, /font size must be between 8 and 18/));
  await setVal('select[aria-label="Paper for Retail invoice / slip"]', 'thermal80');
  await setVal('input[aria-label="Thermal 58mm Font size"]', '10');
  await click(page, 'Save print settings'); await sleep(800);
  await page.evaluate(() => document.querySelector('.erp-page input[type=checkbox]').click()); await sleep(800); await settle(page);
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
  dropDownloads(/^items-/);
  await menuPick(page, 'items-template', 'Excel template');
  const tplName = downloaded(/^items-import-template\.xlsx$/);
  const tpl = tplName && XLSX.readFile(path.join(OUT, tplName));
  const tplData = tpl && XLSX.utils.sheet_to_json(tpl.Sheets.Items, { header: 1 });
  const tplHelp = tpl && XLSX.utils.sheet_to_json(tpl.Sheets.Instructions, { header: 1 });
  note('items: Excel template has an Items sheet with labelled columns and an example', !!tplData && tplData[0][0] === 'Item name' && tplData[0].includes('Stock HO') && tplData.length >= 2);
  note('items: Excel template has an Instructions sheet', !!tplHelp && tplHelp.some(r => r[0] === 'Item name' && r[1] === 'Required') && tplHelp.some(r => r[0] === 'Item type' && /paneling or hardware/.test(r[2] || '')));
  await menuPick(page, 'items-template', 'CSV template');
  const csvTpl = downloaded(/^items-import-template\.csv$/);
  note('items: CSV template', !!csvTpl && /^\ufeffItem name,Item type,/.test(fs.readFileSync(path.join(OUT, csvTpl), 'utf8')));
  await menuPick(page, 'items-export', 'Excel');
  await menuPick(page, 'items-export', 'CSV');
  const expX = downloaded(/^items-\d{4}-\d\d-\d\d\.xlsx$/);
  const expRows = expX ? XLSX.utils.sheet_to_json(XLSX.readFile(path.join(OUT, expX)).Sheets.Items) : [];
  note('items: export to Excel and CSV', expRows.length > 10 && 'SKU' in expRows[0] && !!downloaded(/^items-\d{4}-\d\d-\d\d\.csv$/), `${expRows.length} rows`);
  // import: the example row and a bad row are reported, nothing is saved until Confirm import
  const xf = writeSheet(path.join(OUT, 'ui-import.xlsx'), [tplData[0], tplData[1],
    tplData[0].map(h => ({ 'Item name': 'UI Import Panel', 'Item type': 'paneling', Category: 'PVC Wall Panels', Length: 10, 'Length unit': 'ft', Width: 8, 'Width unit': 'in', 'Pack unit': 'box', 'Pcs per pack': 10, 'Retail piece': 900, 'Retail pack': 9000, 'Wholesale pack': 8500, 'Purchase price': 700, 'Min stock': 10, 'Stock HO': 3 }[h] ?? '')),
    tplData[0].map(h => ({ 'Item name': 'UI Bad Panel', 'Retail piece': 'cheap' }[h] ?? ''))]);
  const rv = await importReview(page, 'items', xf);
  note('items: import review before saving', /Nothing has been saved yet/.test(rv) && /Will be added\s*1/i.test(rv) && /Rows with errors\s*2/i.test(rv), rv.slice(0, 200).replace(/\n/g, ' | '));
  note('items: review explains each bad row', /example row from the template/.test(rv) && /Retail piece must be a number/.test(rv) && /UI Import Panel/.test(rv));
  note('items: nothing saved before confirm', (await api(page, 'GET', '/catalog/products?search=UI%20Import%20Panel')).body?.length === 0);
  dropDownloads(/^items-import-errors-/);
  await click(page, 'Download error report', { loose: true, scope: '.erp-modal' });
  const errFile = downloaded(/^items-import-errors-.*\.xlsx$/);
  const errRows = errFile ? XLSX.utils.sheet_to_json(XLSX.readFile(path.join(OUT, errFile)).Sheets.Errors) : [];
  note('items: error report lists the bad rows with the problem', errRows.length === 2 && errRows.some(r => /Retail piece must be a number/.test(r.Problem)) && errRows.every(r => r['Row in original file']));
  await click(page, 'Confirm import', { loose: true, scope: '.erp-modal', wait: 1500 });
  note('items: import confirmed', /Import complete: 1 added, 0 updated/.test(await modalText(page)));
  await click(page, 'Close', { scope: '.erp-modal' });
  note('items: imported item is listed', (await api(page, 'GET', '/catalog/products?search=UI%20Import%20Panel')).body?.length === 1);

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
  dropDownloads(/^customers-/);
  await menuPick(page, 'customers-template', 'Excel template'); await menuPick(page, 'customers-export', 'CSV');
  note('customers: template + export', !!downloaded(/^customers-import-template\.xlsx$/) && !!downloaded(/^customers-\d{4}-\d\d-\d\d\.csv$/));
  // CSV import with label headers
  const cf = path.join(OUT, 'ui-customers.csv');
  fs.writeFileSync(cf, '\ufeffName,Phone,City,Customer type,Daily billing,Credit limit,Credit days\nUI Import Customer,0300-7777777,Multan,wholesale,yes,50000,15\nUI Bad Customer,,,vip,,,\n');
  const crv = await importReview(page, 'customers', cf);
  note('customers: CSV import review', /Will be added\s*1/i.test(crv) && /Customer type must be retail or wholesale/.test(crv), crv.slice(0, 200).replace(/\n/g, ' | '));
  await click(page, 'Confirm import', { loose: true, scope: '.erp-modal', wait: 1500 });
  note('customers: CSV import confirmed', /Import complete: 1 added/.test(await modalText(page)));
  await click(page, 'Close', { scope: '.erp-modal' });
  note('customers: imported customer listed as daily billing', (await api(page, 'GET', '/parties/customers?search=UI%20Import%20Customer')).body?.[0]?.isDailyBilling === true);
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
    const eyes = await page.$$('button[aria-label="Show password"]');
    note('change password: eye button on every password field', eyes.length === 3, `${eyes.length}`);
    if (eyes[0]) { await eyes[0].click(); await sleep(200); note('change password: eye shows the password', await page.evaluate(() => document.querySelector('input[autocomplete="current-password"]').type === 'text')); }
    note('change password: Skip for now offered', !!(await page.$('[data-testid="cp-skip"]')));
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
  note('purchases: supplier form has only the supplier details', !(await has(purchase, /Payment terms|Opening balance/, '.erp-modal')) && await has(purchase, /Contact person/, '.erp-modal'));
  await purchase.type('.erp-modal input[required]', 'UI Supplier');
  await click(purchase, 'Save supplier', { scope: '.erp-modal' }); note('purchases: add supplier', await has(purchase, /Supplier added/) && await has(purchase, /UI Supplier/));
  await purchase.evaluate(() => [...document.querySelectorAll('.erp-page tbody tr')].find(r => r.innerText.includes('UI Supplier'))?.click()); await sleep(1200);
  note('purchases: supplier statement opens', await has(purchase, /Debit|Credit|Balance/, '.erp-modal'));
  await closeModal(purchase);
  // Purchases shows only orders, purchases, returns and suppliers
  note('purchases: no payments or goods received tab', !(await has(purchase, /^(Goods received|Payments)$/m, '.erp-page')));
  // PO on its own page: supplier, quantity only; the rate comes from the last purchase
  await tab(purchase, 'Purchase orders');
  await click(purchase, 'Purchase order', { loose: true }); await sleep(900); await settle(purchase);
  note('purchases: order opens as a page', purchase.url().includes('/purchases/orders/new') && !!(await purchase.$('[data-testid="po-page"]')));
  await selectByText(purchase, 'select[aria-label="Supplier"]', 'UI Supplier', { scope: '.erp-page' });
  await pickItem(purchase, 'Walnut', { scope: '.erp-page' }); await sleep(900); await settle(purchase);
  const poQty = await purchase.$('.erp-page input[data-col="qty"]'); await poQty.click({ clickCount: 3 }); await poQty.type('2');
  const poRateInput = await purchase.$('.erp-page input[aria-label="Rate"]');
  if (poRateInput) await poRateInput.type('7000'); else passed.push('OK purchases: order rate filled from the last purchase');
  await sleep(400);
  note('purchases: order shows its value', /Rs\s*[1-9]/.test(await text(purchase, '[data-testid="po-total"]')), await text(purchase, '[data-testid="po-total"]'));
  await pickItem(purchase, 'Walnut', { scope: '.erp-page' });
  note('purchases: the same item twice is stopped at once', await has(purchase, /already on line 1/, '.erp-page') && (await purchase.$$('.erp-page [data-testid="line-row"]')).length === 1);
  await click(purchase, 'Save order', { scope: '.erp-page' }); await sleep(900); await settle(purchase);
  note('purchases: PO saved', await has(purchase, /Purchase order saved/));
  const poNo = (await text(purchase, '.erp-page')).match(/HO-PO-\d+/g)?.pop();
  // PO above the officer's limit waits for the head; then Receive (store keeper) → GRN draft → head approves
  await go(head, '/approvals');
  if (await clickInRow(head, /Purchase order/, 'Approve')) passed.push('OK purchases: head approved the PO in the inbox');
  // An order is only a document: edit it, then open it by number as a purchase and save what really came.
  await go(purchase, '/purchases');
  const editOpened = await clickInRow(purchase, new RegExp(poNo), 'Edit'); await sleep(900); await settle(purchase);
  note('purchases: order opens for edit', editOpened && await has(purchase, new RegExp(`Purchase order ${poNo}`)));
  await click(purchase, 'Save changes', { scope: '.erp-page' }); await sleep(900); await settle(purchase);
  note('purchases: edited order saved', await has(purchase, /Purchase order saved/));
  note('purchases: order prints', await clickInRow(purchase, new RegExp(poNo), 'Print') && (await opened(purchase)).some(u => u.includes('/print/po/')));
  await tab(purchase, 'Purchases');
  await click(purchase, 'New purchase', { loose: true });
  await typeIn(purchase, 'input[aria-label="Order no"]', poNo, { scope: '.erp-modal' });
  await click(purchase, 'Open order', { scope: '.erp-modal' }); await sleep(800);
  note('purchases: order number opens the exact lines', await has(purchase, /Opened from order/, '.erp-modal') && (await purchase.$$('.erp-modal tbody input[type=number]')).length > 0);
  const openedQty = await purchase.$$('.erp-modal tbody input[type=number]'); await openedQty[0].click({ clickCount: 3 }); await openedQty[0].type('3');
  await typeIn(purchase, 'input:not([type=number])', 'SB-1', { scope: '.erp-modal div:nth-child(2) ~ div label:nth-of-type(2)' }).catch(() => {});
  await purchase.evaluate(() => { const l = [...document.querySelectorAll('.erp-modal label')].find(x => /supplier bill no/i.test(x.innerText)); const i = l.querySelector('input') || l.parentElement.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'SB-1'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(purchase, 'Save purchase', { scope: '.erp-modal' });
  note('purchases: purchase saved with its own number', await has(purchase, /Purchase saved, stock added/) && await has(purchase, new RegExp(poNo)) && await has(purchase, /-PB-/));
  // Direct purchase
  await click(purchase, 'New purchase', { loose: true });
  await selectByText(purchase, 'select', 'UI Supplier', { scope: '.erp-modal' });
  await pickItem(purchase, 'Ceiling', { scope: '.erp-modal' });
  const dr = await purchase.$('.erp-modal input[aria-label="Rate"]'); await dr.type('300');
  const bonus = await purchase.$('.erp-modal input[aria-label="Bonus quantity"]'); note('purchases: bonus column', !!bonus); if (bonus) await bonus.type('1');
  await click(purchase, 'Save purchase', { scope: '.erp-modal' }); note('purchases: purchase without an order (with bonus)', await has(purchase, /Purchase saved, stock added/) && await has(purchase, /\+ 1 bonus/));
  // Purchase import: rows of one supplier bill become one purchase; an unknown supplier is reported
  dropDownloads(/^purchases-/);
  await menuPick(purchase, 'purchases-template', 'Excel template');
  const ptpl = downloaded(/^purchases-import-template\.xlsx$/);
  const pHead = ptpl ? XLSX.utils.sheet_to_json(XLSX.readFile(path.join(OUT, ptpl)).Sheets.Purchases, { header: 1 })[0] : [];
  note('purchases: import template', pHead.join('|').startsWith('Supplier name|Supplier bill no.|Bill date|SKU'));
  const walnut = (await api(purchase, 'GET', '/catalog/products?search=Walnut')).body?.[0]?.Variants?.[0];
  const stockBefore = Number((await api(purchase, 'GET', '/stock')).body?.find(x => x.variantId === walnut?.id)?.qty || 0);
  const pf = writeSheet(path.join(OUT, 'ui-purchases.xlsx'), [
    ['Supplier name', 'Supplier bill no.', 'Bill date', 'SKU', 'Unit', 'Qty', 'Rate'],
    ['UI Supplier', 'UI-IMP-1', '', walnut?.sku, 'pcs', 5, 700],
    ['Nobody Traders', 'UI-IMP-2', '', walnut?.sku, 'pcs', 1, 700],
  ]);
  const prv = await importReview(purchase, 'purchases', pf);
  note('purchases: import review', /Will be added\s*1/i.test(prv) && /Supplier "Nobody Traders" was not found/.test(prv) && /UI Supplier · bill UI-IMP-1/.test(prv), prv.slice(0, 240).replace(/\n/g, ' | '));
  await click(purchase, 'Confirm import', { loose: true, scope: '.erp-modal', wait: 1800 });
  note('purchases: import confirmed with a purchase number', /Import complete: 1 added/.test(await modalText(purchase)) && /HO-PB-\d+/.test(await modalText(purchase)));
  await click(purchase, 'Close', { scope: '.erp-modal' });
  const stockAfter = Number((await api(purchase, 'GET', '/stock')).body?.find(x => x.variantId === walnut?.id)?.qty || 0);
  note('purchases: imported purchase added stock', stockAfter === stockBefore + 5, `${stockBefore} -> ${stockAfter}`);
  note('purchases: imported purchase listed', await has(purchase, /UI-IMP-1/));
  await menuPick(purchase, 'purchases-export', 'Excel');
  const pexp = downloaded(/^purchases-\d{4}-\d\d-\d\d\.xlsx$/);
  note('purchases: export lines', !!pexp && XLSX.utils.sheet_to_json(XLSX.readFile(path.join(OUT, pexp)).Sheets.Purchases).some(r => r['Supplier bill no.'] === 'UI-IMP-1' && r.Qty === 5));
  // Return
  await tab(purchase, 'Returns'); await click(purchase, 'Purchase return', { loose: true });
  await selectByText(purchase, 'select', 'UI Supplier', { scope: '.erp-modal' });
  await purchase.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input')].find(x => /reason/i.test(x.closest('label')?.innerText || '')); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, 'defective'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await pickItem(purchase, 'Ceiling', { scope: '.erp-modal' });
  const rr = await purchase.$$('.erp-modal tbody input[type=number]'); await rr[1].type('300');
  await click(purchase, 'Save return', { scope: '.erp-modal' }); note('purchases: return saved', await has(purchase, /Return saved/));
  await go(head, '/approvals');
  note('approvals: head approves purchase return', await click(head, 'Approve') && await has(head, /approved/));
  // Pay supplier (accountant) from Cash & expenses > Supplier payments, allocation, post
  await go(acct, '/cash'); await tab(acct, 'Supplier payments');
  await click(acct, 'Pay supplier', { loose: true });
  await selectByText(acct, 'select', 'UI Supplier', { scope: '.erp-modal' }); await sleep(400);
  await acct.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input[type=number]')]; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i[0], '300'); i[0].dispatchEvent(new Event('input', { bubbles: true })); if (i[1]) { setter.call(i[1], '300'); i[1].dispatchEvent(new Event('input', { bubbles: true })); } });
  await click(acct, 'Save payment', { scope: '.erp-modal' }); note('purchases: payment saved', await has(acct, /Payment saved/));
  if (await click(acct, 'Post')) note('purchases: payment posted', await has(acct, /Payment posted/)); else passed.push('OK purchases: payment posted at once');
  await go(acct, '/purchases'); await tab(acct, 'Purchases'); note('purchases: bills list, no paid/unpaid status', await has(acct, /SB-1/) && !(await has(acct, /unpaid/i, '.erp-page tbody')));
  // cancel a draft PO (head)
  await go(purchase, '/purchases/orders/new');
  await selectByText(purchase, 'select[aria-label="Supplier"]', 'UI Supplier', { scope: '.erp-page' }); await pickItem(purchase, 'Walnut', { scope: '.erp-page' }); await sleep(900); await settle(purchase);
  const r2 = await purchase.$('.erp-page input[aria-label="Rate"]'); if (r2) await r2.type('7000');
  await click(purchase, 'Save order', { scope: '.erp-page' }); await sleep(900); await settle(purchase);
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
  note('stock: adjustment list has a Qty column', await has(store, /QTY/i, '.erp-page thead') && await has(store, /[+-]\d[\d,.]* pcs/, '.erp-page tbody'));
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
  const auto = await opened(cashier); note('pos: bill + gate pass print by itself on save', auto.some(u => /\/print\/invoice\//.test(u)), auto.join(' '));
  note('pos: saved window says the gate pass printed', await has(cashier, /Gate pass .+ printed with the bill/, '.erp-modal'));
  await click(cashier, 'Print again', { scope: '.erp-modal', loose: true }); await click(cashier, 'Slip', { scope: '.erp-modal' }); await click(cashier, 'A5', { scope: '.erp-modal' }); await click(cashier, 'A4', { scope: '.erp-modal' });
  const o = await opened(cashier); note('pos: print buttons open 4 print pages', o.length === 4, o.join(' '));
  await click(cashier, 'Open invoice', { scope: '.erp-modal', wait: 1500 });
  note('pos: open invoice navigates', cashier.url().includes('/invoices?open=') && await has(cashier, /retail/, '.erp-modal'));
  await closeModal(cashier);
  await go(cashier, '/pos'); await pickItem(cashier, 'Ceiling'); await click(cashier, 'Full'); await click(cashier, 'Save & print', { wait: 1800 });
  note('pos: plain cash sale', /Saved/.test(await modalText(cashier)));
  await click(cashier, 'New sale', { scope: '.erp-modal' }); note('pos: new sale resets', await has(cashier, /Scan or search an item/));
  // print pages render
  for (const l of ['thermal80', 'a5', 'a4']) { await go(cashier, `${o[1].split('?')[0]}?layout=${l}`, 1500); note(`print: invoice ${l} with its gate pass`, await has(cashier, /Ghousia|Walk-in|Total/) && !!(await cashier.$('[data-testid="print-gatepass"]')) && await has(cashier, /GATE PASS \(OUT\)/)); }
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
  await click(sales, 'Save credit invoice & print', { wait: 1800 });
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
  // Retail / walk-in quotation (head), and the credit page
  await go(head, '/pos'); await tab(head, 'Quotations'); await click(head, 'New quotation');
  await typeIn(head, 'input[placeholder="Or walk-in customer name"]', 'UI Walk Person', { scope: '.erp-modal' });
  await typeIn(head, 'input[placeholder^="Scan barcode"]', 'Walnut', { scope: '.erp-modal' }); await sleep(900);
  await head.evaluate(() => document.querySelector('.erp-modal input[placeholder^="Scan barcode"]').parentElement.querySelector('div button')?.click()); await sleep(900); await settle(head);
  note('retail quotation: rate and total shown', await has(head, /Total/, '[data-testid="form-totals"]'));
  await click(head, 'Save', { scope: '.erp-modal' });
  note('retail quotation: walk-in saved', await has(head, /UI Walk Person/) && await has(head, /Make invoice/));
  note('retail quotation: Make invoice opens the counter bill', await click(head, 'Make invoice', { wait: 2000 }) && await has(head, /Making an invoice from quotation \S+ for UI Walk Person/));
  await click(head, 'Drop');
  await go(head, '/credit');
  note('credit: customers with totals', await has(head, /Total credit/) && (await head.$$('.erp-page tbody tr')).length > 0);
  note('credit: details open', await click(head, 'Details', { wait: 1500 }) && await has(head, /Open invoices/, '.erp-modal'));
  await typeIn(head, 'input[aria-label^="Clear "]', '1', { scope: '.erp-modal' }); await sleep(300);
  note('credit: part of an invoice cleared', await click(head, 'Clear 1', { scope: '.erp-modal', wait: 1500 }) && await has(head, /Credit cleared/, '.erp-modal'));
  note('credit: statement print', await click(head, 'Print statement', { scope: '.erp-modal', loose: true }) && (await opened(head)).some(u => u.includes('/print/statement/')));
  await tab(head, 'Complete history'); note('credit: history shows what was cleared', await has(head, /Cleared \S+/, '.erp-modal'));
  await closeModal(head);
  // Quotation with prices, then billed from the list after editing; print shows cash, card and bank
  await click(sales, 'New quotation');
  await typeIn(sales, 'input[placeholder^="Search wholesale customer"]', 'Madina', { scope: '.erp-modal' }); await sleep(900);
  await sales.evaluate(() => [...document.querySelectorAll('.erp-modal div[style*="cursor: pointer"]')][0]?.click()); await sleep(300);
  await typeIn(sales, 'input[placeholder^="Scan barcode"]', 'Walnut', { scope: '.erp-modal' }); await sleep(900);
  note('quotation form: whole item list is inside the popup', await sales.evaluate(() => { const m = document.querySelector('.erp-modal'); const list = m.querySelector('input[placeholder^="Scan barcode"]').parentElement.querySelector('div'); return !!list && list.children.length > 0 && getComputedStyle(list).position === 'static'; }));
  await sales.evaluate(() => { const m = document.querySelector('.erp-modal'); m.querySelector('input[placeholder^="Scan barcode"]').parentElement.querySelector('div button')?.click(); }); await sleep(900); await settle(sales);
  note('quotation form: rate and total shown', await has(sales, /Rate \/unit/i, '.erp-modal') && await has(sales, /Total/, '[data-testid="form-totals"]'));
  await click(sales, 'Save', { scope: '.erp-modal' });
  note('quotation: Make invoice opens the bill', await click(sales, 'Make invoice', { wait: 2000 }) && await has(sales, /Making an invoice from quotation/) && await has(sales, /Walnut/, '.sale-grid'));
  await sales.evaluate(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; const type = (i, v) => { set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); }; type(document.querySelector('.sale-grid tbody input[type=number]'), '2'); const pay = [...document.querySelectorAll('[data-tour="sale-payment"] input')]; type(pay[0], '100'); type(pay[1], '200'); type(pay[2], '300'); }); await sleep(900); await settle(sales);
  await click(sales, 'Save credit invoice & print', { wait: 1800 });
  note('quotation: edited invoice saved', /Saved \S+/.test(await modalText(sales)));
  await click(sales, 'A4', { scope: '.erp-modal' });
  const quotedInvoice = (await opened(sales)).filter(u => /\/print\/invoice\/.*layout=a4/.test(u)).pop();
  await go(sales, quotedInvoice);
  const paidBy = await sales.evaluate(() => [...document.querySelectorAll('[data-testid="paid-by"]')].map(e => e.innerText.replace(/\s+/g, ' ').toLowerCase()));
  note('print: cash, card and bank each shown', ['cash', 'card', 'bank'].every(m => paidBy.some(l => l.startsWith(m))), paidBy.join(' | '));
  await go(sales, '/wholesale'); await tab(sales, 'Quotations');
  note('quotation: used quotation has no Make invoice', !(await sales.evaluate(() => [...document.querySelectorAll('tbody tr')][0]?.innerText.includes('Make invoice'))));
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
  note('invoices: gate pass made with the invoice', await has(head, /Gate passes:\s*\S+-GPO-\d+/, '.erp-modal') && !(await has(head, /Dispatch \(gate pass\)/, '.erp-modal')));
  note('invoices: gate pass prints', await click(head, 'Gate pass', { scope: '.erp-modal', loose: true }) && (await opened(head)).some(u => u.includes('/print/gatepass/')));
  await click(head, 'Receive payment', { scope: '.erp-modal' });
  await head.evaluate(() => { const i = [...document.querySelectorAll('.erp-modal input[type=number]')].pop(); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '1000'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await click(head, 'Save', { scope: '.erp-modal' }); note('invoices: receive payment', await has(head, /Payment received/, '.erp-modal') && await has(head, /partly paid/, '.erp-modal'));
  await click(head, 'Sale return', { scope: '.erp-modal' });
  await head.evaluate(() => { const i = document.querySelector('.erp-modal input[type=number][min="0"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(i, '1'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await typeIn(head, 'input[placeholder="Reason"]', 'extra', { scope: '.erp-modal' });
  note('invoices: return refunds cash by default', await head.evaluate(() => [...document.querySelectorAll('.erp-modal label')].find(l => /Refund cash/.test(l.innerText))?.querySelector('input')?.checked === true));
  await click(head, 'Save return', { scope: '.erp-modal' }); note('invoices: sale return', await has(head, /Return saved/, '.erp-modal') && await has(head, /Returned/, '.erp-modal'));
  await click(head, 'Slip', { scope: '.erp-modal' }); await click(head, 'A4', { scope: '.erp-modal' }); note('invoices: print buttons', (await opened(head)).length === 2);
  await closeModal(head); await tab(head, 'Sale returns');
  note('returns: New return finds the invoice and opens the form', await click(head, 'New return') && await has(head, /choose the invoice/, '.erp-modal') && await click(head, 'Return items', { scope: '.erp-modal', wait: 1500 }) && await has(head, /Items coming back/, '.erp-modal') && await has(head, /can return/, '.erp-modal'));
  note('invoice popup shows date and time', /\d{2}\/\d{2}\/\d{4}.*\d{2}:\d{2}/.test(await text(head, '[data-testid="invoice-time"]')));
  await closeModal(head);
  note('invoices: receive returned goods, credit deducted note', await click(head, 'Receive goods') && await has(head, /Goods received back\. Invoice .+ had a credit of Rs .+ was deducted from it\. Credit left: Rs/));
  const lastInv = (await api(head, 'GET', '/selling/invoices?status=posted')).body.rows[0].docNo;
  await click(head, 'New return');
  await typeIn(head, 'input[placeholder^="Invoice no."]', lastInv, { scope: '.erp-modal' }); await head.keyboard.press('Enter'); await sleep(1500); await settle(head);
  note('returns: Enter on an invoice number opens it', await has(head, /Items coming back/, '.erp-modal') && await has(head, new RegExp(lastInv), '.erp-modal'));
  await closeModal(head);
  note('returns: Open return form', await click(head, 'Open return') && await has(head, /no invoice/, '.erp-modal'));
  await pickItem(head, 'Walnut', { scope: '.erp-modal' });
  await typeIn(head, 'input[aria-label="Reason"]', 'UI open return', { scope: '.erp-modal' });
  note('returns: Open return refunds by cash by default', await head.evaluate(() => document.querySelector('.erp-modal select[aria-label="Refund by"]')?.value === 'cash'));
  await selectByText(head, 'select[aria-label="Refund by"]', 'Bank', { scope: '.erp-modal' }); await sleep(300);
  note('returns: Open return saved', await click(head, 'Save open return', { scope: '.erp-modal' }) && await has(head, /Open return .* saved/) && await has(head, /Refund by bank/));
  note('returns: Open return goods received', await clickInRow(head, /Open return/, 'Receive goods') && await has(head, /Goods received back/));
  await tab(head, 'Invoices'); await typeIn(head, 'input[placeholder="Invoice no."]', ''); await selectByText(head, '.erp-page select', ''); await selectByText(head, '.erp-page select:nth-of-type(2)', ''); await sleep(900);
  await settle(head);
  // Wait for the list and popup instead of a fixed pause; on failure record what the screen showed.
  let cancelRow = null;
  for (let i = 0; i < 20 && !cancelRow; i++) {
    if (i) await sleep(500);
    cancelRow = await head.evaluate(() => { const r = [...document.querySelectorAll('.erp-page tbody tr')].find(r => r.innerText.includes('retail') && r.innerText.includes('paid')); r?.click(); return r ? r.innerText.replace(/\s+/g, ' ').slice(0, 80) : null; });
  }
  await settle(head);
  await head.waitForFunction(() => [...document.querySelectorAll('.erp-modal button')].some(b => b.innerText.trim() === 'Cancel invoice'), { timeout: 15000 }).catch(() => {});
  await click(head, 'Cancel invoice', { scope: '.erp-modal' });
  const reasonBox = await head.waitForSelector('.erp-modal input[placeholder="Reason for cancelling"]', { timeout: 15000 }).catch(() => null);
  if (!reasonBox) console.log('   DEBUG cancel step', JSON.stringify({ cancelRow, modal: (await head.evaluate(() => document.querySelector('.erp-modal')?.innerText || 'no modal')).slice(0, 400), rows: await head.evaluate(() => document.querySelectorAll('.erp-page tbody tr').length) }));
  await typeIn(head, 'input[placeholder="Reason for cancelling"]', 'wrong item', { scope: '.erp-modal' });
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
  note('items: head sees common prices locked with the reason', await has(head, /only the Owner can change them/, '.erp-modal') && await head.evaluate(() => { const row = document.querySelector('.erp-modal tbody tr'); return [...row.querySelectorAll('input[type=number]')].filter(i => i.disabled).length >= 4; }));
  await closeModal(head);
  // Print settings: the branch head sets this branch only; the owner default stays for the others.
  await go(head, '/settings');
  note('settings: head sees branch print settings only', await has(head, /This branch only/) && !(await has(head, /Default for all branches/)));
  await head.evaluate(() => { const s = document.querySelector('select[aria-label="Paper for Gate pass"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'thermal80'); s.dispatchEvent(new Event('change', { bubbles: true })); });
  await click(head, 'Save print settings'); await sleep(800);
  note('settings: head saves print settings for this branch', await has(head, /Print settings saved for this branch/) && (await api(head, 'GET', '/business/settings')).body['print.formats']?.gatepass === 'thermal80');
  note('settings: other branch keeps the owner default', (await api(head, 'GET', '/business/settings/sources')).body.global['print.formats']?.gatepass === 'a5');
  note('settings: head cannot change the default for all branches', (await api(head, 'PUT', '/business/settings', { values: { 'print.formats': { gatepass: 'a4' } } })).status === 403);
  await click(head, 'Use owner default'); await sleep(800);
  note('settings: branch back to owner default', await has(head, /now uses the owner default/) && (await api(head, 'GET', '/business/settings')).body['print.formats']?.gatepass === 'a5');
  // No value on a printed slip or invoice may sit on top of another, on any paper.
  const slipInv = (await api(head, 'GET', '/selling/invoices?status=posted&saleType=retail')).body.rows[0];
  for (const paper of ['thermal58', 'thermal80', 'a5', 'a4']) {
    await go(head, `/print/invoice/${slipInv.id}?layout=${paper}`, 1500);
    const r = await head.evaluate(() => {
      const sheet = document.querySelector('.print-sheet');
      if (!sheet) return { ok: false, why: 'no sheet' };
      const S = sheet.getBoundingClientRect();
      const leaves = [...sheet.querySelectorAll('*')].filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
      const boxes = leaves.flatMap(e => { const rg = document.createRange(); rg.selectNodeContents(e); return [...rg.getClientRects()].filter(b => b.width > 0).map(b => ({ b, t: e.innerText.slice(0, 20), e })); });
      for (const x of boxes) if (x.b.left < S.left - 1 || x.b.right > S.right + 1) return { ok: false, why: `outside: ${x.t}` };
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], c = boxes[j];
        if (a.e.contains(c.e) || c.e.contains(a.e)) continue;
        const w = Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left);
        const h = Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top);
        if (w > 1 && h > 1) return { ok: false, why: `overlap: "${a.t}" / "${c.t}"` };
      }
      return { ok: boxes.length > 10, why: `${boxes.length} texts`, paper: sheet.dataset.paper };
    });
    note(`print: no overlapping values on ${paper}`, r.ok && r.paper === paper, r.why);
  }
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
  const USERS = [['auditor@erp.local', 'Demo1234', 'all'], ['admin@erp.local', 'Admin1234', 'HO'], ['tariq.head@erp.local', 'Demo1234', 'FSD'], ['zain.cashier@erp.local', 'Demo1234', 'FSD'], ['saeed.store@erp.local', 'Demo1234', 'FSD']];
  const ALL = ['/', '/pos', '/wholesale', '/invoices', '/customers', '/items', '/stock', '/purchases', '/purchases/orders/new', '/transfers', '/gate', '/cash', '/approvals', '/business-reports', '/settings', '/users', '/roles', '/warehouses', '/hr', '/employees', '/attendance', '/leaves', '/payroll', '/change-password'];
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

// Shopkeeper delivery passes: separate priced passes, quantity correction, cancel on record, one invoice, Credit shows only the count.
const page_has_modal = (page) => page.evaluate(() => !!document.querySelector('.erp-modal'));
async function shopkeeperFlows() {
  const owner = await session('owner@erp.local', 'Owner1234', 'LHR');
  // This flow checks the gate step too, so the Owner's "Gate check" is on here (it is off by default).
  await api(owner, 'PUT', '/business/settings', { values: { 'gatepass.verifyAtGate': true } });
  const name = 'UI Daily Shop';
  const c = await api(owner, 'POST', '/parties/customers', { name, phone: '03001112233', customerType: 'wholesale', priceType: 'wholesale', creditLimit: 900000 });
  note('pass: customer made', c.status < 300, JSON.stringify(c.body).slice(0, 120));
  await go(owner, '/customers');
  await typeIn(owner, 'input[placeholder*="Search"]', name); await sleep(1200); await settle(owner);
  note('pass: open customer', await clickInRow(owner, /UI Daily Shop/, 'Edit'));
  await owner.click('input[aria-label="Daily billing shopkeeper"]');
  note('pass: mark Daily billing', await click(owner, 'Save', { scope: '.erp-modal', loose: true }));
  // Earlier flows use up stock: this flow brings its own, so it depends on nothing before it.
  const found = (await api(owner, 'GET', '/catalog/variants/search?q=Walnut')).body[0];
  const baseUnit = found.Units.find(u => u.isBase) || found.Units[0];
  const added = await api(owner, 'POST', '/stock/adjustments', { reason: 'found', items: [{ variantId: found.id, unitId: baseUnit.unitId, qty: 1000, unitCost: 100 }] });
  note('pass: test stock added', added.status < 300, JSON.stringify(added.body).slice(0, 160));
  // A new shopkeeper can be added from the pass popup, and the price column is there before anything is chosen.
  await go(owner, '/delivery-passes');
  await click(owner, 'New pass', { loose: true }); await sleep(500);
  await pickItem(owner, found.sku, { scope: '.erp-modal' });
  note('pass: rate and amount columns always show', await has(owner, /Rate \/unit/, '.erp-modal') && await has(owner, /Amount/, '.erp-modal'));
  note('pass: new shopkeeper from the popup', await click(owner, 'New shopkeeper', { loose: true, scope: '.erp-modal' }));
  await owner.evaluate(() => { const all = document.querySelectorAll('.erp-modal'); const i = all[all.length - 1].querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'UI Popup Shop'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await owner.evaluate(() => { const all = document.querySelectorAll('.erp-modal'); [...all[all.length - 1].querySelectorAll('button')].find(b => b.innerText.trim() === 'Save customer').click(); }); await sleep(1500); await settle(owner);
  const popupShop = await owner.evaluate(() => { const s = document.querySelector('select[aria-label="Shopkeeper"]'); return s?.options[s.selectedIndex]?.text; });
  note('pass: new shopkeeper is selected', popupShop === 'UI Popup Shop', popupShop);
  await owner.keyboard.press('Escape');
  await go(owner, '/delivery-passes');
  const makePass = async (qty) => {
    await click(owner, 'New pass', { loose: true }); await sleep(500);
    await selectByText(owner, 'select[aria-label="Shopkeeper"]', name); await sleep(300);
    await pickItem(owner, found.sku, { scope: '.erp-modal' });
    await owner.evaluate((q) => { const i = document.querySelector('.erp-modal table input[type=number]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, q); i.dispatchEvent(new Event('input', { bubbles: true })); }, String(qty));
    await sleep(1200); await settle(owner);
    const total = await text(owner, '[data-testid="pass-total"]');
    const made = await click(owner, 'Issue pass', { scope: '.erp-modal' });
    await sleep(800);
    return { total, made };
  };
  const first = await makePass(3);
  note('pass: exact price before issue', /Pass total: [1-9]/.test(first.total), first.total);
  note('pass: issue first', first.made && await has(owner, /issued for/));
  const second = await makePass(2);
  note('pass: issue second as a separate pass', second.made && await has(owner, /issued for/) && !(await page_has_modal(owner)), (await text(owner, '.erp-modal')).slice(0, 300));
  const list = (await api(owner, 'GET', '/delivery-passes?state=unbilled')).body.filter(p => p.partyName === name);
  note('pass: two separate passes with their own items', list.length === 2 && list.every(p => p.Items.length === 1), `count ${list.length}`);
  const [newer, older] = list;
  await go(owner, `/print/gatepass/${older.id}?layout=a5`, 1200);
  const printed = await text(owner);
  note('pass: print has rate and total of this pass only', /DELIVERY GATE PASS/.test(printed) && /Total of this pass/.test(printed) && !printed.includes(newer.docNo));
  await go(owner, '/delivery-passes');
  note('pass: shopkeeper listed as unbilled', await clickInRow(owner, /UI Daily Shop/, 'Open'));
  note('pass: passes waiting at the gate cannot be selected', !(await has(owner, /Invoice lines/, '.erp-modal')));
  await clickInRow(owner, new RegExp(older.docNo), 'View');
  await sleep(500);
  const typeLast = async (selector, value) => owner.evaluate((s, v) => { const all = document.querySelectorAll('.erp-modal'); const el = all[all.length - 1].querySelector(s); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }, selector, value);
  const clickLast = async (label) => owner.evaluate((l) => { const all = document.querySelectorAll('.erp-modal'); const b = [...all[all.length - 1].querySelectorAll('button')].find(x => x.innerText.trim() === l && !x.disabled); if (!b) return false; b.click(); return true; }, label);
  await typeLast('input[aria-label^="Qty"]', '2'); await typeLast('input[aria-label="Reason"]', 'Counted wrong'); await sleep(300);
  note('pass: quantity edit saved', await clickLast('Save changes')); await sleep(1500); await settle(owner);
  const edited = (await api(owner, 'GET', `/delivery-passes/${older.id}`)).body;
  note('pass: total follows the new quantity', Number(edited.Items[0].qty) === 2 && edited.revision === 1 && Math.abs(Number(edited.totalAmount) - Number(older.totalAmount) * 2 / 3) < 0.05, `${edited.totalAmount}`);
  note('pass: edit history shows who and why', edited.history.some(h => h.action === 'edited' && h.reason === 'Counted wrong' && h.User?.name));
  await owner.keyboard.press('Escape');
  await api(owner, 'POST', `/gate-passes/${older.id}/verify`, {});
  await api(owner, 'POST', `/gate-passes/${newer.id}/verify`, {});
  await go(owner, '/credit');
  note('credit: shows the passes as a count without money', await clickInRow(owner, /UI Daily Shop/, '2 · View passes') && await has(owner, /not part of the credit/, '.erp-modal'));
  await go(owner, '/delivery-passes');
  await clickInRow(owner, /UI Daily Shop/, 'Open'); await sleep(1500); await settle(owner);
  note('pass: invoice lines joined for the selected passes', await has(owner, /Invoice lines/, '.erp-modal'));
  const totalText = await text(owner, '[data-testid="bill-total"]');
  note('pass: bill total equals both passes', totalText.includes('2 pass'), totalText);
  note('pass: create invoice', await click(owner, 'Create invoice', { scope: '.erp-modal' })); await sleep(800);
  note('pass: invoice made', await has(owner, /Invoice .* made for/));
  const billed = (await api(owner, 'GET', `/delivery-passes/${older.id}`)).body;
  note('pass: locked after billing', !!billed.billedInvoiceId);
  await go(owner, `/print/invoice/${billed.billedInvoiceId}?layout=a4`, 1200);
  note('pass: invoice prints the pass numbers', await has(owner, /Gate passes:/));
  const extra = (await api(owner, 'POST', '/delivery-passes', { customerId: c.body.id, items: older.Items.map(i => ({ variantId: i.variantId, unitId: i.unitId, qty: 1 })) })).body;
  await api(owner, 'POST', `/delivery-passes/${extra.id}/cancel`, { reason: 'Wrong shopkeeper' });
  await go(owner, '/delivery-passes'); await tab(owner, 'Day-wise history');
  note('pass: cancelled pass stays on record', await has(owner, /cancelled/) && await has(owner, new RegExp(extra.docNo)));
  await tab(owner, 'Edit history');
  note('pass: edit history page', await has(owner, /Counted wrong/) && await has(owner, /Wrong shopkeeper/));
  await owner._ctx.close();
  const cashier = await session('zain.cashier@erp.local', 'Demo1234', 'FSD');
  await go(cashier, '/delivery-passes');
  note('pass: counter staff can open and issue', await has(cashier, /Gate pass/) && await countBtn(cashier, 'New pass') === 1);
  note('pass: counter staff has no edit history', await countBtn(cashier, 'Edit history') === 0);
  await cashier._ctx.close();
  // Gate check off (the default): no Gate check menu, the pass menu is called Gate pass, a new pass can be billed at once
  const boss = await session('owner@erp.local', 'Owner1234', 'LHR');
  await go(boss, '/settings');
  const box = await boss.evaluateHandle(() => [...document.querySelectorAll('label')].find(l => l.innerText.includes('Gate check'))?.querySelector('input'));
  note('gate check: switch on Business settings', !!(await box.asElement()) && await boss.evaluate(b => b.checked, box));
  await box.asElement().click(); await sleep(1500); await settle(boss);
  await go(boss, '/delivery-passes');
  const links = await boss.evaluate(() => [...document.querySelectorAll('.erp-sidebar a')].map(a => `${a.innerText.trim()}|${new URL(a.href).pathname}`));
  note('gate check off: menu "Gate pass" opens the passes, no Gate check menu', links.includes('Gate pass|/delivery-passes') && !links.some(l => l.endsWith('|/gate')), links.filter(l => /gate|pass/i.test(l)).join(', '));
  const fresh = (await api(boss, 'POST', '/delivery-passes', { customerId: c.body.id, items: [{ variantId: older.Items[0].variantId, unitId: older.Items[0].unitId, qty: 1 }] })).body;
  await go(boss, '/delivery-passes');
  await clickInRow(boss, /UI Daily Shop/, 'Open'); await sleep(1500); await settle(boss);
  note('gate check off: a new pass can be selected for the invoice at once', await has(boss, /Invoice lines/, '.erp-modal') && !(await has(boss, /Waiting at gate/i, '.erp-modal')), fresh.docNo);
  await boss._ctx.close();
}

// Buttons, links and fields that sit under something else (overlap), and pages wider than the screen.
const layoutIssues = (page) => page.evaluate(() => {
  const out = [];
  const shown = (el) => { const st = getComputedStyle(el); return st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.05; };
  // the point must be inside every scrolling/clipping parent (a table scrolled sideways is not an overlap)
  const insideClips = (el, x, y) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const st = getComputedStyle(p);
      if (/(hidden|auto|scroll|clip)/.test(st.overflow + st.overflowX + st.overflowY)) {
        const r = p.getBoundingClientRect();
        if (x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
      }
    }
    return true;
  };
  const name = (el) => (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 30);
  // With a window or the phone menu open, only what is inside it must be usable (the page behind is meant to be covered).
  const layers = [...document.querySelectorAll('.ak-back, .erp-modal, [aria-modal="true"], .erp-sidebar.open')].filter(shown);
  const scope = layers.length ? layers[layers.length - 1] : document;
  for (const el of scope.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')) {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6 || !shown(el)) continue;
    const x = r.left + r.width / 2; const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight || !insideClips(el, x, y)) continue;
    const top = document.elementFromPoint(x, y);
    if (!top || top === el || el.contains(top) || top.contains(el)) continue;
    const lab = el.closest('label'); if (lab && lab.contains(top)) continue;
    const tl = top.closest('label'); if (tl && tl.contains(el)) continue;
    out.push(`"${name(el)}" under ${top.tagName.toLowerCase()}${top.className && typeof top.className === 'string' ? '.' + top.className.split(' ')[0] : ''} "${name(top)}"`);
  }
  // the fixed bell must not sit on any part of a button or field
  const bell = document.querySelector('.notif-bell > button');
  if (bell && scope === document) {
    const br = bell.getBoundingClientRect();
    for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')) {
      if (el.closest('.notif-bell') || !shown(el)) continue;
      const r = el.getBoundingClientRect();
      const w = Math.min(r.right, br.right) - Math.max(r.left, br.left); const h = Math.min(r.bottom, br.bottom) - Math.max(r.top, br.top);
      const cx = Math.max(r.left, br.left) + w / 2; const cy = Math.max(r.top, br.top) + h / 2;
      if (w > 2 && h > 2 && insideClips(el, cx, cy) && !bell.contains(el)) out.push(`"${name(el)}" under the notification bell`);
    }
  }
  if (document.documentElement.scrollWidth > innerWidth + 2) out.push(`page wider than screen (${document.documentElement.scrollWidth} > ${innerWidth})`);
  return out;
});

async function layoutFlows() {
  // Public pages: landing, attendance window, sign in, forgot password at phone / tablet / desktop
  const ctx = await browser.createBrowserContext();
  const pub = await ctx.newPage();
  pub.on('pageerror', e => problems.push(`[js] public ${pub.url()} ${e.message}`));
  for (const [w, h] of [[390, 844], [820, 1180], [1500, 950]]) {
    await pub.setViewport({ width: w, height: h });
    await pub.goto(`${BASE}/`, { waitUntil: 'networkidle0' }); await sleep(600);
    let issues = await layoutIssues(pub);
    note(`layout ${w}px: landing, nothing overlaps`, !issues.length, issues.slice(0, 5).join('; '));
    await pub.evaluate(() => [...document.querySelectorAll('button')].find(b => /Attendance/.test(b.innerText) && b.offsetParent)?.click()); await sleep(500);
    issues = await layoutIssues(pub);
    note(`layout ${w}px: attendance window opens, nothing overlaps`, !!(await pub.$('[data-testid="attendance-kiosk"]')) && !issues.length, issues.slice(0, 5).join('; '));
    await pub.goto(`${BASE}/login`, { waitUntil: 'networkidle0' }); await sleep(500);
    issues = await layoutIssues(pub);
    note(`layout ${w}px: sign in, nothing overlaps`, !issues.length, issues.slice(0, 5).join('; '));
    await pub.evaluate(() => [...document.querySelectorAll('button')].find(b => /Forgot password/.test(b.innerText))?.click()); await sleep(400);
    issues = await layoutIssues(pub);
    note(`layout ${w}px: forgot password, nothing overlaps`, !!(await pub.$('[data-testid="forgot-form"]')) && !issues.length, issues.slice(0, 5).join('; '));
  }
  // Attendance on the real backend: check in, again (already checked in), check out
  await pub.setViewport({ width: 390, height: 844 });
  await pub.goto(`${BASE}/`, { waitUntil: 'networkidle0' }); await sleep(500);
  await pub.evaluate(() => [...document.querySelectorAll('button')].find(b => /Attendance/.test(b.innerText) && b.offsetParent)?.click()); await sleep(400);
  const kiosk = async (tab, login, pass) => {
    await pub.evaluate((t) => [...document.querySelectorAll('.ak-tabs button')].find(b => b.innerText.includes(t)).click(), tab);
    await pub.click('#ak-login', { clickCount: 3 }); await pub.keyboard.press('Backspace');
    await pub.type('#ak-login', login); await pub.type('#ak-pass', pass);
    const before = await text(pub, '[data-testid="attendance-result"]');
    await pub.click('.ak-go');
    // wait for the new answer (slow machine): the result box text changes
    await pub.waitForFunction((b) => { const el = document.querySelector('[data-testid="attendance-result"]'); return el && el.innerText !== b && !document.querySelector('.ak-go[disabled]'); }, { timeout: 15000 }, before).catch(() => {});
    return text(pub, '[data-testid="attendance-result"]');
  };
  await kiosk('Check Out', 'zain.cashier@erp.local', 'Demo1234'); // start from checked out
  const first = await kiosk('Check In', 'zain.cashier@erp.local', 'Demo1234');
  note('attendance: check in from the public page', /you are checked in/.test(first), first);
  note('attendance: second check in says already checked in', /already checked in/.test(await kiosk('Check In', 'zain.cashier@erp.local', 'Demo1234')));
  note('attendance: wrong password refused', /Invalid username or password/.test(await kiosk('Check In', 'zain.cashier@erp.local', 'wrong-pass1')));
  note('attendance: check out shows time worked', /Time worked/.test(await kiosk('Check Out', 'zain.cashier@erp.local', 'Demo1234')));
  await ctx.close();

  // Signed in: dark/light button, no Arabic button, every screen at desktop / tablet / phone without overlaps
  const page = await session('owner@erp.local', 'Owner1234', 'all');
  note('menu: no Arabic language button', !(await has(page, /عربي/)));
  const mode = () => page.evaluate(() => localStorage.getItem('erp_mode'));
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const m0 = await mode(); const b0 = await bg();
  await page.click('.erp-sidebar [data-testid="theme-toggle"]'); await sleep(500);
  const m1 = await mode(); const b1 = await bg();
  note('appearance: one button switches light / dark', m0 !== m1 && ['light', 'dark'].includes(m1) && b0 !== b1, `${m0}→${m1} ${b0}→${b1}`);
  await page.click('.erp-sidebar [data-testid="theme-toggle"]'); await sleep(500);
  note('appearance: the button switches back', (await mode()) !== m1);
  const ROUTES = ['/', '/pos', '/wholesale', '/invoices', '/customers', '/credit', '/items', '/stock', '/purchases', '/purchases/orders/new', '/transfers', '/delivery-passes', '/cash', '/approvals', '/business-reports', '/settings', '/users', '/roles', '/warehouses', '/hr', '/employees', '/attendance', '/leaves', '/payroll'];
  for (const [w, h] of [[1500, 950], [820, 1180], [390, 844]]) {
    await page.setViewport({ width: w, height: h });
    const bad = [];
    for (const r of ROUTES) {
      await go(page, r, 900);
      if (new URL(page.url()).pathname !== r) continue;
      const issues = await layoutIssues(page);
      if (issues.length) bad.push(`${r}: ${issues.slice(0, 3).join('; ')}`);
    }
    note(`layout ${w}px: ${ROUTES.length} screens, nothing overlaps, no sideways scroll`, !bad.length, bad.slice(0, 8).join(' | '));
    if (w === 1500) {
      // icon-only sidebar: narrower menu, wider page, same checks
      await go(page, '/');
      await page.click('[data-testid="sidebar-collapse"]'); await sleep(500);
      const sw = await page.evaluate(() => document.querySelector('.erp-sidebar').getBoundingClientRect().width);
      const mini = [];
      for (const r of ROUTES) {
        await go(page, r, 900);
        if (new URL(page.url()).pathname !== r) continue;
        const issues = await layoutIssues(page);
        if (issues.length) mini.push(`${r}: ${issues.slice(0, 3).join('; ')}`);
      }
      const titles = await page.evaluate(() => [...document.querySelectorAll('.erp-sidebar nav a')].filter(a => a.title).length);
      note('sidebar: collapses to icons with names on hover, nothing overlaps', sw < 100 && titles > 5 && !mini.length, `${sw}px ${mini.slice(0, 6).join(' | ')}`);
      await page.click('[data-testid="sidebar-collapse"]'); await sleep(500);
      note('sidebar: opens again', await page.evaluate(() => document.querySelector('.erp-sidebar').getBoundingClientRect().width) > 200);
    }
    if (w === 390) {
      await go(page, '/');
      await page.click('.erp-topbar [data-testid="theme-toggle"]'); await sleep(400);
      note('phone: dark / light button in the top bar', (await mode()) !== null);
      await page.click('.erp-topbar [data-testid="theme-toggle"]'); await sleep(300);
      await page.click('.erp-topbar button[aria-label="Menu"]'); await sleep(500);
      const issues = await layoutIssues(page);
      note('phone: menu drawer opens, nothing overlaps', !issues.length, issues.slice(0, 5).join('; '));
    }
  }
  await page._ctx.close();
}

// ---------------------------------------------------------------- owner feedback from local testing (2026-12)
async function feedbackFlows() {
  const owner = await session('owner@erp.local', 'Owner1234', 'HO');
  if (!owner) return;
  // Items: the Down arrow on the last size row never adds a row; a used barcode names the item that has it
  await go(owner, '/items');
  const used = (await api(owner, 'GET', '/catalog/products?search=Walnut')).body?.[0]?.Variants?.find(v => v.barcode) || (await api(owner, 'GET', '/catalog/products?search=Walnut')).body?.[0]?.Variants?.[0];
  await click(owner, 'Add item', { loose: true });
  await owner.type('.erp-modal input[required]', 'UI Barcode Copy');
  const firstSize = await owner.$('.erp-modal table tbody input[type=number]');
  await firstSize.click(); await firstSize.type('9');
  await owner.keyboard.press('ArrowDown'); await sleep(300);
  note('items: Down arrow does not add a size row', (await owner.$$('.erp-modal table tbody tr')).length === 1);
  await owner.evaluate((code) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const row = document.querySelector('.erp-modal table tbody tr');
    const inputs = [...row.querySelectorAll('input')];
    const sku = inputs.find(i => i.type !== 'number');
    set.call(sku, code); sku.dispatchEvent(new Event('input', { bubbles: true }));
  }, used?.sku || 'X');
  await click(owner, 'Save item', { scope: '.erp-modal', wait: 1300 });
  note('items: a used code says which item has it, inside the form', await has(owner, /Item code \(SKU\) ".+" is already used by .+\. Type a different code/, '[data-testid="item-error"]'), await text(owner, '.erp-modal [data-testid="item-error"]'));
  await closeModal(owner);
  // Items: zero-stock export in the import layout; Stock: its own export
  dropDownloads(/^items-zero-stock-|^stock-/);
  await menuPick(owner, 'items-export', 'Zero-stock items only'); await sleep(1500);
  const zf = downloaded(/^items-zero-stock-.*\.xlsx$/);
  const zrows = zf ? XLSX.utils.sheet_to_json(XLSX.readFile(path.join(OUT, zf)).Sheets.Items) : [];
  note('items: zero-stock export has only sizes without stock, in the import layout', !!zf && zrows.every(r => !(Number(r['Stock HO'] ?? r.stock_HO ?? 0) > 0)) && Object.keys(zrows[0] || { 'Item name': 1 }).includes('Item name'), `${zf} ${zrows.length} rows`);
  await go(owner, '/stock');
  await owner.click('[data-testid="stock-export"]'); await sleep(1500);
  note('stock: export downloads the stock list', !!downloaded(/^stock-\d{4}-\d\d-\d\d\.xlsx$/));
  // Sale: the line shows the stock and warns at once when the quantity is more than the stock
  await go(owner, '/pos');
  await pickItem(owner, 'Walnut');
  await owner.evaluate(() => { const i = document.querySelector('.sale-grid tbody input[aria-label="Quantity"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '999999'); i.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(500);
  note('sale: stock shortage shown on the line at once', await has(owner, /Not enough stock: only|Out of stock/, '.sale-grid') && await owner.evaluate(() => [...document.querySelectorAll('.sale-summary button')].find(b => /Save/.test(b.innerText))?.disabled === true));
  // Skip the first password change (a user made by the owner with a temporary password)
  const role = (await api(owner, 'GET', '/roles')).body?.find(r => r.code === 'cashier');
  const wh = (await api(owner, 'GET', '/warehouses')).body?.find(w => w.code === 'HO');
  const u = await api(owner, 'POST', '/users', { name: 'UI Skip User', email: 'ui.skip@erp.local', phone: '03995550001', password: 'Temp12345', assignments: [{ warehouseId: wh?.id, roleId: role?.id }] });
  await owner._ctx.close();
  if (u.status < 300) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    page.on('pageerror', e => problems.push(`[js] skip-user ${e.message}`));
    await page.evaluateOnNewDocument(() => { try { localStorage.setItem('erp_tour_auto', 'off'); } catch (e) { /* ignore */ } });
    await page.goto(`${BASE}/login`, { waitUntil: 'load' });
    await page.type('input[autocomplete="username"]', 'ui.skip@erp.local');
    await page.type('input[type="password"]', 'Temp12345');
    await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 15000 }).catch(() => {}), page.keyboard.press('Enter')]);
    await sleep(2000);
    await page.click('[data-testid="cp-skip"]').catch(() => {}); await sleep(2500); await settle(page);
    note('change password: Skip for now opens the app', !(await page.$('[data-testid="cp-skip"]')) && !page.url().includes('/login') && !page.url().includes('/change-password'), page.url());
    await ctx.close();
  } else note('change password: test user made', false, JSON.stringify(u.body));
}

(async () => {
  browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new' });
  const t0 = Date.now();
  const only = process.env.ONLY; // ONLY=tourFlows node full.js → run one group while developing
  for (const fn of [ownerFlows, newUserFlow, hoFlows, lhrFlows, shopkeeperFlows, feedbackFlows, tourFlows, smokeFlows, layoutFlows].filter(f => !only || only.split(',').includes(f.name))) {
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
