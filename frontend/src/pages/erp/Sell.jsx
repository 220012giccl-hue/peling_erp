// Selling: retail counter and wholesale invoice, with quotations for both, and sale orders.
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Printer, UserPlus } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, qtyFmt, dateFmt, dateTimeFmt, Status, NeedWarehouse, ApprovalPrompt, approvalKey, printPage } from '../../components/erp/common';
import NewCustomerModal from '../../components/erp/NewCustomerModal';
import SaleScreen from '../../components/erp/SaleScreen';
import LineEditor, { linesPayload } from '../../components/erp/LineEditor';

// Shown only to users who may make both kinds of invoice. Switching starts a new bill.
const SaleTypeSwitch = ({ current }) => {
  const { can } = useAuth();
  const navigate = useNavigate();
  if (!(can('sale.retail.create') && can('sale.wholesale.create'))) return null;
  return (
    <>
      <Button variant={current === 'retail' ? 'primary' : 'ghost'} onClick={() => navigate('/pos')}>Retail</Button>
      <Button variant={current === 'wholesale' ? 'primary' : 'ghost'} onClick={() => navigate('/wholesale')}>Wholesale</Button>
    </>
  );
};

const printUrl = (kind, id, layout) => `/print/${kind === 'quotes' ? 'quotation' : 'order'}/${id}?layout=${layout}`;

const customerOf = (doc) => (doc.Customer?.isWalkIn ? (doc.customerName || 'Walk-in customer') : doc.Customer?.name);
const phoneOf = (doc) => doc.Customer?.phone || doc.customerPhone;

const SellingDesk = ({ saleType }) => {
  const { can } = useAuth();
  const retail = saleType === 'retail';
  const [tab, setTab] = useState('invoice');
  const quotes = useLoad(() => (tab === 'quotes' ? erp.get('/selling/quotations', { saleType }).then(r => r.data) : Promise.resolve([])), [tab]);
  const orders = useLoad(() => (tab === 'orders' ? erp.get('/selling/orders').then(r => r.data) : Promise.resolve([])), [tab]);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [pending, setPending] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [view, setView] = useState(null); // { kind, doc }
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [billQuote, setBillQuote] = useState(null);
  const [formPrices, setFormPrices] = useState(null); // live rates and totals in the quotation/order form
  const [formError, setFormError] = useState('');

  const changeTab = (t) => { setTab(t); setBillQuote(null); };

  useEffect(() => {
    const items = linesPayload(form?.lines || []).map(({ rate, ...x }) => x);
    if (!items.length) { setFormPrices(null); setFormError(''); return undefined; }
    const t = setTimeout(() => erp.post('/selling/preview', { saleType, items })
      .then(r => { setFormPrices(r.data); setFormError(''); })
      .catch(e => setFormError(errMsg(e))), 250);
    return () => clearTimeout(t);
  }, [form?.lines]);

  const loadCustomers = async (q) => setCustomers((await erp.get('/parties/customers', { search: q, type: retail ? undefined : 'wholesale' })).data);

  const run = async (fn, text, retry) => {
    setMsg(null);
    try { await fn(); setMsg({ type: 'success', text }); setForm(null); quotes.reload(); orders.reload(); }
    catch (e) {
      if (e.response?.data?.code === 'NEEDS_APPROVAL') setPending({ ...e.response.data, retry });
      else setMsg({ type: 'error', text: errMsg(e) });
    }
  };
  const confirm = (o, approvals = {}) => run(() => erp.post(`/selling/orders/${o.id}/confirm`, { approvals }), 'Order confirmed, stock reserved', (a) => confirm(o, { ...approvals, ...a }));

  const invoiceOrder = async (o) => run(() => erp.post('/selling/invoices', {
    saleType: 'wholesale', customerId: o.customerId, saleOrderId: o.id,
    items: o.Items.filter(i => Number(i.qtyPcs) > Number(i.invoicedQtyPcs)).map(i => ({ variantId: i.variantId, unitId: i.unitId, qty: (Number(i.qtyPcs) - Number(i.invoicedQtyPcs)) / Number(i.factor), saleOrderItemId: i.id, discountPercent: Number(i.discountPercent) })),
  }), 'Invoice made from order');

  return (
    <Page title={retail ? 'Retail counter' : 'Wholesale'} subtitle={retail ? 'Fast billing. Gate pass is printed with the bill; the gate keeper scans it.' : 'Registered customers, wholesale prices, credit within limit. Delivery leaves with a gate pass.'} actions={<SaleTypeSwitch current={saleType} />}>
      {(!retail || can('quotation.create')) && <Tabs value={tab} onChange={changeTab} tabs={[{ key: 'invoice', label: retail ? 'Counter' : 'New invoice' }, { key: 'quotes', label: 'Quotations', show: can('quotation.create') }, { key: 'orders', label: 'Sale orders', show: !retail && can('saleorder.create') }]} />}
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
      {tab === 'invoice' && <SaleScreen saleType={saleType} quote={billQuote} onQuoteClosed={() => setBillQuote(null)} />}
      {tab !== 'invoice' && (
        <NeedWarehouse>
          <div style={{ marginBottom: 12 }}><Button onClick={() => setForm({ kind: tab, customer: null, q: '', walkName: '', walkPhone: '', lines: [] })}>{tab === 'quotes' ? 'New quotation' : 'New sale order'}</Button></div>
          {tab === 'quotes' && <Table rows={quotes.data || []} columns={[
            { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.date) }, { label: 'Customer', render: r => customerOf(r) },
            { label: 'Total', align: 'right', render: r => money(r.grandTotal) }, { label: 'Status', render: r => <Status value={r.status} /> },
            { label: '', render: r => (<div style={{ display: 'flex', gap: 6 }}>
              <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setView({ kind: 'quotes', doc: r })}>View</Button>
              <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => printPage(printUrl('quotes', r.id, 'a4'))}>Print</Button>
              {r.status === 'sent' && can(`sale.${saleType}.create`) && <Button variant="theme" style={{ padding: '5px 10px' }} onClick={() => { setBillQuote({ ...r }); setTab('invoice'); }}>Make invoice</Button>}
              {!retail && r.status === 'sent' && can('saleorder.create') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post('/selling/orders', {
                customerId: r.customerId, quotationId: r.id, items: r.Items.map(i => ({ variantId: i.variantId, unitId: i.unitId, qty: Number(i.qty), discountPercent: Number(i.discountPercent) })) }), 'Order made from quotation')}>To order</Button>}
            </div>) },
          ]} />}
          {tab === 'orders' && <Table rows={orders.data || []} columns={[
            { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.orderDate) }, { label: 'Customer', render: r => r.Customer?.name },
            { label: 'Total', align: 'right', render: r => money(r.grandTotal) }, { label: 'Status', render: r => <Status value={r.status} /> },
            { label: '', render: r => (<div style={{ display: 'flex', gap: 6 }}>
              <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setView({ kind: 'orders', doc: r })}>View</Button>
              <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => printPage(printUrl('orders', r.id, 'a4'))}>Print</Button>
              {['draft', 'pending_approval'].includes(r.status) && can('saleorder.confirm') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => confirm(r)}>Confirm</Button>}
              {['confirmed', 'partially_invoiced'].includes(r.status) && can('sale.wholesale.create') && <Button variant="theme" style={{ padding: '5px 10px' }} onClick={() => invoiceOrder(r)}>Invoice</Button>}
              {!['invoiced', 'cancelled'].includes(r.status) && <Button variant="danger" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/selling/orders/${r.id}/cancel`), 'Order cancelled')}>Cancel</Button>}
            </div>) },
          ]} />}
        </NeedWarehouse>
      )}

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.kind === 'quotes' ? 'New quotation' : 'New sale order'} width={980}>
        {form && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Field as="div" label="Customer">
              {form.customer ? <div style={{ fontWeight: 700 }}>{form.customer.name} <Button variant="ghost" style={{ padding: '3px 8px' }} onClick={() => setForm({ ...form, customer: null })}>Change</Button></div>
                : <>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input style={inputStyle} placeholder={retail ? 'Search registered customer' : 'Search wholesale customer'} value={form.q} onChange={e => { setForm({ ...form, q: e.target.value }); loadCustomers(e.target.value); }} />
                    {can('customer.manage') && <Button type="button" variant="ghost" style={{ whiteSpace: 'nowrap' }} onClick={() => setNewCustomerOpen(true)}><UserPlus size={15} /> New customer</Button>}
                  </div>
                  {customers.map(c => <div key={c.id} onClick={() => setForm({ ...form, customer: c })} style={{ padding: 6, cursor: 'pointer', borderBottom: '1px solid var(--border-main)' }}>{c.name} · {c.phone}</div>)}
                  {retail && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                      <input style={inputStyle} placeholder="Or walk-in customer name" value={form.walkName} onChange={e => setForm({ ...form, walkName: e.target.value })} />
                      <input style={inputStyle} placeholder="Walk-in phone (optional)" value={form.walkPhone} onChange={e => setForm({ ...form, walkPhone: e.target.value })} />
                    </div>
                  )}
                </>}
            </Field>
            <LineEditor lines={form.lines} onChange={lines => setForm({ ...form, lines })} showRate={false} showDiscount unitKey={retail ? 'isRetailDefault' : 'isWholesaleDefault'} priced={formPrices?.lines || []} />
            {formError && <Notice type="error">{formError}</Notice>}
            {formPrices && (
              <div data-testid="form-totals" style={{ marginLeft: 'auto', minWidth: 240, fontSize: 13, color: 'var(--text-main)' }}>
                {[['Subtotal', formPrices.totals.subTotal], ['Discount', -Number(formPrices.totals.discountTotal)], ['Sales tax', formPrices.totals.taxTotal]].filter(([, v]) => Number(v)).map(([l, v]) => (
                  <div key={l} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{l}</span><span>{money(v)}</span></div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, fontSize: 18 }}><span>Total</span><span>{money(formPrices.totals.grandTotal)}</span></div>
              </div>
            )}
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{retail ? 'Retail' : 'Wholesale'} prices are applied by the system.</div>
            <Button disabled={!(form.customer || (retail && form.walkName.trim())) || !form.lines.length} onClick={() => run(() => erp.post(form.kind === 'quotes' ? '/selling/quotations' : '/selling/orders', {
              saleType, customerId: form.customer?.id, customerName: form.walkName, customerPhone: form.walkPhone, items: linesPayload(form.lines).map(({ rate, ...x }) => x) }), 'Saved')}>Save</Button>
          </div>
        )}
      </Modal>
      <NewCustomerModal open={newCustomerOpen} defaultName={form?.q || ''} saleType={saleType} onClose={() => setNewCustomerOpen(false)}
        onCreated={(c) => { setForm(f => ({ ...f, customer: c, q: '' })); setCustomers([]); setNewCustomerOpen(false); }} />

      <Modal open={!!view} onClose={() => setView(null)} title={view ? `${view.kind === 'quotes' ? 'Quotation' : 'Sale order'} ${view.doc.docNo}` : ''} width={820}>
        {view && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', color: 'var(--text-main)', fontSize: 14 }}>
              <div><b>{customerOf(view.doc)}</b>{phoneOf(view.doc) ? ` · ${phoneOf(view.doc)}` : ''}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>{dateTimeFmt(view.kind === 'quotes' ? view.doc.date : view.doc.orderDate)} <Status value={view.doc.status} /></div>
            </div>
            {view.kind === 'quotes' && view.doc.validUntil && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Valid until {dateFmt(view.doc.validUntil)}</div>}
            {view.kind === 'orders' && view.doc.deliveryDate && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Delivery date {dateFmt(view.doc.deliveryDate)}</div>}
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: 'var(--text-main)' }}>
                <thead><tr style={{ textAlign: 'left', color: 'var(--text-muted)', fontSize: 11 }}>
                  <th style={{ padding: 8 }}>Item</th><th>Qty</th><th style={{ textAlign: 'right' }}>Rate</th><th style={{ textAlign: 'right' }}>Disc %</th><th style={{ textAlign: 'right' }}>Tax</th><th style={{ textAlign: 'right', padding: 8 }}>Amount</th>
                </tr></thead>
                <tbody>{(view.doc.Items || []).map(i => (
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
            <div style={{ textAlign: 'right', fontWeight: 900, fontSize: 18, color: 'var(--text-main)' }}>Total {money(view.doc.grandTotal)}</div>
            {view.doc.notes && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{view.doc.notes}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
              {['a4', 'a5', 'thermal80'].map((layout, index) => (
                <Button key={layout} variant={index ? 'ghost' : 'primary'} onClick={() => printPage(printUrl(view.kind, view.doc.id, layout))}>
                  {index === 0 && <Printer size={15} />} {layout === 'thermal80' ? 'Slip' : layout.toUpperCase()}
                </Button>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <ApprovalPrompt pending={pending} onClose={() => setPending(null)} onRetry={(p) => { setPending(null); p.retry?.({ [approvalKey[p.approvalType] || p.approvalType]: p.approvalId }); }} />
    </Page>
  );
};

export const RetailPOS = () => <SellingDesk saleType="retail" />;
export const Wholesale = () => <SellingDesk saleType="wholesale" />;
