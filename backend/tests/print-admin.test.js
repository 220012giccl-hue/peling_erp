// Print settings (owner default, branch override) and the owner account hidden from everyone else.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, User } = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who, wh = ids.w) => ({ Authorization: `Bearer ${tok[who]}`, 'X-Warehouse-Id': wh });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => (await api().post('/api/auth/login').send({ login: l, password: p })).body.token;
async function makeUser(key, roleCode, wh = ids.w) {
  const role = await Role.findOne({ where: { code: roleCode } });
  const email = `pa-${key}@test.local`;
  const u = ok(await api().post('/api/users').set({ Authorization: `Bearer ${tok.owner}` }).send({ name: `PA ${key}`, email, phone: `0317${String(Object.keys(tok).length).padStart(7, '0')}`, password: 'Pass12345', assignments: [{ warehouseId: wh, roleId: role.id }] }), email);
  await User.update({ mustChangePassword: false }, { where: { email } });
  tok[key] = await login(email, 'Pass12345');
  return u;
}

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.ownerId = (await User.findOne({ where: { isOwner: true } })).id;
  ids.w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'PAA', name: 'Print A', type: 'both' }), 'w').id;
  ids.w2 = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'PAB', name: 'Print B', type: 'both' }), 'w2').id;
  await makeUser('admin', 'admin');
  await makeUser('head2', 'wh_manager', ids.w2);
  await makeUser('cash', 'cashier');
});

test('print settings: the owner sets the default for all branches, a branch admin sets only their branch', async () => {
  const get = async (who, wh) => ok(await api().get('/api/business/settings').set(as(who, wh)), 'settings');
  expect((await get('cash'))['print.formats'].invoice_retail).toBe('thermal80'); // standard setting
  ok(await api().put('/api/business/settings').set(as('owner', 'all')).send({ values: {
    'print.formats': { invoice_retail: 'thermal58' }, 'print.papers': { thermal58: { widthMm: 46, fontPx: 9, marginMm: 1 } } } }), 'owner default');
  expect((await get('cash'))['print.formats'].invoice_retail).toBe('thermal58');
  expect((await get('cash'))['print.papers'].thermal58).toEqual({ widthMm: 46, fontPx: 9, marginMm: 1 });
  expect((await get('cash'))['print.formats'].gatepass).toBe('a5'); // the rest filled in

  // admin of branch A: own branch yes, all branches no
  expect((await api().put('/api/business/settings').set(as('admin')).send({ values: { 'print.formats': { invoice_retail: 'a4' } } })).status).toBe(403);
  ok(await api().put('/api/business/settings').set(as('admin')).send({ branch: true, values: { 'print.formats': { invoice_retail: 'custom' }, 'print.papers': { custom: { widthMm: 60, fontPx: 10, marginMm: 2 } } } }), 'branch');
  expect((await get('cash'))['print.formats'].invoice_retail).toBe('custom');
  expect((await get('head2', ids.w2))['print.formats'].invoice_retail).toBe('thermal58'); // other branch keeps the owner default
  const src = ok(await api().get('/api/business/settings/sources').set(as('admin')), 'sources');
  expect([src.source['print.formats'], src.global['print.formats'].invoice_retail]).toEqual(['branch', 'thermal58']);

  // bad values are refused
  for (const papers of [{ thermal80: { widthMm: 300 } }, { thermal80: { fontPx: 2 } }, { a4: { marginMm: -1 } }, { a4: { widthMm: 'x' } }]) {
    expect((await api().put('/api/business/settings').set(as('admin')).send({ branch: true, values: { 'print.papers': papers } })).status).toBe(400);
  }
  expect((await api().put('/api/business/settings').set(as('admin')).send({ branch: true, values: { 'print.formats': { invoice_retail: 'a3' } } })).status).toBe(400);
  expect((await api().put('/api/business/settings').set(as('cash')).send({ branch: true, values: { 'print.formats': {} } })).status).toBe(403);

  // back to the owner default
  ok(await api().put('/api/business/settings').set(as('admin')).send({ branch: true, values: {}, reset: ['print.formats', 'print.papers'] }), 'reset');
  expect((await get('cash'))['print.formats'].invoice_retail).toBe('thermal58');
});

test('admin cannot see the owner anywhere and cannot create an admin', async () => {
  // the owner made a change on a user of this branch, so it is in that user's history
  const cash = (await User.findOne({ where: { email: 'pa-cash@test.local' } })).id;
  ok(await api().put(`/api/users/${cash}`).set(as('owner')).send({ name: 'PA Cashier' }), 'owner edits');
  const users = ok(await api().get('/api/users').set(as('admin')), 'users');
  expect(users.some(u => u.isOwner || u.id === ids.ownerId)).toBe(false);
  expect(users.some(u => u.email === 'pa-cash@test.local')).toBe(true);
  expect((await api().get(`/api/users/${ids.ownerId}`).set(as('admin'))).status).toBe(404);
  expect((await api().get(`/api/users/${ids.ownerId}/history`).set(as('admin'))).status).toBe(404);
  const hist = ok(await api().get(`/api/users/${cash}/history`).set(as('admin')), 'history');
  expect(hist.some(h => h.userId === ids.ownerId)).toBe(false);
  expect((await api().get(`/api/users/${cash}/history`).set(as('owner'))).body.some(h => h.userId === ids.ownerId)).toBe(true);
  const roles = ok(await api().get('/api/roles').set(as('admin')), 'roles');
  expect(roles.some(r => r.code === 'owner')).toBe(false);
  const ownerRole = await Role.findOne({ where: { code: 'owner' } });
  expect((await api().get(`/api/roles/${ownerRole.id}`).set(as('admin'))).status).toBe(404);
  expect((await api().get('/api/roles').set(as('owner'))).body.some(r => r.code === 'owner')).toBe(true);
  const audit = ok(await api().get('/api/analytics/reports/audit-log').set(as('admin')), 'audit');
  const ownerName = (await User.findByPk(ids.ownerId)).name;
  const rowsOf = (b) => b.rows || b;
  expect(rowsOf(audit).some(r => r.user === ownerName)).toBe(false);
  expect(rowsOf(ok(await api().get('/api/analytics/reports/audit-log').set(as('owner')), 'owner audit')).some(r => r.user === ownerName)).toBe(true);

  // an owner set as head of the branch is not shown either
  ok(await api().put(`/api/warehouses/${ids.w}`).set(as('owner')).send({ headUserId: ids.ownerId }), 'owner as head');
  const w = ok(await api().get(`/api/warehouses/${ids.w}`).set(as('admin')), 'warehouse');
  expect([w.Head, w.headUserId]).toEqual([null, null]);
  expect(w.staff.some(s => s.User?.isOwner)).toBe(false);
  expect(ok(await api().get('/api/warehouses').set(as('admin')), 'list').every(x => !x.Head?.isOwner)).toBe(true);
  expect(ok(await api().get(`/api/warehouses/${ids.w}`).set(as('owner')), 'owner view').headUserId).toBe(ids.ownerId);

  // no admin, no owner from an admin
  const adminRole = await Role.findOne({ where: { code: 'admin' } });
  const r = await api().post('/api/users').set(as('admin')).send({ name: 'Second Admin', email: 'pa-admin2@test.local', phone: '03179999999', password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: adminRole.id }] });
  expect(r.status).toBe(403);
  const r2 = await api().post('/api/users').set(as('admin')).send({ name: 'Fake Owner', email: 'pa-owner2@test.local', phone: '03179999998', password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: ownerRole.id }] });
  expect(r2.status).toBe(403);
  expect(await User.count({ where: { email: ['pa-admin2@test.local', 'pa-owner2@test.local'] } })).toBe(0);
});
