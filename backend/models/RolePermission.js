const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const RolePermission = sequelize.define('RolePermission', {
  roleId: { type: DataTypes.UUID, primaryKey: true },
  permissionId: { type: DataTypes.UUID, primaryKey: true },
}, { tableName: 'role_permissions', freezeTableName: true, timestamps: false });

module.exports = RolePermission;
