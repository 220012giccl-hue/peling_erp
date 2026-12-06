// The remaining reports from Multi-Warehouse-Plan §10.2. Each is a plain SQL query over
// saved entries, scoped to the sidebar warehouse and (where it applies) the date range.
// Mounted at /api/analytics/reports/<key>.
const express = require('express');
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const { handle, protect, fail } = require('../utils/http');
const dates = require('../utils/dates');
const router = express.Router();

router.use(auth, warehouseScope);

const q = (sql, replacements) => sequelize.query(sql, { replacements: dates.utcParams(replacements), type: QueryTypes.SELECT });

function scope(req, alias, field = 'warehouseId') {
  const ids = req.scope.warehouseId ? [req.scope.warehouseId] : req.scope.warehouseIds;
  return ids ? { clause: ` AND ${alias}.${field} IN (:wids)`, wids: ids } : { clause: '', wids: null };
}
function period(req) {
  const fromDay = req.query.from || dates.monthStart();
  const toDay = req.query.to || dates.today();
  return { from: dates.dayStart(fromDay), to: dates.dayEnd(toDay), fromDay, toDay };
}

const SALES_GROUP = {
  customer: { col: "COALESCE(i.customerName, c.name)", join: 'JOIN customers c ON c.id = i.customerId', label: 'customer' },
  salesman: { col: 'u.name', join: 'LEFT JOIN users u ON u.id = i.salesmanUserId', label: 'salesman' },
  warehouse: { col: 'w.code', join: 'JOIN warehouses w ON w.id = i.warehouseId', label: 'warehouse' },
  type: { col: 'i.saleType', join: '', label: 'saleType' },
};

// Registry: key → { right, run(req) }
const REPORTS = {
  // ---- sales ----
  'sales-summary': { right: 'report.sales', run: async (req) => {
    const g = SALES_GROUP[req.query.by] || SALES_GROUP.customer;
    const { from, to } = period(req); const s = scope(req, 'i');
    return q(`SELECT ${g.col} AS ${g.label}, COUNT(*) invoices, SUM(i.grandTotal - i.returnedAmount) salesBooked, SUM(i.receivedAmount) received, SUM(i.dueAmount) due,
        SUM(i.subTotal - i.discountTotal + i.extraCharges - i.costTotal - i.returnedAmount + i.returnedCost) profit
      FROM invoices i ${g.join} WHERE i.status='posted' AND i.invoiceDate BETWEEN :from AND :to ${s.clause}
      GROUP BY ${g.col} ORDER BY salesBooked DESC`, { from, to, wids: s.wids });
  } },
  'sales-by-product': { right: 'report.sales', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'i');
    return q(`SELECT p.name item, v.sizeLabel size, u.code unit, SUM(it.qty) qty, SUM(it.qtyPcs) qtyPcs, SUM(it.lineTotal) sales, COUNT(DISTINCT i.id) invoices
      FROM invoice_items it JOIN invoices i ON i.id = it.invoiceId JOIN product_variants v ON v.id = it.variantId JOIN products p ON p.id = v.productId LEFT JOIN units u ON u.id = it.unitId
      WHERE i.status='posted' AND i.invoiceDate BETWEEN :from AND :to ${s.clause} GROUP BY it.variantId, it.unitId, p.name, v.sizeLabel, u.code ORDER BY sales DESC`, { from, to, wids: s.wids });
  } },
  'cancelled-invoices': { right: 'report.sales', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'i');
    return q(`SELECT i.docNo, i.invoiceDate, i.cancelledAt, w.code warehouse, COALESCE(i.customerName, c.name) customer, i.grandTotal, i.cancelReason, u.name cancelledBy
      FROM invoices i JOIN customers c ON c.id = i.customerId JOIN warehouses w ON w.id = i.warehouseId LEFT JOIN users u ON u.id = i.cancelledBy
      WHERE i.status='cancelled' AND i.cancelledAt BETWEEN :from AND :to ${s.clause} ORDER BY i.cancelledAt DESC`, { from, to, wids: s.wids });
  } },
  'pending-deliveries': { right: 'report.sales', run: async (req) => {
    const s = scope(req, 'i');
    return q(`SELECT i.docNo, i.invoiceDate, w.code warehouse, c.name customer, c.phone, i.deliveryStatus, i.grandTotal,
        SUM(it.qtyPcs - it.deliveredQtyPcs - it.returnedQtyPcs) pcsPending
      FROM invoices i JOIN invoice_items it ON it.invoiceId = i.id JOIN customers c ON c.id = i.customerId JOIN warehouses w ON w.id = i.warehouseId
      WHERE i.status='posted' AND i.saleType='wholesale' AND i.deliveryStatus <> 'delivered' ${s.clause}
      GROUP BY i.id, i.docNo, i.invoiceDate, w.code, c.name, c.phone, i.deliveryStatus, i.grandTotal HAVING pcsPending > 0 ORDER BY i.invoiceDate`, { wids: s.wids });
  } },
  // ---- profit ----
  'profit-summary': { right: 'report.profit', run: async (req) => {
    const g = SALES_GROUP[req.query.by] || SALES_GROUP.warehouse;
    const { from, to } = period(req); const s = scope(req, 'i');
    return q(`SELECT ${g.col} AS ${g.label}, COUNT(*) invoices, SUM(i.subTotal - i.discountTotal + i.extraCharges - i.returnedAmount) sales, SUM(i.costTotal - i.returnedCost) cost,
        SUM(i.subTotal - i.discountTotal + i.extraCharges - i.costTotal - i.returnedAmount + i.returnedCost) profit,
        ROUND(100 * SUM(i.subTotal - i.discountTotal + i.extraCharges - i.costTotal - i.returnedAmount + i.returnedCost) / NULLIF(SUM(i.subTotal - i.discountTotal + i.extraCharges - i.returnedAmount), 0), 2) marginPercent
      FROM invoices i ${g.join} WHERE i.status='posted' AND i.invoiceDate BETWEEN :from AND :to ${s.clause} GROUP BY ${g.col} ORDER BY profit DESC`, { from, to, wids: s.wids });
  } },
  'profit-by-invoice': { right: 'report.profit', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'i');
    return q(`SELECT i.docNo, i.invoiceDate, i.saleType, w.code warehouse, COALESCE(i.customerName, c.name) customer, u.name salesman,
        (i.subTotal - i.discountTotal + i.extraCharges - i.returnedAmount) sales, (i.costTotal - i.returnedCost) cost, (i.subTotal - i.discountTotal + i.extraCharges - i.costTotal - i.returnedAmount + i.returnedCost) profit
      FROM invoices i JOIN customers c ON c.id = i.customerId JOIN warehouses w ON w.id = i.warehouseId LEFT JOIN users u ON u.id = i.salesmanUserId
      WHERE i.status='posted' AND i.invoiceDate BETWEEN :from AND :to ${s.clause} ORDER BY i.invoiceDate`, { from, to, wids: s.wids });
  } },
  'below-cost-sales': { right: 'report.profit', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'i');
    return q(`SELECT i.docNo, i.invoiceDate, w.code warehouse, u.name salesman, p.name item, v.sizeLabel size, it.qtyPcs,
        ROUND((it.lineTotal - it.taxAmount) / it.qtyPcs, 2) netPerPc, it.unitCost costPerPc, ROUND(it.lineTotal - it.taxAmount - it.qtyPcs * it.unitCost, 2) loss, it.priceSource
      FROM invoice_items it JOIN invoices i ON i.id = it.invoiceId JOIN product_variants v ON v.id = it.variantId JOIN products p ON p.id = v.productId
      JOIN warehouses w ON w.id = i.warehouseId LEFT JOIN users u ON u.id = i.salesmanUserId
      WHERE i.status='posted' AND it.unitCost > 0 AND (it.lineTotal - it.taxAmount) / it.qtyPcs < it.unitCost AND i.invoiceDate BETWEEN :from AND :to ${s.clause}
      ORDER BY loss`, { from, to, wids: s.wids });
  } },
  // ---- purchases ----
  'purchase-summary': { right: 'report.purchase', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'b');
    if (req.query.by === 'product') {
      return q(`SELECT p.name item, v.sizeLabel size, u.code unit, SUM(it.qty) qty, SUM(it.qtyPcs) qtyPcs, SUM(it.lineTotal) amount, ROUND(SUM(it.lineTotal - it.taxAmount) / NULLIF(SUM(it.qtyPcs), 0), 2) avgCostPerPc
        FROM purchase_bill_items it JOIN purchase_bills b ON b.id = it.purchaseBillId JOIN product_variants v ON v.id = it.variantId JOIN products p ON p.id = v.productId LEFT JOIN units u ON u.id = it.unitId
        WHERE b.status='posted' AND b.billDate BETWEEN :from AND :to ${s.clause} GROUP BY it.variantId, it.unitId, p.name, v.sizeLabel, u.code ORDER BY amount DESC`, { from, to, wids: s.wids });
    }
    return q(`SELECT sp.name supplier, COUNT(*) bills, SUM(b.grandTotal) amount, SUM(b.paidAmount) paid, SUM(b.dueAmount) due
      FROM purchase_bills b JOIN suppliers sp ON sp.id = b.supplierId WHERE b.status='posted' AND b.billDate BETWEEN :from AND :to ${s.clause}
      GROUP BY sp.id, sp.name ORDER BY amount DESC`, { from, to, wids: s.wids });
  } },
  'open-purchase-orders': { right: 'report.purchase', run: async (req) => {
    const s = scope(req, 'o', 'deliveryWarehouseId');
    return q(`SELECT o.docNo, o.orderDate, o.expectedDate, w.code deliverTo, sp.name supplier, o.status, o.grandTotal,
        SUM(oi.qtyPcs) orderedPcs, SUM(oi.receivedQtyPcs) receivedPcs, SUM(oi.qtyPcs - oi.receivedQtyPcs) pendingPcs
      FROM purchase_orders o JOIN purchase_order_items oi ON oi.purchaseOrderId = o.id JOIN suppliers sp ON sp.id = o.supplierId JOIN warehouses w ON w.id = o.deliveryWarehouseId
      WHERE o.status IN ('pending_approval','approved','partially_received') ${s.clause}
      GROUP BY o.id, o.docNo, o.orderDate, o.expectedDate, w.code, sp.name, o.status, o.grandTotal ORDER BY o.orderDate`, { wids: s.wids });
  } },
  'unbilled-grns': { right: 'report.purchase', run: async (req) => {
    const s = scope(req, 'g');
    return q(`SELECT g.docNo, g.receivedAt, w.code warehouse, sp.name supplier, g.supplierChallanNo, SUM(gi.acceptedQtyPcs * gi.unitCostPcs) value, DATEDIFF(NOW(), g.receivedAt) daysOld
      FROM goods_receipts g JOIN goods_receipt_items gi ON gi.goodsReceiptId = g.id JOIN suppliers sp ON sp.id = g.supplierId JOIN warehouses w ON w.id = g.warehouseId
      WHERE g.status='approved' AND g.billed = 0 ${s.clause} GROUP BY g.id, g.docNo, g.receivedAt, w.code, sp.name, g.supplierChallanNo ORDER BY g.receivedAt`, { wids: s.wids });
  } },
  'bill-rate-differences': { right: 'report.purchase', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'b');
    return q(`SELECT b.docNo, b.billDate, b.supplierBillNo, sp.name supplier, b.matchStatus, p.name item, v.sizeLabel size, it.qty, it.poRate, it.rate billRate,
        ROUND(it.rate - it.poRate, 2) difference, ROUND(100 * (it.rate - it.poRate) / NULLIF(it.poRate, 0), 2) differencePercent
      FROM purchase_bill_items it JOIN purchase_bills b ON b.id = it.purchaseBillId JOIN suppliers sp ON sp.id = b.supplierId JOIN product_variants v ON v.id = it.variantId JOIN products p ON p.id = v.productId
      WHERE it.poRate > 0 AND it.rate <> it.poRate AND b.billDate BETWEEN :from AND :to ${s.clause} ORDER BY b.billDate DESC`, { from, to, wids: s.wids });
  } },
  // ---- stock ----
  'low-stock': { right: 'report.stock', run: async (req) => {
    const s = scope(req, 's');
    return q(`SELECT w.code warehouse, p.name item, v.sizeLabel size, v.sku, s.qty, COALESCE(s.minStock, v.minStock) minStock, COALESCE(s.reorderQty, v.reorderQty) reorderQty, s.lastPurchaseCost
      FROM warehouse_stock s JOIN warehouses w ON w.id = s.warehouseId JOIN product_variants v ON v.id = s.variantId JOIN products p ON p.id = v.productId
      WHERE COALESCE(s.minStock, v.minStock) > 0 AND s.qty <= COALESCE(s.minStock, v.minStock) ${s.clause} ORDER BY w.code, p.name`, { wids: s.wids });
  } },
  'slow-stock': { right: 'report.stock', run: async (req) => {
    const days = Math.max(parseInt(req.query.days, 10) || 60, 1); const s = scope(req, 's');
    return q(`SELECT w.code warehouse, p.name item, v.sizeLabel size, v.sku, s.qty, s.avgCost, (s.qty * s.avgCost) stockValue,
        (SELECT MAX(m.movedAt) FROM stock_movements m WHERE m.warehouseId = s.warehouseId AND m.variantId = s.variantId AND m.refType = 'sale') lastSale
      FROM warehouse_stock s JOIN warehouses w ON w.id = s.warehouseId JOIN product_variants v ON v.id = s.variantId JOIN products p ON p.id = v.productId
      WHERE s.qty > 0 ${s.clause} HAVING lastSale IS NULL OR lastSale < DATE_SUB(NOW(), INTERVAL :days DAY) ORDER BY stockValue DESC`, { wids: s.wids, days });
  } },
  'in-transit': { right: 'report.stock', run: async (req) => {
    const ids = req.scope.warehouseId ? [req.scope.warehouseId] : req.scope.warehouseIds;
    return q(`SELECT t.docNo, t.dispatchedAt, DATEDIFF(NOW(), t.dispatchedAt) daysOnRoad, f.code fromWarehouse, tw.code toWarehouse, t.vehicleNo, t.driverName,
        SUM(ti.sentQtyPcs) pcs, SUM(ti.sentQtyPcs * ti.unitCost) value
      FROM stock_transfers t JOIN stock_transfer_items ti ON ti.transferId = t.id JOIN warehouses f ON f.id = t.warehouseId JOIN warehouses tw ON tw.id = t.toWarehouseId
      WHERE t.status = 'dispatched' ${ids ? 'AND (t.warehouseId IN (:wids) OR t.toWarehouseId IN (:wids))' : ''}
      GROUP BY t.id, t.docNo, t.dispatchedAt, f.code, tw.code, t.vehicleNo, t.driverName ORDER BY t.dispatchedAt`, { wids: ids });
  } },
  'stock-adjustments': { right: 'report.stock', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'a');
    return q(`SELECT a.docNo, a.date, w.code warehouse, 'adjustment' kind, a.reason, a.status, a.totalValue value, u.name requestedBy, ap.name approvedBy
        FROM stock_adjustments a JOIN warehouses w ON w.id = a.warehouseId LEFT JOIN users u ON u.id = a.createdBy LEFT JOIN users ap ON ap.id = a.approvedBy
        WHERE a.date BETWEEN :from AND :to ${s.clause}
      UNION ALL
      SELECT c.docNo, c.date, w.code, 'count', NULL, c.status, (SELECT SUM(ci.diffValue) FROM stock_count_items ci WHERE ci.countId = c.id), u.name, ap.name
        FROM stock_counts c JOIN warehouses w ON w.id = c.warehouseId LEFT JOIN users u ON u.id = c.createdBy LEFT JOIN users ap ON ap.id = c.approvedBy
        WHERE c.date BETWEEN :from AND :to ${s.clause.replace('a.', 'c.')}
      ORDER BY date DESC`, { from, to, wids: s.wids });
  } },
  // ---- transfers ----
  'transfer-register': { right: 'report.stock', run: async (req) => {
    const { from, to } = period(req); const ids = req.scope.warehouseId ? [req.scope.warehouseId] : req.scope.warehouseIds;
    return q(`SELECT t.docNo, t.requestedAt, t.dispatchedAt, t.receivedAt, f.code fromWarehouse, tw.code toWarehouse, t.status, t.vehicleNo,
        SUM(ti.sentQtyPcs) sentPcs, SUM(ti.receivedQtyPcs) receivedPcs, SUM(ti.shortQtyPcs) shortPcs, SUM(ti.damagedQtyPcs) damagedPcs, t.lossValue
      FROM stock_transfers t JOIN stock_transfer_items ti ON ti.transferId = t.id JOIN warehouses f ON f.id = t.warehouseId JOIN warehouses tw ON tw.id = t.toWarehouseId
      WHERE t.requestedAt BETWEEN :from AND :to ${ids ? 'AND (t.warehouseId IN (:wids) OR t.toWarehouseId IN (:wids))' : ''}
      GROUP BY t.id, t.docNo, t.requestedAt, t.dispatchedAt, t.receivedAt, f.code, tw.code, t.status, t.vehicleNo, t.lossValue ORDER BY t.requestedAt DESC`, { from, to, wids: ids });
  } },
  // ---- gate ----
  'overdue-returnables': { right: 'report.gatepass', run: async (req) => {
    const s = scope(req, 'g');
    return q(`SELECT g.docNo, g.issuedAt, g.expectedReturnDate, DATEDIFF(NOW(), g.expectedReturnDate) daysOverdue, w.code warehouse, g.partyName, g.remarks,
        SUM(gi.qtyPcs) outPcs, SUM(gi.returnedQtyPcs) backPcs, SUM(gi.qtyPcs - gi.returnedQtyPcs) stillOutPcs
      FROM gate_passes g JOIN gate_pass_items gi ON gi.gatePassId = g.id JOIN warehouses w ON w.id = g.warehouseId
      WHERE g.type='returnable_out' AND g.status='verified' AND g.expectedReturnDate < ${dates.sqlToday} ${s.clause}
      GROUP BY g.id, g.docNo, g.issuedAt, g.expectedReturnDate, w.code, g.partyName, g.remarks ORDER BY g.expectedReturnDate`, { wids: s.wids });
  } },
  'rejected-gate-passes': { right: 'report.gatepass', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'g');
    return q(`SELECT g.docNo, g.issuedAt, g.verifiedAt rejectedAt, w.code warehouse, g.type, g.refNo, g.partyName, g.vehicleNo, g.rejectReason, i.name issuedBy, v.name rejectedBy
      FROM gate_passes g JOIN warehouses w ON w.id = g.warehouseId LEFT JOIN users i ON i.id = g.issuedBy LEFT JOIN users v ON v.id = g.verifiedBy
      WHERE g.status='rejected' AND g.issuedAt BETWEEN :from AND :to ${s.clause} ORDER BY g.verifiedAt DESC`, { from, to, wids: s.wids });
  } },
  'gate-by-vehicle': { right: 'report.gatepass', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'g');
    return q(`SELECT g.vehicleNo, COUNT(*) passes, SUM(g.direction='out') outPasses, SUM(g.direction='in') inPasses, MIN(g.issuedAt) firstSeen, MAX(g.issuedAt) lastSeen
      FROM gate_passes g WHERE g.vehicleNo IS NOT NULL AND g.vehicleNo <> '' AND g.issuedAt BETWEEN :from AND :to ${s.clause} GROUP BY g.vehicleNo ORDER BY passes DESC`, { from, to, wids: s.wids });
  } },
  // ---- parties ----
  'credit-limit-breaches': { right: 'report.party', run: async (req) => {
    const s = scope(req, 'l');
    return q(`SELECT c.code, c.name, c.phone, c.creditLimit, c.creditDays, COALESCE(SUM(l.debit - l.credit), 0) balance, COALESCE(SUM(l.debit - l.credit), 0) - c.creditLimit overBy,
        (SELECT COUNT(*) FROM invoices i WHERE i.customerId = c.id AND i.status='posted' AND i.dueAmount > 0 AND i.dueDate < ${dates.sqlToday}) overdueInvoices
      FROM customers c LEFT JOIN party_ledger l ON l.partyType='customer' AND l.partyId = c.id ${s.clause.replace(' AND ', ' AND ')}
      WHERE c.isWalkIn = 0 GROUP BY c.id, c.code, c.name, c.phone, c.creditLimit, c.creditDays
      HAVING (c.creditLimit > 0 AND balance > c.creditLimit) OR overdueInvoices > 0 ORDER BY overBy DESC`, { wids: s.wids });
  } },
  // ---- cash ----
  'day-close': { right: 'report.cash', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'cs');
    return q(`SELECT w.code warehouse, u.name cashier, cs.openedAt, cs.closedAt, cs.openingCash, cs.expectedCash, cs.countedCash, cs.difference, cs.status, cs.notes
      FROM counter_sessions cs JOIN warehouses w ON w.id = cs.warehouseId LEFT JOIN users u ON u.id = cs.userId
      WHERE cs.openedAt BETWEEN :from AND :to ${s.clause} ORDER BY cs.openedAt DESC`, { from, to, wids: s.wids });
  } },
  // ---- control ----
  'audit-log': { right: 'audit.view', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'a');
    // Plain words: what was done ("Create", "Deactivate") and on what (document no. or name), not ids.
    const rows = await q(`SELECT a.createdAt, u.name user, w.code warehouse, a.module, a.action, a.recordType,
        COALESCE(JSON_UNQUOTE(JSON_EXTRACT(a.newValue, '$.docNo')), JSON_UNQUOTE(JSON_EXTRACT(a.newValue, '$.name')), JSON_UNQUOTE(JSON_EXTRACT(a.newValue, '$.code')),
          ru.name, rw.name, rp.name, rc.name, rs.name) record, a.ip
      FROM audit_logs a LEFT JOIN users u ON u.id = a.userId LEFT JOIN warehouses w ON w.id = a.warehouseId
        LEFT JOIN users ru ON a.recordType = 'user' AND ru.id = a.recordId
        LEFT JOIN warehouses rw ON a.recordType = 'warehouse' AND rw.id = a.recordId
        LEFT JOIN products rp ON a.recordType = 'product' AND rp.id = a.recordId
        LEFT JOIN customers rc ON a.recordType IN ('customer', 'party') AND rc.id = a.recordId
        LEFT JOIN suppliers rs ON a.recordType = 'supplier' AND rs.id = a.recordId
      WHERE a.createdAt BETWEEN :from AND :to ${req.user.isOwner ? '' : 'AND (u.id IS NULL OR u.isOwner = 0)'} ${s.clause.replace('AND a.warehouseId IN (:wids)', 'AND (a.warehouseId IN (:wids) OR a.warehouseId IS NULL)')} ORDER BY a.createdAt DESC LIMIT 2000`, { from, to, wids: s.wids });
    const words = (v) => String(v || '').replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
    return rows.map(r => ({ ...r, module: words(r.module), action: words(r.action), recordType: words(r.recordType), record: r.record || '' }));
  } },
  'price-history': { right: 'price.view', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'vp');
    return q(`SELECT vp.effectiveFrom changedAt, vp.effectiveTo validUntil, p.name item, v.sizeLabel size, un.code unit, vp.priceType, COALESCE(w.code, 'common') warehouse, vp.price, u.name setBy
      FROM variant_prices vp JOIN product_variants v ON v.id = vp.variantId JOIN products p ON p.id = v.productId JOIN units un ON un.id = vp.unitId
      LEFT JOIN warehouses w ON w.id = vp.warehouseId LEFT JOIN users u ON u.id = vp.setBy
      WHERE vp.effectiveFrom BETWEEN :from AND :to ${s.clause.replace('AND vp.warehouseId IN (:wids)', 'AND (vp.warehouseId IN (:wids) OR vp.warehouseId IS NULL)')} ORDER BY vp.effectiveFrom DESC`, { from, to, wids: s.wids });
  } },
  'approvals-log': { right: 'approval.view', run: async (req) => {
    const { from, to } = period(req); const s = scope(req, 'a');
    return q(`SELECT a.requestedAt, a.decidedAt, w.code warehouse, a.type, a.amount, a.status, r.name requestedBy, d.name decidedBy, a.comment,
        JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.docNo')) docNo, JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.reason')) reason
      FROM approvals a LEFT JOIN warehouses w ON w.id = a.warehouseId LEFT JOIN users r ON r.id = a.requestedBy LEFT JOIN users d ON d.id = a.decidedBy
      WHERE a.requestedAt BETWEEN :from AND :to ${s.clause} ORDER BY a.requestedAt DESC`, { from, to, wids: s.wids });
  } },
};

router.get('/:key', async (req, res, next) => {
  const rep = REPORTS[req.params.key];
  if (!rep) return next();
  return permit(rep.right)(req, res, () => handle(async () => protect(req, await rep.run(req)))(req, res));
});

module.exports = router;
module.exports.keys = Object.keys(REPORTS);
