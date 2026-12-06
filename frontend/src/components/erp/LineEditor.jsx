// Editable item lines (item + unit + qty + optional rate/discount/tax) used by purchase,
// transfer and return forms. The server recalculates every total.
import React from 'react';
import { Trash2 } from 'lucide-react';
import { inputStyle, Notice } from '../ui';
import { ItemPicker, unitsOf, money } from './common';
import { tableKeyNav } from './keynav';

export const newLine = (v, unitKey = 'isPurchaseDefault', unitId) => {
  const units = unitsOf(v);
  const unit = units.find(u => u.unitId === unitId) || units.find(u => u[unitKey]) || units[0];
  return { variant: v, units, unitId: unit?.unitId, qty: 1, rate: '', discountPercent: '', taxPercent: '', bonusQty: '', retailPrice: '', wholesalePrice: '' };
};

const factorOf = (l) => l.units.find(u => u.unitId === l.unitId)?.factor || 1;
const net = (l) => Number(l.qty || 0) * Number(l.rate || 0) * (1 - Number(l.discountPercent || 0) / 100);
export const lineAmount = (l) => net(l) * (1 + Number(l.taxPercent || 0) / 100);
// What one unit of this line really costs, free (bonus) goods included.
const unitCost = (l) => {
  const all = Number(l.qty || 0) + Number(l.bonusQty || 0);
  return all > 0 ? net(l) / all : 0;
};

// priced: lines from /selling/preview; shows the system rate and amount read-only.
// showBonus: free quantity column. salePrices: Retail / Wholesale sale price per unit (set on save).
// rateOf(variant, unit) -> a rate to fill in when the item is picked (purchase order: last purchase rate).
// rateLocked: true, or (line) => bool: the rate is shown, not typed (filled by rateOf).
// editRate (with priced): the system rate is shown and can be typed over (quotation).
const LineEditor = ({ lines, onChange, showRate = true, showDiscount = false, showTax = false, unitKey = 'isPurchaseDefault', priced,
  showBonus = false, salePrices = false, rateOf, rateLocked = false, editRate = false }) => {
  const searchRef = React.useRef(null);
  const tableRef = React.useRef(null);
  const [notice, setNotice] = React.useState(null);
  const [flash, setFlash] = React.useState(null);
  const set = (i, k, v) => {
    const next = lines.map((l, j) => (j === i ? { ...l, [k]: v } : l));
    // Changing the unit of a line to one already used by another line of the same item makes a duplicate.
    if (k === 'unitId') {
      const l = next[i];
      const other = next.findIndex((x, j) => j !== i && x.variant.id === l.variant.id && x.unitId === l.unitId);
      if (other >= 0) { setNotice(`${l.variant.Product?.name} ${l.variant.sizeLabel || ''} in this unit is already on line ${other + 1}. Change the quantity there.`); return; }
      if (rateOf && (lines[i].rate === '' || lines[i].rateAuto)) {
        const r = rateOf(l.variant, l.units.find(u => u.unitId === l.unitId));
        if (r !== undefined && r !== null) next[i] = { ...next[i], rate: r, rateAuto: true };
      }
    }
    if (k === 'rate') next[i] = { ...next[i], rateAuto: false };
    setNotice(null);
    onChange(next);
  };
  const focusQty = (i) => setTimeout(() => {
    const row = tableRef.current?.querySelectorAll('tbody tr')[i];
    const q = row?.querySelector('input[data-col="qty"]');
    if (q) { q.focus(); q.select(); }
  }, 30);
  const pick = (v, unitId) => {
    const line = newLine(v, unitKey, unitId);
    // The same item in the same unit is never listed twice: go to the line that has it.
    const at = lines.findIndex(l => l.variant.id === v.id && l.unitId === line.unitId);
    if (at >= 0) {
      setNotice(`${v.Product?.name} ${v.sizeLabel || ''} is already on line ${at + 1}. Change its quantity there.`);
      setFlash(at);
      setTimeout(() => setFlash(null), 1800);
      focusQty(at);
      return;
    }
    setNotice(null);
    if (rateOf) {
      const r = rateOf(v, line.units.find(u => u.unitId === line.unitId));
      if (r !== undefined && r !== null) { line.rate = r; line.rateAuto = true; }
    }
    onChange([...lines, line]);
    focusQty(lines.length);
  };
  const total = lines.reduce((a, l) => a + lineAmount(l), 0);
  const cell = { padding: 4 };
  let pricedIndex = 0; // the preview leaves out lines with no quantity
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* Forms sit in a scrolling popup: the list takes real space there, so no result is cut off. */}
      <ItemPicker inline onPick={pick} inputRef={searchRef} />
      {notice && <div data-testid="line-notice"><Notice type="warn">{notice}</Notice></div>}
      {lines.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table ref={tableRef} onKeyDown={e => tableKeyNav(e, { onLastRow: () => searchRef.current?.focus() })} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ color: 'var(--text-muted)', textAlign: 'left', fontSize: 11 }}>
              <th style={cell}>#</th><th style={cell}>Item</th><th style={cell}>Unit</th><th style={cell}>Qty</th>
              {showBonus && <th style={cell} title="Free goods from the supplier, not charged">Bonus</th>}
              {(showRate || priced) && <th style={cell}>Rate /unit</th>}{showDiscount && <th style={cell}>Disc %</th>}{showTax && <th style={cell}>Tax %</th>}
              {(showRate || priced) && <th style={{ ...cell, textAlign: 'right' }}>Amount</th>}
              {salePrices && <th style={cell}>Retail price /unit</th>}{salePrices && <th style={cell}>Wholesale price /unit</th>}
              <th />
            </tr></thead>
            <tbody>
              {lines.map((l, i) => {
                const f = factorOf(l);
                const p = priced && Number(l.qty) > 0 ? priced[pricedIndex++] : null;
                const cost = unitCost(l);
                const low = (k) => salePrices && Number(l[k]) > 0 && Number(l[k]) <= cost + 1e-9;
                const unitCode = l.units.find(u => u.unitId === l.unitId)?.code || '';
                const locked = typeof rateLocked === 'function' ? rateLocked(l) : rateLocked;
                return (
                  <tr key={`${l.variant.id}:${l.unitId}:${i}`} data-testid="line-row" style={{ borderTop: '1px solid var(--border-main)', background: flash === i ? 'rgba(245,158,11,0.18)' : undefined, transition: 'background .3s' }}>
                    <td style={{ ...cell, color: 'var(--text-muted)', fontWeight: 700 }}>{i + 1}</td>
                    <td style={{ ...cell, fontWeight: 700, minWidth: 160 }}>{l.variant.Product?.name}<div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{l.variant.sizeLabel} · {l.variant.sku}</div></td>
                    <td style={cell}>
                      <select style={{ ...inputStyle, padding: 7, width: 110 }} value={l.unitId} onChange={e => set(i, 'unitId', e.target.value)}>
                        {l.units.map(u => <option key={u.unitId} value={u.unitId}>{u.code}{u.factor > 1 ? ` (${u.factor})` : ''}</option>)}
                      </select>
                    </td>
                    <td style={cell}><input data-col="qty" aria-label="Quantity" type="number" min="0" step="any" style={{ ...inputStyle, padding: 7, width: 80 }} value={l.qty} onChange={e => set(i, 'qty', e.target.value)} />
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{(Number(l.qty || 0) + Number(l.bonusQty || 0)) * f} pcs</div></td>
                    {showBonus && <td style={cell}><input aria-label="Bonus quantity" type="number" min="0" step="any" placeholder="0" style={{ ...inputStyle, padding: 7, width: 70 }} value={l.bonusQty} onChange={e => set(i, 'bonusQty', e.target.value)} /></td>}
                    {priced && <td style={{ ...cell, fontWeight: 700 }}>{editRate
                      ? <><input aria-label="Price" type="number" min="0" step="any" placeholder={p ? String(p.rate) : ''} style={{ ...inputStyle, padding: 7, width: 100 }} value={l.rate ?? ''} onChange={e => set(i, 'rate', e.target.value)} />
                        {p && <div style={{ fontSize: 10, color: l.rate !== '' && l.rate !== undefined && Number(l.rate) !== Number(p.listRate ?? p.rate) ? '#b45309' : 'var(--text-muted)' }}>{l.rate !== '' && l.rate !== undefined ? `Price list ${money(p.listRate ?? '')}` : `Price list ${money(p.rate)}`}</div>}</>
                      : (p ? money(p.rate) : '—')}</td>}
                    {showRate && <td style={cell}>
                      {locked
                        ? <div style={{ fontWeight: 700, padding: '7px 0' }}>{l.rate === '' ? '—' : money(l.rate)}</div>
                        : <input aria-label="Rate" type="number" min="0" step="any" style={{ ...inputStyle, padding: 7, width: 100 }} value={l.rate} onChange={e => set(i, 'rate', e.target.value)} />}
                      {l.rateAuto && l.rate !== '' && <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>last purchase</div>}
                      {rateOf && l.rate === '' && <div style={{ fontSize: 10, color: '#b45309' }}>no earlier rate</div>}
                    </td>}
                    {showDiscount && <td style={cell}><input aria-label="Discount %" type="number" min="0" max="100" step="any" style={{ ...inputStyle, padding: 7, width: 70 }} value={l.discountPercent} onChange={e => set(i, 'discountPercent', e.target.value)} /></td>}
                    {showTax && <td style={cell}><input aria-label="Tax %" type="number" min="0" step="any" style={{ ...inputStyle, padding: 7, width: 70 }} value={l.taxPercent} onChange={e => set(i, 'taxPercent', e.target.value)} /></td>}
                    {priced && <td style={{ ...cell, textAlign: 'right', fontWeight: 800 }}>{p ? money(p.lineTotal) : '—'}</td>}
                    {showRate && <td style={{ ...cell, textAlign: 'right', fontWeight: 800, whiteSpace: 'nowrap' }}>{money(lineAmount(l))}</td>}
                    {salePrices && ['retailPrice', 'wholesalePrice'].map(k => (
                      <td key={k} style={cell}>
                        <input aria-label={k === 'retailPrice' ? 'Retail price' : 'Wholesale price'} type="number" min="0" step="any" placeholder={`per ${unitCode}`}
                          style={{ ...inputStyle, padding: 7, width: 100, borderColor: low(k) ? '#e11d48' : undefined }} value={l[k]} onChange={e => set(i, k, e.target.value)} />
                        {low(k) && <div style={{ fontSize: 10, color: '#e11d48', fontWeight: 700 }}>at or below cost</div>}
                      </td>
                    ))}
                    <td style={cell}><button type="button" aria-label="Remove line" onClick={() => { setNotice(null); onChange(lines.filter((_, j) => j !== i)); }} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><Trash2 size={15} color="#e11d48" /></button></td>
                  </tr>
                );
              })}
            </tbody>
            {showRate && <tfoot><tr><td colSpan={20} style={{ textAlign: 'right', padding: 8, fontWeight: 900 }} data-testid="lines-total">Total ≈ {money(total)}</td></tr></tfoot>}
          </table>
        </div>
      )}
      {salePrices && lines.length > 0 && <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>Sale prices are optional. When filled they become the price of that item for every branch from now on.</div>}
    </div>
  );
};

export const linesPayload = (lines) => lines.filter(l => Number(l.qty) > 0).map(l => ({
  variantId: l.variant.id, unitId: l.unitId, qty: Number(l.qty),
  ...(l.rate !== '' && l.rate !== undefined ? { rate: Number(l.rate) } : {}),
  ...(l.discountPercent !== '' && l.discountPercent !== undefined ? { discountPercent: Number(l.discountPercent) } : {}),
  ...(l.taxPercent !== '' && l.taxPercent !== undefined ? { taxPercent: Number(l.taxPercent) } : {}),
  ...(Number(l.bonusQty) > 0 ? { bonusQty: Number(l.bonusQty) } : {}),
  ...(Number(l.retailPrice) > 0 ? { retailPrice: Number(l.retailPrice) } : {}),
  ...(Number(l.wholesalePrice) > 0 ? { wholesalePrice: Number(l.wholesalePrice) } : {}),
}));

export default LineEditor;
