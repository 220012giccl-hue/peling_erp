const express = require('express');
const { Product } = require('../models');

// Public router – no authentication middleware
const router = express.Router();

// GET /api/public/products – list all products
router.get('/products', async (req, res) => {
  try {
    // Only fields a customer may see (no cost price).
    const products = await Product.findAll({ attributes: ['id', 'name', 'sku', 'price', 'stock', 'categoryId'] });
    res.json(products);
  } catch (err) {
    console.error('Public products error:', err);
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
