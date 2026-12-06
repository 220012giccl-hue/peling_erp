// Landing-page attendance (own login + password, no session) and forgot password by an emailed code.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, User, Attendance, UserSession } = require('../models');
const mail = require('../services/mailService');

const api = () => request(app);
const ids = {};
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => (await api().post('/api/auth/login').send({ login: l, password: p })).body.token;
const kiosk = (action, l, password) => api().post('/api/attendance/kiosk').send({ action, login: l, password });
const lastCode = () => { const m = mail.sentForTests().at(-1); return m && /\b(\d{6})\b/.exec(m.text)[1]; };

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  ids.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${ids.owner}` }).send({ code: 'ATT', name: 'Att A', type: 'both' }), 'w').id;
  const role = await Role.findOne({ where: { code: 'salesman' } });
  for (const [key, phone] of [['ali', '03181110001'], ['sara', '03181110002']]) {
    ok(await api().post('/api/users').set({ Authorization: `Bearer ${ids.owner}` }).send({ name: `Att ${key}`, email: `att-${key}@test.local`, phone, password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: role.id }] }), key);
    await User.update({ mustChangePassword: false }, { where: { email: `att-${key}@test.local` } });
  }
});

test('landing attendance: check in, refused while checked in, check out; many people on one screen', async () => {
  const a = await kiosk('in', ' att-ali@test.local ', 'Pass12345');
  expect(a.status).toBe(201);
  expect(a.body.status).toBe('checked_in');
  expect(a.body.name).toBe('Att ali');
  expect(a.body.token).toBeUndefined(); // nothing signed in

  const again = await kiosk('in', 'att-ali@test.local', 'Pass12345');
  expect(again.status).toBe(409);
  expect(again.body.code).toBe('ALREADY_IN');
  expect(Math.abs(new Date(again.body.clockIn) - new Date(a.body.clockIn))).toBeLessThan(1000); // the database keeps whole seconds

  // Someone else right after, by phone number
  expect((await kiosk('in', '03181110002', 'Pass12345')).status).toBe(201);
  // Sara has not checked out, Ali checks out
  const out = await kiosk('out', 'att-ali@test.local', 'Pass12345');
  expect(out.status).toBe(200);
  expect(out.body.status).toBe('checked_out');
  expect(out.body.workedMinutes).toBeGreaterThanOrEqual(0);
  expect((await kiosk('out', 'att-ali@test.local', 'Pass12345')).body.code).toBe('NOT_IN');
  // and can check in again after checking out
  expect((await kiosk('in', 'att-ali@test.local', 'Pass12345')).status).toBe(201);

  const user = await User.findOne({ where: { email: 'att-ali@test.local' } });
  expect(await UserSession.count({ where: { userId: user.id } })).toBe(0); // the kiosk never makes a session
  expect(await Attendance.count({ where: { notes: 'Landing page' } })).toBe(2); // one working day each: Ali's second check-in reopens his day
  expect((await Attendance.findOne({ where: { notes: 'Landing page', clockOut: null, source: 'kiosk' }, order: [['clockIn', 'ASC']] }))).toBeTruthy();
});

test('landing attendance: wrong password and missing fields are refused without saying which part was wrong', async () => {
  const bad = await kiosk('in', 'att-sara@test.local', 'nope');
  expect(bad.status).toBe(401);
  expect(bad.body.message).toBe('Invalid username or password');
  expect((await kiosk('in', 'nobody@test.local', 'Pass12345')).body.message).toBe('Invalid username or password');
  expect((await kiosk('in', '', '')).status).toBe(400);
  expect((await kiosk('maybe', 'att-sara@test.local', 'Pass12345')).status).toBe(400);
});

test('forgot password: code by email, works once, wrong code refused, old sessions end', async () => {
  mail.clearForTests();
  const oldToken = await login('att-sara@test.local', 'Pass12345');
  expect(oldToken).toBeTruthy();

  const r = ok(await api().post('/api/auth/forgot-password').send({ email: 'ATT-sara@test.local' }), 'forgot');
  expect(r.message).toMatch(/6-digit code/);
  expect(mail.sentForTests()).toHaveLength(1);
  expect(mail.sentForTests()[0].to).toBe('att-sara@test.local');
  const code = lastCode();
  expect(code).toMatch(/^\d{6}$/);

  // the same answer for an unknown email, and nothing is sent
  const unknown = ok(await api().post('/api/auth/forgot-password').send({ email: 'ghost@test.local' }), 'ghost');
  expect(unknown.message).toBe(r.message);
  expect(mail.sentForTests()).toHaveLength(1);
  expect((await api().post('/api/auth/forgot-password').send({ email: 'not-an-email' })).status).toBe(400);

  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 7; i++) { // many wrong tries do not block the right code
    expect((await api().post('/api/auth/reset-password').send({ email: 'att-sara@test.local', code: wrong, newPassword: 'NewPass123' })).status).toBe(400);
  }
  expect((await api().post('/api/auth/reset-password').send({ email: 'att-sara@test.local', code, newPassword: 'short' })).status).toBe(400);
  ok(await api().post('/api/auth/reset-password').send({ email: 'att-sara@test.local', code, newPassword: 'NewPass123' }), 'reset');

  expect(await login('att-sara@test.local', 'Pass12345')).toBeUndefined();
  expect(await login('att-sara@test.local', 'NewPass123')).toBeTruthy();
  expect((await api().get('/api/auth/me').set({ Authorization: `Bearer ${oldToken}` })).status).toBe(401);
  // used once only
  expect((await api().post('/api/auth/reset-password').send({ email: 'att-sara@test.local', code, newPassword: 'Other1234' })).status).toBe(400);
  // the code never shows in an API answer
  const list = ok(await api().get('/api/users').set({ Authorization: `Bearer ${ids.owner}`, 'X-Warehouse-Id': 'all' }), 'users');
  expect(JSON.stringify(list)).not.toMatch(/resetCode|passwordHash/);
});

test('forgot password: an expired code is refused; the owner can reset too', async () => {
  mail.clearForTests();
  ok(await api().post('/api/auth/forgot-password').send({ email: 'att-ali@test.local' }), 'forgot');
  const code = lastCode();
  await User.update({ resetCodeExpiresAt: new Date(Date.now() - 1000) }, { where: { email: 'att-ali@test.local' } });
  const r = await api().post('/api/auth/reset-password').send({ email: 'att-ali@test.local', code, newPassword: 'NewPass123' });
  expect(r.status).toBe(400);
  expect(r.body.message).toMatch(/expired/);

  ok(await api().post('/api/auth/forgot-password').send({ email: 'owner@test.local' }), 'owner forgot');
  ok(await api().post('/api/auth/reset-password').send({ email: 'owner@test.local', code: lastCode(), newPassword: 'Owner12345x' }), 'owner reset');
  expect(await login('owner@test.local', 'Owner12345x')).toBeTruthy();
  // put it back for other test files
  ok(await api().post('/api/auth/forgot-password').send({ email: 'owner@test.local' }), 'owner forgot 2');
  ok(await api().post('/api/auth/reset-password').send({ email: 'owner@test.local', code: lastCode(), newPassword: 'Owner12345' }), 'owner reset 2');
});
