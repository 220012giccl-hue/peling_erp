// Quotations and sale orders on their own pages.
//   new:  /pos/quotes/new, /wholesale/quotes/new, /wholesale/orders/new
//   view: /pos/quotes/:id, /wholesale/quotes/:id, /wholesale/orders/:id  (print, make invoice; old orders: confirm, invoice, cancel)
//   New sale orders are not made any more (owner); old ones still open by link.
import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Printer, UserPlus, Eye } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card } from '../../components/ui';
import { money, qtyFmt, dateFmt, dateTimeFmt, Status, NeedWarehouse, ApprovalPrompt, approvalKey, printPage, viewPage } from '../../components/erp/common';
import NewCustomerModal from '../../components/erp/NewCustomerModal';
import LineEditor, { linesPayload } from '../../components/erp/LineEditor';

// From the address: which desk (pos / wholesale) and which document (quotes / orders).
const useDoc = () => {
  const { pathname } = useLocation();
  const [, desk, kind] = pathname.split('/');
  return { desk, kind, saleType: desk === 'pos' ? 'retail' : 'wholesale', retail: desk === 'pos', isQuote: kind === 'quotes' };
};
const label = (isQuote) => (isQuote ? 'Quotation' : 'Sale order');
const customerOf = (doc) => (doc.Customer?.isWalkIn ? (doc.customerName || 'Walk-in customer') : doc.Customer?.name);
const phoneOf = (doc) => doc.Customer?.phone || doc.customerPhone;
const printUrl = (isQuote, id, layout) => `/print/${isQuote ? 'quotation' : 'order'}/${id}?layout=${layout}`;

// ---------------- new quotation / sale order ----------------
export const SaleDocNew = () => {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { desk, kind, saleType, retail, isQuote } = useDoc();
  const back = `/${desk}?tab=${kind}`;
  const [form, setForm] = useState({ customer: null, q: '', walkName: '', walkPhone: '', validUntil: '', notes: '', lines: [] });
  const [customers, setCustomers] = useState([]);
  const [prices, setPrices] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState(null);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const errorBox = useRef(null);
  const fail = (m) => { setError(m); setTimeout(() => errorBox.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 40); };

  // quotation: a typed price is sent; order: the system price
  const items = () => linesPayload(form.lines).map(({ rate, ...x }) => (isQuote && rate !== undefined && rate !== '' && rate !== null ? { ...x, rate } : x));
  useEffect(() => {
    const list = items();
    if (!list.length) { setPrices(null); return undefined; }
    const t = setTimeout(() => erp.post('/selling/preview', { saleType, items: list, forQuotation: isQuote })
      .then(r => { setPrices(r.data); setError(''); }).catch(e => setError(errMsg(e))), 250);
    return () => clearTimeout(t);
  }, [form.lines]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadCustomers = async (q) => setCustomers(q.trim() ? (await erp.get('/parties/customers', { search: q, type: retail ? undefined : 'wholesale' })).data : []);

  const save = async (approvals = {}) => {
    setError('');
    if (!form.customer && !(retail && form.walkName.trim())) return fail(retail ? 'Pick a customer or write the walk-in customer name' : 'Pick the customer');
    if (!form.lines.length) return fail('Add at least one item');
    setSaving(true);
    try {
      const r = await erp.post(isQuote ? '/selling/quotations' : '/selling/orders', {
        saleType, customerId: form.customer?.id, customerName: form.walkName, customerPhone: form.walkPhone,
        validUntil: form.validUntil || undefined, notes: form.notes || undefined, items: items(), approvals,
      });
      navigate(`/${desk}/${kind}/${r.data.id}?saved=${encodeURIComponent(`${label(isQuote)} ${r.data.docNo} saved`)}`);
    } catch (e) {
      if (e.response?.data?.code === 'NEEDS_APPROVAL') setPending({ ...e.response.data, retry: (a) => save({ ...approvals, ...a }) });
      else fail(errMsg(e));
    } finally { setSaving(false); }
  };

  return (
    <Page title={`New ${label(isQuote).toLowerCase()}`} subtitle={isQuote ? `${retail ? 'Retail' : 'Wholesale'} prices are shown on each line; type your own price to change it.` : 'Wholesale prices are applied by the system. Confirm the order to reserve the stock.'}
      actions={<Button variant="ghost" onClick={() => navigate(back)}><ArrowLeft size={15} /> Back to {isQuote ? 'quotations' : 'sale orders'}</Button>}>
      <NeedWarehouse>
        <div data-testid="saledoc-form" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {error && <div ref={errorBox} data-testid="saledoc-error"><Notice type="error">{error}</Notice></div>}
          <section style={card}>
            <Field as="div" label="Customer *">
              {form.customer ? (
                <div style={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 10 }}>{form.customer.name}{form.customer.phone ? ` · ${form.customer.phone}` : ''}
                  <Button variant="ghost" style={{ padding: '3px 8px' }} onClick={() => setForm({ ...form, customer: null })}>Change</Button></div>
              ) : (
                <>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <input aria-label="Customer search" style={{ ...inputStyle, flex: '1 1 260px' }} placeholder={retail ? 'Search registered customer' : 'Search wholesale customer'} value={form.q} onChange={e => { setForm({ ...form, q: e.target.value }); loadCustomers(e.target.value); }} />
                    {can('customer.manage') && <Button type="button" variant="ghost" style={{ whiteSpace: 'nowrap' }} onClick={() => setNewCustomerOpen(true)}><UserPlus size={15} /> New customer</Button>}
                  </div>
                  {customers.map(c => <div key={c.id} onClick={() => { setForm({ ...form, customer: c, q: '' }); setCustomers([]); }} style={{ padding: 8, cursor: 'pointer', borderBottom: '1px solid var(--border-main)' }}>{c.name} · {c.phone}</div>)}
                  {retail && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8, marginTop: 8 }}>
                      <input aria-label="Walk-in name" style={inputStyle} placeholder="Or walk-in customer name" value={form.walkName} onChange={e => setForm({ ...form, walkName: e.target.value })} />
                      <input aria-label="Walk-in phone" style={inputStyle} placeholder="Walk-in phone (optional)" value={form.walkPhone} onChange={e => setForm({ ...form, walkPhone: e.target.value })} />
                    </div>
                  )}
                </>
              )}
            </Field>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginTop: 12 }}>
              {isQuote && <Field label="Valid until"><input aria-label="Valid until" type="date" style={inputStyle} value={form.validUntil} onChange={e => setForm({ ...form, validUntil: e.target.value })} /></Field>}
              <Field label="Notes"><input aria-label="Notes" style={inputStyle} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></Field>
            </div>
          </section>
          <section style={card}>
            <LineEditor lines={form.lines} onChange={lines => setForm({ ...form, lines })} showRate={false} editRate={isQuote} showDiscount unitKey={retail ? 'isRetailDefault' : 'isWholesaleDefault'} priced={prices?.lines || []} />
            {prices && (
              <div data-testid="form-totals" style={{ marginLeft: 'auto', maxWidth: 280, fontSize: 13, marginTop: 12 }}>
                {[['Subtotal', prices.totals.subTotal], ['Discount', -Number(prices.totals.discountTotal)], ['Sales tax', prices.totals.taxTotal]].filter(([, v]) => Number(v)).map(([l, v]) => (
                  <div key={l} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{l}</span><span>{money(v)}</span></div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, fontSize: 18 }}><span>Total</span><span>{money(prices.totals.grandTotal)}</span></div>
              </div>
            )}
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => navigate(back)}>Cancel</Button>
            <Button data-testid="saledoc-save" disabled={saving} onClick={() => save()}>{saving ? 'Saving...' : `Save ${label(isQuote).toLowerCase()}`}</Button>
          </div>
        </div>
      </NeedWarehouse>
      <NewCustomerModal open={newCustomerOpen} defaultName={form.q || ''} saleType={saleType} onClose={() => setNewCustomerOpen(false)}
        onCreated={(c) => { setForm(f => ({ ...f, customer: c, q: '' })); setCustomers([]); setNewCustomerOpen(false); }} />
      <ApprovalPrompt pending={pending} onClose={() => setPending(null)} onRetry={(p) => { setPending(null); p.retry?.({ [approvalKey[p.approvalType] || p.approvalType]: p.approvalId }); }} />
    </Page>
  );
};

// ---------------- view quotation / sale order ----------------
export const SaleDocView = () => {
  const { id } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const { desk, kind, saleType, retail, isQuote } = useDoc();
  const back = `/${desk}?tab=${kind}`;
  const [doc, setDoc] = useState(null);
  const [msg, setMsg] = useState(() => { const t = new URLSearchParams(window.location.search).get('saved'); return t ? { type: 'success', text: t } : null; });
  const [pending, setPending] = useState(null);
  const load = () => erp.get(`/selling/${isQuote ? 'quotations' : 'orders'}/${id}`).then(r => setDoc(r.data)).catch(e => setMsg({ type: 'error', text: errMsg(e) }));
  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn, text, retry, after) => {
    setMsg(null);
    try { const r = await fn(); if (after) after(r); else { setMsg({ type: 'success', text }); load(); } } catch (e) {
      if (e.response?.data?.code === 'NEEDS_APPROVAL') setPending({ ...e.response.data, retry });
      else setMsg({ type: 'error', text: errMsg(e) });
    }
  };
  const confirm = (approvals = {}) => run(() => erp.post(`/selling/orders/${id}/confirm`, { approvals }), 'Order confirmed, stock reserved', (a) => confirm({ ...approvals, ...a }));
  const invoiceOrder = () => run(() => erp.post('/selling/invoices', {
    saleType: 'wholesale', customerId: doc.customerId, saleOrderId: doc.id,
    items: doc.Items.filter(i => Number(i.qtyPcs) > Number(i.invoicedQtyPcs)).map(i => ({ variantId: i.variantId, unitId: i.unitId, qty: (Number(i.qtyPcs) - Number(i.invoicedQtyPcs)) / Number(i.factor), saleOrderItemId: i.id, discountPercent: Number(i.discountPercent) })),
  }), 'Invoice made from order');

  return (
    <Page title={doc ? `${label(isQuote)} ${doc.docNo}` : label(isQuote)} subtitle={doc ? `${retail ? 'Retail' : 'Wholesale'} · ${dateTimeFmt(isQuote ? doc.date : doc.orderDate)}` : ''}
      actions={<Button variant="ghost" onClick={() => navigate(back)}><ArrowLeft size={15} /> Back to {isQuote ? 'quotations' : 'sale orders'}</Button>}>
      {msg && <div style={{ marginBottom: 12 }} data-testid="saledoc-msg"><Notice type={msg.type}>{msg.text}</Notice></div>}
      {!doc && !msg && <div>Loading...</div>}
      {doc && (
        <div data-testid="saledoc-view" style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 1000 }}>
          <section style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', fontSize: 14 }}>
              <div><b style={{ fontSize: 17 }}>{customerOf(doc)}</b>{phoneOf(doc) ? ` · ${phoneOf(doc)}` : ''}</div>
              <Status value={doc.status} />
            </div>
            {isQuote && doc.validUntil && <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 6 }}>Valid until {dateFmt(doc.validUntil)}</div>}
            {!isQuote && doc.deliveryDate && <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 6 }}>Delivery date {dateFmt(doc.deliveryDate)}</div>}
            <div style={{ overflowX: 'auto', marginTop: 12 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead><tr style={{ textAlign: 'left', color: 'var(--text-muted)', fontSize: 11 }}>
                  <th style={{ padding: 8 }}>Item</th><th>Qty</th><th style={{ textAlign: 'right' }}>Rate</th><th style={{ textAlign: 'right' }}>Disc %</th><th style={{ textAlign: 'right' }}>Tax</th><th style={{ textAlign: 'right', padding: 8 }}>Amount</th>
                </tr></thead>
                <tbody>{(doc.Items || []).map(i => (
                  <tr key={i.id} style={{ borderTop: '1px solid var(--border-main)' }}>
                    <td style={{ padding: 8 }}><b>{i.ProductVariant?.Product?.name}</b><div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{i.ProductVariant?.sizeLabel}</div></td>
                    <td>{qtyFmt(i.qty)} {i.Unit?.code}</td>
                    <td style={{ textAlign: 'right' }}>{money(i.rate)}</td>
                    <td style={{ textAlign: 'right' }}>{Number(i.discountPercent) || ''}</td>
                    <td style={{ textAlign: 'right' }}>{Number(i.taxAmount) ? money(i.taxAmount) : ''}</td>
                    <td style={{ textAlign: 'right', padding: 8, fontWeight: 800 }}>{money(i.lineTotal)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <div style={{ textAlign: 'right', fontWeight: 900, fontSize: 19, marginTop: 10 }}>Total {money(doc.grandTotal)}</div>
            {doc.notes && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{doc.notes}</div>}
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="ghost" data-testid="doc-view" onClick={() => viewPage(printUrl(isQuote, doc.id, 'a4'))}><Eye size={15} /> View</Button>
            {['a4', 'a5', 'thermal80'].map((layout, index) => (
              <Button key={layout} variant="ghost" onClick={() => printPage(printUrl(isQuote, doc.id, layout))}>{index === 0 && <Printer size={15} />} Print {layout === 'thermal80' ? 'slip' : layout.toUpperCase()}</Button>
            ))}
            {isQuote && doc.status === 'sent' && can(`sale.${saleType}.create`) && <Button variant="theme" onClick={() => navigate(`/${desk}?tab=invoice&quote=${doc.id}`)}>Make invoice</Button>}
            {!isQuote && ['draft', 'pending_approval'].includes(doc.status) && can('saleorder.confirm') && <Button onClick={() => confirm()}>Confirm</Button>}
            {!isQuote && ['confirmed', 'partially_invoiced'].includes(doc.status) && can('sale.wholesale.create') && <Button variant="theme" onClick={invoiceOrder}>Invoice</Button>}
            {!isQuote && !['invoiced', 'cancelled'].includes(doc.status) && <Button variant="danger" onClick={() => run(() => erp.post(`/selling/orders/${id}/cancel`), 'Order cancelled')}>Cancel order</Button>}
          </div>
        </div>
      )}
      <ApprovalPrompt pending={pending} onClose={() => setPending(null)} onRetry={(p) => { setPending(null); p.retry?.({ [approvalKey[p.approvalType] || p.approvalType]: p.approvalId }); }} />
    </Page>
  );
};
