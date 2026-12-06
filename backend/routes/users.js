// User management for the Admin and for each Warehouse Head (own staff only).
// Rules: Database-Schema.md §3.5 and §3.6.
const express = require('express');
const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const {
  sequelize, User, Employee, Role, Permission, Warehouse, UserWarehouseRole,
  UserPermissionOverride, UserSession, AuditLog,
} = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const permissionService = require('../services/permissionService');
const auditService = require('../services/auditService');
const { validatePassword, generateTempPassword } = require('../utils/password');
const router = express.Router();

router.use(auth, warehouseScope);

const SAFE_ATTRS = { exclude: ['passwordHash', 'location', 'resetCodeHash', 'resetCodeExpiresAt'] };
const MANAGE_RIGHTS = {
  edit: 'user.edit',
  credentials: 'user.credentials.edit',
  access: 'user.access.edit',
  deactivate: 'user.deactivate',
  sessions: 'user.sessions.revoke',
};

const withAccess = {
  model: UserWarehouseRole, as: 'WarehouseRoles',
  include: [{ model: Warehouse, attributes: ['id', 'code', 'name'] }, { model: Role, attributes: ['id', 'code', 'name', 'rank', 'scope'] }],
};

async function loadTarget(req, res) {
  const target = await User.findByPk(req.params.id);
  if (!target || (target.isOwner && !req.user.isOwner)) { // the owner account is not visible to anyone else
    res.status(404).json({ message: 'User not found' });
    return null;
  }
  return target;
}

// Checks the right + the Head/rank rules; sends 403 and returns false when not allowed.
async function guard(req, res, target, code) {
  const result = await permissionService.canManageUser(req.user, target, code, req.scope.warehouseId);
  if (!result.ok) {
    res.status(403).json({ message: result.reason });
    return false;
  }
  return true;
}

async function revokeSessions(userId, reason, transaction) {
  await UserSession.update({ revokedAt: new Date(), revokedReason: reason },
    { where: { userId, revokedAt: null }, transaction });
}

async function manageFlags(actor, target, warehouseId) {
  const flags = {};
  for (const [k, code] of Object.entries(MANAGE_RIGHTS)) {
    flags[k] = (await permissionService.canManageUser(actor, target, code, warehouseId)).ok;
  }
  return flags;
}

// Validates and checks a list of { warehouseId, roleId } that the actor wants to give.
async function checkAssignments(req, assignments) {
  const roles = await Role.findAll({ where: { id: assignments.map(a => a.roleId) }, include: [{ model: Permission, attributes: ['code'] }] });
  const byId = Object.fromEntries(roles.map(r => [r.id, r]));
  for (const a of assignments) {
    const role = byId[a.roleId];
    if (!role || !role.isActive) return `Role not found or inactive`;
    if (role.scope === 'global' && a.warehouseId) return `Role "${role.name}" applies to all warehouses; do not pick a warehouse`;
    if (role.scope === 'warehouse' && !a.warehouseId) return `Role "${role.name}" needs a warehouse`;
    if (a.warehouseId && !(await Warehouse.findByPk(a.warehouseId))) return 'Warehouse not found';
    const ok = await permissionService.canAssignRole(req.user, role, a.warehouseId);
    if (!ok.ok) return ok.reason;
  }
  return null;
}

// ---------------- list / read ----------------

router.get('/', permit('user.view'), async (req, res) => {
  try {
    const include = [withAccess, { model: Employee, attributes: ['firstName', 'lastName', 'position'], required: false }];
    let where = {};
    if (req.scope.warehouseIds !== null) {
      // Warehouse view: users who have a role in this warehouse.
      const ids = (await UserWarehouseRole.findAll({ where: { warehouseId: req.scope.warehouseIds }, attributes: ['userId'] }))
        .map(r => r.userId);
      where = { id: [...new Set(ids)] };
    } else if (req.scope.warehouseId) {
      const ids = (await UserWarehouseRole.findAll({ where: { warehouseId: req.scope.warehouseId }, attributes: ['userId'] }))
        .map(r => r.userId);
      where = { id: [...new Set(ids)] };
    }
    if (req.query.search) {
      const s = `%${req.query.search}%`;
      where[Op.or] = [{ name: { [Op.like]: s } }, { email: { [Op.like]: s } }, { phone: { [Op.like]: s } }, { username: { [Op.like]: s } }];
    }
    if (!req.user.isOwner) where.isOwner = false; // nobody else sees the owner account
    const users = await User.findAll({ where, attributes: SAFE_ATTRS, include, order: [['name', 'ASC']] });
    const out = [];
    for (const u of users) {
      out.push({ ...u.toJSON(), isLocked: !!(u.lockedUntil && u.lockedUntil > new Date()), manage: await manageFlags(req.user, u, req.scope.warehouseId) });
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/:id', permit('user.view'), async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id, {
      attributes: SAFE_ATTRS,
      include: [withAccess, { model: UserPermissionOverride, as: 'Overrides', include: [Permission, { model: Warehouse, attributes: ['id', 'code', 'name'] }] }],
    });
    if (!user || (user.isOwner && !req.user.isOwner)) return res.status(404).json({ message: 'User not found' });
    const accessible = await permissionService.accessibleWarehouseIds(req.user);
    if (accessible !== null && !user.WarehouseRoles.some(r => accessible.includes(r.warehouseId)) && user.id !== req.user.id) {
      return res.status(403).json({ message: 'This user is not in your warehouse' });
    }
    res.json({ ...user.toJSON(), isLocked: !!(user.lockedUntil && user.lockedUntil > new Date()), manage: await manageFlags(req.user, user, req.scope.warehouseId) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ---------------- create ----------------

router.post('/', permit('user.create'), async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { name, email, phone, username, password, defaultWarehouseId, allWarehouses = false } = req.body;
    const assignments = Array.isArray(req.body.assignments) ? req.body.assignments : [];
    if (!name || !email || !phone) throw Object.assign(new Error('Name, email and phone are required'), { status: 400 });
    if (!assignments.length) throw Object.assign(new Error('Give the user at least one role'), { status: 400 });

    if (allWarehouses) {
      const global = await permissionService.getEffective(req.user, null);
      if (!req.user.isOwner && !global.permissions.has('user.access.edit')) {
        throw Object.assign(new Error('Only an admin can give all-warehouse access'), { status: 403 });
      }
    }
    const problem = await checkAssignments(req, assignments);
    if (problem) throw Object.assign(new Error(problem), { status: 403 });

    const tempPassword = password ? null : generateTempPassword();
    const pw = password || tempPassword;
    const pwProblem = validatePassword(pw);
    if (pwProblem) throw Object.assign(new Error(pwProblem), { status: 400 });

    const firstRole = await Role.findByPk(assignments[0].roleId);
    const user = await User.create({
      name, email, phone, username: username || null,
      role: firstRole.legacyRole,
      passwordHash: await bcrypt.hash(pw, 12),
      mustChangePassword: true,
      allWarehouses: !!allWarehouses,
      defaultWarehouseId: defaultWarehouseId || assignments.find(a => a.warehouseId)?.warehouseId || null,
      createdBy: req.user.id,
    }, { transaction: t });
    for (const a of assignments) {
      await UserWarehouseRole.create({ userId: user.id, warehouseId: a.warehouseId || null, roleId: a.roleId }, { transaction: t });
    }
    await permissionService.syncLegacyRole(user.id, t);
    await auditService.log(req, { module: 'users', action: 'CREATE', recordType: 'user', recordId: user.id,
      newValue: { name, email, phone, username, allWarehouses, assignments } }, t);
    await t.commit();

    res.status(201).json({ id: user.id, message: 'User created', tempPassword });
  } catch (err) {
    await t.rollback();
    const msg = err.name === 'SequelizeUniqueConstraintError' ? 'Email, phone or username already in use' : err.message;
    res.status(err.status || 400).json({ message: msg });
  }
});

// ---------------- profile ----------------

router.put('/:id', permit.any(['user.edit', 'user.view']), async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    if (!(await guard(req, res, target, 'user.edit'))) return;
    const { name, profileImage, defaultWarehouseId } = req.body;
    const before = { name: target.name, profileImage: target.profileImage, defaultWarehouseId: target.defaultWarehouseId };
    const changes = {};
    if (name !== undefined) changes.name = name;
    if (profileImage !== undefined) changes.profileImage = profileImage;
    if (defaultWarehouseId !== undefined) changes.defaultWarehouseId = defaultWarehouseId || null;
    await target.update({ ...changes, updatedBy: req.user.id });
    await auditService.log(req, { module: 'users', action: 'UPDATE_PROFILE', recordType: 'user', recordId: target.id, oldValue: before, newValue: changes });
    res.json({ message: 'Profile updated' });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// ---------------- login credentials ----------------

router.put('/:id/credentials', async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    if (!(await guard(req, res, target, 'user.credentials.edit'))) return;
    const before = { email: target.email, phone: target.phone, username: target.username };
    const changes = {};
    for (const f of ['email', 'phone', 'username']) if (req.body[f] !== undefined) changes[f] = req.body[f] || (f === 'username' ? null : undefined);
    if (changes.email === undefined) delete changes.email;
    if (changes.phone === undefined) delete changes.phone;

    const t = await sequelize.transaction();
    try {
      await target.update({ ...changes, updatedBy: req.user.id }, { transaction: t });
      await permissionService.bumpPermVersion(target.id, t);
      await revokeSessions(target.id, 'login_changed', t);
      await auditService.log(req, { module: 'users', action: 'UPDATE_LOGIN', recordType: 'user', recordId: target.id, oldValue: before, newValue: changes }, t);
      await t.commit();
    } catch (e) { await t.rollback(); throw e; }
    res.json({ message: 'Login details updated. The user has been logged out of all devices.' });
  } catch (err) {
    const msg = err.name === 'SequelizeUniqueConstraintError' ? 'Email, phone or username already in use' : err.message;
    res.status(400).json({ message: msg });
  }
});

router.post('/:id/reset-password', async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    if (!(await guard(req, res, target, 'user.credentials.edit'))) return;
    const tempPassword = req.body.password || generateTempPassword();
    const problem = validatePassword(tempPassword);
    if (problem) return res.status(400).json({ message: problem });

    const t = await sequelize.transaction();
    try {
      await target.update({
        passwordHash: await bcrypt.hash(tempPassword, 12), mustChangePassword: true,
        passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null, updatedBy: req.user.id,
      }, { transaction: t });
      await permissionService.bumpPermVersion(target.id, t);
      await revokeSessions(target.id, 'password_reset', t);
      await auditService.log(req, { module: 'users', action: 'PASSWORD_RESET', recordType: 'user', recordId: target.id }, t);
      await t.commit();
    } catch (e) { await t.rollback(); throw e; }
    // The temporary password is shown once to the person who reset it.
    res.json({ message: 'Password reset. The user must change it at next login.', tempPassword });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.post('/:id/unlock', async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    if (!(await guard(req, res, target, 'user.credentials.edit'))) return;
    await target.update({ failedLoginCount: 0, lockedUntil: null, updatedBy: req.user.id });
    await auditService.log(req, { module: 'users', action: 'UNLOCK', recordType: 'user', recordId: target.id });
    res.json({ message: 'Account unlocked' });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// ---------------- status ----------------

router.put('/:id/status', async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    if (!(await guard(req, res, target, 'user.deactivate'))) return;
    const isActive = !!req.body.isActive;
    const t = await sequelize.transaction();
    try {
      await target.update({ isActive, updatedBy: req.user.id }, { transaction: t });
      if (!isActive) await revokeSessions(target.id, 'deactivated', t);
      await auditService.log(req, { module: 'users', action: isActive ? 'ACTIVATE' : 'DEACTIVATE', recordType: 'user', recordId: target.id }, t);
      await t.commit();
    } catch (e) { await t.rollback(); throw e; }
    res.json({ message: isActive ? 'User activated' : 'User deactivated and logged out' });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// ---------------- sessions ----------------

router.get('/:id/sessions', async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    if (!(await guard(req, res, target, 'user.sessions.revoke'))) return;
    const sessions = await UserSession.findAll({
      where: { userId: target.id, revokedAt: null, expiresAt: { [Op.gt]: new Date() } },
      attributes: ['id', 'userAgent', 'ip', 'createdAt', 'lastSeenAt', 'expiresAt'], order: [['lastSeenAt', 'DESC']],
    });
    res.json(sessions);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.delete('/:id/sessions', async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    if (!(await guard(req, res, target, 'user.sessions.revoke'))) return;
    await revokeSessions(target.id, 'force_logout');
    await auditService.log(req, { module: 'users', action: 'FORCE_LOGOUT', recordType: 'user', recordId: target.id });
    res.json({ message: 'User logged out of all devices' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ---------------- access: warehouses & roles ----------------

router.put('/:id/warehouse-roles', async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    if (!(await guard(req, res, target, 'user.access.edit'))) return;
    const desired = (Array.isArray(req.body.assignments) ? req.body.assignments : [])
      .map(a => ({ warehouseId: a.warehouseId || null, roleId: a.roleId }));
    if (!desired.length) return res.status(400).json({ message: 'Give the user at least one role (or deactivate the user)' });

    const current = await UserWarehouseRole.findAll({ where: { userId: target.id }, include: [{ model: Role, include: [{ model: Permission, attributes: ['code'] }] }] });
    const key = a => `${a.warehouseId}|${a.roleId}`;
    const desiredKeys = new Set(desired.map(key));
    const currentKeys = new Set(current.map(key));
    const added = desired.filter(a => !currentKeys.has(key(a)));
    const removed = current.filter(a => !desiredKeys.has(key(a)));

    const problem = await checkAssignments(req, added);
    if (problem) return res.status(403).json({ message: problem });
    for (const r of removed) {
      const ok = await permissionService.canAssignRole(req.user, r.Role, r.warehouseId);
      if (!ok.ok) return res.status(403).json({ message: `Cannot remove "${r.Role.name}": ${ok.reason}` });
    }

    let allWarehouses = target.allWarehouses;
    if (req.body.allWarehouses !== undefined && !!req.body.allWarehouses !== target.allWarehouses) {
      const global = await permissionService.getEffective(req.user, null);
      if (!req.user.isOwner && !global.permissions.has('user.access.edit')) {
        return res.status(403).json({ message: 'Only an admin can change all-warehouse access' });
      }
      allWarehouses = !!req.body.allWarehouses;
    }

    const t = await sequelize.transaction();
    try {
      for (const r of removed) await r.destroy({ transaction: t });
      for (const a of added) await UserWarehouseRole.create({ userId: target.id, ...a }, { transaction: t });
      await target.update({ allWarehouses, updatedBy: req.user.id }, { transaction: t });
      await permissionService.syncLegacyRole(target.id, t);
      await permissionService.bumpPermVersion(target.id, t);
      await revokeSessions(target.id, 'access_changed', t);
      await auditService.log(req, {
        module: 'users', action: 'UPDATE_ACCESS', recordType: 'user', recordId: target.id,
        oldValue: { allWarehouses: target.allWarehouses, assignments: current.map(a => ({ warehouseId: a.warehouseId, role: a.Role.code })) },
        newValue: { allWarehouses, assignments: desired },
      }, t);
      await t.commit();
    } catch (e) { await t.rollback(); throw e; }
    res.json({ message: 'Access updated. The user must log in again.' });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Personal allow/deny of one right.
router.post('/:id/overrides', async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    if (!(await guard(req, res, target, 'user.access.edit'))) return;
    const { permissionCode, warehouseId = null, effect, reason, expiresAt } = req.body;
    if (!['allow', 'deny'].includes(effect)) return res.status(400).json({ message: 'effect must be allow or deny' });
    const perm = await Permission.findOne({ where: { code: permissionCode } });
    if (!perm) return res.status(404).json({ message: 'Unknown permission' });

    // Nobody can give a right they do not hold in that warehouse.
    const eff = await permissionService.getEffective(req.user, warehouseId);
    if (!eff.permissions.has('user.access.edit') || (effect === 'allow' && !eff.permissions.has(perm.code))) {
      return res.status(403).json({ message: 'You cannot give a right you do not have' });
    }
    if (!warehouseId && !req.user.isOwner && !(await permissionService.getEffective(req.user, null)).permissions.has('user.access.edit')) {
      return res.status(403).json({ message: 'Pick your warehouse for this override' });
    }

    // Manual upsert: a NULL warehouseId does not take part in MySQL unique checks.
    const values = { effect, reason, expiresAt: expiresAt || null, grantedBy: req.user.id };
    let row = await UserPermissionOverride.findOne({ where: { userId: target.id, warehouseId, permissionId: perm.id } });
    if (row) await row.update(values);
    else row = await UserPermissionOverride.create({ userId: target.id, warehouseId, permissionId: perm.id, ...values });
    await permissionService.bumpPermVersion(target.id);
    await auditService.log(req, { module: 'users', action: 'OVERRIDE_SET', recordType: 'user', recordId: target.id,
      newValue: { permissionCode, warehouseId, effect, reason, expiresAt } });
    res.status(201).json(row);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

router.delete('/:id/overrides/:overrideId', async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    if (!(await guard(req, res, target, 'user.access.edit'))) return;
    const row = await UserPermissionOverride.findOne({ where: { id: req.params.overrideId, userId: target.id }, include: [Permission] });
    if (!row) return res.status(404).json({ message: 'Override not found' });
    const eff = await permissionService.getEffective(req.user, row.warehouseId);
    if (!eff.permissions.has('user.access.edit')) return res.status(403).json({ message: 'Not your warehouse' });
    await row.destroy();
    await permissionService.bumpPermVersion(target.id);
    await auditService.log(req, { module: 'users', action: 'OVERRIDE_REMOVE', recordType: 'user', recordId: target.id,
      oldValue: { permissionCode: row.Permission.code, warehouseId: row.warehouseId, effect: row.effect } });
    res.json({ message: 'Override removed' });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// "What can this user do in warehouse X?"
router.get('/:id/effective', permit('user.view'), async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    const warehouseId = req.query.warehouse && req.query.warehouse !== 'all' ? req.query.warehouse : null;
    const eff = await permissionService.getEffective(target, warehouseId);
    res.json({ warehouseId, permissions: [...eff.permissions].sort(), limits: eff.limits, rank: eff.rank });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// History in plain words: "Access changed" + "Lahore Shop (LHR): Cashier, Salesman" instead of raw JSON with ids.
const HISTORY_TITLES = {
  CREATE: 'User created', UPDATE_PROFILE: 'Profile changed', UPDATE_LOGIN: 'Login details changed', UPDATE_ACCESS: 'Access changed',
  OVERRIDE_SET: 'Special right set', OVERRIDE_REMOVE: 'Special right removed', PASSWORD_RESET: 'Password reset (temporary password given)',
  PASSWORD_CHANGE: 'Password changed', PASSWORD_CHANGE_SKIPPED: 'Password change skipped at first sign in', UNLOCK: 'Account unlocked',
  FORCE_LOGOUT: 'Signed out on every device', DEACTIVATE: 'User deactivated', ACTIVATE: 'User activated',
};
const FIELD_LABELS = { name: 'Name', email: 'Email', phone: 'Phone', username: 'Username', designation: 'Designation', isActive: 'Active' };
const parseJson = (v) => { if (!v) return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch { return null; } };
async function describeHistory(rows) {
  const items = rows.map(r => ({ row: r, nv: parseJson(r.newValue), ov: parseJson(r.oldValue) }));
  const roleIds = new Set(); const whIds = new Set();
  for (const { nv, ov } of items) {
    for (const v of [nv, ov]) {
      for (const a of (v?.assignments || [])) { if (a.roleId) roleIds.add(a.roleId); if (a.warehouseId) whIds.add(a.warehouseId); }
      for (const [f, x] of Object.entries(v || {})) if (/warehouseId$/i.test(f) && typeof x === 'string') whIds.add(x);
    }
  }
  const [roles, whs] = await Promise.all([
    roleIds.size ? Role.findAll({ where: { id: [...roleIds] }, attributes: ['id', 'name', 'code'], raw: true }) : [],
    whIds.size ? Warehouse.findAll({ where: { id: [...whIds] }, attributes: ['id', 'name', 'code'], raw: true }) : [],
  ]);
  const roleName = Object.fromEntries(roles.map(r => [r.id, r.name]));
  const whName = Object.fromEntries(whs.map(w => [w.id, `${w.name} (${w.code})`]));
  const accessText = (v) => {
    if (!v) return null;
    if (v.allWarehouses && !(v.assignments || []).length) return 'All warehouses';
    const by = {};
    for (const a of (v.assignments || [])) {
      const w = whName[a.warehouseId] || 'Warehouse';
      const r = roleName[a.roleId] || (a.role ? a.role.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) : 'Role');
      (by[w] = by[w] || []).push(r);
    }
    const parts = Object.entries(by).map(([w, rs]) => `${w}: ${rs.join(', ')}`);
    if (v.allWarehouses) parts.unshift('All warehouses');
    return parts.join(' · ') || 'No access';
  };
  return items.map(({ row, nv, ov }) => {
    const details = [];
    const a = row.action;
    if (a === 'UPDATE_ACCESS') {
      if (ov) details.push(`Before: ${accessText(ov)}`);
      details.push(`${ov ? 'Now' : 'Access'}: ${accessText(nv)}`);
    } else if (a === 'CREATE' && nv) {
      for (const f of ['name', 'email', 'phone', 'username']) if (nv[f]) details.push(`${FIELD_LABELS[f]}: ${nv[f]}`);
      details.push(`Access: ${accessText(nv)}`);
    } else if ((a === 'UPDATE_PROFILE' || a === 'UPDATE_LOGIN') && nv) {
      for (const [f, raw] of Object.entries(nv)) {
        if (/password/i.test(f)) { details.push('Password changed'); continue; }
        const show = (x) => (x === null || x === undefined || x === '' ? '(empty)' : /warehouseId$/i.test(f) ? (whName[x] || 'another warehouse') : typeof x === 'boolean' ? (x ? 'yes' : 'no') : x);
        if (ov && String(ov[f] ?? '') === String(raw ?? '')) continue; // not changed: not listed
        if (/id$/i.test(f) && !/warehouseId$/i.test(f)) continue;     // other ids mean nothing to a reader
        const label = FIELD_LABELS[f] || (/warehouseId$/i.test(f) ? 'Default warehouse' : f.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, c => c.toUpperCase()));
        const before = ov && ov[f] !== undefined ? `${show(ov[f])} → ` : '';
        details.push(`${label}: ${before}${show(raw)}`);
      }
      if (!details.length) details.push('Saved with no change');
    } else if ((a === 'OVERRIDE_SET' || a === 'OVERRIDE_REMOVE') && nv) {
      if (nv.permissionCode) details.push(`Right: ${nv.permissionCode}${nv.effect ? ` (${nv.effect === 'deny' ? 'taken away' : 'given'})` : ''}`);
      if (nv.warehouseId) details.push(`Warehouse: ${whName[nv.warehouseId] || '—'}`);
      if (nv.reason) details.push(`Reason: ${nv.reason}`);
      if (nv.expiresAt) details.push(`Until: ${new Date(nv.expiresAt).toLocaleDateString('en-GB')}`);
    } else if (nv && typeof nv === 'object') {
      for (const [f, v] of Object.entries(nv)) if (v !== null && typeof v !== 'object' && !/id$/i.test(f)) details.push(`${FIELD_LABELS[f] || f}: ${v}`);
    }
    const j = row.toJSON();
    return { ...j, title: HISTORY_TITLES[a] || a.replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase()), details };
  });
}

router.get('/:id/history',permit.any(['audit.view', 'user.edit']), async (req, res) => {
  try {
    const target = await loadTarget(req, res); if (!target) return;
    const ownerIds = req.user.isOwner ? [] : (await User.findAll({ where: { isOwner: true }, attributes: ['id'], raw: true })).map(u => u.id);
    const rows = await AuditLog.findAll({
      where: { recordType: 'user', recordId: target.id, ...(ownerIds.length ? { [Op.or]: [{ userId: null }, { userId: { [Op.notIn]: ownerIds } }] } : {}) },
      include: [{ model: User, attributes: ['id', 'name'] }],
      order: [['createdAt', 'DESC']], limit: 200,
    });
    res.json(await describeHistory(rows));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
