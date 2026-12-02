// Supplier payments (Cash & expenses > Supplier payments): the list and the "Pay supplier" window.
// Purchases only records what came in; money to suppliers is paid from here.
import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Button, Field, Modal, Notice, inputStyle, errMsg } from '../ui';
import { Table, useLoad, money, dateTimeFmt, Status, NeedWarehouse } from './common';

const SupplierPayments = () => {
  const { can, warehouseId } = useAuth();
  const suppliers = useLoad(() => erp.get('/parties/suppliers').then(r => r.data));
  const payments = useLoad(() => erp.get('/purchase/payments').then(r => r.data));
  const bills = useLoad(() => erp.get('/purchase/bills', { unpaid: 1 }).then(r => r.data));
  const accounts = useLoad(() => (can('cash.view') ? erp.get('/cash/accounts').then(r => r.data) : Promise.resolve([])));
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [formError, setFormError] = useState('');

  const save = async () => {
    setFormError('');
    try {
      await erp.post('/purchase/payments', {
        supplierId: form.supplierId, amount: Number(form.amount), method: form.method, cashAccountId: form.cashAccountId || undefined,
        allocations: Object.entries(form.alloc).filter(([, v]) => Number(v) > 0).map(([purchaseBillId, amount]) => ({ purchaseBillId, amount: Number(amount) })),
      });
      setForm(null);
      setMsg({ type: 'success', text: 'Payment saved' });
      [payments, bills, suppliers].forEach(x => x.reload());
    } catch (e) { setFormError(errMsg(e)); }
  };
  const post = async (id) => {
    setMsg(null);
    try { await erp.post(`/purchase/payments/${id}/post`); setMsg({ type: 'success', text: 'Payment posted' }); [payments, bills, suppliers].forEach(x => x.reload()); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  const owed = (suppliers.data || []).filter(s => Number(s.balance) > 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 700 }}>
          {owed.length ? `${owed.length} supplier(s) to be paid · total ${money(owed.reduce((a, s) => a + Number(s.balance), 0))}` : 'Nothing is owed to suppliers.'}
        </div>
        {can('spay.create') && <NeedWarehouse><Button data-testid="pay-supplier" onClick={() => { setFormError(''); setForm({ supplierId: '', amount: '', method: 'cash', cashAccountId: '', alloc: {} }); }}><Plus size={15} /> Pay supplier</Button></NeedWarehouse>}
      </div>
      {msg && <Notice type={msg.type}>{msg.text}</Notice>}
      <Table rows={payments.data || []} empty={payments.loading ? 'Loading...' : 'No supplier payments yet'} columns={[
        { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.paidAt) }, { label: 'Supplier', render: r => r.Supplier?.name }, { label: 'Method', key: 'method' },
        { label: 'Amount', align: 'right', render: r => money(r.amount) }, { label: 'Bills', wrap: true, render: r => r.Allocations.map(a => `${a.PurchaseBill?.docNo}: ${money(a.amount)}`).join(', ') },
        { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => r.status === 'draft' && can('spay.post') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => post(r.id)}>Post</Button> },
      ]} />

      <Modal open={!!form} onClose={() => setForm(null)} title="Pay supplier" width={720}>
        {form && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {formError && <Notice type="error">{formError}</Notice>}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 12 }}>
              <Field label="Supplier">
                <select required style={inputStyle} value={form.supplierId} onChange={e => setForm({ ...form, supplierId: e.target.value, alloc: {} })}>
                  <option value="">— supplier —</option>
                  {(suppliers.data || []).map(s => <option key={s.id} value={s.id}>{s.name} {Number(s.balance) ? `(owe ${money(s.balance)})` : ''}</option>)}
                </select>
              </Field>
              <Field label="Amount"><input type="number" style={inputStyle} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></Field>
              <Field label="Method"><select style={inputStyle} value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>{['cash', 'bank', 'cheque', 'online'].map(m => <option key={m}>{m}</option>)}</select></Field>
              <Field label="From account"><select style={inputStyle} value={form.cashAccountId} onChange={e => setForm({ ...form, cashAccountId: e.target.value })}>
                <option value="">Cash in hand</option>{(accounts.data || []).filter(a => a.warehouseId === warehouseId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
            </div>
            <Field as="div" label="Against purchases">
              {(bills.data || []).filter(b => b.supplierId === form.supplierId && Number(b.dueAmount) > 0).map(b => (
                <div key={b.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: 4, flexWrap: 'wrap' }}>
                  <span style={{ minWidth: 240 }}>{b.docNo}{b.supplierBillNo ? ` (${b.supplierBillNo})` : ''} due {money(b.dueAmount)}</span>
                  <input type="number" style={{ ...inputStyle, width: 140, padding: 7 }} value={form.alloc[b.id] || ''} onChange={e => setForm({ ...form, alloc: { ...form.alloc, [b.id]: e.target.value } })} />
                </div>
              ))}
              {form.supplierId && !(bills.data || []).some(b => b.supplierId === form.supplierId && Number(b.dueAmount) > 0) && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>No open purchases; the amount is kept on the supplier's account.</div>}
            </Field>
            <Button disabled={!form.supplierId || !(Number(form.amount) > 0)} onClick={save}>Save payment</Button>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default SupplierPayments;
