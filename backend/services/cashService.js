// Cash and bank accounts per warehouse (D11) and the cash book.
const { fn, col } = require('sequelize');
const { CashAccount, CashBook } = require('../models');
const { toP, fromP } = require('../utils/money');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

async function defaultAccount(warehouseId, transaction) {
  let acc = await CashAccount.findOne({ where: { warehouseId, type: 'cash', isDefault: true, isActive: true }, transaction });
  if (!acc) {
    acc = await CashAccount.create({ warehouseId, name: 'Cash in hand', type: 'cash', isDefault: true }, { transaction });
  }
  return acc;
}

// Cash goes to the cash account; bank, card, cheque and online go to the branch's bank account.
async function accountFor(warehouseId, method, transaction) {
  if (!method || method === 'cash') return defaultAccount(warehouseId, transaction);
  let acc = await CashAccount.findOne({ where: { warehouseId, type: 'bank', isActive: true }, order: [['isDefault', 'DESC'], ['createdAt', 'ASC']], transaction });
  if (!acc) acc = await CashAccount.create({ warehouseId, name: 'Bank account', type: 'bank', isDefault: true }, { transaction });
  return acc;
}

// Picks the given account (must belong to the warehouse) or the default cash account.
async function resolveAccount(warehouseId, cashAccountId, transaction) {
  if (!cashAccountId) return defaultAccount(warehouseId, transaction);
  const acc = await CashAccount.findByPk(cashAccountId, { transaction });
  if (!acc || acc.warehouseId !== warehouseId || !acc.isActive) throw fail('Cash/bank account does not belong to this warehouse');
  return acc;
}

async function post({ warehouseId, cashAccountId, direction, amount, refType, refId, refNo, narration, userId, at }, transaction) {
  if (!(toP(amount) > 0)) return null;
  return CashBook.create({
    warehouseId, cashAccountId, direction, amount: fromP(toP(amount)), refType, refId, refNo, narration, userId, entryDate: at || new Date(),
  }, { transaction });
}

async function accountBalance(account, transaction) {
  const rows = await CashBook.findAll({
    where: { cashAccountId: account.id }, attributes: ['direction', [fn('SUM', col('amount')), 'total']], group: ['direction'], raw: true, transaction,
  });
  const inP = toP(rows.find(r => r.direction === 'in')?.total);
  const outP = toP(rows.find(r => r.direction === 'out')?.total);
  return fromP(toP(account.openingBalance) + inP - outP);
}

module.exports = { defaultAccount, accountFor, resolveAccount, post, accountBalance };
