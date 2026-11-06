const express = require('express');
const { Supplier } = require('../models');
const { auth, roleCheck } = require('../middleware/auth');
const audit = require('../middleware/audit');
const router = express.Router();

// Get all suppliers
router.get('/', auth, async (req, res) => {
  try {
    const suppliers = await Supplier.findAll();
    res.json(suppliers);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// Add supplier
router.post('/', auth, roleCheck(['admin', 'manager', 'inventory']), audit('suppliers'), async (req, res) => {
  try {
    const supplier = await Supplier.create(req.body);
    res.status(201).json(supplier);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Edit supplier
router.put('/:id', auth, roleCheck(['admin', 'manager', 'inventory']), audit('suppliers'), async (req, res) => {
  try {
    const supplier = await Supplier.findByPk(req.params.id);
    if (!supplier) return res.status(404).json({ message: 'Supplier not found' });

    await supplier.update(req.body);
    res.json(supplier);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Old purchase-order endpoints, replaced by /api/purchase.
router.all('/orders*', (req, res) => {
  res.status(410).json({ message: 'Replaced by /api/purchase (multi-warehouse purchase module)' });
});

module.exports = router;
