// Shared helpers for the multi-warehouse models (catalog, stock, purchase, sales, ...).
const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const T = {
  id: () => ({ type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true }),
  fk: (allowNull = false) => ({ type: DataTypes.UUID, allowNull }),
  money: (dflt = 0) => ({ type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: dflt }),
  qty: (dflt = 0) => ({ type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: dflt }),
  cost: (dflt = 0) => ({ type: DataTypes.DECIMAL(14, 4), allowNull: false, defaultValue: dflt }),
  pct: (dflt = 0) => ({ type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: dflt }),
  str: (len = 255, allowNull = true) => ({ type: DataTypes.STRING(len), allowNull }),
  text: () => ({ type: DataTypes.TEXT }),
  bool: (dflt = false) => ({ type: DataTypes.BOOLEAN, allowNull: false, defaultValue: dflt }),
  int: (dflt = 0) => ({ type: DataTypes.INTEGER, allowNull: false, defaultValue: dflt }),
  date: (allowNull = true) => ({ type: DataTypes.DATE, allowNull }),
  dateOnly: (allowNull = true) => ({ type: DataTypes.DATEONLY, allowNull }),
  enum: (values, dflt) => ({ type: DataTypes.ENUM(...values), allowNull: false, ...(dflt !== undefined ? { defaultValue: dflt } : {}) }),
  // MariaDB stores JSON as text and hands it back as a string; parse on read so callers always get the value.
  json: (field) => ({ type: DataTypes.JSON, allowNull: true, get() { return parseJson(this.getDataValue(field)); } }),
};

function parseJson(v) {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return v; }
}

function define(name, tableName, attrs, options = {}) {
  return sequelize.define(name, { id: T.id(), ...attrs }, {
    tableName, freezeTableName: true, timestamps: true, ...options,
  });
}

// Standard header fields of a warehouse document (docNo is unique per warehouse).
const docFields = () => ({
  docNo: T.str(30, false),
  warehouseId: T.fk(),
  createdBy: T.fk(true),
});
const docIndexes = (extra = []) => [{ unique: true, fields: ['warehouseId', 'docNo'] }, { fields: ['warehouseId', 'createdAt'] }, ...extra];

// Standard item-line quantity fields: qty entered in a unit, stored in pieces.
const lineQty = () => ({
  variantId: T.fk(),
  unitId: T.fk(),
  factor: { type: DataTypes.DECIMAL(12, 3), allowNull: false, defaultValue: 1 },
  qty: T.qty(),
  qtyPcs: T.qty(),
});

module.exports = { parseJson, T, define, docFields, docIndexes, lineQty, DataTypes, sequelize };
