// Stock per warehouse, every movement, adjustments and counts. Database-Schema.md §5.
const { T, define, docFields, docIndexes, DataTypes } = require('./_define');

const WarehouseStock = define('WarehouseStock', 'warehouse_stock', {
  warehouseId: T.fk(),
  variantId: T.fk(),
  qty: T.qty(),
  reservedQty: T.qty(),
  inTransitQty: T.qty(),
  avgCost: T.cost(),
  lastPurchaseCost: T.cost(),
  minStock: { type: DataTypes.DECIMAL(14, 3), allowNull: true },
  reorderQty: { type: DataTypes.DECIMAL(14, 3), allowNull: true },
  binLocation: T.str(40),
}, { indexes: [{ unique: true, fields: ['warehouseId', 'variantId'] }] });

const MOVEMENT_TYPES = ['opening', 'grn', 'purchase_return', 'sale', 'sale_cancel', 'sale_return',
  'transfer_out', 'transfer_in', 'transfer_loss', 'adjustment', 'stock_count', 'shop_delivery', 'shop_delivery_return'];

const StockMovement = define('StockMovement', 'stock_movements', {
  warehouseId: T.fk(),
  variantId: T.fk(),
  movedAt: T.date(false),
  qtyIn: T.qty(),
  qtyOut: T.qty(),
  unitCost: T.cost(),
  balanceAfter: T.qty(),
  avgCostAfter: T.cost(),
  refType: T.enum(MOVEMENT_TYPES),
  refId: T.fk(),
  refNo: T.str(30),
  userId: T.fk(true),
}, {
  updatedAt: false,
  indexes: [{ fields: ['warehouseId', 'variantId', 'movedAt'] }, { fields: ['refType', 'refId'] }],
});

const StockAdjustment = define('StockAdjustment', 'stock_adjustments', {
  ...docFields(),
  date: T.date(false),
  reason: T.enum(['opening', 'damage', 'breakage', 'lost', 'found', 'correction', 'other']),
  notes: T.text(),
  status: T.enum(['pending_approval', 'approved', 'rejected', 'cancelled'], 'pending_approval'),
  totalValue: T.money(),
  // 'physical': lines carry system qty and the physically counted qty; the difference is the adjustment.
  mode: { type: DataTypes.STRING(10), allowNull: true },
  gainValue: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 }, // value of pieces found (at purchase cost)
  lossValue: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 }, // value of pieces missing
  approvedBy: T.fk(true),
  approvedAt: T.date(),
}, { indexes: docIndexes() });

const StockAdjustmentItem = define('StockAdjustmentItem', 'stock_adjustment_items', {
  adjustmentId: T.fk(),
  variantId: T.fk(),
  unitId: T.fk(),
  factor: { type: DataTypes.DECIMAL(12, 3), allowNull: false, defaultValue: 1 },
  qty: { type: DataTypes.DECIMAL(14, 3), allowNull: false }, // + adds, - removes (in unit)
  qtyPcs: { type: DataTypes.DECIMAL(14, 3), allowNull: false },
  unitCost: T.cost(),
  lineValue: T.money(),
  systemQty: { type: DataTypes.DECIMAL(14, 3), allowNull: true }, // pcs in the system when entered (physical mode)
  physicalQty: { type: DataTypes.DECIMAL(14, 3), allowNull: true }, // pcs counted
  diffValue: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 }, // + gain / - loss
  lineReason: { type: DataTypes.STRING(255), allowNull: true },
}, { timestamps: false });

const StockCount = define('StockCount', 'stock_counts', {
  ...docFields(),
  date: T.date(false),
  notes: T.text(),
  status: T.enum(['draft', 'pending_approval', 'approved', 'cancelled'], 'pending_approval'),
  approvedBy: T.fk(true),
  approvedAt: T.date(),
}, { indexes: docIndexes() });

const StockCountItem = define('StockCountItem', 'stock_count_items', {
  countId: T.fk(),
  variantId: T.fk(),
  systemQty: T.qty(),
  countedQty: T.qty(),
  diffQty: { type: DataTypes.DECIMAL(14, 3), allowNull: false, defaultValue: 0 },
  unitCost: T.cost(),
  diffValue: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
}, { timestamps: false });

module.exports = { WarehouseStock, StockMovement, StockAdjustment, StockAdjustmentItem, StockCount, StockCountItem, MOVEMENT_TYPES };
