// First screen after login, from the old role (kept for the older pages).
export const getDefaultRoute = (role) => {
  switch (role) {
    case 'admin': return '/';
    case 'manager': return '/';
    case 'cashier': return '/pos';
    case 'hr': return '/hr';
    case 'inventory': return '/stock';
    case 'expenses': return '/cash';
    case 'finance': return '/cash';
    case 'operations': return '/gate';
    case 'staff': return '/attendance';
    default: return '/welcome';
  }
};

// First screen the user's rights allow (used when a page is not allowed).
const HOME_BY_RIGHT = [
  ['/', ['dashboard.view', 'dashboard.all']],
  ['/pos', ['sale.retail.create']],
  ['/wholesale', ['sale.wholesale.create']],
  ['/gate', ['gatepass.view']],
  ['/stock', ['stock.view', 'stock.viewAll']],
  ['/purchases', ['po.view']],
  ['/cash', ['cash.view']],
];

export const getHomeRoute = (canAny) => (HOME_BY_RIGHT.find(([, codes]) => canAny(codes)) || ['/welcome'])[0];
