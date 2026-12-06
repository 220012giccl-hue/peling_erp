// A-to-Z endpoint coverage: every route group, including the paths not used by the main flow
// (drafts, rejects, cancels, manual gate passes, settings, overrides, sessions, errors).
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, Product, ProductVariant, VariantUnit, Unit, WarehouseStock, User, Customer } = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who, wh) => ({ Authorization: `Bearer ${tok[who]}`, ...(wh ? { 'X-Warehouse-Id': wh } : {}) });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

async function login(email, password) {
  const r = await api().post('/api/auth/login').send({ login: email, password });
  expect(r.status).toBe(200);
  return r.body.token;
}
async function makeUser(name, email, phone, roleCode, warehouseId, extra = {}) {
  const role = await Role.findOne({ where: { code: roleCode } });
  ok(await api().post('/api/users').set(as('owner')).send({ name, email, phone, password: 'Pass12345', assignments: [{ warehouseId, roleId: role.id }], ...extra }), `user ${email}`);
  await User.update({ mustChangePassword: false }, { where: { email } });
  return login(email, 'Pass12345');
}
const stockOf = async (warehouseId, variantId) => Number((await WarehouseStock.findOne({ where: { warehouseId, variantId } }))?.qty || 0);
const roleId = async (code) => (await Role.findOne({ where: { code } })).id;

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w1 = ok(await api().post('/api/warehouses').set(as('owner')).send({ code: 'COV1', name: 'Coverage One', type: 'both' }), 'w1').id;
  ids.w2 = ok(await api().post('/api/warehouses').set(as('owner')).send({ code: 'COV2', name: 'Coverage Two', type: 'both' }), 'w2').id;
  tok.admin = await makeUser('Cov Admin', 'cadmin@test.local', '03120000001', 'test_top', null, { allWarehouses: true });
  tok.head = await makeUser('Cov Head', 'chead@test.local', '03120000002', 'wh_manager', ids.w1);
  tok.head2 = await makeUser('Cov Head2', 'chead2@test.local', '03120000003', 'wh_manager', ids.w2);
  tok.store = await makeUser('Cov Store', 'cstore@test.local', '03120000004', 'store_keeper', ids.w1);
  tok.cashier = await makeUser('Cov Cashier', 'ccash@test.local', '03120000005', 'cashier', ids.w1);
  tok.gate = await makeUser('Cov Gate', 'cgate@test.local', '03120000006', 'gate_keeper', ids.w1);
  tok.acct = await makeUser('Cov Acct', 'cacct@test.local', '03120000007', 'accountant', ids.w1);
  tok.purchase = await makeUser('Cov Purchase', 'cpur@test.local', '03120000008', 'purchase_officer', ids.w1);
  tok.sales = await makeUser('Cov Sales', 'csales@test.local', '03120000009', 'salesman', ids.w1);
  ok(await api().put(`/api/warehouses/${ids.w1}`).set(as('owner')).send({ headUserId: (await User.findOne({ where: { email: 'chead@test.local' } })).id }), 'head');

  const p = await Product.findOne({ where: { name: 'PVC Wall Panel - Walnut' } });
  const v = await ProductVariant.findOne({ where: { productId: p.id, sizeLabel: '10 ft × 8 in' } });
  ids.variant = v.id; ids.product = p.id;
  ids.pcs = (await Unit.findOne({ where: { code: 'pcs' } })).id;
  ids.box = (await Unit.findOne({ where: { code: 'box' } })).id;
  const v2 = await ProductVariant.findOne({ where: { productId: p.id, sizeLabel: '12 ft × 10 in' } });
  ids.variant2 = v2.id;
  // opening stock in both warehouses through an adjustment (owner: unlimited)
  for (const w of [ids.w1, ids.w2]) {
    ok(await api().post('/api/stock/adjustments').set(as('owner', w)).send({ reason: 'found', items: [{ variantId: ids.variant, unitId: ids.box, qty: 20, unitCost: 700 }, { variantId: ids.variant2, unitId: ids.box, qty: 5, unitCost: 1000 }] }), 'opening');
  }
  ids.supplier = ok(await api().post('/api/parties/suppliers').set(as('owner', ids.w1)).send({ name: 'Cov Supplier', phone: '1', paymentTermsDays: 10 }), 'sup').id;
  ids.cust = ok(await api().post('/api/parties/customers').set(as('owner', ids.w1)).send({ name: 'Cov Wholesale', phone: '2', customerType: 'wholesale', priceType: 'wholesale', creditLimit: 500000, creditDays: 10 }), 'cust').id;
});

// ---------------- auth ----------------
test('auth: wrong current password, permissions scope, logout ends the session', async () => {
  const bad = await api().post('/api/auth/change-password').set(as('cashier')).send({ currentPassword: 'nope1234', newPassword: 'Newpass123' });
  expect(bad.status).toBe(400);
  const weak = await api().post('/api/auth/change-password').set(as('cashier')).send({ currentPassword: 'Pass12345', newPassword: 'short' });
  expect(weak.status).toBe(400);
  const perm = await api().get(`/api/auth/me/permissions?warehouse=${ids.w2}`).set(as('cashier'));
  expect(perm.status).toBe(403);
  const mine = await api().get(`/api/auth/me/permissions?warehouse=${ids.w1}`).set(as('cashier'));
  expect(mine.body.permissions).toContain('sale.retail.create');
  expect(mine.body.limits['discount.retail.maxPercent']).toBe(2);
  const t = await login('cgate@test.local', 'Pass12345');
  expect((await api().post('/api/auth/logout').set({ Authorization: `Bearer ${t}` })).status).toBe(200);
  expect((await api().get('/api/auth/me').set({ Authorization: `Bearer ${t}` })).status).toBe(401);
  expect((await api().get('/api/auth/me')).status).toBe(401);
});

// ---------------- roles ----------------
test('roles: catalog, create, clone, details, rights subset rule, limits validation', async () => {
  const cat = await api().get('/api/roles/catalog').set(as('admin'));
  expect(Object.keys(cat.body.modules).length).toBeGreaterThan(10);
  expect(cat.body.limitKeys.length).toBe(8);
  const r = await api().post('/api/roles').set(as('admin')).send({ name: 'Senior Cashier', scope: 'warehouse', rank: 25, permissions: ['sale.retail.create', 'sale.view', 'receipt.create'] });
  expect(r.status).toBe(201);
  ids.roleSenior = r.body.id;
  expect(r.body.permissions.length).toBe(3);
  const tooHigh = await api().post('/api/roles').set(as('admin')).send({ name: 'Boss', rank: 95, permissions: [] });
  expect(tooHigh.status).toBe(403);
  const clone = await api().post(`/api/roles/${await roleId('cashier')}/clone`).set(as('admin')).send({ name: 'Cashier Copy' });
  expect(clone.status).toBe(201);
  expect(clone.body.permissions).toContain('sale.retail.create');
  const upd = await api().put(`/api/roles/${ids.roleSenior}`).set(as('admin')).send({ description: 'senior', rank: 26, isActive: true });
  expect(upd.body.rank).toBe(26);
  const badLimit = await api().put(`/api/roles/${ids.roleSenior}/limits`).set(as('admin')).send({ limits: [{ limitKey: 'nope', value: 1 }] });
  expect(badLimit.status).toBe(400);
  const limits = await api().put(`/api/roles/${ids.roleSenior}/limits`).set(as('admin')).send({ limits: [{ limitKey: 'discount.retail.maxPercent', warehouseId: null, value: 4 }] });
  expect(limits.status).toBe(200);
  // a warehouse head cannot edit roles, but can read the list
  expect((await api().put(`/api/roles/${ids.roleSenior}/permissions`).set(as('head', ids.w1)).send({ permissions: [] })).status).toBe(403);
  expect((await api().get('/api/roles').set(as('head', ids.w1))).status).toBe(200);
  // nobody can deactivate the admin role
  expect((await api().put(`/api/roles/${await roleId('admin')}`).set(as('owner')).send({ isActive: false })).status).toBe(403);
});

// ---------------- warehouses ----------------
test('warehouses: directory, detail with staff, deactivate, sequence rules', async () => {
  const dir = await api().get('/api/warehouses/directory').set(as('cashier', ids.w1));
  expect(dir.body.some(w => w.code === 'COV2')).toBe(true);
  const d = await api().get(`/api/warehouses/${ids.w1}`).set(as('head', ids.w1));
  expect(d.body.staff.length).toBeGreaterThan(3);
  expect(d.body.Head.email).toBe('chead@test.local');
  expect((await api().get(`/api/warehouses/${ids.w2}`).set(as('head', ids.w1))).status).toBe(403);
  const down = await api().put(`/api/warehouses/${ids.w1}/sequences/RS`).set(as('admin')).send({ nextNo: 0 });
  expect(down.status).toBe(400);
  const up = await api().put(`/api/warehouses/${ids.w1}/sequences/RS`).set(as('admin')).send({ nextNo: 500, prefix: 'C1-RS-' });
  expect(up.body.nextNo).toBe(500);
  const w3 = ok(await api().post('/api/warehouses').set(as('admin')).send({ code: 'TMP', name: 'Temp' }), 'w3');
  const off = await api().put(`/api/warehouses/${w3.id}/status`).set(as('admin')).send({ isActive: false });
  expect(off.body.isActive).toBe(false);
  expect((await api().post('/api/warehouses').set(as('admin')).send({ code: 'COV1', name: 'dup' })).status).toBe(400);
});

// ---------------- users ----------------
test('users: overrides, sessions, history, deactivate blocks login, login change', async () => {
  const cashier = await User.findOne({ where: { email: 'ccash@test.local' } });
  // a head may grant a right they hold themselves, never one they lack
  const ov = await api().post(`/api/users/${cashier.id}/overrides`).set(as('head', ids.w1)).send({ permissionCode: 'sale.cancel', warehouseId: ids.w1, effect: 'allow', reason: 'temp' });
  expect(ov.status).toBe(201);
  expect((await api().delete(`/api/users/${cashier.id}/overrides/${ov.body.id}`).set(as('head', ids.w1))).status).toBe(200);
  const ov2 = await api().post(`/api/users/${cashier.id}/overrides`).set(as('head', ids.w1)).send({ permissionCode: 'role.manage', warehouseId: ids.w1, effect: 'allow', reason: 'temp' });
  expect(ov2.status).toBe(403);
  const ov3 = await api().post(`/api/users/${cashier.id}/overrides`).set(as('head', ids.w1)).send({ permissionCode: 'sale.retail.create', warehouseId: ids.w1, effect: 'deny', reason: 'training', expiresAt: '2099-01-01' });
  expect(ov3.status).toBe(201);
  const eff = await api().get(`/api/users/${cashier.id}/effective?warehouse=${ids.w1}`).set(as('head', ids.w1));
  expect(eff.body.permissions).not.toContain('sale.retail.create');
  const del = await api().delete(`/api/users/${cashier.id}/overrides/${ov3.body.id}`).set(as('head', ids.w1));
  expect(del.status).toBe(200);
  const sessions = await api().get(`/api/users/${cashier.id}/sessions`).set(as('head', ids.w1));
  expect(sessions.status).toBe(200);
  const hist = await api().get(`/api/users/${cashier.id}/history`).set(as('head', ids.w1));
  expect(hist.body.length).toBeGreaterThan(0);
  // deactivate → login refused → reactivate
  expect((await api().put(`/api/users/${cashier.id}/status`).set(as('head', ids.w1)).send({ isActive: false })).status).toBe(200);
  expect((await api().post('/api/auth/login').send({ login: 'ccash@test.local', password: 'Pass12345' })).status).toBe(403);
  expect((await api().put(`/api/users/${cashier.id}/status`).set(as('head', ids.w1)).send({ isActive: true })).status).toBe(200);
  const cred = await api().put(`/api/users/${cashier.id}/credentials`).set(as('head', ids.w1)).send({ username: 'covcash' });
  expect(cred.status).toBe(200);
  tok.cashier = await login('covcash', 'Pass12345');
  // list is scoped: head2 sees only COV2 users
  const list2 = await api().get('/api/users').set(as('head2', ids.w2));
  expect(list2.body.some(u => u.email === 'ccash@test.local')).toBe(false);
  // profile edit by self is refused (use change-password / profile flows)
  expect((await api().put(`/api/users/${cashier.id}`).set(as('cashier', ids.w1)).send({ name: 'x' })).status).toBe(403);
});

// ---------------- catalog ----------------
test('catalog: masters, product create/update, search by barcode, prices, branch price, import errors', async () => {
  expect((await api().post('/api/catalog/units').set(as('admin', ids.w1)).send({ code: 'bndl', name: 'Bundle' })).status).toBe(200);
  const tax = await api().post('/api/catalog/tax-rates').set(as('admin', ids.w1)).send({ name: 'GST 17', percent: 17 });
  expect(tax.status).toBe(200);
  expect(Number((await api().put(`/api/catalog/tax-rates/${tax.body.id}`).set(as('admin', ids.w1)).send({ percent: 18 })).body.percent)).toBe(18);
  expect((await api().post('/api/catalog/brands').set(as('admin', ids.w1)).send({ name: 'CovBrand' })).status).toBe(200);
  const cat = await api().post('/api/catalog/categories').set(as('admin', ids.w1)).send({ name: 'Cov Category', itemType: 'hardware' });
  expect(cat.status).toBe(200);
  expect((await api().put(`/api/catalog/categories/${cat.body.id}`).set(as('admin', ids.w1)).send({ sortOrder: 5 })).status).toBe(200);
  const prod = await api().post('/api/catalog/products').set(as('admin', ids.w1)).send({
    name: 'Cov Screw', itemType: 'hardware', categoryId: cat.body.id, taxRateId: tax.body.id,
    variants: [{ lengthValue: 3, lengthUnit: 'in', barcode: 'COV-BAR-1', units: [{ unitCode: 'pkt', factor: 50 }], prices: [{ unitCode: 'pcs', priceType: 'retail', price: 10 }] }],
  });
  expect(prod.status).toBe(200);
  const cv = prod.body.Variants[0];
  expect(cv.sizeLabel).toBe('3 in');
  // barcode search returns exactly that size
  const s = await api().get('/api/catalog/variants/search?q=COV-BAR-1').set(as('cashier', ids.w1));
  expect(s.body.length).toBe(1);
  expect(s.body[0].id).toBe(cv.id);
  // tax from the item flows into the price lookup
  const price = await api().get(`/api/catalog/variants/${cv.id}/price?unitId=${ids.pcs}&priceType=retail`).set(as('cashier', ids.w1));
  expect(price.body.taxPercent).toBe(18);
  expect(price.body.price).toBe(10);
  // pack price derived (50 × 10) and wholesale falls back to retail with a warning
  const pktId = cv.Units.find(u => Number(u.factor) === 50).unitId;
  const pk = await api().get(`/api/catalog/variants/${cv.id}/price?unitId=${pktId}&priceType=wholesale`).set(as('cashier', ids.w1));
  expect([pk.body.price, pk.body.source, !!pk.body.warning]).toEqual([500, 'derived', true]);
  // update product: add a size, change price
  const upd = await api().put(`/api/catalog/products/${prod.body.id}`).set(as('admin', ids.w1)).send({ variants: [{ id: cv.id, prices: [{ unitCode: 'pcs', priceType: 'retail', price: 12 }] }, { lengthValue: 4, lengthUnit: 'in', units: [], prices: [] }] });
  expect(upd.body.Variants.length).toBe(2);
  // branch price by head; cashier may not; price differences report shows it; empty price removes it
  expect((await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('cashier', ids.w1)).send({ unitId: ids.pcs, priceType: 'retail', price: 1 })).status).toBe(403);
  expect((await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('head', ids.w1)).send({ unitId: ids.pcs, priceType: 'retail', price: 1000, branch: true })).status).toBe(200);
  const diff = await api().get('/api/catalog/price-differences').set(as('admin', ids.w1));
  expect(diff.body.some(d => d.branchPrice === 1000 && d.commonPrice === 950)).toBe(true);
  const here = await api().get(`/api/catalog/variants/${ids.variant}/price?unitId=${ids.pcs}&priceType=retail`).set(as('cashier', ids.w1));
  expect([here.body.price, here.body.source]).toEqual([1000, 'branch']);
  const there = await api().get(`/api/catalog/variants/${ids.variant}/price?unitId=${ids.pcs}&priceType=retail`).set(as('head2', ids.w2));
  expect(there.body.price).toBe(950);
  expect((await api().put(`/api/catalog/variants/${ids.variant}/prices`).set(as('head', ids.w1)).send({ unitId: ids.pcs, priceType: 'retail', price: '', branch: true })).body.removed).toBe(true);
  // stock of a size in every warehouse
  const st = await api().get(`/api/catalog/variants/${ids.variant}/stock`).set(as('admin', ids.w1));
  expect(st.body.length).toBeGreaterThanOrEqual(2);
  // import errors: missing name, unknown warehouse code
  const bad = await api().post('/api/catalog/products/import').set(as('admin', ids.w1)).send({ rows: [{ itemName: '' }] });
  expect(bad.body.errors.length).toBe(1);
  const badWh = await api().post('/api/catalog/products/import').set(as('admin', ids.w1)).send({ rows: [{ itemName: 'Cov Import X', packUnit: 'box', pcsPerPack: 5, retailPiece: 1, openingStock: { NOPE: 5 } }] });
  expect(badWh.body.errors[0].message).toMatch(/unknown warehouse/i);
  // cashier never sees cost fields in the product list
  const list = await api().get('/api/catalog/products?search=Walnut').set(as('cashier', ids.w1));
  expect(JSON.stringify(list.body)).not.toMatch(/avgCost/);
});

// ---------------- stock ----------------
test('stock: list/display, movements, adjustment approval + reject, count approval, check', async () => {
  const list = await api().get('/api/stock').set(as('store', ids.w1));
  const row = list.body.find(r => r.variantId === ids.variant);
  expect(row.display).toBe('20 box + 0 pcs');
  expect(row.avgCost).toBeUndefined();
  const mv = await api().get(`/api/stock/movements?variantId=${ids.variant}`).set(as('store', ids.w1));
  expect(mv.body[0].refType).toBe('adjustment');
  // store keeper request → pending → head approves (within 20,000)
  const adj = await api().post('/api/stock/adjustments').set(as('store', ids.w1)).send({ reason: 'damage', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: -2 }] });
  expect(adj.body.status).toBe('pending_approval');
  const pend = (await api().get('/api/approvals').set(as('head', ids.w1))).body.find(a => a.refId === adj.body.id);
  expect(pend.canDecide).toBe(true);
  expect((await api().post(`/api/approvals/${pend.id}/approve`).set(as('store', ids.w1)).send({})).status).toBe(403); // own request
  expect((await api().post(`/api/approvals/${pend.id}/approve`).set(as('head', ids.w1)).send({})).status).toBe(200);
  expect(await stockOf(ids.w1, ids.variant)).toBe(198);
  // reject path
  const adj2 = await api().post('/api/stock/adjustments').set(as('store', ids.w1)).send({ reason: 'lost', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: -1 }] });
  const p2 = (await api().get('/api/approvals').set(as('head', ids.w1))).body.find(a => a.refId === adj2.body.id);
  expect((await api().post(`/api/approvals/${p2.id}/reject`).set(as('head', ids.w1)).send({ comment: 'no' })).status).toBe(200);
  expect(await stockOf(ids.w1, ids.variant)).toBe(198);
  const adjs = await api().get('/api/stock/adjustments').set(as('head', ids.w1));
  expect(adjs.body.find(a => a.id === adj2.body.id).status).toBe('rejected');
  // count: counted 195 → approved → stock 195
  const cnt = await api().post('/api/stock/counts').set(as('store', ids.w1)).send({ items: [{ variantId: ids.variant, countedQty: 195 }] });
  expect(cnt.body.Items[0].diffQty).toBe('-3.000');
  const p3 = (await api().get('/api/approvals').set(as('head', ids.w1))).body.find(a => a.refId === cnt.body.id);
  expect((await api().post(`/api/approvals/${p3.id}/approve`).set(as('head', ids.w1)).send({})).status).toBe(200);
  expect(await stockOf(ids.w1, ids.variant)).toBe(195);
  expect((await api().get('/api/stock/counts').set(as('head', ids.w1))).body[0].status).toBe('approved');
  // store keeper cannot run the global check; admin can
  expect((await api().get('/api/stock/check').set(as('store', ids.w1))).status).toBe(403);
  expect((await api().get('/api/stock/check').set(as('admin', 'all'))).body.problems).toEqual([]);
  // adjustment write needs a specific warehouse
  expect((await api().post('/api/stock/adjustments').set(as('admin', 'all')).send({ reason: 'damage', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: -1 }] })).status).toBe(400);
});

// ---------------- parties ----------------
test('parties: customer/supplier edit, credit right, walk-in, ledger range, ageing', async () => {
  const c = await api().post('/api/parties/customers').set(as('sales', ids.w1)).send({ name: 'Cov Retail', phone: '3', customerType: 'retail', creditLimit: 99999 });
  expect(c.status).toBe(200);
  expect(Number(c.body.creditLimit)).toBe(0); // salesman cannot set credit
  expect((await api().put(`/api/parties/customers/${c.body.id}`).set(as('sales', ids.w1)).send({ creditLimit: 5000 })).status).toBe(403);
  expect((await api().put(`/api/parties/customers/${c.body.id}`).set(as('head', ids.w1)).send({ creditLimit: 5000, city: 'Lahore' })).status).toBe(200);
  ids.custRetail = c.body.id;
  const walk = await api().get('/api/parties/customers/walk-in').set(as('cashier', ids.w1));
  expect(walk.body.isWalkIn).toBe(true);
  expect((await api().get('/api/parties/customers').set(as('cashier', ids.w1))).body.some(x => x.isWalkIn)).toBe(false);
  expect((await api().put(`/api/parties/suppliers/${ids.supplier}`).set(as('purchase', ids.w1)).send({ city: 'Karachi' })).body.city).toBe('Karachi');
  const led = await api().get(`/api/parties/customers/${ids.cust}/ledger?from=2020-01-01&to=2030-01-01`).set(as('acct', ids.w1));
  expect(led.body).toHaveProperty('closing');
  expect((await api().get('/api/parties/ageing/customers').set(as('acct', ids.w1))).status).toBe(200);
  expect((await api().get('/api/parties/ageing/suppliers').set(as('acct', ids.w1))).status).toBe(200);
  expect((await api().post('/api/parties/customers').set(as('cashier', ids.w1)).send({ name: 'x' })).status).toBe(403);
});

// ---------------- purchase ----------------
test('purchase: draft PO, cancel, direct bill, draft payment then post, reorder, return approval, mismatch approval', async () => {
  const draft = await api().post('/api/purchase/orders').set(as('purchase', ids.w1)).send({ supplierId: ids.supplier, submit: false, items: [{ variantId: ids.variant, unitId: ids.box, qty: 1, rate: 7000 }] });
  expect(draft.body.status).toBe('draft');
  expect((await api().post(`/api/purchase/orders/${draft.body.id}/cancel`).set(as('head', ids.w1)).send({ reason: 'x' })).body.status).toBe('cancelled');
  expect((await api().get('/api/purchase/orders?status=cancelled').set(as('purchase', ids.w1))).body.length).toBe(1);
  // PO above head limit → admin approves via inbox; head's canDecide false
  const big = await api().post('/api/purchase/orders').set(as('purchase', ids.w1)).send({ supplierId: ids.supplier, items: [{ variantId: ids.variant, unitId: ids.box, qty: 40, rate: 7000 }] });
  expect(big.body.status).toBe('pending_approval');
  const a = (await api().get('/api/approvals').set(as('head', ids.w1))).body.find(x => x.refId === big.body.id);
  expect(a.canDecide).toBe(false);
  expect((await api().post(`/api/approvals/${a.id}/approve`).set(as('head', ids.w1)).send({})).status).toBe(403);
  expect((await api().post(`/api/approvals/${a.id}/approve`).set(as('admin', ids.w1)).send({})).status).toBe(200);
  // GRN draft by store keeper (no approve right) → head approves; receiving more than ordered fails
  const po = await api().get(`/api/purchase/orders/${big.body.id}`).set(as('store', ids.w1));
  expect((await api().post('/api/purchase/grns').set(as('store', ids.w1)).send({ purchaseOrderId: big.body.id, items: [{ purchaseOrderItemId: po.body.Items[0].id, receivedQty: 41 }] })).status).toBe(400);
  const grn = await api().post('/api/purchase/grns').set(as('store', ids.w1)).send({ purchaseOrderId: big.body.id, items: [{ purchaseOrderItemId: po.body.Items[0].id, receivedQty: 40 }] });
  expect(grn.body.status).toBe('draft');
  expect(await stockOf(ids.w1, ids.variant)).toBe(195);
  expect((await api().post(`/api/purchase/grns/${grn.body.id}/approve`).set(as('head', ids.w1))).status).toBe(200);
  expect(await stockOf(ids.w1, ids.variant)).toBe(595);
  expect((await api().get('/api/purchase/grns?unbilled=1').set(as('purchase', ids.w1))).body.length).toBe(1);
  // bill with a rate 10% higher than PO → mismatch → head approves → posted
  const bill = await api().post('/api/purchase/bills').set(as('purchase', ids.w1)).send({ supplierId: ids.supplier, supplierBillNo: 'B-1', grnIds: [grn.body.id], rates: { [po.body.Items[0].id ? (await api().get('/api/purchase/grns').set(as('purchase', ids.w1))).body[0].Items[0].id : '']: 7700 } });
  expect(bill.body.matchStatus).toBe('mismatch_pending');
  expect(bill.body.status).toBe('draft');
  const mm = (await api().get('/api/approvals').set(as('head', ids.w1))).body.find(x => x.refId === bill.body.id);
  expect((await api().post(`/api/approvals/${mm.id}/approve`).set(as('head', ids.w1)).send({})).status).toBe(200);
  const bills = await api().get('/api/purchase/bills?unpaid=1').set(as('acct', ids.w1));
  expect(bills.body.find(b => b.id === bill.body.id).status).toBe('posted');
  // direct purchase (store keeper has grn.create but not pbill.create → 403; purchase officer ok)
  expect((await api().post('/api/purchase/bills').set(as('store', ids.w1)).send({ supplierId: ids.supplier, direct: true, items: [{ variantId: ids.variant2, unitId: ids.pcs, qty: 2, rate: 1000 }] })).status).toBe(403);
  const direct = await api().post('/api/purchase/bills').set(as('purchase', ids.w1)).send({ supplierId: ids.supplier, direct: true, supplierBillNo: 'CASH-1', items: [{ variantId: ids.variant2, unitId: ids.pcs, qty: 2, rate: 1000 }] });
  expect(direct.body.status).toBe('posted');
  // draft payment by accountant with post=false, then post; over-allocation refused
  const over = await api().post('/api/purchase/payments').set(as('acct', ids.w1)).send({ supplierId: ids.supplier, amount: 1000, allocations: [{ purchaseBillId: direct.body.id, amount: 5000 }] });
  expect(over.status).toBe(400);
  const pay = await api().post('/api/purchase/payments').set(as('acct', ids.w1)).send({ supplierId: ids.supplier, amount: 2000, post: false, allocations: [{ purchaseBillId: direct.body.id, amount: 2000 }] });
  expect(pay.body.status).toBe('draft');
  expect((await api().post(`/api/purchase/payments/${pay.body.id}/post`).set(as('acct', ids.w1))).body.status).toBe('posted');
  expect((await api().get('/api/purchase/bills?unpaid=1').set(as('acct', ids.w1))).body.some(b => b.id === direct.body.id)).toBe(false);
  // reorder suggestions needs a warehouse
  expect((await api().get('/api/purchase/reorder-suggestions').set(as('purchase', ids.w1))).status).toBe(200);
  // purchase return: officer creates → pending → head approves → stock − and gate pass
  const ret = await api().post('/api/purchase/returns').set(as('purchase', ids.w1)).send({ supplierId: ids.supplier, reason: 'defective', items: [{ variantId: ids.variant, unitId: ids.box, qty: 1, rate: 7000 }] });
  expect(ret.body.status).toBe('pending_approval');
  const pr = (await api().get('/api/approvals').set(as('head', ids.w1))).body.find(x => x.refId === ret.body.id);
  expect((await api().post(`/api/approvals/${pr.id}/approve`).set(as('head', ids.w1)).send({})).status).toBe(200);
  expect(await stockOf(ids.w1, ids.variant)).toBe(585);
  const rets = await api().get('/api/purchase/returns').set(as('purchase', ids.w1));
  expect(rets.body[0].gatePassId).toBeTruthy();
  expect((await api().get('/api/purchase/payments').set(as('acct', ids.w1))).body.length).toBe(1);
});

// ---------------- selling ----------------
test('selling: preview, held bill resume/delete, quotation→order→confirm→partial invoice, dispatch, receipts draft/post/reverse, session', async () => {
  const prev = await api().post('/api/selling/preview').set(as('cashier', ids.w1)).send({ saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 2, discountPercent: 5 }] });
  expect(prev.body.totals.grandTotal).toBe(1805);
  expect(prev.body.needs[0].type).toBe('discount');
  // held bill: no stock move, listed, deleted
  const held = await api().post('/api/selling/invoices').set(as('cashier', ids.w1)).send({ saleType: 'retail', hold: true, items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 2 }] });
  expect(held.body.status).toBe('held');
  expect(await stockOf(ids.w1, ids.variant)).toBe(585);
  expect((await api().get('/api/selling/invoices/held').set(as('cashier', ids.w1))).body.length).toBe(1);
  expect((await api().delete(`/api/selling/invoices/${held.body.id}`).set(as('cashier', ids.w1))).body.removed).toBe(true);
  // counter session
  expect((await api().get('/api/selling/sessions/current').set(as('cashier', ids.w1))).body).toBeNull();
  const sess = await api().post('/api/selling/sessions/open').set(as('cashier', ids.w1)).send({ openingCash: 1000 });
  expect(sess.body.status).toBe('open');
  expect((await api().post('/api/selling/sessions/open').set(as('cashier', ids.w1)).send({})).status).toBe(400);
  // quotation → order → confirm (reserve) → insufficient stock for a second order → invoice half → partially_invoiced
  const q = await api().post('/api/selling/quotations').set(as('sales', ids.w1)).send({ customerId: ids.cust, items: [{ variantId: ids.variant, unitId: ids.box, qty: 10 }] });
  expect(q.body.status).toBe('sent');
  expect((await api().get(`/api/selling/quotations/${q.body.id}`).set(as('sales', ids.w1))).body.Items.length).toBe(1);
  // quotation price: whoever makes the quotation may type it (owner decision); a sale line still needs sale.priceOverride
  const listRate = Number((await api().get(`/api/selling/quotations/${q.body.id}`).set(as('sales', ids.w1))).body.Items[0].rate);
  const typed = { customerId: ids.cust, items: [{ variantId: ids.variant, unitId: ids.box, qty: 1, rate: listRate + 50 }] };
  expect((await api().post('/api/selling/preview').set(as('sales', ids.w1)).send({ saleType: 'wholesale', ...typed, forQuotation: true })).body.lines[0].rate).toBe(listRate + 50);
  expect((await api().post('/api/selling/preview').set(as('sales', ids.w1)).send({ saleType: 'wholesale', ...typed })).status).toBe(403);
  const qTyped = await api().post('/api/selling/quotations').set(as('sales', ids.w1)).send(typed);
  expect(Number((await api().get(`/api/selling/quotations/${qTyped.body.id}`).set(as('sales', ids.w1))).body.Items[0].rate)).toBe(listRate + 50);
  const o = await api().post('/api/selling/orders').set(as('sales', ids.w1)).send({ customerId: ids.cust, quotationId: q.body.id, items: [{ variantId: ids.variant, unitId: ids.box, qty: 10 }] });
  expect(o.body.status).toBe('draft');
  expect((await api().post(`/api/selling/orders/${o.body.id}/confirm`).set(as('sales', ids.w1)).send({})).status).toBe(403); // salesman cannot confirm
  const conf = await api().post(`/api/selling/orders/${o.body.id}/confirm`).set(as('head', ids.w1)).send({});
  expect(conf.body.status).toBe('confirmed');
  const stockRow = await WarehouseStock.findOne({ where: { warehouseId: ids.w1, variantId: ids.variant } });
  expect(Number(stockRow.reservedQty)).toBe(100);
  const o2 = await api().post('/api/selling/orders').set(as('head', ids.w1)).send({ customerId: ids.cust, items: [{ variantId: ids.variant, unitId: ids.box, qty: 50 }] });
  expect((await api().post(`/api/selling/orders/${o2.body.id}/confirm`).set(as('head', ids.w1)).send({})).status).toBe(409);
  expect((await api().post(`/api/selling/orders/${o2.body.id}/cancel`).set(as('head', ids.w1))).body.status).toBe('cancelled');
  const items = (await api().get('/api/selling/orders').set(as('head', ids.w1))).body.find(x => x.id === o.body.id).Items;
  const inv1 = await api().post('/api/selling/invoices').set(as('head', ids.w1)).send({ saleType: 'wholesale', customerId: ids.cust, saleOrderId: o.body.id, items: [{ variantId: ids.variant, unitId: ids.box, qty: 4, saleOrderItemId: items[0].id }] });
  expect(inv1.status).toBe(200);
  expect((await api().get('/api/selling/orders').set(as('head', ids.w1))).body.find(x => x.id === o.body.id).status).toBe('partially_invoiced');
  expect(Number((await WarehouseStock.findOne({ where: { warehouseId: ids.w1, variantId: ids.variant } })).reservedQty)).toBe(60);
  expect((await api().post('/api/selling/invoices').set(as('head', ids.w1)).send({ saleType: 'wholesale', customerId: ids.cust, saleOrderId: o.body.id, items: [{ variantId: ids.variant, unitId: ids.box, qty: 7, saleOrderItemId: items[0].id }] })).status).toBe(400); // more than ordered
  ids.inv1 = inv1.body.id;
  // the gate pass for everything is made with the invoice (owner decision); invoice from another warehouse is hidden
  const gp = { body: (await api().get(`/api/selling/invoices/${ids.inv1}`).set(as('head', ids.w1))).body.gatePasses[0] };
  expect(gp.body.status).toBe('issued');
  expect((await api().get(`/api/selling/invoices/${ids.inv1}`).set(as('head2', ids.w2))).status).toBe(403);
  expect((await api().post(`/api/selling/invoices/${ids.inv1}/dispatch`).set(as('store', ids.w1)).send({})).status).toBe(400); // nothing left
  // receipt draft by salesman (no receipt.post) → accountant posts with allocation → reverse
  const rc = await api().post('/api/selling/receipts').set(as('sales', ids.w1)).send({ customerId: ids.cust, amount: 10000, method: 'cash' });
  expect(rc.body.status).toBe('draft');
  expect((await api().get('/api/selling/receipts?status=draft').set(as('acct', ids.w1))).body.length).toBe(1);
  const posted = await api().post(`/api/selling/receipts/${rc.body.id}/post`).set(as('acct', ids.w1)).send({ allocations: [{ invoiceId: ids.inv1, amount: 10000 }] });
  expect(posted.body.status).toBe('posted');
  let inv = await api().get(`/api/selling/invoices/${ids.inv1}`).set(as('head', ids.w1));
  expect(Number(inv.body.receivedAmount)).toBe(10000);
  expect((await api().post(`/api/selling/receipts/${rc.body.id}/reverse`).set(as('acct', ids.w1)).send({})).status).toBe(400); // reason required
  expect((await api().post(`/api/selling/receipts/${rc.body.id}/reverse`).set(as('acct', ids.w1)).send({ reason: 'bounced' })).body.status).toBe('reversed');
  inv = await api().get(`/api/selling/invoices/${ids.inv1}`).set(as('head', ids.w1));
  expect([Number(inv.body.receivedAmount), inv.body.paymentStatus]).toEqual([0, 'credit']);
  // list filters and salesman sees only own invoices
  expect((await api().get('/api/selling/invoices?saleType=wholesale&paymentStatus=credit').set(as('head', ids.w1))).body.count).toBe(1);
  expect((await api().get('/api/selling/invoices').set(as('sales', ids.w1))).body.count).toBe(0);
  // day close: expected = opening (no cash receipts posted by the cashier)
  const close = await api().post('/api/selling/sessions/close').set(as('cashier', ids.w1)).send({ countedCash: 900 });
  expect([Number(close.body.expectedCash), Number(close.body.difference)]).toEqual([1000, -100]);
  expect((await api().get('/api/selling/sessions').set(as('head', ids.w1))).body.length).toBe(1);
});

test('selling: sale return without refund credits the customer; retail credit for walk-in refused', async () => {
  const inv = await api().get(`/api/selling/invoices/${ids.inv1}`).set(as('head', ids.w1));
  const ret = await api().post('/api/selling/returns').set(as('head', ids.w1)).send({ invoiceId: ids.inv1, reason: 'extra', refund: false, items: [{ invoiceItemId: inv.body.Items[0].id, qty: 1, condition: 'damaged' }] });
  expect(ret.body.status).toBe('approved');
  const before = await stockOf(ids.w1, ids.variant);
  expect((await api().post(`/api/selling/returns/${ret.body.id}/receive`).set(as('head', ids.w1))).body.status).toBe('received');
  expect(await stockOf(ids.w1, ids.variant)).toBe(before); // damaged: not restocked
  const after = await api().get(`/api/selling/invoices/${ids.inv1}`).set(as('head', ids.w1));
  expect(Number(after.body.returnedAmount)).toBe(8800);
  expect(Number(after.body.dueAmount)).toBe(35200 - 8800);
  expect((await api().get('/api/selling/returns').set(as('head', ids.w1))).body.length).toBe(1);
  expect((await api().post('/api/selling/invoices').set(as('cashier', ids.w1)).send({ saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }] })).status).toBe(400);
  // wholesale needs a registered customer; retail in a shop-off warehouse refused
  expect((await api().post('/api/selling/invoices').set(as('head', ids.w1)).send({ saleType: 'wholesale', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }] })).status).toBe(400);
  ok(await api().put(`/api/warehouses/${ids.w2}`).set(as('admin')).send({ saleRetail: false }), 'w2 no retail');
  expect((await api().post('/api/selling/invoices').set(as('head2', ids.w2)).send({ saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }], payments: [{ method: 'cash', amount: 950 }] })).status).toBe(400);
});

// ---------------- transfers ----------------
test('transfers: request by destination, reject, re-request, partial dispatch, damaged on receive', async () => {
  const req = await api().post('/api/transfers').set(as('head2', ids.w2)).send({ fromWarehouseId: ids.w1, items: [{ variantId: ids.variant, unitId: ids.box, qty: 3 }] });
  expect(req.body.status).toBe('requested');
  expect((await api().post(`/api/transfers/${req.body.id}/approve`).set(as('head2', ids.w2))).status).toBe(400); // sender approves
  expect((await api().post(`/api/transfers/${req.body.id}/reject`).set(as('head', ids.w1)).send({ reason: 'later' })).body.status).toBe('rejected');
  const t2 = await api().post('/api/transfers').set(as('head2', ids.w2)).send({ fromWarehouseId: ids.w1, items: [{ variantId: ids.variant, unitId: ids.box, qty: 3 }] });
  expect((await api().post(`/api/transfers/${t2.body.id}/approve`).set(as('head', ids.w1))).body.status).toBe('approved');
  const list = await api().get('/api/transfers').set(as('store', ids.w1));
  const item = list.body.find(x => x.id === t2.body.id).Items[0];
  const before1 = await stockOf(ids.w1, ids.variant);
  const disp = await api().post(`/api/transfers/${t2.body.id}/dispatch`).set(as('store', ids.w1)).send({ items: [{ transferItemId: item.id, sentQtyPcs: 20 }], vehicleNo: 'T-1' });
  expect(disp.body.status).toBe('dispatched');
  expect(await stockOf(ids.w1, ids.variant)).toBe(before1 - 20);
  expect(Number((await WarehouseStock.findOne({ where: { warehouseId: ids.w2, variantId: ids.variant } })).inTransitQty)).toBe(20);
  expect((await api().get('/api/gate-passes?status=issued').set(as('gate', ids.w1))).body.some(g => g.type === 'transfer_out')).toBe(true);
  const before2 = await stockOf(ids.w2, ids.variant);
  const rec = await api().post(`/api/transfers/${t2.body.id}/receive`).set(as('head2', ids.w2)).send({ items: [{ transferItemId: item.id, receivedQtyPcs: 17, damagedQtyPcs: 2 }] });
  expect([rec.body.status, Number(rec.body.lossValue)]).toEqual(['received', 2100]);
  expect(await stockOf(ids.w2, ids.variant)).toBe(before2 + 17);
  expect((await api().post(`/api/transfers/${t2.body.id}/receive`).set(as('head2', ids.w2)).send({ items: [{ transferItemId: item.id, receivedQtyPcs: 25 }] })).status).toBe(400);
  expect((await api().get('/api/approvals').set(as('head2', ids.w2))).body.some(a => a.type === 'transfer_loss')).toBe(true);
  expect((await api().post('/api/transfers').set(as('head', ids.w1)).send({ toWarehouseId: ids.w1, items: [] })).status).toBe(400);
});

// ---------------- gate passes ----------------
test('gate passes: lookup by number/QR, reject, cancel, manual returnable with partial return, other_out needs a reason, register filters', async () => {
  const issued = (await api().get('/api/gate-passes?status=issued').set(as('gate', ids.w1))).body;
  const sale = issued.find(g => g.type === 'sale');
  expect((await api().get(`/api/gate-passes/lookup/${sale.docNo}`).set(as('gate', ids.w1))).body.id).toBe(sale.id);
  expect((await api().get(`/api/gate-passes/lookup/${sale.qrToken}`).set(as('gate', ids.w1))).body.id).toBe(sale.id);
  expect((await api().get('/api/gate-passes/lookup/NOPE').set(as('gate', ids.w1))).status).toBe(404);
  expect((await api().post(`/api/gate-passes/${sale.id}/reject`).set(as('gate', ids.w1)).send({})).status).toBe(400); // reason
  expect((await api().post(`/api/gate-passes/${sale.id}/reject`).set(as('gate', ids.w1)).send({ reason: 'short load' })).body.status).toBe('rejected');
  expect((await api().post(`/api/gate-passes/${sale.id}/verify`).set(as('gate', ids.w1)).send({})).status).toBe(400); // already decided
  expect((await api().post(`/api/gate-passes/${sale.id}/cancel`).set(as('head', ids.w1)).send({ reason: 'reissue' })).body.status).toBe('cancelled');
  // re-dispatch after the rejected pass
  const gp2 = await api().post(`/api/selling/invoices/${ids.inv1}/dispatch`).set(as('store', ids.w1)).send({ vehicleNo: 'X-2' });
  expect(gp2.status).toBe(200);
  expect((await api().post(`/api/gate-passes/${gp2.body.id}/verify`).set(as('gate', ids.w2))).status).toBe(403); // other warehouse's gate keeper
  expect((await api().post(`/api/gate-passes/${gp2.body.id}/verify`).set(as('gate', ids.w1)).send({})).body.status).toBe('verified');
  expect((await api().get(`/api/selling/invoices/${ids.inv1}`).set(as('head', ids.w1))).body.deliveryStatus).toBe('delivered');
  expect((await api().post(`/api/gate-passes/${gp2.body.id}/cancel`).set(as('head', ids.w1)).send({})).status).toBe(400); // verified cannot be cancelled
  // manual passes
  expect((await api().post('/api/gate-passes').set(as('store', ids.w1)).send({ type: 'other_out', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }] })).status).toBe(400);
  expect((await api().post('/api/gate-passes').set(as('store', ids.w1)).send({ type: 'returnable_out', partyName: 'Repair shop', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 2 }] })).status).toBe(400); // date required
  const retn = await api().post('/api/gate-passes').set(as('store', ids.w1)).send({ type: 'returnable_out', partyName: 'Repair shop', expectedReturnDate: '2020-01-01', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 2 }] });
  expect(retn.status).toBe(200);
  expect((await api().post(`/api/gate-passes/${retn.body.id}/verify`).set(as('gate', ids.w1)).send({})).body.status).toBe('verified');
  expect((await api().get('/api/gate-passes?overdueReturnable=1').set(as('head', ids.w1))).body.some(g => g.id === retn.body.id)).toBe(true);
  const full = await api().get(`/api/gate-passes/${retn.body.id}`).set(as('gate', ids.w1));
  expect((await api().post(`/api/gate-passes/${retn.body.id}/return`).set(as('gate', ids.w1)).send({ items: [{ gatePassItemId: full.body.Items[0].id, qtyPcs: 1 }] })).body.status).toBe('verified');
  expect((await api().post(`/api/gate-passes/${retn.body.id}/return`).set(as('gate', ids.w1)).send({})).body.status).toBe('closed');
  expect((await api().get('/api/gate-passes?direction=out&type=returnable_out').set(as('head', ids.w1))).body.length).toBe(1);
  expect((await api().get('/api/gate-passes').set(as('cashier', ids.w1))).status).toBe(403);
});

// ---------------- cash ----------------
test('cash: accounts, bank account, expense within/above limit, reject, pay, cash book totals', async () => {
  const accs = await api().get('/api/cash/accounts').set(as('acct', ids.w1));
  expect(accs.body.some(a => a.type === 'cash' && a.isDefault)).toBe(true);
  const bank = await api().post('/api/cash/accounts').set(as('acct', ids.w1)).send({ name: 'Cov Bank', type: 'bank', openingBalance: 50000 });
  expect(bank.status).toBe(200);
  expect((await api().put(`/api/cash/accounts/${bank.body.id}`).set(as('acct', ids.w1)).send({ bankName: 'HBL' })).body.bankName).toBe('HBL');
  expect((await api().get('/api/cash/accounts').set(as('acct', ids.w1))).body.find(a => a.id === bank.body.id).balance).toBe(50000);
  const cats = (await api().get('/api/cash/expense-categories').set(as('acct', ids.w1))).body;
  const rent = cats.find(c => c.name === 'Rent');
  // accountant limit 10,000: 8,000 paid at once from the bank; 30,000 waits; head (25,000) cannot approve 30,000; admin can; reject path too
  const small = await api().post('/api/cash/expenses').set(as('acct', ids.w1)).send({ categoryId: rent.id, amount: 8000, cashAccountId: bank.body.id, description: 'small' });
  expect(small.body.status).toBe('approved');
  const big = await api().post('/api/cash/expenses').set(as('acct', ids.w1)).send({ categoryId: rent.id, amount: 30000, description: 'big' });
  expect(big.body.status).toBe('pending');
  const ap = (await api().get('/api/approvals').set(as('head', ids.w1))).body.find(a => a.refId === big.body.id);
  expect(ap.canDecide).toBe(false);
  expect((await api().post(`/api/approvals/${ap.id}/approve`).set(as('admin', ids.w1)).send({})).status).toBe(200);
  const big2 = await api().post('/api/cash/expenses').set(as('acct', ids.w1)).send({ categoryId: rent.id, amount: 15000, description: 'rejectme' });
  const ap2 = (await api().get('/api/approvals').set(as('head', ids.w1))).body.find(a => a.refId === big2.body.id);
  expect((await api().post(`/api/approvals/${ap2.id}/reject`).set(as('head', ids.w1)).send({})).status).toBe(200);
  expect((await api().get('/api/cash/expenses?status=rejected').set(as('acct', ids.w1))).body.length).toBe(1);
  expect((await api().post(`/api/cash/expenses/${big2.body.id}/pay`).set(as('head', ids.w1)).send({})).status).toBe(400); // not pending any more
  const book = await api().get('/api/cash/book?from=2020-01-01&to=2030-01-01').set(as('acct', ids.w1));
  expect(book.body.totalOut).toBeGreaterThanOrEqual(38000);
  expect((await api().post('/api/cash/expense-categories').set(as('acct', ids.w1)).send({ name: 'Cov Cat', nature: 'direct' })).status).toBe(200);
  expect((await api().get('/api/cash/book').set(as('cashier', ids.w1))).status).toBe(403);
});

// ---------------- approvals, business, analytics ----------------
test('approvals inbox: statuses and mine; business profile/settings/print prefs; dashboard + every report', async () => {
  expect((await api().get('/api/approvals?status=used').set(as('admin', ids.w1))).body.length).toBeGreaterThan(3);
  expect((await api().get('/api/approvals?status=rejected').set(as('admin', ids.w1))).body.length).toBeGreaterThan(1);
  expect((await api().get('/api/approvals/mine').set(as('store', ids.w1))).body.length).toBeGreaterThan(0);
  expect((await api().get('/api/business/public')).body.name).toBeTruthy();
  expect((await api().put('/api/business/profile').set(as('admin', ids.w1)).send({ ntn: '111', strn: '222' })).body.ntn).toBe('111');
  expect((await api().put('/api/business/profile').set(as('head', ids.w1)).send({ ntn: 'x' })).status).toBe(403);
  expect((await api().put('/api/business/settings').set(as('admin', ids.w1)).send({ values: { 'invoice.showSqft': true } })).status).toBe(200);
  expect((await api().put('/api/business/settings').set(as('head', ids.w1)).send({ branch: true, values: { 'invoice.footer': 'Branch footer' } })).status).toBe(200);
  const s = await api().get('/api/business/settings').set(as('head', ids.w1));
  expect([s.body['invoice.showSqft'], s.body['invoice.footer']]).toEqual([true, 'Branch footer']);
  expect((await api().get('/api/business/settings').set(as('head2', ids.w2))).body['invoice.footer']).toBe('Thank you for your business.');
  expect((await api().put('/api/business/settings').set(as('admin', ids.w1)).send({ values: { nope: 1 } })).status).toBe(400);
  expect((await api().put('/api/business/print-preferences').set(as('cashier', ids.w1)).send({ docType: 'invoice_retail', layout: 'a5' })).status).toBe(200);
  expect((await api().get('/api/business/print-preferences').set(as('cashier', ids.w1))).body[0].layout).toBe('a5');
  const dash = await api().get('/api/analytics/dashboard?from=2020-01-01').set(as('head', ids.w1));
  expect(dash.body.byWarehouse.length).toBe(1);
  expect(dash.body.total.creditOutstanding).toBeGreaterThan(0);
  const dashCashier = await api().get('/api/analytics/dashboard').set(as('cashier', ids.w1));
  expect(dashCashier.body.total.realisedProfit).toBeUndefined();
  for (const key of ['sales-register', 'profit-by-item', 'purchase-register', 'stock-summary', 'tax', 'expenses', 'gate-register']) {
    const r = await api().get(`/api/analytics/reports/${key}?from=2020-01-01`).set(as('admin', 'all'));
    expect([key, r.status]).toEqual([key, 200]);
  }
  expect((await api().get('/api/analytics/reports/profit-by-item').set(as('cashier', ids.w1))).status).toBe(403);
  expect((await api().get('/api/analytics/reports/nope').set(as('admin', 'all'))).status).toBe(404);
});

test('legacy modules are off; everything still balances', async () => {
  expect((await api().get('/api/inventory/products').set(as('admin', ids.w1))).status).toBe(410);
  expect((await api().get('/api/suppliers/orders').set(as('admin', ids.w1))).status).toBe(410);
  const check = await api().get('/api/stock/check').set(as('admin', 'all'));
  expect(check.body.problems).toEqual([]);
});
