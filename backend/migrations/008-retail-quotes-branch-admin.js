// Retail and walk-in quotations; the Admin role now works in one branch (Head Office for existing Admin users).
const additiveSync = require('../db/additiveSync');
const { BRANCH_ONLY_EXCLUDED } = require('../rbac/catalog');

module.exports = {
  async up() {
    const m = require('../models');
    await additiveSync(m.sequelize, [m.Quotation]);
    const role = await m.Role.findOne({ where: { code: 'admin' } });
    if (!role) return;
    await role.update({ scope: 'warehouse', description: 'Runs one branch: its staff, stock, sales and approvals. Only the Owner works across branches.' });
    await role.removePermissions(await m.Permission.findAll({ where: { code: BRANCH_ONLY_EXCLUDED } }));
    const rows = await m.UserWarehouseRole.findAll({ where: { roleId: role.id } });
    const ids = [...new Set(rows.map(r => r.userId))];
    const ho = (await m.Warehouse.findOne({ where: { isHeadOffice: true } })) || (await m.Warehouse.findOne({ where: { code: 'HO' } }));
    if (ho && ids.length) {
      await m.UserWarehouseRole.update({ warehouseId: ho.id }, { where: { roleId: role.id, warehouseId: null } });
      await m.User.update({ allWarehouses: false, defaultWarehouseId: ho.id }, { where: { id: ids } });
    }
    if (ids.length) await m.User.increment('permVersion', { where: { id: ids } });
  },
  async down() {},
};
