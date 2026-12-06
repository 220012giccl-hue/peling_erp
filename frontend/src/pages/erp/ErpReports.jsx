// Reports with date + warehouse filter (from the sidebar) and Excel export.
// Columns come from the first row; money/qty/date fields are formatted by their name.
import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, ShieldCheck } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, inputStyle, Notice, errMsg } from '../../components/ui';
import { Table, useLoad, money, qtyFmt, dateFmt, dateTimeFmt, localDay } from '../../components/erp/common';

const GROUPS = [
  { label: 'Sales', items: [
    { key: 'sales-register', label: 'Sales register', right: 'report.sales' },
    { key: 'sales-summary', label: 'Sales by person (salesman / customer / warehouse)', right: 'report.sales', by: ['salesman', 'customer', 'warehouse', 'type'] },
    { key: 'sales-by-product', label: 'Sales by item (product-wise)', right: 'report.sales' },
    { key: 'pending-deliveries', label: 'Pending deliveries', right: 'report.sales', noDates: true },
    { key: 'cancelled-invoices', label: 'Cancelled invoices', right: 'report.sales' },
  ] },
  { label: 'Profit', items: [
    { key: 'profit-summary', label: 'Profit by warehouse / customer / salesman', right: 'report.profit', by: ['warehouse', 'customer', 'salesman', 'type'] },
    { key: 'profit-by-invoice', label: 'Profit by invoice', right: 'report.profit' },
    { key: 'profit-by-item', label: 'Profit by item', right: 'report.profit' },
    { key: 'below-cost-sales', label: 'Sales below cost', right: 'report.profit' },
  ] },
  { label: 'Purchases', items: [
    { key: 'purchase-register', label: 'Purchase register', right: 'report.purchase' },
    { key: 'purchase-summary', label: 'Purchases by supplier / item', right: 'report.purchase', by: ['supplier', 'product'] },
    { key: 'open-purchase-orders', label: 'Open purchase orders', right: 'report.purchase', noDates: true },
    { key: 'unbilled-grns', label: 'Received but not billed', right: 'report.purchase', noDates: true },
    { key: 'bill-rate-differences', label: 'Bill rate vs PO rate', right: 'report.purchase' },
  ] },
  { label: 'Stock', items: [
    { key: 'stock-valuation', label: 'Stock value (purchase / retail / wholesale)', right: 'report.stock', noDates: true, totals: ['stockPcs', 'stockValue', 'retailValue', 'wholesaleValue'] },
    { key: 'stock-summary', label: 'Stock by warehouse', right: 'report.stock', noDates: true },
    { key: 'low-stock', label: 'Low stock', right: 'report.stock', noDates: true },
    { key: 'slow-stock', label: 'Slow / dead stock', right: 'report.stock', noDates: true, days: true },
    { key: 'in-transit', label: 'Stock in transit', right: 'report.stock', noDates: true },
    { key: 'stock-adjustments', label: 'Adjustments & counts', right: 'report.stock' },
    { key: 'transfer-register', label: 'Transfer register (with losses)', right: 'report.stock' },
  ] },
  { label: 'Gate', items: [
    { key: 'gate-register', label: 'Gate register', right: 'report.gatepass' },
    { key: 'gate-by-vehicle', label: 'By vehicle', right: 'report.gatepass' },
    { key: 'overdue-returnables', label: 'Overdue returnables', right: 'report.gatepass', noDates: true },
    { key: 'rejected-gate-passes', label: 'Rejected passes', right: 'report.gatepass' },
  ] },
  { label: 'Parties & cash', items: [
    { key: 'credit-limit-breaches', label: 'Credit limit breaches / overdue', right: 'report.party', noDates: true },
    { key: 'expenses', label: 'Expenses', right: 'report.cash' },
    { key: 'day-close', label: 'Day close differences', right: 'report.cash' },
    { key: 'tax', label: 'Sales tax', right: 'report.tax' },
  ] },
  { label: 'Control', items: [
    { key: 'audit-log', label: 'Audit log', right: 'audit.view' },
    { key: 'price-history', label: 'Price change history', right: 'price.view' },
    { key: 'approvals-log', label: 'Approvals log', right: 'approval.view' },
  ] },
];

const MONEY = /amount|total|value|profit|cost|price|due|sales|received|refund|loss|paid|balance|over|cash|difference|tax|rate|limit|expected|allocated|moved/i;
const QTY = /pcs|qty/i;
const DATE = /at$|date|day|seen|until|opened|closed/i;
const label = (k) => k.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase());

function autoCols(rows) {
  if (!rows?.length) return [];
  return Object.keys(rows[0]).map(k => {
    const sample = rows.find(r => r[k] !== null && r[k] !== undefined)?.[k];
    const isDate = DATE.test(k) && typeof sample === 'string' && /^\d{4}-\d{2}-\d{2}/.test(sample);
    const isNum = typeof sample === 'number' || (typeof sample === 'string' && sample !== '' && !Number.isNaN(Number(sample)) && !isDate && !/^0\d/.test(sample) && sample.length < 16 && !/No|no/.test(k));
    if (isDate) return { label: label(k), key: k, render: r => (/^\d{4}-\d{2}-\d{2}$/.test(String(r[k])) ? dateFmt(r[k]) : dateTimeFmt(r[k])) };
    if (isNum && QTY.test(k)) return { label: label(k), key: k, align: 'right', render: r => qtyFmt(r[k]) };
    if (isNum && MONEY.test(k)) return { label: label(k), key: k, align: 'right', render: r => (r[k] === null ? '' : money(r[k])) };
    if (isNum) return { label: label(k), key: k, align: 'right' };
    return { label: label(k), key: k, wrap: /reason|remarks|comment|notes|details/i.test(k) };
  });
}

const ErpReports = () => {
  const { can } = useAuth();
  const groups = GROUPS.map(g => ({ ...g, items: g.items.filter(i => can(i.right)) })).filter(g => g.items.length);
  const all = groups.flatMap(g => g.items);
  const [key, setKey] = useState(all[0]?.key);
  const rep = all.find(r => r.key === key);
  const [from, setFrom] = useState(`${localDay().slice(0, 8)}01`);
  const [to, setTo] = useState(localDay());
  const [by, setBy] = useState('');
  const [days, setDays] = useState(60);
  const data = useLoad(() => (key ? erp.get(`/analytics/reports/${key}`, { from, to, by: by || undefined, days: rep?.days ? days : undefined }).then(r => r.data) : Promise.resolve([])), [key, from, to, by, days]);
  const [check, setCheck] = useState(null);

  const rows = key === 'tax' ? null : (Array.isArray(data.data) ? data.data : []);
  const cols = rows ? autoCols(rows) : [];

  const exportXlsx = () => {
    const out = key === 'tax' ? [...(data.data?.sales || []).map(r => ({ side: 'sales', ...r })), ...(data.data?.purchases || []).map(r => ({ side: 'purchases', ...r }))] : rows;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(out), rep.label.slice(0, 30));
    XLSX.writeFile(wb, `${key}-${from}-${to}.xlsx`);
  };
  const runCheck = async () => {
    try { setCheck((await erp.get('/stock/check')).data); } catch (e) { setCheck({ error: errMsg(e) }); }
  };

  if (!all.length) return <Page title="Reports"><Notice type="info">You have no report rights.</Notice></Page>;
  return (
    <Page title="Reports" subtitle="Warehouse comes from the sidebar (owner/admin can pick All). Every total is a sum of saved entries."
      actions={<>
        <select data-tour="rep-pick" style={{ ...inputStyle, width: 300 }} value={key} onChange={e => { setKey(e.target.value); setBy(''); }}>
          {groups.map(g => <optgroup key={g.label} label={g.label}>{g.items.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</optgroup>)}
        </select>
        {rep?.by && <select style={{ ...inputStyle, width: 150 }} value={by || rep.by[0]} onChange={e => setBy(e.target.value)}>{rep.by.map(b => <option key={b} value={b}>by {b}</option>)}</select>}
        {rep?.days && <input type="number" min="1" title="days without a sale" style={{ ...inputStyle, width: 90 }} value={days} onChange={e => setDays(e.target.value)} />}
        {!rep?.noDates && <><input type="date" style={{ ...inputStyle, width: 160 }} value={from} onChange={e => setFrom(e.target.value)} />
          <input type="date" style={{ ...inputStyle, width: 160 }} value={to} onChange={e => setTo(e.target.value)} /></>}
        {can('report.export') && <Button variant="ghost" onClick={exportXlsx}><Download size={15} /> Excel</Button>}
        <Button variant="ghost" onClick={() => window.print()}>Print</Button>
        {(can('stock.viewAll') || can('audit.view')) && <Button variant="ghost" onClick={runCheck}><ShieldCheck size={15} /> Consistency check</Button>}
      </>}>
      {check && (
        <div style={{ marginBottom: 14 }}>
          {check.error ? <Notice type="error">{check.error}</Notice>
            : check.problems.length === 0 ? <Notice type="success">All good: {check.stockRows} stock rows, {check.invoices} invoices and {check.bills} bills match their entries.</Notice>
            : <><Notice type="error">{check.problems.length} problem(s) found. Show this list to the admin.</Notice><Table rows={check.problems} columns={autoCols(check.problems)} /></>}
        </div>
      )}
      {data.error && <Notice type="error">{data.error}</Notice>}
      {key === 'tax' ? (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          {['sales', 'purchases'].map(side => (
            <div key={side}><div style={{ fontWeight: 900, marginBottom: 8, textTransform: 'capitalize' }}>{side}</div>
              <Table rows={data.data?.[side] || []} rowKey="taxPercent" columns={[{ label: 'Tax %', key: 'taxPercent' }, { label: 'Taxable', align: 'right', render: r => money(r.taxable) }, { label: 'Tax', align: 'right', render: r => money(r.tax) }]} /></div>
          ))}
        </div>
      ) : (
        <>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 700, marginBottom: 8 }}>{data.loading ? 'Loading...' : `${rows.length} rows`}</div>
          {rep?.totals && rows.length > 0 && (
            <div data-testid="report-totals" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              {rep.totals.filter(k => k in rows[0]).map(k => (
                <div key={k} style={{ border: '1px solid var(--border-main)', borderRadius: 12, padding: '10px 14px', background: 'var(--bg-surface)', minWidth: 160 }}>
                  <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Total {label(k).toLowerCase()}</div>
                  <div style={{ fontSize: 18, fontWeight: 900 }}>{QTY.test(k) ? qtyFmt(rows.reduce((t, r) => t + Number(r[k] || 0), 0)) : `Rs ${money(rows.reduce((t, r) => t + Number(r[k] || 0), 0))}`}</div>
                </div>
              ))}
            </div>
          )}
          <Table rows={rows} rowKey="docNo" empty={data.loading ? 'Loading...' : 'No data'} columns={cols} />
        </>
      )}
    </Page>
  );
};

export default ErpReports;
