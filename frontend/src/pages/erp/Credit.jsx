// Credit: every customer who owes money, their open invoices, the full history, and clearing invoice by invoice.
import React, { useMemo, useState } from 'react';
import { Printer, Eye } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, card, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, qtyFmt, dateFmt, dateTimeFmt, printPage, viewPage } from '../../components/erp/common';

const toPaisa = (v) => Math.round(Number(v || 0) * 100);

const Tile = ({ label, value }) => (
  <div style={{ ...card, padding: 14, flex: '1 1 180px' }}>
    <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{label}</div>
    <div style={{ fontSize: 22, fontWeight: 900, color: 'var(--text-main)' }}>{value}</div>
  </div>
);

const CreditDetail = ({ customerId, startTab, onClose, onChanged }) => {
  const { can, warehouseId } = useAuth();
  const [tab, setTab] = useState(startTab || 'open');
  const [amounts, setAmounts] = useState({});
  const [onAccount, setOnAccount] = useState('');
  const [method, setMethod] = useState('cash');
  const [entry, setEntry] = useState('payment');
  const [reference, setReference] = useState('');
  const [msg, setMsg] = useState(null);
  const [saving, setSaving] = useState(false);
  const d = useLoad(() => erp.get(`/credit/${customerId}`).then(r => r.data), [customerId]);
  const data = d.data;
  const canClear = can('receipt.post');
  const showOther = data && Number(data.otherBalance) > 0;
  const oneBranch = warehouseId && warehouseId !== 'all';
  const totalP = useMemo(() => Object.values(amounts).reduce((a, v) => a + toPaisa(v), 0) + toPaisa(onAccount), [amounts, onAccount]);

  const clearAll = () => {
    setAmounts(Object.fromEntries(data.invoices.map(i => [i.id, String(i.due)])));
    if (showOther && oneBranch) setOnAccount(String(data.otherBalance));
  };
  const save = async () => {
    setSaving(true); setMsg(null);
    try {
      const items = Object.entries(amounts).filter(([, v]) => Number(v) > 0).map(([invoiceId, amount]) => ({ invoiceId, amount: Number(amount) }));
      const r = await erp.post('/credit/clear', { customerId, method, reference, items, onAccount: Number(onAccount || 0) });
      setMsg({ type: 'success', text: `Credit cleared. Receipt: ${r.data.receipts.join(', ')}` });
      setAmounts({}); setOnAccount(''); setReference('');
      d.reload(); onChanged();
    } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } finally { setSaving(false); }
  };

  const adjustReturn = async (r) => {
    setSaving(true); setMsg(null);
    try {
      await erp.post('/credit/adjust-return', { returnId: r.id });
      setMsg({ type: 'success', text: `Return ${r.docNo} taken off the credit: ${money(r.amount)}` });
      d.reload(); onChanged();
    } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} title={data ? `Credit · ${data.customer.name}` : 'Credit'} width={1040}>
      {!data ? <div style={{ color: 'var(--text-muted)' }}>{d.error || 'Loading...'}</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ color: 'var(--text-main)' }}>{data.customer.phone} · Total credit <b style={{ fontSize: 20 }}>{money(data.credit)}</b></div>
            <Button variant="ghost" onClick={() => viewPage(`/print/statement/${customerId}?${new URLSearchParams({ type: 'customers', name: data.customer.name })}`)}><Eye size={15} /> View statement</Button>
            <Button variant="ghost" onClick={() => printPage(`/print/statement/${customerId}?${new URLSearchParams({ type: 'customers', name: data.customer.name })}`)}><Printer size={15} /> Print statement</Button>
          </div>
          {msg && <Notice type={msg.type}>{msg.text}</Notice>}
          <Tabs value={tab} onChange={setTab} tabs={[{ key: 'open', label: `Open invoices (${data.invoices.length})` }, { key: 'history', label: 'Complete history' }, { key: 'passes', label: `Unbilled passes (${data.passes.length})` }]} />
          {tab === 'open' && can('credit.adjust') && (
            <div style={{ maxWidth: 260 }}><Field label="Entry type"><select aria-label="Entry type" style={inputStyle} value={entry} onChange={e => setEntry(e.target.value)}><option value="payment">Payment received</option><option value="return">Return adjustment</option></select></Field></div>
          )}
          {tab === 'open' && entry === 'return' && (
            <>
              <Notice type="info">The exact return amount comes off the credit. Cash and bank do not change. A return can be used once.</Notice>
              <Table rows={data.returns} empty="No open return waiting for this customer" columns={[
                { label: 'Return', render: r => <b>{r.docNo}</b> }, { label: 'Branch', key: 'warehouse' }, { label: 'Date & time', render: r => dateTimeFmt(r.date) }, { label: 'Reason', wrap: true, key: 'reason' },
                { label: 'Amount', align: 'right', render: r => <b>{money(r.amount)}</b> },
                { label: '', render: r => <Button style={{ padding: '5px 10px' }} disabled={saving} onClick={() => adjustReturn(r)}>Adjust</Button> },
              ]} />
            </>
          )}
          {tab === 'open' && entry === 'payment' && (
            <>
              {canClear && data.invoices.length > 0 && <div><Button variant="ghost" onClick={clearAll}>Clear all</Button></div>}
              <Table rows={data.invoices} empty="No open invoices" columns={[
                { label: 'Invoice', render: r => <b>{r.docNo}</b> }, { label: 'Branch', key: 'warehouse' }, { label: 'Date & time', render: r => dateTimeFmt(r.date) },
                { label: 'Due date', render: r => <span style={{ color: r.overdue ? '#b91c1c' : undefined, fontWeight: r.overdue ? 800 : 600 }}>{r.dueDate ? dateFmt(r.dueDate) : '—'}</span> },
                { label: 'Total', align: 'right', render: r => money(r.total) }, { label: 'Received', align: 'right', render: r => money(r.received) },
                ...(data.invoices.some(i => i.returned) ? [{ label: 'Returned', align: 'right', render: r => (r.returned ? money(r.returned) : '') }] : []),
                { label: 'Due', align: 'right', render: r => <b>{money(r.due)}</b> },
                ...(canClear ? [{ label: 'Clear now', render: r => (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input aria-label={`Clear ${r.docNo}`} type="number" min="0" max={r.due} step="any" style={{ ...inputStyle, padding: 6, width: 110 }} value={amounts[r.id] || ''} onChange={e => setAmounts({ ...amounts, [r.id]: e.target.value })} />
                    <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setAmounts({ ...amounts, [r.id]: String(r.due) })}>Full</Button>
                  </div>
                ) }] : []),
                { label: '', render: r => <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => window.open(`/invoices?open=${r.id}`, '_blank')}>View</Button> },
              ]} />
              {showOther && (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', color: 'var(--text-main)', fontSize: 13 }}>
                  <span>Opening balance (not on an invoice): <b>{money(data.otherBalance)}</b></span>
                  {canClear && oneBranch && <input aria-label="Clear opening balance" type="number" min="0" step="any" placeholder="Amount" style={{ ...inputStyle, padding: 6, width: 130 }} value={onAccount} onChange={e => setOnAccount(e.target.value)} />}
                  {canClear && !oneBranch && <span style={{ color: 'var(--text-muted)' }}>Select one warehouse to clear this.</span>}
                </div>
              )}
              {canClear && (data.invoices.length > 0 || showOther) && (
                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <Field label="Paid by">
                    <select style={{ ...inputStyle, width: 130 }} value={method} onChange={e => setMethod(e.target.value)}><option value="cash">Cash</option><option value="bank">Bank</option><option value="card">Card</option></select>
                  </Field>
                  <Field label="Reference (optional)"><input style={{ ...inputStyle, width: 200 }} value={reference} onChange={e => setReference(e.target.value)} /></Field>
                  <Button style={{ marginLeft: 'auto' }} disabled={!totalP || saving} onClick={save}>{saving ? 'Saving...' : `Clear ${money(totalP / 100)}`}</Button>
                </div>
              )}
            </>
          )}
          {tab === 'passes' && (
            <>
              <Notice type="info">These passes are not billed yet and are not part of the credit above.</Notice>
              <Table rows={data.passes} empty="No unbilled passes" columns={[
                { label: 'Pass', render: r => <b>{r.docNo}</b> }, { label: 'Branch', key: 'warehouse' }, { label: 'Date & time', render: r => dateTimeFmt(r.date) },
                { label: 'Status', render: r => (r.status === 'issued' ? 'Waiting at gate' : r.status === 'verified' ? 'Left the gate' : 'Rejected') },
                { label: 'Items', wrap: true, render: r => r.items.map(i => `${i.item} ${i.size} × ${qtyFmt(i.qty)} ${i.unit} @ ${money(i.rate)}`).join(', ') },
                { label: 'Amount', align: 'right', render: r => money(r.total) },
                { label: '', render: r => <span style={{ display: 'inline-flex', gap: 4 }}><Button variant="ghost" title="View" aria-label="View" style={{ padding: '5px 10px' }} onClick={() => viewPage(`/print/gatepass/${r.id}`)}><Eye size={13} /></Button><Button variant="ghost" title="Print" aria-label="Print" style={{ padding: '5px 10px' }} onClick={() => printPage(`/print/gatepass/${r.id}`)}><Printer size={13} /></Button></span> },
              ]} />
            </>
          )}
          {tab === 'history' && (
            <Table rows={data.history} empty="No history" columns={[
              { label: 'Date & time', render: r => dateTimeFmt(r.date) }, { label: 'Branch', key: 'warehouse' }, { label: 'Type', render: r => r.type.replace(/_/g, ' ') }, { label: 'Doc', key: 'docNo' },
              { label: 'Details', wrap: true, render: r => (r.cleared.length ? `Cleared ${r.cleared.map(c => `${c.docNo}: ${money(c.amount)}`).join(', ')}${r.method ? ` · ${r.method}` : ''}` : r.narration) },
              { label: 'By', render: r => r.by || '' },
              { label: 'Credit given', align: 'right', render: r => (r.debit ? money(r.debit) : '') }, { label: 'Paid', align: 'right', render: r => (r.credit ? money(r.credit) : '') },
              { label: 'Balance', align: 'right', render: r => <b>{money(r.balance)}</b> },
            ]} />
          )}
        </div>
      )}
    </Modal>
  );
};

const Credit = () => {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(null);
  const list = useLoad(() => erp.get('/credit').then(r => r.data));
  const q = search.trim().toLowerCase();
  const rows = (list.data?.rows || []).filter(r => !q || [r.name, r.shopName, r.phone, r.code].some(x => String(x || '').toLowerCase().includes(q)));
  return (
    <Page title="Credit" subtitle="Who owes how much. Open a customer to see the invoices, clear them, and read the complete history.">
      <div style={{ display: 'flex', gap: 12, marginBottom: 14, flexWrap: 'wrap' }}>
        <Tile label="Total credit" value={money(list.data?.totals.credit)} />
        <Tile label="Overdue" value={money(list.data?.totals.overdue)} />
        <Tile label="Customers" value={list.data?.totals.customers ?? '—'} />
      </div>
      <div data-tour="credit-search" style={{ marginBottom: 14 }}><input placeholder="Search name, shop, phone or code..." style={{ ...inputStyle, maxWidth: 340 }} value={search} onChange={e => setSearch(e.target.value)} /></div>
      <Table rows={rows} empty={list.loading ? 'Loading...' : 'No customer owes money'} columns={[
        { label: 'Customer', render: r => <b>{r.name}</b> }, { label: 'Phone', key: 'phone' }, { label: 'Type', key: 'customerType' },
        { label: 'Invoices', align: 'right', key: 'invoices' }, { label: 'Oldest', render: r => (r.oldest ? dateFmt(r.oldest) : '—') },
        { label: 'Total credit', align: 'right', render: r => <b>{money(r.credit)}</b> },
        { label: 'Overdue', align: 'right', render: r => (r.overdue ? <b style={{ color: '#b91c1c' }}>{money(r.overdue)}</b> : '') },
        { label: 'Limit left', align: 'right', render: r => (r.limitLeft === null ? 'No limit' : <span style={{ color: r.limitLeft < 0 ? '#b91c1c' : undefined }}>{money(r.limitLeft)}</span>) },
        { label: 'Unbilled passes', render: r => (r.unbilledPasses ? <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setOpen({ id: r.id, tab: 'passes' })}>{r.unbilledPasses} · View passes</Button> : '') },
        { label: '', render: r => <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setOpen({ id: r.id })}>Details</Button> },
      ]} />
      {open && <CreditDetail key={open.id} customerId={open.id} startTab={open.tab} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </Page>
  );
};

export default Credit;
