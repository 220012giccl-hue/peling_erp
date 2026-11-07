// Purchases: suppliers, purchase orders, goods receipt (GRN), bills, returns, payments.
import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { ExcelButtons } from '../../components/erp/xlsx';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, qtyFmt, dateFmt, Status, NeedWarehouse } from '../../components/erp/common';
import LineEditor, { linesPayload } from '../../components/erp/LineEditor';
import PartyLedger from '../../components/erp/PartyLedger';

const Purchases = () => {
  const { can, access, warehouseId } = useAuth();
  const [tab, setTab] = useState('orders');
  const [msg, setMsg] = useState(null);
  const suppliers = useLoad(() => (can('supplier.view') ? erp.get('/parties/suppliers').then(r => r.data) : Promise.resolve([])));
  const orders = useLoad(() => (tab === 'orders' ? erp.get('/purchase/orders').then(r => r.data) : Promise.resolve([])), [tab]);
  const grns = useLoad(() => (tab === 'grns' || tab === 'bills' ? erp.get('/purchase/grns').then(r => r.data) : Promise.resolve([])), [tab]);
  const bills = useLoad(() => (tab === 'bills' || tab === 'payments' ? erp.get('/purchase/bills').then(r => r.data) : Promise.resolve([])), [tab]);
  const returns = useLoad(() => (tab === 'returns' ? erp.get('/purchase/returns').then(r => r.data) : Promise.resolve([])), [tab]);
  const payments = useLoad(() => (tab === 'payments' ? erp.get('/purchase/payments').then(r => r.data) : Promise.resolve([])), [tab]);
  const accounts = useLoad(() => (can('cash.view') ? erp.get('/cash/accounts').then(r => r.data) : Promise.resolve([])));

  const [modal, setModal] = useState(null); // { kind, ... }
  const [ledger, setLedger] = useState(null);
  const ok = (text) => { setMsg({ type: 'success', text }); setModal(null); };
  const run = async (fn, text) => { setMsg(null); try { await fn(); ok(text); [orders, grns, bills, returns, payments, suppliers].forEach(x => x.reload()); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } };

  const supplierSelect = (value, onChange) => (
    <select required style={inputStyle} value={value || ''} onChange={e => onChange(e.target.value)}>
      <option value="">— supplier —</option>
      {(suppliers.data || []).map(s => <option key={s.id} value={s.id}>{s.name} {s.balance ? `(owe ${money(s.balance)})` : ''}</option>)}
    </select>
  );

  const openReceive = async (po) => {
    const r = await erp.get(`/purchase/orders/${po.id}`);
    setModal({ kind: 'grn', po: r.data, freightAmount: '', labourAmount: '', supplierChallanNo: '', vehicleNo: '',
      lines: r.data.Items.map(i => ({ id: i.id, name: `${i.ProductVariant?.Product?.name} ${i.ProductVariant?.sizeLabel}`, unit: i.Unit?.code,
        left: (Number(i.qtyPcs) - Number(i.receivedQtyPcs)) / Number(i.factor), receivedQty: (Number(i.qtyPcs) - Number(i.receivedQtyPcs)) / Number(i.factor), rejectedQty: 0, rejectReason: '' })) });
  };

  return (
    <Page title="Purchases" subtitle="Order from suppliers, receive goods, enter bills and pay. Freight goes to expenses, not item cost."
      actions={<NeedWarehouse>
        {tab === 'suppliers' && can('supplier.manage') && <ExcelButtons name="suppliers" headers={['name', 'contactPerson', 'phone', 'email', 'city', 'address', 'taxNo', 'paymentTermsDays', 'openingBalance']}
          example={['Pak PVC Industries', 'Mr. Aslam', '042-35111222', '', 'Lahore', '', '', 30, 0]}
          rows={suppliers.data} importUrl="/parties/suppliers/import" onDone={(r) => { setMsg({ type: r.errors.length ? 'warn' : 'success', text: `Imported: ${r.created} new, ${r.updated} updated. ${r.errors.map(e => `Row ${e.row}: ${e.message}`).join(' · ')}` }); suppliers.reload(); }} />}
        {tab === 'suppliers' && can('supplier.manage') && <Button onClick={() => setModal({ kind: 'supplier', name: '', phone: '', city: '', paymentTermsDays: 0, openingBalance: '' })}><Plus size={15} /> Supplier</Button>}
        {tab === 'orders' && can('po.create') && <Button onClick={() => setModal({ kind: 'po', supplierId: '', deliveryWarehouseId: warehouseId, lines: [], notes: '' })}><Plus size={15} /> Purchase order</Button>}
        {tab === 'bills' && can('pbill.create') && <Button onClick={() => setModal({ kind: 'directBill', supplierId: '', supplierBillNo: '', lines: [], freightAmount: '' })}><Plus size={15} /> Direct purchase</Button>}
        {tab === 'returns' && can('preturn.create') && <Button onClick={() => setModal({ kind: 'return', supplierId: '', reason: '', lines: [] })}><Plus size={15} /> Purchase return</Button>}
        {tab === 'payments' && can('spay.create') && <Button onClick={() => setModal({ kind: 'payment', supplierId: '', amount: '', method: 'cash', cashAccountId: '', alloc: {} })}><Plus size={15} /> Pay supplier</Button>}
      </NeedWarehouse>}>
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'orders', label: 'Purchase orders' }, { key: 'grns', label: 'Goods received' }, { key: 'bills', label: 'Bills' },
        { key: 'returns', label: 'Returns' }, { key: 'payments', label: 'Payments', show: can('spay.create') }, { key: 'suppliers', label: 'Suppliers', show: can('supplier.view') },
      ]} />
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}

      {tab === 'suppliers' && <Table rows={suppliers.data || []} onRow={s => setLedger(s)} columns={[
        { label: 'Code', key: 'code' }, { label: 'Name', render: r => <b>{r.name}</b> }, { label: 'Phone', key: 'phone' }, { label: 'City', key: 'city' },
        { label: 'Terms', render: r => `${r.paymentTermsDays || 0} days` }, { label: 'We owe', align: 'right', render: r => <b>{money(r.balance)}</b> },
      ]} />}

      {tab === 'orders' && <Table rows={orders.data || []} columns={[
        { label: 'PO', key: 'docNo' }, { label: 'Date', render: r => dateFmt(r.orderDate) }, { label: 'Supplier', render: r => r.Supplier?.name },
        { label: 'Deliver to', render: r => r.DeliveryWarehouse?.code }, { label: 'Total', align: 'right', render: r => money(r.grandTotal) },
        { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => (
          <div style={{ display: 'flex', gap: 6 }}>
            {can('grn.create') && ['approved', 'partially_received'].includes(r.status) && r.deliveryWarehouseId === warehouseId && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => openReceive(r)}>Receive</Button>}
            {can('po.cancel') && ['draft', 'pending_approval', 'approved'].includes(r.status) && <Button variant="danger" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/purchase/orders/${r.id}/cancel`, { reason: 'cancelled' }), 'Order cancelled')}>Cancel</Button>}
          </div>
        ) },
      ]} />}

      {tab === 'grns' && <Table rows={grns.data || []} columns={[
        { label: 'GRN', key: 'docNo' }, { label: 'Date', render: r => dateFmt(r.receivedAt) }, { label: 'Supplier', render: r => r.Supplier?.name },
        { label: 'Items', wrap: true, render: r => r.Items.map(i => `${i.ProductVariant?.Product?.name} ${i.ProductVariant?.sizeLabel}: ${qtyFmt(i.acceptedQty)} ${i.Unit?.code}${Number(i.rejectedQty) ? ` (rejected ${qtyFmt(i.rejectedQty)})` : ''}`).join(', ') },
        { label: 'Freight', align: 'right', render: r => money(Number(r.freightAmount) + Number(r.labourAmount)) },
        { label: 'Status', render: r => <><Status value={r.status} /> {r.billed && <Status value="invoiced" />}</> },
        { label: '', render: r => r.status === 'draft' && can('grn.approve') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/purchase/grns/${r.id}/approve`), 'Receipt approved, stock added')}>Approve</Button> },
      ]} />}

      {tab === 'bills' && (
        <>
          {can('pbill.create') && (grns.data || []).some(g => g.status === 'approved' && !g.billed) && (
            <div style={{ marginBottom: 12 }}>
              <Button variant="theme" onClick={() => setModal({ kind: 'bill', supplierId: '', supplierBillNo: '', grnIds: [], taxPercent: '' })}>Enter bill for received goods</Button>
            </div>
          )}
          <Table rows={bills.data || []} columns={[
            { label: 'Bill', key: 'docNo' }, { label: 'Supplier bill', key: 'supplierBillNo' }, { label: 'Date', render: r => dateFmt(r.billDate) }, { label: 'Supplier', render: r => r.Supplier?.name },
            { label: 'Total', align: 'right', render: r => money(r.grandTotal) }, { label: 'Due', align: 'right', render: r => money(r.dueAmount) },
            { label: 'Match', render: r => <Status value={r.matchStatus === 'matched' ? 'approved' : r.matchStatus} /> }, { label: 'Status', render: r => <><Status value={r.status} /> <Status value={r.paymentStatus} /></> },
          ]} />
        </>
      )}

      {tab === 'returns' && <Table rows={returns.data || []} columns={[
        { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateFmt(r.returnDate) }, { label: 'Supplier', render: r => r.Supplier?.name }, { label: 'Reason', key: 'reason' },
        { label: 'Amount', align: 'right', render: r => money(r.totalAmount) }, { label: 'Status', render: r => <Status value={r.status} /> },
      ]} />}

      {tab === 'payments' && <Table rows={payments.data || []} columns={[
        { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateFmt(r.paidAt) }, { label: 'Supplier', render: r => r.Supplier?.name }, { label: 'Method', key: 'method' },
        { label: 'Amount', align: 'right', render: r => money(r.amount) }, { label: 'Bills', wrap: true, render: r => r.Allocations.map(a => `${a.PurchaseBill?.docNo}: ${money(a.amount)}`).join(', ') },
        { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => r.status === 'draft' && can('spay.post') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/purchase/payments/${r.id}/post`), 'Payment posted')}>Post</Button> },
      ]} />}

      {/* ---------- modals ---------- */}
      <Modal open={modal?.kind === 'supplier'} onClose={() => setModal(null)} title="Add supplier" width={520}>
        {modal?.kind === 'supplier' && (
          <form onSubmit={e => { e.preventDefault(); run(() => erp.post('/parties/suppliers', modal), 'Supplier added'); }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {['name', 'contactPerson', 'phone', 'email', 'city', 'address', 'taxNo'].map(f => (
              <Field key={f} label={f.replace(/([A-Z])/g, ' $1')}><input required={f === 'name'} style={inputStyle} value={modal[f] || ''} onChange={e => setModal({ ...modal, [f]: e.target.value })} /></Field>
            ))}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <Field label="Payment terms (days)"><input type="number" style={inputStyle} value={modal.paymentTermsDays} onChange={e => setModal({ ...modal, paymentTermsDays: e.target.value })} /></Field>
              <Field label="Opening balance (we owe)"><input type="number" style={inputStyle} value={modal.openingBalance} onChange={e => setModal({ ...modal, openingBalance: e.target.value })} /></Field>
            </div>
            <Button type="submit">Save</Button>
          </form>
        )}
      </Modal>

      <Modal open={modal?.kind === 'po'} onClose={() => setModal(null)} title="New purchase order" width={980}>
        {modal?.kind === 'po' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
              <Field label="Supplier">{supplierSelect(modal.supplierId, v => setModal({ ...modal, supplierId: v }))}</Field>
              <Field label="Deliver to" hint="Head office can buy for a branch">
                <select style={inputStyle} value={modal.deliveryWarehouseId} onChange={e => setModal({ ...modal, deliveryWarehouseId: e.target.value })}>
                  {(access.warehouses || []).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </Field>
              <Field label="Expected date"><input type="date" style={inputStyle} value={modal.expectedDate || ''} onChange={e => setModal({ ...modal, expectedDate: e.target.value })} /></Field>
            </div>
            <LineEditor lines={modal.lines} onChange={lines => setModal({ ...modal, lines })} showDiscount showTax />
            <Field label="Notes"><input style={inputStyle} value={modal.notes} onChange={e => setModal({ ...modal, notes: e.target.value })} /></Field>
            <Button disabled={!modal.supplierId || !modal.lines.length} onClick={() => run(() => erp.post('/purchase/orders', { ...modal, items: linesPayload(modal.lines) }), 'Purchase order saved')}>Save order</Button>
          </div>
        )}
      </Modal>

      <Modal open={modal?.kind === 'grn'} onClose={() => setModal(null)} title={`Receive goods · ${modal?.po?.docNo || ''}`} width={900}>
        {modal?.kind === 'grn' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <table style={{ width: '100%', fontSize: 13 }}>
              <thead><tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}><th>Item</th><th>Left on order</th><th>Received</th><th>Rejected</th><th>Reason</th></tr></thead>
              <tbody>{modal.lines.map((l, i) => (
                <tr key={l.id}>
                  <td style={{ fontWeight: 700 }}>{l.name}</td><td>{qtyFmt(l.left)} {l.unit}</td>
                  <td><input type="number" min="0" style={{ ...inputStyle, width: 90, padding: 7 }} value={l.receivedQty} onChange={e => setModal({ ...modal, lines: modal.lines.map((x, j) => (j === i ? { ...x, receivedQty: e.target.value } : x)) })} /></td>
                  <td><input type="number" min="0" style={{ ...inputStyle, width: 80, padding: 7 }} value={l.rejectedQty} onChange={e => setModal({ ...modal, lines: modal.lines.map((x, j) => (j === i ? { ...x, rejectedQty: e.target.value } : x)) })} /></td>
                  <td><input style={{ ...inputStyle, padding: 7 }} value={l.rejectReason} onChange={e => setModal({ ...modal, lines: modal.lines.map((x, j) => (j === i ? { ...x, rejectReason: e.target.value } : x)) })} /></td>
                </tr>
              ))}</tbody>
            </table>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
              <Field label="Supplier challan no."><input style={inputStyle} value={modal.supplierChallanNo} onChange={e => setModal({ ...modal, supplierChallanNo: e.target.value })} /></Field>
              <Field label="Vehicle no."><input style={inputStyle} value={modal.vehicleNo} onChange={e => setModal({ ...modal, vehicleNo: e.target.value })} /></Field>
              <Field label="Freight (expense)"><input type="number" style={inputStyle} value={modal.freightAmount} onChange={e => setModal({ ...modal, freightAmount: e.target.value })} /></Field>
              <Field label="Labour (expense)"><input type="number" style={inputStyle} value={modal.labourAmount} onChange={e => setModal({ ...modal, labourAmount: e.target.value })} /></Field>
            </div>
            <Button onClick={() => run(() => erp.post('/purchase/grns', { purchaseOrderId: modal.po.id, supplierChallanNo: modal.supplierChallanNo, vehicleNo: modal.vehicleNo,
              freightAmount: Number(modal.freightAmount || 0), labourAmount: Number(modal.labourAmount || 0),
              items: modal.lines.map(l => ({ purchaseOrderItemId: l.id, receivedQty: Number(l.receivedQty), rejectedQty: Number(l.rejectedQty || 0), rejectReason: l.rejectReason })) }), 'Goods received')}>Save receipt</Button>
          </div>
        )}
      </Modal>

      <Modal open={modal?.kind === 'bill'} onClose={() => setModal(null)} title="Enter supplier bill" width={720}>
        {modal?.kind === 'bill' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
              <Field label="Supplier">{supplierSelect(modal.supplierId, v => setModal({ ...modal, supplierId: v, grnIds: [] }))}</Field>
              <Field label="Supplier bill no."><input style={inputStyle} value={modal.supplierBillNo} onChange={e => setModal({ ...modal, supplierBillNo: e.target.value })} /></Field>
              <Field label="Tax % on bill"><input type="number" style={inputStyle} value={modal.taxPercent} onChange={e => setModal({ ...modal, taxPercent: e.target.value })} /></Field>
            </div>
            <Field as="div" label="Goods receipts to bill">
              {(grns.data || []).filter(g => g.status === 'approved' && !g.billed && g.supplierId === modal.supplierId).map(g => (
                <label key={g.id} style={{ display: 'flex', gap: 8, padding: 4, fontWeight: 600 }}>
                  <input type="checkbox" checked={modal.grnIds.includes(g.id)} onChange={e => setModal({ ...modal, grnIds: e.target.checked ? [...modal.grnIds, g.id] : modal.grnIds.filter(x => x !== g.id) })} />
                  {g.docNo} · {dateFmt(g.receivedAt)}
                </label>
              ))}
            </Field>
            <Button disabled={!modal.grnIds.length} onClick={() => run(() => erp.post('/purchase/bills', { ...modal, taxPercent: Number(modal.taxPercent || 0) }), 'Bill saved')}>Save bill</Button>
          </div>
        )}
      </Modal>

      <Modal open={modal?.kind === 'directBill'} onClose={() => setModal(null)} title="Direct purchase (receive + bill now)" width={980}>
        {modal?.kind === 'directBill' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
              <Field label="Supplier">{supplierSelect(modal.supplierId, v => setModal({ ...modal, supplierId: v }))}</Field>
              <Field label="Supplier bill no."><input style={inputStyle} value={modal.supplierBillNo} onChange={e => setModal({ ...modal, supplierBillNo: e.target.value })} /></Field>
              <Field label="Freight (expense)"><input type="number" style={inputStyle} value={modal.freightAmount} onChange={e => setModal({ ...modal, freightAmount: e.target.value })} /></Field>
            </div>
            <LineEditor lines={modal.lines} onChange={lines => setModal({ ...modal, lines })} showDiscount showTax />
            <Button disabled={!modal.supplierId || !modal.lines.length} onClick={() => run(() => erp.post('/purchase/bills', { supplierId: modal.supplierId, supplierBillNo: modal.supplierBillNo, direct: true,
              freightAmount: Number(modal.freightAmount || 0), items: linesPayload(modal.lines) }), 'Purchase saved, stock added')}>Save purchase</Button>
          </div>
        )}
      </Modal>

      <Modal open={modal?.kind === 'return'} onClose={() => setModal(null)} title="Return goods to supplier" width={900}>
        {modal?.kind === 'return' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12 }}>
              <Field label="Supplier">{supplierSelect(modal.supplierId, v => setModal({ ...modal, supplierId: v }))}</Field>
              <Field label="Reason"><input style={inputStyle} value={modal.reason} onChange={e => setModal({ ...modal, reason: e.target.value })} /></Field>
            </div>
            <LineEditor lines={modal.lines} onChange={lines => setModal({ ...modal, lines })} />
            <Button disabled={!modal.supplierId || !modal.lines.length} onClick={() => run(() => erp.post('/purchase/returns', { ...modal, items: linesPayload(modal.lines) }), 'Return saved; gate pass issued')}>Save return</Button>
          </div>
        )}
      </Modal>

      <Modal open={modal?.kind === 'payment'} onClose={() => setModal(null)} title="Pay supplier" width={720}>
        {modal?.kind === 'payment' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 12 }}>
              <Field label="Supplier">{supplierSelect(modal.supplierId, v => setModal({ ...modal, supplierId: v, alloc: {} }))}</Field>
              <Field label="Amount"><input type="number" style={inputStyle} value={modal.amount} onChange={e => setModal({ ...modal, amount: e.target.value })} /></Field>
              <Field label="Method"><select style={inputStyle} value={modal.method} onChange={e => setModal({ ...modal, method: e.target.value })}>{['cash', 'bank', 'cheque', 'online'].map(m => <option key={m}>{m}</option>)}</select></Field>
              <Field label="From account"><select style={inputStyle} value={modal.cashAccountId} onChange={e => setModal({ ...modal, cashAccountId: e.target.value })}>
                <option value="">Cash in hand</option>{(accounts.data || []).filter(a => a.warehouseId === warehouseId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
            </div>
            <Field as="div" label="Against bills">
              {(bills.data || []).filter(b => b.supplierId === modal.supplierId && b.status === 'posted' && Number(b.dueAmount) > 0).map(b => (
                <div key={b.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: 4 }}>
                  <span style={{ width: 260 }}>{b.docNo} ({b.supplierBillNo}) due {money(b.dueAmount)}</span>
                  <input type="number" style={{ ...inputStyle, width: 140, padding: 7 }} value={modal.alloc[b.id] || ''} onChange={e => setModal({ ...modal, alloc: { ...modal.alloc, [b.id]: e.target.value } })} />
                </div>
              ))}
            </Field>
            <Button disabled={!modal.supplierId || !(Number(modal.amount) > 0)} onClick={() => run(() => erp.post('/purchase/payments', {
              supplierId: modal.supplierId, amount: Number(modal.amount), method: modal.method, cashAccountId: modal.cashAccountId || undefined,
              allocations: Object.entries(modal.alloc).filter(([, v]) => Number(v) > 0).map(([purchaseBillId, amount]) => ({ purchaseBillId, amount: Number(amount) })),
            }), 'Payment saved')}>Save payment</Button>
          </div>
        )}
      </Modal>

      {ledger && <PartyLedger type="suppliers" party={ledger} onClose={() => setLedger(null)} />}
    </Page>
  );
};

export default Purchases;
