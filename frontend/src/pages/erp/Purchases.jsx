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
import { Page, Button, Notice, errMsg } from '../../components/ui';
import { Table, Tabs, useUrlTab, ReturnBadge, returnRowStyle, useLoad, money, qtyFmt, Status, NeedWarehouse, dateTimeFmt, printPage, viewPage, DocButtons } from '../../components/erp/common';
import PartyLedger from '../../components/erp/PartyLedger';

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

const TABS = ['orders', 'bills', 'returns', 'suppliers'];

const Purchases = () => {
  const { can, access, warehouseId } = useAuth();
  const navigate = useNavigate();
  const warehouseName = (access.warehouses || []).find(w => w.id === warehouseId)?.name;
  const query = new URLSearchParams(window.location.search);
  const [tab, setTab] = useUrlTab('orders', TABS);
  const savedText = query.get('saved');
  const [msg, setMsg] = useState(savedText ? { type: 'success', text: savedText === '1' ? 'Purchase order saved' : savedText } : null);
  const suppliers = useLoad(() => (can('supplier.view') ? erp.get('/parties/suppliers').then(r => r.data) : Promise.resolve([])));
  const orders = useLoad(() => (tab === 'orders' ? erp.get('/purchase/orders').then(r => r.data) : Promise.resolve([])), [tab]);
  const bills = useLoad(() => (tab === 'bills' ? erp.get('/purchase/bills').then(r => r.data) : Promise.resolve([])), [tab]);
  const returns = useLoad(() => (tab === 'returns' ? erp.get('/purchase/returns').then(r => r.data) : Promise.resolve([])), [tab]);

  const [ledger, setLedger] = useState(null);
  const run = async (fn, text) => {
    setMsg(null);
    try { await fn(); setMsg({ type: 'success', text }); [orders, bills, returns, suppliers].forEach(x => x.reload()); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };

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
        {tab === 'suppliers' && can('supplier.manage') && <Button data-testid="add-supplier" onClick={() => navigate('/purchases/suppliers/new')}><Plus size={15} /> Supplier</Button>}
        {tab === 'orders' && can('po.create') && <Button data-testid="new-po" onClick={() => navigate('/purchases/orders/new')}><Plus size={15} /> Purchase order</Button>}
        {tab === 'bills' && can('pbill.create') && <Button data-testid="new-purchase" onClick={() => navigate('/purchases/new')}><Plus size={15} /> New purchase</Button>}
        {tab === 'returns' && can('preturn.create') && <Button data-testid="new-preturn" onClick={() => navigate('/purchases/returns/new')}><Plus size={15} /> Purchase return</Button>}
      </NeedWarehouse>}>
      <Tabs value={tab} onChange={t => { setTab(t); setMsg(null); }} tabs={[
        { key: 'orders', label: 'Purchase orders' }, { key: 'bills', label: 'Purchases' },
        { key: 'returns', label: 'Returns' }, { key: 'suppliers', label: 'Suppliers', show: can('supplier.view') },
      ]} />
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}

      {tab === 'suppliers' && <Table rows={suppliers.data || []} onRow={s => setLedger(s)} empty={suppliers.loading ? 'Loading...' : 'No suppliers yet. Add one with the "Supplier" button.'} columns={[
        { label: 'Code', key: 'code' }, { label: 'Name', render: r => <b>{r.name}</b> }, { label: 'Company', render: r => r.companyName || '—' }, { label: 'Contact person', key: 'contactPerson' }, { label: 'Phone', key: 'phone' }, { label: 'City', key: 'city' },
        { label: 'We owe', align: 'right', render: r => <b>{money(r.balance)}</b> },
        { label: '', render: r => (
          <div style={{ display: 'flex', gap: 6 }} onClick={e => e.stopPropagation()}>
            <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setLedger(r)}>Account</Button>
            {can('supplier.manage') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => navigate(`/purchases/suppliers/${r.id}`)}>Edit</Button>}
          </div>
        ) },
      ]} />}

      {tab === 'orders' && <Table rows={orders.data || []} empty={orders.loading ? 'Loading...' : 'No purchase orders yet'} columns={[
        { label: 'PO', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.orderDate) }, { label: 'Supplier', render: r => r.Supplier?.name },
        { label: 'Deliver to', render: r => r.DeliveryWarehouse?.code }, { label: 'Value', align: 'right', render: r => money(r.grandTotal) },
        { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => (
          <div style={{ display: 'flex', gap: 6 }}>
            <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => viewPage(`/print/po/${r.id}`)}>View</Button>
            <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => printPage(`/print/po/${r.id}`)}>Print</Button>
            {can('po.create') && r.status !== 'cancelled' && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => navigate(`/purchases/orders/${r.id}`)}>Edit</Button>}
            {can('pbill.create') && can('grn.create') && r.status !== 'cancelled' && r.deliveryWarehouseId === warehouseId && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => navigate(`/purchases/new?order=${encodeURIComponent(r.docNo)}`)}>Purchase</Button>}
            {can('po.cancel') && ['draft', 'pending_approval', 'approved'].includes(r.status) && <Button variant="danger" style={{ padding: '5px 10px' }} onClick={() => run(() => erp.post(`/purchase/orders/${r.id}/cancel`, { reason: 'cancelled' }), 'Order cancelled')}>Cancel</Button>}
          </div>
        ) },
      ]} />}

      {tab === 'bills' && <Table rows={bills.data || []} rowStyle={r => returnRowStyle(r.returnedAmount, r.grandTotal)} empty={bills.loading ? 'Loading...' : 'No purchases yet'} columns={[
        { label: 'Purchase no.', key: 'docNo' }, { label: 'From order', render: r => r.Order?.docNo || '' }, { label: 'Supplier bill', key: 'supplierBillNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.billDate) }, { label: 'Supplier', render: r => r.Supplier?.name },
        { label: 'Items', wrap: true, render: r => (r.Items || []).map(i => `${i.ProductVariant?.Product?.name || ''} ${i.ProductVariant?.sizeLabel || ''}: ${qtyFmt(i.qty)}${Number(i.bonusQty) ? ` + ${qtyFmt(i.bonusQty)} bonus` : ''} ${i.Unit?.code || ''}`).join(', ') },
        { label: 'Total', align: 'right', render: r => money(r.grandTotal) },
        { label: 'Status', render: r => <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}><Status value={r.status} /><ReturnBadge returned={r.returnedAmount} total={r.grandTotal} /></span> },
        { label: '', render: r => (
          <div style={{ display: 'flex', gap: 6 }}>
            <DocButtons url={`/print/pbill/${r.id}`} testid="pbill" />
            {can('preturn.create') && r.status === 'posted' && Number(r.returnedAmount) < Number(r.grandTotal) - 0.005 && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => navigate(`/purchases/returns/new?bill=${r.id}`)}>Return</Button>}
          </div>
        ) },
      ]} />}

      {tab === 'returns' && <Table rows={returns.data || []} empty={returns.loading ? 'Loading...' : 'No purchase returns yet'} columns={[
        { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.returnDate) }, { label: 'Supplier', render: r => r.Supplier?.name }, { label: 'Against', render: r => (r.Bill ? r.Bill.docNo : 'Open return') }, { label: 'Reason', key: 'reason' },
        { label: 'Items', wrap: true, render: r => (r.Items || []).map(i => `${i.ProductVariant?.Product?.name || ''} ${i.ProductVariant?.sizeLabel || ''}: ${qtyFmt(i.qty)} ${i.Unit?.code || ''}`).join(', ') },
        { label: 'Amount', align: 'right', render: r => money(r.totalAmount) }, { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => <DocButtons url={`/print/preturn/${r.id}`} testid="preturn" /> },
      ]} />}

      {ledger && <PartyLedger type="suppliers" party={ledger} onClose={() => setLedger(null)} />}
    </Page>
  );
};

export default Purchases;
