import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Warehouse as WarehouseIcon, Plus, Pencil, Crown, Hash, ArrowLeft, Users, UserPlus } from 'lucide-react';
import { warehousesAPI } from '../api';
import { useAuth } from '../context/AuthContext';
import { Page, Button, Field, Badge, Notice, inputStyle, card, errMsg } from '../components/ui';

// Every warehouse is set up the same way (owner decision): it buys, sells retail and wholesale, and never
// sells stock it does not have. There are no shop / head-office types to pick.
const EMPTY = { code: '', name: '', type: 'warehouse', city: '', address: '', phone: '' };
const DOC_LABEL = { RS: 'Retail sale', WS: 'Wholesale invoice', QT: 'Quotation', SO: 'Sale order', PO: 'Purchase order', GRN: 'Goods receipt',
  PB: 'Purchase bill', PR: 'Purchase return', SR: 'Sale return', RCV: 'Customer receipt', PAY: 'Supplier payment', TRF: 'Transfer',
  GPO: 'Gate pass out', GPI: 'Gate pass in', ADJ: 'Adjustment', CNT: 'Stock count', EXP: 'Expense' };

const Warehouses = () => {
  const { can, refreshAccess } = useAuth();
  const { wid } = useParams(); // /warehouses/new or /warehouses/:wid = the form on its own page
  const navigate = useNavigate();
  const [list, setList] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | warehouse detail
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState(() => new URLSearchParams(window.location.search).get('saved') || '');

  const load = () => warehousesAPI.getAll().then(r => setList(r.data)).catch(e => setError(errMsg(e)));
  useEffect(() => { load(); }, []);

  const openNew = () => navigate('/warehouses/new');
  useEffect(() => {
    if (!wid) { setEditing(null); return; }
    if (wid === 'new') { setForm(EMPTY); setError(''); setEditing('new'); } else openForm(wid);
  }, [wid]); // eslint-disable-line react-hooks/exhaustive-deps
  const openEdit = (w) => navigate(`/warehouses/${w.id}`);
  const openForm = async (id) => {
    setError('');
    try {
      const r = await warehousesAPI.get(id);
      setForm({ ...EMPTY, ...r.data, headUserId: r.data.headUserId || '' });
      setEditing(r.data);
    } catch (e) { setError(errMsg(e)); }
  };

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const payload = { code: form.code, name: form.name, ...(editing === 'new' ? { type: 'warehouse' } : {}), city: form.city, address: form.address, phone: form.phone,
      canSell: true, canPurchase: true, saleRetail: true, saleWholesale: true, allowNegativeStock: false };
    try {
      if (editing === 'new') {
        // A new warehouse opens again at once so its staff, head and number series can be set up.
        const r = await warehousesAPI.create(payload);
        await refreshAccess();
        load();
        const text = `Warehouse ${form.name} created. Now add its staff and pick its head.`;
        setMsg(text); // the page may open fresh, so the message also rides in the address
        navigate(`/warehouses/${r.data.id}?saved=${encodeURIComponent(text)}`);
        return;
      }
      await warehousesAPI.update(editing.id, { ...payload, headUserId: form.headUserId || null });
      navigate(`/warehouses?saved=${encodeURIComponent(`Warehouse ${form.name} saved`)}`);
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

  if (wid) {
    return (
      <Page title={isNew ? 'Add warehouse' : `Edit ${editing?.name || 'warehouse'}`} subtitle="Code, name, address, head, staff and document number series."
        actions={<Button variant="ghost" onClick={() => navigate('/warehouses')}><ArrowLeft size={15} /> Back to warehouses</Button>}>
        {!editing && (error ? <Notice type="error">{error}</Notice> : <div>Loading...</div>)}
        {editing && msg && <div style={{ marginBottom: 12, maxWidth: 860 }}><Notice type="success">{msg}</Notice></div>}
        {editing && (
        <form data-testid="warehouse-form" onSubmit={save} style={{ ...card, display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 860 }}>
          {error && <Notice type="error">{error}</Notice>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <Field label="Code" hint={isNew ? 'Used in document numbers, e.g. LHR1' : 'Changing it affects new documents only'}>
              <input required maxLength={10} style={inputStyle} value={form.code} onChange={set('code')} />
            </Field>
            <Field label="Name"><input required style={inputStyle} value={form.name} onChange={set('name')} /></Field>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <Field label="City"><input style={inputStyle} value={form.city || ''} onChange={set('city')} /></Field>
            <Field label="Phone"><input style={inputStyle} value={form.phone || ''} onChange={set('phone')} /></Field>
          </div>
          <Field label="Address"><input style={inputStyle} value={form.address || ''} onChange={set('address')} /></Field>
          <div data-testid="warehouse-setup-note" style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>
            This warehouse can buy, sell (retail and wholesale), transfer stock and keep its own cash. Stock can never go below zero.
          </div>

          {!isNew && (
            <Field label="Warehouse head (main person)" hint="The head can manage the staff below them in this warehouse. Only staff with a role here are listed.">
              <select style={inputStyle} value={form.headUserId || ''} onChange={set('headUserId')}>
                <option value="">— Not set —</option>
                {heads.map(s => <option key={s.id} value={s.User.id}>{s.User.name} ({s.Role.name})</option>)}
              </select>
            </Field>
          )}

          {!isNew && (
            <div data-testid="warehouse-staff">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', display: 'flex', gap: 6, alignItems: 'center' }}>
                  <Users size={13} /> Staff of this warehouse ({editing.staff.length})
                </div>
                {can('user.create') && <Button type="button" variant="ghost" data-testid="warehouse-add-staff" onClick={() => navigate(`/users/new?warehouse=${editing.id}`)}><UserPlus size={14} /> Add staff</Button>}
              </div>
              {editing.staff.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>No staff yet. Add the people who will work here (manager, cashier, store keeper...), then pick the head above.</div>
              ) : (
                <div style={{ border: '1px solid var(--border-main)', borderRadius: 12, maxHeight: 220, overflowY: 'auto' }}>
                  {editing.staff.map(s => (
                    <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '7px 10px', borderBottom: '1px solid var(--border-main)', fontSize: 13 }}>
                      <span style={{ fontWeight: 700, color: 'var(--text-main)' }}>{s.User?.name}{s.User?.isActive === false ? ' (inactive)' : ''}</span>
                      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <span style={{ color: 'var(--text-muted)' }}>{s.Role?.name}</span>
                        {can('user.view') && s.User?.id && <Button type="button" variant="ghost" style={{ padding: '3px 8px' }} onClick={() => navigate(`/users/${s.User.id}`)}>Open</Button>}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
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
            <Button type="button" variant="ghost" onClick={() => navigate('/warehouses')}>Cancel</Button>
            <Button type="submit" data-testid="warehouse-save">Save warehouse</Button>
          </div>
        </form>
        )}
      </Page>
    );
  }

  return (
    <Page title="Warehouses" subtitle="Each warehouse keeps its own stock, sales, purchases, cash and staff."
      actions={can('warehouse.manage') && <Button onClick={openNew}><Plus size={16} /> Add warehouse</Button>}>
      {msg && <div style={{ marginBottom: 16 }}><Notice type="success">{msg}</Notice></div>}
      {error && <div style={{ marginBottom: 16 }}><Notice type="error">{error}</Notice></div>}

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
