// Supplier payments (Cash & expenses > Supplier payments): the list, and "Pay supplier" on its own page.
// Purchases only records what came in; money to suppliers is paid from here.
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, ArrowLeft } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card } from '../ui';
import { Table, useLoad, money, dateTimeFmt, Status, NeedWarehouse } from './common';

const SupplierPayments = () => {
  const { can } = useAuth();
  const navigate = useNavigate();
  const suppliers = useLoad(() => erp.get('/parties/suppliers').then(r => r.data));
  const payments = useLoad(() => erp.get('/purchase/payments').then(r => r.data));
  const [msg, setMsg] = useState(() => { const t = new URLSearchParams(window.location.search).get('saved'); return t ? { type: 'success', text: t } : null; });
  const post = async (id) => {
    setMsg(null);
    try { await erp.post(`/purchase/payments/${id}/post`); setMsg({ type: 'success', text: 'Payment posted' }); [payments, suppliers].forEach(x => x.reload()); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  const owed = (suppliers.data || []).filter(s => Number(s.balance) > 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 700 }}>
          {owed.length ? `${owed.length} supplier(s) to be paid · total ${money(owed.reduce((a, s) => a + Number(s.balance), 0))}` : 'Nothing is owed to suppliers.'}
        </div>
        {can('spay.create') && <NeedWarehouse><Button data-testid="pay-supplier" onClick={() => navigate('/cash/supplier-payments/new')}><Plus size={15} /> Pay supplier</Button></NeedWarehouse>}
      </div>
      {msg && <Notice type={msg.type}>{msg.text}</Notice>}
      <Table rows={payments.data || []} empty={payments.loading ? 'Loading...' : 'No supplier payments yet'} columns={[
        { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.paidAt) }, { label: 'Supplier', render: r => r.Supplier?.name }, { label: 'Method', key: 'method' },
        { label: 'Amount', align: 'right', render: r => money(r.amount) }, { label: 'Bills', wrap: true, render: r => r.Allocations.map(a => `${a.PurchaseBill?.docNo}: ${money(a.amount)}`).join(', ') },
        { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => r.status === 'draft' && can('spay.post') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => post(r.id)}>Post</Button> },
      ]} />
    </div>
  );
};

// Pay a supplier on its own page (/cash/supplier-payments/new?supplier=<id>).
export const SupplierPaymentNew = () => {
  const { can, warehouseId } = useAuth();
  const navigate = useNavigate();
  const suppliers = useLoad(() => erp.get('/parties/suppliers').then(r => r.data));
  const bills = useLoad(() => erp.get('/purchase/bills', { unpaid: 1 }).then(r => r.data));
  const accounts = useLoad(() => (can('cash.view') ? erp.get('/cash/accounts').then(r => r.data) : Promise.resolve([])));
  const [form, setForm] = useState({ supplierId: new URLSearchParams(window.location.search).get('supplier') || '', amount: '', method: 'cash', cashAccountId: '', alloc: {} });
  // The account follows the method (cash → cash in hand, others → the bank account) until the user picks another.
  const myAccounts = (accounts.data || []).filter(a => a.warehouseId === warehouseId && a.isActive !== false);
  useEffect(() => {
    if (!myAccounts.length) return;
    const want = form.method === 'cash' ? myAccounts.find(a => a.type === 'cash') : (myAccounts.find(a => a.type !== 'cash') || myAccounts.find(a => a.type === 'cash'));
    if (want) setForm(f => ({ ...f, cashAccountId: want.id }));
  }, [form.method, myAccounts.length, warehouseId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const open = (bills.data || []).filter(b => b.supplierId === form.supplierId && Number(b.dueAmount) > 0);
  const allocated = Object.values(form.alloc).reduce((a, v) => a + Number(v || 0), 0);
  const back = '/cash?tab=supplierPayments';

  const save = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.supplierId) return setError('Select the supplier');
    if (!(Number(form.amount) > 0)) return setError('Enter the amount');
    if (allocated > Number(form.amount) + 0.005) return setError(`Rs ${money(allocated)} is put against purchases but the payment is Rs ${money(form.amount)}`);
    setSaving(true);
    try {
      const r = await erp.post('/purchase/payments', {
        supplierId: form.supplierId, amount: Number(form.amount), method: form.method, cashAccountId: form.cashAccountId || undefined,
        allocations: Object.entries(form.alloc).filter(([, v]) => Number(v) > 0).map(([purchaseBillId, amount]) => ({ purchaseBillId, amount: Number(amount) })),
      });
      navigate(`${back}&saved=${encodeURIComponent(`Payment ${r.data?.docNo || ''} saved`.replace(/\s+/g, ' '))}`);
    } catch (err) { setError(errMsg(err)); } finally { setSaving(false); }
  };

  return (
    <Page title="Pay supplier" subtitle="Money paid to a supplier, from cash in hand or a bank account. Put it against their open purchases, or keep it on their account."
      actions={<Button variant="ghost" onClick={() => navigate(back)}><ArrowLeft size={15} /> Back to supplier payments</Button>}>
      <NeedWarehouse>
        <form data-testid="spay-form" onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 960 }}>
          {error && <div data-testid="spay-error"><Notice type="error">{error}</Notice></div>}
          <section style={card}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <Field label="Supplier *">
                <select aria-label="Supplier" style={inputStyle} value={form.supplierId} onChange={e => setForm({ ...form, supplierId: e.target.value, alloc: {} })}>
                  <option value="">— supplier —</option>
                  {(suppliers.data || []).map(s => <option key={s.id} value={s.id}>{s.name} {Number(s.balance) ? `(owe ${money(s.balance)})` : ''}</option>)}
                </select>
              </Field>
              <Field label="Amount (Rs) *"><input aria-label="Amount" type="number" style={inputStyle} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></Field>
              <Field label="Method"><select aria-label="Method" style={inputStyle} value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>{['cash', 'bank', 'cheque', 'online'].map(m => <option key={m} value={m}>{m[0].toUpperCase() + m.slice(1)}</option>)}</select></Field>
              <Field label="From account"><select aria-label="From account" style={inputStyle} value={form.cashAccountId} onChange={e => setForm({ ...form, cashAccountId: e.target.value })}>
                {!myAccounts.length && <option value="">{form.method === 'cash' ? 'Cash in hand' : 'Branch bank account'}</option>}
                {myAccounts.map(a => <option key={a.id} value={a.id}>{a.name}{a.type === 'cash' ? '' : ' (bank)'}</option>)}</select></Field>
            </div>
          </section>
          <section style={card}>
            <div style={{ fontWeight: 900, marginBottom: 10 }}>Against purchases</div>
            {!form.supplierId && <div style={{ color: 'var(--text-muted)', fontWeight: 700 }}>Select the supplier to see their open purchases.</div>}
            {open.map(b => (
              <div key={b.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0', flexWrap: 'wrap', borderBottom: '1px solid var(--border-main)' }}>
                <span style={{ minWidth: 260, fontWeight: 700 }}>{b.docNo}{b.supplierBillNo ? ` (${b.supplierBillNo})` : ''} · due Rs {money(b.dueAmount)}</span>
                <input aria-label={`Pay against ${b.docNo}`} type="number" style={{ ...inputStyle, width: 150, padding: 7 }} value={form.alloc[b.id] || ''} onChange={e => setForm({ ...form, alloc: { ...form.alloc, [b.id]: e.target.value } })} />
                <Button type="button" variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setForm({ ...form, alloc: { ...form.alloc, [b.id]: String(b.dueAmount) } })}>Full</Button>
              </div>
            ))}
            {form.supplierId && !open.length && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>No open purchases; the amount is kept on the supplier's account.</div>}
            {open.length > 0 && <div style={{ textAlign: 'right', fontWeight: 800, marginTop: 10 }}>Against purchases: Rs {money(allocated)} · On account: Rs {money(Math.max(0, Number(form.amount || 0) - allocated))}</div>}
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button type="button" variant="ghost" onClick={() => navigate(back)}>Cancel</Button>
            <Button type="submit" data-testid="spay-save" disabled={saving}>{saving ? 'Saving...' : 'Save payment'}</Button>
          </div>
        </form>
      </NeedWarehouse>
    </Page>
  );
};

export default SupplierPayments;
