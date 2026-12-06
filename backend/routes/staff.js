// Staff & payroll (ERP rights): employees (employee only / with sign-in), payroll rules, daily attendance sheet,
// leaves (Owner records and approves) and the monthly payroll from attendance, leaves and overtime.
const express = require('express');
const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const { sequelize, Employee, User, Attendance, Leave, Setting, PayrollRun, Payslip } = require('../models');
const { auth } = require('../middleware/auth');
const permit = require('../middleware/permit');
const auditService = require('../services/auditService');
const att = require('../services/attendanceService');
const payrollService = require('../services/payrollService');
const { handle, fail } = require('../utils/http');

const router = express.Router();
router.use(auth);

const STAFF_FIELDS = ['firstName', 'lastName', 'phone', 'cnic', 'address', 'position', 'joiningDate', 'salary', 'dutyStart', 'dutyEnd', 'workDaysPerWeek', 'overtimeEnabled', 'overtimeRate', 'warehouseId', 'status'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const view = (e) => {
  const j = e.toJSON();
  delete j.attendancePinHash;
  return { ...j, name: `${e.firstName} ${e.lastName}`.trim(), kind: e.userId ? 'login' : 'employee', pinSet: !!e.attendancePinHash, login: e.User ? { id: e.User.id, name: e.User.name, email: e.User.email, username: e.User.username, phone: e.User.phone, isActive: e.User.isActive } : null };
};

async function nextEmpCode(t) {
  const rows = await Employee.findAll({ where: { empCode: { [Op.like]: 'EMP-%' } }, attributes: ['empCode'], paranoid: false, raw: true, transaction: t });
  const max = rows.reduce((m, r) => Math.max(m, Number((/^EMP-(\d+)$/.exec(r.empCode) || [])[1] || 0)), 0);
  return `EMP-${String(max + 1).padStart(4, '0')}`;
}

// Body checks shared by create and update. Returns the fields to save.
async function staffBody(req, current) {
  const b = req.body || {};
  const out = {};
  for (const f of STAFF_FIELDS) if (b[f] !== undefined) out[f] = b[f] === '' ? null : b[f];
  if (out.firstName !== undefined) out.firstName = String(out.firstName || '').trim();
  if (out.lastName !== undefined || !current) out.lastName = String(out.lastName || '').trim();
  if (!current && !out.firstName) throw fail('Enter the employee name');
  if (current && out.firstName === '') throw fail('Enter the employee name');
  for (const k of ['dutyStart', 'dutyEnd']) if (out[k] && att.hm(out[k]) === null) throw fail('Duty times must be like 09:00');
  const s = att.hm(out.dutyStart ?? current?.dutyStart); const e = att.hm(out.dutyEnd ?? current?.dutyEnd);
  if (s !== null && e !== null && e <= s) throw fail('Duty end must be after duty start');
  if (out.workDaysPerWeek !== undefined && out.workDaysPerWeek !== null && ![5, 6, 7].includes(Number(out.workDaysPerWeek))) throw fail('Working days per week must be 5, 6 or 7');
  if (out.salary !== undefined && !(Number(out.salary) >= 0)) throw fail('Enter the monthly pay');
  if (out.overtimeEnabled !== undefined) out.overtimeEnabled = !!out.overtimeEnabled;
  const otOn = out.overtimeEnabled ?? current?.overtimeEnabled;
  const otRate = out.overtimeRate !== undefined ? out.overtimeRate : current?.overtimeRate;
  if (otOn && !(Number(otRate) > 0)) throw fail('Enter the overtime rate per hour, or switch overtime off');
  if (out.status && !['active', 'inactive', 'on_leave', 'resigned'].includes(out.status)) throw fail('Unknown status');
  if (out.cnic && !/^\d{5}-\d{7}-\d$/.test(out.cnic)) throw fail('CNIC must be like 35202-1234567-1');
  // Type: employee only (PIN for the Attendance screen) or with sign-in (linked to a user account)
  const kind = b.kind || (current ? (current.userId ? 'login' : 'employee') : 'employee');
  if (kind === 'login') {
    const userId = b.userId !== undefined ? b.userId : current?.userId;
    if (!userId) throw fail('Pick the sign-in account of this employee');
    const user = await User.findByPk(userId);
    if (!user || user.isOwner) throw fail('Sign-in account not found');
    const other = await Employee.findOne({ where: { userId, ...(current ? { id: { [Op.ne]: current.id } } : {}) } });
    if (other) throw fail(`This sign-in account already belongs to ${other.firstName} ${other.lastName}`.trim());
    out.userId = userId;
    out.email = user.email || `${user.id}@staff.local`;
    out.attendancePinHash = null;
  } else {
    out.userId = null;
    const pin = b.pin === undefined || b.pin === null ? '' : String(b.pin).trim();
    if (pin && !/^\d{4,8}$/.test(pin)) throw fail('The attendance PIN must be 4 to 8 digits');
    if (pin) out.attendancePinHash = await bcrypt.hash(pin, 10);
    else if (!current?.attendancePinHash || current?.userId) throw fail('Set an attendance PIN (4 to 8 digits): the employee types the code and PIN on the Attendance screen');
  }
  return out;
}

const include = [{ model: User, attributes: ['id', 'name', 'email', 'username', 'phone', 'isActive'] }];

// ---------------- employees ----------------
router.get('/employees', permit.any(['hr.view', 'hr.manage', 'payroll.run']), handle(async (req) => {
  const where = {};
  if (req.query.status) where.status = req.query.status;
  const rows = await Employee.findAll({ where, include, order: [['firstName', 'ASC'], ['lastName', 'ASC']] });
  return rows.filter(e => !e.User || req.user.isOwner || !e.User.isOwner).map(view);
}));

router.get('/employees/next-code', permit('hr.manage'), handle(async () => ({ code: await nextEmpCode() })));

// Sign-in accounts not yet linked to an employee (the owner account never shows).
router.get('/free-logins', permit('hr.manage'), handle(async (req) => {
  const linked = (await Employee.findAll({ where: { userId: { [Op.ne]: null } }, attributes: ['userId'], raw: true })).map(r => r.userId);
  const keep = req.query.keep ? [req.query.keep] : [];
  return User.findAll({ where: { isOwner: false, id: { [Op.notIn]: linked.filter(id => !keep.includes(id)).concat(['-']) } }, attributes: ['id', 'name', 'email', 'username', 'phone'], order: [['name', 'ASC']] });
}));

router.get('/employees/:id', permit.any(['hr.view', 'hr.manage', 'payroll.run']), handle(async (req) => {
  const e = await Employee.findByPk(req.params.id, { include });
  if (!e) throw fail('Employee not found', 404);
  return view(e);
}));

router.post('/employees', permit('hr.manage'), handle(async (req) => {
  const t = await sequelize.transaction();
  try {
    const data = await staffBody(req, null);
    let code = String(req.body.empCode || '').trim();
    if (code) { if (await Employee.findOne({ where: { empCode: code }, paranoid: false, transaction: t })) throw fail(`Employee code "${code}" is already used`); } else code = await nextEmpCode(t);
    if (!data.email) data.email = `${code.toLowerCase()}@staff.local`;
    if (await Employee.findOne({ where: { email: data.email }, paranoid: false, transaction: t })) data.email = `${code.toLowerCase()}.${Date.now()}@staff.local`;
    const e = await Employee.create({ ...data, empCode: code, status: data.status || 'active', salaryType: 'monthly' }, { transaction: t });
    await auditService.log(req, { module: 'staff', action: 'CREATE', recordType: 'employee', recordId: e.id, newValue: { ...req.body, pin: undefined } }, t);
    await t.commit();
    return view(await Employee.findByPk(e.id, { include }));
  } catch (err) { await t.rollback(); throw err; }
}));

router.put('/employees/:id', permit('hr.manage'), handle(async (req) => {
  const e = await Employee.findByPk(req.params.id);
  if (!e) throw fail('Employee not found', 404);
  const data = await staffBody(req, e);
  const code = req.body.empCode !== undefined ? String(req.body.empCode || '').trim() : e.empCode;
  if (!code) throw fail('Employee code cannot be empty');
  if (code !== e.empCode && await Employee.findOne({ where: { empCode: code }, paranoid: false })) throw fail(`Employee code "${code}" is already used`);
  if (data.userId === null && e.userId) data.email = `${code.toLowerCase()}.${Date.now()}@staff.local`; // unlink: keep the email unique
  else if (data.email && data.email !== e.email && await Employee.findOne({ where: { email: data.email, id: { [Op.ne]: e.id } }, paranoid: false })) data.email = `${code.toLowerCase()}.${Date.now()}@staff.local`;
  await e.update({ ...data, empCode: code });
  await auditService.log(req, { module: 'staff', action: 'UPDATE', recordType: 'employee', recordId: e.id, newValue: { ...req.body, pin: req.body.pin ? '(changed)' : undefined } });
  return view(await Employee.findByPk(e.id, { include }));
}));

// ---------------- payroll rules ----------------
router.get('/rules', permit.any(['hr.view', 'hr.manage', 'payroll.run']), handle(() => att.getRules()));
router.put('/rules', permit('payroll.finalize'), handle(async (req) => {
  const { rules, error } = att.checkRules(req.body || {});
  if (error) throw fail(error);
  const row = await Setting.findOne({ where: { warehouseId: null, key: 'payroll.rules' } });
  if (row) await row.update({ value: rules }); else await Setting.create({ warehouseId: null, key: 'payroll.rules', value: rules });
  await auditService.log(req, { module: 'staff', action: 'RULES', recordType: 'setting', recordId: null, newValue: rules });
  return rules;
}));

// ---------------- attendance sheet ----------------
// One line per employee for the day: in, out, late minutes, status, "did not sign out".
router.get('/attendance', permit.any(['attendance.manage', 'hr.view', 'hr.manage']), handle(async (req) => {
  const date = DAY.test(String(req.query.date || '')) ? req.query.date : att.pkDay();
  const rules = await att.getRules();
  const emps = await Employee.findAll({ where: { status: { [Op.in]: ['active', 'on_leave'] } }, include, order: [['firstName', 'ASC']] });
  if (date < att.pkDay()) for (const e of emps) await att.closeStale(e, rules); // past days: open ones are "did not sign out"
  const rows = await Attendance.findAll({ where: { employeeId: emps.map(e => e.id), [Op.or]: [{ workDate: date }, { workDate: null, clockIn: { [Op.between]: [att.atPk(date, 0), att.atPk(date, 1439)] } }] }, order: [['clockIn', 'ASC']] });
  const leaves = await Leave.findAll({ where: { employeeId: emps.map(e => e.id), status: 'approved', startDate: { [Op.lte]: date }, endDate: { [Op.gte]: date } } });
  const off = (e) => payrollService.isOff(new Date(`${date}T00:00:00Z`).getUTCDay(), att.dutyOf(e, rules).days);
  return {
    date, rules,
    rows: emps.filter(e => !e.User?.isOwner).map(e => {
      const mine = rows.filter(r => r.employeeId === e.id);
      const duty = att.dutyOf(e, rules);
      const first = mine[0];
      const open = mine.some(r => !r.clockOut);
      const outs = mine.filter(r => r.clockOut).map(r => new Date(r.clockOut));
      const late = first ? Math.max(0, att.pkMinutes(first.clockIn) - duty.start) : 0;
      const leave = leaves.find(l => l.employeeId === e.id);
      let status = 'absent';
      if (first) status = late > rules.graceMinutes ? 'late' : 'present';
      else if (leave) status = 'on_leave';
      else if (off(e)) status = 'off';
      else if (date === att.pkDay()) status = 'not_in_yet';
      return {
        employeeId: e.id, empCode: e.empCode, name: `${e.firstName} ${e.lastName}`.trim(), kind: e.userId ? 'login' : 'employee',
        duty: `${att.hhmm(duty.start)} – ${att.hhmm(duty.end)}`, in: first?.clockIn || null, out: open ? null : (outs.length ? new Date(Math.max(...outs)) : null),
        working: open, lateMinutes: late, status, missedSignOut: mine.some(r => r.missedSignOut), source: first?.source || null, leaveType: leave?.type || null,
      };
    }),
  };
}));

// Owner / HR marks or corrects a day: { employeeId, date, in: 'HH:MM', out: 'HH:MM' | '' }. absent: true removes the day.
router.post('/attendance', permit('attendance.manage'), handle(async (req) => {
  const { employeeId, date } = req.body || {};
  if (!DAY.test(String(date || ''))) throw fail('Pick the date');
  if (date > att.pkDay()) throw fail('Attendance cannot be marked for a future date');
  const e = await Employee.findByPk(employeeId);
  if (!e) throw fail('Employee not found', 404);
  const t = await sequelize.transaction();
  try {
    const where = { employeeId: e.id, [Op.or]: [{ workDate: date }, { workDate: null, clockIn: { [Op.between]: [att.atPk(date, 0), att.atPk(date, 1439)] } }] };
    const old = await Attendance.findAll({ where, transaction: t, raw: true });
    await Attendance.destroy({ where, transaction: t });
    let row = null;
    if (!req.body.absent) {
      const inM = att.hm(req.body.in); const outM = req.body.out ? att.hm(req.body.out) : null;
      if (inM === null) throw fail('Enter the time in, like 09:05');
      if (req.body.out && outM === null) throw fail('Time out must be like 18:00');
      if (outM !== null && outM <= inM) throw fail('Time out must be after time in');
      const rules = await att.getRules();
      const late = Math.max(0, inM - att.dutyOf(e, rules).start);
      row = await Attendance.create({ employeeId: e.id, workDate: date, clockIn: att.atPk(date, inM), clockOut: outM !== null ? att.atPk(date, outM) : (date < att.pkDay() ? att.atPk(date, att.dutyOf(e, rules).end) : null),
        missedSignOut: outM === null && date < att.pkDay(), source: 'manual', status: late > rules.graceMinutes ? 'late' : 'present', lateMinutes: late,
        notes: `Marked by ${req.user.name || 'manager'}${req.body.note ? `: ${String(req.body.note).slice(0, 200)}` : ''}` }, { transaction: t });
    }
    await auditService.log(req, { module: 'attendance', action: req.body.absent ? 'MARK_ABSENT' : 'MARK', recordType: 'employee', recordId: e.id, oldValue: old, newValue: req.body }, t);
    await t.commit();
    return row || { ok: true };
  } catch (err) { await t.rollback(); throw err; }
}));

// ---------------- leaves ----------------
router.get('/leaves', permit.any(['leave.approve', 'hr.view', 'hr.manage']), handle(async (req) => {
  const where = {};
  if (req.query.status) where.status = req.query.status;
  const rows = await Leave.findAll({ where, include: [{ model: Employee, attributes: ['id', 'empCode', 'firstName', 'lastName'] }], order: [['startDate', 'DESC']], limit: 500 });
  return rows.map(l => ({ ...l.toJSON(), employeeName: l.Employee ? `${l.Employee.firstName} ${l.Employee.lastName}`.trim() : '' }));
}));

const LEAVE_TYPES = ['casual', 'medical', 'annual', 'unpaid', 'other'];
// Owner / HR records a leave for an employee (employees without sign-in cannot apply themselves). Approved at once.
router.post('/leaves', permit('leave.approve'), handle(async (req) => {
  const { employeeId, type = 'casual', startDate, endDate, reason } = req.body || {};
  const e = await Employee.findByPk(employeeId);
  if (!e) throw fail('Pick the employee');
  if (!LEAVE_TYPES.includes(type)) throw fail('Unknown leave type');
  if (!DAY.test(String(startDate || '')) || !DAY.test(String(endDate || startDate || ''))) throw fail('Pick the leave dates');
  const end = endDate || startDate;
  if (end < startDate) throw fail('The leave cannot end before it starts');
  const days = Math.round((Date.parse(end) - Date.parse(startDate)) / 86400000) + 1;
  const clash = await Leave.findOne({ where: { employeeId: e.id, status: { [Op.ne]: 'rejected' }, startDate: { [Op.lte]: end }, endDate: { [Op.gte]: startDate } } });
  if (clash) throw fail(`${`${e.firstName} ${e.lastName}`.trim()} already has a leave from ${clash.startDate} to ${clash.endDate}`);
  const l = await Leave.create({ employeeId: e.id, type, startDate, endDate: end, days, reason: reason || null, status: 'approved', approvedBy: req.user.id });
  await auditService.log(req, { module: 'leaves', action: 'CREATE', recordType: 'leave', recordId: l.id, newValue: req.body });
  return l;
}));

router.put('/leaves/:id', permit('leave.approve'), handle(async (req) => {
  const l = await Leave.findByPk(req.params.id);
  if (!l) throw fail('Leave not found', 404);
  const status = req.body.status;
  if (!['approved', 'rejected'].includes(status)) throw fail('Approve or reject the leave');
  if (status === 'rejected' && !String(req.body.rejectionReason || '').trim()) throw fail('Write why the leave is rejected');
  await l.update({ status, approvedBy: req.user.id, rejectionReason: status === 'rejected' ? String(req.body.rejectionReason).trim() : null });
  await auditService.log(req, { module: 'leaves', action: status.toUpperCase(), recordType: 'leave', recordId: l.id, newValue: req.body });
  return l;
}));

// ---------------- payroll ----------------
const ym = (req) => {
  const year = Number(req.query.year || req.body?.year); const month = Number(req.query.month || req.body?.month);
  if (!(year >= 2000 && year <= 2100) || !(month >= 1 && month <= 12)) throw fail('Pick the month');
  return { year, month };
};

router.get('/payroll', permit('payroll.run'), handle(async (req) => {
  const { year, month } = ym(req);
  const run = await PayrollRun.findOne({ where: { year, month } });
  const where = { status: { [Op.ne]: 'resigned' } };
  if (req.query.employeeId) where.id = req.query.employeeId;
  const emps = (await Employee.findAll({ where, include, order: [['firstName', 'ASC']] })).filter(e => !e.User?.isOwner);
  const { rules, rows } = await payrollService.calculate(emps, year, month);
  const total = rows.reduce((s, r) => s + r.net, 0);
  return { year, month, rules, rows, total: Math.round(total * 100) / 100, run: run ? { id: run.id, status: run.status, totalAmount: run.totalAmount, processedAt: run.processedAt } : null };
}));

// Saves the month: payslips with the full working (details). A finalized month cannot be saved again.
router.post('/payroll', permit('payroll.finalize'), handle(async (req) => {
  const { year, month } = ym(req);
  const t = await sequelize.transaction();
  try {
    let run = await PayrollRun.findOne({ where: { year, month }, transaction: t, lock: t.LOCK.UPDATE });
    if (run?.status === 'finalized') throw fail(`Payroll of ${month}/${year} is already final`);
    const emps = (await Employee.findAll({ where: { status: { [Op.ne]: 'resigned' } }, include, transaction: t })).filter(e => !e.User?.isOwner);
    const { rows } = await payrollService.calculate(emps, year, month);
    const total = Math.round(rows.reduce((s, r) => s + r.net, 0) * 100) / 100;
    if (run) { await Payslip.destroy({ where: { payrollRunId: run.id }, transaction: t }); await run.update({ totalAmount: total, processedBy: req.user.id, processedAt: new Date(), status: req.body.final ? 'finalized' : 'processed' }, { transaction: t }); }
    else run = await PayrollRun.create({ year, month, totalAmount: total, processedBy: req.user.id, processedAt: new Date(), status: req.body.final ? 'finalized' : 'processed' }, { transaction: t });
    for (const r of rows) {
      await Payslip.create({ employeeId: r.employeeId, payrollRunId: run.id, baseSalary: r.monthlyPay, allowances: r.overtimeAmount, deductions: r.totalCut, netSalary: r.net, status: 'unpaid',
        details: JSON.stringify({ ...r, days: r.days }) }, { transaction: t });
    }
    await auditService.log(req, { module: 'payroll', action: req.body.final ? 'FINALIZE' : 'SAVE', recordType: 'payroll_run', recordId: run.id, newValue: { year, month, total } }, t);
    await t.commit();
    return { id: run.id, status: run.status, totalAmount: total, payslips: rows.length };
  } catch (err) { await t.rollback(); throw err; }
}));

module.exports = router;
