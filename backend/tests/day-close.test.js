// Day close: expected drawer cash comes from the cash book entries this cashier made during the session.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, Product, ProductVariant, Unit, User } = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who, wh = ids.w) => ({ Authorization: `Bearer ${tok[who]}`, 'X-Warehouse-Id': wh });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => (await api().post('/api/auth/login').send({ login: l, password: p })).body.token;
async function makeUser(key, roleCode) {
  const role = await Role.findOne({ where: { code: roleCode } });
  const email = `dc-${key}@test.local`;
  ok(await api().post('/api/users').set({ Authorization: `Bearer ${tok.owner}` }).send({ name: `DC ${key}`, email, phone: `0316${String(Object.keys(tok).length).padStart(7, '0')}`, password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: role.id }] }), email);
  await User.update({ mustChangePassword: false }, { where: { email } });
  tok[key] = await login(email, 'Pass12345');
}
const item = (qty, extra = {}) => ({ variantId: ids.variant, unitId: ids.pcs, qty, ...extra });
const retail = (who, method, amount) => api().post('/api/selling/invoices').set(as(who)).send({ saleType: 'retail', items: [item(1)], payments: [{ method, amount }] });
const expected = async () => Number(ok(await api().get('/api/selling/sessions/current').set(as('cash')), 'current').expectedCash);

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'DCT', name: 'Day Close', type: 'both' }), 'w').id;
  await makeUser('head', 'wh_manager');
  await makeUser('cash', 'cashier');
  await makeUser('sales', 'salesman');
  const p = await Product.findOne({ where: { name: 'PVC Wall Panel - Walnut' } });
  ids.variant = (await ProductVariant.findOne({ where: { productId: p.id, sizeLabel: '10 ft × 8 in' } })).id;
  ids.pcs = (await Unit.findOne({ where: { code: 'pcs' } })).id;
  ok(await api().post('/api/stock/adjustments').set(as('owner')).send({ reason: 'found', items: [item(100, { unitCost: 500 })] }), 'stock');
  ids.c = ok(await api().post('/api/parties/customers').set(as('owner')).send({ name: 'DC Customer', phone: '3', customerType: 'wholesale', priceType: 'wholesale', creditLimit: 9000000 }), 'c').id;
});

test('expected cash = opening + cash the cashier took in - cash the cashier paid out', async () => {
  const prev = ok(await api().post('/api/selling/preview').set(as('cash')).send({ saleType: 'retail', items: [item(1)] }), 'preview');
  const P = Number(prev.totals.grandTotal);
  expect(P).toBeGreaterThan(0);
  ok(await api().post('/api/selling/sessions/open').set(as('cash')).send({ openingCash: 1000 }), 'open');
  expect(await expected()).toBe(1000);

  ok(await retail('cash', 'cash', P), 'cash sale');              // +P
  ok(await retail('cash', 'card', P), 'card sale');              // card goes to the bank, not the drawer
  ok(await retail('head', 'cash', P), 'head sale');              // another person's cash is not in this drawer
  expect(await expected()).toBe(1000 + P);

  // A salesman's draft receipt that the cashier posts is cash the cashier received.
  const rc = ok(await api().post('/api/selling/receipts').set(as('sales')).send({ customerId: ids.c, amount: 500, method: 'cash' }), 'draft');
  ok(await api().post(`/api/selling/receipts/${rc.id}/post`).set(as('cash')).send({}), 'post');
  expect(await expected()).toBe(1500 + P);

  // A cash refund paid by the cashier leaves the drawer.
  const ret = ok(await api().post('/api/selling/returns/open').set(as('head')).send({ reason: 'came back', customerName: 'Walk-in', items: [item(1, { rate: 600 })], refundBy: 'cash' }), 'open return');
  ok(await api().post(`/api/selling/returns/${ret.id}/receive`).set(as('cash')).send({}), 'receive');
  expect(await expected()).toBe(900 + P);

  // A reversal made by someone else is not this cashier's drawer.
  ok(await api().post(`/api/selling/receipts/${rc.id}/reverse`).set(as('head')).send({ reason: 'bounced' }), 'reverse by head');
  expect(await expected()).toBe(900 + P);

  const close = ok(await api().post('/api/selling/sessions/close').set(as('cash')).send({ countedCash: 850 + P }), 'close');
  expect([Number(close.expectedCash), Number(close.difference)]).toEqual([900 + P, -50]);

  // Cash taken after the close does not change the closed session.
  ok(await retail('cash', 'cash', P), 'after close');
  const list = ok(await api().get('/api/selling/sessions').set(as('head')), 'sessions');
  expect(Number(list[0].expectedCash)).toBe(900 + P);
});
