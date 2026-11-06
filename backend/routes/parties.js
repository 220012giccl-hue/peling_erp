// Customers and suppliers (shared by all warehouses) with ledger, balance and ageing.
// Balances come only from party_ledger.
const express = require('express');
const { Op, fn, col } = require('sequelize');
const { Customer, Supplier, PartyLedger, Invoice, PurchaseBill, Warehouse } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const ledgerService = require('../services/ledgerService');
const auditService = require('../services/auditService');
const { handle, tx, fail, writeWarehouse, scopeWhere } = require('../utils/http');
const { toP, fromP } = require('../utils/money');
const router = express.Router();

router.use(auth, warehouseScope);

const CUSTOMER_FIELDS = ['name', 'shopName', 'phone', 'email', 'address', 'city', 'area', 'customerType', 'priceType', 'taxNo', 'homeWarehouseId', 'salesmanUserId', 'isActive'];
const SUPPLIER_FIELDS = ['name', 'contactPerson', 'phone', 'email', 'address', 'city', 'category', 'taxNo', 'paymentTermsDays', 'isActive'];
const pick = (body, fields) => Object.fromEntries(fields.filter(f => body[f] !== undefined).map(f => [f, body[f] === '' ? null : body[f]]));

async function balances(partyType, ids, req) {
  if (!ids.length) return {};
  const where = { partyType, partyId: ids, ...scopeWhere(req) };
  const rows = await PartyLedger.findAll({ where, attributes: ['partyId', [fn('SUM', col('debit')), 'd'], [fn('SUM', col('credit')), 'c']], group: ['partyId'], raw: true });
  return Object.fromEntries(rows.map(r => {
    const net = fromP(toP(r.d) - toP(r.c));
    return [r.partyId, partyType === 'customer' ? net : -net];
  }));
}

async function nextCode(Model, prefix) {
  const n = await Model.count({ where: { code: { [Op.like]: `${prefix}-%` } } });
  return `${prefix}-${String(n + 1).padStart(5, '0')}`;
}

// ---------------- customers ----------------
router.get('/customers', permit('customer.view'), handle(async (req) => {
  const where = { isWalkIn: { [Op.ne]: true } };
  if (req.query.type) where.customerType = req.query.type;
  if (req.query.search) {
    const s = `%${req.query.search}%`;
    where[Op.or] = [{ name: { [Op.like]: s } }, { shopName: { [Op.like]: s } }, { phone: { [Op.like]: s } }, { code: { [Op.like]: s } }];
  }
  if (req.query.withWalkIn === '1') delete where.isWalkIn;
  const rows = await Customer.findAll({ where, attributes: { exclude: ['portalPasswordHash'] }, order: [['name', 'ASC']], limit: 500 });
  const bal = await balances('customer', rows.map(r => r.id), req);
  return rows.map(r => ({ ...r.toJSON(), balance: bal[r.id] || 0 }));
}));

router.get('/customers/walk-in', permit('customer.view'), handle(async () => {
  const [c] = await Customer.findOrCreate({ where: { isWalkIn: true }, defaults: { name: 'Walk-in Customer', isWalkIn: true } });
  return c;
}));

router.post('/customers', permit('customer.manage'), handle(async (req) => {
  const data = pick(req.body, CUSTOMER_FIELDS);
  if (!data.name) throw fail('Name is required');
  const canCredit = req.user.isOwner || req.rights.permissions.has('customer.creditLimit.edit');
  return tx(async (t) => {
    const c = await Customer.create({
      ...data, code: await nextCode(Customer, 'C'),
      creditLimit: canCredit ? Number(req.body.creditLimit || 0) : 0, creditDays: canCredit ? Number(req.body.creditDays || 0) : 0,
      openingBalance: Number(req.body.openingBalance || 0),
    }, { transaction: t });
    if (Number(req.body.openingBalance)) {
      const warehouseId = writeWarehouse(req);
      const amt = Number(req.body.openingBalance);
      await ledgerService.post({ partyType: 'customer', partyId: c.id, warehouseId, docType: 'opening', docId: c.id, docNo: c.code,
        debit: amt > 0 ? amt : 0, credit: amt < 0 ? -amt : 0, narration: 'Opening balance' }, t);
    }
    await auditService.log(req, { module: 'customers', action: 'CREATE', recordType: 'customer', recordId: c.id, newValue: data }, t);
    return c;
  });
}));

router.put('/customers/:id', permit('customer.manage'), handle(async (req) => {
  const c = await Customer.findByPk(req.params.id);
  if (!c) throw fail('Customer not found', 404);
  const data = pick(req.body, CUSTOMER_FIELDS);
  if (req.body.creditLimit !== undefined || req.body.creditDays !== undefined) {
    if (!(req.user.isOwner || req.rights.permissions.has('customer.creditLimit.edit'))) throw fail('No right to change credit limit', 403);
    if (req.body.creditLimit !== undefined) data.creditLimit = Number(req.body.creditLimit || 0);
    if (req.body.creditDays !== undefined) data.creditDays = Number(req.body.creditDays || 0);
  }
  const before = c.toJSON();
  await c.update(data);
  await auditService.log(req, { module: 'customers', action: 'UPDATE', recordType: 'customer', recordId: c.id, oldValue: before, newValue: data });
  return c;
}));

// ---------------- suppliers ----------------
router.get('/suppliers', permit('supplier.view'), handle(async (req) => {
  const where = {};
  if (req.query.search) {
    const s = `%${req.query.search}%`;
    where[Op.or] = [{ name: { [Op.like]: s } }, { phone: { [Op.like]: s } }, { code: { [Op.like]: s } }];
  }
  const rows = await Supplier.findAll({ where, order: [['name', 'ASC']], limit: 500 });
  const bal = await balances('supplier', rows.map(r => r.id), req);
  return rows.map(r => ({ ...r.toJSON(), balance: bal[r.id] || 0 }));
}));

router.post('/suppliers', permit('supplier.manage'), handle(async (req) => {
  const data = pick(req.body, SUPPLIER_FIELDS);
  if (!data.name) throw fail('Name is required');
  return tx(async (t) => {
    const s = await Supplier.create({ ...data, code: await nextCode(Supplier, 'S'), openingBalance: Number(req.body.openingBalance || 0) }, { transaction: t });
    if (Number(req.body.openingBalance)) {
      const warehouseId = writeWarehouse(req);
      const amt = Number(req.body.openingBalance); // positive = we owe them
      await ledgerService.post({ partyType: 'supplier', partyId: s.id, warehouseId, docType: 'opening', docId: s.id, docNo: s.code,
        credit: amt > 0 ? amt : 0, debit: amt < 0 ? -amt : 0, narration: 'Opening balance' }, t);
    }
    return s;
  });
}));

router.put('/suppliers/:id', permit('supplier.manage'), handle(async (req) => {
  const s = await Supplier.findByPk(req.params.id);
  if (!s) throw fail('Supplier not found', 404);
  return s.update(pick(req.body, SUPPLIER_FIELDS));
}));

// ---------------- ledger / statement ----------------
router.get('/:type(customers|suppliers)/:id/ledger', permit.any(['customer.view', 'supplier.view', 'report.party']), handle(async (req) => {
  const partyType = req.params.type === 'customers' ? 'customer' : 'supplier';
  const where = { partyType, partyId: req.params.id, ...scopeWhere(req) };
  const from = req.query.from ? new Date(req.query.from) : null;
  const to = req.query.to ? new Date(`${req.query.to}T23:59:59`) : null;
  let openingP = 0;
  if (from) {
    const before = await PartyLedger.findOne({ where: { ...where, entryDate: { [Op.lt]: from } }, attributes: [[fn('SUM', col('debit')), 'd'], [fn('SUM', col('credit')), 'c']], raw: true });
    openingP = toP(before?.d) - toP(before?.c);
  }
  const rangeWhere = { ...where };
  if (from || to) rangeWhere.entryDate = { ...(from ? { [Op.gte]: from } : {}), ...(to ? { [Op.lte]: to } : {}) };
  const rows = await PartyLedger.findAll({ where: rangeWhere, include: [{ model: Warehouse, attributes: ['code'] }], order: [['entryDate', 'ASC'], ['createdAt', 'ASC']] });
  let runP = openingP;
  const sign = partyType === 'customer' ? 1 : -1;
  const entries = rows.map(r => {
    runP += toP(r.debit) - toP(r.credit);
    return { ...r.toJSON(), balance: fromP(sign * runP) };
  });
  return { opening: fromP(sign * openingP), closing: fromP(sign * runP), entries };
}));

// Receivable / payable ageing by due date: 0-30, 31-60, 61-90, 90+.
router.get('/ageing/:type(customers|suppliers)', permit('report.party'), handle(async (req) => {
  const isCust = req.params.type === 'customers';
  const Model = isCust ? Invoice : PurchaseBill;
  const where = { ...scopeWhere(req), dueAmount: { [Op.gt]: 0 }, status: 'posted' };
  const docs = await Model.findAll({ where, include: [isCust ? { model: Customer, attributes: ['id', 'name', 'phone'] } : { model: Supplier, attributes: ['id', 'name', 'phone'] }] });
  const today = Date.now();
  const byParty = {};
  for (const d of docs) {
    const party = isCust ? d.Customer : d.Supplier;
    const base = d.dueDate ? new Date(d.dueDate) : new Date(isCust ? d.invoiceDate : d.billDate);
    const days = Math.floor((today - base.getTime()) / 86400000);
    const bucket = days <= 30 ? 'd0_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90_plus';
    const p = (byParty[party.id] ||= { party, d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 });
    p[bucket] = fromP(toP(p[bucket]) + toP(d.dueAmount));
    p.total = fromP(toP(p.total) + toP(d.dueAmount));
  }
  return Object.values(byParty).sort((a, b) => b.total - a.total);
}));

module.exports = router;
