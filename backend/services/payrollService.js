// Monthly pay from attendance, leaves and overtime (owner rules on the Payroll rules page).
//   per day    = monthly pay / working days of the month (off days by working days per week: 6 = Sunday off, 5 = Sat + Sun off)
//   per minute = per day / duty minutes
//   late up to grace: nothing · up to the late cut limit: actual late minutes × per minute
//   later than the limit: half a day · signed in at or after "absent after": absent (one day)
//   no attendance on a working day: approved leave (paid up to the allowed leaves of the month, unpaid after) or absent
//   did not sign out: counted up to the duty end · overtime (if on): minutes after duty end (whole day on an off day) × rate / 60
const { Op } = require('sequelize');
const { Attendance, Leave } = require('../models');
const { getRules, dutyOf, pkDay, pkMinutes, hm, hhmm } = require('./attendanceService');

const r2 = (v) => Math.round(Number(v || 0) * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');
const isOff = (wd, daysPerWeek) => (daysPerWeek === 7 ? false : daysPerWeek === 6 ? wd === 0 : wd === 0 || wd === 6);

async function monthData(employeeIds, year, month) {
  const from = `${year}-${pad(month)}-01`;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const to = `${year}-${pad(month)}-${pad(last)}`;
  const att = await Attendance.findAll({
    where: { employeeId: employeeIds, clockIn: { [Op.gte]: new Date(`${from}T00:00:00+05:00`), [Op.lte]: new Date(`${to}T23:59:59+05:00`) } },
    order: [['clockIn', 'ASC']], raw: true,
  });
  const leaves = await Leave.findAll({ where: { employeeId: employeeIds, status: 'approved', startDate: { [Op.lte]: to }, endDate: { [Op.gte]: from } }, raw: true });
  return { att, leaves, from, to, last };
}

function calcOne(emp, { att, leaves, last }, year, month, rules, now = new Date()) {
  const duty = dutyOf(emp, rules);
  const pay = Number(emp.salary || 0);
  const today = pkDay(now);
  const days = [];
  for (let d = 1; d <= last; d++) {
    const date = `${year}-${pad(month)}-${pad(d)}`;
    days.push({ date, off: isOff(new Date(`${date}T00:00:00Z`).getUTCDay(), duty.days) });
  }
  const workingDays = days.filter(x => !x.off).length;
  const dutyMinutes = duty.end - duty.start;
  const perDay = workingDays ? pay / workingDays : 0;
  const perMinute = dutyMinutes ? perDay / dutyMinutes : 0;
  const otRate = emp.overtimeEnabled ? Number(emp.overtimeRate || 0) : 0;
  // "Absent after" moves with the employee's own duty start (rules: 09:00 start, 12:00 absent = 3 hours late).
  const absentAfter = hm(rules.absentAfter) - hm(rules.dutyStart) + duty.start;
  const joined = emp.joiningDate ? String(emp.joiningDate).slice(0, 10) : null;

  const byDay = {};
  for (const a of att.filter(x => x.employeeId === emp.id)) (byDay[a.workDate || pkDay(a.clockIn)] ||= []).push(a);
  const leaveOn = (date) => leaves.find(l => l.employeeId === emp.id && String(l.startDate).slice(0, 10) <= date && String(l.endDate).slice(0, 10) >= date);

  const s = { present: 0, lateDays: 0, lateMinutes: 0, halfDays: 0, absents: 0, paidLeaves: 0, unpaidLeaves: 0, notJoined: 0, missedSignOuts: 0, overtimeMinutes: 0, daysToCome: 0 };
  const cut = { late: 0, halfDay: 0, absent: 0, unpaidLeave: 0, notJoined: 0 };
  const lines = [];
  for (const day of days) {
    const rows = byDay[day.date] || [];
    const line = { date: day.date, off: day.off, status: '', in: null, out: null, lateMinutes: 0, cut: 0, overtimeMinutes: 0, note: '' };
    if (joined && day.date < joined) {
      if (!day.off) { s.notJoined++; cut.notJoined += perDay; line.cut = perDay; }
      line.status = 'not_joined'; lines.push(line); continue;
    }
    if (rows.length) {
      const firstIn = rows.reduce((m, r) => (new Date(r.clockIn) < m ? new Date(r.clockIn) : m), new Date(rows[0].clockIn));
      const open = rows.some(r => !r.clockOut);
      const missed = rows.some(r => r.missedSignOut);
      const outs = rows.filter(r => r.clockOut).map(r => new Date(r.clockOut));
      const lastOut = outs.length ? new Date(Math.max(...outs)) : null;
      line.in = firstIn; line.out = open ? null : lastOut;
      const inMin = pkMinutes(firstIn);
      if (missed) { s.missedSignOuts++; line.note = 'Did not sign out: counted up to the duty end'; }
      if (day.off) {
        line.status = 'off_day_work';
        if (otRate && !missed && lastOut && !open) line.overtimeMinutes = Math.max(0, Math.round((lastOut - firstIn) / 60000));
      } else {
        const late = Math.max(0, inMin - duty.start);
        line.lateMinutes = late;
        if (inMin >= absentAfter) { line.status = 'absent_late'; s.absents++; cut.absent += perDay; line.cut = perDay; line.note = `Came at ${hhmm(inMin)}, after ${hhmm(absentAfter)}: counted absent`; }
        else if (late > rules.lateCutLimitMinutes) { line.status = 'half_day'; s.halfDays++; s.present++; cut.halfDay += perDay / 2; line.cut = perDay / 2; }
        else if (late > rules.graceMinutes) { line.status = 'late'; s.lateDays++; s.present++; s.lateMinutes += late; cut.late += late * perMinute; line.cut = late * perMinute; }
        else { line.status = 'present'; s.present++; }
        if (otRate && !missed && lastOut && !open && line.status !== 'absent_late') line.overtimeMinutes = Math.max(0, pkMinutes(lastOut) - duty.end);
      }
      s.overtimeMinutes += line.overtimeMinutes;
    } else if (day.off) {
      line.status = 'off';
    } else if (day.date >= today) {
      line.status = 'to_come'; s.daysToCome++;
    } else {
      const lv = leaveOn(day.date);
      if (lv && lv.type !== 'unpaid' && s.paidLeaves < rules.allowedLeavesPerMonth) { line.status = 'paid_leave'; s.paidLeaves++; line.note = `${lv.type} leave`; }
      else if (lv) { line.status = 'unpaid_leave'; s.unpaidLeaves++; cut.unpaidLeave += perDay; line.cut = perDay; line.note = lv.type === 'unpaid' ? 'Unpaid leave' : `${lv.type} leave above the ${rules.allowedLeavesPerMonth} allowed`; }
      else { line.status = 'absent'; s.absents++; cut.absent += perDay; line.cut = perDay; }
    }
    line.cut = r2(line.cut);
    lines.push(line);
  }
  const overtimeAmount = r2((s.overtimeMinutes / 60) * otRate);
  const cuts = Object.fromEntries(Object.entries(cut).map(([k, v]) => [k, r2(v)]));
  const totalCut = r2(Object.values(cuts).reduce((a, b) => a + b, 0));
  return {
    employeeId: emp.id, empCode: emp.empCode, name: `${emp.firstName} ${emp.lastName}`.trim(), monthlyPay: r2(pay),
    duty: { start: hhmm(duty.start), end: hhmm(duty.end), workDaysPerWeek: duty.days },
    workingDays, perDay: r2(perDay), perMinute: r2(perMinute), overtimeRate: otRate,
    ...s, cuts, totalCut, overtimeAmount, net: r2(Math.max(0, pay - totalCut + overtimeAmount)), days: lines,
  };
}

async function calculate(employees, year, month, now = new Date()) {
  const rules = await getRules();
  if (!employees.length) return { rules, rows: [] };
  const data = await monthData(employees.map(e => e.id), year, month);
  return { rules, rows: employees.map(e => calcOne(e, data, year, month, rules, now)) };
}

module.exports = { calculate, calcOne, isOff };
