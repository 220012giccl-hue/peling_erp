// New purchase (/purchases/new, ?order=PO-no to start from an order) and purchase return
// (/purchases/returns/new, ?bill=<purchase id> to return against that purchase, else an open return) on their own pages.
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card } from '../../components/ui';
import { useLoad, money, qtyFmt, unitsOf, NeedWarehouse, dateTimeFmt } from '../../components/erp/common';
import LineEditor, { linesPayload } from '../../components/erp/LineEditor';

const orderLine = (i) => ({ variant: i.ProductVariant, units: unitsOf(i.ProductVariant), unitId: i.unitId, qty: Number(i.qty), rate: Number(i.rate),
  discountPercent: Number(i.discountPercent) || '', taxPercent: Number(i.taxPercent) || '', bonusQty: '', retailPrice: '', wholesalePrice: '' });

const useErrorBox = () => {
  const [error, setError] = useState('');
  const ref = useRef(null);
  const show = (m) => { setError(m); setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 40); };
  const Box = () => (error ? <div ref={ref} data-testid="entry-error"><Notice type="error">{error}</Notice></div> : null);
  return { error, setError, show, Box };
};

const SupplierSelect = ({ suppliers, value, onChange, disabled }) => (
  <select required aria-label="Supplier" disabled={disabled} style={inputStyle} value={value || ''} onChange={e => onChange(e.target.value)}>
    <option value="">— supplier —</option>
    {(suppliers || []).map(s => <option key={s.id} value={s.id}>{s.name}{s.companyName ? ` (${s.companyName})` : ''}{s.city ? ` · ${s.city}` : ''}</option>)}
  </select>
);

// ---------------- new purchase ----------------
export const PurchaseNew = () => {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const suppliers = useLoad(() => erp.get('/parties/suppliers').then(r => r.data));
  const [form, setForm] = useState({ orderNo: sp.get('order') || '', purchaseOrderId: null, order: null, supplierId: '', supplierBillNo: '', lines: [], freightAmount: '' });
  const [saving, setSaving] = useState(false);
  const err = useErrorBox();

  const openOrder = async (no) => {
    err.setError('');
    try {
      const { data } = await erp.get(`/purchase/orders/lookup/${encodeURIComponent(no.trim())}`);
      setForm(f => ({ ...f, orderNo: data.docNo, purchaseOrderId: data.id, order: data, supplierId: data.supplierId, lines: data.Items.filter(i => Number(i.qty) > 0).map(orderLine) }));
    } catch (e) { err.show(errMsg(e)); }
  };
  useEffect(() => { if (sp.get('order')) openOrder(sp.get('order')); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    err.setError('');
    if (!form.supplierId) return err.show('Select the supplier');
    if (!form.lines.length) return err.show('Add at least one item');
    setSaving(true);
    try {
      const r = await erp.post('/purchase/bills', { supplierId: form.supplierId, supplierBillNo: form.supplierBillNo, direct: true, purchaseOrderId: form.purchaseOrderId || undefined,
        freightAmount: Number(form.freightAmount || 0), items: linesPayload(form.lines) });
      navigate(`/purchases?tab=bills&saved=${encodeURIComponent(`Purchase ${r.data?.docNo || ''} saved, stock added`.replace(/\s+/g, ' '))}`);
    } catch (e) { err.show(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Page title="New purchase" subtitle="Stock is added and the supplier's account is charged when you save. Open a purchase order by its number to fill the lines."
      actions={<Button variant="ghost" onClick={() => navigate('/purchases?tab=bills')}><ArrowLeft size={15} /> Back to purchases</Button>}>
      <NeedWarehouse>
        <div data-testid="purchase-form" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <err.Box />
          <section style={card}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
              <div style={{ flex: '1 1 260px' }}><Field label="Order no. (optional)"><input aria-label="Order no" style={inputStyle} value={form.orderNo} onChange={e => setForm({ ...form, orderNo: e.target.value })} onKeyDown={e => { if (e.key === 'Enter' && form.orderNo.trim()) { e.preventDefault(); openOrder(form.orderNo); } }} /></Field></div>
              <Button variant="ghost" disabled={!form.orderNo.trim()} onClick={() => openOrder(form.orderNo)}>Open order</Button>
            </div>
            {form.order && <div style={{ marginBottom: 14 }}><Notice type="info">Opened from order {form.order.docNo}. Change anything to match what really came. Saving makes a new purchase number.{form.order.purchases.length > 0 && ` Already used in: ${form.order.purchases.map(p => p.docNo).join(', ')}.`}</Notice></div>}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <Field label="Supplier *"><SupplierSelect suppliers={suppliers.data} value={form.supplierId} onChange={v => setForm({ ...form, supplierId: v })} /></Field>
              <Field label="Supplier bill no."><input aria-label="Supplier bill no" style={inputStyle} value={form.supplierBillNo} onChange={e => setForm({ ...form, supplierBillNo: e.target.value })} /></Field>
              <Field label="Freight (expense)"><input aria-label="Freight" type="number" style={inputStyle} value={form.freightAmount} onChange={e => setForm({ ...form, freightAmount: e.target.value })} /></Field>
            </div>
          </section>
          <section style={card}>
            <LineEditor lines={form.lines} onChange={lines => { err.setError(''); setForm({ ...form, lines }); }} showDiscount showTax showBonus salePrices={can('price.manage')} />
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => navigate('/purchases?tab=bills')}>Cancel</Button>
            <Button data-testid="purchase-save" disabled={saving} onClick={save}>{saving ? 'Saving...' : 'Save purchase'}</Button>
          </div>
        </div>
      </NeedWarehouse>
    </Page>
  );
};

// ---------------- purchase return ----------------
export const PurchaseReturnNew = () => {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const suppliers = useLoad(() => erp.get('/parties/suppliers').then(r => r.data));
  const [mode, setMode] = useState(sp.get('bill') ? 'bill' : 'open'); // bill = against a purchase, open = no purchase
  const [supplierId, setSupplierId] = useState('');
  const [reason, setReason] = useState('');
  const [billId, setBillId] = useState(sp.get('bill') || '');
  const [bill, setBill] = useState(null); // returnable lines of the chosen purchase
  const [qty, setQty] = useState({}); // index -> qty to return
  const [lines, setLines] = useState([]); // open return
  const [saving, setSaving] = useState(false);
  const err = useErrorBox();
  const bills = useLoad(() => (mode === 'bill' && supplierId ? erp.get('/purchase/bills', { supplierId }).then(r => r.data.filter(b => b.status === 'posted')) : Promise.resolve([])), [mode, supplierId]);

  useEffect(() => {
    if (!billId) { setBill(null); return; }
    erp.get(`/purchase/bills/${billId}/returnable`).then(r => { setBill(r.data); setSupplierId(r.data.supplierId); setQty({}); }).catch(e => err.show(errMsg(e)));
  }, [billId]); // eslint-disable-line react-hooks/exhaustive-deps

  const billItems = bill ? bill.lines.map((l, i) => ({ ...l, i, want: qty[i] ?? '' })).filter(l => Number(l.want) > 0) : [];
  const total = mode === 'bill' ? billItems.reduce((s, l) => s + Number(l.want) * l.rate, 0) : lines.reduce((s, l) => s + Number(l.qty || 0) * Number(l.rate || 0), 0);

  const save = async () => {
    err.setError('');
    if (!supplierId) return err.show('Select the supplier');
    if (!reason.trim()) return err.show('Write the reason for the return');
    let items;
    if (mode === 'bill') {
      if (!bill) return err.show('Pick the purchase the goods came on');
      const over = billItems.find(l => Number(l.want) > l.leftQty);
      if (over) return err.show(`${over.ProductVariant?.Product?.name} ${over.ProductVariant?.sizeLabel || ''}: only ${qtyFmt(over.leftQty)} ${over.unit} left to return`);
      items = billItems.map(l => ({ variantId: l.variantId, unitId: l.unitId, qty: Number(l.want), rate: l.rate }));
    } else items = linesPayload(lines);
    if (!items.length) return err.show('Enter the quantity to return');
    setSaving(true);
    try {
      const r = await erp.post('/purchase/returns', { supplierId, reason, purchaseBillId: mode === 'bill' ? bill.id : undefined, items });
      navigate(`/purchases?tab=returns&saved=${encodeURIComponent(r.data.status === 'approved' ? `Return ${r.data.docNo} saved; gate pass issued` : `Return ${r.data.docNo} sent for approval`)}`);
    } catch (e) { err.show(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Page title="Purchase return" subtitle="Goods going back to the supplier: stock goes out with a gate pass and the supplier's account is reduced."
      actions={<Button variant="ghost" onClick={() => navigate('/purchases?tab=returns')}><ArrowLeft size={15} /> Back to returns</Button>}>
      <NeedWarehouse>
        <div data-testid="preturn-form" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <err.Box />
          <section style={card}>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
              {[['bill', 'Against a purchase', 'Pick the purchase; only its items, up to what is left.'], ['open', 'Open return', 'No purchase number: pick any items and rates.']].map(([k, l, h]) => (
                <label key={k} data-testid={`preturn-${k}`} style={{ flex: '1 1 240px', border: `2px solid ${mode === k ? 'var(--theme-primary)' : 'var(--border-main)'}`, borderRadius: 14, padding: 12, cursor: 'pointer' }}>
                  <input type="radio" name="mode" checked={mode === k} onChange={() => { setMode(k); setBillId(''); }} style={{ marginRight: 8 }} /><b>{l}</b>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>{h}</div>
                </label>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <Field label="Supplier *"><SupplierSelect suppliers={suppliers.data} value={supplierId} onChange={v => { setSupplierId(v); setBillId(''); }} /></Field>
              {mode === 'bill' && (
                <Field label="Purchase *">
                  <select aria-label="Purchase" style={inputStyle} value={billId} disabled={!supplierId} onChange={e => setBillId(e.target.value)}>
                    <option value="">{supplierId ? '— pick the purchase —' : 'Select the supplier first'}</option>
                    {bill && !(bills.data || []).some(b => b.id === bill.id) && <option value={bill.id}>{bill.docNo}</option>}
                    {(bills.data || []).map(b => <option key={b.id} value={b.id}>{b.docNo}{b.supplierBillNo ? ` · bill ${b.supplierBillNo}` : ''} · {dateTimeFmt(b.billDate)} · Rs {money(b.grandTotal)}</option>)}
                  </select>
                </Field>
              )}
              <Field label="Reason *"><input aria-label="Reason" style={inputStyle} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. damaged, wrong size" /></Field>
            </div>
          </section>
          <section style={card}>
            {mode === 'open'
              ? <LineEditor lines={lines} onChange={l => { err.setError(''); setLines(l); }} />
              : !bill ? <div style={{ color: 'var(--text-muted)', fontWeight: 700 }}>Pick the purchase to see its items.</div> : (
                <div style={{ overflowX: 'auto' }}>
                  <table data-testid="preturn-lines" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead><tr style={{ textAlign: 'left', color: 'var(--text-muted)', fontSize: 11 }}>
                      <th style={{ padding: 8 }}>Item</th><th style={{ padding: 8 }}>Unit</th><th style={{ padding: 8, textAlign: 'right' }}>Bought</th><th style={{ padding: 8, textAlign: 'right' }}>Already returned (pcs)</th>
                      <th style={{ padding: 8, textAlign: 'right' }}>Left</th><th style={{ padding: 8 }}>Return qty</th><th style={{ padding: 8, textAlign: 'right' }}>Rate</th><th style={{ padding: 8, textAlign: 'right' }}>Amount</th>
                    </tr></thead>
                    <tbody>{bill.lines.map((l, i) => (
                      <tr key={i} style={{ borderTop: '1px solid var(--border-main)' }}>
                        <td style={{ padding: 8, fontWeight: 700 }}>{l.ProductVariant?.Product?.name}<div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{l.ProductVariant?.sizeLabel} · {l.ProductVariant?.sku}</div></td>
                        <td style={{ padding: 8 }}>{l.unit}</td>
                        <td style={{ padding: 8, textAlign: 'right' }}>{qtyFmt(l.boughtQty)}{l.bonusQty ? ` + ${qtyFmt(l.bonusQty)} bonus` : ''}</td>
                        <td style={{ padding: 8, textAlign: 'right' }}>{qtyFmt(l.returnedPcs)}</td>
                        <td style={{ padding: 8, textAlign: 'right', fontWeight: 800 }}>{qtyFmt(l.leftQty)}</td>
                        <td style={{ padding: 8 }}><input aria-label="Return qty" type="number" min="0" max={l.leftQty} step="any" disabled={!l.leftQty} style={{ ...inputStyle, padding: 7, width: 90, borderColor: Number(qty[i]) > l.leftQty ? '#dc2626' : undefined }} value={qty[i] ?? ''} onChange={e => setQty({ ...qty, [i]: e.target.value })} /></td>
                        <td style={{ padding: 8, textAlign: 'right' }}>{money(l.rate)}</td>
                        <td style={{ padding: 8, textAlign: 'right', fontWeight: 800 }}>{Number(qty[i]) > 0 ? money(Number(qty[i]) * l.rate) : ''}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            <div data-testid="preturn-total" style={{ textAlign: 'right', fontWeight: 900, fontSize: 17, marginTop: 12 }}>Return value: Rs {money(total)}</div>
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => navigate('/purchases?tab=returns')}>Cancel</Button>
            <Button data-testid="preturn-save" disabled={saving} onClick={save}>{saving ? 'Saving...' : 'Save return'}</Button>
          </div>
        </div>
      </NeedWarehouse>
    </Page>
  );
};
