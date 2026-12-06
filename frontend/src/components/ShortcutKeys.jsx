// Keyboard shortcuts, like desktop billing software: Alt + a letter opens a screen from anywhere
// (also while typing in a box). Ctrl + Enter (or Ctrl + /) shows the list. Only the screens the
// user has the right for are offered. The user menu (top right) has "Keyboard shortcuts" too.
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Keyboard, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const OPEN_SHORTCUTS = 'erp:shortcuts';

export const useShortcutList = () => {
  const { can, canAny } = useAuth();
  return useMemo(() => {
    const wholesale = can('sale.wholesale.create');
    const list = [
      { group: 'Sale', key: 'S', name: 'Sale invoice (retail)', path: '/pos', show: can('sale.retail.create') },
      { group: 'Sale', key: 'W', name: 'Wholesale invoice', path: '/wholesale', show: wholesale },
      { group: 'Sale', key: 'I', name: 'Payment in (customer receipt)', path: '/customers/receipt/new', show: can('receipt.create') },
      { group: 'Sale', key: 'R', name: 'Sale return', path: '/invoices/returns/new', show: can('sreturn.create') },
      { group: 'Sale', key: 'M', name: 'Estimate / quotation', path: wholesale ? '/wholesale/quotes/new' : '/pos/quotes/new', show: can('quotation.create') },
      { group: 'Sale', key: 'D', name: 'Delivery challan (gate pass)', path: '/delivery-passes/new', show: can('deliverypass.create') },
      { group: 'Sale', key: 'V', name: 'Invoices list', path: '/invoices', show: canAny(['sale.view', 'sale.viewAll']) },
      { group: 'Purchase', key: 'P', name: 'Purchase bill', path: '/purchases/new', show: can('pbill.create') },
      { group: 'Purchase', key: 'O', name: 'Payment out (supplier payment)', path: '/cash/supplier-payments/new', show: can('spay.create') },
      { group: 'Purchase', key: 'L', name: 'Purchase return', path: '/purchases/returns/new', show: can('preturn.create') },
      { group: 'Purchase', key: 'G', name: 'Purchase order', path: '/purchases/orders/new', show: can('po.create') },
      { group: 'Others', key: 'E', name: 'Expense', path: '/expenses/new', show: can('expense.create') },
      { group: 'Others', key: 'T', name: 'Stock transfer', path: '/transfers', show: canAny(['transfer.request', 'transfer.approve', 'transfer.dispatch', 'transfer.receive']) },
      { group: 'Others', key: 'C', name: 'New customer', path: '/customers/new', show: can('customer.manage') },
      { group: 'Others', key: 'N', name: 'New item', path: '/items/new', show: can('product.create') },
      { group: 'Others', key: 'H', name: 'Dashboard (home)', path: '/', show: canAny(['dashboard.view', 'dashboard.all']) },
    ];
    return list.filter(s => s.show);
  }, [can, canAny]);
};

const ShortcutKeys = () => {
  const navigate = useNavigate();
  const list = useShortcutList();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e) => {
      // Ctrl + Enter / Ctrl + /: the list of shortcuts.
      if (e.ctrlKey && !e.altKey && (e.key === 'Enter' || e.key === '/') && e.target?.tagName !== 'TEXTAREA') {
        e.preventDefault(); setOpen(o => !o); return;
      }
      if (e.key === 'Escape') { setOpen(false); return; }
      // Alt + letter (AltGr on some keyboards is Ctrl + Alt: left alone so it can still type).
      if (!e.altKey || e.ctrlKey || e.metaKey || !/^Key[A-Z]$/.test(e.code || '')) return;
      const s = list.find(x => x.key === e.code.slice(3));
      if (!s) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      navigate(s.path);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener(OPEN_SHORTCUTS, onOpen);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener(OPEN_SHORTCUTS, onOpen); };
  }, [list, navigate]);

  if (!open) return null;
  const groups = ['Sale', 'Purchase', 'Others'].map(g => ({ g, rows: list.filter(s => s.group === g) })).filter(x => x.rows.length);
  return (
    <div data-testid="shortcuts" role="dialog" aria-label="Keyboard shortcuts" onClick={() => setOpen(false)}
      style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(15,23,42,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'var(--bg-surface)', color: 'var(--text-main)', borderRadius: 16, border: '1px solid var(--border-main)', boxShadow: '0 20px 60px rgba(0,0,0,.25)', width: 'min(860px, 100%)', maxHeight: '90vh', overflowY: 'auto', padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 900, fontSize: 18 }}><Keyboard size={20} color="var(--theme-primary)" /> Keyboard shortcuts</div>
          <button type="button" aria-label="Close" onClick={() => setOpen(false)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text-muted)' }}><X size={20} /></button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16 }}>
          {groups.map(({ g, rows }) => (
            <div key={g}>
              <div style={{ fontSize: 12, fontWeight: 900, color: 'var(--theme-primary)', textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 6 }}>{g}</div>
              {rows.map(s => (
                <button key={s.key} type="button" data-testid={`shortcut-${s.key}`} onClick={() => { setOpen(false); navigate(s.path); }}
                  style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '8px 10px', border: 'none', borderBottom: '1px solid var(--border-main)', background: 'transparent', color: 'var(--text-main)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, fontWeight: 600, textAlign: 'left' }}>
                  <span>{s.name}</span>
                  <kbd style={{ flex: 'none', fontFamily: 'inherit', fontWeight: 800, fontSize: 12, padding: '3px 8px', borderRadius: 6, border: '1px solid var(--border-main)', background: 'var(--bg-body)' }}>Alt + {s.key}</kbd>
                </button>
              ))}
            </div>
          ))}
        </div>
        <div style={{ marginTop: 14, fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>
          Open this list with <b>Ctrl + Enter</b> (or Ctrl + /). Close it with <b>Esc</b>. Inside a bill: <b>Enter</b> moves to the next row.
        </div>
      </div>
    </div>
  );
};

export default ShortcutKeys;
