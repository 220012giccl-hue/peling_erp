const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const RoleLimit = sequelize.define('RoleLimit', {
  id: { type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true },
  roleId: { type: DataTypes.UUID, allowNull: false },
  warehouseId: { type: DataTypes.UUID, allowNull: true }, // NULL = all warehouses
  limitKey: { type: DataTypes.STRING(60), allowNull: false },
  value: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
}, {
  tableName: 'role_limits', freezeTableName: true, timestamps: true,
  indexes: [{ unique: true, fields: ['roleId', 'warehouseId', 'limitKey'] }],
});

module.exports = RoleLimit;
