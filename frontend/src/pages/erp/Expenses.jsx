// Expenses: list with date / head / status filters and the total for the period (/expenses),
// expense heads such as Medical or Lunch (/expenses?tab=heads) and a new expense on its own page (/expenses/new).
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Plus, Pencil, Trash2, Check, X } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card } from '../../components/ui';
import { Table, Tabs, useLoad, money, dateFmt, Status, NeedWarehouse, localDay, useUrlTab } from '../../components/erp/common';

const monthStart = (d = new Date()) => localDay(new Date(d.getFullYear(), d.getMonth(), 1));
const PRESETS = [
  ['Today', () => [localDay(), localDay()]],
  ['This month', () => [monthStart(), localDay()]],
  ['Last month', () => { const n = new Date(); const s = new Date(n.getFullYear(), n.getMonth() - 1, 1); const e = new Date(n.getFullYear(), n.getMonth(), 0); return [localDay(s), localDay(e)]; }],
  ['This year', () => [localDay(new Date(new Date().getFullYear(), 0, 1)), localDay()]],
];

const Tile = ({ label, value, tone, testId }) => (
  <div data-testid={testId} style={{ ...card, padding: '14px 18px', minWidth: 170, flex: '1 1 170px' }}>
    <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{label}</div>
    <div style={{ fontSize: 22, fontWeight: 900, color: tone || 'var(--text-main)', marginTop: 4 }}>{value}</div>
  </div>
);

// ---------- heads ----------
const Heads = () => {
  const { can } = useAuth();
  const manage = can('expense.approve');
  const heads = useLoad(() => erp.get('/cash/expense-categories').then(r => r.data));
  const [name, setName] = useState('');
  const [edit, setEdit] = useState(null); // { id, name }
  const [msg, setMsg] = useState(null);
  const run = async (fn, text) => { setMsg(null); try { await fn(); setMsg({ type: 'success', text }); heads.reload(); return true; } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); return false; } };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 760 }}>
      {msg && <Notice type={msg.type}>{msg.text}</Notice>}
      {manage && (
        <form data-testid="head-add" onSubmit={async e => { e.preventDefault(); if (await run(() => erp.post('/cash/expense-categories', { name }), `Expense head "${name.trim()}" added`)) setName(''); }}
          style={{ ...card, padding: 16, display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 260px' }}><Field label="New expense head"><input aria-label="New expense head" style={inputStyle} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Medical, Lunch, Fuel, Electricity" /></Field></div>
          <Button type="submit" disabled={!name.trim()}><Plus size={15} /> Add head</Button>
        </form>
      )}
      <Table rows={heads.data || []} empty={heads.loading ? 'Loading...' : 'No expense heads yet'} columns={[
        { label: 'Expense head', render: h => (edit?.id === h.id
          ? <input aria-label="Head name" autoFocus style={{ ...inputStyle, padding: 7, maxWidth: 280 }} value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} />
          : <b>{h.name}</b>) },
        { label: '', render: h => manage && !h.isSystem && (edit?.id === h.id ? (
          <div style={{ display: 'flex', gap: 6 }}>
            <Button style={{ padding: '5px 10px' }} aria-label="Save name" onClick={async () => { if (await run(() => erp.put(`/cash/expense-categories/${h.id}`, { name: edit.name }), 'Expense head renamed')) setEdit(null); }}><Check size={14} /></Button>
            <Button variant="ghost" style={{ padding: '5px 10px' }} aria-label="Cancel" onClick={() => setEdit(null)}><X size={14} /></Button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 6 }}>
            <Button variant="ghost" style={{ padding: '5px 10px' }} aria-label={`Rename ${h.name}`} onClick={() => setEdit({ id: h.id, name: h.name })}><Pencil size={13} /></Button>
            <Button variant="danger" style={{ padding: '5px 10px' }} aria-label={`Remove ${h.name}`} onClick={() => run(() => erp.delete(`/cash/expense-categories/${h.id}`), `Expense head "${h.name}" removed`)}><Trash2 size={13} /></Button>
          </div>
        )) },
      ]} />
    </div>
  );
};

// ---------- list ----------
const List = () => {
  const { can } = useAuth();
  const [f, setF] = useState(() => ({ from: monthStart(), to: localDay(), categoryId: '', status: '' }));
  const [msg, setMsg] = useState(() => { const t = new URLSearchParams(window.location.search).get('saved'); return t ? { type: 'success', text: t } : null; });
  const heads = useLoad(() => erp.get('/cash/expense-categories').then(r => r.data));
  const q = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
  const list = useLoad(() => erp.get('/cash/expenses', q).then(r => r.data), [f.from, f.to, f.categoryId, f.status]);
  const sum = useLoad(() => erp.get('/cash/expenses/summary', q).then(r => r.data), [f.from, f.to, f.categoryId, f.status]);
  const pay = async (r) => {
    setMsg(null);
    try { await erp.post(`/cash/expenses/${r.id}/pay`, {}); setMsg({ type: 'success', text: `Expense ${r.docNo} paid` }); list.reload(); sum.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  const s = sum.data;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div data-testid="exp-filters" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="From"><input aria-label="From date" type="date" style={{ ...inputStyle, width: 160 }} value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="To"><input aria-label="To date" type="date" style={{ ...inputStyle, width: 160 }} value={f.to} onChange={e => setF({ ...f, to: e.target.value })} /></Field>
        <Field label="Head">
          <select aria-label="Expense head filter" style={{ ...inputStyle, width: 190 }} value={f.categoryId} onChange={e => setF({ ...f, categoryId: e.target.value })}>
            <option value="">All heads</option>{(heads.data || []).map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
        </Field>
        <Field label="Status">
          <select aria-label="Status filter" style={{ ...inputStyle, width: 170 }} value={f.status} onChange={e => setF({ ...f, status: e.target.value })}>
            <option value="">Paid + waiting</option><option value="approved">Paid</option><option value="pending">Waiting approval</option><option value="rejected">Rejected</option>
          </select>
        </Field>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {PRESETS.map(([l, fn]) => <Button key={l} variant="ghost" style={{ padding: '9px 12px' }} onClick={() => { const [from, to] = fn(); setF({ ...f, from, to }); }}>{l}</Button>)}
        </div>
      </div>
      {msg && <Notice type={msg.type}>{msg.text}</Notice>}
      {s && (
        <>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <Tile testId="exp-total" label={`Total ${f.from ? dateFmt(f.from) : ''} – ${f.to ? dateFmt(f.to) : ''}`} value={`Rs ${money(s.total)}`} />
            <Tile label="Paid" value={`Rs ${money(s.paid)}`} tone="#15803d" />
            <Tile label="Waiting approval" value={`Rs ${money(s.pending)}`} tone={Number(s.pending) ? '#b45309' : undefined} />
            <Tile label="Expenses" value={s.count} />
          </div>
          {s.byHead.length > 0 && (
            <div data-testid="exp-by-head" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {s.byHead.map(h => (
                <button key={h.categoryId || h.name} type="button" onClick={() => setF({ ...f, categoryId: h.categoryId || '' })}
                  style={{ border: '1px solid var(--border-main)', background: f.categoryId === h.categoryId ? 'rgba(var(--theme-primary-rgb),0.1)' : 'var(--bg-surface)', borderRadius: 999, padding: '6px 12px', fontWeight: 700, fontSize: 12.5, color: 'var(--text-main)', cursor: 'pointer' }}>
                  {h.name}: <b>Rs {money(h.amount)}</b> <span style={{ color: 'var(--text-muted)' }}>({h.count})</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <Table rows={list.data || []} empty={list.loading ? 'Loading...' : 'No expenses in this period'} columns={[
        { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateFmt(r.date) }, { label: 'WH', render: r => r.Warehouse?.code },
        { label: 'Head', render: r => <b>{r.ExpenseCategory?.name || r.category}</b> },
        { label: 'Details', key: 'description', wrap: true }, { label: 'Amount', align: 'right', render: r => <b>{money(Number(r.amount) + Number(r.taxAmount || 0))}</b> },
        { label: 'Paid from', render: r => r.CashAccount?.name || '—' }, { label: 'By', render: r => r.User?.name || '' },
        { label: 'Status', render: r => <Status value={r.status === 'approved' ? 'paid' : r.status} /> },
        { label: '', render: r => r.status === 'pending' && can('expense.approve') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => pay(r)}>Pay</Button> },
      ]} />
    </div>
  );
};

// ---------- new expense ----------
export const ExpenseNew = () => {
  const navigate = useNavigate();
  const { can, warehouseId } = useAuth();
  const heads = useLoad(() => erp.get('/cash/expense-categories').then(r => r.data));
  const accounts = useLoad(() => (can('cash.view') ? erp.get('/cash/accounts').then(r => r.data) : Promise.resolve([])));
  const [form, setForm] = useState({ categoryId: '', amount: '', date: localDay(), cashAccountId: '', description: '' });
  const [newHead, setNewHead] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const errorBox = useRef(null);
  const mine = (accounts.data || []).filter(a => a.warehouseId === warehouseId && a.isActive !== false);
  // Start on the branch's cash in hand, so the list never shows "Cash in hand" twice.
  useEffect(() => {
    if (!form.cashAccountId && mine.length) setForm(f => ({ ...f, cashAccountId: (mine.find(a => a.type === 'cash') || mine[0]).id }));
  }, [mine.length, warehouseId]); // eslint-disable-line react-hooks/exhaustive-deps
  const fail = (m) => { setError(m); setTimeout(() => errorBox.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); };

  const addHead = async () => {
    try {
      const r = await erp.post('/cash/expense-categories', { name: newHead });
      await heads.reload();
      setForm(fm => ({ ...fm, categoryId: r.data.id }));
      setNewHead(null);
    } catch (e) { fail(errMsg(e)); }
  };
  const save = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.categoryId) return fail('Select the expense head');
    if (!(Number(form.amount) > 0)) return fail('Enter the amount');
    setSaving(true);
    try {
      const r = await erp.post('/cash/expenses', { ...form, amount: Number(form.amount), cashAccountId: form.cashAccountId || undefined });
      const text = r.data.status === 'approved' ? `Expense ${r.data.docNo} saved and paid` : `Expense ${r.data.docNo} saved; it waits for approval before it is paid`;
      navigate(`/expenses?saved=${encodeURIComponent(text)}`);
    } catch (err) { fail(errMsg(err)); } finally { setSaving(false); }
  };

  return (
    <Page title="Add expense" subtitle="Pick the head, write the amount. Above your limit it waits for approval; it is paid from the account you choose."
      actions={<Button variant="ghost" onClick={() => navigate('/expenses')}><ArrowLeft size={15} /> Back to expenses</Button>}>
      <NeedWarehouse>
        <form data-testid="expense-form" onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 820 }}>
          {error && <div ref={errorBox} data-testid="expense-error"><Notice type="error">{error}</Notice></div>}
          <section style={card}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 14 }}>
              <Field as="div" label="Expense head *">
                {newHead === null ? (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select aria-label="Expense head" style={inputStyle} value={form.categoryId} onChange={e => setForm({ ...form, categoryId: e.target.value })}>
                      <option value="">— Select —</option>{(heads.data || []).map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
                    </select>
                    {can('expense.approve') && <Button type="button" variant="ghost" style={{ padding: '0 12px', whiteSpace: 'nowrap' }} onClick={() => setNewHead('')}><Plus size={14} /> New</Button>}
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input aria-label="New head name" autoFocus style={inputStyle} value={newHead} placeholder="e.g. Medical" onChange={e => setNewHead(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addHead(); } }} />
                    <Button type="button" style={{ padding: '0 12px' }} onClick={addHead}>Add</Button>
                    <Button type="button" variant="ghost" style={{ padding: '0 12px' }} onClick={() => setNewHead(null)}>Cancel</Button>
                  </div>
                )}
              </Field>
              <Field label="Amount (Rs) *"><input aria-label="Amount" type="number" min="0" step="0.01" style={inputStyle} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></Field>
              <Field label="Date"><input aria-label="Expense date" type="date" style={inputStyle} value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></Field>
              <Field label="Paid from">
                <select aria-label="Paid from" style={inputStyle} value={form.cashAccountId} onChange={e => setForm({ ...form, cashAccountId: e.target.value })}>
                  {/* Empty = the branch's cash in hand; shown only when the accounts list cannot be read. */}
                  {!mine.length && <option value="">Cash in hand</option>}
                  {mine.map(a => <option key={a.id} value={a.id}>{`${a.name}${a.type === 'cash' ? '' : ' (bank)'}${a.Warehouse?.code ? ` · ${a.Warehouse.code}` : ''}`}</option>)}
                </select>
              </Field>
              <div style={{ gridColumn: '1 / -1' }}><Field label="Details"><textarea aria-label="Details" rows={2} style={{ ...inputStyle, resize: 'vertical' }} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="What was it for" /></Field></div>
            </div>
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button type="button" variant="ghost" onClick={() => navigate('/expenses')}>Cancel</Button>
            <Button type="submit" data-testid="expense-save" disabled={saving}>{saving ? 'Saving...' : 'Save expense'}</Button>
          </div>
        </form>
      </NeedWarehouse>
    </Page>
  );
};

const Expenses = () => {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useUrlTab('list', ['list', 'heads']);
  return (
    <Page title="Expenses" subtitle="Every expense with its head. Pick the dates to see how much was spent in that time."
      actions={can('expense.create') && <NeedWarehouse><Button data-testid="add-expense" onClick={() => navigate('/expenses/new')}><Plus size={15} /> Add expense</Button></NeedWarehouse>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'list', label: 'Expense list' }, { key: 'heads', label: 'Expense heads' }]} />
      {tab === 'list' ? <List /> : <Heads />}
    </Page>
  );
};

export default Expenses;
