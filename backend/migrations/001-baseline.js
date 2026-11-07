// Baseline for the new database (erp_paneling): creates every table from the
// current model definitions. All later schema changes are explicit migrations.
module.exports = {
  async up(queryInterface) {
    const { sequelize } = require('../models');
    await sequelize.sync();
  },
  async down() {
    throw new Error('Baseline cannot be rolled back. Drop and recreate the database instead.');
  },
};
