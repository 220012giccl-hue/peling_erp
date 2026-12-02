// Integration tests: warehouses, roles, Admin and Warehouse Head user management.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role } = require('../models');

const api = () => request(app);
const bearer = t => ({ Authorization: `Bearer ${t}` });

async function login(loginId, password) {
  const res = await api().post('/api/auth/login').send({ login: loginId, password });
  return res;
}

// Logs in with a temp password and changes it, returns a usable token.
async function firstLogin(loginId, tempPassword, newPassword) {
  const r = await login(loginId, tempPassword);
  expect(r.status).toBe(200);
  expect(r.body.user.mustChangePassword).toBe(true);
  const c = await api().post('/api/auth/change-password').set(bearer(r.body.token))
    .send({ currentPassword: tempPassword, newPassword });
  expect(c.status).toBe(200);
  return r.body.token;
}

const roleId = async code => (await Role.findOne({ where: { code } })).id;

let owner, admin, head, lhr, khi;
const ids = {};

afterAll(async () => { await sequelize.close(); });

test('owner logs in and sees all warehouses', async () => {
  const r = await login('owner@test.local', 'Owner12345');
  expect(r.status).toBe(200);
  owner = r.body.token;
  const p = await api().get('/api/auth/me/permissions').set(bearer(owner));
  expect(p.body.canSeeAll).toBe(true);
  expect(p.body.permissions).toContain('role.manage');
});

test('owner creates two warehouses with number series', async () => {
  let r = await api().post('/api/warehouses').set(bearer(owner)).send({ code: 'lhr1', name: 'Lahore Branch', type: 'both' });
  expect(r.status).toBe(201);
  lhr = r.body.id;
  expect(r.body.code).toBe('LHR1');
  r = await api().post('/api/warehouses').set(bearer(owner)).send({ code: 'KHI', name: 'Karachi Branch', type: 'shop' });
  khi = r.body.id;
  const w = await api().get(`/api/warehouses/${lhr}`).set(bearer(owner));
  expect(w.body.DocSequences.find(s => s.docType === 'WS').prefix).toBe('LHR1-WS-');
});

test('owner creates an admin; admin must change temp password first', async () => {
  const r = await api().post('/api/users').set(bearer(owner)).send({
    name: 'Admin One', email: 'admin@test.local', phone: '03001111111',
    allWarehouses: true, assignments: [{ warehouseId: null, roleId: await roleId('test_top') }],
  });
  expect(r.status).toBe(201);
  ids.admin = r.body.id;
  const l = await login('admin@test.local', r.body.tempPassword);
  const blocked = await api().get('/api/users').set(bearer(l.body.token));
  expect(blocked.status).toBe(403);
  expect(blocked.body.code).toBe('MUST_CHANGE_PASSWORD');
  admin = await firstLogin('admin@test.local', r.body.tempPassword, 'Admin12345');
});

test('admin creates a warehouse head for LHR1 and sets them as head', async () => {
  const r = await api().post('/api/users').set(bearer(admin)).send({
    name: 'Lahore Head', email: 'head@test.local', phone: '03002222222', username: 'lhrhead',
    assignments: [{ warehouseId: lhr, roleId: await roleId('wh_manager') }],
  });
  expect(r.status).toBe(201);
  ids.head = r.body.id;
  const w = await api().put(`/api/warehouses/${lhr}`).set(bearer(admin)).send({ headUserId: ids.head });
  expect(w.status).toBe(200);
  head = await firstLogin('lhrhead', r.body.tempPassword, 'Head12345');
});

test('head can create a cashier in own warehouse only', async () => {
  const ok = await api().post('/api/users').set(bearer(head)).set('X-Warehouse-Id', lhr).send({
    name: 'LHR Cashier', email: 'cash1@test.local', phone: '03003333333',
    assignments: [{ warehouseId: lhr, roleId: await roleId('cashier') }],
  });
  expect(ok.status).toBe(201);
  ids.cashier = ok.body.id;
  ids.cashierTemp = ok.body.tempPassword;

  const otherWh = await api().post('/api/users').set(bearer(head)).set('X-Warehouse-Id', lhr).send({
    name: 'X', email: 'x@test.local', phone: '03009999990',
    assignments: [{ warehouseId: khi, roleId: await roleId('cashier') }],
  });
  expect(otherWh.status).toBe(403);

  const sameRank = await api().post('/api/users').set(bearer(head)).set('X-Warehouse-Id', lhr).send({
    name: 'Y', email: 'y@test.local', phone: '03009999991',
    assignments: [{ warehouseId: lhr, roleId: await roleId('wh_manager') }],
  });
  expect(sameRank.status).toBe(403);
});

test('head cannot switch to a warehouse they do not belong to', async () => {
  const r = await api().get('/api/users').set(bearer(head)).set('X-Warehouse-Id', khi);
  expect(r.status).toBe(403);
});

test('head resets cashier password; cashier old session ends', async () => {
  const cashierToken = await firstLogin('cash1@test.local', ids.cashierTemp, 'Cash12345');
  const r = await api().post(`/api/users/${ids.cashier}/reset-password`).set(bearer(head)).set('X-Warehouse-Id', lhr).send({});
  expect(r.status).toBe(200);
  expect(r.body.tempPassword).toBeTruthy();
  const old = await api().get('/api/auth/me').set(bearer(cashierToken));
  expect(old.status).toBe(401);
  ids.cashierTemp = r.body.tempPassword;
});

test('head can change cashier login and access inside own warehouse', async () => {
  const c = await api().put(`/api/users/${ids.cashier}/credentials`).set(bearer(head)).set('X-Warehouse-Id', lhr)
    .send({ username: 'lhrcash' });
  expect(c.status).toBe(200);
  const a = await api().put(`/api/users/${ids.cashier}/warehouse-roles`).set(bearer(head)).set('X-Warehouse-Id', lhr)
    .send({ assignments: [{ warehouseId: lhr, roleId: await roleId('store_keeper') }] });
  expect(a.status).toBe(200);
});

test('head cannot manage admin, owner, or users of other warehouses', async () => {
  const k = await api().post('/api/users').set(bearer(admin)).send({
    name: 'KHI Cashier', email: 'khi@test.local', phone: '03004444444',
    assignments: [{ warehouseId: khi, roleId: await roleId('cashier') }],
  });
  ids.khiCashier = k.body.id;
  const both = await api().post('/api/users').set(bearer(admin)).send({
    name: 'Both Cashier', email: 'both@test.local', phone: '03005555555',
    assignments: [{ warehouseId: lhr, roleId: await roleId('cashier') }, { warehouseId: khi, roleId: await roleId('cashier') }],
  });
  ids.both = both.body.id;

  for (const target of [ids.admin, ids.khiCashier, ids.both]) {
    const r = await api().post(`/api/users/${target}/reset-password`).set(bearer(head)).set('X-Warehouse-Id', lhr).send({});
    expect(r.status).toBe(403);
  }
  const ownerId = (await api().get('/api/auth/me').set(bearer(owner))).body.id;
  const o = await api().put(`/api/users/${ownerId}/credentials`).set(bearer(admin)).send({ username: 'boss' });
  expect(o.status).toBe(404); // the owner account is not even visible to anyone else
});

test('admin can manage anyone below; not another admin', async () => {
  const r = await api().post(`/api/users/${ids.both}/reset-password`).set(bearer(admin)).send({ password: 'Both12345' });
  expect(r.status).toBe(200);
  const r2 = await api().post('/api/users').set(bearer(owner)).send({
    name: 'Admin Two', email: 'admin2@test.local', phone: '03006666666', allWarehouses: true,
    assignments: [{ warehouseId: null, roleId: await roleId('test_top') }],
  });
  const a2 = await api().post(`/api/users/${r2.body.id}/reset-password`).set(bearer(admin)).send({});
  expect(a2.status).toBe(403);
});

test('admin switches off a head right in the role editor; head loses it at once', async () => {
  const rid = await roleId('wh_manager');
  const role = await api().get(`/api/roles/${rid}`).set(bearer(admin));
  const perms = role.body.permissions.filter(c => c !== 'user.credentials.edit');
  const u = await api().put(`/api/roles/${rid}/permissions`).set(bearer(admin)).send({ permissions: perms });
  expect(u.status).toBe(200);
  const r = await api().post(`/api/users/${ids.cashier}/reset-password`).set(bearer(head)).set('X-Warehouse-Id', lhr).send({});
  expect(r.status).toBe(403);
  // turn it back on
  await api().put(`/api/roles/${rid}/permissions`).set(bearer(admin)).send({ permissions: [...perms, 'user.credentials.edit'] });
});

test('personal deny override beats the role', async () => {
  const d = await api().post(`/api/users/${ids.both}/overrides`).set(bearer(admin))
    .send({ permissionCode: 'sale.retail.create', warehouseId: lhr, effect: 'deny', reason: 'training' });
  expect(d.status).toBe(201);
  const e = await api().get(`/api/users/${ids.both}/effective?warehouse=${lhr}`).set(bearer(admin));
  expect(e.body.permissions).not.toContain('sale.retail.create');
  const e2 = await api().get(`/api/users/${ids.both}/effective?warehouse=${khi}`).set(bearer(admin));
  expect(e2.body.permissions).toContain('sale.retail.create');
});

test('admin edits role limits per branch', async () => {
  const rid = await roleId('cashier');
  const r = await api().put(`/api/roles/${rid}/limits`).set(bearer(admin)).send({ limits: [
    { limitKey: 'discount.retail.maxPercent', warehouseId: null, value: 2 },
    { limitKey: 'discount.retail.maxPercent', warehouseId: khi, value: 5 },
  ] });
  expect(r.status).toBe(200);
  const lhrEff = await api().get(`/api/users/${ids.both}/effective?warehouse=${lhr}`).set(bearer(admin));
  const khiEff = await api().get(`/api/users/${ids.both}/effective?warehouse=${khi}`).set(bearer(admin));
  expect(lhrEff.body.limits['discount.retail.maxPercent']).toBe(2);
  expect(khiEff.body.limits['discount.retail.maxPercent']).toBe(5);
});

test('owner role cannot be edited', async () => {
  const r = await api().put(`/api/roles/${await roleId('owner')}/permissions`).set(bearer(owner)).send({ permissions: [] });
  expect(r.status).toBe(403);
});

test('cashier cannot open user management', async () => {
  const l = await login('both@test.local', 'Both12345');
  const t = l.body.token;
  await api().post('/api/auth/change-password').set(bearer(t)).send({ currentPassword: 'Both12345', newPassword: 'Both54321' });
  const r = await api().get('/api/users').set(bearer(t)).set('X-Warehouse-Id', lhr);
  expect(r.status).toBe(403);
});

test('account locks after 5 wrong passwords and admin can unlock', async () => {
  for (let i = 0; i < 5; i++) await login('khi@test.local', 'wrongpass1');
  const locked = await login('khi@test.local', 'wrongpass1');
  expect(locked.status).toBe(423);
  const u = await api().post(`/api/users/${ids.khiCashier}/unlock`).set(bearer(admin)).send();
  expect(u.status).toBe(200);
});

test('changing warehouse code changes prefix of new documents only', async () => {
  const r = await api().put(`/api/warehouses/${lhr}`).set(bearer(admin)).send({ code: 'LHR' });
  expect(r.status).toBe(200);
  const w = await api().get(`/api/warehouses/${lhr}`).set(bearer(admin));
  expect(w.body.DocSequences.find(s => s.docType === 'WS').prefix).toBe('LHR-WS-');
});

test('removed public endpoints no longer leak users or customers', async () => {
  // The whole legacy module is off unless LEGACY_PORTAL=1 (410 Gone).
  expect((await api().get('/api/public/users')).status).toBe(410);
  expect((await api().get('/api/public/customers')).status).toBe(410);
  expect((await api().get('/api/sales/history')).status).toBe(410);
});
