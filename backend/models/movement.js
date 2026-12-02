// Stock transfers between warehouses and gate passes. Database-Schema.md §9–10.
const { T, define, docIndexes, DataTypes } = require('./_define');

const StockTransfer = define('StockTransfer', 'stock_transfers', {
  docNo: T.str(30, false),
  warehouseId: T.fk(), // = fromWarehouseId (owner of the number series)
  toWarehouseId: T.fk(),
  requestedAt: T.date(false),
  createdBy: T.fk(true),
  status: T.enum(['requested', 'approved', 'dispatched', 'received', 'rejected', 'cancelled'], 'requested'),
  approvedBy: T.fk(true), approvedAt: T.date(),
  dispatchedAt: T.date(), dispatchGatePassId: T.fk(true), dispatchedBy: T.fk(true),
  receivedAt: T.date(), receiveGatePassId: T.fk(true), receivedBy: T.fk(true),
  vehicleNo: T.str(30), driverName: T.str(80),
  lossValue: T.money(), lossApprovalId: T.fk(true),
  notes: T.text(),
}, { indexes: docIndexes([{ fields: ['toWarehouseId', 'status'] }]) });

const StockTransferItem = define('StockTransferItem', 'stock_transfer_items', {
  transferId: T.fk(),
  variantId: T.fk(), unitId: T.fk(),
  factor: { type: DataTypes.DECIMAL(12, 3), allowNull: false, defaultValue: 1 },
  requestedQtyPcs: T.qty(), sentQtyPcs: T.qty(), receivedQtyPcs: T.qty(),
  shortQtyPcs: T.qty(), damagedQtyPcs: T.qty(),
  unitCost: T.cost(),
}, { timestamps: false });

const GATE_TYPES = ['sale', 'transfer_out', 'purchase_return', 'returnable_out', 'other_out',
  'purchase_receipt', 'transfer_in', 'sale_return', 'returnable_back', 'shop_delivery'];

const GatePass = define('GatePass', 'gate_passes', {
  docNo: T.str(30, false),
  warehouseId: T.fk(),
  direction: T.enum(['out', 'in']),
  type: T.enum(GATE_TYPES),
  refType: T.str(30), refId: T.fk(true), refNo: T.str(30),
  partyType: { type: DataTypes.ENUM('customer', 'supplier', 'warehouse', 'other'), allowNull: true },
  partyId: T.fk(true), partyName: T.str(150),
  vehicleNo: T.str(30), driverName: T.str(80), driverPhone: T.str(30), driverCnic: T.str(20),
  transporter: T.str(100), biltyNo: T.str(40),
  expectedReturnDate: T.dateOnly(),
  qrToken: { ...T.str(64, false), unique: true },
  status: T.enum(['issued', 'verified', 'rejected', 'closed', 'cancelled'], 'issued'),
  issuedBy: T.fk(true), issuedAt: T.date(),
  verifiedBy: T.fk(true), verifiedAt: T.date(),
  rejectReason: T.str(255), remarks: T.text(),
  createdBy: T.fk(true),
  // Shopkeeper delivery pass only: priced, billed later on one invoice.
  saleType: { type: DataTypes.ENUM('retail', 'wholesale'), allowNull: true },
  totalAmount: T.money(), revision: T.int(),
  billedInvoiceId: T.fk(true), billedAt: T.date(),
  cancelReason: T.str(255), cancelledBy: T.fk(true), cancelledAt: T.date(),
}, { indexes: docIndexes([{ fields: ['refType', 'refId'] }, { fields: ['warehouseId', 'status'] }, { fields: ['partyId', 'billedInvoiceId'] }]) });

const GatePassItem = define('GatePassItem', 'gate_pass_items', {
  gatePassId: T.fk(),
  lineNo: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  variantId: T.fk(), unitId: T.fk(),
  factor: { type: DataTypes.DECIMAL(12, 3), allowNull: false, defaultValue: 1 },
  qty: T.qty(), qtyPcs: T.qty(),
  refItemId: T.fk(true),
  returnedQtyPcs: T.qty(),
  rate: T.money(), taxPercent: T.pct(), lineTotal: T.money(), unitCost: T.cost(),
}, { timestamps: false });

// Every change to a shopkeeper pass: created, edited, returned, cancelled, billed, bill_cancelled.
const GatePassEdit = define('GatePassEdit', 'gate_pass_edits', {
  gatePassId: T.fk(), warehouseId: T.fk(), docNo: T.str(30, false), partyName: T.str(150),
  seq: T.int(), action: T.str(20, false), userId: T.fk(true), reason: T.str(255),
  changes: T.json('changes'), totalBefore: T.money(), totalAfter: T.money(),
}, { updatedAt: false, indexes: [{ fields: ['warehouseId', 'createdAt'] }, { fields: ['gatePassId'] }] });

module.exports = { StockTransfer, StockTransferItem, GatePass, GatePassItem, GatePassEdit, GATE_TYPES };
