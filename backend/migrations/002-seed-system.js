// System data: permission catalogue, default roles + limits, business profile,
// head office warehouse with number series, and the owner account.
// Safe to re-run: existing rows are kept, missing ones are added.
const bcrypt = require('bcryptjs');
const { PERMISSIONS, ROLES, DEFAULT_LIMITS } = require('../rbac/catalog');
const { generateTempPassword } = require('../utils/password');

module.exports = {
  async up() {
    const {
      sequelize, Permission, Role, RolePermission, RoleLimit, Warehouse, User, UserWarehouseRole, BusinessProfile, Customer,
    } = require('../models');
    const { createSequences } = require('../routes/warehouses');

    await sequelize.transaction(async (transaction) => {
      // Permissions
      for (const [i, p] of PERMISSIONS.entries()) {
        const [row] = await Permission.findOrCreate({ where: { code: p.code }, defaults: { ...p, sortOrder: i }, transaction });
        await row.update({ module: p.module, action: p.action, name: p.name, isSensitive: p.isSensitive, sortOrder: i }, { transaction });
      }
      const permByCode = Object.fromEntries((await Permission.findAll({ transaction })).map(p => [p.code, p.id]));

      // Roles with their default rights and limits (only on first creation).
      for (const r of ROLES) {
        const [role, created] = await Role.findOrCreate({
          where: { code: r.code },
          defaults: { code: r.code, name: r.name, description: r.description, rank: r.rank, scope: r.scope, legacyRole: r.legacyRole, isSystem: true },
          transaction,
        });
        if (created || r.code === 'owner') {
          await RolePermission.destroy({ where: { roleId: role.id }, transaction });
          await RolePermission.bulkCreate(r.permissions.map(c => ({ roleId: role.id, permissionId: permByCode[c] })), { transaction });
        }
        if (created && DEFAULT_LIMITS[r.code]) {
          await RoleLimit.bulkCreate(Object.entries(DEFAULT_LIMITS[r.code]).map(([limitKey, value]) => ({ roleId: role.id, warehouseId: null, limitKey, value })), { transaction });
        }
      }

      // Business profile
      if (!(await BusinessProfile.count({ transaction }))) {
        await BusinessProfile.create({ name: process.env.BUSINESS_NAME || 'My Paneling Business', currency: 'PKR' }, { transaction });
      }

      // Head office warehouse
      let ho = await Warehouse.findOne({ where: { isHeadOffice: true }, transaction });
      if (!ho) {
        ho = await Warehouse.create({ code: process.env.HO_CODE || 'HO', name: process.env.HO_NAME || 'Head Office', type: 'both', isHeadOffice: true }, { transaction });
        await createSequences(ho, transaction);
      }

      // Walk-in customer for cash retail sales
      await Customer.findOrCreate({ where: { name: 'Walk-in Customer' }, defaults: { name: 'Walk-in Customer', email: null }, transaction });

      // Owner account
      if (!(await User.count({ where: { isOwner: true }, transaction }))) {
        const email = process.env.OWNER_EMAIL || 'owner@erp.local';
        const password = process.env.OWNER_PASSWORD || generateTempPassword();
        const owner = await User.create({
          name: process.env.OWNER_NAME || 'Owner',
          email,
          phone: process.env.OWNER_PHONE || '00000000000',
          role: 'admin',
          isOwner: true,
          allWarehouses: true,
          defaultWarehouseId: ho.id,
          mustChangePassword: !process.env.OWNER_PASSWORD,
          passwordHash: await bcrypt.hash(password, 12),
        }, { transaction });
        const ownerRole = await Role.findOne({ where: { code: 'owner' }, transaction });
        await UserWarehouseRole.create({ userId: owner.id, warehouseId: null, roleId: ownerRole.id }, { transaction });
        await ho.update({ headUserId: owner.id }, { transaction });
        if (!process.env.OWNER_PASSWORD) {
          console.log('\n==============================================');
          console.log(' Owner account created');
          console.log(`   login   : ${email}`);
          console.log(`   password: ${password}   (change at first login)`);
          console.log('==============================================\n');
        }
      }
    });
  },
  async down() {
    // System data is not removed.
  },
};
