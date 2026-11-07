// Party ledger, cash/bank accounts, cash book, expense categories, approvals and print
// preferences. Database-Schema.md §6, §11, §12.
const { T, define, DataTypes } = require('./_define');

const PartyLedger = define('PartyLedger', 'party_ledger', {
  partyType: T.enum(['customer', 'supplier']),
  partyId: T.fk(),
  warehouseId: T.fk(),
  entryDate: T.date(false),
  docType: T.enum(['opening', 'sale', 'sale_cancel', 'sale_return', 'receipt', 'receipt_reverse', 'refund',
    'purchase_bill', 'purchase_bill_cancel', 'purchase_return', 'supplier_payment', 'payment_reverse', 'adjustment']),
  docId: T.fk(), docNo: T.str(30),
  debit: T.money(), credit: T.money(),
  narration: T.str(255),
}, { updatedAt: false, indexes: [{ fields: ['partyType', 'partyId', 'entryDate'] }, { fields: ['docType', 'docId'] }] });

const CashAccount = define('CashAccount', 'cash_accounts', {
  warehouseId: T.fk(),
  name: T.str(80, false),
  type: T.enum(['cash', 'bank'], 'cash'),
  bankName: T.str(80), accountNo: T.str(40),
  openingBalance: T.money(),
  isDefault: T.bool(false),
  isActive: T.bool(true),
});

const CashBook = define('CashBook', 'cash_book', {
  warehouseId: T.fk(),
  cashAccountId: T.fk(),
  entryDate: T.date(false),
  direction: T.enum(['in', 'out']),
  amount: T.money(),
  refType: T.enum(['receipt', 'receipt_reverse', 'supplier_payment', 'payment_reverse', 'expense', 'refund', 'opening', 'adjustment']),
  refId: T.fk(true), refNo: T.str(30),
  narration: T.str(255),
  userId: T.fk(true),
}, { updatedAt: false, indexes: [{ fields: ['warehouseId', 'cashAccountId', 'entryDate'] }] });

const ExpenseCategory = define('ExpenseCategory', 'expense_categories', {
  name: { ...T.str(80, false), unique: true },
  nature: T.enum(['direct', 'indirect'], 'indirect'),
  isSystem: T.bool(false),
});

const Approval = define('Approval', 'approvals', {
  warehouseId: T.fk(true),
  type: T.enum(['po', 'discount', 'credit_override', 'below_cost', 'stock_adjust', 'stock_count', 'transfer_loss',
    'pbill_mismatch', 'expense', 'sale_cancel', 'purchase_return', 'sale_return']),
  refType: T.str(30), refId: T.fk(true),
  requestedBy: T.fk(), requestedAt: T.date(false),
  amount: { type: DataTypes.DECIMAL(14, 2), allowNull: true },
  details: T.json('details'),
  requiredLimitKey: T.str(60),
  status: T.enum(['pending', 'approved', 'rejected', 'used'], 'pending'),
  decidedBy: T.fk(true), decidedAt: T.date(), comment: T.str(255),
}, { indexes: [{ fields: ['warehouseId', 'status'] }] });

const PrintPreference = define('PrintPreference', 'print_preferences', {
  userId: T.fk(true), warehouseId: T.fk(true),
  docType: T.str(20, false),
  layout: T.enum(['thermal80', 'a5', 'a4'], 'a4'),
  copies: T.int(1),
});

module.exports = { PartyLedger, CashAccount, CashBook, ExpenseCategory, Approval, PrintPreference };
