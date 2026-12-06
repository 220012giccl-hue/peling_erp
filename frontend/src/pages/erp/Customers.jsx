// Customers (retail + wholesale) with credit limit, statement, receipts and ageing.
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Upload, Download } from 'lucide-react';
import { DataTools } from '../../components/erp/xlsx';
import { CUSTOMER_COLUMNS, CUSTOMER_EXAMPLES, CUSTOMER_EXPORT } from '../../components/erp/dataColumns';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Notice, inputStyle, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, dateTimeFmt, Status, NeedWarehouse, useUrlTab } from '../../components/erp/common';
import PartyLedger from '../../components/erp/PartyLedger';

const Customers = () => {
  const { can } = useAuth();
  const [tab, setTab] = useUrlTab('customers');
  const [search, setSearch] = useState('');
  const list = useLoad(() => erp.get('/parties/customers', { search }).then(r => r.data), [search]);
  const receipts = useLoad(() => (tab === 'receipts' ? erp.get('/selling/receipts').then(r => r.data) : Promise.resolve([])), [tab]);
  const ageing = useLoad(() => (tab === 'ageing' ? erp.get('/parties/ageing/customers').then(r => r.data) : Promise.resolve([])), [tab]);
  const navigate = useNavigate();
  const [ledger, setLedger] = useState(null);
  const [msg, setMsg] = useState(() => { const t = new URLSearchParams(window.location.search).get('saved'); return t ? { type: 'success', text: t } : null; });

  const run = async (fn, text) => {
    setMsg(null);
    try { await fn(); setMsg({ type: 'success', text }); list.reload(); receipts.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  return (
    <Page title="Customers & receipts" subtitle="Balances come from the ledger. A receipt counts as revenue when it is posted."
      actions={<>
        {tab === 'customers' && <DataTools name="customers" title="Customers" columns={CUSTOMER_COLUMNS} examples={CUSTOMER_EXAMPLES} exportColumns={CUSTOMER_EXPORT}
          canImport={can('customer.manage')} importUrl="/parties/customers/import"
          guide={'Enter one row per customer on the "Customers" sheet. Keep the column names in row 1. Opening balances are recorded in the branch selected at the time of import.'}
          exportRows={() => erp.get('/parties/customers').then(r => r.data.map(c => ({ ...c, isDailyBilling: c.isDailyBilling ? 'yes' : 'no', creditLimit: Number(c.creditLimit) || 0, creditDays: Number(c.creditDays) || 0 })))}
          onImported={() => list.reload()} />}
        {can('customer.manage') && <Button data-testid="add-customer" onClick={() => navigate('/customers/new')}><Plus size={15} /> Customer</Button>}
        {can('receipt.create') && <NeedWarehouse><Button variant="theme" onClick={() => navigate('/customers/receipt/new')}>Receive payment</Button></NeedWarehouse>}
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
              {can('customer.manage') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => navigate(`/customers/${r.id}`)}>Edit</Button>}
              {can('receipt.create') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => navigate(`/customers/receipt/new?customer=${r.id}`)}>Receive</Button>}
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

      {ledger && <PartyLedger type="customers" party={ledger} onClose={() => setLedger(null)} />}
    </Page>
  );
};

export default Customers;
