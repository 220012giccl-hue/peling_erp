// First-run brand: fills the business name, logo and public page content from backend/brand/<BRAND_DIR>/
// (site.json + logo.png), but only while the Owner has not set any website content or logo yet.
// After that the Owner changes everything in Business settings > Website & login page.
const fs = require('fs');
const path = require('path');
const { Setting, BusinessProfile } = require('../models');
const { checkSite } = require('../routes/business');

async function apply(dir = process.env.BRAND_DIR, { force = false } = {}) {
  if (!dir) return null;
  const base = path.join(__dirname, '..', 'brand', path.basename(dir));
  const jsonFile = path.join(base, 'site.json');
  if (!fs.existsSync(jsonFile)) { console.warn(`[brand] ${jsonFile} not found`); return null; }

  const hasSite = await Setting.findOne({ where: { warehouseId: null, key: 'site.public' } });
  const hasLogo = await Setting.findOne({ where: { warehouseId: null, key: 'brand.logo' } });
  if (!force && (hasSite || hasLogo)) return null; // the Owner's own content always wins

  const raw = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const site = checkSite(raw);
  if (hasSite) await hasSite.update({ value: site }); else await Setting.create({ warehouseId: null, key: 'site.public', value: site });

  const profile = (await BusinessProfile.findOne()) || await BusinessProfile.create({ name: raw.businessName || 'Business' });
  const changes = {};
  if (raw.businessName) changes.name = String(raw.businessName).slice(0, 150);
  if (!profile.email && site.email) changes.email = site.email;
  const firstPhone = site.branches.flatMap(b => b.contacts)[0]?.phone;
  if (!profile.phone && firstPhone) changes.phone = firstPhone;

  const logoFile = path.join(base, 'logo.png');
  if (fs.existsSync(logoFile)) {
    const value = { type: 'image/png', data: fs.readFileSync(logoFile).toString('base64') };
    if (hasLogo) await hasLogo.update({ value }); else await Setting.create({ warehouseId: null, key: 'brand.logo', value });
    changes.logoUrl = `/api/business/logo?v=${Date.now()}`;
  }
  await profile.update(changes);
  console.log(`[brand] ${raw.businessName || dir}: name, logo and website content set`);
  return { name: profile.name };
}

module.exports = { apply };
