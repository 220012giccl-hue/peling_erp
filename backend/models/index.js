const sequelize = require('../config/database');
const User = require('./User');
const Category = require('./Category');
const Product = require('./Product');
const ProductVariation = require('./ProductVariation');
const Customer = require('./Customer');
const Sale = require('./Sale');
const SaleItem = require('./SaleItem');
const Employee = require('./Employee');
const Expense = require('./Expense');
const SalesSession = require('./SalesSession');
const Ride = require('./Ride');
const Bid = require('./Bid');
const Rating = require('./Rating');
const StockLog = require('./StockLog');
const Department = require('./Department');
const Designation = require('./Designation');
const WorkShift = require('./WorkShift');
const Attendance = require('./Attendance');
const Leave = require('./Leave');
const LeaveBalance = require('./LeaveBalance');
const PayrollRun = require('./PayrollRun');
const Payslip = require('./Payslip');
const Return = require('./Return');
const ReturnItem = require('./ReturnItem');

const Supplier = require('./Supplier');
const AuditLog = require('./AuditLog');
const LoyaltyTransaction = require('./LoyaltyTransaction');
const SalaryAdvance = require('./SalaryAdvance');
const DocumentVault = require('./DocumentVault');

// Multi-warehouse & RBAC
const Warehouse = require('./Warehouse');
const Role = require('./Role');
const Permission = require('./Permission');
const RolePermission = require('./RolePermission');
const RoleLimit = require('./RoleLimit');
const UserWarehouseRole = require('./UserWarehouseRole');
const UserPermissionOverride = require('./UserPermissionOverride');
const UserSession = require('./UserSession');
const Setting = require('./Setting');
const DocSequence = require('./DocSequence');
const BusinessProfile = require('./BusinessProfile');

Role.belongsToMany(Permission, { through: RolePermission, foreignKey: 'roleId', otherKey: 'permissionId' });
Permission.belongsToMany(Role, { through: RolePermission, foreignKey: 'permissionId', otherKey: 'roleId' });
Role.hasMany(RoleLimit, { foreignKey: 'roleId', onDelete: 'CASCADE' });
RoleLimit.belongsTo(Role, { foreignKey: 'roleId' });
RoleLimit.belongsTo(Warehouse, { foreignKey: 'warehouseId' });

User.hasMany(UserWarehouseRole, { as: 'WarehouseRoles', foreignKey: 'userId', onDelete: 'CASCADE' });
UserWarehouseRole.belongsTo(User, { foreignKey: 'userId' });
UserWarehouseRole.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
UserWarehouseRole.belongsTo(Role, { foreignKey: 'roleId' });
Role.hasMany(UserWarehouseRole, { foreignKey: 'roleId' });

User.hasMany(UserPermissionOverride, { as: 'Overrides', foreignKey: 'userId', onDelete: 'CASCADE' });
UserPermissionOverride.belongsTo(Permission, { foreignKey: 'permissionId' });
UserPermissionOverride.belongsTo(Warehouse, { foreignKey: 'warehouseId' });

User.hasMany(UserSession, { foreignKey: 'userId', onDelete: 'CASCADE' });
UserSession.belongsTo(User, { foreignKey: 'userId' });

Warehouse.belongsTo(User, { as: 'Head', foreignKey: 'headUserId', constraints: false });
User.belongsTo(Warehouse, { as: 'DefaultWarehouse', foreignKey: 'defaultWarehouseId', constraints: false });
Warehouse.hasMany(DocSequence, { foreignKey: 'warehouseId' });
DocSequence.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
Warehouse.hasMany(Setting, { foreignKey: 'warehouseId' });

// Inventory Associations
Category.hasMany(Product, { foreignKey: 'categoryId' });
Product.belongsTo(Category, { foreignKey: 'categoryId' });

Product.hasMany(StockLog, { foreignKey: 'productId' });
StockLog.belongsTo(Product, { foreignKey: 'productId' });

Product.hasMany(ProductVariation, { as: 'Variations', foreignKey: 'productId' });
ProductVariation.belongsTo(Product, { foreignKey: 'productId' });

User.hasMany(StockLog, { foreignKey: 'userId', onDelete: 'RESTRICT', onUpdate: 'CASCADE' });
StockLog.belongsTo(User, { foreignKey: 'userId' });

// Sales Associations
Customer.hasMany(Sale, { foreignKey: 'customerId', onDelete: 'RESTRICT' });
Sale.belongsTo(Customer, { foreignKey: 'customerId' });



Sale.hasMany(SaleItem, { as: 'Items', foreignKey: 'saleId' });
SaleItem.belongsTo(Sale, { foreignKey: 'saleId' });

Product.hasMany(SaleItem, { foreignKey: 'productId', onDelete: 'RESTRICT' });
SaleItem.belongsTo(Product, { foreignKey: 'productId' });

// Return Associations
Sale.hasMany(Return, { foreignKey: 'saleId' });
Return.belongsTo(Sale, { foreignKey: 'saleId' });

Customer.hasMany(Return, { foreignKey: 'customerId' });
Return.belongsTo(Customer, { foreignKey: 'customerId' });

User.hasMany(Return, { foreignKey: 'userId' });
Return.belongsTo(User, { foreignKey: 'userId' });

Return.hasMany(ReturnItem, { as: 'ReturnItems', foreignKey: 'returnId', onDelete: 'CASCADE' });
ReturnItem.belongsTo(Return, { foreignKey: 'returnId' });

Product.hasMany(ReturnItem, { foreignKey: 'productId', onDelete: 'RESTRICT' });
ReturnItem.belongsTo(Product, { foreignKey: 'productId' });

SaleItem.hasMany(ReturnItem, { foreignKey: 'saleItemId', onDelete: 'RESTRICT' });
ReturnItem.belongsTo(SaleItem, { foreignKey: 'saleItemId' });

// User/SalesSession Associations
User.hasMany(SalesSession, { foreignKey: 'userId' });
SalesSession.belongsTo(User, { foreignKey: 'userId' });
User.hasMany(Sale, { foreignKey: 'userId', constraints: false });
Sale.belongsTo(User, { foreignKey: 'userId', constraints: false });



// Ride & Bid Associations
User.hasMany(Ride, { as: 'RiderRides', foreignKey: 'riderId' });
User.hasMany(Ride, { as: 'DriverRides', foreignKey: 'driverId' });
Ride.belongsTo(User, { as: 'Rider', foreignKey: 'riderId' });
Ride.belongsTo(User, { as: 'Driver', foreignKey: 'driverId' });

Ride.hasMany(Bid, { foreignKey: 'rideId' });
Bid.belongsTo(Ride, { foreignKey: 'rideId' });
User.hasMany(Bid, { foreignKey: 'driverId' });
Bid.belongsTo(User, { foreignKey: 'driverId' });

// Employee Associations (Day 6)
Department.hasMany(Employee, { foreignKey: 'departmentId' });
Employee.belongsTo(Department, { foreignKey: 'departmentId' });

Designation.hasMany(Employee, { foreignKey: 'designationId' });
Employee.belongsTo(Designation, { foreignKey: 'designationId' });

User.hasOne(Employee, { foreignKey: 'userId' });
Employee.belongsTo(User, { foreignKey: 'userId' });

// HR Core Associations (Day 7-8)
Employee.hasMany(Attendance, { foreignKey: 'employeeId', onDelete: 'RESTRICT' });
Attendance.belongsTo(Employee, { foreignKey: 'employeeId' });

WorkShift.hasMany(Attendance, { foreignKey: 'workShiftId' });
Attendance.belongsTo(WorkShift, { foreignKey: 'workShiftId' });

Employee.hasMany(Leave, { foreignKey: 'employeeId' });
Leave.belongsTo(Employee, { foreignKey: 'employeeId' });

Employee.hasMany(LeaveBalance, { foreignKey: 'employeeId' });
LeaveBalance.belongsTo(Employee, { foreignKey: 'employeeId' });

// Payroll Associations (Day 9)
PayrollRun.hasMany(Payslip, { foreignKey: 'payrollRunId' });
Payslip.belongsTo(PayrollRun, { foreignKey: 'payrollRunId' });

Employee.hasMany(Payslip, { foreignKey: 'employeeId', onDelete: 'RESTRICT' });
Payslip.belongsTo(Employee, { foreignKey: 'employeeId' });

// User/Expense Associations
User.hasMany(Expense, { foreignKey: 'userId' });
Expense.belongsTo(User, { foreignKey: 'userId' });



// AuditLog Associations
User.hasMany(AuditLog, { foreignKey: 'userId' });
AuditLog.belongsTo(User, { foreignKey: 'userId' });

// Customer Loyalty Associations
Customer.hasMany(LoyaltyTransaction, { foreignKey: 'customerId' });
LoyaltyTransaction.belongsTo(Customer, { foreignKey: 'customerId' });
Sale.hasMany(LoyaltyTransaction, { foreignKey: 'saleId' });
LoyaltyTransaction.belongsTo(Sale, { foreignKey: 'saleId' });


// SalaryAdvance & DocumentVault Associations
Employee.hasMany(SalaryAdvance, { foreignKey: 'employeeId' });
SalaryAdvance.belongsTo(Employee, { foreignKey: 'employeeId' });
Employee.hasMany(DocumentVault, { foreignKey: 'employeeId' });
DocumentVault.belongsTo(Employee, { foreignKey: 'employeeId' });

// ---------------- Catalog, stock, purchase, sales, movement, money ----------------
const catalog = require('./catalog');
const stock = require('./stock');
const purchase = require('./purchase');
const sales = require('./sales');
const movement = require('./movement');
const money = require('./money');
const { Unit, TaxRate, Brand, ProductVariant, VariantUnit, VariantPrice } = catalog;
const { WarehouseStock, StockMovement, StockAdjustment, StockAdjustmentItem, StockCount, StockCountItem } = stock;
const {
  PurchaseOrder, PurchaseOrderItem, GoodsReceipt, GoodsReceiptItem, PurchaseBill, PurchaseBillItem,
  PurchaseReturn, PurchaseReturnItem, SupplierPayment, SupplierPaymentAllocation,
} = purchase;
const {
  Quotation, QuotationItem, SaleOrder, SaleOrderItem, Invoice, InvoiceItem,
  CustomerReceipt, ReceiptAllocation, SaleReturn, SaleReturnItem, CounterSession,
} = sales;
const { StockTransfer, StockTransferItem, GatePass, GatePassItem, GatePassEdit } = movement;
const { PartyLedger, CashAccount, CashBook, ExpenseCategory, Approval, PrintPreference } = money;

const nc = { constraints: false };

// Ledger / cash
PartyLedger.belongsTo(Warehouse, { foreignKey: 'warehouseId', ...nc });
CashBook.belongsTo(Warehouse, { foreignKey: 'warehouseId', ...nc });

// Catalog
Category.hasMany(Category, { as: 'Children', foreignKey: 'parentId', ...nc });
Brand.hasMany(Product, { foreignKey: 'brandId', ...nc });
Product.belongsTo(Brand, { foreignKey: 'brandId', ...nc });
Product.belongsTo(Unit, { as: 'BaseUnit', foreignKey: 'baseUnitId', ...nc });
Product.belongsTo(TaxRate, { foreignKey: 'taxRateId', ...nc });
Product.hasMany(ProductVariant, { as: 'Variants', foreignKey: 'productId' });
ProductVariant.belongsTo(Product, { foreignKey: 'productId' });
ProductVariant.hasMany(VariantUnit, { as: 'Units', foreignKey: 'variantId', onDelete: 'CASCADE' });
VariantUnit.belongsTo(ProductVariant, { foreignKey: 'variantId' });
VariantUnit.belongsTo(Unit, { foreignKey: 'unitId' });
ProductVariant.hasMany(VariantPrice, { as: 'Prices', foreignKey: 'variantId', onDelete: 'CASCADE' });
VariantPrice.belongsTo(ProductVariant, { foreignKey: 'variantId' });
VariantPrice.belongsTo(Unit, { foreignKey: 'unitId' });
VariantPrice.belongsTo(Warehouse, { foreignKey: 'warehouseId', ...nc });

// Stock
ProductVariant.hasMany(WarehouseStock, { as: 'Stocks', foreignKey: 'variantId' });
WarehouseStock.belongsTo(ProductVariant, { foreignKey: 'variantId' });
WarehouseStock.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
StockMovement.belongsTo(ProductVariant, { foreignKey: 'variantId' });
StockMovement.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
StockMovement.belongsTo(User, { foreignKey: 'userId', ...nc });
StockAdjustment.hasMany(StockAdjustmentItem, { as: 'Items', foreignKey: 'adjustmentId', onDelete: 'CASCADE' });
StockAdjustment.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
StockAdjustmentItem.belongsTo(ProductVariant, { foreignKey: 'variantId' });
StockAdjustmentItem.belongsTo(Unit, { foreignKey: 'unitId', ...nc });
StockCount.hasMany(StockCountItem, { as: 'Items', foreignKey: 'countId', onDelete: 'CASCADE' });
StockCount.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
StockCountItem.belongsTo(ProductVariant, { foreignKey: 'variantId' });

// Document helpers
const item = (Header, Line, fk) => {
  Header.hasMany(Line, { as: 'Items', foreignKey: fk, onDelete: 'CASCADE' });
  Line.belongsTo(Header, { foreignKey: fk });
  if (Line.rawAttributes.variantId) Line.belongsTo(ProductVariant, { foreignKey: 'variantId' });
  if (Line.rawAttributes.unitId) Line.belongsTo(Unit, { foreignKey: 'unitId', ...nc });
};
const header = (Model, party) => {
  Model.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
  Model.belongsTo(User, { as: 'Creator', foreignKey: 'createdBy', ...nc });
  if (party) Model.belongsTo(party, { foreignKey: party === Supplier ? 'supplierId' : 'customerId' });
};

// Purchase
item(PurchaseOrder, PurchaseOrderItem, 'purchaseOrderId');
item(GoodsReceipt, GoodsReceiptItem, 'goodsReceiptId');
item(PurchaseBill, PurchaseBillItem, 'purchaseBillId');
item(PurchaseReturn, PurchaseReturnItem, 'purchaseReturnId');
PurchaseReturn.belongsTo(PurchaseBill, { foreignKey: 'purchaseBillId', as: 'Bill', constraints: false });
[PurchaseOrder, GoodsReceipt, PurchaseBill, PurchaseReturn, SupplierPayment].forEach(m => header(m, Supplier));
PurchaseOrder.belongsTo(Warehouse, { as: 'DeliveryWarehouse', foreignKey: 'deliveryWarehouseId', ...nc });
GoodsReceipt.belongsTo(PurchaseOrder, { foreignKey: 'purchaseOrderId', ...nc });
SupplierPayment.hasMany(SupplierPaymentAllocation, { as: 'Allocations', foreignKey: 'supplierPaymentId', onDelete: 'CASCADE' });
SupplierPaymentAllocation.belongsTo(PurchaseBill, { foreignKey: 'purchaseBillId' });
SupplierPayment.belongsTo(CashAccount, { foreignKey: 'cashAccountId', ...nc });

// Sales
item(Quotation, QuotationItem, 'quotationId');
item(SaleOrder, SaleOrderItem, 'saleOrderId');
item(Invoice, InvoiceItem, 'invoiceId');
item(SaleReturn, SaleReturnItem, 'saleReturnId');
[Quotation, SaleOrder, Invoice, CustomerReceipt, SaleReturn].forEach(m => header(m, Customer));
Invoice.belongsTo(User, { as: 'Salesman', foreignKey: 'salesmanUserId', ...nc });
SaleReturn.belongsTo(Invoice, { foreignKey: 'invoiceId', ...nc });
CustomerReceipt.hasMany(ReceiptAllocation, { as: 'Allocations', foreignKey: 'receiptId', onDelete: 'CASCADE' });
ReceiptAllocation.belongsTo(Invoice, { foreignKey: 'invoiceId' });
ReceiptAllocation.belongsTo(CustomerReceipt, { foreignKey: 'receiptId' });
Invoice.hasMany(ReceiptAllocation, { as: 'Allocations', foreignKey: 'invoiceId' });
CustomerReceipt.belongsTo(CashAccount, { foreignKey: 'cashAccountId', ...nc });
CounterSession.belongsTo(User, { foreignKey: 'userId', ...nc });
CounterSession.belongsTo(Warehouse, { foreignKey: 'warehouseId' });

// Movement
item(StockTransfer, StockTransferItem, 'transferId');
StockTransfer.belongsTo(Warehouse, { as: 'FromWarehouse', foreignKey: 'warehouseId' });
StockTransfer.belongsTo(Warehouse, { as: 'ToWarehouse', foreignKey: 'toWarehouseId' });
StockTransfer.belongsTo(User, { as: 'Creator', foreignKey: 'createdBy', ...nc });
item(GatePass, GatePassItem, 'gatePassId');
GatePass.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
GatePass.belongsTo(User, { as: 'Issuer', foreignKey: 'issuedBy', ...nc });
GatePass.belongsTo(User, { as: 'Verifier', foreignKey: 'verifiedBy', ...nc });
GatePass.belongsTo(Invoice, { as: 'BilledInvoice', foreignKey: 'billedInvoiceId', ...nc });
PurchaseBill.belongsTo(PurchaseOrder, { as: 'Order', foreignKey: 'purchaseOrderId', ...nc });
GatePassEdit.belongsTo(User, { foreignKey: 'userId', ...nc });
GatePassEdit.belongsTo(Warehouse, { foreignKey: 'warehouseId', ...nc });

// Money
CashAccount.belongsTo(Warehouse, { foreignKey: 'warehouseId' });
CashBook.belongsTo(CashAccount, { foreignKey: 'cashAccountId' });
CashBook.belongsTo(User, { foreignKey: 'userId', ...nc });
Expense.belongsTo(ExpenseCategory, { foreignKey: 'categoryId', ...nc });
Expense.belongsTo(Warehouse, { foreignKey: 'warehouseId', ...nc });
Expense.belongsTo(CashAccount, { foreignKey: 'cashAccountId', ...nc });
Approval.belongsTo(User, { as: 'Requester', foreignKey: 'requestedBy', ...nc });
Approval.belongsTo(User, { as: 'Decider', foreignKey: 'decidedBy', ...nc });
Approval.belongsTo(Warehouse, { foreignKey: 'warehouseId', ...nc });

// Global Hook to convert empty strings to NULL
sequelize.addHook('beforeValidate', (instance) => {
  if (instance && instance.dataValues) {
    for (const key of Object.keys(instance.dataValues)) {
      if (instance.dataValues[key] === '') {
        instance.setDataValue(key, null);
      }
    }
  }
});

module.exports = {
  sequelize,
  User,
  Category,
  Product,
  ProductVariation,
  Customer,
  Sale,
  SaleItem,
  Employee,
  Expense,
  SalesSession,
  Ride,
  Bid,
  Rating,
  StockLog,
  Department,
  Designation,
  WorkShift,
  Attendance,
  Leave,
  LeaveBalance,
  PayrollRun,
  Payslip,
  Return,
  ReturnItem,

  Supplier,
  AuditLog,
  LoyaltyTransaction,
  SalaryAdvance,
  DocumentVault,
  Warehouse,
  Role,
  Permission,
  RolePermission,
  RoleLimit,
  UserWarehouseRole,
  UserPermissionOverride,
  UserSession,
  Setting,
  DocSequence,
  BusinessProfile,
  ...catalog,
  ...stock,
  ...purchase,
  ...sales,
  ...movement,
  ...money,
};
