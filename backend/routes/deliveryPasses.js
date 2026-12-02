// Shopkeeper delivery passes: issue, correct, cancel, day-wise history, and one invoice for selected passes.
const express = require('express');
const { Op } = require('sequelize');
const { GatePass, GatePassEdit, GatePassItem, Customer, Invoice, User, Warehouse } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const service = require('../services/deliveryPassService');
const auditService = require('../services/auditService');
const { handle, tx, fail, scopeWhere, writeWarehouse, protect } = require('../utils/http');
const { toP, fromP } = require('../utils/money');
const dates = require('../utils/dates');
const router = express.Router();

router.use(auth, warehouseScope);

const range = (q, field) => (q.from || q.to ? { [field]: { ...(q.from ? { [Op.gte]: dates.dayStart(q.from) } : {}), ...(q.to ? { [Op.lte]: dates.dayEnd(q.to) } : {}) } } : {});
const unbilled = { type: service.TYPE, billedInvoiceId: null, status: service.ACTIVE };
const passInclude = [service.itemInclude, { model: Warehouse, attributes: ['code', 'name'] }, { model: User, as: 'Issuer', attributes: ['name'] }, { model: User, as: 'Verifier', attributes: ['name'] }, { model: Invoice, as: 'BilledInvoice', attributes: ['id', 'docNo'] }];
const byLine = [{ model: GatePassItem, as: 'Items' }, 'lineNo', 'ASC'];
const canHistory = (req) => req.user.isOwner || req.rights?.permissions?.has('audit.view');

// Daily billing shopkeepers with what is still to be billed in this branch.
router.get('/shopkeepers', permit('deliverypass.view'), handle(async (req) => {
  const customers = await Customer.findAll({ where: { isDailyBilling: true, isActive: true }, attributes: ['id', 'code', 'name', 'shopName', 'phone', 'priceType'], order: [['name', 'ASC']] });
  const passes = await GatePass.findAll({ where: { ...scopeWhere(req), ...unbilled }, attributes: ['partyId', 'status', 'issuedAt', 'totalAmount'], raw: true });
  const todayStart = dates.dayStart(dates.today());
  const atGate = await service.verifyAtGate();
  const isReady = (p) => p.status === 'verified' || (!atGate && p.status === 'issued');
  return customers.map((c) => {
    const mine = passes.filter(p => p.partyId === c.id);
    const oldest = mine.reduce((a, p) => (!a || new Date(p.issuedAt) < new Date(a) ? p.issuedAt : a), null);
    return { ...c.toJSON(), passes: mine.length, ready: mine.filter(isReady).length, waiting: atGate ? mine.filter(p => p.status === 'issued').length : 0,
      rejected: mine.filter(p => p.status === 'rejected').length, oldest, late: !!oldest && new Date(oldest) < todayStart, total: fromP(mine.reduce((a, p) => a + toP(p.totalAmount), 0)) };
  });
}));

// Who changed what, day by day. Admin sees the own branch, the Owner every branch.
router.get('/history', permit('audit.view'), handle(async (req) => GatePassEdit.findAll({
  where: { ...scopeWhere(req), ...range(req.query, 'createdAt') }, include: [{ model: User, attributes: ['name'] }, { model: Warehouse, attributes: ['code'] }], order: [['createdAt', 'DESC'], ['seq', 'DESC']], limit: 500,
})));

// state: unbilled | billed | cancelled
router.get('/', permit('deliverypass.view'), handle(async (req) => {
  const where = { ...scopeWhere(req), type: service.TYPE, ...range(req.query, 'issuedAt') };
  if (req.query.customerId) where.partyId = req.query.customerId;
  if (req.query.state === 'unbilled') Object.assign(where, { billedInvoiceId: null, status: service.ACTIVE });
  if (req.query.state === 'billed') where.billedInvoiceId = { [Op.ne]: null };
  if (req.query.state === 'cancelled') where.status = 'cancelled';
  return protect(req, await GatePass.findAll({ where, include: passInclude, order: [['issuedAt', 'DESC'], byLine], limit: 500, subQuery: false }));
}));

router.get('/:id', permit('deliverypass.view'), handle(async (req) => {
  const gp = await GatePass.findByPk(req.params.id, { include: passInclude, order: [byLine] });
  if (!gp || gp.type !== service.TYPE) throw fail('Pass not found', 404);
  if (req.scope.warehouseIds && !req.scope.warehouseIds.includes(gp.warehouseId)) throw fail('This pass belongs to another warehouse', 403);
  const history = canHistory(req) ? await GatePassEdit.findAll({ where: { gatePassId: gp.id }, include: [{ model: User, attributes: ['name'] }], order: [['createdAt', 'ASC'], ['seq', 'ASC']] }) : [];
  return protect(req, { ...gp.toJSON(), history });
}));

router.post('/preview', permit('deliverypass.create'), handle(async (req) => tx(t => service.previewNew(req, writeWarehouse(req), req.body, t))));

// body: { customerId, items:[{ variantId, unitId, qty }], vehicleNo, driverName, remarks, approvals:{ credit } }
router.post('/', permit('deliverypass.create'), handle(async (req) => tx(async (t) => {
  const gp = await service.issue(req, writeWarehouse(req), req.body, t);
  await auditService.log(req, { module: 'gatepass', action: 'ISSUE_DELIVERY', recordType: 'gate_pass', recordId: gp.id, newValue: { docNo: gp.docNo, total: gp.totalAmount } }, t);
  return { id: gp.id, docNo: gp.docNo, totalAmount: gp.totalAmount };
})));

router.post('/bill/preview', permit('deliverypass.bill'), handle(async (req) => tx(t => service.billPreview(req, writeWarehouse(req), req.body, t))));

// body: { customerId, passIds, lines:[{ key, rate, discountPercent, discountAmount }], payments, extraCharges, extraChargeReason, notes, approvals }
router.post('/bill', permit('deliverypass.bill'), handle(async (req) => tx(async (t) => {
  const inv = await service.bill(req, writeWarehouse(req), req.body, t);
  await auditService.log(req, { module: 'sales', action: 'INVOICE_FROM_PASSES', recordType: 'invoice', recordId: inv.id, newValue: { docNo: inv.docNo, grandTotal: inv.grandTotal, passIds: req.body.passIds } }, t);
  return { id: inv.id, docNo: inv.docNo, grandTotal: inv.grandTotal, warnings: inv._warnings || [] };
})));

router.put('/:id', permit('deliverypass.create'), handle(async (req) => tx(async (t) => {
  const gp = await service.edit(req, writeWarehouse(req), req.params.id, req.body, t);
  await auditService.log(req, { module: 'gatepass', action: 'EDIT_DELIVERY', recordType: 'gate_pass', recordId: gp.id, newValue: { docNo: gp.docNo, reason: req.body.reason, total: gp.totalAmount } }, t);
  return { id: gp.id, docNo: gp.docNo, totalAmount: gp.totalAmount, revision: gp.revision };
})));

router.post('/:id/cancel', permit('deliverypass.create'), handle(async (req) => tx(async (t) => {
  const gp = await service.cancel(req, writeWarehouse(req), req.params.id, req.body, t);
  await auditService.log(req, { module: 'gatepass', action: 'CANCEL_DELIVERY', recordType: 'gate_pass', recordId: gp.id, newValue: { docNo: gp.docNo, reason: req.body.reason } }, t);
  return { id: gp.id, docNo: gp.docNo, status: gp.status };
})));

module.exports = router;
