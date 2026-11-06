const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Warehouse = sequelize.define('Warehouse', {
  id: { type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true },
  code: { type: DataTypes.STRING(10), allowNull: false, unique: true },
  name: { type: DataTypes.STRING(120), allowNull: false },
  type: { type: DataTypes.ENUM('warehouse', 'shop', 'both'), allowNull: false, defaultValue: 'both' },
  isHeadOffice: { type: DataTypes.BOOLEAN, defaultValue: false },
  canSell: { type: DataTypes.BOOLEAN, defaultValue: true },
  canPurchase: { type: DataTypes.BOOLEAN, defaultValue: true },
  saleRetail: { type: DataTypes.BOOLEAN, defaultValue: true },
  saleWholesale: { type: DataTypes.BOOLEAN, defaultValue: true },
  allowNegativeStock: { type: DataTypes.BOOLEAN, defaultValue: false },
  address: { type: DataTypes.TEXT },
  city: { type: DataTypes.STRING(80) },
  phone: { type: DataTypes.STRING(40) },
  headUserId: { type: DataTypes.UUID, allowNull: true }, // main person of the warehouse
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
}, { tableName: 'warehouses', freezeTableName: true, timestamps: true });

module.exports = Warehouse;
