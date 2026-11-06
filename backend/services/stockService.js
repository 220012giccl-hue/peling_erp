// The ONLY place that changes stock. Every change locks the warehouse_stock row and
// writes a stock_movements row. Quantities are in pieces. Average cost per warehouse (D8).
const { WarehouseStock, StockMovement, Warehouse } = require('../models');
const { round3, round4 } = require('../utils/money');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

async function lockRow(warehouseId, variantId, transaction) {
  if (!transaction) throw new Error('stockService needs a transaction');
  let row = await WarehouseStock.findOne({ where: { warehouseId, variantId }, transaction, lock: transaction.LOCK.UPDATE });
  if (!row) {
    await WarehouseStock.findOrCreate({ where: { warehouseId, variantId }, defaults: { warehouseId, variantId }, transaction });
    row = await WarehouseStock.findOne({ where: { warehouseId, variantId }, transaction, lock: transaction.LOCK.UPDATE });
  }
  return row;
}

// Stock in. unitCost (per piece) updates the average when given (purchases, openings);
// pass keepCost=true for returns/transfers that bring their own cost.
async function moveIn({ warehouseId, variantId, qty, unitCost, refType, refId, refNo, userId, at }, transaction) {
  qty = round3(qty);
  if (!(qty > 0)) throw fail('Quantity must be more than zero');
  const row = await lockRow(warehouseId, variantId, transaction);
  const oldQty = Number(row.qty);
  const oldAvg = Number(row.avgCost);
  const cost = unitCost === undefined || unitCost === null ? oldAvg : Number(unitCost);
  const newQty = round3(oldQty + qty);
  const newAvg = oldQty <= 0 ? cost : round4((oldQty * oldAvg + qty * cost) / newQty);
  const update = { qty: newQty, avgCost: newAvg };
  if (refType === 'grn' || refType === 'opening') update.lastPurchaseCost = cost;
  await row.update(update, { transaction });
  await StockMovement.create({
    warehouseId, variantId, movedAt: at || new Date(), qtyIn: qty, qtyOut: 0, unitCost: cost,
    balanceAfter: newQty, avgCostAfter: newAvg, refType, refId, refNo, userId,
  }, { transaction });
  return { qty: newQty, avgCost: newAvg, unitCost: cost };
}

// Stock out at current average cost. Returns the cost used (for profit).
async function moveOut({ warehouseId, variantId, qty, refType, refId, refNo, userId, at, allowNegative }, transaction) {
  qty = round3(qty);
  if (!(qty > 0)) throw fail('Quantity must be more than zero');
  const row = await lockRow(warehouseId, variantId, transaction);
  const available = round3(Number(row.qty));
  if (available < qty && !allowNegative) {
    const w = await Warehouse.findByPk(warehouseId, { attributes: ['allowNegativeStock'], transaction });
    if (!w?.allowNegativeStock) throw fail(`Not enough stock: ${available} pcs available, ${qty} needed`, 409);
  }
  const newQty = round3(Number(row.qty) - qty);
  const cost = Number(row.avgCost);
  await row.update({ qty: newQty }, { transaction });
  await StockMovement.create({
    warehouseId, variantId, movedAt: at || new Date(), qtyIn: 0, qtyOut: qty, unitCost: cost,
    balanceAfter: newQty, avgCostAfter: cost, refType, refId, refNo, userId,
  }, { transaction });
  return { qty: newQty, unitCost: cost };
}

async function reserve(warehouseId, variantId, qty, transaction) {
  const row = await lockRow(warehouseId, variantId, transaction);
  await row.update({ reservedQty: Math.max(0, round3(Number(row.reservedQty) + Number(qty))) }, { transaction });
}

async function inTransit(warehouseId, variantId, qty, transaction) {
  const row = await lockRow(warehouseId, variantId, transaction);
  await row.update({ inTransitQty: Math.max(0, round3(Number(row.inTransitQty) + Number(qty))) }, { transaction });
}

async function getRow(warehouseId, variantId, transaction) {
  return WarehouseStock.findOne({ where: { warehouseId, variantId }, transaction });
}

module.exports = { moveIn, moveOut, reserve, inTransit, getRow };
