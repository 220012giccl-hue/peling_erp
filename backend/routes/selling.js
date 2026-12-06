// Sales: price preview, retail/wholesale invoices, hold, cancel, dispatch (gate pass),
// quotations, sale orders, customer receipts, sale returns, counter sessions.
const express = require('express');
const { Op, fn, col } = require('sequelize');
const {
  Invoice, InvoiceItem, Quotation, QuotationItem, SaleOrder, SaleOrderItem, CustomerReceipt, ReceiptAllocation,
  SaleReturn, SaleReturnItem, CounterSession, Customer, ProductVariant, Product, Unit, VariantUnit, GatePass, GatePassItem, Warehouse, User, CashAccount, CashBook,
} = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const salesService = require('../services/salesService');
const stockService = require('../services/stockService');
const ledgerService = require('../services/ledgerService');
const cashService = require('../services/cashService');
const sequenceService = require('../services/sequenceService');
const gatePassService = require('../services/gatePassService');
const approvalService = require('../services/approvalService');
const permissionService = require('../services/permissionService');
const auditService = require('../services/auditService');
const docMath = require('../utils/docMath');
const { handle, tx, fail, protect, scopeWhere, writeWarehouse, page } = require('../utils/http');
const { round3, toP, fromP } = require('../utils/money');
const dates = require('../utils/dates');
const deliveryPassService = require('../services/deliveryPassService');
const pricingService = require('../services/pricingService');
const router = express.Router();

router.use(auth, warehouseScope);

const SELL = ['sale.retail.create', 'sale.wholesale.create'];
const itemLines = (Model) => ({ model: Model, as: 'Items', include: [{ model: ProductVariant, include: [{ model: Product, attributes: ['id', 'name', 'code'] }] }, { model: Unit, attributes: ['code'] }] });

const safeCustomer = { model: Customer, attributes: { exclude: ['portalPasswordHash'] } };
const inScope = (req, doc) => !req.scope.warehouseIds || req.scope.warehouseIds.includes(doc.warehouseId);

// Lines come back in the order they were entered (ids are random UUIDs).
const byLine = (Model) => [{ model: Model, as: 'Items' }, 'lineNo', 'ASC'];

// Live price/total preview for the sale screens (nothing saved).
router.post('/preview', permit.any([...SELL, 'quotation.create', 'saleorder.create']), handle(async (req) => {
  const warehouseId = writeWarehouse(req);
  const saleType = req.body.saleType === 'wholesale' ? 'wholesale' : 'retail';
  return tx(async (t) => {
    const quoted = req.body.quotationId ? (await salesService.openQuotation(req.body.quotationId, warehouseId, saleType, t)).quoted : undefined;
    const freeRate = req.body.forQuotation === true && !req.body.quotationId; // the quotation form: typed prices allowed
    const priced = await salesService.priceLines({ user: req.user, warehouseId, saleType, items: (req.body.items || []).filter(i => Number(i.qty) > 0), approvals: req.body.approvals || {}, quoted, freeRate }, t);
    const tot = docMath.totals(priced.lines.map(l => l.m), { extraChargesP: toP(req.body.extraCharges) });
    let creditNeeds = [];
    let creditWarnings = [];
    if (req.body.customerId) {
      const customer = await Customer.findByPk(req.body.customerId, { transaction: t });
      const paidP = (req.body.payments || []).reduce((s, p) => s + toP(p.amount), 0);
      if (customer && !customer.isWalkIn) {
        const c = await salesService.creditCheck({ user: req.user, warehouseId, customer, creditP: Math.max(0, tot.grandP - paidP), approvals: req.body.approvals || {} }, t);
        creditNeeds = c.needs; creditWarnings = c.warnings;
      }
    }
    return protect(req, {
      lines: priced.lines.map(l => ({ variantId: l.raw.variantId, unitId: l.raw.unitId, qty: l.qty, qtyPcs: l.qtyPcs, listRate: l.listRate, rate: l.rate,
        priceSource: l.priceSource, discountPercent: l.discountPercent, discountAmount: fromP(l.m.discP), taxPercent: l.taxPercent,
        taxAmount: fromP(l.m.taxP), lineTotal: fromP(l.m.totalP), unitCost: l.avgCost })),
      totals: { ...tot, grandP: undefined }, warnings: [...priced.warnings, ...creditWarnings], needs: [...priced.needs, ...creditNeeds], blocks: priced.blocks,
    });
  });
}));

// ---------------- invoices ----------------
router.get('/invoices', permit.any(['sale.view', 'sale.viewAll']), handle(async (req) => {
  const where = scopeWhere(req);
  const eff = req.rights;
  if (!req.user.isOwner && !eff.permissions.has('sale.viewAll')) where.createdBy = req.user.id;
  for (const f of ['saleType', 'status', 'paymentStatus', 'deliveryStatus', 'customerId']) if (req.query[f]) where[f] = req.query[f];
  if (!req.query.status) where.status = { [Op.ne]: 'held' };
  if (req.query.from || req.query.to) {
    where.invoiceDate = { ...(req.query.from ? { [Op.gte]: dates.dayStart(req.query.from) } : {}), ...(req.query.to ? { [Op.lte]: dates.dayEnd(req.query.to) } : {}) };
  }
  if (req.query.search) {
    const s = { [Op.like]: `%${req.query.search}%` };
    where[Op.or] = [{ docNo: s }, { customerName: s }, { customerPhone: s }];
  }
  const { rows, count } = await Invoice.findAndCountAll({
    where, include: [{ model: Customer, attributes: ['id', 'name', 'phone', 'isWalkIn'] }, { model: Warehouse, attributes: ['code'] }],
    order: [['invoiceDate', 'DESC']], ...page(req),
  });
  return protect(req, { rows, count });
}));

router.get('/invoices/held', permit.any(SELL), handle(async (req) =>
  Invoice.findAll({ where: { ...scopeWhere(req), status: 'held', createdBy: req.user.id }, include: [itemLines(InvoiceItem), Customer], order: [['createdAt', 'DESC'], byLine(InvoiceItem)] })));

router.get('/invoices/:id', permit.any(['sale.view', 'sale.viewAll']), handle(async (req) => {
  const inv = await Invoice.findByPk(req.params.id, {
    include: [itemLines(InvoiceItem), { model: Customer, attributes: { exclude: ['portalPasswordHash'] } }, Warehouse, { model: User, as: 'Salesman', attributes: ['name'] }, { model: User, as: 'Creator', attributes: ['name'] },
      { model: ReceiptAllocation, as: 'Allocations', include: [{ model: CustomerReceipt, attributes: ['docNo', 'method', 'status', 'postedAt'] }] }],
    order: [byLine(InvoiceItem)],
  });
  if (!inv) throw fail('Invoice not found', 404);
  const ids = req.scope.warehouseIds;
  if (ids && !ids.includes(inv.warehouseId)) throw fail('Invoice belongs to another warehouse', 403);
  const gatePasses = await GatePass.findAll({ where: { refType: 'invoice', refId: inv.id }, include: [{ model: GatePassItem, as: 'Items' }], order: [byLine(GatePassItem)] });
  const deliveryPasses = await GatePass.findAll({ where: { billedInvoiceId: inv.id }, attributes: ['id', 'docNo', 'issuedAt', 'totalAmount'], order: [['issuedAt', 'ASC']] });
  return protect(req, { ...inv.toJSON(), gatePasses, deliveryPasses });
}));

// body: { saleType, customerId, items, payments:[{method, amount, cashAccountId}], extraCharges, extraChargeReason, notes,
//         saleOrderId, quotationId, sessionId, hold, approvals:{discount, belowCost, credit}, vehicle:{...} }
router.post('/invoices', permit.any(SELL), handle(async (req) => {
  writeWarehouse(req);
  const result = await tx(async (t) => {
    const inv = await salesService.createInvoice(req, req.body, t);
    // Every saved invoice gets its gate pass at once (owner decision): the goods and quantities to take
    // are printed with the bill, and the gate keeper scans the QR on it.
    if (inv.status === 'posted') {
      const items = await InvoiceItem.findAll({ where: { invoiceId: inv.id }, order: [['lineNo', 'ASC']], transaction: t });
      const customer = await Customer.findByPk(inv.customerId, { transaction: t });
      await gatePassService.create({ warehouseId: inv.warehouseId, direction: 'out', type: 'sale', refType: 'invoice', refId: inv.id, refNo: inv.docNo,
        partyType: 'customer', partyId: inv.customerId, partyName: inv.customerName || customer.name, userId: req.user.id,
        items: items.map(i => ({ variantId: i.variantId, unitId: i.unitId, factor: i.factor, qty: i.qty, qtyPcs: i.qtyPcs, refItemId: i.id })) }, t);
    }
    await auditService.log(req, { module: 'sales', action: inv.status === 'held' ? 'HOLD' : 'INVOICE', recordType: 'invoice', recordId: inv.id,
      newValue: { docNo: inv.docNo, grandTotal: inv.grandTotal, saleType: inv.saleType } }, t);
    const pass = inv.status === 'posted' ? await GatePass.findOne({ where: { refType: 'invoice', refId: inv.id }, attributes: ['id', 'docNo'], transaction: t }) : null;
    return { id: inv.id, docNo: inv.docNo, status: inv.status, warnings: inv._warnings || [], gatePass: pass ? { id: pass.id, docNo: pass.docNo } : null };
  });
  return result;
}));

// Delete a held bill (after it was resumed into the cart).
router.delete('/invoices/:id', permit.any(SELL), handle(async (req) => tx(async (t) => {
  const inv = await Invoice.findByPk(req.params.id, { transaction: t });
  if (!inv || inv.status !== 'held') throw fail('Only held bills can be removed');
  if (inv.createdBy !== req.user.id && !req.user.isOwner) throw fail('Not your held bill', 403);
  await InvoiceItem.destroy({ where: { invoiceId: inv.id }, transaction: t });
  await inv.destroy({ transaction: t });
  return { removed: true };
})));

// Cancel: stock back, ledger reversed, counter receipts reversed. Not allowed after goods left.
router.post('/invoices/:id/cancel', permit('sale.cancel'), handle(async (req) => tx(async (t) => {
  const inv = await Invoice.findByPk(req.params.id, { include: [{ model: InvoiceItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!inv || inv.status !== 'posted') throw fail('Only a posted invoice can be cancelled');
  if (inv.warehouseId !== writeWarehouse(req)) throw fail('Invoice belongs to another warehouse');
  if (!req.body.reason) throw fail('Give a reason');
  const verified = await GatePass.count({ where: { refType: 'invoice', refId: inv.id, status: 'verified' }, transaction: t });
  if (verified) throw fail('Goods already left the gate. Make a sale return instead.');
  if (inv.Items.some(i => Number(i.returnedQtyPcs) > 0)) throw fail('Invoice has returns; it cannot be cancelled');

  const allocs = await ReceiptAllocation.findAll({ where: { invoiceId: inv.id }, include: [CustomerReceipt], transaction: t });
  for (const a of allocs) {
    const r = await CustomerReceipt.findByPk(a.receiptId, { transaction: t, lock: t.LOCK.UPDATE });
    if (r.status === 'posted') await salesService.reverseReceipt(r, `Invoice ${inv.docNo} cancelled`, req.user.id, t);
  }
  // Goods on delivery passes are still with the shopkeeper: no stock comes back and the passes can be billed again.
  const fromPasses = await deliveryPassService.releaseFromInvoice(inv, req.user.id, req.body.reason, t);
  for (const it of inv.Items) {
    if (!fromPasses) await stockService.moveIn({ warehouseId: inv.warehouseId, variantId: it.variantId, qty: Number(it.qtyPcs), unitCost: Number(it.unitCost),
      refType: 'sale_cancel', refId: inv.id, refNo: inv.docNo, userId: req.user.id }, t);
    if (it.saleOrderItemId) {
      const soi = await SaleOrderItem.findByPk(it.saleOrderItemId, { transaction: t });
      await soi.update({ invoicedQtyPcs: round3(Number(soi.invoicedQtyPcs) - Number(it.qtyPcs)) }, { transaction: t });
      await stockService.reserve(inv.warehouseId, it.variantId, Number(it.qtyPcs), t);
    }
  }
  await ledgerService.post({ partyType: 'customer', partyId: inv.customerId, warehouseId: inv.warehouseId, docType: 'sale_cancel', docId: inv.id,
    docNo: inv.docNo, credit: Number(inv.grandTotal), narration: `Cancelled: ${req.body.reason}` }, t);
  await GatePass.update({ status: 'cancelled' }, { where: { refType: 'invoice', refId: inv.id, status: 'issued' }, transaction: t });
  if (inv.quotationId) await Quotation.update({ status: 'sent' }, { where: { id: inv.quotationId }, transaction: t }); // the quotation can be billed again
  await inv.update({ status: 'cancelled', cancelReason: req.body.reason, cancelledBy: req.user.id, cancelledAt: new Date(), dueAmount: 0 }, { transaction: t });
  await auditService.log(req, { module: 'sales', action: 'CANCEL', recordType: 'invoice', recordId: inv.id, newValue: { reason: req.body.reason } }, t);
  return inv;
})));

// Wholesale delivery: outward gate pass for part or all of the invoice.
// body: { items:[{ invoiceItemId, qty (in the line's unit) }] (empty = everything left), vehicleNo, driverName, driverPhone, transporter, biltyNo }
router.post('/invoices/:id/dispatch', permit('gatepass.issue'), handle(async (req) => tx(async (t) => {
  const inv = await Invoice.findByPk(req.params.id, { include: [{ model: InvoiceItem, as: 'Items' }, Customer], order: [byLine(InvoiceItem)], transaction: t, lock: t.LOCK.UPDATE });
  if (!inv || inv.status !== 'posted') throw fail('Invoice not found');
  if (inv.warehouseId !== writeWarehouse(req)) throw fail('Invoice belongs to another warehouse');
  const passes = await GatePass.findAll({ where: { refType: 'invoice', refId: inv.id, status: { [Op.in]: ['issued', 'verified'] } }, include: [{ model: GatePassItem, as: 'Items' }], transaction: t });
  const issued = {};
  passes.forEach(p => p.Items.forEach(i => { issued[i.refItemId] = round3((issued[i.refItemId] || 0) + Number(i.qtyPcs)); }));
  const wanted = req.body.items?.length ? req.body.items : inv.Items.map(i => ({ invoiceItemId: i.id, qty: null }));
  const items = [];
  for (const w of wanted) {
    const line = inv.Items.find(i => i.id === w.invoiceItemId);
    if (!line) throw fail('Invoice line not found');
    const left = round3(Number(line.qtyPcs) - Number(line.returnedQtyPcs) - (issued[line.id] || 0));
    const qtyPcs = w.qty === null || w.qty === undefined ? left : round3(Number(w.qty) * Number(line.factor));
    if (qtyPcs <= 0) continue;
    if (qtyPcs > left + 0.0005) throw fail(`Only ${left} pcs left to deliver for a line`);
    items.push({ variantId: line.variantId, unitId: line.unitId, factor: line.factor, qty: round3(qtyPcs / Number(line.factor)), qtyPcs, refItemId: line.id });
  }
  if (!items.length) throw fail('Nothing left to deliver');
  return gatePassService.create({ warehouseId: inv.warehouseId, direction: 'out', type: 'sale', refType: 'invoice', refId: inv.id, refNo: inv.docNo,
    partyType: 'customer', partyId: inv.customerId, partyName: inv.Customer?.name, vehicle: req.body, userId: req.user.id, items }, t);
})));

// ---------------- quotations ----------------
async function saveQuoteOrOrder(req, kind, t) {
  const warehouseId = writeWarehouse(req);
  const { notes } = req.body;
  // Only a retail quotation may be for a walk-in customer (name and phone are kept on it).
  const saleType = kind === 'quotation' && req.body.saleType === 'retail' ? 'retail' : 'wholesale';
  const customer = req.body.customerId ? await Customer.findByPk(req.body.customerId, { transaction: t }) : (saleType === 'retail' ? await salesService.walkIn(t) : null);
  if (!customer || (customer.isWalkIn && saleType !== 'retail')) throw fail('Pick a registered customer');
  const customerName = String(req.body.customerName || '').trim();
  if (customer.isWalkIn && !customerName) throw fail('Write the customer name');
  const customerId = customer.id;
  const priced = await salesService.priceLines({ user: req.user, warehouseId, saleType, items: (req.body.items || []).filter(i => Number(i.qty) > 0), approvals: req.body.approvals || {}, freeRate: kind === 'quotation' }, t);
  if (!priced.lines.length) throw fail('Add at least one item');
  if (priced.blocks.length) throw fail(priced.blocks.join('; '));
  const tot = docMath.totals(priced.lines.map(l => l.m));
  const lineRows = priced.lines.map((l, index) => ({ lineNo: index + 1, variantId: l.raw.variantId, unitId: l.raw.unitId, factor: l.factor, qty: l.qty, qtyPcs: l.qtyPcs, rate: l.rate,
    discountPercent: l.discountPercent, taxPercent: l.taxPercent, taxAmount: fromP(l.m.taxP), lineTotal: fromP(l.m.totalP) }));
  const head = { warehouseId, customerId, notes, subTotal: tot.subTotal, discountTotal: tot.discountTotal, taxTotal: tot.taxTotal, grandTotal: tot.grandTotal,
    salesmanUserId: req.user.id, createdBy: req.user.id };
  if (kind === 'quotation') {
    const q = await Quotation.create({ ...head, docNo: await sequenceService.next(warehouseId, 'QT', t), saleType, customerName: customer.isWalkIn ? customerName : null, customerPhone: customer.isWalkIn ? (req.body.customerPhone || null) : null,
      date: new Date(), validUntil: req.body.validUntil || null, status: 'sent' }, { transaction: t });
    await QuotationItem.bulkCreate(lineRows.map(r => ({ ...r, quotationId: q.id })), { transaction: t });
    return q;
  }
  await salesService.resolveNeeds({ needs: priced.needs, approvals: req.body.approvals || {}, user: req.user, warehouseId, refType: 'sale_order', details: { customer: customer.name } }, t);
  const o = await SaleOrder.create({ ...head, docNo: await sequenceService.next(warehouseId, 'SO', t), quotationId: req.body.quotationId || null,
    orderDate: new Date(), deliveryDate: req.body.deliveryDate || null, status: 'draft' }, { transaction: t });
  await SaleOrderItem.bulkCreate(lineRows.map(r => ({ ...r, saleOrderId: o.id })), { transaction: t });
  if (req.body.quotationId) await Quotation.update({ status: 'accepted' }, { where: { id: req.body.quotationId }, transaction: t });
  return o;
}

router.get('/quotations', permit.any(['quotation.create', 'sale.view']), handle(async (req) =>
  Quotation.findAll({ where: { ...scopeWhere(req), ...(['retail', 'wholesale'].includes(req.query.saleType) ? { saleType: req.query.saleType } : {}) }, include: [safeCustomer, itemLines(QuotationItem)], order: [['createdAt', 'DESC'], byLine(QuotationItem)], ...page(req) })));
router.get('/quotations/:id', permit.any(['quotation.create', 'sale.view']), handle(async (req) => {
  const q = await Quotation.findByPk(req.params.id, { include: [safeCustomer, Warehouse, itemLines(QuotationItem), { model: User, as: 'Creator', attributes: ['name'] }], order: [byLine(QuotationItem)] });
  if (!q) throw fail('Quotation not found', 404);
  if (!inScope(req, q)) throw fail('Quotation belongs to another warehouse', 403);
  return q;
}));
router.post('/quotations', permit('quotation.create'), handle((req) => tx((t) => saveQuoteOrOrder(req, 'quotation', t))));

// ---------------- sale orders ----------------
router.get('/orders', permit.any(['saleorder.create', 'sale.view']), handle(async (req) => {
  const where = scopeWhere(req);
  if (req.query.status) where.status = req.query.status;
  return SaleOrder.findAll({ where, include: [safeCustomer, itemLines(SaleOrderItem)], order: [['createdAt', 'DESC'], byLine(SaleOrderItem)], ...page(req) });
}));
router.get('/orders/:id', permit.any(['saleorder.create', 'sale.view']), handle(async (req) => {
  const o = await SaleOrder.findByPk(req.params.id, { include: [safeCustomer, Warehouse, itemLines(SaleOrderItem), { model: User, as: 'Creator', attributes: ['name'] }], order: [byLine(SaleOrderItem)] });
  if (!o) throw fail('Sale order not found', 404);
  if (!inScope(req, o)) throw fail('Sale order belongs to another warehouse', 403);
  return o;
}));
router.post('/orders', permit('saleorder.create'), handle((req) => tx((t) => saveQuoteOrOrder(req, 'order', t))));

// Confirm: credit check and stock reservation.
router.post('/orders/:id/confirm', permit('saleorder.confirm'), handle(async (req) => tx(async (t) => {
  const o = await SaleOrder.findByPk(req.params.id, { include: [{ model: SaleOrderItem, as: 'Items' }, Customer], transaction: t, lock: t.LOCK.UPDATE });
  if (!o || !['draft', 'pending_approval'].includes(o.status)) throw fail('Order cannot be confirmed');
  if (o.warehouseId !== writeWarehouse(req)) throw fail('Order belongs to another warehouse');
  const approvals = req.body.approvals || {};
  const c = await salesService.creditCheck({ user: req.user, warehouseId: o.warehouseId, customer: o.Customer, creditP: toP(o.grandTotal), approvals }, t);
  await salesService.resolveNeeds({ needs: c.needs, approvals, user: req.user, warehouseId: o.warehouseId, refType: 'sale_order', details: { docNo: o.docNo } }, t);
  for (const it of o.Items) {
    const row = await stockService.getRow(o.warehouseId, it.variantId, t);
    const available = Number(row?.qty || 0) - Number(row?.reservedQty || 0);
    if (available + 0.0005 < Number(it.qtyPcs)) throw fail(`Not enough free stock to reserve (${round3(available)} pcs free)`, 409);
    await stockService.reserve(o.warehouseId, it.variantId, Number(it.qtyPcs), t);
  }
  await o.update({ status: 'confirmed' }, { transaction: t });
  return { ...o.toJSON(), warnings: c.warnings };
})));

router.post('/orders/:id/cancel', permit('saleorder.create'), handle(async (req) => tx(async (t) => {
  const o = await SaleOrder.findByPk(req.params.id, { include: [{ model: SaleOrderItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!o || ['invoiced', 'cancelled'].includes(o.status)) throw fail('Order cannot be cancelled');
  if (['confirmed', 'partially_invoiced'].includes(o.status)) {
    for (const it of o.Items) {
      const left = Number(it.qtyPcs) - Number(it.invoicedQtyPcs);
      if (left > 0) await stockService.reserve(o.warehouseId, it.variantId, -left, t);
    }
  }
  await o.update({ status: 'cancelled' }, { transaction: t });
  return o;
})));

// ---------------- receipts ----------------
router.get('/receipts', permit.any(['receipt.create', 'sale.view']), handle(async (req) => {
  const where = scopeWhere(req);
  if (req.query.customerId) where.customerId = req.query.customerId;
  if (req.query.status) where.status = req.query.status;
  return CustomerReceipt.findAll({ where, include: [Customer, { model: ReceiptAllocation, as: 'Allocations', include: [{ model: Invoice, attributes: ['docNo'] }] }],
    order: [['createdAt', 'DESC']], ...page(req) });
}));

// body: { customerId, amount, method, cashAccountId, chequeNo, chequeDate, reference, notes, allocations:[{invoiceId, amount}], post }
router.post('/receipts', permit('receipt.create'), handle(async (req) => tx(async (t) => {
  const warehouseId = writeWarehouse(req);
  const { customerId, amount } = req.body;
  const customer = await Customer.findByPk(customerId, { transaction: t });
  if (!customer || customer.isWalkIn) throw fail('Pick a registered customer');
  if (!(Number(amount) > 0)) throw fail('Amount is required');
  const allocations = (req.body.allocations || []).filter(a => Number(a.amount) > 0);
  if (allocations.reduce((s, a) => s + toP(a.amount), 0) > toP(amount)) throw fail('Allocated more than the amount');
  const r = await salesService.createReceipt({ ...req.body, warehouseId, userId: req.user.id }, t);
  const eff = await permissionService.getEffective(req.user, warehouseId);
  if (req.body.post !== false && eff.permissions.has('receipt.post')) await salesService.allocateAndPost(r, allocations, req.user.id, t);
  else if (allocations.length) r.setDataValue('pendingAllocations', allocations);
  await auditService.log(req, { module: 'receipts', action: 'CREATE', recordType: 'receipt', recordId: r.id, newValue: req.body }, t);
  return CustomerReceipt.findByPk(r.id, { transaction: t });
})));

router.post('/receipts/:id/post', permit('receipt.post'), handle(async (req) => tx(async (t) => {
  const r = await CustomerReceipt.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!r || r.status !== 'draft') throw fail('Receipt is not a draft');
  if (r.warehouseId !== writeWarehouse(req)) throw fail('Receipt belongs to another warehouse');
  await salesService.allocateAndPost(r, req.body.allocations || [], req.user.id, t);
  return r;
})));

router.post('/receipts/:id/reverse', permit('receipt.reverse'), handle(async (req) => tx(async (t) => {
  const r = await CustomerReceipt.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
  if (!r) throw fail('Receipt not found', 404);
  if (r.warehouseId !== writeWarehouse(req)) throw fail('Receipt belongs to another warehouse');
  if (!req.body.reason) throw fail('Give a reason');
  await salesService.reverseReceipt(r, req.body.reason, req.user.id, t);
  await auditService.log(req, { module: 'receipts', action: 'REVERSE', recordType: 'receipt', recordId: r.id, newValue: { reason: req.body.reason } }, t);
  return r;
})));

// ---------------- sale returns ----------------
router.get('/returns', permit.any(['sreturn.create', 'sale.view']), handle(async (req) =>
  protect(req, await SaleReturn.findAll({ where: scopeWhere(req), include: [Customer, { model: Invoice, attributes: ['docNo'] }, itemLines(SaleReturnItem)], order: [['createdAt', 'DESC']], ...page(req) }))));

router.get('/returns/:id', permit.any(['sreturn.create', 'sale.view']), handle(async (req) => {
  const ret = await SaleReturn.findByPk(req.params.id, { include: [{ model: Customer, attributes: { exclude: ['portalPasswordHash'] } }, Warehouse,
    { model: Invoice, attributes: ['id', 'docNo'] }, itemLines(SaleReturnItem), { model: User, as: 'Creator', attributes: ['name'] }] });
  if (!ret) throw fail('Sale return not found', 404);
  const ids = req.scope.warehouseIds;
  if (ids && !ids.includes(ret.warehouseId)) throw fail('Return belongs to another warehouse', 403);
  return protect(req, ret);
}));

// body: { invoiceId, reason, refund:boolean, items:[{ invoiceItemId, qty (line unit), condition, restock }] }
router.post('/returns', permit('sreturn.create'), handle(async (req) => tx(async (t) => {
  const warehouseId = writeWarehouse(req);
  const inv = await Invoice.findByPk(req.body.invoiceId, { include: [{ model: InvoiceItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!inv || inv.status !== 'posted') throw fail('Invoice not found');
  if (inv.warehouseId !== warehouseId) throw fail('Return it in the warehouse that sold it');
  const wanted = (req.body.items || []).filter(i => Number(i.qty) > 0);
  if (!wanted.length) throw fail('Pick items to return');
  const rows = [];
  let totalP = 0;
  for (const w of wanted) {
    const line = inv.Items.find(i => i.id === w.invoiceItemId);
    if (!line) throw fail('Invoice line not found');
    const qtyPcs = round3(Number(w.qty) * Number(line.factor));
    const left = Number(line.qtyPcs) - Number(line.returnedQtyPcs);
    if (qtyPcs > left + 0.0005) throw fail(`Only ${round3(left)} pcs can still be returned for a line`);
    const amountP = Math.round((qtyPcs / Number(line.qtyPcs)) * toP(line.lineTotal));
    totalP += amountP;
    rows.push({ invoiceItemId: line.id, variantId: line.variantId, unitId: line.unitId, factor: line.factor, qty: w.qty, qtyPcs,
      rate: line.rate, lineTotal: fromP(amountP), condition: w.condition || 'good', restock: w.restock !== false && (w.condition || 'good') === 'good',
      unitCost: line.unitCost });
  }
  const docNo = await sequenceService.next(warehouseId, 'SR', t);
  const ret = await SaleReturn.create({ docNo, warehouseId, customerId: inv.customerId, invoiceId: inv.id, returnDate: new Date(), reason: req.body.reason,
    totalAmount: fromP(totalP), notes: req.body.refund ? 'refund' : null, createdBy: req.user.id }, { transaction: t });
  await SaleReturnItem.bulkCreate(rows.map(r => ({ ...r, saleReturnId: ret.id })), { transaction: t });
  const eff = await permissionService.getEffective(req.user, warehouseId);
  if (eff.permissions.has('sreturn.approve')) await approveSaleReturn(ret.id, req.user.id, t);
  else await approvalService.request({ warehouseId, type: 'sale_return', refType: 'sale_return', refId: ret.id, requestedBy: req.user.id, amount: fromP(totalP), details: { docNo, invoice: inv.docNo } }, t);
  return SaleReturn.findByPk(ret.id, { transaction: t });
})));

// A return without an invoice. Stock comes back when received; the customer's credit changes only if someone adjusts it.
// body: { customerId?, customerName?, reason, refundBy?: 'cash'|'bank'|'card', items:[{ variantId, unitId, qty, rate?, condition }] }
router.post('/returns/open', permit('sreturn.create'), handle(async (req) => tx(async (t) => {
  const warehouseId = writeWarehouse(req);
  const reason = String(req.body.reason || '').trim();
  if (!reason) throw fail('Enter the reason for this return');
  const refundBy = req.body.refundBy || null;
  if (refundBy && !['cash', 'bank', 'card'].includes(refundBy)) throw fail('Refund by cash, bank or card');
  const customer = req.body.customerId ? await Customer.findByPk(req.body.customerId, { transaction: t }) : await salesService.walkIn(t);
  if (!customer) throw fail('Customer not found');
  const eff = await permissionService.getEffective(req.user, warehouseId);
  const wanted = (req.body.items || []).filter(i => Number(i.qty) > 0);
  if (!wanted.length) throw fail('Pick items to return');
  const saleType = customer.priceType === 'wholesale' && !customer.isWalkIn ? 'wholesale' : 'retail';
  const rows = [];
  let totalP = 0;
  for (const w of wanted) {
    const vu = await VariantUnit.findOne({ where: { variantId: w.variantId, unitId: w.unitId }, transaction: t });
    if (!vu) throw fail('Unit not set up for an item');
    const price = await pricingService.getPrice({ variantId: w.variantId, unitId: w.unitId, priceType: saleType, warehouseId }, t);
    const typed = w.rate !== undefined && w.rate !== null && w.rate !== '';
    if (typed && toP(w.rate) !== toP(price.price) && !eff.unlimited && !eff.permissions.has('sale.priceOverride')) throw fail('You cannot change the price on a line', 403);
    const rate = typed ? Number(w.rate) : Number(price.price);
    if (!(rate > 0)) throw fail('Set the rate of every item');
    const qtyPcs = round3(Number(w.qty) * Number(vu.factor));
    const lineP = Math.round(Number(w.qty) * toP(rate));
    totalP += lineP;
    const stock = await stockService.getRow(warehouseId, w.variantId, t);
    const condition = w.condition || 'good';
    rows.push({ variantId: w.variantId, unitId: w.unitId, factor: vu.factor, qty: w.qty, qtyPcs, rate, lineTotal: fromP(lineP), condition, restock: condition === 'good', unitCost: Number(stock?.avgCost || 0) });
  }
  const docNo = await sequenceService.next(warehouseId, 'SR', t);
  const ret = await SaleReturn.create({ docNo, warehouseId, customerId: customer.id, invoiceId: null, customerName: req.body.customerName || null, returnDate: new Date(), reason,
    totalAmount: fromP(totalP), refundMethod: refundBy, createdBy: req.user.id }, { transaction: t });
  await SaleReturnItem.bulkCreate(rows.map(r => ({ ...r, saleReturnId: ret.id })), { transaction: t });
  if (eff.permissions.has('sreturn.approve')) await approveSaleReturn(ret.id, req.user.id, t);
  else await approvalService.request({ warehouseId, type: 'sale_return', refType: 'sale_return', refId: ret.id, requestedBy: req.user.id, amount: fromP(totalP), details: { docNo, invoice: 'Open return' } }, t);
  await auditService.log(req, { module: 'sales', action: 'OPEN_RETURN', recordType: 'sale_return', recordId: ret.id, newValue: { docNo, total: fromP(totalP), refundBy } }, t);
  return SaleReturn.findByPk(ret.id, { transaction: t });
})));

// Approve → inward gate pass for the goods coming back.
async function approveSaleReturn(id, userId, t) {
  const ret = await SaleReturn.findByPk(id, { include: [{ model: SaleReturnItem, as: 'Items' }, Customer], transaction: t, lock: t.LOCK.UPDATE });
  if (!ret || ret.status !== 'pending_approval') throw fail('Return is not waiting for approval');
  const gp = await gatePassService.create({ warehouseId: ret.warehouseId, direction: 'in', type: 'sale_return', refType: 'sale_return', refId: ret.id, refNo: ret.docNo,
    partyType: 'customer', partyId: ret.customerId, partyName: ret.customerName || ret.Customer?.name, userId,
    items: ret.Items.map(i => ({ variantId: i.variantId, unitId: i.unitId, factor: i.factor, qty: i.qty, qtyPcs: i.qtyPcs, refItemId: i.id })) }, t);
  await ret.update({ status: 'approved', approvedBy: userId, gatePassId: gp.id }, { transaction: t });
}

// Receive the goods: stock back (good items), customer credited, refund if asked and already paid.
router.post('/returns/:id/receive', permit.any(['sreturn.create', 'sreturn.approve']), handle(async (req) => tx(async (t) => {
  const ret = await SaleReturn.findByPk(req.params.id, { include: [{ model: SaleReturnItem, as: 'Items' }], transaction: t, lock: t.LOCK.UPDATE });
  if (!ret || ret.status !== 'approved') throw fail('Return must be approved first');
  if (ret.warehouseId !== writeWarehouse(req)) throw fail('Return belongs to another warehouse');
  if (!ret.invoiceId) {
    for (const it of ret.Items) {
      if (it.restock) await stockService.moveIn({ warehouseId: ret.warehouseId, variantId: it.variantId, qty: Number(it.qtyPcs), unitCost: Number(it.unitCost), refType: 'sale_return', refId: ret.id, refNo: ret.docNo, userId: req.user.id }, t);
    }
    if (ret.refundMethod) {
      const account = await cashService.accountFor(ret.warehouseId, ret.refundMethod, t);
      await cashService.post({ warehouseId: ret.warehouseId, cashAccountId: account.id, direction: 'out', amount: Number(ret.totalAmount), refType: 'refund', refId: ret.id, refNo: ret.docNo, narration: `Open return refund by ${ret.refundMethod}`, userId: req.user.id }, t);
      await ret.update({ refundAmount: ret.totalAmount }, { transaction: t });
    }
    if (ret.gatePassId) await GatePass.update({ status: 'verified', verifiedBy: req.user.id, verifiedAt: new Date() }, { where: { id: ret.gatePassId, status: 'issued' }, transaction: t });
    await ret.update({ status: 'received', receivedBy: req.user.id }, { transaction: t });
    const refunded = ret.refundMethod ? Number(ret.totalAmount) : 0;
    return { ...ret.toJSON(), message: refunded ? `Goods received back. Rs ${refunded.toLocaleString('en-PK', { maximumFractionDigits: 2 })} refunded by ${ret.refundMethod}.` : 'Goods received back.' };
  }
  for (const it of ret.Items) {
    if (it.restock) {
      await stockService.moveIn({ warehouseId: ret.warehouseId, variantId: it.variantId, qty: Number(it.qtyPcs), unitCost: Number(it.unitCost),
        refType: 'sale_return', refId: ret.id, refNo: ret.docNo, userId: req.user.id }, t);
    }
    const line = await InvoiceItem.findByPk(it.invoiceItemId, { transaction: t, lock: t.LOCK.UPDATE });
    await line.update({ returnedQtyPcs: round3(Number(line.returnedQtyPcs) + Number(it.qtyPcs)) }, { transaction: t });
  }
  const inv = await Invoice.findByPk(ret.invoiceId, { transaction: t, lock: t.LOCK.UPDATE });
  await ledgerService.post({ partyType: 'customer', partyId: ret.customerId, warehouseId: ret.warehouseId, docType: 'sale_return', docId: ret.id, docNo: ret.docNo,
    credit: Number(ret.totalAmount), narration: `Return on ${inv.docNo}` }, t);
  // Invoice total stays as billed; the return is tracked separately.
  // due = grandTotal - returned - received + refunded  (checked daily by stockCheckService).
  const amtP = toP(ret.totalAmount);
  const dueBeforeP = toP(inv.dueAmount);
  const fromDueP = Math.min(amtP, dueBeforeP);
  const refundP = amtP - fromDueP; // part that was already paid
  const returnedCostP = ret.Items.filter(i => i.restock).reduce((acc, i) => acc + Math.round(Number(i.qtyPcs) * toP(i.unitCost)), 0);
  let refundedP = toP(inv.refundedAmount);
  if (refundP > 0 && ret.notes === 'refund') {
    const account = await cashService.defaultAccount(ret.warehouseId, t);
    await cashService.post({ warehouseId: ret.warehouseId, cashAccountId: account.id, direction: 'out', amount: fromP(refundP), refType: 'refund', refId: ret.id, refNo: ret.docNo, narration: 'Sale return refund', userId: req.user.id }, t);
    await ledgerService.post({ partyType: 'customer', partyId: ret.customerId, warehouseId: ret.warehouseId, docType: 'refund', docId: ret.id, docNo: ret.docNo, debit: fromP(refundP), narration: 'Cash refund' }, t);
    await ret.update({ refundAmount: fromP(refundP) }, { transaction: t });
    refundedP += refundP;
  }
  // Without a cash refund the overpaid part stays as the customer's credit in the ledger.
  const returnedP = toP(inv.returnedAmount) + amtP;
  const newDueP = toP(inv.grandTotal) - returnedP - toP(inv.receivedAmount) + refundedP;
  await inv.update({ returnedAmount: fromP(returnedP), refundedAmount: fromP(refundedP), returnedCost: fromP(toP(inv.returnedCost) + returnedCostP),
    dueAmount: fromP(Math.max(newDueP, 0)), paymentStatus: newDueP <= 0 ? 'paid' : (toP(inv.receivedAmount) > 0 ? 'partly_paid' : 'credit') }, { transaction: t });
  if (ret.gatePassId) await GatePass.update({ status: 'verified', verifiedBy: req.user.id, verifiedAt: new Date() }, { where: { id: ret.gatePassId, status: 'issued' }, transaction: t });
  await ret.update({ status: 'received', receivedBy: req.user.id }, { transaction: t });
  const refundedNow = ret.notes === 'refund' ? refundP : 0;
  const settlement = { invoiceNo: inv.docNo, creditBefore: fromP(dueBeforeP), fromCredit: fromP(fromDueP), refunded: fromP(refundedNow),
    creditAfter: inv.dueAmount, keptAsBalance: fromP(refundP - refundedNow) };
  return { ...ret.toJSON(), settlement, message: returnMessage(settlement) };
})));

// The note shown after a return is received, e.g. how much was taken off the invoice's credit.
function returnMessage(s) {
  const rs = (v) => `Rs ${Number(v).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;
  const parts = ['Goods received back.'];
  if (Number(s.fromCredit) > 0) parts.push(`Invoice ${s.invoiceNo} had a credit of ${rs(s.creditBefore)}. ${rs(s.fromCredit)} was deducted from it. Credit left: ${rs(s.creditAfter)}.`);
  if (Number(s.refunded) > 0) parts.push(`${rs(s.refunded)} refunded in cash.`);
  if (Number(s.keptAsBalance) > 0) parts.push(`${rs(s.keptAsBalance)} kept as the customer's balance (no cash refund).`);
  return parts.join(' ');
}

// ---------------- counter sessions / day close ----------------
// Expected drawer cash = opening + every cash-in-hand entry this user made in the session window
// (receipts they posted, minus refunds, expenses, supplier payments and reversals they paid out).
async function expectedCash(session, t) {
  const accounts = await CashAccount.findAll({ where: { warehouseId: session.warehouseId, type: 'cash' }, attributes: ['id'], raw: true, transaction: t });
  if (!accounts.length) return fromP(toP(session.openingCash));
  const where = { warehouseId: session.warehouseId, cashAccountId: accounts.map(a => a.id), userId: session.userId,
    entryDate: { [Op.gte]: session.openedAt, ...(session.closedAt ? { [Op.lte]: session.closedAt } : {}) } };
  const rows = await CashBook.findAll({ where, attributes: ['direction', [fn('SUM', col('amount')), 's']], group: ['direction'], raw: true, transaction: t });
  const inP = toP(rows.find(r => r.direction === 'in')?.s);
  const outP = toP(rows.find(r => r.direction === 'out')?.s);
  return fromP(toP(session.openingCash) + inP - outP);
}

router.get('/sessions/current', permit.any(['session.open', ...SELL]), handle(async (req) => {
  const s = await CounterSession.findOne({ where: { warehouseId: writeWarehouse(req), userId: req.user.id, status: 'open' } });
  return s ? { ...s.toJSON(), expectedCash: await expectedCash(s) } : null;
}));

router.post('/sessions/open', permit('session.open'), handle(async (req) => {
  const warehouseId = writeWarehouse(req);
  if (await CounterSession.findOne({ where: { warehouseId, userId: req.user.id, status: 'open' } })) throw fail('A session is already open');
  return CounterSession.create({ warehouseId, userId: req.user.id, openedAt: new Date(), openingCash: Number(req.body.openingCash || 0) });
}));

router.post('/sessions/close', permit('session.close'), handle(async (req) => tx(async (t) => {
  const s = await CounterSession.findOne({ where: { warehouseId: writeWarehouse(req), userId: req.user.id, status: 'open' }, transaction: t, lock: t.LOCK.UPDATE });
  if (!s) throw fail('No open session');
  const exp = await expectedCash(s, t);
  const counted = Number(req.body.countedCash || 0);
  await s.update({ status: 'closed', closedAt: new Date(), expectedCash: exp, countedCash: counted, difference: fromP(toP(counted) - toP(exp)), notes: req.body.notes }, { transaction: t });
  return s;
})));

router.get('/sessions', permit.any(['session.close', 'report.cash']), handle(async (req) =>
  CounterSession.findAll({ where: scopeWhere(req), include: [{ model: User, attributes: ['name'] }, { model: Warehouse, attributes: ['code'] }], order: [['openedAt', 'DESC']], ...page(req) })));

module.exports = router;
module.exports.actions = { approveSaleReturn };
