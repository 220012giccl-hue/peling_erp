// Roles & Permissions screen (Admin). Database-Schema.md §3.4.
const express = require('express');
const { Op } = require('sequelize');
const { sequelize, Role, Permission, RolePermission, RoleLimit, UserWarehouseRole, Warehouse } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const permissionService = require('../services/permissionService');
const auditService = require('../services/auditService');
const { LIMIT_KEYS } = require('../rbac/catalog');
const router = express.Router();

// warehouseScope so a Warehouse Head (rights only inside their warehouse) can read roles.
router.use(auth, warehouseScope);

const fail = (status, message) => Object.assign(new Error(message), { status });

// Admin may only give rights they hold globally (owner: everything).
async function assertCanGrant(req, codes) {
  if (req.user.isOwner) return;
  const eff = await permissionService.getEffective(req.user, null);
  const missing = codes.filter(c => !eff.permissions.has(c));
  if (missing.length) throw fail(403, `You cannot give rights you do not have: ${missing.slice(0, 5).join(', ')}`);
}

async function assertEditable(req, role) {
  if (role.code === 'owner') throw fail(403, 'The owner role cannot be edited');
  if (!req.user.isOwner) {
    const eff = await permissionService.getEffective(req.user, null);
    if (role.rank >= eff.rank) throw fail(403, 'You cannot edit a role equal to or above your own');
  }
}

async function roleWithDetails(id) {
  const role = await Role.findByPk(id, {
    include: [{ model: Permission, attributes: ['code'] }, { model: RoleLimit, include: [{ model: Warehouse, attributes: ['id', 'code', 'name'] }] }],
  });
  if (!role) return null;
  const userCount = await UserWarehouseRole.count({ where: { roleId: id }, distinct: true, col: 'userId' });
  const json = role.toJSON();
  return { ...json, permissions: json.Permissions.map(p => p.code), Permissions: undefined, userCount };
}

// Permission catalogue grouped by module, plus limit keys.
router.get('/catalog', permit.any(['role.manage', 'user.access.edit', 'user.view']), async (req, res) => {
  try {
    const perms = await Permission.findAll({ order: [['sortOrder', 'ASC']] });
    const modules = {};
    for (const p of perms) (modules[p.module] ||= []).push(p);
    res.json({ modules, limitKeys: LIMIT_KEYS });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/', permit.any(['role.manage', 'user.access.edit', 'user.view']), async (req, res) => {
  try {
    const roles = (await Role.findAll({ order: [['rank', 'DESC'], ['name', 'ASC']] })).filter(r => req.user.isOwner || r.code !== 'owner');
    const counts = await UserWarehouseRole.findAll({
      attributes: ['roleId', [sequelize.fn('COUNT', sequelize.fn('DISTINCT', sequelize.col('userId'))), 'n']],
      group: ['roleId'], raw: true,
    });
    const byRole = Object.fromEntries(counts.map(c => [c.roleId, Number(c.n)]));
    res.json(roles.map(r => ({ ...r.toJSON(), userCount: byRole[r.id] || 0 })));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/:id', permit.any(['role.manage', 'user.access.edit']), async (req, res) => {
  try {
    const role = await roleWithDetails(req.params.id);
    if (!role || (role.code === 'owner' && !req.user.isOwner)) return res.status(404).json({ message: 'Role not found' });
    res.json(role);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/', permit('role.manage'), async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const { name, description, scope = 'warehouse', rank = 20, legacyRole = 'operations', permissions = [] } = req.body;
    if (!name) throw fail(400, 'Name is required');
    if (!['global', 'warehouse'].includes(scope)) throw fail(400, 'Invalid scope');
    const eff = await permissionService.getEffective(req.user, null);
    if (!req.user.isOwner && Number(rank) >= eff.rank) throw fail(403, 'Rank must be below your own');
    await assertCanGrant(req, permissions);

    const code = req.body.code || name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    const role = await Role.create({ code, name, description, scope, rank: Number(rank), legacyRole, isSystem: false }, { transaction: t });
    const perms = await Permission.findAll({ where: { code: permissions }, transaction: t });
    await RolePermission.bulkCreate(perms.map(p => ({ roleId: role.id, permissionId: p.id })), { transaction: t });
    await auditService.log(req, { module: 'roles', action: 'CREATE', recordType: 'role', recordId: role.id, newValue: { code, name, scope, rank, permissions } }, t);
    await t.commit();
    res.status(201).json(await roleWithDetails(role.id));
  } catch (err) {
    await t.rollback();
    const msg = err.name === 'SequelizeUniqueConstraintError' ? 'A role with this code already exists' : err.message;
    res.status(err.status || 400).json({ message: msg });
  }
});

router.post('/:id/clone', permit('role.manage'), async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const src = await Role.findByPk(req.params.id, { include: [Permission, RoleLimit] });
    if (!src) throw fail(404, 'Role not found');
    const name = req.body.name || `${src.name} (copy)`;
    const code = (req.body.code || name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    const eff = await permissionService.getEffective(req.user, null);
    const rank = src.code === 'owner' ? 90 : src.rank;
    if (!req.user.isOwner && rank >= eff.rank) throw fail(403, 'You cannot clone a role equal to or above your own');
    await assertCanGrant(req, src.Permissions.map(p => p.code));

    const role = await Role.create({ code, name, description: src.description, scope: src.scope, rank, legacyRole: src.legacyRole }, { transaction: t });
    await RolePermission.bulkCreate(src.Permissions.map(p => ({ roleId: role.id, permissionId: p.id })), { transaction: t });
    await RoleLimit.bulkCreate(src.RoleLimits.map(l => ({ roleId: role.id, warehouseId: l.warehouseId, limitKey: l.limitKey, value: l.value })), { transaction: t });
    await auditService.log(req, { module: 'roles', action: 'CLONE', recordType: 'role', recordId: role.id, newValue: { from: src.code, code, name } }, t);
    await t.commit();
    res.status(201).json(await roleWithDetails(role.id));
  } catch (err) {
    await t.rollback();
    const msg = err.name === 'SequelizeUniqueConstraintError' ? 'A role with this code already exists' : err.message;
    res.status(err.status || 400).json({ message: msg });
  }
});

// Name, description, rank, active flag.
router.put('/:id', permit('role.manage'), async (req, res) => {
  try {
    const role = await Role.findByPk(req.params.id);
    if (!role) throw fail(404, 'Role not found');
    await assertEditable(req, role);
    const before = role.toJSON();
    const changes = {};
    for (const f of ['name', 'description', 'legacyRole']) if (req.body[f] !== undefined) changes[f] = req.body[f];
    if (req.body.rank !== undefined) {
      const eff = await permissionService.getEffective(req.user, null);
      if (!req.user.isOwner && Number(req.body.rank) >= eff.rank) throw fail(403, 'Rank must be below your own');
      changes.rank = Number(req.body.rank);
    }
    if (req.body.isActive !== undefined) {
      if (role.isSystem && !req.body.isActive && ['admin', 'owner'].includes(role.code)) throw fail(403, 'This role cannot be deactivated');
      changes.isActive = !!req.body.isActive;
    }
    await role.update(changes);
    await permissionService.bumpForRole(role.id);
    await auditService.log(req, { module: 'roles', action: 'UPDATE', recordType: 'role', recordId: role.id, oldValue: before, newValue: changes });
    res.json(await roleWithDetails(role.id));
  } catch (err) {
    res.status(err.status || 400).json({ message: err.message });
  }
});

// Replace the role's full list of rights (the tick-box grid).
router.put('/:id/permissions', permit('role.manage'), async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const role = await Role.findByPk(req.params.id, { include: [Permission], transaction: t });
    if (!role) throw fail(404, 'Role not found');
    await assertEditable(req, role);
    const codes = [...new Set(Array.isArray(req.body.permissions) ? req.body.permissions : [])];
    const before = role.Permissions.map(p => p.code);
    const added = codes.filter(c => !before.includes(c));
    await assertCanGrant(req, added);

    // Keep at least one active holder of role.manage (prevents lock-out).
    if (before.includes('role.manage') && !codes.includes('role.manage')) {
      const others = await Role.count({
        where: { id: { [Op.ne]: role.id }, isActive: true },
        include: [{ model: Permission, where: { code: 'role.manage' } }, { model: UserWarehouseRole, required: true }],
        transaction: t,
      });
      if (!others) throw fail(400, 'At least one other role in use must keep "Edit roles, rights and limits"');
    }

    const perms = await Permission.findAll({ where: { code: codes }, transaction: t });
    await RolePermission.destroy({ where: { roleId: role.id }, transaction: t });
    await RolePermission.bulkCreate(perms.map(p => ({ roleId: role.id, permissionId: p.id })), { transaction: t });
    await permissionService.bumpForRole(role.id, t);
    await auditService.log(req, { module: 'roles', action: 'UPDATE_PERMISSIONS', recordType: 'role', recordId: role.id,
      oldValue: { removed: before.filter(c => !codes.includes(c)) }, newValue: { added } }, t);
    await t.commit();
    res.json(await roleWithDetails(role.id));
  } catch (err) {
    await t.rollback();
    res.status(err.status || 400).json({ message: err.message });
  }
});

// Replace the role's limits: [{ limitKey, warehouseId|null, value }]. A missing row = no limit right.
router.put('/:id/limits', permit('role.manage'), async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const role = await Role.findByPk(req.params.id, { include: [RoleLimit], transaction: t });
    if (!role) throw fail(404, 'Role not found');
    await assertEditable(req, role);
    const validKeys = LIMIT_KEYS.map(k => k.key);
    const limits = (Array.isArray(req.body.limits) ? req.body.limits : [])
      .filter(l => l.value !== '' && l.value !== null && l.value !== undefined);
    for (const l of limits) {
      if (!validKeys.includes(l.limitKey)) throw fail(400, `Unknown limit ${l.limitKey}`);
      if (Number.isNaN(Number(l.value)) || Number(l.value) < 0) throw fail(400, `Invalid value for ${l.limitKey}`);
    }
    // An admin cannot set a limit higher than their own.
    if (!req.user.isOwner) {
      const eff = await permissionService.getEffective(req.user, null);
      for (const l of limits) {
        if (eff.limits[l.limitKey] !== undefined && Number(l.value) > eff.limits[l.limitKey]) {
          throw fail(403, `${l.limitKey} cannot be above your own limit (${eff.limits[l.limitKey]})`);
        }
      }
    }
    const before = role.RoleLimits.map(l => ({ limitKey: l.limitKey, warehouseId: l.warehouseId, value: Number(l.value) }));
    await RoleLimit.destroy({ where: { roleId: role.id }, transaction: t });
    await RoleLimit.bulkCreate(limits.map(l => ({ roleId: role.id, warehouseId: l.warehouseId || null, limitKey: l.limitKey, value: Number(l.value) })), { transaction: t });
    await permissionService.bumpForRole(role.id, t);
    await auditService.log(req, { module: 'roles', action: 'UPDATE_LIMITS', recordType: 'role', recordId: role.id, oldValue: before, newValue: limits }, t);
    await t.commit();
    res.json(await roleWithDetails(role.id));
  } catch (err) {
    await t.rollback();
    res.status(err.status || 400).json({ message: err.message });
  }
});

module.exports = router;
