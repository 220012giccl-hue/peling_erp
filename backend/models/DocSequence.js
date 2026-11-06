const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const DocSequence = sequelize.define('DocSequence', {
  id: { type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true },
  warehouseId: { type: DataTypes.UUID, allowNull: false },
  docType: { type: DataTypes.STRING(20), allowNull: false },
  prefix: { type: DataTypes.STRING(20), allowNull: false },
  nextNo: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  padding: { type: DataTypes.INTEGER, defaultValue: 6 },
}, {
  tableName: 'doc_sequences', freezeTableName: true, timestamps: true,
  indexes: [{ unique: true, fields: ['warehouseId', 'docType'] }],
});

module.exports = DocSequence;
