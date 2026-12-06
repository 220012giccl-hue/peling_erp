// Stock adjustment by physical count: system qty, physical qty, difference, gain / loss at purchase cost,
// reason for the owner, stock changes only after approval, no cash.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, Product, ProductVariant, Unit, WarehouseStock, User, CashBook } = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who) => ({ Authorization: `Bearer ${tok[who]}`, 'X-Warehouse-Id': ids.w });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => (await api().post('/api/auth/login').send({ login: l, password: p })).body.token;
const stock = async (v = ids.v1) => Number((await WarehouseStock.findOne({ where: { warehouseId: ids.w, variantId: v } }))?.qty || 0);

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'ADJ', name: 'Adjust Test', type: 'both' }), 'w').id;
  const role = await Role.findOne({ where: { code: 'store_keeper' } });
  ok(await api().post('/api/users').set({ Authorization: `Bearer ${tok.owner}` }).send({ name: 'Adj keeper', email: 'adj-keeper@test.local', phone: '03210000001', password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: role.id }] }), 'keeper');
  await User.update({ mustChangePassword: false }, { where: { email: 'adj-keeper@test.local' } });
  tok.keeper = await login('adj-keeper@test.local', 'Pass12345');
  const p = await Product.findOne({ where: { name: 'PVC Wall Panel - Walnut' } });
  const vs = await ProductVariant.findAll({ where: { productId: p.id }, order: [['sizeLabel', 'ASC']] });
  [ids.v1, ids.v2] = [vs[0].id, vs[1].id];
  ids.pcs = (await Unit.findOne({ where: { code: 'pcs' } })).id;
  ok(await api().post('/api/stock/adjustments').set(as('owner')).send({ reason: 'found', items: [
    { variantId: ids.v1, unitId: ids.pcs, qty: 100, unitCost: 50 }, { variantId: ids.v2, unitId: ids.pcs, qty: 20, unitCost: 80 }] }), 'stock');
});

test('physical adjustment: difference and gain / loss at purchase cost; waits for approval; reason kept; no cash', async () => {
  const levels = ok(await api().get(`/api/stock/levels?variantIds=${ids.v1},${ids.v2}`).set(as('owner')), 'levels');
  expect(levels[ids.v1]).toEqual({ qty: 100, unitCost: 50 });
  expect(ok(await api().get(`/api/stock/levels?variantIds=${ids.v1}`).set(as('keeper')), 'levels keeper')[ids.v1]).toEqual({ qty: 100 });

  const noReason = await api().post('/api/stock/adjustments').set(as('keeper')).send({ mode: 'physical', items: [{ variantId: ids.v1, physicalQty: 90 }] });
  expect(noReason.status).toBe(400);
  expect(noReason.body.message).toMatch(/Write the reason/);
  const twice = await api().post('/api/stock/adjustments').set(as('keeper')).send({ mode: 'physical', notes: 'x', items: [{ variantId: ids.v1, physicalQty: 1 }, { variantId: ids.v1, physicalQty: 2 }] });
  expect(twice.body.message).toMatch(/listed twice/);

  const cashBefore = await CashBook.count();
  const adj = ok(await api().post('/api/stock/adjustments').set(as('keeper')).send({ mode: 'physical', reason: 'damage', notes: 'Monthly count: 10 broken, 5 found in back room',
    items: [{ variantId: ids.v1, physicalQty: 90, reason: 'broken in rain' }, { variantId: ids.v2, physicalQty: 25 }] }), 'adj');
  expect(adj.status).toBe('pending_approval');
  expect(await stock(ids.v1)).toBe(100); // not changed before approval
  const full = ok(await api().get(`/api/stock/adjustments/${adj.id}`).set(as('owner')), 'detail');
  expect([Number(full.gainValue), Number(full.lossValue)]).toEqual([400, 500]);
  expect(full.notes).toBe('Monthly count: 10 broken, 5 found in back room');
  const l1 = full.Items.find(i => i.variantId === ids.v1);
  expect([Number(l1.systemQty), Number(l1.physicalQty), Number(l1.qtyPcs), Number(l1.diffValue), l1.lineReason]).toEqual([100, 90, -10, -500, 'broken in rain']);
  expect(full.createdByName).toBe('Adj keeper');

  const inbox = ok(await api().get('/api/approvals').set(as('owner')), 'inbox');
  const ap = (inbox.rows || inbox).find(a => a.refId === adj.id);
  expect(ap.details.notes).toBe('Monthly count: 10 broken, 5 found in back room');
  ok(await api().post(`/api/approvals/${ap.id}/approve`).set(as('owner')).send({}), 'approve');
  expect([await stock(ids.v1), await stock(ids.v2)]).toEqual([90, 25]);
  expect(await CashBook.count()).toBe(cashBefore);
});

test('physical adjustment by the owner is approved at once; equal quantities are refused', async () => {
  const same = await api().post('/api/stock/adjustments').set(as('owner')).send({ mode: 'physical', notes: 'check', items: [{ variantId: ids.v1, physicalQty: 90 }] });
  expect(same.status).toBe(400);
  expect(same.body.message).toMatch(/nothing to adjust/);
  const adj = ok(await api().post('/api/stock/adjustments').set(as('owner')).send({ mode: 'physical', notes: 'recount', items: [{ variantId: ids.v1, physicalQty: 95 }] }), 'owner adj');
  expect(adj.status).toBe('approved');
  expect(await stock(ids.v1)).toBe(95);
});

test('stock valuation report: purchase value, retail and wholesale value per size', async () => {
  const rows = ok(await api().get('/api/analytics/reports/stock-valuation').set(as('owner')), 'valuation');
  const r = rows.find(x => x.sku === undefined ? false : x.stockPcs === 95);
  expect(r).toBeTruthy();
  expect(r.stockValue).toBeCloseTo(r.stockPcs * r.avgCost, 2);
  expect(r.retailValue).toBeCloseTo(r.stockPcs * r.retailPricePc, 2);
  expect(r.wholesaleValue).toBeCloseTo(r.stockPcs * r.wholesalePricePc, 2);
  expect(r.retailPricePc).toBeGreaterThan(0);
  expect(rows.every(x => x.warehouse === 'ADJ')).toBe(true);
});
