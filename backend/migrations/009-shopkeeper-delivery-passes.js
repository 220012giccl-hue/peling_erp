// Shopkeeper delivery passes: priced gate passes, their edit history, the Daily billing mark and the new rights.
const additiveSync = require('../db/additiveSync');
const { PERMISSIONS, ROLES } = require('../rbac/catalog');

const NEW_RIGHTS = ['deliverypass.view', 'deliverypass.create', 'deliverypass.bill'];

module.exports = {
  async up() {
    const m = require('../models');
    await additiveSync(m.sequelize, [m.GatePass, m.GatePassItem, m.GatePassEdit, m.Customer]);
    // Adding values at the end of a list keeps every existing row as it is.
    const list = (values) => `ENUM(${values.map(v => m.sequelize.escape(v)).join(',')})`;
    await m.sequelize.query(`ALTER TABLE gate_passes MODIFY COLUMN \`type\` ${list(m.GatePass.rawAttributes.type.values)} NOT NULL`);
    await m.sequelize.query(`ALTER TABLE stock_movements MODIFY COLUMN \`refType\` ${list(m.StockMovement.rawAttributes.refType.values)} NOT NULL`);

    const rights = {};
    for (const code of NEW_RIGHTS) {
      const [row] = await m.Permission.findOrCreate({ where: { code }, defaults: { ...PERMISSIONS.find(p => p.code === code), sortOrder: 500 } });
      rights[code] = row;
    }
    for (const def of ROLES) {
      const role = await m.Role.findOne({ where: { code: def.code } });
      if (!role) continue;
      const wanted = NEW_RIGHTS.filter(c => def.permissions.includes(c));
      if (!wanted.length) continue;
      for (const code of wanted) await m.RolePermission.findOrCreate({ where: { roleId: role.id, permissionId: rights[code].id } });
      const links = await m.UserWarehouseRole.findAll({ where: { roleId: role.id } });
      const ids = [...new Set(links.map(l => l.userId))];
      if (ids.length) await m.User.increment('permVersion', { where: { id: ids } });
    }
  },
  async down() {},
};
