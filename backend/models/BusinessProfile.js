const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const BusinessProfile = sequelize.define('BusinessProfile', {
  id: { type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true },
  name: { type: DataTypes.STRING(150), allowNull: false },
  legalName: { type: DataTypes.STRING(150) },
  ntn: { type: DataTypes.STRING(30) },
  strn: { type: DataTypes.STRING(30) },
  phone: { type: DataTypes.STRING(50) },
  email: { type: DataTypes.STRING(120) },
  address: { type: DataTypes.TEXT },
  logoUrl: { type: DataTypes.STRING(255) },
  currency: { type: DataTypes.STRING(3), defaultValue: 'PKR' },
}, { tableName: 'business_profile', freezeTableName: true, timestamps: true });

module.exports = BusinessProfile;
