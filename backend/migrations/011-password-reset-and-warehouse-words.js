// Forgot-password codes on users; the role "Store Keeper" is shown as "Warehouse Keeper".
const additiveSync = require('../db/additiveSync');

module.exports = {
  async up() {
    const m = require('../models');
    await additiveSync(m.sequelize, [m.User]);
    // Only the untouched default name changes; a name the owner typed stays.
    await m.Role.update({ name: 'Warehouse Keeper' }, { where: { code: 'store_keeper', name: 'Store Keeper' } });
  },
  async down() {},
};
