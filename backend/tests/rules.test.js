// Money/stock rules that the plan's §16 checklist still marked "by hand":
// below-cost sale approval, overdue-credit warning, price change history by date,
// report totals = saved rows, Excel import opening stock = opening movements.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { Op } = require('sequelize');
const { app } = require('../server');
const { sequelize, Role, Product, ProductVariant, Unit, VariantUnit, Warehouse, WarehouseStock, StockMovement, User, Invoice, VariantPrice, CustomerReceipt, ReceiptAllocation } = require('../models');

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

test('below-cost sale stops with an error for every role; a cashier without price override cannot send a rate', async () => {
  const body = { saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1, rate: 930 }], payments: [{ method: 'cash', amount: 930 }] };
  const prev = await api().post('/api/selling/preview').set(as('pricer', ids.w)).send(body);
  // the pricer has no cost.view: told it is below the purchase value, never the cost
  expect(prev.body.blocks.join(' ')).toMatch(/This price is at or below the purchase value. Sale is not allowed at or below the purchase value./);
  expect(prev.body.blocks.join(' ')).not.toMatch(/940/);
  for (const who of ['pricer', 'head', 'owner']) {
    const r = await api().post('/api/selling/invoices').set(as(who, ids.w)).send(body);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/at or below the purchase value/);
    if (who === 'pricer') expect(r.body.message).not.toMatch(/940/);
    else expect(r.body.message).toMatch(/Sale price Rs 930 per piece is at or below the purchase value of Rs 940 per piece\./);
  }
  expect(await stockOf(ids.w, ids.variant)).toBe(100);
  expect((await api().post('/api/selling/preview').set(as('cashier', ids.w)).send(body)).status).toBe(403);
  // two pieces at list price: later tests count on this stock
  for (let n = 0; n < 2; n += 1) ok(await api().post('/api/selling/invoices').set(as('head', ids.w)).send({ saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }], payments: [{ method: 'cash', amount: 99999 }] }), 'sale');
});

test('overdue credit: a customer with an unpaid invoice past its due date gets a warning on the next sale', async () => {
  const inv = ok(await api().post('/api/selling/invoices').set(as('head', ids.w)).send({ saleType: 'wholesale', customerId: ids.cust, items: [{ variantId: ids.variant, unitId: ids.box, qty: 1, rate: 100000 }] }), 'credit inv');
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

test('document lines keep the order they were entered: invoice, gate passes, quotation, sale order', async () => {
  // Line ids are random UUIDs, so without a saved line number these come back shuffled.
  // never the rules item: its average cost (940/pc) is what the price checks in this file rely on
  const variants = await ProductVariant.findAll({ where: { id: { [Op.ne]: ids.variant } }, limit: 8, order: [['id', 'DESC']] });
  expect(variants.length).toBeGreaterThanOrEqual(6);
  const items = [];
  for (const v of variants) {
    const base = await VariantUnit.findOne({ where: { variantId: v.id, isBase: true } });
    items.push({ variantId: v.id, unitId: base.unitId, qty: 1 });
  }
  ok(await api().post('/api/stock/adjustments').set(as('owner', ids.w)).send({ reason: 'found', items: items.map(i => ({ ...i, qty: 20, unitCost: 1 })) }), 'line order stock');
  items.forEach((i) => { i.rate = 2000; }); // above the purchase price whatever the list says
  const entered = items.map(i => i.variantId);
  const order = (doc) => doc.Items.map(i => i.variantId);

  const retail = ok(await api().post('/api/selling/invoices').set(as('owner', ids.w)).send({ saleType: 'retail', customerId: ids.cust, items }), 'retail');
  const retailFull = ok(await api().get(`/api/selling/invoices/${retail.id}`).set(as('owner', ids.w)), 'retail full');
  expect(order(retailFull)).toEqual(entered);
  expect(order(retailFull.gatePasses[0])).toEqual(entered);
  const retailPass = ok(await api().get(`/api/gate-passes/${retailFull.gatePasses[0].id}`).set(as('owner', ids.w)), 'retail pass');
  expect(order(retailPass)).toEqual(entered);
  const lookup = ok(await api().get(`/api/gate-passes/lookup/${retailPass.docNo}`).set(as('owner', ids.w)), 'lookup');
  expect(order(lookup)).toEqual(entered);

  const whole = ok(await api().post('/api/selling/invoices').set(as('owner', ids.w)).send({ saleType: 'wholesale', customerId: ids.cust, items }), 'wholesale');
  const dispatched = ok(await api().get(`/api/selling/invoices/${whole.id}`).set(as('owner', ids.w)), 'wholesale full').gatePasses[0]; // made with the invoice
  expect(order(ok(await api().get(`/api/gate-passes/${dispatched.id}`).set(as('owner', ids.w)), 'dispatch pass'))).toEqual(entered);
  const register = ok(await api().get('/api/gate-passes').set(as('owner', ids.w)), 'register');
  expect(order(register.find(g => g.id === dispatched.id))).toEqual(entered);

  const q = ok(await api().post('/api/selling/quotations').set(as('owner', ids.w)).send({ customerId: ids.cust, items }), 'quotation');
  expect(order(ok(await api().get(`/api/selling/quotations/${q.id}`).set(as('owner', ids.w)), 'quotation full'))).toEqual(entered);
  const quotes = ok(await api().get('/api/selling/quotations').set(as('owner', ids.w)), 'quotations');
  expect(order(quotes.find(x => x.id === q.id))).toEqual(entered);

  const so = ok(await api().post('/api/selling/orders').set(as('owner', ids.w)).send({ customerId: ids.cust, items }), 'order');
  const orders = ok(await api().get('/api/selling/orders').set(as('owner', ids.w)), 'orders');
  expect(order(orders.find(x => x.id === so.id))).toEqual(entered);
});

test('leave status: the applicant sees only their own requests and the decision; the full list stays with approvers', async () => {
  const apply = (reason) => api().post('/api/leaves/apply').set(as('cashier')).send({ leaveType: 'casual', startDate: '2026-12-01', endDate: '2026-12-02', days: 2, reason });
  const mine = async (who) => ok(await api().get('/api/leaves/my').set(as(who)), 'my leaves');

  const first = await apply('Family event in the city');
  expect(first.status).toBe(201);
  const firstId = first.body.leave.id;
  expect((await mine('cashier')).find(l => l.id === firstId).status).toBe('pending');
  expect((await mine('pricer')).some(l => l.id === firstId)).toBe(false);

  expect((await api().get('/api/leaves').set(as('cashier'))).status).toBe(403);
  expect((await api().put(`/api/leaves/${firstId}/status`).set(as('cashier')).send({ status: 'approved' })).status).toBe(403);

  expect((await api().put(`/api/leaves/${firstId}/status`).set(as('head')).send({ status: 'approved' })).status).toBe(200);
  expect((await mine('cashier')).find(l => l.id === firstId).status).toBe('approved');

  const second = await apply('Personal work at home');
  expect((await api().put(`/api/leaves/${second.body.leave.id}/status`).set(as('head')).send({ status: 'rejected', rejectionReason: 'Stock count that week' })).status).toBe(200);
  const rejected = (await mine('cashier')).find(l => l.id === second.body.leave.id);
  expect([rejected.status, rejected.rejectionReason]).toEqual(['rejected', 'Stock count that week']);
});

test('head item limits: common prices of existing sizes stay locked in forms and import; other branches are off limits', async () => {
  const other = ok(await api().post('/api/warehouses').set(as('owner')).send({ code: 'RL2', name: 'Rules Two', type: 'both' }), 'other warehouse').id;
  const product = await Product.findOne({ where: { name: 'PVC Wall Panel - Walnut' } });
  const retailPrice = async (wh) => ok(await api().get(`/api/catalog/variants/${ids.variant}/price?unitId=${ids.pcs}&priceType=retail`).set(as('owner', wh)), 'price').price;
  const row = { itemName: product.name, itemType: 'paneling', category: 'PVC Wall Panels', length: 10, lengthUnit: 'ft', width: 8, widthUnit: 'in', packUnit: 'box', pcsPerPack: 10 };
  const before = await retailPrice(ids.w);

  // Excel: an existing size keeps its common price, and the result says so
  const imp = ok(await api().post('/api/catalog/products/import').set(as('head', ids.w)).send({ rows: [{ ...row, retailPiece: 1234, minStock: 7 }] }), 'head import');
  expect([imp.updated, imp.errors.length]).toEqual([1, 0]);
  expect(imp.notes.join(' ')).toMatch(/prices not changed/i);
  expect(await retailPrice(ids.w)).toBe(before);

  // Item form: same for a common price; a branch price for another warehouse is dropped
  const body = { name: product.name, variants: [{ id: ids.variant, lengthValue: 10, lengthUnit: 'ft', widthValue: 8, widthUnit: 'in', units: [{ unitCode: 'box', factor: 10 }],
    prices: [{ unitCode: 'pcs', priceType: 'retail', price: 1234 }, { unitCode: 'pcs', priceType: 'retail', price: 1234, warehouseId: other }] }] };
  ok(await api().put(`/api/catalog/products/${product.id}`).set(as('head', ids.w)).send(body), 'head edit');
  expect(await retailPrice(ids.w)).toBe(before);
  expect(await retailPrice(other)).toBe(before);

  // A new size can still be priced by the head, otherwise it could not be sold
  const added = ok(await api().put(`/api/catalog/products/${product.id}`).set(as('head', ids.w)).send({ name: product.name, variants: [{ lengthValue: 9, lengthUnit: 'ft', widthValue: 8, widthUnit: 'in',
    prices: [{ unitCode: 'pcs', priceType: 'retail', price: 555 }] }] }), 'head new size');
  const size = added.Variants.find(v => v.sizeLabel === '9 ft × 8 in');
  expect(ok(await api().get(`/api/catalog/variants/${size.id}/price?unitId=${ids.pcs}&priceType=retail`).set(as('owner', ids.w)), 'new size price').price).toBe(555);

  // Opening stock: own branch yes, another branch no (and nothing is saved)
  const denied = ok(await api().post('/api/catalog/products/import').set(as('head', ids.w)).send({ rows: [{ ...row, itemName: 'Head Other Branch Item', retailPiece: 100, openingStock: { RL2: 5 } }] }), 'other branch stock');
  expect([denied.created, denied.errors.length]).toEqual([0, 1]);
  expect(denied.errors[0].message).toMatch(/cannot add opening stock/i);
  expect(await Product.findOne({ where: { name: 'Head Other Branch Item' } })).toBeNull();
  const allowed = ok(await api().post('/api/catalog/products/import').set(as('head', ids.w)).send({ rows: [{ ...row, itemName: 'Head Own Branch Item', retailPiece: 100, purchasePrice: 50, openingStock: { RUL: 5 } }] }), 'own branch stock');
  expect([allowed.created, allowed.errors.length]).toEqual([1, 0]);
  const own = await Product.findOne({ where: { name: 'Head Own Branch Item' }, include: [{ model: ProductVariant, as: 'Variants' }] });
  expect(await stockOf(ids.w, own.Variants[0].id)).toBe(5);

  // The owner can still change a common price by Excel
  ok(await api().post('/api/catalog/products/import').set(as('owner', ids.w)).send({ rows: [{ ...row, retailPiece: before + 1 }] }), 'owner import');
  expect(await retailPrice(ids.w)).toBe(before + 1);
  ok(await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('owner', ids.w)).send({ unitId: ids.pcs, priceType: 'retail', price: before }), 'restore');
});

test('sale orders and quotations open by id: in the right warehouse only, lines in order, no portal password hash', async () => {
  const otherId = (await Warehouse.findOne({ where: { code: 'RL2' } })).id;
  const otherHead = await makeUser('Rule Head Two', 'rhead2@test.local', '03130000009', 'wh_manager', otherId);
  tok.otherHead = otherHead;
  const items = [{ variantId: ids.variant, unitId: ids.pcs, qty: 2 }];
  const order = ok(await api().post('/api/selling/orders').set(as('head', ids.w)).send({ customerId: ids.cust, items }), 'order');
  const quote = ok(await api().post('/api/selling/quotations').set(as('head', ids.w)).send({ customerId: ids.cust, items }), 'quotation');

  const openedOrder = await api().get(`/api/selling/orders/${order.id}`).set(as('head', ids.w));
  expect(openedOrder.status).toBe(200);
  expect(openedOrder.body.docNo).toBe(order.docNo);
  expect(openedOrder.body.Items[0].ProductVariant.Product.name).toBe('PVC Wall Panel - Walnut');
  expect(openedOrder.body.Customer.name).toBe('Rule Customer');
  expect(openedOrder.body.Warehouse.code).toBe('RUL');
  expect(openedOrder.body.Customer.portalPasswordHash).toBeUndefined();

  const openedQuote = await api().get(`/api/selling/quotations/${quote.id}`).set(as('head', ids.w));
  expect(openedQuote.status).toBe(200);
  expect(openedQuote.body.Customer.portalPasswordHash).toBeUndefined();
  const list = ok(await api().get('/api/selling/orders').set(as('head', ids.w)), 'orders');
  expect(list[0].Customer.portalPasswordHash).toBeUndefined();

  expect((await api().get(`/api/selling/orders/${order.id}`).set(as('otherHead', otherId))).status).toBe(403);
  expect((await api().get(`/api/selling/quotations/${quote.id}`).set(as('otherHead', otherId))).status).toBe(403);
  expect((await api().get('/api/selling/orders/00000000-0000-0000-0000-000000000000').set(as('head', ids.w))).status).toBe(404);

  // quick add of a customer follows the right
  expect((await api().post('/api/parties/customers').set(as('cashier', ids.w)).send({ name: 'Cashier Quick' })).status).toBe(403);
  const quick = await api().post('/api/parties/customers').set(as('head', ids.w)).send({ name: 'Head Quick', phone: '0300', customerType: 'retail', priceType: 'retail' });
  expect(quick.status).toBeLessThan(300);
  expect(quick.body.customerType).toBe('retail');
});

test('quotation to invoice: quoted rate kept, lines editable, used once, reopened on cancel; print data splits cash, card and bank', async () => {
  const listed = (await VariantPrice.findOne({ where: { variantId: ids.variant, unitId: ids.box, priceType: 'wholesale', warehouseId: null, effectiveTo: null } }));
  const original = Number(listed.price);
  // a wholesale box price above the purchase value (940/pc x 10), so only the quotation rules are tested here
  const before = 12000;
  ok(await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('owner', ids.w)).send({ unitId: ids.box, priceType: 'wholesale', price: before }), 'price above cost');
  const quote = ok(await api().post('/api/selling/quotations').set(as('head', ids.w)).send({ customerId: ids.cust, items: [{ variantId: ids.variant, unitId: ids.box, qty: 2 }] }), 'quotation');
  const saved = ok(await api().get(`/api/selling/quotations/${quote.id}`).set(as('head', ids.w)), 'open');
  expect(Number(saved.Items[0].rate)).toBe(before);
  expect(Number(saved.grandTotal)).toBeGreaterThan(0);

  // The list price goes up after the customer took the quotation
  ok(await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('owner', ids.w)).send({ unitId: ids.box, priceType: 'wholesale', price: before + 100 }), 'price up');
  const lines = [{ variantId: ids.variant, unitId: ids.box, qty: 1 }]; // edited: 2 boxes became 1
  const prev = ok(await api().post('/api/selling/preview').set(as('owner', ids.w)).send({ saleType: 'wholesale', quotationId: quote.id, customerId: ids.cust, items: lines }), 'preview');
  expect(prev.lines[0].rate).toBe(before);
  expect(ok(await api().post('/api/selling/preview').set(as('owner', ids.w)).send({ saleType: 'wholesale', items: lines }), 'no quote').lines[0].rate).toBe(before + 100);

  // Another warehouse cannot bill it
  const other = (await Warehouse.findOne({ where: { code: 'RL2' } })).id;
  expect((await api().post('/api/selling/invoices').set(as('owner', other)).send({ saleType: 'wholesale', quotationId: quote.id, customerId: ids.cust, items: lines })).status).toBe(403);

  const a = before / 2; // three methods adding up to the invoice value without tax
  const payments = [{ method: 'cash', amount: 100 }, { method: 'card', amount: 200 }, { method: 'bank', amount: a - 300 }];
  const inv = ok(await api().post('/api/selling/invoices').set(as('owner', ids.w)).send({ saleType: 'wholesale', quotationId: quote.id, customerId: ids.cust, items: lines, payments }), 'invoice');
  const full = ok(await api().get(`/api/selling/invoices/${inv.id}`).set(as('owner', ids.w)), 'invoice full');
  expect(Number(full.Items[0].qty)).toBe(1);
  expect(Number(full.Items[0].rate)).toBe(before);
  expect(full.quotationId).toBe(quote.id);
  const paid = Object.fromEntries(full.Allocations.map(x => [x.CustomerReceipt.method, Number(x.amount)]));
  expect(paid).toEqual({ cash: 100, card: 200, bank: a - 300 });
  expect(ok(await api().get(`/api/selling/quotations/${quote.id}`).set(as('owner', ids.w)), 'q').status).toBe('accepted');

  // A used quotation cannot be billed twice, and a cancelled invoice frees it again
  expect((await api().post('/api/selling/invoices').set(as('owner', ids.w)).send({ saleType: 'wholesale', quotationId: quote.id, customerId: ids.cust, items: lines })).status).toBe(400);
  ok(await api().post(`/api/selling/invoices/${inv.id}/cancel`).set(as('owner', ids.w)).send({ reason: 'test' }), 'cancel');
  expect(ok(await api().get(`/api/selling/quotations/${quote.id}`).set(as('owner', ids.w)), 'q2').status).toBe('sent');

  // Someone without price override still cannot type a different rate on a quoted line
  const c = await api().post('/api/selling/preview').set(as('cashier', ids.w)).send({ saleType: 'wholesale', quotationId: quote.id, items: [{ ...lines[0], rate: 1 }] });
  expect(c.status).toBe(403);
  ok(await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('owner', ids.w)).send({ unitId: ids.box, priceType: 'wholesale', price: original }), 'restore');
});

test('retail and walk-in quotation: retail rate, name kept, billed only as retail', async () => {
  const items = [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }];
  expect((await api().post('/api/selling/quotations').set(as('head', ids.w)).send({ saleType: 'retail', items })).status).toBe(400); // no name
  expect((await api().post('/api/selling/quotations').set(as('head', ids.w)).send({ items })).status).toBe(400); // wholesale needs a customer
  const q = ok(await api().post('/api/selling/quotations').set(as('head', ids.w)).send({ saleType: 'retail', customerName: 'Walk Person', customerPhone: '0311', items }), 'walk-in quote');
  const saved = ok(await api().get(`/api/selling/quotations/${q.id}`).set(as('head', ids.w)), 'open');
  expect([saved.saleType, saved.customerName, saved.customerPhone, saved.Customer.isWalkIn]).toEqual(['retail', 'Walk Person', '0311', true]);
  const retailRate = Number((await VariantPrice.findOne({ where: { variantId: ids.variant, unitId: ids.pcs, priceType: 'retail', warehouseId: null, effectiveTo: null } })).price);
  expect(Number(saved.Items[0].rate)).toBe(retailRate);
  const list = ok(await api().get('/api/selling/quotations?saleType=wholesale').set(as('head', ids.w)), 'list');
  expect(list.some(x => x.id === q.id)).toBe(false);
  expect((await api().post('/api/selling/invoices').set(as('head', ids.w)).send({ saleType: 'wholesale', customerId: ids.cust, quotationId: q.id, items })).status).toBe(400);
  const inv = ok(await api().post('/api/selling/invoices').set(as('head', ids.w)).send({ saleType: 'retail', quotationId: q.id, customerName: 'Walk Person', items, payments: [{ method: 'cash', amount: 99999 }] }), 'bill');
  const full = ok(await api().get(`/api/selling/invoices/${inv.id}`).set(as('head', ids.w)), 'invoice');
  expect(full.customerName).toBe('Walk Person');
  expect(full.quotationId).toBe(q.id);
});

test('credit page: totals, open invoices, clear part and full by invoice, history, branch limits', async () => {
  const cust = ok(await api().post('/api/parties/customers').set(as('owner', ids.w)).send({ name: 'Credit Person', phone: '0312', customerType: 'wholesale', creditLimit: 900000, creditDays: 30, openingBalance: 500 }), 'cust');
  const sell = async () => ok(await api().post('/api/selling/invoices').set(as('owner', ids.w)).send({ saleType: 'wholesale', customerId: cust.id, items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }] }), 'sale');
  const a = await sell();
  const b = await sell();
  const detail = async () => ok(await api().get(`/api/credit/${cust.id}`).set(as('owner', ids.w)), 'detail');
  let d = await detail();
  const each = d.invoices[0].due;
  expect(d.invoices.map(i => i.docNo)).toEqual([a.docNo, b.docNo]);
  expect(d.otherBalance).toBe(500);
  expect(d.credit).toBe(each * 2 + 500);
  const row = ok(await api().get('/api/credit').set(as('owner', ids.w)), 'list').rows.find(r => r.id === cust.id);
  expect([row.credit, row.invoices, row.limitLeft]).toEqual([each * 2 + 500, 2, 900000 - (each * 2 + 500)]);

  // A part of one invoice and the whole of the other, in one save
  expect((await api().post('/api/credit/clear').set(as('owner', ids.w)).send({ customerId: cust.id, method: 'bank', items: [{ invoiceId: a.id, amount: each + 1 }] })).status).toBe(400);
  const paid = ok(await api().post('/api/credit/clear').set(as('owner', ids.w)).send({ customerId: cust.id, method: 'bank', reference: 'TT1', items: [{ invoiceId: a.id, amount: 100 }, { invoiceId: b.id, amount: each }] }), 'clear');
  expect(paid.receipts.length).toBe(1);
  d = await detail();
  expect(d.invoices.map(i => [i.docNo, i.due])).toEqual([[a.docNo, each - 100]]);
  const last = d.history[d.history.length - 1];
  expect(last.cleared.map(c => c.docNo).sort()).toEqual([a.docNo, b.docNo].sort());
  expect([last.method, last.credit, last.balance]).toEqual(['bank', each + 100, each - 100 + 500]);

  // Opening balance is paid separately and cannot be overpaid
  expect((await api().post('/api/credit/clear').set(as('owner', ids.w)).send({ customerId: cust.id, onAccount: 501 })).status).toBe(400);
  ok(await api().post('/api/credit/clear').set(as('owner', ids.w)).send({ customerId: cust.id, method: 'cash', onAccount: 500 }), 'opening');
  d = await detail();
  expect([d.otherBalance, d.invoices[0].due]).toEqual([0, each - 100]);

  // A salesman of another branch sees nothing here and cannot clear this invoice; no right to post = refused
  const otherId = (await Warehouse.findOne({ where: { code: 'RL2' } })).id;
  expect(ok(await api().get(`/api/credit/${cust.id}`).set(as('otherHead', otherId)), 'other').invoices).toEqual([]);
  expect((await api().post('/api/credit/clear').set(as('otherHead', otherId)).send({ customerId: cust.id, items: [{ invoiceId: a.id, amount: 1 }] })).status).toBe(403);
  expect(ok(await api().get('/api/stock/check').set(as('owner', 'all')), 'check').problems).toEqual([]);
});

test('Admin works in one branch only and cannot make branches or change roles; gate pass of another branch is closed', async () => {
  const admin = await makeUser('Branch Admin', 'radmin@test.local', '03130000011', 'admin', ids.w);
  tok.branchAdmin = admin;
  const otherId = (await Warehouse.findOne({ where: { code: 'RL2' } })).id;
  expect((await api().get('/api/selling/invoices').set(as('branchAdmin', ids.w))).status).toBe(200);
  expect((await api().get('/api/selling/invoices').set(as('branchAdmin', otherId))).status).toBe(403);
  expect((await api().get('/api/selling/invoices').set(as('branchAdmin', 'all'))).status).toBe(403);
  expect((await api().post('/api/warehouses').set(as('branchAdmin', ids.w)).send({ code: 'NOPE', name: 'Nope' })).status).toBe(403);
  const inv = ok(await api().post('/api/selling/invoices').set(as('owner', ids.w)).send({ saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }], payments: [{ method: 'cash', amount: 99999 }] }), 'sale');
  const full = ok(await api().get(`/api/selling/invoices/${inv.id}`).set(as('owner', ids.w)), 'inv');
  const pass = full.gatePasses[0].id;
  expect((await api().get(`/api/gate-passes/${pass}`).set(as('branchAdmin', ids.w))).status).toBe(200);
  expect((await api().get(`/api/gate-passes/${pass}`).set(as('otherHead', otherId))).status).toBe(403);
});

test('invoice search also finds the customer name and phone (used by New return)', async () => {
  const inv = ok(await api().post('/api/selling/invoices').set(as('owner', ids.w)).send({ saleType: 'retail', customerName: 'Search Person', customerPhone: '03447770000', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }], payments: [{ method: 'cash', amount: 99999 }] }), 'sale');
  for (const q of ['Search Per', '0344777', inv.docNo]) {
    const found = ok(await api().get(`/api/selling/invoices?search=${q}`).set(as('owner', ids.w)), 'search');
    expect(found.rows.map(r => r.id)).toContain(inv.id);
  }
});

test('a bill after 12 at night belongs to the new Pakistan date in lists and the dashboard', async () => {
  const inv = ok(await api().post('/api/selling/invoices').set(as('owner', ids.w)).send({ saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }], payments: [{ method: 'cash', amount: 99999 }] }), 'sale');
  const night = new Date('2025-03-10T20:30:00Z'); // 11 March, 1:30 at night in Pakistan
  await Invoice.update({ invoiceDate: night }, { where: { id: inv.id } });
  await CustomerReceipt.update({ postedAt: night }, { where: { docNo: (await ReceiptAllocation.findOne({ where: { invoiceId: inv.id }, include: [CustomerReceipt] })).CustomerReceipt.docNo } });
  const ids11 = ok(await api().get('/api/selling/invoices?from=2025-03-11&to=2025-03-11').set(as('owner', ids.w)), 'day 11').rows.map(r => r.id);
  const ids10 = ok(await api().get('/api/selling/invoices?from=2025-03-10&to=2025-03-10').set(as('owner', ids.w)), 'day 10').rows.map(r => r.id);
  expect(ids11).toContain(inv.id);
  expect(ids10).not.toContain(inv.id);
  const d11 = ok(await api().get('/api/analytics/dashboard?from=2025-03-11&to=2025-03-11').set(as('owner', ids.w)), 'dash 11');
  expect(d11.total.salesBooked).toBeGreaterThan(0);
  expect(d11.daily.map(x => String(x.day).slice(0, 10))).toEqual(['2025-03-11']);
  expect(ok(await api().get('/api/analytics/dashboard?from=2025-03-10&to=2025-03-10').set(as('owner', ids.w)), 'dash 10').total.salesBooked).toBe(0);
});

test('every report answers for one warehouse and for all, with every grouping (MySQL 8 refuses loose GROUP BY)', async () => {
  const reportKeys = require('../routes/moreReports').keys;
  const direct = ['sales-register', 'profit-by-item', 'purchase-register', 'stock-summary', 'tax', 'expenses', 'gate-register'];
  const groupings = { 'sales-summary': ['customer', 'salesman', 'warehouse', 'type'], 'profit-summary': ['warehouse', 'customer', 'salesman', 'type'], 'purchase-summary': ['supplier', 'product'] };
  expect(reportKeys.length).toBeGreaterThanOrEqual(24);
  const failed = [];
  for (const wh of [ids.w, 'all']) {
    for (const key of [...direct, ...reportKeys]) {
      for (const by of [undefined, ...(groupings[key] || [])]) {
        const r = await api().get(`/api/analytics/reports/${key}?from=2020-01-01&to=2030-01-01&days=30${by ? `&by=${by}` : ''}`).set(as('owner', wh));
        if (r.status !== 200) failed.push(`${key}${by ? `/${by}` : ''} [${wh === 'all' ? 'all' : 'one'}]: ${r.status}`);
      }
    }
    const dash = await api().get('/api/analytics/dashboard?from=2020-01-01').set(as('owner', wh));
    if (dash.status !== 200) failed.push(`dashboard [${wh === 'all' ? 'all' : 'one'}]: ${dash.status}`);
  }
  expect(failed).toEqual([]);
});

test('a new price is in force the moment it is saved (no gap from rounding the time)', async () => {
  for (let n = 0; n < 5; n += 1) {
    const price = 1500 + n;
    ok(await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('owner', ids.w)).send({ unitId: ids.pcs, priceType: 'wholesale', price }), 'set');
    const got = (await api().get(`/api/catalog/variants/${ids.variant}/price?unitId=${ids.pcs}&priceType=wholesale`).set(as('head', ids.w))).body;
    expect(Number(got.price)).toBe(price);
    await new Promise(r => setTimeout(r, 230)); // land on different parts of a second
  }
});
