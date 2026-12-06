// Item form update: item type is free text (owner can add new types), each size keeps a purchase price per piece.
// Supplier: company name, second phone and notes. Stock adjustment by physical count (system / physical qty,
// gain and loss at purchase cost, reason per line).
const additiveSync = require('../db/additiveSync');

module.exports = {
  async up(queryInterface) {
    const m = require('../models');
    const qi = queryInterface || m.sequelize.getQueryInterface();
    const { DataTypes } = require('sequelize');
    await qi.changeColumn('products', 'itemType', { type: DataTypes.STRING(40), allowNull: true });
    await additiveSync(m.sequelize, [m.ProductVariant, m.Supplier, m.StockAdjustment, m.StockAdjustmentItem]);
  },
  async down() {},
};
