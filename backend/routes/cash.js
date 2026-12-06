// Cash and bank accounts per warehouse (D11), cash book and expenses.
const express = require('express');
const { Op } = require('sequelize');
const { CashAccount, CashBook, Expense, ExpenseCategory, Warehouse, User } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const cashService = require('../services/cashService');
const sequenceService = require('../services/sequenceService');
const approvalService = require('../services/approvalService');
const permissionService = require('../services/permissionService');
const auditService = require('../services/auditService');
const { handle, tx, fail, scopeWhere, writeWarehouse, page } = require('../utils/http');
const { toP, fromP } = require('../utils/money');
const dates = require('../utils/dates');
const router = express.Router();

router.use(auth, warehouseScope);

router.get('/accounts', permit('cash.view'), handle(async (req) => {
  const rows = await CashAccount.findAll({ where: scopeWhere(req), include: [{ model: Warehouse, attributes: ['code', 'name'] }], order: [['warehouseId', 'ASC'], ['type', 'ASC']] });
  const out = [];
  for (const a of rows) out.push({ ...a.toJSON(), balance: await cashService.accountBalance(a) });
  return out;
}));

router.post('/accounts', permit('bank.manage'), handle(async (req) => {
  const warehouseId = writeWarehouse(req);
  const { name, type = 'bank', bankName, accountNo, openingBalance = 0 } = req.body;
  if (!name) throw fail('Name is required');
  return CashAccount.create({ warehouseId, name, type, bankName, accountNo, openingBalance: Number(openingBalance) });
}));

router.put('/accounts/:id', permit('bank.manage'), handle(async (req) => {
  const a = await CashAccount.findByPk(req.params.id);
  if (!a || a.warehouseId !== writeWarehouse(req)) throw fail('Account not found', 404);
  const changes = {};
  for (const f of ['name', 'bankName', 'accountNo', 'isActive']) if (req.body[f] !== undefined) changes[f] = req.body[f];
  return a.update(changes);
}));

router.get('/book', permit('cashbook.view'), handle(async (req) => {
  const where = scopeWhere(req);
  if (req.query.cashAccountId) where.cashAccountId = req.query.cashAccountId;
  const from = req.query.from ? dates.dayStart(req.query.from) : null;
  const to = req.query.to ? dates.dayEnd(req.query.to) : null;
  if (from || to) where.entryDate = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  const rows = await CashBook.findAll({ where, include: [{ model: CashAccount, attributes: ['name', 'type'] }, { model: User, attributes: ['name'] }], order: [['entryDate', 'ASC']], ...page(req, 2000) });
  const inP = rows.filter(r => r.direction === 'in').reduce((s, r) => s + toP(r.amount), 0);
  const outP = rows.filter(r => r.direction === 'out').reduce((s, r) => s + toP(r.amount), 0);
  return { entries: rows, totalIn: fromP(inP), totalOut: fromP(outP), net: fromP(inP - outP) };
}));

// ---------------- expenses ----------------
router.get('/expense-categories', permit.any(['expense.create', 'cash.view']), handle(() => ExpenseCategory.findAll({ order: [['name', 'ASC']] })));
// Expense heads (medical, lunch, rent ...): the Owner / approvers add, rename and remove unused ones.
const headName = (v) => String(v || '').trim().replace(/\s+/g, ' ').slice(0, 80);
async function assertHeadFree(name, ownId) {
  const other = await ExpenseCategory.findOne({ where: { name, ...(ownId ? { id: { [Op.ne]: ownId } } : {}) } });
  if (other) throw fail(`Expense head "${name}" already exists`);
}
router.post('/expense-categories', permit('expense.approve'), handle(async (req) => {
  const name = headName(req.body.name);
  if (!name) throw fail('Enter the name of the expense head');
  await assertHeadFree(name);
  return ExpenseCategory.create({ name, nature: req.body.nature === 'direct' ? 'direct' : 'indirect' });
}));
router.put('/expense-categories/:id', permit('expense.approve'), handle(async (req) => {
  const cat = await ExpenseCategory.findByPk(req.params.id);
  if (!cat) throw fail('Expense head not found', 404);
  const name = headName(req.body.name);
  if (!name) throw fail('Enter the name of the expense head');
  await assertHeadFree(name, cat.id);
  await cat.update({ name, ...(req.body.nature ? { nature: req.body.nature === 'direct' ? 'direct' : 'indirect' } : {}) });
  return cat;
}));
router.delete('/expense-categories/:id', permit('expense.approve'), handle(async (req) => {
  const cat = await ExpenseCategory.findByPk(req.params.id);
  if (!cat) throw fail('Expense head not found', 404);
  if (cat.isSystem) throw fail('This head is used by the system and cannot be removed');
  const used = await Expense.count({ where: { categoryId: cat.id } });
  if (used) throw fail(`"${cat.name}" has ${used} expense(s) and cannot be removed. Rename it instead.`);
  await cat.destroy();
  return { ok: true };
}));

// Filters: status, categoryId, from / to (expense date, YYYY-MM-DD).
function expenseWhere(req) {
  const where = { ...scopeWhere(req), docNo: { [Op.ne]: null } };
  if (req.query.status) where.status = req.query.status;
  if (req.query.categoryId) where.categoryId = req.query.categoryId;
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  const from = day(req.query.from); const to = day(req.query.to);
  if (from || to) where.date = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  return where;
}

router.get('/expenses', permit.any(['expense.create', 'expense.approve', 'cash.view']), handle(async (req) => (
  Expense.findAll({ where: expenseWhere(req), include: [ExpenseCategory, { model: CashAccount, attributes: ['name'] }, { model: Warehouse, attributes: ['code'] }, { model: User, attributes: ['name'] }], order: [['date', 'DESC'], ['createdAt', 'DESC']], ...page(req) })
)));

// Totals for the same filters: paid (approved) and waiting, and per head. Rejected ones are left out.
router.get('/expenses/summary', permit.any(['expense.create', 'expense.approve', 'cash.view']), handle(async (req) => {
  const where = expenseWhere(req);
  const rows = await Expense.findAll({ where: { ...where, status: where.status || { [Op.ne]: 'rejected' } }, attributes: ['categoryId', 'category', 'status', 'amount', 'taxAmount'], raw: true });
  const amt = (r) => toP(r.amount) + toP(r.taxAmount || 0);
  const heads = {};
  let paidP = 0; let pendingP = 0;
  for (const r of rows) {
    if (r.status === 'approved') paidP += amt(r); else pendingP += amt(r);
    const k = r.categoryId || r.category;
    heads[k] ||= { categoryId: r.categoryId, name: r.category, amountP: 0, count: 0 };
    heads[k].amountP += amt(r); heads[k].count += 1;
  }
  // Current head names (a head may have been renamed after the expense was entered).
  const cats = await ExpenseCategory.findAll({ where: { id: Object.values(heads).map(h => h.categoryId).filter(Boolean) }, attributes: ['id', 'name'], raw: true });
  const nameOf = Object.fromEntries(cats.map(c => [c.id, c.name]));
  const byHead = Object.values(heads).sort((a, b) => b.amountP - a.amountP || String(nameOf[a.categoryId] || a.name).localeCompare(String(nameOf[b.categoryId] || b.name))).map(h => ({ categoryId: h.categoryId, name: nameOf[h.categoryId] || h.name, amount: fromP(h.amountP), count: h.count }));
  return { total: fromP(paidP + pendingP), paid: fromP(paidP), pending: fromP(pendingP), count: rows.length, byHead };
}));

async function payExpense(exp, userId, cashAccountId, t) {
  const account = await cashService.resolveAccount(exp.warehouseId, cashAccountId || exp.cashAccountId, t);
  await cashService.post({ warehouseId: exp.warehouseId, cashAccountId: account.id, direction: 'out', amount: Number(exp.amount) + Number(exp.taxAmount || 0),
    refType: 'expense', refId: exp.id, refNo: exp.docNo, narration: exp.description || exp.category, userId }, t);
  await exp.update({ status: 'approved', cashAccountId: account.id, approvedBy: userId, approvedAt: new Date() }, { transaction: t });
}

// body: { categoryId, amount, taxAmount, date, description, cashAccountId }
router.post('/expenses', permit('expense.create'), handle(async (req) => tx(async (t) => {
  const warehouseId = writeWarehouse(req);
  const cat = await ExpenseCategory.findByPk(req.body.categoryId, { transaction: t });
  if (!cat) throw fail('Pick a category');
  if (!(Number(req.body.amount) > 0)) throw fail('Amount is required');
  const docNo = await sequenceService.next(warehouseId, 'EXP', t);
  const exp = await Expense.create({ docNo, warehouseId, categoryId: cat.id, category: cat.name, amount: Number(req.body.amount), taxAmount: Number(req.body.taxAmount || 0),
    date: req.body.date || new Date(), description: req.body.description, cashAccountId: req.body.cashAccountId || null, status: 'pending', userId: req.user.id }, { transaction: t });
  const eff = await permissionService.getEffective(req.user, warehouseId);
  const limit = eff.unlimited ? Infinity : (eff.limits['expense.approve.maxAmount'] ?? -1);
  if (eff.permissions.has('expense.approve') && Number(exp.amount) <= limit) await payExpense(exp, req.user.id, req.body.cashAccountId, t);
  else await approvalService.request({ warehouseId, type: 'expense', refType: 'expense', refId: exp.id, requestedBy: req.user.id, amount: Number(exp.amount),
    details: { docNo, category: cat.name }, requiredLimitKey: 'expense.approve.maxAmount' }, t);
  await auditService.log(req, { module: 'expenses', action: 'CREATE', recordType: 'expense', recordId: exp.id, newValue: req.body }, t);
  return exp;
})));

// Pay a pending expense (e.g. freight from a GRN). body: { cashAccountId }
router.post('/expenses/:id/pay', permit('expense.approve'), handle(async (req) => tx(async (t) => {
  const exp = await Expense.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!exp || exp.status !== 'pending') throw fail('Expense is not pending');
  if (exp.warehouseId !== writeWarehouse(req)) throw fail('Expense belongs to another warehouse');
  const { eff, limit } = await (async () => { const e = await permissionService.getEffective(req.user, exp.warehouseId); return { eff: e, limit: e.unlimited ? Infinity : (e.limits['expense.approve.maxAmount'] ?? -1) }; })();
  if (Number(exp.amount) > limit && !eff.unlimited) throw fail('Amount is above your approval limit', 403);
  await payExpense(exp, req.user.id, req.body.cashAccountId, t);
  return exp;
})));

module.exports = router;
module.exports.actions = {
  approveExpense: async (id, userId, t) => {
    const exp = await Expense.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!exp || exp.status !== 'pending') throw fail('Expense is not pending');
    await payExpense(exp, userId, null, t);
  },
  rejectExpense: async (id, t) => Expense.update({ status: 'rejected' }, { where: { id, status: 'pending' }, transaction: t }),
};
