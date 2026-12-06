// Add / edit a customer (/customers/new, /customers/:id) and receive a payment (/customers/receipt/new?customer=<id>)
// on their own pages.
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card } from '../../components/ui';
import { money, useLoad, NeedWarehouse } from '../../components/erp/common';

const EMPTY = { name: '', shopName: '', phone: '', email: '', city: '', area: '', address: '', customerType: 'wholesale', priceType: 'wholesale', taxNo: '', creditLimit: '', creditDays: '', openingBalance: '', isDailyBilling: false };
const TEXT = [['name', 'Customer name *', { required: true }], ['shopName', 'Shop name'], ['phone', 'Phone', { type: 'tel' }], ['email', 'Email', { type: 'email' }],
  ['city', 'City'], ['area', 'Area'], ['taxNo', 'Tax no. (NTN / STRN)'], ['address', 'Address', { wide: true }]];

const useError = () => {
  const [error, setError] = useState('');
  const ref = useRef(null);
  return { error, setError, show: (m) => { setError(m); setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 40); }, ref };
};

export const CustomerForm = () => {
  const { id } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState(id ? null : { ...EMPTY });
  const [saving, setSaving] = useState(false);
  const err = useError();
  const credit = can('customer.creditLimit.edit');

  useEffect(() => {
    if (!id) return;
    erp.get(`/parties/customers/${id}`).then(r => setForm({ ...EMPTY, ...r.data, creditLimit: Number(r.data.creditLimit) || '', creditDays: r.data.creditDays || '' }))
      .catch(e => err.show(errMsg(e, 'Customer not found')));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (e) => {
    e.preventDefault();
    err.setError('');
    if (!form.name.trim()) return err.show('Enter the customer name');
    setSaving(true);
    try {
      const body = {};
      for (const k of [...TEXT.map(t => t[0]), 'customerType', 'priceType', 'isDailyBilling']) body[k] = form[k] === '' ? (id ? null : undefined) : form[k];
      if (credit) { body.creditLimit = Number(form.creditLimit || 0); body.creditDays = Number(form.creditDays || 0); }
      if (!id && form.openingBalance !== '') body.openingBalance = Number(form.openingBalance);
      const r = id ? await erp.put(`/parties/customers/${id}`, body) : await erp.post('/parties/customers', body);
      navigate(`/customers?saved=${encodeURIComponent(`Customer ${r.data?.name || form.name} saved`)}`);
    } catch (e2) { err.show(errMsg(e2)); } finally { setSaving(false); }
  };

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  return (
    <Page title={id ? 'Edit customer' : 'Add customer'} subtitle="Contact details, price list and credit. The balance comes from the ledger."
      actions={<Button variant="ghost" onClick={() => navigate('/customers')}><ArrowLeft size={15} /> Back to customers</Button>}>
      {!form && (err.error ? <Notice type="error">{err.error}</Notice> : <div>Loading...</div>)}
      {form && (
        <form data-testid="customer-form" onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 960 }}>
          {err.error && <div ref={err.ref} data-testid="customer-error"><Notice type="error">{err.error}</Notice></div>}
          <section style={card}>
            {id && (
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 14, fontSize: 13, fontWeight: 700, color: 'var(--text-muted)' }}>
                <span>Code: <b style={{ color: 'var(--text-main)' }}>{form.code}</b></span>
                <span>Balance (owes us): <b style={{ color: 'var(--text-main)' }}>Rs {money(form.balance)}</b></span>
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 14 }}>
              {TEXT.map(([k, l, o = {}]) => (
                <div key={k} style={o.wide ? { gridColumn: '1 / -1' } : undefined}>
                  <Field label={l}><input aria-label={l.replace(' *', '')} required={!!o.required} type={o.type || 'text'} style={inputStyle} value={form[k] || ''} onChange={set(k)} /></Field>
                </div>
              ))}
            </div>
          </section>
          <section style={card}>
            <div style={{ fontWeight: 900, marginBottom: 12 }}>Prices and credit</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 14 }}>
              <Field label="Customer type"><select aria-label="Customer type" style={inputStyle} value={form.customerType} onChange={e => setForm({ ...form, customerType: e.target.value, priceType: e.target.value })}><option value="wholesale">Wholesale</option><option value="retail">Retail</option></select></Field>
              <Field label="Price list"><select aria-label="Price list" style={inputStyle} value={form.priceType} onChange={set('priceType')}><option value="wholesale">Wholesale</option><option value="retail">Retail</option></select></Field>
              <Field label="Credit limit (Rs)" hint={credit ? '0 = no credit' : 'You cannot change credit'}><input aria-label="Credit limit" type="number" disabled={!credit} style={inputStyle} value={form.creditLimit} onChange={set('creditLimit')} /></Field>
              <Field label="Credit days"><input aria-label="Credit days" type="number" disabled={!credit} style={inputStyle} value={form.creditDays} onChange={set('creditDays')} /></Field>
              {!id && <Field label="Opening balance (owes us)"><input aria-label="Opening balance" type="number" style={inputStyle} value={form.openingBalance} onChange={set('openingBalance')} /></Field>}
              <Field as="div" label="Billing"><label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 700, minHeight: 42 }}><input type="checkbox" aria-label="Daily billing shopkeeper" checked={!!form.isDailyBilling} onChange={set('isDailyBilling')} /> Daily billing shopkeeper (gate passes, billed later)</label></Field>
            </div>
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button type="button" variant="ghost" onClick={() => navigate('/customers')}>Cancel</Button>
            {can('customer.manage') && <Button type="submit" data-testid="customer-save" disabled={saving}>{saving ? 'Saving...' : 'Save customer'}</Button>}
          </div>
        </form>
      )}
    </Page>
  );
};

export const ReceiptNew = () => {
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const customers = useLoad(() => erp.get('/parties/customers').then(r => r.data));
  const [form, setForm] = useState({ customerId: sp.get('customer') || '', amount: '', method: 'cash', reference: '' });
  const [saving, setSaving] = useState(false);
  const err = useError();
  const chosen = (customers.data || []).find(c => c.id === form.customerId);

  const save = async (e) => {
    e.preventDefault();
    err.setError('');
    if (!form.customerId) return err.show('Pick the customer');
    if (!(Number(form.amount) > 0)) return err.show('Enter the amount received');
    setSaving(true);
    try {
      const r = await erp.post('/selling/receipts', { ...form, amount: Number(form.amount) });
      navigate(`/customers?tab=receipts&saved=${encodeURIComponent(`Receipt ${r.data?.docNo || ''} saved`.replace(/\s+/g, ' '))}`);
    } catch (e2) { err.show(errMsg(e2)); } finally { setSaving(false); }
  };

  return (
    <Page title="Receive payment" subtitle="Applied to the oldest unpaid invoices first. The rest stays as advance."
      actions={<Button variant="ghost" onClick={() => navigate('/customers?tab=receipts')}><ArrowLeft size={15} /> Back to receipts</Button>}>
      <NeedWarehouse>
        <form data-testid="receipt-form" onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 760 }}>
          {err.error && <div ref={err.ref} data-testid="receipt-error"><Notice type="error">{err.error}</Notice></div>}
          <section style={card}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 14 }}>
              <div style={{ gridColumn: '1 / -1' }}>
                <Field label="Customer *">
                  <select aria-label="Customer" style={inputStyle} value={form.customerId} onChange={e => setForm({ ...form, customerId: e.target.value })}>
                    <option value="">— Select —</option>{(customers.data || []).map(c => <option key={c.id} value={c.id}>{c.name}{c.shopName ? ` (${c.shopName})` : ''} · due {money(c.balance)}</option>)}
                  </select>
                </Field>
                {chosen && <div data-testid="receipt-due" style={{ marginTop: 6, fontWeight: 800 }}>Balance due: Rs {money(chosen.balance)}</div>}
              </div>
              <Field label="Amount (Rs) *"><input aria-label="Amount" type="number" min="0" style={inputStyle} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></Field>
              <Field label="Method"><select aria-label="Method" style={inputStyle} value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>{['cash', 'card', 'bank', 'cheque', 'online'].map(m => <option key={m} value={m}>{m[0].toUpperCase() + m.slice(1)}</option>)}</select></Field>
              <Field label="Reference / cheque no."><input aria-label="Reference" style={inputStyle} value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} /></Field>
            </div>
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button type="button" variant="ghost" onClick={() => navigate('/customers?tab=receipts')}>Cancel</Button>
            <Button type="submit" data-testid="receipt-save" disabled={saving}>{saving ? 'Saving...' : 'Save receipt'}</Button>
          </div>
        </form>
      </NeedWarehouse>
    </Page>
  );
};
