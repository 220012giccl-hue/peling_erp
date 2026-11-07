// Invoices: list, detail, print, wholesale dispatch (gate pass), cancel, sale return.
import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Printer } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, qtyFmt, dateTimeFmt, Status } from '../../components/erp/common';

const Invoices = () => {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [tab, setTab] = useState('invoices');
  const [filters, setFilters] = useState({ saleType: '', paymentStatus: '', search: '', from: '', to: '' });
  const list = useLoad(() => erp.get('/selling/invoices', Object.fromEntries(Object.entries(filters).filter(([, v]) => v))).then(r => r.data), [JSON.stringify(filters)]);
  const returns = useLoad(() => (tab === 'returns' ? erp.get('/selling/returns').then(r => r.data) : Promise.resolve([])), [tab]);
  const [openId, setOpenId] = useState(params.get('open'));
  const inv = useLoad(() => (openId ? erp.get(`/selling/invoices/${openId}`).then(r => r.data) : Promise.resolve(null)), [openId]);
  const [action, setAction] = useState(null);
  const [msg, setMsg] = useState(null);

  useEffect(() => { if (params.get('open')) setOpenId(params.get('open')); }, [params]);

  const run = async (fn, text) => {
    setMsg(null);
    try { await fn(); setMsg({ type: 'success', text }); setAction(null); inv.reload(); list.reload(); returns.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  const d = inv.data;

  return (
    <Page title="Invoices" subtitle="Credit invoices count as revenue only when payment is received and posted." actions={<>
      {can('sale.retail.create') && <Button variant="ghost" onClick={() => navigate('/pos')}>New retail invoice</Button>}
      {can('sale.wholesale.create') && <Button onClick={() => navigate('/wholesale')}>New wholesale invoice</Button>}
    </>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'invoices', label: 'Invoices' }, { key: 'returns', label: 'Sale returns' }]} />
      {msg && !openId && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
      {tab === 'invoices' && (
        <>
          <div data-tour="inv-filters" style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <input placeholder="Invoice no." style={{ ...inputStyle, width: 180 }} value={filters.search} onChange={e => setFilters({ ...filters, search: e.target.value })} />
            <select style={{ ...inputStyle, width: 150 }} value={filters.saleType} onChange={e => setFilters({ ...filters, saleType: e.target.value })}><option value="">Retail + wholesale</option><option value="retail">Retail</option><option value="wholesale">Wholesale</option></select>
            <select style={{ ...inputStyle, width: 150 }} value={filters.paymentStatus} onChange={e => setFilters({ ...filters, paymentStatus: e.target.value })}><option value="">Any payment</option><option value="credit">Credit</option><option value="partly_paid">Partly paid</option><option value="paid">Paid</option></select>
            <input type="date" style={{ ...inputStyle, width: 160 }} value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })} />
            <input type="date" style={{ ...inputStyle, width: 160 }} value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })} />
          </div>
          <Table rows={list.data?.rows || []} onRow={r => setOpenId(r.id)} columns={[
            { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateTimeFmt(r.invoiceDate) }, { label: 'WH', render: r => r.Warehouse?.code }, { label: 'Type', key: 'saleType' },
            { label: 'Customer', render: r => (r.Customer?.isWalkIn ? (r.customerName || 'Walk-in') : r.Customer?.name) },
            { label: 'Total', align: 'right', render: r => money(r.grandTotal) }, { label: 'Received', align: 'right', render: r => money(r.receivedAmount) }, { label: 'Due', align: 'right', render: r => <b>{money(r.dueAmount)}</b> },
            { label: 'Payment', render: r => <Status value={r.paymentStatus} /> }, { label: 'Delivery', render: r => <Status value={r.deliveryStatus} /> }, { label: 'Status', render: r => <Status value={r.status} /> },
          ]} />
        </>
      )}
      {tab === 'returns' && (
        <Table rows={returns.data || []} columns={[
          { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateTimeFmt(r.returnDate) }, { label: 'Invoice', render: r => r.Invoice?.docNo }, { label: 'Customer', render: r => r.Customer?.name },
          { label: 'Amount', align: 'right', render: r => money(r.totalAmount) }, { label: 'Refund', align: 'right', render: r => money(r.refundAmount) }, { label: 'Status', render: r => <Status value={r.status} /> },
          { label: '', render: r => r.status === 'approved' && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/selling/returns/${r.id}/receive`), 'Goods received back')}>Receive goods</Button> },
        ]} />
      )}

      <Modal open={!!openId} onClose={() => { setOpenId(null); setMsg(null); }} title={d ? `${d.docNo} · ${d.saleType}` : 'Invoice'} width={980}>
        {d && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {msg && <Notice type={msg.type}>{msg.text}</Notice>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Status value={d.status} /><Status value={d.paymentStatus} /><Status value={d.deliveryStatus} />
              <span style={{ fontWeight: 700 }}>{d.Customer?.isWalkIn ? (d.customerName || 'Walk-in customer') : d.Customer?.name}</span>
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                <Button style={{ padding: '5px 10px' }} onClick={() => window.open(`/print/invoice/${d.id}`, '_blank')}><Printer size={13} /> Print</Button>
                {['thermal80', 'a5', 'a4'].map(l => <Button key={l} variant="ghost" style={{ padding: '5px 10px' }} onClick={() => window.open(`/print/invoice/${d.id}?layout=${l}`, '_blank')}><Printer size={13} /> {l === 'thermal80' ? 'Slip' : l.toUpperCase()}</Button>)}
              </span>
            </div>
            <Table rows={d.Items} columns={[
              { label: 'Item', render: r => `${r.ProductVariant?.Product?.name} · ${r.ProductVariant?.sizeLabel}` }, { label: 'Qty', render: r => `${qtyFmt(r.qty)} ${r.Unit?.code}` },
              { label: 'Rate', align: 'right', render: r => money(r.rate) }, { label: 'Disc', align: 'right', render: r => money(r.discountAmount) }, { label: 'Tax', align: 'right', render: r => money(r.taxAmount) },
              { label: 'Amount', align: 'right', render: r => <b>{money(r.lineTotal)}</b> },
              { label: 'Delivered', align: 'right', render: r => `${qtyFmt(r.deliveredQtyPcs)} pcs` }, { label: 'Returned', align: 'right', render: r => `${qtyFmt(r.returnedQtyPcs)} pcs` },
              ...(can('profit.view') ? [{ label: 'Cost /pc', align: 'right', render: r => money(r.unitCost) }] : []),
            ]} />
            <div style={{ display: 'flex', gap: 30, justifyContent: 'flex-end', fontWeight: 800 }}>
              <span>Total {money(d.grandTotal)}</span>{Number(d.returnedAmount) > 0 && <span>Returned {money(d.returnedAmount)}</span>}<span>Received {money(d.receivedAmount)}</span>{Number(d.refundedAmount) > 0 && <span>Refunded {money(d.refundedAmount)}</span>}<span>Due {money(d.dueAmount)}</span>
            </div>
            <div style={{ fontSize: 13 }}><b>Receipts:</b> {d.Allocations.map(a => `${a.CustomerReceipt?.docNo} ${money(a.amount)} (${a.CustomerReceipt?.status})`).join(', ') || 'none'}</div>
            <div style={{ fontSize: 13 }}><b>Gate passes:</b> {d.gatePasses.map(g => `${g.docNo} (${g.status})`).join(', ') || 'none'}</div>
            {d.status === 'posted' && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {d.saleType === 'wholesale' && d.deliveryStatus !== 'delivered' && can('gatepass.issue') && <Button onClick={() => setAction({ kind: 'dispatch', vehicleNo: '', driverName: '', driverPhone: '', qty: {} })}>Dispatch (gate pass)</Button>}
                {Number(d.dueAmount) > 0 && !d.Customer?.isWalkIn && can('receipt.create') && <Button variant="theme" onClick={() => setAction({ kind: 'receipt', amount: d.dueAmount, method: 'cash' })}>Receive payment</Button>}
                {can('sreturn.create') && <Button variant="ghost" onClick={() => setAction({ kind: 'return', reason: '', refund: false, qty: {} })}>Sale return</Button>}
                {can('sale.cancel') && <Button variant="danger" onClick={() => setAction({ kind: 'cancel', reason: '' })}>Cancel invoice</Button>}
              </div>
            )}

            {action?.kind === 'dispatch' && (
              <div style={{ border: '1px solid var(--border-main)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>Dispatch now (empty qty = everything left)</b>
                {d.Items.map(i => (
                  <div key={i.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span style={{ width: 320 }}>{i.ProductVariant?.Product?.name} {i.ProductVariant?.sizeLabel} ({i.Unit?.code})</span>
                    <input type="number" min="0" style={{ ...inputStyle, width: 100, padding: 7 }} value={action.qty[i.id] || ''} onChange={e => setAction({ ...action, qty: { ...action.qty, [i.id]: e.target.value } })} />
                  </div>
                ))}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                  {['vehicleNo', 'driverName', 'driverPhone'].map(f => <input key={f} placeholder={f.replace(/([A-Z])/g, ' $1')} style={inputStyle} value={action[f]} onChange={e => setAction({ ...action, [f]: e.target.value })} />)}
                </div>
                <Button onClick={() => run(() => erp.post(`/selling/invoices/${d.id}/dispatch`, {
                  ...action, items: Object.entries(action.qty).filter(([, v]) => Number(v) > 0).map(([invoiceItemId, qty]) => ({ invoiceItemId, qty: Number(qty) })),
                }), 'Gate pass issued; the gate keeper verifies it at the gate')}>Issue gate pass</Button>
              </div>
            )}
            {action?.kind === 'receipt' && (
              <div style={{ border: '1px solid var(--border-main)', borderRadius: 12, padding: 12, display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <Field label="Amount"><input type="number" style={inputStyle} value={action.amount} onChange={e => setAction({ ...action, amount: e.target.value })} /></Field>
                <Field label="Method"><select style={inputStyle} value={action.method} onChange={e => setAction({ ...action, method: e.target.value })}>{['cash', 'card', 'bank', 'cheque', 'online'].map(m => <option key={m}>{m}</option>)}</select></Field>
                <Button onClick={() => run(() => erp.post('/selling/receipts', { customerId: d.customerId, amount: Number(action.amount), method: action.method, allocations: [{ invoiceId: d.id, amount: Number(action.amount) }] }), 'Payment received')}>Save</Button>
              </div>
            )}
            {action?.kind === 'return' && (
              <div style={{ border: '1px solid var(--border-main)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <b>Items coming back</b>
                {d.Items.map(i => (
                  <div key={i.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span style={{ width: 320 }}>{i.ProductVariant?.Product?.name} {i.ProductVariant?.sizeLabel} ({i.Unit?.code})</span>
                    <input type="number" min="0" style={{ ...inputStyle, width: 100, padding: 7 }} value={action.qty[i.id]?.qty || ''} onChange={e => setAction({ ...action, qty: { ...action.qty, [i.id]: { ...action.qty[i.id], qty: e.target.value } } })} />
                    <select style={{ ...inputStyle, width: 130, padding: 7 }} value={action.qty[i.id]?.condition || 'good'} onChange={e => setAction({ ...action, qty: { ...action.qty, [i.id]: { ...action.qty[i.id], condition: e.target.value } } })}>
                      <option value="good">Good (restock)</option><option value="damaged">Damaged</option><option value="defective">Defective</option>
                    </select>
                  </div>
                ))}
                <input placeholder="Reason" style={inputStyle} value={action.reason} onChange={e => setAction({ ...action, reason: e.target.value })} />
                <label style={{ fontWeight: 700, fontSize: 13 }}><input type="checkbox" checked={action.refund} onChange={e => setAction({ ...action, refund: e.target.checked })} /> Refund cash for the part already paid</label>
                <Button onClick={() => run(() => erp.post('/selling/returns', { invoiceId: d.id, reason: action.reason, refund: action.refund,
                  items: Object.entries(action.qty).filter(([, v]) => Number(v?.qty) > 0).map(([invoiceItemId, v]) => ({ invoiceItemId, qty: Number(v.qty), condition: v.condition || 'good' })) }), 'Return saved')}>Save return</Button>
              </div>
            )}
            {action?.kind === 'cancel' && (
              <div style={{ border: '1px solid #fecdd3', borderRadius: 12, padding: 12, display: 'flex', gap: 8 }}>
                <input placeholder="Reason for cancelling" style={inputStyle} value={action.reason} onChange={e => setAction({ ...action, reason: e.target.value })} />
                <Button variant="danger" disabled={!action.reason} onClick={() => run(() => erp.post(`/selling/invoices/${d.id}/cancel`, { reason: action.reason }), 'Invoice cancelled; stock and money reversed')}>Cancel invoice</Button>
              </div>
            )}
          </div>
        )}
      </Modal>
    </Page>
  );
};

export default Invoices;
