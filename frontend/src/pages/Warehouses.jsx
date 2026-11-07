import React, { useEffect, useState } from 'react';
import { Warehouse as WarehouseIcon, Plus, Pencil, Crown, Hash } from 'lucide-react';
import { warehousesAPI } from '../api';
import { useAuth } from '../context/AuthContext';
import { Page, Button, Field, Badge, Modal, Notice, inputStyle, card, errMsg } from '../components/ui';

const EMPTY = { code: '', name: '', type: 'both', city: '', address: '', phone: '', isHeadOffice: false,
  saleRetail: true, saleWholesale: true, allowNegativeStock: false };
const TYPE_LABEL = { warehouse: 'Store only', shop: 'Shop', both: 'Store + Shop' };
const DOC_LABEL = { RS: 'Retail sale', WS: 'Wholesale invoice', QT: 'Quotation', SO: 'Sale order', PO: 'Purchase order', GRN: 'Goods receipt',
  PB: 'Purchase bill', PR: 'Purchase return', SR: 'Sale return', RCV: 'Customer receipt', PAY: 'Supplier payment', TRF: 'Transfer',
  GPO: 'Gate pass out', GPI: 'Gate pass in', ADJ: 'Adjustment', CNT: 'Stock count', EXP: 'Expense' };

const Warehouses = () => {
  const { can, refreshAccess } = useAuth();
  const [list, setList] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | warehouse detail
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  const load = () => warehousesAPI.getAll().then(r => setList(r.data)).catch(e => setError(errMsg(e)));
  useEffect(() => { load(); }, []);

  const openNew = () => { setForm(EMPTY); setError(''); setEditing('new'); };
  const openEdit = async (w) => {
    setError('');
    try {
      const r = await warehousesAPI.get(w.id);
      setForm({ ...EMPTY, ...r.data, headUserId: r.data.headUserId || '' });
      setEditing(r.data);
    } catch (e) { setError(errMsg(e)); }
  };

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const payload = { code: form.code, name: form.name, type: form.type, city: form.city, address: form.address, phone: form.phone,
      isHeadOffice: form.isHeadOffice, saleRetail: form.saleRetail, saleWholesale: form.saleWholesale, allowNegativeStock: form.allowNegativeStock };
    try {
      if (editing === 'new') await warehousesAPI.create(payload);
      else await warehousesAPI.update(editing.id, { ...payload, headUserId: form.headUserId || null });
      setEditing(null);
      setMsg('Saved');
      load();
      refreshAccess();
    } catch (err) { setError(errMsg(err)); }
  };

  const toggleActive = async (w) => {
    try { await warehousesAPI.setStatus(w.id, !w.isActive); load(); }
    catch (e) { setError(errMsg(e)); }
  };

  const saveSequence = async (seq, changes) => {
    try {
      const r = await warehousesAPI.updateSequence(editing.id, seq.docType, changes);
      setEditing({ ...editing, DocSequences: editing.DocSequences.map(s => s.docType === seq.docType ? r.data : s) });
    } catch (e) { setError(errMsg(e)); }
  };

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const isNew = editing === 'new';
  const heads = !isNew && editing ? editing.staff.filter(s => s.User?.isActive) : [];

  return (
    <Page title="Warehouses & Branches" subtitle="Each warehouse keeps its own stock, sales, cash and staff."
      actions={can('warehouse.manage') && <Button onClick={openNew}><Plus size={16} /> Add warehouse</Button>}>
      {msg && <div style={{ marginBottom: 16 }}><Notice type="success">{msg}</Notice></div>}
      {error && !editing && <div style={{ marginBottom: 16 }}><Notice type="error">{error}</Notice></div>}

      <div data-tour="wh-list" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 20 }}>
        {list.map(w => (
          <div key={w.id} style={{ ...card, opacity: w.isActive ? 1 : 0.6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 14 }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <div style={{ width: 44, height: 44, borderRadius: 12, background: 'rgba(var(--theme-primary-rgb),0.1)', color: 'var(--theme-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <WarehouseIcon size={20} />
                </div>
                <div>
                  <div style={{ fontWeight: 900, fontSize: 17, color: 'var(--text-main)' }}>{w.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 700 }}>{w.code} · {w.city || '—'}</div>
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
                {w.isHeadOffice && <Badge bg="#fef3c7" color="#b45309">Head office</Badge>}
                <Badge>{TYPE_LABEL[w.type]}</Badge>
                {!w.isActive && <Badge bg="#fee2e2" color="#b91c1c">Inactive</Badge>}
              </div>
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 16 }}>
              <Crown size={14} /> Head: <b style={{ color: 'var(--text-main)' }}>{w.Head?.name || 'Not set'}</b>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {can('warehouse.edit') && <Button variant="ghost" onClick={() => openEdit(w)}><Pencil size={14} /> Edit</Button>}
              {can('warehouse.manage') && (
                <Button variant={w.isActive ? 'danger' : 'success'} onClick={() => toggleActive(w)}>{w.isActive ? 'Deactivate' : 'Activate'}</Button>
              )}
            </div>
          </div>
        ))}
      </div>

      <Modal open={!!editing} onClose={() => setEditing(null)} title={isNew ? 'Add warehouse' : `Edit ${editing?.name || ''}`} width={680}>
        <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {error && <Notice type="error">{error}</Notice>}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12 }}>
            <Field label="Code" hint={isNew ? 'Used in document numbers, e.g. LHR1' : 'Changing it affects new documents only'}>
              <input required maxLength={10} style={inputStyle} value={form.code} onChange={set('code')} />
            </Field>
            <Field label="Name"><input required style={inputStyle} value={form.name} onChange={set('name')} /></Field>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <Field label="Type">
              <select style={inputStyle} value={form.type} onChange={set('type')}>
                {Object.entries(TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            <Field label="City"><input style={inputStyle} value={form.city || ''} onChange={set('city')} /></Field>
            <Field label="Phone"><input style={inputStyle} value={form.phone || ''} onChange={set('phone')} /></Field>
          </div>
          <Field label="Address"><input style={inputStyle} value={form.address || ''} onChange={set('address')} /></Field>
          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', fontWeight: 700, fontSize: 14, color: 'var(--text-main)' }}>
            {[['saleRetail', 'Retail sale'], ['saleWholesale', 'Wholesale sale'], ['isHeadOffice', 'Head office'], ['allowNegativeStock', 'Allow negative stock']].map(([k, l]) => (
              <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!form[k]} onChange={set(k)} /> {l}</label>
            ))}
          </div>

          {!isNew && (
            <Field label="Warehouse head (main person)" hint="The head can manage the staff below them in this warehouse. Only staff with a role here are listed.">
              <select style={inputStyle} value={form.headUserId || ''} onChange={set('headUserId')}>
                <option value="">— Not set —</option>
                {heads.map(s => <option key={s.id} value={s.User.id}>{s.User.name} ({s.Role.name})</option>)}
              </select>
            </Field>
          )}

          {!isNew && editing?.DocSequences?.length > 0 && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 8, display: 'flex', gap: 6, alignItems: 'center' }}>
                <Hash size={13} /> Document number series
              </div>
              <div style={{ border: '1px solid var(--border-main)', borderRadius: 12, maxHeight: 220, overflowY: 'auto' }}>
                {editing.DocSequences.map(s => (
                  <SequenceRow key={s.docType} seq={s} label={DOC_LABEL[s.docType] || s.docType} onSave={saveSequence} />
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </Modal>
    </Page>
  );
};

const SequenceRow = ({ seq, label, onSave }) => {
  const [prefix, setPrefix] = useState(seq.prefix);
  const [nextNo, setNextNo] = useState(seq.nextNo);
  const dirty = prefix !== seq.prefix || Number(nextNo) !== seq.nextNo;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1.2fr 0.8fr auto', gap: 8, alignItems: 'center', padding: '6px 10px', borderBottom: '1px solid var(--border-main)', fontSize: 13 }}>
      <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>{label}</span>
      <input style={{ ...inputStyle, padding: '6px 8px' }} value={prefix} onChange={e => setPrefix(e.target.value)} />
      <input type="number" min={seq.nextNo} style={{ ...inputStyle, padding: '6px 8px' }} value={nextNo} onChange={e => setNextNo(e.target.value)} />
      <Button type="button" variant="ghost" disabled={!dirty} style={{ padding: '6px 10px' }}
        onClick={() => onSave(seq, { prefix, nextNo: Number(nextNo) })}>Save</Button>
    </div>
  );
};

export default Warehouses;
