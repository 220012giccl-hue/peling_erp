// Selling: retail counter, wholesale invoice, quotations and sale orders.
import React, { useState } from 'react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, dateFmt, Status, NeedWarehouse, ApprovalPrompt, approvalKey } from '../../components/erp/common';
import SaleScreen from '../../components/erp/SaleScreen';
import LineEditor, { linesPayload } from '../../components/erp/LineEditor';

export const RetailPOS = () => (
  <Page title="Retail counter" subtitle="Fast billing. Gate pass is printed with the bill; the gate keeper scans it.">
    <SaleScreen saleType="retail" />
  </Page>
);

export const Wholesale = () => {
  const { can } = useAuth();
  const [tab, setTab] = useState('invoice');
  const quotes = useLoad(() => (tab === 'quotes' ? erp.get('/selling/quotations').then(r => r.data) : Promise.resolve([])), [tab]);
  const orders = useLoad(() => (tab === 'orders' ? erp.get('/selling/orders').then(r => r.data) : Promise.resolve([])), [tab]);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [pending, setPending] = useState(null);
  const [customers, setCustomers] = useState([]);

  const loadCustomers = async (q) => setCustomers((await erp.get('/parties/customers', { search: q, type: 'wholesale' })).data);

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
    <Page title="Wholesale" subtitle="Registered customers, wholesale prices, credit within limit. Delivery leaves with a gate pass.">
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'invoice', label: 'New invoice' }, { key: 'quotes', label: 'Quotations', show: can('quotation.create') }, { key: 'orders', label: 'Sale orders', show: can('saleorder.create') }]} />
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
      {tab === 'invoice' && <SaleScreen saleType="wholesale" />}
      {tab !== 'invoice' && (
        <NeedWarehouse>
          <div style={{ marginBottom: 12 }}><Button onClick={() => setForm({ kind: tab, customer: null, q: '', lines: [] })}>{tab === 'quotes' ? 'New quotation' : 'New sale order'}</Button></div>
          {tab === 'quotes' && <Table rows={quotes.data || []} columns={[
            { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateFmt(r.date) }, { label: 'Customer', render: r => r.Customer?.name },
            { label: 'Total', align: 'right', render: r => money(r.grandTotal) }, { label: 'Status', render: r => <Status value={r.status} /> },
            { label: '', render: r => (<div style={{ display: 'flex', gap: 6 }}>
              <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => window.open(`/print/quotation/${r.id}?layout=a4`, '_blank')}>Print</Button>
              {r.status === 'sent' && can('saleorder.create') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post('/selling/orders', {
                customerId: r.customerId, quotationId: r.id, items: r.Items.map(i => ({ variantId: i.variantId, unitId: i.unitId, qty: Number(i.qty), discountPercent: Number(i.discountPercent) })) }), 'Order made from quotation')}>To order</Button>}
            </div>) },
          ]} />}
          {tab === 'orders' && <Table rows={orders.data || []} columns={[
            { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateFmt(r.orderDate) }, { label: 'Customer', render: r => r.Customer?.name },
            { label: 'Total', align: 'right', render: r => money(r.grandTotal) }, { label: 'Status', render: r => <Status value={r.status} /> },
            { label: '', render: r => (<div style={{ display: 'flex', gap: 6 }}>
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
                  <input style={inputStyle} placeholder="Search wholesale customer" value={form.q} onChange={e => { setForm({ ...form, q: e.target.value }); loadCustomers(e.target.value); }} />
                  {customers.map(c => <div key={c.id} onClick={() => setForm({ ...form, customer: c })} style={{ padding: 6, cursor: 'pointer', borderBottom: '1px solid var(--border-main)' }}>{c.name} · {c.phone}</div>)}
                </>}
            </Field>
            <LineEditor lines={form.lines} onChange={lines => setForm({ ...form, lines })} showRate={false} showDiscount unitKey="isWholesaleDefault" />
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Wholesale prices are applied by the system.</div>
            <Button disabled={!form.customer || !form.lines.length} onClick={() => run(() => erp.post(form.kind === 'quotes' ? '/selling/quotations' : '/selling/orders', {
              customerId: form.customer.id, items: linesPayload(form.lines).map(({ rate, ...x }) => x) }), 'Saved')}>Save</Button>
          </div>
        )}
      </Modal>
      <ApprovalPrompt pending={pending} onClose={() => setPending(null)} onRetry={(p) => { setPending(null); p.retry?.({ [approvalKey[p.approvalType] || p.approvalType]: p.approvalId }); }} />
    </Page>
  );
};
