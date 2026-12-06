// Sales rules shared by invoices, orders and quotations: server-side pricing, discount
// limits, below-cost check, credit limit, receipts (revenue = posted receipts, D14).
const { Op } = require('sequelize');
const {
  Customer, Invoice, InvoiceItem, CustomerReceipt, ReceiptAllocation, VariantUnit, ProductVariant, Product, Warehouse, SaleOrderItem, SaleOrder, Quotation, QuotationItem,
} = require('../models');
const pricingService = require('./pricingService');
const stockService = require('./stockService');
const ledgerService = require('./ledgerService');
const cashService = require('./cashService');
const approvalService = require('./approvalService');
const permissionService = require('./permissionService');
const sequenceService = require('./sequenceService');
const docMath = require('../utils/docMath');
const { round3, round4, toP, fromP } = require('../utils/money');

const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });

async function walkIn(transaction) {
  const [c] = await Customer.findOrCreate({ where: { isWalkIn: true }, defaults: { name: 'Walk-in Customer', isWalkIn: true }, transaction });
  return c;
}

// Prices and checks every line. Returns { lines, totals, warnings, needs } without saving.
// items: [{ variantId, unitId, qty, rate?, discountPercent?, discountAmount?, saleOrderItemId? }]
// passLines (server only): for billing delivery passes, the rate, tax, cost and pieces already fixed on the passes, one per item.
// freeRate: a quotation (owner decision: whoever makes the quotation may type the price; the below-cost block still applies).
async function priceLines({ user, warehouseId, saleType, items, approvals = {}, quoted = {}, passLines, freeRate = false }, transaction) {
  const eff = await permissionService.getEffective(user, warehouseId);
  const can = (c) => eff.permissions.has(c);
  const maxDisc = eff.unlimited ? 100 : (eff.limits[`discount.${saleType}.maxPercent`] ?? 0);
  const warnings = [];
  const lines = [];
  const blocks = []; // a sale at or below the purchase price cannot be saved; only users with cost.view see the cost
  const showCost = eff.unlimited || can('cost.view');
  const rs = (v) => `Rs ${Number(v).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  let worstDiscount = 0;
  let belowCost = false;

  for (const [index, raw] of items.entries()) {
    const fromPass = passLines?.[index];
    const qty = round3(raw.qty);
    if (!(qty > 0)) throw fail('Quantity must be more than zero');
    const vu = await VariantUnit.findOne({ where: { variantId: raw.variantId, unitId: raw.unitId }, transaction });
    if (!vu) throw fail('Unit not set up for an item');
    const variant = await ProductVariant.findByPk(raw.variantId, { include: [Product], transaction });
    const p = await pricingService.getPrice({ variantId: raw.variantId, unitId: raw.unitId, priceType: saleType, warehouseId }, transaction);
    if (p.warning && !fromPass) warnings.push(`${variant.Product.name} ${variant.sizeLabel}: ${p.warning}`);
    const listRate = fromPass ? fromPass.rate : p.price;
    const taxPercent = fromPass ? fromPass.taxPercent : p.taxPercent;

    let rate = listRate;
    let priceSource = p.source;
    // A line from a quotation keeps the quoted rate; below today's list it still counts as a discount.
    const quotedRate = quoted[`${raw.variantId}:${raw.unitId}`];
    const typed = raw.rate !== undefined && raw.rate !== null && raw.rate !== '';
    const wanted = typed ? raw.rate : quotedRate;
    if (wanted !== undefined && toP(wanted) !== toP(listRate)) {
      if (!freeRate && !can('sale.priceOverride') && (quotedRate === undefined || toP(wanted) !== toP(quotedRate))) throw fail('You cannot change the price on a line', 403);
      rate = Number(wanted);
      priceSource = 'manual';
    }
    const m = docMath.line({ qty, rate, discountPercent: raw.discountPercent, discountAmount: raw.discountAmount, taxPercent });
    const discPct = m.grossP ? (m.discP / m.grossP) * 100 : 0;
    // A manual price below list counts as a discount too.
    const listGrossP = Math.round(qty * toP(listRate));
    const effectivePct = listGrossP ? ((listGrossP - m.netP) / listGrossP) * 100 : discPct;
    worstDiscount = Math.max(worstDiscount, discPct, priceSource === 'manual' ? effectivePct : 0);

    const factor = fromPass ? fromPass.factor : Number(vu.factor);
    const qtyPcs = fromPass ? fromPass.qtyPcs : round3(qty * factor);
    const stock = fromPass ? null : await stockService.getRow(warehouseId, raw.variantId, transaction);
    const avgCost = fromPass ? fromPass.unitCost : Number(stock?.avgCost || 0);
    const netPerPiece = qtyPcs ? m.netP / 100 / qtyPcs : 0;
    if (avgCost > 0 && netPerPiece <= avgCost + 1e-6) {
      belowCost = true;
      blocks.push(showCost
        ? `${variant.Product.name} ${variant.sizeLabel}: Sale price ${rs(netPerPiece)} per piece is at or below the purchase value of ${rs(avgCost)} per piece. Sale is not allowed at or below the purchase value.`
        : `${variant.Product.name} ${variant.sizeLabel}: This price is at or below the purchase value. Sale is not allowed at or below the purchase value.`);
    }

    lines.push({
      raw, variant, vu, qty, qtyPcs, factor, rate, listRate, priceSource, taxPercent,
      discountPercent: round4(discPct), m, avgCost,
    });
  }

  const needs = [];
  if (worstDiscount > maxDisc + 1e-6 && !approvals.discount) {
    needs.push({ type: 'discount', message: `Discount ${worstDiscount.toFixed(2)}% is above your limit (${maxDisc}%)`, amount: round4(worstDiscount), limitKey: `discount.${saleType}.maxPercent` });
  }
  return { lines, warnings, needs, blocks, worstDiscount, belowCost, eff };
}

// A quotation that can still be billed here, with its rates by size and unit.
async function openQuotation(id, warehouseId, saleType, transaction, lock) {
  const q = await Quotation.findByPk(id, { include: [{ model: QuotationItem, as: 'Items' }], transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
  if (!q) throw fail('Quotation not found', 404);
  if (q.warehouseId !== warehouseId) throw fail('Quotation belongs to another warehouse', 403);
  if (q.status !== 'sent') throw fail(`Quotation ${q.docNo} has already been used or closed`);
  if (q.saleType !== saleType) throw fail(`Quotation ${q.docNo} is a ${q.saleType} quotation`);
  return { quote: q, quoted: Object.fromEntries(q.Items.map(i => [`${i.variantId}:${i.unitId}`, Number(i.rate)])) };
}

// Credit check for the part not paid now.
async function creditCheck({ user, warehouseId, customer, creditP, approvals = {} }, transaction) {
  if (creditP <= 0) return { needs: [], warnings: [] };
  if (customer.isWalkIn) throw fail('Walk-in customer must pay in full. Pick a registered customer for credit.');
  const warnings = [];
  const balance = await ledgerService.balance('customer', customer.id, {}, transaction);
  const limitP = toP(customer.creditLimit);
  const overP = toP(balance) + creditP - limitP;
  const needs = [];
  if (overP > 0) {
    const eff = await permissionService.getEffective(user, warehouseId);
    const max = eff.unlimited ? Infinity : (eff.limits['credit.override.maxAmount'] ?? -1);
    if (!(eff.permissions.has('credit.override') && fromP(overP) <= max) && !approvals.credit) {
      needs.push({ type: 'credit_override', message: `Over credit limit by ${fromP(overP)} (limit ${Number(customer.creditLimit)}, balance ${balance})`, amount: fromP(overP) });
    }
  }
  if (customer.creditDays > 0) {
    const overdue = await Invoice.count({ where: { customerId: customer.id, status: 'posted', dueAmount: { [Op.gt]: 0 }, dueDate: { [Op.lt]: new Date() } }, transaction });
    if (overdue) warnings.push(`Customer has ${overdue} overdue invoice(s)`);
  }
  return { needs, warnings };
}

// Turns "needs" into an approval request (409) or consumes given approvals.
async function resolveNeeds({ needs, approvals, user, warehouseId, refType, details }, transaction) {
  for (const n of needs) {
    await approvalService.requireApproval({ warehouseId, type: n.type, refType, requestedBy: user.id, amount: n.amount ?? null,
      details: { ...details, reason: n.message }, requiredLimitKey: n.limitKey }, n.message);
  }
  if (approvals.discount) await approvalService.consume(approvals.discount, 'discount', { warehouseId }, transaction);
  if (approvals.belowCost) await approvalService.consume(approvals.belowCost, 'below_cost', { warehouseId }, transaction);
  if (approvals.credit) await approvalService.consume(approvals.credit, 'credit_override', { warehouseId }, transaction);
}

// Applies a posted receipt to invoices (oldest first when no allocations given).
// onAccount: money for the opening balance, not to be spread over invoices.
async function allocateAndPost(receipt, allocations, userId, transaction, { onAccount = false } = {}) {
  let leftP = toP(receipt.amount);
  let list = allocations || [];
  if (!list.length && !onAccount) {
    const open = await Invoice.findAll({ where: { customerId: receipt.customerId, status: 'posted', dueAmount: { [Op.gt]: 0 } }, order: [['invoiceDate', 'ASC']], transaction });
    list = open.map(i => ({ invoiceId: i.id, amount: null }));
  }
  let allocatedP = 0;
  for (const a of list) {
    if (leftP <= 0) break;
    const inv = await Invoice.findByPk(a.invoiceId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!inv || inv.status !== 'posted' || inv.customerId !== receipt.customerId) throw fail('Invoice cannot take this receipt');
    const dueP = toP(inv.dueAmount);
    const amtP = Math.min(a.amount === null ? dueP : toP(a.amount), dueP, leftP);
    if (amtP <= 0) continue;
    await ReceiptAllocation.create({ receiptId: receipt.id, invoiceId: inv.id, amount: fromP(amtP) }, { transaction });
    const recP = toP(inv.receivedAmount) + amtP;
    const newDueP = toP(inv.grandTotal) - recP;
    await inv.update({ receivedAmount: fromP(recP), dueAmount: fromP(newDueP), paymentStatus: newDueP <= 0 ? 'paid' : 'partly_paid' }, { transaction });
    leftP -= amtP;
    allocatedP += amtP;
  }
  await cashService.post({ warehouseId: receipt.warehouseId, cashAccountId: receipt.cashAccountId, direction: 'in', amount: Number(receipt.amount),
    refType: 'receipt', refId: receipt.id, refNo: receipt.docNo, narration: `Receipt ${receipt.method}`, userId }, transaction);
  await ledgerService.post({ partyType: 'customer', partyId: receipt.customerId, warehouseId: receipt.warehouseId, docType: 'receipt',
    docId: receipt.id, docNo: receipt.docNo, credit: Number(receipt.amount), narration: `Received by ${receipt.method}` }, transaction);
  await receipt.update({ status: 'posted', postedBy: userId, postedAt: new Date(), allocatedAmount: fromP(allocatedP), advanceAmount: fromP(toP(receipt.amount) - allocatedP) }, { transaction });
}

async function createReceipt({ warehouseId, customerId, amount, method = 'cash', cashAccountId, chequeNo, chequeDate, reference, notes, source = 'manual', userId }, transaction) {
  const account = cashAccountId ? await cashService.resolveAccount(warehouseId, cashAccountId, transaction) : await cashService.accountFor(warehouseId, method, transaction);
  const docNo = await sequenceService.next(warehouseId, 'RCV', transaction);
  return CustomerReceipt.create({ docNo, warehouseId, customerId, receivedAt: new Date(), cashAccountId: account.id, method, chequeNo, chequeDate,
    reference, notes, amount: Number(amount), source, status: 'draft', createdBy: userId }, { transaction });
}

async function reverseReceipt(receipt, reason, userId, transaction) {
  if (receipt.status !== 'posted') throw fail('Only a posted receipt can be reversed');
  const allocs = await ReceiptAllocation.findAll({ where: { receiptId: receipt.id }, transaction });
  for (const a of allocs) {
    const inv = await Invoice.findByPk(a.invoiceId, { transaction, lock: transaction.LOCK.UPDATE });
    const recP = toP(inv.receivedAmount) - toP(a.amount);
    const dueP = toP(inv.grandTotal) - recP;
    await inv.update({ receivedAmount: fromP(recP), dueAmount: fromP(dueP), paymentStatus: recP <= 0 ? 'credit' : 'partly_paid' }, { transaction });
    await a.destroy({ transaction });
  }
  await cashService.post({ warehouseId: receipt.warehouseId, cashAccountId: receipt.cashAccountId, direction: 'out', amount: Number(receipt.amount),
    refType: 'receipt_reverse', refId: receipt.id, refNo: receipt.docNo, narration: `Reversed: ${reason || ''}`, userId }, transaction);
  await ledgerService.post({ partyType: 'customer', partyId: receipt.customerId, warehouseId: receipt.warehouseId, docType: 'receipt_reverse',
    docId: receipt.id, docNo: receipt.docNo, debit: Number(receipt.amount), narration: `Receipt reversed: ${reason || ''}` }, transaction);
  await receipt.update({ status: 'reversed', reverseReason: reason || null }, { transaction });
}

// Creates and posts an invoice. Returns the invoice.
// opts.passes (server only): billing delivery passes, whose stock left when each pass was issued.
async function createInvoice(req, body, transaction, opts = {}) {
  const { user } = req;
  const warehouseId = req.scope.warehouseId;
  const saleType = body.saleType === 'wholesale' ? 'wholesale' : 'retail';
  const warehouse = await Warehouse.findByPk(warehouseId, { transaction });
  if (!warehouse.canSell || (saleType === 'retail' && !warehouse.saleRetail) || (saleType === 'wholesale' && !warehouse.saleWholesale)) {
    throw fail(`${saleType} sale is not enabled in this warehouse`);
  }
  const eff = await permissionService.getEffective(user, warehouseId);
  const fromPasses = opts.passes || null;
  if (!fromPasses && !eff.permissions.has(`sale.${saleType}.create`)) throw fail(`You cannot make ${saleType} sales here`, 403);

  let customer = body.customerId ? await Customer.findByPk(body.customerId, { transaction }) : await walkIn(transaction);
  if (!customer) throw fail('Customer not found');
  if (saleType === 'wholesale' && customer.isWalkIn) throw fail('Wholesale sale needs a registered customer');

  const items = (body.items || []).filter(i => Number(i.qty) > 0);
  if (!items.length) throw fail('Add at least one item');
  const approvals = body.approvals || {};
  // A held bill does not use up the quotation; only a posted invoice does.
  const fromQuote = body.quotationId && !body.hold ? await openQuotation(body.quotationId, warehouseId, saleType, transaction, true) : null;
  const priced = await priceLines({ user, warehouseId, saleType, items, approvals, quoted: fromQuote?.quoted, passLines: fromPasses?.lines }, transaction);
  if (!body.hold && priced.blocks.length) throw fail(priced.blocks.join('; '));
  const extraChargesP = toP(body.extraCharges);
  const tot = docMath.totals(priced.lines.map(l => l.m), { extraChargesP });

  const payments = (body.payments || []).filter(p => Number(p.amount) > 0);
  const paidP = Math.min(payments.reduce((s, p) => s + toP(p.amount), 0), tot.grandP);
  const creditP = tot.grandP - paidP;
  // The limit was checked on each pass; billing checks only what the bill adds on top of them.
  const newCreditP = fromPasses ? Math.max(0, creditP - fromPasses.totalP) : creditP;
  const credit = body.hold ? { needs: [], warnings: [] } : await creditCheck({ user, warehouseId, customer, creditP: newCreditP, approvals }, transaction);

  if (!body.hold) {
    await resolveNeeds({ needs: [...priced.needs, ...credit.needs], approvals, user, warehouseId, refType: 'invoice',
      details: { customer: customer.name, total: tot.grandTotal } }, transaction);
  }

  const status = body.hold ? 'held' : 'posted';
  const docNo = body.hold ? `HOLD-${Date.now().toString(36).toUpperCase()}` : await sequenceService.next(warehouseId, saleType === 'retail' ? 'RS' : 'WS', transaction);
  const dueDate = creditP > 0 && customer.creditDays ? new Date(Date.now() + customer.creditDays * 86400000) : (body.dueDate || null);
  const inv = await Invoice.create({
    docNo, warehouseId, saleType, customerId: customer.id, saleOrderId: body.saleOrderId || null, quotationId: fromQuote?.quote.id || null, sessionId: body.sessionId || null,
    invoiceDate: new Date(), dueDate, subTotal: tot.subTotal, discountTotal: tot.discountTotal, taxTotal: tot.taxTotal,
    extraCharges: fromP(extraChargesP), extraChargeReason: body.extraChargeReason, roundOff: tot.roundOff, grandTotal: tot.grandTotal,
    receivedAmount: 0, dueAmount: tot.grandTotal, paymentStatus: 'credit', deliveryStatus: fromPasses ? 'delivered' : 'pending', status,
    salesmanUserId: body.salesmanUserId || user.id, customerName: body.customerName || (customer.isWalkIn ? null : customer.name),
    customerPhone: body.customerPhone || customer.phone, notes: body.notes, createdBy: user.id,
  }, { transaction });

  let costP = 0;
  for (const l of priced.lines) {
    let unitCost = l.avgCost;
    if (status === 'posted' && !fromPasses) {
      const out = await stockService.moveOut({ warehouseId, variantId: l.raw.variantId, qty: l.qtyPcs, refType: 'sale', refId: inv.id, refNo: docNo, userId: user.id }, transaction);
      unitCost = out.unitCost;
    }
    costP += Math.round(l.qtyPcs * toP(unitCost));
    await InvoiceItem.create({
      invoiceId: inv.id, lineNo: priced.lines.indexOf(l) + 1, saleOrderItemId: l.raw.saleOrderItemId || null, variantId: l.raw.variantId, unitId: l.raw.unitId, factor: l.factor,
      qty: l.qty, qtyPcs: l.qtyPcs, priceType: saleType, listRate: l.listRate, rate: l.rate, priceSource: l.priceSource,
      discountPercent: l.discountPercent, discountAmount: fromP(l.m.discP), taxPercent: l.taxPercent, taxAmount: fromP(l.m.taxP),
      lineTotal: fromP(l.m.totalP), unitCost, deliveredQtyPcs: fromPasses ? l.qtyPcs : 0,
    }, { transaction });
    if (status === 'posted' && l.raw.saleOrderItemId) {
      const soi = await SaleOrderItem.findByPk(l.raw.saleOrderItemId, { transaction, lock: transaction.LOCK.UPDATE });
      const left = Number(soi.qtyPcs) - Number(soi.invoicedQtyPcs);
      if (l.qtyPcs > left + 0.0005) throw fail('Invoicing more than ordered');
      await soi.update({ invoicedQtyPcs: round3(Number(soi.invoicedQtyPcs) + l.qtyPcs) }, { transaction });
      await stockService.reserve(warehouseId, l.raw.variantId, -l.qtyPcs, transaction);
    }
  }
  await inv.update({ costTotal: fromP(costP) }, { transaction });
  if (status === 'held') return inv;
  if (fromQuote) await fromQuote.quote.update({ status: 'accepted' }, { transaction });

  if (body.saleOrderId) {
    const soItems = await SaleOrderItem.findAll({ where: { saleOrderId: body.saleOrderId }, transaction });
    const done = soItems.every(i => Number(i.invoicedQtyPcs) >= Number(i.qtyPcs));
    await SaleOrder.update({ status: done ? 'invoiced' : 'partially_invoiced' }, { where: { id: body.saleOrderId }, transaction });
  }

  await ledgerService.post({ partyType: 'customer', partyId: customer.id, warehouseId, docType: 'sale', docId: inv.id, docNo,
    debit: tot.grandTotal, narration: `${saleType} invoice` }, transaction);

  // Money taken at the counter: one posted receipt per method (counts as revenue now).
  let leftP = paidP;
  for (const p of payments) {
    const amtP = Math.min(toP(p.amount), leftP);
    if (amtP <= 0) break;
    const r = await createReceipt({ warehouseId, customerId: customer.id, amount: fromP(amtP), method: p.method || 'cash', cashAccountId: p.cashAccountId,
      reference: p.reference, source: 'counter', userId: user.id }, transaction);
    await allocateAndPost(r, [{ invoiceId: inv.id, amount: fromP(amtP) }], user.id, transaction);
    leftP -= amtP;
  }
  inv._warnings = [...priced.warnings, ...credit.warnings];
  return inv;
}

module.exports = { priceLines, openQuotation, creditCheck, resolveNeeds, createInvoice, createReceipt, allocateAndPost, reverseReceipt, walkIn };
