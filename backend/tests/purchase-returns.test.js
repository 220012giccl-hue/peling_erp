// Purchase from an order, sale floor at the purchase price, payment accounts, open returns and return adjustment.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, Product, ProductVariant, Unit, WarehouseStock, User, PartyLedger, CashBook, CashAccount, Invoice } = require('../models');
const stockCheck = require('../services/stockCheckService');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who, wh = ids.w) => ({ Authorization: `Bearer ${tok[who]}`, 'X-Warehouse-Id': wh });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => (await api().post('/api/auth/login').send({ login: l, password: p })).body.token;
async function makeUser(key, roleCode) {
  const role = await Role.findOne({ where: { code: roleCode } });
  const email = `pr-${key}@test.local`;
  ok(await api().post('/api/users').set({ Authorization: `Bearer ${tok.owner}` }).send({ name: `PR ${key}`, email, phone: `0315${String(Object.keys(tok).length).padStart(7, '0')}`, password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: role.id }] }), email);
  await User.update({ mustChangePassword: false }, { where: { email } });
  tok[key] = await login(email, 'Pass12345');
}
const stock = async () => Number((await WarehouseStock.findOne({ where: { warehouseId: ids.w, variantId: ids.variant } })).qty);
const accountSum = async (type) => {
  const acc = await CashAccount.findAll({ where: { warehouseId: ids.w, type } });
  const rows = await CashBook.findAll({ where: { cashAccountId: acc.map(a => a.id) } });
  return rows.reduce((s, r) => s + (r.direction === 'in' ? 1 : -1) * Number(r.amount), 0);
};
const balance = async (c) => {
  const rows = await PartyLedger.findAll({ where: { partyType: 'customer', partyId: c } });
  return rows.reduce((s, r) => s + Number(r.debit) - Number(r.credit), 0);
};
const item = (qty, extra = {}) => ({ variantId: ids.variant, unitId: ids.pcs, qty, ...extra });
const creditSale = async (customerId, qty) => ok(await api().post('/api/selling/invoices').set(as('owner')).send({ saleType: 'wholesale', customerId, items: [item(qty)] }), 'credit sale');
const openReturn = async (body, who = 'head') => api().post('/api/selling/returns/open').set(as(who)).send({ reason: 'came back', ...body });
const receive = async (id) => ok(await api().post(`/api/selling/returns/${id}/receive`).set(as('head')).send({}), 'receive');

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'PRT', name: 'Purchase Returns', type: 'both' }), 'w').id;
  await makeUser('head', 'wh_manager');
  await makeUser('cash', 'cashier');
  await makeUser('buyer', 'purchase_officer');
  const p = await Product.findOne({ where: { name: 'PVC Wall Panel - Walnut' } });
  ids.variant = (await ProductVariant.findOne({ where: { productId: p.id, sizeLabel: '10 ft × 8 in' } })).id;
  ids.pcs = (await Unit.findOne({ where: { code: 'pcs' } })).id;
  ids.supplier = ok(await api().post('/api/parties/suppliers').set(as('owner')).send({ name: 'PR Supplier', phone: '1' }), 'supplier').id;
  ok(await api().post('/api/stock/adjustments').set(as('owner')).send({ reason: 'found', items: [item(500, { unitCost: 500 })] }), 'stock');
  ids.c = ok(await api().post('/api/parties/customers').set(as('owner')).send({ name: 'PR Customer', phone: '2', customerType: 'wholesale', priceType: 'wholesale', creditLimit: 9000000 }), 'c').id;
});

test('a sale at or below the purchase price stops with an error, for everyone; only cost viewers see the cost', async () => {
  const sale = (rate) => ({ saleType: 'retail', items: [item(1, { rate })], payments: [{ method: 'cash', amount: 9000 }] });
  const before = await stock();
  for (const rate of [400, 500]) {
    const r = await api().post('/api/selling/invoices').set(as('owner')).send(sale(rate));
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(new RegExp(`Sale price Rs ${rate} per piece is at or below the purchase value of Rs 500 per piece`)); // the owner may see the cost
  }
  expect(await stock()).toBe(before);
  const prev = ok(await api().post('/api/selling/preview').set(as('owner')).send(sale(500)), 'preview');
  expect(prev.blocks[0]).toMatch(/at or below the purchase value/);
  ok(await api().post('/api/selling/invoices').set(as('owner')).send(sale(501)), 'just above cost');
  const big = await api().post('/api/selling/invoices').set(as('owner')).send({ saleType: 'retail', items: [item(1, { rate: 600, discountPercent: 50 })], payments: [{ method: 'cash', amount: 300 }] });
  expect(big.status).toBe(400); // the discount counts
});

test('payments go to the account of their method', async () => {
  const [cash, bank] = [await accountSum('cash'), await accountSum('bank')];
  const inv = await creditSale(ids.c, 3);
  const due = Number((await Invoice.findByPk(inv.id)).dueAmount);
  ok(await api().post('/api/credit/clear').set(as('owner')).send({ customerId: ids.c, method: 'bank', items: [{ invoiceId: inv.id, amount: 100 }] }), 'bank');
  ok(await api().post('/api/credit/clear').set(as('owner')).send({ customerId: ids.c, method: 'card', items: [{ invoiceId: inv.id, amount: 50 }] }), 'card');
  ok(await api().post('/api/credit/clear').set(as('owner')).send({ customerId: ids.c, method: 'cash', items: [{ invoiceId: inv.id, amount: 25 }] }), 'cash');
  expect(await accountSum('bank')).toBe(bank + 150);
  expect(await accountSum('cash')).toBe(cash + 25);
  expect(Number((await Invoice.findByPk(inv.id)).dueAmount)).toBe(due - 175);
});

test('open return from walk-in: stock back, refund leaves the chosen account, no customer balance', async () => {
  const start = await stock();
  const bankBefore = await accountSum('bank');
  const r = await openReturn({ customerName: 'Hamid', items: [item(2)], refundBy: 'bank' });
  const saved = ok(r, 'open return');
  expect(saved.invoiceId).toBeNull();
  await receive(saved.id);
  expect(await stock()).toBe(start + 2);
  expect(await accountSum('bank')).toBe(bankBefore - Number(saved.totalAmount));
  const rows = ok(await api().get('/api/selling/returns').set(as('head')), 'list');
  const row = rows.find(x => x.id === saved.id);
  expect(row.customerName).toBe('Hamid');
  expect(row.refundMethod).toBe('bank');
  expect(Number(row.refundAmount)).toBe(Number(saved.totalAmount));
});

test('open return needs a reason; staff without the approve right wait for approval; rate change needs the right', async () => {
  expect((await api().post('/api/selling/returns/open').set(as('head')).send({ items: [item(1)] })).status).toBe(400);
  expect((await openReturn({ items: [item(1, { rate: 1 })] }, 'cash')).status).toBe(403);
  const r = ok(await openReturn({ items: [item(1)] }, 'cash'), 'cashier return');
  expect(r.status).toBe('pending_approval');
  expect((await api().post(`/api/selling/returns/${r.id}/receive`).set(as('head')).send({})).status).toBe(400);
});

test('open return does not touch credit until adjusted; adjustment reduces credit once with no cash', async () => {
  const c = ok(await api().post('/api/parties/customers').set(as('owner')).send({ name: 'PR Adjust', phone: '3', customerType: 'wholesale', priceType: 'wholesale', creditLimit: 9000000 }), 'c').id;
  const inv = await creditSale(c, 2);
  const start = await balance(c);
  const ret = ok(await openReturn({ customerId: c, items: [item(1, { rate: 600 })] }), 'open');
  await receive(ret.id);
  expect(await balance(c)).toBe(start);
  const detail = ok(await api().get(`/api/credit/${c}`).set(as('owner')), 'detail');
  expect(detail.returns.map(x => x.id)).toEqual([ret.id]);
  const [cash, bank] = [await accountSum('cash'), await accountSum('bank')];
  expect((await api().post('/api/credit/adjust-return').set(as('cash')).send({ returnId: ret.id })).status).toBe(403);
  ok(await api().post('/api/credit/adjust-return').set(as('head')).send({ returnId: ret.id }), 'adjust');
  expect(await balance(c)).toBe(start - 600);
  expect(await accountSum('cash')).toBe(cash);
  expect(await accountSum('bank')).toBe(bank);
  const row = await Invoice.findByPk(inv.id);
  expect(Number(row.returnedAmount)).toBe(600);
  expect((await api().post('/api/credit/adjust-return').set(as('head')).send({ returnId: ret.id })).status).toBe(400);
  expect(ok(await api().get(`/api/credit/${c}`).set(as('owner')), 'detail').returns).toEqual([]);
  // a refunded return cannot be adjusted as well
  const paid = ok(await openReturn({ customerId: c, items: [item(1, { rate: 600 })], refundBy: 'cash' }), 'refunded');
  await receive(paid.id);
  expect((await api().post('/api/credit/adjust-return').set(as('head')).send({ returnId: paid.id })).status).toBe(400);
});

test('an order is only a document: edit it freely; each purchase from its number stands alone', async () => {
  const start = await stock();
  const ledgerOf = async () => Number(await PartyLedger.sum('credit', { where: { partyType: 'supplier', partyId: ids.supplier } }) || 0);
  const po = ok(await api().post('/api/purchase/orders').set(as('owner')).send({ supplierId: ids.supplier, items: [item(10, { rate: 400 })] }), 'po');
  expect(await stock()).toBe(start);
  const edited = ok(await api().put(`/api/purchase/orders/${po.id}`).set(as('owner')).send({ supplierId: ids.supplier, items: [item(20, { rate: 450 })] }), 'edit');
  expect(Number(edited.grandTotal)).toBe(9000);
  expect(await stock()).toBe(start);
  expect(await ledgerOf()).toBe(0);
  const found = ok(await api().get(`/api/purchase/orders/lookup/${po.docNo}`).set(as('owner')), 'lookup');
  expect(found.id).toBe(po.id);
  expect(found.Items[0].ProductVariant.Units.length).toBeGreaterThan(0);
  expect(found.purchases).toEqual([]);

  // more than ordered, at another rate: the purchase records what really came
  const buy = (qty, rate) => api().post('/api/purchase/bills').set(as('owner')).send({ supplierId: ids.supplier, direct: true, purchaseOrderId: po.id, items: [item(qty, { rate })] });
  const a = ok(await buy(25, 460), 'first purchase');
  expect(a.docNo).toMatch(/PB/);
  expect(a.docNo).not.toBe(po.docNo);
  expect(await stock()).toBe(start + 25);
  expect(await ledgerOf()).toBe(11500);
  const b = ok(await buy(3, 470), 'second purchase');
  expect(b.id).not.toBe(a.id);
  expect(await stock()).toBe(start + 28);
  const again = ok(await api().get(`/api/purchase/orders/lookup/${po.docNo}`).set(as('owner')), 'lookup again');
  expect(again.purchases.map(p => p.docNo).sort()).toEqual([a.docNo, b.docNo].sort());
  expect(Number((await api().get(`/api/purchase/orders/${po.id}`).set(as('owner'))).body.Items[0].qty)).toBe(20);
  const ok2 = await api().put(`/api/purchase/orders/${po.id}`).set(as('owner')).send({ supplierId: ids.supplier, items: [item(5, { rate: 450 })] });
  expect(ok2.status).toBe(200); // the order can still change after purchases
  expect(await stock()).toBe(start + 28);

  ok(await api().post(`/api/purchase/orders/${(ok(await api().post('/api/purchase/orders').set(as('owner')).send({ supplierId: ids.supplier, items: [item(1, { rate: 1 })] }), 'x')).id}/cancel`).set(as('owner')).send({ reason: 'x' }), 'cancel');
  const dup = await api().post('/api/purchase/bills').set(as('owner')).send({ supplierId: ids.supplier, direct: true, items: [item(1, { rate: 400 }), item(1, { rate: 401 })] });
  expect(dup.status).toBe(400);
  expect((await stockCheck.run()).problems).toEqual([]);
});

test('discount on a purchase lowers the stock cost', async () => {
  const w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'PR2', name: 'PR Two', type: 'both' }), 'w2').id;
  ok(await api().post('/api/purchase/bills').set(as('owner', w)).send({ supplierId: ids.supplier, direct: true, items: [item(10, { rate: 100, discountPercent: 10 })] }), 'purchase');
  expect(Number((await WarehouseStock.findOne({ where: { warehouseId: w, variantId: ids.variant } })).avgCost)).toBe(90);
});

test('a return on a credit invoice says how much came off the credit; the paid part is refunded in cash', async () => {
  const inv = await creditSale(ids.c, 4);
  const full = ok(await api().get(`/api/selling/invoices/${inv.id}`).set(as('head')), 'invoice');
  const lineTotal = Number(full.Items[0].lineTotal);
  const per = lineTotal / 4;
  // customer pays all but one piece's worth
  ok(await api().post('/api/credit/clear').set(as('owner')).send({ customerId: ids.c, method: 'cash', items: [{ invoiceId: inv.id, amount: Number(full.dueAmount) - per }] }), 'pay');
  const cash = await accountSum('cash');
  const ret = ok(await api().post('/api/selling/returns').set(as('head')).send({ invoiceId: inv.id, reason: 'extra', refund: true, items: [{ invoiceItemId: full.Items[0].id, qty: 2 }] }), 'return');
  const got = ok(await api().post(`/api/selling/returns/${ret.id}/receive`).set(as('head')).send({}), 'receive');
  expect(Number(got.settlement.fromCredit)).toBeCloseTo(per, 2);
  expect(Number(got.settlement.refunded)).toBeCloseTo(per, 2);
  expect(Number(got.settlement.creditAfter)).toBe(0);
  expect(got.message).toMatch(new RegExp(`^Goods received back\. Invoice ${full.docNo} had a credit of Rs .+ was deducted from it\. Credit left: Rs 0\. Rs .+ refunded in cash\.$`));
  expect(await accountSum('cash')).toBeCloseTo(cash - per, 2);
  // without a refund the paid part stays as the customer's balance and the message says so
  const ret2 = ok(await api().post('/api/selling/returns').set(as('head')).send({ invoiceId: inv.id, reason: 'extra', refund: false, items: [{ invoiceItemId: full.Items[0].id, qty: 1 }] }), 'return 2');
  const got2 = ok(await api().post(`/api/selling/returns/${ret2.id}/receive`).set(as('head')).send({}), 'receive 2');
  expect(got2.message).toMatch(/kept as the customer's balance \(no cash refund\)\.$/);
  expect(got2.message).not.toMatch(/deducted/);
});

test('the purchase list carries the value returned against each purchase (partly / fully returned mark)', async () => {
  const bill = ok(await api().post('/api/purchase/bills').set(as('owner')).send({ supplierId: ids.supplier, supplierBillNo: 'RET-MARK-1', direct: true, items: [item(10, { rate: 400 })] }), 'bill');
  const listed = async () => (ok(await api().get('/api/purchase/bills').set(as('owner')), 'list')).find(b => b.id === bill.id);
  expect(Number((await listed()).returnedAmount)).toBe(0);
  ok(await api().post('/api/purchase/returns').set(as('owner')).send({ supplierId: ids.supplier, purchaseBillId: bill.id, reason: 'damaged', items: [item(4, { rate: 400 })] }), 'return 4');
  expect(Number((await listed()).returnedAmount)).toBe(1600);
  ok(await api().post('/api/purchase/returns').set(as('owner')).send({ supplierId: ids.supplier, purchaseBillId: bill.id, reason: 'damaged', items: [item(6, { rate: 400 })] }), 'return 6');
  const b = await listed();
  expect(Number(b.returnedAmount)).toBe(Number(b.grandTotal));
  // nothing is left of that purchase now
  const left = ok(await api().get(`/api/purchase/bills/${bill.id}/returnable`).set(as('owner')), 'returnable');
  expect([left.docNo, left.lines[0].leftQty, left.lines[0].rate]).toEqual([bill.docNo, 0, 400]);
  const over = await api().post('/api/purchase/returns').set(as('owner')).send({ supplierId: ids.supplier, purchaseBillId: bill.id, reason: 'again', items: [item(1, { rate: 400 })] });
  expect([over.status, over.body.message]).toEqual([400, expect.stringMatching(new RegExp(`only 0 pcs are left to return from purchase ${bill.docNo}`))]);
  // open return (no purchase) is still allowed
  ok(await api().post('/api/purchase/returns').set(as('owner')).send({ supplierId: ids.supplier, reason: 'open', items: [item(1, { rate: 400 })] }), 'open return');
});

test('return against a purchase: only its items, up to what is left', async () => {
  const bill = ok(await api().post('/api/purchase/bills').set(as('owner')).send({ supplierId: ids.supplier, supplierBillNo: 'RET-LEFT-1', direct: true, items: [item(5, { rate: 400 })] }), 'bill');
  ok(await api().post('/api/purchase/returns').set(as('owner')).send({ supplierId: ids.supplier, purchaseBillId: bill.id, reason: 'broken', items: [item(2, { rate: 400 })] }), 'return 2');
  const left = ok(await api().get(`/api/purchase/bills/${bill.id}/returnable`).set(as('owner')), 'returnable');
  expect([left.lines[0].boughtQty, left.lines[0].returnedPcs, left.lines[0].leftQty]).toEqual([5, 2, 3]);
  const over = await api().post('/api/purchase/returns').set(as('owner')).send({ supplierId: ids.supplier, purchaseBillId: bill.id, reason: 'x', items: [item(4, { rate: 400 })] });
  expect(over.body.message).toMatch(/only 3 pcs are left to return/);
  const list = ok(await api().get('/api/purchase/returns').set(as('owner')), 'returns');
  expect(list.find(r => r.purchaseBillId === bill.id).Bill.docNo).toBe(bill.docNo);
});

test('a purchase, a purchase return and a sale return each open on their own (View / Print), with lines and the maker', async () => {
  const bill = ok(await api().post('/api/purchase/bills').set(as('owner')).send({ supplierId: ids.supplier, supplierBillNo: 'VIEW-1', direct: true, items: [item(3, { rate: 400 })] }), 'bill');
  const b = ok(await api().get(`/api/purchase/bills/${bill.id}`).set(as('owner')), 'bill view');
  expect([b.docNo, b.supplierBillNo, b.Supplier.name, b.Items.length, Number(b.Items[0].qty)]).toEqual([bill.docNo, 'VIEW-1', 'PR Supplier', 1, 3]);
  expect(b.Creator?.name).toBeTruthy();
  expect(b.Warehouse?.code).toBeTruthy();
  const pr = ok(await api().post('/api/purchase/returns').set(as('owner')).send({ supplierId: ids.supplier, purchaseBillId: bill.id, reason: 'broken', items: [item(1, { rate: 400 })] }), 'preturn');
  const r = ok(await api().get(`/api/purchase/returns/${pr.id}`).set(as('owner')), 'preturn view');
  expect([r.Bill.docNo, r.reason, r.Items.length, Number(r.totalAmount)]).toEqual([bill.docNo, 'broken', 1, 400]);
  expect(r.Creator?.name).toBeTruthy();
  const inv = await creditSale(ids.c, 2);
  const full = ok(await api().get(`/api/selling/invoices/${inv.id}`).set(as('owner')), 'invoice');
  const sr = ok(await api().post('/api/selling/returns').set(as('owner')).send({ invoiceId: inv.id, reason: 'not needed', refund: false, items: [{ invoiceItemId: full.Items[0].id, qty: 1 }] }), 'sreturn');
  const s = ok(await api().get(`/api/selling/returns/${sr.id}`).set(as('owner')), 'sreturn view');
  expect([s.Invoice.docNo, s.Customer.name, s.reason, s.Items.length]).toEqual([full.docNo, 'PR Customer', 'not needed', 1]);
  expect(s.Customer.portalPasswordHash).toBeUndefined();
  expect((await api().get('/api/purchase/bills/00000000-0000-0000-0000-000000000000').set(as('owner'))).status).toBe(404);
});
