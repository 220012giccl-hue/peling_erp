// A purchase can name the order it was opened from; sale returns can be made without an invoice.
const { DataTypes } = require('sequelize');
const additiveSync = require('../db/additiveSync');
const { PERMISSIONS, ROLES } = require('../rbac/catalog');

const NEW_RIGHTS = ['credit.adjust'];

module.exports = {
  async up() {
    const m = require('../models');
    await additiveSync(m.sequelize, [m.PurchaseBill, m.SaleReturn, m.SaleReturnItem]);
    const qi = m.sequelize.getQueryInterface();
    await qi.changeColumn('sale_returns', 'invoiceId', { type: DataTypes.UUID, allowNull: true });
    await qi.changeColumn('sale_return_items', 'invoiceItemId', { type: DataTypes.UUID, allowNull: true });

    for (const code of NEW_RIGHTS) {
      const [right] = await m.Permission.findOrCreate({ where: { code }, defaults: { ...PERMISSIONS.find(p => p.code === code), sortOrder: 510 } });
      for (const def of ROLES.filter(r => r.permissions.includes(code))) {
        const role = await m.Role.findOne({ where: { code: def.code } });
        if (!role) continue;
        await m.RolePermission.findOrCreate({ where: { roleId: role.id, permissionId: right.id } });
        const links = await m.UserWarehouseRole.findAll({ where: { roleId: role.id } });
        const ids = [...new Set(links.map(l => l.userId))];
        if (ids.length) await m.User.increment('permVersion', { where: { id: ids } });
      }
    }
  },
  async down() {},
};
