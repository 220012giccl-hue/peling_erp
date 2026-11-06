const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Setting = sequelize.define('Setting', {
  id: { type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true },
  warehouseId: { type: DataTypes.UUID, allowNull: true }, // NULL = global
  key: { type: DataTypes.STRING(80), allowNull: false },
  value: { type: DataTypes.JSON, allowNull: false },
}, {
  tableName: 'settings', freezeTableName: true, timestamps: true,
  indexes: [{ unique: true, fields: ['warehouseId', 'key'] }],
});

module.exports = Setting;
