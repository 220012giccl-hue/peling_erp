// Owner feedback (Dec 2026): tax rates can be edited and removed, item types added from the item form stay
// in the list, one item cannot have the same size twice, only one head office, user history in plain words,
// documents carry the name of the person who made them.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Product, User, Role } = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who, wh) => ({ Authorization: `Bearer ${tok[who]}`, ...(wh ? { 'X-Warehouse-Id': wh } : {}) });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => { const r = await api().post('/api/auth/login').send({ login: l, password: p }); expect(r.status).toBe(200); return r.body.token; };

const size = (l, w, extra = {}) => ({ lengthValue: l, lengthUnit: 'ft', widthValue: w, widthUnit: 'in', units: [], prices: [{ unitCode: 'pcs', priceType: 'retail', price: 500 }], ...extra });

afterAll(async () => { await sequelize.close(); });
beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set(as('owner')).send({ code: 'OFB', name: 'Feedback branch' }), 'warehouse').id;
});

describe('tax rates', () => {
  test('add, edit, refuse bad values, remove; a rate in use cannot be removed', async () => {
    const t = ok(await api().post('/api/catalog/tax-rates').set(as('owner')).send({ name: 'FB GST', percent: 17 }), 'add');
    expect(Number(t.percent)).toBe(17);
    const e = ok(await api().put(`/api/catalog/tax-rates/${t.id}`).set(as('owner')).send({ name: 'FB GST 18', percent: 18 }), 'edit');
    expect(e.name).toBe('FB GST 18');
    expect(Number(e.percent)).toBe(18);
    expect((await api().put(`/api/catalog/tax-rates/${t.id}`).set(as('owner')).send({ percent: 150 })).status).toBe(400);
    expect((await api().post('/api/catalog/tax-rates').set(as('owner')).send({ name: '', percent: 5 })).status).toBe(400);
    expect((await api().post('/api/catalog/tax-rates').set(as('owner')).send({ name: 'FB GST 18', percent: 5 })).status).toBe(400); // same name

    // in use by an item → refused with the count
    const used = ok(await api().post('/api/catalog/tax-rates').set(as('owner')).send({ name: 'FB used', percent: 5 }), 'add2');
    const p = await Product.findOne({ where: { code: { [require('sequelize').Op.ne]: null } } });
    const before = p.taxRateId;
    await p.update({ taxRateId: used.id });
    const r = await api().delete(`/api/catalog/tax-rates/${used.id}`).set(as('owner'));
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/used by 1 item/);
    await p.update({ taxRateId: before });

    ok(await api().delete(`/api/catalog/tax-rates/${t.id}`).set(as('owner')), 'remove');
    ok(await api().delete(`/api/catalog/tax-rates/${used.id}`).set(as('owner')), 'remove2');
    const list = ok(await api().get('/api/catalog/tax-rates').set(as('owner')), 'list');
    expect(list.some(x => x.id === t.id || x.id === used.id)).toBe(false);
  });
});

describe('item types', () => {
  test('a new type is kept in the list before any item uses it', async () => {
    ok(await api().post('/api/catalog/item-types').set(as('owner')).send({ name: '  Ceiling  Tiles ' }), 'type');
    ok(await api().post('/api/catalog/item-types').set(as('owner')).send({ name: 'ceiling tiles' }), 'again'); // no duplicate
    const types = ok(await api().get('/api/catalog/item-types').set(as('owner')), 'types');
    expect(types.filter(t => t === 'ceiling tiles')).toHaveLength(1);
    expect(types).toEqual(expect.arrayContaining(['paneling', 'hardware']));
    expect((await api().post('/api/catalog/item-types').set(as('owner')).send({ name: ' ' })).status).toBe(400);
  });
});

describe('sizes', () => {
  test('the same size twice on one item is refused, on create and on edit', async () => {
    const dup = await api().post('/api/catalog/products').set(as('owner')).send({ name: 'FB Twin Panel', variants: [size(10, 8), size(10, 8)] });
    expect(dup.status).toBe(400);
    expect(dup.body.message).toMatch(/already has the size 10 ft × 8 in/);
    expect(await Product.count({ where: { name: 'FB Twin Panel' } })).toBe(0); // nothing half-saved

    const p = ok(await api().post('/api/catalog/products').set(as('owner')).send({ name: 'FB Twin Panel', variants: [size(10, 8), size(10, 12)] }), 'two sizes');
    const full = ok(await api().get(`/api/catalog/products/${p.id}`).set(as('owner')), 'get');
    expect(full.Variants).toHaveLength(2);
    // adding the first size again on edit
    const edit = await api().put(`/api/catalog/products/${p.id}`).set(as('owner')).send({ variants: [size(10, 8)] });
    expect(edit.status).toBe(400);
    // editing a size to another size's measure
    const v12 = full.Variants.find(v => v.sizeLabel === '10 ft × 12 in');
    const edit2 = await api().put(`/api/catalog/products/${p.id}`).set(as('owner')).send({ variants: [{ ...size(10, 8), id: v12.id }] });
    expect(edit2.status).toBe(400);
    // same measure with a different thickness is a different size
    ok(await api().put(`/api/catalog/products/${p.id}`).set(as('owner')).send({ variants: [size(10, 8, { thicknessMm: 9 })] }), 'thickness');
  });
});

describe('head office', () => {
  test('only one warehouse can be the head office', async () => {
    const r = await api().post('/api/warehouses').set(as('owner')).send({ code: 'OFB2', name: 'Second HO', isHeadOffice: true });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/already the head office/);
    const r2 = await api().put(`/api/warehouses/${ids.w}`).set(as('owner')).send({ isHeadOffice: true });
    expect(r2.status).toBe(400);
  });
});

describe('user history', () => {
  test('access change reads as warehouse: roles, not ids', async () => {
    const cashier = await Role.findOne({ where: { code: 'cashier' } });
    const sales = await Role.findOne({ where: { code: 'salesman' } });
    const u = ok(await api().post('/api/users').set(as('owner')).send({ name: 'FB User', email: 'fb.history@feedback.local', phone: '03987654001', password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: cashier.id }] }), 'user');
    const uid = u.id || u.user?.id || (await User.findOne({ where: { email: 'fb.history@feedback.local' } })).id;
    ok(await api().put(`/api/users/${uid}/warehouse-roles`).set(as('owner')).send({ allWarehouses: false, assignments: [{ warehouseId: ids.w, roleId: cashier.id }, { warehouseId: ids.w, roleId: sales.id }] }), 'access');
    const h = ok(await api().get(`/api/users/${uid}/history`).set(as('owner')), 'history');
    const access = h.find(x => x.action === 'UPDATE_ACCESS');
    expect(access.title).toBe('Access changed');
    const text = access.details.join(' | ');
    expect(text).toMatch(/Feedback branch \(OFB\): .*Cashier/i);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/); // no ids
    expect(h.find(x => x.action === 'CREATE').title).toBe('User created');
  });
});

describe('audit log report in plain words', () => {
  test('shows the record name and a readable action', async () => {
    const report = ok(await api().get('/api/analytics/reports/audit-log').set(as('owner', 'all')), 'audit');
    const rows = report.rows || report;
    const w = rows.find(r => r.record === 'Feedback branch');
    expect(w).toBeTruthy();
    expect(w.action).toBe('Create');
  });
});
