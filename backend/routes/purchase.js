// Purchase module: PO → GRN → bill → payment, and purchase returns. Multi-Warehouse-Plan §5.
const express = require('express');
const { Op } = require('sequelize');
const {
  PurchaseOrder, PurchaseOrderItem, GoodsReceipt, GoodsReceiptItem, PurchaseBill, PurchaseBillItem,
  PurchaseReturn, PurchaseReturnItem, SupplierPayment, SupplierPaymentAllocation,
  Supplier, ProductVariant, Product, VariantUnit, Unit, Warehouse, Expense, ExpenseCategory, WarehouseStock,
} = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const stockService = require('../services/stockService');
const sequenceService = require('../services/sequenceService');
const ledgerService = require('../services/ledgerService');
const cashService = require('../services/cashService');
const approvalService = require('../services/approvalService');
const permissionService = require('../services/permissionService');
const gatePassService = require('../services/gatePassService');
const auditService = require('../services/auditService');
const docMath = require('../utils/docMath');
const { handle, tx, fail, protect, scopeWhere, writeWarehouse, page } = require('../utils/http');
const { round3, round4, toP, fromP } = require('../utils/money');
const router = express.Router();

router.use(auth, warehouseScope);

const itemInclude = { model: ProductVariant, include: [{ model: Product, attributes: ['id', 'name', 'code'] }] };
const lines = (Model) => ({ model: Model, as: 'Items', include: [itemInclude, { model: Unit, attributes: ['code'] }] });

async function factorOf(variantId, unitId, t) {
  const vu = await VariantUnit.findOne({ where: { variantId, unitId }, transaction: t });
  if (!vu) throw fail('Unit not set up for an item');
  return Number(vu.factor);
}

async function limitOf(user, warehouseId, key) {
  const eff = await permissionService.getEffective(user, warehouseId);
  return { eff, limit: eff.unlimited ? Infinity : (eff.limits[key] ?? -1) };
}

// ---------------- purchase orders ----------------
router.get('/orders', permit('po.view'), handle(async (req) => {
  const sw = scopeWhere(req);
  const where = sw.warehouseId ? { [Op.or]: [{ warehouseId: sw.warehouseId }, { deliveryWarehouseId: sw.warehouseId }] } : {};
  if (req.query.status) where.status = req.query.status;
  const rows = await PurchaseOrder.findAll({
    where, include: [Supplier, { model: Warehouse, attributes: ['code', 'name'] }, { model: Warehouse, as: 'DeliveryWarehouse', attributes: ['code', 'name'] }],
    order: [['createdAt', 'DESC']], ...page(req),
  });
  return rows;
}));

router.get('/orders/:id', permit('po.view'), handle(async (req) => {
  const po = await PurchaseOrder.findByPk(req.params.id, { include: [Supplier, lines(PurchaseOrderItem), { model: Warehouse, as: 'DeliveryWarehouse', attributes: ['id', 'code', 'name'] }] });
  if (!po) throw fail('Purchase order not found', 404);
  return po;
}));

// body: { supplierId, deliveryWarehouseId?, expectedDate, paymentTermsDays, notes, items:[{variantId, unitId, qty, rate, discountPercent, taxPercent}], submit, approvalId }
router.post('/orders', permit('po.create'), handle(async (req) => {
  const warehouseId = writeWarehouse(req);
  const { supplierId, deliveryWarehouseId, expectedDate, paymentTermsDays = 0, notes, submit = true, approvalId } = req.body;
  const items = (req.body.items || []).filter(i => Number(i.qty) > 0);
  if (!supplierId || !(await Supplier.findByPk(supplierId))) throw fail('Select a supplier');
  if (!items.length) throw fail('Add at least one item');
  const deliveryId = deliveryWarehouseId || warehouseId;
  if (!(await Warehouse.findByPk(deliveryId))) throw fail('Delivery warehouse not found');

  return tx(async (t) => {
    const calc = [];
    for (const i of items) calc.push({ ...i, factor: await factorOf(i.variantId, i.unitId, t), m: docMath.line(i) });
    const tot = docMath.totals(calc.map(c => c.m));
    let status = submit ? 'pending_approval' : 'draft';
    if (submit) {
      const { eff, limit } = await limitOf(req.user, warehouseId, 'po.approve.maxAmount');
      if (eff.permissions.has('po.approve') && tot.grandTotal <= limit) status = 'approved';
      else if (approvalId && await approvalService.consume(approvalId, 'po', { warehouseId, amount: tot.grandTotal }, t)) status = 'approved';
    }
    const docNo = await sequenceService.next(warehouseId, 'PO', t);
    const po = await PurchaseOrder.create({
      docNo, warehouseId, deliveryWarehouseId: deliveryId, supplierId, orderDate: new Date(), expectedDate, paymentTermsDays, notes,
      subTotal: tot.subTotal, discountTotal: tot.discountTotal, taxTotal: tot.taxTotal, grandTotal: tot.grandTotal, status,
      approvedBy: status === 'approved' ? req.user.id : null, approvedAt: status === 'approved' ? new Date() : null, createdBy: req.user.id,
    }, { transaction: t });
    await PurchaseOrderItem.bulkCreate(calc.map(c => ({
      purchaseOrderId: po.id, variantId: c.variantId, unitId: c.unitId, factor: c.factor, qty: c.qty, qtyPcs: round3(c.qty * c.factor),
      rate: c.rate, discountPercent: c.discountPercent || 0, taxPercent: c.taxPercent || 0, taxAmount: fromP(c.m.taxP), lineTotal: fromP(c.m.totalP),
    })), { transaction: t });
    if (status === 'pending_approval') {
      await approvalService.request({ warehouseId, type: 'po', refType: 'purchase_order', refId: po.id, requestedBy: req.user.id,
        amount: tot.grandTotal, details: { docNo }, requiredLimitKey: 'po.approve.maxAmount' }, t);
    }
    await auditService.log(req, { module: 'purchase', action: 'PO_CREATE', recordType: 'purchase_order', recordId: po.id, newValue: { docNo, status, grandTotal: tot.grandTotal } }, t);
    return po;
  });
}));

router.post('/orders/:id/cancel', permit('po.cancel'), handle(async (req) => tx(async (t) => {
  const po = await PurchaseOrder.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!po) throw fail('Purchase order not found', 404);
  if (!['draft', 'pending_approval', 'approved'].includes(po.status)) throw fail(`Cannot cancel a ${po.status} order`);
  await po.update({ status: 'cancelled', cancelReason: req.body.reason || null }, { transaction: t });
  return po;
})));

// Low-stock items with last purchase cost, to start a PO.
router.get('/reorder-suggestions', permit('po.create'), handle(async (req) => {
  const warehouseId = writeWarehouse(req);
  const rows = await WarehouseStock.findAll({ where: { warehouseId }, include: [{ model: ProductVariant, include: [Product, { model: VariantUnit, as: 'Units' }] }] });
  return protect(req, rows.filter(r => {
    const min = r.minStock !== null ? Number(r.minStock) : Number(r.ProductVariant.minStock);
    return min > 0 && Number(r.qty) <= min;
  }).map(r => {
    const pu = r.ProductVariant.Units.find(u => u.isPurchaseDefault) || r.ProductVariant.Units[0];
    const reorder = Number(r.reorderQty ?? r.ProductVariant.reorderQty) || Number(r.ProductVariant.minStock) * 2;
    return { variantId: r.variantId, item: r.ProductVariant.Product.name, size: r.ProductVariant.sizeLabel, qty: Number(r.qty),
      unitId: pu?.unitId, factor: Number(pu?.factor || 1), suggestQty: Math.max(1, Math.ceil(reorder / Number(pu?.factor || 1))),
      lastPurchaseCost: Number(r.lastPurchaseCost) };
  }));
}));

async function approvePO(id, userId, t) {
  const po = await PurchaseOrder.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!po || po.status !== 'pending_approval') throw fail('Order is not waiting for approval');
  await po.update({ status: 'approved', approvedBy: userId, approvedAt: new Date() }, { transaction: t });
}

// ---------------- goods receipt (GRN) ----------------
router.get('/grns', permit.any(['grn.create', 'po.view']), handle(async (req) => {
  const where = scopeWhere(req);
  if (req.query.unbilled === '1') Object.assign(where, { billed: false, status: 'approved' });
  if (req.query.supplierId) where.supplierId = req.query.supplierId;
  return protect(req, await GoodsReceipt.findAll({ where, include: [Supplier, lines(GoodsReceiptItem)], order: [['createdAt', 'DESC']], ...page(req) }));
}));

async function approveGRN(grn, userId, t) {
  for (const it of grn.Items) {
    if (Number(it.acceptedQtyPcs) > 0) {
      await stockService.moveIn({ warehouseId: grn.warehouseId, variantId: it.variantId, qty: Number(it.acceptedQtyPcs), unitCost: Number(it.unitCostPcs),
        refType: 'grn', refId: grn.id, refNo: grn.docNo, userId }, t);
    }
    if (it.purchaseOrderItemId) {
      const poi = await PurchaseOrderItem.findByPk(it.purchaseOrderItemId, { transaction: t, lock: t.LOCK.UPDATE });
      await poi.update({ receivedQtyPcs: round3(Number(poi.receivedQtyPcs) + Number(it.acceptedQtyPcs)) }, { transaction: t });
    }
  }
  if (grn.purchaseOrderId) {
    const poItems = await PurchaseOrderItem.findAll({ where: { purchaseOrderId: grn.purchaseOrderId }, transaction: t });
    const done = poItems.every(i => Number(i.receivedQtyPcs) >= Number(i.qtyPcs));
    await PurchaseOrder.update({ status: done ? 'received' : 'partially_received' }, { where: { id: grn.purchaseOrderId }, transaction: t });
  }
  // Freight / labour → separate expense (D7), waiting for the accountant to pay.
  const extraP = toP(grn.freightAmount) + toP(grn.labourAmount);
  if (extraP > 0) {
    const [cat] = await ExpenseCategory.findOrCreate({ where: { name: 'Purchase freight' }, defaults: { name: 'Purchase freight', nature: 'direct', isSystem: true }, transaction: t });
    const docNo = await sequenceService.next(grn.warehouseId, 'EXP', t);
    const exp = await Expense.create({
      docNo, warehouseId: grn.warehouseId, categoryId: cat.id, category: cat.name, amount: fromP(extraP), date: new Date(),
      description: `Freight/labour for ${grn.docNo}`, supplierId: grn.supplierId, goodsReceiptId: grn.id, status: 'pending', userId,
    }, { transaction: t });
    await grn.update({ expenseId: exp.id }, { transaction: t });
  }
  await grn.update({ status: 'approved', approvedBy: userId, approvedAt: new Date() }, { transaction: t });
}

// body: { purchaseOrderId?, supplierId, supplierChallanNo, vehicleNo, freightAmount, labourAmount, notes,
//         items:[{ purchaseOrderItemId?, variantId, unitId, receivedQty, acceptedQty?, rejectedQty?, rejectReason, rate }] }
async function createGRN(req, body, t, { autoApprove } = {}) {
  const warehouseId = writeWarehouse(req);
  let po = null;
  if (body.purchaseOrderId) {
    po = await PurchaseOrder.findByPk(body.purchaseOrderId, { include: [{ model: PurchaseOrderItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
    if (!po) throw fail('Purchase order not found');
    if (!['approved', 'partially_received'].includes(po.status)) throw fail(`Order is ${po.status}; it cannot be received`);
    if (po.deliveryWarehouseId !== warehouseId) throw fail('This order is to be delivered to another warehouse');
  }
  const supplierId = po ? po.supplierId : body.supplierId;
  if (!supplierId) throw fail('Select a supplier');
  const items = (body.items || []).filter(i => Number(i.receivedQty) > 0);
  if (!items.length) throw fail('Enter received quantities');

  const docNo = await sequenceService.next(warehouseId, 'GRN', t);
  const grn = await GoodsReceipt.create({
    docNo, warehouseId, supplierId, purchaseOrderId: po?.id || null, receivedAt: new Date(),
    supplierChallanNo: body.supplierChallanNo, vehicleNo: body.vehicleNo, gatePassId: body.gatePassId || null,
    freightAmount: Number(body.freightAmount || 0), labourAmount: Number(body.labourAmount || 0), notes: body.notes, createdBy: req.user.id,
  }, { transaction: t });
  for (const i of items) {
    let rate = Number(i.rate || 0);
    let disc = 0;
    let poItem = null;
    if (i.purchaseOrderItemId) {
      poItem = po?.Items.find(x => x.id === i.purchaseOrderItemId);
      if (!poItem) throw fail('Order line not found');
      rate = Number(poItem.rate);
      disc = Number(poItem.discountPercent);
    }
    const variantId = poItem ? poItem.variantId : i.variantId;
    const unitId = poItem ? poItem.unitId : i.unitId;
    const factor = await factorOf(variantId, unitId, t);
    const received = Number(i.receivedQty);
    const rejected = Number(i.rejectedQty || 0);
    const accepted = i.acceptedQty !== undefined ? Number(i.acceptedQty) : received - rejected;
    if (accepted < 0 || accepted + rejected > received + 0.0005) throw fail('Accepted + rejected cannot be more than received');
    if (poItem) {
      const left = (Number(poItem.qtyPcs) - Number(poItem.receivedQtyPcs)) / factor;
      if (accepted > left + 0.0005) throw fail(`Receiving more than ordered (${round3(left)} left)`);
    }
    await GoodsReceiptItem.create({
      goodsReceiptId: grn.id, purchaseOrderItemId: poItem?.id || null, variantId, unitId, factor,
      receivedQty: received, acceptedQty: accepted, rejectedQty: rejected, acceptedQtyPcs: round3(accepted * factor), rejectReason: i.rejectReason,
      rate, unitCostPcs: round4((rate * (1 - disc / 100)) / factor),
    }, { transaction: t });
  }
  const eff = await permissionService.getEffective(req.user, warehouseId);
  if (autoApprove || eff.permissions.has('grn.approve')) {
    await approveGRN(await GoodsReceipt.findByPk(grn.id, { include: [{ model: GoodsReceiptItem, as: 'Items' }], transaction: t }), req.user.id, t);
  }
  return GoodsReceipt.findByPk(grn.id, { transaction: t });
}

router.post('/grns', permit('grn.create'), handle(async (req) => tx(async (t) => {
  const grn = await createGRN(req, req.body, t);
  await auditService.log(req, { module: 'purchase', action: 'GRN_CREATE', recordType: 'goods_receipt', recordId: grn.id, newValue: req.body }, t);
  return grn;
})));

router.post('/grns/:id/approve', permit('grn.approve'), handle(async (req) => tx(async (t) => {
  const grn = await GoodsReceipt.findByPk(req.params.id, { include: [{ model: GoodsReceiptItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!grn || grn.status !== 'draft') throw fail('Receipt is not waiting for approval');
  if (grn.warehouseId !== writeWarehouse(req)) throw fail('Receipt belongs to another warehouse');
  await approveGRN(grn, req.user.id, t);
  return grn;
})));

// ---------------- purchase bills ----------------
router.get('/bills', permit.any(['pbill.create', 'po.view', 'spay.create']), handle(async (req) => {
  const where = scopeWhere(req);
  if (req.query.supplierId) where.supplierId = req.query.supplierId;
  if (req.query.unpaid === '1') Object.assign(where, { status: 'posted', dueAmount: { [Op.gt]: 0 } });
  return PurchaseBill.findAll({ where, include: [Supplier, lines(PurchaseBillItem)], order: [['createdAt', 'DESC']], ...page(req) });
}));

async function postBill(bill, t) {
  await ledgerService.post({ partyType: 'supplier', partyId: bill.supplierId, warehouseId: bill.warehouseId, docType: 'purchase_bill',
    docId: bill.id, docNo: bill.docNo, credit: Number(bill.grandTotal), narration: `Bill ${bill.supplierBillNo || ''}`.trim(), at: bill.billDate }, t);
  await bill.update({ status: 'posted', dueAmount: bill.grandTotal }, { transaction: t });
}

// body: { supplierId, supplierBillNo, billDate, dueDate, notes, grnIds:[...], rates:{ grnItemId: rate }, taxPercent,
//         direct: true, items:[{variantId, unitId, qty, rate, discountPercent, taxPercent}] (direct cash purchase), approvalId }
router.post('/bills', permit('pbill.create'), handle(async (req) => tx(async (t) => {
  const warehouseId = writeWarehouse(req);
  const { supplierId, supplierBillNo, billDate, notes, approvalId } = req.body;
  if (!supplierId) throw fail('Select a supplier');
  const supplier = await Supplier.findByPk(supplierId, { transaction: t });
  if (!supplier) throw fail('Supplier not found');

  let grnIds = req.body.grnIds || [];
  let isDirect = false;
  if (req.body.direct) {
    // Direct purchase: receive the goods now (auto GRN), then bill.
    const eff = await permissionService.getEffective(req.user, warehouseId);
    if (!eff.permissions.has('grn.create')) throw fail('You also need the right to receive goods', 403);
    const grn = await createGRN(req, {
      supplierId, notes, freightAmount: req.body.freightAmount, labourAmount: req.body.labourAmount,
      items: (req.body.items || []).map(i => ({ variantId: i.variantId, unitId: i.unitId, receivedQty: i.qty, rate: i.rate })),
    }, t, { autoApprove: true });
    grnIds = [grn.id];
    isDirect = true;
  }
  if (!grnIds.length) throw fail('Pick the goods receipts to bill');
  const grns = await GoodsReceipt.findAll({ where: { id: grnIds }, include: [{ model: GoodsReceiptItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (grns.length !== grnIds.length) throw fail('Goods receipt not found');
  for (const g of grns) {
    if (g.supplierId !== supplierId) throw fail(`${g.docNo} is from another supplier`);
    if (g.status !== 'approved') throw fail(`${g.docNo} is not approved yet`);
    if (g.billed) throw fail(`${g.docNo} is already billed`);
  }

  const { limit: tolerance } = await limitOf(req.user, warehouseId, 'pbill.mismatch.maxPercent');
  const directItems = req.body.items || [];
  let mismatch = false;
  const calc = [];
  for (const g of grns) {
    for (const it of g.Items) {
      if (!(Number(it.acceptedQty) > 0)) continue;
      const poRate = Number(it.rate);
      const rate = req.body.rates?.[it.id] !== undefined ? Number(req.body.rates[it.id]) : poRate;
      if (poRate > 0 && Math.abs(rate - poRate) / poRate * 100 > Math.max(tolerance, 0) + 1e-9) mismatch = true;
      const di = isDirect ? directItems.find(d => d.variantId === it.variantId && d.unitId === it.unitId) : null;
      const taxPercent = di ? Number(di.taxPercent || 0) : Number(req.body.taxPercent || 0);
      const discountPercent = di ? Number(di.discountPercent || 0) : 0;
      calc.push({ it, poRate, rate, taxPercent, discountPercent, m: docMath.line({ qty: it.acceptedQty, rate, taxPercent, discountPercent }) });
    }
  }
  const tot = docMath.totals(calc.map(c => c.m));
  let matchStatus = 'matched';
  if (mismatch) {
    matchStatus = (approvalId && await approvalService.consume(approvalId, 'pbill_mismatch', { warehouseId }, t)) ? 'mismatch_approved' : 'mismatch_pending';
  }
  const docNo = await sequenceService.next(warehouseId, 'PB', t);
  const dueDate = req.body.dueDate || (supplier.paymentTermsDays ? new Date(Date.now() + supplier.paymentTermsDays * 86400000) : null);
  const bill = await PurchaseBill.create({
    docNo, warehouseId, supplierId, supplierBillNo, billDate: billDate || new Date(), dueDate, notes, isDirect, matchStatus,
    subTotal: tot.subTotal, discountTotal: tot.discountTotal, taxTotal: tot.taxTotal, grandTotal: tot.grandTotal, dueAmount: tot.grandTotal,
    status: 'draft', createdBy: req.user.id,
  }, { transaction: t });
  await PurchaseBillItem.bulkCreate(calc.map(c => ({
    purchaseBillId: bill.id, goodsReceiptItemId: c.it.id, variantId: c.it.variantId, unitId: c.it.unitId, factor: c.it.factor,
    qty: c.it.acceptedQty, qtyPcs: c.it.acceptedQtyPcs, rate: c.rate, poRate: c.poRate, discountPercent: c.discountPercent,
    taxPercent: c.taxPercent, taxAmount: fromP(c.m.taxP), lineTotal: fromP(c.m.totalP),
  })), { transaction: t });
  await GoodsReceipt.update({ billed: true }, { where: { id: grnIds }, transaction: t });

  if (matchStatus === 'mismatch_pending') {
    await approvalService.request({ warehouseId, type: 'pbill_mismatch', refType: 'purchase_bill', refId: bill.id, requestedBy: req.user.id,
      amount: tot.grandTotal, details: { docNo, supplierBillNo }, requiredLimitKey: 'pbill.mismatch.maxPercent' }, t);
  } else {
    await postBill(bill, t);
  }
  await auditService.log(req, { module: 'purchase', action: 'BILL_CREATE', recordType: 'purchase_bill', recordId: bill.id, newValue: { docNo, grandTotal: tot.grandTotal, matchStatus } }, t);
  return PurchaseBill.findByPk(bill.id, { transaction: t });
})));

async function approveBillMismatch(id, t) {
  const bill = await PurchaseBill.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!bill || bill.status !== 'draft') throw fail('Bill is not waiting for approval');
  await bill.update({ matchStatus: 'mismatch_approved' }, { transaction: t });
  await postBill(bill, t);
}

// ---------------- purchase returns ----------------
router.get('/returns', permit.any(['preturn.create', 'po.view']), handle(async (req) =>
  protect(req, await PurchaseReturn.findAll({ where: scopeWhere(req), include: [Supplier, lines(PurchaseReturnItem)], order: [['createdAt', 'DESC']], ...page(req) }))));

async function approveReturn(ret, userId, t) {
  for (const it of ret.Items) {
    const out = await stockService.moveOut({ warehouseId: ret.warehouseId, variantId: it.variantId, qty: Number(it.qtyPcs),
      refType: 'purchase_return', refId: ret.id, refNo: ret.docNo, userId }, t);
    await it.update({ unitCostPcs: out.unitCost }, { transaction: t });
  }
  await ledgerService.post({ partyType: 'supplier', partyId: ret.supplierId, warehouseId: ret.warehouseId, docType: 'purchase_return',
    docId: ret.id, docNo: ret.docNo, debit: Number(ret.totalAmount), narration: `Return: ${ret.reason || ''}`.trim() }, t);
  const supplier = await Supplier.findByPk(ret.supplierId, { transaction: t });
  const gp = await gatePassService.create({
    warehouseId: ret.warehouseId, direction: 'out', type: 'purchase_return', refType: 'purchase_return', refId: ret.id, refNo: ret.docNo,
    partyType: 'supplier', partyId: ret.supplierId, partyName: supplier?.name, userId,
    items: ret.Items.map(i => ({ variantId: i.variantId, unitId: i.unitId, factor: i.factor, qty: i.qty, qtyPcs: i.qtyPcs, refItemId: i.id })),
  }, t);
  await ret.update({ status: 'approved', approvedBy: userId, gatePassId: gp.id }, { transaction: t });
}

// body: { supplierId, purchaseBillId?, reason, items:[{variantId, unitId, qty, rate}] }
router.post('/returns', permit('preturn.create'), handle(async (req) => tx(async (t) => {
  const warehouseId = writeWarehouse(req);
  const { supplierId, purchaseBillId, reason } = req.body;
  const items = (req.body.items || []).filter(i => Number(i.qty) > 0);
  if (!supplierId || !items.length) throw fail('Select a supplier and items');
  const calc = [];
  for (const i of items) calc.push({ ...i, factor: await factorOf(i.variantId, i.unitId, t), m: docMath.line({ qty: i.qty, rate: i.rate }) });
  const tot = docMath.totals(calc.map(c => c.m));
  const docNo = await sequenceService.next(warehouseId, 'PR', t);
  const ret = await PurchaseReturn.create({ docNo, warehouseId, supplierId, purchaseBillId: purchaseBillId || null, returnDate: new Date(), reason,
    totalAmount: tot.grandTotal, createdBy: req.user.id }, { transaction: t });
  await PurchaseReturnItem.bulkCreate(calc.map(c => ({ purchaseReturnId: ret.id, variantId: c.variantId, unitId: c.unitId, factor: c.factor,
    qty: c.qty, qtyPcs: round3(c.qty * c.factor), rate: c.rate, lineTotal: fromP(c.m.totalP) })), { transaction: t });
  const eff = await permissionService.getEffective(req.user, warehouseId);
  const full = await PurchaseReturn.findByPk(ret.id, { include: [{ model: PurchaseReturnItem, as: 'Items' }], transaction: t });
  if (eff.permissions.has('preturn.approve')) await approveReturn(full, req.user.id, t);
  else await approvalService.request({ warehouseId, type: 'purchase_return', refType: 'purchase_return', refId: ret.id, requestedBy: req.user.id, amount: tot.grandTotal, details: { docNo } }, t);
  return PurchaseReturn.findByPk(ret.id, { transaction: t });
})));

// ---------------- supplier payments ----------------
router.get('/payments', permit.any(['spay.create', 'po.view']), handle(async (req) =>
  SupplierPayment.findAll({ where: scopeWhere(req), include: [Supplier, { model: SupplierPaymentAllocation, as: 'Allocations', include: [{ model: PurchaseBill, attributes: ['docNo', 'supplierBillNo'] }] }], order: [['createdAt', 'DESC']], ...page(req) })));

async function postPayment(pay, userId, t) {
  let allocatedP = 0;
  for (const a of pay.Allocations) {
    const bill = await PurchaseBill.findByPk(a.purchaseBillId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!bill || bill.status !== 'posted' || bill.supplierId !== pay.supplierId) throw fail('Bill cannot take this payment');
    if (toP(a.amount) > toP(bill.dueAmount)) throw fail(`${bill.docNo}: payment is more than the amount due`);
    const paidP = toP(bill.paidAmount) + toP(a.amount);
    const dueP = toP(bill.grandTotal) - paidP;
    await bill.update({ paidAmount: fromP(paidP), dueAmount: fromP(dueP), paymentStatus: dueP <= 0 ? 'paid' : 'partly_paid' }, { transaction: t });
    allocatedP += toP(a.amount);
  }
  await cashService.post({ warehouseId: pay.warehouseId, cashAccountId: pay.cashAccountId, direction: 'out', amount: Number(pay.amount),
    refType: 'supplier_payment', refId: pay.id, refNo: pay.docNo, narration: 'Supplier payment', userId }, t);
  await ledgerService.post({ partyType: 'supplier', partyId: pay.supplierId, warehouseId: pay.warehouseId, docType: 'supplier_payment',
    docId: pay.id, docNo: pay.docNo, debit: Number(pay.amount), narration: `Paid by ${pay.method}` }, t);
  await pay.update({ status: 'posted', postedBy: userId, postedAt: new Date(), allocatedAmount: fromP(allocatedP), advanceAmount: fromP(toP(pay.amount) - allocatedP) }, { transaction: t });
}

// body: { supplierId, amount, method, cashAccountId, chequeNo, chequeDate, reference, notes, allocations:[{purchaseBillId, amount}], post }
router.post('/payments', permit('spay.create'), handle(async (req) => tx(async (t) => {
  const warehouseId = writeWarehouse(req);
  const { supplierId, amount, method = 'cash', chequeNo, chequeDate, reference, notes, post = true } = req.body;
  const allocations = (req.body.allocations || []).filter(a => Number(a.amount) > 0);
  if (!supplierId || !(Number(amount) > 0)) throw fail('Supplier and amount are required');
  const allocP = allocations.reduce((s, a) => s + toP(a.amount), 0);
  if (allocP > toP(amount)) throw fail('Allocated more than the payment amount');
  const account = await cashService.resolveAccount(warehouseId, req.body.cashAccountId, t);
  const docNo = await sequenceService.next(warehouseId, 'PAY', t);
  const pay = await SupplierPayment.create({ docNo, warehouseId, supplierId, paidAt: new Date(), cashAccountId: account.id, method, chequeNo, chequeDate,
    reference, notes, amount: Number(amount), createdBy: req.user.id }, { transaction: t });
  await SupplierPaymentAllocation.bulkCreate(allocations.map(a => ({ supplierPaymentId: pay.id, purchaseBillId: a.purchaseBillId, amount: Number(a.amount) })), { transaction: t });
  const eff = await permissionService.getEffective(req.user, warehouseId);
  if (post && eff.permissions.has('spay.post')) {
    await postPayment(await SupplierPayment.findByPk(pay.id, { include: [{ model: SupplierPaymentAllocation, as: 'Allocations' }], transaction: t }), req.user.id, t);
  }
  return SupplierPayment.findByPk(pay.id, { transaction: t });
})));

router.post('/payments/:id/post', permit('spay.post'), handle(async (req) => tx(async (t) => {
  const pay = await SupplierPayment.findByPk(req.params.id, { include: [{ model: SupplierPaymentAllocation, as: 'Allocations' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!pay || pay.status !== 'draft') throw fail('Payment is not a draft');
  if (pay.warehouseId !== writeWarehouse(req)) throw fail('Payment belongs to another warehouse');
  await postPayment(pay, req.user.id, t);
  return pay;
})));

module.exports = router;
module.exports.actions = {
  approvePO, approveBillMismatch,
  approveReturn: async (id, userId, t) => {
    const ret = await PurchaseReturn.findByPk(id, { include: [{ model: PurchaseReturnItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
    if (!ret || ret.status !== 'pending_approval') throw fail('Return is not waiting for approval');
    await approveReturn(ret, userId, t);
  },
};
