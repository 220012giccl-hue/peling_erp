import React from 'react';
import { CreditCard, LayoutDashboard, Package, ShoppingCart, Users, Briefcase, LogOut, User, Zap, DollarSign, Shield, Clock, Calendar, Pill, Truck, TrendingDown, Navigation, PieChart, Languages, Bot, FileText, AlertTriangle, Database, Warehouse, ShieldCheck, UserCog, KeyRound, DoorOpen, ClipboardCheck, Settings, Palette } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { isHiddenScreen } from '../utils/features';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import Appearance from './Appearance';
import ThemeToggle from './ThemeToggle';
import TopNav from './TopNav';
import { ChevronsLeft, ChevronsRight, ChevronDown } from 'lucide-react';
import { useBrand } from '../utils/brand';
import { BrandMark } from '../pages/Landing';
import { motion } from 'framer-motion';
import { erp } from '../api';
import { useGateCheck } from '../utils/gateCheck';

const Sidebar = ({ open, onClose }) => {
  const { user, logout, can, canAny, access, warehouseId, setWarehouse } = useAuth();
  const gateCheck = useGateCheck();
  const { t, isRTL, toggleLanguage } = useLanguage();
  const { isDark } = useTheme();
  const [showAppearance, setShowAppearance] = React.useState(false);
  const role = user?.role || 'admin';
  const brand = useBrand();
  const companyName = brand?.name || 'ERP';

  // Desktop only: the sidebar can shrink to icons (remembered per browser). The phone drawer is always full.
  const [collapsed, setCollapsed] = React.useState(() => { try { return localStorage.getItem('erp_sidebar_mini') === '1'; } catch { return false; } });
  const [desktop, setDesktop] = React.useState(() => window.matchMedia('(min-width: 1025px)').matches);
  React.useEffect(() => {
    const mq = window.matchMedia('(min-width: 1025px)');
    const on = () => setDesktop(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  // Wide screens use the top bar (TopNav), so the narrow icon menu is not used any more.
  const mini = false;
  React.useEffect(() => {
    document.body.classList.toggle('erp-mini', mini);
    return () => document.body.classList.remove('erp-mini');
  }, [mini]);
  const toggleMini = () => setCollapsed(v => { const n = !v; try { localStorage.setItem('erp_sidebar_mini', n ? '1' : '0'); } catch { /* ignore */ } return n; });

  // Menu groups. Each sub-option opens a screen (and its tab through ?tab=). Nothing is
  // removed: older screens sit in the group they belong to. Shown by right, as before.
  const hrRole = (roles) => roles.includes(role);
  const groups = [
    { key: 'dashboard', name: 'Dashboard', icon: <LayoutDashboard size={18} />, path: '/', show: canAny(['dashboard.view', 'dashboard.all']) },
    { key: 'sales', name: 'Sales', icon: <ShoppingCart size={18} />, items: [
      { name: 'Retail', path: '/pos', show: can('sale.retail.create') },
      { name: 'Wholesale', path: '/wholesale', show: can('sale.wholesale.create') },
      { name: 'Quotations', path: '/wholesale?tab=quotes', show: can('quotation.create') && can('sale.wholesale.create') },
      { name: 'Invoices', path: '/invoices', show: canAny(['sale.view', 'sale.viewAll']) },
      { name: 'Returns & open return', path: '/invoices?tab=returns', show: canAny(['sale.view', 'sale.viewAll']) },
      { name: 'Gate passes', path: '/delivery-passes', show: can('deliverypass.view') },
      // The gate keeper screen shows only when the Owner turns on "Gate check" (Business settings > Options).
      { name: 'Gate check', path: '/gate', show: gateCheck && canAny(['gatepass.view', 'report.gatepass']) },
      { name: 'Customers', path: '/customers', show: can('customer.view') },
    ] },
    { key: 'purchases', name: 'Purchases', icon: <TrendingDown size={18} />, items: [
      { name: 'Purchases', path: '/purchases?tab=bills', show: canAny(['pbill.create', 'grn.create', 'po.view']) },
      { name: 'Purchase orders', path: '/purchases?tab=orders', show: canAny(['po.view', 'po.create']) },
      { name: 'Purchase returns', path: '/purchases?tab=returns', show: canAny(['po.view', 'pbill.create', 'preturn.create']) },
      { name: 'Items', path: '/items', show: can('product.view') },
      { name: 'Suppliers', path: '/purchases?tab=suppliers', show: can('supplier.view') },
    ] },
    { key: 'credit', name: 'Credit', icon: <CreditCard size={18} />, path: '/credit', show: can('customer.view') },
    { key: 'stock', name: 'Stock & adjustments', icon: <Database size={18} />, items: [
      { name: 'Stock', path: '/stock', show: canAny(['stock.view', 'stock.viewAll']) },
      { name: 'Stock adjustment', path: '/stock?tab=adjust', show: canAny(['stock.adjust.request', 'stock.adjust.approve']) },
      { name: 'Stock count', path: '/stock?tab=count', show: canAny(['stock.count', 'stock.count.approve']) },
      { name: 'Transfers', path: '/transfers', show: canAny(['transfer.request', 'transfer.approve', 'transfer.dispatch', 'transfer.receive']) },
    ] },
    { key: 'cash', name: 'Expenses & cash', icon: <DollarSign size={18} />, items: [
      { name: 'Expenses', path: '/expenses', show: canAny(['cash.view', 'expense.create', 'expense.approve']) },
      { name: 'Cash accounts', path: '/cash?tab=accounts', show: can('cash.view') },
      { name: 'Cash book', path: '/cash?tab=book', show: can('cashbook.view') },
      { name: 'Supplier payments', path: '/cash?tab=supplierPayments', show: can('spay.create') },
      { name: 'Counter / day close', path: '/cash?tab=sessions', show: canAny(['session.close', 'report.cash']) },
    ] },
    { key: 'reports', name: 'Reports', icon: <PieChart size={18} />, path: '/business-reports', show: canAny(['report.sales', 'report.purchase', 'report.stock', 'report.cash', 'report.tax', 'report.gatepass', 'report.profit']) },
    { key: 'approvals', name: 'Approvals', icon: <ClipboardCheck size={18} />, path: '/approvals', show: canAny(['approval.view', 'po.approve', 'stock.adjust.approve', 'expense.approve', 'sale.discount.approve']) },
    { key: 'hr', name: 'Staff & payroll', icon: <Briefcase size={18} />, items: [
      { name: 'Employees', path: '/staff', show: canAny(['hr.view', 'hr.manage', 'payroll.run']) },
      { name: 'Daily attendance', path: '/staff?tab=attendance', show: canAny(['attendance.manage', 'hr.view', 'hr.manage']) },
      { name: 'Leaves & approvals', path: '/staff?tab=leaves', show: canAny(['leave.approve', 'hr.view', 'hr.manage']) },
      { name: 'Payroll', path: '/staff?tab=payroll', show: can('payroll.run') },
      { name: 'Payroll rules', path: '/staff?tab=rules', show: canAny(['hr.view', 'hr.manage', 'payroll.run']) },
      { name: t('attendance'), path: '/attendance', show: hrRole(['admin', 'cashier', 'hr', 'inventory', 'finance', 'staff', 'operations', 'pharmacist', 'expenses']) && !isHiddenScreen('/attendance') },
      { name: t('leaves'), path: '/leaves', show: hrRole(['admin', 'cashier', 'hr', 'inventory', 'finance', 'staff', 'operations', 'pharmacist', 'expenses']) && !isHiddenScreen('/leaves') },
      { name: t('payroll'), path: '/payroll', show: hrRole(['admin', 'hr']) && !isHiddenScreen('/payroll') },
      { name: 'Staff', path: '/employees', show: hrRole(['admin', 'hr', 'manager']) && !isHiddenScreen('/employees') },
      { name: t('hrCenter'), path: '/hr', show: hrRole(['admin', 'hr']) && !isHiddenScreen('/hr') },
    ] },
    { key: 'settings', name: 'Settings', icon: <Settings size={18} />, items: [
      { name: 'Business settings', path: '/settings', show: canAny(['settings.view', 'settings.manage']) },
      { name: 'Warehouses', path: '/warehouses', show: can('warehouse.view') },
      { name: 'Users', path: '/users', show: can('user.view') },
      { name: 'Leave approvals', path: '/staff?tab=leaves', show: can('leave.approve') },
      { name: 'Roles & Permissions', path: '/roles', show: canAny(['role.manage', 'user.access.edit']) },
      { name: 'Change Password', path: '/change-password', show: true },
    ] },
  ].map(g => (g.items ? { ...g, items: g.items.filter(i => i.show) } : g))
    .filter(g => (g.items ? g.items.length > 0 : g.show));

  // Which link is the current screen: same path, and the same tab when the link names one.
  const loc = useLocation();
  // Tab each screen opens when the address names none (kept in step with the pages).
  const DEFAULT_TAB = { '/purchases': 'orders', '/cash': 'accounts', '/stock': 'stock', '/invoices': 'invoices', '/wholesale': 'invoice', '/pos': 'invoice', '/staff': 'employees' };
  const curTab = new URLSearchParams(loc.search).get('tab') || DEFAULT_TAB[loc.pathname] || null;
  const linkActive = (path, siblings) => {
    const [p, q] = path.split('?');
    if (p !== loc.pathname) return false;
    const want = q ? new URLSearchParams(q).get('tab') : null;
    if (want) return curTab === want;
    // A link without a tab is active unless another link of the same screen names the open tab.
    return !curTab || !(siblings || []).some(s => s.path.startsWith(p + '?') && s.path.endsWith('tab=' + curTab));
  };
  const groupActive = (g) => (g.items ? g.items.some(i => linkActive(i.path, g.items)) : linkActive(g.path));
  const [openGroups, setOpenGroups] = React.useState(() => { try { return JSON.parse(localStorage.getItem('erp_menu_open') || '{}'); } catch { return {}; } });
  const toggleGroup = (key) => setOpenGroups(o => { const n = { ...o, [key]: !isOpen(key, o) }; try { localStorage.setItem('erp_menu_open', JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const isOpen = (key, o = openGroups) => (o[key] !== undefined ? o[key] : groups.find(g => g.key === key && groupActive(g)) !== undefined);
  // The group of the screen now open always unfolds.
  React.useEffect(() => {
    const g = groups.find(x => x.items && groupActive(x));
    if (g && openGroups[g.key] === false) setOpenGroups(o => ({ ...o, [g.key]: true }));
  }, [loc.pathname, loc.search]); // eslint-disable-line react-hooks/exhaustive-deps

  // Wide screens: the menu is a bar across the top with drop-downs (same groups and options).
  if (desktop) return <TopNav groups={groups} linkActive={linkActive} groupActive={groupActive} brand={brand} companyName={companyName} />;

  const sidebarStyle = {
    width: mini ? 80 : 260, height: 'calc(100vh - 32px)',
    position: 'fixed', top: 16,
    zIndex: 50, borderRadius: 24,
    background: 'var(--bg-surface)',
    border: '1px solid var(--border-main)',
    boxShadow: '0 8px 32px rgba(0,0,0,0.08)',
    display: 'flex', flexDirection: 'column',
    padding: mini ? '18px 10px' : '24px 16px', transition: 'width .2s ease, transform .25s ease',
    fontFamily: isRTL ? "'Tajawal', 'Cairo', sans-serif" : "'Outfit', sans-serif"
  };
  
  if (isRTL) {
    sidebarStyle.right = 16;
  } else {
    sidebarStyle.left = 16;
  }

  return (
    <>
    {open && <div className="erp-sidebar-overlay" onClick={onClose} />}
    <div className={`erp-sidebar ${open ? 'open' : ''} ${isRTL ? 'rtl' : ''}`} style={sidebarStyle}>
      <div style={{ display: 'flex', flexDirection: mini ? 'column' : 'row', alignItems: 'center', gap: 10, marginBottom: mini ? 18 : 26, padding: mini ? 0 : '0 4px 0 8px' }}>
        {brand && <BrandMark brand={brand} size={mini ? 40 : 42} />}
        {!mini && (
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 900, color: 'var(--text-main)', lineHeight: 1.2, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflowWrap: 'anywhere' }} title={companyName}>{companyName}</div>
            <div style={{ fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '.06em' }}>Business portal</div>
          </div>
        )}
        {desktop && (
          <button type="button" data-testid="sidebar-collapse" onClick={toggleMini} aria-label={mini ? 'Expand menu' : 'Collapse menu'} title={mini ? 'Expand menu' : 'Collapse menu'}
            style={{ flex: 'none', width: 32, height: 32, borderRadius: 9, border: '1px solid var(--border-main)', background: 'var(--bg-body)', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {mini ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
          </button>
        )}
      </div>

      {!mini && (access.warehouses?.length > 1 || access.canSeeAll) && (
        <div data-tour="warehouse" style={{ padding: '0 8px', marginBottom: 16 }}>
          <div style={{ fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>Warehouse</div>
          <select value={warehouseId || ''} onChange={e => setWarehouse(e.target.value)}
            style={{ width: '100%', padding: '9px 10px', borderRadius: 10, border: '1px solid var(--border-main)', fontWeight: 700, fontSize: 13, background: 'var(--bg-body)', color: 'var(--text-main)' }}>
            {access.canSeeAll && <option value="all">All warehouses</option>}
            {access.warehouses?.map(w => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
          </select>
        </div>
      )}

      <nav data-tour="nav" style={{ flex: 1, overflowY: 'auto', paddingRight: isRTL ? 0 : 4, paddingLeft: isRTL ? 4 : 0, scrollbarWidth: 'none' }}>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {groups.map(g => {
            const active = groupActive(g);
            const rowStyle = (on) => ({
              display: 'flex', alignItems: 'center', justifyContent: mini ? 'center' : 'flex-start', gap: 10, width: '100%', padding: mini ? '11px 0' : '10px 14px', borderRadius: 12, textDecoration: 'none', border: 'none', cursor: 'pointer',
              fontWeight: 700, fontSize: 14, fontFamily: 'inherit', textAlign: 'left', background: on ? 'rgba(var(--theme-primary-rgb),0.08)' : 'transparent',
              color: on ? 'var(--theme-primary)' : 'var(--text-muted)',
            });
            if (!g.items) {
              return (
                <li key={g.key}>
                  <Link to={g.path} onClick={onClose} data-testid={`nav-${g.key}`} title={mini ? g.name : undefined} aria-label={mini ? g.name : undefined} style={rowStyle(active)}>
                    {g.icon}{!mini && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</span>}
                  </Link>
                </li>
              );
            }
            // Narrow (icon) menu: the group icon opens its first screen.
            if (mini) {
              return (
                <li key={g.key}>
                  <Link to={g.items[0].path} data-testid={`nav-${g.key}`} title={g.name} aria-label={g.name} style={rowStyle(active)}>{g.icon}</Link>
                </li>
              );
            }
            const open = isOpen(g.key);
            return (
              <li key={g.key}>
                <button type="button" data-testid={`nav-${g.key}`} aria-expanded={open} onClick={() => toggleGroup(g.key)} style={{ ...rowStyle(active && !open), color: active ? 'var(--theme-primary)' : 'var(--text-muted)' }}>
                  {g.icon}<span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</span>
                  <ChevronDown size={15} style={{ transition: 'transform .15s', transform: open ? 'rotate(0deg)' : 'rotate(-90deg)', flex: 'none' }} />
                </button>
                {open && (
                  <ul style={{ listStyle: 'none', margin: '2px 0 4px', padding: isRTL ? '0 22px 0 0' : '0 0 0 22px', display: 'flex', flexDirection: 'column', gap: 1, borderLeft: isRTL ? 'none' : '2px solid var(--border-main)', borderRight: isRTL ? '2px solid var(--border-main)' : 'none', marginLeft: isRTL ? 0 : 22, marginRight: isRTL ? 22 : 0 }}>
                    {g.items.map(i => {
                      const on = linkActive(i.path, g.items);
                      return (
                        <li key={i.path}>
                          <Link to={i.path} onClick={onClose} aria-current={on ? 'page' : undefined} style={{ display: 'block', padding: '8px 12px', borderRadius: 10, textDecoration: 'none', fontWeight: on ? 800 : 600, fontSize: 13.5,
                            background: on ? 'rgba(var(--theme-primary-rgb),0.08)' : 'transparent', color: on ? 'var(--theme-primary)' : 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{i.name}</Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <div style={{ borderTop: '1px solid var(--border-main)', paddingTop: 16, marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', flexDirection: mini ? 'column' : 'row', alignItems: mini ? 'center' : 'stretch', gap: 8 }}>
          <button data-tour="appearance" onClick={() => setShowAppearance(true)} title="Appearance" aria-label="Appearance" style={{ flex: mini ? 'none' : 1, minWidth: 0, minHeight: 40, display: 'flex', alignItems: 'center', justifyContent: mini ? 'center' : 'flex-start', gap: 10, padding: mini ? 0 : '10px 14px', borderRadius: 12, border: 'none', background: 'var(--bg-body)', color: 'var(--text-main)', cursor: 'pointer', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            <Palette size={16} color="var(--theme-primary)" />{!mini && ' Appearance'}
          </button>
          <ThemeToggle />
          <div id="erp-bell-slot" style={{ display: 'flex', flex: 'none' }} />
        </div>
        <div id="erp-tour-slot" className={mini ? 'mini' : ''} style={{ display: 'flex', justifyContent: mini ? 'center' : 'stretch' }} />
        {/* Arabic is switched off for now (Owner decision); the translations stay in LanguageContext.
        <button onClick={toggleLanguage} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 12, border: 'none', background: 'var(--bg-body)', color: 'var(--text-main)', cursor: 'pointer', fontWeight: 800 }}>
          <Languages size={16} color="var(--theme-primary)" /> {isRTL ? 'English' : 'عربي'}
        </button>
        */}
        <button onClick={logout} title="Sign Out" aria-label="Sign Out" style={{ display: 'flex', alignItems: 'center', justifyContent: mini ? 'center' : 'flex-start', gap: 10, padding: mini ? '10px 0' : '10px 14px', borderRadius: 12, border: 'none', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontWeight: 700 }}>
          <LogOut size={16} />{!mini && ' Sign Out'}
        </button>
      </div>
    </div>
    <Appearance open={showAppearance} onClose={() => setShowAppearance(false)} />
    </>
  );
};

export default Sidebar;
