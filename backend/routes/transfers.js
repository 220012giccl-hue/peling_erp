// Stock transfer between warehouses: request → approve → dispatch (gate pass out,
// stock leaves source, in transit at destination) → receive (stock in at the same cost).
const express = require('express');
const { Op } = require('sequelize');
const { StockTransfer, StockTransferItem, Warehouse, ProductVariant, Product, Unit, VariantUnit } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const stockService = require('../services/stockService');
const sequenceService = require('../services/sequenceService');
const gatePassService = require('../services/gatePassService');
const approvalService = require('../services/approvalService');
const permissionService = require('../services/permissionService');
const auditService = require('../services/auditService');
const { handle, tx, fail, protect, writeWarehouse, page } = require('../utils/http');
const { round3, toP, fromP } = require('../utils/money');
const router = express.Router();

router.use(auth, warehouseScope);

const full = [
  { model: StockTransferItem, as: 'Items', include: [{ model: ProductVariant, include: [{ model: Product, attributes: ['name'] }] }, { model: Unit, attributes: ['code'] }] },
  { model: Warehouse, as: 'FromWarehouse', attributes: ['id', 'code', 'name'] }, { model: Warehouse, as: 'ToWarehouse', attributes: ['id', 'code', 'name'] },
];

async function load(id, t) {
  const tr = await StockTransfer.findByPk(id, { include: [{ model: StockTransferItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!tr) throw fail('Transfer not found', 404);
  return tr;
}

router.get('/', permit.any(['transfer.request', 'transfer.approve', 'transfer.dispatch', 'transfer.receive']), handle(async (req) => {
  const ids = req.scope.warehouseId ? [req.scope.warehouseId] : req.scope.warehouseIds;
  const where = ids ? { [Op.or]: [{ warehouseId: ids }, { toWarehouseId: ids }] } : {};
  if (req.query.status) where.status = req.query.status;
  return protect(req, await StockTransfer.findAll({ where, include: full, order: [['createdAt', 'DESC']], ...page(req) }));
}));

// Created by the source (push) or the destination (request). body: { fromWarehouseId?, toWarehouseId?, items:[{variantId, unitId, qty}], notes }
router.post('/', permit('transfer.request'), handle(async (req) => tx(async (t) => {
  const here = writeWarehouse(req);
  const from = req.body.fromWarehouseId || here;
  const to = req.body.toWarehouseId || here;
  if (from === to) throw fail('Pick two different warehouses');
  if (![from, to].includes(here)) throw fail('One side of the transfer must be your current warehouse');
  if (!(await Warehouse.findByPk(from, { transaction: t })) || !(await Warehouse.findByPk(to, { transaction: t }))) throw fail('Warehouse not found');
  const items = (req.body.items || []).filter(i => Number(i.qty) > 0);
  if (!items.length) throw fail('Add items');
  const docNo = await sequenceService.next(from, 'TRF', t);
  const tr = await StockTransfer.create({ docNo, warehouseId: from, toWarehouseId: to, requestedAt: new Date(), createdBy: req.user.id, notes: req.body.notes }, { transaction: t });
  for (const i of items) {
    const vu = await VariantUnit.findOne({ where: { variantId: i.variantId, unitId: i.unitId }, transaction: t });
    if (!vu) throw fail('Unit not set up for an item');
    await StockTransferItem.create({ transferId: tr.id, variantId: i.variantId, unitId: i.unitId, factor: vu.factor, requestedQtyPcs: round3(Number(i.qty) * Number(vu.factor)) }, { transaction: t });
  }
  // The source manager can approve straight away.
  if (await permissionService.can(req.user, 'transfer.approve', from)) await tr.update({ status: 'approved', approvedBy: req.user.id, approvedAt: new Date() }, { transaction: t });
  await auditService.log(req, { module: 'transfers', action: 'CREATE', recordType: 'transfer', recordId: tr.id, newValue: req.body, warehouseId: from }, t);
  return tr;
})));

router.post('/:id/approve', permit('transfer.approve'), handle(async (req) => tx(async (t) => {
  const tr = await load(req.params.id, t);
  if (tr.status !== 'requested') throw fail('Transfer is not waiting for approval');
  if (tr.warehouseId !== writeWarehouse(req)) throw fail('The sending warehouse approves the transfer');
  return tr.update({ status: 'approved', approvedBy: req.user.id, approvedAt: new Date() }, { transaction: t });
})));

router.post('/:id/reject', permit('transfer.approve'), handle(async (req) => tx(async (t) => {
  const tr = await load(req.params.id, t);
  if (!['requested', 'approved'].includes(tr.status)) throw fail('Transfer cannot be rejected now');
  if (tr.warehouseId !== writeWarehouse(req)) throw fail('The sending warehouse rejects the transfer');
  return tr.update({ status: 'rejected', notes: `${tr.notes || ''}\nRejected: ${req.body.reason || ''}`.trim() }, { transaction: t });
})));

// body: { items:[{ transferItemId, sentQtyPcs }] (default = requested), vehicleNo, driverName, driverPhone }
router.post('/:id/dispatch', permit('transfer.dispatch'), handle(async (req) => tx(async (t) => {
  const tr = await load(req.params.id, t);
  if (tr.status !== 'approved') throw fail('Transfer must be approved first');
  if (tr.warehouseId !== writeWarehouse(req)) throw fail('Dispatch from the sending warehouse');
  const gpItems = [];
  for (const it of tr.Items) {
    const given = (req.body.items || []).find(x => x.transferItemId === it.id);
    const sent = round3(given ? Number(given.sentQtyPcs) : Number(it.requestedQtyPcs));
    if (sent <= 0) { await it.update({ sentQtyPcs: 0 }, { transaction: t }); continue; }
    const out = await stockService.moveOut({ warehouseId: tr.warehouseId, variantId: it.variantId, qty: sent, refType: 'transfer_out', refId: tr.id, refNo: tr.docNo, userId: req.user.id }, t);
    await stockService.inTransit(tr.toWarehouseId, it.variantId, sent, t);
    await it.update({ sentQtyPcs: sent, unitCost: out.unitCost }, { transaction: t });
    gpItems.push({ variantId: it.variantId, unitId: it.unitId, factor: it.factor, qty: round3(sent / Number(it.factor)), qtyPcs: sent, refItemId: it.id });
  }
  if (!gpItems.length) throw fail('Nothing to send');
  const to = await Warehouse.findByPk(tr.toWarehouseId, { transaction: t });
  const gp = await gatePassService.create({ warehouseId: tr.warehouseId, direction: 'out', type: 'transfer_out', refType: 'stock_transfer', refId: tr.id, refNo: tr.docNo,
    partyType: 'warehouse', partyId: tr.toWarehouseId, partyName: to.name, vehicle: req.body, userId: req.user.id, items: gpItems }, t);
  return tr.update({ status: 'dispatched', dispatchedAt: new Date(), dispatchedBy: req.user.id, dispatchGatePassId: gp.id, vehicleNo: req.body.vehicleNo, driverName: req.body.driverName }, { transaction: t });
})));

// body: { items:[{ transferItemId, receivedQtyPcs, damagedQtyPcs }] } — shortage = sent - received - damaged.
router.post('/:id/receive', permit('transfer.receive'), handle(async (req) => tx(async (t) => {
  const tr = await load(req.params.id, t);
  if (tr.status !== 'dispatched') throw fail('Transfer is not on the way');
  if (tr.toWarehouseId !== writeWarehouse(req)) throw fail('Receive in the destination warehouse');
  let lossP = 0;
  const gpItems = [];
  for (const it of tr.Items) {
    const sent = Number(it.sentQtyPcs);
    if (!sent) continue;
    const given = (req.body.items || []).find(x => x.transferItemId === it.id);
    const received = round3(given ? Number(given.receivedQtyPcs) : sent);
    const damaged = round3(given ? Number(given.damagedQtyPcs || 0) : 0);
    if (received < 0 || received + damaged > sent + 0.0005) throw fail('Received + damaged cannot be more than sent');
    const short = round3(sent - received - damaged);
    await stockService.inTransit(tr.toWarehouseId, it.variantId, -sent, t);
    if (received > 0) {
      await stockService.moveIn({ warehouseId: tr.toWarehouseId, variantId: it.variantId, qty: received, unitCost: Number(it.unitCost),
        refType: 'transfer_in', refId: tr.id, refNo: tr.docNo, userId: req.user.id }, t);
      gpItems.push({ variantId: it.variantId, unitId: it.unitId, factor: it.factor, qty: round3(received / Number(it.factor)), qtyPcs: received, refItemId: it.id });
    }
    lossP += Math.round((short + damaged) * toP(it.unitCost));
    await it.update({ receivedQtyPcs: received, damagedQtyPcs: damaged, shortQtyPcs: short }, { transaction: t });
  }
  const from = await Warehouse.findByPk(tr.warehouseId, { transaction: t });
  const gp = gpItems.length ? await gatePassService.create({ warehouseId: tr.toWarehouseId, direction: 'in', type: 'transfer_in', refType: 'stock_transfer', refId: tr.id, refNo: tr.docNo,
    partyType: 'warehouse', partyId: tr.warehouseId, partyName: from.name, vehicle: { vehicleNo: tr.vehicleNo, driverName: tr.driverName }, userId: req.user.id, items: gpItems }, t) : null;
  let lossApprovalId = null;
  if (lossP > 0) {
    const a = await approvalService.request({ warehouseId: tr.toWarehouseId, type: 'transfer_loss', refType: 'stock_transfer', refId: tr.id, requestedBy: req.user.id,
      amount: fromP(lossP), details: { docNo: tr.docNo } }, t);
    lossApprovalId = a.id;
  }
  return tr.update({ status: 'received', receivedAt: new Date(), receivedBy: req.user.id, receiveGatePassId: gp?.id || null, lossValue: fromP(lossP), lossApprovalId }, { transaction: t });
})));

module.exports = router;
