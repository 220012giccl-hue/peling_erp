// Shopkeeper delivery passes: goods go out on a priced pass during the day, then selected passes become one invoice.
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Printer, ArrowLeft, Eye } from 'lucide-react';
import { erp } from '../../api';
import { useGateCheck } from '../../utils/gateCheck';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, card, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, qtyFmt, dateFmt, dateTimeFmt, localDay, Status, ApprovalPrompt, approvalKey, printPage, viewPage, NeedWarehouse } from '../../components/erp/common';
import LineEditor, { linesPayload } from '../../components/erp/LineEditor';
import NewCustomerModal from '../../components/erp/NewCustomerModal';

const ACTIONS = { created: 'Created', edited: 'Edited', returned: 'Returned', cancelled: 'Cancelled', billed: 'Billed', bill_cancelled: 'Bill cancelled' };
const passState = (p) => (p.billedInvoiceId ? 'invoiced' : p.status);
const printPass = (id) => printPage(`/print/gatepass/${id}`);
const changeText = (changes) => (changes || []).map(c => `${c.item}: ${qtyFmt(c.from)} → ${qtyFmt(c.to)} ${c.unit || ''}`).join(', ');
const small = { padding: '5px 10px' };
const number = { ...inputStyle, padding: 6, width: 100 };

const useApproval = () => {
  const [pending, setPending] = useState(null);
  const catchApproval = (e) => {
    if (e.response?.status === 409 && e.response.data?.code === 'NEEDS_APPROVAL') { setPending(e.response.data); return true; }
    return false;
  };
  return { pending, setPending, catchApproval };
};

// asPage: shown on /delivery-passes/new instead of a window.
const NewPass = ({ shopkeepers, onClose, onDone, onShopkeeperAdded, asPage = false }) => {
  const { can } = useAuth();
  const [customerId, setCustomerId] = useState('');
  const [adding, setAdding] = useState(false);
  const [lines, setLines] = useState([]);
  const [vehicleNo, setVehicleNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [priced, setPriced] = useState(null);
  const [msg, setMsg] = useState(null);
  const [saving, setSaving] = useState(false);
  const { pending, setPending, catchApproval } = useApproval();
  const items = linesPayload(lines).map(({ variantId, unitId, qty }) => ({ variantId, unitId, qty }));

  useEffect(() => {
    setPriced(null);
    if (!customerId || !items.length) return undefined;
    const t = setTimeout(() => {
      erp.post('/delivery-passes/preview', { customerId, items }).then((r) => { setPriced(r.data); setMsg(null); }).catch(e => setMsg({ type: 'error', text: errMsg(e) }));
    }, 300);
    return () => clearTimeout(t);
  }, [customerId, JSON.stringify(items)]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (print, approvals = {}) => {
    setSaving(true); setMsg(null);
    try {
      const r = await erp.post('/delivery-passes', { customerId, items, vehicleNo, remarks, approvals });
      if (print) printPass(r.data.id);
      onDone(`Pass ${r.data.docNo} issued for ${money(r.data.totalAmount)}`);
    } catch (e) { if (!catchApproval(e)) setMsg({ type: 'error', text: errMsg(e) }); } finally { setSaving(false); }
  };

  return (
    <PassWrap asPage={asPage} onClose={onClose}>
      <div data-testid="new-pass" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {msg && <Notice type={msg.type}>{msg.text}</Notice>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
          <Field label="Shopkeeper">
            <select aria-label="Shopkeeper" style={inputStyle} value={customerId} onChange={e => setCustomerId(e.target.value)}>
              <option value="">Select</option>{shopkeepers.map(s => <option key={s.id} value={s.id}>{s.name}{s.shopName ? ` · ${s.shopName}` : ''}</option>)}
            </select>
            {can('customer.manage') && <div style={{ marginTop: 6 }}><Button type="button" variant="ghost" style={small} onClick={() => setAdding(true)}><Plus size={13} /> New shopkeeper</Button></div>}
          </Field>
          <Field label="Vehicle (optional)"><input style={inputStyle} value={vehicleNo} onChange={e => setVehicleNo(e.target.value)} /></Field>
        </div>
        {!shopkeepers.length && <Notice type="warn">No customer is marked as a Daily billing shopkeeper. Open the customer and turn it on.</Notice>}
        <LineEditor lines={lines} onChange={setLines} showRate={false} unitKey="isWholesaleDefault" priced={priced?.lines || []} />
        <Field label="Remarks (optional)"><input style={inputStyle} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <b data-testid="pass-total" style={{ fontSize: 18, color: 'var(--text-main)' }}>Pass total: {priced ? money(priced.total) : '—'}</b>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="ghost" disabled={!priced || saving} onClick={() => save(false)}>Issue pass</Button>
            <Button disabled={!priced || saving} onClick={() => save(true)}><Printer size={15} /> Issue and print</Button>
          </div>
        </div>
      </div>
      <NewCustomerModal open={adding} title="New shopkeeper" extra={{ isDailyBilling: true }} onClose={() => setAdding(false)} onCreated={async (c) => { await onShopkeeperAdded(); setCustomerId(c.id); setAdding(false); }} />
      <ApprovalPrompt pending={pending} onClose={() => setPending(null)} onRetry={(p) => { setPending(null); save(false, { credit: p.approvalId }); }} />
    </PassWrap>
  );
};

const PassWrap = ({ asPage, onClose, children }) => (asPage
  ? <div style={{ ...card, maxWidth: 1000 }}>{children}</div>
  : <Modal open onClose={onClose} title="New gate pass" width={860}>{children}</Modal>);

// New shopkeeper pass on its own page: /delivery-passes/new
export const NewPassPage = () => {
  const navigate = useNavigate();
  const shopkeepers = useLoad(() => erp.get('/delivery-passes/shopkeepers').then(r => r.data));
  return (
    <Page title="New shopkeeper pass" subtitle="Goods go out on a priced pass now; selected passes become one invoice later."
      actions={<Button variant="ghost" onClick={() => navigate('/delivery-passes')}><ArrowLeft size={15} /> Back to passes</Button>}>
      <NeedWarehouse>
        <NewPass asPage shopkeepers={shopkeepers.data || []} onShopkeeperAdded={shopkeepers.reload} onClose={() => navigate('/delivery-passes')}
          onDone={(text) => navigate(`/delivery-passes?saved=${encodeURIComponent(text)}`)} />
      </NeedWarehouse>
    </Page>
  );
};

const PassDetail = ({ id, onClose, onChanged }) => {
  const { can } = useAuth();
  const d = useLoad(() => erp.get(`/delivery-passes/${id}`).then(r => r.data), [id]);
  const [qty, setQty] = useState({});
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState(null);
  const [saving, setSaving] = useState(false);
  const { pending, setPending, catchApproval } = useApproval();
  const p = d.data;
  const editable = p && !p.billedInvoiceId && p.status !== 'cancelled' && can('deliverypass.create');
  const changed = p ? p.Items.filter(i => qty[i.id] !== undefined && qty[i.id] !== '' && Number(qty[i.id]) !== Number(i.qty)) : [];
  const afterTotal = p ? p.Items.reduce((a, i) => a + (qty[i.id] !== undefined && qty[i.id] !== '' ? Number(qty[i.id]) : Number(i.qty)) * Number(i.rate) * (1 + Number(i.taxPercent) / 100), 0) : 0;

  const act = async (fn, text, approvals) => {
    setSaving(true); setMsg(null);
    try { await fn(approvals); setMsg({ type: 'success', text }); setQty({}); setReason(''); d.reload(); onChanged(); } catch (e) { if (!catchApproval(e)) setMsg({ type: 'error', text: errMsg(e) }); } finally { setSaving(false); }
  };
  const saveEdit = (approvals = {}) => act(a => erp.put(`/delivery-passes/${id}`, { items: changed.map(i => ({ id: i.id, qty: Number(qty[i.id]) })), reason, approvals: a }), 'Changes saved', approvals);
  const cancelPass = () => act(() => erp.post(`/delivery-passes/${id}/cancel`, { reason }), 'Pass cancelled and stock returned');

  return (
    <Modal open onClose={onClose} title={p ? `Pass ${p.docNo}` : 'Pass'} width={860}>
      {!p ? <div style={{ color: 'var(--text-muted)' }}>{d.error || 'Loading...'}</div> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {msg && <Notice type={msg.type}>{msg.text}</Notice>}
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', color: 'var(--text-main)' }}>
            <div><b>{p.partyName}</b> · {dateTimeFmt(p.issuedAt)} · Issued by {p.Issuer?.name} <Status value={passState(p)} />{p.revision > 0 && <b> · Revised {p.revision}</b>}</div>
            <Button variant="ghost" onClick={() => viewPage(`/print/gatepass/${p.id}`)}><Eye size={15} /> View</Button>
            <Button variant="ghost" onClick={() => printPass(p.id)}><Printer size={15} /> Print</Button>
          </div>
          {p.BilledInvoice && <Notice type="info">Billed on invoice {p.BilledInvoice.docNo}. This pass is locked.</Notice>}
          {p.status === 'cancelled' && <Notice type="warn">Cancelled: {p.cancelReason}</Notice>}
          {p.status === 'rejected' && <Notice type="warn">Rejected at the gate: {p.rejectReason}. Correct the quantity to send it back to the gate.</Notice>}
          {p.status === 'verified' && editable && <Notice type="info">These goods have left the gate. Quantity can only be reduced for goods returned.</Notice>}
          <Table rows={p.Items} columns={[
            { label: 'Item', render: i => <>{i.ProductVariant?.Product?.name} <span style={{ color: 'var(--text-muted)' }}>{i.ProductVariant?.sizeLabel}</span></> },
            { label: 'Qty', render: i => (editable ? <input aria-label={`Qty ${i.ProductVariant?.sizeLabel}`} type="number" min="0" step="any" style={number} value={qty[i.id] ?? Number(i.qty)} onChange={e => setQty({ ...qty, [i.id]: e.target.value })} /> : qtyFmt(i.qty)) },
            { label: 'Unit', render: i => i.Unit?.code },
            { label: 'Rate', align: 'right', render: i => money(i.rate) },
            { label: 'Amount', align: 'right', render: i => <b>{money(i.lineTotal)}</b> },
          ]} />
          <div style={{ textAlign: 'right', fontWeight: 900, fontSize: 18, color: 'var(--text-main)' }}>Total {money(changed.length ? afterTotal : p.totalAmount)}</div>
          {editable && (
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 220 }}><Field label="Reason"><input aria-label="Reason" style={inputStyle} value={reason} onChange={e => setReason(e.target.value)} /></Field></div>
              <Button disabled={!changed.length || !reason.trim() || saving} onClick={() => saveEdit()}>Save changes</Button>
              <Button variant="danger" disabled={!reason.trim() || saving} onClick={cancelPass}>Cancel pass</Button>
            </div>
          )}
          {p.history?.length > 0 && <>
            <b style={{ color: 'var(--text-main)' }}>Edit history</b>
            <Table rows={p.history} columns={[
              { label: 'Date & time', render: h => dateTimeFmt(h.createdAt) }, { label: 'Action', render: h => ACTIONS[h.action] || h.action }, { label: 'By', render: h => h.User?.name },
              { label: 'Changes', wrap: true, render: h => changeText(h.changes) }, { label: 'Reason', wrap: true, key: 'reason' },
              { label: 'Total', align: 'right', render: h => `${money(h.totalBefore)} → ${money(h.totalAfter)}` },
            ]} />
          </>}
        </div>
      )}
      <ApprovalPrompt pending={pending} onClose={() => setPending(null)} onRetry={(a) => { setPending(null); saveEdit({ credit: a.approvalId }); }} />
    </Modal>
  );
};

const BillPasses = ({ shopkeeper, onClose, onChanged, onView, refresh }) => {
  const { can, warehouseId } = useAuth();
  const canBill = can('deliverypass.bill') && warehouseId && warehouseId !== 'all';
  const list = useLoad(() => erp.get('/delivery-passes', { state: 'unbilled', customerId: shopkeeper.id }).then(r => [...r.data].reverse()), [shopkeeper.id, refresh]);
  const [picked, setPicked] = useState(null);
  const [edits, setEdits] = useState({});
  const [payments, setPayments] = useState({ cash: '', card: '', bank: '' });
  const [extraCharges, setExtra] = useState('');
  const [preview, setPreview] = useState(null);
  const [approvals, setApprovals] = useState({});
  const [msg, setMsg] = useState(null);
  const [saving, setSaving] = useState(false);
  const { pending, setPending, catchApproval } = useApproval();
  const gateCheck = useGateCheck();
  // With the gate check off, a pass is ready to bill as soon as it is issued.
  const billable = (p) => p.status === 'verified' || (!gateCheck && p.status === 'issued');
  const ready = useMemo(() => (list.data || []).filter(billable).map(p => p.id), [list.data, gateCheck]);
  const chosen = (picked || ready).filter(x => ready.includes(x));
  const lines = Object.entries(edits).map(([key, v]) => ({ key, ...v }));
  const body = { customerId: shopkeeper.id, passIds: chosen, lines, extraCharges: Number(extraCharges || 0) };

  useEffect(() => {
    setPreview(null);
    if (!canBill || !chosen.length) return undefined;
    const t = setTimeout(() => {
      erp.post('/delivery-passes/bill/preview', { ...body, approvals }).then(r => { setPreview(r.data); setMsg(null); }).catch(e => setMsg({ type: 'error', text: errMsg(e) }));
    }, 300);
    return () => clearTimeout(t);
  }, [JSON.stringify(body), JSON.stringify(approvals), canBill]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLine = (key, field, value) => setEdits({ ...edits, [key]: { ...edits[key], [field]: value } });
  const paymentList = Object.entries(payments).filter(([, v]) => Number(v) > 0).map(([method, amount]) => ({ method, amount: Number(amount) }));
  const paid = paymentList.reduce((a, p) => a + p.amount, 0);
  const toggle = (id) => setPicked(chosen.includes(id) ? chosen.filter(x => x !== id) : [...chosen, id]);
  const waiting = (list.data || []).filter(p => gateCheck && p.status === 'issued');
  // A user with the gate right may verify a pass here (same as on the Gate check screen); it becomes billable at once.
  const verify = async (p) => {
    setSaving(true); setMsg(null);
    try {
      await erp.post(`/gate-passes/${p.id}/verify`, {});
      setPicked(picked ? [...picked, p.id] : null);
      await list.reload();
      setMsg({ type: 'success', text: `Pass ${p.docNo} verified. It can now be ticked for the invoice.` });
    } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } finally { setSaving(false); }
  };

  const save = async (print, given = approvals) => {
    setSaving(true); setMsg(null);
    try {
      const r = await erp.post('/delivery-passes/bill', { ...body, payments: paymentList, approvals: given });
      if (print) printPage(`/print/invoice/${r.data.id}?layout=a4`);
      onChanged(`Invoice ${r.data.docNo} made for ${money(r.data.grandTotal)}`);
      onClose();
    } catch (e) { if (!catchApproval(e)) setMsg({ type: 'error', text: errMsg(e) }); } finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} title={`Unbilled passes · ${shopkeeper.name}`} width={1040}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {msg && <Notice type={msg.type}>{msg.text}</Notice>}
        {can('deliverypass.bill') && (!warehouseId || warehouseId === 'all') && (
          <Notice type="warn">Choose a warehouse at the top (not "All warehouses") to tick passes and make the invoice.</Notice>
        )}
        {canBill && waiting.length > 0 && (
          <div data-testid="passes-waiting-note"><Notice type="warn">
            {waiting.length} pass{waiting.length === 1 ? ' is' : 'es are'} waiting at the gate ({waiting.map(p => p.docNo).join(', ')}). Gate check is on, so a pass can be ticked
            for the invoice only after the gate keeper verifies it on the Gate check screen{can('gatepass.verify') ? ', or press "Verify at gate" on its row if the goods have left' : ''}.
          </Notice></div>
        )}
        <Table rows={list.data || []} empty={list.loading ? 'Loading...' : 'No unbilled passes'} columns={[
          ...(canBill ? [{ key: 'pick', label: ready.length > 1 ? <input type="checkbox" aria-label="Select all ready passes" checked={chosen.length === ready.length} onChange={() => setPicked(chosen.length === ready.length ? [] : ready)} /> : '', render: p => (
            <input type="checkbox" aria-label={`Select ${p.docNo}`} disabled={!billable(p)} title={billable(p) ? '' : 'Waiting at the gate: verify it first'}
              checked={chosen.includes(p.id)} onChange={() => toggle(p.id)} style={{ width: 18, height: 18, cursor: billable(p) ? 'pointer' : 'not-allowed' }} />
          ) }] : []),
          { label: 'Pass', render: p => <b>{p.docNo}</b> }, { label: 'Date & time', render: p => dateTimeFmt(p.issuedAt) },
          { label: 'Items', wrap: true, render: p => p.Items.filter(i => Number(i.qty) > 0).map(i => `${i.ProductVariant?.sizeLabel} × ${qtyFmt(i.qty)} ${i.Unit?.code}`).join(', ') },
          { label: 'Status', render: p => <Status value={p.status === 'issued' && gateCheck ? 'waiting_at_gate' : p.status} /> },
          { label: 'Amount', align: 'right', render: p => money(p.totalAmount) },
          { label: '', render: p => (
            <span style={{ display: 'inline-flex', gap: 6 }}>
              {gateCheck && p.status === 'issued' && can('gatepass.verify') && warehouseId && warehouseId !== 'all' && (
                <Button data-testid={`verify-${p.docNo}`} variant="ghost" style={small} disabled={saving} onClick={() => verify(p)}>Verify at gate</Button>
              )}
              <Button variant="ghost" style={small} onClick={() => onView(p.id)}>View</Button>
            </span>
          ) },
        ]} />
        {canBill && preview && <>
          <b style={{ color: 'var(--text-main)' }}>Invoice lines</b>
          <Table rows={preview.lines} rowKey="key" columns={[
            { label: 'Item', render: l => <>{l.item} <span style={{ color: 'var(--text-muted)' }}>{l.size}</span></> }, { label: 'Qty', render: l => `${qtyFmt(l.qty)} ${l.unit}` },
            { label: 'Passes', render: l => l.docs.length },
            { label: 'Rate', render: l => (can('sale.priceOverride') ? <input aria-label={`Rate ${l.size}`} type="number" min="0" step="any" style={number} value={edits[l.key]?.rate ?? l.passRate} onChange={e => setLine(l.key, 'rate', e.target.value)} /> : money(l.rate)) },
            { label: 'Disc %', render: l => <input aria-label={`Discount ${l.size}`} type="number" min="0" max="100" step="any" style={{ ...number, width: 80 }} value={edits[l.key]?.discountPercent ?? ''} onChange={e => setLine(l.key, 'discountPercent', e.target.value)} /> },
            { label: 'Amount', align: 'right', render: l => <b>{money(l.lineTotal)}</b> },
          ]} />
          {(preview.blocks || []).map((b, i) => <Notice key={i} type="error">{b}</Notice>)}
          {preview.needs.map((n, i) => <Notice key={i} type="warn">Needs approval: {n.message}</Notice>)}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {['cash', 'card', 'bank'].map(m => <Field key={m} label={m[0].toUpperCase() + m.slice(1)}><input aria-label={`Paid by ${m}`} type="number" min="0" step="any" style={{ ...number, width: 120 }} value={payments[m]} onChange={e => setPayments({ ...payments, [m]: e.target.value })} /></Field>)}
            <Field label="Extra charges"><input type="number" min="0" step="any" style={{ ...number, width: 120 }} value={extraCharges} onChange={e => setExtra(e.target.value)} /></Field>
            <div data-testid="bill-total" style={{ marginLeft: 'auto', textAlign: 'right', color: 'var(--text-main)' }}>
              <div style={{ fontSize: 13 }}>{chosen.length} pass(es) · On credit {money(Math.max(preview.grandTotal - paid, 0))}</div>
              <div style={{ fontSize: 22, fontWeight: 900 }}>Total {money(preview.grandTotal)}</div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Button variant="ghost" disabled={saving} onClick={() => save(false)}>Create invoice</Button>
            <Button disabled={saving} onClick={() => save(true)}><Printer size={15} /> Create and print</Button>
          </div>
        </>}
      </div>
      <ApprovalPrompt pending={pending} onClose={() => setPending(null)} onRetry={(p) => {
        const next = { ...approvals, [approvalKey[p.approvalType] || p.approvalType]: p.approvalId };
        setApprovals(next); setPending(null); save(false, next);
      }} />
    </Modal>
  );
};

const ShopkeeperPasses = () => {
  const gateCheck = useGateCheck();
  const { can, warehouseId } = useAuth();
  const oneBranch = warehouseId && warehouseId !== 'all';
  const [tab, setTab] = useState('unbilled');
  const navigate = useNavigate();
  const [msg, setMsg] = useState(() => { const t = new URLSearchParams(window.location.search).get('saved'); return t ? { type: 'success', text: t } : null; });
  const [billing, setBilling] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [version, setVersion] = useState(0);
  const [from, setFrom] = useState(localDay());
  const [to, setTo] = useState(localDay());
  const [customerId, setCustomerId] = useState('');
  const [state, setState] = useState('');
  const shopkeepers = useLoad(() => erp.get('/delivery-passes/shopkeepers').then(r => r.data), [version]);
  const passes = useLoad(() => (tab === 'days' ? erp.get('/delivery-passes', { from, to, ...(customerId ? { customerId } : {}), ...(state ? { state } : {}) }).then(r => r.data) : Promise.resolve([])), [tab, from, to, customerId, state, version]);
  const history = useLoad(() => (tab === 'history' ? erp.get('/delivery-passes/history', { from, to }).then(r => r.data) : Promise.resolve([])), [tab, from, to, version]);
  const changed = () => setVersion(v => v + 1);
  const done = (text) => { setMsg({ type: 'success', text }); changed(); };
  const pending = (shopkeepers.data || []).filter(s => s.passes > 0);
  const days = useMemo(() => {
    const out = [];
    (passes.data || []).forEach((p) => {
      const day = dateFmt(p.issuedAt);
      let g = out.find(x => x.day === day);
      if (!g) { g = { day, rows: [] }; out.push(g); }
      g.rows.push(p);
    });
    return out;
  }, [passes.data]);
  const dateFilters = <>
    <Field label="From"><input aria-label="From" type="date" style={inputStyle} value={from} onChange={e => setFrom(e.target.value)} /></Field>
    <Field label="To"><input aria-label="To" type="date" style={inputStyle} value={to} onChange={e => setTo(e.target.value)} /></Field>
  </>;

  return (
    <Page title="Gate pass" subtitle="Goods are taken on a priced pass, customer by customer. Select one or more passes to make one invoice.">
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
      <div data-tour="pass-actions" style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <Tabs value={tab} onChange={setTab} tabs={[{ key: 'unbilled', label: 'Unbilled' }, { key: 'days', label: 'Day-wise history' }, { key: 'history', label: 'Edit history', show: can('audit.view') }]} />
        {can('deliverypass.create') && oneBranch && <Button data-testid="new-shop-pass" onClick={() => navigate('/delivery-passes/new')}><Plus size={15} /> New pass</Button>}
      </div>
      {can('deliverypass.create') && !oneBranch && <div style={{ marginBottom: 12 }}><Notice type="warn">Select one warehouse in the sidebar to issue or bill passes.</Notice></div>}

      {tab === 'unbilled' && (
        <Table rows={pending} empty={shopkeepers.loading ? 'Loading...' : 'No unbilled passes'} columns={[
          { label: 'Shopkeeper', render: s => <b>{s.name}</b> }, { label: 'Phone', key: 'phone' }, { label: 'Passes', align: 'right', key: 'passes' },
          { label: 'Ready to bill', align: 'right', key: 'ready' }, ...(gateCheck ? [{ label: 'Waiting at gate', align: 'right', key: 'waiting' }] : []),
          { label: 'Oldest', render: s => <span style={{ color: s.late ? '#b91c1c' : undefined, fontWeight: s.late ? 800 : 600 }}>{dateTimeFmt(s.oldest)}</span> },
          { label: 'Pass value', align: 'right', render: s => <b>{money(s.total)}</b> },
          { label: '', render: s => <Button variant="ghost" style={small} onClick={() => setBilling(s)}>Open</Button> },
        ]} />
      )}

      {tab === 'days' && (
        <>
          <div data-tour="pass-filters" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            {dateFilters}
            <Field label="Shopkeeper"><select aria-label="Filter shopkeeper" style={inputStyle} value={customerId} onChange={e => setCustomerId(e.target.value)}><option value="">All</option>{(shopkeepers.data || []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field label="Status"><select aria-label="Filter status" style={inputStyle} value={state} onChange={e => setState(e.target.value)}><option value="">All</option><option value="unbilled">Unbilled</option><option value="billed">Billed</option><option value="cancelled">Cancelled</option></select></Field>
          </div>
          {!days.length && <div style={{ ...card, textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>{passes.loading ? 'Loading...' : 'No passes in these dates'}</div>}
          {days.map(g => (
            <div key={g.day} style={{ marginBottom: 16 }}>
              <div style={{ fontWeight: 900, color: 'var(--text-main)', marginBottom: 6 }}>{g.day} · {g.rows.length} pass(es)</div>
              <Table rows={g.rows} columns={[
                { label: 'Pass', render: p => <b>{p.docNo}</b> }, { label: 'Time', render: p => dateTimeFmt(p.issuedAt) }, { label: 'Shopkeeper', key: 'partyName' }, { label: 'Issued by', render: p => p.Issuer?.name },
                { label: 'Status', render: p => <Status value={passState(p)} /> }, { label: 'Invoice', render: p => p.BilledInvoice?.docNo || '' }, { label: 'Revised', align: 'right', render: p => p.revision || '' },
                { label: 'Amount', align: 'right', render: p => money(p.totalAmount) },
                { label: '', render: p => <Button variant="ghost" style={small} onClick={() => setViewing(p.id)}>View</Button> },
              ]} />
            </div>
          ))}
        </>
      )}

      {tab === 'history' && (
        <>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>{dateFilters}</div>
          <Table rows={history.data || []} empty={history.loading ? 'Loading...' : 'No changes in these dates'} columns={[
            { label: 'Date & time', render: h => dateTimeFmt(h.createdAt) }, { label: 'Branch', render: h => h.Warehouse?.code }, { label: 'Pass', render: h => <b>{h.docNo}</b> }, { label: 'Shopkeeper', key: 'partyName' },
            { label: 'Action', render: h => ACTIONS[h.action] || h.action }, { label: 'By', render: h => h.User?.name }, { label: 'Changes', wrap: true, render: h => changeText(h.changes) }, { label: 'Reason', wrap: true, key: 'reason' },
            { label: 'Total', align: 'right', render: h => `${money(h.totalBefore)} → ${money(h.totalAfter)}` },
          ]} />
        </>
      )}

      {billing && <BillPasses shopkeeper={billing} refresh={version} onClose={() => setBilling(null)} onView={setViewing} onChanged={(text) => { setMsg({ type: 'success', text }); changed(); }} />}
      {viewing && <PassDetail id={viewing} onClose={() => setViewing(null)} onChanged={changed} />}
    </Page>
  );
};

export default ShopkeeperPasses;
