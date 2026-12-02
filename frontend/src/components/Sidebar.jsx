import React from 'react';
import { CreditCard, LayoutDashboard, Package, ShoppingCart, Users, Briefcase, LogOut, User, Zap, DollarSign, Shield, Clock, Calendar, Pill, Truck, TrendingDown, Navigation, PieChart, Languages, Bot, FileText, AlertTriangle, Database, Warehouse, ShieldCheck, UserCog, KeyRound, DoorOpen, ClipboardCheck, Settings, Palette } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { isHiddenScreen } from '../utils/features';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import Appearance from './Appearance';
import ThemeToggle from './ThemeToggle';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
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
  const mini = collapsed && desktop;
  React.useEffect(() => {
    document.body.classList.toggle('erp-mini', mini);
    return () => document.body.classList.remove('erp-mini');
  }, [mini]);
  const toggleMini = () => setCollapsed(v => { const n = !v; try { localStorage.setItem('erp_sidebar_mini', n ? '1' : '0'); } catch { /* ignore */ } return n; });

  // Business screens are shown by right (role & permission system).
  const erpItems = [
    { name: 'Dashboard', icon: <LayoutDashboard size={18} />, path: '/', show: canAny(['dashboard.view', 'dashboard.all']) },
    { name: 'Retail counter', icon: <ShoppingCart size={18} />, path: '/pos', show: can('sale.retail.create') },
    { name: 'Wholesale', icon: <Truck size={18} />, path: '/wholesale', show: can('sale.wholesale.create') },
    { name: 'Invoices', icon: <FileText size={18} />, path: '/invoices', show: canAny(['sale.view', 'sale.viewAll']) },
    { name: 'Customers', icon: <Users size={18} />, path: '/customers', show: can('customer.view') },
    { name: 'Credit', icon: <CreditCard size={18} />, path: '/credit', show: can('customer.view') },
    { name: 'Items', icon: <Package size={18} />, path: '/items', show: can('product.view') },
    { name: 'Stock', icon: <Database size={18} />, path: '/stock', show: canAny(['stock.view', 'stock.viewAll']) },
    { name: 'Purchases', icon: <TrendingDown size={18} />, path: '/purchases', show: canAny(['po.view', 'grn.create', 'pbill.create', 'supplier.view']) },
    { name: 'Transfers', icon: <Navigation size={18} />, path: '/transfers', show: canAny(['transfer.request', 'transfer.approve', 'transfer.dispatch', 'transfer.receive']) },
    { name: 'Gate pass', icon: <ClipboardCheck size={18} />, path: '/delivery-passes', show: can('deliverypass.view') },
    // The gate keeper screen is hidden unless the Owner turns on "Gate check" (Business settings > Options).
    { name: 'Gate check', icon: <DoorOpen size={18} />, path: '/gate', show: gateCheck && canAny(['gatepass.view', 'report.gatepass']) },
    { name: 'Cash & expenses', icon: <DollarSign size={18} />, path: '/cash', show: canAny(['cash.view', 'expense.create', 'expense.approve', 'spay.create']) },
    { name: 'Approvals', icon: <ClipboardCheck size={18} />, path: '/approvals', show: canAny(['approval.view', 'po.approve', 'stock.adjust.approve', 'expense.approve', 'sale.discount.approve']) },
    { name: 'Reports', icon: <PieChart size={18} />, path: '/business-reports', show: canAny(['report.sales', 'report.purchase', 'report.stock', 'report.cash', 'report.tax', 'report.gatepass', 'report.profit']) },
    { name: 'Business settings', icon: <Settings size={18} />, path: '/settings', show: canAny(['settings.view', 'settings.manage']) },
  ];

  // HR module (older pages, still shown by old role)
  const menuItems = [
    { name: t('hrCenter'),   icon: <Shield size={18} />,           path: '/hr',        roles: ['admin', 'hr'] },
    { name: 'Staff',         icon: <Briefcase size={18} />,        path: '/employees', roles: ['admin', 'hr', 'manager'] },
    { name: t('attendance'), icon: <Clock size={18} />,            path: '/attendance', roles: ['admin', 'cashier', 'hr', 'inventory', 'finance', 'staff', 'operations', 'pharmacist', 'expenses'] },
    { name: t('leaves'),     icon: <Calendar size={18} />,         path: '/leaves',    roles: ['admin', 'cashier', 'hr', 'inventory', 'finance', 'staff', 'operations', 'pharmacist', 'expenses'] },
    { name: t('payroll'),    icon: <DollarSign size={18} />,       path: '/payroll',   roles: ['admin', 'hr'] },
  ];

  // Admin screens are shown by right, not by old role.
  const adminItems = [
    { name: 'Users', icon: <UserCog size={18} />, path: '/users', show: can('user.view') },
    { name: 'Roles & Permissions', icon: <ShieldCheck size={18} />, path: '/roles', show: canAny(['role.manage', 'user.access.edit']) },
    { name: 'Warehouses', icon: <Warehouse size={18} />, path: '/warehouses', show: can('warehouse.view') },
    { name: 'Change Password', icon: <KeyRound size={18} />, path: '/change-password', show: true },
  ];

  const filtered = [...erpItems.filter(i => i.show), ...menuItems.filter(i => i.roles.includes(role) && !isHiddenScreen(i.path)), ...adminItems.filter(i => i.show)];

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
          {filtered.map(item => (
            <li key={item.name}>
              <NavLink to={item.path} onClick={onClose} title={mini ? item.name : undefined} aria-label={mini ? item.name : undefined} style={({ isActive }) => ({
                display: 'flex', alignItems: 'center', justifyContent: mini ? 'center' : 'flex-start', gap: 10, padding: mini ? '11px 0' : '10px 14px', borderRadius: 12, textDecoration: 'none',
                fontWeight: 700, fontSize: 14, background: isActive ? 'rgba(var(--theme-primary-rgb),0.08)' : 'transparent',
                color: isActive ? 'var(--theme-primary)' : 'var(--text-muted)',
              })}>
                {item.icon}{!mini && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>}
              </NavLink>
            </li>
          ))}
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
