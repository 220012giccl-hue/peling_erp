const { AuditLog } = require('../models');

const SECRET_FIELDS = ['passwordHash', 'password', 'newPassword', 'currentPassword', 'tempPassword', 'portalPasswordHash', 'resetCodeHash', 'otp'];

function clean(value) {
  if (!value || typeof value !== 'object') return value;
  const out = Array.isArray(value) ? [] : {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_FIELDS.includes(k) ? '***' : (v && typeof v === 'object' && !(v instanceof Date) ? clean(v) : v);
  }
  return out;
}

// Writes one audit row. Never throws: an audit failure must not break the action.
async function log(req, { module, action, recordType, recordId, oldValue, newValue, warehouseId }, transaction) {
  try {
    await AuditLog.create({
      userId: req.user?.id || null,
      action,
      module,
      recordType: recordType || null,
      recordId: recordId ? String(recordId) : null,
      oldValue: oldValue === undefined ? null : JSON.stringify(clean(oldValue)),
      newValue: newValue === undefined ? null : JSON.stringify(clean(newValue)),
      warehouseId: warehouseId || req.scope?.warehouseId || null,
      ip: req.ip,
    }, { transaction });
  } catch (err) {
    console.error('Audit log failed:', err.message);
  }
}

module.exports = { log, clean };
