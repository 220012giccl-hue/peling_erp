// Route helpers used by the multi-warehouse routes.
const { sequelize } = require('../models');

const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });

// Wraps an async handler: thrown errors become JSON responses with their status.
const handle = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (err) {
    if (res.headersSent) return;
    let status = err.status || 500;
    let message = err.message;
    if (err.name === 'SequelizeUniqueConstraintError') { status = 400; message = duplicateMessage(err); }
    if (err.name === 'SequelizeValidationError') { status = 400; message = err.errors.map(e => e.message).join(', '); }
    if (status >= 500) console.error(err);
    const body = { message };
    if (err.code) body.code = err.code;
    if (err.approvalId) body.approvalId = err.approvalId;
    if (err.approvalType) body.approvalType = err.approvalType;
    res.status(status).json(body);
  }
};

// Runs fn inside a transaction.
// "Barcode "123" is already used. Enter a different one." instead of a bare database error.
const FIELD_LABELS = { sku: 'Item code (SKU)', barcode: 'Barcode', code: 'Code', docNo: 'Document number', email: 'Email', phone: 'Phone number',
  username: 'Username', cnic: 'CNIC', name: 'Name', supplierBillNo: 'Supplier bill no.', employeeId: 'Employee ID' };
function duplicateMessage(err) {
  const e = (err.errors || [])[0] || {};
  const field = e.path || Object.keys(err.fields || {})[0] || '';
  const value = e.value ?? (err.fields || {})[field];
  const label = FIELD_LABELS[field] || (field ? field.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()) : 'This value');
  return `${label}${value !== undefined && value !== null && value !== '' ? ` "${value}"` : ''} is already used. Enter a different one.`;
}

const tx = (fn) => sequelize.transaction(fn);

// The warehouse a write must happen in (a specific one, never "all").
function writeWarehouse(req) {
  if (!req.scope?.warehouseId) throw fail('Select a warehouse first (not "All warehouses")');
  return req.scope.warehouseId;
}

// where-clause for lists in the current scope.
function scopeWhere(req, field = 'warehouseId') {
  if (req.scope?.warehouseId) return { [field]: req.scope.warehouseId };
  if (req.scope?.warehouseIds) return { [field]: req.scope.warehouseIds };
  return {};
}

const COST_KEYS = ['purchasePrice', 'avgCost', 'unitCost', 'unitCostPcs', 'costPrice', 'lastPurchaseCost', 'costTotal', 'stockValue', 'lineValue', 'totalValue', 'diffValue'];
const PROFIT_KEYS = ['profit', 'margin', 'marginPercent', 'grossProfit', 'realisedProfit', 'bookedProfit'];

// Removes cost/profit fields the user may not see (cost.view / profit.view).
function protect(req, data) {
  const rights = req.rights?.permissions;
  const canCost = req.user?.isOwner || rights?.has('cost.view');
  const canProfit = req.user?.isOwner || rights?.has('profit.view');
  if (canCost && canProfit) return data;
  const strip = (v) => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      const obj = typeof v.toJSON === 'function' ? v.toJSON() : v;
      const out = {};
      for (const [k, val] of Object.entries(obj)) {
        if (!canCost && COST_KEYS.includes(k)) continue;
        if (!canProfit && PROFIT_KEYS.includes(k)) continue;
        out[k] = strip(val);
      }
      return out;
    }
    return v;
  };
  return strip(data);
}

const page = (req, max = 200) => ({
  limit: Math.min(parseInt(req.query.limit, 10) || 50, max),
  offset: Math.max(parseInt(req.query.offset, 10) || 0, 0),
});

module.exports = { fail, handle, tx, writeWarehouse, scopeWhere, protect, page };
