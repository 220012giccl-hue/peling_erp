// Customer and supplier balances. Balance = SUM(debit - credit).
// Customer: debit = owes more. Supplier: credit = we owe more.
const { fn, col, Op } = require('sequelize');
const { PartyLedger } = require('../models');
const { toP, fromP } = require('../utils/money');

async function post({ partyType, partyId, warehouseId, docType, docId, docNo, debit = 0, credit = 0, narration, at }, transaction) {
  if (!toP(debit) && !toP(credit)) return null;
  return PartyLedger.create({
    partyType, partyId, warehouseId, entryDate: at || new Date(), docType, docId, docNo,
    debit: fromP(toP(debit)), credit: fromP(toP(credit)), narration,
  }, { transaction });
}

// Positive = customer owes us / we owe supplier.
async function balance(partyType, partyId, { warehouseId, upTo } = {}, transaction) {
  const where = { partyType, partyId };
  if (warehouseId) where.warehouseId = warehouseId;
  if (upTo) where.entryDate = { [Op.lte]: upTo };
  const row = await PartyLedger.findOne({
    where, attributes: [[fn('SUM', col('debit')), 'd'], [fn('SUM', col('credit')), 'c']], raw: true, transaction,
  });
  const net = fromP(toP(row?.d) - toP(row?.c));
  return partyType === 'customer' ? net : -net;
}

module.exports = { post, balance };
