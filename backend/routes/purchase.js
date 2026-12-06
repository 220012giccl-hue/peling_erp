// Purchase module: PO → GRN → bill → payment, and purchase returns. Multi-Warehouse-Plan §5.
const express = require('express');
const { Op, fn, col } = require('sequelize');
const {
  PurchaseOrder, PurchaseOrderItem, GoodsReceipt, GoodsReceiptItem, PurchaseBill, PurchaseBillItem,
  PurchaseReturn, PurchaseReturnItem, SupplierPayment, SupplierPaymentAllocation,
  Supplier, ProductVariant, Product, VariantUnit, Unit, Warehouse, Expense, ExpenseCategory, WarehouseStock, User,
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
const catalogService = require('../services/catalogService');
const auditService = require('../services/auditService');
const docMath = require('../utils/docMath');
const { handle, tx, fail, protect, scopeWhere, writeWarehouse, page } = require('../utils/http');
const { round3, round4, toP, fromP } = require('../utils/money');
const { isDryRun, runUnit, importRows, text, blank, num, dateCell } = require('../utils/importRun');
const router = express.Router();

router.use(auth, warehouseScope);

const itemInclude = { model: ProductVariant, include: [{ model: Product, attributes: ['id', 'name', 'code'] }] };
const lines = (Model) => ({ model: Model, as: 'Items', include: [itemInclude, { model: Unit, attributes: ['code'] }] });
const editableLines = () => ({ model: PurchaseOrderItem, as: 'Items', include: [{ model: ProductVariant, include: [{ model: Product, attributes: ['id', 'name', 'code'] }, { model: VariantUnit, as: 'Units', include: [Unit] }] }, { model: Unit, attributes: ['code'] }] });
const orderInclude = () => [Supplier, editableLines(), { model: Warehouse, attributes: ['code', 'name'] }, { model: Warehouse, as: 'DeliveryWarehouse', attributes: ['id', 'code', 'name'] }, { model: User, as: 'Creator', attributes: ['name'] }];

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

// Open an order by its number. It can be opened any number of times; each save makes its own purchase.
router.get('/orders/lookup/:no', permit('po.view'), handle(async (req) => {
  const sw = scopeWhere(req);
  const po = await PurchaseOrder.findOne({ where: { docNo: req.params.no.trim(), ...(sw.warehouseId ? { [Op.or]: [{ warehouseId: sw.warehouseId }, { deliveryWarehouseId: sw.warehouseId }] } : {}) }, include: orderInclude() });
  if (!po) throw fail('Purchase order not found', 404);
  if (po.status === 'cancelled') throw fail(`${po.docNo} is cancelled`);
  const purchases = await PurchaseBill.findAll({ where: { purchaseOrderId: po.id }, attributes: ['id', 'docNo', 'billDate', 'grandTotal'], order: [['billDate', 'ASC']] });
  return { ...po.toJSON(), purchases };
}));

router.get('/orders/:id', permit('po.view'), handle(async (req) => {
  const po = await PurchaseOrder.findByPk(req.params.id, { include: orderInclude() });
  if (!po) throw fail('Purchase order not found', 404);
  return po;
}));

// An order is only a document: editing it never touches stock or the supplier's account.
router.put('/orders/:id', permit('po.create'), handle(async (req) => tx(async (t) => {
  const po = await PurchaseOrder.findByPk(req.params.id, { include: [{ model: PurchaseOrderItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!po) throw fail('Purchase order not found', 404);
  if (![po.warehouseId, po.deliveryWarehouseId].includes(writeWarehouse(req))) throw fail('Order belongs to another warehouse', 403);
  if (po.status === 'cancelled') throw fail('A cancelled order cannot be edited');
  const items = (req.body.items || []).filter(i => Number(i.qty) > 0);
  if (!items.length) throw fail('Add at least one item');
  const supplierId = req.body.supplierId || po.supplierId;
  if (!(await Supplier.findByPk(supplierId, { transaction: t }))) throw fail('Select a supplier');
  const calc = [];
  for (const i of items) calc.push({ ...i, factor: await factorOf(i.variantId, i.unitId, t), m: docMath.line(i) });
  const tot = docMath.totals(calc.map(c => c.m));
  const free = [...po.Items];
  for (const c of calc) {
    const values = { variantId: c.variantId, unitId: c.unitId, factor: c.factor, qty: c.qty, qtyPcs: round3(c.qty * c.factor), rate: c.rate, discountPercent: c.discountPercent || 0, taxPercent: c.taxPercent || 0, taxAmount: fromP(c.m.taxP), lineTotal: fromP(c.m.totalP) };
    const at = free.findIndex(x => x.variantId === c.variantId && x.unitId === c.unitId);
    if (at >= 0) await free.splice(at, 1)[0].update(values, { transaction: t });
    else await PurchaseOrderItem.create({ ...values, purchaseOrderId: po.id }, { transaction: t });
  }
  for (const gone of free) {
    if (await GoodsReceiptItem.count({ where: { purchaseOrderItemId: gone.id }, transaction: t })) await gone.update({ qty: 0, qtyPcs: 0, taxAmount: 0, lineTotal: 0 }, { transaction: t });
    else await gone.destroy({ transaction: t });
  }
  const before = { grandTotal: po.grandTotal };
  await po.update({ supplierId, deliveryWarehouseId: req.body.deliveryWarehouseId || po.deliveryWarehouseId, expectedDate: req.body.expectedDate || null, notes: req.body.notes,
    subTotal: tot.subTotal, discountTotal: tot.discountTotal, taxTotal: tot.taxTotal, grandTotal: tot.grandTotal }, { transaction: t });
  await auditService.log(req, { module: 'purchase', action: 'PO_EDIT', recordType: 'purchase_order', recordId: po.id, oldValue: before, newValue: { grandTotal: tot.grandTotal } }, t);
  return po;
})));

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
    let disc = Number(i.discountPercent || 0);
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
    const bonus = Math.max(0, Number(i.bonusQty || 0));
    if (bonus > accepted + 0.0005) throw fail('Bonus quantity cannot be more than the quantity received');
    // Free goods have no price of their own: the paid amount is spread over every piece that came in.
    const paidShare = accepted > 0 ? (accepted - bonus) / accepted : 1;
    if (poItem) {
      const left = (Number(poItem.qtyPcs) - Number(poItem.receivedQtyPcs)) / factor;
      if (accepted > left + 0.0005) throw fail(`Receiving more than ordered (${round3(left)} left)`);
    }
    await GoodsReceiptItem.create({
      goodsReceiptId: grn.id, purchaseOrderItemId: poItem?.id || null, variantId, unitId, factor,
      receivedQty: received, acceptedQty: accepted, rejectedQty: rejected, acceptedQtyPcs: round3(accepted * factor), rejectReason: i.rejectReason,
      rate, bonusQty: round3(bonus), unitCostPcs: round4((rate * (1 - disc / 100) * paidShare) / factor),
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
  const bills = await PurchaseBill.findAll({ where, include: [Supplier, lines(PurchaseBillItem), { model: PurchaseOrder, as: 'Order', attributes: ['docNo'] }], order: [['createdAt', 'DESC']], ...page(req, 1000) });;
  // Value returned to the supplier against each purchase (not cancelled), for the "returned" mark on the list.
  const ids = bills.map(b => b.id);
  const sums = ids.length ? await PurchaseReturn.findAll({ attributes: ['purchaseBillId', [fn('SUM', col('totalAmount')), 'amt']], where: { purchaseBillId: ids, status: { [Op.ne]: 'cancelled' } }, group: ['purchaseBillId'], raw: true }) : [];
  const byBill = Object.fromEntries(sums.map(r => [r.purchaseBillId, Number(r.amt || 0)]));
  return bills.map(b => Object.assign(b.toJSON(), { returnedAmount: byBill[b.id] || 0 }));
}));

// One purchase with its lines, for the View / Print page.
router.get('/bills/:id', permit.any(['pbill.create', 'po.view', 'spay.create']), handle(async (req) => {
  const bill = await PurchaseBill.findByPk(req.params.id, { include: [Supplier, lines(PurchaseBillItem), { model: Warehouse, attributes: ['code', 'name'] },
    { model: PurchaseOrder, as: 'Order', attributes: ['docNo'] }, { model: User, as: 'Creator', attributes: ['name'] }] });
  if (!bill) throw fail('Purchase not found', 404);
  const ids = req.scope?.warehouseIds;
  if (ids && !ids.includes(bill.warehouseId)) throw fail('Purchase belongs to another warehouse', 403);
  return protect(req, bill);
}));

async function postBill(bill, t) {
  await ledgerService.post({ partyType: 'supplier', partyId: bill.supplierId, warehouseId: bill.warehouseId, docType: 'purchase_bill',
    docId: bill.id, docNo: bill.docNo, credit: Number(bill.grandTotal), narration: `Bill ${bill.supplierBillNo || ''}`.trim(), at: bill.billDate }, t);
  await bill.update({ status: 'posted', dueAmount: bill.grandTotal }, { transaction: t });
}

// body: { supplierId, supplierBillNo, billDate, dueDate, notes, grnIds:[...], rates:{ grnItemId: rate }, taxPercent,
//         direct: true, items:[{variantId, unitId, qty, rate, discountPercent, taxPercent}] (direct cash purchase), approvalId }
router.post('/bills', permit('pbill.create'), handle(async (req) => tx(async (t) => createBill(req, req.body, t))));

// Sale prices typed on a purchase line (per the line's unit) become the common Retail / Wholesale price.
// They must be above what one unit cost on this purchase, or the item could never be sold (sale floor rule).
async function setSalePricesFromPurchase(req, items, t) {
  const price = (v) => (v === undefined || v === null || v === '' ? 0 : Number(v));
  const withPrices = items.filter(i => price(i.retailPrice) > 0 || price(i.wholesalePrice) > 0);
  if (!withPrices.length) return;
  if (!(req.user.isOwner || req.rights?.permissions?.has('price.manage'))) throw fail('Only the Owner or a user with the right to manage prices can set sale prices', 403);
  for (const i of withPrices) {
    const qty = Number(i.qty || 0);
    const bonus = Math.max(0, Number(i.bonusQty || 0));
    const unitCost = qty + bonus > 0 ? Number(i.rate || 0) * (1 - Number(i.discountPercent || 0) / 100) * qty / (qty + bonus) : 0;
    const variant = await ProductVariant.findByPk(i.variantId, { include: [Product], transaction: t });
    const name = `${variant?.Product?.name || 'Item'}${variant?.sizeLabel ? ` (${variant.sizeLabel})` : ''}`;
    for (const [key, priceType, label] of [['retailPrice', 'retail', 'Retail'], ['wholesalePrice', 'wholesale', 'Wholesale']]) {
      const value = price(i[key]);
      if (!(value > 0)) continue;
      if (value <= unitCost + 1e-9) throw fail(`${label} price of ${name} (Rs ${value}) is at or below its purchase rate (Rs ${round4(unitCost)}). Enter a higher price.`);
      await catalogService.setPrice({ variantId: i.variantId, unitId: i.unitId, priceType, warehouseId: null, price: value, userId: req.user.id }, t);
    }
  }
}

// Last purchase rate per piece of each size (newest purchase line, else the stock's last cost), so a
// purchase order can be priced from the quantity alone.
router.get('/last-rates', permit.any(['po.create', 'pbill.create']), handle(async (req) => {
  const ids = String(req.query.variantIds || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 500);
  const out = {};
  for (const variantId of ids) {
    const last = await PurchaseBillItem.findOne({
      where: { variantId }, include: [{ model: PurchaseBill, attributes: [], where: { status: 'posted' } }], order: [[PurchaseBill, 'billDate', 'DESC']],
    });
    if (last && Number(last.qty) > 0) {
      const pcs = Number(last.qtyPcs) || Number(last.qty) * Number(last.factor || 1);
      out[variantId] = { ratePcs: round4(Number(last.qty) * Number(last.rate) * (1 - Number(last.discountPercent || 0) / 100) / pcs), source: 'last purchase' };
      continue;
    }
    const st = await WarehouseStock.findOne({ where: { variantId, lastPurchaseCost: { [Op.gt]: 0 } }, order: [['updatedAt', 'DESC']] });
    if (st) { out[variantId] = { ratePcs: Number(st.lastPurchaseCost), source: 'stock' }; continue; }
    // Never bought: the purchase price typed on the item.
    const v = await ProductVariant.findByPk(variantId, { attributes: ['purchasePrice'] });
    if (v && Number(v.purchasePrice) > 0) out[variantId] = { ratePcs: Number(v.purchasePrice), source: 'item' };
  }
  return out;
}));

async function createBill(req, body, t) {
  const warehouseId = writeWarehouse(req);
  const { supplierId, supplierBillNo, billDate, notes, approvalId } = body;
  if (!supplierId) throw fail('Select a supplier');
  const supplier = await Supplier.findByPk(supplierId, { transaction: t });
  if (!supplier) throw fail('Supplier not found');

  let grnIds = body.grnIds || [];
  let isDirect = false;
  let purchaseOrderId = null;
  if (body.direct) {
    // Direct purchase: receive the goods now (auto GRN), then bill.
    const eff = await permissionService.getEffective(req.user, warehouseId);
    if (!eff.permissions.has('grn.create')) throw fail('You also need the right to receive goods', 403);
    const keys = (body.items || []).map(i => `${i.variantId}:${i.unitId}`);
    if (new Set(keys).size !== keys.length) throw fail('An item is listed twice. Put its quantity on one line.');
    if (body.purchaseOrderId) {
      const order = await PurchaseOrder.findByPk(body.purchaseOrderId, { transaction: t, lock: t.LOCK.UPDATE });
      if (!order || order.status === 'cancelled') throw fail('Purchase order not found');
      purchaseOrderId = order.id;
      if (['pending_approval', 'approved', 'partially_received', 'draft'].includes(order.status)) await order.update({ status: 'received' }, { transaction: t });
    }
    // What really came is recorded as it is; the order is only a reference, so more or less than ordered is fine.
    const grn = await createGRN(req, {
      supplierId, notes, freightAmount: body.freightAmount, labourAmount: body.labourAmount,
      items: (body.items || []).map(i => ({ variantId: i.variantId, unitId: i.unitId, receivedQty: Number(i.qty || 0) + Math.max(0, Number(i.bonusQty || 0)),
        bonusQty: Math.max(0, Number(i.bonusQty || 0)), rate: i.rate, discountPercent: i.discountPercent })),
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
  const directItems = body.items || [];
  let mismatch = false;
  const calc = [];
  for (const g of grns) {
    for (const it of g.Items) {
      if (!(Number(it.acceptedQty) > 0)) continue;
      const poRate = Number(it.rate);
      const rate = body.rates?.[it.id] !== undefined ? Number(body.rates[it.id]) : poRate;
      if (poRate > 0 && Math.abs(rate - poRate) / poRate * 100 > Math.max(tolerance, 0) + 1e-9) mismatch = true;
      const di = isDirect ? directItems.find(d => d.variantId === it.variantId && d.unitId === it.unitId) : null;
      const taxPercent = di ? Number(di.taxPercent || 0) : Number(body.taxPercent || 0);
      const discountPercent = di ? Number(di.discountPercent || 0) : 0;
      const paidQty = round3(Number(it.acceptedQty) - Number(it.bonusQty || 0));
      calc.push({ it, poRate, rate, taxPercent, discountPercent, paidQty, m: docMath.line({ qty: paidQty, rate, taxPercent, discountPercent }) });
    }
  }
  const tot = docMath.totals(calc.map(c => c.m));
  let matchStatus = 'matched';
  if (mismatch) {
    matchStatus = (approvalId && await approvalService.consume(approvalId, 'pbill_mismatch', { warehouseId }, t)) ? 'mismatch_approved' : 'mismatch_pending';
  }
  const docNo = await sequenceService.next(warehouseId, 'PB', t);
  const dueDate = body.dueDate || (supplier.paymentTermsDays ? new Date(Date.now() + supplier.paymentTermsDays * 86400000) : null);
  const bill = await PurchaseBill.create({
    docNo, warehouseId, supplierId, supplierBillNo, billDate: billDate || new Date(), dueDate, notes, isDirect, purchaseOrderId, matchStatus,
    subTotal: tot.subTotal, discountTotal: tot.discountTotal, taxTotal: tot.taxTotal, grandTotal: tot.grandTotal, dueAmount: tot.grandTotal,
    status: 'draft', createdBy: req.user.id,
  }, { transaction: t });
  await PurchaseBillItem.bulkCreate(calc.map(c => ({
    purchaseBillId: bill.id, goodsReceiptItemId: c.it.id, variantId: c.it.variantId, unitId: c.it.unitId, factor: c.it.factor,
    qty: c.paidQty, bonusQty: Number(c.it.bonusQty || 0), qtyPcs: c.it.acceptedQtyPcs, rate: c.rate, poRate: c.poRate, discountPercent: c.discountPercent,
    taxPercent: c.taxPercent, taxAmount: fromP(c.m.taxP), lineTotal: fromP(c.m.totalP),
  })), { transaction: t });
  await GoodsReceipt.update({ billed: true }, { where: { id: grnIds }, transaction: t });
  if (isDirect) await setSalePricesFromPurchase(req, directItems, t);

  if (matchStatus === 'mismatch_pending') {
    await approvalService.request({ warehouseId, type: 'pbill_mismatch', refType: 'purchase_bill', refId: bill.id, requestedBy: req.user.id,
      amount: tot.grandTotal, details: { docNo, supplierBillNo }, requiredLimitKey: 'pbill.mismatch.maxPercent' }, t);
  } else {
    await postBill(bill, t);
  }
  await auditService.log(req, { module: 'purchase', action: 'BILL_CREATE', recordType: 'purchase_bill', recordId: bill.id, newValue: { docNo, grandTotal: tot.grandTotal, matchStatus } }, t);
  return PurchaseBill.findByPk(bill.id, { transaction: t });
}

// ---------------- purchase import (Excel / CSV) ----------------
// One row per item line. Rows with the same supplier and supplier bill no. make one purchase,
// saved exactly like "New purchase": stock in at the selected branch, average cost, supplier account.
// A bill already entered for that supplier is never entered again.
const normName = (v) => text(v).toLowerCase().replace(/\s+/g, ' ');
const normSize = (v) => text(v).toLowerCase().replace(/×/g, 'x').replace(/[^a-z0-9.x]/g, '');

router.post('/bills/import', permit('pbill.create'), handle(async (req) => {
  const dryRun = isDryRun(req);
  const warehouseId = writeWarehouse(req);
  const eff = await permissionService.getEffective(req.user, warehouseId);
  if (!eff.permissions.has('grn.create')) throw fail('You also need the right to receive goods', 403);
  const rows = importRows(req);

  const supplierByName = new Map((await Supplier.findAll({ attributes: ['id', 'name'] })).map(x => [normName(x.name), x]));
  const variants = await ProductVariant.findAll({ include: [{ model: Product, attributes: ['id', 'name', 'code'] }, { model: VariantUnit, as: 'Units', include: [Unit] }] });
  const byCode = new Map();
  const byNameSize = new Map();
  const byName = new Map();
  for (const v of variants) {
    if (v.sku) byCode.set(v.sku.toLowerCase(), v);
    const n = normName(v.Product?.name);
    byNameSize.set(`${n}|${normSize(v.sizeLabel)}`, v);
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(v);
  }

  const errors = [];
  const badBills = new Set();
  const groups = new Map();
  for (const r of rows) {
    const problems = [];
    const supplierName = text(r.supplierName);
    const billNo = text(r.supplierBillNo);
    const billKey = `${normName(supplierName)}|${billNo.toLowerCase()}`;
    const label = [supplierName, billNo && `bill ${billNo}`].filter(Boolean).join(' · ');
    if (!supplierName) problems.push('Supplier name is missing');
    if (!billNo) problems.push('Supplier bill no. is missing');
    const supplier = supplierName ? supplierByName.get(normName(supplierName)) : null;
    if (supplierName && !supplier) problems.push(`Supplier "${supplierName}" was not found. Add the supplier first`);

    let variant = null;
    const code = text(r.sku);
    const itemName = text(r.itemName);
    const size = text(r.size);
    if (code) {
      variant = byCode.get(code.toLowerCase());
      if (!variant) problems.push(`Item code "${code}" was not found`);
    } else if (itemName) {
      const n = normName(itemName);
      const sizes = byName.get(n) || [];
      if (size) variant = byNameSize.get(`${n}|${normSize(size)}`);
      else if (sizes.length === 1) [variant] = sizes;
      if (!variant) {
        if (!sizes.length) problems.push(`Item "${itemName}" was not found`);
        else if (size) problems.push(`Size "${size}" of "${itemName}" was not found`);
        else problems.push(`"${itemName}" has more than one size. Enter the size or the item code`);
      }
    } else problems.push('Enter the item code, or the item name and size');

    let unit = null;
    if (variant) {
      const uc = (text(r.unit) || 'pcs').toLowerCase();
      unit = variant.Units.find(u => u.Unit?.code?.toLowerCase() === uc || u.Unit?.name?.toLowerCase() === uc);
      if (!unit) problems.push(`Unit "${uc}" is not set up for this item. Use ${variant.Units.map(u => u.Unit?.code).filter(Boolean).join(' or ')}`);
    }
    const qty = num(r.qty, 'Quantity', { allowZero: false });
    if (blank(r.qty)) problems.push('Quantity is missing'); else if (qty.error) problems.push(qty.error);
    const rate = num(r.rate, 'Rate', { allowZero: false });
    if (blank(r.rate)) problems.push('Rate is missing'); else if (rate.error) problems.push(rate.error);
    const disc = num(r.discountPercent, 'Discount %');
    if (disc.error) problems.push(disc.error); else if (disc.value > 100) problems.push('Discount % cannot be more than 100');
    const tax = num(r.taxPercent, 'Tax %');
    if (tax.error) problems.push(tax.error); else if (tax.value > 100) problems.push('Tax % cannot be more than 100');
    const freight = num(r.freightAmount, 'Freight');
    if (freight.error) problems.push(freight.error);
    const date = dateCell(r.billDate, 'Bill date');
    if (date.error) problems.push(date.error);

    if (!groups.has(billKey)) groups.set(billKey, { key: billKey, label, supplier, billNo, rows: [], lines: [], date: undefined, freight: undefined, notes: '' });
    const g = groups.get(billKey);
    g.rows.push(r._row);
    if (!problems.length) {
      const twice = g.lines.find(l => l.variantId === variant.id && l.unitId === unit.unitId);
      if (twice) problems.push(`This item is already on row ${twice.row} of the same bill. Put its quantity on one row`);
      if (date.value && g.date && date.value.getTime() !== g.date.getTime()) problems.push('All rows of one bill must have the same bill date');
    }
    if (problems.length) {
      errors.push({ row: r._row, label, message: problems.join('. ') });
      badBills.add(billKey);
      continue;
    }
    if (date.value) g.date = date.value;
    if (g.freight === undefined && freight.value !== undefined) g.freight = freight.value;
    if (!g.notes && text(r.notes)) g.notes = text(r.notes);
    g.lines.push({ row: r._row, variantId: variant.id, unitId: unit.unitId, qty: qty.value, rate: rate.value, discountPercent: disc.value || 0, taxPercent: tax.value || 0 });
  }

  const results = [];
  let created = 0;
  for (const g of groups.values()) {
    if (badBills.has(g.key)) {
      const good = g.rows.filter(n => !errors.some(e => e.row === n));
      if (good.length) errors.push({ row: good[0], rows: good, label: g.label, message: 'Not imported, because another row of the same bill has an error' });
      continue;
    }
    try {
      const out = await runUnit(dryRun, async (t) => {
        const dup = await PurchaseBill.findOne({ where: { supplierId: g.supplier.id, supplierBillNo: g.billNo, status: { [Op.ne]: 'cancelled' } }, transaction: t });
        if (dup) throw fail(`Bill ${g.billNo} from ${g.supplier.name} is already entered as ${dup.docNo}`);
        const bill = await createBill(req, {
          supplierId: g.supplier.id, supplierBillNo: g.billNo, billDate: g.date, notes: g.notes || 'Imported from file', direct: true,
          freightAmount: g.freight || 0, items: g.lines.map(({ row, ...l }) => l),
        }, t);
        return { docNo: bill.docNo, total: Number(bill.grandTotal) };
      });
      created += 1;
      results.push({ rows: g.rows, action: 'create', label: `${g.supplier.name} · bill ${g.billNo}`,
        detail: `${g.lines.length} line(s) · total Rs ${out.total.toLocaleString('en-PK')}${dryRun ? '' : ` · ${out.docNo}`}` });
    } catch (err) {
      errors.push({ row: g.rows[0], rows: g.rows, label: g.label, message: err.message });
    }
  }
  errors.sort((a, b) => a.row - b.row);
  if (!dryRun) await auditService.log(req, { module: 'purchase', action: 'IMPORT', recordType: 'purchase_bill', newValue: { file: text(req.body.fileName) || null, rows: rows.length, created, errors: errors.length } });
  return { dryRun, total: rows.length, created, updated: 0, errors, notes: [], results };
}));

async function approveBillMismatch(id, t) {
  const bill = await PurchaseBill.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!bill || bill.status !== 'draft') throw fail('Bill is not waiting for approval');
  await bill.update({ matchStatus: 'mismatch_approved' }, { transaction: t });
  await postBill(bill, t);
}

// ---------------- purchase returns ----------------
router.get('/returns', permit.any(['preturn.create', 'po.view']), handle(async (req) =>
  protect(req, await PurchaseReturn.findAll({ where: scopeWhere(req), include: [Supplier, lines(PurchaseReturnItem), { model: PurchaseBill, as: 'Bill', attributes: ['id', 'docNo', 'supplierBillNo'] }], order: [['createdAt', 'DESC']], ...page(req) }))));

router.get('/returns/:id', permit.any(['preturn.create', 'po.view']), handle(async (req) => {
  const ret = await PurchaseReturn.findByPk(req.params.id, { include: [Supplier, lines(PurchaseReturnItem), { model: Warehouse, attributes: ['code', 'name'] },
    { model: PurchaseBill, as: 'Bill', attributes: ['id', 'docNo', 'supplierBillNo'] }, { model: User, as: 'Creator', attributes: ['name'] }] });
  if (!ret) throw fail('Purchase return not found', 404);
  const ids = req.scope?.warehouseIds;
  if (ids && !ids.includes(ret.warehouseId)) throw fail('Return belongs to another warehouse', 403);
  return protect(req, ret);
}));

// What can still go back to the supplier from one purchase: pieces bought (with bonus) minus returns not cancelled.
async function returnable(billId, t) {
  const bill = await PurchaseBill.findByPk(billId, { include: [lines(PurchaseBillItem), Supplier], transaction: t });
  if (!bill) throw fail('Purchase not found', 404);
  const prev = await PurchaseReturnItem.findAll({ include: [{ model: PurchaseReturn, where: { purchaseBillId: bill.id, status: { [Op.ne]: 'cancelled' } }, attributes: [] }], attributes: ['variantId', 'qtyPcs'], raw: true, transaction: t });
  const back = {};
  for (const p of prev) back[p.variantId] = (back[p.variantId] || 0) + Number(p.qtyPcs);
  const bought = {};
  for (const it of bill.Items) bought[it.variantId] = (bought[it.variantId] || 0) + Number(it.qtyPcs);
  return { bill, bought, back };
}
router.get('/bills/:id/returnable', permit('preturn.create'), handle(async (req) => {
  const { bill, bought, back } = await returnable(req.params.id);
  const wids = req.scope?.warehouseId ? [req.scope.warehouseId] : req.scope?.warehouseIds;
  if (wids && !wids.includes(bill.warehouseId)) throw fail('Purchase belongs to another warehouse', 403);
  const used = {};
  return protect(req, {
    id: bill.id, docNo: bill.docNo, supplierBillNo: bill.supplierBillNo, supplierId: bill.supplierId, supplierName: bill.Supplier?.name, status: bill.status, billDate: bill.billDate,
    lines: bill.Items.map(it => {
      // pieces left for this size, shared by its lines in order
      const left = Math.max(0, bought[it.variantId] - (back[it.variantId] || 0) - (used[it.variantId] || 0));
      const linePcs = Math.min(Number(it.qtyPcs), left);
      used[it.variantId] = (used[it.variantId] || 0) + linePcs;
      const net = Number(it.qty) ? Number(it.lineTotal) / Number(it.qty) : Number(it.rate); // per unit after discount and tax (bonus is free)
      return { variantId: it.variantId, unitId: it.unitId, unit: it.Unit?.code, factor: Number(it.factor), ProductVariant: it.ProductVariant,
        boughtQty: Number(it.qty), bonusQty: Number(it.bonusQty || 0), returnedPcs: back[it.variantId] || 0, leftQty: Math.floor((linePcs / Number(it.factor)) * 1000) / 1000, rate: Math.round(net * 100) / 100 };
    }),
  });
}));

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
  if (purchaseBillId) {
    // Against a purchase: same supplier and branch, and never more than what is left of that purchase.
    const { bill, bought, back } = await returnable(purchaseBillId, t);
    if (bill.supplierId !== supplierId) throw fail(`Purchase ${bill.docNo} is from another supplier`);
    if (bill.warehouseId !== warehouseId) throw fail(`Purchase ${bill.docNo} belongs to another warehouse`);
    if (bill.status !== 'posted') throw fail(`Purchase ${bill.docNo} is not posted`);
    const now = {};
    for (const i of items) {
      const pcs = round3(Number(i.qty) * await factorOf(i.variantId, i.unitId, t));
      now[i.variantId] = (now[i.variantId] || 0) + pcs;
      const name = bill.Items.find(x => x.variantId === i.variantId)?.ProductVariant;
      if (!bought[i.variantId]) throw fail(`${(await ProductVariant.findByPk(i.variantId, { include: [Product], transaction: t }))?.Product?.name || 'This item'} is not on purchase ${bill.docNo}`);
      const left = bought[i.variantId] - (back[i.variantId] || 0);
      if (now[i.variantId] > left + 1e-6) throw fail(`${name?.Product?.name || 'Item'} ${name?.sizeLabel || ''}: only ${left} pcs are left to return from purchase ${bill.docNo}`.replace(/\s+/g, ' '));
    }
  }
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
