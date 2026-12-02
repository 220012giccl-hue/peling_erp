// Permission catalogue, default roles and limits.
// Seeded into the DB by migrations/002-seed-system.js. After seeding, the Admin
// edits roles, rights and limits from the UI; this file is only the starting point.

const P = (code, module, action, name, isSensitive = false) => ({ code, module, action, name, isSensitive });

const PERMISSIONS = [
  // dashboard
  P('dashboard.view', 'dashboard', 'view', 'Own warehouse dashboard'),
  P('dashboard.all', 'dashboard', 'view', 'Owner dashboard (all warehouses)'),
  // warehouses
  P('warehouse.view', 'warehouse', 'view', 'See warehouses'),
  P('warehouse.manage', 'warehouse', 'create', 'Create / deactivate warehouses'),
  P('warehouse.edit', 'warehouse', 'edit', 'Edit warehouse details, head and number series'),
  // users
  P('user.view', 'users', 'view', 'See users'),
  P('user.create', 'users', 'create', 'Create users'),
  P('user.edit', 'users', 'edit', 'Edit user profile'),
  P('user.credentials.edit', 'users', 'edit', 'Reset password, change login, unlock', true),
  P('user.access.edit', 'users', 'edit', 'Change warehouses, roles and overrides', true),
  P('user.deactivate', 'users', 'edit', 'Activate / deactivate users'),
  P('user.sessions.revoke', 'users', 'edit', 'Force logout from all devices'),
  P('role.manage', 'users', 'approve', 'Edit roles, rights and limits', true),
  // settings
  P('settings.view', 'settings', 'view', 'See settings'),
  P('settings.manage', 'settings', 'edit', 'Edit business profile and global settings'),
  P('settings.branch', 'settings', 'edit', 'Edit branch settings'),
  // catalog
  P('product.view', 'catalog', 'view', 'See items'),
  P('product.create', 'catalog', 'create', 'Add items, sizes and units'),
  P('product.edit', 'catalog', 'edit', 'Edit items, sizes and units'),
  P('product.import', 'catalog', 'create', 'Import items from Excel'),
  P('product.export', 'catalog', 'export', 'Export items'),
  P('price.view', 'catalog', 'view', 'See sale prices'),
  P('price.manage', 'catalog', 'edit', 'Set common prices'),
  P('price.branchEdit', 'catalog', 'edit', "Set own branch's prices"),
  // sensitive
  P('cost.view', 'sensitive', 'view', 'See purchase price / average cost', true),
  P('profit.view', 'sensitive', 'view', 'See profit and margin', true),
  // stock
  P('stock.view', 'stock', 'view', 'Stock of own warehouse'),
  P('stock.viewAll', 'stock', 'view', 'Stock of all warehouses'),
  P('stock.adjust.request', 'stock', 'create', 'Request stock adjustment'),
  P('stock.adjust.approve', 'stock', 'approve', 'Approve stock adjustment'),
  P('stock.count', 'stock', 'create', 'Physical stock count'),
  P('stock.count.approve', 'stock', 'approve', 'Approve stock count'),
  P('stock.movements.view', 'stock', 'view', 'Item ledger'),
  // purchase
  P('supplier.view', 'purchase', 'view', 'See suppliers'),
  P('supplier.manage', 'purchase', 'edit', 'Add / edit suppliers'),
  P('po.view', 'purchase', 'view', 'See purchase orders'),
  P('po.create', 'purchase', 'create', 'Create purchase orders'),
  P('po.approve', 'purchase', 'approve', 'Approve purchase orders'),
  P('po.cancel', 'purchase', 'cancel', 'Cancel purchase orders'),
  P('grn.create', 'purchase', 'create', 'Receive goods (GRN)'),
  P('grn.approve', 'purchase', 'approve', 'Approve goods receipt'),
  P('pbill.create', 'purchase', 'create', 'Enter purchase bills'),
  P('pbill.approveMismatch', 'purchase', 'approve', 'Approve bill vs PO difference'),
  P('preturn.create', 'purchase', 'create', 'Create purchase return'),
  P('preturn.approve', 'purchase', 'approve', 'Approve purchase return'),
  P('spay.create', 'purchase', 'create', 'Create supplier payment'),
  P('spay.post', 'purchase', 'approve', 'Post supplier payment'),
  // sales
  P('sale.retail.create', 'sales', 'create', 'Retail counter sale'),
  P('sale.wholesale.create', 'sales', 'create', 'Wholesale invoice'),
  P('sale.view', 'sales', 'view', 'See own sales'),
  P('sale.viewAll', 'sales', 'view', 'See all sales in warehouse'),
  P('sale.cancel', 'sales', 'cancel', 'Cancel invoice', true),
  P('sale.belowCost', 'sales', 'approve', 'Sell below average cost', true),
  P('sale.priceOverride', 'sales', 'edit', 'Change price on a line'),
  P('sale.discount.approve', 'sales', 'approve', 'Approve discount above limit'),
  P('quotation.create', 'sales', 'create', 'Create quotations'),
  P('saleorder.create', 'sales', 'create', 'Create sale orders'),
  P('saleorder.confirm', 'sales', 'approve', 'Confirm sale orders'),
  P('sreturn.create', 'sales', 'create', 'Create sale return'),
  P('sreturn.approve', 'sales', 'approve', 'Approve sale return'),
  P('credit.override', 'sales', 'approve', 'Sell over credit limit', true),
  P('session.open', 'sales', 'create', 'Open counter session'),
  P('session.close', 'sales', 'approve', 'Close counter / day close'),
  // receipts & customers
  P('customer.view', 'customers', 'view', 'See customers'),
  P('customer.manage', 'customers', 'edit', 'Add / edit customers'),
  P('customer.creditLimit.edit', 'customers', 'edit', 'Change credit limit / days', true),
  P('receipt.create', 'customers', 'create', 'Create customer receipt'),
  P('receipt.post', 'customers', 'approve', 'Post receipt (counts as revenue)'),
  P('receipt.reverse', 'customers', 'cancel', 'Reverse posted receipt', true),
  P('credit.adjust', 'customers', 'approve', 'Take an open return off customer credit', true),
  // transfers
  P('transfer.request', 'transfer', 'create', 'Request stock transfer'),
  P('transfer.approve', 'transfer', 'approve', 'Approve stock transfer'),
  P('transfer.dispatch', 'transfer', 'edit', 'Dispatch transfer'),
  P('transfer.receive', 'transfer', 'edit', 'Receive transfer'),
  P('transfer.loss.approve', 'transfer', 'approve', 'Approve transfer shortage'),
  // gate pass
  P('gatepass.view', 'gatepass', 'view', 'See gate passes'),
  P('gatepass.issue', 'gatepass', 'create', 'Issue gate pass'),
  P('gatepass.verify', 'gatepass', 'approve', 'Verify gate pass at gate'),
  P('gatepass.cancel', 'gatepass', 'cancel', 'Cancel unverified gate pass'),
  P('deliverypass.view', 'gatepass', 'view', 'See shopkeeper delivery passes'),
  P('deliverypass.create', 'gatepass', 'create', 'Issue, edit and cancel shopkeeper delivery passes'),
  P('deliverypass.bill', 'gatepass', 'approve', 'Make one invoice from delivery passes'),
  // cash
  P('cash.view', 'cash', 'view', 'See cash accounts'),
  P('cashbook.view', 'cash', 'view', 'See cash book'),
  P('bank.manage', 'cash', 'edit', 'Manage bank accounts'),
  P('expense.create', 'cash', 'create', 'Add expenses'),
  P('expense.approve', 'cash', 'approve', 'Approve expenses'),
  // reports
  P('report.sales', 'reports', 'view', 'Sales reports'),
  P('report.purchase', 'reports', 'view', 'Purchase reports'),
  P('report.stock', 'reports', 'view', 'Stock reports'),
  P('report.party', 'reports', 'view', 'Customer / supplier reports'),
  P('report.cash', 'reports', 'view', 'Cash reports'),
  P('report.tax', 'reports', 'view', 'Tax reports'),
  P('report.gatepass', 'reports', 'view', 'Gate pass register'),
  P('report.profit', 'reports', 'view', 'Profit reports', true),
  P('report.export', 'reports', 'export', 'Export reports'),
  // control
  P('audit.view', 'control', 'view', 'Audit log'),
  P('approval.view', 'control', 'view', 'Approvals inbox'),
  // hr (existing module)
  P('hr.view', 'hr', 'view', 'See HR data'),
  P('hr.manage', 'hr', 'edit', 'Manage employees'),
  P('attendance.manage', 'hr', 'edit', 'Manage attendance'),
  P('leave.approve', 'hr', 'approve', 'Approve leaves'),
  P('payroll.run', 'hr', 'create', 'Run payroll'),
  P('payroll.finalize', 'hr', 'approve', 'Finalize payroll'),
];

const ALL = PERMISSIONS.map(p => p.code);
const VIEW_ONLY = ALL.filter(c => c.endsWith('.view') || c.startsWith('report.') && c !== 'report.export');

const HEAD_STAFF_RIGHTS = [
  'user.view', 'user.create', 'user.edit', 'user.credentials.edit',
  'user.access.edit', 'user.deactivate', 'user.sessions.revoke',
];

// Rights that act across all branches: only the Owner (and all-branch roles made by the Owner) keep them.
const BRANCH_ONLY_EXCLUDED = ['dashboard.all', 'warehouse.manage', 'warehouse.edit', 'role.manage', 'settings.manage',
  'price.manage', 'stock.viewAll', 'hr.manage', 'payroll.run', 'payroll.finalize'];

// legacyRole keeps the old screens (which still use roleCheck on users.role) working.
const ROLES = [
  { code: 'owner', name: 'Owner', rank: 100, scope: 'global', legacyRole: 'admin', permissions: ALL,
    description: 'Business owner. Has every right; cannot be edited.' },
  { code: 'admin', name: 'Admin', rank: 90, scope: 'warehouse', legacyRole: 'admin', permissions: ALL.filter(c => !BRANCH_ONLY_EXCLUDED.includes(c)),
    description: 'Runs one branch: its staff, stock, sales and approvals. Only the Owner works across branches.' },
  { code: 'auditor', name: 'Auditor', rank: 80, scope: 'global', legacyRole: 'finance',
    permissions: [...new Set([...VIEW_ONLY, 'cost.view', 'profit.view', 'dashboard.all', 'stock.viewAll', 'sale.viewAll'])],
    description: 'Read-only access to all warehouses, including cost and profit.' },
  { code: 'wh_manager', name: 'Warehouse Manager', rank: 50, scope: 'warehouse', legacyRole: 'manager',
    permissions: ALL.filter(c => !BRANCH_ONLY_EXCLUDED.includes(c)),
    description: 'Head of a warehouse. Approves within limits and manages own staff.' },
  { code: 'accountant', name: 'Accountant', rank: 40, scope: 'warehouse', legacyRole: 'finance',
    permissions: ['dashboard.view', 'warehouse.view', 'product.view', 'price.view', 'cost.view', 'profit.view',
      'stock.view', 'supplier.view', 'po.view', 'customer.view', 'sale.view', 'sale.viewAll',
      'receipt.create', 'receipt.post', 'receipt.reverse', 'spay.create', 'spay.post', 'pbill.create', 'pbill.approveMismatch',
      'cash.view', 'cashbook.view', 'bank.manage', 'expense.create', 'expense.approve',
      'report.sales', 'report.purchase', 'report.stock', 'report.party', 'report.cash', 'report.tax',
      'report.profit', 'report.export', 'approval.view'],
    description: 'Receipts, payments, expenses, cash book and reports.' },
  { code: 'purchase_officer', name: 'Purchase Officer', rank: 30, scope: 'warehouse', legacyRole: 'inventory',
    permissions: ['dashboard.view', 'warehouse.view', 'product.view', 'price.view', 'cost.view', 'stock.view',
      'supplier.view', 'supplier.manage', 'po.view', 'po.create', 'grn.create', 'pbill.create',
      'preturn.create', 'report.purchase', 'report.stock'],
    description: 'Purchase orders, purchase bills and returns.' },
  { code: 'salesman', name: 'Salesman', rank: 30, scope: 'warehouse', legacyRole: 'cashier',
    permissions: ['dashboard.view', 'product.view', 'price.view', 'stock.view', 'customer.view', 'customer.manage',
      'sale.wholesale.create', 'sale.view', 'quotation.create', 'saleorder.create', 'receipt.create', 'report.sales',
      'deliverypass.view', 'deliverypass.create', 'deliverypass.bill'],
    description: 'Wholesale quotations, orders and invoices.' },
  { code: 'store_keeper', name: 'Warehouse Keeper', rank: 20, scope: 'warehouse', legacyRole: 'inventory',
    permissions: ['dashboard.view', 'product.view', 'stock.view', 'stock.adjust.request', 'stock.count',
      'stock.movements.view', 'po.view', 'grn.create', 'transfer.request', 'transfer.dispatch',
      'transfer.receive', 'gatepass.view', 'gatepass.issue', 'report.stock'],
    description: 'Stock, goods receipt, dispatch, transfers and gate passes.' },
  { code: 'cashier', name: 'Cashier', rank: 20, scope: 'warehouse', legacyRole: 'cashier',
    permissions: ['dashboard.view', 'product.view', 'price.view', 'stock.view', 'customer.view',
      'sale.retail.create', 'sale.view', 'session.open', 'session.close', 'receipt.create', 'receipt.post',
      'sreturn.create', 'report.sales', 'deliverypass.view', 'deliverypass.create'],
    description: 'Retail counter billing and day close.' },
  { code: 'gate_keeper', name: 'Gate Keeper', rank: 10, scope: 'warehouse', legacyRole: 'operations',
    permissions: ['gatepass.view', 'gatepass.verify', 'report.gatepass'],
    description: 'Verifies gate passes at the gate.' },
  { code: 'viewer', name: 'Viewer', rank: 5, scope: 'warehouse', legacyRole: 'operations',
    permissions: VIEW_ONLY.filter(c => !['dashboard.all', 'stock.viewAll', 'sale.viewAll', 'report.profit'].includes(c)),
    description: 'Read-only access to own warehouse.' },
];

// Limit keys with default values per role (NULL warehouse = all warehouses).
const LIMIT_KEYS = [
  { key: 'discount.retail.maxPercent', name: 'Max retail discount %' },
  { key: 'discount.wholesale.maxPercent', name: 'Max wholesale discount %' },
  { key: 'po.approve.maxAmount', name: 'PO approval limit' },
  { key: 'credit.override.maxAmount', name: 'Max amount over credit limit' },
  { key: 'stock.adjust.maxValue', name: 'Stock adjustment approval limit (at cost)' },
  { key: 'expense.approve.maxAmount', name: 'Expense approval limit' },
  { key: 'receipt.backdate.maxDays', name: 'Receipt back-date days' },
  { key: 'pbill.mismatch.maxPercent', name: 'Bill vs PO rate tolerance %' },
];

const DEFAULT_LIMITS = {
  admin: { 'discount.retail.maxPercent': 100, 'discount.wholesale.maxPercent': 100, 'po.approve.maxAmount': 999999999,
    'credit.override.maxAmount': 999999999, 'stock.adjust.maxValue': 999999999, 'expense.approve.maxAmount': 999999999,
    'receipt.backdate.maxDays': 365, 'pbill.mismatch.maxPercent': 100 },
  wh_manager: { 'discount.retail.maxPercent': 10, 'discount.wholesale.maxPercent': 10, 'po.approve.maxAmount': 200000,
    'credit.override.maxAmount': 100000, 'stock.adjust.maxValue': 20000, 'expense.approve.maxAmount': 25000,
    'receipt.backdate.maxDays': 7, 'pbill.mismatch.maxPercent': 2 },
  accountant: { 'expense.approve.maxAmount': 10000, 'receipt.backdate.maxDays': 3 },
  salesman: { 'discount.wholesale.maxPercent': 5 },
  cashier: { 'discount.retail.maxPercent': 2, 'receipt.backdate.maxDays': 0 },
};

module.exports = { PERMISSIONS, ROLES, LIMIT_KEYS, DEFAULT_LIMITS, HEAD_STAFF_RIGHTS, BRANCH_ONLY_EXCLUDED };
