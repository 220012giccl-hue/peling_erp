// Items (PVC paneling + hardware), sizes, box/piece units, prices, categories, brands,
// units and tax rates. Multi-Warehouse-Plan §3.
const express = require('express');
const { Op } = require('sequelize');
const {
  Product, ProductVariant, VariantUnit, VariantPrice, Unit, Category, Brand, TaxRate, WarehouseStock, Warehouse, Setting,
} = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const catalogService = require('../services/catalogService');
const pricingService = require('../services/pricingService');
const auditService = require('../services/auditService');
const { handle, tx, fail, protect, writeWarehouse } = require('../utils/http');
const { isDryRun, runUnit, importRows, text, num } = require('../utils/importRun');
const router = express.Router();

router.use(auth, warehouseScope);

const canSetCommonPrice = (req) => req.user.isOwner || req.rights.permissions.has('price.manage');
// Purchase price on the item form is a cost: only users who may see costs set it.
const canCost = (req) => req.user.isOwner || req.rights.permissions.has('cost.view');
const keepCost = (req) => { if (!canCost(req)) (req.body.variants || []).forEach(v => { delete v.purchasePrice; }); };
const mayUseWarehouse = (req, id) => req.scope.warehouseIds === null || req.scope.warehouseIds.includes(id);

// Item forms: branch prices only for the user's own warehouses. Common prices of an existing size need
// price.manage; a new size may be priced by whoever may add it, otherwise it could not be sold.
const allowedPrices = (req, v) => (v.prices || []).filter(p => (p.warehouseId ? mayUseWarehouse(req, p.warehouseId) : !v.id || canSetCommonPrice(req)));

// ---------------- masters ----------------
router.get('/units', permit('product.view'), handle(() => Unit.findAll({ order: [['code', 'ASC']] })));
router.post('/units', permit('product.create'), handle(async (req) => {
  const { code, name, allowsDecimal } = req.body;
  if (!code || !name) throw fail('Code and name are required');
  return Unit.create({ code: String(code).toLowerCase().slice(0, 10), name, allowsDecimal: !!allowsDecimal });
}));

router.get('/tax-rates', permit('product.view'), handle(() => TaxRate.findAll({ order: [['percent', 'ASC']] })));
// Name required and unique, percent 0–100.
const checkTax = async (body, id) => {
  const name = body.name !== undefined ? String(body.name || '').trim() : undefined;
  if (name !== undefined) {
    if (!name) throw fail('Tax rate name is required');
    const same = await TaxRate.findOne({ where: { name, ...(id ? { id: { [Op.ne]: id } } : {}) } });
    if (same) throw fail(`A tax rate named "${name}" already exists`);
  }
  let percent;
  if (body.percent !== undefined) {
    percent = Number(body.percent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw fail('Tax % must be between 0 and 100');
  }
  return { name, percent };
};
router.post('/tax-rates', permit('settings.manage'), handle(async (req) => {
  const { isDefault } = req.body;
  const { name, percent } = await checkTax({ name: req.body.name ?? '', percent: req.body.percent ?? 0 });
  return tx(async (t) => {
    if (isDefault) await TaxRate.update({ isDefault: false }, { where: {}, transaction: t });
    return TaxRate.create({ name, percent, isDefault: !!isDefault }, { transaction: t });
  });
}));
router.put('/tax-rates/:id', permit('settings.manage'), handle(async (req) => {
  const r = await TaxRate.findByPk(req.params.id);
  if (!r) throw fail('Tax rate not found', 404);
  const checked = await checkTax(req.body, r.id);
  return tx(async (t) => {
    if (req.body.isDefault) await TaxRate.update({ isDefault: false }, { where: {}, transaction: t });
    const changes = {};
    for (const f of ['isDefault', 'isActive']) if (req.body[f] !== undefined) changes[f] = !!req.body[f];
    if (checked.name !== undefined) changes.name = checked.name;
    if (checked.percent !== undefined) changes.percent = checked.percent;
    return r.update(changes, { transaction: t });
  });
}));
// Remove: only a rate no item uses (old invoices keep their own tax amounts).
router.delete('/tax-rates/:id', permit('settings.manage'), handle(async (req) => {
  const r = await TaxRate.findByPk(req.params.id);
  if (!r) throw fail('Tax rate not found', 404);
  const used = await Product.count({ where: { taxRateId: r.id } });
  if (used) throw fail(`"${r.name}" is used by ${used} item${used === 1 ? '' : 's'}. Change those items first, then remove it.`);
  await r.destroy();
  return { ok: true };
}));

router.get('/brands', permit('product.view'), handle(() => Brand.findAll({ order: [['name', 'ASC']] })));
router.post('/brands', permit('product.create'), handle((req) => Brand.create({ name: req.body.name })));

router.get('/categories', permit('product.view'), handle(() => Category.findAll({ order: [['itemType', 'ASC'], ['sortOrder', 'ASC'], ['name', 'ASC']] })));
router.post('/categories', permit('product.create'), handle(async (req) => {
  const { name, parentId, itemType, description } = req.body;
  if (!name) throw fail('Name is required');
  return Category.create({ name, parentId: parentId || null, itemType: itemType || null, description, storeType: 'department' });
}));
router.put('/categories/:id', permit('product.edit'), handle(async (req) => {
  const c = await Category.findByPk(req.params.id);
  if (!c) throw fail('Category not found', 404);
  const changes = {};
  for (const f of ['name', 'parentId', 'itemType', 'description', 'sortOrder', 'isActive']) if (req.body[f] !== undefined) changes[f] = req.body[f];
  return c.update(changes);
}));

// ---------------- items ----------------
const variantInclude = (warehouseId) => ({
  model: ProductVariant, as: 'Variants',
  include: [
    { model: VariantUnit, as: 'Units', include: [Unit] },
    { model: VariantPrice, as: 'Prices', where: { effectiveTo: null }, required: false, include: [{ model: Unit, attributes: ['code'] }] },
    { model: WarehouseStock, as: 'Stocks', required: false, ...(warehouseId ? { where: { warehouseId } } : {}) },
  ],
});

router.get('/products', permit('product.view'), handle(async (req) => {
  const where = { code: { [Op.ne]: null } }; // only new-catalog items
  if (req.query.itemType) where.itemType = req.query.itemType;
  if (req.query.categoryId) where.categoryId = req.query.categoryId;
  if (req.query.active !== 'all') where.isActive = true;
  if (req.query.search) {
    const s = `%${req.query.search}%`;
    where[Op.or] = [{ name: { [Op.like]: s } }, { code: { [Op.like]: s } }, { designName: { [Op.like]: s } }];
  }
  const rows = await Product.findAll({
    where, include: [Category, Brand, TaxRate, variantInclude(req.scope.warehouseId)], order: [['name', 'ASC']],
  });
  return protect(req, rows);
}));

router.get('/products/:id', permit('product.view'), handle(async (req) => {
  const p = await Product.findByPk(req.params.id, { include: [Category, Brand, TaxRate, variantInclude(null)] });
  if (!p) throw fail('Item not found', 404);
  return protect(req, p);
}));

// Item types in use (paneling, hardware and any the owner typed), for the item form.
// Types added from the item form are kept in setting 'catalog.itemTypes', so they stay in the list even before an item uses them.
const ITEM_TYPES_KEY = 'catalog.itemTypes';
const savedItemTypes = async () => {
  const row = await Setting.findOne({ where: { warehouseId: null, key: ITEM_TYPES_KEY } });
  let v = row ? row.value : [];
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = []; } }
  return Array.isArray(v) ? v : [];
};
const normType = (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
router.get('/item-types', permit('product.view'), handle(async () => {
  const rows = await Product.findAll({ attributes: ['itemType'], where: { itemType: { [Op.ne]: null } }, group: ['itemType'], raw: true });
  return [...new Set(['paneling', 'hardware', ...(await savedItemTypes()), ...rows.map(r => normType(r.itemType)).filter(Boolean)])];
}));
router.post('/item-types', permit('product.create'), handle(async (req) => {
  const name = normType(req.body.name);
  if (!name) throw fail('Type name is required');
  if (name.length > 40) throw fail('Type name is too long (40 letters at most)');
  const list = await savedItemTypes();
  if (!list.includes(name)) {
    const next = [...list, name];
    const row = await Setting.findOne({ where: { warehouseId: null, key: ITEM_TYPES_KEY } });
    if (row) await row.update({ value: next }); else await Setting.create({ warehouseId: null, key: ITEM_TYPES_KEY, value: next });
  }
  return { name };
}));

// The code a new item will get if none is typed.
router.get('/next-code', permit('product.create'), handle(async () => ({ code: await catalogService.nextItemCode() })));

router.post('/products', permit('product.create'), handle(async (req) => {
  keepCost(req);
  (req.body.variants || []).forEach(v => { v.prices = allowedPrices(req, { prices: v.prices }); });
  const product = await tx(async (t) => {
    const p = await catalogService.createProduct(req.body, req.user.id, t);
    await auditService.log(req, { module: 'catalog', action: 'CREATE', recordType: 'product', recordId: p.id, newValue: req.body }, t);
    return p;
  });
  return Product.findByPk(product.id, { include: [variantInclude(null)] });
}));

router.put('/products/:id', permit('product.edit'), handle(async (req) => {
  keepCost(req);
  (req.body.variants || []).forEach(v => { v.prices = allowedPrices(req, v); });
  await tx(async (t) => {
    await catalogService.updateProduct(req.params.id, req.body, req.user.id, t);
    await auditService.log(req, { module: 'catalog', action: 'UPDATE', recordType: 'product', recordId: req.params.id, newValue: req.body }, t);
  });
  return Product.findByPk(req.params.id, { include: [variantInclude(null)] });
}));

// Variant search for sale/purchase screens (by name, SKU, size or barcode).
router.get('/variants/search', permit('product.view'), handle(async (req) => {
  const q = String(req.query.q || '').trim();
  if (!q) return [];
  const s = `%${q}%`;
  const unitMatch = await VariantUnit.findOne({ where: { barcode: q } });
  const where = unitMatch ? { id: unitMatch.variantId } : {
    isActive: true,
    [Op.or]: [{ sku: { [Op.like]: s } }, { barcode: q }, { sizeLabel: { [Op.like]: s } }, { '$Product.name$': { [Op.like]: s } }],
  };
  const rows = await ProductVariant.findAll({
    where,
    include: [
      { model: Product, where: { isActive: true }, include: [TaxRate] },
      { model: VariantUnit, as: 'Units', include: [Unit] },
      { model: WarehouseStock, as: 'Stocks', required: false, where: req.scope.warehouseId ? { warehouseId: req.scope.warehouseId } : {} },
    ],
    limit: 25,
    subQuery: false,
  });
  return protect(req, rows.map(v => ({ ...v.toJSON(), scannedUnitId: unitMatch?.unitId || null })));
}));

// Stock of one size in every warehouse (for "out of stock here, available there").
router.get('/variants/:id/stock', permit.any(['stock.view', 'stock.viewAll']), handle(async (req) => {
  const rows = await WarehouseStock.findAll({ where: { variantId: req.params.id }, include: [{ model: Warehouse, attributes: ['id', 'code', 'name'] }] });
  return protect(req, rows);
}));

// Price for a line (server is the source of truth).
router.get('/variants/:id/price', permit('price.view'), handle(async (req) => {
  return pricingService.getPrice({
    variantId: req.params.id, unitId: req.query.unitId, priceType: req.query.priceType || 'retail', warehouseId: req.scope.warehouseId,
  });
}));

// Common or branch price change for one size/unit.
router.put('/variants/:id/prices', permit.any(['price.manage', 'price.branchEdit']), handle(async (req) => {
  const { unitId, priceType, price, branch } = req.body;
  if (!['retail', 'wholesale'].includes(priceType)) throw fail('priceType must be retail or wholesale');
  const canCommon = canSetCommonPrice(req);
  let warehouseId = null;
  if (branch || !canCommon) {
    if (!(req.user.isOwner || req.rights.permissions.has('price.branchEdit') || canCommon)) throw fail('No right to set branch prices', 403);
    warehouseId = writeWarehouse(req);
  }
  return tx(async (t) => {
    const vu = await VariantUnit.findOne({ where: { variantId: req.params.id, unitId }, transaction: t });
    if (!vu) throw fail('Unit not set up for this size');
    const row = await catalogService.setPrice({ variantId: req.params.id, unitId, priceType, warehouseId, price, userId: req.user.id }, t);
    await auditService.log(req, { module: 'catalog', action: 'PRICE', recordType: 'variant', recordId: req.params.id,
      newValue: { unitId, priceType, warehouseId, price } }, t);
    return row || { removed: true };
  });
}));

// Branch prices that differ from the common price (Admin report, D5).
router.get('/price-differences', permit('price.view'), handle(async () => {
  const branch = await VariantPrice.findAll({
    where: { warehouseId: { [Op.ne]: null }, effectiveTo: null },
    include: [{ model: ProductVariant, include: [Product] }, { model: Unit, attributes: ['code'] }, { model: Warehouse, attributes: ['code', 'name'] }],
  });
  const out = [];
  for (const b of branch) {
    const common = await VariantPrice.findOne({ where: { variantId: b.variantId, unitId: b.unitId, priceType: b.priceType, warehouseId: null, effectiveTo: null } });
    out.push({
      warehouse: b.Warehouse, item: b.ProductVariant?.Product?.name, size: b.ProductVariant?.sizeLabel, sku: b.ProductVariant?.sku,
      unit: b.Unit?.code, priceType: b.priceType, branchPrice: Number(b.price), commonPrice: common ? Number(common.price) : null,
    });
  }
  return out;
}));

// ---------------- Excel import ----------------
// The browser reads the Excel file and sends rows (one row per size):
// { itemName, itemType, category, design, colour, length, lengthUnit, width, widthUnit, thicknessMm, sku, barcode,
//   packUnit, pcsPerPack, retailPiece, retailPack, wholesalePack, wholesalePiece, purchasePrice, minStock,
//   openingStock: { <warehouseCode>: pcs } }
// body.dryRun = true checks every row and saves nothing.
const ITEM_NUMBERS = [['length', 'Length'], ['width', 'Width'], ['thicknessMm', 'Thickness mm'], ['pcsPerPack', 'Pcs per pack'],
  ['retailPiece', 'Retail piece'], ['retailPack', 'Retail pack'], ['wholesalePack', 'Wholesale pack'], ['wholesalePiece', 'Wholesale piece'],
  ['purchasePrice', 'Purchase price'], ['minStock', 'Min stock']];
router.post('/products/import', permit('product.import'), handle(async (req) => {
  const dryRun = isDryRun(req);
  const rows = importRows(req);
  const errors = [];
  const results = [];
  const groups = new Map();
  const badRows = new Set();
  rows.forEach((r) => {
    const problems = [];
    for (const [k, label] of ITEM_NUMBERS) { const n = num(r[k], label); if (n.error) problems.push(n.error); }
    for (const [code, pcs] of Object.entries(r.openingStock || {})) { const n = num(pcs, `Stock ${code}`); if (n.error) problems.push(n.error); }
    for (const k of ['lengthUnit', 'widthUnit']) {
      if (text(r[k]) && !['mm', 'cm', 'in', 'ft', 'm'].includes(text(r[k]).toLowerCase())) problems.push(`${k === 'lengthUnit' ? 'Length unit' : 'Width unit'} must be ft, in, mm, cm or m`);
      else if (text(r[k])) r[k] = text(r[k]).toLowerCase();
    }
    if (r.itemType && text(r.itemType).length > 40) problems.push('Item type is longer than 40 letters');
    else if (r.itemType) r.itemType = text(r.itemType).toLowerCase();
    if (!text(r.itemName)) problems.unshift('Item name is missing');
    if (problems.length) { errors.push({ row: r._row, label: text(r.itemName), message: problems.join('. ') }); badRows.add(r._row); }
    if (!text(r.itemName)) return;
    const key = text(r.itemName).toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });

  const warehouses = await Warehouse.findAll();
  const byCode = Object.fromEntries(warehouses.map(w => [w.code.toUpperCase(), w]));
  const categories = await Category.findAll();
  let created = 0;
  let updated = 0;
  const notes = [];

  for (const [, group] of groups) {
    const first = group[0];
    const groupRows = group.map(g => g._row);
    if (groupRows.some(n => badRows.has(n))) {
      const good = groupRows.filter(n => !badRows.has(n));
      if (good.length) errors.push({ row: good[0], rows: good, label: first.itemName, message: 'Not imported, because another row of the same item has an error' });
      continue;
    }
    const catCount = categories.length; // a category made inside a rolled-back unit must not be reused
    try {
      const notesBefore = notes.length;
      const action = await runUnit(dryRun, async (t) => {
        let category = categories.find(c => c.name.toLowerCase() === String(first.category || '').trim().toLowerCase());
        if (!category && first.category) {
          category = await Category.create({ name: String(first.category).trim(), itemType: first.itemType || 'paneling', storeType: 'department' }, { transaction: t });
          categories.push(category);
        }
        const variants = group.map(r => {
          const pack = (r.packUnit || 'box').toLowerCase();
          const hasPack = Number(r.pcsPerPack) > 1;
          const prices = [
            { unitCode: 'pcs', priceType: 'retail', price: r.retailPiece },
            { unitCode: 'pcs', priceType: 'wholesale', price: r.wholesalePiece },
            ...(hasPack ? [{ unitCode: pack, priceType: 'retail', price: r.retailPack }, { unitCode: pack, priceType: 'wholesale', price: r.wholesalePack }] : []),
          ].filter(p => p.price !== undefined && p.price !== null && p.price !== '');
          return {
            sku: r.sku || undefined, barcode: r.barcode || undefined,
            lengthValue: r.length || null, lengthUnit: r.lengthUnit || 'ft', widthValue: r.width || null, widthUnit: r.widthUnit || 'in',
            thicknessMm: r.thicknessMm || null, minStock: r.minStock || 0,
            units: hasPack ? [{ unitCode: pack, factor: Number(r.pcsPerPack) }] : [],
            prices,
            _opening: r.openingStock || {}, _cost: Number(r.purchasePrice || 0), // purchase price per piece
            ...(Number(r.purchasePrice) > 0 && canCost(req) ? { purchasePrice: Number(r.purchasePrice) } : {}),
          };
        });
        // Existing item (same name/code): update prices, min stock and sizes. Opening stock goes to new sizes, and to
        // an existing size only in a warehouse where it has no stock yet (export zero-stock items, fill, import back).
        // Same item = same item code (if the file has one), else the same name (new items get series codes),
        // else the old name-based code.
        const nm = String(first.itemName).trim();
        const byWhere = async (where) => Product.findOne({ where, include: [{ model: ProductVariant, as: 'Variants' }], transaction: t });
        const existing = (text(first.itemCode) ? await byWhere({ code: catalogService.productCode(text(first.itemCode)) }) : null)
          || await byWhere({ name: nm, code: { [Op.ne]: null } }) || await byWhere({ code: catalogService.productCode(nm) });
        const isNewSize = variants.map(() => true);
        let product;
        if (existing) {
          variants.forEach((v, i) => {
            const label = catalogService.sizeLabel(v);
            const match = existing.Variants.find(x => x.sizeLabel === label || (v.sku && x.sku === v.sku));
            if (match) { v.id = match.id; isNewSize[i] = false; }
          });
          const priceKept = canSetCommonPrice(req) ? 0 : variants.filter((v, i) => !isNewSize[i] && v.prices.length).length;
          if (priceKept) {
            variants.forEach((v, i) => { if (!isNewSize[i]) v.prices = []; });
            notes.push(`${first.itemName}: prices not changed for ${priceKept} existing size(s) — only the Owner or Admin can change common prices`);
          }
          product = await catalogService.updateProduct(existing.id, {
            itemType: first.itemType || existing.itemType, categoryId: category?.id || existing.categoryId, designName: first.design || existing.designName, colour: first.colour || existing.colour, variants,
          }, req.user.id, t);
          let skipped = 0;
          for (const [i, v] of variants.entries()) {
            if (isNewSize[i]) continue;
            for (const [code, pcs] of Object.entries(v._opening)) {
              if (!(Number(pcs) > 0)) continue;
              const w = byCode[String(code).toUpperCase()];
              const st = w ? await WarehouseStock.findOne({ where: { warehouseId: w.id, variantId: v.id }, transaction: t }) : null;
              if (st && Number(st.qty) !== 0) { delete v._opening[code]; skipped += 1; }
            }
          }
          if (skipped) notes.push(`${first.itemName}: stock ignored for ${skipped} size/warehouse(s) that already have stock — use a stock adjustment to change it`);
        } else {
          product = await catalogService.createProduct({
            code: text(first.itemCode) || undefined, name: String(first.itemName).trim(), itemType: first.itemType || 'paneling', categoryId: category?.id,
            designName: first.design, colour: first.colour, variants,
          }, req.user.id, t);
        }
        const all = await ProductVariant.findAll({ where: { productId: product.id }, transaction: t });
        const saved = variants.map(v => all.find(x => (v.id && x.id === v.id) || x.sizeLabel === catalogService.sizeLabel(v)));
        // Opening stock per warehouse code (new sizes, and existing sizes with no stock there)
        const perWh = {};
        variants.forEach((v, i) => {
          if (!saved[i]) return;
          for (const [code, pcs] of Object.entries(v._opening)) {
            const w = byCode[String(code).toUpperCase()];
            if (!w) throw fail(`Row ${group[i]._row}: unknown warehouse code ${code}`);
            if (Number(pcs) > 0 && !mayUseWarehouse(req, w.id)) throw fail(`Row ${group[i]._row}: you cannot add opening stock to warehouse ${code}`, 403);
            if (Number(pcs) > 0) (perWh[w.id] ||= []).push({ variantId: saved[i].id, qtyPcs: Number(pcs), unitCost: v._cost });
          }
        });
        for (const [wid, lines] of Object.entries(perWh)) await catalogService.postOpeningStock(wid, lines, req.user.id, t);
        return existing ? 'update' : 'create';
      });
      if (dryRun) categories.length = catCount;
      if (action === 'update') updated += 1; else created += 1;
      const stockPcs = group.reduce((sum, r) => sum + Object.values(r.openingStock || {}).reduce((a, b) => a + (Number(b) || 0), 0), 0);
      results.push({ rows: groupRows, action, label: text(first.itemName),
        detail: [`${group.length} size(s)`, stockPcs ? `stock in file ${stockPcs} pcs` : '', notes.length > notesBefore ? 'see notes' : ''].filter(Boolean).join(' · ') });
    } catch (err) {
      categories.length = catCount;
      errors.push({ row: first._row, rows: groupRows, label: first.itemName, message: err.message });
    }
  }
  errors.sort((a, b) => a.row - b.row);
  if (!dryRun) await auditService.log(req, { module: 'catalog', action: 'IMPORT', recordType: 'product', newValue: { file: text(req.body.fileName) || null, rows: rows.length, created, updated, errors: errors.length } });
  return { dryRun, total: rows.length, created, updated, notes, errors, results };
}));

module.exports = router;
