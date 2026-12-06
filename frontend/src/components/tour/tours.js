// Walk-in tutorial steps for every screen, keyed by route. A step: { sel, title, body, tip?, perm? }.
// sel = CSS selector of the element to spotlight (data-tour="..." attributes on the screens); no sel = centred card.
// perm = right(s) the user needs for the step to show. Steps whose element is not on the page are skipped.
const S = (name) => `[data-tour="${name}"]`;

// Shown once per user, after the first tour they see: the parts common to every screen.
export const ORIENTATION = {
  key: 'orientation',
  steps: [
    { sel: S('nav'), title: 'The menu', body: 'Only the screens your role allows are listed here. Your admin or warehouse head gives rights; nothing is hidden by mistake.' },
    { sel: S('warehouse'), title: 'Which warehouse am I in?', body: 'Every screen shows the warehouse picked here: stock, invoices, cash, reports. Owner and admin can pick "All warehouses" to see everything together.', tip: 'Billing, purchases and gate work need one warehouse selected, not "All".' },
    { sel: '.notif-bell', title: 'Notifications', body: 'Approval requests, decisions and new gate passes arrive here live. Click to open the list.' },
    { sel: S('appearance'), title: 'Light, dark and colour', body: 'Pick light or dark mode and the accent colour you like. It is saved on this device.' },
    { title: 'That is the walk-through', body: 'Every screen has its own short tour. Click the "Tour" button at the bottom right of any screen to see it again.', tip: 'Untick "Show tours on new screens" if you prefer to open them yourself.' },
  ],
};

const TOURS = {
  '/': {
    key: 'dashboard', ready: S('dash-tiles'),
    steps: [
      { title: 'Welcome to the dashboard', body: 'This is the business at a glance for the period and warehouse you pick. Let us walk through it in a few steps.' },
      { sel: S('page-actions'), title: 'Period', body: 'From / to dates for every number on this page. It starts at the first of this month until today.' },
      { sel: S('dash-tiles'), title: 'Money tiles', body: '"Revenue received" is cash that actually came in. "Sales booked" also counts credit invoices. "Credit outstanding" is what customers still owe on them.', tip: 'A credit sale lowers stock at once but counts as revenue only when its receipt is posted.' },
      { sel: S('dash-alerts'), title: 'Things waiting for you', body: 'Approvals in the inbox, passes waiting at the gate, transfers on the road and returnables that are late. Click a card to go there.' },
      { sel: S('dash-chart'), title: 'Money received per day', body: 'Each bar is the cash, card and bank money received that day (posted receipts and counter sales).' },
      { sel: S('dash-compare'), title: 'Warehouse comparison', body: 'When "All warehouses" is selected each branch gets a row: received, booked, credit due, expenses, stock value and cash.' },
      { sel: S('dash-top'), title: 'Top lists', body: 'Best-selling sizes, biggest customers (with what they still owe) and the salesmen with the most invoices in the period.' },
    ],
  },
  '/pos': {
    key: 'pos', ready: S('sale-search'),
    steps: [
      { title: 'Retail counter', body: 'Fast billing for walk-in customers. Scan or search, take payment, print. A gate pass with a QR code prints with every bill.' },
      { sel: S('pos-session'), title: 'Open the counter first', body: 'Start the day with "Open counter" and the cash in the drawer. "Day close" at the end counts the drawer against what the system expects.', perm: ['session.open', 'session.close'] },
      { sel: S('pos-hold'), title: 'Hold a bill', body: 'Customer went to fetch something? "Hold" parks the bill and "Held bills" brings it back later.' },
      { sel: S('sale-customer'), title: 'Customer', body: 'Leave it empty for a walk-in sale, or search a registered customer to bill on their account and show their balance. Not in the list? "New customer" adds them here, if your role allows it.' },
      { sel: S('sale-search'), title: 'Add items', body: 'Scan a barcode or type a name, code or size. Arrow keys move in the list and Enter adds the highlighted size.', tip: 'A full barcode match is added at once, without pressing Enter.' },
      { sel: S('sale-lines'), title: 'Lines', body: 'Change unit (box or pieces), quantity and discount per line. Stock on hand is shown under each item. Enter and arrows move between cells like a spreadsheet.', tip: 'A discount above your limit asks a manager for approval before saving.' },
      { sel: S('sale-payment'), title: 'Payment', body: 'Type what the customer gives in cash, card or bank. "Full" fills the exact total. Money above the total is shown as change to return.' },
      { sel: S('sale-save'), title: 'Save & print', body: 'Saves the invoice, reduces stock, records the money and opens the print options: slip, A5 or A4. The gate pass number and QR are on the slip.' },
    ],
  },
  '/wholesale': {
    key: 'wholesale', ready: S('tabs'),
    steps: [
      { title: 'Wholesale', body: 'Invoices for registered customers at wholesale prices, by the box, with credit within their limit. Goods leave later with a gate pass.' },
      { sel: S('tabs'), title: 'Invoice or quotation', body: '"New invoice" bills now. "Quotations" are price offers; open one and press Make invoice to bill it. The list has View and Print.' },
      { sel: S('sale-customer'), title: 'Customer is required', body: 'Search by name, shop or phone. The balance and credit limit show once picked, so you know how much credit is left. Not in the list? "New customer" adds them here, if your role allows it.' },
      { sel: S('sale-search'), title: 'Add items', body: 'Scan or search a size; the wholesale unit (box) is chosen by default. Arrow keys and Enter work here too.' },
      { sel: S('sale-lines'), title: 'Lines', body: 'Quantity, rate (if you may override it) and discount per line. Selling below cost or above your discount limit needs an approval.' },
      { sel: S('sale-summary'), title: 'Totals and credit', body: 'Add delivery or other extra charges. Leave the payment empty to sell on credit; a part payment shows the rest as "On credit".', tip: 'Credit above the customer limit goes to the manager for approval.' },
      { sel: S('sale-save'), title: 'Save', body: 'Saves the invoice and reduces stock. Dispatch the goods later from the Invoices screen; that issues the gate pass.' },
    ],
  },
  '/invoices': {
    key: 'invoices', ready: S('table'),
    steps: [
      { title: 'Invoices', body: 'Every retail and wholesale invoice of the selected warehouse, with payment and delivery status. Sale returns have their own tab.' },
      { sel: S('tabs'), title: 'Invoices and returns', body: 'The second tab lists sale returns; approved returns wait for "Receive goods" so the stock comes back in.' },
      { sel: S('inv-filters'), title: 'Filters', body: 'Search by invoice number, limit to retail or wholesale, unpaid or partly paid, and a date range.' },
      { sel: S('table'), title: 'Open an invoice', body: 'Click a row to see the lines and act on it: print (slip, A5, A4), dispatch with a gate pass, receive payment, sale return or cancel.', tip: '"Due" is what the customer still owes on that invoice.' },
    ],
  },
  '/delivery-passes': {
    key: 'delivery-passes', ready: S('pass-actions'),
    steps: [
      { sel: S('pass-actions'), title: 'Gate pass', body: 'Each time a shopkeeper takes goods, issue a separate pass. Stock goes down at once and the pass prints exact prices. Nothing is added to sale or credit yet.', tip: 'Mark the customer as a Daily billing shopkeeper first.' },
      { title: 'Correct a pass', body: 'Open a pass to change the quantity with a reason, or cancel it. Before the gate it can go up or down; after the gate it can only be reduced for goods returned. Every change is kept.' },
      { title: 'One invoice', body: 'Open a shopkeeper on the Unbilled tab, select the passes and adjust the rate or discount. One invoice is made, and only then the amount counts as sale or credit.' },
    ],
  },
  '/credit': {
    key: 'credit', ready: S('table'),
    steps: [
      { title: 'Credit', body: 'Every customer who owes money, with the total, what is overdue and how much of the limit is left.' },
      { sel: S('credit-search'), title: 'Find a customer', body: 'Search by name, shop, phone or code.' },
      { sel: S('table'), title: 'Details', body: '"Details" lists the open invoices. Type an amount, press Full, or Clear all, then save. It also shows the complete history.' },
    ],
  },
  '/customers': {
    key: 'customers', ready: S('table'),
    steps: [
      { title: 'Customers & receipts', body: 'Registered customers, their balances and credit limits, plus every payment received from them.' },
      { sel: S('page-actions'), title: 'Add, import, receive', body: 'Add one customer, or import many from the Excel template. "Receive payment" records money from a customer and settles their oldest invoices.' },
      { sel: S('tabs'), title: 'Customers, receipts, ageing', body: '"Receipts" lists payments: a draft receipt counts as revenue only once posted. "Receivable ageing" groups what is owed by how old it is.' },
      { sel: S('cust-search'), title: 'Find a customer', body: 'Search by name, shop, phone or code.' },
      { sel: S('table'), title: 'Balance and statement', body: 'A red balance is above the credit limit. "Statement" opens the full ledger with invoices, receipts and returns; "Edit" changes limit and credit days.' },
    ],
  },
  '/items': {
    key: 'items', ready: S('table'),
    steps: [
      { title: 'Items', body: 'One item list for all warehouses: PVC panels in fixed sizes and hardware. Each size is a separate stock-keeping unit with its own price.' },
      { sel: S('page-actions'), title: 'Add or import', body: 'Add an item with its sizes, or download the Excel template, fill it and import. Importing an existing code updates its prices.' },
      { sel: S('tabs'), title: 'Prices per branch', body: '"Branch price differences" shows where a warehouse has set its own price instead of the common one.', perm: 'price.view' },
      { sel: S('items-search'), title: 'Search and filter', body: 'Type a name, code or design and pick paneling or hardware.' },
      { sel: S('table'), title: 'Sizes, packs and prices', body: 'Each row is one size: pack (how many pieces in a box), retail price per piece, wholesale price per pack and stock in the selected warehouse. Edit with the pencil.', tip: 'With a branch selected, "Branch price" sets a price only for that branch.' },
    ],
  },
  '/stock': {
    key: 'stock', ready: S('table'),
    steps: [
      { title: 'Stock', body: 'What is on the shelf in the selected warehouse. Quantities are kept in pieces and shown as boxes + pieces.' },
      { sel: S('tabs'), title: 'Adjustments and counts', body: '"Adjustments" add or remove pieces with a reason (damage, found). "Stock count" enters what was counted; differences go for approval before stock changes.' },
      { sel: S('stock-filter'), title: 'Filter', body: 'Search an item or SKU, or tick "Low stock only" to see sizes under their reorder level.' },
      { sel: S('table'), title: 'Rows', body: '"Reserved" is stock held for an order, "In transit" is on its way from another branch. Click a row to open the item ledger with every movement.', tip: 'Average cost and value show only with the cost right.' },
    ],
  },
  '/purchases': {
    key: 'purchases', ready: S('tabs'),
    steps: [
      { title: 'Purchases', body: 'Purchase orders, purchases (stock in), returns to suppliers and the supplier list. Supplier payments are in Expenses & cash.' },
      { sel: S('tabs'), title: 'The flow', body: 'Purchase order (only a document, rate from the last purchase) → Purchase (stock goes up, the supplier account changes) → Return if needed.' },
      { sel: S('page-actions'), title: 'Buttons change with the tab', body: 'New purchase order, new purchase, purchase return or add/import suppliers, depending on the tab you are on.', tip: 'Freight and labour on a purchase go to expenses, never into the item cost.' },
      { sel: S('table'), title: 'Documents', body: 'Each row shows the document, its items and status. Click a supplier row to open their ledger.' },
    ],
  },
  '/transfers': {
    key: 'transfers', ready: S('table'),
    steps: [
      { title: 'Stock transfers', body: 'Move goods between warehouses. Goods travel at average cost and show as "in transit" at the receiving branch until received.' },
      { sel: S('page-actions'), title: 'New transfer', body: '"Send" ships from your warehouse. "Request" asks another warehouse to send; its head approves and dispatches.', perm: 'transfer.request' },
      { sel: S('table'), title: 'Follow the status', body: 'Requested → approved → dispatched (with a gate pass and vehicle) → received. Shortages at receiving are recorded as a loss and go for approval.' },
    ],
  },
  '/gate': {
    key: 'gate', ready: S('tabs'),
    steps: [
      { title: 'Gate pass', body: 'Nothing leaves or enters without a pass. The gate keeper matches goods and vehicle against the pass and lets it through or rejects it.' },
      { sel: S('tabs'), title: 'At the gate / register', body: '"At the gate" is the scanning screen. "Gate register" lists every pass with filters, print, "Came back" for returnables and cancel.' },
      { sel: S('gate-scan'), title: 'Scan', body: 'Scan the QR on the slip or type the pass or invoice number and press Find. Check the lines and vehicle, then "Correct — let it pass" or "Wrong — reject" with a reason.', perm: 'gatepass.verify' },
      { sel: S('gate-register-actions'), title: 'Register', body: 'Filter by status or direction. "Manual pass" issues a returnable or other pass for goods that are not on an invoice.' },
      { sel: S('table'), title: 'Every pass', body: 'Who verified it and when, print it again, mark a returnable as back, or cancel an unused pass.' },
    ],
  },
  '/expenses': {
    key: 'expenses', ready: S('tabs'),
    steps: [
      { title: 'Expenses', body: 'Every expense with its head (Medical, Lunch, Rent...). Pick the dates to see how much was spent in that time.' },
      { sel: S('tabs'), title: 'Tabs', body: '"Expense list" with the date / head filters and totals; "Expense heads" to add, rename or remove a head.' },
      { sel: S('page-actions'), title: 'Add expense', body: 'Opens the expense page: pick the head, write the amount. Above your limit it waits for approval.' },
    ],
  },
  '/staff': {
    key: 'staff', ready: S('tabs'),
    steps: [
      { title: 'Staff & payroll', body: 'Employees, daily attendance, leaves and the monthly pay worked out from attendance, leaves and overtime.' },
      { sel: S('tabs'), title: 'Tabs', body: '"Employees", "Daily attendance" (correct a time or mark absent), "Leaves", "Payroll" (open a row for the payslip) and the "Payroll rules".' },
      { sel: S('page-actions'), title: 'Add employee', body: 'Employee only (attendance with code + PIN on the Attendance screen) or with sign-in (sign-in and sign-out mark the attendance).' },
    ],
  },
  '/cash': {
    key: 'cash', ready: S('tabs'),
    steps: [
      { title: 'Cash & expenses', body: 'Each branch keeps its own cash in hand and bank accounts. Every receipt, payment and expense writes a line in the cash book.' },
      { sel: S('tabs'), title: 'Tabs', body: '"Accounts" and balances, the "Cash book" by date, the counter "Day close" sessions and supplier payments. Expenses have their own screen in the menu.' },
      { sel: S('page-actions'), title: 'Add', body: 'Add a new bank account for this branch.' },
      { sel: S('table'), title: 'Rows', body: 'Balances here are the sum of posted entries; nothing is typed in by hand.' },
    ],
  },
  '/approvals': {
    key: 'approvals', ready: S('table'),
    steps: [
      { title: 'Approvals inbox', body: 'Requests that went above someone\'s limit: discounts, credit, below-cost sales, purchase orders, adjustments, expenses, returns, cancellations.' },
      { sel: S('tabs'), title: 'Status', body: '"Waiting" needs a decision. "Approved (not yet used)" means the requester still has to save their document. "Done" and "Rejected" are history.' },
      { sel: S('table'), title: 'Decide', body: 'Approve or reject within your own limit; a bigger amount shows "needs higher level". You can never approve your own request.' },
    ],
  },
  '/business-reports': {
    key: 'reports', ready: S('rep-pick'),
    steps: [
      { title: 'Reports', body: '31 reports on sales, profit, purchases, stock, gate, parties, cash and control. Each total is a sum of saved entries, so it always matches the screens.' },
      { sel: S('rep-pick'), title: 'Pick a report', body: 'Grouped by area. Some have a "by" option (customer, salesman, warehouse) and a days value for slow stock.' },
      { sel: S('page-actions'), title: 'Dates, Excel, print', body: 'Set the period, export to Excel, print, or run the consistency check (stock equals movements, dues equal receipts).', tip: 'The warehouse comes from the sidebar; owner and admin can choose "All".' },
      { sel: S('table'), title: 'Result', body: 'Columns are made from the data. Money and quantity columns are right aligned.' },
    ],
  },
  '/settings': {
    key: 'settings', ready: S('set-profile'),
    steps: [
      { title: 'Business settings', body: 'What prints on documents, tax rates and your printer layouts.' },
      { sel: S('set-profile'), title: 'Business profile', body: 'Name, legal name, NTN/STRN, phone, address and logo as printed on invoices and gate passes.' },
      { sel: S('set-tax'), title: 'Sales tax rates', body: 'Add the rates you charge; each item picks one. The default applies to new items.' },
      { sel: S('set-print'), title: 'Print settings', body: 'Paper for each document (thermal 58 or 80 mm, A5, A4 or custom) and the size of each paper. The Owner sets the default for all branches; an Admin or Head may set their own branch.' },
      { sel: S('set-options'), title: 'Options', body: 'Show square feet on invoices and the footer line printed on every bill.', perm: 'settings.manage' },
    ],
  },
  '/warehouses': {
    key: 'warehouses', ready: S('wh-list'),
    steps: [
      { title: 'Warehouses & branches', body: 'Each warehouse keeps its own stock, sales, cash and staff. Document numbers carry the warehouse code.' },
      { sel: S('page-actions'), title: 'Add a warehouse', body: 'Code (used in document numbers), name, type and city. The code should not change after documents exist.', perm: 'warehouse.manage' },
      { sel: S('wh-list'), title: 'Cards', body: 'Head office badge, type, the Head (warehouse manager who manages staff there). Edit, or deactivate a closed branch; its history stays.' },
    ],
  },
  '/roles': {
    key: 'roles', ready: S('roles-list'),
    steps: [
      { title: 'Roles & permissions', body: 'A role is a set of rights plus money limits. Changing a role changes what every user with it can do, at once.' },
      { sel: S('page-actions'), title: 'New or clone', body: 'Start a new role from scratch or clone the selected one and adjust it.', perm: 'role.manage' },
      { sel: S('roles-list'), title: 'Roles', body: 'Level (rank) decides who can manage whom: a user manages only users with a lower level. Scope is all warehouses or per warehouse.' },
      { sel: S('roles-editor'), title: 'Rights, limits, details', body: 'Tick rights by module ("All" per module). "Limits": the discount, credit and amounts this role may approve alone; empty means it always goes for approval. Branch values override the common value.' },
    ],
  },
  '/users': {
    key: 'users', ready: S('users-tabs'),
    steps: [
      { title: 'Users', body: 'Logins, their warehouses and roles. A warehouse head sees and manages only the staff of their own warehouse with a lower level.' },
      { sel: S('users-tabs'), title: 'Tabs', body: '"Users" to add and edit people, "Audit log" for who did what, and system settings.' },
      { sel: S('users-add'), title: 'Add a user', body: 'Creates the login with a temporary password that must be changed at first sign-in. Give a role per warehouse, or a global role.', perm: 'user.create' },
      { sel: S('users-search'), title: 'Find', body: 'Search by name, email or phone. Open a user to change role, warehouses, limits override or deactivate.' },
    ],
  },
  '/hr': {
    key: 'hr', ready: S('hr-stats'),
    steps: [
      { title: 'HR centre', body: 'Headcount, payroll estimate and compliance at a glance. Staff, attendance, leaves and payroll have their own screens in the menu.' },
      { sel: S('hr-stats'), title: 'Key numbers', body: 'Total and active staff, nationality mix, documents expiring within 90 days and this month\'s payroll estimate. Click a card to open the detail.' },
      { sel: S('hr-dept'), title: 'By department', body: 'How staff are spread across departments.' },
      { sel: S('hr-actions'), title: 'Action centre', body: 'Pending leave requests waiting for a decision.' },
    ],
  },
  '/welcome': {
    key: 'welcome', ready: S('page-header'),
    steps: [
      { sel: S('page-header'), title: 'Welcome', body: 'Your account has no screen of its own yet. Pick a screen from the menu, or ask your admin or warehouse head for the rights you need.' },
      { sel: S('nav'), title: 'Your screens', body: 'Everything you are allowed to open is listed here. When your admin adds a right, the screen appears in this menu at your next login.' },
    ],
  },
};

export const tourFor = (pathname) => TOURS[pathname] || null;
export const TOUR_ROUTES = Object.keys(TOURS);
export default TOURS;
