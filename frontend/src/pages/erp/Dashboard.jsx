// Owner / branch dashboard. Revenue = money received (posted receipts), shown next to
// sales booked and credit outstanding (D14).
import React, { useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';
import { AlertTriangle, Truck, ClipboardCheck, DoorOpen } from 'lucide-react';
import { Link } from 'react-router-dom';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { useGateCheck } from '../../utils/gateCheck';
import { Page, Notice, inputStyle, card } from '../../components/ui';
import { Table, useLoad, money, qtyFmt, localDay } from '../../components/erp/common';

const Tile = ({ label, value, sub }) => (
  <div style={{ ...card, padding: 18 }}>
    <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{label}</div>
    <div style={{ fontSize: 26, fontWeight: 900, color: 'var(--text-main)', marginTop: 6 }}>{value}</div>
    {sub && <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginTop: 4 }}>{sub}</div>}
  </div>
);

const Alert = ({ icon, label, count, to }) => (
  <Link to={to} style={{ ...card, padding: 14, display: 'flex', gap: 10, alignItems: 'center', textDecoration: 'none', color: 'var(--text-main)' }}>
    {icon}<span style={{ fontWeight: 700 }}>{label}</span><b style={{ marginLeft: 'auto', fontSize: 18 }}>{count}</b>
  </Link>
);

const ErpDashboard = () => {
  const { can, warehouseId } = useAuth();
  const gateCheck = useGateCheck();
  const [from, setFrom] = useState(`${localDay().slice(0, 8)}01`);
  const [to, setTo] = useState(localDay());
  const d = useLoad(() => erp.get('/analytics/dashboard', { from, to }).then(r => r.data), [from, to]);
  const t = d.data?.total || {};
  const all = warehouseId === 'all';
  const showProfit = can('profit.view');
  const showCost = can('cost.view');

  return (
    <Page title={all ? 'Business overview — all warehouses' : 'Dashboard'} subtitle="Revenue counts money received. Credit sales show in Sales booked until paid."
      actions={<>
        <input type="date" style={{ ...inputStyle, width: 160 }} value={from} onChange={e => setFrom(e.target.value)} />
        <input type="date" style={{ ...inputStyle, width: 160 }} value={to} onChange={e => setTo(e.target.value)} />
      </>}>
      {d.error && <Notice type="error">{d.error}</Notice>}
      {d.data && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div data-tour="dash-tiles" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
            <Tile label="Revenue received" value={money(t.revenueReceived)} sub={`Today ${money(t.revenueToday)} · retail ${money(t.retailReceived)} · wholesale ${money(t.wholesaleReceived)}`} />
            <Tile label="Sales booked" value={money(t.salesBooked)} sub={`Today ${money(t.salesBookedToday)} · retail ${money(t.retailBooked)} · wholesale ${money(t.wholesaleBooked)}`} />
            <Tile label="Credit outstanding" value={money(t.creditOutstanding)} sub="Invoices not yet paid" />
            {showProfit && <Tile label="Profit (received)" value={money(t.realisedProfit)} sub={`Booked profit ${money(t.bookedProfit)}`} />}
            <Tile label="Expenses" value={money(t.expenses)} />
            {showCost && <Tile label="Stock value" value={money(t.stockValue)} sub={`${qtyFmt(t.lowStock)} sizes low`} />}
            <Tile label="Customers owe" value={money(t.receivables)} />
            <Tile label="We owe suppliers" value={money(t.payables)} />
            <Tile label="Cash / bank" value={money(t.cash)} sub={`Bank ${money(t.bank)}`} />
          </div>

          <div data-tour="dash-alerts" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12 }}>
            <Alert icon={<ClipboardCheck size={18} />} label="Waiting approvals" count={d.data.counts.pendingApprovals} to="/approvals" />
            {gateCheck && <Alert icon={<DoorOpen size={18} />} label="Passes at the gate" count={d.data.counts.pendingGatePasses} to="/gate" />}
            <Alert icon={<ClipboardCheck size={18} />} label="Unbilled gate passes" count={d.data.counts.unbilledPasses} to="/delivery-passes" />
            <Alert icon={<Truck size={18} />} label="Transfers on the road" count={d.data.counts.inTransit} to="/transfers" />
            {gateCheck && <Alert icon={<AlertTriangle size={18} />} label="Overdue returnables" count={d.data.counts.overdueReturnables} to="/gate" />}
          </div>

          <div data-tour="dash-chart" style={{ ...card }}>
            <div style={{ fontWeight: 900, marginBottom: 10 }}>Money received per day</div>
            {d.data.daily.length === 0 ? <div style={{ color: 'var(--text-muted)' }}>No receipts in this period</div> : (
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={d.data.daily.map(x => ({ day: String(x.day).slice(5, 10), received: Number(x.received) }))} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--border-main)" />
                  <XAxis dataKey="day" tickLine={false} axisLine={false} tick={{ fill: 'var(--text-muted)', fontSize: 11 }} />
                  <YAxis tickLine={false} axisLine={false} width={70} tick={{ fill: 'var(--text-muted)', fontSize: 11 }} tickFormatter={v => money(v)} />
                  <Tooltip cursor={{ fill: 'rgba(var(--theme-primary-rgb),0.08)' }} formatter={v => [money(v), 'Received']} />
                  <Bar dataKey="received" fill="var(--theme-primary)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          {d.data.byWarehouse.length > 1 && (
            <div data-tour="dash-compare">
              <div style={{ fontWeight: 900, marginBottom: 8 }}>Warehouse comparison</div>
              <Table rows={d.data.byWarehouse} rowKey="warehouse" columns={[
                { label: 'Warehouse', render: r => <b>{r.warehouse.name}</b> },
                { label: 'Received', align: 'right', render: r => money(r.revenueReceived) }, { label: 'Booked', align: 'right', render: r => money(r.salesBooked) },
                { label: 'Credit due', align: 'right', render: r => money(r.creditOutstanding) },
                ...(showProfit ? [{ label: 'Profit (received)', align: 'right', render: r => money(r.realisedProfit) }] : []),
                { label: 'Expenses', align: 'right', render: r => money(r.expenses) },
                ...(showCost ? [{ label: 'Stock value', align: 'right', render: r => money(r.stockValue) }] : []),
                { label: 'Cash', align: 'right', render: r => money(r.cash) }, { label: 'Low stock', align: 'right', render: r => r.lowStock },
              ]} />
            </div>
          )}

          <div data-tour="dash-top" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
            <div><div style={{ fontWeight: 900, marginBottom: 8 }}>Top items</div>
              <Table rows={d.data.topProducts} rowKey="name" columns={[{ label: 'Item', render: r => `${r.name} · ${r.sizeLabel}` }, { label: 'Pcs', align: 'right', render: r => qtyFmt(r.qtyPcs) }, { label: 'Sales', align: 'right', render: r => money(r.total) }]} /></div>
            <div><div style={{ fontWeight: 900, marginBottom: 8 }}>Top customers</div>
              <Table rows={d.data.topCustomers} rowKey="name" columns={[{ label: 'Customer', key: 'name' }, { label: 'Sales', align: 'right', render: r => money(r.total) }, { label: 'Due', align: 'right', render: r => money(r.due) }]} /></div>
            <div><div style={{ fontWeight: 900, marginBottom: 8 }}>Top salesmen</div>
              <Table rows={d.data.topSalesmen} rowKey="name" columns={[{ label: 'Name', key: 'name' }, { label: 'Invoices', align: 'right', key: 'cnt' }, { label: 'Sales', align: 'right', render: r => money(r.total) }]} /></div>
          </div>
        </div>
      )}
    </Page>
  );
};

export default ErpDashboard;
