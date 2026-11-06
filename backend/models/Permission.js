const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Permission = sequelize.define('Permission', {
  id: { type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true },
  code: { type: DataTypes.STRING(60), allowNull: false, unique: true },
  module: { type: DataTypes.STRING(30), allowNull: false },
  action: { type: DataTypes.STRING(30), allowNull: false },
  name: { type: DataTypes.STRING(120), allowNull: false },
  isSensitive: { type: DataTypes.BOOLEAN, defaultValue: false },
  sortOrder: { type: DataTypes.INTEGER, defaultValue: 0 },
}, { tableName: 'permissions', freezeTableName: true, timestamps: false });

module.exports = Permission;
