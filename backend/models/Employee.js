const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Employee = sequelize.define('Employee', {
  id: {
    type: DataTypes.UUID,
    defaultValue: uuidv7,
    primaryKey: true,
  },
  empCode: {
    type: DataTypes.STRING,
    unique: true,
  },
  firstName: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  lastName: {
    type: DataTypes.STRING,
    allowNull: true, // optional; read back as '' so names never show "null"
    get() { return this.getDataValue('lastName') || ''; },
  },
  fullName: {
    type: DataTypes.VIRTUAL,
    get() {
      return `${this.firstName} ${this.lastName}`.trim();
    },
  },
  email: {
    type: DataTypes.STRING,
    unique: true,
    allowNull: false,
    validate: { isEmail: true, notEmpty: true }
  },
  cnic: {
    type: DataTypes.STRING,
    validate: {
      isCnic(value) {
        if (value && !/^\d{5}-\d{7}-\d{1}$/.test(value)) {
          throw new Error('CNIC must be in the format XXXXX-XXXXXXX-X');
        }
      }
    }
  },
  address: {
    type: DataTypes.STRING,
  },
  phone: {
    type: DataTypes.STRING,
  },
  position: {
    type: DataTypes.STRING,
  },
  departmentId: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  designationId: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  salary: {
    type: DataTypes.DECIMAL(12, 2),
    validate: { min: { args: [0], msg: 'Salary cannot be negative' } }
  },
  salaryType: {
    type: DataTypes.ENUM('monthly', 'hourly'),
    defaultValue: 'monthly',
  },
  bankAccount: {
    type: DataTypes.STRING,
  },
  joiningDate: {
    type: DataTypes.DATEONLY,
  },
  status: {
    type: DataTypes.ENUM('active', 'inactive', 'on_leave', 'resigned'),
    defaultValue: 'active',
  },
  userId: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  // Staff & payroll (migration 014). Employee only = no userId: attendance with code + PIN on the Attendance screen.
  warehouseId: { type: DataTypes.UUID, allowNull: true },
  dutyStart: { type: DataTypes.STRING(5), allowNull: true },  // HH:MM, empty = the payroll rules default
  dutyEnd: { type: DataTypes.STRING(5), allowNull: true },
  workDaysPerWeek: { type: DataTypes.INTEGER, allowNull: true }, // 7, 6 (Sunday off) or 5 (Saturday + Sunday off)
  overtimeEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  overtimeRate: { type: DataTypes.DECIMAL(10, 2), allowNull: true }, // Rs per hour
  attendancePinHash: { type: DataTypes.STRING(100), allowNull: true },
}, {
  tableName: 'employees',
  freezeTableName: true,
  timestamps: true,
  underscored: false,
  timestamps: true,
  paranoid: true,
});

module.exports = Employee;
