// New sales documents (retail + wholesale): quotations, sale orders, invoices, receipts,
// sale returns. Database-Schema.md §8. The old `sales` table stays only for the old
// customer portal until it is moved over.
const { T, define, docFields, docIndexes, lineQty, DataTypes } = require('./_define');

const totals = () => ({ subTotal: T.money(), discountTotal: T.money(), taxTotal: T.money(), grandTotal: T.money() });

const Quotation = define('Quotation', 'quotations', {
  ...docFields(),
  customerId: T.fk(),
  saleType: T.enum(['retail', 'wholesale'], 'wholesale'),
  customerName: T.str(120), customerPhone: T.str(40), // walk-in customer on a retail quotation
  date: T.date(false), validUntil: T.dateOnly(),
  ...totals(),
  status: T.enum(['draft', 'sent', 'accepted', 'expired', 'cancelled'], 'draft'),
  salesmanUserId: T.fk(true), notes: T.text(),
}, { indexes: docIndexes() });

const QuotationItem = define('QuotationItem', 'quotation_items', {
  quotationId: T.fk(), lineNo: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, ...lineQty(),
  rate: T.money(), discountPercent: T.pct(), taxPercent: T.pct(), taxAmount: T.money(), lineTotal: T.money(),
}, { timestamps: false });

const SaleOrder = define('SaleOrder', 'sale_orders', {
  ...docFields(),
  customerId: T.fk(), quotationId: T.fk(true),
  orderDate: T.date(false), deliveryDate: T.dateOnly(),
  ...totals(),
  status: T.enum(['draft', 'pending_approval', 'confirmed', 'partially_invoiced', 'invoiced', 'cancelled'], 'draft'),
  creditApprovalId: T.fk(true), salesmanUserId: T.fk(true), notes: T.text(),
}, { indexes: docIndexes() });

const SaleOrderItem = define('SaleOrderItem', 'sale_order_items', {
  saleOrderId: T.fk(), lineNo: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, ...lineQty(),
  rate: T.money(), discountPercent: T.pct(), taxPercent: T.pct(), taxAmount: T.money(), lineTotal: T.money(),
  invoicedQtyPcs: T.qty(),
}, { timestamps: false });

const Invoice = define('Invoice', 'invoices', {
  ...docFields(),
  saleType: T.enum(['retail', 'wholesale']),
  customerId: T.fk(),
  saleOrderId: T.fk(true),
  quotationId: T.fk(true),
  sessionId: T.fk(true),
  invoiceDate: T.date(false),
  dueDate: T.dateOnly(),
  ...totals(),
  extraCharges: T.money(), extraChargeReason: T.str(120),
  roundOff: T.money(),
  costTotal: T.money(), // sum of unitCost × qty at time of sale (profit)
  receivedAmount: T.money(), // POSTED receipts only (D14)
  returnedAmount: T.money(), // value of goods returned (grandTotal stays the original)
  refundedAmount: T.money(), // cash given back on returns
  returnedCost: T.money(), // cost of returned goods put back to stock
  dueAmount: T.money(),
  paymentStatus: T.enum(['credit', 'partly_paid', 'paid'], 'credit'),
  deliveryStatus: T.enum(['pending', 'partly_delivered', 'delivered'], 'pending'),
  status: T.enum(['held', 'posted', 'cancelled'], 'posted'),
  cancelReason: T.str(255), cancelledBy: T.fk(true), cancelledAt: T.date(),
  salesmanUserId: T.fk(true),
  customerName: T.str(120), customerPhone: T.str(40),
  creditApprovalId: T.fk(true),
  notes: T.text(),
}, { indexes: docIndexes([{ fields: ['customerId', 'paymentStatus'] }, { fields: ['warehouseId', 'invoiceDate'] }]) });

const InvoiceItem = define('InvoiceItem', 'invoice_items', {
  invoiceId: T.fk(),
  lineNo: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  saleOrderItemId: T.fk(true),
  ...lineQty(),
  priceType: T.enum(['retail', 'wholesale']),
  listRate: T.money(), rate: T.money(),
  priceSource: T.enum(['branch', 'common', 'derived', 'manual'], 'common'),
  discountPercent: T.pct(), discountAmount: T.money(),
  taxPercent: T.pct(), taxAmount: T.money(), lineTotal: T.money(),
  unitCost: T.cost(), // avg cost per piece at time of sale
  deliveredQtyPcs: T.qty(),
  returnedQtyPcs: T.qty(),
}, { timestamps: false });

const CustomerReceipt = define('CustomerReceipt', 'customer_receipts', {
  ...docFields(),
  customerId: T.fk(),
  receivedAt: T.date(false),
  cashAccountId: T.fk(),
  method: T.enum(['cash', 'card', 'bank', 'cheque', 'online'], 'cash'),
  chequeNo: T.str(40), chequeDate: T.dateOnly(), reference: T.str(80),
  amount: T.money(), allocatedAmount: T.money(), advanceAmount: T.money(),
  source: T.enum(['counter', 'manual', 'refund'], 'manual'),
  status: T.enum(['draft', 'posted', 'reversed'], 'draft'),
  postedBy: T.fk(true), postedAt: T.date(), reverseReason: T.str(255),
  notes: T.text(),
}, { indexes: docIndexes([{ fields: ['customerId', 'status'] }, { fields: ['warehouseId', 'postedAt'] }]) });

const ReceiptAllocation = define('ReceiptAllocation', 'receipt_allocations', {
  receiptId: T.fk(),
  invoiceId: T.fk(),
  amount: T.money(),
}, { timestamps: false });

const SaleReturn = define('SaleReturn', 'sale_returns', {
  ...docFields(),
  customerId: T.fk(),
  invoiceId: T.fk(true), // empty for an open return
  customerName: T.str(120), // walk-in name on an open return
  returnDate: T.date(false),
  reason: T.str(255),
  totalAmount: T.money(),
  refundAmount: T.money(), // part paid back in cash (only if invoice was already paid)
  refundMethod: T.str(10), // open return: cash, bank or card
  adjustedAt: T.date(), adjustedBy: T.fk(true), // open return taken off the customer's credit
  gatePassId: T.fk(true),
  status: T.enum(['pending_approval', 'approved', 'received', 'rejected'], 'pending_approval'),
  approvedBy: T.fk(true), receivedBy: T.fk(true), notes: T.text(),
}, { indexes: docIndexes() });

const SaleReturnItem = define('SaleReturnItem', 'sale_return_items', {
  saleReturnId: T.fk(),
  invoiceItemId: T.fk(true),
  ...lineQty(),
  rate: T.money(), lineTotal: T.money(),
  condition: T.enum(['good', 'damaged', 'defective'], 'good'),
  restock: T.bool(true),
  unitCost: T.cost(),
}, { timestamps: false });

const CounterSession = define('CounterSession', 'counter_sessions', {
  warehouseId: T.fk(), userId: T.fk(),
  openedAt: T.date(false), closedAt: T.date(),
  openingCash: T.money(), expectedCash: T.money(), countedCash: T.money(), difference: T.money(),
  status: T.enum(['open', 'closed'], 'open'),
  notes: T.text(),
}, { indexes: [{ fields: ['warehouseId', 'userId', 'status'] }] });

module.exports = {
  Quotation, QuotationItem, SaleOrder, SaleOrderItem, Invoice, InvoiceItem,
  CustomerReceipt, ReceiptAllocation, SaleReturn, SaleReturnItem, CounterSession,
};
