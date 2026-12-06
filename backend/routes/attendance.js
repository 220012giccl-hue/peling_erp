const express = require('express');
const { Attendance, Employee, WorkShift, User } = require('../models');
const { auth, roleCheck } = require('../middleware/auth');
const { Op } = require('sequelize');
const router = express.Router();
const socket = require('../socket');
const audit = require('../services/auditService');
const attendanceService = require('../services/attendanceService');
const bcrypt = require('bcryptjs');

const MAX_FAILED_LOGINS = 5; // same as the sign-in screen
const LOCK_MINUTES = 15;

function getDistance(lat1, lon1, lat2, lon2) {
  const R = 6371e3; // metres
  const phi1 = lat1 * Math.PI/180;
  const phi2 = lat2 * Math.PI/180;
  const deltaPhi = (lat2-lat1) * Math.PI/180;
  const deltaLambda = (lon2-lon1) * Math.PI/180;

  const a = Math.sin(deltaPhi/2) * Math.sin(deltaPhi/2) +
            Math.cos(phi1) * Math.cos(phi2) *
            Math.sin(deltaLambda/2) * Math.sin(deltaLambda/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

  return R * c; // in metres
}

// The HR employee row of a login user; made (or linked by email) the first time they check in.
async function ensureEmployee(user) {
  let employee = await Employee.findOne({ where: { userId: user.id } });
  if (employee) return employee;
  const email = user.email || `${user.id}@staff.local`;
  employee = await Employee.findOne({ where: { email, userId: null } });
  if (employee) return employee.update({ userId: user.id });
  return Employee.create({
    firstName: user.name?.split(' ')[0] || 'Staff',
    lastName: user.name?.split(' ').slice(1).join(' ') || 'User',
    email,
    userId: user.id,
    position: user.role?.toUpperCase() || 'STAFF',
    status: 'active'
  });
}

async function shiftFor(employee) {
  if (employee.workShiftId) return WorkShift.findByPk(employee.workShiftId);
  return WorkShift.findOne(); // first shift, else 9:00
}

function lateness(shift, now) {
  const [sh, sm, ss] = (shift?.startTime || '09:00:00').split(':').map(Number);
  const start = new Date(now);
  start.setHours(sh, sm, ss || 0, 0);
  const lateMinutes = now > start ? Math.floor((now - start) / 60000) : 0;
  return { lateMinutes, status: lateMinutes > 0 ? 'late' : 'present' };
}

async function emitActive() {
  const activeCount = await Attendance.count({ where: { clockOut: null } });
  const io = socket.getIo();
  if (io) io.emit('staffEngagementUpdated', { activeStaff: activeCount });
}

async function finishShift(attendance, now) {
  let earlyMinutes = 0;
  const shift = attendance.workShiftId ? await WorkShift.findByPk(attendance.workShiftId) : null;
  if (shift) {
    const [eh, em, es] = shift.endTime.split(':').map(Number);
    const shiftEnd = new Date(now);
    shiftEnd.setHours(eh, em, es || 0, 0);
    if (now < shiftEnd) earlyMinutes = Math.floor((shiftEnd - now) / 60000);
  }
  await attendance.update({ clockOut: now, earlyMinutes });
  await emitActive();
  return attendance;
}

// Attendance from the public landing page: each person types their own login and password.
// Nothing stays signed in, so many people can use the same screen one after another.
router.post('/kiosk', async (req, res) => {
  try {
    const action = req.body.action === 'out' ? 'out' : req.body.action === 'in' ? 'in' : null;
    const login = String(req.body.login || '').trim();
    const supplied = String(req.body.password || '');
    if (!action) return res.status(400).json({ message: 'Choose Check In or Check Out' });
    if (!login || !supplied) return res.status(400).json({ message: 'Username and password are required' });

    const user = await User.findOne({ where: { [Op.or]: [{ email: login }, { phone: login }, { username: login }] } });
    let employee; let name;
    if (user && user.passwordHash) {
      if (user.lockedUntil && user.lockedUntil > new Date()) {
        return res.status(423).json({ message: 'Account locked after too many wrong passwords. Try later or ask your admin to unlock.' });
      }
      if (!(await user.comparePassword(supplied))) {
        const failed = (user.failedLoginCount || 0) + 1;
        await user.update(failed >= MAX_FAILED_LOGINS
          ? { failedLoginCount: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60000) }
          : { failedLoginCount: failed });
        return res.status(401).json({ message: 'Invalid username or password' });
      }
      if (user.isActive === false) return res.status(403).json({ message: 'Your account has been deactivated. Please contact administration.' });
      if (user.failedLoginCount) await user.update({ failedLoginCount: 0 });
      employee = await ensureEmployee(user);
      name = user.name;
    } else {
      // Employee without sign-in: employee code + attendance PIN (set by the Owner on the staff page).
      const emp = await Employee.findOne({ where: { empCode: login, userId: null } });
      if (!emp || !emp.attendancePinHash || !(await bcrypt.compare(supplied, emp.attendancePinHash))) return res.status(401).json({ message: 'Invalid username or password' });
      if (emp.status === 'resigned' || emp.status === 'inactive') return res.status(403).json({ message: 'This employee is not active. Please contact administration.' });
      employee = emp;
      name = `${emp.firstName} ${emp.lastName}`.trim();
    }
    const auditUser = { user: { id: user?.id || null }, ip: req.ip };
    const now = new Date();
    await attendanceService.closeStale(employee, await attendanceService.getRules(), now);
    const open = await Attendance.findOne({ where: { employeeId: employee.id, clockOut: null }, order: [['clockIn', 'DESC']] });

    if (action === 'in') {
      if (open) return res.status(409).json({ code: 'ALREADY_IN', name, clockIn: open.clockIn, message: `${name}, you are already checked in. Check out first.` });
      const { row } = await attendanceService.markIn(employee, 'kiosk', now);
      if (!row.notes) await row.update({ notes: 'Landing page' });
      await emitActive();
      await audit.log(auditUser, { module: 'attendance', action: 'CHECK_IN', recordType: 'attendance', recordId: row.id });
      return res.status(201).json({ status: 'checked_in', name, clockIn: row.clockIn, lateMinutes: row.lateMinutes, message: `${name}, you are checked in.` });
    }

    if (!open) return res.status(409).json({ code: 'NOT_IN', name, message: `${name}, you are not checked in. Check in first.` });
    await attendanceService.markOut(employee, now);
    await emitActive();
    await audit.log(auditUser, { module: 'attendance', action: 'CHECK_OUT', recordType: 'attendance', recordId: open.id });
    const workedMinutes = Math.max(0, Math.round((now - new Date(open.clockIn)) / 60000));
    res.json({ status: 'checked_out', name, clockIn: open.clockIn, clockOut: now, workedMinutes, message: `${name}, you are checked out.` });
  } catch (err) {
    console.error('Kiosk attendance error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Clock In
router.post('/clockin', auth, async (req, res) => {
  try {
    const { latitude, longitude } = req.body;
    
    // Strict GPS Fence: 100 meters from office location
    const OFFICE_LAT = 31.571398336628878;
    const OFFICE_LNG = 74.41214762086345;
    const MAX_DISTANCE_M = 100;

    if (!latitude || !longitude) {
      return res.status(400).json({ message: 'GPS coordinates are required to clock in.' });
    }

    const distance = getDistance(parseFloat(latitude), parseFloat(longitude), OFFICE_LAT, OFFICE_LNG);
    if (distance > MAX_DISTANCE_M) {
      return res.status(400).json({ message: `You are not within the 100-meter office geofence. Distance: ${distance.toFixed(0)}m` });
    }

    const employee = await ensureEmployee(await User.findByPk(req.user.id));

    // Check if already clocked in today (Strict: No clockOut for this employee)
    const existing = await Attendance.findOne({
      where: {
        employeeId: employee.id,
        clockOut: null
      }
    });

    if (existing) {
      return res.status(400).json({ message: 'Already clocked in' });
    }

    const now = new Date();
    const shift = await shiftFor(employee);
    const { lateMinutes, status } = lateness(shift, now);

    const attendance = await Attendance.create({
      employeeId: employee.id,
      clockIn: now,
      status,
      lateMinutes,
      latitude,
      longitude,
      workShiftId: shift ? shift.id : null
    });

    await emitActive();

    res.status(201).json(attendance);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Clock Out
router.post('/clockout', auth, async (req, res) => {
  try {
    const employee = await ensureEmployee(await User.findByPk(req.user.id));

    const attendance = await Attendance.findOne({
      where: { employeeId: employee.id, clockOut: null },
      order: [['clockIn', 'DESC']]
    });
    if (!attendance) return res.status(404).json({ message: 'No active clock-in found' });

    await finishShift(attendance, new Date());

    res.json(attendance);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Get today's attendance for manager
router.get('/today', auth, async (req, res) => {
  try {
    const startOfToday = new Date();
    startOfToday.setHours(0,0,0,0);
    
    const attendance = await Attendance.findAll({
      where: { clockIn: { [Op.gte]: startOfToday } },
      include: [{ model: Employee, include: [User] }]
    });
    res.json(attendance);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Get all currently clocked-in employees (Manager View)
router.get('/active', auth, async (req, res) => {
  try {
    const active = await Attendance.findAll({
      where: { clockOut: null },
      include: [{ model: Employee, include: [User] }]
    });

    // Emit update for manager dashboards (optional – keeps client in sync)
    const io = socket.getIo();
    if (io) io.emit('staffEngagementUpdated', { activeStaff: active.length });
    res.json(active);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Get my attendance history (past records)
router.get('/my-history', auth, async (req, res) => {
  try {
    let employee = await Employee.findOne({ where: { userId: req.user.id } });
    if (!employee) return res.json([]);

    const { page = 1, limit = 30 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    const records = await Attendance.findAll({
      where: { employeeId: employee.id, clockOut: { [Op.ne]: null } },
      order: [['clockIn', 'DESC']],
      limit: parseInt(limit),
      offset
    });
    res.json(records);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Get my active clock-in
router.get('/my-active', auth, async (req, res) => {
  try {
    let employee = await Employee.findOne({ where: { userId: req.user.id } });
    if (!employee) return res.json(null);

    const active = await Attendance.findOne({
      where: { employeeId: employee.id, clockOut: null },
      order: [['clockIn', 'DESC']]
    });
    res.json(active);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Shift Audit: Calculate hours and earnings for a period
router.get('/audit', auth, roleCheck(['admin', 'hr']), async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const where = {};
    if (startDate && endDate) {
      where.clockIn = { [Op.between]: [new Date(startDate), new Date(endDate + 'T23:59:59')] };
    }

    const attendance = await Attendance.findAll({
      where,
      include: [{ 
        model: Employee, 
        include: [User] 
      }],
      order: [['clockIn', 'DESC']]
    });

    const audit = attendance.map(a => {
      let hours = 0;
      let earned = 0;
      if (a.clockIn && a.clockOut) {
        hours = (new Date(a.clockOut) - new Date(a.clockIn)) / (1000 * 60 * 60);
      }
      
      // Calculate earnings if employee is hourly
      if (a.Employee?.salaryType === 'hourly') {
        earned = hours * parseFloat(a.Employee.salary || 0);
      } else if (a.Employee?.salaryType === 'monthly') {
        // For monthly, we can show a theoretical "daily" earnings based on 30 days
        const dailyRate = parseFloat(a.Employee.salary || 0) / 30;
        const hourlyRate = dailyRate / 8; // Assuming 8h workday
        earned = hours * hourlyRate;
      }

      return {
        id: a.id,
        employeeName: a.Employee?.User?.name || 'Unknown',
        empCode: a.Employee?.empCode,
        clockIn: a.clockIn,
        clockOut: a.clockOut,
        hours: parseFloat(hours.toFixed(2)),
        rate: parseFloat(a.Employee?.salary || 0),
        salaryType: a.Employee?.salaryType,
        earned: parseFloat(earned.toFixed(2)),
        status: a.status
      };
    });

    res.json(audit);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
