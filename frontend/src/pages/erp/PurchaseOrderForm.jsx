// Purchase order on its own page (/purchases/orders/new, /purchases/orders/:id).
// Pick the supplier, type the quantities: the rate comes from the last purchase, so the value of the
// order is known before it is sent. An order is only a document: no stock or account changes.
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card } from '../../components/ui';
import { useLoad, money, unitsOf, NeedWarehouse } from '../../components/erp/common';
import LineEditor, { linesPayload, lineAmount } from '../../components/erp/LineEditor';

const round2 = (n) => Math.round(n * 100) / 100;

const PurchaseOrderForm = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { access, warehouseId } = useAuth();
  const suppliers = useLoad(() => erp.get('/parties/suppliers').then(r => r.data));
  const [form, setForm] = useState(id ? null : { supplierId: '', deliveryWarehouseId: warehouseId, expectedDate: '', notes: '', lines: [] });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [rates, setRates] = useState({}); // variantId -> { ratePcs } | null (no earlier purchase)
  const errorRef = useRef(null);

  useEffect(() => {
    if (!id) return;
    erp.get(`/purchase/orders/${id}`).then(({ data }) => setForm({
      id: data.id, docNo: data.docNo, supplierId: data.supplierId, deliveryWarehouseId: data.deliveryWarehouseId, expectedDate: data.expectedDate || '', notes: data.notes || '',
      lines: data.Items.filter(i => Number(i.qty) > 0).map(i => ({ variant: i.ProductVariant, units: unitsOf(i.ProductVariant), unitId: i.unitId, qty: Number(i.qty), rate: Number(i.rate),
        discountPercent: Number(i.discountPercent) || '', taxPercent: Number(i.taxPercent) || '', bonusQty: '', retailPrice: '', wholesalePrice: '' })),
    })).catch(e => setError(errMsg(e)));
  }, [id]);

  // Fetch the last purchase rate of every item on the order that we do not know yet.
  const lines = form?.lines || [];
  const missing = lines.map(l => l.variant.id).filter(v => !(v in rates));
  useEffect(() => {
    if (!missing.length) return;
    const ids = [...new Set(missing)];
    erp.get('/purchase/last-rates', { variantIds: ids.join(',') }).then(({ data }) => {
      setRates(r => ({ ...r, ...Object.fromEntries(ids.map(v => [v, data[v] || null])) }));
    }).catch(() => setRates(r => ({ ...r, ...Object.fromEntries(ids.map(v => [v, null])) })));
  }, [missing.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const rateOf = (v, unit) => (rates[v.id] ? round2(rates[v.id].ratePcs * (unit?.factor || 1)) : undefined);

  // Lines picked before their rate arrived get it now.
  useEffect(() => {
    if (!form) return;
    let changed = false;
    const next = form.lines.map(l => {
      if (l.rate !== '' || !rates[l.variant.id]) return l;
      changed = true;
      return { ...l, rate: rateOf(l.variant, l.units.find(u => u.unitId === l.unitId)), rateAuto: true };
    });
    if (changed) setForm(f => ({ ...f, lines: next }));
  }, [rates]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = lines.reduce((a, l) => a + lineAmount(l), 0);
  const noRate = lines.filter(l => Number(l.qty) > 0 && (l.rate === '' || l.rate === undefined));

  const save = async () => {
    setError('');
    if (noRate.length) {
      setError(`Enter a rate for ${noRate.map(l => `${l.variant.Product?.name} ${l.variant.sizeLabel || ''}`.trim()).join(', ')}: it was never purchased before.`);
      return;
    }
    setSaving(true);
    try {
      const body = { supplierId: form.supplierId, deliveryWarehouseId: form.deliveryWarehouseId, expectedDate: form.expectedDate || null, notes: form.notes, items: linesPayload(form.lines) };
      if (form.id) await erp.put(`/purchase/orders/${form.id}`, body);
      else await erp.post('/purchase/orders', body);
      navigate('/purchases?tab=orders&saved=1');
    } catch (e) {
      setError(errMsg(e));
      setTimeout(() => errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 30);
    } finally { setSaving(false); }
  };

  const supplier = (suppliers.data || []).find(s => s.id === form?.supplierId);

  return (
    <Page title={form?.docNo ? `Purchase order ${form.docNo}` : 'New purchase order'}
      subtitle="Choose the supplier and type the quantities. The rate comes from the last purchase, so you see what the order will cost. An order never changes stock or the supplier's account."
      actions={<Button variant="ghost" onClick={() => navigate('/purchases?tab=orders')}><ArrowLeft size={15} /> Back to orders</Button>}>
      <NeedWarehouse>
        {!form ? <Notice type={error ? 'error' : 'info'}>{error || 'Loading...'}</Notice> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="po-page">
            {error && <div ref={errorRef}><Notice type="error">{error}</Notice></div>}
            <div style={{ ...card, padding: 18, display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr', gap: 12 }}>
              <Field label="Supplier">
                <select aria-label="Supplier" required style={inputStyle} value={form.supplierId} onChange={e => setForm({ ...form, supplierId: e.target.value })}>
                  <option value="">— choose supplier —</option>
                  {(suppliers.data || []).map(s => <option key={s.id} value={s.id}>{s.name}{s.city ? ` · ${s.city}` : ''}</option>)}
                </select>
              </Field>
              <Field label="Deliver to" hint="Warehouse that will receive these goods">
                <select style={inputStyle} value={form.deliveryWarehouseId} onChange={e => setForm({ ...form, deliveryWarehouseId: e.target.value })}>
                  {(access.warehouses || []).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </Field>
              <Field label="Expected date"><input type="date" style={inputStyle} value={form.expectedDate || ''} onChange={e => setForm({ ...form, expectedDate: e.target.value })} /></Field>
              {supplier && <div style={{ gridColumn: '1 / -1', fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>
                {[supplier.contactPerson, supplier.phone, supplier.city].filter(Boolean).join(' · ')}
              </div>}
            </div>

            <div style={{ ...card, padding: 18 }}>
              <div style={{ fontWeight: 900, marginBottom: 10, color: 'var(--text-main)' }}>Items</div>
              <LineEditor lines={form.lines} onChange={l => setForm({ ...form, lines: l })} rateOf={rateOf} rateLocked={l => !!l.rateAuto && l.rate !== ''} />
              {!form.lines.length && <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 8 }}>Search an item above and pick it. Then type the quantity.</div>}
            </div>

            <div style={{ ...card, padding: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 240 }}><Field label="Notes"><input style={inputStyle} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></Field></div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 700 }}>Estimated order value · {form.lines.length} item(s)</div>
                <div data-testid="po-total" style={{ fontSize: 26, fontWeight: 900, color: 'var(--text-main)' }}>Rs {money(total)}</div>
              </div>
              <Button data-testid="po-save" disabled={saving || !form.supplierId || !form.lines.some(l => Number(l.qty) > 0)} onClick={save}>{saving ? 'Saving...' : form.id ? 'Save changes' : 'Save order'}</Button>
            </div>
          </div>
        )}
      </NeedWarehouse>
    </Page>
  );
};

export default PurchaseOrderForm;
