const express = require('express');
const { Op } = require('sequelize');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { User, UserSession, Warehouse, Customer, BusinessProfile } = require('../models');
const mailService = require('../services/mailService');
const { auth } = require('../middleware/auth');
const permissionService = require('../services/permissionService');
const auditService = require('../services/auditService');
const { validatePassword } = require('../utils/password');
const attendanceService = require('../services/attendanceService');
const router = express.Router();
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const SESSION_HOURS = Number(process.env.SESSION_HOURS || 12);
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

function signStaffToken(user, session) {
  return jwt.sign({ id: user.id, sid: session.id }, process.env.JWT_SECRET, { expiresIn: `${SESSION_HOURS}h` });
}

function publicUser(user) {
  return {
    id: user.id, name: user.name, email: user.email, phone: user.phone, username: user.username,
    role: user.role, isOwner: user.isOwner, allWarehouses: user.allWarehouses,
    defaultWarehouseId: user.defaultWarehouseId, mustChangePassword: user.mustChangePassword,
  };
}

// Login with email, phone or username.
router.post('/login', async (req, res) => {
  try {
    const login = String(req.body.login || req.body.email || '').trim();
    const supplied = String(req.body.password || '');
    if (!login || !supplied) return res.status(400).json({ message: 'Login and password are required' });

    const user = await User.findOne({ where: { [Op.or]: [{ email: login }, { phone: login }, { username: login }] } });
    if (!user || !user.passwordHash) return res.status(401).json({ message: 'Invalid credentials' });

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      return res.status(423).json({ message: 'Account locked after too many wrong passwords. Try later or ask your admin to unlock.' });
    }

    if (!(await user.comparePassword(supplied))) {
      const failed = (user.failedLoginCount || 0) + 1;
      const update = { failedLoginCount: failed };
      if (failed >= MAX_FAILED_LOGINS) {
        update.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60000);
        update.failedLoginCount = 0;
      }
      await user.update(update);
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    if (user.isActive === false) {
      return res.status(403).json({ message: 'Your account has been deactivated. Please contact administration.' });
    }

    const session = await UserSession.create({
      userId: user.id,
      userAgent: String(req.headers['user-agent'] || '').slice(0, 255),
      ip: req.ip,
      expiresAt: new Date(Date.now() + SESSION_HOURS * 3600000),
      lastSeenAt: new Date(),
    });
    await user.update({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() });
    await attendanceService.onLogin(user); // staff linked to an employee: first sign-in of the day = start time

    res.json({ token: signStaffToken(user, session), user: publicUser(user) });
  } catch (err) {
    console.error('Login Error:', err);
    res.status(500).json({ message: 'Internal server error during login' });
  }
});

// Forgot password: a 6-digit code goes to the account's email and works for 10 minutes.
// The answer is the same whether or not the email has an account.
const RESET_MINUTES = 10;
const RESET_SENT = 'If this email belongs to an account, a 6-digit code has been sent to it. The code works for 10 minutes.';
const cleanEmail = (v) => String(v || '').trim().toLowerCase();

router.post('/forgot-password', async (req, res) => {
  try {
    const email = cleanEmail(req.body.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Enter a valid email address' });
    if (!mailService.configured()) return res.status(503).json({ message: 'Password reset by email is not set up yet. Please ask your admin to reset your password.' });

    const user = await User.findOne({ where: { email } });
    if (!user || user.isActive === false || !user.passwordHash) return res.json({ message: RESET_SENT });

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    await user.update({ resetCodeHash: await bcrypt.hash(code, 10), resetCodeExpiresAt: new Date(Date.now() + RESET_MINUTES * 60000) });

    const brand = (await BusinessProfile.findOne())?.name || process.env.BUSINESS_NAME || 'ERP';
    try {
      await mailService.send({
        to: user.email,
        subject: `${brand}: your password reset code`,
        text: `Hello ${user.name},\n\nYour password reset code is ${code}\n\nIt works for ${RESET_MINUTES} minutes. If you did not ask for this, ignore this email; your password stays the same.\n\n${brand}`,
        html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#222;max-width:480px">
<p>Hello ${escapeHtml(user.name)},</p>
<p>Your password reset code is:</p>
<p style="font-size:30px;font-weight:bold;letter-spacing:6px;margin:16px 0">${code}</p>
<p>It works for ${RESET_MINUTES} minutes. If you did not ask for this, ignore this email; your password stays the same.</p>
<p style="color:#777;font-size:13px">${escapeHtml(brand)}</p></div>`,
      });
    } catch (err) {
      console.error('Reset email failed:', err.message);
      await user.update({ resetCodeHash: null, resetCodeExpiresAt: null });
      return res.status(502).json({ message: 'The email could not be sent. Please try again later or ask your admin.' });
    }
    await auditService.log({ user: { id: user.id }, ip: req.ip }, { module: 'users', action: 'PASSWORD_RESET_CODE', recordType: 'user', recordId: user.id });
    res.json({ message: RESET_SENT });
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.post('/reset-password', async (req, res) => {
  try {
    const email = cleanEmail(req.body.email);
    const code = String(req.body.code || '').trim();
    const newPassword = String(req.body.newPassword || '');
    if (!email || !/^\d{6}$/.test(code)) return res.status(400).json({ message: 'Enter your email and the 6-digit code' });

    const user = await User.findOne({ where: { email } });
    const valid = user && user.isActive !== false && user.resetCodeHash && user.resetCodeExpiresAt > new Date()
      && await bcrypt.compare(code, user.resetCodeHash);
    if (!valid) return res.status(400).json({ message: 'The code is wrong or has expired. Request a new code.' });

    const problem = validatePassword(newPassword);
    if (problem) return res.status(400).json({ message: problem });

    await user.update({
      passwordHash: await bcrypt.hash(newPassword, 12),
      mustChangePassword: false,
      passwordChangedAt: new Date(),
      failedLoginCount: 0,
      lockedUntil: null,
      resetCodeHash: null,
      resetCodeExpiresAt: null,
    });
    await UserSession.update({ revokedAt: new Date(), revokedReason: 'password_reset' }, { where: { userId: user.id, revokedAt: null } });
    await auditService.log({ user: { id: user.id }, ip: req.ip }, { module: 'users', action: 'PASSWORD_RESET_EMAIL', recordType: 'user', recordId: user.id });
    res.json({ message: 'Your password has been changed. Sign in with the new password.' });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.get('/me', auth, async (req, res) => {
  try {
    if (req.user.isCustomer) {
      const customer = await Customer.findByPk(req.user.id);
      return res.json({ id: customer.id, name: customer.name, email: customer.email, role: 'customer' });
    }
    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json(publicUser(user));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Rights, limits and the warehouses the user can switch between.
router.get('/me/permissions', auth, async (req, res) => {
  try {
    if (req.user.isCustomer) return res.status(403).json({ message: 'Access denied' });
    const accessible = await permissionService.accessibleWarehouseIds(req.user);
    const where = { isActive: true };
    if (accessible !== null) where.id = accessible;
    const warehouses = await Warehouse.findAll({ where, attributes: ['id', 'code', 'name', 'type', 'isHeadOffice', 'allowNegativeStock'], order: [['isHeadOffice', 'DESC'], ['name', 'ASC']] });

    let warehouseId = req.query.warehouse || null;
    if (warehouseId === 'all') warehouseId = null;
    if (warehouseId && accessible !== null && !accessible.includes(warehouseId)) {
      return res.status(403).json({ message: 'You do not have access to this warehouse' });
    }
    const eff = await permissionService.getEffective(req.user, warehouseId);
    res.json({
      warehouseId,
      canSeeAll: accessible === null,
      warehouses,
      permissions: [...eff.permissions].sort(),
      limits: eff.limits,
      rank: eff.rank,
      permVersion: req.user.permVersion,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Own password change (also used after an admin reset).
// Owner decision: changing the password set by someone else is offered, not forced. "Skip for now"
// keeps the current password and opens the app.
router.post('/skip-password-change', auth, async (req, res) => {
  try {
    if (req.user.isCustomer) return res.status(403).json({ message: 'Access denied' });
    const user = await User.findByPk(req.user.id);
    if (user.mustChangePassword) {
      await user.update({ mustChangePassword: false });
      await auditService.log(req, { module: 'users', action: 'PASSWORD_CHANGE_SKIPPED', recordType: 'user', recordId: user.id });
    }
    res.json({ user: { id: user.id, mustChangePassword: false } });
  } catch (err) {
    console.error('Skip password change error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.post('/change-password', auth, async (req, res) => {
  try {
    if (req.user.isCustomer) return res.status(403).json({ message: 'Access denied' });
    const { currentPassword, newPassword } = req.body;
    const user = await User.findByPk(req.user.id);
    if (!(await user.comparePassword(String(currentPassword || '')))) {
      return res.status(400).json({ message: 'Current password is wrong' });
    }
    const problem = validatePassword(newPassword);
    if (problem) return res.status(400).json({ message: problem });
    if (await user.comparePassword(newPassword)) {
      return res.status(400).json({ message: 'New password must be different' });
    }

    await user.update({
      passwordHash: await bcrypt.hash(newPassword, 12),
      mustChangePassword: false,
      passwordChangedAt: new Date(),
    });
    // End every other session.
    await UserSession.update({ revokedAt: new Date(), revokedReason: 'password_changed' },
      { where: { userId: user.id, revokedAt: null, id: { [Op.ne]: req.user.sessionId } } });
    await auditService.log(req, { module: 'users', action: 'PASSWORD_CHANGE', recordType: 'user', recordId: user.id });
    res.json({ message: 'Password changed', user: publicUser(user) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/logout', auth, async (req, res) => {
  try {
    if (req.user.sessionId) {
      await UserSession.update({ revokedAt: new Date(), revokedReason: 'logout' }, { where: { id: req.user.sessionId } });
    }
    await attendanceService.onLogout(req.user.id); // sign-out = end time of the day
    res.json({ message: 'Logged out' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ---------------- Customer portal ----------------
// Customers log in with email + password (email-only login removed).
router.post('/customer-login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const customer = await Customer.findOne({ where: { email: String(email || '').trim() } });
    if (!customer || !customer.portalPasswordHash || !(await bcrypt.compare(String(password || ''), customer.portalPasswordHash))) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }
    const token = jwt.sign({ id: customer.id, isCustomer: true, email: customer.email }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: customer.id, name: customer.name, email: customer.email, role: 'customer' } });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/customer-register', async (req, res) => {
  try {
    const { name, email, phone, password } = req.body;
    if (!name || !email) return res.status(400).json({ message: 'Name and email are required' });
    const problem = validatePassword(password);
    if (problem) return res.status(400).json({ message: problem });

    if (await Customer.findOne({ where: { email } })) {
      return res.status(400).json({ message: 'Email already registered' });
    }
    const customer = await Customer.create({ name, email, phone, portalPasswordHash: await bcrypt.hash(password, 12) });
    const token = jwt.sign({ id: customer.id, isCustomer: true, email: customer.email }, process.env.JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { id: customer.id, name: customer.name, email: customer.email, role: 'customer' } });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

module.exports = router;
