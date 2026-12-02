// Creates gate passes for invoices, transfers, returns and manual (returnable/other) movements.
const crypto = require('crypto');
const { GatePass, GatePassItem } = require('../models');
const sequenceService = require('./sequenceService');
const { round3 } = require('../utils/money');
const { notify } = require('./approvalService');

// items: [{ variantId, unitId, factor, qty, qtyPcs, refItemId }]
async function create({ warehouseId, direction, type, refType, refId, refNo, partyType, partyId, partyName,
  vehicle = {}, expectedReturnDate, remarks, items, userId, saleType, totalAmount = 0 }, transaction) {
  const docNo = await sequenceService.next(warehouseId, direction === 'out' ? 'GPO' : 'GPI', transaction);
  const gp = await GatePass.create({
    docNo, warehouseId, direction, type, refType, refId, refNo, partyType, partyId, partyName,
    vehicleNo: vehicle.vehicleNo, driverName: vehicle.driverName, driverPhone: vehicle.driverPhone,
    driverCnic: vehicle.driverCnic, transporter: vehicle.transporter, biltyNo: vehicle.biltyNo,
    expectedReturnDate, remarks, qrToken: crypto.randomBytes(16).toString('hex'),
    status: 'issued', issuedBy: userId, issuedAt: new Date(), createdBy: userId, saleType: saleType || null, totalAmount,
  }, { transaction });
  await GatePassItem.bulkCreate(items.map((i, index) => ({
    gatePassId: gp.id, lineNo: index + 1, variantId: i.variantId, unitId: i.unitId, factor: i.factor, qty: round3(i.qty),
    qtyPcs: round3(i.qtyPcs), refItemId: i.refItemId || null, rate: i.rate || 0, taxPercent: i.taxPercent || 0, lineTotal: i.lineTotal || 0,
  })), { transaction });
  if (transaction) transaction.afterCommit(() => notify({ kind: 'gatepass_issued', warehouseId, gatePassId: gp.id }));
  return gp;
}

module.exports = { create };
