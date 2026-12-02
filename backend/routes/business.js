// Business profile (name, NTN/STRN for invoices), settings and print preferences.
const express = require('express');
const { Op } = require('sequelize');
const { BusinessProfile, Setting, PrintPreference } = require('../models');
const { auth } = require('../middleware/auth');
const warehouseScope = require('../middleware/warehouseScope');
const permit = require('../middleware/permit');
const { handle, fail } = require('../utils/http');
const audit = require('../services/auditService');
const router = express.Router();

// What the public landing page and the login page show (no login needed).
// Only the business profile contact fields and the owner's "site.public" setting; nothing else.
router.get('/public', handle(async () => {
  const p = await BusinessProfile.findOne({ attributes: ['name', 'logoUrl', 'phone', 'email', 'address'] });
  const site = await Setting.findOne({ where: { warehouseId: null, key: 'site.public' } });
  return { ...(p ? p.toJSON() : { name: 'ERP' }), site: site ? site.value : null };
}));

// The uploaded logo (kept in the database, so it works on any hosting without a file folder).
router.get('/logo', async (req, res) => {
  try {
    const row = await Setting.findOne({ where: { warehouseId: null, key: 'brand.logo' } });
    const v = row && row.value;
    if (!v || !v.data) return res.status(404).end();
    res.set('Content-Type', v.type).set('Cache-Control', 'public, max-age=300').set('X-Content-Type-Options', 'nosniff');
    return res.send(Buffer.from(v.data, 'base64'));
  } catch (err) {
    return res.status(500).end();
  }
});

router.use(auth, warehouseScope);

const SETTING_DEFAULTS = {
  'gatepass.purchaseRequired': false,
  // Off: a pass is handed over and the goods are taken; it can be billed at once and the Gate screen is hidden.
  // On: the gate keeper verifies each pass on the Gate screen before it can be billed.
  'gatepass.verifyAtGate': false,
  'credit.overdueAction': 'warn',
  'invoice.showSqft': false,
  'invoice.footer': 'Thank you for your business.',
  // Which paper each document prints on, and the size of each paper (Owner sets the default, a branch may override).
  'print.formats': { invoice_retail: 'thermal80', invoice_wholesale: 'a4', gatepass: 'a5', quotation: 'a4', order: 'a4', po: 'a4' },
  'print.papers': {
    thermal58: { widthMm: 48, fontPx: 10, marginMm: 1 },
    thermal80: { widthMm: 72, fontPx: 11, marginMm: 2 },
    a5: { widthMm: 128, fontPx: 11, marginMm: 10 },
    a4: { widthMm: 190, fontPx: 12, marginMm: 10 },
    custom: { widthMm: 100, fontPx: 11, marginMm: 3 },
  },
  // Public landing / login page content, set by the Owner (Business settings > Website & login page).
  'site.public': null,
};
const GLOBAL_ONLY = ['site.public', 'gatepass.verifyAtGate'];
const PRINT_DOCS = Object.keys(SETTING_DEFAULTS['print.formats']);
const PAPERS = Object.keys(SETTING_DEFAULTS['print.papers']);
const PAPER_LIMITS = { widthMm: [40, 200], fontPx: [8, 18], marginMm: [0, 20] };

// Print settings are checked here so a bad value can never break printing.
function checkValue(key, value) {
  if (key === 'gatepass.verifyAtGate') return value === true || value === 'true';
  if (key === 'print.formats') {
    if (!value || typeof value !== 'object') throw fail('Print formats are required');
    const out = {};
    for (const d of PRINT_DOCS) {
      const paper = value[d] ?? SETTING_DEFAULTS['print.formats'][d];
      if (!PAPERS.includes(paper)) throw fail(`Unknown paper "${paper}"`);
      out[d] = paper;
    }
    return out;
  }
  if (key === 'print.papers') {
    if (!value || typeof value !== 'object') throw fail('Paper sizes are required');
    const out = {};
    for (const paper of PAPERS) {
      const given = value[paper] || {};
      out[paper] = {};
      for (const [f, [lo, hi]] of Object.entries(PAPER_LIMITS)) {
        const n = Number(given[f] ?? SETTING_DEFAULTS['print.papers'][paper][f]);
        if (!Number.isFinite(n) || n < lo || n > hi) throw fail(`${paper}: ${f === 'widthMm' ? 'width' : f === 'fontPx' ? 'font size' : 'margin'} must be between ${lo} and ${hi}`);
        out[paper][f] = n;
      }
    }
    return out;
  }
  if (key === 'site.public') return checkSite(value);
  return value;
}

const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const LOGO_MAX_BYTES = 300 * 1024;

// Landing page content: plain text only, limited lengths, links only http(s).
function checkSite(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw fail('Website content is required');
  const str = (x, max, label) => {
    const t = x == null ? '' : String(x).trim();
    if (t.length > max) throw fail(`${label} can have at most ${max} characters`);
    return t;
  };
  const list = (x, max, label) => {
    if (x == null) return [];
    if (!Array.isArray(x)) throw fail(`${label} must be a list`);
    if (x.length > max) throw fail(`At most ${max} ${label.toLowerCase()}`);
    return x;
  };
  const url = (x, label) => {
    const t = str(x, 300, label);
    if (t && !/^https?:\/\/[^\s<>"']+$/i.test(t)) throw fail(`${label} must be a full link starting with https://`);
    return t;
  };
  const brandColor = str(v.brandColor, 7, 'Brand colour');
  if (brandColor && !/^#[0-9a-f]{6}$/i.test(brandColor)) throw fail('Brand colour must look like #C9A227');
  const email = str(v.email, 120, 'Email');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail('Email is not valid');
  const products = list(v.products, 24, 'Products').map((p, i) => {
    const name = str(p && p.name, 80, `Product ${i + 1} name`);
    if (!name) throw fail(`Product ${i + 1}: name is required`);
    return { name, text: str(p.text, 240, `Product ${i + 1} description`) };
  });
  const branches = list(v.branches, 10, 'Branches').map((b, i) => {
    const name = str(b && b.name, 80, `Branch ${i + 1} name`);
    if (!name) throw fail(`Branch ${i + 1}: name is required`);
    const contacts = list(b.contacts, 6, `Contacts of ${name}`).map((c) => {
      const phone = str(c && c.phone, 30, 'Phone');
      if (!/^[0-9+\-() ]{5,30}$/.test(phone)) throw fail(`${name}: phone "${phone}" is not valid`);
      return { name: str(c.name, 80, 'Contact name'), phone };
    });
    return { name, address: str(b.address, 240, `Branch ${i + 1} address`), contacts };
  });
  const features = list(v.features, 8, 'Highlights').map((f, i) => {
    const name = str(f && f.name, 60, `Highlight ${i + 1} title`);
    if (!name) throw fail(`Highlight ${i + 1}: title is required`);
    return { name, text: str(f.text, 160, `Highlight ${i + 1} text`) };
  });
  const socials = {};
  for (const k of ['facebook', 'instagram', 'youtube', 'tiktok', 'website']) {
    const t = url(v.socials && v.socials[k], k[0].toUpperCase() + k.slice(1));
    if (t) socials[k] = t;
  }
  const whatsapp = str(v.socials && v.socials.whatsapp, 20, 'WhatsApp');
  if (whatsapp && !/^[0-9+ ]{10,20}$/.test(whatsapp)) throw fail('WhatsApp must be a phone number, e.g. 03234040070');
  if (whatsapp) socials.whatsapp = whatsapp;
  return {
    tagline: str(v.tagline, 120, 'Tagline'),
    about: str(v.about, 600, 'About text'),
    brandColor, email, products, features, branches, socials,
  };
}

// Logo upload: body { dataUrl: "data:image/png;base64,..." } (the screen shrinks the picture first).
router.put('/logo', permit('settings.manage'), handle(async (req) => {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.dataUrl || ''));
  if (!m || !LOGO_TYPES.includes(m[1])) throw fail('The logo must be a PNG, JPG or WebP picture');
  const bytes = Buffer.from(m[2], 'base64');
  if (!bytes.length) throw fail('The picture is empty');
  if (bytes.length > LOGO_MAX_BYTES) throw fail('The logo is too large (most 300 KB)');
  const value = { type: m[1], data: m[2] };
  const row = await Setting.findOne({ where: { warehouseId: null, key: 'brand.logo' } });
  if (row) await row.update({ value }); else await Setting.create({ warehouseId: null, key: 'brand.logo', value });
  const p = (await BusinessProfile.findOne()) || await BusinessProfile.create({ name: 'Business' });
  const logoUrl = `/api/business/logo?v=${Date.now()}`;
  await p.update({ logoUrl });
  await audit.log(req, { module: 'settings', action: 'LOGO', recordType: 'business_profile', recordId: p.id, newValue: { type: m[1], bytes: bytes.length } });
  return { logoUrl };
}));
router.delete('/logo', permit('settings.manage'), handle(async (req) => {
  await Setting.destroy({ where: { warehouseId: null, key: 'brand.logo' } });
  const p = await BusinessProfile.findOne();
  if (p && String(p.logoUrl || '').startsWith('/api/business/logo')) await p.update({ logoUrl: null });
  await audit.log(req, { module: 'settings', action: 'LOGO_REMOVE', recordType: 'business_profile', recordId: p && p.id });
  return { removed: true };
}));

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

// Where each value comes from (default / owner / this branch), for the settings screen.
router.get('/settings/sources', handle(async (req) => {
  const rows = await Setting.findAll({ where: { [Op.or]: [{ warehouseId: null }, ...(req.scope.warehouseId ? [{ warehouseId: req.scope.warehouseId }] : [])] } });
  const global = { ...SETTING_DEFAULTS };
  const source = Object.fromEntries(Object.keys(SETTING_DEFAULTS).map(k => [k, 'default']));
  rows.filter(r => !r.warehouseId).forEach(r => { global[r.key] = r.value; source[r.key] = 'owner'; });
  rows.filter(r => r.warehouseId).forEach(r => { source[r.key] = 'branch'; });
  return { global, source };
}));

// body: { branch?: true, values: { key: value }, reset?: [keys] }  reset = drop the branch's own value
router.put('/settings', permit.any(['settings.manage', 'settings.branch']), handle(async (req) => {
  const branch = !!req.body.branch;
  if (!branch && !(req.user.isOwner || req.rights.permissions.has('settings.manage'))) throw fail('No right to change global settings', 403);
  const warehouseId = branch ? req.scope.warehouseId : null;
  if (branch && !warehouseId) throw fail('Select a warehouse');
  for (const [key, value] of Object.entries(req.body.values || {})) {
    if (!(key in SETTING_DEFAULTS)) throw fail(`Unknown setting ${key}`);
    if (branch && GLOBAL_ONLY.includes(key)) throw fail(key === 'site.public' ? 'The website content is the same for all branches' : 'This setting is the same for all branches');
    const clean = checkValue(key, value);
    const row = await Setting.findOne({ where: { warehouseId, key } });
    if (row) await row.update({ value: clean });
    else await Setting.create({ warehouseId, key, value: clean });
  }
  if (branch) for (const key of req.body.reset || []) {
    if (!(key in SETTING_DEFAULTS)) throw fail(`Unknown setting ${key}`);
    await Setting.destroy({ where: { warehouseId, key } });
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
module.exports.checkSite = checkSite;
