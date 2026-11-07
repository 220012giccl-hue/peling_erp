// Catalog, stock, purchase, sales, transfers, gate pass, cash and approvals.
// Also replaces the old purchase_orders / po_items (empty on the new database).
const additiveSync = require('../db/additiveSync');

module.exports = {
  async up(queryInterface) {
    const m = require('../models');
    const { sequelize } = m;
    const tables = (await queryInterface.showAllTables()).map(t => (typeof t === 'string' ? t : t.tableName));

    // Old purchase tables had a different shape. Replace them only when empty.
    for (const t of ['po_items', 'purchase_orders']) {
      if (!tables.includes(t)) continue;
      const [[{ n }]] = await sequelize.query(`SELECT COUNT(*) AS n FROM \`${t}\``);
      if (Number(n) > 0) throw new Error(`${t} has data; migrate it by hand before running 003`);
    }
    const [cols] = await sequelize.query("SHOW COLUMNS FROM `purchase_orders` LIKE 'docNo'").catch(() => [[]]);
    if (tables.includes('po_items')) await queryInterface.dropTable('po_items');
    if (tables.includes('purchase_orders') && !cols.length) await queryInterface.dropTable('purchase_orders');

    await additiveSync(sequelize, [
      // changed legacy tables
      m.Product, m.Category, m.Customer, m.Supplier, m.Expense,
      // new tables
      m.Unit, m.TaxRate, m.Brand, m.ProductVariant, m.VariantUnit, m.VariantPrice,
      m.WarehouseStock, m.StockMovement, m.StockAdjustment, m.StockAdjustmentItem, m.StockCount, m.StockCountItem,
      m.PurchaseOrder, m.PurchaseOrderItem, m.GoodsReceipt, m.GoodsReceiptItem, m.PurchaseBill, m.PurchaseBillItem,
      m.PurchaseReturn, m.PurchaseReturnItem, m.SupplierPayment, m.SupplierPaymentAllocation,
      m.Quotation, m.QuotationItem, m.SaleOrder, m.SaleOrderItem, m.Invoice, m.InvoiceItem,
      m.CustomerReceipt, m.ReceiptAllocation, m.SaleReturn, m.SaleReturnItem, m.CounterSession,
      m.StockTransfer, m.StockTransferItem, m.GatePass, m.GatePassItem,
      m.PartyLedger, m.CashAccount, m.CashBook, m.ExpenseCategory, m.Approval, m.PrintPreference,
    ]);
  },
  async down() {
    throw new Error('Not reversible; restore from backup.');
  },
};
