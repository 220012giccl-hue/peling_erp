// Daily consistency check (Multi-Warehouse-Plan §4.2): stock on hand must equal the sum of
// its movements, reserved/in-transit must not be negative, and invoice dues must match
// posted receipts. Returns a list of problems; empty = all good.
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../models');

async function run() {
  const q = (sql) => sequelize.query(sql, { type: QueryTypes.SELECT });
  const problems = [];

  const stock = await q(`
    SELECT w.code warehouse, p.name item, v.sizeLabel size, v.sku, s.qty, s.reservedQty, s.inTransitQty,
           COALESCE((SELECT SUM(m.qtyIn - m.qtyOut) FROM stock_movements m WHERE m.warehouseId = s.warehouseId AND m.variantId = s.variantId), 0) moved
    FROM warehouse_stock s JOIN warehouses w ON w.id = s.warehouseId JOIN product_variants v ON v.id = s.variantId JOIN products p ON p.id = v.productId`);
  for (const r of stock) {
    const diff = Math.round((Number(r.qty) - Number(r.moved)) * 1000) / 1000;
    if (diff !== 0) problems.push({ type: 'stock_mismatch', warehouse: r.warehouse, item: `${r.item} ${r.size}`, sku: r.sku, stock: Number(r.qty), movements: Number(r.moved), diff });
    if (Number(r.qty) < 0) problems.push({ type: 'negative_stock', warehouse: r.warehouse, item: `${r.item} ${r.size}`, sku: r.sku, stock: Number(r.qty) });
    if (Number(r.reservedQty) < 0 || Number(r.inTransitQty) < 0) problems.push({ type: 'negative_reserved_or_transit', warehouse: r.warehouse, item: `${r.item} ${r.size}`, sku: r.sku, reserved: Number(r.reservedQty), inTransit: Number(r.inTransitQty) });
  }

  // Reserved must equal confirmed-but-not-invoiced order quantities.
  const reserved = await q(`
    SELECT s.warehouseId, s.variantId, w.code warehouse, v.sku, s.reservedQty,
           COALESCE((SELECT SUM(oi.qtyPcs - oi.invoicedQtyPcs) FROM sale_order_items oi JOIN sale_orders o ON o.id = oi.saleOrderId
                     WHERE o.warehouseId = s.warehouseId AND oi.variantId = s.variantId AND o.status IN ('confirmed','partially_invoiced')), 0) expected
    FROM warehouse_stock s JOIN warehouses w ON w.id = s.warehouseId JOIN product_variants v ON v.id = s.variantId`);
  for (const r of reserved) {
    if (Math.abs(Number(r.reservedQty) - Number(r.expected)) > 0.0005) problems.push({ type: 'reserved_mismatch', warehouse: r.warehouse, sku: r.sku, reserved: Number(r.reservedQty), expectedFromOrders: Number(r.expected) });
  }

  // Invoice received/due must match posted receipt allocations.
  const invoices = await q(`
    SELECT i.docNo, i.grandTotal, i.returnedAmount, i.refundedAmount, i.receivedAmount, i.dueAmount,
           COALESCE((SELECT SUM(a.amount) FROM receipt_allocations a JOIN customer_receipts r ON r.id = a.receiptId WHERE a.invoiceId = i.id AND r.status = 'posted'), 0) allocated
    FROM invoices i WHERE i.status = 'posted'`);
  for (const r of invoices) {
    if (Math.abs(Number(r.receivedAmount) - Number(r.allocated)) > 0.005) problems.push({ type: 'invoice_received_mismatch', invoice: r.docNo, received: Number(r.receivedAmount), postedReceipts: Number(r.allocated) });
    const expectedDue = Math.max(Number(r.grandTotal) - Number(r.returnedAmount) - Number(r.receivedAmount) + Number(r.refundedAmount), 0);
    if (Math.abs(expectedDue - Number(r.dueAmount)) > 0.005) problems.push({ type: 'invoice_due_mismatch', invoice: r.docNo, grandTotal: Number(r.grandTotal), returned: Number(r.returnedAmount), received: Number(r.receivedAmount), refunded: Number(r.refundedAmount), due: Number(r.dueAmount), expectedDue });
  }

  // Purchase bills likewise.
  const bills = await q(`
    SELECT b.docNo, b.grandTotal, b.paidAmount, b.dueAmount,
           COALESCE((SELECT SUM(a.amount) FROM supplier_payment_allocations a JOIN supplier_payments p ON p.id = a.supplierPaymentId WHERE a.purchaseBillId = b.id AND p.status = 'posted'), 0) allocated
    FROM purchase_bills b WHERE b.status = 'posted'`);
  for (const r of bills) {
    if (Math.abs(Number(r.paidAmount) - Number(r.allocated)) > 0.005) problems.push({ type: 'bill_paid_mismatch', bill: r.docNo, paid: Number(r.paidAmount), postedPayments: Number(r.allocated) });
  }

  return { checkedAt: new Date(), stockRows: stock.length, invoices: invoices.length, bills: bills.length, problems };
}

module.exports = { run };
