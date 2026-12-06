const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Attendance = sequelize.define('Attendance', {
  id: {
    type: DataTypes.UUID,
    defaultValue: uuidv7,
    primaryKey: true,
  },
  employeeId: {
    type: DataTypes.UUID,
    allowNull: false,
  },
  workShiftId: {
    type: DataTypes.UUID,
  },
  clockIn: {
    type: DataTypes.DATE,
    allowNull: false,
  },
  clockOut: {
    type: DataTypes.DATE,
  },
  status: {
    type: DataTypes.ENUM('present', 'late', 'absent', 'on_leave'),
    defaultValue: 'present',
  },
  lateMinutes: {
    type: DataTypes.INTEGER,
    defaultValue: 0,
  },
  earlyMinutes: {
    type: DataTypes.INTEGER,
    defaultValue: 0,
  },
  latitude: {
    type: DataTypes.DECIMAL(10, 8),
  },
  longitude: {
    type: DataTypes.DECIMAL(11, 8),
  },
  notes: {
    type: DataTypes.TEXT,
  },
  // migration 014: the working day (Pakistan date) and how it was marked: login, kiosk or manual (owner)
  workDate: { type: DataTypes.DATEONLY, allowNull: true },
  source: { type: DataTypes.STRING(12), allowNull: true },
  missedSignOut: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
}, {
  tableName: 'attendance',
  freezeTableName: true,
  timestamps: true,
  underscored: false,
  timestamps: true,
});

module.exports = Attendance;
