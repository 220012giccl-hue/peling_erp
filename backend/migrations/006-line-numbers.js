// Adds lineNo to invoice, quotation, sale order and gate pass lines so they print in the order entered.
// Older lines keep lineNo 0: their original order was never saved, so it cannot be rebuilt.
const additiveSync = require('../db/additiveSync');

module.exports = {
  async up() {
    const m = require('../models');
    await additiveSync(m.sequelize, [m.InvoiceItem, m.QuotationItem, m.SaleOrderItem, m.GatePassItem]);
  },
  async down() {},
};
