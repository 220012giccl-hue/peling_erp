const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const UserPermissionOverride = sequelize.define('UserPermissionOverride', {
  id: { type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true },
  userId: { type: DataTypes.UUID, allowNull: false },
  warehouseId: { type: DataTypes.UUID, allowNull: true },
  permissionId: { type: DataTypes.UUID, allowNull: false },
  effect: { type: DataTypes.ENUM('allow', 'deny'), allowNull: false },
  reason: { type: DataTypes.STRING(255) },
  grantedBy: { type: DataTypes.UUID },
  expiresAt: { type: DataTypes.DATE, allowNull: true },
}, {
  tableName: 'user_permission_overrides', freezeTableName: true, timestamps: true,
  indexes: [{ unique: true, fields: ['userId', 'warehouseId', 'permissionId'] }],
});

module.exports = UserPermissionOverride;
