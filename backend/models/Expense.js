const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Expense = sequelize.define('Expense', {
  id: {
    type: DataTypes.UUID,
    defaultValue: uuidv7,
    primaryKey: true,
  },
  category: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  amount: {
    type: DataTypes.DECIMAL(12, 2),
    allowNull: false,
  },
  description: {
    type: DataTypes.TEXT,
  },
  date: {
    type: DataTypes.DATEONLY,
  },
  status: {
    type: DataTypes.ENUM('pending', 'approved', 'rejected'),
    defaultValue: 'pending',
  },
  userId: {
    type: DataTypes.UUID,
  },
  docNo: { type: DataTypes.STRING(30), allowNull: true },
  warehouseId: { type: DataTypes.UUID, allowNull: true },
  categoryId: { type: DataTypes.UUID, allowNull: true },
  cashAccountId: { type: DataTypes.UUID, allowNull: true },
  taxAmount: { type: DataTypes.DECIMAL(14, 2), defaultValue: 0 },
  supplierId: { type: DataTypes.UUID, allowNull: true },
  goodsReceiptId: { type: DataTypes.UUID, allowNull: true },
  approvedBy: { type: DataTypes.UUID, allowNull: true },
  approvedAt: { type: DataTypes.DATE, allowNull: true },
}, {
  tableName: 'expenses',
  freezeTableName: true,
  timestamps: true,
  underscored: false,
  timestamps: true,
});

module.exports = Expense;
