// Stock per warehouse (box + pcs), item ledger, adjustments and physical counts.
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg, Badge, card } from '../../components/ui';
import { Download, ArrowLeft } from 'lucide-react';
import { Table, Tabs, useLoad, money, qtyFmt, dateTimeFmt, Status, ItemPicker, unitsOf, NeedWarehouse, localDay, useUrlTab } from '../../components/erp/common';
import { writeBook } from '../../components/erp/xlsx';

// entry = 'adjust' (/stock/quick-adjust) or 'count' (/stock/count/new): the form on its own page.
const Stock = ({ entry = null }) => {
  const { can } = useAuth();
  const [tab, setTab] = useUrlTab('stock');
  const [lowOnly, setLowOnly] = useState(false);
  const [filter, setFilter] = useState('');
  const stock = useLoad(() => erp.get('/stock', lowOnly ? { low: 1 } : {}).then(r => r.data), [lowOnly]);
  const [ledgerFor, setLedgerFor] = useState(null);
  const ledger = useLoad(() => (ledgerFor ? erp.get('/stock/movements', { variantId: ledgerFor.variantId }).then(r => r.data) : Promise.resolve([])), [ledgerFor]);
  const adjustments = useLoad(() => (tab === 'adjust' ? erp.get('/stock/adjustments').then(r => r.data) : Promise.resolve([])), [tab]);
  const counts = useLoad(() => (tab === 'count' ? erp.get('/stock/counts').then(r => r.data) : Promise.resolve([])), [tab]);
  const [lines, setLines] = useState(entry ? [] : null); // adjustment or count form
  const mode = entry || 'adjust';
  const [reason, setReason] = useState('damage');
  const [notes, setNotes] = useState('');
  const navigate = useNavigate();
  const [msg, setMsg] = useState(() => { const t = new URLSearchParams(window.location.search).get('saved'); return t ? { type: 'success', text: t } : null; });
  const canCost = can('cost.view');

  const rows = (stock.data || []).filter(r => !filter || `${r.ProductVariant?.Product?.name} ${r.ProductVariant?.sizeLabel} ${r.ProductVariant?.sku}`.toLowerCase().includes(filter.toLowerCase()));
  const totalValue = rows.reduce((a, r) => a + Number(r.stockValue || 0), 0);

  // Export the stock list as it is shown (filter and "Low stock only" applied).
  const exportStock = () => {
    const head = ['Warehouse', 'Item', 'Size', 'SKU', 'Stock', 'Pieces', 'Reserved', 'In transit', ...(can('cost.view') ? ['Avg cost /pc', 'Value'] : [])];
    const data = rows.map(r => [r.Warehouse?.code || '', r.ProductVariant?.Product?.name || '', r.ProductVariant?.sizeLabel || '', r.ProductVariant?.sku || '', r.display || '',
      Number(r.qty) || 0, Number(r.reservedQty) || 0, Number(r.inTransitQty) || 0, ...(can('cost.view') ? [Number(r.avgCost) || 0, Number(r.stockValue) || 0] : [])]);
    writeBook(`stock-${localDay()}`, [{ name: 'Stock', rows: [head, ...data] }], 'xlsx');
  };

  const addLine = (v) => {
    const units = unitsOf(v);
    setLines([...(lines || []), { variant: v, units, unitId: units[0]?.unitId, qty: '', counted: '' }]);
  };

  const submit = async () => {
    setMsg(null);
    try {
      if (mode === 'adjust') {
        const r = await erp.post('/stock/adjustments', { reason, notes, items: lines.map(l => ({ variantId: l.variant.id, unitId: l.unitId, qty: Number(l.qty) })) });
        navigate(`/stock?tab=adjust&saved=${encodeURIComponent(r.data.status === 'approved' ? `Adjustment ${r.data.docNo} applied` : `Adjustment ${r.data.docNo} sent for approval`)}`);
      } else {
        const r = await erp.post('/stock/counts', { notes, items: lines.map(l => ({ variantId: l.variant.id, countedQty: Number(l.counted) * (l.units.find(u => u.unitId === l.unitId)?.factor || 1) })) });
        navigate(`/stock?tab=count&saved=${encodeURIComponent(`Count ${r.data.docNo} sent for approval`)}`);
      }
    } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  };

  if (entry) {
    return (
      <Page title={mode === 'adjust' ? 'Quick stock adjustment' : 'Physical stock count'}
        subtitle={mode === 'adjust' ? 'Add (+) or remove (-) stock with a reason. It goes for approval unless you may approve it yourself.' : 'Enter what is on the shelf. The difference is applied after approval.'}
        actions={<Button variant="ghost" onClick={() => navigate(`/stock?tab=${mode}`)}><ArrowLeft size={15} /> Back to {mode === 'adjust' ? 'adjustments' : 'counts'}</Button>}>
        <NeedWarehouse>
          {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
          <div data-testid="stock-entry" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 900 }}>
            {mode === 'adjust' && (
              <Field label="Reason">
                <select style={inputStyle} value={reason} onChange={e => setReason(e.target.value)}>
                  {['damage', 'breakage', 'lost', 'found', 'correction', 'other'].map(r => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
                </select>
              </Field>
            )}
            <ItemPicker onPick={addLine} />
            {lines.map((l, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: 8, alignItems: 'center' }}>
                <span style={{ fontWeight: 700 }}>{l.variant.Product?.name} · {l.variant.sizeLabel}</span>
                <select style={inputStyle} value={l.unitId} onChange={e => setLines(lines.map((x, j) => (j === i ? { ...x, unitId: e.target.value } : x)))}>
                  {l.units.map(u => <option key={u.unitId} value={u.unitId}>{u.code}</option>)}
                </select>
                {mode === 'adjust'
                  ? <input type="number" placeholder="+ add / - remove" style={inputStyle} value={l.qty} onChange={e => setLines(lines.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
                  : <input type="number" min="0" placeholder="counted" style={inputStyle} value={l.counted} onChange={e => setLines(lines.map((x, j) => (j === i ? { ...x, counted: e.target.value } : x)))} />}
                <Button variant="ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</Button>
              </div>
            ))}
            <Field label="Notes"><input style={inputStyle} value={notes} onChange={e => setNotes(e.target.value)} /></Field>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}><Button variant="ghost" onClick={() => navigate(`/stock?tab=${mode}`)}>Cancel</Button><Button data-testid="stock-entry-save" disabled={!lines.length} onClick={submit}>{mode === 'adjust' ? 'Save adjustment' : 'Submit count'}</Button></div>
          </div>
        </NeedWarehouse>
      </Page>
    );
  }

  return (
    <Page title="Stock" subtitle="Stock of the selected warehouse. All quantities are kept in pieces and shown as boxes + pieces.">
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'stock', label: 'Stock' },
        { key: 'adjust', label: 'Adjustments', show: can('stock.adjust.request') || can('stock.adjust.approve') },
        { key: 'count', label: 'Stock count', show: can('stock.count') || can('stock.count.approve') },
      ]} />
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}

      {tab === 'stock' && (
        <>
          <div data-tour="stock-filter" style={{ display: 'flex', gap: 12, marginBottom: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            <input placeholder="Filter item / size / SKU" style={{ ...inputStyle, maxWidth: 300 }} value={filter} onChange={e => setFilter(e.target.value)} />
            <label style={{ display: 'flex', gap: 6, fontWeight: 700, fontSize: 13 }}><input type="checkbox" checked={lowOnly} onChange={e => setLowOnly(e.target.checked)} /> Low stock only</label>
            {can('cost.view') && <span style={{ marginLeft: 'auto', fontWeight: 800 }}>Stock value: {money(totalValue)}</span>}
            <Button variant="ghost" data-testid="stock-export" disabled={!rows.length} onClick={exportStock} style={{ marginLeft: can('cost.view') ? 0 : 'auto' }}><Download size={15} /> Export</Button>
          </div>
          <Table rows={rows} empty={stock.loading ? 'Loading...' : 'No stock'} onRow={r => can('stock.movements.view') && setLedgerFor(r)} columns={[
            { label: 'Warehouse', render: r => r.Warehouse?.code },
            { label: 'Item', render: r => <b>{r.ProductVariant?.Product?.name}</b> },
            { label: 'Size', render: r => r.ProductVariant?.sizeLabel },
            { label: 'Stock', render: r => <span>{r.display} {r.isLow && <Badge bg="#fee2e2" color="#b91c1c">low</Badge>}</span> },
            { label: 'Pieces', align: 'right', render: r => qtyFmt(r.qty) },
            { label: 'Reserved', align: 'right', render: r => qtyFmt(r.reservedQty) },
            { label: 'In transit', align: 'right', render: r => qtyFmt(r.inTransitQty) },
            ...(can('cost.view') ? [{ label: 'Avg cost /pc', align: 'right', render: r => money(r.avgCost) }, { label: 'Value', align: 'right', render: r => money(r.stockValue) }] : []),
          ]} />
        </>
      )}

      {(tab === 'adjust' || tab === 'count') && (
        <NeedWarehouse>
          <div style={{ marginBottom: 14 }}>
            {tab === 'adjust' ? (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {can('stock.adjust.request') && <Button data-testid="new-adjustment" onClick={() => navigate('/stock/adjustments/new')}>New adjustment</Button>}
                {can('stock.adjust.request') && <Button variant="ghost" onClick={() => navigate('/stock/quick-adjust')}>Quick +/- adjustment</Button>}
              </div>
            ) : <Button data-testid="new-count" onClick={() => navigate('/stock/count/new')}>New count</Button>}
          </div>
          {tab === 'adjust' ? (
            <>
              {canCost && (adjustments.data || []).length > 0 && (() => {
                const ok = (adjustments.data || []).filter(r => r.status === 'approved');
                const val = (r, sign) => (r.mode === 'physical' ? Number(sign > 0 ? r.gainValue : r.lossValue)
                  : r.Items.filter(i => Math.sign(Number(i.qtyPcs)) === sign).reduce((a, i) => a + Number(i.lineValue || 0), 0));
                const g = ok.reduce((a, r) => a + val(r, 1), 0); const l = ok.reduce((a, r) => a + val(r, -1), 0);
                return <div data-testid="adj-summary" style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 12, fontWeight: 800, fontSize: 13 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Approved adjustments in this list:</span>
                  <span style={{ color: '#15803d' }}>Gain Rs {money(g)}</span><span style={{ color: '#b91c1c' }}>Loss Rs {money(l)}</span>
                  <span>Net {g - l >= 0 ? '+' : '−'} Rs {money(Math.abs(g - l))}</span>
                </div>;
              })()}
              <Table rows={adjustments.data || []} onRow={r => navigate(`/stock/adjustments/${r.id}`)} columns={[
                { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateTimeFmt(r.date) },
                { label: 'Reason', wrap: true, render: r => <div style={{ maxWidth: 260 }}><b style={{ textTransform: 'capitalize' }}>{String(r.reason || '').replace(/_/g, ' ')}</b>{r.notes && <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>{r.notes}</div>}</div> },
                { label: 'Items', render: r => r.Items.map(i => <div key={i.id}>{i.ProductVariant?.Product?.name} {i.ProductVariant?.sizeLabel}</div>) },
                { label: 'System → physical', align: 'right', render: r => r.Items.map(i => <div key={i.id}>{r.mode === 'physical' ? `${qtyFmt(i.systemQty)} → ${qtyFmt(i.physicalQty)}` : '—'}</div>) },
                { label: 'Difference', align: 'right', render: r => r.Items.map(i => <div key={i.id} style={{ color: Number(i.qtyPcs) > 0 ? '#15803d' : '#b91c1c' }}><b>{Number(i.qtyPcs) > 0 ? '+' : ''}{qtyFmt(i.qtyPcs)}</b> pcs</div>) },
                ...(canCost ? [
                  { label: 'Gain', align: 'right', render: r => <span style={{ color: '#15803d', fontWeight: 800 }}>{money(r.mode === 'physical' ? r.gainValue : r.Items.filter(i => Number(i.qtyPcs) > 0).reduce((a, i) => a + Number(i.lineValue || 0), 0))}</span> },
                  { label: 'Loss', align: 'right', render: r => <span style={{ color: '#b91c1c', fontWeight: 800 }}>{money(r.mode === 'physical' ? r.lossValue : r.Items.filter(i => Number(i.qtyPcs) < 0).reduce((a, i) => a + Number(i.lineValue || 0), 0))}</span> },
                ] : []),
                { label: 'Status', render: r => <Status value={r.status} /> },
              ]} />
            </>
          ) : (
            <Table rows={counts.data || []} columns={[
              { label: 'No.', key: 'docNo' }, { label: 'Date', render: r => dateTimeFmt(r.date) },
              { label: 'Differences', render: r => r.Items.filter(i => Number(i.diffQty)).map(i => <div key={i.id}>{i.ProductVariant?.Product?.name} {i.ProductVariant?.sizeLabel}</div>) },
              { label: 'Qty', align: 'right', render: r => { const diff = r.Items.filter(i => Number(i.diffQty)); return diff.length ? diff.map(i => <div key={i.id}><b>{Number(i.diffQty) > 0 ? '+' : ''}{qtyFmt(i.diffQty)}</b> pcs</div>) : 'none'; } },
              { label: 'Status', render: r => <Status value={r.status} /> },
            ]} />
          )}
        </NeedWarehouse>
      )}

      <Modal open={!!ledgerFor} onClose={() => setLedgerFor(null)} title={`Item ledger · ${ledgerFor?.ProductVariant?.Product?.name || ''} ${ledgerFor?.ProductVariant?.sizeLabel || ''}`} width={900}>
        <Table rows={ledger.data || []} columns={[
          { label: 'Date', render: r => dateTimeFmt(r.movedAt) }, { label: 'WH', render: r => r.Warehouse?.code }, { label: 'Type', render: r => r.refType.replace(/_/g, ' ') },
          { label: 'Doc', key: 'refNo' }, { label: 'In', align: 'right', render: r => (Number(r.qtyIn) ? qtyFmt(r.qtyIn) : '') },
          { label: 'Out', align: 'right', render: r => (Number(r.qtyOut) ? qtyFmt(r.qtyOut) : '') }, { label: 'Balance', align: 'right', render: r => <b>{qtyFmt(r.balanceAfter)}</b> },
          ...(can('cost.view') ? [{ label: 'Cost /pc', align: 'right', render: r => money(r.unitCost) }] : []), { label: 'By', render: r => r.User?.name },
        ]} />
      </Modal>

    </Page>
  );
};

export default Stock;
