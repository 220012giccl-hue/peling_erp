// Next document number per warehouse and document type, e.g. "LHR1-WS-000045".
// Must run inside the document's transaction; the row lock keeps numbers unique.
const { DocSequence, Warehouse } = require('../models');

async function next(warehouseId, docType, transaction) {
  if (!transaction) throw new Error('sequenceService.next needs a transaction');
  let seq = await DocSequence.findOne({ where: { warehouseId, docType }, transaction, lock: transaction.LOCK.UPDATE });
  if (!seq) {
    const w = await Warehouse.findByPk(warehouseId, { transaction });
    if (!w) throw new Error('Warehouse not found');
    seq = await DocSequence.create({ warehouseId, docType, prefix: `${w.code}-${docType}-`, nextNo: 1, padding: 6 }, { transaction });
    seq = await DocSequence.findByPk(seq.id, { transaction, lock: transaction.LOCK.UPDATE });
  }
  const no = seq.nextNo;
  await seq.update({ nextNo: no + 1 }, { transaction });
  return `${seq.prefix}${String(no).padStart(seq.padding, '0')}`;
}

module.exports = { next };
