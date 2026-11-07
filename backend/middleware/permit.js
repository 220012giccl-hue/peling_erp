// permit('code') - allows the request when the user holds the right in the
// current warehouse scope (req.scope from warehouseScope), or globally if there is no scope.
// permit.any(['a', 'b']) - allows when the user holds at least one of them.
const permissionService = require('../services/permissionService');

function check(codes, mode) {
  return async (req, res, next) => {
    try {
      if (!req.user || req.user.isCustomer) return res.status(403).json({ message: 'Access denied' });
      const warehouseId = req.scope ? req.scope.warehouseId : null;
      const eff = await permissionService.getEffective(req.user, warehouseId);
      const ok = mode === 'any' ? codes.some(c => eff.permissions.has(c)) : codes.every(c => eff.permissions.has(c));
      if (!ok) {
        return res.status(403).json({ message: 'You do not have permission for this action', required: codes });
      }
      req.rights = eff;
      next();
    } catch (err) {
      res.status(500).json({ message: err.message });
    }
  };
}

const permit = (...codes) => check(codes.flat(), 'all');
permit.any = (codes) => check(codes, 'any');

module.exports = permit;
