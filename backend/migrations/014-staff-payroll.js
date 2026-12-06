// Staff & payroll: employee duty time, working days, overtime, attendance PIN (employee without sign-in);
// attendance work date / source / missed sign-out; payslip details.
const additiveSync = require('../db/additiveSync');

module.exports = {
  async up(queryInterface) {
    const m = require('../models');
    await additiveSync(m.sequelize, [m.Employee, m.Attendance, m.Payslip]);
  },
  async down() {},
};
