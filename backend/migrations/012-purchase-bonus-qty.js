// Bonus (free) quantity on purchase lines: goods_receipt_items.bonusQty, purchase_bill_items.bonusQty.
const additiveSync = require('../db/additiveSync');

module.exports = {
  async up() {
    const m = require('../models');
    await additiveSync(m.sequelize, [m.GoodsReceiptItem, m.PurchaseBillItem]);
  },
  async down() {},
};
