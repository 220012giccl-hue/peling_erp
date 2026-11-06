// Editable item lines (item + unit + qty + optional rate/discount/tax) used by purchase,
// transfer and return forms. The server recalculates every total.
import React from 'react';
import { Trash2 } from 'lucide-react';
import { inputStyle } from '../ui';
import { ItemPicker, unitsOf, money } from './common';
import { tableKeyNav } from './keynav';

export const newLine = (v, unitKey = 'isPurchaseDefault', unitId) => {
  const units = unitsOf(v);
  const unit = units.find(u => u.unitId === unitId) || units.find(u => u[unitKey]) || units[0];
  return { variant: v, units, unitId: unit?.unitId, qty: 1, rate: '', discountPercent: '', taxPercent: '' };
};

const LineEditor = ({ lines, onChange, showRate = true, showDiscount = false, showTax = false, unitKey = 'isPurchaseDefault' }) => {
  const searchRef = React.useRef(null);
  const set = (i, k, v) => onChange(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const total = lines.reduce((a, l) => a + Number(l.qty || 0) * Number(l.rate || 0) * (1 - Number(l.discountPercent || 0) / 100) * (1 + Number(l.taxPercent || 0) / 100), 0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <ItemPicker onPick={(v, unitId) => onChange([...lines, newLine(v, unitKey, unitId)])} inputRef={searchRef} />
      {lines.length > 0 && (
        <table onKeyDown={e => tableKeyNav(e, { onLastRow: () => searchRef.current?.focus() })} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr style={{ color: 'var(--text-muted)', textAlign: 'left', fontSize: 11 }}>
            <th>Item</th><th>Unit</th><th>Qty</th>{showRate && <th>Rate /unit</th>}{showDiscount && <th>Disc %</th>}{showTax && <th>Tax %</th>}{showRate && <th style={{ textAlign: 'right' }}>Amount</th>}<th />
          </tr></thead>
          <tbody>
            {lines.map((l, i) => {
              const f = l.units.find(u => u.unitId === l.unitId)?.factor || 1;
              return (
                <tr key={i} style={{ borderTop: '1px solid var(--border-main)' }}>
                  <td style={{ padding: 4, fontWeight: 700 }}>{l.variant.Product?.name}<div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{l.variant.sizeLabel} · {l.variant.sku}</div></td>
                  <td style={{ padding: 4 }}>
                    <select style={{ ...inputStyle, padding: 7, width: 110 }} value={l.unitId} onChange={e => set(i, 'unitId', e.target.value)}>
                      {l.units.map(u => <option key={u.unitId} value={u.unitId}>{u.code}{u.factor > 1 ? ` (${u.factor})` : ''}</option>)}
                    </select>
                  </td>
                  <td style={{ padding: 4 }}><input type="number" min="0" step="any" style={{ ...inputStyle, padding: 7, width: 80 }} value={l.qty} onChange={e => set(i, 'qty', e.target.value)} />
                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{Number(l.qty || 0) * f} pcs</div></td>
                  {showRate && <td style={{ padding: 4 }}><input type="number" min="0" step="any" style={{ ...inputStyle, padding: 7, width: 100 }} value={l.rate} onChange={e => set(i, 'rate', e.target.value)} /></td>}
                  {showDiscount && <td style={{ padding: 4 }}><input type="number" min="0" max="100" step="any" style={{ ...inputStyle, padding: 7, width: 70 }} value={l.discountPercent} onChange={e => set(i, 'discountPercent', e.target.value)} /></td>}
                  {showTax && <td style={{ padding: 4 }}><input type="number" min="0" step="any" style={{ ...inputStyle, padding: 7, width: 70 }} value={l.taxPercent} onChange={e => set(i, 'taxPercent', e.target.value)} /></td>}
                  {showRate && <td style={{ padding: 4, textAlign: 'right', fontWeight: 800 }}>{money(Number(l.qty || 0) * Number(l.rate || 0) * (1 - Number(l.discountPercent || 0) / 100) * (1 + Number(l.taxPercent || 0) / 100))}</td>}
                  <td style={{ padding: 4 }}><button type="button" onClick={() => onChange(lines.filter((_, j) => j !== i))} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><Trash2 size={15} color="#e11d48" /></button></td>
                </tr>
              );
            })}
          </tbody>
          {showRate && <tfoot><tr><td colSpan={10} style={{ textAlign: 'right', padding: 8, fontWeight: 900 }}>Total ≈ {money(total)}</td></tr></tfoot>}
        </table>
      )}
    </div>
  );
};

export const linesPayload = (lines) => lines.filter(l => Number(l.qty) > 0).map(l => ({
  variantId: l.variant.id, unitId: l.unitId, qty: Number(l.qty),
  ...(l.rate !== '' ? { rate: Number(l.rate) } : {}),
  ...(l.discountPercent !== '' ? { discountPercent: Number(l.discountPercent) } : {}),
  ...(l.taxPercent !== '' ? { taxPercent: Number(l.taxPercent) } : {}),
}));

export default LineEditor;
