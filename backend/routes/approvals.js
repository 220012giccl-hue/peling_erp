// Approvals inbox. A manager approves requests from their warehouse within their limits;
// approving runs the waiting action (PO, adjustment, return, expense, ...).
const express = require('express');
const { Approval, User, Warehouse, PurchaseOrder, PurchaseBill, PurchaseReturn, StockAdjustment, StockCount, SaleReturn } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const permissionService = require('../services/permissionService');
const approvalService = require('../services/approvalService');
const auditService = require('../services/auditService');
const { handle, tx, fail, scopeWhere, page } = require('../utils/http');
const stockActions = require('./stock').actions;
const purchaseActions = require('./purchase').actions;
const sellingActions = require('./selling').actions;
const cashActions = require('./cash').actions;
const router = express.Router();

router.use(auth, warehouseScope);

// Who may decide each type, and which limit applies to the amount.
const RULES = {
  po: { right: 'po.approve', limitKey: 'po.approve.maxAmount', run: (a, u, t) => purchaseActions.approvePO(a.refId, u, t),
    reject: (a, t) => PurchaseOrder.update({ status: 'draft' }, { where: { id: a.refId, status: 'pending_approval' }, transaction: t }) },
  pbill_mismatch: { right: 'pbill.approveMismatch', run: (a, u, t) => purchaseActions.approveBillMismatch(a.refId, t),
    reject: (a, t) => PurchaseBill.update({ status: 'cancelled' }, { where: { id: a.refId, status: 'draft' }, transaction: t }) },
  purchase_return: { right: 'preturn.approve', run: (a, u, t) => purchaseActions.approveReturn(a.refId, u, t),
    reject: (a, t) => PurchaseReturn.update({ status: 'cancelled' }, { where: { id: a.refId }, transaction: t }) },
  stock_adjust: { right: 'stock.adjust.approve', limitKey: 'stock.adjust.maxValue', run: (a, u, t) => stockActions.approveAdjustment(a.refId, u, t),
    reject: (a, t) => stockActions.rejectAdjustment(a.refId, t) },
  stock_count: { right: 'stock.count.approve', limitKey: 'stock.adjust.maxValue', run: (a, u, t) => stockActions.approveCount(a.refId, u, t),
    reject: (a, t) => stockActions.rejectCount(a.refId, t) },
  sale_return: { right: 'sreturn.approve', run: (a, u, t) => sellingActions.approveSaleReturn(a.refId, u, t),
    reject: (a, t) => SaleReturn.update({ status: 'rejected' }, { where: { id: a.refId }, transaction: t }) },
  expense: { right: 'expense.approve', limitKey: 'expense.approve.maxAmount', run: (a, u, t) => cashActions.approveExpense(a.refId, u, t),
    reject: (a, t) => cashActions.rejectExpense(a.refId, t) },
  // These only unlock a resubmitted action (the user sends approvalId back).
  discount: { right: 'sale.discount.approve' },
  below_cost: { right: 'sale.belowCost' },
  credit_override: { right: 'credit.override', limitKey: 'credit.override.maxAmount' },
  transfer_loss: { right: 'transfer.loss.approve' },
  sale_cancel: { right: 'sale.cancel' },
};

async function canDecide(user, approval) {
  const rule = RULES[approval.type];
  if (!rule) return { ok: false, reason: 'Unknown approval type' };
  if (approval.requestedBy === user.id && !user.isOwner) return { ok: false, reason: 'You cannot approve your own request' };
  const eff = await permissionService.getEffective(user, approval.warehouseId);
  if (!eff.permissions.has(rule.right)) return { ok: false, reason: 'No right to approve this' };
  if (approval.type === 'discount') {
    const key = approval.requiredLimitKey || 'discount.retail.maxPercent';
    const limit = eff.unlimited ? Infinity : (eff.limits[key] ?? -1);
    if (Number(approval.amount) > limit) return { ok: false, reason: `Above your limit (${limit}%)` };
  } else if (rule.limitKey && approval.amount !== null) {
    const limit = eff.unlimited ? Infinity : (eff.limits[rule.limitKey] ?? -1);
    if (Number(approval.amount) > limit) return { ok: false, reason: `Above your limit (${limit})` };
  }
  return { ok: true };
}

router.get('/', permit.any(['approval.view', 'po.approve', 'stock.adjust.approve', 'expense.approve', 'sale.discount.approve']), handle(async (req) => {
  const where = scopeWhere(req);
  where.status = req.query.status || 'pending';
  const rows = await Approval.findAll({ where, include: [{ model: User, as: 'Requester', attributes: ['name'] }, { model: User, as: 'Decider', attributes: ['name'] },
    { model: Warehouse, attributes: ['code', 'name'] }], order: [['requestedAt', 'DESC']], ...page(req) });
  const out = [];
  for (const a of rows) out.push({ ...a.toJSON(), canDecide: a.status === 'pending' ? (await canDecide(req.user, a)).ok : false });
  return out;
}));

// Requests made by me (so the cashier can resubmit once approved).
router.get('/mine', handle(async (req) => Approval.findAll({ where: { requestedBy: req.user.id }, order: [['requestedAt', 'DESC']], limit: 50 })));

router.post('/:id/:decision(approve|reject)', handle(async (req) => tx(async (t) => {
  const a = await Approval.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!a || a.status !== 'pending') throw fail('Approval is not pending');
  const check = await canDecide(req.user, a);
  if (!check.ok) throw fail(check.reason, 403);
  const rule = RULES[a.type];
  if (req.params.decision === 'approve') {
    if (rule.run) await rule.run(a, req.user.id, t);
    // Actions run here are finished; others wait for the resubmit.
    await a.update({ status: rule.run ? 'used' : 'approved', decidedBy: req.user.id, decidedAt: new Date(), comment: req.body.comment || null }, { transaction: t });
  } else {
    if (rule.reject) await rule.reject(a, t);
    await a.update({ status: 'rejected', decidedBy: req.user.id, decidedAt: new Date(), comment: req.body.comment || null }, { transaction: t });
  }
  await auditService.log(req, { module: 'approvals', action: req.params.decision.toUpperCase(), recordType: 'approval', recordId: a.id, newValue: { type: a.type, refId: a.refId }, warehouseId: a.warehouseId }, t);
  t.afterCommit(() => approvalService.notify({ kind: `approval_${req.params.decision}d`, type: a.type, warehouseId: a.warehouseId, approvalId: a.id, requestedBy: a.requestedBy }));
  return a;
})));

module.exports = router;
