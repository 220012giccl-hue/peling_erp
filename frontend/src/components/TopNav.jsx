// Desktop menu as a bar across the top (wider screens). The same groups and options as the side menu
// (built in Sidebar.jsx); each group opens its options in a drop-down. Right corner: warehouse, bell, tour,
// light / dark switch and the user menu (colours + shortcuts, keyboard shortcuts, change password, sign out). Phones keep the side drawer.
import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Palette, KeyRound, Keyboard } from 'lucide-react';
import { OPEN_SHORTCUTS } from './ShortcutKeys';
import { useAuth } from '../context/AuthContext';
import ThemeToggle from './ThemeToggle';
import Appearance from './Appearance';
import { BrandMark } from '../pages/Landing';

// Shorter names on the bar; the drop-down and the phone menu keep the full ones.
const SHORT = { stock: 'Stock', cash: 'Cash', hr: 'Staff' };

const TopNav = ({ groups, linkActive, groupActive, brand, companyName }) => {
  const { user, logout, access, warehouseId, setWarehouse } = useAuth();
  const loc = useLocation();
  const navigate = useNavigate();
  const [openKey, setOpenKey] = React.useState(null); // group whose drop-down is open, or 'user'
  const [pos, setPos] = React.useState({ left: 0, top: 0 });
  const [showAppearance, setShowAppearance] = React.useState(false);
  const barRef = React.useRef(null);
  const menuRef = React.useRef(null);

  // Close on a new screen, a click outside, or Esc.
  React.useEffect(() => { setOpenKey(null); }, [loc.pathname, loc.search]);
  React.useEffect(() => {
    if (!openKey) return undefined;
    const out = (e) => { if (!barRef.current?.contains(e.target) && !menuRef.current?.contains(e.target)) setOpenKey(null); };
    const esc = (e) => { if (e.key === 'Escape') setOpenKey(null); };
    document.addEventListener('mousedown', out);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc); };
  }, [openKey]);

  const openAt = (key, el, alignRight = false) => {
    if (openKey === key) { setOpenKey(null); return; }
    const r = el.getBoundingClientRect();
    setPos(alignRight ? { right: Math.max(8, window.innerWidth - r.right), top: r.bottom + 6 } : { left: Math.min(r.left, window.innerWidth - 270), top: r.bottom + 6 });
    setOpenKey(key);
  };
  // Moving over another group while one is open switches to it (like a desktop menu bar).
  const hoverTo = (key, el) => { if (openKey && openKey !== 'user' && openKey !== key) { setOpenKey(null); setTimeout(() => openAt(key, el), 0); } };

  const group = groups.find(g => g.key === openKey);
  const btn = (on) => ({
    display: 'flex', alignItems: 'center', gap: 6, height: 40, padding: '0 12px', borderRadius: 10, border: 'none', cursor: 'pointer', textDecoration: 'none',
    fontFamily: 'inherit', fontWeight: 800, fontSize: 13.5, whiteSpace: 'nowrap', flex: 'none',
    background: on ? 'rgba(var(--theme-primary-rgb),0.1)' : 'transparent', color: on ? 'var(--theme-primary)' : 'var(--text-main)',
  });
  const menuBox = { position: 'fixed', zIndex: 90, minWidth: 240, maxHeight: 'calc(100vh - 90px)', overflowY: 'auto', background: 'var(--bg-surface)', border: '1px solid var(--border-main)', borderRadius: 14, boxShadow: '0 16px 40px rgba(0,0,0,0.14)', padding: 6 };
  const itemStyle = (on) => ({ display: 'block', padding: '9px 12px', borderRadius: 9, textDecoration: 'none', fontWeight: on ? 800 : 650, fontSize: 13.5, whiteSpace: 'nowrap',
    background: on ? 'rgba(var(--theme-primary-rgb),0.1)' : 'transparent', color: on ? 'var(--theme-primary)' : 'var(--text-main)' });

  return (
    <>
      <header className="erp-topnav" ref={barRef} data-testid="topnav">
        <Link to="/" className="erp-topnav-brand" title={companyName} style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', flex: 'none', minWidth: 0 }}>
          {brand && <BrandMark brand={brand} size={36} />}
          <span className="erp-topnav-name" style={{ fontWeight: 900, fontSize: 15, color: 'var(--text-main)', maxWidth: 170, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{companyName}</span>
        </Link>

        <nav data-tour="nav" className="erp-topnav-groups" aria-label="Main menu">
          {groups.map(g => {
            const active = groupActive(g);
            const label = SHORT[g.key] || g.name;
            if (!g.items) {
              return (
                <Link key={g.key} to={g.path} onClick={() => setOpenKey(null)} data-testid={`nav-${g.key}`} title={g.name} aria-current={active ? 'page' : undefined} style={btn(active)}>
                  <span className="erp-topnav-icon">{g.icon}</span>{label}
                </Link>
              );
            }
            const open = openKey === g.key;
            return (
              <button key={g.key} type="button" data-testid={`nav-${g.key}`} title={g.name} aria-haspopup="menu" aria-expanded={open}
                onClick={e => openAt(g.key, e.currentTarget)} onMouseEnter={e => hoverTo(g.key, e.currentTarget)} style={btn(active || open)}>
                <span className="erp-topnav-icon">{g.icon}</span>{label}
                <ChevronDown size={14} style={{ transition: 'transform .15s', transform: open ? 'rotate(180deg)' : 'none' }} />
              </button>
            );
          })}
        </nav>

        <div className="erp-topnav-right" style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none', marginLeft: 'auto' }}>
          {(access.warehouses?.length > 1 || access.canSeeAll) && (
            <select data-tour="warehouse" aria-label="Warehouse" value={warehouseId || ''} onChange={e => setWarehouse(e.target.value)}
              style={{ height: 40, maxWidth: 190, padding: '0 10px', borderRadius: 10, border: '1px solid var(--border-main)', fontWeight: 700, fontSize: 13, background: 'var(--bg-body)', color: 'var(--text-main)' }}>
              {access.canSeeAll && <option value="all">All warehouses</option>}
              {access.warehouses?.map(w => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
            </select>
          )}
          <div id="erp-bell-slot" style={{ display: 'flex', flex: 'none' }} />
          <div id="erp-tour-slot" className="mini" style={{ display: 'flex' }} />
          <ThemeToggle compact />
          <button type="button" data-testid="user-menu" aria-haspopup="menu" aria-expanded={openKey === 'user'} title={user?.name} onClick={e => openAt('user', e.currentTarget, true)}
            style={{ width: 40, height: 40, borderRadius: 12, border: '1px solid var(--border-main)', background: 'rgba(var(--theme-primary-rgb),0.1)', color: 'var(--theme-primary)', fontWeight: 900, fontSize: 16, cursor: 'pointer', flex: 'none' }}>
            {(user?.name || '?').charAt(0).toUpperCase()}
          </button>
        </div>
      </header>

      {group && (
        <div ref={menuRef} role="menu" data-testid={`menu-${group.key}`} style={{ ...menuBox, left: pos.left, top: pos.top }}>
          {group.items.map(i => {
            const on = linkActive(i.path, group.items);
            return <Link key={i.path} role="menuitem" to={i.path} onClick={() => setOpenKey(null)} aria-current={on ? 'page' : undefined} style={itemStyle(on)}>{i.name}</Link>;
          })}
        </div>
      )}

      {openKey === 'user' && (
        <div ref={menuRef} role="menu" data-testid="menu-user" style={{ ...menuBox, right: pos.right, top: pos.top }}>
          <div style={{ padding: '8px 12px 10px', borderBottom: '1px solid var(--border-main)', marginBottom: 4 }}>
            <div style={{ fontWeight: 900, color: 'var(--text-main)' }}>{user?.name}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>{user?.email}</div>
          </div>
          <button type="button" role="menuitem" data-tour="appearance" onClick={() => { setOpenKey(null); setShowAppearance(true); }} style={{ ...itemStyle(false), width: '100%', border: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', gap: 8, alignItems: 'center' }}>
            <Palette size={15} color="var(--theme-primary)" /> Appearance (colours, shortcuts)
          </button>
          <button type="button" role="menuitem" data-testid="shortcuts-button" onClick={() => { setOpenKey(null); window.dispatchEvent(new Event(OPEN_SHORTCUTS)); }} style={{ ...itemStyle(false), width: '100%', border: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', gap: 8, alignItems: 'center' }}>
            <Keyboard size={15} color="var(--theme-primary)" /> Keyboard shortcuts <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-muted)' }}>Ctrl + Enter</span>
          </button>
          <button type="button" role="menuitem" onClick={() => { setOpenKey(null); navigate('/change-password'); }} style={{ ...itemStyle(false), width: '100%', border: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', gap: 8, alignItems: 'center' }}>
            <KeyRound size={15} color="var(--theme-primary)" /> Change password
          </button>
          <button type="button" role="menuitem" onClick={logout} title="Sign Out" style={{ ...itemStyle(false), width: '100%', border: 'none', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', gap: 8, alignItems: 'center', color: '#dc2626' }}>
            <LogOut size={15} /> Sign Out
          </button>
        </div>
      )}
      <Appearance open={showAppearance} onClose={() => setShowAppearance(false)} />
    </>
  );
};

export default TopNav;
