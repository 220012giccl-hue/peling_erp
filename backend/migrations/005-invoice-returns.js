// Adds returnedAmount / refundedAmount / returnedCost to invoices (returns no longer change grandTotal).
const additiveSync = require('../db/additiveSync');

module.exports = {
  async up() {
    const m = require('../models');
    await additiveSync(m.sequelize, [m.Invoice]);
  },
  async down() {},
};
