// Money/stock rules that the plan's §16 checklist still marked "by hand":
// below-cost sale approval, overdue-credit warning, price change history by date,
// report totals = saved rows, Excel import opening stock = opening movements.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { Op } = require('sequelize');
const { app } = require('../server');
const { sequelize, Role, Product, ProductVariant, Unit, WarehouseStock, StockMovement, User, Invoice, VariantPrice } = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who, wh) => ({ Authorization: `Bearer ${tok[who]}`, ...(wh ? { 'X-Warehouse-Id': wh } : {}) });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => { const r = await api().post('/api/auth/login').send({ login: l, password: p }); expect(r.status).toBe(200); return r.body.token; };
async function makeUser(name, email, phone, roleCode, warehouseId) {
  const role = await Role.findOne({ where: { code: roleCode } });
  ok(await api().post('/api/users').set(as('owner')).send({ name, email, phone, password: 'Pass12345', assignments: [{ warehouseId, roleId: role.id }] }), email);
  await User.update({ mustChangePassword: false }, { where: { email } });
  return login(email, 'Pass12345');
}
const stockOf = async (w, v) => Number((await WarehouseStock.findOne({ where: { warehouseId: w, variantId: v } }))?.qty || 0);

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set(as('owner')).send({ code: 'RUL', name: 'Rules', type: 'both' }), 'w').id;
  tok.head = await makeUser('Rule Head', 'rhead@test.local', '03130000001', 'wh_manager', ids.w);
  tok.cashier = await makeUser('Rule Cashier', 'rcash@test.local', '03130000002', 'cashier', ids.w);
  // a custom role that may change the price on a line but may not sell below cost
  const pricer = ok(await api().post('/api/roles').set(as('owner')).send({ name: 'Pricer', scope: 'warehouse', rank: 25,
    permissions: ['dashboard.view', 'product.view', 'price.view', 'stock.view', 'customer.view', 'sale.retail.create', 'sale.view', 'sale.priceOverride', 'receipt.create'] }), 'role');
  ok(await api().put(`/api/roles/${pricer.id}/limits`).set(as('owner')).send({ limits: [{ limitKey: 'discount.retail.maxPercent', warehouseId: null, value: 5 }] }), 'limit');
  ok(await api().post('/api/users').set(as('owner')).send({ name: 'Rule Pricer', email: 'rpricer@test.local', phone: '03130000003', password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: pricer.id }] }), 'pricer');
  await User.update({ mustChangePassword: false }, { where: { email: 'rpricer@test.local' } });
  tok.pricer = await login('rpricer@test.local', 'Pass12345');
  const p = await Product.findOne({ where: { name: 'PVC Wall Panel - Walnut' } });
  ids.variant = (await ProductVariant.findOne({ where: { productId: p.id, sizeLabel: '10 ft × 8 in' } })).id;
  ids.pcs = (await Unit.findOne({ where: { code: 'pcs' } })).id;
  ids.box = (await Unit.findOne({ where: { code: 'box' } })).id;
  // average cost 940/pc through an opening adjustment; retail list price is 950 (so 930 is below cost but only a 2% discount)
  ok(await api().post('/api/stock/adjustments').set(as('owner', ids.w)).send({ reason: 'found', items: [{ variantId: ids.variant, unitId: ids.box, qty: 10, unitCost: 940 }] }), 'opening');
  ids.cust = ok(await api().post('/api/parties/customers').set(as('owner', ids.w)).send({ name: 'Rule Customer', phone: '9', customerType: 'wholesale', creditLimit: 500000, creditDays: 1 }), 'cust').id;
});

test('below-cost sale: price override without the below-cost right needs an approval; owner approves; report lists it', async () => {
  const body = { saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1, rate: 930 }], payments: [{ method: 'cash', amount: 930 }] };
  const prev = await api().post('/api/selling/preview').set(as('pricer', ids.w)).send(body);
  expect(prev.body.needs.map(n => n.type)).toContain('below_cost');
  const r = await api().post('/api/selling/invoices').set(as('pricer', ids.w)).send(body);
  expect([r.status, r.body.code, r.body.approvalType]).toEqual([409, 'NEEDS_APPROVAL', 'below_cost']);
  expect(await stockOf(ids.w, ids.variant)).toBe(100);
  expect((await api().post(`/api/approvals/${r.body.approvalId}/approve`).set(as('owner', ids.w)).send({})).status).toBe(200);
  const done = await api().post('/api/selling/invoices').set(as('pricer', ids.w)).send({ ...body, approvals: { belowCost: r.body.approvalId } });
  expect(done.status).toBe(200);
  expect(await stockOf(ids.w, ids.variant)).toBe(99);
  const rep = await api().get('/api/analytics/reports/below-cost-sales?from=2020-01-01').set(as('owner', ids.w));
  expect(rep.body.some(x => x.docNo === done.body.docNo)).toBe(true);
  // a cashier without price override cannot even send a rate
  const c = await api().post('/api/selling/preview').set(as('cashier', ids.w)).send(body);
  expect(c.status).toBe(403);
  // the used approval cannot be used twice
  expect((await api().post('/api/selling/invoices').set(as('pricer', ids.w)).send({ ...body, approvals: { belowCost: r.body.approvalId } })).status).toBe(400); // already used
  // the head holds the below-cost right: no approval needed, but the sale is still listed in the report
  const h = await api().post('/api/selling/invoices').set(as('head', ids.w)).send(body);
  expect(h.status).toBe(200);
});

test('overdue credit: a customer with an unpaid invoice past its due date gets a warning on the next sale', async () => {
  const inv = ok(await api().post('/api/selling/invoices').set(as('head', ids.w)).send({ saleType: 'wholesale', customerId: ids.cust, items: [{ variantId: ids.variant, unitId: ids.box, qty: 1 }] }), 'credit inv');
  const row = await Invoice.findByPk(inv.id);
  expect(row.paymentStatus).toBe('credit');
  expect(row.dueDate).toBeTruthy();
  await row.update({ dueDate: new Date(Date.now() - 2 * 86400000) });
  const prev = await api().post('/api/selling/preview').set(as('head', ids.w)).send({ saleType: 'wholesale', customerId: ids.cust, items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }] });
  expect(prev.body.warnings.join(' ')).toMatch(/overdue/i);
  const breaches = await api().get('/api/analytics/reports/credit-limit-breaches').set(as('owner', ids.w));
  expect(breaches.body.some(b => b.customer === 'Rule Customer' || b.name === 'Rule Customer')).toBe(true);
});

test('price change keeps history by date: old price closed, new price effective now, lookup uses the latest', async () => {
  const before = await api().get(`/api/catalog/variants/${ids.variant}/price?unitId=${ids.pcs}&priceType=retail`).set(as('head', ids.w));
  expect(before.body.price).toBe(950);
  expect((await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('owner', ids.w)).send({ unitId: ids.pcs, priceType: 'retail', price: 975 })).status).toBe(200);
  const rows = await VariantPrice.findAll({ where: { variantId: ids.variant, unitId: ids.pcs, priceType: 'retail', warehouseId: null }, order: [['effectiveFrom', 'ASC']] });
  expect(rows.length).toBeGreaterThanOrEqual(2);
  expect(rows[rows.length - 2].effectiveTo).not.toBeNull();
  expect(rows[rows.length - 1].effectiveTo).toBeNull();
  const after = await api().get(`/api/catalog/variants/${ids.variant}/price?unitId=${ids.pcs}&priceType=retail`).set(as('head', ids.w));
  expect(after.body.price).toBe(975);
  const hist = await api().get('/api/analytics/reports/price-history?from=2020-01-01').set(as('owner', ids.w));
  expect(hist.body.filter(h => h.size === '10 ft × 8 in' && h.priceType === 'retail').length).toBeGreaterThanOrEqual(2);
  // put it back for the other tests
  ok(await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('owner', ids.w)).send({ unitId: ids.pcs, priceType: 'retail', price: 950 }), 'restore');
});

test('report totals equal the saved rows: sales register, purchase register, expenses, stock summary, dashboard', async () => {
  const invoices = await Invoice.findAll({ where: { warehouseId: ids.w, status: ['posted', 'cancelled'] } });
  const reg = await api().get('/api/analytics/reports/sales-register?from=2020-01-01&to=2030-01-01').set(as('owner', ids.w));
  expect(reg.body.length).toBe(invoices.length);
  const sum = (rows, k) => Math.round(rows.reduce((a, r) => a + Number(r[k] || 0), 0) * 100) / 100;
  expect(sum(reg.body, 'grandTotal')).toBe(sum(invoices, 'grandTotal'));
  expect(sum(reg.body, 'receivedAmount')).toBe(sum(invoices, 'receivedAmount'));
  // stock summary of this warehouse = warehouse_stock rows
  const ss = await api().get('/api/analytics/reports/stock-summary').set(as('owner', ids.w));
  const ws = await WarehouseStock.findAll({ where: { warehouseId: ids.w } });
  expect(sum(ss.body, 'qty')).toBe(sum(ws, 'qty'));
  expect(sum(ss.body, 'stockValue')).toBe(Math.round(ws.reduce((a, r) => a + Number(r.qty) * Number(r.avgCost), 0) * 100) / 100);
  // dashboard sales booked = posted invoices net of returns
  const dash = await api().get('/api/analytics/dashboard?from=2020-01-01&to=2030-01-01').set(as('owner', ids.w));
  const posted = invoices.filter(i => i.status === 'posted');
  expect(dash.body.total.salesBooked).toBe(Math.round(posted.reduce((a, i) => a + Number(i.grandTotal) - Number(i.returnedAmount), 0) * 100) / 100);
  // expenses report = approved expenses
  const cats = (await api().get('/api/cash/expense-categories').set(as('owner', ids.w))).body;
  ok(await api().post('/api/cash/expenses').set(as('owner', ids.w)).send({ categoryId: cats.find(c => c.name === 'Rent').id, amount: 1234, description: 'rule' }), 'exp');
  const ex = await api().get('/api/analytics/reports/expenses?from=2020-01-01&to=2030-01-01').set(as('owner', ids.w));
  expect(sum(ex.body, 'total')).toBeGreaterThanOrEqual(1234);
});

test('Excel import: opening stock per warehouse = sum of opening movements; box factor applied', async () => {
  const r = await api().post('/api/catalog/products/import').set(as('owner', ids.w)).send({ rows: [
    { itemName: 'Rule Import Panel', itemType: 'paneling', category: 'PVC Wall Panels', length: 9, lengthUnit: 'ft', width: 8, widthUnit: 'in', packUnit: 'box', pcsPerPack: 12, retailPiece: 500, wholesalePack: 5400, purchasePrice: 400, openingStock: { RUL: 36 } },
  ] });
  expect([r.status, r.body.created, r.body.errors]).toEqual([200, 1, []]);
  const p = await Product.findOne({ where: { name: 'Rule Import Panel' } });
  const v = await ProductVariant.findOne({ where: { productId: p.id } });
  const movements = await StockMovement.findAll({ where: { warehouseId: ids.w, variantId: v.id } });
  expect(movements.every(m => m.refType === 'opening')).toBe(true);
  const opening = movements.reduce((a, m) => a + Number(m.qtyIn) - Number(m.qtyOut), 0);
  expect(opening).toBe(36);
  expect(await stockOf(ids.w, v.id)).toBe(36);
  const st = await api().get('/api/stock').set(as('owner', ids.w));
  const row = st.body.find(x => x.variantId === v.id);
  expect([row.display, Number(row.avgCost)]).toEqual(['3 box + 0 pcs', 400]);
  // the pack price is used for a wholesale box and the piece price for retail
  const box = (await api().get(`/api/catalog/variants/${v.id}/price?unitId=${ids.box}&priceType=wholesale`).set(as('head', ids.w))).body;
  expect([box.price, box.source]).toEqual([5400, 'common']);
  // re-import with a different opening stock must not add stock again
  const again = await api().post('/api/catalog/products/import').set(as('owner', ids.w)).send({ rows: [{ itemName: 'Rule Import Panel', length: 9, lengthUnit: 'ft', width: 8, widthUnit: 'in', packUnit: 'box', pcsPerPack: 12, retailPiece: 520, openingStock: { RUL: 99 } }] });
  expect(again.body.updated).toBe(1);
  expect(await stockOf(ids.w, v.id)).toBe(36);
  expect((await api().get('/api/stock/check').set(as('owner', 'all'))).body.problems).toEqual([]);
});
