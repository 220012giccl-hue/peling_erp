import React from 'react';
import { LayoutDashboard, Package, ShoppingCart, Users, Briefcase, LogOut, User, Zap, DollarSign, Shield, Clock, Calendar, Pill, Truck, TrendingDown, Navigation, PieChart, Languages, Bot, FileText, AlertTriangle, Database, Warehouse, ShieldCheck, UserCog, KeyRound, DoorOpen, ClipboardCheck, Settings } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme, themes } from '../context/ThemeContext';
import { motion } from 'framer-motion';
import { erp } from '../api';

const Sidebar = () => {
  const { user, logout, can, canAny, access, warehouseId, setWarehouse } = useAuth();
  const { t, isRTL, toggleLanguage } = useLanguage();
  const { themeName, setThemeName } = useTheme();
  const role = user?.role || 'admin';
  const [companyName, setCompanyName] = React.useState('Paneling ERP');

  React.useEffect(() => {
    erp.get('/business/profile').then(res => {
      if (res.data?.name) setCompanyName(res.data.name);
    }).catch(() => {});
  }, []);

  // Business screens are shown by right (role & permission system).
  const erpItems = [
    { name: 'Dashboard', icon: <LayoutDashboard size={18} />, path: '/', show: canAny(['dashboard.view', 'dashboard.all']) },
    { name: 'Retail counter', icon: <ShoppingCart size={18} />, path: '/pos', show: can('sale.retail.create') },
    { name: 'Wholesale', icon: <Truck size={18} />, path: '/wholesale', show: can('sale.wholesale.create') },
    { name: 'Invoices', icon: <FileText size={18} />, path: '/invoices', show: canAny(['sale.view', 'sale.viewAll']) },
    { name: 'Customers', icon: <Users size={18} />, path: '/customers', show: can('customer.view') },
    { name: 'Items', icon: <Package size={18} />, path: '/items', show: can('product.view') },
    { name: 'Stock', icon: <Database size={18} />, path: '/stock', show: canAny(['stock.view', 'stock.viewAll']) },
    { name: 'Purchases', icon: <TrendingDown size={18} />, path: '/purchases', show: canAny(['po.view', 'grn.create', 'pbill.create', 'supplier.view']) },
    { name: 'Transfers', icon: <Navigation size={18} />, path: '/transfers', show: canAny(['transfer.request', 'transfer.approve', 'transfer.dispatch', 'transfer.receive']) },
    { name: 'Gate pass', icon: <DoorOpen size={18} />, path: '/gate', show: canAny(['gatepass.view', 'report.gatepass']) },
    { name: 'Cash & expenses', icon: <DollarSign size={18} />, path: '/cash', show: canAny(['cash.view', 'expense.create', 'expense.approve']) },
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
    { name: 'Overtime',      icon: <Clock size={18} />,            path: '/overtime',  roles: ['admin', 'hr'] },
    { name: t('loans'),      icon: <DollarSign size={18} />,       path: '/loans',     roles: ['admin', 'hr'] },
  ];

  // Admin screens are shown by right, not by old role.
  const adminItems = [
    { name: 'Users', icon: <UserCog size={18} />, path: '/users', show: can('user.view') },
    { name: 'Roles & Permissions', icon: <ShieldCheck size={18} />, path: '/roles', show: canAny(['role.manage', 'user.access.edit']) },
    { name: 'Warehouses', icon: <Warehouse size={18} />, path: '/warehouses', show: can('warehouse.view') },
    { name: 'Change Password', icon: <KeyRound size={18} />, path: '/change-password', show: true },
  ];

  const filtered = [...erpItems.filter(i => i.show), ...menuItems.filter(i => i.roles.includes(role)), ...adminItems.filter(i => i.show)];

  const sidebarStyle = {
    width: 260, height: 'calc(100vh - 32px)',
    position: 'fixed', top: 16,
    zIndex: 50, borderRadius: 24,
    background: 'var(--bg-surface)',
    border: '1px solid var(--border-main)',
    boxShadow: '0 8px 32px rgba(0,0,0,0.08)',
    display: 'flex', flexDirection: 'column',
    padding: '24px 16px',
    fontFamily: isRTL ? "'Tajawal', 'Cairo', sans-serif" : "'Outfit', sans-serif"
  };
  
  if (isRTL) {
    sidebarStyle.right = 16;
  } else {
    sidebarStyle.left = 16;
  }

  return (
    <div style={sidebarStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 32, padding: '0 8px' }}>
        <motion.div whileHover={{ rotate: 360 }} style={{ width: 38, height: 38, borderRadius: 11, background: 'var(--theme-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white' }}>
          <Zap size={18} fill="currentColor" />
        </motion.div>
        <div>
          <div style={{ fontSize: 17, fontWeight: 900, color: 'var(--text-main)' }}>{companyName}</div>
          <div style={{ fontSize: 9, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>ERP v2.0</div>
        </div>
      </div>

      {(access.warehouses?.length > 1 || access.canSeeAll) && (
        <div style={{ padding: '0 8px', marginBottom: 16 }}>
          <div style={{ fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 6 }}>Warehouse</div>
          <select value={warehouseId || ''} onChange={e => setWarehouse(e.target.value)}
            style={{ width: '100%', padding: '9px 10px', borderRadius: 10, border: '1px solid var(--border-main)', fontWeight: 700, fontSize: 13, background: 'var(--bg-body)', color: 'var(--text-main)' }}>
            {access.canSeeAll && <option value="all">All warehouses</option>}
            {access.warehouses?.map(w => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
          </select>
        </div>
      )}

      <nav style={{ flex: 1, overflowY: 'auto', paddingRight: isRTL ? 0 : 4, paddingLeft: isRTL ? 4 : 0, scrollbarWidth: 'none' }}>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {filtered.map(item => (
            <li key={item.name}>
              <NavLink to={item.path} style={({ isActive }) => ({
                display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 12, textDecoration: 'none',
                fontWeight: 700, fontSize: 14, background: isActive ? 'rgba(var(--theme-primary-rgb),0.08)' : 'transparent',
                color: isActive ? 'var(--theme-primary)' : '#64748b',
              })}>
                {item.icon} {item.name}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div style={{ borderTop: '1px solid rgba(0,0,0,0.05)', paddingTop: 16, marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 8, padding: '4px 0 12px 0' }}>
          {Object.entries(themes).map(([key, themeObj]) => (
            <button
              key={key}
              onClick={() => setThemeName(key)}
              title={`Switch to ${themeObj.name} theme`}
              style={{
                width: 24, height: 24, borderRadius: '50%',
                background: themeObj.primary,
                border: themeName === key ? '3px solid var(--bg-surface)' : 'none',
                boxShadow: themeName === key ? `0 0 0 2px ${themeObj.primary}` : '0 2px 5px rgba(0,0,0,0.1)',
                cursor: 'pointer', transition: 'all 0.2s'
              }}
            />
          ))}
        </div>
        <button onClick={toggleLanguage} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 12, border: 'none', background: 'var(--bg-body)', color: 'var(--text-main)', cursor: 'pointer', fontWeight: 800 }}>
          <Languages size={16} color="var(--theme-primary)" /> {isRTL ? 'English' : 'عربي'}
        </button>
        <button onClick={logout} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 12, border: 'none', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontWeight: 700 }}>
          <LogOut size={16} /> Sign Out
        </button>
      </div>
    </div>
  );
};

export default Sidebar;
