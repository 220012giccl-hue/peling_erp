const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');
const bcrypt = require('bcryptjs');

const User = sequelize.define('User', {
  id: {
    type: DataTypes.UUID,
    defaultValue: uuidv7,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  phone: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
  },
  email: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
    validate: {
      isEmail: true,
    },
  },
  passwordHash: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  role: {
    type: DataTypes.ENUM('admin', 'manager', 'cashier', 'hr', 'inventory', 'pharmacist', 'expenses', 'operations', 'finance'),
    defaultValue: 'cashier',
    allowNull: false,
  },
  profileImage: {
    type: DataTypes.STRING,
  },
  // Driver specific fields (flattened for SQL)
  vehicle_make: {
    type: DataTypes.STRING,
  },
  vehicle_model: {
    type: DataTypes.STRING,
  },
  vehicle_plate: {
    type: DataTypes.STRING,
  },
  isVerified: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
  },
  location: {
    type: DataTypes.GEOMETRY('POINT'),
    allowNull: true,
  },
  isActive: {
    type: DataTypes.BOOLEAN,
    defaultValue: true,
  },
  // Login and access (multi-warehouse RBAC)
  username: { type: DataTypes.STRING(50), allowNull: true, unique: true },
  isOwner: { type: DataTypes.BOOLEAN, defaultValue: false },
  allWarehouses: { type: DataTypes.BOOLEAN, defaultValue: false },
  defaultWarehouseId: { type: DataTypes.UUID, allowNull: true },
  mustChangePassword: { type: DataTypes.BOOLEAN, defaultValue: false },
  passwordChangedAt: { type: DataTypes.DATE },
  failedLoginCount: { type: DataTypes.INTEGER, defaultValue: 0 },
  lockedUntil: { type: DataTypes.DATE, allowNull: true },
  lastLoginAt: { type: DataTypes.DATE },
  permVersion: { type: DataTypes.INTEGER, defaultValue: 1 },
  // Forgot password: hash of the emailed one-time code and when it stops working.
  resetCodeHash: { type: DataTypes.STRING(100), allowNull: true },
  resetCodeExpiresAt: { type: DataTypes.DATE, allowNull: true },
  createdBy: { type: DataTypes.UUID, allowNull: true },
  updatedBy: { type: DataTypes.UUID, allowNull: true },
}, {
  tableName: 'users',
  freezeTableName: true,
  timestamps: true,
  underscored: false,
  timestamps: true,
});

// Instance method to compare password
User.prototype.comparePassword = async function(password) {
  return await bcrypt.compare(password, this.passwordHash);
};

// Never send secrets in an API answer, even when a route includes the whole user row.
User.prototype.toJSON = function() {
  const v = { ...this.get() };
  delete v.passwordHash;
  delete v.resetCodeHash;
  delete v.resetCodeExpiresAt;
  return v;
};

module.exports = User;
