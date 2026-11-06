// Reports with date + warehouse filter (from the sidebar) and Excel export.
import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { Download } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, inputStyle, Notice } from '../../components/ui';
import { Table, useLoad, money, qtyFmt, dateFmt, dateTimeFmt } from '../../components/erp/common';

const m = (k) => ({ label: k.replace(/([A-Z])/g, ' $1'), key: k, align: 'right', render: r => money(r[k]) });

const REPORTS = [
  { key: 'sales-register', label: 'Sales register', right: 'report.sales', cols: [
    { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateFmt(r.invoiceDate) }, { label: 'WH', key: 'warehouse' }, { label: 'Type', key: 'saleType' }, { label: 'Customer', key: 'customer' },
    m('grandTotal'), m('receivedAmount'), m('dueAmount'), { label: 'Payment', key: 'paymentStatus' }, { label: 'Status', key: 'status' }, { label: 'Salesman', key: 'salesman' }] },
  { key: 'profit-by-item', label: 'Profit by item', right: 'report.profit', cols: [
    { label: 'Item', key: 'item' }, { label: 'Size', key: 'size' }, { label: 'Pcs', align: 'right', render: r => qtyFmt(r.qtyPcs) }, m('sales'), m('cost'), m('profit')] },
  { key: 'purchase-register', label: 'Purchase register', right: 'report.purchase', cols: [
    { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateFmt(r.billDate) }, { label: 'Supplier bill', key: 'supplierBillNo' }, { label: 'WH', key: 'warehouse' }, { label: 'Supplier', key: 'supplier' },
    m('grandTotal'), m('paidAmount'), m('dueAmount'), { label: 'Status', key: 'paymentStatus' }] },
  { key: 'stock-summary', label: 'Stock by warehouse', right: 'report.stock', cols: [
    { label: 'Item', key: 'item' }, { label: 'Size', key: 'size' }, { label: 'SKU', key: 'sku' }, { label: 'WH', key: 'warehouse' },
    { label: 'Pcs', align: 'right', render: r => qtyFmt(r.qty) }, { label: 'Reserved', align: 'right', render: r => qtyFmt(r.reservedQty) }, { label: 'In transit', align: 'right', render: r => qtyFmt(r.inTransitQty) }, m('stockValue')] },
  { key: 'expenses', label: 'Expenses', right: 'report.cash', cols: [{ label: 'Category', key: 'category' }, { label: 'Type', key: 'nature' }, { label: 'WH', key: 'warehouse' }, { label: 'Count', key: 'cnt', align: 'right' }, m('total')] },
  { key: 'gate-register', label: 'Gate register', right: 'report.gatepass', cols: [
    { label: 'No.', key: 'docNo' }, { label: 'Dir', key: 'direction' }, { label: 'Type', key: 'type' }, { label: 'Ref', key: 'refNo' }, { label: 'Party', key: 'partyName' },
    { label: 'Vehicle', key: 'vehicleNo' }, { label: 'Status', key: 'status' }, { label: 'Issued', render: r => dateTimeFmt(r.issuedAt) }, { label: 'Verified', render: r => dateTimeFmt(r.verifiedAt) }, { label: 'By', key: 'verifiedBy' }] },
  { key: 'tax', label: 'Sales tax', right: 'report.tax' },
];

const ErpReports = () => {
  const { can } = useAuth();
  const available = REPORTS.filter(r => can(r.right));
  const [key, setKey] = useState(available[0]?.key);
  const today = new Date();
  const [from, setFrom] = useState(new Date(today.getFullYear(), today.getMonth(), 1).toISOString().slice(0, 10));
  const [to, setTo] = useState(today.toISOString().slice(0, 10));
  const rep = REPORTS.find(r => r.key === key);
  const data = useLoad(() => (key ? erp.get(`/analytics/reports/${key}`, { from, to }).then(r => r.data) : Promise.resolve([])), [key, from, to]);

  const exportXlsx = () => {
    const rows = key === 'tax' ? [...(data.data?.sales || []).map(r => ({ side: 'sales', ...r })), ...(data.data?.purchases || []).map(r => ({ side: 'purchases', ...r }))] : data.data || [];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), rep.label.slice(0, 30));
    XLSX.writeFile(wb, `${key}-${from}-${to}.xlsx`);
  };

  if (!available.length) return <Page title="Reports"><Notice type="info">You have no report rights.</Notice></Page>;
  return (
    <Page title="Reports" subtitle="Warehouse comes from the sidebar (owner/admin can pick All). Every total is a sum of saved entries."
      actions={<>
        <select style={{ ...inputStyle, width: 220 }} value={key} onChange={e => setKey(e.target.value)}>{available.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
        <input type="date" style={{ ...inputStyle, width: 160 }} value={from} onChange={e => setFrom(e.target.value)} />
        <input type="date" style={{ ...inputStyle, width: 160 }} value={to} onChange={e => setTo(e.target.value)} />
        {can('report.export') && <Button variant="ghost" onClick={exportXlsx}><Download size={15} /> Excel</Button>}
        <Button variant="ghost" onClick={() => window.print()}>Print</Button>
      </>}>
      {data.error && <Notice type="error">{data.error}</Notice>}
      {key === 'tax' ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          {['sales', 'purchases'].map(side => (
            <div key={side}><div style={{ fontWeight: 900, marginBottom: 8, textTransform: 'capitalize' }}>{side}</div>
              <Table rows={data.data?.[side] || []} rowKey="taxPercent" columns={[{ label: 'Tax %', key: 'taxPercent' }, m('taxable'), m('tax')]} /></div>
          ))}
        </div>
      ) : (
        <Table rows={Array.isArray(data.data) ? data.data : []} rowKey="docNo" empty={data.loading ? 'Loading...' : 'No data in this period'} columns={rep.cols} />
      )}
    </Page>
  );
};

export default ErpReports;
