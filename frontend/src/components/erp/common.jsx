// Shared pieces for the multi-warehouse screens: money/qty format, data loading,
// a simple table, tabs, an item picker (search size + unit + qty) and the approval prompt.
import React, { useEffect, useState, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Search, X, Eye, Printer } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Button, Notice, inputStyle, card, errMsg, Badge } from '../ui';

export const money = (v) => Number(v || 0).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const qtyFmt = (v) => Number(v || 0).toLocaleString('en-PK', { maximumFractionDigits: 3 });
// Today (or a date) as YYYY-MM-DD on this computer's clock; toISOString would give the UTC date.
export const localDay = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const dateFmt = (v) => (v ? new Date(v).toLocaleDateString('en-GB') : '—');
export const dateTimeFmt = (v) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase() : '—');

// Prints a /print/... page from a hidden frame: no new tab, and the screen stays usable.
// Phones cannot print from a frame, so they (and a page that fails to load) open it in a tab.
export const printPage = (url) => {
  if (window.matchMedia('(pointer: coarse)').matches) { window.open(url, '_blank', 'noopener'); return; }
  document.getElementById('erp-print-frame')?.remove();
  const frame = document.createElement('iframe');
  frame.id = 'erp-print-frame';
  frame.title = 'print';
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1000px;height:1200px;border:0';
  const onMessage = (e) => {
    if (e.origin !== window.location.origin || e.source !== frame.contentWindow || !e.data?.erpPrintFailed) return;
    window.removeEventListener('message', onMessage);
    frame.remove();
    window.open(url, '_blank', 'noopener');
  };
  window.addEventListener('message', onMessage);
  frame.onload = () => frame.contentWindow.addEventListener('afterprint', () => { window.removeEventListener('message', onMessage); frame.remove(); });
  frame.src = url;
  document.body.appendChild(frame);
};
// Opens a /print/... page in a new tab only to look at it (no print dialog); its bar still has Print.
export const viewPage = (url) => { window.open(`${url}${url.includes('?') ? '&' : '?'}view=1`, '_blank', 'noopener'); };
// View + Print for one document row, e.g. <DocButtons url={`/print/pbill/${r.id}`} testid="pbill" />.
export const DocButtons = ({ url, testid }) => (
  <span style={{ display: 'inline-flex', gap: 6 }} onClick={e => e.stopPropagation()}>
    <Button variant="ghost" data-testid={testid ? `${testid}-view` : undefined} style={{ padding: '5px 10px' }} onClick={() => viewPage(url)}><Eye size={13} /> View</Button>
    <Button variant="ghost" data-testid={testid ? `${testid}-print` : undefined} style={{ padding: '5px 10px' }} onClick={() => printPage(url)}><Printer size={13} /> Print</Button>
  </span>
);
export const reportPrintFailed = () => { if (window.parent !== window) window.parent.postMessage({ erpPrintFailed: true }, window.location.origin); };

// Loads data and reloads when the warehouse or deps change.
export function useLoad(fn, deps = []) {
  const { warehouseId } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try { setData(await fn()); setError(''); } catch (e) { setError(errMsg(e)); } finally { setLoading(false); }
  }, [warehouseId, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

export const Table = ({ columns, rows, empty = 'Nothing here yet', onRow, rowKey = 'id', rowStyle }) => (
  <div data-tour="table" style={{ ...card, padding: 0, overflowX: 'auto' }}>
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
      <thead>
        <tr style={{ background: 'var(--bg-body)' }}>
          {columns.map(c => <th key={c.key || c.label} style={{ padding: '12px 14px', textAlign: c.align || 'left', fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{c.label}</th>)}
        </tr>
      </thead>
      <tbody>
        {(!rows || !rows.length) && <tr><td colSpan={columns.length} style={{ padding: 32, textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>{empty}</td></tr>}
        {(rows || []).map((r, i) => (
          <tr key={typeof r[rowKey] === 'string' || typeof r[rowKey] === 'number' ? `${r[rowKey]}-${i}` : i}onClick={onRow ? () => onRow(r) : undefined} style={{ borderTop: '1px solid var(--border-main)', cursor: onRow ? 'pointer' : 'default', ...(rowStyle ? rowStyle(r) || {} : {}) }}>
            {columns.map(c => <td key={c.key || c.label} style={{ padding: '10px 14px', textAlign: c.align || 'left', color: 'var(--text-main)', fontWeight: 600, whiteSpace: c.wrap ? 'normal' : 'nowrap' }}>
              {c.render ? c.render(r) : r[c.key]}
            </td>)}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

// The open tab lives in the address (?tab=...), so a menu sub-option can open it directly.
export const useUrlTab = (def, keys) => {
  const [sp, setSp] = useSearchParams();
  const raw = sp.get('tab');
  const tab = raw && (!keys || keys.includes(raw)) ? raw : def;
  const setTab = useCallback((k) => setSp(prev => { const n = new URLSearchParams(prev); n.set('tab', k); return n; }, { replace: true }), [setSp]);
  return [tab, setTab];
};

export const Tabs = ({ tabs, value, onChange }) => (
  <div data-tour="tabs" style={{ display: 'flex', gap: 4, background: 'var(--bg-surface)', borderRadius: 14, padding: 5, width: 'fit-content', border: '1px solid var(--border-main)', marginBottom: 18, flexWrap: 'wrap' }}>
    {tabs.filter(t => t.show !== false).map(t => (
      <button key={t.key} onClick={() => onChange(t.key)} style={{ padding: '9px 16px', borderRadius: 10, border: 'none', cursor: 'pointer', fontWeight: 800, fontSize: 13,
        background: value === t.key ? 'var(--btn-bg, #0f172a)' : 'transparent', color: value === t.key ? 'var(--btn-text, #fff)' : 'var(--text-muted)' }}>{t.label}</button>
    ))}
  </div>
);

const STATUS_COLORS = {
  posted: ['#dcfce7', '#15803d'], approved: ['#dcfce7', '#15803d'], verified: ['#dcfce7', '#15803d'], paid: ['#dcfce7', '#15803d'], received: ['#dcfce7', '#15803d'], delivered: ['#dcfce7', '#15803d'], closed: ['#e2e8f0', '#334155'], used: ['#e2e8f0', '#334155'], confirmed: ['#dbeafe', '#1d4ed8'], invoiced: ['#e2e8f0', '#334155'],
  pending: ['#fef3c7', '#b45309'], pending_approval: ['#fef3c7', '#b45309'], issued: ['#fef3c7', '#b45309'], draft: ['#f1f5f9', '#475569'], requested: ['#fef3c7', '#b45309'], dispatched: ['#dbeafe', '#1d4ed8'], partly_paid: ['#dbeafe', '#1d4ed8'], partly_delivered: ['#dbeafe', '#1d4ed8'], partially_received: ['#dbeafe', '#1d4ed8'], partially_invoiced: ['#dbeafe', '#1d4ed8'], credit: ['#fee2e2', '#b91c1c'], unpaid: ['#fee2e2', '#b91c1c'],
  cancelled: ['#fee2e2', '#b91c1c'], rejected: ['#fee2e2', '#b91c1c'], reversed: ['#fee2e2', '#b91c1c'], held: ['#f3e8ff', '#7e22ce'],
  // staff & payroll
  present: ['#dcfce7', '#15803d'], active: ['#dcfce7', '#15803d'], late: ['#fef3c7', '#b45309'], half_day: ['#ffedd5', '#c2410c'], absent: ['#fee2e2', '#b91c1c'], absent_late: ['#fee2e2', '#b91c1c'],
  on_leave: ['#dbeafe', '#1d4ed8'], paid_leave: ['#dbeafe', '#1d4ed8'], unpaid_leave: ['#fee2e2', '#b91c1c'], off: ['#f1f5f9', '#475569'], off_day_work: ['#f3e8ff', '#7e22ce'],
  not_in_yet: ['#f1f5f9', '#475569'], to_come: ['#f1f5f9', '#475569'], not_joined: ['#f1f5f9', '#475569'], inactive: ['#e2e8f0', '#334155'], resigned: ['#e2e8f0', '#334155'], processed: ['#dbeafe', '#1d4ed8'], finalized: ['#dcfce7', '#15803d'],
};
// Return mark for a sale or purchase: nothing, "Partly returned" or "Fully returned".
export const returnState = (returned, total) => {
  const r = Number(returned || 0), t = Number(total || 0);
  if (r <= 0) return null;
  return r >= t - 0.005 ? 'full' : 'part';
};
export const ReturnBadge = ({ returned, total }) => {
  const st = returnState(returned, total);
  if (!st) return null;
  return <span data-testid="return-badge"><Badge bg={st === 'full' ? '#fee2e2' : '#ffedd5'} color={st === 'full' ? '#b91c1c' : '#c2410c'}>{st === 'full' ? 'Fully returned' : 'Partly returned'}</Badge></span>;
};
export const returnRowStyle = (returned, total) => {
  const st = returnState(returned, total);
  return st ? { background: st === 'full' ? 'rgba(239,68,68,0.07)' : 'rgba(249,115,22,0.07)', boxShadow: `inset 3px 0 0 ${st === 'full' ? '#ef4444' : '#f97316'}` } : null;
};

export const Status = ({ value }) => {
  const [bg, color] = STATUS_COLORS[value] || ['#f1f5f9', '#475569'];
  return <Badge bg={bg} color={color}>{String(value || '').replace(/_/g, ' ')}</Badge>;
};

// Writes need a specific warehouse, not "All warehouses".
export const NeedWarehouse = ({ children }) => {
  const { warehouseId } = useAuth();
  if (!warehouseId || warehouseId === 'all') return <Notice type="warn">Select a warehouse in the sidebar to work here (not "All warehouses").</Notice>;
  return children;
};

// Search a size by name/SKU/size/barcode; pick unit and qty.
export const ItemPicker = ({ onPick, placeholder = 'Scan barcode or search item / size...', autoFocus, inputRef, inline }) => {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [hi, setHi] = useState(0);
  const timer = useRef(null);
  const listRef = useRef(null);
  useEffect(() => { setHi(0); }, [results]);
  useEffect(() => { listRef.current?.children[hi]?.scrollIntoView({ block: 'nearest' }); }, [hi]);
  useEffect(() => {
    clearTimeout(timer.current);
    if (!q.trim()) { setResults([]); return; }
    timer.current = setTimeout(async () => {
      try {
        const r = await erp.get('/catalog/variants/search', { q: q.trim() });
        // A full barcode match adds the item at once.
        if (r.data.length === 1 && (r.data[0].barcode === q.trim() || r.data[0].scannedUnitId)) {
          pick(r.data[0], r.data[0].scannedUnitId);
          return;
        }
        setResults(r.data);
      } catch { setResults([]); }
    }, 250);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (v, unitId) => {
    onPick(v, unitId);
    setQ('');
    setResults([]);
    // Put the cursor on the qty of the line just added (last row of the nearest table).
    setTimeout(() => {
      const table = inputRef?.current?.closest('form, .erp-modal, .sale-grid, .erp-page')?.querySelector('table');
      const rows = table?.querySelectorAll('tbody tr');
      const qty = rows?.[rows.length - 1]?.querySelector('input[type=number]');
      if (qty) { qty.focus(); qty.select(); }
    }, 80);
  };
  return (
    <div data-tour="sale-search" style={{ position: 'relative' }}>
      <Search size={16} style={{ position: 'absolute', left: 12, top: 14, color: 'var(--text-muted)' }} />
      <input ref={inputRef} autoFocus={autoFocus} value={q} onChange={e => setQ(e.target.value)} placeholder={placeholder} style={{ ...inputStyle, paddingLeft: 36 }}
        onKeyDown={e => {
          if (!results.length) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, results.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter') { e.preventDefault(); pick(results[hi] || results[0]); }
          else if (e.key === 'Escape') { setResults([]); }
        }} />
      {results.length > 0 && (
        <div ref={listRef} style={{ position: inline ? 'static' : 'absolute', zIndex: 30, top: '100%', left: 0, right: 0, background: 'var(--bg-surface)', border: '1px solid var(--border-main)', borderRadius: 12, marginTop: 4, maxHeight: 320, overflowY: 'auto', boxShadow: '0 10px 30px rgba(0,0,0,0.12)' }}>
          {results.map((v, i) => {
            const stock = v.Stocks?.[0] ? Number(v.Stocks[0].qty) : 0;
            return (
              <button key={v.id} type="button" tabIndex={-1} onMouseEnter={() => setHi(i)} onMouseDown={e => e.preventDefault()} onClick={() => pick(v)} style={{ display: 'flex', justifyContent: 'space-between', width: '100%', padding: '10px 14px', border: 'none', borderBottom: '1px solid var(--border-main)', background: i === hi ? 'var(--theme-100)' : 'transparent', outline: i === hi ? '2px solid var(--theme-primary)' : 'none', outlineOffset: -2, cursor: 'pointer', textAlign: 'left' }}>
                <span><b style={{ color: 'var(--text-main)' }}>{v.Product?.name}</b> <span style={{ color: 'var(--text-muted)' }}>· {v.sizeLabel} · {v.sku}</span></span>
                <span style={{ fontSize: 12, fontWeight: 800, color: stock > 0 ? '#15803d' : '#b91c1c' }}>{qtyFmt(stock)} pcs</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

// Unit choices of a variant: [{ unitId, code, factor }]
export const unitsOf = (v) => (v.Units || []).map(u => ({ unitId: u.unitId, code: u.Unit?.code, factor: Number(u.factor), isBase: u.isBase,
  isRetailDefault: u.isRetailDefault, isWholesaleDefault: u.isWholesaleDefault, isPurchaseDefault: u.isPurchaseDefault })).sort((a, b) => a.factor - b.factor);

export const boxDisplay = (pcs, units) => {
  const box = (units || []).filter(u => !u.isBase).sort((a, b) => b.factor - a.factor)[0];
  if (!box) return `${qtyFmt(pcs)} pcs`;
  const n = Math.floor(Number(pcs) / box.factor);
  const rest = Math.round((Number(pcs) - n * box.factor) * 1000) / 1000;
  return `${n} ${box.code} + ${qtyFmt(rest)} pcs`;
};

// Handles a 409 NEEDS_APPROVAL answer: shows the reason and lets the user resubmit
// once a manager approved it in the inbox.
export const ApprovalPrompt = ({ pending, onRetry, onClose }) => {
  const [status, setStatus] = useState('pending');
  useEffect(() => {
    if (!pending) return undefined;
    setStatus('pending');
    const t = setInterval(async () => {
      try {
        const r = await erp.get('/approvals/mine');
        const a = r.data.find(x => x.id === pending.approvalId);
        if (a) setStatus(a.status);
      } catch { /* ignore */ }
    }, 4000);
    return () => clearInterval(t);
  }, [pending]);
  if (!pending) return null;
  return createPortal(
    <div style={{ position: 'fixed', bottom: 24, right: 24, zIndex: 1200, width: 'min(380px, calc(100vw - 32px))', ...card, boxShadow: '0 12px 40px rgba(0,0,0,0.18)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
        <b>Approval needed</b>
        <button onClick={onClose} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><X size={18} /></button>
      </div>
      <div style={{ fontSize: 13, marginBottom: 12 }}>{pending.message}</div>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 12 }}>Status: <Status value={status} /></div>
      <Button disabled={status !== 'approved'} onClick={() => onRetry(pending)}>Continue with approval</Button>
    </div>,
    document.body,
  );
};

export const approvalKey = { discount: 'discount', below_cost: 'belowCost', credit_override: 'credit' };
