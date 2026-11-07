// End-to-end business flow for the paneling ERP: purchase → stock → retail/wholesale sale →
// approvals → credit → gate pass → transfer → return → cancel → dashboard. Checks the
// money and stock rules from Multi-Warehouse-Plan.md §16.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, Product, ProductVariant, VariantUnit, Unit, WarehouseStock, StockMovement } = require('../models');

const api = () => request(app);
let owner;
const tok = {};
const ids = {};

const as = (who, wh) => {
  const h = { Authorization: `Bearer ${tok[who]}` };
  if (wh) h['X-Warehouse-Id'] = wh;
  return h;
};

async function login(loginId, password) {
  const r = await api().post('/api/auth/login').send({ login: loginId, password });
  expect(r.status).toBe(200);
  return r.body;
}
async function makeUser(name, email, phone, roleCode, warehouseId) {
  const role = await Role.findOne({ where: { code: roleCode } });
  const r = await api().post('/api/users').set(as('owner')).send({ name, email, phone, password: 'Pass12345', assignments: [{ warehouseId, roleId: role.id }] });
  expect(r.status).toBe(201);
  const l = await login(email, 'Pass12345');
  await api().post('/api/auth/change-password').set({ Authorization: `Bearer ${l.token}` }).send({ currentPassword: 'Pass12345', newPassword: 'Pass54321' });
  return (await login(email, 'Pass54321')).token;
}
const stockOf = async (warehouseId, variantId) => Number((await WarehouseStock.findOne({ where: { warehouseId, variantId } }))?.qty || 0);

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = (await login('owner@test.local', 'Owner12345')).token;
  let r = await api().post('/api/warehouses').set(as('owner')).send({ code: 'FLW1', name: 'Flow Lahore', type: 'both' });
  ids.lhr = r.body.id;
  r = await api().post('/api/warehouses').set(as('owner')).send({ code: 'FLW2', name: 'Flow Karachi', type: 'both' });
  ids.khi = r.body.id;
  tok.head = await makeUser('Flow Head', 'fhead@test.local', '03110000001', 'wh_manager', ids.lhr);
  tok.cashier = await makeUser('Flow Cashier', 'fcash@test.local', '03110000002', 'cashier', ids.lhr);
  tok.gate = await makeUser('Flow Gate', 'fgate@test.local', '03110000003', 'gate_keeper', ids.lhr);
  tok.khiHead = await makeUser('KHI Head', 'fkhi@test.local', '03110000004', 'wh_manager', ids.khi);

  const p = await Product.findOne({ where: { name: 'PVC Wall Panel - Walnut' } });
  const v = await ProductVariant.findOne({ where: { productId: p.id, sizeLabel: '10 ft × 8 in' } });
  ids.variant = v.id;
  ids.pcs = (await Unit.findOne({ where: { code: 'pcs' } })).id;
  ids.box = (await Unit.findOne({ where: { code: 'box' } })).id;
  expect(Number((await VariantUnit.findOne({ where: { variantId: v.id, unitId: ids.box } })).factor)).toBe(10);
});

test('catalog: items, units and server price', async () => {
  const r = await api().get('/api/catalog/products?search=Walnut').set(as('cashier', ids.lhr));
  expect(r.status).toBe(200);
  expect(r.body[0].Variants.length).toBe(2);
  const price = await api().get(`/api/catalog/variants/${ids.variant}/price?unitId=${ids.box}&priceType=wholesale`).set(as('cashier', ids.lhr));
  expect(price.body.price).toBe(8800);
  const derived = await api().get(`/api/catalog/variants/${ids.variant}/price?unitId=${ids.box}&priceType=retail`).set(as('cashier', ids.lhr));
  expect(derived.body.price).toBe(9500);
});

test('purchase: PO → GRN (partial reject + freight) → bill → payment', async () => {
  let r = await api().post('/api/parties/suppliers').set(as('head', ids.lhr)).send({ name: 'Panel Mills', phone: '0421111', paymentTermsDays: 30 });
  expect(r.status).toBe(200);
  ids.supplier = r.body.id;
  r = await api().post('/api/purchase/orders').set(as('head', ids.lhr)).send({ supplierId: ids.supplier, items: [{ variantId: ids.variant, unitId: ids.box, qty: 10, rate: 7000 }] });
  expect(r.status).toBe(200);
  expect(r.body.status).toBe('approved'); // 70,000 is within the head's 200,000 limit
  ids.po = r.body.id;
  const po = await api().get(`/api/purchase/orders/${ids.po}`).set(as('head', ids.lhr));
  r = await api().post('/api/purchase/grns').set(as('head', ids.lhr)).send({
    purchaseOrderId: ids.po, freightAmount: 500, items: [{ purchaseOrderItemId: po.body.Items[0].id, receivedQty: 10, rejectedQty: 1, rejectReason: 'broken' }],
  });
  expect(r.status).toBe(200);
  expect(r.body.status).toBe('approved');
  ids.grn = r.body.id;
  expect(await stockOf(ids.lhr, ids.variant)).toBe(90);
  const st = await WarehouseStock.findOne({ where: { warehouseId: ids.lhr, variantId: ids.variant } });
  expect(Number(st.avgCost)).toBe(700); // freight not in cost (D7)
  const exp = await api().get('/api/cash/expenses?status=pending').set(as('head', ids.lhr));
  expect(exp.body.some(e => Number(e.amount) === 500)).toBe(true);

  r = await api().post('/api/purchase/bills').set(as('head', ids.lhr)).send({ supplierId: ids.supplier, supplierBillNo: 'PM-77', grnIds: [ids.grn] });
  expect(r.status).toBe(200);
  expect(r.body.status).toBe('posted');
  expect(Number(r.body.grandTotal)).toBe(63000);
  ids.bill = r.body.id;
  r = await api().post('/api/purchase/payments').set(as('head', ids.lhr)).send({ supplierId: ids.supplier, amount: 20000, allocations: [{ purchaseBillId: ids.bill, amount: 20000 }] });
  expect(r.body.status).toBe('posted');
  const sup = await api().get('/api/parties/suppliers').set(as('head', ids.lhr));
  expect(sup.body.find(s => s.id === ids.supplier).balance).toBe(43000);
});

test('retail cash sale: server price, stock out, receipt, gate pass verified at the gate', async () => {
  const r = await api().post('/api/selling/invoices').set(as('cashier', ids.lhr)).send({
    saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 3, rate: 1 }], payments: [{ method: 'cash', amount: 2850 }],
  });
  expect(r.status).toBe(403); // cashier cannot change price
  const ok = await api().post('/api/selling/invoices').set(as('cashier', ids.lhr)).send({
    saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 3 }], payments: [{ method: 'cash', amount: 2850 }],
  });
  expect(ok.status).toBe(200);
  ids.retailInv = ok.body.id;
  expect(await stockOf(ids.lhr, ids.variant)).toBe(87);
  const inv = await api().get(`/api/selling/invoices/${ids.retailInv}`).set(as('head', ids.lhr));
  expect(inv.body.paymentStatus).toBe('paid');
  expect(inv.body.gatePasses.length).toBe(1);
  const look = await api().get(`/api/gate-passes/lookup/${inv.body.gatePasses[0].qrToken}`).set(as('gate', ids.lhr));
  expect(look.status).toBe(200);
  const v = await api().post(`/api/gate-passes/${look.body.id}/verify`).set(as('gate', ids.lhr)).send({});
  expect(v.status).toBe(200);
  const after = await api().get(`/api/selling/invoices/${ids.retailInv}`).set(as('head', ids.lhr));
  expect(after.body.deliveryStatus).toBe('delivered');
});

test('discount above cashier limit needs head approval, then goes through', async () => {
  const body = { saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 2, discountPercent: 10 }], payments: [{ method: 'cash', amount: 1710 }] };
  const r = await api().post('/api/selling/invoices').set(as('cashier', ids.lhr)).send(body);
  expect(r.status).toBe(409);
  expect(r.body.code).toBe('NEEDS_APPROVAL');
  const self = await api().post(`/api/approvals/${r.body.approvalId}/approve`).set(as('cashier', ids.lhr)).send({});
  expect(self.status).toBe(403);
  const a = await api().post(`/api/approvals/${r.body.approvalId}/approve`).set(as('head', ids.lhr)).send({});
  expect(a.status).toBe(200);
  const ok = await api().post('/api/selling/invoices').set(as('cashier', ids.lhr)).send({ ...body, approvals: { discount: r.body.approvalId } });
  expect(ok.status).toBe(200);
  expect(await stockOf(ids.lhr, ids.variant)).toBe(85);
});

test('wholesale credit sale: stock out now, revenue 0 until receipt posted; credit limit enforced', async () => {
  let r = await api().post('/api/parties/customers').set(as('owner', ids.lhr)).send({ name: 'Ali Traders', phone: '0300555', customerType: 'wholesale', priceType: 'wholesale', creditLimit: 20000, creditDays: 15 });
  ids.cust = r.body.id;
  r = await api().post('/api/selling/invoices').set(as('head', ids.lhr)).send({ saleType: 'wholesale', customerId: ids.cust, items: [{ variantId: ids.variant, unitId: ids.box, qty: 2 }] });
  expect(r.status).toBe(200);
  ids.wsInv = r.body.id;
  expect(await stockOf(ids.lhr, ids.variant)).toBe(65);
  let inv = await api().get(`/api/selling/invoices/${ids.wsInv}`).set(as('head', ids.lhr));
  expect(Number(inv.body.grandTotal)).toBe(17600);
  expect(inv.body.paymentStatus).toBe('credit');

  const d1 = await api().get(`/api/analytics/dashboard`).set(as('owner', ids.lhr));
  const before = d1.body.byWarehouse[0];
  expect(before.creditOutstanding).toBe(17600);

  // second credit sale crosses the 20,000 limit (head override limit 100,000 allows it, cashier would not)
  r = await api().post('/api/selling/invoices').set(as('head', ids.lhr)).send({ saleType: 'wholesale', customerId: ids.cust, items: [{ variantId: ids.variant, unitId: ids.box, qty: 1 }] });
  expect(r.status).toBe(200);
  ids.wsInv2 = r.body.id;

  // dispatch 1 box of the first invoice
  inv = await api().get(`/api/selling/invoices/${ids.wsInv}`).set(as('head', ids.lhr));
  const gp = await api().post(`/api/selling/invoices/${ids.wsInv}/dispatch`).set(as('head', ids.lhr)).send({ items: [{ invoiceItemId: inv.body.Items[0].id, qty: 1 }], vehicleNo: 'LEA-123' });
  expect(gp.status).toBe(200);
  const tooMuch = await api().post(`/api/selling/invoices/${ids.wsInv}/dispatch`).set(as('head', ids.lhr)).send({ items: [{ invoiceItemId: inv.body.Items[0].id, qty: 2 }] });
  expect(tooMuch.status).toBe(400);
  await api().post(`/api/gate-passes/${gp.body.id}/verify`).set(as('gate', ids.lhr)).send({});
  inv = await api().get(`/api/selling/invoices/${ids.wsInv}`).set(as('head', ids.lhr));
  expect(inv.body.deliveryStatus).toBe('partly_delivered');

  // receipt 10,000 posted → revenue goes up by 10,000
  r = await api().post('/api/selling/receipts').set(as('head', ids.lhr)).send({ customerId: ids.cust, amount: 10000, method: 'cash', allocations: [{ invoiceId: ids.wsInv, amount: 10000 }] });
  expect(r.body.status).toBe('posted');
  const d2 = await api().get(`/api/analytics/dashboard`).set(as('owner', ids.lhr));
  expect(d2.body.byWarehouse[0].revenueReceived).toBe(before.revenueReceived + 10000);
  inv = await api().get(`/api/selling/invoices/${ids.wsInv}`).set(as('head', ids.lhr));
  expect(inv.body.paymentStatus).toBe('partly_paid');
  const custs = await api().get('/api/parties/customers').set(as('head', ids.lhr));
  expect(custs.body.find(c => c.id === ids.cust).balance).toBe(17600 + 8800 - 10000);
});

test('cashier is stopped at the credit limit', async () => {
  const r = await api().post('/api/selling/invoices').set(as('cashier', ids.lhr)).send({ saleType: 'retail', customerId: ids.cust, items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 20 }] });
  expect(r.status).toBe(409);
});

test('transfer LHR → KHI with shortage', async () => {
  let r = await api().post('/api/transfers').set(as('head', ids.lhr)).send({ toWarehouseId: ids.khi, items: [{ variantId: ids.variant, unitId: ids.box, qty: 2 }] });
  expect(r.body.status).toBe('approved');
  ids.trf = r.body.id;
  r = await api().post(`/api/transfers/${ids.trf}/dispatch`).set(as('head', ids.lhr)).send({ vehicleNo: 'TRK-1' });
  expect(r.body.status).toBe('dispatched');
  expect(await stockOf(ids.lhr, ids.variant)).toBe(35);
  const wrongSide = await api().post(`/api/transfers/${ids.trf}/receive`).set(as('head', ids.lhr)).send({});
  expect(wrongSide.status).toBe(400);
  const list = await api().get('/api/transfers').set(as('khiHead', ids.khi));
  const item = list.body.find(x => x.id === ids.trf).Items[0];
  r = await api().post(`/api/transfers/${ids.trf}/receive`).set(as('khiHead', ids.khi)).send({ items: [{ transferItemId: item.id, receivedQtyPcs: 18 }] });
  expect(r.body.status).toBe('received');
  expect(Number(r.body.lossValue)).toBe(1400);
  expect(await stockOf(ids.khi, ids.variant)).toBe(18);
  const khiRow = await WarehouseStock.findOne({ where: { warehouseId: ids.khi, variantId: ids.variant } });
  expect(Number(khiRow.avgCost)).toBe(700);
  expect(Number(khiRow.inTransitQty)).toBe(0);
});

test('sale return → approved → received puts stock back and credits customer', async () => {
  const inv = await api().get(`/api/selling/invoices/${ids.retailInv}`).set(as('head', ids.lhr));
  const r = await api().post('/api/selling/returns').set(as('head', ids.lhr)).send({ invoiceId: ids.retailInv, reason: 'colour mismatch', refund: true,
    items: [{ invoiceItemId: inv.body.Items[0].id, qty: 1 }] });
  expect(r.body.status).toBe('approved');
  const rec = await api().post(`/api/selling/returns/${r.body.id}/receive`).set(as('head', ids.lhr)).send({});
  expect(rec.body.status).toBe('received');
  expect(Number(rec.body.refundAmount)).toBe(950);
  expect(await stockOf(ids.lhr, ids.variant)).toBe(36);
  const after = await api().get(`/api/selling/invoices/${ids.retailInv}`).set(as('head', ids.lhr));
  expect(Number(after.body.grandTotal)).toBe(2850);
  expect(Number(after.body.returnedAmount)).toBe(950);
  expect(Number(after.body.refundedAmount)).toBe(950);
  expect(Number(after.body.dueAmount)).toBe(0);
});

test('cancel before goods leave restores stock and reverses the receipt', async () => {
  const r = await api().post('/api/selling/invoices').set(as('cashier', ids.lhr)).send({ saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 4 }], payments: [{ method: 'cash', amount: 3800 }] });
  expect(await stockOf(ids.lhr, ids.variant)).toBe(32);
  const noRight = await api().post(`/api/selling/invoices/${r.body.id}/cancel`).set(as('cashier', ids.lhr)).send({ reason: 'x' });
  expect(noRight.status).toBe(403);
  const c = await api().post(`/api/selling/invoices/${r.body.id}/cancel`).set(as('head', ids.lhr)).send({ reason: 'wrong item' });
  expect(c.status).toBe(200);
  expect(await stockOf(ids.lhr, ids.variant)).toBe(36);
});

test('stock adjustment within limit is applied at once; cost hidden from cashier', async () => {
  const r = await api().post('/api/stock/adjustments').set(as('head', ids.lhr)).send({ reason: 'damage', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: -1 }] });
  expect(r.body.status).toBe('approved');
  expect(await stockOf(ids.lhr, ids.variant)).toBe(35);
  const s = await api().get('/api/stock').set(as('cashier', ids.lhr));
  const row = s.body.find(x => x.variantId === ids.variant);
  expect(row.display).toBe('3 box + 5 pcs');
  expect(row.avgCost).toBeUndefined();
  const h = await api().get('/api/stock').set(as('head', ids.lhr));
  expect(h.body.find(x => x.variantId === ids.variant).avgCost).toBeDefined();
});

test('two counters selling the last pieces at once: only one succeeds', async () => {
  const body = { saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 10 }], payments: [{ method: 'cash', amount: 9500 }] };
  const [a, b] = await Promise.all([
    api().post('/api/selling/invoices').set(as('khiHead', ids.khi)).send(body),
    api().post('/api/selling/invoices').set(as('khiHead', ids.khi)).send(body),
  ]);
  if ([a.status, b.status].sort().join() !== '200,409') console.log('CONCURRENCY', a.status, a.body, b.status, b.body);
  expect([a.status, b.status].sort()).toEqual([200, 409]);
  expect(await stockOf(ids.khi, ids.variant)).toBe(8);
});

test('stock equals the sum of movements everywhere; owner sees all warehouses', async () => {
  const rows = await WarehouseStock.findAll();
  for (const r of rows) {
    const [m] = await sequelize.query('SELECT COALESCE(SUM(qtyIn - qtyOut),0) q FROM stock_movements WHERE warehouseId=? AND variantId=?', { replacements: [r.warehouseId, r.variantId], type: 'SELECT' });
    expect(Number(m.q)).toBeCloseTo(Number(r.qty), 3);
  }
  const all = await api().get('/api/analytics/dashboard').set(as('owner', 'all'));
  expect(all.status).toBe(200);
  const sum = all.body.byWarehouse.reduce((a, w) => a + w.salesBooked, 0);
  expect(all.body.total.salesBooked).toBeCloseTo(sum, 2);
  const headAll = await api().get('/api/analytics/dashboard').set(as('head', 'all'));
  expect(headAll.status).toBe(403);
  const check = await api().get('/api/stock/check').set(as('owner', 'all'));
  expect(check.status).toBe(200);
  expect(check.body.problems).toEqual([]);
  for (const key of ['sales-summary', 'profit-by-invoice', 'below-cost-sales', 'pending-deliveries', 'open-purchase-orders', 'low-stock', 'slow-stock', 'transfer-register', 'credit-limit-breaches', 'day-close', 'audit-log', 'price-history', 'approvals-log', 'stock-adjustments', 'in-transit', 'overdue-returnables', 'gate-by-vehicle', 'rejected-gate-passes', 'unbilled-grns', 'bill-rate-differences', 'cancelled-invoices', 'sales-by-product', 'purchase-summary', 'profit-summary']) {
    const r = await api().get(`/api/analytics/reports/${key}`).set(as('owner', 'all'));
    expect([key, r.status]).toEqual([key, 200]);
    expect(Array.isArray(r.body)).toBe(true);
  }
});

test('bulk import: customers (create + update) and items re-import updates prices without doubling stock', async () => {
  let r = await api().post('/api/parties/customers/import').set(as('owner', ids.lhr)).send({ rows: [
    { name: 'Bulk Traders', phone: '0300-1', city: 'Lahore', customerType: 'wholesale', creditLimit: 50000, creditDays: 15, openingBalance: 1200 },
    { name: 'Walkabout', phone: '0300-2', customerType: 'retail' },
    { name: '', phone: 'x' },
  ] });
  expect(r.status).toBe(200);
  expect([r.body.created, r.body.updated, r.body.errors.length]).toEqual([2, 0, 1]);
  r = await api().post('/api/parties/customers/import').set(as('owner', ids.lhr)).send({ rows: [{ name: 'bulk traders', city: 'Karachi', creditLimit: 80000 }] });
  expect([r.body.created, r.body.updated]).toEqual([0, 1]);
  const custs = await api().get('/api/parties/customers?search=Bulk').set(as('owner', ids.lhr));
  expect(custs.body[0].city).toBe('Karachi');
  expect(Number(custs.body[0].creditLimit)).toBe(80000);
  expect(custs.body[0].balance).toBe(1200);

  const before = await stockOf(ids.lhr, ids.variant);
  r = await api().post('/api/catalog/products/import').set(as('owner', ids.lhr)).send({ rows: [
    { itemName: 'PVC Wall Panel - Walnut', itemType: 'paneling', category: 'PVC Wall Panels', length: 10, lengthUnit: 'ft', width: 8, widthUnit: 'in', packUnit: 'box', pcsPerPack: 10, retailPiece: 999, wholesalePack: 9100, minStock: 15, openingStock: { FLW1: 500 } },
    { itemName: 'PVC Wall Panel - Walnut', itemType: 'paneling', category: 'PVC Wall Panels', length: 8, lengthUnit: 'ft', width: 8, widthUnit: 'in', packUnit: 'box', pcsPerPack: 12, retailPiece: 800, wholesalePack: 7000, openingStock: { FLW1: 24 } },
  ] });
  expect(r.status).toBe(200);
  expect([r.body.created, r.body.updated, r.body.errors.length]).toEqual([0, 1, 0]);
  expect(await stockOf(ids.lhr, ids.variant)).toBe(before); // existing size: stock untouched
  const price = await api().get(`/api/catalog/variants/${ids.variant}/price?unitId=${ids.pcs}&priceType=retail`).set(as('owner', ids.lhr));
  expect(price.body.price).toBe(999);
  const items = await api().get('/api/catalog/products?search=Walnut').set(as('owner', ids.lhr));
  const newSize = items.body[0].Variants.find(v => v.sizeLabel === '8 ft × 8 in');
  expect(newSize).toBeTruthy();
  expect(await stockOf(ids.lhr, newSize.id)).toBe(24);
  // The test database is shared by every test file: put back the list prices the other files rely on.
  const box = await Unit.findOne({ where: { code: 'box' } });
  expect((await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('owner', ids.lhr)).send({ unitId: ids.pcs, priceType: 'retail', price: 950 })).status).toBe(200);
  expect((await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('owner', ids.lhr)).send({ unitId: box.id, priceType: 'wholesale', price: 8800 })).status).toBe(200);
});
