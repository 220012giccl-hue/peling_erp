// Employee last name is optional (an employee can be saved with the first name only).
const { DataTypes } = require('sequelize');

module.exports = {
  async up(queryInterface) {
    const table = await queryInterface.describeTable('employees').catch(() => null);
    if (table?.lastName && table.lastName.allowNull === false) {
      await queryInterface.changeColumn('employees', 'lastName', { type: DataTypes.STRING, allowNull: true });
    }
  },
  async down() {},
};
