// Links an invoice to the quotation it was made from, so one quotation cannot be billed twice.
const additiveSync = require('../db/additiveSync');

module.exports = {
  async up() {
    const m = require('../models');
    await additiveSync(m.sequelize, [m.Invoice]);
  },
  async down() {},
};
