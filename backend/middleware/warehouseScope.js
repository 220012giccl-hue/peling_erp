// Resolves which warehouse a request works in (header X-Warehouse-Id or ?warehouse=).
// Sets req.scope = { warehouseId, warehouseIds }:
//   warehouseId  - the selected warehouse, or null when viewing "all"
//   warehouseIds - warehouses the user may see (null = every warehouse)
const { Warehouse } = require('../models');
const permissionService = require('../services/permissionService');

const warehouseScope = async (req, res, next) => {
  try {
    if (req.user?.isCustomer) return res.status(403).json({ message: 'Access denied' });

    const accessible = await permissionService.accessibleWarehouseIds(req.user);
    const requested = req.header('X-Warehouse-Id') || req.query.warehouse || null;

    if (requested === 'all' || (!requested && accessible === null && !req.user.defaultWarehouseId)) {
      if (accessible !== null) {
        return res.status(403).json({ message: 'You do not have access to all warehouses' });
      }
      req.scope = { warehouseId: null, warehouseIds: null };
      return next();
    }

    const warehouseId = requested || req.user.defaultWarehouseId || accessible?.[0];
    if (!warehouseId) return res.status(403).json({ message: 'No warehouse assigned to your account' });
    if (accessible !== null && !accessible.includes(warehouseId)) {
      return res.status(403).json({ message: 'You do not have access to this warehouse' });
    }

    const warehouse = await Warehouse.findByPk(warehouseId, { attributes: ['id', 'isActive'] });
    if (!warehouse) return res.status(404).json({ message: 'Warehouse not found' });

    req.scope = { warehouseId, warehouseIds: accessible === null ? null : [warehouseId] };
    next();
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

module.exports = warehouseScope;
