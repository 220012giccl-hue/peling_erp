// Creates/updates items with their sizes (variants), units (pcs/box) and prices.
const { Op } = require('sequelize');
const {
  Product, ProductVariant, VariantUnit, VariantPrice, Unit, Category, Brand, TaxRate, StockAdjustment, StockAdjustmentItem,
} = require('../models');
const stockService = require('./stockService');
const sequenceService = require('./sequenceService');
const { round3, fromP, toP } = require('../utils/money');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const TO_FT = { mm: 1 / 304.8, cm: 1 / 30.48, in: 1 / 12, ft: 1, m: 3.28084 };

function sizeLabel(v) {
  if (v.sizeLabel) return v.sizeLabel;
  if (v.lengthValue && v.widthValue) return `${Number(v.lengthValue)} ${v.lengthUnit || 'ft'} × ${Number(v.widthValue)} ${v.widthUnit || 'in'}`;
  if (v.lengthValue) return `${Number(v.lengthValue)} ${v.lengthUnit || 'ft'}`;
  return 'Standard';
}

function area(v) {
  if (!v.lengthValue || !v.widthValue) return null;
  return Math.round(Number(v.lengthValue) * TO_FT[v.lengthUnit || 'ft'] * Number(v.widthValue) * TO_FT[v.widthUnit || 'in'] * 1000) / 1000;
}

async function unitByCode(code, transaction) {
  const u = await Unit.findOne({ where: { code }, transaction });
  if (!u) throw fail(`Unknown unit "${code}"`);
  return u;
}

// units: [{ unitCode, factor, barcode, isPurchaseDefault, isRetailDefault, isWholesaleDefault }]
async function setUnits(variant, baseUnit, units, transaction) {
  const list = [{ unitCode: baseUnit.code, factor: 1, isBase: true }, ...units.filter(u => u.unitCode !== baseUnit.code)];
  for (const u of list) {
    const unit = await unitByCode(u.unitCode, transaction);
    if (!(Number(u.factor) > 0)) throw fail(`Pieces per ${u.unitCode} must be more than zero`);
    const values = {
      factor: Number(u.factor), barcode: u.barcode || null, isBase: !!u.isBase,
      isPurchaseDefault: !!u.isPurchaseDefault, isRetailDefault: !!u.isRetailDefault, isWholesaleDefault: !!u.isWholesaleDefault,
    };
    const existing = await VariantUnit.findOne({ where: { variantId: variant.id, unitId: unit.id }, transaction });
    if (existing) await existing.update(values, { transaction });
    else await VariantUnit.create({ variantId: variant.id, unitId: unit.id, ...values }, { transaction });
  }
  // Sensible defaults: biggest unit for purchase/wholesale, base unit for retail.
  const all = await VariantUnit.findAll({ where: { variantId: variant.id }, transaction });
  const biggest = all.reduce((a, b) => (Number(b.factor) > Number(a.factor) ? b : a), all[0]);
  if (!all.some(u => u.isPurchaseDefault)) await biggest.update({ isPurchaseDefault: true }, { transaction });
  if (!all.some(u => u.isWholesaleDefault)) await biggest.update({ isWholesaleDefault: true }, { transaction });
  if (!all.some(u => u.isRetailDefault)) await all.find(u => u.isBase).update({ isRetailDefault: true }, { transaction });
}

// Sets a price from now on: closes the current row and adds a new one (history kept).
async function setPrice({ variantId, unitId, priceType, warehouseId = null, price, userId }, transaction) {
  // Whole seconds: the DATETIME column rounds .5 s up, which would put the new price in the future
  // and leave no current price for up to a second after a change.
  const now = new Date(Math.floor(Date.now() / 1000) * 1000);
  const current = await VariantPrice.findOne({ where: { variantId, unitId, priceType, warehouseId, effectiveTo: null }, transaction });
  if (current && toP(current.price) === toP(price)) return current;
  if (current) await current.update({ effectiveTo: now }, { transaction });
  if (price === null || price === '' || price === undefined) return null; // removing a branch price
  if (Number(price) < 0) throw fail('Price cannot be negative');
  return VariantPrice.create({ variantId, unitId, priceType, warehouseId, price: fromP(toP(price)), effectiveFrom: now, setBy: userId }, { transaction });
}

// prices: [{ unitCode, priceType, price, warehouseId? }]
async function setPrices(variant, prices, userId, transaction) {
  for (const p of prices) {
    if (p.price === undefined) continue;
    const unit = await unitByCode(p.unitCode, transaction);
    const vu = await VariantUnit.findOne({ where: { variantId: variant.id, unitId: unit.id }, transaction });
    if (!vu) throw fail(`Add the unit "${p.unitCode}" to ${variant.sku} before pricing it`);
    await setPrice({ variantId: variant.id, unitId: unit.id, priceType: p.priceType, warehouseId: p.warehouseId || null, price: p.price, userId }, transaction);
  }
}

// A code or barcode may belong to one size only: say which item already has it.
async function assertFree(field, value, ownId, label, hint, transaction) {
  const other = await ProductVariant.findOne({ where: { [field]: value, ...(ownId ? { id: { [Op.ne]: ownId } } : {}) }, include: [{ model: Product, attributes: ['name'] }], transaction });
  if (other) {
    const who = `${other.Product?.name || 'another item'}${other.sizeLabel ? ` (${other.sizeLabel})` : ''}`;
    throw fail(`${label} "${value}" is already used by ${who}. ${hint}.`);
  }
}

// A sale price typed on the item must be above its purchase price (same unit), or it could never be sold.
async function checkAbovePurchase(product, variant, prices, transaction) {
  const cost = Number(variant.purchasePrice || 0);
  if (!(cost > 0)) return;
  for (const p of prices) {
    if (p.price === undefined || p.price === null || p.price === '') continue;
    const unit = await unitByCode(p.unitCode, transaction);
    const vu = await VariantUnit.findOne({ where: { variantId: variant.id, unitId: unit.id }, transaction });
    const factor = Number(vu?.factor || 1);
    const floor = Math.round(cost * factor * 100) / 100;
    if (Number(p.price) <= floor) {
      throw fail(`${product.name} (${variant.sizeLabel}): ${p.priceType === 'wholesale' ? 'Wholesale' : 'Retail'} price per ${p.unitCode} Rs ${Number(p.price)} must be above the purchase price of Rs ${floor} per ${p.unitCode}.`);
    }
  }
}

async function upsertVariant(product, baseUnit, v, userId, transaction) {
  const values = {
    sizeLabel: sizeLabel(v), lengthValue: v.lengthValue || null, lengthUnit: v.lengthValue ? (v.lengthUnit || 'ft') : null,
    widthValue: v.widthValue || null, widthUnit: v.widthValue ? (v.widthUnit || 'in') : null,
    thicknessMm: v.thicknessMm || null, areaSqftPerPc: area(v), barcode: v.barcode || null,
    minStock: v.minStock || 0, reorderQty: v.reorderQty || 0, isActive: v.isActive !== false,
  };
  if (v.purchasePrice !== undefined) values.purchasePrice = v.purchasePrice === '' || v.purchasePrice === null ? null : Number(v.purchasePrice);
  let variant = v.id ? await ProductVariant.findOne({ where: { id: v.id, productId: product.id }, transaction }) : null;
  // One item cannot have the same size twice (same length × width and thickness): that would be two stock rows for one thing.
  const twin = await ProductVariant.findOne({
    where: { productId: product.id, sizeLabel: values.sizeLabel, thicknessMm: values.thicknessMm, ...(variant ? { id: { [Op.ne]: variant.id } } : {}) }, transaction,
  });
  if (twin) {
    throw fail(`${product.name} already has the size ${values.sizeLabel}${values.thicknessMm ? ` (${Number(values.thicknessMm)} mm)` : ''}. Each size can be added only once; change the packing or prices on that row instead.`);
  }
  const newSku = v.sku || (variant ? variant.sku : `${product.code}-${values.sizeLabel.replace(/[^A-Za-z0-9.]+/g, '').slice(0, 16) || 'STD'}${values.thicknessMm ? `-${Number(values.thicknessMm)}mm` : ''}`);
  await assertFree('sku', newSku, variant?.id, 'Item code (SKU)', 'Type a different code in the "SKU" column', transaction);
  if (values.barcode) await assertFree('barcode', values.barcode, variant?.id, 'Barcode', 'Enter a different barcode', transaction);
  if (variant) {
    await variant.update({ ...values, sku: v.sku || variant.sku }, { transaction });
  } else {
    variant = await ProductVariant.create({ ...values, productId: product.id, sku: newSku }, { transaction });
  }
  await setUnits(variant, baseUnit, v.units || [], transaction);
  await checkAbovePurchase(product, variant, v.prices || [], transaction);
  await setPrices(variant, v.prices || [], userId, transaction);
  return variant;
}

async function resolveRefs(data, transaction) {
  const baseUnit = await unitByCode(data.baseUnitCode || 'pcs', transaction);
  if (data.categoryId && !(await Category.findByPk(data.categoryId, { transaction }))) throw fail('Category not found');
  if (data.brandId && !(await Brand.findByPk(data.brandId, { transaction }))) throw fail('Brand not found');
  if (data.taxRateId && !(await TaxRate.findByPk(data.taxRateId, { transaction }))) throw fail('Tax rate not found');
  return baseUnit;
}

const PRODUCT_FIELDS = ['name', 'itemType', 'categoryId', 'brandId', 'material', 'designName', 'colour', 'finish', 'taxRateId', 'description', 'imageUrl', 'isActive'];

const productCode = (nameOrCode) => String(nameOrCode).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);

// Next item code in the series ITM-00001, ITM-00002 ... (after the highest one used).
async function nextItemCode(transaction) {
  const rows = await Product.findAll({ attributes: ['code'], where: { code: { [Op.like]: 'ITM-%' } }, transaction, raw: true });
  const max = rows.reduce((m, r) => { const n = /^ITM-(\d+)$/.exec(r.code || ''); return n ? Math.max(m, Number(n[1])) : m; }, 0);
  return `ITM-${String(max + 1).padStart(5, '0')}`;
}

async function assertItemCodeFree(code, ownId, transaction) {
  const other = await Product.findOne({ where: { [Op.or]: [{ code }, { sku: code }], ...(ownId ? { id: { [Op.ne]: ownId } } : {}) }, transaction });
  if (other) throw fail(`Item code "${code}" is already used by ${other.name}. Type a different code, or leave it empty for the next number in the series.`);
}

const cleanType = (t) => (t === undefined ? undefined : (String(t || '').trim().toLowerCase().slice(0, 40) || null));

async function createProduct(data, userId, transaction) {
  if (!data.name) throw fail('Item name is required');
  if (!Array.isArray(data.variants) || !data.variants.length) throw fail('Add at least one size');
  const baseUnit = await resolveRefs(data, transaction);
  // Typed code (must be unique) or the next one in the series.
  const code = data.code && String(data.code).trim() ? productCode(data.code) : await nextItemCode(transaction);
  if (!code) throw fail('Item code may use letters, numbers and dashes only');
  await assertItemCodeFree(code, null, transaction);
  const fields = Object.fromEntries(PRODUCT_FIELDS.filter(f => data[f] !== undefined).map(f => [f, data[f] === '' ? null : data[f]]));
  if (fields.itemType !== undefined) fields.itemType = cleanType(fields.itemType);
  const product = await Product.create({ ...fields, code, sku: code, baseUnitId: baseUnit.id, isSample: !!data.isSample, price: 0 }, { transaction });
  for (const v of data.variants) await upsertVariant(product, baseUnit, v, userId, transaction);
  return product;
}

async function updateProduct(id, data, userId, transaction) {
  const product = await Product.findByPk(id, { transaction });
  if (!product) throw fail('Item not found', 404);
  const baseUnit = product.baseUnitId ? await Unit.findByPk(product.baseUnitId, { transaction }) : await resolveRefs(data, transaction);
  const fields = Object.fromEntries(PRODUCT_FIELDS.filter(f => data[f] !== undefined).map(f => [f, data[f] === '' ? null : data[f]]));
  if (fields.itemType !== undefined) fields.itemType = cleanType(fields.itemType);
  // The item code can be changed to another free code (sizes keep their own codes).
  if (data.code !== undefined && String(data.code).trim()) {
    const code = productCode(data.code);
    if (!code) throw fail('Item code may use letters, numbers and dashes only');
    if (code !== product.code) { await assertItemCodeFree(code, product.id, transaction); fields.code = code; fields.sku = code; }
  }
  await product.update(fields, { transaction });
  for (const v of data.variants || []) await upsertVariant(product, baseUnit, v, userId, transaction);
  return product;
}

// Opening stock as an approved adjustment (reason "opening") so it shows in history.
// lines: [{ variantId, qtyPcs, unitCost }]
async function postOpeningStock(warehouseId, lines, userId, transaction) {
  lines = lines.filter(l => Number(l.qtyPcs) > 0);
  if (!lines.length) return null;
  const docNo = await sequenceService.next(warehouseId, 'ADJ', transaction);
  const base = await Unit.findOne({ where: { code: 'pcs' }, transaction });
  let totalP = 0;
  const adj = await StockAdjustment.create({ docNo, warehouseId, createdBy: userId, date: new Date(), reason: 'opening',
    status: 'approved', approvedBy: userId, approvedAt: new Date() }, { transaction });
  for (const l of lines) {
    const qty = round3(l.qtyPcs);
    await stockService.moveIn({ warehouseId, variantId: l.variantId, qty, unitCost: Number(l.unitCost || 0), refType: 'opening', refId: adj.id, refNo: docNo, userId }, transaction);
    const valueP = Math.round(qty * toP(l.unitCost || 0));
    totalP += valueP;
    await StockAdjustmentItem.create({ adjustmentId: adj.id, variantId: l.variantId, unitId: base.id, factor: 1, qty, qtyPcs: qty,
      unitCost: Number(l.unitCost || 0), lineValue: fromP(valueP) }, { transaction });
  }
  await adj.update({ totalValue: fromP(totalP) }, { transaction });
  return adj;
}

module.exports = { createProduct, updateProduct, setPrice, setPrices, postOpeningStock, unitByCode, sizeLabel, productCode, nextItemCode };
