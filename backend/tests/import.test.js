// Excel / CSV imports: check first (nothing saved), then import; purchases add stock exactly like "New purchase".
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const {
  sequelize, Role, User, Product, ProductVariant, Unit, VariantUnit, WarehouseStock, PartyLedger, PurchaseBill, Supplier, Customer, Category, DocSequence, StockMovement,
} = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who, wh = ids.w) => ({ Authorization: `Bearer ${tok[who]}`, 'X-Warehouse-Id': wh });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const login = async (l, p) => (await api().post('/api/auth/login').send({ login: l, password: p })).body.token;
async function makeUser(key, roleCode) {
  const role = await Role.findOne({ where: { code: roleCode } });
  const email = `im-${key}@test.local`;
  ok(await api().post('/api/users').set({ Authorization: `Bearer ${tok.owner}` }).send({ name: `IM ${key}`, email, phone: `0318${String(Object.keys(tok).length).padStart(7, '0')}`, password: 'Pass12345', assignments: [{ warehouseId: ids.w, roleId: role.id }] }), email);
  await User.update({ mustChangePassword: false }, { where: { email } });
  tok[key] = await login(email, 'Pass12345');
}
const stock = async () => Number((await WarehouseStock.findOne({ where: { warehouseId: ids.w, variantId: ids.variant } }))?.qty || 0);
const supplierOwed = async () => {
  const rows = await PartyLedger.findAll({ where: { partyType: 'supplier', partyId: ids.supplier } });
  return rows.reduce((s, r) => s + Number(r.credit) - Number(r.debit), 0);
};
const seqNext = async (docType) => Number((await DocSequence.findOne({ where: { warehouseId: ids.w, docType } })).nextNo);
const imp = (url, rows, who = 'owner', dryRun = false) => api().post(url).set(as(who)).send({ rows, dryRun, fileName: 'test.xlsx' });

afterAll(async () => { await sequelize.close(); });

beforeAll(async () => {
  tok.owner = await login('owner@test.local', 'Owner12345');
  ids.w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'IMP', name: 'Import Branch', type: 'both' }), 'w').id;
  await makeUser('buyer', 'purchase_officer');
  await makeUser('cash', 'cashier');
  await makeUser('store', 'store_keeper');
  await makeUser('sales', 'salesman');
  const p = await Product.findOne({ where: { name: 'PVC Wall Panel - Walnut' } });
  const v = await ProductVariant.findOne({ where: { productId: p.id, sizeLabel: '10 ft × 8 in' } });
  ids.variant = v.id;
  ids.sku = v.sku;
  ids.box = (await Unit.findOne({ where: { code: 'box' } })).id;
  ids.boxFactor = Number((await VariantUnit.findOne({ where: { variantId: v.id, unitId: ids.box } })).factor);
  ids.supplier = ok(await api().post('/api/parties/suppliers').set(as('owner')).send({ name: 'Import Supplier Ltd', phone: '1' }), 'supplier').id;
});

test('purchase import: the check saves nothing; the import adds stock and the supplier account like New purchase; a bill is never entered twice', async () => {
  const rows = [
    { _row: 2, supplierName: 'import supplier ltd', supplierBillNo: 'SB-77', billDate: '2026-11-01', itemName: 'PVC Wall Panel - Walnut', size: '10ft x 8in', unit: 'box', qty: 3, rate: 7000, freightAmount: 500 },
    { _row: 3, supplierName: 'Import Supplier Ltd', supplierBillNo: 'SB-77', billDate: '01/11/2026', sku: ids.sku, unit: 'pcs', qty: 4, rate: 700, discountPercent: 10 },
  ];
  // the same item and unit twice in one bill is refused
  const twice = ok(await imp('/api/purchase/bills/import', [rows[0], { ...rows[0], _row: 3 }], 'buyer', true), 'twice');
  expect(twice.errors.map(e => e.message).join(' ')).toMatch(/already on row 2 of the same bill/);
  expect(twice.created).toBe(0);
  const before = { stock: await stock(), owed: await supplierOwed(), bills: await PurchaseBill.count(), pb: await seqNext('PB'), moves: await StockMovement.count() };

  const check = ok(await imp('/api/purchase/bills/import', rows, 'buyer', true), 'check');
  expect([check.dryRun, check.created, check.errors]).toEqual([true, 1, []]);
  expect(check.results[0]).toMatchObject({ rows: [2, 3], action: 'create', label: 'Import Supplier Ltd · bill SB-77' });
  expect(check.results[0].detail).toMatch(/2 line\(s\) · total Rs 23,520/);
  expect([await stock(), await supplierOwed(), await PurchaseBill.count(), await seqNext('PB'), await StockMovement.count()]).toEqual([before.stock, before.owed, before.bills, before.pb, before.moves]);

  const done = ok(await imp('/api/purchase/bills/import', rows, 'buyer'), 'import');
  expect([done.dryRun, done.created, done.errors]).toEqual([false, 1, []]);
  expect(await stock()).toBe(before.stock + 3 * ids.boxFactor + 4);
  const bill = await PurchaseBill.findOne({ where: { supplierBillNo: 'SB-77' } });
  expect([Number(bill.grandTotal), bill.status, bill.isDirect, bill.warehouseId]).toEqual([3 * 7000 + 4 * 630, 'posted', true, ids.w]);
  expect(new Date(bill.billDate).toISOString().slice(0, 10)).toBe('2026-11-01');
  expect(done.results[0].detail).toContain(bill.docNo);
  expect(await supplierOwed()).toBe(before.owed + 23520);

  // the same file again: nothing is entered twice
  const again = ok(await imp('/api/purchase/bills/import', rows, 'buyer'), 'again');
  expect(again.created).toBe(0);
  expect(again.errors[0]).toMatchObject({ rows: [2, 3] });
  expect(again.errors[0].message).toMatch(new RegExp(`Bill SB-77 from Import Supplier Ltd is already entered as ${bill.docNo}`));
  expect(await stock()).toBe(before.stock + 3 * ids.boxFactor + 4);
  expect((await api().get('/api/stock/check').set(as('owner', 'all'))).body.problems).toEqual([]);
});

test('purchase import: clear errors per row, a bill with a bad row is skipped whole, rights are checked', async () => {
  const good = { supplierName: 'Import Supplier Ltd', supplierBillNo: 'SB-90', sku: ids.sku, unit: 'pcs', qty: 1, rate: 700 };
  const rows = [
    { ...good, _row: 2 },
    { ...good, _row: 3, sku: 'NO-SUCH-CODE' },
    { ...good, _row: 4, supplierBillNo: 'SB-91', supplierName: 'Unknown Supplier' },
    { ...good, _row: 5, supplierBillNo: 'SB-92', unit: 'roll' },
    { ...good, _row: 6, supplierBillNo: 'SB-93', qty: 0 },
    { ...good, _row: 7, supplierBillNo: '' },
    { ...good, _row: 8, supplierBillNo: 'SB-94', billDate: '31/02/2026' },
    { ...good, _row: 9, supplierBillNo: 'SB-95', billDate: '2099-01-01' },
    { ...good, _row: 10, supplierBillNo: 'SB-96', sku: '', itemName: 'PVC Wall Panel - Walnut' },
    { ...good, _row: 11, supplierBillNo: 'SB-97', rate: 'abc' },
    { ...good, _row: 12, supplierBillNo: 'SB-98' },
  ];
  const before = await stock();
  const r = ok(await imp('/api/purchase/bills/import', rows, 'owner'), 'import');
  const msg = Object.fromEntries(r.errors.map(e => [e.row, e.message]));
  expect(msg[3]).toBe('Item code "NO-SUCH-CODE" was not found');
  expect(msg[2]).toBe('Not imported, because another row of the same bill has an error');
  expect(msg[4]).toBe('Supplier "Unknown Supplier" was not found. Add the supplier first');
  expect(msg[5]).toMatch(/Unit "roll" is not set up for this item. Use /);
  expect(msg[6]).toBe('Quantity must be more than 0');
  expect(msg[7]).toBe('Supplier bill no. is missing');
  expect(msg[8]).toBe('Bill date is not a valid date');
  expect(msg[9]).toBe('Bill date cannot be in the future');
  expect(msg[10]).toMatch(/has more than one size. Enter the size or the item code/);
  expect(msg[11]).toBe('Rate must be a number');
  expect(r.created).toBe(1); // only SB-98
  expect(await stock()).toBe(before + 1);
  expect(await PurchaseBill.count({ where: { supplierBillNo: ['SB-90', 'SB-91', 'SB-92', 'SB-93', 'SB-94', 'SB-95', 'SB-96', 'SB-97'] } })).toBe(0);

  // rights: cashier, salesman and store keeper (no purchase bill right) are refused
  for (const who of ['cash', 'sales', 'store']) expect((await imp('/api/purchase/bills/import', [good], who, true)).status).toBe(403);
  // "All warehouses" is not a branch to receive stock in
  expect((await api().post('/api/purchase/bills/import').set(as('owner', 'all')).send({ rows: [good], dryRun: true })).status).toBe(400);
  expect((await imp('/api/purchase/bills/import', [], 'owner', true)).body.message).toBe('The file has no rows to import');
});

test('customer and supplier import: the check saves nothing; duplicates, bad values and credit rights are reported', async () => {
  const rows = [
    { _row: 2, name: 'Import Shop One', phone: '0300-1', customerType: 'Wholesale', isDailyBilling: 'yes', creditLimit: 50000, openingBalance: 12000 },
    { _row: 3, name: 'import shop one', city: 'Lahore' },
    { _row: 4, name: 'Import Shop Two', email: 'not-an-email' },
    { _row: 5, name: 'Import Shop Three', customerType: 'vip', isDailyBilling: 'maybe' },
    { _row: 6, name: '' },
  ];
  const check = ok(await imp('/api/parties/customers/import', rows, 'owner', true), 'check');
  expect([check.created, check.updated]).toEqual([1, 0]);
  expect(Object.fromEntries(check.errors.map(e => [e.row, e.message]))).toEqual({
    3: '"import shop one" is already on row 2 of this file',
    4: 'Email is not valid',
    5: 'Customer type must be retail or wholesale. Daily billing must be yes or no',
    6: 'Name is missing',
  });
  expect(await Customer.count({ where: { name: 'Import Shop One' } })).toBe(0);

  ok(await imp('/api/parties/customers/import', rows, 'owner'), 'import');
  const c = await Customer.findOne({ where: { name: 'Import Shop One' } });
  expect([c.customerType, c.priceType, c.isDailyBilling, Number(c.creditLimit)]).toEqual(['wholesale', 'wholesale', true, 50000]);
  const led = await PartyLedger.findAll({ where: { partyType: 'customer', partyId: c.id } });
  expect(led.reduce((s, x) => s + Number(x.debit) - Number(x.credit), 0)).toBe(12000);

  // a salesman may add customers but not set credit limits: the limit is left out and said so
  const s = ok(await imp('/api/parties/customers/import', [{ _row: 2, name: 'Import Shop One', creditLimit: 999999 }, { _row: 3, name: 'Import Shop Four', creditLimit: 5 }], 'sales'), 'salesman');
  expect([s.created, s.updated]).toEqual([1, 1]);
  expect(s.notes[0]).toMatch(/Credit limit and credit days were not changed on 2 row\(s\)/);
  expect(Number((await Customer.findOne({ where: { name: 'Import Shop One' } })).creditLimit)).toBe(50000);
  expect((await imp('/api/parties/customers/import', rows, 'cash', true)).status).toBe(403);

  const sup = ok(await imp('/api/parties/suppliers/import', [{ _row: 2, name: 'Import Supplier Two', paymentTermsDays: 'ten' }, { _row: 3, name: 'Import Supplier Three', paymentTermsDays: 15 }], 'buyer'), 'suppliers');
  expect([sup.created, sup.errors[0]?.message]).toEqual([1, 'Payment terms days must be a number']);
  expect((await Supplier.findOne({ where: { name: 'Import Supplier Three' } })).paymentTermsDays).toBe(15);
});

test('item import: the check saves nothing (not even a new category); an item with a bad row is skipped whole', async () => {
  const rows = [
    { _row: 2, itemName: 'Import Check Panel', itemType: 'paneling', category: 'Import Check Category', length: 10, lengthUnit: 'ft', width: 8, widthUnit: 'in', packUnit: 'box', pcsPerPack: 10, retailPiece: 900, purchasePrice: 600, openingStock: { IMP: 30 } },
    { _row: 3, itemName: 'Import Check Panel', length: 9, lengthUnit: 'ft', width: 8, widthUnit: 'in', retailPiece: 800 },
    { _row: 4, itemName: 'Import Bad Panel', length: 9, lengthUnit: 'yards', retailPiece: 'cheap' },
    { _row: 5, itemName: 'Import Bad Panel', length: 10, lengthUnit: 'ft', retailPiece: 100 },
    { _row: 6, itemName: 'Import Bad Type', itemType: 'furniture' },
  ];
  const check = ok(await imp('/api/catalog/products/import', rows, 'owner', true), 'check');
  expect([check.dryRun, check.created]).toEqual([true, 1]);
  expect(check.results[0]).toMatchObject({ rows: [2, 3], action: 'create', label: 'Import Check Panel', detail: '2 size(s) · stock in file 30 pcs' });
  expect(Object.fromEntries(check.errors.map(e => [e.row, e.message]))).toEqual({
    4: 'Retail piece must be a number. Length unit must be ft, in, mm, cm or m',
    5: 'Not imported, because another row of the same item has an error',
    6: 'Item type must be paneling or hardware',
  });
  expect(await Product.count({ where: { name: 'Import Check Panel' } })).toBe(0);
  expect(await Category.count({ where: { name: 'Import Check Category' } })).toBe(0);

  const done = ok(await imp('/api/catalog/products/import', rows, 'owner'), 'import');
  expect([done.created, done.errors.length]).toEqual([1, 3]);
  const p = await Product.findOne({ where: { name: 'Import Check Panel' }, include: [{ model: ProductVariant, as: 'Variants' }] });
  expect(p.Variants.length).toBe(2);
  const big = p.Variants.find(v => v.sizeLabel === '10 ft × 8 in');
  expect(Number((await WarehouseStock.findOne({ where: { warehouseId: ids.w, variantId: big.id } })).qty)).toBe(30);
  expect(await Category.count({ where: { name: 'Import Check Category' } })).toBe(1);
  expect(await Product.count({ where: { name: 'Import Bad Panel' } })).toBe(0);
  expect((await imp('/api/catalog/products/import', rows, 'sales', true)).status).toBe(403);
});
