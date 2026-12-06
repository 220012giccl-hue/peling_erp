// Add / edit an item on its own page (/items/new, /items/:id): name, code (next in the series by default),
// type and category (new ones can be added here), and per size the packing and the purchase, retail and
// wholesale prices. No tax on this form (tax stays on invoices and purchases).
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card } from '../../components/ui';
import { useLoad, unitsOf } from '../../components/erp/common';
import { tableKeyNav, focusLastRow } from '../../components/erp/keynav';

export const PACK_UNITS = ['box', 'pkt', 'set', 'dzn', 'roll'];

const emptyVariant = () => ({ lengthValue: '', lengthUnit: 'ft', widthValue: '', widthUnit: 'in', thicknessMm: '', sku: '', barcode: '',
  packUnit: '', pcsPerPack: '', purchasePrice: '', retailPiece: '', retailPack: '', wholesalePack: '', wholesalePiece: '', minStock: '' });

export const priceOf = (v, unitCode, type, branchId) => {
  const p = (v.Prices || []).find(x => x.Unit?.code === unitCode && x.priceType === type && (x.warehouseId || null) === (branchId || null));
  return p ? Number(p.price) : '';
};

const typeLabel = (t) => String(t || '').replace(/\b\w/g, c => c.toUpperCase());

function toPayload(form, canCost) {
  return {
    name: form.name.trim(), code: form.code.trim() || undefined, itemType: form.itemType.trim() || null, categoryId: form.categoryId || null,
    designName: form.designName, colour: form.colour, finish: form.finish, material: form.material, description: form.description,
    variants: form.variants.map(v => {
      const hasPack = !!v.packUnit && Number(v.pcsPerPack) > 1;
      return {
        id: v.id, sku: v.sku || undefined, barcode: v.barcode || undefined,
        lengthValue: v.lengthValue || null, lengthUnit: v.lengthUnit, widthValue: v.widthValue || null, widthUnit: v.widthUnit,
        thicknessMm: v.thicknessMm || null, minStock: Number(v.minStock || 0),
        ...(canCost ? { purchasePrice: v.purchasePrice === '' ? null : Number(v.purchasePrice) } : {}),
        units: hasPack ? [{ unitCode: v.packUnit, factor: Number(v.pcsPerPack) }] : [],
        prices: [
          { unitCode: 'pcs', priceType: 'retail', price: v.retailPiece === '' ? undefined : Number(v.retailPiece) },
          { unitCode: 'pcs', priceType: 'wholesale', price: v.wholesalePiece === '' ? undefined : Number(v.wholesalePiece) },
          ...(hasPack ? [
            { unitCode: v.packUnit, priceType: 'retail', price: v.retailPack === '' ? undefined : Number(v.retailPack) },
            { unitCode: v.packUnit, priceType: 'wholesale', price: v.wholesalePack === '' ? undefined : Number(v.wholesalePack) },
          ] : []),
        ].filter(p => p.price !== undefined),
      };
    }),
  };
}

function fromProduct(p) {
  return {
    id: p.id, name: p.name, code: p.code || '', itemType: (p.itemType || '').toLowerCase(), categoryId: p.categoryId || '', designName: p.designName || '', colour: p.colour || '',
    finish: p.finish || '', material: p.material || '', description: p.description || '',
    variants: p.Variants.map(v => {
      const pack = unitsOf(v).filter(u => !u.isBase).sort((a, b) => b.factor - a.factor)[0];
      return {
        id: v.id, sku: v.sku, barcode: v.barcode || '', lengthValue: v.lengthValue ?? '', lengthUnit: v.lengthUnit || 'ft', widthValue: v.widthValue ?? '',
        widthUnit: v.widthUnit || 'in', thicknessMm: v.thicknessMm ?? '', minStock: Number(v.minStock) || '',
        packUnit: pack?.code || '', pcsPerPack: pack ? pack.factor : '', purchasePrice: v.purchasePrice ?? '',
        retailPiece: priceOf(v, 'pcs', 'retail'), wholesalePiece: priceOf(v, 'pcs', 'wholesale'),
        retailPack: pack ? priceOf(v, pack.code, 'retail') : '', wholesalePack: pack ? priceOf(v, pack.code, 'wholesale') : '',
      };
    }),
  };
}

const sectionTitle = { fontWeight: 900, fontSize: 16, color: 'var(--text-main)', margin: '0 0 14px' };
const cell = { padding: 3 };
const small = (w) => ({ ...inputStyle, width: w, padding: 7 });

const ItemForm = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can, user } = useAuth();
  const canCost = !!user?.isOwner || can('cost.view');
  const lockPrices = (v) => !!v.id && !can('price.manage');
  const cats = useLoad(() => erp.get('/catalog/categories').then(r => r.data));
  const types = useLoad(() => erp.get('/catalog/item-types').then(r => r.data));
  const nextCode = useLoad(() => (id ? Promise.resolve(null) : erp.get('/catalog/next-code').then(r => r.data.code)), [id]);
  const [form, setForm] = useState(id ? null : { name: '', code: '', itemType: 'paneling', categoryId: '', designName: '', colour: '', finish: '', material: '', description: '', variants: [emptyVariant()] });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [newCat, setNewCat] = useState(null); // text of a category being added
  const [newType, setNewType] = useState(null); // text of an item type being added
  const sizesTable = useRef(null);
  const errorBox = useRef(null);

  useEffect(() => {
    if (!id) return;
    erp.get(`/catalog/products/${id}`).then(r => setForm(fromProduct(r.data))).catch(e => setError(errMsg(e, 'Item not found')));
  }, [id]);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const setV = (i, k, val) => setForm(f => ({ ...f, variants: f.variants.map((v, j) => (j === i ? { ...v, [k]: val } : v)) }));
  const addSize = (col = 0) => { setForm(f => ({ ...f, variants: [...f.variants, emptyVariant()] })); focusLastRow(sizesTable.current, col); };
  const showError = (msg) => { setError(msg); setTimeout(() => errorBox.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); };

  const addCategory = async () => {
    const name = (newCat || '').trim();
    if (!name) return;
    try {
      const r = await erp.post('/catalog/categories', { name });
      await cats.reload();
      set('categoryId', r.data.id);
      setNewCat(null);
    } catch (e) { showError(errMsg(e)); }
  };

  // A new type is saved for everyone, so it is in the list next time too.
  const addType = async () => {
    const name = (newType || '').trim();
    if (!name) return;
    try {
      const r = await erp.post('/catalog/item-types', { name });
      await types.reload();
      set('itemType', r.data.name);
      setNewType(null);
    } catch (e) { showError(errMsg(e)); }
  };

  const save = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim()) return showError('Enter the item name');
    // The same size twice on one item is stopped here, before saving (the server checks it too).
    const seen = {};
    for (let i = 0; i < form.variants.length; i += 1) {
      const v = form.variants[i];
      const key = [Number(v.lengthValue) || '', v.lengthValue ? v.lengthUnit : '', Number(v.widthValue) || '', v.widthValue ? v.widthUnit : '', Number(v.thicknessMm) || ''].join('|');
      if (seen[key] !== undefined) {
        const label = v.lengthValue ? `${Number(v.lengthValue)} ${v.lengthUnit}${v.widthValue ? ` × ${Number(v.widthValue)} ${v.widthUnit}` : ''}` : 'Standard (no size)';
        return showError(`Rows ${seen[key] + 1} and ${i + 1} have the same size (${label}). Each size can be added only once.`);
      }
      seen[key] = i;
    }
    setSaving(true);
    try {
      const r = form.id ? await erp.put(`/catalog/products/${form.id}`, toPayload(form, canCost)) : await erp.post('/catalog/products', toPayload(form, canCost));
      navigate(`/items?saved=${encodeURIComponent(`${r.data?.name || form.name} (${r.data?.code || form.code}) saved`)}`);
    } catch (err) {
      showError(errMsg(err));
    } finally { setSaving(false); }
  };

  // The saved type of an old item stays selectable even if it is not in the list.
  const typeList = [...new Set([...(types.data || []), ...(form?.itemType ? [form.itemType.trim().toLowerCase()] : [])])].filter(Boolean);
  const catList = (cats.data || []).filter(c => !c.itemType || !form?.itemType || c.itemType === form.itemType.trim().toLowerCase());
  const headers = ['Length', '', 'Width', '', 'Size code (SKU)', 'Barcode', 'Packing', 'Pcs in pack', ...(canCost ? ['Purchase /pc'] : []), 'Retail /pc', 'Retail /pack', 'Wholesale /pack', 'Wholesale /pc', 'Min stock (pcs)', ''];

  return (
    <Page title={id ? 'Edit item' : 'Add item'} subtitle="Item details, packing and prices. Stock comes in through a purchase (or opening stock by Excel import)."
      actions={<Button variant="ghost" onClick={() => navigate('/items')}><ArrowLeft size={15} /> Back to items</Button>}>
      {!form && !error && <div style={{ color: 'var(--text-muted)', fontWeight: 700 }}>Loading...</div>}
      {!form && error && <Notice type="error">{error}</Notice>}
      {form && (
        <form data-testid="item-form" onSubmit={save} onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'TEXTAREA') e.preventDefault(); }} style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {error && <div ref={errorBox} data-testid="item-error"><Notice type="error">{error}</Notice></div>}

          <section style={card}>
            <h2 style={sectionTitle}>Item details</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
              <Field label="Item name *"><input data-testid="item-name" required style={inputStyle} value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. PVC Wall Panel - Walnut" /></Field>
              <Field label="Item code" hint={form.id ? 'Must be unique' : `Leave empty for the next code${nextCode.data ? ` (${nextCode.data})` : ''}`}>
                <input data-testid="item-code" style={inputStyle} value={form.code} onChange={e => set('code', e.target.value.toUpperCase())} placeholder={nextCode.data || 'ITM-00001'} />
              </Field>
              <Field as="div" label="Item type">
                {newType === null ? (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select data-testid="item-type" style={inputStyle} value={form.itemType} onChange={e => set('itemType', e.target.value)}>
                      <option value="">—</option>
                      {typeList.map(t => <option key={t} value={t}>{typeLabel(t)}</option>)}
                    </select>
                    {can('product.create') && <Button type="button" variant="ghost" data-testid="new-type" style={{ padding: '0 12px', whiteSpace: 'nowrap' }} onClick={() => setNewType('')}><Plus size={14} /> New</Button>}
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input data-testid="new-type-name" autoFocus style={inputStyle} value={newType} placeholder="New type, e.g. Ceiling" onChange={e => setNewType(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addType(); } }} />
                    <Button type="button" data-testid="new-type-save" style={{ padding: '0 12px' }} onClick={addType}>Add</Button>
                    <Button type="button" variant="ghost" style={{ padding: '0 12px' }} onClick={() => setNewType(null)}>Cancel</Button>
                  </div>
                )}
              </Field>
              <Field as="div" label="Category">
                {newCat === null ? (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <select data-testid="item-category" style={inputStyle} value={form.categoryId} onChange={e => set('categoryId', e.target.value)}>
                      <option value="">—</option>
                      {catList.map(c => <option key={c.id} value={c.id}>{c.parentId ? '— ' : ''}{c.name}</option>)}
                    </select>
                    {can('product.create') && <Button type="button" variant="ghost" data-testid="new-category" style={{ padding: '0 12px', whiteSpace: 'nowrap' }} onClick={() => setNewCat('')}><Plus size={14} /> New</Button>}
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input data-testid="new-category-name" autoFocus style={inputStyle} value={newCat} placeholder="New category name" onChange={e => setNewCat(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCategory(); } }} />
                    <Button type="button" data-testid="new-category-save" style={{ padding: '0 12px' }} onClick={addCategory}>Add</Button>
                    <Button type="button" variant="ghost" style={{ padding: '0 12px' }} onClick={() => setNewCat(null)}>Cancel</Button>
                  </div>
                )}
              </Field>
              <Field label="Design"><input style={inputStyle} value={form.designName} onChange={e => set('designName', e.target.value)} /></Field>
              <Field label="Colour"><input style={inputStyle} value={form.colour} onChange={e => set('colour', e.target.value)} /></Field>
              <Field label="Finish"><input style={inputStyle} value={form.finish} onChange={e => set('finish', e.target.value)} /></Field>
              <Field label="Material"><input style={inputStyle} value={form.material} onChange={e => set('material', e.target.value)} placeholder="PVC, WPC ..." /></Field>
            </div>
            <div style={{ marginTop: 14 }}>
              <Field label="Description"><textarea rows={2} style={{ ...inputStyle, resize: 'vertical' }} value={form.description} onChange={e => set('description', e.target.value)} /></Field>
            </div>
          </section>

          <section style={card}>
            <h2 style={sectionTitle}>Sizes, packing and prices</h2>
            <p style={{ margin: '-6px 0 12px', fontSize: 12.5, color: 'var(--text-muted)', fontWeight: 600 }}>
              One row per size. Item without sizes (hardware): leave length and width empty. Packing = how it is sold in bulk (box, packet ...) and how many pieces it holds.
              Sale prices must be above the purchase price.
            </p>
            <div style={{ overflowX: 'auto' }}>
              <table data-testid="sizes-table" ref={sizesTable} onKeyDown={e => tableKeyNav(e, { onLastRow: addSize })} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead><tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}>
                  {headers.map((h, i) => <th key={i} style={{ padding: 4, whiteSpace: 'nowrap' }}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {form.variants.map((v, i) => {
                    const hasPack = !!v.packUnit;
                    return (
                      <tr key={i}>
                        <td style={cell}><input aria-label="Length" style={small(70)} type="number" step="0.01" value={v.lengthValue} onChange={e => setV(i, 'lengthValue', e.target.value)} /></td>
                        <td style={cell}><select aria-label="Length unit" style={small(60)} value={v.lengthUnit} onChange={e => setV(i, 'lengthUnit', e.target.value)}>{['ft', 'in', 'mm', 'cm', 'm'].map(u => <option key={u}>{u}</option>)}</select></td>
                        <td style={cell}><input aria-label="Width" style={small(70)} type="number" step="0.01" value={v.widthValue} onChange={e => setV(i, 'widthValue', e.target.value)} /></td>
                        <td style={cell}><select aria-label="Width unit" style={small(60)} value={v.widthUnit} onChange={e => setV(i, 'widthUnit', e.target.value)}>{['in', 'ft', 'mm', 'cm', 'm'].map(u => <option key={u}>{u}</option>)}</select></td>
                        <td style={cell}><input aria-label="Size code" style={small(140)} value={v.sku} placeholder="auto" onChange={e => setV(i, 'sku', e.target.value)} /></td>
                        <td style={cell}><input aria-label="Barcode" style={small(110)} value={v.barcode} onChange={e => setV(i, 'barcode', e.target.value)} /></td>
                        <td style={cell}>
                          <select aria-label="Packing" style={small(110)} value={v.packUnit} onChange={e => setV(i, 'packUnit', e.target.value)}>
                            <option value="">Pieces only</option>{PACK_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                          </select>
                        </td>
                        <td style={cell}><input aria-label="Pieces in pack" style={small(70)} type="number" min="0" disabled={!hasPack} value={v.pcsPerPack} onChange={e => setV(i, 'pcsPerPack', e.target.value)} /></td>
                        {canCost && <td style={cell}><input aria-label="Purchase price per piece" style={small(90)} type="number" min="0" step="0.01" value={v.purchasePrice} onChange={e => setV(i, 'purchasePrice', e.target.value)} /></td>}
                        {[['retailPiece', 'Retail price per piece'], ['retailPack', 'Retail price per pack'], ['wholesalePack', 'Wholesale price per pack'], ['wholesalePiece', 'Wholesale price per piece']].map(([k, label]) => (
                          <td key={k} style={cell}><input aria-label={label} style={small(90)} type="number" min="0" step="0.01"
                            disabled={(k.endsWith('Pack') && !(hasPack && Number(v.pcsPerPack) > 1)) || lockPrices(v)} value={v[k]} onChange={e => setV(i, k, e.target.value)} /></td>
                        ))}
                        <td style={cell}><input aria-label="Min stock" style={small(70)} type="number" min="0" value={v.minStock} onChange={e => setV(i, 'minStock', e.target.value)} /></td>
                        <td style={cell}>{!v.id && form.variants.length > 1 && <button type="button" aria-label="Remove size" onClick={() => setForm(f => ({ ...f, variants: f.variants.filter((_, j) => j !== i) }))} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><Trash2 size={15} color="#e11d48" /></button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
              <Button type="button" variant="ghost" onClick={() => addSize(0)}><Plus size={14} /> Add size</Button>
              <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>Enter = next row (Enter on the last row adds a size) · Tab = next column · Pack price empty = pieces × piece price · Wholesale empty = retail price</span>
            </div>
            {form.id && !can('price.manage') && (
              <div data-testid="common-price-note" style={{ marginTop: 10, fontSize: 12, color: 'var(--text-muted)', fontWeight: 700 }}>
                Prices of existing sizes are common to all branches: only the Owner can change them. A new size can be priced here. For this branch only, use the "Branch price" button in the item list.
              </div>
            )}
          </section>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
            <Button type="button" variant="ghost" onClick={() => navigate('/items')}>Cancel</Button>
            <Button type="submit" data-testid="item-save" disabled={saving}>{saving ? 'Saving...' : 'Save item'}</Button>
          </div>
        </form>
      )}
    </Page>
  );
};

export default ItemForm;
