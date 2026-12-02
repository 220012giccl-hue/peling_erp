const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Customer = sequelize.define('Customer', {
  id: {
    type: DataTypes.UUID,
    defaultValue: uuidv7,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  email: {
    type: DataTypes.STRING,
    unique: true,
  },
  phone: {
    type: DataTypes.STRING,
  },
  address: {
    type: DataTypes.STRING,
  },
  creditBalance: {
    type: DataTypes.DECIMAL(12, 2),
    defaultValue: 0,
  },
  loyaltyPoints: {
    type: DataTypes.INTEGER,
    defaultValue: 0,
  },
  tier: {
    type: DataTypes.ENUM('Bronze', 'Silver', 'Gold', 'VIP'),
    defaultValue: 'Bronze',
  },
  portalPasswordHash: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  code: { type: DataTypes.STRING(20), allowNull: true, unique: true },
  shopName: { type: DataTypes.STRING(150) },
  city: { type: DataTypes.STRING(80) },
  area: { type: DataTypes.STRING(80) },
  customerType: { type: DataTypes.ENUM('retail', 'wholesale'), defaultValue: 'retail' },
  priceType: { type: DataTypes.ENUM('retail', 'wholesale'), defaultValue: 'retail' },
  taxNo: { type: DataTypes.STRING(30) },
  creditLimit: { type: DataTypes.DECIMAL(14, 2), defaultValue: 0 },
  creditDays: { type: DataTypes.INTEGER, defaultValue: 0 },
  openingBalance: { type: DataTypes.DECIMAL(14, 2), defaultValue: 0 },
  homeWarehouseId: { type: DataTypes.UUID, allowNull: true },
  salesmanUserId: { type: DataTypes.UUID, allowNull: true },
  isWalkIn: { type: DataTypes.BOOLEAN, defaultValue: false },
  isDailyBilling: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
}, {
  tableName: 'customers',
  freezeTableName: true,
  timestamps: true,
  underscored: false,
  timestamps: true,
});

module.exports = Customer;
