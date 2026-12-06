// Warehouses: list, create, edit (incl. head and number series), activate/deactivate.
const express = require('express');
const { sequelize, Warehouse, User, DocSequence, UserWarehouseRole, Role, CashAccount } = require('../models');
const { auth } = require('../middleware/auth');
const permit = require('../middleware/permit');
const permissionService = require('../services/permissionService');
const auditService = require('../services/auditService');
const router = express.Router();

router.use(auth);

const DOC_TYPES = ['RS', 'WS', 'QT', 'SO', 'PO', 'GRN', 'PB', 'PR', 'SR', 'RCV', 'PAY', 'TRF', 'GPO', 'GPI', 'ADJ', 'CNT', 'EXP'];
const EDITABLE = ['code', 'name', 'type', 'isHeadOffice', 'canSell', 'canPurchase', 'saleRetail', 'saleWholesale',
  'allowNegativeStock', 'address', 'city', 'phone'];
const { Op } = require('sequelize');
const fail = (status, message) => Object.assign(new Error(message), { status });

async function createSequences(warehouse, transaction) {
  await DocSequence.bulkCreate(DOC_TYPES.map(docType => ({
    warehouseId: warehouse.id, docType, prefix: `${warehouse.code}-${docType}-`, nextNo: 1, padding: 6,
  })), { transaction, ignoreDuplicates: true });
  await CashAccount.findOrCreate({ where: { warehouseId: warehouse.id, type: 'cash', isDefault: true },
    defaults: { warehouseId: warehouse.id, name: 'Cash in hand', type: 'cash', isDefault: true }, transaction });
}

// The head must have a role in that warehouse.
async function assertHeadValid(headUserId, warehouseId) {
  if (!headUserId) return;
  const user = await User.findByPk(headUserId);
  if (!user || !user.isActive) throw fail(400, 'Head user not found or inactive');
  if (!warehouseId) return;
  const has = await UserWarehouseRole.findOne({ where: { userId: headUserId, warehouseId } });
  if (!has && !user.allWarehouses) throw fail(400, 'Give the head a role in this warehouse first (e.g. Warehouse Manager)');
}

// The owner account is not shown to anyone else, even when set as a warehouse head.
function hideOwnerHead(req, w) {
  if (w.Head?.isOwner && !req.user.isOwner) return { ...w, Head: null, headUserId: null };
  return w;
}

router.get('/', async (req, res) => {
  try {
    const accessible = await permissionService.accessibleWarehouseIds(req.user);
    const where = {};
    if (accessible !== null) where.id = accessible;
    if (req.query.active === '1') where.isActive = true;
    const rows = await Warehouse.findAll({
      where, include: [{ model: User, as: 'Head', attributes: ['id', 'name', 'email', 'phone', 'isOwner'] }],
      order: [['isHeadOffice', 'DESC'], ['name', 'ASC']],
    });
    res.json(rows.map(w => hideOwnerHead(req, w.toJSON())));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Names of all active warehouses (e.g. to pick a transfer destination).
router.get('/directory', async (req, res) => {
  try {
    res.json(await Warehouse.findAll({ where: { isActive: true }, attributes: ['id', 'code', 'name', 'type'], order: [['name', 'ASC']] }));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const accessible = await permissionService.accessibleWarehouseIds(req.user);
    if (accessible !== null && !accessible.includes(req.params.id)) return res.status(403).json({ message: 'No access to this warehouse' });
    if (!(await permissionService.can(req.user, 'warehouse.view', req.params.id))) {
      return res.status(403).json({ message: 'You do not have permission for this action' });
    }
    const w = await Warehouse.findByPk(req.params.id, {
      include: [{ model: User, as: 'Head', attributes: ['id', 'name', 'email', 'phone', 'isOwner'] }, { model: DocSequence }],
    });
    if (!w) return res.status(404).json({ message: 'Warehouse not found' });
    const staff = await UserWarehouseRole.findAll({
      where: { warehouseId: w.id },
      include: [{ model: User, attributes: ['id', 'name', 'email', 'phone', 'isActive', 'isOwner'] }, { model: Role, attributes: ['id', 'code', 'name', 'rank'] }],
    });
    res.json({ ...hideOwnerHead(req, w.toJSON()), staff: staff.filter(s => req.user.isOwner || !s.User?.isOwner) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});


// Only one warehouse can be the head office.
async function assertOneHeadOffice(isHeadOffice, ownId, t) {
  if (!isHeadOffice) return;
  const other = await Warehouse.findOne({ where: { isHeadOffice: true, ...(ownId ? { id: { [Op.ne]: ownId } } : {}) }, transaction: t });
  if (other) throw fail(400, `${other.name} (${other.code}) is already the head office. Only one warehouse can be the head office.`);
}

router.post('/', permit('warehouse.manage'), async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const data = {};
    for (const f of EDITABLE) if (req.body[f] !== undefined) data[f] = req.body[f];
    if (!data.code || !data.name) throw fail(400, 'Code and name are required');
    data.code = String(data.code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    await assertOneHeadOffice(data.isHeadOffice, null, t);
    const w = await Warehouse.create(data, { transaction: t });
    await createSequences(w, t);
    await auditService.log(req, { module: 'warehouses', action: 'CREATE', recordType: 'warehouse', recordId: w.id, newValue: data, warehouseId: w.id }, t);
    await t.commit();
    res.status(201).json(w);
  } catch (err) {
    await t.rollback();
    const msg = err.name === 'SequelizeUniqueConstraintError' ? 'This warehouse code is already used' : err.message;
    res.status(err.status || 400).json({ message: msg });
  }
});

router.put('/:id', permit('warehouse.edit'), async (req, res) => {
  const t = await sequelize.transaction();
  try {
    const w = await Warehouse.findByPk(req.params.id, { transaction: t });
    if (!w) throw fail(404, 'Warehouse not found');
    const before = w.toJSON();
    const changes = {};
    for (const f of EDITABLE) if (req.body[f] !== undefined) changes[f] = req.body[f];
    if (changes.code) changes.code = String(changes.code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    if (changes.isHeadOffice && !w.isHeadOffice) await assertOneHeadOffice(true, w.id, t);
    if (req.body.headUserId !== undefined) {
      await assertHeadValid(req.body.headUserId, w.id);
      changes.headUserId = req.body.headUserId || null;
    }
    await w.update(changes, { transaction: t });

    // New code → new prefix for new documents only; numbers continue.
    if (changes.code && changes.code !== before.code) {
      const seqs = await DocSequence.findAll({ where: { warehouseId: w.id }, transaction: t });
      for (const s of seqs) {
        if (s.prefix.startsWith(`${before.code}-`)) await s.update({ prefix: s.prefix.replace(`${before.code}-`, `${changes.code}-`) }, { transaction: t });
      }
    }
    await auditService.log(req, { module: 'warehouses', action: 'UPDATE', recordType: 'warehouse', recordId: w.id, oldValue: before, newValue: changes, warehouseId: w.id }, t);
    await t.commit();
    res.json(w);
  } catch (err) {
    await t.rollback();
    const msg = err.name === 'SequelizeUniqueConstraintError' ? 'This warehouse code is already used' : err.message;
    res.status(err.status || 400).json({ message: msg });
  }
});

router.put('/:id/status', permit('warehouse.manage'), async (req, res) => {
  try {
    const w = await Warehouse.findByPk(req.params.id);
    if (!w) return res.status(404).json({ message: 'Warehouse not found' });
    const isActive = !!req.body.isActive;
    // TODO(stock phase): block deactivation while warehouse_stock or open documents exist.
    await w.update({ isActive });
    await auditService.log(req, { module: 'warehouses', action: isActive ? 'ACTIVATE' : 'DEACTIVATE', recordType: 'warehouse', recordId: w.id, warehouseId: w.id });
    res.json(w);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Edit a number series: prefix, and next number (can only go up).
router.put('/:id/sequences/:docType', permit('warehouse.edit'), async (req, res) => {
  try {
    const s = await DocSequence.findOne({ where: { warehouseId: req.params.id, docType: req.params.docType } });
    if (!s) return res.status(404).json({ message: 'Sequence not found' });
    const before = s.toJSON();
    const changes = {};
    if (req.body.prefix) changes.prefix = String(req.body.prefix).slice(0, 20);
    if (req.body.nextNo !== undefined) {
      const n = parseInt(req.body.nextNo, 10);
      if (!(n >= s.nextNo)) return res.status(400).json({ message: `Next number can only go up (current ${s.nextNo})` });
      changes.nextNo = n;
    }
    await s.update(changes);
    await auditService.log(req, { module: 'warehouses', action: 'UPDATE_SEQUENCE', recordType: 'warehouse', recordId: req.params.id, oldValue: before, newValue: changes, warehouseId: req.params.id });
    res.json(s);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

module.exports = router;
module.exports.createSequences = createSequences;
