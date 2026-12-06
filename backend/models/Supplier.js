const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Supplier = sequelize.define('Supplier', {
  id: {
    type: DataTypes.UUID,
    defaultValue: uuidv7,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  contactPerson: {
    type: DataTypes.STRING,
  },
  email: {
    type: DataTypes.STRING,
  },
  phone: {
    type: DataTypes.STRING,
  },
  address: {
    type: DataTypes.TEXT,
  },
  category: {
    type: DataTypes.STRING, // e.g. "Pharmacy", "Groceries"
  },
  code: { type: DataTypes.STRING(20), allowNull: true, unique: true },
  city: { type: DataTypes.STRING(80) },
  companyName: { type: DataTypes.STRING(150) },
  phone2: { type: DataTypes.STRING(40) },
  notes: { type: DataTypes.TEXT },
  taxNo: { type: DataTypes.STRING(30) },
  paymentTermsDays: { type: DataTypes.INTEGER, defaultValue: 0 },
  openingBalance: { type: DataTypes.DECIMAL(14, 2), defaultValue: 0 },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
}, {
  tableName: 'suppliers',
  freezeTableName: true,
  timestamps: true,
  underscored: false,
  timestamps: true,
});

module.exports = Supplier;
