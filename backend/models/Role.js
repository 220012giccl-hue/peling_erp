const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Role = sequelize.define('Role', {
  id: { type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true },
  code: { type: DataTypes.STRING(40), allowNull: false, unique: true },
  name: { type: DataTypes.STRING(80), allowNull: false },
  description: { type: DataTypes.STRING(255) },
  rank: { type: DataTypes.INTEGER, allowNull: false }, // higher manages lower
  scope: { type: DataTypes.ENUM('global', 'warehouse'), allowNull: false },
  legacyRole: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'operations' }, // users.role for old screens
  isSystem: { type: DataTypes.BOOLEAN, defaultValue: false },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
}, { tableName: 'roles', freezeTableName: true, timestamps: true });

module.exports = Role;
