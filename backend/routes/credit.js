// Credit: who owes how much, which invoices are open, the full history, and clearing invoice by invoice.
// Clearing always makes real receipts, so the cash book, ledger and reports stay correct.
const express = require('express');
const { Op, fn, col } = require('sequelize');
const { SaleReturn, SaleReturnItem, Invoice, Customer, PartyLedger, CustomerReceipt, ReceiptAllocation, Warehouse, User, GatePass, GatePassItem, ProductVariant, Product, Unit } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const salesService = require('../services/salesService');
const ledgerService = require('../services/ledgerService');
const permissionService = require('../services/permissionService');
const auditService = require('../services/auditService');
const { handle, tx, fail, scopeWhere, writeWarehouse } = require('../utils/http');
const { toP, fromP } = require('../utils/money');
const router = express.Router();

router.use(auth, warehouseScope);

const VIEW = ['customer.view', 'report.party'];
const METHODS = ['cash', 'card', 'bank', 'cheque', 'online'];
const isOverdue = (i, now) => i.dueDate && new Date(i.dueDate) < now;
const safeCustomer = { exclude: ['portalPasswordHash'] };

const unbilledWhere = (req) => ({ ...scopeWhere(req), type: 'shop_delivery', billedInvoiceId: null, status: ['issued', 'verified', 'rejected'] });
const openWhere = (req) => ({ ...scopeWhere(req), status: 'posted', dueAmount: { [Op.gt]: 0 } });

async function ledgerTotalsP(req, customerId, transaction) {
  const rows = await PartyLedger.findAll({
    where: { partyType: 'customer', ...(customerId ? { partyId: customerId } : {}), ...scopeWhere(req) },
    attributes: ['partyId', [fn('SUM', col('debit')), 'd'], [fn('SUM', col('credit')), 'c']], group: ['partyId'], raw: true, transaction,
  });
  return Object.fromEntries(rows.map(r => [r.partyId, toP(r.d) - toP(r.c)]));
}

// Everyone with money to pay in the selected branch (or all branches for the Owner).
router.get('/', permit.any(VIEW), handle(async (req) => {
  const now = new Date();
  const open = await Invoice.findAll({ where: openWhere(req), attributes: ['customerId', 'dueAmount', 'dueDate', 'invoiceDate'], raw: true });
  const ledger = await ledgerTotalsP(req);
  const byCustomer = {};
  for (const i of open) {
    const c = (byCustomer[i.customerId] ||= { invoices: 0, dueP: 0, overdueP: 0, oldest: i.invoiceDate });
    c.invoices += 1;
    c.dueP += toP(i.dueAmount);
    if (isOverdue(i, now)) c.overdueP += toP(i.dueAmount);
    if (new Date(i.invoiceDate) < new Date(c.oldest)) c.oldest = i.invoiceDate;
  }
  const passRows = await GatePass.findAll({ where: unbilledWhere(req), attributes: ['partyId', [fn('COUNT', col('id')), 'n']], group: ['partyId'], raw: true });
  const passCount = Object.fromEntries(passRows.map(p => [p.partyId, Number(p.n)]));
  const ids = [...new Set([...Object.keys(byCustomer), ...Object.entries(ledger).filter(([, p]) => p > 0).map(([id]) => id), ...Object.keys(passCount)])];
  if (!ids.length) return { rows: [], totals: { customers: 0, credit: 0, overdue: 0 } };
  const customers = await Customer.findAll({ where: { id: ids }, attributes: ['id', 'code', 'name', 'shopName', 'phone', 'customerType', 'creditLimit', 'creditDays', 'isWalkIn'] });
  const rows = customers.filter(c => !c.isWalkIn).map(c => {
    const s = byCustomer[c.id] || { invoices: 0, dueP: 0, overdueP: 0, oldest: null };
    const balanceP = ledger[c.id] || 0;
    const limitP = toP(c.creditLimit);
    return { ...c.toJSON(), credit: fromP(balanceP), invoices: s.invoices, overdue: fromP(s.overdueP), oldest: s.oldest, limitLeft: limitP > 0 ? fromP(limitP - balanceP) : null, unbilledPasses: passCount[c.id] || 0 };
  }).filter(r => r.credit > 0 || r.unbilledPasses > 0).sort((a, b) => b.credit - a.credit);
  return { rows, totals: {
    customers: rows.filter(r => r.credit > 0).length,
    credit: fromP(rows.reduce((a, r) => a + toP(r.credit), 0)),
    overdue: fromP(rows.reduce((a, r) => a + toP(r.overdue), 0)),
  } };
}));

// One customer: open invoices and the complete history with what each payment cleared.
router.get('/:customerId', permit.any(VIEW), handle(async (req) => {
  const customer = await Customer.findByPk(req.params.customerId, { attributes: safeCustomer });
  if (!customer) throw fail('Customer not found', 404);
  const now = new Date();
  const open = await Invoice.findAll({
    where: { ...openWhere(req), customerId: customer.id }, include: [{ model: Warehouse, attributes: ['code'] }], order: [['invoiceDate', 'ASC'], ['docNo', 'ASC']],
  });
  const entries = await PartyLedger.findAll({
    where: { partyType: 'customer', partyId: customer.id, ...scopeWhere(req) }, include: [{ model: Warehouse, attributes: ['code'] }], order: [['entryDate', 'ASC'], ['createdAt', 'ASC'], ['debit', 'DESC']],
  });
  const receiptIds = entries.filter(e => e.docType === 'receipt' || e.docType === 'receipt_reverse').map(e => e.docId);
  const receipts = receiptIds.length ? await CustomerReceipt.findAll({
    where: { id: receiptIds }, include: [{ model: ReceiptAllocation, as: 'Allocations', include: [{ model: Invoice, attributes: ['docNo'] }] }],
  }) : [];
  const users = Object.fromEntries((await User.findAll({ where: { id: [...new Set(receipts.map(r => r.postedBy).filter(Boolean))] }, attributes: ['id', 'name'] })).map(u => [u.id, u.name]));
  const byId = Object.fromEntries(receipts.map(r => [r.id, r]));
  let runP = 0;
  const history = entries.map(e => {
    runP += toP(e.debit) - toP(e.credit);
    const r = e.docType === 'receipt' ? byId[e.docId] : null;
    return {
      id: e.id, date: e.entryDate, warehouse: e.Warehouse?.code, type: e.docType, docNo: e.docNo, narration: e.narration,
      debit: Number(e.debit), credit: Number(e.credit), balance: fromP(runP), method: r?.method || null, by: r ? users[r.postedBy] || null : null,
      cleared: r ? r.Allocations.map(a => ({ docNo: a.Invoice?.docNo, amount: Number(a.amount) })) : [],
    };
  });
  const dueP = open.reduce((a, i) => a + toP(i.dueAmount), 0);
  const passes = await GatePass.findAll({ where: { ...unbilledWhere(req), partyId: customer.id }, include: [Warehouse, { model: GatePassItem, as: 'Items', include: [{ model: ProductVariant, include: [{ model: Product, attributes: ['name'] }] }, { model: Unit, attributes: ['code'] }] }], order: [['issuedAt', 'ASC'], [{ model: GatePassItem, as: 'Items' }, 'lineNo', 'ASC']] });
  return {
    customer, credit: fromP(runP), otherBalance: fromP(runP - dueP),
    invoices: open.map(i => ({
      id: i.id, docNo: i.docNo, warehouseId: i.warehouseId, warehouse: i.Warehouse?.code, date: i.invoiceDate, dueDate: i.dueDate, total: Number(i.grandTotal),
      returned: Number(i.returnedAmount), received: Number(i.receivedAmount), due: Number(i.dueAmount), overdue: !!isOverdue(i, now),
    })),
    history,
    returns: (await SaleReturn.findAll({ where: { ...scopeWhere(req), customerId: customer.id, invoiceId: null, status: 'received', refundAmount: 0, adjustedAt: null }, include: [{ model: Warehouse, attributes: ['code'] }], order: [['returnDate', 'ASC']] }))
      .map(r => ({ id: r.id, docNo: r.docNo, warehouse: r.Warehouse?.code, date: r.returnDate, reason: r.reason, amount: Number(r.totalAmount) })),
    passes: passes.map(p => ({
      id: p.id, docNo: p.docNo, warehouse: p.Warehouse?.code, date: p.issuedAt, status: p.status, revision: p.revision, total: Number(p.totalAmount),
      items: p.Items.filter(i => Number(i.qty) > 0).map(i => ({ id: i.id, item: i.ProductVariant?.Product?.name, size: i.ProductVariant?.sizeLabel, qty: Number(i.qty), unit: i.Unit?.code, rate: Number(i.rate), lineTotal: Number(i.lineTotal) })),
    })),
  };
}));

// An open return comes off the customer's credit once, for its exact amount, with no cash movement.
router.post('/adjust-return', permit('credit.adjust'), handle(async (req) => tx(async (t) => {
  const ret = await SaleReturn.findByPk(req.body.returnId, { include: [{ model: SaleReturnItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!ret || ret.invoiceId) throw fail('Open return not found', 404);
  if (req.scope.warehouseIds && !req.scope.warehouseIds.includes(ret.warehouseId)) throw fail('Return belongs to another warehouse', 403);
  if (req.scope.warehouseId && req.scope.warehouseId !== ret.warehouseId) throw fail('Return belongs to another warehouse', 403);
  if (ret.status !== 'received') throw fail('Receive the goods first');
  if (ret.adjustedAt) throw fail(`${ret.docNo} is already adjusted`);
  if (toP(ret.refundAmount) > 0 || ret.refundMethod) throw fail(`${ret.docNo} is refunded and cannot be adjusted`);
  const customer = await Customer.findByPk(ret.customerId, { transaction: t });
  if (!customer || customer.isWalkIn) throw fail('A walk-in customer has no credit');
  const totalP = toP(ret.totalAmount);
  const costP = ret.Items.filter(i => i.restock).reduce((a, i) => a + Math.round(Number(i.qtyPcs) * toP(i.unitCost)), 0);
  let leftP = totalP;
  const open = await Invoice.findAll({ where: { warehouseId: ret.warehouseId, customerId: customer.id, status: 'posted', dueAmount: { [Op.gt]: 0 } }, order: [['invoiceDate', 'ASC'], ['docNo', 'ASC']], transaction: t, lock: t.LOCK.UPDATE });
  for (const inv of open) {
    if (leftP <= 0) break;
    const takeP = Math.min(leftP, toP(inv.dueAmount));
    const dueP = toP(inv.dueAmount) - takeP;
    await inv.update({ returnedAmount: fromP(toP(inv.returnedAmount) + takeP), returnedCost: fromP(toP(inv.returnedCost) + Math.round(costP * takeP / totalP)), dueAmount: fromP(dueP),
      paymentStatus: dueP <= 0 ? 'paid' : (toP(inv.receivedAmount) > 0 ? 'partly_paid' : 'credit') }, { transaction: t });
    leftP -= takeP;
  }
  await ledgerService.post({ partyType: 'customer', partyId: customer.id, warehouseId: ret.warehouseId, docType: 'sale_return', docId: ret.id, docNo: ret.docNo,
    credit: Number(ret.totalAmount), narration: `Open return adjusted in credit by ${req.user.name}` }, t);
  await ret.update({ adjustedAt: new Date(), adjustedBy: req.user.id }, { transaction: t });
  await auditService.log(req, { module: 'receipts', action: 'ADJUST_RETURN', recordType: 'sale_return', recordId: ret.id, newValue: { docNo: ret.docNo, amount: ret.totalAmount } }, t);
  return { docNo: ret.docNo, amount: Number(ret.totalAmount) };
})));

// body: { customerId, method, reference, items:[{ invoiceId, amount }], onAccount }
// One receipt per branch, because each branch keeps its own cash. All or nothing.
router.post('/clear', permit('receipt.post'), handle(async (req) => tx(async (t) => {
  const { customerId, reference } = req.body;
  const method = req.body.method || 'cash';
  if (!METHODS.includes(method)) throw fail('Choose cash, card, bank, cheque or online');
  const customer = await Customer.findByPk(customerId, { transaction: t });
  if (!customer || customer.isWalkIn) throw fail('Pick a registered customer');
  const items = (req.body.items || []).filter(i => Number(i.amount) > 0);
  const onAccountP = toP(req.body.onAccount);
  if (!items.length && onAccountP <= 0) throw fail('Enter the amount to clear');
  if (new Set(items.map(i => i.invoiceId)).size !== items.length) throw fail('An invoice is listed twice');

  const perWarehouse = {};
  for (const item of items) {
    const inv = await Invoice.findByPk(item.invoiceId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!inv || inv.status !== 'posted' || inv.customerId !== customer.id) throw fail('Invoice cannot take this payment');
    if (req.scope.warehouseIds && !req.scope.warehouseIds.includes(inv.warehouseId)) throw fail('Invoice belongs to another warehouse', 403);
    if (toP(item.amount) > toP(inv.dueAmount)) throw fail(`${inv.docNo}: only ${Number(inv.dueAmount)} is still due`);
    (perWarehouse[inv.warehouseId] ||= []).push({ invoiceId: inv.id, amount: fromP(toP(item.amount)) });
  }
  const made = [];
  for (const [warehouseId, allocations] of Object.entries(perWarehouse)) {
    if (!(await permissionService.getEffective(req.user, warehouseId)).permissions.has('receipt.post')) throw fail('No right to clear credit in this warehouse', 403);
    const amount = fromP(allocations.reduce((a, x) => a + toP(x.amount), 0));
    const r = await salesService.createReceipt({ warehouseId, customerId: customer.id, amount, method, reference, notes: 'Credit cleared', userId: req.user.id }, t);
    await salesService.allocateAndPost(r, allocations, req.user.id, t);
    made.push(r.docNo);
  }
  if (onAccountP > 0) {
    const warehouseId = writeWarehouse(req);
    const dues = await Invoice.sum('dueAmount', { where: { warehouseId, customerId: customer.id, status: 'posted' }, transaction: t });
    const balanceP = (await ledgerTotalsP({ scope: { warehouseId } }, customer.id, t))[customer.id] || 0;
    if (onAccountP > balanceP - toP(dues || 0)) throw fail('This is more than the opening balance still due');
    const r = await salesService.createReceipt({ warehouseId, customerId: customer.id, amount: fromP(onAccountP), method, reference, notes: 'Opening balance', userId: req.user.id }, t);
    await salesService.allocateAndPost(r, [], req.user.id, t, { onAccount: true });
    made.push(r.docNo);
  }
  await auditService.log(req, { module: 'receipts', action: 'CLEAR_CREDIT', recordType: 'customer', recordId: customer.id, newValue: { method, items, onAccount: req.body.onAccount, receipts: made } }, t);
  return { receipts: made };
})));

module.exports = router;
