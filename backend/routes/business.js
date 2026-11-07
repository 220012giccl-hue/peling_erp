// Business profile (name, NTN/STRN for invoices), settings and print preferences.
const express = require('express');
const { Op } = require('sequelize');
const { BusinessProfile, Setting, PrintPreference } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const { handle, fail } = require('../utils/http');
const router = express.Router();

// Name and logo for the login page (no login needed).
router.get('/public', handle(async () => {
  const p = await BusinessProfile.findOne({ attributes: ['name', 'logoUrl'] });
  return p || { name: 'ERP' };
}));

router.use(auth, warehouseScope);

const SETTING_DEFAULTS = {
  'gatepass.purchaseRequired': false,
  'credit.overdueAction': 'warn',
  'invoice.showSqft': false,
  'invoice.footer': 'Thank you for your business.',
};

router.get('/profile', handle(async () => (await BusinessProfile.findOne()) || {}));
router.put('/profile', permit('settings.manage'), handle(async (req) => {
  const p = (await BusinessProfile.findOne()) || await BusinessProfile.create({ name: req.body.name || 'Business' });
  const changes = {};
  for (const f of ['name', 'legalName', 'ntn', 'strn', 'phone', 'email', 'address', 'logoUrl', 'currency']) if (req.body[f] !== undefined) changes[f] = req.body[f];
  return p.update(changes);
}));

// Settings: global values merged with the current warehouse's overrides.
router.get('/settings', handle(async (req) => {
  const rows = await Setting.findAll({ where: { [Op.or]: [{ warehouseId: null }, ...(req.scope.warehouseId ? [{ warehouseId: req.scope.warehouseId }] : [])] } });
  const out = { ...SETTING_DEFAULTS };
  rows.filter(r => !r.warehouseId).forEach(r => { out[r.key] = r.value; });
  rows.filter(r => r.warehouseId).forEach(r => { out[r.key] = r.value; });
  return out;
}));

router.put('/settings', permit.any(['settings.manage', 'settings.branch']), handle(async (req) => {
  const branch = !!req.body.branch;
  if (!branch && !(req.user.isOwner || req.rights.permissions.has('settings.manage'))) throw fail('No right to change global settings', 403);
  const warehouseId = branch ? req.scope.warehouseId : null;
  if (branch && !warehouseId) throw fail('Select a warehouse');
  for (const [key, value] of Object.entries(req.body.values || {})) {
    if (!(key in SETTING_DEFAULTS)) throw fail(`Unknown setting ${key}`);
    const row = await Setting.findOne({ where: { warehouseId, key } });
    if (row) await row.update({ value });
    else await Setting.create({ warehouseId, key, value });
  }
  return { saved: true };
}));

// Print layout per document for this user (thermal80 / a5 / a4).
router.get('/print-preferences', handle(async (req) => PrintPreference.findAll({ where: { userId: req.user.id } })));
router.put('/print-preferences', handle(async (req) => {
  const { docType, layout } = req.body;
  if (!docType || !['thermal80', 'a5', 'a4'].includes(layout)) throw fail('docType and layout are required');
  const row = await PrintPreference.findOne({ where: { userId: req.user.id, docType } });
  return row ? row.update({ layout }) : PrintPreference.create({ userId: req.user.id, docType, layout });
}));

module.exports = router;
