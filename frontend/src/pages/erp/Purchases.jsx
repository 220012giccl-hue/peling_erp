// Purchases: purchase orders (own page), purchases (stock in + supplier account), purchase returns, suppliers.
// Supplier payments are made from Cash & expenses > Supplier payments. The old goods-receipt screens are
// not shown: "New purchase" receives the goods by itself (the server keeps that record).
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { DataTools } from '../../components/erp/xlsx';
import { SUPPLIER_COLUMNS, SUPPLIER_EXAMPLES, SUPPLIER_EXPORT, PURCHASE_COLUMNS, PURCHASE_EXAMPLES, PURCHASE_EXPORT } from '../../components/erp/dataColumns';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, qtyFmt, Status, NeedWarehouse, dateTimeFmt, unitsOf, printPage } from '../../components/erp/common';
import LineEditor, { linesPayload } from '../../components/erp/LineEditor';
import PartyLedger from '../../components/erp/PartyLedger';

// A saved order line back in the line editor.
const orderLine = (i) => ({ variant: i.ProductVariant, units: unitsOf(i.ProductVariant), unitId: i.unitId, qty: Number(i.qty), rate: Number(i.rate),
  discountPercent: Number(i.discountPercent) || '', taxPercent: Number(i.taxPercent) || '', bonusQty: '', retailPrice: '', wholesalePrice: '' });

const ymd = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
// One row per purchase line, in the same layout as the import template.
const purchaseExportRows = (bills) => bills.flatMap(b => (b.Items || []).map(i => ({
  docNo: b.docNo, supplierName: b.Supplier?.name || '', supplierBillNo: b.supplierBillNo || '', billDate: ymd(b.billDate),
  sku: i.ProductVariant?.sku || '', itemName: i.ProductVariant?.Product?.name || '', size: i.ProductVariant?.sizeLabel || '', unit: i.Unit?.code || '',
  qty: Number(i.qty), rate: Number(i.rate), discountPercent: Number(i.discountPercent) || 0, taxPercent: Number(i.taxPercent) || 0,
  lineTotal: Number(i.lineTotal), billTotal: Number(b.grandTotal), due: Number(b.dueAmount), status: b.status,
})));

const SUPPLIER_FIELDS = [['name', 'Supplier name'], ['contactPerson', 'Contact person'], ['phone', 'Phone'], ['email', 'Email'], ['city', 'City'], ['address', 'Address'], ['taxNo', 'Tax no. (NTN / STRN)']];
const TABS = ['orders', 'bills', 'returns', 'suppliers'];

const Purchases = () => {
  const { can, access, warehouseId } = useAuth();
  const navigate = useNavigate();
  const warehouseName = (access.warehouses || []).find(w => w.id === warehouseId)?.name;
  const query = new URLSearchParams(window.location.search);
  const [tab, setTab] = useState(TABS.includes(query.get('tab')) ? query.get('tab') : 'orders');
  const [msg, setMsg] = useState(query.get('saved') ? { type: 'success', text: 'Purchase order saved' } : null);
  const suppliers = useLoad(() => (can('supplier.view') ? erp.get('/parties/suppliers').then(r => r.data) : Promise.resolve([])));
  const orders = useLoad(() => (tab === 'orders' ? erp.get('/purchase/orders').then(r => r.data) : Promise.resolve([])), [tab]);
  const bills = useLoad(() => (tab === 'bills' ? erp.get('/purchase/bills').then(r => r.data) : Promise.resolve([])), [tab]);
  const returns = useLoad(() => (tab === 'returns' ? erp.get('/purchase/returns').then(r => r.data) : Promise.resolve([])), [tab]);

  const [modal, setModal] = useState(null); // { kind, ... }
  const [modalError, setModalError] = useState('');
  const [ledger, setLedger] = useState(null);
  const open = (m) => { setModalError(''); setModal(m); };
  // Errors of a window are shown inside that window, at the top, where the person is looking.
  const run = async (fn, text) => {
    setMsg(null);
    setModalError('');
    try {
      await fn();
      setMsg({ type: 'success', text });
      setModal(null);
      [orders, bills, returns, suppliers].forEach(x => x.reload());
    } catch (e) {
      if (modal) {
        setModalError(errMsg(e));
        setTimeout(() => document.querySelector('[data-testid="modal-error"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 30);
      } else setMsg({ type: 'error', text: errMsg(e) });
    }
  };
  const ModalError = () => (modalError ? <div data-testid="modal-error"><Notice type="error">{modalError}</Notice></div> : null);

  const supplierSelect = (value, onChange) => (
    <select required aria-label="Supplier" style={inputStyle} value={value || ''} onChange={e => onChange(e.target.value)}>
      <option value="">— supplier —</option>
      {(suppliers.data || []).map(s => <option key={s.id} value={s.id}>{s.name}{s.city ? ` · ${s.city}` : ''}</option>)}
    </select>
  );

  const newPurchase = () => ({ kind: 'directBill', orderNo: '', purchaseOrderId: null, order: null, supplierId: '', supplierBillNo: '', lines: [], freightAmount: '' });
  const openOrderInPurchase = async (no) => {
    setMsg(null);
    setModalError('');
    try {
      const { data } = await erp.get(`/purchase/orders/lookup/${encodeURIComponent(no.trim())}`);
      setModal({ ...newPurchase(), orderNo: data.docNo, purchaseOrderId: data.id, order: data, supplierId: data.supplierId, lines: data.Items.filter(i => Number(i.qty) > 0).map(orderLine) });
    } catch (e) {
      if (modal) setModalError(errMsg(e)); else setMsg({ type: 'error', text: errMsg(e) });
    }
  };
  const canSetPrices = can('price.manage');

  return (
    <Page title="Purchases" subtitle="Purchase orders, purchases (stock in), returns to suppliers and the supplier list. Supplier payments are in Cash & expenses."
      actions={<NeedWarehouse>
        {tab === 'suppliers' && <DataTools name="suppliers" title="Suppliers" columns={SUPPLIER_COLUMNS} examples={SUPPLIER_EXAMPLES} exportColumns={SUPPLIER_EXPORT}
          canImport={can('supplier.manage')} importUrl="/parties/suppliers/import"
          guide={'Enter one row per supplier on the "Suppliers" sheet. Keep the column names in row 1.'}
          exportRows={() => erp.get('/parties/suppliers').then(r => r.data)} onImported={() => suppliers.reload()} />}
        {tab === 'bills' && <DataTools name="purchases" title="Purchases" columns={PURCHASE_COLUMNS} examples={PURCHASE_EXAMPLES} exportColumns={PURCHASE_EXPORT}
          canImport={can('pbill.create') && can('grn.create')} importUrl="/purchase/bills/import"
          guide={`Enter one row per item line on the "Purchases" sheet. Rows with the same supplier and supplier bill no. become one purchase. Stock is added to the branch selected at the time of import${warehouseName ? ` (now: ${warehouseName})` : ''}, and the bill amount is added to the supplier's account.`}
          exportRows={() => erp.get('/purchase/bills', { limit: 1000 }).then(r => purchaseExportRows(r.data))} onImported={() => { bills.reload(); suppliers.reload(); }} />}
        {tab === 'suppliers' && can('supplier.manage') && <Button data-testid="add-supplier" onClick={() => open({ kind: 'supplier', name: '' })}><Plus size={15} /> Supplier</Button>}
        {tab === 'orders' && can('po.create') && <Button data-testid="new-po" onClick={() => navigate('/purchases/orders/new')}><Plus size={15} /> Purchase order</Button>}
        {tab === 'bills' && can('pbill.create') && <Button onClick={() => open(newPurchase())}><Plus size={15} /> New purchase</Button>}
        {tab === 'returns' && can('preturn.create') && <Button onClick={() => open({ kind: 'return', supplierId: '', reason: '', lines: [] })}><Plus size={15} /> Purchase return</Button>}
      </NeedWarehouse>}>
      <Tabs value={tab} onChange={t => { setTab(t); setMsg(null); }} tabs={[
        { key: 'orders', label: 'Purchase orders' }, { key: 'bills', label: 'Purchases' },
        { key: 'returns', label: 'Returns' }, { key: 'suppliers', label: 'Suppliers', show: can('supplier.view') },
      ]} />
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}

      {tab === 'suppliers' && <Table rows={suppliers.data || []} onRow={s => setLedger(s)} empty={suppliers.loading ? 'Loading...' : 'No suppliers yet. Add one with the "Supplier" button.'} columns={[
        { label: 'Code', key: 'code' }, { label: 'Name', render: r => <b>{r.name}</b> }, { label: 'Contact person', key: 'contactPerson' }, { label: 'Phone', key: 'phone' }, { label: 'City', key: 'city' },
        { label: 'We owe', align: 'right', render: r => <b>{money(r.balance)}</b> },
      ]} />}

      {tab === 'orders' && <Table rows={orders.data || []} empty={orders.loading ? 'Loading...' : 'No purchase orders yet'} columns={[
        { label: 'PO', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.orderDate) }, { label: 'Supplier', render: r => r.Supplier?.name },
        { label: 'Deliver to', render: r => r.DeliveryWarehouse?.code }, { label: 'Value', align: 'right', render: r => money(r.grandTotal) },
        { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => (
          <div style={{ display: 'flex', gap: 6 }}>
            <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => printPage(`/print/po/${r.id}`)}>Print</Button>
            {can('po.create') && r.status !== 'cancelled' && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => navigate(`/purchases/orders/${r.id}`)}>Edit</Button>}
            {can('pbill.create') && can('grn.create') && r.status !== 'cancelled' && r.deliveryWarehouseId === warehouseId && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => openOrderInPurchase(r.docNo)}>Purchase</Button>}
            {can('po.cancel') && ['draft', 'pending_approval', 'approved'].includes(r.status) && <Button variant="danger" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/purchase/orders/${r.id}/cancel`, { reason: 'cancelled' }), 'Order cancelled')}>Cancel</Button>}
          </div>
        ) },
      ]} />}

      {tab === 'bills' && <Table rows={bills.data || []} empty={bills.loading ? 'Loading...' : 'No purchases yet'} columns={[
        { label: 'Purchase no.', key: 'docNo' }, { label: 'From order', render: r => r.Order?.docNo || '' }, { label: 'Supplier bill', key: 'supplierBillNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.billDate) }, { label: 'Supplier', render: r => r.Supplier?.name },
        { label: 'Items', wrap: true, render: r => (r.Items || []).map(i => `${i.ProductVariant?.Product?.name || ''} ${i.ProductVariant?.sizeLabel || ''}: ${qtyFmt(i.qty)}${Number(i.bonusQty) ? ` + ${qtyFmt(i.bonusQty)} bonus` : ''} ${i.Unit?.code || ''}`).join(', ') },
        { label: 'Total', align: 'right', render: r => money(r.grandTotal) },
        { label: 'Status', render: r => <Status value={r.status} /> },
      ]} />}

      {tab === 'returns' && <Table rows={returns.data || []} empty={returns.loading ? 'Loading...' : 'No purchase returns yet'} columns={[
        { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.returnDate) }, { label: 'Supplier', render: r => r.Supplier?.name }, { label: 'Reason', key: 'reason' },
        { label: 'Amount', align: 'right', render: r => money(r.totalAmount) }, { label: 'Status', render: r => <Status value={r.status} /> },
      ]} />}

      {/* ---------- windows ---------- */}
      <Modal open={modal?.kind === 'supplier'} onClose={() => setModal(null)} title="Add supplier" width={560}>
        {modal?.kind === 'supplier' && (
          <form onSubmit={e => { e.preventDefault(); run(() => erp.post('/parties/suppliers', Object.fromEntries(SUPPLIER_FIELDS.map(([f]) => [f, modal[f] || undefined]))), 'Supplier added'); }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <ModalError />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {SUPPLIER_FIELDS.map(([f, label]) => (
                <div key={f} style={f === 'name' || f === 'address' ? { gridColumn: '1 / -1' } : undefined}>
                  <Field label={label}><input aria-label={label} required={f === 'name'} type={f === 'email' ? 'email' : 'text'} style={inputStyle} value={modal[f] || ''} onChange={e => setModal({ ...modal, [f]: e.target.value })} /></Field>
                </div>
              ))}
            </div>
            <Button type="submit">Save supplier</Button>
          </form>
        )}
      </Modal>

      <Modal open={modal?.kind === 'directBill'} onClose={() => setModal(null)} title="New purchase" width={1180}>
        {modal?.kind === 'directBill' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <ModalError />
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
              <div style={{ flex: 1 }}><Field label="Order no. (optional)"><input aria-label="Order no" style={inputStyle} value={modal.orderNo} onChange={e => setModal({ ...modal, orderNo: e.target.value })} onKeyDown={e => { if (e.key === 'Enter' && modal.orderNo.trim()) { e.preventDefault(); openOrderInPurchase(modal.orderNo); } }} /></Field></div>
              <Button variant="ghost" disabled={!modal.orderNo.trim()} onClick={() => openOrderInPurchase(modal.orderNo)}>Open order</Button>
            </div>
            {modal.order && <Notice type="info">Opened from order {modal.order.docNo}. Change anything to match what really came. Saving makes a new purchase number.{modal.order.purchases.length > 0 && ` Already used in: ${modal.order.purchases.map(p => p.docNo).join(', ')}.`}</Notice>}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
              <Field label="Supplier">{supplierSelect(modal.supplierId, v => setModal({ ...modal, supplierId: v }))}</Field>
              <Field label="Supplier bill no."><input style={inputStyle} value={modal.supplierBillNo} onChange={e => setModal({ ...modal, supplierBillNo: e.target.value })} /></Field>
              <Field label="Freight (expense)"><input type="number" style={inputStyle} value={modal.freightAmount} onChange={e => setModal({ ...modal, freightAmount: e.target.value })} /></Field>
            </div>
            <LineEditor lines={modal.lines} onChange={lines => { setModalError(''); setModal({ ...modal, lines }); }} showDiscount showTax showBonus salePrices={canSetPrices} />
            <Button disabled={!modal.supplierId || !modal.lines.length} onClick={() => run(() => erp.post('/purchase/bills', { supplierId: modal.supplierId, supplierBillNo: modal.supplierBillNo, direct: true, purchaseOrderId: modal.purchaseOrderId || undefined,
              freightAmount: Number(modal.freightAmount || 0), items: linesPayload(modal.lines) }), 'Purchase saved, stock added')}>Save purchase</Button>
          </div>
        )}
      </Modal>

      <Modal open={modal?.kind === 'return'} onClose={() => setModal(null)} title="Return goods to supplier" width={900}>
        {modal?.kind === 'return' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <ModalError />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 12 }}>
              <Field label="Supplier">{supplierSelect(modal.supplierId, v => setModal({ ...modal, supplierId: v }))}</Field>
              <Field label="Reason"><input style={inputStyle} value={modal.reason} onChange={e => setModal({ ...modal, reason: e.target.value })} /></Field>
            </div>
            <LineEditor lines={modal.lines} onChange={lines => { setModalError(''); setModal({ ...modal, lines }); }} />
            <Button disabled={!modal.supplierId || !modal.lines.length} onClick={() => run(() => erp.post('/purchase/returns', { ...modal, items: linesPayload(modal.lines) }), 'Return saved; gate pass issued')}>Save return</Button>
          </div>
        )}
      </Modal>

      {ledger && <PartyLedger type="suppliers" party={ledger} onClose={() => setLedger(null)} />}
    </Page>
  );
};

export default Purchases;
