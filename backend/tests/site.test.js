// Public landing page content and logo: who may change them, what is checked, what the public sees.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, User } = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who, wh = ids.w) => ({ Authorization: `Bearer ${tok[who]}`, 'X-Warehouse-Id': wh });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => (await api().post('/api/auth/login').send({ login: l, password: p })).body.token;
async function makeUser(key, roleCode) {
  const role = await Role.findOne({ where: { code: roleCode } });
  const email = `site-${key}@test.local`;
  ok(await api().post('/api/users').set({ Authorization: `Bearer ${tok.owner}` }).send({ name: `Site ${key}`, email, phone: `0319${String(Object.keys(tok).length).padStart(7, '0')}`, password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: role.id }] }), email);
  await User.update({ mustChangePassword: false }, { where: { email } });
  tok[key] = await login(email, 'Pass12345');
}
// 1x1 PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const SITE = {
  tagline: 'Your entire interior, in one place',
  about: 'Wholesale WPC and PVC panels.',
  brandColor: '#C9A227',
  email: 'info@example.com',
  products: [{ name: 'WPC Wall Panels', text: '6 in x 114 in' }],
  branches: [{ name: 'Lahore Branch', address: 'Beadon Road, Lahore', contacts: [{ name: 'Kamran', phone: '0323-4040070' }] }],
  socials: { facebook: 'https://www.facebook.com/example', whatsapp: '03234040070' },
};

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'STA', name: 'Site A', type: 'both' }), 'w').id;
  await makeUser('admin', 'admin');
  await makeUser('cash', 'cashier');
});

test('site content: owner saves it, the public endpoint shows it without login, others cannot change it', async () => {
  const put = (who, values, extra = {}) => api().put('/api/business/settings').set(as(who, who === 'owner' ? 'all' : ids.w)).send({ values, ...extra });
  ok(await put('owner', { 'site.public': SITE }), 'owner saves');
  const pub = ok(await api().get('/api/business/public'), 'public');
  expect(pub.site.tagline).toBe(SITE.tagline);
  expect(pub.site.branches[0].contacts[0].phone).toBe('0323-4040070');
  expect(pub.site.socials).toEqual({ facebook: 'https://www.facebook.com/example', whatsapp: '03234040070' });
  expect(Object.keys(pub).sort()).toEqual(['address', 'email', 'logoUrl', 'name', 'phone', 'site']); // nothing else leaks

  expect((await put('cash', { 'site.public': SITE })).status).toBe(403);
  expect((await put('admin', { 'site.public': SITE })).status).toBe(403); // admin has no settings.manage for all branches
  expect((await put('admin', { 'site.public': SITE }, { branch: true })).status).toBe(400); // never per branch
});

test('site content is checked: script links, bad colours, phones and sizes are refused', async () => {
  const put = (site) => api().put('/api/business/settings').set(as('owner', 'all')).send({ values: { 'site.public': site } });
  const bad = async (site, text) => { const r = await put(site); expect(r.status).toBe(400); expect(r.body.message).toMatch(text); };
  await bad({ ...SITE, socials: { facebook: 'ftp://example.com/x' } }, /https/);
  // a script link never gets stored (the request filter removes it, the empty link is dropped)
  ok(await put({ ...SITE, socials: { facebook: 'javascript:alert(1)', instagram: 'https://www.instagram.com/x' } }), 'script link');
  expect(ok(await api().get('/api/business/public'), 'public').site.socials).toEqual({ instagram: 'https://www.instagram.com/x' });
  await bad({ ...SITE, brandColor: 'red' }, /colour/);
  await bad({ ...SITE, email: 'not-an-email' }, /Email/);
  await bad({ ...SITE, products: [{ name: '' }] }, /name is required/);
  await bad({ ...SITE, branches: [{ name: 'X', contacts: [{ phone: 'call me' }] }] }, /phone/);
  await bad({ ...SITE, tagline: 'x'.repeat(121) }, /at most 120/);
  await bad({ ...SITE, products: Array.from({ length: 25 }, (_, i) => ({ name: `P${i}` })) }, /At most 24/);
  // unknown fields are dropped, text is kept as plain text
  ok(await put({ ...SITE, extra: 'x', products: [{ name: '<b>Panels</b>', text: '' }] }), 'plain');
  const pub = ok(await api().get('/api/business/public'), 'public');
  expect(pub.site.extra).toBeUndefined();
  expect(pub.site.products[0].name).toBe('<b>Panels</b>');
});

test('logo: owner uploads, it is served publicly and used as the profile logo; others cannot; bad files refused', async () => {
  const up = (who, dataUrl) => api().put('/api/business/logo').set(as(who, who === 'owner' ? 'all' : ids.w)).send({ dataUrl });
  expect((await up('cash', PNG)).status).toBe(403);
  expect((await up('owner', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).status).toBe(400);
  expect((await up('owner', 'data:image/png;base64,')).status).toBe(400);
  expect((await up('owner', `data:image/png;base64,${Buffer.alloc(301 * 1024).toString('base64')}`)).status).toBe(400);

  const { logoUrl } = ok(await up('owner', PNG), 'upload');
  expect(logoUrl).toMatch(/^\/api\/business\/logo\?v=\d+$/);
  expect(ok(await api().get('/api/business/public'), 'pub').logoUrl).toBe(logoUrl);
  const img = await api().get('/api/business/logo');
  expect(img.status).toBe(200);
  expect(img.headers['content-type']).toBe('image/png');
  expect(img.body.length).toBeGreaterThan(50);

  // saving the profile without logoUrl keeps the logo
  ok(await api().put('/api/business/profile').set(as('owner', 'all')).send({ name: 'Ghousia Test' }), 'profile');
  expect(ok(await api().get('/api/business/public'), 'pub').logoUrl).toBe(logoUrl);

  ok(await api().delete('/api/business/logo').set(as('owner', 'all')), 'remove');
  expect((await api().get('/api/business/logo')).status).toBe(404);
  expect(ok(await api().get('/api/business/public'), 'pub').logoUrl).toBeNull();
});

test('a big import request (over 100 KB) is accepted by the server', async () => {
  const rows = Array.from({ length: 1500 }, (_, i) => ({ _row: i + 2, name: `Big Customer ${i}`, phone: '03001234567', address: 'x'.repeat(40) }));
  const r = await api().post('/api/parties/customers/import').set(as('owner', ids.w)).send({ rows, dryRun: true, fileName: 'big.xlsx' });
  expect(JSON.stringify({ rows }).length).toBeGreaterThan(100 * 1024);
  expect(r.status).toBe(200);
  expect(r.body.dryRun).toBe(true);
  expect(r.body.created).toBe(1500);
});

test('highlights are checked; the brand folder fills name, logo and website once, never over the owner content', async () => {
  const put = (site) => api().put('/api/business/settings').set(as('owner', 'all')).send({ values: { 'site.public': site } });
  expect((await put({ ...SITE, features: [{ name: '' }] })).status).toBe(400);
  expect((await put({ ...SITE, features: Array.from({ length: 9 }, (_, i) => ({ name: `F${i}` })) })).status).toBe(400);
  ok(await put({ ...SITE, features: [{ name: 'Waterproof', text: 'Moisture-proof' }] }), 'features');
  expect(ok(await api().get('/api/business/public'), 'pub').site.features).toEqual([{ name: 'Waterproof', text: 'Moisture-proof' }]);

  const brandSeed = require('../services/brandSeed');
  expect(await brandSeed.apply('ghousia')).toBeNull(); // owner content exists: nothing changes
  expect(ok(await api().get('/api/business/public'), 'pub').site.tagline).toBe(SITE.tagline);
  await brandSeed.apply('ghousia', { force: true });
  const pub = ok(await api().get('/api/business/public'), 'pub');
  expect(pub.name).toBe('Ghousia Interior');
  expect(pub.site.features.length).toBeGreaterThan(0);
  expect(pub.site.branches.map(b => b.name)).toEqual(['Lahore Branch', 'Karachi Branch']);
  expect(pub.logoUrl).toMatch(/^\/api\/business\/logo\?v=/);
  expect((await api().get('/api/business/logo')).headers['content-type']).toBe('image/png');
  expect(await brandSeed.apply('missing-folder', { force: true })).toBeNull();
});
