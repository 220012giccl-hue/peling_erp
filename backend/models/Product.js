const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const Product = sequelize.define('Product', {
  id: {
    type: DataTypes.UUID,
    defaultValue: uuidv7,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  sku: {
    type: DataTypes.STRING,
    unique: true,
  },
  price: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: false,
    defaultValue: 0,
  },
  costPrice: {
    type: DataTypes.DECIMAL(10, 2),
    defaultValue: 0,
  },
  stock: {
    type: DataTypes.INTEGER,
    defaultValue: 0,
  },
  categoryId: {
    type: DataTypes.UUID,
  },
  storeType: {
    type: DataTypes.ENUM('department'),
    defaultValue: 'department',
  },
  expiryDate: {
    type: DataTypes.DATEONLY,
  },
  manufacturer: {
    type: DataTypes.STRING,
  },
  // Multi-warehouse catalog (price/costPrice/stock above are legacy; real values live in
  // product_variants / variant_prices / warehouse_stock)
  code: { type: DataTypes.STRING(30), allowNull: true, unique: true },
  itemType: { type: DataTypes.STRING(40), allowNull: true }, // paneling, hardware or a type the owner adds
  brandId: { type: DataTypes.UUID, allowNull: true },
  material: { type: DataTypes.STRING(40) },
  designName: { type: DataTypes.STRING(80) },
  colour: { type: DataTypes.STRING(40) },
  finish: { type: DataTypes.STRING(40) },
  baseUnitId: { type: DataTypes.UUID, allowNull: true },
  taxRateId: { type: DataTypes.UUID, allowNull: true },
  description: { type: DataTypes.TEXT },
  imageUrl: { type: DataTypes.STRING(255) },
  isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
  isSample: { type: DataTypes.BOOLEAN, defaultValue: false },
}, {
  tableName: 'products',
  freezeTableName: true,
  timestamps: true,
  underscored: false,
  timestamps: true,
});

module.exports = Product;
