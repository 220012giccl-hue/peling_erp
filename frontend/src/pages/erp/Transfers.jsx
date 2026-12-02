// Stock transfers between warehouses (request → approve → dispatch → receive).
import React, { useState } from 'react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg, Badge } from '../../components/ui';
import { Table, useLoad, money, qtyFmt, dateFmt, Status, NeedWarehouse, dateTimeFmt } from '../../components/erp/common';
import LineEditor, { linesPayload } from '../../components/erp/LineEditor';

const Transfers = () => {
  const { can, access, warehouseId } = useAuth();
  const list = useLoad(() => erp.get('/transfers').then(r => r.data));
  const all = useLoad(() => erp.get('/warehouses/directory').then(r => r.data));
  const [form, setForm] = useState(null);
  const [act, setAct] = useState(null);
  const [msg, setMsg] = useState(null);
  const run = async (fn, text) => { setMsg(null); try { await fn(); setMsg({ type: 'success', text }); setForm(null); setAct(null); list.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } };
  const warehouses = all.data?.length ? all.data : access.warehouses || [];

  return (
    <Page title="Stock transfers" subtitle="Goods move at average cost. While on the road they show as 'in transit' at the receiving warehouse."
      actions={can('transfer.request') && <NeedWarehouse><Button onClick={() => setForm({ direction: 'send', other: '', lines: [], notes: '' })}>New transfer</Button></NeedWarehouse>}>
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
      <Table rows={list.data || []} columns={[
        { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.requestedAt) },
        { label: 'From', render: r => r.FromWarehouse?.code }, { label: 'To', render: r => r.ToWarehouse?.code },
        { label: 'Items', wrap: true, render: r => r.Items.map(i => `${i.ProductVariant?.Product?.name} ${i.ProductVariant?.sizeLabel}: ${qtyFmt(Number(i.sentQtyPcs) || Number(i.requestedQtyPcs))} pcs`).join(', ') },
        { label: 'Loss', align: 'right', render: r => (Number(r.lossValue) ? <Badge bg="#fee2e2" color="#b91c1c">{money(r.lossValue)}</Badge> : '') },
        { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => (
          <div style={{ display: 'flex', gap: 6 }}>
            {r.status === 'requested' && r.warehouseId === warehouseId && can('transfer.approve') && <>
              <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/transfers/${r.id}/approve`), 'Approved')}>Approve</Button>
              <Button variant="danger" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/transfers/${r.id}/reject`, { reason: 'rejected' }), 'Rejected')}>Reject</Button></>}
            {r.status === 'approved' && r.warehouseId === warehouseId && can('transfer.dispatch') && <Button style={{ padding: '5px 10px' }} onClick={() => setAct({ kind: 'dispatch', t: r, vehicleNo: '', driverName: '', driverPhone: '', qty: Object.fromEntries(r.Items.map(i => [i.id, Number(i.requestedQtyPcs)])) })}>Dispatch</Button>}
            {r.status === 'dispatched' && r.toWarehouseId === warehouseId && can('transfer.receive') && <Button variant="theme" style={{ padding: '5px 10px' }} onClick={() => setAct({ kind: 'receive', t: r, qty: Object.fromEntries(r.Items.map(i => [i.id, { received: Number(i.sentQtyPcs), damaged: 0 }])) })}>Receive</Button>}
          </div>
        ) },
      ]} />

      <Modal open={!!form} onClose={() => setForm(null)} title="New transfer" width={900}>
        {form && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Field label="Type"><select style={inputStyle} value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value })}>
                <option value="send">Send from this warehouse</option><option value="request">Request to this warehouse</option></select></Field>
              <Field label={form.direction === 'send' ? 'Send to' : 'Request from'}><select style={inputStyle} value={form.other} onChange={e => setForm({ ...form, other: e.target.value })}>
                <option value="">—</option>{warehouses.filter(w => w.id !== warehouseId).map(w => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}</select></Field>
            </div>
            <LineEditor lines={form.lines} onChange={lines => setForm({ ...form, lines })} showRate={false} />
            <Field label="Notes"><input style={inputStyle} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></Field>
            <Button disabled={!form.other || !form.lines.length} onClick={() => run(() => erp.post('/transfers', {
              ...(form.direction === 'send' ? { toWarehouseId: form.other } : { fromWarehouseId: form.other }), notes: form.notes, items: linesPayload(form.lines) }), 'Transfer created')}>Save</Button>
          </div>
        )}
      </Modal>

      <Modal open={!!act} onClose={() => setAct(null)} title={act?.kind === 'dispatch' ? `Dispatch ${act?.t.docNo}` : `Receive ${act?.t.docNo}`} width={760}>
        {act && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {act.t.Items.map(i => (
              <div key={i.id} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <span style={{ width: 300, fontWeight: 700 }}>{i.ProductVariant?.Product?.name} {i.ProductVariant?.sizeLabel}</span>
                {act.kind === 'dispatch'
                  ? <><span>Requested {qtyFmt(i.requestedQtyPcs)} pcs · send</span><input type="number" min="0" style={{ ...inputStyle, width: 100, padding: 7 }} value={act.qty[i.id]} onChange={e => setAct({ ...act, qty: { ...act.qty, [i.id]: e.target.value } })} /></>
                  : <><span>Sent {qtyFmt(i.sentQtyPcs)} · received</span>
                    <input type="number" min="0" style={{ ...inputStyle, width: 90, padding: 7 }} value={act.qty[i.id].received} onChange={e => setAct({ ...act, qty: { ...act.qty, [i.id]: { ...act.qty[i.id], received: e.target.value } } })} />
                    <span>damaged</span><input type="number" min="0" style={{ ...inputStyle, width: 80, padding: 7 }} value={act.qty[i.id].damaged} onChange={e => setAct({ ...act, qty: { ...act.qty, [i.id]: { ...act.qty[i.id], damaged: e.target.value } } })} /></>}
              </div>
            ))}
            {act.kind === 'dispatch' && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
              {['vehicleNo', 'driverName', 'driverPhone'].map(f => <input key={f} placeholder={f.replace(/([A-Z])/g, ' $1')} style={inputStyle} value={act[f]} onChange={e => setAct({ ...act, [f]: e.target.value })} />)}
            </div>}
            {act.kind === 'receive' && <Notice type="info">Shortage and damage go for approval as transfer loss.</Notice>}
            <Button onClick={() => run(() => (act.kind === 'dispatch'
              ? erp.post(`/transfers/${act.t.id}/dispatch`, { ...act, items: Object.entries(act.qty).map(([transferItemId, v]) => ({ transferItemId, sentQtyPcs: Number(v) })) })
              : erp.post(`/transfers/${act.t.id}/receive`, { items: Object.entries(act.qty).map(([transferItemId, v]) => ({ transferItemId, receivedQtyPcs: Number(v.received), damagedQtyPcs: Number(v.damaged || 0) })) })),
            act.kind === 'dispatch' ? 'Dispatched with gate pass' : 'Received')}>{act.kind === 'dispatch' ? 'Dispatch' : 'Receive'}</Button>
          </div>
        )}
      </Modal>
    </Page>
  );
};

export default Transfers;
