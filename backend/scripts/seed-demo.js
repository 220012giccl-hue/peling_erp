// Demo data for a PVC paneling + hardware business: 3 warehouses, staff for every role,
// suppliers, customers, ~35 item sizes with opening stock, and a week of transactions
// (purchases, transfer, retail + wholesale sales, receipts, return, expenses, approvals).
// Everything goes through the real API, so all rules apply. Usage: npm run seed:demo
// Credentials are listed at the end of README.md.
require('dotenv').config();
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { app } = require('../server');
const m = require('../models');

const PASS = { owner: 'Owner1234', admin: 'Admin1234', staff: 'Demo1234' };
const api = () => request(app);
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

async function login(email, password) {
  return must(await api().post('/api/auth/login').send({ login: email, password }), `login ${email}`).token;
}
const H = (token, wh) => ({ Authorization: `Bearer ${token}`, ...(wh ? { 'X-Warehouse-Id': wh } : {}) });

const WAREHOUSES = [
  { code: 'HO', name: 'Head Office Warehouse', city: 'Lahore', type: 'both', isHeadOffice: true },
  { code: 'LHR', name: 'Lahore Shop', city: 'Lahore', type: 'shop' },
  { code: 'FSD', name: 'Faisalabad Branch', city: 'Faisalabad', type: 'both' },
];
const USERS = [
  ['Admin User', 'admin@erp.local', '03001000001', 'admin', null, true],
  ['Audit Officer', 'auditor@erp.local', '03001000002', 'auditor', null, true],
  ['Usman Ali (HO Head)', 'usman.head@erp.local', '03001000011', 'wh_manager', 'HO'],
  ['Bilal Ahmed (Purchase)', 'bilal.purchase@erp.local', '03001000012', 'purchase_officer', 'HO'],
  ['Kamran Khan (Store)', 'kamran.store@erp.local', '03001000013', 'store_keeper', 'HO'],
  ['Rashid Gate (HO)', 'rashid.gate@erp.local', '03001000014', 'gate_keeper', 'HO'],
  ['Nadia Accounts', 'nadia.accounts@erp.local', '03001000015', 'accountant', 'HO'],
  ['Imran Shah (LHR Head)', 'imran.head@erp.local', '03001000021', 'wh_manager', 'LHR'],
  ['Sana Cashier (LHR)', 'sana.cashier@erp.local', '03001000022', 'cashier', 'LHR'],
  ['Faisal Sales (LHR)', 'faisal.sales@erp.local', '03001000023', 'salesman', 'LHR'],
  ['Akram Gate (LHR)', 'akram.gate@erp.local', '03001000024', 'gate_keeper', 'LHR'],
  ['Tariq Mehmood (FSD Head)', 'tariq.head@erp.local', '03001000031', 'wh_manager', 'FSD'],
  ['Zain Cashier (FSD)', 'zain.cashier@erp.local', '03001000032', 'cashier', 'FSD'],
  ['Saeed Store (FSD)', 'saeed.store@erp.local', '03001000033', 'store_keeper', 'FSD'],
];
const SUPPLIERS = [
  ['Pak PVC Industries', 'Lahore', '042-35111222', 30], ['Crown Panels (Pvt) Ltd', 'Karachi', '021-34556677', 45],
  ['Al-Noor Hardware Traders', 'Lahore', '042-37223344', 15], ['Zeeshan Aluminium Works', 'Faisalabad', '041-26009988', 0],
];
const CUSTOMERS = [
  ['Ali Traders', 'wholesale', '0300-4111111', 'Lahore', 200000, 30], ['Madina Decor', 'wholesale', '0300-4222222', 'Lahore', 300000, 30],
  ['Rehman Interiors', 'wholesale', '0321-4333333', 'Lahore', 150000, 15], ['Hassan Building Material', 'wholesale', '0300-6444444', 'Faisalabad', 500000, 45],
  ['Noor Ceiling Works', 'wholesale', '0333-6555555', 'Faisalabad', 100000, 15], ['City Hardware Store', 'wholesale', '0301-4666666', 'Lahore', 250000, 30],
  ['Ahmed Khan', 'retail', '0345-1234567', 'Lahore', 0, 0], ['Farah Naz', 'retail', '0300-7654321', 'Lahore', 0, 0], ['Bilal Contractor', 'retail', '0321-9998877', 'Faisalabad', 20000, 7],
];

// [itemName, itemType, category, design, colour, L, Lu, W, Wu, packUnit, pcsPerPack, retailPiece, retailPack, wholesalePack, wholesalePiece, purchasePrice/pc, minStock, stock HO, LHR, FSD]
const panel = (design, colour) => [
  ['PVC Wall Panel - ' + design, 'paneling', 'PVC Wall Panels', design, colour, 10, 'ft', 8, 'in', 'box', 10, 950, 9000, 8800, '', 720, 40, 300, 80, 60],
  ['PVC Wall Panel - ' + design, 'paneling', 'PVC Wall Panels', design, colour, 12, 'ft', 10, 'in', 'box', 8, 1350, 10400, 10000, '', 1020, 32, 160, 40, 24],
];
const ITEMS = [
  ...panel('Walnut', 'Brown'), ...panel('Teak', 'Golden brown'), ...panel('White Marble', 'White'), ...panel('Grey Marble', 'Grey'), ...panel('Golden Oak', 'Oak'), ...panel('Black Marble', 'Black'),
  ['PVC Ceiling Panel - White Plain', 'paneling', 'PVC Ceiling Panels', 'White Plain', 'White', 10, 'ft', 10, 'in', 'box', 10, 800, 7600, 7400, '', 600, 40, 400, 100, 80],
  ['PVC Ceiling Panel - White Line', 'paneling', 'PVC Ceiling Panels', 'White Line', 'White', 10, 'ft', 10, 'in', 'box', 10, 850, 8100, 7900, '', 640, 40, 300, 60, 40],
  ['PVC Ceiling Panel - Wooden', 'paneling', 'PVC Ceiling Panels', 'Wooden', 'Brown', 10, 'ft', 10, 'in', 'box', 10, 900, 8600, 8300, '', 680, 30, 200, 50, 30],
  ['WPC Fluted Panel - Teak', 'paneling', 'WPC / Fluted Panels', 'Teak', 'Brown', 9.5, 'ft', 6, 'in', 'box', 6, 1650, 9600, 9300, '', 1250, 24, 120, 36, 24],
  ['WPC Fluted Panel - Walnut', 'paneling', 'WPC / Fluted Panels', 'Walnut', 'Dark brown', 9.5, 'ft', 6, 'in', 'box', 6, 1650, 9600, 9300, '', 1250, 24, 90, 30, 18],
  ['WPC Fluted Panel - Grey', 'paneling', 'WPC / Fluted Panels', 'Grey', 'Grey', 9.5, 'ft', 6, 'in', 'box', 6, 1650, 9600, 9300, '', 1250, 24, 60, 18, 12],
  ['WPC Louver Panel - Oak', 'paneling', 'WPC / Fluted Panels', 'Oak', 'Oak', 9.5, 'ft', 6, 'in', 'box', 4, 2200, 8500, 8200, '', 1700, 16, 48, 16, 8],
  ['UV Marble Sheet - Carrara White', 'paneling', 'UV Marble Sheets', 'Carrara', 'White', 8, 'ft', 4, 'ft', '', 1, 6500, '', '', 5900, 5000, 5, 40, 10, 6],
  ['UV Marble Sheet - Emperador Brown', 'paneling', 'UV Marble Sheets', 'Emperador', 'Brown', 8, 'ft', 4, 'ft', '', 1, 6500, '', '', 5900, 5000, 5, 30, 8, 4],
  ['UV Marble Sheet - Black Galaxy', 'paneling', 'UV Marble Sheets', 'Black Galaxy', 'Black', 8, 'ft', 4, 'ft', '', 1, 6800, '', '', 6200, 5300, 5, 20, 6, 4],
  ['L-Angle Profile - White', 'paneling', 'Profiles & Trims', 'L-angle', 'White', 10, 'ft', '', '', 'set', 20, 180, 3400, 3200, '', 120, 60, 400, 120, 80],
  ['L-Angle Profile - Walnut', 'paneling', 'Profiles & Trims', 'L-angle', 'Walnut', 10, 'ft', '', '', 'set', 20, 190, 3600, 3400, '', 130, 60, 300, 80, 60],
  ['J-Trim Profile - White', 'paneling', 'Profiles & Trims', 'J-trim', 'White', 10, 'ft', '', '', 'set', 20, 170, 3200, 3000, '', 110, 60, 300, 100, 60],
  ['Corner Profile - White', 'paneling', 'Profiles & Trims', 'Corner', 'White', 10, 'ft', '', '', 'set', 20, 200, 3800, 3600, '', 140, 40, 200, 60, 40],
  ['Skirting 4 inch - White', 'paneling', 'Profiles & Trims', 'Skirting', 'White', 10, 'ft', 4, 'in', 'set', 10, 350, 3300, 3100, '', 250, 30, 150, 50, 30],
  ['Ceiling Moulding - White', 'paneling', 'Profiles & Trims', 'Moulding', 'White', 10, 'ft', 2, 'in', 'set', 20, 160, 3000, 2800, '', 100, 40, 200, 60, 40],
  ['Self-drilling Screw 1 inch', 'hardware', 'Fixing', '', '', 1, 'in', '', '', 'pkt', 100, 4, 350, 330, '', 2.5, 500, 5000, 1500, 1000],
  ['Self-drilling Screw 1.5 inch', 'hardware', 'Fixing', '', '', 1.5, 'in', '', '', 'pkt', 100, 5, 450, 420, '', 3.2, 500, 4000, 1200, 800],
  ['Self-drilling Screw 2 inch', 'hardware', 'Fixing', '', '', 2, 'in', '', '', 'pkt', 100, 6, 540, 500, '', 4, 500, 3000, 1000, 600],
  ['Wall Plug 6 mm', 'hardware', 'Fixing', '', '', '', '', '', '', 'pkt', 100, 2, 180, 160, '', 1.2, 500, 6000, 2000, 1000],
  ['Wall Plug 8 mm', 'hardware', 'Fixing', '', '', '', '', '', '', 'pkt', 100, 2.5, 220, 200, '', 1.5, 500, 4000, 1500, 800],
  ['Silicone Sealant Clear 300 ml', 'hardware', 'Adhesives & Sealants', 'Clear', 'Clear', '', '', '', '', 'box', 24, 650, 15000, 14400, '', 480, 48, 480, 144, 96],
  ['Silicone Sealant White 300 ml', 'hardware', 'Adhesives & Sealants', 'White', 'White', '', '', '', '', 'box', 24, 650, 15000, 14400, '', 480, 48, 240, 96, 48],
  ['Panel Adhesive 1 kg', 'hardware', 'Adhesives & Sealants', '', '', '', '', '', '', '', 1, 1200, '', '', 1050, 900, 20, 150, 50, 30],
  ['Cutter Blade (pack of 10)', 'hardware', 'Tools', '', '', '', '', '', '', 'pkt', 10, 60, 550, 500, '', 38, 50, 500, 150, 100],
  ['Hand Cutter', 'hardware', 'Tools', '', '', '', '', '', '', '', 1, 450, '', '', 400, 320, 10, 60, 20, 10],
  ['Measuring Tape 5 m', 'hardware', 'Tools', '', '', '', '', '', '', '', 1, 350, '', '', 300, 240, 10, 60, 20, 10],
  ['Aluminium Channel 10 ft', 'hardware', 'Framing', '', 'Silver', 10, 'ft', '', '', 'set', 10, 420, 4000, 3800, '', 310, 50, 300, 80, 50],
  ['GI Channel 10 ft', 'hardware', 'Framing', '', '', 10, 'ft', '', '', 'set', 10, 380, 3600, 3400, '', 280, 50, 200, 50, 30],
  ['LED Strip Profile 10 ft', 'hardware', 'Lighting & accessories', '', '', 10, 'ft', '', '', '', 1, 900, '', '', 820, 650, 20, 100, 30, 20],
  ['Spot Light 3W', 'hardware', 'Lighting & accessories', '', 'Warm white', '', '', '', '', 'box', 50, 180, 8500, 8000, '', 120, 100, 1000, 300, 200],
];

async function main() {
  const t0 = Date.now();
  if (await m.Customer.findOne({ where: { name: 'Ali Traders' } })) {
    console.log('Demo data already present (customer "Ali Traders" exists). Nothing done.');
    return;
  }

  // Owner: known password, no forced change. Remove the migration sample items.
  const owner = await m.User.findOne({ where: { isOwner: true } });
  await owner.update({ passwordHash: await bcrypt.hash(PASS.owner, 12), mustChangePassword: false, failedLoginCount: 0, lockedUntil: null });
  const samples = await m.Product.findAll({ where: { isSample: true }, include: [{ model: m.ProductVariant, as: 'Variants' }] });
  const sampleVariants = samples.flatMap(p => p.Variants.map(v => v.id));
  if (sampleVariants.length && !(await m.StockMovement.count({ where: { variantId: sampleVariants } }))) {
    await m.VariantPrice.destroy({ where: { variantId: sampleVariants } });
    await m.VariantUnit.destroy({ where: { variantId: sampleVariants } });
    await m.WarehouseStock.destroy({ where: { variantId: sampleVariants } });
    await m.ProductVariant.destroy({ where: { id: sampleVariants } });
    await m.Product.destroy({ where: { isSample: true } });
  }
  const ownerT = await login(owner.email, PASS.owner);
  must(await api().put('/api/business/profile').set(H(ownerT, 'all')).send({ name: 'Al-Madina Paneling & Hardware', phone: '042-35000000', address: 'Main Ferozepur Road, Lahore', ntn: '1234567-8', strn: '32-77-8888-999-01' }), 'profile');

  // Warehouses
  const wh = {};
  const ho = await m.Warehouse.findOne({ where: { isHeadOffice: true } });
  must(await api().put(`/api/warehouses/${ho.id}`).set(H(ownerT, 'all')).send(WAREHOUSES[0]), 'HO');
  wh.HO = ho.id;
  for (const w of WAREHOUSES.slice(1)) wh[w.code] = must(await api().post('/api/warehouses').set(H(ownerT, 'all')).send(w), w.code).id;

  // Users
  const roles = Object.fromEntries((await m.Role.findAll()).map(r => [r.code, r.id]));
  const tokens = {};
  for (const [name, email, phone, role, code, all] of USERS) {
    const password = role === 'admin' ? PASS.admin : PASS.staff;
    const body = { name, email, phone, password, allWarehouses: !!all, assignments: [{ warehouseId: code ? wh[code] : null, roleId: roles[role] }], defaultWarehouseId: code ? wh[code] : wh.HO };
    const u = must(await api().post('/api/users').set(H(ownerT, 'all')).send(body), email);
    await m.User.update({ mustChangePassword: false }, { where: { id: u.id } });
    tokens[email] = await login(email, password);
    if (role === 'wh_manager') must(await api().put(`/api/warehouses/${wh[code]}`).set(H(ownerT, 'all')).send({ headUserId: u.id }), `head ${code}`);
  }
  const T = (email) => tokens[email];

  // Opening cash per branch and a bank account at head office
  for (const [code, cash] of [['HO', 50000], ['LHR', 20000], ['FSD', 15000]]) {
    await m.CashAccount.update({ openingBalance: cash }, { where: { warehouseId: wh[code], type: 'cash', isDefault: true } });
  }
  const bank = must(await api().post('/api/cash/accounts').set(H(ownerT, wh.HO)).send({ name: 'HBL Current A/C', type: 'bank', bankName: 'Habib Bank', accountNo: '0012-3456789-01', openingBalance: 1500000 }), 'bank');

  // Suppliers & customers
  const sup = {};
  for (const [name, city, phone, terms] of SUPPLIERS) sup[name] = must(await api().post('/api/parties/suppliers').set(H(ownerT, wh.HO)).send({ name, city, phone, paymentTermsDays: terms }), name).id;
  const cust = {};
  for (const [name, type, phone, city, limit, days] of CUSTOMERS) {
    cust[name] = must(await api().post('/api/parties/customers').set(H(ownerT, wh.HO)).send({ name, customerType: type, priceType: type, phone, city, creditLimit: limit, creditDays: days }), name).id;
  }

  // Items with opening stock (per warehouse code)
  const rows = ITEMS.map(([itemName, itemType, category, design, colour, length, lengthUnit, width, widthUnit, packUnit, pcsPerPack, retailPiece, retailPack, wholesalePack, wholesalePiece, purchasePrice, minStock, sHO, sLHR, sFSD]) => ({
    itemName, itemType, category, design, colour, length, lengthUnit, width, widthUnit, packUnit, pcsPerPack, retailPiece, retailPack, wholesalePack, wholesalePiece, purchasePrice,
    minStock: Math.ceil(minStock / 4),
    openingStock: { HO: sHO, LHR: sLHR, FSD: sFSD },
  }));
  const imp = must(await api().post('/api/catalog/products/import').set(H(ownerT, wh.HO)).send({ rows }), 'import');
  if (imp.errors.length) throw new Error('Import errors: ' + JSON.stringify(imp.errors));

  const V = async (name, size) => {
    const p = await m.Product.findOne({ where: { name } });
    const v = await m.ProductVariant.findOne({ where: { productId: p.id, ...(size ? { sizeLabel: size } : {}) }, include: [{ model: m.VariantUnit, as: 'Units', include: [m.Unit] }] });
    const unit = (code) => v.Units.find(u => u.Unit.code === code)?.unitId;
    return { id: v.id, pcs: unit('pcs'), box: unit('box') || unit('pkt') || unit('set') };
  };
  const walnut10 = await V('PVC Wall Panel - Walnut', '10 ft × 8 in');
  const teak10 = await V('PVC Wall Panel - Teak', '10 ft × 8 in');
  const ceiling = await V('PVC Ceiling Panel - White Plain');
  const lAngle = await V('L-Angle Profile - White');
  const screw15 = await V('Self-drilling Screw 1.5 inch');
  const silicone = await V('Silicone Sealant Clear 300 ml');
  const adhesive = await V('Panel Adhesive 1 kg');
  const fluted = await V('WPC Fluted Panel - Teak');

  // ---- Purchases at HO ----
  const purchase = T('bilal.purchase@erp.local'), hoHead = T('usman.head@erp.local'), store = T('kamran.store@erp.local'), hoGate = T('rashid.gate@erp.local'), accounts = T('nadia.accounts@erp.local');
  const admin = T('admin@erp.local');
  // Big PO: above the head's limit → admin approves
  let po = must(await api().post('/api/purchase/orders').set(H(purchase, wh.HO)).send({ supplierId: sup['Pak PVC Industries'], expectedDate: '2026-11-10',
    items: [{ variantId: walnut10.id, unitId: walnut10.box, qty: 50, rate: 7000 }, { variantId: teak10.id, unitId: teak10.box, qty: 30, rate: 7000 }, { variantId: ceiling.id, unitId: ceiling.box, qty: 40, rate: 5800 }] }), 'PO1');
  const pend = must(await api().get('/api/approvals?status=pending').set(H(admin, wh.HO)), 'approvals');
  for (const a of pend.filter(x => x.type === 'po')) must(await api().post(`/api/approvals/${a.id}/approve`).set(H(admin, wh.HO)).send({ comment: 'ok' }), 'approve PO');
  const poFull = must(await api().get(`/api/purchase/orders/${po.id}`).set(H(store, wh.HO)), 'po');
  const grn = must(await api().post('/api/purchase/grns').set(H(store, wh.HO)).send({ purchaseOrderId: po.id, supplierChallanNo: 'PPI-4471', vehicleNo: 'LES-2210', freightAmount: 6000, labourAmount: 1500,
    items: poFull.Items.map(i => ({ purchaseOrderItemId: i.id, receivedQty: Number(i.qty), rejectedQty: i.variantId === teak10.id ? 1 : 0, rejectReason: i.variantId === teak10.id ? 'box crushed' : '' })) }), 'GRN1');
  must(await api().post(`/api/purchase/grns/${grn.id}/approve`).set(H(hoHead, wh.HO)), 'approve GRN');
  const bill = must(await api().post('/api/purchase/bills').set(H(purchase, wh.HO)).send({ supplierId: sup['Pak PVC Industries'], supplierBillNo: 'INV-2026-118', grnIds: [grn.id] }), 'bill1');
  must(await api().post('/api/purchase/payments').set(H(accounts, wh.HO)).send({ supplierId: sup['Pak PVC Industries'], amount: 300000, method: 'bank', cashAccountId: bank.id, reference: 'HBL-778899', allocations: [{ purchaseBillId: bill.id, amount: 300000 }] }), 'pay1');
  // Small hardware PO: head approves
  po = must(await api().post('/api/purchase/orders').set(H(purchase, wh.HO)).send({ supplierId: sup['Al-Noor Hardware Traders'],
    items: [{ variantId: screw15.id, unitId: screw15.box, qty: 50, rate: 300 }, { variantId: silicone.id, unitId: silicone.box, qty: 10, rate: 11000 }] }), 'PO2');
  const pend2 = must(await api().get('/api/approvals?status=pending').set(H(hoHead, wh.HO)), 'approvals2');
  for (const a of pend2.filter(x => x.type === 'po')) must(await api().post(`/api/approvals/${a.id}/approve`).set(H(hoHead, wh.HO)).send({}), 'approve PO2');
  // Direct cash purchase at FSD
  const fsdHead = T('tariq.head@erp.local');
  must(await api().post('/api/purchase/bills').set(H(fsdHead, wh.FSD)).send({ supplierId: sup['Zeeshan Aluminium Works'], supplierBillNo: 'ZAW-55', direct: true,
    items: [{ variantId: adhesive.id, unitId: adhesive.pcs, qty: 20, rate: 880 }] }), 'direct bill');

  // ---- Transfer HO → LHR ----
  const lhrHead = T('imran.head@erp.local'), lhrGate = T('akram.gate@erp.local');
  const tr = must(await api().post('/api/transfers').set(H(hoHead, wh.HO)).send({ toWarehouseId: wh.LHR, notes: 'Weekly stock for shop',
    items: [{ variantId: walnut10.id, unitId: walnut10.box, qty: 20 }, { variantId: teak10.id, unitId: teak10.box, qty: 10 }, { variantId: lAngle.id, unitId: lAngle.box, qty: 5 }] }), 'transfer');
  const disp = must(await api().post(`/api/transfers/${tr.id}/dispatch`).set(H(store, wh.HO)).send({ vehicleNo: 'LEB-7788', driverName: 'Allah Ditta', driverPhone: '0300-1112223' }), 'dispatch');
  must(await api().post(`/api/gate-passes/${disp.dispatchGatePassId}/verify`).set(H(hoGate, wh.HO)).send({}), 'verify out');
  const trItems = must(await api().get('/api/transfers').set(H(lhrHead, wh.LHR)), 'transfers').find(x => x.id === tr.id).Items;
  must(await api().post(`/api/transfers/${tr.id}/receive`).set(H(lhrHead, wh.LHR)).send({ items: trItems.map(i => ({ transferItemId: i.id, receivedQtyPcs: Number(i.sentQtyPcs) - (i.variantId === teak10.id ? 2 : 0), damagedQtyPcs: 0 })) }), 'receive');

  // ---- Retail at LHR ----
  const cashier = T('sana.cashier@erp.local');
  must(await api().post('/api/selling/sessions/open').set(H(cashier, wh.LHR)).send({ openingCash: 5000 }), 'open counter');
  const retail = async (items, cash, customerId) => must(await api().post('/api/selling/invoices').set(H(cashier, wh.LHR)).send({ saleType: 'retail', customerId, items, payments: [{ method: 'cash', amount: cash }] }), 'retail');
  const r1 = await retail([{ variantId: walnut10.id, unitId: walnut10.pcs, qty: 6 }, { variantId: lAngle.id, unitId: lAngle.pcs, qty: 4 }, { variantId: screw15.id, unitId: screw15.box, qty: 1 }], 6700 + 450);
  const r2 = await retail([{ variantId: ceiling.id, unitId: ceiling.box, qty: 2 }, { variantId: silicone.id, unitId: silicone.pcs, qty: 3 }], 15200 + 1950, cust['Ahmed Khan']);
  await retail([{ variantId: teak10.id, unitId: teak10.pcs, qty: 12 }, { variantId: adhesive.id, unitId: adhesive.pcs, qty: 2 }], 11400 + 2400);
  await retail([{ variantId: fluted.id, unitId: fluted.pcs, qty: 3 }], 4950, cust['Farah Naz']);
  // gate keeper verifies two of the retail passes
  for (const inv of [r1, r2]) {
    const full = must(await api().get(`/api/selling/invoices/${inv.id}`).set(H(lhrHead, wh.LHR)), 'inv');
    must(await api().post(`/api/gate-passes/${full.gatePasses[0].id}/verify`).set(H(lhrGate, wh.LHR)).send({}), 'verify retail');
  }
  // one return (1 pc walnut from r1, refund)
  const r1full = must(await api().get(`/api/selling/invoices/${r1.id}`).set(H(lhrHead, wh.LHR)), 'inv');
  const ret = must(await api().post('/api/selling/returns').set(H(lhrHead, wh.LHR)).send({ invoiceId: r1.id, reason: 'colour did not match', refund: true, items: [{ invoiceItemId: r1full.Items.find(i => i.variantId === walnut10.id).id, qty: 1, condition: 'good' }] }), 'return');
  must(await api().post(`/api/selling/returns/${ret.id}/receive`).set(H(lhrHead, wh.LHR)).send({}), 'receive return');
  // a discount above the cashier's limit → waits in approvals (left pending for the demo)
  await api().post('/api/selling/invoices').set(H(cashier, wh.LHR)).send({ saleType: 'retail', items: [{ variantId: walnut10.id, unitId: walnut10.pcs, qty: 10, discountPercent: 8 }], payments: [{ method: 'cash', amount: 8740 }] });
  must(await api().post('/api/selling/sessions/close').set(H(cashier, wh.LHR)).send({ countedCash: 5000 + 7150 + 17150 + 13800 + 4950 - 950 - 100, notes: 'Rs 100 short' }), 'day close');

  // ---- Wholesale ----
  const salesman = T('faisal.sales@erp.local');
  const w1 = must(await api().post('/api/selling/invoices').set(H(hoHead, wh.HO)).send({ saleType: 'wholesale', customerId: cust['Ali Traders'], items: [{ variantId: walnut10.id, unitId: walnut10.box, qty: 10 }, { variantId: ceiling.id, unitId: ceiling.box, qty: 5 }] }), 'ws1');
  const w1full = must(await api().get(`/api/selling/invoices/${w1.id}`).set(H(hoHead, wh.HO)), 'ws1');
  const gp1 = must(await api().post(`/api/selling/invoices/${w1.id}/dispatch`).set(H(store, wh.HO)).send({ items: [{ invoiceItemId: w1full.Items.find(i => i.variantId === walnut10.id).id, qty: 10 }], vehicleNo: 'LEC-4521', driverName: 'Shafiq' }), 'dispatch ws1');
  must(await api().post(`/api/gate-passes/${gp1.id}/verify`).set(H(hoGate, wh.HO)).send({}), 'verify ws1');
  must(await api().post('/api/selling/receipts').set(H(accounts, wh.HO)).send({ customerId: cust['Ali Traders'], amount: 50000, method: 'cash', allocations: [{ invoiceId: w1.id, amount: 50000 }] }), 'receipt ali');
  const w2 = must(await api().post('/api/selling/invoices').set(H(salesman, wh.LHR)).send({ saleType: 'wholesale', customerId: cust['Madina Decor'], items: [{ variantId: walnut10.id, unitId: walnut10.box, qty: 5 }, { variantId: lAngle.id, unitId: lAngle.box, qty: 2 }], payments: [{ method: 'cash', amount: 20000 }], extraCharges: 1500, extraChargeReason: 'Delivery' }), 'ws2');
  must(await api().post(`/api/selling/invoices/${w2.id}/dispatch`).set(H(lhrHead, wh.LHR)).send({ vehicleNo: 'LED-9090', driverName: 'Rafiq' }), 'dispatch ws2'); // left at the gate for the demo
  must(await api().post('/api/selling/invoices').set(H(hoHead, wh.HO)).send({ saleType: 'wholesale', customerId: cust['City Hardware Store'], items: [{ variantId: screw15.id, unitId: screw15.box, qty: 20 }, { variantId: silicone.id, unitId: silicone.box, qty: 3 }] }), 'ws3');
  // Quotation → order at FSD
  const qt = must(await api().post('/api/selling/quotations').set(H(fsdHead, wh.FSD)).send({ customerId: cust['Hassan Building Material'], items: [{ variantId: ceiling.id, unitId: ceiling.box, qty: 6 }, { variantId: fluted.id, unitId: fluted.box, qty: 2 }] }), 'quote');
  const so = must(await api().post('/api/selling/orders').set(H(fsdHead, wh.FSD)).send({ customerId: cust['Hassan Building Material'], quotationId: qt.id, items: qt.Items ? qt.Items.map(i => ({ variantId: i.variantId, unitId: i.unitId, qty: Number(i.qty) })) : [{ variantId: ceiling.id, unitId: ceiling.box, qty: 6 }, { variantId: fluted.id, unitId: fluted.box, qty: 2 }] }), 'order');
  must(await api().post(`/api/selling/orders/${so.id}/confirm`).set(H(fsdHead, wh.FSD)).send({}), 'confirm order');

  // ---- Expenses & adjustment ----
  const cats = must(await api().get('/api/cash/expense-categories').set(H(lhrHead, wh.LHR)), 'cats');
  const cat = (n) => cats.find(c => c.name === n).id;
  must(await api().post('/api/cash/expenses').set(H(lhrHead, wh.LHR)).send({ categoryId: cat('Rent'), amount: 25000, description: 'Shop rent November' }), 'rent');
  must(await api().post('/api/cash/expenses').set(H(lhrHead, wh.LHR)).send({ categoryId: cat('Electricity'), amount: 8200, description: 'LESCO bill' }), 'electricity');
  must(await api().post('/api/stock/adjustments').set(H(fsdHead, wh.FSD)).send({ reason: 'damage', notes: 'Rain damage in store', items: [{ variantId: ceiling.id, unitId: ceiling.pcs, qty: -2 }] }), 'adjust');
  // pay the freight expense from the GRN
  const pendingExp = must(await api().get('/api/cash/expenses?status=pending').set(H(accounts, wh.HO)), 'exp');
  for (const e of pendingExp) must(await api().post(`/api/cash/expenses/${e.id}/pay`).set(H(accounts, wh.HO)).send({}), 'pay expense');

  // Spread the documents over the last 30 days so reports look real.
  await require('./spread-demo-dates')();

  const check = must(await api().get('/api/stock/check').set(H(ownerT, 'all')), 'check');
  console.log(`Demo data ready in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${WAREHOUSES.length} warehouses, ${USERS.length + 1} users, ${ITEMS.length} item sizes, ${SUPPLIERS.length} suppliers, ${CUSTOMERS.length} customers.`);
  console.log(`Consistency check: ${check.problems.length ? JSON.stringify(check.problems) : 'all good'}.`);
  console.log(`Logins: owner ${owner.email}/${PASS.owner}, admin@erp.local/${PASS.admin}, all other staff /${PASS.staff} (see README.md).`);
}

main().then(() => m.sequelize.close()).catch(async (e) => { console.error(e.message || e); await m.sequelize.close(); process.exit(1); });
