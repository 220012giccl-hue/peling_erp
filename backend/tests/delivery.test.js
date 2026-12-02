// Shopkeeper delivery passes: stock moves on the pass, money only on the invoice.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, Product, ProductVariant, Unit, WarehouseStock, User, StockMovement, PartyLedger, GatePassEdit } = require('../models');
const stockCheck = require('../services/stockCheckService');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who, wh = ids.w) => ({ Authorization: `Bearer ${tok[who]}`, 'X-Warehouse-Id': wh });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => (await api().post('/api/auth/login').send({ login: l, password: p })).body.token;
async function makeUser(key, roleCode) {
  const role = await Role.findOne({ where: { code: roleCode } });
  const email = `dp-${key}@test.local`;
  ok(await api().post('/api/users').set({ Authorization: `Bearer ${tok.owner}` }).send({ name: `DP ${key}`, email, phone: `0314${String(Object.keys(tok).length).padStart(7, '0')}`, password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: role.id }] }), email);
  await User.update({ mustChangePassword: false }, { where: { email } });
  tok[key] = await login(email, 'Pass12345');
}
const stock = async () => Number((await WarehouseStock.findOne({ where: { warehouseId: ids.w, variantId: ids.variant } })).qty);
const ledger = async (c) => Number(await PartyLedger.sum('debit', { where: { partyType: 'customer', partyId: c } }) || 0);
const issue = async (who, qty, extra = {}, customerId = ids.c) => api().post('/api/delivery-passes').set(as(who)).send({ customerId, items: [{ variantId: ids.variant, unitId: ids.pcs, qty }], ...extra });
const issued = async (qty) => ok(await issue('sales', qty), 'issue');
const verify = async (id) => ok(await api().post(`/api/gate-passes/${id}/verify`).set(as('gate')).send({}), 'verify');
const detail = async (id) => ok(await api().get(`/api/delivery-passes/${id}`).set(as('head')), 'detail');
const customer = async (name, extra = {}) => ok(await api().post('/api/parties/customers').set(as('owner')).send({ name, phone: '1', customerType: 'retail', creditLimit: 900000, isDailyBilling: true, ...extra }), name).id;

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'DLV', name: 'Delivery', type: 'both' }), 'w').id;
  await makeUser('head', 'wh_manager');
  await makeUser('sales', 'salesman');
  await makeUser('cash', 'cashier');
  await makeUser('gate', 'gate_keeper');
  const p = await Product.findOne({ where: { name: 'PVC Wall Panel - Walnut' } });
  ids.variant = (await ProductVariant.findOne({ where: { productId: p.id, sizeLabel: '10 ft × 8 in' } })).id;
  ids.pcs = (await Unit.findOne({ where: { code: 'pcs' } })).id;
  ok(await api().post('/api/stock/adjustments').set(as('owner')).send({ reason: 'found', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 500, unitCost: 500 }] }), 'stock');
  // These tests use the gate check; the default (off) is tested at the end.
  ok(await api().put('/api/business/settings').set(as('owner', 'all')).send({ values: { 'gatepass.verifyAtGate': true } }), 'gate on');
  ids.c = await customer('Daily Shop');
  const preview = ok(await api().post('/api/delivery-passes/preview').set(as('sales')).send({ customerId: ids.c, items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }] }), 'preview');
  ids.rate = preview.lines[0].rate;
  ids.unitTotal = preview.total;
  expect(ids.rate).toBeGreaterThan(0);
});

test('only a Daily billing shopkeeper can get a pass; a pass needs the right', async () => {
  const other = await customer('Normal Shop', { isDailyBilling: false });
  expect((await issue('sales', 1, {}, other)).status).toBe(400);
  expect((await api().post('/api/delivery-passes').set(as('gate')).send({ customerId: ids.c, items: [] })).status).toBe(403);
  expect((await issue('cash', 1)).status).toBe(200);
});

test('a pass lowers stock at once, prints exact prices, and adds no money to the ledger or credit', async () => {
  const c = await customer('Money Shop');
  const before = await stock();
  const r = await issue('sales', 10, {}, c);
  ok(r, 'issue');
  expect(await stock()).toBe(before - 10);
  expect(Number(r.body.totalAmount)).toBeCloseTo(ids.unitTotal * 10, 2);
  const d = await detail(r.body.id);
  expect(Number(d.Items[0].rate)).toBe(ids.rate);
  expect(Number(d.Items[0].lineTotal)).toBeCloseTo(ids.unitTotal * 10, 2);
  expect(d.history.map(h => h.action)).toEqual(['created']);
  expect(await ledger(c)).toBe(0);
  const list = ok(await api().get('/api/credit').set(as('owner')), 'credit');
  const row = list.rows.find(x => x.id === c);
  expect(row.unbilledPasses).toBe(1);
  expect(row.credit).toBe(0);
  const before2 = list.totals.credit;
  const second = ok(await issue('sales', 1, {}, c), 'second');
  expect(ok(await api().get('/api/credit').set(as('owner')), 'credit').totals.credit).toBe(before2);
  const each = ok(await api().get(`/api/gate-passes/${second.id}`).set(as('sales')), 'own print');
  expect(each.Items).toHaveLength(1); // every pass prints only its own goods
  expect(each.Items[0].unitCost).toBeUndefined(); // cost stays hidden from a salesman
});

test('quantity edits: before the gate up or down with stock and total right; after the gate only down as Returned; history kept', async () => {
  const start = await stock();
  const p = await issued(10);
  const line = (await detail(p.id)).Items[0].id;
  const put = (who, qty, reason = 'typing mistake') => api().put(`/api/delivery-passes/${p.id}`).set(as(who)).send({ items: [{ id: line, qty }], reason });
  expect((await put('sales', 12, '')).status).toBe(400);
  expect((await put('sales', 10)).status).toBe(400);
  ok(await put('sales', 12), 'up');
  expect(await stock()).toBe(start - 12);
  ok(await put('cash', 7), 'down');
  expect(await stock()).toBe(start - 7);
  await verify(p.id);
  expect((await put('sales', 8)).status).toBe(400);
  ok(await put('sales', 5, 'two boxes came back'), 'return');
  expect(await stock()).toBe(start - 5);
  const d = await detail(p.id);
  expect(Number(d.totalAmount)).toBeCloseTo(ids.unitTotal * 5, 2);
  expect(d.revision).toBe(3);
  expect(Number(d.Items[0].returnedQtyPcs)).toBe(2);
  expect(d.history.map(h => h.action)).toEqual(['created', 'edited', 'edited', 'returned']);
  expect(d.history[3].changes[0]).toMatchObject({ from: 7, to: 5 });
  expect(d.history[3].reason).toBe('two boxes came back');
  expect(d.history[3].User.name).toBe('DP sales');
  expect((await put('sales', 0)).status).toBe(400); // whole pass to zero: cancel instead
  ok(await api().post(`/api/delivery-passes/${p.id}/cancel`).set(as('head')).send({ reason: 'cleanup' }), 'clean');
});

test('cancel returns all stock and the pass stays on record; the plain gate cancel cannot skip that', async () => {
  const start = await stock();
  const p = await issued(4);
  expect((await api().post(`/api/gate-passes/${p.id}/cancel`).set(as('head')).send({})).status).toBe(400);
  expect((await api().post(`/api/delivery-passes/${p.id}/cancel`).set(as('head')).send({})).status).toBe(400);
  ok(await api().post(`/api/delivery-passes/${p.id}/cancel`).set(as('head')).send({ reason: 'wrong shopkeeper' }), 'cancel');
  expect(await stock()).toBe(start);
  const d = await detail(p.id);
  expect(d.status).toBe('cancelled');
  expect(d.cancelReason).toBe('wrong shopkeeper');
  expect(d.history.map(h => h.action)).toContain('cancelled');
  const rows = ok(await api().get(`/api/delivery-passes?state=cancelled&customerId=${ids.c}`).set(as('head')), 'list');
  expect(rows.map(r => r.id)).toContain(p.id);
  expect((await api().put(`/api/delivery-passes/${p.id}`).set(as('sales')).send({ items: [], reason: 'x' })).status).toBe(400);
});

test('a rejected load can be corrected and goes back to the gate', async () => {
  const p = await issued(3);
  const line = (await detail(p.id)).Items[0].id;
  ok(await api().post(`/api/gate-passes/${p.id}/reject`).set(as('gate')).send({ reason: 'load is short' }), 'reject');
  ok(await api().put(`/api/delivery-passes/${p.id}`).set(as('sales')).send({ items: [{ id: line, qty: 2 }], reason: 'corrected' }), 'fix');
  expect((await detail(p.id)).status).toBe('issued');
  ok(await api().post(`/api/delivery-passes/${p.id}/cancel`).set(as('head')).send({ reason: 'cleanup' }), 'clean');
});

test('several passes become one invoice with joined lines, no second stock move, money only now, passes locked', async () => {
  const c = await customer('Bill Shop');
  const issueFor = async (q) => ok(await issue('sales', q, {}, c), 'issue');
  const [a, b, waiting] = [await issueFor(3), await issueFor(4), await issueFor(1)];
  await verify(a.id); await verify(b.id);
  expect((await api().post('/api/delivery-passes/bill').set(as('sales')).send({ customerId: c, passIds: [waiting.id] })).status).toBe(400);
  expect((await api().post('/api/delivery-passes/bill').set(as('cash')).send({ customerId: c, passIds: [a.id] })).status).toBe(403);
  const body = { customerId: c, passIds: [a.id, b.id] };
  const prev = ok(await api().post('/api/delivery-passes/bill/preview').set(as('sales')).send(body), 'preview');
  expect(prev.lines).toHaveLength(1);
  expect(prev.lines[0].qty).toBe(7);
  expect(prev.grandTotal).toBeCloseTo(ids.unitTotal * 7, 2);
  expect(prev.passesTotal).toBeCloseTo(prev.grandTotal, 2);
  const stockBefore = await stock();
  const moves = await StockMovement.count();
  const inv = ok(await api().post('/api/delivery-passes/bill').set(as('sales')).send({ ...body, payments: [{ method: 'cash', amount: 100 }] }), 'bill');
  expect(await stock()).toBe(stockBefore);
  expect(await StockMovement.count()).toBe(moves);
  expect(await ledger(c)).toBeCloseTo(ids.unitTotal * 7, 2);
  const full = ok(await api().get(`/api/selling/invoices/${inv.id}`).set(as('owner')), 'invoice');
  expect(full.Items).toHaveLength(1);
  expect(Number(full.Items[0].unitCost)).toBeGreaterThan(0);
  expect(Number(full.costTotal)).toBeGreaterThan(0);
  expect(full.deliveryStatus).toBe('delivered');
  expect(full.deliveryPasses).toHaveLength(2);
  expect(Number(full.receivedAmount)).toBe(100);
  // a pass cannot be billed or changed twice
  expect((await api().post('/api/delivery-passes/bill').set(as('sales')).send(body)).status).toBe(400);
  expect((await api().post(`/api/delivery-passes/${a.id}/cancel`).set(as('head')).send({ reason: 'x' })).status).toBe(400);
  const row = ok(await api().get('/api/credit').set(as('owner')), 'credit').rows.find(x => x.id === c);
  expect(row.unbilledPasses).toBe(1); // only the one waiting at the gate
  expect(row.credit).toBeCloseTo(ids.unitTotal * 7 - 100, 2);
  expect((await detail(a.id)).history.map(h => h.action)).toContain('billed');

  // Cancelling the invoice: goods are still out, money reversed, passes can be billed again.
  ok(await api().post(`/api/selling/invoices/${inv.id}/cancel`).set(as('head')).send({ reason: 'wrong bill' }), 'cancel invoice');
  expect(await stock()).toBe(stockBefore);
  expect((await detail(a.id)).billedInvoiceId).toBeNull();
  const again = ok(await api().post('/api/delivery-passes/bill').set(as('sales')).send(body), 'bill again');
  expect(Number(again.grandTotal)).toBeCloseTo(ids.unitTotal * 7, 2);
});

test('different rates stay on separate lines; rate and discount change only on the bill and follow the role limits', async () => {
  const c = await customer('Rate Shop');
  const a = ok(await issue('sales', 2, {}, c), 'a');
  const { GatePassItem, GatePass } = require('../models');
  const b = ok(await issue('sales', 2, {}, c), 'b');
  await GatePassItem.update({ rate: ids.rate + 10 }, { where: { gatePassId: b.id } });
  await GatePass.update({ totalAmount: 0 }, { where: { id: b.id } });
  await verify(a.id); await verify(b.id);
  const body = { customerId: c, passIds: [a.id, b.id] };
  const prev = ok(await api().post('/api/delivery-passes/bill/preview').set(as('sales')).send(body), 'preview');
  expect(prev.lines).toHaveLength(2);
  const key = prev.lines[0].key;
  expect((await api().post('/api/delivery-passes/bill').set(as('sales')).send({ ...body, lines: [{ key, rate: prev.lines[0].rate - 5 }] })).status).toBe(403);
  const big = await api().post('/api/delivery-passes/bill').set(as('sales')).send({ ...body, lines: [{ key, discountPercent: 10 }] });
  expect(big.status).toBe(409);
  const fine = ok(await api().post('/api/delivery-passes/bill').set(as('owner')).send({ ...body, lines: [{ key, discountPercent: 1 }] }), 'owner bill');
  const full = ok(await api().get(`/api/selling/invoices/${fine.id}`).set(as('owner')), 'inv');
  expect(Number(full.discountTotal)).toBeGreaterThan(0);
  expect(full.Items.map(i => Number(i.rate)).sort((x, y) => x - y)).toEqual([ids.rate, ids.rate + 10]);
});

test('unbilled passes count against the credit limit without being credit', async () => {
  const c = await customer('Limit Shop', { creditLimit: Math.ceil(ids.unitTotal * 3) });
  ok(await issue('sales', 2, {}, c), 'within');
  const over = await issue('sales', 2, {}, c);
  expect(over.status).toBe(409);
  expect(over.body.code).toBe('NEEDS_APPROVAL');
  expect(await ledger(c)).toBe(0);
});

test('branch separation, edit history right, and the daily consistency check', async () => {
  const other = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'DL2', name: 'Other', type: 'both' }), 'w2').id;
  const p = await issued(1);
  expect((await api().put(`/api/delivery-passes/${p.id}`).set(as('owner', other)).send({ items: [], reason: 'x' })).status).toBe(403);
  expect((await api().get(`/api/delivery-passes/${p.id}`).set(as('sales', other))).status).toBeGreaterThanOrEqual(403);
  expect((await api().get('/api/delivery-passes/history').set(as('sales'))).status).toBe(403);
  const hist = ok(await api().get('/api/delivery-passes/history').set(as('head')), 'history');
  expect(hist.length).toBeGreaterThan(0);
  expect(await GatePassEdit.count({ where: { gatePassId: p.id } })).toBe(1);
  const sk = ok(await api().get('/api/delivery-passes/shopkeepers').set(as('sales')), 'shopkeepers');
  expect(sk.find(s => s.id === ids.c).passes).toBeGreaterThan(0);
  const dash = ok(await api().get('/api/analytics/dashboard').set(as('owner')), 'dash');
  expect(dash.counts.unbilledPasses).toBeGreaterThan(0);
  expect((await stockCheck.run()).problems).toEqual([]);
});

test('gate check off (default): a pass is billed straight away; the setting is owner-wide only', async () => {
  expect((await api().put('/api/business/settings').set(as('head')).send({ branch: true, values: { 'gatepass.verifyAtGate': false } })).status).toBe(400);
  ok(await api().put('/api/business/settings').set(as('owner', 'all')).send({ values: { 'gatepass.verifyAtGate': false } }), 'gate off');
  expect(ok(await api().get('/api/business/settings').set(as('sales')), 'read')['gatepass.verifyAtGate']).toBe(false);
  const c = await customer('No Gate Shop');
  const a = ok(await issue('sales', 2, {}, c), 'a');
  const b = ok(await issue('sales', 1, {}, c), 'b');
  const inv = ok(await api().post('/api/delivery-passes/bill').set(as('sales')).send({ customerId: c, passIds: [a.id, b.id] }), 'bill without gate');
  expect(ok(await api().get(`/api/selling/invoices/${inv.id}`).set(as('owner')), 'inv').deliveryPasses).toHaveLength(2);
  // a load the gate rejected earlier still cannot be billed
  const r = ok(await issue('sales', 1, {}, c), 'r');
  ok(await api().post(`/api/gate-passes/${r.id}/reject`).set(as('gate')).send({ reason: 'short' }), 'reject');
  expect((await api().post('/api/delivery-passes/bill').set(as('sales')).send({ customerId: c, passIds: [r.id] })).status).toBe(400);
});
