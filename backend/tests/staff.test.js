// Staff & payroll: payroll rules, employee only (code + PIN on the Attendance screen) / with sign-in (attendance from
// sign-in and sign-out, missed sign-out), owner corrections, leaves, monthly pay with late / half day / absent / overtime.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, User, Attendance, Payslip } = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const owner = () => ({ Authorization: `Bearer ${tok.owner}` });
const login = async (l, p) => (await api().post('/api/auth/login').send({ login: l, password: p })).body.token;

afterAll(async () => { await sequelize.close(); });
beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set(owner()).send({ code: 'STF', name: 'Staff Test', type: 'both' }), 'w').id;
});

test('payroll rules: checked and saved by the owner', async () => {
  const bad = await api().put('/api/staff/rules').set(owner()).send({ dutyStart: '09:00', dutyEnd: '18:00', graceMinutes: 10, lateCutLimitMinutes: 60, absentAfter: '09:30' });
  expect([bad.status, bad.body.message]).toEqual([400, '"Absent after" must be later than 10:00 (duty start + late cut limit)']);
  const r = ok(await api().put('/api/staff/rules').set(owner()).send({ dutyStart: '09:00', dutyEnd: '18:00', workDaysPerWeek: 6, graceMinutes: 10, lateCutLimitMinutes: 60, absentAfter: '12:00', allowedLeavesPerMonth: 1 }), 'rules');
  expect(r.allowedLeavesPerMonth).toBe(1);
  expect(ok(await api().get('/api/staff/rules').set(owner()), 'get').absentAfter).toBe('12:00');
});

test('employee only: needs a PIN, marks attendance with code + PIN on the Attendance screen', async () => {
  const noPin = await api().post('/api/staff/employees').set(owner()).send({ firstName: 'Kiosk', lastName: 'Worker', salary: 25000, kind: 'employee' });
  expect(noPin.status).toBe(400);
  expect(noPin.body.message).toMatch(/Set an attendance PIN/);
  const noRate = await api().post('/api/staff/employees').set(owner()).send({ firstName: 'Kiosk', lastName: 'Worker', salary: 25000, kind: 'employee', pin: '4321', overtimeEnabled: true });
  expect(noRate.body.message).toBe('Enter the overtime rate per hour, or switch overtime off');
  const e = ok(await api().post('/api/staff/employees').set(owner()).send({ firstName: 'Kiosk', lastName: 'Worker', salary: 25000, kind: 'employee', pin: '4321', overtimeEnabled: true, overtimeRate: 100 }), 'emp');
  expect(e.empCode).toMatch(/^EMP-\d{4}$/);
  const firstOnly = ok(await api().post('/api/staff/employees').set(owner()).send({ firstName: 'Single', lastName: '', salary: 1000, kind: 'employee', pin: '1357' }), 'first name only');
  expect([firstOnly.lastName, firstOnly.name]).toEqual(['', 'Single']);
  expect([e.kind, e.pinSet, e.attendancePinHash]).toEqual(['employee', true, undefined]);
  ids.kiosk = e;
  const wrong = await api().post('/api/attendance/kiosk').send({ action: 'in', login: e.empCode, password: '0000' });
  expect(wrong.status).toBe(401);
  const inn = ok(await api().post('/api/attendance/kiosk').send({ action: 'in', login: e.empCode, password: '4321' }), 'in');
  expect(inn.message).toBe('Kiosk Worker, you are checked in.');
  expect((await api().post('/api/attendance/kiosk').send({ action: 'in', login: e.empCode, password: '4321' })).status).toBe(409);
  ok(await api().post('/api/attendance/kiosk').send({ action: 'out', login: e.empCode, password: '4321' }), 'out');
  const sheet = ok(await api().get('/api/staff/attendance').set(owner()), 'sheet');
  const line = sheet.rows.find(r => r.employeeId === e.id);
  expect(line.in).toBeTruthy();
  expect(line.out).toBeTruthy();
  expect(line.source).toBe('kiosk');
});

test('employee with sign-in: sign-in starts the day, sign-out ends it, a missed sign-out is closed at duty end', async () => {
  const role = await Role.findOne({ where: { code: 'cashier' } });
  ok(await api().post('/api/users').set(owner()).send({ name: 'Login Staff', email: 'login-staff@test.local', phone: '03220000001', password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: role.id }] }), 'user');
  const user = await User.findOne({ where: { email: 'login-staff@test.local' } });
  await user.update({ mustChangePassword: false });
  const noUser = await api().post('/api/staff/employees').set(owner()).send({ firstName: 'Login', lastName: 'Staff', salary: 30000, kind: 'login' });
  expect(noUser.body.message).toBe('Pick the sign-in account of this employee');
  const free = ok(await api().get('/api/staff/free-logins').set(owner()), 'free');
  expect(free.some(u => u.id === user.id)).toBe(true);
  expect(free.some(u => u.email === 'owner@test.local')).toBe(false);
  const e = ok(await api().post('/api/staff/employees').set(owner()).send({ firstName: 'Login', lastName: 'Staff', salary: 30000, kind: 'login', userId: user.id, dutyStart: '10:00', dutyEnd: '19:00' }), 'emp');
  expect([e.kind, e.login.email]).toEqual(['login', 'login-staff@test.local']);
  const dup = await api().post('/api/staff/employees').set(owner()).send({ firstName: 'Other', salary: 1, kind: 'login', userId: user.id });
  expect(dup.body.message).toBe('This sign-in account already belongs to Login Staff');
  // an open day from yesterday
  const y = new Date(Date.now() - 86400000);
  await Attendance.create({ employeeId: e.id, clockIn: y, workDate: new Date(y.getTime() + 5 * 3600000).toISOString().slice(0, 10), source: 'login' });
  const t = await login('login-staff@test.local', 'Pass12345');
  const rows = await Attendance.findAll({ where: { employeeId: e.id }, order: [['clockIn', 'ASC']] });
  expect(rows.length).toBe(2);
  expect(rows[0].missedSignOut).toBe(true);
  expect(rows[0].notes).toMatch(/Did not sign out/);
  expect([rows[1].source, rows[1].clockOut]).toEqual(['login', null]);
  await login('login-staff@test.local', 'Pass12345'); // second sign-in the same day keeps the first start
  expect(await Attendance.count({ where: { employeeId: e.id } })).toBe(2);
  ok(await api().post('/api/auth/logout').set({ Authorization: `Bearer ${t}` }), 'logout');
  expect((await Attendance.findByPk(rows[1].id)).clockOut).toBeTruthy();
  ids.login = e;
});

test('monthly pay: grace, late minutes, half day, absent after, overtime, missed sign-out, paid and unpaid leave', async () => {
  const e = ids.kiosk; // 25000 a month, 6 days a week, 09:00 – 18:00, overtime Rs 100 / hour
  const mark = (date, inT, outT) => api().post('/api/staff/attendance').set(owner()).send({ employeeId: e.id, date, in: inT, out: outT });
  ok(await mark('2026-11-02', '09:05', '18:00'), 'grace');
  ok(await mark('2026-11-03', '09:30', '18:00'), 'late 30');
  ok(await mark('2026-11-04', '10:30', '18:00'), 'half day');
  ok(await mark('2026-11-05', '12:30', '18:00'), 'absent after');
  ok(await mark('2026-11-06', '09:00', '20:00'), 'overtime 2h');
  ok(await mark('2026-11-07', '09:00', ''), 'missed sign-out');
  expect((await mark('2026-11-08', '18:00', '09:00')).body.message).toBe('Time out must be after time in');
  ok(await api().post('/api/staff/leaves').set(owner()).send({ employeeId: e.id, type: 'casual', startDate: '2026-11-09', endDate: '2026-11-10', reason: 'family' }), 'leave');
  const clash = await api().post('/api/staff/leaves').set(owner()).send({ employeeId: e.id, type: 'casual', startDate: '2026-11-10' });
  expect(clash.body.message).toBe('Kiosk Worker already has a leave from 2026-11-09 to 2026-11-10');
  const p = ok(await api().get(`/api/staff/payroll?year=2026&month=11&employeeId=${e.id}`).set(owner()), 'payroll');
  const r = p.rows[0];
  expect([r.workingDays, r.perDay]).toEqual([25, 1000]); // November 2026: 30 days, 5 Sundays
  expect([r.present, r.lateDays, r.lateMinutes, r.halfDays, r.absents, r.paidLeaves, r.unpaidLeaves, r.missedSignOuts, r.overtimeMinutes])
    .toEqual([5, 1, 30, 1, 1 + 17, 1, 1, 1, 120]);
  expect(r.cuts.late).toBeCloseTo(30 * (1000 / 540), 2);
  expect([r.cuts.halfDay, r.cuts.absent, r.cuts.unpaidLeave, r.overtimeAmount]).toEqual([500, 18000, 1000, 200]);
  expect(r.net).toBeCloseTo(25000 - 30 * (1000 / 540) - 500 - 18000 - 1000 + 200, 1);
  expect(r.days.find(d => d.date === '2026-11-05').note).toBe('Came at 12:30, after 12:00: counted absent');
  expect(r.days.find(d => d.date === '2026-11-01').status).toBe('off');
});

test('payroll saved with payslips; a final month cannot be saved again', async () => {
  const saved = ok(await api().post('/api/staff/payroll').set(owner()).send({ year: 2026, month: 11 }), 'save');
  expect(saved.status).toBe('processed');
  expect(await Payslip.count({ where: { payrollRunId: saved.id } })).toBe(saved.payslips);
  ok(await api().post('/api/staff/payroll').set(owner()).send({ year: 2026, month: 11, final: true }), 'final');
  const again = await api().post('/api/staff/payroll').set(owner()).send({ year: 2026, month: 11 });
  expect([again.status, again.body.message]).toEqual([400, 'Payroll of 11/2026 is already final']);
  const slip = await Payslip.findOne({ where: { payrollRunId: saved.id, employeeId: ids.kiosk.id } });
  expect(JSON.parse(slip.details).overtimeAmount).toBe(200);
});
