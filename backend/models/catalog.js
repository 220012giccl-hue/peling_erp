// Catalog for PVC paneling + hardware: units, tax rates, brands, product sizes (variants),
// box/piece units per size, and common/branch prices. Database-Schema.md §4.
const { T, define, DataTypes } = require('./_define');

const Unit = define('Unit', 'units', {
  code: { ...T.str(10, false), unique: true }, // pcs, box, pkt ...
  name: T.str(40, false),
  allowsDecimal: T.bool(false),
}, { timestamps: false });

const TaxRate = define('TaxRate', 'tax_rates', {
  name: T.str(50, false),
  percent: T.pct(),
  isDefault: T.bool(false),
  isActive: T.bool(true),
});

const Brand = define('Brand', 'brands', {
  name: { ...T.str(100, false), unique: true },
  isActive: T.bool(true),
});

const ProductVariant = define('ProductVariant', 'product_variants', {
  productId: T.fk(),
  sku: { ...T.str(40, false), unique: true },
  barcode: { ...T.str(60), unique: true },
  sizeLabel: T.str(60), // "10 ft × 8 in"
  lengthValue: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  lengthUnit: { type: DataTypes.ENUM('mm', 'cm', 'in', 'ft', 'm'), allowNull: true },
  widthValue: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  widthUnit: { type: DataTypes.ENUM('mm', 'cm', 'in', 'ft', 'm'), allowNull: true },
  thicknessMm: { type: DataTypes.DECIMAL(6, 2), allowNull: true },
  areaSqftPerPc: { type: DataTypes.DECIMAL(10, 3), allowNull: true },
  minStock: T.qty(),
  reorderQty: T.qty(),
  purchasePrice: { type: DataTypes.DECIMAL(14, 2), allowNull: true }, // typed on the item form, per piece
  isActive: T.bool(true),
});

const VariantUnit = define('VariantUnit', 'variant_units', {
  variantId: T.fk(),
  unitId: T.fk(),
  factor: { type: DataTypes.DECIMAL(12, 3), allowNull: false, defaultValue: 1 }, // pieces in this unit
  barcode: { ...T.str(60), unique: true },
  isBase: T.bool(false),
  isPurchaseDefault: T.bool(false),
  isRetailDefault: T.bool(false),
  isWholesaleDefault: T.bool(false),
}, { indexes: [{ unique: true, fields: ['variantId', 'unitId'] }] });

const VariantPrice = define('VariantPrice', 'variant_prices', {
  variantId: T.fk(),
  unitId: T.fk(),
  priceType: T.enum(['retail', 'wholesale']),
  warehouseId: T.fk(true), // NULL = common price
  price: T.money(),
  minQty: T.qty(1),
  effectiveFrom: T.date(false),
  effectiveTo: T.date(true), // NULL = current
  setBy: T.fk(true),
}, { indexes: [{ name: 'variant_prices_lookup', fields: ['variantId', 'unitId', 'priceType', 'warehouseId', 'effectiveFrom'] }] });

module.exports = { Unit, TaxRate, Brand, ProductVariant, VariantUnit, VariantPrice };
