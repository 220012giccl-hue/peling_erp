// Attendance from sign-in (employees with a login), the Attendance screen (code + PIN or login) and owner entries.
// One working day per employee and date (Pakistan time): first sign-in = start, last sign-out = end.
// A day left open (no sign-out) is closed at the next sign-in at the duty end time and flagged "Did not sign out".
const { Op } = require('sequelize');
const { Attendance, Employee, Setting } = require('../models');

const PK_MIN = 5 * 60; // Pakistan = UTC + 5, no daylight saving
const pkDay = (d = new Date()) => new Date(new Date(d).getTime() + PK_MIN * 60000).toISOString().slice(0, 10);
const pkMinutes = (d) => Math.floor(((new Date(d).getTime() / 60000) + PK_MIN) % 1440);
const hm = (s) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const atPk = (day, minutes) => new Date(Date.parse(`${day}T00:00:00Z`) + (minutes - PK_MIN) * 60000);
const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

const DEFAULT_RULES = {
  dutyStart: '09:00', dutyEnd: '18:00', workDaysPerWeek: 6,
  graceMinutes: 10, lateCutLimitMinutes: 60, absentAfter: '12:00', allowedLeavesPerMonth: 2,
};

async function getRules() {
  const row = await Setting.findOne({ where: { warehouseId: null, key: 'payroll.rules' } });
  return { ...DEFAULT_RULES, ...(row?.value || {}) };
}

function checkRules(body) {
  const r = { ...DEFAULT_RULES, ...body };
  const out = {
    dutyStart: String(r.dutyStart), dutyEnd: String(r.dutyEnd), workDaysPerWeek: Number(r.workDaysPerWeek),
    graceMinutes: Number(r.graceMinutes), lateCutLimitMinutes: Number(r.lateCutLimitMinutes), absentAfter: String(r.absentAfter),
    allowedLeavesPerMonth: Number(r.allowedLeavesPerMonth),
  };
  const s = hm(out.dutyStart); const e = hm(out.dutyEnd); const a = hm(out.absentAfter);
  if (s === null || e === null || a === null) return { error: 'Times must be like 09:00' };
  if (e <= s) return { error: 'Duty end must be after duty start' };
  if (![5, 6, 7].includes(out.workDaysPerWeek)) return { error: 'Working days per week must be 5, 6 or 7' };
  for (const [k, label, max] of [['graceMinutes', 'Grace minutes', 240], ['lateCutLimitMinutes', 'Late cut limit', 600], ['allowedLeavesPerMonth', 'Allowed leaves', 31]]) {
    if (!Number.isInteger(out[k]) || out[k] < 0 || out[k] > max) return { error: `${label} must be a whole number from 0 to ${max}` };
  }
  if (out.lateCutLimitMinutes < out.graceMinutes) return { error: 'The late cut limit must be at least the grace minutes' };
  if (a <= s + out.lateCutLimitMinutes) return { error: `"Absent after" must be later than ${hhmm(s + out.lateCutLimitMinutes)} (duty start + late cut limit)` };
  return { rules: out };
}

// Duty of one employee: own times / days, else the rules.
const dutyOf = (emp, rules) => ({
  start: hm(emp?.dutyStart) ?? hm(rules.dutyStart),
  end: hm(emp?.dutyEnd) ?? hm(rules.dutyEnd),
  days: [5, 6, 7].includes(Number(emp?.workDaysPerWeek)) ? Number(emp.workDaysPerWeek) : rules.workDaysPerWeek,
});

// Older days left open: closed at that day's duty end, flagged.
async function closeStale(emp, rules, now = new Date()) {
  const today = pkDay(now);
  const open = await Attendance.findAll({ where: { employeeId: emp.id, clockOut: null } });
  const duty = dutyOf(emp, rules);
  for (const row of open) {
    const day = row.workDate || pkDay(row.clockIn);
    if (day >= today) continue;
    let end = atPk(day, duty.end);
    if (end < new Date(row.clockIn)) end = new Date(row.clockIn);
    await row.update({ clockOut: end, missedSignOut: true, workDate: day, notes: [row.notes, 'Did not sign out'].filter(Boolean).join(' · ') });
  }
}

function lateOf(emp, rules, when) {
  const duty = dutyOf(emp, rules);
  const late = Math.max(0, pkMinutes(when) - duty.start);
  return { lateMinutes: late, status: late > rules.graceMinutes ? 'late' : 'present' };
}

// Start (or continue) today. Returns { row, started } — started false when the day was already open.
async function markIn(emp, source, now = new Date()) {
  const rules = await getRules();
  await closeStale(emp, rules, now);
  const today = pkDay(now);
  const row = await Attendance.findOne({ where: { employeeId: emp.id, [Op.or]: [{ workDate: today }, { workDate: null, clockIn: { [Op.gte]: atPk(today, 0) } }] }, order: [['clockIn', 'ASC']] });
  if (row) {
    if (row.clockOut) await row.update({ clockOut: null, missedSignOut: false, workDate: today });
    return { row, started: false };
  }
  const { lateMinutes, status } = lateOf(emp, rules, now);
  return { row: await Attendance.create({ employeeId: emp.id, clockIn: now, workDate: today, source, status, lateMinutes, workShiftId: emp.workShiftId || null }), started: true };
}

async function markOut(emp, now = new Date()) {
  const rules = await getRules();
  await closeStale(emp, rules, now);
  const open = await Attendance.findOne({ where: { employeeId: emp.id, clockOut: null }, order: [['clockIn', 'DESC']] });
  if (!open) return null;
  const duty = dutyOf(emp, rules);
  const earlyMinutes = Math.max(0, duty.end - pkMinutes(now));
  await open.update({ clockOut: now, earlyMinutes, workDate: open.workDate || pkDay(open.clockIn) });
  return open;
}

// Sign-in / sign-out hooks: only staff linked to an employee record. Never blocks the sign-in.
async function onLogin(user) {
  try {
    const emp = await Employee.findOne({ where: { userId: user.id, status: { [Op.ne]: 'resigned' } } });
    if (emp) await markIn(emp, 'login');
  } catch (err) { console.error('Attendance on sign-in failed:', err.message); }
}
async function onLogout(userId) {
  try {
    const emp = await Employee.findOne({ where: { userId } });
    if (emp) await markOut(emp);
  } catch (err) { console.error('Attendance on sign-out failed:', err.message); }
}

module.exports = { DEFAULT_RULES, getRules, checkRules, dutyOf, closeStale, markIn, markOut, onLogin, onLogout, pkDay, pkMinutes, hm, hhmm, atPk };
