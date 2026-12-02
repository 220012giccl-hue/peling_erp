// Purchase cycle: PO → GRN → purchase bill → supplier payment, and purchase returns.
// Database-Schema.md §7. (Replaces the old purchase_orders / po_items.)
const { T, define, docFields, docIndexes, lineQty, DataTypes } = require('./_define');

const PurchaseOrder = define('PurchaseOrder', 'purchase_orders', {
  ...docFields(),
  deliveryWarehouseId: T.fk(), // where goods go (HO can buy for a branch)
  supplierId: T.fk(),
  orderDate: T.date(false),
  expectedDate: T.dateOnly(),
  paymentTermsDays: T.int(0),
  notes: T.text(),
  subTotal: T.money(), discountTotal: T.money(), taxTotal: T.money(), grandTotal: T.money(),
  status: T.enum(['draft', 'pending_approval', 'approved', 'partially_received', 'received', 'closed', 'cancelled'], 'draft'),
  approvedBy: T.fk(true), approvedAt: T.date(), cancelReason: T.str(255),
}, { indexes: docIndexes([{ fields: ['deliveryWarehouseId', 'status'] }]) });

const PurchaseOrderItem = define('PurchaseOrderItem', 'purchase_order_items', {
  purchaseOrderId: T.fk(),
  ...lineQty(),
  rate: T.money(), // per unit
  discountPercent: T.pct(), taxPercent: T.pct(), taxAmount: T.money(), lineTotal: T.money(),
  receivedQtyPcs: T.qty(),
}, { timestamps: false });

const GoodsReceipt = define('GoodsReceipt', 'goods_receipts', {
  ...docFields(),
  supplierId: T.fk(),
  purchaseOrderId: T.fk(true),
  gatePassId: T.fk(true),
  receivedAt: T.date(false),
  supplierChallanNo: T.str(60), vehicleNo: T.str(30),
  freightAmount: T.money(), labourAmount: T.money(),
  expenseId: T.fk(true), // freight/labour saved as a linked expense (D7)
  status: T.enum(['draft', 'approved', 'cancelled'], 'draft'),
  billed: T.bool(false),
  approvedBy: T.fk(true), approvedAt: T.date(),
  notes: T.text(),
}, { indexes: docIndexes() });

const GoodsReceiptItem = define('GoodsReceiptItem', 'goods_receipt_items', {
  goodsReceiptId: T.fk(),
  purchaseOrderItemId: T.fk(true),
  variantId: T.fk(), unitId: T.fk(),
  factor: { type: DataTypes.DECIMAL(12, 3), allowNull: false, defaultValue: 1 },
  receivedQty: T.qty(), acceptedQty: T.qty(), rejectedQty: T.qty(),
  acceptedQtyPcs: T.qty(),
  bonusQty: T.qty(), // free goods inside acceptedQty (no charge; their cost is spread over the line)
  rejectReason: T.str(255),
  rate: T.money(), // per unit, from PO or entered
  unitCostPcs: T.cost(),
}, { timestamps: false });

const PurchaseBill = define('PurchaseBill', 'purchase_bills', {
  ...docFields(),
  supplierId: T.fk(),
  supplierBillNo: T.str(60),
  billDate: T.date(false),
  dueDate: T.dateOnly(),
  subTotal: T.money(), discountTotal: T.money(), taxTotal: T.money(), grandTotal: T.money(),
  paidAmount: T.money(), dueAmount: T.money(),
  paymentStatus: T.enum(['unpaid', 'partly_paid', 'paid'], 'unpaid'),
  matchStatus: T.enum(['matched', 'mismatch_pending', 'mismatch_approved'], 'matched'),
  isDirect: T.bool(false),
  purchaseOrderId: T.fk(true), // the order this purchase was opened from, for reference only
  status: T.enum(['draft', 'posted', 'cancelled'], 'draft'),
  notes: T.text(),
}, { indexes: docIndexes([{ fields: ['supplierId', 'paymentStatus'] }]) });

const PurchaseBillItem = define('PurchaseBillItem', 'purchase_bill_items', {
  purchaseBillId: T.fk(),
  goodsReceiptItemId: T.fk(true),
  ...lineQty(),
  bonusQty: T.qty(), // free goods on top of qty (qtyPcs counts both)
  rate: T.money(), poRate: T.money(),
  discountPercent: T.pct(), taxPercent: T.pct(), taxAmount: T.money(), lineTotal: T.money(),
}, { timestamps: false });

const PurchaseReturn = define('PurchaseReturn', 'purchase_returns', {
  ...docFields(),
  supplierId: T.fk(),
  purchaseBillId: T.fk(true),
  returnDate: T.date(false),
  reason: T.str(255),
  totalAmount: T.money(),
  gatePassId: T.fk(true),
  status: T.enum(['pending_approval', 'approved', 'dispatched', 'cancelled'], 'pending_approval'),
  approvedBy: T.fk(true),
}, { indexes: docIndexes() });

const PurchaseReturnItem = define('PurchaseReturnItem', 'purchase_return_items', {
  purchaseReturnId: T.fk(),
  ...lineQty(),
  rate: T.money(), lineTotal: T.money(), unitCostPcs: T.cost(),
}, { timestamps: false });

const SupplierPayment = define('SupplierPayment', 'supplier_payments', {
  ...docFields(),
  supplierId: T.fk(),
  paidAt: T.date(false),
  cashAccountId: T.fk(),
  method: T.enum(['cash', 'bank', 'cheque', 'online'], 'cash'),
  chequeNo: T.str(40), chequeDate: T.dateOnly(), reference: T.str(80),
  amount: T.money(), allocatedAmount: T.money(), advanceAmount: T.money(),
  status: T.enum(['draft', 'posted', 'reversed'], 'draft'),
  postedBy: T.fk(true), postedAt: T.date(), notes: T.text(),
}, { indexes: docIndexes() });

const SupplierPaymentAllocation = define('SupplierPaymentAllocation', 'supplier_payment_allocations', {
  supplierPaymentId: T.fk(),
  purchaseBillId: T.fk(),
  amount: T.money(),
}, { timestamps: false });

module.exports = {
  PurchaseOrder, PurchaseOrderItem, GoodsReceipt, GoodsReceiptItem, PurchaseBill, PurchaseBillItem,
  PurchaseReturn, PurchaseReturnItem, SupplierPayment, SupplierPaymentAllocation,
};
