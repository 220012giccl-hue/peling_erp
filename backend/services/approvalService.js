// Approvals for actions above a user's limit (discount, credit, PO amount, below-cost, ...).
// Flow: the action fails with 409 NEEDS_APPROVAL and creates a pending approval; a manager
// approves it in the inbox; the user resubmits the action with approvalId.
const { Approval } = require('../models');

const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });

const socket = require('../socket');

function notify(payload) {
  try { socket.getIo()?.emit('erp:notify', payload); } catch { /* sockets are optional */ }
}

async function request({ warehouseId, type, refType, refId, requestedBy, amount, details, requiredLimitKey }, transaction) {
  const a = await Approval.create({
    warehouseId, type, refType, refId, requestedBy, requestedAt: new Date(), amount, details, requiredLimitKey, status: 'pending',
  }, { transaction });
  const emit = () => notify({ kind: 'approval_requested', type, warehouseId, approvalId: a.id });
  if (transaction) transaction.afterCommit(emit); else emit();
  return a;
}

// Throws the standard "needs approval" error after creating the request.
async function requireApproval(args, message, transaction) {
  // Created outside the action's transaction so it survives the rollback.
  const a = await request(args);
  throw fail(message, 409, { code: 'NEEDS_APPROVAL', approvalId: a.id, approvalType: args.type });
}

// Checks an approval given with a resubmitted action and marks it used.
async function consume(approvalId, type, { warehouseId, amount } = {}, transaction) {
  if (!approvalId) return false;
  const a = await Approval.findByPk(approvalId, { transaction, lock: transaction?.LOCK.UPDATE });
  if (!a || a.type !== type) throw fail('Approval not found');
  if (a.status !== 'approved') throw fail(`Approval is ${a.status}`);
  if (warehouseId && a.warehouseId && a.warehouseId !== warehouseId) throw fail('Approval is for another warehouse');
  if (amount !== undefined && a.amount !== null && Number(amount) > Number(a.amount) + 0.001) {
    throw fail('Amount is higher than what was approved');
  }
  await a.update({ status: 'used' }, { transaction });
  return true;
}

module.exports = { request, requireApproval, consume, notify };
