// Stock per warehouse, item ledger, adjustments (with approval) and physical counts.
const express = require('express');
const { Op } = require('sequelize');
const {
  WarehouseStock, StockMovement, StockAdjustment, StockAdjustmentItem, StockCount, StockCountItem,
  ProductVariant, Product, VariantUnit, Unit, Warehouse, User, Category,
} = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const stockService = require('../services/stockService');
const sequenceService = require('../services/sequenceService');
const approvalService = require('../services/approvalService');
const permissionService = require('../services/permissionService');
const auditService = require('../services/auditService');
const stockCheckService = require('../services/stockCheckService');
const { handle, tx, fail, protect, scopeWhere, writeWarehouse, page } = require('../utils/http');
const { round3, toP, fromP } = require('../utils/money');
const dates = require('../utils/dates');
const router = express.Router();

router.use(auth, warehouseScope);

const variantWithProduct = { model: ProductVariant, include: [{ model: Product, include: [Category] }, { model: VariantUnit, as: 'Units', include: [Unit] }] };

// Stock list for the selected warehouse (or all, summed per warehouse row).
router.get('/', permit.any(['stock.view', 'stock.viewAll']), handle(async (req) => {
  const where = scopeWhere(req);
  const rows = await WarehouseStock.findAll({
    where, include: [variantWithProduct, { model: Warehouse, attributes: ['id', 'code', 'name'] }],
    order: [[ProductVariant, Product, 'name', 'ASC']],
  });
  const list = rows.map(r => {
    const j = r.toJSON();
    const box = j.ProductVariant?.Units?.filter(u => !u.isBase).sort((a, b) => b.factor - a.factor)[0];
    const qty = Number(j.qty);
    const min = j.minStock !== null ? Number(j.minStock) : Number(j.ProductVariant?.minStock || 0);
    return {
      ...j,
      display: box ? `${Math.floor(qty / box.factor)} ${box.Unit.code} + ${round3(qty % box.factor)} pcs` : `${qty} pcs`,
      available: round3(qty - Number(j.reservedQty)),
      isLow: min > 0 && qty <= min,
      stockValue: fromP(Math.round(qty * toP(j.avgCost))),
    };
  });
  return protect(req, req.query.low === '1' ? list.filter(r => r.isLow) : list);
}));

// Item ledger (movements) for one size.
router.get('/movements', permit('stock.movements.view'), handle(async (req) => {
  const where = scopeWhere(req);
  if (req.query.variantId) where.variantId = req.query.variantId;
  if (req.query.from || req.query.to) {
    where.movedAt = {};
    if (req.query.from) where.movedAt[Op.gte] = dates.dayStart(req.query.from);
    if (req.query.to) where.movedAt[Op.lte] = dates.dayEnd(req.query.to);
  }
  const rows = await StockMovement.findAll({
    where, include: [{ model: ProductVariant, include: [Product] }, { model: Warehouse, attributes: ['code'] }, { model: User, attributes: ['name'] }],
    order: [['movedAt', 'DESC'], ['createdAt', 'DESC']], ...page(req, 500),
  });
  return protect(req, rows);
}));

// Consistency check (stock = movements, dues = receipts). Also run daily by scripts/check-stock.js.
router.get('/check', permit.any(['stock.viewAll', 'audit.view']), handle(() => stockCheckService.run()));

// ---------------- adjustments ----------------
async function lineCost(warehouseId, variantId, transaction) {
  const row = await stockService.getRow(warehouseId, variantId, transaction);
  return Number(row?.avgCost || 0);
}
// Purchase cost per piece for valuing a difference: average cost here, else the item's purchase price.
async function purchaseCost(row, variantId, transaction) {
  if (Number(row?.avgCost) > 0) return Number(row.avgCost);
  if (Number(row?.lastPurchaseCost) > 0) return Number(row.lastPurchaseCost);
  const v = await ProductVariant.findByPk(variantId, { attributes: ['purchasePrice'], transaction });
  return Number(v?.purchasePrice || 0);
}

const ADJ_REASONS = ['opening', 'damage', 'breakage', 'lost', 'found', 'correction', 'other'];

// Stock now in the selected warehouse for some sizes (physical adjustment form): pcs, and cost for cost viewers.
router.get('/levels', permit.any(['stock.adjust.request', 'stock.view', 'stock.viewAll']), handle(async (req) => {
  const warehouseId = writeWarehouse(req);
  const ids = String(req.query.variantIds || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 500);
  const out = {};
  for (const id of ids) {
    const row = await stockService.getRow(warehouseId, id);
    out[id] = { qty: Number(row?.qty || 0), unitCost: await purchaseCost(row, id) };
  }
  const canCost = req.user.isOwner || req.rights?.permissions?.has('cost.view');
  if (!canCost) Object.values(out).forEach(o => { delete o.unitCost; });
  return out;
}));

// body (physical): { mode: 'physical', reason, notes (why, required), items: [{ variantId, physicalQty (pcs), reason }] }
// Each line: difference = physical - system, valued at purchase cost; no cash or account is touched.
async function createPhysical(req, t) {
  const warehouseId = writeWarehouse(req);
  const reason = ADJ_REASONS.includes(req.body.reason) ? req.body.reason : 'correction';
  const notes = String(req.body.notes || '').trim();
  if (!notes) throw fail('Write the reason for this adjustment (the owner sees it before approving)');
  const raw = req.body.items || [];
  if (!raw.length) throw fail('Add at least one item');
  const seen = new Set();
  const base = await Unit.findOne({ where: { code: 'pcs' }, transaction: t });
  const lines = [];
  for (const i of raw) {
    if (!i.variantId) throw fail('An item line has no item');
    if (seen.has(i.variantId)) throw fail('An item is listed twice. Keep one line per item.');
    seen.add(i.variantId);
    if (i.physicalQty === '' || i.physicalQty === null || i.physicalQty === undefined || !(Number(i.physicalQty) >= 0)) throw fail('Enter the physical quantity (0 or more) on every line');
    const row = await stockService.getRow(warehouseId, i.variantId, t);
    const systemQty = round3(Number(row?.qty || 0));
    const physicalQty = round3(Number(i.physicalQty));
    const diff = round3(physicalQty - systemQty);
    const cost = await purchaseCost(row, i.variantId, t);
    lines.push({ i, systemQty, physicalQty, diff, cost });
  }
  if (!lines.some(l => l.diff !== 0)) throw fail('Physical quantity equals the system quantity on every line: nothing to adjust');
  const docNo = await sequenceService.next(warehouseId, 'ADJ', t);
  const adj = await StockAdjustment.create({ docNo, warehouseId, createdBy: req.user.id, date: new Date(), reason, notes, mode: 'physical', status: 'pending_approval' }, { transaction: t });
  let gainP = 0; let lossP = 0;
  for (const l of lines) {
    const valueP = Math.round(l.diff * toP(l.cost));
    if (valueP > 0) gainP += valueP; else lossP -= valueP;
    await StockAdjustmentItem.create({ adjustmentId: adj.id, variantId: l.i.variantId, unitId: base.id, factor: 1, qty: l.diff, qtyPcs: l.diff,
      unitCost: l.cost, lineValue: fromP(Math.abs(valueP)), diffValue: fromP(valueP), systemQty: l.systemQty, physicalQty: l.physicalQty,
      lineReason: String(l.i.reason || '').trim().slice(0, 255) || null }, { transaction: t });
  }
  await adj.update({ totalValue: fromP(gainP + lossP), gainValue: fromP(gainP), lossValue: fromP(lossP) }, { transaction: t });
  return { adj, totalP: gainP + lossP, docNo, reason };
}

async function applyAdjustment(adj, userId, transaction) {
  for (const it of adj.Items) {
    const q = Number(it.qtyPcs);
    const common = { warehouseId: adj.warehouseId, variantId: it.variantId, refType: 'adjustment', refId: adj.id, refNo: adj.docNo, userId };
    if (q > 0) await stockService.moveIn({ ...common, qty: q, unitCost: Number(it.unitCost) || undefined }, transaction);
    else if (q < 0) await stockService.moveOut({ ...common, qty: -q }, transaction);
  }
  await adj.update({ status: 'approved', approvedBy: userId, approvedAt: new Date() }, { transaction });
}

router.get('/adjustments', permit.any(['stock.adjust.request', 'stock.adjust.approve']), handle(async (req) => {
  const rows = await StockAdjustment.findAll({
    where: scopeWhere(req), include: [{ model: StockAdjustmentItem, as: 'Items', include: [{ model: ProductVariant, include: [Product] }] }],
    order: [['createdAt', 'DESC']], ...page(req),
  });
  return protect(req, rows);
}));

// body: { reason, notes, items: [{ variantId, unitId, qty (+/-) }] }
router.get('/adjustments/:id', permit.any(['stock.adjust.request', 'stock.adjust.approve']), handle(async (req) => {
  const adj = await StockAdjustment.findOne({
    where: { ...scopeWhere(req), id: req.params.id },
    include: [{ model: StockAdjustmentItem, as: 'Items', include: [variantWithProduct] }, { model: Warehouse, attributes: ['code', 'name'] }],
  });
  if (!adj) throw fail('Adjustment not found', 404);
  const users = await User.findAll({ where: { id: [adj.createdBy, adj.approvedBy].filter(Boolean) }, attributes: ['id', 'name'] });
  const nameOf = (id) => users.find(u => u.id === id)?.name || null;
  return protect(req, { ...adj.toJSON(), createdByName: nameOf(adj.createdBy), approvedByName: nameOf(adj.approvedBy) });
}));

router.post('/adjustments', permit('stock.adjust.request'), handle(async (req) => {
  if (req.body.mode === 'physical') {
    return tx(async (t) => {
      const warehouseId = writeWarehouse(req);
      const { adj, totalP, docNo, reason } = await createPhysical(req, t);
      // Owner decision: stock changes only after approval. The Owner (or a user allowed to approve within the
      // limit) approves their own entry at once; everyone else waits in the approvals inbox.
      const eff = await permissionService.getEffective(req.user, warehouseId);
      const limit = eff.unlimited ? Infinity : (eff.limits['stock.adjust.maxValue'] ?? -1);
      if (eff.permissions.has('stock.adjust.approve') && fromP(totalP) <= limit) {
        await applyAdjustment(await StockAdjustment.findByPk(adj.id, { include: [{ model: StockAdjustmentItem, as: 'Items' }], transaction: t }), req.user.id, t);
      } else {
        await approvalService.request({ warehouseId, type: 'stock_adjust', refType: 'stock_adjustment', refId: adj.id, requestedBy: req.user.id,
          amount: fromP(totalP), details: { docNo, reason, notes: adj.notes }, requiredLimitKey: 'stock.adjust.maxValue' }, t);
      }
      await auditService.log(req, { module: 'stock', action: 'ADJUST', recordType: 'stock_adjustment', recordId: adj.id, newValue: req.body }, t);
      return StockAdjustment.findByPk(adj.id, { transaction: t });
    });
  }
  const warehouseId = writeWarehouse(req);
  const { reason = 'correction', notes } = req.body;
  const items = (req.body.items || []).filter(i => Number(i.qty));
  if (!items.length) throw fail('Add at least one item');
  return tx(async (t) => {
    const docNo = await sequenceService.next(warehouseId, 'ADJ', t);
    const adj = await StockAdjustment.create({ docNo, warehouseId, createdBy: req.user.id, date: new Date(), reason, notes, status: 'pending_approval' }, { transaction: t });
    let totalP = 0;
    for (const i of items) {
      const vu = await VariantUnit.findOne({ where: { variantId: i.variantId, unitId: i.unitId }, transaction: t });
      if (!vu) throw fail('Unit not set up for an item');
      const qtyPcs = round3(Number(i.qty) * Number(vu.factor));
      const unitCost = i.unitCost !== undefined && Number(qtyPcs) > 0 ? Number(i.unitCost) : await lineCost(warehouseId, i.variantId, t);
      const valueP = Math.round(Math.abs(qtyPcs) * toP(unitCost));
      totalP += valueP;
      await StockAdjustmentItem.create({ adjustmentId: adj.id, variantId: i.variantId, unitId: i.unitId, factor: vu.factor, qty: i.qty, qtyPcs, unitCost, lineValue: fromP(valueP) }, { transaction: t });
    }
    await adj.update({ totalValue: fromP(totalP) }, { transaction: t });

    // Approve at once when the requester may approve and the value is within their limit.
    const eff = await permissionService.getEffective(req.user, warehouseId);
    const limit = eff.unlimited ? Infinity : (eff.limits['stock.adjust.maxValue'] ?? -1);
    if (eff.permissions.has('stock.adjust.approve') && fromP(totalP) <= limit) {
      await applyAdjustment(await StockAdjustment.findByPk(adj.id, { include: [{ model: StockAdjustmentItem, as: 'Items' }], transaction: t }), req.user.id, t);
    } else {
      await approvalService.request({ warehouseId, type: 'stock_adjust', refType: 'stock_adjustment', refId: adj.id, requestedBy: req.user.id,
        amount: fromP(totalP), details: { docNo, reason }, requiredLimitKey: 'stock.adjust.maxValue' }, t);
    }
    await auditService.log(req, { module: 'stock', action: 'ADJUST', recordType: 'stock_adjustment', recordId: adj.id, newValue: req.body }, t);
    return StockAdjustment.findByPk(adj.id, { transaction: t });
  });
}));

// ---------------- counts ----------------
router.get('/counts', permit.any(['stock.count', 'stock.count.approve']), handle(async (req) => {
  const rows = await StockCount.findAll({
    where: scopeWhere(req), include: [{ model: StockCountItem, as: 'Items', include: [{ model: ProductVariant, include: [Product] }] }],
    order: [['createdAt', 'DESC']], ...page(req),
  });
  return protect(req, rows);
}));

// body: { notes, items: [{ variantId, countedQty (pcs) }] } — differences go for approval.
router.post('/counts', permit('stock.count'), handle(async (req) => {
  const warehouseId = writeWarehouse(req);
  const items = req.body.items || [];
  if (!items.length) throw fail('Add counted items');
  return tx(async (t) => {
    const docNo = await sequenceService.next(warehouseId, 'CNT', t);
    const count = await StockCount.create({ docNo, warehouseId, createdBy: req.user.id, date: new Date(), notes: req.body.notes, status: 'pending_approval' }, { transaction: t });
    let diffP = 0;
    for (const i of items) {
      const row = await stockService.getRow(warehouseId, i.variantId, t);
      const systemQty = Number(row?.qty || 0);
      const counted = round3(i.countedQty);
      const diff = round3(counted - systemQty);
      const cost = Number(row?.avgCost || 0);
      diffP += Math.round(Math.abs(diff) * toP(cost));
      await StockCountItem.create({ countId: count.id, variantId: i.variantId, systemQty, countedQty: counted, diffQty: diff, unitCost: cost,
        diffValue: fromP(Math.round(diff * toP(cost))) }, { transaction: t });
    }
    await approvalService.request({ warehouseId, type: 'stock_count', refType: 'stock_count', refId: count.id, requestedBy: req.user.id,
      amount: fromP(diffP), details: { docNo }, requiredLimitKey: 'stock.adjust.maxValue' }, t);
    return StockCount.findByPk(count.id, { include: [{ model: StockCountItem, as: 'Items' }], transaction: t });
  });
}));

// Used by the approvals inbox.
async function approveAdjustment(id, userId, t) {
  const adj = await StockAdjustment.findByPk(id, { include: [{ model: StockAdjustmentItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!adj || adj.status !== 'pending_approval') throw fail('Adjustment is not waiting for approval');
  await applyAdjustment(adj, userId, t);
}
async function rejectAdjustment(id, t) {
  await StockAdjustment.update({ status: 'rejected' }, { where: { id, status: 'pending_approval' }, transaction: t });
}
async function approveCount(id, userId, t) {
  const count = await StockCount.findByPk(id, { include: [{ model: StockCountItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!count || count.status !== 'pending_approval') throw fail('Count is not waiting for approval');
  for (const it of count.Items) {
    // Re-read: stock may have moved since counting; post the difference to the counted figure.
    const row = await stockService.getRow(count.warehouseId, it.variantId, t);
    const diff = round3(Number(it.countedQty) - Number(row?.qty || 0));
    const common = { warehouseId: count.warehouseId, variantId: it.variantId, refType: 'stock_count', refId: count.id, refNo: count.docNo, userId };
    if (diff > 0) await stockService.moveIn({ ...common, qty: diff }, t);
    if (diff < 0) await stockService.moveOut({ ...common, qty: -diff, allowNegative: true }, t);
  }
  await count.update({ status: 'approved', approvedBy: userId, approvedAt: new Date() }, { transaction: t });
}
async function rejectCount(id, t) {
  await StockCount.update({ status: 'cancelled' }, { where: { id, status: 'pending_approval' }, transaction: t });
}

module.exports = router;
module.exports.actions = { approveAdjustment, rejectAdjustment, approveCount, rejectCount };
