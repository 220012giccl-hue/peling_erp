// Price lookup (Multi-Warehouse-Plan §3.3): branch price → common price →
// piece price × pieces per unit → wholesale falls back to retail (with a warning).
const { Op } = require('sequelize');
const { VariantPrice, VariantUnit, ProductVariant, Product, TaxRate, Unit } = require('../models');
const { round4 } = require('../utils/money');

async function currentPrice(variantId, unitId, priceType, warehouseId, at, transaction) {
  const when = at || new Date();
  const where = {
    variantId, unitId, priceType,
    effectiveFrom: { [Op.lte]: when },
    [Op.or]: [{ effectiveTo: null }, { effectiveTo: { [Op.gt]: when } }],
  };
  if (warehouseId) {
    const branch = await VariantPrice.findOne({ where: { ...where, warehouseId }, order: [['effectiveFrom', 'DESC']], transaction });
    if (branch) return { price: Number(branch.price), source: 'branch' };
  }
  const common = await VariantPrice.findOne({ where: { ...where, warehouseId: null }, order: [['effectiveFrom', 'DESC']], transaction });
  if (common) return { price: Number(common.price), source: 'common' };
  return null;
}

async function unitInfo(variantId, unitId, transaction) {
  const vu = await VariantUnit.findOne({ where: { variantId, unitId }, include: [Unit], transaction });
  if (!vu) throw Object.assign(new Error('This unit is not set up for the item'), { status: 400 });
  return vu;
}

// Returns { price, source, warning, factor, taxPercent, baseUnitId }
async function getPrice({ variantId, unitId, priceType = 'retail', warehouseId, at }, transaction) {
  const vu = await unitInfo(variantId, unitId, transaction);
  const factor = Number(vu.factor);
  const variant = await ProductVariant.findByPk(variantId, { include: [{ model: Product, include: [TaxRate] }], transaction });
  const taxPercent = Number(variant?.Product?.TaxRate?.percent || 0);
  const base = await VariantUnit.findOne({ where: { variantId, isBase: true }, transaction });
  const baseUnitId = base?.unitId;

  const types = priceType === 'wholesale' ? ['wholesale', 'retail'] : ['retail'];
  for (const type of types) {
    let p = await currentPrice(variantId, unitId, type, warehouseId, at, transaction);
    if (!p && baseUnitId && baseUnitId !== unitId) {
      const piece = await currentPrice(variantId, baseUnitId, type, warehouseId, at, transaction);
      if (piece) p = { price: round4(piece.price * factor), source: 'derived' };
    }
    if (p) {
      return {
        ...p, factor, taxPercent, baseUnitId, priceType: type,
        warning: type !== priceType ? 'No wholesale price set; retail price used' : null,
      };
    }
  }
  return { price: 0, source: 'derived', factor, taxPercent, baseUnitId, priceType, warning: 'No price set for this item' };
}

module.exports = { getPrice, currentPrice, unitInfo };
