// Owner/branch dashboard and reports. Revenue = posted receipts (D14); sales booked and
// credit outstanding are shown next to it. Every figure is a sum of saved entries.
const express = require('express');
const { QueryTypes } = require('sequelize');
const { sequelize, Warehouse } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const { handle, protect } = require('../utils/http');
const dates = require('../utils/dates');
const router = express.Router();

router.use(auth, warehouseScope);

const q = (sql, replacements) => sequelize.query(sql, { replacements: dates.utcParams(replacements), type: QueryTypes.SELECT });
const n = (v) => Math.round(Number(v || 0) * 100) / 100;

function scope(req, alias) {
  const ids = req.scope.warehouseId ? [req.scope.warehouseId] : req.scope.warehouseIds;
  return ids ? { clause: ` AND ${alias}.warehouseId IN (:wids)`, wids: ids } : { clause: '', wids: null };
}

function period(req) {
  const fromDay = req.query.from || dates.monthStart();
  const toDay = req.query.to || dates.today();
  return { from: dates.dayStart(fromDay), to: dates.dayEnd(toDay), fromDay, toDay };
}

// ---------------- dashboard ----------------
router.get('/dashboard', permit.any(['dashboard.view', 'dashboard.all']), handle(async (req) => {
  const { from, to, fromDay, toDay } = period(req);
  const today = dates.dayStart(dates.today());
  const s = (a) => scope(req, a);
  const r = (a, extra = {}) => ({ from, to, today, wids: s(a).wids, ...extra });

  const booked = await q(`SELECT i.warehouseId, i.saleType, COUNT(*) cnt, SUM(i.grandTotal - i.returnedAmount) total,
      SUM(i.subTotal - i.discountTotal + i.extraCharges - i.costTotal - i.returnedAmount + i.returnedCost) profit,
      SUM(CASE WHEN i.invoiceDate >= :today THEN i.grandTotal - i.returnedAmount ELSE 0 END) todayTotal
    FROM invoices i WHERE i.status='posted' AND i.invoiceDate BETWEEN :from AND :to ${s('i').clause}
    GROUP BY i.warehouseId, i.saleType`, r('i'));

  const received = await q(`SELECT r.warehouseId, i.saleType, SUM(a.amount) total,
      SUM(CASE WHEN r.postedAt >= :today THEN a.amount ELSE 0 END) todayTotal,
      SUM(a.amount * (i.subTotal - i.discountTotal + i.extraCharges - i.costTotal - i.returnedAmount + i.returnedCost) / NULLIF(i.grandTotal - i.returnedAmount, 0)) realisedProfit
    FROM receipt_allocations a JOIN customer_receipts r ON r.id=a.receiptId JOIN invoices i ON i.id=a.invoiceId
    WHERE r.status='posted' AND r.postedAt BETWEEN :from AND :to ${s('r').clause}
    GROUP BY r.warehouseId, i.saleType`, r('r'));

  const refunds = await q(`SELECT c.warehouseId, SUM(c.amount) total, SUM(CASE WHEN c.entryDate >= :today THEN c.amount ELSE 0 END) todayTotal FROM cash_book c WHERE c.refType='refund' AND c.entryDate BETWEEN :from AND :to ${s('c').clause} GROUP BY c.warehouseId`, r('c'));
  const credit = await q(`SELECT i.warehouseId, SUM(i.dueAmount) total, COUNT(*) cnt FROM invoices i WHERE i.status='posted' AND i.dueAmount > 0 ${s('i').clause} GROUP BY i.warehouseId`, r('i'));
  const stock = await q(`SELECT w.warehouseId, SUM(w.qty * w.avgCost) value, SUM(CASE WHEN COALESCE(w.minStock, v.minStock) > 0 AND w.qty <= COALESCE(w.minStock, v.minStock) THEN 1 ELSE 0 END) lowCount
    FROM warehouse_stock w JOIN product_variants v ON v.id=w.variantId WHERE 1=1 ${s('w').clause} GROUP BY w.warehouseId`, r('w'));
  const parties = await q(`SELECT p.warehouseId, p.partyType, SUM(p.debit - p.credit) net FROM party_ledger p WHERE 1=1 ${s('p').clause} GROUP BY p.warehouseId, p.partyType`, r('p'));
  const cash = await q(`SELECT a.warehouseId, a.type, SUM(a.openingBalance) + COALESCE((SELECT SUM(CASE WHEN c.direction='in' THEN c.amount ELSE -c.amount END) FROM cash_book c WHERE c.cashAccountId IN
      (SELECT id FROM cash_accounts a2 WHERE a2.warehouseId=a.warehouseId AND a2.type=a.type)), 0) balance
    FROM cash_accounts a WHERE 1=1 ${s('a').clause} GROUP BY a.warehouseId, a.type`, r('a'));
  const expenses = await q(`SELECT e.warehouseId, SUM(e.amount) total FROM expenses e WHERE e.status='approved' AND e.docNo IS NOT NULL AND e.date BETWEEN :from AND :to ${s('e').clause} GROUP BY e.warehouseId`, { ...r('e'), from: fromDay, to: toDay });

  const inTransitWh = req.scope.warehouseId ? [req.scope.warehouseId] : req.scope.warehouseIds;
  const [transit] = await q(`SELECT COUNT(*) cnt FROM stock_transfers t WHERE t.status='dispatched' ${inTransitWh ? 'AND (t.warehouseId IN (:wids) OR t.toWarehouseId IN (:wids))' : ''}`, { wids: inTransitWh });
  const [returnables] = await q(`SELECT COUNT(*) cnt FROM gate_passes g WHERE g.type='returnable_out' AND g.status='verified' AND g.expectedReturnDate < ${dates.sqlToday} ${s('g').clause}`, r('g'));
  const [pendingGate] = await q(`SELECT COUNT(*) cnt FROM gate_passes g WHERE g.status='issued' ${s('g').clause}`, r('g'));
  const [unbilledPasses] = await q(`SELECT COUNT(*) cnt FROM gate_passes g WHERE g.type='shop_delivery' AND g.billedInvoiceId IS NULL AND g.status IN ('issued','verified','rejected') ${s('g').clause}`, r('g'));
  const [approvals] = await q(`SELECT COUNT(*) cnt FROM approvals ap WHERE ap.status='pending' ${s('ap').clause}`, r('ap'));

  const topProducts = await q(`SELECT p.name, v.sizeLabel, SUM(it.qtyPcs) qtyPcs, SUM(it.lineTotal) total
    FROM invoice_items it JOIN invoices i ON i.id=it.invoiceId JOIN product_variants v ON v.id=it.variantId JOIN products p ON p.id=v.productId
    WHERE i.status='posted' AND i.invoiceDate BETWEEN :from AND :to ${s('i').clause} GROUP BY it.variantId, p.name, v.sizeLabel ORDER BY total DESC LIMIT 10`, r('i'));
  const topCustomers = await q(`SELECT c.name, SUM(i.grandTotal - i.returnedAmount) total, SUM(i.dueAmount) due FROM invoices i JOIN customers c ON c.id=i.customerId
    WHERE i.status='posted' AND c.isWalkIn = 0 AND i.invoiceDate BETWEEN :from AND :to ${s('i').clause} GROUP BY c.id, c.name ORDER BY total DESC LIMIT 10`, r('i'));
  const topSalesmen = await q(`SELECT u.name, COUNT(*) cnt, SUM(i.grandTotal - i.returnedAmount) total FROM invoices i JOIN users u ON u.id=i.salesmanUserId
    WHERE i.status='posted' AND i.invoiceDate BETWEEN :from AND :to ${s('i').clause} GROUP BY u.id, u.name ORDER BY total DESC LIMIT 10`, r('i'));
  const daily = await q(`SELECT ${dates.sqlDay('r.postedAt')} day, SUM(r.amount) received FROM customer_receipts r WHERE r.status='posted' AND r.postedAt BETWEEN :from AND :to ${s('r').clause} GROUP BY ${dates.sqlDay('r.postedAt')} ORDER BY day`, r('r'));

  // Per-warehouse comparison
  const warehouses = await Warehouse.findAll({ attributes: ['id', 'code', 'name'], where: inTransitWh ? { id: inTransitWh } : {} });
  const byWh = warehouses.map(w => {
    const f = (rows, extra = () => true) => rows.filter(x => x.warehouseId === w.id && extra(x));
    const sum = (rows, k) => n(rows.reduce((a, x) => a + Number(x[k] || 0), 0));
    const refund = sum(f(refunds), 'total');
    return {
      warehouse: w,
      salesBooked: sum(f(booked), 'total'), salesBookedToday: sum(f(booked), 'todayTotal'),
      retailBooked: sum(f(booked, x => x.saleType === 'retail'), 'total'), wholesaleBooked: sum(f(booked, x => x.saleType === 'wholesale'), 'total'),
      revenueReceived: n(sum(f(received), 'total') - refund), revenueToday: n(sum(f(received), 'todayTotal') - sum(f(refunds), 'todayTotal')),
      retailReceived: sum(f(received, x => x.saleType === 'retail'), 'total'), wholesaleReceived: sum(f(received, x => x.saleType === 'wholesale'), 'total'),
      refunds: refund,
      creditOutstanding: sum(f(credit), 'total'),
      bookedProfit: sum(f(booked), 'profit'), realisedProfit: sum(f(received), 'realisedProfit'),
      expenses: sum(f(expenses), 'total'),
      stockValue: sum(f(stock), 'value'), lowStock: sum(f(stock), 'lowCount'),
      receivables: sum(f(parties, x => x.partyType === 'customer'), 'net'),
      payables: n(-sum(f(parties, x => x.partyType === 'supplier'), 'net')),
      cash: sum(f(cash, x => x.type === 'cash'), 'balance'), bank: sum(f(cash, x => x.type === 'bank'), 'balance'),
    };
  });
  const total = {};
  for (const k of Object.keys(byWh[0] || {}).filter(k => k !== 'warehouse')) total[k] = n(byWh.reduce((a, x) => a + x[k], 0));

  return protect(req, {
    period: { from, to }, total, byWarehouse: byWh,
    counts: { inTransit: Number(transit.cnt), overdueReturnables: Number(returnables.cnt), pendingGatePasses: Number(pendingGate.cnt), pendingApprovals: Number(approvals.cnt), unbilledPasses: Number(unbilledPasses.cnt) },
    topProducts, topCustomers, topSalesmen, daily,
  });
}));

// ---------------- reports ----------------
router.get('/reports/sales-register', permit('report.sales'), handle(async (req) => {
  const { from, to } = period(req);
  const s = scope(req, 'i');
  const rows = await q(`SELECT i.docNo, i.invoiceDate, i.saleType, w.code warehouse, COALESCE(i.customerName, c.name) customer, i.subTotal, i.discountTotal, i.taxTotal,
      i.extraCharges, i.grandTotal, i.returnedAmount, i.refundedAmount, i.receivedAmount, i.dueAmount, i.paymentStatus, i.deliveryStatus, i.status, i.costTotal,
      (i.subTotal - i.discountTotal + i.extraCharges - i.costTotal - i.returnedAmount + i.returnedCost) profit, u.name salesman
    FROM invoices i JOIN customers c ON c.id=i.customerId JOIN warehouses w ON w.id=i.warehouseId LEFT JOIN users u ON u.id=i.salesmanUserId
    WHERE i.status IN ('posted','cancelled') AND i.invoiceDate BETWEEN :from AND :to ${s.clause} ${req.query.saleType ? 'AND i.saleType=:saleType' : ''}
    ORDER BY i.invoiceDate`, { from, to, wids: s.wids, saleType: req.query.saleType });
  return protect(req, rows);
}));

router.get('/reports/profit-by-item', permit('report.profit'), handle(async (req) => {
  const { from, to } = period(req);
  const s = scope(req, 'i');
  return q(`SELECT p.name item, v.sizeLabel size, SUM(it.qtyPcs) qtyPcs, SUM(it.lineTotal - it.taxAmount) sales, SUM(it.qtyPcs * it.unitCost) cost,
      SUM(it.lineTotal - it.taxAmount - it.qtyPcs * it.unitCost) profit
    FROM invoice_items it JOIN invoices i ON i.id=it.invoiceId JOIN product_variants v ON v.id=it.variantId JOIN products p ON p.id=v.productId
    WHERE i.status='posted' AND i.invoiceDate BETWEEN :from AND :to ${s.clause} GROUP BY it.variantId, p.name, v.sizeLabel ORDER BY profit DESC`, { from, to, wids: s.wids });
}));

router.get('/reports/purchase-register', permit('report.purchase'), handle(async (req) => {
  const { from, to } = period(req);
  const s = scope(req, 'b');
  return q(`SELECT b.docNo, b.billDate, b.supplierBillNo, w.code warehouse, sp.name supplier, b.subTotal, b.discountTotal, b.taxTotal, b.grandTotal, b.paidAmount, b.dueAmount, b.paymentStatus, b.status
    FROM purchase_bills b JOIN suppliers sp ON sp.id=b.supplierId JOIN warehouses w ON w.id=b.warehouseId
    WHERE b.status IN ('posted','draft') AND b.billDate BETWEEN :from AND :to ${s.clause} ORDER BY b.billDate`, { from, to, wids: s.wids });
}));

// Stock of every size in every warehouse, side by side.
router.get('/reports/stock-summary', permit('report.stock'), handle(async (req) => {
  const s = scope(req, 'w');
  const rows = await q(`SELECT v.id variantId, p.name item, v.sizeLabel size, v.sku, wh.code warehouse, w.qty, w.reservedQty, w.inTransitQty, w.avgCost, (w.qty * w.avgCost) stockValue
    FROM warehouse_stock w JOIN product_variants v ON v.id=w.variantId JOIN products p ON p.id=v.productId JOIN warehouses wh ON wh.id=w.warehouseId
    WHERE 1=1 ${s.clause} ORDER BY p.name, v.sizeLabel, wh.code`, { wids: s.wids });
  return protect(req, rows);
}));

// Stock value three ways: at purchase cost (average cost), at retail and at wholesale price (per piece).
// Price per piece = the piece price, else the pack price / pieces in the pack; a branch price wins over the common one;
// no wholesale price = retail. Cost columns are hidden from users without cost.view.
router.get('/reports/stock-valuation', permit('report.stock'), handle(async (req) => {
  const s = scope(req, 'w');
  const stock = await q(`SELECT w.warehouseId, v.id variantId, wh.code warehouse, p.name item, v.sizeLabel size, v.sku, cat.name category, w.qty, w.avgCost
    FROM warehouse_stock w JOIN product_variants v ON v.id=w.variantId JOIN products p ON p.id=v.productId JOIN warehouses wh ON wh.id=w.warehouseId
    LEFT JOIN categories cat ON cat.id=p.categoryId
    WHERE w.qty <> 0 ${s.clause} ORDER BY p.name, v.sizeLabel, wh.code`, { wids: s.wids });
  const prices = stock.length ? await q(`SELECT vp.variantId, vp.warehouseId, vp.priceType, vp.price, vu.factor
    FROM variant_prices vp JOIN variant_units vu ON vu.variantId=vp.variantId AND vu.unitId=vp.unitId
    WHERE vp.effectiveTo IS NULL AND vp.variantId IN (:vids)`, { vids: [...new Set(stock.map(r => r.variantId))] }) : [];
  // best per-piece price: smallest unit wins (the piece price itself when set)
  const best = {};
  for (const pr of prices) {
    const k = `${pr.variantId}|${pr.warehouseId || ''}|${pr.priceType}`;
    const f = Number(pr.factor) || 1;
    if (!best[k] || f < best[k].f) best[k] = { f, pc: Number(pr.price) / f };
  }
  const pcPrice = (r, type) => (best[`${r.variantId}|${r.warehouseId}|${type}`] || best[`${r.variantId}||${type}`])?.pc;
  const rows = stock.map(r => {
    const qty = Number(r.qty);
    const retail = pcPrice(r, 'retail') ?? 0;
    const wholesale = pcPrice(r, 'wholesale') ?? retail;
    return {
      warehouse: r.warehouse, item: r.item, size: r.size, sku: r.sku, category: r.category || '', stockPcs: qty,
      avgCost: n(r.avgCost), stockValue: n(qty * Number(r.avgCost || 0)),
      retailPricePc: n(retail), retailValue: n(qty * retail), wholesalePricePc: n(wholesale), wholesaleValue: n(qty * wholesale),
    };
  });
  return protect(req, rows);
}));

router.get('/reports/tax', permit('report.tax'), handle(async (req) => {
  const { from, to } = period(req);
  const s = scope(req, 'i');
  const sales = await q(`SELECT it.taxPercent, SUM(it.lineTotal - it.taxAmount) taxable, SUM(it.taxAmount) tax FROM invoice_items it JOIN invoices i ON i.id=it.invoiceId
    WHERE i.status='posted' AND i.invoiceDate BETWEEN :from AND :to ${s.clause} GROUP BY it.taxPercent`, { from, to, wids: s.wids });
  const sb = scope(req, 'b');
  const purchases = await q(`SELECT it.taxPercent, SUM(it.lineTotal - it.taxAmount) taxable, SUM(it.taxAmount) tax FROM purchase_bill_items it JOIN purchase_bills b ON b.id=it.purchaseBillId
    WHERE b.status='posted' AND b.billDate BETWEEN :from AND :to ${sb.clause} GROUP BY it.taxPercent`, { from, to, wids: sb.wids });
  return { sales, purchases };
}));

router.get('/reports/expenses', permit('report.cash'), handle(async (req) => {
  const { fromDay, toDay } = period(req);
  const s = scope(req, 'e');
  return q(`SELECT COALESCE(c.name, e.category) category, c.nature, w.code warehouse, COUNT(*) cnt, SUM(e.amount) total FROM expenses e
    LEFT JOIN expense_categories c ON c.id=e.categoryId LEFT JOIN warehouses w ON w.id=e.warehouseId
    WHERE e.status='approved' AND e.docNo IS NOT NULL AND e.date BETWEEN :from AND :to ${s.clause} GROUP BY COALESCE(c.name, e.category), c.nature, w.code ORDER BY total DESC`,
  { from: fromDay, to: toDay, wids: s.wids });
}));

router.get('/reports/gate-register', permit('report.gatepass'), handle(async (req) => {
  const { from, to } = period(req);
  const s = scope(req, 'g');
  return q(`SELECT g.docNo, g.direction, g.type, g.refNo, g.partyName, g.vehicleNo, g.driverName, g.status, g.issuedAt, g.verifiedAt, w.code warehouse, u.name verifiedBy
    FROM gate_passes g JOIN warehouses w ON w.id=g.warehouseId LEFT JOIN users u ON u.id=g.verifiedBy
    WHERE g.issuedAt BETWEEN :from AND :to ${s.clause} ORDER BY g.issuedAt DESC`, { from, to, wids: s.wids });
}));

module.exports = router;
