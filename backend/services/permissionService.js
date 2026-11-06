// Works out what a user may do (rights + limits) and whether one user may
// manage another. Rules: Database-Schema.md §3 and §3.6.
const { Op } = require('sequelize');
const {
  User, Role, Permission, RoleLimit, UserWarehouseRole, UserPermissionOverride,
} = require('../models');

const cache = new Map(); // `${userId}:${permVersion}` -> context

async function allPermissionCodes() {
  const rows = await Permission.findAll({ attributes: ['code'] });
  return rows.map(r => r.code);
}

// Loads the user's roles (with rights) and overrides once; cached per permVersion.
async function loadContext(user) {
  const key = `${user.id}:${user.permVersion}`;
  if (cache.has(key)) return cache.get(key);

  const assignments = await UserWarehouseRole.findAll({
    where: { userId: user.id },
    include: [{ model: Role, where: { isActive: true }, include: [{ model: Permission, attributes: ['code'] }, RoleLimit] }],
  });
  const overrides = await UserPermissionOverride.findAll({
    where: { userId: user.id, [Op.or]: [{ expiresAt: null }, { expiresAt: { [Op.gt]: new Date() } }] },
    include: [{ model: Permission, attributes: ['code'] }],
  });

  const ctx = {
    isOwner: !!user.isOwner,
    allWarehouses: !!user.allWarehouses,
    assignments: assignments.map(a => ({
      warehouseId: a.warehouseId,
      role: { id: a.Role.id, code: a.Role.code, rank: a.Role.rank, scope: a.Role.scope },
      permissions: a.Role.Permissions.map(p => p.code),
      limits: a.Role.RoleLimits.map(l => ({ warehouseId: l.warehouseId, key: l.limitKey, value: Number(l.value) })),
    })),
    overrides: overrides.map(o => ({ warehouseId: o.warehouseId, code: o.Permission.code, effect: o.effect })),
  };

  for (const k of cache.keys()) if (k.startsWith(`${user.id}:`)) cache.delete(k);
  cache.set(key, ctx);
  return ctx;
}

// Assignments that apply in a warehouse: global ones + ones for that warehouse.
// warehouseId === null means "no specific warehouse" (global-only view).
function applicable(ctx, warehouseId) {
  return ctx.assignments.filter(a => a.warehouseId === null || (warehouseId && a.warehouseId === warehouseId));
}

async function getEffective(user, warehouseId = null) {
  const ctx = await loadContext(user);
  if (ctx.isOwner) {
    return { permissions: new Set(await allPermissionCodes()), limits: {}, rank: 100, unlimited: true };
  }

  const list = applicable(ctx, warehouseId);
  const permissions = new Set(list.flatMap(a => a.permissions));
  for (const o of ctx.overrides) {
    if (o.warehouseId === null || o.warehouseId === warehouseId) {
      if (o.effect === 'allow') permissions.add(o.code);
    }
  }
  for (const o of ctx.overrides) {
    if ((o.warehouseId === null || o.warehouseId === warehouseId) && o.effect === 'deny') permissions.delete(o.code);
  }

  // Highest value per key across roles; a branch-specific row beats the role's common row.
  const limits = {};
  for (const a of list) {
    const perKey = {};
    for (const l of a.limits) {
      if (l.warehouseId && l.warehouseId !== warehouseId) continue;
      if (!perKey[l.key] || l.warehouseId) perKey[l.key] = l.value;
    }
    for (const [k, v] of Object.entries(perKey)) limits[k] = Math.max(limits[k] ?? -Infinity, v);
  }

  const rank = list.reduce((m, a) => Math.max(m, a.role.rank), 0);
  return { permissions, limits, rank, unlimited: false };
}

async function can(user, code, warehouseId = null) {
  const eff = await getEffective(user, warehouseId);
  return eff.permissions.has(code);
}

// Warehouses the user can work in. null = every warehouse.
async function accessibleWarehouseIds(user) {
  if (user.isOwner || user.allWarehouses) return null;
  const ctx = await loadContext(user);
  if (ctx.assignments.some(a => a.warehouseId === null)) return null;
  return [...new Set(ctx.assignments.map(a => a.warehouseId))];
}

// Highest rank the user holds anywhere (used to protect seniors).
async function highestRank(user) {
  if (user.isOwner) return 100;
  const ctx = await loadContext(user);
  return ctx.assignments.reduce((m, a) => Math.max(m, a.role.rank), 0);
}

// Can `actor` manage `target` with right `code`? Returns { ok, reason }.
// warehouseId = the warehouse the action is for (Head acting inside own warehouse),
// or null for a global action.
async function canManageUser(actor, target, code, warehouseId = null) {
  if (actor.id === target.id) return { ok: false, reason: 'Use "My profile" to change your own account' };
  if (target.isOwner && !actor.isOwner) return { ok: false, reason: 'Only the owner can change the owner account' };
  if (actor.isOwner) return { ok: true };

  const targetRank = await highestRank(target);
  const actorGlobal = await getEffective(actor, null);

  // Global right (Admin): may manage anyone of lower rank.
  if (actorGlobal.permissions.has(code)) {
    if (targetRank >= actorGlobal.rank) return { ok: false, reason: 'You cannot manage a user with an equal or higher role' };
    return { ok: true };
  }

  // Warehouse Head: target must belong only to warehouses where actor holds the right.
  const targetAssignments = await UserWarehouseRole.findAll({ where: { userId: target.id } });
  const targetWarehouses = [...new Set(targetAssignments.map(a => a.warehouseId))];
  if (target.allWarehouses || targetWarehouses.includes(null)) {
    return { ok: false, reason: 'Only an admin can manage users with all-warehouse access' };
  }
  const checkWarehouses = targetWarehouses.length ? targetWarehouses : (warehouseId ? [warehouseId] : []);
  if (!checkWarehouses.length) return { ok: false, reason: 'User has no warehouse; only an admin can manage them' };

  for (const wid of checkWarehouses) {
    const eff = await getEffective(actor, wid);
    if (!eff.permissions.has(code)) {
      return { ok: false, reason: 'User also works in a warehouse you do not manage' };
    }
    if (targetRank >= eff.rank) return { ok: false, reason: 'You cannot manage a user with an equal or higher role' };
  }
  return { ok: true };
}

// Can `actor` give `role` in `warehouseId`? Role rank must be lower and its rights a subset of actor's.
async function canAssignRole(actor, role, warehouseId) {
  if (actor.isOwner) return { ok: true };
  if (role.code === 'owner') return { ok: false, reason: 'The owner role cannot be assigned' };
  const eff = await getEffective(actor, role.scope === 'global' ? null : warehouseId);
  if (!eff.permissions.has('user.access.edit')) return { ok: false, reason: 'No right to change access here' };
  if (role.rank >= eff.rank) return { ok: false, reason: `You cannot give the role "${role.name}"` };
  const rolePerms = role.Permissions ? role.Permissions.map(p => p.code)
    : (await role.getPermissions({ attributes: ['code'] })).map(p => p.code);
  const missing = rolePerms.filter(c => !eff.permissions.has(c));
  if (missing.length) return { ok: false, reason: `Role has rights you do not have: ${missing.slice(0, 5).join(', ')}` };
  return { ok: true };
}

// Bump permVersion so cached rights and open sessions pick up the change.
async function bumpPermVersion(userIds, transaction) {
  const ids = Array.isArray(userIds) ? userIds : [userIds];
  if (!ids.length) return;
  await User.increment('permVersion', { where: { id: ids }, transaction });
}

async function bumpForRole(roleId, transaction) {
  const rows = await UserWarehouseRole.findAll({ where: { roleId }, attributes: ['userId'], transaction });
  await bumpPermVersion([...new Set(rows.map(r => r.userId))], transaction);
}

// Old screens still check users.role. Keep it in step with the user's top role.
async function syncLegacyRole(userId, transaction) {
  const rows = await UserWarehouseRole.findAll({ where: { userId }, include: [Role], transaction });
  const top = rows.map(r => r.Role).sort((a, b) => b.rank - a.rank)[0];
  const legacy = top ? top.legacyRole : 'operations';
  await User.update({ role: legacy }, { where: { id: userId }, transaction });
}

function clearCache() { cache.clear(); }

module.exports = {
  getEffective, can, accessibleWarehouseIds, highestRank, canManageUser, canAssignRole,
  bumpPermVersion, bumpForRole, syncLegacyRole, clearCache,
};
