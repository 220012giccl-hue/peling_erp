// Starting data for PVC paneling + hardware (Multi-Warehouse-Plan §11.3).
// Sample items are marked isSample and carry demo prices only; remove them with
// `node scripts/remove-samples.js` before go-live. Safe to re-run.
const UNITS = [
  ['pcs', 'Piece', false], ['box', 'Box', false], ['pkt', 'Packet', false], ['set', 'Bundle / set', false], ['dzn', 'Dozen', false],
  ['roll', 'Roll', false], ['ft', 'Foot', true], ['m', 'Metre', true], ['kg', 'Kilogram', true], ['ltr', 'Litre', true], ['tube', 'Tube', false],
];
const EXPENSE_CATEGORIES = [
  ['Purchase freight', 'direct'], ['Loading / labour', 'direct'], ['Rent', 'indirect'], ['Salary', 'indirect'], ['Electricity', 'indirect'],
  ['Fuel', 'indirect'], ['Repair', 'indirect'], ['Other', 'indirect'],
];
const CATEGORIES = {
  paneling: { 'PVC Wall Panels': ['Plain', 'Wood grain', 'Marble', '3D'], 'PVC Ceiling Panels': ['Plain', 'Designer'],
    'WPC / Fluted Panels': ['Indoor fluted', 'Louvers'], 'UV Marble Sheets': ['Gloss', 'Matte'],
    'Profiles & Trims': ['L-angle', 'Corner', 'End cap', 'J-trim', 'Skirting', 'Moulding'] },
  hardware: { Fixing: ['Screws', 'Wall plugs', 'Nails', 'Clips'], 'Adhesives & Sealants': ['Silicone', 'Panel adhesive', 'Glue'],
    Framing: ['Aluminium / GI channels', 'Wooden battens'], Tools: ['Cutters', 'Blades', 'Drill bits', 'Measuring tape'],
    'Lighting & accessories': ['Spot lights', 'Strip light profiles'] },
};

// [name, itemType, category, design, variants: [length, lUnit, width, wUnit, packUnit, perPack, retailPc, wholesalePack, costPc]]
const SAMPLES = [
  ['PVC Wall Panel - Walnut', 'paneling', 'PVC Wall Panels', 'Walnut', [[10, 'ft', 8, 'in', 'box', 10, 950, 8800, 720], [12, 'ft', 10, 'in', 'box', 8, 1350, 10000, 1020]]],
  ['PVC Ceiling Panel - White', 'paneling', 'PVC Ceiling Panels', 'White', [[10, 'ft', 10, 'in', 'box', 10, 800, 7400, 600]]],
  ['WPC Fluted Panel - Teak', 'paneling', 'WPC / Fluted Panels', 'Teak', [[9.5, 'ft', 6, 'in', 'box', 6, 1650, 9300, 1250]]],
  ['UV Marble Sheet - Carrara', 'paneling', 'UV Marble Sheets', 'Carrara', [[8, 'ft', 4, 'ft', null, 1, 6500, null, 5000]]],
  ['L-Angle Profile - White', 'paneling', 'Profiles & Trims', 'White', [[10, 'ft', null, null, 'set', 20, 180, 3200, 120]]],
  ['Self-drilling Screw', 'hardware', 'Fixing', null, [[1, 'in', null, null, 'pkt', 100, 4, 330, 2.5], [1.5, 'in', null, null, 'pkt', 100, 5, 420, 3.2], [2, 'in', null, null, 'pkt', 100, 6, 500, 4]]],
  ['Wall Plug 6 mm', 'hardware', 'Fixing', null, [[null, null, null, null, 'pkt', 100, 2, 160, 1.2]]],
  ['Silicone Sealant - Clear 300 ml', 'hardware', 'Adhesives & Sealants', 'Clear', [[null, null, null, null, 'box', 24, 650, 14400, 480]]],
  ['Panel Adhesive 1 kg', 'hardware', 'Adhesives & Sealants', null, [[null, null, null, null, null, 1, 1200, null, 900]]],
];

module.exports = {
  async up() {
    const m = require('../models');
    const catalogService = require('../services/catalogService');
    const { sequelize } = m;

    await sequelize.transaction(async (t) => {
      for (const [code, name, allowsDecimal] of UNITS) await m.Unit.findOrCreate({ where: { code }, defaults: { code, name, allowsDecimal }, transaction: t });
      if (!(await m.TaxRate.count({ transaction: t }))) {
        await m.TaxRate.create({ name: 'No tax', percent: 0, isDefault: true }, { transaction: t });
        await m.TaxRate.create({ name: 'Sales tax 18%', percent: 18, isDefault: false }, { transaction: t });
      }
      for (const [name, nature] of EXPENSE_CATEGORIES) await m.ExpenseCategory.findOrCreate({ where: { name }, defaults: { name, nature, isSystem: true }, transaction: t });
      for (const [itemType, groups] of Object.entries(CATEGORIES)) {
        let order = 0;
        for (const [parent, children] of Object.entries(groups)) {
          const [p] = await m.Category.findOrCreate({ where: { name: parent, parentId: null }, defaults: { name: parent, itemType, storeType: 'department', sortOrder: order++ }, transaction: t });
          for (const [i, child] of children.entries()) {
            await m.Category.findOrCreate({ where: { name: child, parentId: p.id }, defaults: { name: child, parentId: p.id, itemType, storeType: 'department', sortOrder: i }, transaction: t });
          }
        }
      }
      await m.Customer.update({ isWalkIn: true }, { where: { name: 'Walk-in Customer' }, transaction: t });
      for (const w of await m.Warehouse.findAll({ transaction: t })) {
        await m.CashAccount.findOrCreate({ where: { warehouseId: w.id, type: 'cash', isDefault: true }, defaults: { warehouseId: w.id, name: 'Cash in hand', type: 'cash', isDefault: true }, transaction: t });
      }

      if (process.env.SEED_SAMPLES === '0' || (await m.Product.count({ where: { isSample: true }, transaction: t }))) return;
      const owner = await m.User.findOne({ where: { isOwner: true }, transaction: t });
      for (const [name, itemType, catName, design, variants] of SAMPLES) {
        const cat = await m.Category.findOne({ where: { name: catName }, transaction: t });
        await catalogService.createProduct({
          name, itemType, categoryId: cat?.id, designName: design, isSample: true,
          variants: variants.map(([l, lu, w, wu, pack, per, retailPc, wholesalePack]) => ({
            lengthValue: l, lengthUnit: lu, widthValue: w, widthUnit: wu,
            units: pack ? [{ unitCode: pack, factor: per }] : [],
            prices: [
              { unitCode: 'pcs', priceType: 'retail', price: retailPc },
              ...(pack ? [{ unitCode: pack, priceType: 'retail', price: Math.round(retailPc * per) }, { unitCode: pack, priceType: 'wholesale', price: wholesalePack }] : []),
            ],
            minStock: pack ? per * 2 : 5,
          })),
        }, owner?.id, t);
      }
    });
  },
  async down() {},
};
