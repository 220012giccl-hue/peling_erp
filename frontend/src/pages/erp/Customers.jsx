// Customers (retail + wholesale) with credit limit, statement, receipts and ageing.
import React, { useState } from 'react';
import { Plus, Upload, Download } from 'lucide-react';
import { DataTools } from '../../components/erp/xlsx';
import { CUSTOMER_COLUMNS, CUSTOMER_EXAMPLES, CUSTOMER_EXPORT } from '../../components/erp/dataColumns';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, dateTimeFmt, Status, NeedWarehouse } from '../../components/erp/common';
import PartyLedger from '../../components/erp/PartyLedger';

const EMPTY = { name: '', shopName: '', phone: '', email: '', city: '', area: '', address: '', customerType: 'wholesale', priceType: 'wholesale', taxNo: '', creditLimit: '', creditDays: '', openingBalance: '', isDailyBilling: false };

const Customers = () => {
  const { can } = useAuth();
  const [tab, setTab] = useState('customers');
  const [search, setSearch] = useState('');
  const list = useLoad(() => erp.get('/parties/customers', { search }).then(r => r.data), [search]);
  const receipts = useLoad(() => (tab === 'receipts' ? erp.get('/selling/receipts').then(r => r.data) : Promise.resolve([])), [tab]);
  const ageing = useLoad(() => (tab === 'ageing' ? erp.get('/parties/ageing/customers').then(r => r.data) : Promise.resolve([])), [tab]);
  const [form, setForm] = useState(null);
  const [ledger, setLedger] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [msg, setMsg] = useState(null);

  const run = async (fn, text) => {
    setMsg(null);
    try { await fn(); setMsg({ type: 'success', text }); setForm(null); setReceipt(null); list.reload(); receipts.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  const save = () => {
    const body = { ...form };
    ['creditLimit', 'creditDays', 'openingBalance'].forEach(k => { body[k] = body[k] === '' ? undefined : Number(body[k]); });
    if (!can('customer.creditLimit.edit')) { delete body.creditLimit; delete body.creditDays; }
    return run(() => (form.id ? erp.put(`/parties/customers/${form.id}`, body) : erp.post('/parties/customers', body)), 'Customer saved');
  };

  return (
    <Page title="Customers & receipts" subtitle="Balances come from the ledger. A receipt counts as revenue when it is posted."
      actions={<>
        {tab === 'customers' && <DataTools name="customers" title="Customers" columns={CUSTOMER_COLUMNS} examples={CUSTOMER_EXAMPLES} exportColumns={CUSTOMER_EXPORT}
          canImport={can('customer.manage')} importUrl="/parties/customers/import"
          guide={'Enter one row per customer on the "Customers" sheet. Keep the column names in row 1. Opening balances are recorded in the branch selected at the time of import.'}
          exportRows={() => erp.get('/parties/customers').then(r => r.data.map(c => ({ ...c, isDailyBilling: c.isDailyBilling ? 'yes' : 'no', creditLimit: Number(c.creditLimit) || 0, creditDays: Number(c.creditDays) || 0 })))}
          onImported={() => list.reload()} />}
        {can('customer.manage') && <Button onClick={() => setForm({ ...EMPTY })}><Plus size={15} /> Customer</Button>}
        {can('receipt.create') && <NeedWarehouse><Button variant="theme" onClick={() => setReceipt({ customerId: '', amount: '', method: 'cash', reference: '' })}>Receive payment</Button></NeedWarehouse>}
      </>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'customers', label: 'Customers' }, { key: 'receipts', label: 'Receipts' }, { key: 'ageing', label: 'Receivable ageing', show: can('report.party') }]} />
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}

      {tab === 'customers' && (
        <>
          <input data-tour="cust-search" placeholder="Search name, shop, phone, code" style={{ ...inputStyle, maxWidth: 320, marginBottom: 12 }} value={search} onChange={e => setSearch(e.target.value)} />
          <Table rows={list.data || []} columns={[
            { label: 'Code', key: 'code' }, { label: 'Name', render: r => <b>{r.name}</b> }, { label: 'Shop', key: 'shopName' }, { label: 'Phone', key: 'phone' },
            { label: 'Type', key: 'customerType' }, { label: 'Credit limit', align: 'right', render: r => money(r.creditLimit) }, { label: 'Days', render: r => r.creditDays || '' },
            { label: 'Balance', align: 'right', render: r => <b style={{ color: Number(r.creditLimit) > 0 && r.balance > Number(r.creditLimit) ? '#b91c1c' : undefined }}>{money(r.balance)}</b> },
            { label: '', render: r => (<div style={{ display: 'flex', gap: 6 }}>
              <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setLedger(r)}>Statement</Button>
              {can('customer.manage') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setForm({ ...EMPTY, ...r, creditLimit: Number(r.creditLimit) || '', creditDays: r.creditDays || '' })}>Edit</Button>}
            </div>) },
          ]} />
        </>
      )}

      {tab === 'receipts' && <Table rows={receipts.data || []} columns={[
        { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateTimeFmt(r.receivedAt) }, { label: 'Customer', render: r => r.Customer?.name }, { label: 'Method', key: 'method' },
        { label: 'Source', key: 'source' }, { label: 'Amount', align: 'right', render: r => <b>{money(r.amount)}</b> },
        { label: 'Invoices', wrap: true, render: r => r.Allocations.map(a => `${a.Invoice?.docNo}: ${money(a.amount)}`).join(', ') || (Number(r.advanceAmount) ? `advance ${money(r.advanceAmount)}` : '') },
        { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => (<div style={{ display: 'flex', gap: 6 }}>
          {r.status === 'draft' && can('receipt.post') && <Button variant="theme" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/selling/receipts/${r.id}/post`, {}), 'Receipt posted (counted as revenue)')}>Post</Button>}
          {r.status === 'posted' && can('receipt.reverse') && <Button variant="danger" style={{ padding: '5px 10px' }} onClick={() => { const reason = window.prompt('Reason for reversing?'); if (reason) run(() => erp.post(`/selling/receipts/${r.id}/reverse`, { reason }), 'Receipt reversed'); }}>Reverse</Button>}
        </div>) },
      ]} />}

      {tab === 'ageing' && <Table rows={ageing.data || []} rowKey="total" columns={[
        { label: 'Customer', render: r => r.party?.name }, { label: 'Phone', render: r => r.party?.phone },
        { label: '0-30', align: 'right', render: r => money(r.d0_30) }, { label: '31-60', align: 'right', render: r => money(r.d31_60) },
        { label: '61-90', align: 'right', render: r => money(r.d61_90) }, { label: '90+', align: 'right', render: r => money(r.d90_plus) }, { label: 'Total due', align: 'right', render: r => <b>{money(r.total)}</b> },
      ]} />}

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Edit customer' : 'Add customer'} width={700}>
        {form && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            {['name', 'shopName', 'phone', 'email', 'city', 'area', 'address', 'taxNo'].map(f => (
              <Field key={f} label={f.replace(/([A-Z])/g, ' $1')}><input style={inputStyle} value={form[f] || ''} onChange={e => setForm({ ...form, [f]: e.target.value })} /></Field>
            ))}
            <Field label="Customer type"><select style={inputStyle} value={form.customerType} onChange={e => setForm({ ...form, customerType: e.target.value, priceType: e.target.value })}><option value="wholesale">Wholesale</option><option value="retail">Retail</option></select></Field>
            <Field label="Price list"><select style={inputStyle} value={form.priceType} onChange={e => setForm({ ...form, priceType: e.target.value })}><option value="wholesale">Wholesale</option><option value="retail">Retail</option></select></Field>
            <Field label="Credit limit" hint={can('customer.creditLimit.edit') ? '0 = no credit' : 'You cannot change credit'}><input type="number" disabled={!can('customer.creditLimit.edit')} style={inputStyle} value={form.creditLimit} onChange={e => setForm({ ...form, creditLimit: e.target.value })} /></Field>
            <Field label="Credit days"><input type="number" disabled={!can('customer.creditLimit.edit')} style={inputStyle} value={form.creditDays} onChange={e => setForm({ ...form, creditDays: e.target.value })} /></Field>
            <Field label="Billing"><label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 700, color: 'var(--text-main)', minHeight: 42 }}><input type="checkbox" aria-label="Daily billing shopkeeper" checked={!!form.isDailyBilling} onChange={e => setForm({ ...form, isDailyBilling: e.target.checked })} /> Daily billing shopkeeper</label></Field>
            {!form.id && <Field label="Opening balance (owes us)"><input type="number" style={inputStyle} value={form.openingBalance} onChange={e => setForm({ ...form, openingBalance: e.target.value })} /></Field>}
            <div style={{ gridColumn: '1/-1' }}><Button onClick={save} disabled={!form.name}>Save</Button></div>
          </div>
        )}
      </Modal>

      <Modal open={!!receipt} onClose={() => setReceipt(null)} title="Receive payment" width={520}>
        {receipt && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Field label="Customer"><select style={inputStyle} value={receipt.customerId} onChange={e => setReceipt({ ...receipt, customerId: e.target.value })}>
              <option value="">—</option>{(list.data || []).map(c => <option key={c.id} value={c.id}>{c.name} (due {money(c.balance)})</option>)}</select></Field>
            <Field label="Amount"><input type="number" style={inputStyle} value={receipt.amount} onChange={e => setReceipt({ ...receipt, amount: e.target.value })} /></Field>
            <Field label="Method"><select style={inputStyle} value={receipt.method} onChange={e => setReceipt({ ...receipt, method: e.target.value })}>{['cash', 'card', 'bank', 'cheque', 'online'].map(m => <option key={m}>{m}</option>)}</select></Field>
            <Field label="Reference / cheque no."><input style={inputStyle} value={receipt.reference} onChange={e => setReceipt({ ...receipt, reference: e.target.value })} /></Field>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Applied to the oldest unpaid invoices first. The rest stays as advance.</div>
            <Button disabled={!receipt.customerId || !(Number(receipt.amount) > 0)} onClick={() => run(() => erp.post('/selling/receipts', { ...receipt, amount: Number(receipt.amount) }), 'Receipt saved')}>Save receipt</Button>
          </div>
        )}
      </Modal>
      {ledger && <PartyLedger type="customers" party={ledger} onClose={() => setLedger(null)} />}
    </Page>
  );
};

export default Customers;
