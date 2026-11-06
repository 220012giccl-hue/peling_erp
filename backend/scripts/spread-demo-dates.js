// Spreads today's demo documents over the last 30 days so dashboards and reports look real.
// Each document (and everything linked to it: receipts, ledger, cash book, stock movements,
// gate passes) is moved back by the same number of days. Only documents dated today are moved,
// so running it twice does not move them again. Usage: node scripts/spread-demo-dates.js
require('dotenv').config();
const { sequelize } = require('../models');

const run = (sql, replacements) => sequelize.query(sql, { replacements });
const pick = (i, n) => [2, 7, 1, 12, 19, 4, 26, 9, 15, 22, 28, 3, 11, 17, 24, 6][i % 16] % n;

async function shift(table, idCol, ids, days, cols) {
  if (!ids.length) return;
  const set = cols.map(c => `${c} = CASE WHEN ${c} IS NULL THEN NULL ELSE DATE_SUB(${c}, INTERVAL :d DAY) END`).join(', ');
  await run(`UPDATE ${table} SET ${set} WHERE ${idCol} IN (:ids)`, { d: days, ids });
}

async function main() {
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const [invoices] = await run("SELECT id FROM invoices WHERE invoiceDate >= :t ORDER BY createdAt", { t: todayStart });
  let moved = 0;
  for (const [i, inv] of invoices.entries()) {
    const d = 1 + pick(i, 29);
    const [receipts] = await run("SELECT DISTINCT receiptId id FROM receipt_allocations WHERE invoiceId = :id", { id: inv.id });
    const rIds = receipts.map(r => r.id);
    const [returns] = await run("SELECT id FROM sale_returns WHERE invoiceId = :id", { id: inv.id });
    const retIds = returns.map(r => r.id);
    await shift('invoices', 'id', [inv.id], d, ['invoiceDate', 'dueDate', 'createdAt', 'cancelledAt']);
    await shift('customer_receipts', 'id', rIds, d, ['receivedAt', 'postedAt', 'createdAt']);
    await shift('sale_returns', 'id', retIds, d, ['returnDate', 'createdAt']);
    const docIds = [inv.id, ...rIds, ...retIds];
    await shift('party_ledger', 'docId', docIds, d, ['entryDate', 'createdAt']);
    await shift('cash_book', 'refId', docIds, d, ['entryDate', 'createdAt']);
    await shift('stock_movements', 'refId', docIds, d, ['movedAt', 'createdAt']);
    await shift('gate_passes', 'refId', docIds, d, ['issuedAt', 'verifiedAt', 'createdAt']);
    moved += 1;
  }
  // Purchases a little earlier than the sales
  const [bills] = await run("SELECT id, supplierId FROM purchase_bills WHERE billDate >= :t", { t: todayStart });
  for (const [i, b] of bills.entries()) {
    const d = 20 + pick(i, 9);
    const [pays] = await run("SELECT DISTINCT supplierPaymentId id FROM supplier_payment_allocations WHERE purchaseBillId = :id", { id: b.id });
    const pIds = pays.map(p => p.id);
    const [grns] = await run("SELECT DISTINCT goodsReceiptId id FROM goods_receipt_items WHERE id IN (SELECT goodsReceiptItemId FROM purchase_bill_items WHERE purchaseBillId = :id)", { id: b.id });
    const gIds = grns.map(g => g.id);
    const [pos] = await run("SELECT DISTINCT purchaseOrderId id FROM goods_receipts WHERE id IN (:g) AND purchaseOrderId IS NOT NULL", { g: gIds.length ? gIds : ['-'] });
    await shift('purchase_bills', 'id', [b.id], d, ['billDate', 'dueDate', 'createdAt']);
    await shift('supplier_payments', 'id', pIds, d - 5, ['paidAt', 'postedAt', 'createdAt']);
    await shift('goods_receipts', 'id', gIds, d + 1, ['receivedAt', 'approvedAt', 'createdAt']);
    await shift('purchase_orders', 'id', pos.map(p => p.id), d + 4, ['orderDate', 'approvedAt', 'createdAt']);
    await shift('party_ledger', 'docId', [b.id], d, ['entryDate', 'createdAt']);
    await shift('party_ledger', 'docId', pIds.length ? pIds : ['-'], d - 5, ['entryDate', 'createdAt']);
    await shift('cash_book', 'refId', pIds.length ? pIds : ['-'], d - 5, ['entryDate', 'createdAt']);
    await shift('stock_movements', 'refId', gIds.length ? gIds : ['-'], d + 1, ['movedAt', 'createdAt']);
    await shift('gate_passes', 'refId', gIds.length ? gIds : ['-'], d + 1, ['issuedAt', 'verifiedAt', 'createdAt']);
  }
  const [exps] = await run("SELECT id FROM expenses WHERE docNo IS NOT NULL AND date >= :t", { t: todayStart.toISOString().slice(0, 10) });
  for (const [i, e] of exps.entries()) {
    const d = 1 + pick(i + 5, 27);
    await shift('expenses', 'id', [e.id], d, ['date', 'approvedAt', 'createdAt']);
    await shift('cash_book', 'refId', [e.id], d, ['entryDate', 'createdAt']);
  }
  const [transfers] = await run("SELECT id FROM stock_transfers WHERE requestedAt >= :t", { t: todayStart });
  for (const [i, tr] of transfers.entries()) {
    const d = 8 + pick(i, 10);
    await shift('stock_transfers', 'id', [tr.id], d, ['requestedAt', 'approvedAt', 'dispatchedAt', 'receivedAt', 'createdAt']);
    await shift('stock_movements', 'refId', [tr.id], d, ['movedAt', 'createdAt']);
    await shift('gate_passes', 'refId', [tr.id], d, ['issuedAt', 'verifiedAt', 'createdAt']);
  }
  await run("UPDATE counter_sessions SET openedAt = DATE_SUB(openedAt, INTERVAL 1 DAY), closedAt = DATE_SUB(closedAt, INTERVAL 1 DAY) WHERE status='closed' AND openedAt >= :t", { t: todayStart });
  console.log(`Spread ${moved} invoices, ${bills.length} bills, ${exps.length} expenses, ${transfers.length} transfers over the last 30 days.`);
}

if (require.main === module) {
  main().then(() => sequelize.close()).catch(e => { console.error(e); process.exit(1); });
}
module.exports = main;
