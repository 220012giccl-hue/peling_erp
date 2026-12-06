// Add / edit a supplier on its own page (/purchases/suppliers/new, /purchases/suppliers/:id).
// Only the supplier's own details; payments are in Expenses & cash > Supplier payments.
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card } from '../../components/ui';
import { money } from '../../components/erp/common';

export const SUPPLIER_FIELDS = [
  ['name', 'Supplier name', { required: true, wide: true }],
  ['companyName', 'Company name'],
  ['contactPerson', 'Contact person'],
  ['phone', 'Phone', { type: 'tel' }],
  ['phone2', 'Second phone', { type: 'tel' }],
  ['email', 'Email', { type: 'email' }],
  ['city', 'City'],
  ['taxNo', 'Tax no. (NTN / STRN)'],
  ['address', 'Address', { wide: true }],
  ['notes', 'Notes', { wide: true, area: true }],
];

const SupplierForm = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [form, setForm] = useState(id ? null : {});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const errorBox = useRef(null);

  useEffect(() => {
    if (!id) return;
    erp.get(`/parties/suppliers/${id}`).then(r => setForm(r.data)).catch(e => setError(errMsg(e, 'Supplier not found')));
  }, [id]);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const body = Object.fromEntries(SUPPLIER_FIELDS.map(([f]) => [f, (form[f] ?? '') === '' ? (id ? null : undefined) : form[f]]));
      const r = id ? await erp.put(`/parties/suppliers/${id}`, body) : await erp.post('/parties/suppliers', body);
      navigate(`/purchases?tab=suppliers&saved=${encodeURIComponent(`Supplier ${r.data?.name || form.name} saved`)}`);
    } catch (err) {
      setError(errMsg(err));
      setTimeout(() => errorBox.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    } finally { setSaving(false); }
  };

  return (
    <Page title={id ? 'Edit supplier' : 'Add supplier'} subtitle="The supplier's own details. Purchases and payments are kept in their account (open the supplier in the list)."
      actions={<Button variant="ghost" onClick={() => navigate('/purchases?tab=suppliers')}><ArrowLeft size={15} /> Back to suppliers</Button>}>
      {!form && !error && <div style={{ color: 'var(--text-muted)', fontWeight: 700 }}>Loading...</div>}
      {!form && error && <Notice type="error">{error}</Notice>}
      {form && (
        <form data-testid="supplier-form" onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 900 }}>
          {error && <div ref={errorBox} data-testid="supplier-error"><Notice type="error">{error}</Notice></div>}
          <section style={card}>
            {id && (
              <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 16, fontSize: 13, fontWeight: 700, color: 'var(--text-muted)' }}>
                <span>Code: <b style={{ color: 'var(--text-main)' }}>{form.code}</b></span>
                <span>Balance (we owe): <b style={{ color: 'var(--text-main)' }}>Rs {money(form.balance)}</b></span>
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
              {SUPPLIER_FIELDS.map(([f, label, o = {}]) => (
                <div key={f} style={o.wide ? { gridColumn: '1 / -1' } : undefined}>
                  <Field label={o.required ? `${label} *` : label}>
                    {o.area
                      ? <textarea aria-label={label} rows={3} style={{ ...inputStyle, resize: 'vertical' }} value={form[f] || ''} onChange={e => setForm({ ...form, [f]: e.target.value })} />
                      : <input aria-label={label} required={!!o.required} type={o.type || 'text'} style={inputStyle} value={form[f] || ''} onChange={e => setForm({ ...form, [f]: e.target.value })} />}
                  </Field>
                </div>
              ))}
            </div>
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button type="button" variant="ghost" onClick={() => navigate('/purchases?tab=suppliers')}>Cancel</Button>
            {can('supplier.manage') && <Button type="submit" data-testid="supplier-save" disabled={saving}>{saving ? 'Saving...' : 'Save supplier'}</Button>}
          </div>
        </form>
      )}
    </Page>
  );
};

export default SupplierForm;
