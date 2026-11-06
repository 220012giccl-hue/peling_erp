const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const UserWarehouseRole = sequelize.define('UserWarehouseRole', {
  id: { type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true },
  userId: { type: DataTypes.UUID, allowNull: false },
  warehouseId: { type: DataTypes.UUID, allowNull: true }, // NULL only for global roles
  roleId: { type: DataTypes.UUID, allowNull: false },
}, {
  tableName: 'user_warehouse_roles', freezeTableName: true, timestamps: true,
  indexes: [{ unique: true, fields: ['userId', 'warehouseId', 'roleId'] }],
});

module.exports = UserWarehouseRole;
