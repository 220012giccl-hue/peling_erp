// Stock adjustment by physical count, on its own page (/stock/adjustments/new) and its record (/stock/adjustments/:id).
// Each line: system qty | physical qty | difference (+/-) | value at purchase cost (gain / loss) | reason.
// It never touches cash or accounts. Stock changes only after approval (the Owner's own entry is approved at once).
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Trash2, Printer } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card } from '../../components/ui';
import { ItemPicker, NeedWarehouse, money, qtyFmt, dateTimeFmt, Status, unitsOf, boxDisplay } from '../../components/erp/common';

export const ADJ_REASONS = [['damage', 'Damage'], ['breakage', 'Breakage'], ['lost', 'Lost / missing'], ['found', 'Found / extra'], ['correction', 'Count correction'], ['other', 'Other']];
const reasonName = (k) => (ADJ_REASONS.find(r => r[0] === k)?.[1]) || String(k || '').replace(/_/g, ' ');

const signed = (n, fmt = qtyFmt) => (Number(n) > 0 ? `+${fmt(n)}` : fmt(n));
const diffColor = (n) => (Number(n) > 0 ? '#15803d' : Number(n) < 0 ? '#b91c1c' : 'var(--text-muted)');
const th = { padding: '10px 10px', textAlign: 'left', fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', whiteSpace: 'nowrap' };
const td = { padding: '8px 10px', borderTop: '1px solid var(--border-main)', fontWeight: 600, color: 'var(--text-main)', verticalAlign: 'middle' };

const Totals = ({ gain, loss, show }) => (!show ? null : (
  <div data-testid="adj-totals" style={{ display: 'flex', gap: 22, flexWrap: 'wrap', justifyContent: 'flex-end', fontWeight: 800, fontSize: 14 }}>
    <span style={{ color: '#15803d' }}>Gain: Rs {money(gain)}</span>
    <span style={{ color: '#b91c1c' }}>Loss: Rs {money(loss)}</span>
    <span>Net: <span style={{ color: diffColor(gain - loss) }}>{gain - loss >= 0 ? '+' : '−'} Rs {money(Math.abs(gain - loss))}</span></span>
  </div>
));

// ---------- record of one adjustment ----------
const AdjustmentView = ({ id }) => {
  const navigate = useNavigate();
  const { can, user } = useAuth();
  const canCost = !!user?.isOwner || can('cost.view');
  const [adj, setAdj] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { erp.get(`/stock/adjustments/${id}`).then(r => setAdj(r.data)).catch(e => setError(errMsg(e, 'Adjustment not found'))); }, [id]);
  const physical = adj?.mode === 'physical';
  return (
    <Page title={adj ? `Stock adjustment ${adj.docNo}` : 'Stock adjustment'} subtitle="Difference between the system and the physical stock, valued at purchase cost. No cash is involved."
      actions={<>
        <Button variant="ghost" onClick={() => navigate('/stock?tab=adjust')}><ArrowLeft size={15} /> Back to adjustments</Button>
        {adj && <Button variant="ghost" onClick={() => window.print()}><Printer size={15} /> Print</Button>}
      </>}>
      {error && <Notice type="error">{error}</Notice>}
      {adj && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section style={card}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 14, fontSize: 13 }}>
              {[['Warehouse', adj.Warehouse ? `${adj.Warehouse.name} (${adj.Warehouse.code})` : ''], ['Date', dateTimeFmt(adj.date)], ['Status', <Status key="s" value={adj.status} />],
                ['Entered by', adj.createdByName || '—'], ['Approved by', adj.approvedByName || '—'], ['Reason', reasonName(adj.reason)]].map(([k, v]) => (
                <div key={k}><div style={{ fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{k}</div><div style={{ fontWeight: 800, marginTop: 4 }}>{v}</div></div>
              ))}
            </div>
            {adj.notes && (
              <div data-testid="adj-reason" style={{ marginTop: 16, padding: '12px 14px', borderRadius: 12, background: 'var(--bg-body)', fontWeight: 600 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 4 }}>Reason details</div>{adj.notes}
              </div>
            )}
          </section>
          <section style={{ ...card, padding: 0, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr style={{ background: 'var(--bg-body)' }}>
                <th style={th}>Item</th>{physical && <><th style={{ ...th, textAlign: 'right' }}>System qty</th><th style={{ ...th, textAlign: 'right' }}>Physical qty</th></>}
                <th style={{ ...th, textAlign: 'right' }}>Difference</th>
                {canCost && <><th style={{ ...th, textAlign: 'right' }}>Cost /pc</th><th style={{ ...th, textAlign: 'right' }}>Gain / loss</th></>}
                <th style={th}>Line reason</th>
              </tr></thead>
              <tbody>
                {adj.Items.map(i => {
                  const val = physical ? Number(i.diffValue) : Number(i.qtyPcs) * Number(i.unitCost || 0);
                  return (
                    <tr key={i.id}>
                      <td style={td}><b>{i.ProductVariant?.Product?.name}</b> <span style={{ color: 'var(--text-muted)' }}>{i.ProductVariant?.sizeLabel}</span></td>
                      {physical && <><td style={{ ...td, textAlign: 'right' }}>{qtyFmt(i.systemQty)} pcs</td><td style={{ ...td, textAlign: 'right' }}>{qtyFmt(i.physicalQty)} pcs</td></>}
                      <td style={{ ...td, textAlign: 'right', color: diffColor(i.qtyPcs), fontWeight: 900 }}>{signed(i.qtyPcs)} pcs</td>
                      {canCost && <><td style={{ ...td, textAlign: 'right' }}>{money(i.unitCost)}</td><td style={{ ...td, textAlign: 'right', color: diffColor(val), fontWeight: 900 }}>{signed(val, money)}</td></>}
                      <td style={{ ...td, color: 'var(--text-muted)' }}>{i.lineReason || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <Totals show={canCost} gain={physical ? Number(adj.gainValue) : adj.Items.filter(i => Number(i.qtyPcs) > 0).reduce((a, i) => a + Number(i.lineValue), 0)}
            loss={physical ? Number(adj.lossValue) : adj.Items.filter(i => Number(i.qtyPcs) < 0).reduce((a, i) => a + Number(i.lineValue), 0)} />
          {adj.status === 'pending_approval' && <Notice type="warn">Waiting for approval. Stock changes only when it is approved (Approvals).</Notice>}
        </div>
      )}
    </Page>
  );
};

// ---------- new adjustment ----------
const AdjustmentNew = () => {
  const navigate = useNavigate();
  const { can, user } = useAuth();
  const canCost = !!user?.isOwner || can('cost.view');
  const [lines, setLines] = useState([]);
  const [reason, setReason] = useState('correction');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const pickerRef = useRef(null);
  const errorBox = useRef(null);

  const addLine = async (v) => {
    setNotice('');
    const at = lines.findIndex(l => l.variant.id === v.id);
    if (at >= 0) { setNotice(`${v.Product?.name || ''} ${v.sizeLabel || ''} is already on line ${at + 1}.`); return; }
    const line = { variant: v, units: unitsOf(v), systemQty: null, unitCost: null, physical: '', reason: '' };
    setLines(ls => [...ls, line]);
    try {
      const r = await erp.get('/stock/levels', { variantIds: v.id });
      const lv = r.data[v.id] || { qty: 0 };
      setLines(ls => ls.map(l => (l.variant.id === v.id ? { ...l, systemQty: lv.qty, unitCost: lv.unitCost ?? null } : l)));
    } catch (e) { setError(errMsg(e)); }
  };
  const setL = (i, k, val) => setLines(ls => ls.map((l, j) => (j === i ? { ...l, [k]: val } : l)));
  const diffOf = (l) => (l.physical === '' || l.systemQty === null ? null : Math.round((Number(l.physical) - Number(l.systemQty)) * 1000) / 1000);
  const valueOf = (l) => { const d = diffOf(l); return d === null || l.unitCost === null ? 0 : Math.round(d * Number(l.unitCost) * 100) / 100; };
  const gain = lines.reduce((a, l) => a + Math.max(0, valueOf(l)), 0);
  const loss = lines.reduce((a, l) => a + Math.max(0, -valueOf(l)), 0);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    if (!lines.length) return setError('Add at least one item');
    if (lines.some(l => l.physical === '')) return setError('Enter the physical quantity on every line (0 if none is there)');
    if (!notes.trim()) return setError('Write the reason for this adjustment (the owner sees it before approving)');
    setSaving(true);
    try {
      const r = await erp.post('/stock/adjustments', { mode: 'physical', reason, notes, items: lines.map(l => ({ variantId: l.variant.id, physicalQty: Number(l.physical), reason: l.reason })) });
      const text = r.data.status === 'approved' ? `Adjustment ${r.data.docNo} applied: stock updated` : `Adjustment ${r.data.docNo} sent to the owner for approval. Stock changes after approval.`;
      navigate(`/stock?tab=adjust&saved=${encodeURIComponent(text)}`);
    } catch (err) {
      setError(errMsg(err));
      setTimeout(() => errorBox.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    } finally { setSaving(false); }
  };

  return (
    <Page title="New stock adjustment" subtitle="Count what is physically there. The difference with the system is the adjustment, valued at purchase cost. No cash is involved."
      actions={<Button variant="ghost" onClick={() => navigate('/stock?tab=adjust')}><ArrowLeft size={15} /> Back to adjustments</Button>}>
      <NeedWarehouse>
        <form data-testid="adj-form" onSubmit={save} onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); }} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {error && <div ref={errorBox} data-testid="adj-error"><Notice type="error">{error}</Notice></div>}
          <section style={card}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
              <Field label="Reason">
                <select data-testid="adj-reason-type" style={inputStyle} value={reason} onChange={e => setReason(e.target.value)}>
                  {ADJ_REASONS.filter(r => r[0] !== 'opening').map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </Field>
              <div style={{ gridColumn: 'span 2', minWidth: 0 }}>
                <Field label="Reason details * (the owner reads this before approving)">
                  <textarea data-testid="adj-notes" rows={2} style={{ ...inputStyle, resize: 'vertical' }} value={notes} onChange={e => setNotes(e.target.value)} placeholder="e.g. Monthly count: 4 pieces broken in the rain, 2 found in the back room" />
                </Field>
              </div>
            </div>
          </section>

          <section style={card}>
            <div style={{ marginBottom: 12 }}><ItemPicker inputRef={pickerRef} onPick={addLine} placeholder="Scan barcode or search the item to count..." /></div>
            {notice && <div style={{ marginBottom: 10 }}><Notice type="warn">{notice}</Notice></div>}
            <div style={{ overflowX: 'auto' }}>
              <table data-testid="adj-lines" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr style={{ background: 'var(--bg-body)' }}>
                  <th style={th}>#</th><th style={th}>Item</th>
                  <th style={{ ...th, textAlign: 'right' }}>System qty</th><th style={{ ...th, textAlign: 'right' }}>Physical qty (pcs)</th>
                  <th style={{ ...th, textAlign: 'right' }}>Difference</th>
                  {canCost && <><th style={{ ...th, textAlign: 'right' }}>Cost /pc</th><th style={{ ...th, textAlign: 'right' }}>Gain / loss</th></>}
                  <th style={th}>Line reason</th><th style={th} />
                </tr></thead>
                <tbody>
                  {!lines.length && <tr><td colSpan={canCost ? 9 : 7} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: 26 }}>Search an item above to add it</td></tr>}
                  {lines.map((l, i) => {
                    const d = diffOf(l);
                    const val = valueOf(l);
                    return (
                      <tr key={l.variant.id}>
                        <td style={td}>{i + 1}</td>
                        <td style={td}><b>{l.variant.Product?.name}</b> <span style={{ color: 'var(--text-muted)' }}>{l.variant.sizeLabel}</span></td>
                        <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }} data-testid="adj-system">
                          {l.systemQty === null ? '…' : <>{qtyFmt(l.systemQty)} pcs{l.units.length > 1 && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{boxDisplay(l.systemQty, l.units)}</div>}</>}
                        </td>
                        <td style={{ ...td, textAlign: 'right' }}>
                          <input aria-label="Physical qty" type="number" min="0" step="any" style={{ ...inputStyle, width: 110, padding: 7, textAlign: 'right' }} value={l.physical} onChange={e => setL(i, 'physical', e.target.value)} />
                        </td>
                        <td data-testid="adj-diff" style={{ ...td, textAlign: 'right', fontWeight: 900, color: diffColor(d), whiteSpace: 'nowrap' }}>{d === null ? '—' : `${signed(d)} pcs`}</td>
                        {canCost && <>
                          <td style={{ ...td, textAlign: 'right' }}>{l.unitCost === null ? '…' : money(l.unitCost)}</td>
                          <td data-testid="adj-value" style={{ ...td, textAlign: 'right', fontWeight: 900, color: diffColor(val) }}>{d === null ? '—' : signed(val, money)}</td>
                        </>}
                        <td style={td}><input aria-label="Line reason" style={{ ...inputStyle, minWidth: 160, padding: 7 }} value={l.reason} onChange={e => setL(i, 'reason', e.target.value)} placeholder="optional" /></td>
                        <td style={td}><button type="button" aria-label="Remove line" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><Trash2 size={15} color="#e11d48" /></button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <Totals show={canCost && lines.length > 0} gain={gain} loss={loss} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
            <Button type="button" variant="ghost" onClick={() => navigate('/stock?tab=adjust')}>Cancel</Button>
            <Button type="submit" data-testid="adj-save" disabled={saving || !lines.length}>{saving ? 'Saving...' : 'Save adjustment'}</Button>
          </div>
        </form>
      </NeedWarehouse>
    </Page>
  );
};

const StockAdjustmentForm = () => {
  const { id } = useParams();
  return id ? <AdjustmentView id={id} /> : <AdjustmentNew />;
};

export default StockAdjustmentForm;
