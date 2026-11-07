// Removes the demo items created by migration 004 (only if they were never used).
require('dotenv').config();
const { sequelize, Product, ProductVariant, VariantUnit, VariantPrice, WarehouseStock, StockMovement } = require('../models');

(async () => {
  const products = await Product.findAll({ where: { isSample: true }, include: [{ model: ProductVariant, as: 'Variants' }] });
  const variantIds = products.flatMap(p => p.Variants.map(v => v.id));
  const used = variantIds.length ? await StockMovement.count({ where: { variantId: variantIds } }) : 0;
  if (used) {
    console.error(`Sample items have ${used} stock movements; deactivate them instead of deleting.`);
    await Product.update({ isActive: false }, { where: { isSample: true } });
  } else {
    await sequelize.transaction(async (t) => {
      await VariantPrice.destroy({ where: { variantId: variantIds }, transaction: t });
      await VariantUnit.destroy({ where: { variantId: variantIds }, transaction: t });
      await WarehouseStock.destroy({ where: { variantId: variantIds }, transaction: t });
      await ProductVariant.destroy({ where: { id: variantIds }, transaction: t });
      await Product.destroy({ where: { isSample: true }, transaction: t });
    });
    console.log(`Removed ${products.length} sample items.`);
  }
  await sequelize.close();
})().catch(e => { console.error(e); process.exit(1); });
