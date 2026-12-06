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
const { sequelize } = require('../models');
const { toP, fromP } = require('../utils/money');
const dates = require('../utils/dates');
const { isDryRun, runUnit, importRows, text, blank, yesNo, num } = require('../utils/importRun');
const router = express.Router();

router.use(auth, warehouseScope);

const CUSTOMER_FIELDS = ['name', 'shopName', 'phone', 'email', 'address', 'city', 'area', 'customerType', 'priceType', 'taxNo', 'homeWarehouseId', 'salesmanUserId', 'isActive', 'isDailyBilling'];
const SUPPLIER_FIELDS = ['name', 'companyName', 'contactPerson', 'phone', 'phone2', 'email', 'address', 'city', 'category', 'taxNo', 'notes', 'paymentTermsDays', 'isActive'];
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

router.get('/customers/:id', permit('customer.view'), handle(async (req) => {
  const c = await Customer.findByPk(req.params.id, { attributes: { exclude: ['portalPasswordHash'] } });
  if (!c || c.isWalkIn) throw fail('Customer not found', 404);
  const bal = await balances('customer', [c.id], req);
  return { ...c.toJSON(), balance: bal[c.id] || 0 };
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
    where[Op.or] = [{ name: { [Op.like]: s } }, { companyName: { [Op.like]: s } }, { phone: { [Op.like]: s } }, { code: { [Op.like]: s } }];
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

router.get('/suppliers/:id', permit('supplier.view'), handle(async (req) => {
  const s = await Supplier.findByPk(req.params.id);
  if (!s) throw fail('Supplier not found', 404);
  const bal = await balances('supplier', [s.id], req);
  return { ...s.toJSON(), balance: bal[s.id] || 0 };
}));

router.put('/suppliers/:id', permit('supplier.manage'), handle(async (req) => {
  const s = await Supplier.findByPk(req.params.id);
  if (!s) throw fail('Supplier not found', 404);
  return s.update(pick(req.body, SUPPLIER_FIELDS));
}));

// ---------------- bulk import (Excel / CSV rows from the browser) ----------------
// Matches existing parties by name (case-insensitive) and updates them; new ones are created.
// Opening balance is applied only when a party is created (in the selected warehouse).
// body.dryRun = true checks every row and saves nothing.
async function importParties(req, kind) {
  const dryRun = isDryRun(req);
  const rows = importRows(req);
  const isCust = kind === 'customer';
  const Model = isCust ? Customer : Supplier;
  const FIELDS = isCust ? CUSTOMER_FIELDS : SUPPLIER_FIELDS;
  const canCredit = req.user.isOwner || req.rights.permissions.has('customer.creditLimit.edit');
  const result = { dryRun, total: rows.length, created: 0, updated: 0, errors: [], notes: [], results: [] };
  const seen = new Map(); // name in this file -> first row
  let creditIgnored = 0;
  for (const r of rows) {
    const rowNo = r._row;
    const name = text(r.name).replace(/\s+/g, ' ');
    if (!name) { result.errors.push({ row: rowNo, message: 'Name is missing' }); continue; }
    const problems = [];
    const numbers = {};
    const numberCols = isCust ? [['creditLimit', 'Credit limit'], ['creditDays', 'Credit days']] : [['paymentTermsDays', 'Payment terms days']];
    for (const [k, label] of numberCols) {
      const n = num(r[k], label);
      if (n.error) problems.push(n.error); else if (n.value !== undefined) numbers[k] = n.value;
    }
    const opening = num(r.openingBalance, 'Opening balance', { min: -1e12 });
    if (opening.error) problems.push(opening.error);
    if (!blank(r.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(r.email))) problems.push('Email is not valid');
    const type = text(r.customerType).toLowerCase();
    if (isCust && type && !['retail', 'wholesale'].includes(type)) problems.push('Customer type must be retail or wholesale');
    const daily = isCust ? yesNo(r.isDailyBilling) : undefined;
    if (isCust && !blank(r.isDailyBilling) && daily === undefined) problems.push('Daily billing must be yes or no');
    const key = name.toLowerCase();
    if (seen.has(key)) problems.push(`"${name}" is already on row ${seen.get(key)} of this file`);
    if (problems.length) { result.errors.push({ row: rowNo, label: name, message: problems.join('. ') }); continue; }
    seen.set(key, rowNo);
    try {
      const action = await runUnit(dryRun, async (t) => {
        const data = pick(r, FIELDS);
        for (const f of Object.keys(data)) if (typeof data[f] === 'string') data[f] = data[f].trim() || null;
        delete data.creditLimit; delete data.creditDays;
        delete data.homeWarehouseId; delete data.salesmanUserId;
        if (data.isActive !== undefined) { const a = yesNo(r.isActive); if (a === undefined) delete data.isActive; else data.isActive = a; }
        data.name = name;
        if (isCust) {
          if (type) { data.customerType = type; if (!data.priceType) data.priceType = type; }
          if (daily !== undefined) data.isDailyBilling = daily; else delete data.isDailyBilling;
          if (canCredit) Object.assign(data, numbers);
          else if (numbers.creditLimit !== undefined || numbers.creditDays !== undefined) creditIgnored += 1;
        } else if (numbers.paymentTermsDays !== undefined) data.paymentTermsDays = numbers.paymentTermsDays;
        const existing = await Model.findOne({ where: sequelize.where(sequelize.fn('LOWER', sequelize.col('name')), key), transaction: t });
        if (existing) {
          await existing.update(data, { transaction: t });
          return 'update';
        }
        const open = opening.value || 0;
        const row = await Model.create({ ...data, code: await nextCode(Model, isCust ? 'C' : 'S'), openingBalance: open }, { transaction: t });
        if (open) {
          const warehouseId = writeWarehouse(req);
          await ledgerService.post({ partyType: kind, partyId: row.id, warehouseId, docType: 'opening', docId: row.id, docNo: row.code,
            debit: isCust ? (open > 0 ? open : 0) : (open < 0 ? -open : 0),
            credit: isCust ? (open < 0 ? -open : 0) : (open > 0 ? open : 0), narration: 'Opening balance (import)' }, t);
        }
        return 'create';
      });
      if (action === 'update') result.updated += 1; else result.created += 1;
      result.results.push({ rows: [rowNo], action, label: name,
        detail: action === 'update' ? 'Existing record will be updated' + (blank(r.openingBalance) ? '' : ' (opening balance is used only for new records)') : (opening.value ? `Opening balance Rs ${opening.value.toLocaleString('en-PK')}` : '') });
    } catch (err) {
      result.errors.push({ row: rowNo, label: name, message: err.message });
    }
  }
  if (creditIgnored) result.notes.push(`Credit limit and credit days were not changed on ${creditIgnored} row(s): only users with the right to change credit limits can set them`);
  if (!dryRun) await auditService.log(req, { module: isCust ? 'customers' : 'suppliers', action: 'IMPORT', newValue: { file: text(req.body.fileName) || null, rows: rows.length, created: result.created, updated: result.updated, errors: result.errors.length } });
  return result;
}
router.post('/customers/import', permit('customer.manage'), handle((req) => importParties(req, 'customer')));
router.post('/suppliers/import', permit('supplier.manage'), handle((req) => importParties(req, 'supplier')));

// ---------------- ledger / statement ----------------
router.get('/:type(customers|suppliers)/:id/ledger', permit.any(['customer.view', 'supplier.view', 'report.party']), handle(async (req) => {
  const partyType = req.params.type === 'customers' ? 'customer' : 'supplier';
  const where = { partyType, partyId: req.params.id, ...scopeWhere(req) };
  const from = req.query.from ? dates.dayStart(req.query.from) : null;
  const to = req.query.to ? dates.dayEnd(req.query.to) : null;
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
