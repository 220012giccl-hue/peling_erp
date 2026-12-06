// Column layouts for the Excel / CSV templates, imports and exports (see DataTools in xlsx.jsx).
// The label is the column name in the file; on import either the label or the key is accepted.

export const CUSTOMER_COLUMNS = [
  { key: 'name', label: 'Name', required: true, help: 'Customer or business name. A customer with the same name is updated instead of added again.' },
  { key: 'shopName', label: 'Shop name', help: 'Name of the shop, if different from the customer name.' },
  { key: 'phone', label: 'Phone', help: 'Mobile or landline number.' },
  { key: 'email', label: 'Email', help: 'Email address.' },
  { key: 'city', label: 'City' },
  { key: 'area', label: 'Area', help: 'Area or market within the city.' },
  { key: 'address', label: 'Address' },
  { key: 'customerType', label: 'Customer type', help: 'retail or wholesale. Sets the price list used for this customer. Empty = retail.' },
  { key: 'isDailyBilling', label: 'Daily billing', help: 'yes for a shopkeeper who takes goods on delivery passes and is billed later; otherwise no or empty.' },
  { key: 'taxNo', label: 'Tax no.', help: 'NTN or STRN.' },
  { key: 'creditLimit', label: 'Credit limit', help: 'Maximum amount in Rs the customer may owe. Saved only for users who may change credit limits.' },
  { key: 'creditDays', label: 'Credit days', help: 'Days allowed to pay an invoice.' },
  { key: 'openingBalance', label: 'Opening balance', help: 'Amount in Rs the customer owes you today (negative if you owe the customer). Used only for new customers, in the branch selected at the time of import.' },
];
export const CUSTOMER_EXAMPLES = [
  { name: 'Ali Traders', shopName: 'Ali Traders Lahore', phone: '0300-4111111', city: 'Lahore', area: 'Ichra', customerType: 'wholesale', isDailyBilling: 'no', creditLimit: 200000, creditDays: 30, openingBalance: 0 },
  { name: 'Hamza Decor', shopName: 'Hamza Decor & Paints', phone: '0321-7222222', city: 'Lahore', area: 'Township', customerType: 'wholesale', isDailyBilling: 'yes', creditLimit: 150000, creditDays: 15, openingBalance: 25000 },
];
export const CUSTOMER_EXPORT = [{ key: 'code', label: 'Code' }, ...CUSTOMER_COLUMNS.filter(c => c.key !== 'openingBalance'), { key: 'balance', label: 'Current balance' }];

export const SUPPLIER_COLUMNS = [
  { key: 'name', label: 'Name', required: true, help: 'Supplier or company name. A supplier with the same name is updated instead of added again.' },
  { key: 'companyName', label: 'Company name' },
  { key: 'contactPerson', label: 'Contact person' },
  { key: 'phone', label: 'Phone' },
  { key: 'phone2', label: 'Second phone' },
  { key: 'email', label: 'Email' },
  { key: 'city', label: 'City' },
  { key: 'address', label: 'Address' },
  { key: 'taxNo', label: 'Tax no.', help: 'NTN or STRN.' },
  { key: 'paymentTermsDays', label: 'Payment terms days', help: 'Days you have to pay a purchase bill. Empty = 0.' },
  { key: 'openingBalance', label: 'Opening balance', help: 'Amount in Rs you owe the supplier today (negative if the supplier owes you). Used only for new suppliers, in the branch selected at the time of import.' },
];
export const SUPPLIER_EXAMPLES = [
  { name: 'Pak PVC Industries', contactPerson: 'Mr. Aslam', phone: '042-35111222', city: 'Lahore', paymentTermsDays: 30, openingBalance: 0 },
  { name: 'Star Hardware Co.', contactPerson: 'Mr. Bilal', phone: '0300-8333333', city: 'Gujranwala', paymentTermsDays: 15, openingBalance: 40000 },
];
export const SUPPLIER_EXPORT = [{ key: 'code', label: 'Code' }, ...SUPPLIER_COLUMNS.filter(c => c.key !== 'openingBalance'), { key: 'balance', label: 'Current balance' }];

// Items: one row per size. Opening stock columns ("Stock <branch code>") are added per branch.
export const itemColumns = (warehouses = []) => [
  { key: 'itemName', label: 'Item name', required: true, help: 'Item name. Rows with the same item name are sizes of one item. An existing item is updated.' },
  { key: 'itemCode', label: 'Item code', help: 'Optional. Empty = the next code in the series (ITM-00001 ...). An item with this code is updated.' },
  { key: 'itemType', label: 'Item type', help: 'paneling, hardware or your own type. Empty = paneling.' },
  { key: 'category', label: 'Category', help: 'Category name. A new category is created if it does not exist.' },
  { key: 'design', label: 'Design', help: 'Design or pattern name.' },
  { key: 'colour', label: 'Colour' },
  { key: 'length', label: 'Length', help: 'Length of the size, a number.' },
  { key: 'lengthUnit', label: 'Length unit', help: 'ft, in, mm, cm or m. Empty = ft.' },
  { key: 'width', label: 'Width', help: 'Width of the size, a number. Leave empty for hardware without a size.' },
  { key: 'widthUnit', label: 'Width unit', help: 'ft, in, mm, cm or m. Empty = in.' },
  { key: 'thicknessMm', label: 'Thickness mm', help: 'Thickness in millimetres.' },
  { key: 'sku', label: 'SKU', help: 'Code of this size. Leave empty to create one automatically.' },
  { key: 'barcode', label: 'Barcode' },
  { key: 'packUnit', label: 'Pack unit', help: 'Unit of a pack, usually box. Empty = box.' },
  { key: 'pcsPerPack', label: 'Pcs per pack', help: 'Pieces in one pack. Empty or 1 = sold by piece only.' },
  { key: 'retailPiece', label: 'Retail piece', help: 'Retail price of one piece in Rs.' },
  { key: 'retailPack', label: 'Retail pack', help: 'Retail price of one pack in Rs.' },
  { key: 'wholesalePack', label: 'Wholesale pack', help: 'Wholesale price of one pack in Rs.' },
  { key: 'wholesalePiece', label: 'Wholesale piece', help: 'Wholesale price of one piece in Rs (optional).' },
  { key: 'purchasePrice', label: 'Purchase price', help: 'Cost of one piece in Rs, used to value the opening stock.' },
  { key: 'minStock', label: 'Min stock', help: 'Low-stock level in pieces.' },
  ...warehouses.map(w => ({ key: `stock_${w.code}`, label: `Stock ${w.code}`, help: `Stock in pieces at ${w.name}. Used for new sizes, and for sizes that have no stock there yet (export "Zero-stock items only", fill this column, import). Change existing stock with a stock adjustment.` })),
];
export const itemExamples = (warehouses = []) => [
  { itemName: 'PVC Wall Panel Walnut', itemType: 'paneling', category: 'PVC Wall Panels', design: 'Walnut', colour: 'Brown', length: 10, lengthUnit: 'ft', width: 8, widthUnit: 'in', thicknessMm: 8,
    packUnit: 'box', pcsPerPack: 10, retailPiece: 950, retailPack: 9500, wholesalePack: 8800, purchasePrice: 720, minStock: 20, ...Object.fromEntries(warehouses.map(w => [`stock_${w.code}`, 0])) },
  { itemName: 'Aluminium Corner Profile', itemType: 'hardware', category: 'Profiles', length: 10, lengthUnit: 'ft', packUnit: 'box', pcsPerPack: 25,
    retailPiece: 320, retailPack: 8000, wholesalePack: 7200, purchasePrice: 240, minStock: 50, ...Object.fromEntries(warehouses.map(w => [`stock_${w.code}`, 0])) },
];

// Purchases: one row per item line; rows with the same supplier and supplier bill no. make one purchase.
export const PURCHASE_COLUMNS = [
  { key: 'supplierName', label: 'Supplier name', required: true, help: 'Exactly as on the Suppliers list. Add a new supplier there first.' },
  { key: 'supplierBillNo', label: 'Supplier bill no.', required: true, help: 'Number on the supplier\'s bill. Rows with the same supplier and bill no. become one purchase. A bill already entered is not entered again.' },
  { key: 'billDate', label: 'Bill date', help: 'Date on the bill, as 2026-11-20 or 20/11/2026. Empty = today.' },
  { key: 'sku', label: 'SKU', help: 'SKU of the size, as in the Items export. Or leave empty and fill Item name and Size.' },
  { key: 'itemName', label: 'Item name', help: 'Needed when SKU is empty.' },
  { key: 'size', label: 'Size', help: 'Size as shown on the Items screen, e.g. 10 ft × 8 in. Needed when the item has more than one size.' },
  { key: 'unit', label: 'Unit', help: 'box or pcs (any unit set up for the item). Empty = pcs.' },
  { key: 'qty', label: 'Qty', required: true, help: 'Quantity received, in the unit above.' },
  { key: 'rate', label: 'Rate', required: true, help: 'Price of one unit in Rs, before discount.' },
  { key: 'discountPercent', label: 'Discount percent', help: 'Discount % on this line. Empty = 0.' },
  { key: 'taxPercent', label: 'Tax percent', help: 'Sales tax % on this line. Empty = 0.' },
  { key: 'freightAmount', label: 'Freight amount', help: 'Freight for the whole bill in Rs, on the first row of the bill. Recorded as an expense, not item cost.' },
  { key: 'notes', label: 'Notes' },
];
export const PURCHASE_EXAMPLES = [
  { supplierName: 'Pak PVC Industries', supplierBillNo: 'INV-1001', billDate: '2026-11-20', itemName: 'PVC Wall Panel Walnut', size: '10 ft × 8 in', unit: 'box', qty: 20, rate: 7200, discountPercent: 0, taxPercent: 0, freightAmount: 3000 },
  { supplierName: 'Pak PVC Industries', supplierBillNo: 'INV-1001', billDate: '2026-11-20', sku: 'ACP-10FT', unit: 'pcs', qty: 50, rate: 240 },
];
export const PURCHASE_EXPORT = [
  { key: 'docNo', label: 'Purchase no.' }, ...PURCHASE_COLUMNS.filter(c => c.key !== 'freightAmount' && c.key !== 'notes'),
  { key: 'lineTotal', label: 'Line total' }, { key: 'billTotal', label: 'Bill total' }, { key: 'due', label: 'Due' }, { key: 'status', label: 'Status' },
];

// Which screen a file belongs to, from its column names. Columns every layout shares (Name, Phone, City …)
// prove nothing; the columns only one screen has decide. Used by DataTools so that, for example, an Items
// file is never imported on the Suppliers screen, or a Customers file as suppliers.
const SHARED = new Set(['name', 'phone', 'email', 'city', 'address', 'taxno', 'openingbalance', 'code', 'currentbalance', 'balance', 'notes', 'sku', 'itemname']);
const LAYOUTS = {
  customers: { title: 'Customers', where: 'Sales > Customers', columns: [...CUSTOMER_COLUMNS, ...CUSTOMER_EXPORT] },
  suppliers: { title: 'Suppliers', where: 'Purchases > Suppliers', columns: [...SUPPLIER_COLUMNS, ...SUPPLIER_EXPORT] },
  items: { title: 'Items', where: 'Purchases > Items', columns: itemColumns([]), stockPrefix: true },
  purchases: { title: 'Purchases', where: 'Purchases > Purchases', columns: [...PURCHASE_COLUMNS, ...PURCHASE_EXPORT] },
};
const nk = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ownKeys = (layout) => {
  const set = new Set();
  for (const c of layout.columns) for (const k of [nk(c.key), nk(c.label)]) if (!SHARED.has(k)) set.add(k);
  return set;
};
// Returns null when the file fits this screen, else { title, where } of the screen it seems to belong to
// (or { title: null } when it matches no screen at all).
export function wrongLayout(screen, headers) {
  const mine = LAYOUTS[screen];
  if (!mine) return null;
  const hs = headers.map(nk).filter(Boolean);
  const score = (name) => {
    const own = ownKeys(LAYOUTS[name]);
    return hs.filter(h => own.has(h) || (LAYOUTS[name].stockPrefix && /^stock[a-z0-9]+$/.test(h))).length;
  };
  const myScore = score(screen);
  let best = null;
  for (const name of Object.keys(LAYOUTS)) {
    if (name === screen) continue;
    const s = score(name);
    if (s > myScore && s >= 2 && (!best || s > best.s)) best = { name, s };
  }
  if (best) return { title: LAYOUTS[best.name].title, where: LAYOUTS[best.name].where };
  const known = new Set([...mine.columns.flatMap(c => [nk(c.key), nk(c.label)])]);
  if (!hs.some(h => known.has(h) || (mine.stockPrefix && /^stock[a-z0-9]+$/.test(h)))) return { title: null };
  return null;
}
export const layoutTitle = (screen) => LAYOUTS[screen]?.title || screen;
