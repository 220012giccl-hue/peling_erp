// Sale screen for retail (fast counter) and wholesale (registered customer, credit).
// Prices and totals come from the server preview; the server checks limits again on save.
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Trash2, PauseCircle, PlayCircle, Printer, UserPlus, Eye } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Button, Field, Modal, Notice, inputStyle, card, errMsg, Badge } from '../ui';
import { ItemPicker, unitsOf, money, qtyFmt, ApprovalPrompt, approvalKey, NeedWarehouse, useLoad, printPage, viewPage } from './common';
import { tableKeyNav } from './keynav';
import NewCustomerModal from './NewCustomerModal';

// quote: a quotation to bill (new object each time); onQuoteClosed tells the parent it was billed or dropped.
const SaleScreen = ({ saleType, quote, onQuoteClosed }) => {
  const { can, warehouseId, access } = useAuth();
  const negativeOk = !!(access.warehouses || []).find(w => w.id === warehouseId)?.allowNegativeStock;
  const navigate = useNavigate();
  const retail = saleType === 'retail';
  const [customer, setCustomer] = useState(null);
  const [customerQuery, setCustomerQuery] = useState('');
  const [customers, setCustomers] = useState([]);
  const [custHi, setCustHi] = useState(0);
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  useEffect(() => { setCustHi(0); }, [customers]);
  const [lines, setLines] = useState([]);
  const [preview, setPreview] = useState(null);
  const [payments, setPayments] = useState({ cash: '', card: '', bank: '' });
  const [extraCharges, setExtraCharges] = useState('');
  const [notes, setNotes] = useState('');
  const [approvals, setApprovals] = useState({});
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const [heldOpen, setHeldOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fromQuote, setFromQuote] = useState(null); // { id, docNo, missing }
  const timer = useRef(null);
  const searchRef = useRef(null);
  const session = useLoad(() => (retail ? erp.get('/selling/sessions/current').then(r => r.data) : Promise.resolve(null)));
  const held = useLoad(() => (retail && heldOpen ? erp.get('/selling/invoices/held').then(r => r.data) : Promise.resolve([])), [heldOpen]);
  const [sessionForm, setSessionForm] = useState(null);

  useEffect(() => {
    if (!customerQuery.trim()) { setCustomers([]); return undefined; }
    const t = setTimeout(() => erp.get('/parties/customers', { search: customerQuery, type: retail ? undefined : undefined }).then(r => setCustomers(r.data)).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [customerQuery]); // eslint-disable-line react-hooks/exhaustive-deps

  // Quotation to invoice: fills the bill, which stays fully editable until it is saved.
  useEffect(() => {
    if (!quote) return undefined;
    let stale = false;
    (async () => {
      const restored = [];
      for (const it of quote.Items) {
        const s = await erp.get('/catalog/variants/search', { q: it.ProductVariant.sku });
        const v = s.data.find(x => x.id === it.variantId);
        if (v) restored.push({ variant: v, units: unitsOf(v), unitId: it.unitId, qty: Number(it.qty), discountPercent: Number(it.discountPercent) || '', rate: '' });
      }
      const walkIn = !!quote.Customer?.isWalkIn;
      const found = walkIn ? null : (await erp.get('/parties/customers', { search: quote.Customer?.name })).data.find(c => c.id === quote.customerId);
      if (stale) return;
      setFromQuote({ id: quote.id, docNo: quote.docNo, missing: quote.Items.length - restored.length, customerName: walkIn ? quote.customerName : undefined, customerPhone: walkIn ? quote.customerPhone : undefined });
      setLines(restored);
      setCustomer(walkIn ? null : (found || quote.Customer));
    })().catch(e => setError(errMsg(e)));
    return () => { stale = true; };
  }, [quote]);

  const items = () => lines.map(l => ({ variantId: l.variant.id, unitId: l.unitId, qty: Number(l.qty), ...(l.discountPercent !== '' ? { discountPercent: Number(l.discountPercent) } : {}),
    ...(l.rate !== '' ? { rate: Number(l.rate) } : {}) }));
  const paymentList = () => Object.entries(payments).filter(([, v]) => Number(v) > 0).map(([method, amount]) => ({ method, amount: Number(amount) }));

  // Live preview
  useEffect(() => {
    clearTimeout(timer.current);
    if (!lines.length || !warehouseId || warehouseId === 'all') { setPreview(null); return; }
    timer.current = setTimeout(async () => {
      try {
        const r = await erp.post('/selling/preview', { saleType, customerId: customer?.id, quotationId: fromQuote?.id, items: items(), payments: paymentList(), extraCharges: Number(extraCharges || 0), approvals });
        setPreview(r.data);
        setError('');
      } catch (e) { setError(errMsg(e)); }
    }, 250);
  }, [lines, customer, payments, extraCharges, approvals, fromQuote]); // eslint-disable-line react-hooks/exhaustive-deps

  const addItem = (v, scannedUnitId) => {
    const units = unitsOf(v);
    const unit = units.find(u => u.unitId === scannedUnitId) || units.find(u => (retail ? u.isRetailDefault : u.isWholesaleDefault)) || units[0];
    const same = lines.findIndex(l => l.variant.id === v.id && l.unitId === unit.unitId);
    if (same >= 0) setLines(lines.map((l, i) => (i === same ? { ...l, qty: Number(l.qty) + 1 } : l)));
    else setLines([...lines, { variant: v, units, unitId: unit.unitId, qty: 1, discountPercent: '', rate: '' }]);
  };
  const setLine = (i, k, v) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));

  const total = preview?.totals?.grandTotal || 0;
  const paid = paymentList().reduce((a, p) => a + p.amount, 0);
  const credit = Math.max(0, total - paid);
  const change = retail && paid > total ? paid - total : 0;

  const reset = () => { setLines([]); setPayments({ cash: '', card: '', bank: '' }); setExtraCharges(''); setNotes(''); setApprovals({}); setPreview(null); setCustomer(null); setFromQuote(null); };

  const save = async (hold = false, extraApprovals = approvals) => {
    setSaving(true);
    setError('');
    try {
      const payList = paymentList();
      // Cash given above the total is change, not a payment.
      if (retail && paid > total && payList.length) {
        let over = paid - total;
        for (const p of payList) { const cut = Math.min(over, p.amount); p.amount -= cut; over -= cut; }
      }
      const r = await erp.post('/selling/invoices', { saleType, customerId: customer?.id, quotationId: fromQuote?.id, customerName: fromQuote?.customerName, customerPhone: fromQuote?.customerPhone, items: items(), payments: hold ? [] : payList.filter(p => p.amount > 0),
        extraCharges: Number(extraCharges || 0), notes, hold, approvals: extraApprovals, sessionId: session.data?.id });
      if (hold) { reset(); held.reload(); return; }
      setDone({ ...r.data, change });
      // The bill and its gate pass print at once (default paper); the window below can print again.
      printPage(`/print/invoice/${r.data.id}`);
      reset();
      onQuoteClosed?.();
    } catch (e) {
      if (e.response?.status === 409 && e.response.data?.code === 'NEEDS_APPROVAL') setPending({ ...e.response.data });
      else setError(errMsg(e));
    } finally { setSaving(false); }
  };

  const resume = async (inv) => {
    const restored = [];
    for (const it of inv.Items) {
      const s = await erp.get('/catalog/variants/search', { q: it.ProductVariant.sku });
      const v = s.data.find(x => x.id === it.variantId);
      if (v) restored.push({ variant: v, units: unitsOf(v), unitId: it.unitId, qty: Number(it.qty), discountPercent: Number(it.discountPercent) || '', rate: '' });
    }
    setLines(restored);
    if (inv.Customer && !inv.Customer.isWalkIn) setCustomer(inv.Customer);
    await erp.del(`/selling/invoices/${inv.id}`);
    setHeldOpen(false);
  };

  const pLine = (i) => preview?.lines?.[i];
  const stockOf = (v) => (v.Stocks?.[0] ? Number(v.Stocks[0].qty) : 0);
  const shortLines = negativeOk ? 0 : [...new Set(lines.map(l => l.variant.id))].filter(id => {
    const ls = lines.filter(l => l.variant.id === id);
    return ls.reduce((a, l) => a + Number(l.qty || 0) * (l.units.find(u => u.unitId === l.unitId)?.factor || 1), 0) > stockOf(ls[0].variant) + 1e-9;
  }).length;

  return (
    <NeedWarehouse>
      {retail && (
        <div data-tour="pos-session" style={{ ...card, padding: 12, marginBottom: 14, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          {session.data
            ? <><Badge bg="#dcfce7" color="#15803d">Counter open</Badge><span style={{ fontSize: 13, fontWeight: 700 }}>Expected cash {money(session.data.expectedCash)}</span>
              {can('session.close') && <Button variant="ghost" style={{ padding: '6px 12px' }} onClick={() => setSessionForm({ mode: 'close', countedCash: '' })}>Day close</Button>}</>
            : can('session.open') && <><Badge>Counter closed</Badge><Button variant="ghost" style={{ padding: '6px 12px' }} onClick={() => setSessionForm({ mode: 'open', openingCash: '' })}>Open counter</Button></>}
          <div data-tour="pos-hold" style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <Button variant="ghost" style={{ padding: '6px 12px' }} disabled={!lines.length || !!fromQuote} onClick={() => save(true)}><PauseCircle size={15} /> Hold</Button>
            <Button variant="ghost" style={{ padding: '6px 12px' }} onClick={() => setHeldOpen(true)}><PlayCircle size={15} /> Held bills</Button>
          </div>
        </div>
      )}

      {fromQuote && (
        <div style={{ marginBottom: 14 }}>
          <Notice type="info">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span>Making an invoice from quotation {fromQuote.docNo}{fromQuote.customerName ? ` for ${fromQuote.customerName}` : ''}. Change anything you need, then save.{fromQuote.missing > 0 ? ` ${fromQuote.missing} item(s) are no longer active and were left out.` : ''}</span>
              <Button variant="ghost" style={{ padding: '4px 10px' }} onClick={() => { reset(); onQuoteClosed?.(); }}>Drop</Button>
            </div>
          </Notice>
        </div>
      )}

      <div className="sale-grid">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ ...card, padding: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8 }}>
              <div data-tour="sale-customer" style={{ position: 'relative' }}>
                {customer
                  ? <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', background: 'var(--bg-body)', borderRadius: 10 }}>
                      <span><b>{customer.name}</b> {customer.shopName && `· ${customer.shopName}`} · {customer.phone} · balance <b>{money(customer.balance)}</b>
                        {Number(customer.creditLimit) > 0 && ` / limit ${money(customer.creditLimit)}`}</span>
                      <Button variant="ghost" style={{ padding: '4px 10px' }} onClick={() => setCustomer(null)}>Change</Button>
                    </div>
                  : <div style={{ display: 'flex', gap: 8 }}><input placeholder={retail ? 'Walk-in customer (or search a registered customer)' : 'Search wholesale customer (required)'} style={inputStyle}
                      value={customerQuery} onChange={e => setCustomerQuery(e.target.value)}
                      onKeyDown={e => {
                        if (!customers.length) return;
                        if (e.key === 'ArrowDown') { e.preventDefault(); setCustHi(h => Math.min(h + 1, customers.length - 1)); }
                        else if (e.key === 'ArrowUp') { e.preventDefault(); setCustHi(h => Math.max(h - 1, 0)); }
                        else if (e.key === 'Enter') { e.preventDefault(); const c = customers[custHi]; if (c) { setCustomer(c); setCustomerQuery(''); setCustomers([]); } }
                        else if (e.key === 'Escape') { setCustomers([]); }
                      }} />{can('customer.manage') && <Button variant="ghost" style={{ whiteSpace: 'nowrap' }} onClick={() => setNewCustomerOpen(true)}><UserPlus size={15} /> New customer</Button>}</div>}
                {!customer && customers.length > 0 && (
                  <div style={{ position: 'absolute', zIndex: 20, top: '100%', left: 0, right: 0, background: 'var(--bg-surface)', border: '1px solid var(--border-main)', borderRadius: 10, maxHeight: 240, overflowY: 'auto' }}>
                    {customers.map((c, i) => <button key={c.id} tabIndex={-1} onMouseEnter={() => setCustHi(i)} onMouseDown={e => e.preventDefault()} onClick={() => { setCustomer(c); setCustomerQuery(''); setCustomers([]); }} style={{ display: 'block', width: '100%', textAlign: 'left', padding: 10, border: 'none', borderBottom: '1px solid var(--border-main)', background: i === custHi ? 'var(--theme-100)' : 'transparent', cursor: 'pointer', color: 'var(--text-main)' }}>
                      <b>{c.name}</b> · {c.phone} · {c.customerType} · balance {money(c.balance)}</button>)}
                  </div>
                )}
              </div>
              <ItemPicker onPick={addItem} autoFocus inputRef={searchRef} />
            </div>
          </div>

          <div data-tour="sale-lines" style={{ ...card, padding: 0, overflowX: 'auto' }}>
            <table onKeyDown={e => tableKeyNav(e, { onLastRow: () => searchRef.current?.focus() })} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr style={{ background: 'var(--bg-body)', color: 'var(--text-muted)', fontSize: 11, textAlign: 'left' }}>
                <th style={{ padding: 10 }}>Item</th><th>Unit</th><th>Qty</th><th>Rate</th><th>Disc %</th><th style={{ textAlign: 'right', padding: 10 }}>Amount</th><th />
              </tr></thead>
              <tbody>
                {!lines.length && <tr><td colSpan={7} style={{ padding: 30, textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>Scan or search an item to start</td></tr>}
                {lines.map((l, i) => {
                  const p = pLine(i);
                  const stock = l.variant.Stocks?.[0] ? Number(l.variant.Stocks[0].qty) : 0;
                  const factor = l.units.find(u => u.unitId === l.unitId)?.factor || 1;
                  // Pieces of this size on all lines of the bill, against what this warehouse has.
                  const wantedPcs = lines.filter(x => x.variant.id === l.variant.id).reduce((a, x) => a + Number(x.qty || 0) * (x.units.find(u => u.unitId === x.unitId)?.factor || 1), 0);
                  const short = !negativeOk && wantedPcs > stock + 1e-9;
                  const canHave = Math.floor((stock + 1e-9) / factor);
                  return (
                    <tr key={i} data-testid="sale-line" style={{ borderTop: '1px solid var(--border-main)', background: short ? 'rgba(225,29,72,0.06)' : undefined }}>
                      <td style={{ padding: 8 }}><b>{l.variant.Product?.name}</b><div style={{ fontSize: 11, color: short ? '#e11d48' : 'var(--text-muted)', fontWeight: short ? 800 : 400 }}>{l.variant.sizeLabel} · in stock {qtyFmt(stock)} pcs{factor > 1 ? ` (${qtyFmt(stock / factor)} ${l.units.find(u => u.unitId === l.unitId)?.code})` : ''}</div>
                        {short && <div data-testid="stock-short" style={{ fontSize: 11, color: '#e11d48', fontWeight: 800 }}>{stock <= 0 ? 'Out of stock in this warehouse' : `Not enough stock: only ${qtyFmt(stock)} pcs here${factor > 1 ? ` (max ${canHave} ${l.units.find(u => u.unitId === l.unitId)?.code})` : ''}`}</div>}</td>
                      <td><select style={{ ...inputStyle, padding: 6, width: 100 }} value={l.unitId} onChange={e => setLine(i, 'unitId', e.target.value)}>
                        {l.units.map(u => <option key={u.unitId} value={u.unitId}>{u.code}{u.factor > 1 ? ` (${u.factor})` : ''}</option>)}</select></td>
                      <td><input type="number" min="0" step="any" aria-label="Quantity" style={{ ...inputStyle, padding: 6, width: 70, borderColor: short ? '#e11d48' : undefined, color: short ? '#e11d48' : undefined }} value={l.qty} onChange={e => setLine(i, 'qty', e.target.value)} /></td>
                      <td>{can('sale.priceOverride')
                        ? <input type="number" min="0" step="any" placeholder={p ? String(p.rate) : ''} style={{ ...inputStyle, padding: 6, width: 90 }} value={l.rate} onChange={e => setLine(i, 'rate', e.target.value)} />
                        : money(p?.rate)}</td>
                      <td><input type="number" min="0" max="100" step="any" style={{ ...inputStyle, padding: 6, width: 60 }} value={l.discountPercent} onChange={e => setLine(i, 'discountPercent', e.target.value)} /></td>
                      <td style={{ textAlign: 'right', padding: 8, fontWeight: 800 }}>{money(p?.lineTotal)}{p?.taxAmount > 0 && <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>tax {money(p.taxAmount)}</div>}</td>
                      <td><button onClick={() => setLines(lines.filter((_, j) => j !== i))} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><Trash2 size={15} color="#e11d48" /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {(preview?.warnings || []).map((w, i) => <Notice key={i} type="warn">{w}</Notice>)}
          {(preview?.blocks || []).map((b, i) => <Notice key={i} type="error">{b}</Notice>)}
          {(preview?.needs || []).map((n, i) => <Notice key={i} type="warn">Needs approval: {n.message}</Notice>)}
          {error && !(/not enough stock/i.test(error) && shortLines) && <Notice type="error">{error}</Notice>}
          {shortLines > 0 && <Notice type="error">{shortLines === 1 ? 'One line has' : `${shortLines} lines have`} more than the stock in this warehouse. Lower the quantity (marked in red) to save.</Notice>}
        </div>

        <div className="sale-summary" data-tour="sale-summary" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Row label="Subtotal" value={money(preview?.totals?.subTotal)} />
          <Row label="Discount" value={`- ${money(preview?.totals?.discountTotal)}`} />
          <Row label="Tax" value={money(preview?.totals?.taxTotal)} />
          {!retail && <Field label="Extra charges (delivery etc.)"><input type="number" style={inputStyle} value={extraCharges} onChange={e => setExtraCharges(e.target.value)} /></Field>}
          <div style={{ fontSize: 30, fontWeight: 900, textAlign: 'right', color: 'var(--text-main)' }}>{money(total)}</div>
          <div data-tour="sale-payment">
          <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Payment {retail ? '' : '(leave empty for credit)'}</div>
          {['cash', 'card', 'bank'].map(m => (
            <div key={m} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <span style={{ width: 50, fontWeight: 700, textTransform: 'capitalize' }}>{m}</span>
              <input type="number" min="0" style={inputStyle} value={payments[m]} onChange={e => setPayments({ ...payments, [m]: e.target.value })} />
              {m === 'cash' && <Button variant="ghost" style={{ padding: '6px 10px' }} onClick={() => setPayments({ cash: String(total), card: '', bank: '' })}>Full</Button>}
            </div>
          ))}
          </div>
          {change > 0 && <Row label="Change to return" value={money(change)} strong />}
          {credit > 0 && <Row label="On credit" value={money(credit)} strong />}
          <Field label="Notes"><input style={inputStyle} value={notes} onChange={e => setNotes(e.target.value)} /></Field>
          <Button data-tour="sale-save" disabled={!lines.length || saving || (!retail && !customer) || shortLines > 0} style={{ justifyContent: 'center', padding: 16, fontSize: 16 }} onClick={() => save(false)}>
            {saving ? 'Saving...' : credit > 0 && !retail ? 'Save credit invoice & print' : 'Save & print'}
          </Button>
          {!retail && !customer && <div style={{ fontSize: 12, color: '#b45309', fontWeight: 700 }}>Wholesale needs a registered customer.</div>}
        </div>
      </div>

      <NewCustomerModal open={newCustomerOpen} defaultName={customerQuery} saleType={saleType} onClose={() => setNewCustomerOpen(false)}
        onCreated={(c) => { setCustomer(c); setCustomerQuery(''); setCustomers([]); setNewCustomerOpen(false); }} />

      <ApprovalPrompt pending={pending} onClose={() => setPending(null)} onRetry={(p) => {
        const next = { ...approvals, [approvalKey[p.approvalType] || p.approvalType]: p.approvalId };
        setApprovals(next);
        setPending(null);
        save(false, next);
      }} />

      <Modal open={!!done} onClose={() => setDone(null)} title={`Saved ${done?.docNo || ''}`} width={420}>
        {done && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {done.change > 0 && <Notice type="info">Return change: {money(done.change)}</Notice>}
            {(done.warnings || []).map((w, i) => <Notice key={i} type="warn">{w}</Notice>)}
            {done.gatePass && <Notice type="success">Gate pass {done.gatePass.docNo} printed with the bill.</Notice>}
            <Button style={{ justifyContent: 'center', padding: 14 }} onClick={() => printPage(`/print/invoice/${done.id}`)}><Printer size={15} /> Print again (bill + gate pass)</Button>
            <Button variant="ghost" data-testid="sale-view" style={{ justifyContent: 'center' }} onClick={() => viewPage(`/print/invoice/${done.id}`)}><Eye size={15} /> View bill</Button>
            <div style={{ display: 'flex', gap: 6 }}>
              {['thermal80', 'a5', 'a4'].map(layout => (
                <Button key={layout} variant="ghost" style={{ flex: 1, justifyContent: 'center' }} onClick={() => printPage(`/print/invoice/${done.id}?layout=${layout}`)}>{layout === 'thermal80' ? 'Slip' : layout.toUpperCase()}</Button>
              ))}
            </div>
            <Button variant="ghost" style={{ justifyContent: 'center' }} onClick={() => navigate(`/invoices/${done.id}`)}>Open invoice</Button>
            <Button variant="theme" style={{ justifyContent: 'center' }} onClick={() => setDone(null)}>New sale</Button>
          </div>
        )}
      </Modal>

      <Modal open={heldOpen} onClose={() => setHeldOpen(false)} title="Held bills" width={560}>
        {(held.data || []).length === 0 && <div style={{ color: 'var(--text-muted)' }}>No held bills</div>}
        {(held.data || []).map(h => (
          <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-main)' }}>
            <span>{h.Customer?.isWalkIn ? 'Walk-in' : h.Customer?.name} · {h.Items.length} items · {money(h.grandTotal)}</span>
            <Button variant="ghost" style={{ padding: '4px 10px' }} onClick={() => resume(h)}>Resume</Button>
          </div>
        ))}
      </Modal>

      <Modal open={!!sessionForm} onClose={() => setSessionForm(null)} title={sessionForm?.mode === 'open' ? 'Open counter' : 'Day close'} width={400}>
        {sessionForm && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {sessionForm.mode === 'close' && <Notice type="info">Expected cash in drawer: {money(session.data?.expectedCash)}</Notice>}
            <Field label={sessionForm.mode === 'open' ? 'Opening cash' : 'Counted cash'}>
              <input type="number" style={inputStyle} value={sessionForm.mode === 'open' ? sessionForm.openingCash : sessionForm.countedCash}
                onChange={e => setSessionForm({ ...sessionForm, [sessionForm.mode === 'open' ? 'openingCash' : 'countedCash']: e.target.value })} />
            </Field>
            <Button onClick={async () => {
              try {
                const r = await erp.post(`/selling/sessions/${sessionForm.mode}`, sessionForm);
                if (sessionForm.mode === 'close') setError(`Counter closed. Difference: ${money(r.data.difference)}`);
                setSessionForm(null);
                session.reload();
              } catch (e) { setError(errMsg(e)); setSessionForm(null); }
            }}>{sessionForm.mode === 'open' ? 'Open' : 'Close counter'}</Button>
          </div>
        )}
      </Modal>
    </NeedWarehouse>
  );
};

const Row = ({ label, value, strong }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: strong ? 900 : 700, color: 'var(--text-main)' }}><span>{label}</span><span>{value}</span></div>
);

export default SaleScreen;
