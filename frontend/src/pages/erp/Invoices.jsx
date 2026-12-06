// Invoices: list, detail, print, wholesale dispatch (gate pass), cancel, sale return.
import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Printer, ArrowLeft, Eye } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card } from '../../components/ui';
import { Table, Tabs, useLoad, money, qtyFmt, dateTimeFmt, Status, NeedWarehouse, printPage, viewPage, useUrlTab, ReturnBadge, returnRowStyle, DocButtons } from '../../components/erp/common';
import OpenReturn from '../../components/erp/OpenReturn';

// Pieces of the invoice not yet on an active gate pass (every invoice now gets a pass for all of it when saved).
const leftToPass = (d) => {
  const onPass = (d.gatePasses || []).filter(g => g.status !== 'cancelled').flatMap(g => g.Items || []).reduce((a, i) => a + Number(i.qtyPcs || 0), 0);
  const sold = (d.Items || []).reduce((a, i) => a + Number(i.qtyPcs || 0) - Number(i.returnedQtyPcs || 0), 0);
  return sold - onPass;
};

const Invoices = () => {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [tab, setTab] = useUrlTab('invoices');
  const [filters, setFilters] = useState({ saleType: '', paymentStatus: '', search: '', from: '', to: '' });
  const list = useLoad(() => erp.get('/selling/invoices', Object.fromEntries(Object.entries(filters).filter(([, v]) => v))).then(r => r.data), [JSON.stringify(filters)]);
  const returns = useLoad(() => (tab === 'returns' ? erp.get('/selling/returns').then(r => r.data) : Promise.resolve([])), [tab]);
  const [msg, setMsg] = useState(() => { const t = params.get('saved'); return t ? { type: 'success', text: t } : null; });
  // old links /invoices?open=<id> open the invoice page
  useEffect(() => { if (params.get('open')) navigate(`/invoices/${params.get('open')}`, { replace: true }); }, [params]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn, text) => {
    setMsg(null);
    try { const r = await fn(); setMsg({ type: 'success', text: typeof text === 'function' ? text(r) : text }); list.reload(); returns.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };

  return (
    <Page title="Invoices" subtitle="Credit invoices count as revenue only when payment is received and posted." actions={<>
      {can('sale.retail.create') && <Button variant="ghost" onClick={() => navigate('/pos')}>New retail invoice</Button>}
      {can('sale.wholesale.create') && <Button onClick={() => navigate('/wholesale')}>New wholesale invoice</Button>}
    </>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'invoices', label: 'Invoices' }, { key: 'returns', label: 'Sale returns' }]} />
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
      {tab === 'invoices' && (
        <>
          <div data-tour="inv-filters" style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <input placeholder="Invoice no." style={{ ...inputStyle, width: 180 }} value={filters.search} onChange={e => setFilters({ ...filters, search: e.target.value })} />
            <select style={{ ...inputStyle, width: 150 }} value={filters.saleType} onChange={e => setFilters({ ...filters, saleType: e.target.value })}><option value="">Retail + wholesale</option><option value="retail">Retail</option><option value="wholesale">Wholesale</option></select>
            <select style={{ ...inputStyle, width: 150 }} value={filters.paymentStatus} onChange={e => setFilters({ ...filters, paymentStatus: e.target.value })}><option value="">Any payment</option><option value="credit">Credit</option><option value="partly_paid">Partly paid</option><option value="paid">Paid</option></select>
            <input type="date" style={{ ...inputStyle, width: 160 }} value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })} />
            <input type="date" style={{ ...inputStyle, width: 160 }} value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })} />
          </div>
          <Table rows={list.data?.rows || []} onRow={r => navigate(`/invoices/${r.id}`)} rowStyle={r => returnRowStyle(r.returnedAmount, r.grandTotal)} columns={[
            { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.invoiceDate) }, { label: 'WH', render: r => r.Warehouse?.code }, { label: 'Type', key: 'saleType' },
            { label: 'Customer', render: r => (r.Customer?.isWalkIn ? (r.customerName || 'Walk-in') : r.Customer?.name) },
            { label: 'Total', align: 'right', render: r => money(r.grandTotal) }, { label: 'Received', align: 'right', render: r => money(r.receivedAmount) }, { label: 'Due', align: 'right', render: r => <b>{money(r.dueAmount)}</b> },
            { label: 'Payment', render: r => <Status value={r.paymentStatus} /> }, { label: 'Delivery', render: r => <Status value={r.deliveryStatus} /> }, { label: 'Status', render: r => <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}><Status value={r.status} /><ReturnBadge returned={r.returnedAmount} total={r.grandTotal} /></span> },
          ]} />
        </>
      )}
      {tab === 'returns' && can('sreturn.create') && <div style={{ marginBottom: 12 }}><NeedWarehouse><div style={{ display: 'flex', gap: 8 }}><Button data-testid="new-return" onClick={() => navigate('/invoices/returns/new')}>New return</Button><Button variant="ghost" onClick={() => navigate('/invoices/returns/open')}>Open return</Button></div></NeedWarehouse></div>}
      {tab === 'returns' && (
        <Table rows={returns.data || []} empty="No sale returns yet" columns={[
          { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.returnDate) }, { label: 'Invoice', render: r => r.Invoice?.docNo || 'Open return' }, { label: 'Customer', render: r => r.customerName || r.Customer?.name },
          { label: 'Amount', align: 'right', render: r => money(r.totalAmount) }, { label: 'Refund', align: 'right', render: r => money(r.refundAmount) },
          { label: 'Settled', render: r => (r.invoiceId ? '' : r.adjustedAt ? 'Adjusted in credit' : r.refundMethod ? `Refund by ${r.refundMethod}` : 'Not settled') }, { label: 'Status', render: r => <Status value={r.status} /> },
          { label: '', render: r => (
            <div style={{ display: 'flex', gap: 6 }}>
              <DocButtons url={`/print/sreturn/${r.id}`} testid="sreturn" />
              {r.status === 'approved' && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/selling/returns/${r.id}/receive`), (res) => res?.data?.message || 'Goods received back')}>Receive goods</Button>}
            </div>
          ) },
        ]} />
      )}
    </Page>
  );
};

export default Invoices;

// ---------------- one invoice (/invoices/:id, ?action=return opens the return form) ----------------
export const InvoicePage = () => {
  const { id } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const inv = useLoad(() => erp.get(`/selling/invoices/${id}`).then(r => r.data), [id]);
  const emptyReturn = () => ({ kind: 'return', reason: '', refund: true, qty: {} });
  const [action, setAction] = useState(params.get('action') === 'return' ? emptyReturn() : null);
  const [msg, setMsg] = useState(null);
  const run = async (fn, text) => {
    setMsg(null);
    try { const r = await fn(); setMsg({ type: 'success', text: typeof text === 'function' ? text(r) : text }); setAction(null); inv.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const d = inv.data;
  return (
    <Page title={d ? `Invoice ${d.docNo}` : 'Invoice'} subtitle={d ? `${d.saleType === 'retail' ? 'Retail' : 'Wholesale'} sale` : ''}
      actions={<Button variant="ghost" onClick={() => navigate('/invoices')}><ArrowLeft size={15} /> Back to invoices</Button>}>
      {inv.error && <Notice type="error">{inv.error}</Notice>}
      {!d && !inv.error && <div>Loading...</div>}
      <div data-testid="invoice-page" style={{ ...card }}>
        {d && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {msg && <Notice type={msg.type}>{msg.text}</Notice>}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <Status value={d.status} /><Status value={d.paymentStatus} /><Status value={d.deliveryStatus} />
                <span style={{ fontWeight: 700 }}>{d.Customer?.isWalkIn ? (d.customerName || 'Walk-in customer') : d.Customer?.name}</span>
                <span data-testid="invoice-time" style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-muted)' }}>{dateTimeFmt(d.invoiceDate)}</span>
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                  <Button variant="ghost" data-testid="invoice-view" style={{ padding: '5px 10px' }} onClick={() => viewPage(`/print/invoice/${d.id}`)}><Eye size={13} /> View</Button>
                  <Button style={{ padding: '5px 10px' }} onClick={() => printPage(`/print/invoice/${d.id}`)}><Printer size={13} /> Print</Button>
                  {['thermal80', 'a5', 'a4'].map(l => <Button key={l} variant="ghost" style={{ padding: '5px 10px' }} onClick={() => printPage(`/print/invoice/${d.id}?layout=${l}`)}><Printer size={13} /> {l === 'thermal80' ? 'Slip' : l.toUpperCase()}</Button>)}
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
              <div style={{ fontSize: 13, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><b>Gate passes:</b> {d.gatePasses.map(g => `${g.docNo} (${g.status})`).join(', ') || 'none'}
                {d.gatePasses.filter(g => g.status !== 'cancelled').map(g => <span key={g.id} style={{ display: 'inline-flex', gap: 4 }}><Button variant="ghost" title="View" style={{ padding: '4px 8px' }} onClick={() => viewPage(`/print/gatepass/${g.id}`)}><Eye size={13} /></Button><Button variant="ghost" style={{ padding: '4px 10px' }} onClick={() => printPage(`/print/gatepass/${g.id}`)}><Printer size={13} /> Gate pass {g.docNo}</Button></span>)}</div>
              {d.status === 'posted' && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {d.saleType === 'wholesale' && d.deliveryStatus !== 'delivered' && leftToPass(d) > 0 && can('gatepass.issue') && <Button onClick={() => setAction({ kind: 'dispatch', vehicleNo: '', driverName: '', driverPhone: '', qty: {} })}>Dispatch (gate pass)</Button>}
                  {Number(d.dueAmount) > 0 && !d.Customer?.isWalkIn && can('receipt.create') && <Button variant="theme" onClick={() => setAction({ kind: 'receipt', amount: d.dueAmount, method: 'cash' })}>Receive payment</Button>}
                  {can('sreturn.create') && <Button variant="ghost" onClick={() => setAction(emptyReturn())}>Sale return</Button>}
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
                      <span style={{ width: 130, fontSize: 12, color: 'var(--text-muted)' }}>can return {qtyFmt((Number(i.qtyPcs) - Number(i.returnedQtyPcs)) / Number(i.factor))}</span>
                      <input type="number" min="0" style={{ ...inputStyle, width: 100, padding: 7 }} value={action.qty[i.id]?.qty || ''} onChange={e => setAction({ ...action, qty: { ...action.qty, [i.id]: { ...action.qty[i.id], qty: e.target.value } } })} />
                      <select style={{ ...inputStyle, width: 130, padding: 7 }} value={action.qty[i.id]?.condition || 'good'} onChange={e => setAction({ ...action, qty: { ...action.qty, [i.id]: { ...action.qty[i.id], condition: e.target.value } } })}>
                        <option value="good">Good (restock)</option><option value="damaged">Damaged</option><option value="defective">Defective</option>
                      </select>
                    </div>
                  ))}
                  <input placeholder="Reason" style={inputStyle} value={action.reason} onChange={e => setAction({ ...action, reason: e.target.value })} />
                  <label style={{ fontWeight: 700, fontSize: 13 }}><input type="checkbox" checked={action.refund} onChange={e => setAction({ ...action, refund: e.target.checked })} /> Refund cash for the part already paid</label>
                  <Button disabled={!Object.values(action.qty).some(v => Number(v?.qty) > 0)} onClick={() => run(() => erp.post('/selling/returns', { invoiceId: d.id, reason: action.reason, refund: action.refund,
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
        </div>
    </Page>
  );
};

// ---------------- new return: pick the invoice (/invoices/returns/new) ----------------
export const ReturnPick = () => {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [searchMsg, setSearchMsg] = useState('');
  const rows = useLoad(() => erp.get('/selling/invoices', { status: 'posted', ...(text.trim() ? { search: text.trim() } : {}) }).then(r => r.data.rows), [text]);
  const go = (inv) => navigate(`/invoices/${inv.id}?action=return`);
  const find = async () => {
    const t = text.trim();
    if (!t) return;
    const found = (await erp.get('/selling/invoices', { status: 'posted', search: t })).data.rows;
    const match = found.find(r => r.docNo.toLowerCase() === t.toLowerCase()) || (found.length === 1 ? found[0] : null);
    if (match) go(match); else setSearchMsg(found.length ? 'Several invoices match. Pick one below.' : 'No invoice found');
  };
  return (
    <Page title="New sale return" subtitle="Find the invoice the goods were sold on. No invoice? Use Open return."
      actions={<><Button variant="ghost" onClick={() => navigate('/invoices/returns/open')}>Open return</Button><Button variant="ghost" onClick={() => navigate('/invoices?tab=returns')}><ArrowLeft size={15} /> Back to returns</Button></>}>
      <NeedWarehouse>
        <div data-testid="return-pick" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <input autoFocus aria-label="Find invoice" placeholder="Invoice no., customer name or phone, then Enter" style={{ ...inputStyle, maxWidth: 520 }} value={text}
            onChange={e => { setText(e.target.value); setSearchMsg(''); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); find(); } }} />
          {searchMsg && <Notice type="warn">{searchMsg}</Notice>}
          <Table rows={rows.data || []} onRow={go} empty={rows.loading ? 'Loading...' : 'No invoice found'} columns={[
            { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.invoiceDate) },
            { label: 'Customer', render: r => (r.Customer?.isWalkIn ? (r.customerName || 'Walk-in') : r.Customer?.name) },
            { label: 'Total', align: 'right', render: r => money(r.grandTotal) },
            { label: '', render: r => <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={e => { e.stopPropagation(); go(r); }}>Return items</Button> },
          ]} />
        </div>
      </NeedWarehouse>
    </Page>
  );
};

// ---------------- open return (no invoice) (/invoices/returns/open) ----------------
export const OpenReturnPage = () => {
  const navigate = useNavigate();
  return (
    <Page title="Open return" subtitle="Goods coming back without an invoice: stock comes back on receive; refund now or adjust it in the customer's credit."
      actions={<Button variant="ghost" onClick={() => navigate('/invoices?tab=returns')}><ArrowLeft size={15} /> Back to returns</Button>}>
      <NeedWarehouse>
        <OpenReturn asPage onClose={() => navigate('/invoices?tab=returns')} onSaved={(text) => navigate(`/invoices?tab=returns&saved=${encodeURIComponent(text)}`)} />
      </NeedWarehouse>
    </Page>
  );
};
