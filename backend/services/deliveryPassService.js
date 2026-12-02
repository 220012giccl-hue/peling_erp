// Shopkeeper delivery passes: goods leave on a priced gate pass (stock goes down at once, nothing
// on the ledger), the quantity can be corrected until billed, and selected passes become one invoice.
// A pass is never a financial document: only the invoice counts as sale or credit.
const { Op } = require('sequelize');
const { GatePass, GatePassItem, GatePassEdit, Customer, Warehouse, ProductVariant, Product, Unit, Setting } = require('../models');
const salesService = require('./salesService');
const stockService = require('./stockService');
const gatePassService = require('./gatePassService');
const docMath = require('../utils/docMath');
const { round3, round4, toP, fromP } = require('../utils/money');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const TYPE = 'shop_delivery';
const ACTIVE = ['issued', 'verified', 'rejected']; // goods are out of stock and no invoice exists yet
const itemInclude = { model: GatePassItem, as: 'Items', include: [{ model: ProductVariant, include: [{ model: Product, attributes: ['name'] }] }, { model: Unit, attributes: ['code'] }] };
const label = (i) => `${i.ProductVariant?.Product?.name || ''} ${i.ProductVariant?.sizeLabel || ''}`.trim();

const log = async (gp, action, userId, { reason, changes, totalBefore, totalAfter }, transaction) => GatePassEdit.create({
  seq: (await GatePassEdit.count({ where: { gatePassId: gp.id }, transaction })) + 1, gatePassId: gp.id, warehouseId: gp.warehouseId, docNo: gp.docNo, partyName: gp.partyName, action, userId, reason: reason || null,
  changes: changes || null, totalBefore: totalBefore ?? gp.totalAmount, totalAfter: totalAfter ?? gp.totalAmount,
}, { transaction });

// Value of passes not yet billed, across branches, the same way the credit limit counts the balance.
async function unbilledP(customerId, transaction, exceptId) {
  const sum = await GatePass.sum('totalAmount', { where: { type: TYPE, partyId: customerId, billedInvoiceId: null, status: ACTIVE, ...(exceptId ? { id: { [Op.ne]: exceptId } } : {}) }, transaction });
  return toP(sum || 0);
}

// The credit limit check is the only place a pass value is looked at; it adds to no total.
async function checkLimit(req, warehouseId, customer, exposureP, body, transaction) {
  const approvals = body.approvals?.credit ? { credit: body.approvals.credit } : {};
  const credit = await salesService.creditCheck({ user: req.user, warehouseId, customer, creditP: exposureP, approvals }, transaction);
  await salesService.resolveNeeds({ needs: credit.needs, approvals, user: req.user, warehouseId, refType: 'delivery_pass', details: { customer: customer.name, total: fromP(exposureP) } }, transaction);
}

async function shopkeeper(customerId, transaction) {
  const customer = await Customer.findByPk(customerId, { transaction });
  if (!customer || customer.isWalkIn) throw fail('Select a shopkeeper');
  if (!customer.isDailyBilling) throw fail('This customer is not marked as a Daily billing shopkeeper');
  if (!customer.isActive) throw fail('This customer is inactive');
  return customer;
}

async function priceNewLines(req, warehouseId, saleType, rawItems, transaction) {
  const items = (rawItems || []).filter(i => Number(i.qty) > 0).map(i => ({ variantId: i.variantId, unitId: i.unitId, qty: i.qty }));
  if (!items.length) throw fail('Add at least one item');
  const priced = await salesService.priceLines({ user: req.user, warehouseId, saleType, items }, transaction);
  for (const l of priced.lines) if (!(Number(l.rate) > 0)) throw fail(`Set a price for ${l.variant.Product.name} ${l.variant.sizeLabel} first`);
  if (priced.blocks.length) throw fail(priced.blocks.join('; '));
  return priced.lines;
}

// Rates and total of a pass before it is issued (no stock or record is touched).
async function previewNew(req, warehouseId, body, transaction) {
  const customer = await shopkeeper(body.customerId, transaction);
  const lines = await priceNewLines(req, warehouseId, customer.priceType === 'wholesale' ? 'wholesale' : 'retail', body.items, transaction);
  return { lines: lines.map(l => ({ variantId: l.raw.variantId, qty: l.qty, rate: l.rate, taxPercent: l.taxPercent, lineTotal: fromP(l.m.totalP) })), total: fromP(lines.reduce((a, l) => a + l.m.totalP, 0)) };
}

async function issue(req, warehouseId, body, transaction) {
  const customer = await shopkeeper(body.customerId, transaction);
  const warehouse = await Warehouse.findByPk(warehouseId, { transaction });
  if (!warehouse.canSell) throw fail('Sale is not enabled in this warehouse');
  const saleType = customer.priceType === 'wholesale' ? 'wholesale' : 'retail';
  const lines = await priceNewLines(req, warehouseId, saleType, body.items, transaction);
  const totalP = lines.reduce((a, l) => a + l.m.totalP, 0);
  await checkLimit(req, warehouseId, customer, (await unbilledP(customer.id, transaction)) + totalP, body, transaction);

  const gp = await gatePassService.create({
    warehouseId, direction: 'out', type: TYPE, refType: 'delivery_pass', partyType: 'customer', partyId: customer.id, partyName: customer.name,
    vehicle: body, remarks: body.remarks, userId: req.user.id, saleType, totalAmount: fromP(totalP),
    items: lines.map(l => ({ variantId: l.raw.variantId, unitId: l.raw.unitId, factor: l.factor, qty: l.qty, qtyPcs: l.qtyPcs, rate: l.rate, taxPercent: l.taxPercent, lineTotal: fromP(l.m.totalP) })),
  }, transaction);
  const items = await GatePassItem.findAll({ where: { gatePassId: gp.id }, include: itemInclude.include, order: [['lineNo', 'ASC']], transaction });
  for (const it of items) {
    const out = await stockService.moveOut({ warehouseId, variantId: it.variantId, qty: Number(it.qtyPcs), refType: 'shop_delivery', refId: gp.id, refNo: gp.docNo, userId: req.user.id }, transaction);
    await it.update({ unitCost: out.unitCost }, { transaction });
  }
  await log(gp, 'created', req.user.id, { changes: items.map(i => ({ item: label(i), unit: i.Unit?.code, from: 0, to: Number(i.qty) })), totalBefore: 0, totalAfter: fromP(totalP) }, transaction);
  return gp;
}

async function lockedPass(id, warehouseId, transaction) {
  const gp = await GatePass.findByPk(id, { include: [itemInclude], order: [[{ model: GatePassItem, as: 'Items' }, 'lineNo', 'ASC']], transaction, lock: transaction.LOCK.UPDATE });
  if (!gp || gp.type !== TYPE) throw fail('Pass not found', 404);
  if (gp.warehouseId !== warehouseId) throw fail('This pass belongs to another warehouse', 403);
  if (gp.billedInvoiceId) throw fail(`${gp.docNo} is already billed and locked. Use a sale return on the invoice.`);
  if (gp.status === 'cancelled') throw fail(`${gp.docNo} is cancelled`);
  return gp;
}

// body: { items:[{ id, qty }], reason }. Before the gate the quantity can go up or down; after it, only down.
async function edit(req, warehouseId, id, body, transaction) {
  const gp = await lockedPass(id, warehouseId, transaction);
  const reason = String(body.reason || '').trim();
  if (!reason) throw fail('Enter the reason for this change');
  const left = gp.status === 'verified';
  const changes = [];
  let newTotalP = 0;
  let anyUp = false;
  const updates = [];
  for (const it of gp.Items) {
    const given = (body.items || []).find(x => x.id === it.id);
    const oldQty = Number(it.qty);
    const newQty = given ? round3(given.qty) : oldQty;
    if (!(newQty >= 0)) throw fail('Quantity cannot be negative');
    const m = docMath.line({ qty: newQty, rate: it.rate, taxPercent: it.taxPercent });
    newTotalP += m.totalP;
    if (newQty === oldQty) continue;
    if (left && newQty > oldQty) throw fail('These goods have left the gate. Issue a new pass for more quantity.');
    if (newQty > oldQty) anyUp = true;
    updates.push({ it, newQty, m });
    changes.push({ item: label(it), unit: it.Unit?.code, from: oldQty, to: newQty });
  }
  if (!changes.length) throw fail('Nothing was changed');
  if (newTotalP <= 0) throw fail('All quantities are zero. Cancel the pass instead.');
  if (anyUp) {
    const customer = await Customer.findByPk(gp.partyId, { transaction });
    await checkLimit(req, warehouseId, customer, (await unbilledP(gp.partyId, transaction, gp.id)) + newTotalP, body, transaction);
  }

  for (const { it, newQty, m } of updates) {
    const oldPcs = Number(it.qtyPcs);
    const newPcs = round3(newQty * Number(it.factor));
    const diff = round3(newPcs - oldPcs);
    let unitCost = Number(it.unitCost);
    if (diff > 0) {
      const out = await stockService.moveOut({ warehouseId, variantId: it.variantId, qty: diff, refType: 'shop_delivery', refId: gp.id, refNo: gp.docNo, userId: req.user.id }, transaction);
      unitCost = round4((oldPcs * unitCost + diff * Number(out.unitCost)) / newPcs);
    } else if (diff < 0) {
      await stockService.moveIn({ warehouseId, variantId: it.variantId, qty: -diff, unitCost, refType: 'shop_delivery_return', refId: gp.id, refNo: gp.docNo, userId: req.user.id }, transaction);
    }
    await it.update({ qty: newQty, qtyPcs: newPcs, unitCost, lineTotal: fromP(m.totalP), returnedQtyPcs: left ? round3(Number(it.returnedQtyPcs) - diff) : it.returnedQtyPcs }, { transaction });
  }
  const totalBefore = gp.totalAmount;
  const reopened = gp.status === 'rejected'; // a corrected load goes back to the gate
  await gp.update({ totalAmount: fromP(newTotalP), revision: gp.revision + 1, ...(reopened ? { status: 'issued', rejectReason: null, verifiedBy: null, verifiedAt: null } : {}) }, { transaction });
  await log(gp, left ? 'returned' : 'edited', req.user.id, { reason, changes, totalBefore, totalAfter: fromP(newTotalP) }, transaction);
  return gp;
}

// Stays on record as Cancelled with who, when and why; every piece goes back to stock.
async function cancel(req, warehouseId, id, body, transaction) {
  const gp = await lockedPass(id, warehouseId, transaction);
  const reason = String(body.reason || '').trim();
  if (!reason) throw fail('Enter the reason for cancelling');
  for (const it of gp.Items) {
    if (Number(it.qtyPcs) > 0) await stockService.moveIn({ warehouseId, variantId: it.variantId, qty: Number(it.qtyPcs), unitCost: Number(it.unitCost), refType: 'shop_delivery_return', refId: gp.id, refNo: gp.docNo, userId: req.user.id }, transaction);
  }
  await gp.update({ status: 'cancelled', cancelReason: reason, cancelledBy: req.user.id, cancelledAt: new Date() }, { transaction });
  await log(gp, 'cancelled', req.user.id, { reason, totalAfter: 0 }, transaction);
  return gp;
}

// Owner setting: must the gate verify a pass before it is billed? (off by default)
async function verifyAtGate(transaction) {
  const row = await Setting.findOne({ where: { key: 'gatepass.verifyAtGate', warehouseId: null }, transaction });
  return row ? row.value === true : false;
}

// Loads the selected passes and joins same size + unit + rate + tax into one line.
async function prepareBill(warehouseId, body, transaction, lock) {
  const passIds = [...new Set(body.passIds || [])];
  if (!passIds.length) throw fail('Select at least one pass');
  const customer = await shopkeeper(body.customerId, transaction);
  const passes = await GatePass.findAll({ where: { id: passIds }, include: [itemInclude], order: [['issuedAt', 'ASC'], [{ model: GatePassItem, as: 'Items' }, 'lineNo', 'ASC']], transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
  if (passes.length !== passIds.length) throw fail('A selected pass was not found');
  const atGate = await verifyAtGate(transaction);
  for (const p of passes) {
    if (p.type !== TYPE || p.partyId !== customer.id) throw fail(`${p.docNo} is not a pass of this shopkeeper`);
    if (p.warehouseId !== warehouseId) throw fail(`${p.docNo} belongs to another warehouse`, 403);
    if (p.billedInvoiceId) throw fail(`${p.docNo} is already billed`);
    if (p.status !== 'verified' && !(p.status === 'issued' && !atGate)) throw fail(`${p.docNo} is ${p.status === 'issued' ? 'still waiting at the gate' : p.status} and cannot be billed`);
  }
  if (new Set(passes.map(p => p.saleType)).size > 1) throw fail('Selected passes use different price lists. Bill them separately.');
  const groups = new Map();
  for (const p of passes) {
    for (const it of p.Items) {
      if (!(Number(it.qtyPcs) > 0)) continue;
      const key = `${it.variantId}:${it.unitId}:${toP(it.rate)}:${Number(it.taxPercent)}`;
      const g = groups.get(key) || { key, variantId: it.variantId, unitId: it.unitId, factor: Number(it.factor), rate: Number(it.rate), taxPercent: Number(it.taxPercent), qty: 0, qtyPcs: 0, costP4: 0, item: it.ProductVariant?.Product?.name, size: it.ProductVariant?.sizeLabel, unit: it.Unit?.code, docs: new Set() };
      g.qty = round3(g.qty + Number(it.qty));
      g.qtyPcs = round3(g.qtyPcs + Number(it.qtyPcs));
      g.costP4 += Number(it.qtyPcs) * Number(it.unitCost);
      g.docs.add(p.docNo);
      groups.set(key, g);
    }
  }
  const lines = [...groups.values()].map(g => ({ ...g, unitCost: g.qtyPcs ? round4(g.costP4 / g.qtyPcs) : 0, docs: [...g.docs] }));
  if (!lines.length) throw fail('Selected passes have no quantity');
  const edits = Object.fromEntries((body.lines || []).map(l => [l.key, l]));
  const items = lines.map((g) => {
    const e = edits[g.key] || {};
    const has = (v) => v !== undefined && v !== null && v !== '';
    return { variantId: g.variantId, unitId: g.unitId, qty: g.qty, ...(has(e.rate) ? { rate: Number(e.rate) } : {}), ...(has(e.discountPercent) ? { discountPercent: Number(e.discountPercent) } : {}), ...(has(e.discountAmount) ? { discountAmount: Number(e.discountAmount) } : {}) };
  });
  const totalP = passes.reduce((a, p) => a + toP(p.totalAmount), 0);
  return { customer, passes, lines, items, totalP, saleType: passes[0].saleType, passLines: lines.map(g => ({ rate: g.rate, taxPercent: g.taxPercent, unitCost: g.unitCost, qtyPcs: g.qtyPcs, factor: g.factor })) };
}

async function billPreview(req, warehouseId, body, transaction) {
  const b = await prepareBill(warehouseId, body, transaction, false);
  const priced = await salesService.priceLines({ user: req.user, warehouseId, saleType: b.saleType, items: b.items, approvals: body.approvals || {}, passLines: b.passLines }, transaction);
  const tot = docMath.totals(priced.lines.map(l => l.m), { extraChargesP: toP(body.extraCharges) });
  return {
    lines: priced.lines.map((l, i) => ({ key: b.lines[i].key, item: b.lines[i].item, size: b.lines[i].size, unit: b.lines[i].unit, docs: b.lines[i].docs, qty: l.qty, qtyPcs: l.qtyPcs, passRate: b.lines[i].rate, rate: l.rate, discountAmount: fromP(l.m.discP), taxPercent: l.taxPercent, lineTotal: fromP(l.m.totalP) })),
    subTotal: tot.subTotal, discountTotal: tot.discountTotal, taxTotal: tot.taxTotal, grandTotal: tot.grandTotal, passesTotal: fromP(b.totalP), needs: priced.needs, blocks: priced.blocks,
  };
}

// One invoice for the selected passes. The server builds the lines; the stock left when each pass was issued.
async function bill(req, warehouseId, body, transaction) {
  const b = await prepareBill(warehouseId, body, transaction, true);
  const docs = b.passes.map(p => p.docNo);
  const inv = await salesService.createInvoice(req, {
    saleType: b.saleType, customerId: b.customer.id, items: b.items, payments: body.payments, extraCharges: body.extraCharges, extraChargeReason: body.extraChargeReason,
    notes: body.notes || `Gate passes: ${docs.join(', ')}`, approvals: body.approvals,
  }, transaction, { passes: { lines: b.passLines, totalP: b.totalP } });
  for (const p of b.passes) {
    await p.update({ billedInvoiceId: inv.id, billedAt: new Date(), refNo: inv.docNo }, { transaction });
    await log(p, 'billed', req.user.id, { reason: `Invoice ${inv.docNo}` }, transaction);
  }
  return inv;
}

// An invoice made from passes was cancelled: the goods are still out, so the passes can be billed again.
async function releaseFromInvoice(inv, userId, reason, transaction) {
  const passes = await GatePass.findAll({ where: { billedInvoiceId: inv.id }, transaction, lock: transaction.LOCK.UPDATE });
  for (const p of passes) {
    await p.update({ billedInvoiceId: null, billedAt: null, refNo: null }, { transaction });
    await log(p, 'bill_cancelled', userId, { reason: `Invoice ${inv.docNo} cancelled: ${reason}` }, transaction);
  }
  return passes.length;
}

module.exports = { TYPE, ACTIVE, itemInclude, previewNew, issue, edit, cancel, billPreview, bill, releaseFromInvoice, verifyAtGate };
