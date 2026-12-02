// Local-test feedback: bonus quantity, sale prices from a purchase, last purchase rate for orders,
// every invoice gets its gate pass, clear duplicate-code messages, skipping the first password change,
// and import stock for sizes that have none.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Role, Product, ProductVariant, Unit, WarehouseStock, User, VariantPrice, GatePass, PartyLedger } = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who, wh = ids.w) => ({ Authorization: `Bearer ${tok[who]}`, 'X-Warehouse-Id': wh });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => (await api().post('/api/auth/login').send({ login: l, password: p })).body.token;
const stockRow = (variantId = ids.variant) => WarehouseStock.findOne({ where: { warehouseId: ids.w, variantId } });

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'BON', name: 'Bonus Test', type: 'both' }), 'w').id;
  const role = await Role.findOne({ where: { code: 'purchase_officer' } });
  ok(await api().post('/api/users').set({ Authorization: `Bearer ${tok.owner}` }).send({ name: 'Bonus buyer', email: 'bon-buyer@test.local', phone: '03170000001', password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: role.id }] }), 'buyer');
  await User.update({ mustChangePassword: false }, { where: { email: 'bon-buyer@test.local' } });
  tok.buyer = await login('bon-buyer@test.local', 'Pass12345');
  ids.pcs = (await Unit.findOne({ where: { code: 'pcs' } })).id;
  const created = ok(await api().post('/api/catalog/products').set(as('owner')).send({ name: 'Bonus Test Panel', itemType: 'paneling',
    variants: [{ lengthValue: 9, lengthUnit: 'ft', widthValue: 6, widthUnit: 'in', barcode: 'BON-111', prices: [{ unitCode: 'pcs', priceType: 'retail', price: 900 }] }] }), 'item');
  ids.variant = (await ProductVariant.findOne({ where: { productId: created.id } })).id;
  ids.supplier = ok(await api().post('/api/parties/suppliers').set(as('owner')).send({ name: 'Bonus Supplier' }), 'supplier').id;
});

test('bonus quantity: stock gets qty + bonus, the supplier is charged for qty only, cost spread over all pieces', async () => {
  const bill = ok(await api().post('/api/purchase/bills').set(as('owner')).send({ supplierId: ids.supplier, supplierBillNo: 'B-1', direct: true,
    items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 10, bonusQty: 2, rate: 120 }] }), 'bill');
  expect(Number(bill.grandTotal)).toBe(1200);
  const st = await stockRow();
  expect(Number(st.qty)).toBe(12);
  expect(Number(st.avgCost)).toBeCloseTo(100, 2); // 1200 / 12 pieces
  const owed = (await PartyLedger.findAll({ where: { partyType: 'supplier', partyId: ids.supplier } })).reduce((a, r) => a + Number(r.credit) - Number(r.debit), 0);
  expect(owed).toBe(1200);
  const list = ok(await api().get('/api/purchase/bills').set(as('owner')), 'list');
  const line = list.find(b => b.id === bill.id).Items[0];
  expect(Number(line.qty)).toBe(10);
  expect(Number(line.bonusQty)).toBe(2);
  const bad = await api().post('/api/purchase/bills').set(as('owner')).send({ supplierId: ids.supplier, direct: true,
    items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1, rate: 1 }, { variantId: ids.variant, unitId: ids.pcs, qty: 2, rate: 1 }] });
  expect(bad.status).toBe(400);
  expect(bad.body.message).toMatch(/listed twice/);
});

test('sale prices typed on a purchase become the common prices; at or below cost is refused; needs the price right', async () => {
  ok(await api().post('/api/purchase/bills').set(as('owner')).send({ supplierId: ids.supplier, supplierBillNo: 'B-2', direct: true,
    items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 5, rate: 100, retailPrice: 150, wholesalePrice: 130 }] }), 'with prices');
  const price = async (type) => Number((await VariantPrice.findOne({ where: { variantId: ids.variant, unitId: ids.pcs, priceType: type, warehouseId: null, effectiveTo: null } })).price);
  expect(await price('retail')).toBe(150);
  expect(await price('wholesale')).toBe(130);
  const before = Number((await stockRow()).qty);
  const low = await api().post('/api/purchase/bills').set(as('owner')).send({ supplierId: ids.supplier, supplierBillNo: 'B-3', direct: true,
    items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 5, rate: 100, retailPrice: 100 }] });
  expect(low.status).toBe(400);
  expect(low.body.message).toMatch(/Retail price of Bonus Test Panel .* at or below its purchase rate/);
  expect(Number((await stockRow()).qty)).toBe(before); // nothing saved
  const noRight = await api().post('/api/purchase/bills').set(as('buyer')).send({ supplierId: ids.supplier, supplierBillNo: 'B-4', direct: true,
    items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1, rate: 100, retailPrice: 200 }] });
  expect(noRight.status).toBe(403);
});

test('last purchase rate per piece for a purchase order', async () => {
  const rates = ok(await api().get('/api/purchase/last-rates').query({ variantIds: ids.variant }).set(as('owner')), 'rates');
  expect(rates[ids.variant].ratePcs).toBe(100); // newest posted purchase: 5 pcs at 100
  const po = ok(await api().post('/api/purchase/orders').set(as('owner')).send({ supplierId: ids.supplier, items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 3, rate: rates[ids.variant].ratePcs }] }), 'po');
  expect(Number(po.grandTotal)).toBe(300);
  expect(Number((await stockRow()).qty)).toBe(17); // an order never moves stock
});

test('every posted invoice (retail and wholesale) gets its gate pass', async () => {
  const c = ok(await api().post('/api/parties/customers').set(as('owner')).send({ name: 'Bonus Customer', phone: '03179999999', customerType: 'wholesale', priceType: 'wholesale', creditLimit: 900000 }), 'c').id;
  for (const body of [
    { saleType: 'wholesale', customerId: c, items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 2 }] },
    { saleType: 'retail', items: [{ variantId: ids.variant, unitId: ids.pcs, qty: 1 }], payments: [{ method: 'cash', amount: 150 }] },
  ]) {
    const inv = ok(await api().post('/api/selling/invoices').set(as('owner')).send(body), body.saleType);
    expect(inv.gatePass?.docNo).toBeTruthy();
    const pass = await GatePass.findOne({ where: { refType: 'invoice', refId: inv.id } });
    expect(pass).toBeTruthy();
    const full = ok(await api().get(`/api/selling/invoices/${inv.id}`).set(as('owner')), 'invoice');
    expect(full.gatePasses[0].Items.length).toBe(1);
  }
});

test('a code or barcode already used says which item has it', async () => {
  const r = await api().post('/api/catalog/products').set(as('owner')).send({ name: 'Bonus Copy Panel', itemType: 'paneling',
    variants: [{ lengthValue: 8, lengthUnit: 'ft', widthValue: 6, widthUnit: 'in', barcode: 'BON-111', prices: [{ unitCode: 'pcs', priceType: 'retail', price: 900 }] }] });
  expect(r.status).toBe(400);
  expect(r.body.message).toBe('Barcode "BON-111" is already used by Bonus Test Panel (9 ft × 6 in). Enter a different barcode.');
  const v = await ProductVariant.findByPk(ids.variant);
  const s = await api().post('/api/catalog/products').set(as('owner')).send({ name: 'Bonus Copy Panel', itemType: 'paneling',
    variants: [{ sku: v.sku, lengthValue: 8, lengthUnit: 'ft', prices: [{ unitCode: 'pcs', priceType: 'retail', price: 900 }] }] });
  expect(s.status).toBe(400);
  expect(s.body.message).toMatch(new RegExp(`Item code \\(SKU\\) "${v.sku}" is already used by Bonus Test Panel`));
  expect(await Product.count({ where: { name: 'Bonus Copy Panel' } })).toBe(0);
});

test('first-login password change can be skipped', async () => {
  const role = await Role.findOne({ where: { code: 'cashier' } });
  ok(await api().post('/api/users').set({ Authorization: `Bearer ${tok.owner}` }).send({ name: 'Skip user', email: 'bon-skip@test.local', phone: '03170000002', password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: role.id }] }), 'user');
  const t = await login('bon-skip@test.local', 'Pass12345');
  const blocked = await api().get('/api/stock').set({ Authorization: `Bearer ${t}`, 'X-Warehouse-Id': ids.w });
  expect(blocked.status).toBe(403);
  ok(await api().post('/api/auth/skip-password-change').set({ Authorization: `Bearer ${t}` }), 'skip');
  expect((await User.findOne({ where: { email: 'bon-skip@test.local' } })).mustChangePassword).toBe(false);
  expect((await api().get('/api/stock').set({ Authorization: `Bearer ${t}`, 'X-Warehouse-Id': ids.w })).status).toBe(200);
});

test('item import puts stock on an existing size only where it has none', async () => {
  const created = ok(await api().post('/api/catalog/products').set(as('owner')).send({ name: 'Zero Stock Panel', itemType: 'paneling',
    variants: [{ lengthValue: 10, lengthUnit: 'ft', widthValue: 8, widthUnit: 'in', prices: [{ unitCode: 'pcs', priceType: 'retail', price: 500 }] }] }), 'zero item');
  const zv = await ProductVariant.findOne({ where: { productId: created.id } });
  const row = { _row: 2, itemName: 'Zero Stock Panel', itemType: 'paneling', length: 10, lengthUnit: 'ft', width: 8, widthUnit: 'in', sku: zv.sku, pcsPerPack: 1, retailPiece: 500, purchasePrice: 300, openingStock: { BON: 40 } };
  ok(await api().post('/api/catalog/products/import').set(as('owner')).send({ rows: [row] }), 'import 1');
  expect(Number((await stockRow(zv.id)).qty)).toBe(40);
  const again = ok(await api().post('/api/catalog/products/import').set(as('owner')).send({ rows: [row] }), 'import 2');
  expect(Number((await stockRow(zv.id)).qty)).toBe(40); // has stock now: left alone
  expect(again.notes.join(' ')).toMatch(/already have stock/);
});
