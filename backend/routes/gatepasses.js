// Gate passes: list/register, look up by QR or number (gate screen), verify/reject at the
// gate, manual returnable/other passes, and returnable goods coming back.
const express = require('express');
const { Op } = require('sequelize');
const { GatePass, GatePassItem, Invoice, InvoiceItem, ProductVariant, Product, Unit, Warehouse, User, VariantUnit } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const gatePassService = require('../services/gatePassService');
const auditService = require('../services/auditService');
const { handle, tx, fail, scopeWhere, writeWarehouse, page, protect } = require('../utils/http');
const { round3 } = require('../utils/money');
const dates = require('../utils/dates');
const router = express.Router();

router.use(auth, warehouseScope);

const full = [
  { model: GatePassItem, as: 'Items', include: [{ model: ProductVariant, include: [{ model: Product, attributes: ['name'] }] }, { model: Unit, attributes: ['code'] }] },
  { model: Warehouse, attributes: ['code', 'name'] }, { model: User, as: 'Issuer', attributes: ['name'] }, { model: User, as: 'Verifier', attributes: ['name'] },
];

const byLine = [{ model: GatePassItem, as: 'Items' }, 'lineNo', 'ASC'];

router.get('/', permit.any(['gatepass.view', 'report.gatepass']), handle(async (req) => {
  const where = scopeWhere(req);
  for (const f of ['status', 'direction', 'type']) if (req.query[f]) where[f] = req.query[f];
  if (req.query.overdueReturnable === '1') Object.assign(where, { type: 'returnable_out', status: 'verified', expectedReturnDate: { [Op.lt]: new Date() } });
  if (req.query.from || req.query.to) {
    where.issuedAt = { ...(req.query.from ? { [Op.gte]: dates.dayStart(req.query.from) } : {}), ...(req.query.to ? { [Op.lte]: dates.dayEnd(req.query.to) } : {}) };
  }
  return protect(req, await GatePass.findAll({ where, include: full, order: [['issuedAt', 'DESC'], byLine], ...page(req, 500) }));
}));

// Gate screen: scan QR token or type the pass number.
router.get('/lookup/:code', permit('gatepass.view'), handle(async (req) => {
  const code = req.params.code.trim();
  const gp = await GatePass.findOne({ where: { ...scopeWhere(req), [Op.or]: [{ qrToken: code }, { docNo: code }, { refNo: code }] }, include: full, order: [['issuedAt', 'DESC'], byLine] });
  if (!gp) throw fail('Gate pass not found in this warehouse', 404);
  return protect(req, gp);
}));

router.get('/:id', permit.any(['gatepass.view', 'deliverypass.view']), handle(async (req) => {
  const gp = await GatePass.findByPk(req.params.id, { include: full, order: [byLine] });
  if (!gp) throw fail('Gate pass not found', 404);
  if (req.scope.warehouseIds && !req.scope.warehouseIds.includes(gp.warehouseId)) throw fail('Gate pass belongs to another warehouse', 403);
  return protect(req, gp);
}));

// Gate keeper confirms the goods/vehicle match the pass.
router.post('/:id/verify', permit('gatepass.verify'), handle(async (req) => tx(async (t) => {
  const gp = await GatePass.findByPk(req.params.id, { include: [{ model: GatePassItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!gp) throw fail('Gate pass not found', 404);
  if (gp.warehouseId !== writeWarehouse(req)) throw fail('This pass is for another warehouse');
  if (gp.status !== 'issued') throw fail(`Pass is already ${gp.status}`);
  await gp.update({ status: 'verified', verifiedBy: req.user.id, verifiedAt: new Date(), vehicleNo: req.body.vehicleNo || gp.vehicleNo, remarks: req.body.remarks || gp.remarks }, { transaction: t });

  // Sale delivery: mark delivered quantities on the invoice.
  if (gp.refType === 'invoice') {
    for (const it of gp.Items) {
      const line = await InvoiceItem.findByPk(it.refItemId, { transaction: t, lock: t.LOCK.UPDATE });
      if (line) await line.update({ deliveredQtyPcs: round3(Number(line.deliveredQtyPcs) + Number(it.qtyPcs)) }, { transaction: t });
    }
    const lines = await InvoiceItem.findAll({ where: { invoiceId: gp.refId }, transaction: t });
    const all = lines.every(l => Number(l.deliveredQtyPcs) + Number(l.returnedQtyPcs) >= Number(l.qtyPcs) - 0.0005);
    const any = lines.some(l => Number(l.deliveredQtyPcs) > 0);
    await Invoice.update({ deliveryStatus: all ? 'delivered' : any ? 'partly_delivered' : 'pending' }, { where: { id: gp.refId }, transaction: t });
  }
  await auditService.log(req, { module: 'gatepass', action: 'VERIFY', recordType: 'gate_pass', recordId: gp.id, newValue: { docNo: gp.docNo } }, t);
  return gp;
})));

// Gate keeper cannot change quantities; a wrong load is rejected back to the store keeper.
router.post('/:id/reject', permit('gatepass.verify'), handle(async (req) => tx(async (t) => {
  const gp = await GatePass.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!gp || gp.status !== 'issued') throw fail('Only an issued pass can be rejected');
  if (gp.warehouseId !== writeWarehouse(req)) throw fail('This pass is for another warehouse');
  if (!req.body.reason) throw fail('Give a reason');
  await gp.update({ status: 'rejected', rejectReason: req.body.reason, verifiedBy: req.user.id, verifiedAt: new Date() }, { transaction: t });
  return gp;
})));

router.post('/:id/cancel', permit('gatepass.cancel'), handle(async (req) => tx(async (t) => {
  const gp = await GatePass.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!gp || !['issued', 'rejected'].includes(gp.status)) throw fail('A verified pass cannot be cancelled');
  if (gp.type === 'shop_delivery') throw fail('Cancel this pass from Shopkeeper passes, so its stock comes back');
  if (gp.warehouseId !== writeWarehouse(req)) throw fail('This pass is for another warehouse');
  return gp.update({ status: 'cancelled', remarks: req.body.reason || gp.remarks }, { transaction: t });
})));

// Manual pass: returnable (repair, samples, tools) or other (scrap, gifts). No stock change.
// body: { type: 'returnable_out'|'other_out', partyName, expectedReturnDate, remarks, vehicleNo, driverName, items:[{variantId, unitId, qty}] }
router.post('/', permit('gatepass.issue'), handle(async (req) => tx(async (t) => {
  const warehouseId = writeWarehouse(req);
  const type = req.body.type;
  if (!['returnable_out', 'other_out'].includes(type)) throw fail('Only returnable or other passes can be made by hand');
  if (type === 'other_out' && !req.body.remarks) throw fail('Give a reason for this pass');
  if (type === 'returnable_out' && !req.body.expectedReturnDate) throw fail('Set the expected return date');
  const items = [];
  for (const i of (req.body.items || []).filter(x => Number(x.qty) > 0)) {
    const vu = await VariantUnit.findOne({ where: { variantId: i.variantId, unitId: i.unitId }, transaction: t });
    if (!vu) throw fail('Unit not set up for an item');
    items.push({ variantId: i.variantId, unitId: i.unitId, factor: vu.factor, qty: i.qty, qtyPcs: round3(Number(i.qty) * Number(vu.factor)) });
  }
  if (!items.length) throw fail('Add items');
  return gatePassService.create({ warehouseId, direction: 'out', type, partyType: 'other', partyName: req.body.partyName, vehicle: req.body,
    expectedReturnDate: req.body.expectedReturnDate, remarks: req.body.remarks, userId: req.user.id, items }, t);
})));

// Returnable goods coming back. body: { items:[{ gatePassItemId, qtyPcs }] }
router.post('/:id/return', permit('gatepass.verify'), handle(async (req) => tx(async (t) => {
  const gp = await GatePass.findByPk(req.params.id, { include: [{ model: GatePassItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!gp || gp.type !== 'returnable_out' || gp.status !== 'verified') throw fail('Not an outstanding returnable pass');
  for (const it of gp.Items) {
    const given = (req.body.items || []).find(x => x.gatePassItemId === it.id);
    const back = round3(given ? Number(given.qtyPcs) : Number(it.qtyPcs) - Number(it.returnedQtyPcs));
    if (back < 0 || Number(it.returnedQtyPcs) + back > Number(it.qtyPcs) + 0.0005) throw fail('Returning more than went out');
    await it.update({ returnedQtyPcs: round3(Number(it.returnedQtyPcs) + back) }, { transaction: t });
  }
  const items = await GatePassItem.findAll({ where: { gatePassId: gp.id }, transaction: t });
  if (items.every(i => Number(i.returnedQtyPcs) >= Number(i.qtyPcs) - 0.0005)) await gp.update({ status: 'closed' }, { transaction: t });
  return gp;
})));

module.exports = router;
