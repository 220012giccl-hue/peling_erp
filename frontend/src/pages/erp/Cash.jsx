// Cash & bank per warehouse, cash book, expenses and counter sessions.
import React, { useState } from 'react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, dateFmt, dateTimeFmt, Status, NeedWarehouse } from '../../components/erp/common';
import SupplierPayments from '../../components/erp/SupplierPayments';

const Cash = () => {
  const { can, warehouseId } = useAuth();
  const [tab, setTab] = useState(() => (new URLSearchParams(window.location.search).get('tab') || 'accounts'));
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 10));
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const accounts = useLoad(() => (can('cash.view') ? erp.get('/cash/accounts').then(r => r.data) : Promise.resolve([])));
  const book = useLoad(() => (tab === 'book' ? erp.get('/cash/book', { from, to }).then(r => r.data) : Promise.resolve(null)), [tab, from, to]);
  const expenses = useLoad(() => (tab === 'expenses' ? erp.get('/cash/expenses').then(r => r.data) : Promise.resolve([])), [tab]);
  const cats = useLoad(() => erp.get('/cash/expense-categories').then(r => r.data));
  const sessions = useLoad(() => (tab === 'sessions' ? erp.get('/selling/sessions').then(r => r.data) : Promise.resolve([])), [tab]);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const run = async (fn, text) => { setMsg(null); try { await fn(); setMsg({ type: 'success', text }); setForm(null); accounts.reload(); expenses.reload(); book.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } };
  const mine = (accounts.data || []).filter(a => a.warehouseId === warehouseId);

  return (
    <Page title="Cash & expenses" subtitle="Each branch keeps its own cash and bank. Expenses above your limit go for approval."
      actions={<NeedWarehouse>
        {tab === 'expenses' && can('expense.create') && <Button onClick={() => setForm({ kind: 'expense', categoryId: '', amount: '', description: '', cashAccountId: '' })}>Add expense</Button>}
        {tab === 'accounts' && can('bank.manage') && <Button onClick={() => setForm({ kind: 'account', name: '', type: 'bank', bankName: '', accountNo: '', openingBalance: '' })}>Add bank account</Button>}
      </NeedWarehouse>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'accounts', label: 'Accounts' }, { key: 'book', label: 'Cash book', show: can('cashbook.view') }, { key: 'expenses', label: 'Expenses' }, { key: 'sessions', label: 'Counter / day close', show: can('session.close') || can('report.cash') }, { key: 'supplierPayments', label: 'Supplier payments', show: can('spay.create') }]} />
      {tab === 'supplierPayments' && can('spay.create') && <SupplierPayments />}
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}

      {tab === 'accounts' && <Table rows={accounts.data || []} columns={[
        { label: 'Warehouse', render: r => r.Warehouse?.code }, { label: 'Account', render: r => <b>{r.name}</b> }, { label: 'Type', key: 'type' },
        { label: 'Bank', render: r => [r.bankName, r.accountNo].filter(Boolean).join(' · ') }, { label: 'Balance', align: 'right', render: r => <b>{money(r.balance)}</b> },
      ]} />}

      {tab === 'book' && (
        <>
          <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center' }}>
            <input type="date" style={{ ...inputStyle, width: 170 }} value={from} onChange={e => setFrom(e.target.value)} />
            <input type="date" style={{ ...inputStyle, width: 170 }} value={to} onChange={e => setTo(e.target.value)} />
            <span style={{ marginLeft: 'auto', fontWeight: 800 }}>In {money(book.data?.totalIn)} · Out {money(book.data?.totalOut)} · Net {money(book.data?.net)}</span>
          </div>
          <Table rows={book.data?.entries || []} columns={[
            { label: 'Time', render: r => dateTimeFmt(r.entryDate) }, { label: 'Account', render: r => r.CashAccount?.name }, { label: 'Type', render: r => r.refType.replace(/_/g, ' ') },
            { label: 'Doc', key: 'refNo' }, { label: 'Details', key: 'narration', wrap: true },
            { label: 'In', align: 'right', render: r => (r.direction === 'in' ? money(r.amount) : '') }, { label: 'Out', align: 'right', render: r => (r.direction === 'out' ? money(r.amount) : '') }, { label: 'By', render: r => r.User?.name },
          ]} />
        </>
      )}

      {tab === 'expenses' && <Table rows={expenses.data || []} columns={[
        { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateFmt(r.date) }, { label: 'WH', render: r => r.Warehouse?.code }, { label: 'Category', render: r => r.ExpenseCategory?.name || r.category },
        { label: 'Details', key: 'description', wrap: true }, { label: 'Amount', align: 'right', render: r => <b>{money(r.amount)}</b> }, { label: 'Paid from', render: r => r.CashAccount?.name },
        { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => r.status === 'pending' && can('expense.approve') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/cash/expenses/${r.id}/pay`, {}), 'Expense paid')}>Pay</Button> },
      ]} />}

      {tab === 'sessions' && <Table rows={sessions.data || []} columns={[
        { label: 'WH', render: r => r.Warehouse?.code }, { label: 'Cashier', render: r => r.User?.name }, { label: 'Opened', render: r => dateTimeFmt(r.openedAt) }, { label: 'Closed', render: r => dateTimeFmt(r.closedAt) },
        { label: 'Opening', align: 'right', render: r => money(r.openingCash) }, { label: 'Expected', align: 'right', render: r => money(r.expectedCash) }, { label: 'Counted', align: 'right', render: r => money(r.countedCash) },
        { label: 'Difference', align: 'right', render: r => <b style={{ color: Number(r.difference) < 0 ? '#b91c1c' : undefined }}>{money(r.difference)}</b> }, { label: 'Status', render: r => <Status value={r.status === 'open' ? 'issued' : 'closed'} /> },
      ]} />}

      <Modal open={form?.kind === 'expense'} onClose={() => setForm(null)} title="Add expense" width={480}>
        {form?.kind === 'expense' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Field label="Category"><select style={inputStyle} value={form.categoryId} onChange={e => setForm({ ...form, categoryId: e.target.value })}><option value="">—</option>{(cats.data || []).map(c => <option key={c.id} value={c.id}>{c.name} ({c.nature})</option>)}</select></Field>
            <Field label="Amount"><input type="number" style={inputStyle} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></Field>
            <Field label="Paid from"><select style={inputStyle} value={form.cashAccountId} onChange={e => setForm({ ...form, cashAccountId: e.target.value })}><option value="">Cash in hand</option>{mine.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
            <Field label="Details"><input style={inputStyle} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></Field>
            <Button disabled={!form.categoryId || !(Number(form.amount) > 0)} onClick={() => run(() => erp.post('/cash/expenses', { ...form, amount: Number(form.amount), cashAccountId: form.cashAccountId || undefined }), 'Expense saved')}>Save</Button>
          </div>
        )}
      </Modal>
      <Modal open={form?.kind === 'account'} onClose={() => setForm(null)} title="Add bank account" width={480}>
        {form?.kind === 'account' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {['name', 'bankName', 'accountNo'].map(f => <Field key={f} label={f.replace(/([A-Z])/g, ' $1')}><input style={inputStyle} value={form[f]} onChange={e => setForm({ ...form, [f]: e.target.value })} /></Field>)}
            <Field label="Opening balance"><input type="number" style={inputStyle} value={form.openingBalance} onChange={e => setForm({ ...form, openingBalance: e.target.value })} /></Field>
            <Button disabled={!form.name} onClick={() => run(() => erp.post('/cash/accounts', { ...form, openingBalance: Number(form.openingBalance || 0) }), 'Account added')}>Save</Button>
          </div>
        )}
      </Modal>
    </Page>
  );
};

export default Cash;
