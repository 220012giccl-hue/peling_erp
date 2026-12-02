// Quick add of a customer from a sale, quotation or order when the search does not find them.
// The server still checks customer.manage and customer.creditLimit.edit.
import React, { useEffect, useState } from 'react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Button, Field, Modal, Notice, inputStyle, errMsg } from '../ui';

const empty = { name: '', phone: '', shopName: '', city: '', creditLimit: '', creditDays: '' };

const NewCustomerModal = ({ open, defaultName = '', saleType = 'wholesale', title = 'New customer', extra = {}, onClose, onCreated }) => {
  const { can } = useAuth();
  const [form, setForm] = useState(empty);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  useEffect(() => {
    if (open) { setForm({ ...empty, name: defaultName }); setError(''); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { setError('Customer name is required'); return; }
    setSaving(true);
    setError('');
    try {
      const { creditLimit, creditDays, ...fields } = form;
      const r = await erp.post('/parties/customers', {
        ...fields, ...extra, name: form.name.trim(), customerType: saleType, priceType: saleType,
        ...(can('customer.creditLimit.edit') ? { creditLimit: Number(creditLimit || 0), creditDays: Number(creditDays || 0) } : {}),
      });
      onCreated({ ...r.data, balance: 0 });
    } catch (err) { setError(errMsg(err)); } finally { setSaving(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title={title} width={520}>
      <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {error && <Notice type="error">{error}</Notice>}
        <Field label="Name"><input required autoFocus style={inputStyle} value={form.name} onChange={set('name')} /></Field>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Field label="Phone"><input style={inputStyle} value={form.phone} onChange={set('phone')} /></Field>
          <Field label="City"><input style={inputStyle} value={form.city} onChange={set('city')} /></Field>
        </div>
        <Field label="Shop name"><input style={inputStyle} value={form.shopName} onChange={set('shopName')} /></Field>
        {can('customer.creditLimit.edit') && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Field label="Credit limit" hint="0 = credit goes for approval"><input type="number" min="0" style={inputStyle} value={form.creditLimit} onChange={set('creditLimit')} /></Field>
            <Field label="Credit days"><input type="number" min="0" style={inputStyle} value={form.creditDays} onChange={set('creditDays')} /></Field>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save customer'}</Button>
        </div>
      </form>
    </Modal>
  );
};

export default NewCustomerModal;
