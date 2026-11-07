// Items: PVC paneling + hardware with sizes, box/piece units, common and branch prices, Excel import.
import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { Plus, Upload, Download, Pencil, Trash2 } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg, Badge } from '../../components/ui';
import { Table, Tabs, useLoad, money, unitsOf, boxDisplay } from '../../components/erp/common';
import { tableKeyNav, focusLastRow } from '../../components/erp/keynav';

const emptyVariant = () => ({ lengthValue: '', lengthUnit: 'ft', widthValue: '', widthUnit: 'in', thicknessMm: '', sku: '', barcode: '',
  packUnit: 'box', pcsPerPack: '', retailPiece: '', retailPack: '', wholesalePack: '', wholesalePiece: '', minStock: '' });

const priceCell = (v) => (v === '' ? '—' : money(v));

const priceOf = (v, unitCode, type, branchId) => {
  const p = (v.Prices || []).find(x => x.Unit?.code === unitCode && x.priceType === type && (x.warehouseId || null) === (branchId || null));
  return p ? Number(p.price) : '';
};

// Builds the API body from the form.
function toPayload(form) {
  return {
    name: form.name, itemType: form.itemType, categoryId: form.categoryId || null, designName: form.designName, colour: form.colour,
    finish: form.finish, material: form.material, taxRateId: form.taxRateId || null, description: form.description,
    variants: form.variants.map(v => {
      const hasPack = Number(v.pcsPerPack) > 1;
      return {
        id: v.id, sku: v.sku || undefined, barcode: v.barcode || undefined,
        lengthValue: v.lengthValue || null, lengthUnit: v.lengthUnit, widthValue: v.widthValue || null, widthUnit: v.widthUnit,
        thicknessMm: v.thicknessMm || null, minStock: Number(v.minStock || 0),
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
    id: p.id, name: p.name, itemType: p.itemType || 'paneling', categoryId: p.categoryId || '', designName: p.designName || '', colour: p.colour || '',
    finish: p.finish || '', material: p.material || '', taxRateId: p.taxRateId || '', description: p.description || '',
    variants: p.Variants.map(v => {
      const pack = unitsOf(v).filter(u => !u.isBase).sort((a, b) => b.factor - a.factor)[0];
      return {
        id: v.id, sku: v.sku, barcode: v.barcode || '', lengthValue: v.lengthValue ?? '', lengthUnit: v.lengthUnit || 'ft', widthValue: v.widthValue ?? '',
        widthUnit: v.widthUnit || 'in', thicknessMm: v.thicknessMm ?? '', minStock: Number(v.minStock) || '',
        packUnit: pack?.code || 'box', pcsPerPack: pack ? pack.factor : '',
        retailPiece: priceOf(v, 'pcs', 'retail'), wholesalePiece: priceOf(v, 'pcs', 'wholesale'),
        retailPack: pack ? priceOf(v, pack.code, 'retail') : '', wholesalePack: pack ? priceOf(v, pack.code, 'wholesale') : '',
      };
    }),
  };
}

const TEMPLATE_HEADERS = ['itemName', 'itemType', 'category', 'design', 'colour', 'length', 'lengthUnit', 'width', 'widthUnit', 'thicknessMm', 'sku', 'barcode',
  'packUnit', 'pcsPerPack', 'retailPiece', 'retailPack', 'wholesalePack', 'wholesalePiece', 'purchasePrice', 'minStock'];

const Items = () => {
  const { can, access, warehouseId } = useAuth();
  const [tab, setTab] = useState('items');
  const [search, setSearch] = useState('');
  const [itemType, setItemType] = useState('');
  const items = useLoad(() => erp.get('/catalog/products', { search, itemType }).then(r => r.data), [search, itemType]);
  const cats = useLoad(() => erp.get('/catalog/categories').then(r => r.data));
  const taxes = useLoad(() => erp.get('/catalog/tax-rates').then(r => r.data));
  const diffs = useLoad(() => (tab === 'diffs' ? erp.get('/catalog/price-differences').then(r => r.data) : Promise.resolve([])), [tab]);
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [importResult, setImportResult] = useState(null);
  const [branchEdit, setBranchEdit] = useState(null);
  const sizesTable = React.useRef(null);
  const addSize = (col = 0) => { setForm(f => ({ ...f, variants: [...f.variants, emptyVariant()] })); focusLastRow(sizesTable.current, col); };

  const save = async (e) => {
    e.preventDefault();
    setError('');
    try {
      if (form.id) await erp.put(`/catalog/products/${form.id}`, toPayload(form));
      else await erp.post('/catalog/products', toPayload(form));
      setForm(null);
      items.reload();
    } catch (err) { setError(errMsg(err)); }
  };

  const setV = (i, k, val) => setForm({ ...form, variants: form.variants.map((v, j) => (j === i ? { ...v, [k]: val } : v)) });

  const downloadTemplate = () => {
    const codes = (access.warehouses || []).map(w => `stock_${w.code}`);
    const ws = XLSX.utils.aoa_to_sheet([[...TEMPLATE_HEADERS, ...codes],
      ['PVC Wall Panel - Walnut', 'paneling', 'PVC Wall Panels', 'Walnut', 'Brown', 10, 'ft', 8, 'in', 8, '', '', 'box', 10, 950, 9500, 8800, '', 720, 20, ...codes.map(() => 0)]]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Items');
    XLSX.writeFile(wb, 'items-import-template.xlsx');
  };

  // Export every size with prices and stock per warehouse, in the same layout as the import template.
  const exportItems = () => {
    const codes = (access.warehouses || []).map(w => w.code);
    const byId = Object.fromEntries((access.warehouses || []).map(w => [w.id, w.code]));
    const out = (items.data || []).flatMap(p => p.Variants.map(v => {
      const pack = unitsOf(v).filter(u => !u.isBase).sort((a, b) => b.factor - a.factor)[0];
      const stock = Object.fromEntries(codes.map(c => [`stock_${c}`, 0]));
      (v.Stocks || []).forEach(s => { if (byId[s.warehouseId]) stock[`stock_${byId[s.warehouseId]}`] = Number(s.qty); });
      return {
        itemName: p.name, itemType: p.itemType, category: p.Category?.name || '', design: p.designName || '', colour: p.colour || '',
        length: v.lengthValue ?? '', lengthUnit: v.lengthUnit || '', width: v.widthValue ?? '', widthUnit: v.widthUnit || '', thicknessMm: v.thicknessMm ?? '',
        sku: v.sku, barcode: v.barcode || '', packUnit: pack?.code || '', pcsPerPack: pack?.factor || 1,
        retailPiece: priceOf(v, 'pcs', 'retail'), retailPack: pack ? priceOf(v, pack.code, 'retail') : '', wholesalePack: pack ? priceOf(v, pack.code, 'wholesale') : '',
        wholesalePiece: priceOf(v, 'pcs', 'wholesale'), purchasePrice: v.Stocks?.[0]?.avgCost ?? '', minStock: Number(v.minStock) || 0, ...stock,
      };
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(out), 'Items');
    XLSX.writeFile(wb, `items-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const importFile = async (file) => {
    setImportResult(null);
    const wb = XLSX.read(await file.arrayBuffer());
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' }).map(r => {
      const openingStock = {};
      Object.keys(r).filter(k => k.startsWith('stock_')).forEach(k => { if (Number(r[k]) > 0) openingStock[k.slice(6)] = Number(r[k]); });
      const out = { openingStock };
      TEMPLATE_HEADERS.forEach(h => { if (r[h] !== '') out[h] = r[h]; });
      return out;
    });
    try {
      const res = await erp.post('/catalog/products/import', { rows });
      setImportResult(res.data);
      items.reload();
    } catch (err) { setImportResult({ created: 0, errors: [{ row: '-', message: errMsg(err) }] }); }
  };

  const saveBranchPrice = async () => {
    try {
      await erp.put(`/catalog/variants/${branchEdit.variant.id}/prices`, { unitId: branchEdit.unitId, priceType: branchEdit.priceType, price: branchEdit.price === '' ? null : Number(branchEdit.price), branch: true });
      setBranchEdit(null);
      items.reload();
    } catch (err) { setError(errMsg(err)); }
  };

  const rows = (items.data || []).flatMap(p => p.Variants.map(v => ({ ...v, product: p, units: unitsOf(v) })));
  const branchMode = warehouseId && warehouseId !== 'all' && can('price.branchEdit');

  return (
    <Page title="Items" subtitle="PVC paneling and hardware. Each size has its own stock and price; a box holds a fixed number of pieces."
      actions={<>
        {can('product.export') && <Button variant="ghost" onClick={exportItems}><Download size={15} /> Export</Button>}
        {can('product.import') && <Button variant="ghost" onClick={downloadTemplate}><Download size={15} /> Template</Button>}
        {can('product.import') && (
          <label style={{ cursor: 'pointer' }}>
            <input type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={e => e.target.files[0] && importFile(e.target.files[0])} />
            <span style={{ padding: '10px 18px', borderRadius: 12, fontWeight: 800, fontSize: 13, border: '1px solid var(--border-main)', display: 'inline-flex', gap: 8, alignItems: 'center' }}><Upload size={15} /> Import Excel</span>
          </label>
        )}
        {can('product.create') && <Button onClick={() => { setError(''); setForm({ name: '', itemType: 'paneling', categoryId: '', designName: '', colour: '', finish: '', material: 'PVC', taxRateId: '', description: '', variants: [emptyVariant()] }); }}><Plus size={15} /> Add item</Button>}
      </>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'items', label: 'Items & prices' }, { key: 'diffs', label: 'Branch price differences', show: can('price.view') }]} />
      {importResult && <div style={{ marginBottom: 14 }}><Notice type={importResult.errors.length ? 'warn' : 'success'}>
        Imported {importResult.created} new item(s), {importResult.updated || 0} updated. {(importResult.notes || []).join(' · ')} {importResult.errors.map(e => `Row ${e.row}: ${e.message}`).join(' · ')}</Notice></div>}
      {error && !form && <div style={{ marginBottom: 14 }}><Notice type="error">{error}</Notice></div>}

      {tab === 'items' && (
        <>
          <div data-tour="items-search" style={{ display: 'flex', gap: 10, marginBottom: 14 }}>
            <input placeholder="Search name, code, design..." style={{ ...inputStyle, maxWidth: 320 }} value={search} onChange={e => setSearch(e.target.value)} />
            <select style={{ ...inputStyle, maxWidth: 180 }} value={itemType} onChange={e => setItemType(e.target.value)}>
              <option value="">All types</option><option value="paneling">Paneling</option><option value="hardware">Hardware</option>
            </select>
          </div>
          <Table rows={rows} empty={items.loading ? 'Loading...' : 'No items yet'} columns={[
            { label: 'Item', render: r => <span><b>{r.product.name}</b>{r.product.isSample && <> <Badge bg="#fef3c7" color="#b45309">sample</Badge></>}</span> },
            { label: 'Size', render: r => r.sizeLabel },
            { label: 'SKU', key: 'sku' },
            { label: 'Pack', render: r => { const p = r.units.find(u => !u.isBase); return p ? `${p.code} = ${p.factor} pcs` : 'pcs'; } },
            { label: 'Retail /pc', align: 'right', render: r => priceCell(priceOf(r, 'pcs', 'retail')) },
            { label: 'Wholesale /pack', align: 'right', render: r => { const p = r.units.find(u => !u.isBase); return priceCell(p ? priceOf(r, p.code, 'wholesale') : priceOf(r, 'pcs', 'wholesale')); } },
            { label: 'Stock here', align: 'right', render: r => (r.Stocks?.length ? boxDisplay(r.Stocks.reduce((a, s) => a + Number(s.qty), 0), r.units) : '—') },
            { label: '', render: r => (
              <div style={{ display: 'flex', gap: 6 }}>
                {can('product.edit') && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => { setError(''); setForm(fromProduct(r.product)); }}><Pencil size={13} /></Button>}
                {branchMode && <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setBranchEdit({ variant: r, units: r.units, unitId: r.units[0]?.unitId, priceType: 'retail', price: '' })}>Branch price</Button>}
              </div>
            ) },
          ]} />
        </>
      )}

      {tab === 'diffs' && (
        <Table rows={diffs.data || []} rowKey="sku" empty="All branches use the common prices" columns={[
          { label: 'Warehouse', render: r => r.warehouse?.code }, { label: 'Item', key: 'item' }, { label: 'Size', key: 'size' }, { label: 'Unit', key: 'unit' },
          { label: 'Type', key: 'priceType' }, { label: 'Common', align: 'right', render: r => money(r.commonPrice) }, { label: 'Branch', align: 'right', render: r => <b>{money(r.branchPrice)}</b> },
        ]} />
      )}

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Edit item' : 'Add item'} width={1100}>
        {form && (
          <form onSubmit={save} onKeyDown={e => { if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'TEXTAREA') e.preventDefault(); }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {error && <Notice type="error">{error}</Notice>}
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1.4fr 1fr', gap: 12 }}>
              <Field label="Item name"><input required style={inputStyle} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
              <Field label="Type">
                <select style={inputStyle} value={form.itemType} onChange={e => setForm({ ...form, itemType: e.target.value })}>
                  <option value="paneling">Paneling</option><option value="hardware">Hardware</option><option value="service">Service</option>
                </select>
              </Field>
              <Field label="Category">
                <select style={inputStyle} value={form.categoryId} onChange={e => setForm({ ...form, categoryId: e.target.value })}>
                  <option value="">—</option>
                  {(cats.data || []).filter(c => !c.itemType || c.itemType === form.itemType).map(c => <option key={c.id} value={c.id}>{c.parentId ? '— ' : ''}{c.name}</option>)}
                </select>
              </Field>
              <Field label="Sales tax">
                <select style={inputStyle} value={form.taxRateId} onChange={e => setForm({ ...form, taxRateId: e.target.value })}>
                  <option value="">No tax</option>
                  {(taxes.data || []).map(t => <option key={t.id} value={t.id}>{t.name} ({Number(t.percent)}%)</option>)}
                </select>
              </Field>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 12 }}>
              <Field label="Design"><input style={inputStyle} value={form.designName} onChange={e => setForm({ ...form, designName: e.target.value })} /></Field>
              <Field label="Colour"><input style={inputStyle} value={form.colour} onChange={e => setForm({ ...form, colour: e.target.value })} /></Field>
              <Field label="Finish"><input style={inputStyle} value={form.finish} onChange={e => setForm({ ...form, finish: e.target.value })} /></Field>
              <Field label="Material"><input style={inputStyle} value={form.material} onChange={e => setForm({ ...form, material: e.target.value })} /></Field>
            </div>

            <div style={{ fontWeight: 900, color: 'var(--text-main)' }}>Sizes, packing and prices</div>
            <div style={{ overflowX: 'auto' }}>
              <table ref={sizesTable} onKeyDown={e => tableKeyNav(e, { onLastRow: addSize })} style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead><tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}>
                  {['Length', '', 'Width', '', 'SKU (auto)', 'Barcode', 'Pack unit', 'Pcs / pack', 'Retail /pc', 'Retail /pack', 'Wholesale /pack', 'Wholesale /pc', 'Min stock (pcs)', ''].map((h, i) => <th key={i} style={{ padding: 4 }}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {form.variants.map((v, i) => (
                    <tr key={i}>
                      <td style={{ padding: 3 }}><input style={{ ...inputStyle, width: 70, padding: 7 }} type="number" step="0.01" value={v.lengthValue} onChange={e => setV(i, 'lengthValue', e.target.value)} /></td>
                      <td style={{ padding: 3 }}><select style={{ ...inputStyle, width: 60, padding: 7 }} value={v.lengthUnit} onChange={e => setV(i, 'lengthUnit', e.target.value)}>{['ft', 'in', 'mm', 'cm', 'm'].map(u => <option key={u}>{u}</option>)}</select></td>
                      <td style={{ padding: 3 }}><input style={{ ...inputStyle, width: 70, padding: 7 }} type="number" step="0.01" value={v.widthValue} onChange={e => setV(i, 'widthValue', e.target.value)} /></td>
                      <td style={{ padding: 3 }}><select style={{ ...inputStyle, width: 60, padding: 7 }} value={v.widthUnit} onChange={e => setV(i, 'widthUnit', e.target.value)}>{['in', 'ft', 'mm', 'cm', 'm'].map(u => <option key={u}>{u}</option>)}</select></td>
                      <td style={{ padding: 3 }}><input style={{ ...inputStyle, width: 130, padding: 7 }} value={v.sku} onChange={e => setV(i, 'sku', e.target.value)} /></td>
                      <td style={{ padding: 3 }}><input style={{ ...inputStyle, width: 110, padding: 7 }} value={v.barcode} onChange={e => setV(i, 'barcode', e.target.value)} /></td>
                      <td style={{ padding: 3 }}><select style={{ ...inputStyle, width: 70, padding: 7 }} value={v.packUnit} onChange={e => setV(i, 'packUnit', e.target.value)}>{['box', 'pkt', 'set', 'dzn', 'roll'].map(u => <option key={u}>{u}</option>)}</select></td>
                      <td style={{ padding: 3 }}><input style={{ ...inputStyle, width: 64, padding: 7 }} type="number" min="0" value={v.pcsPerPack} onChange={e => setV(i, 'pcsPerPack', e.target.value)} /></td>
                      {['retailPiece', 'retailPack', 'wholesalePack', 'wholesalePiece'].map(k => (
                        <td key={k} style={{ padding: 3 }}><input style={{ ...inputStyle, width: 86, padding: 7 }} type="number" min="0" step="0.01" disabled={(k.endsWith('Pack') && !(Number(v.pcsPerPack) > 1)) || (!!v.id && !can('price.manage'))} value={v[k]} onChange={e => setV(i, k, e.target.value)} /></td>
                      ))}
                      <td style={{ padding: 3 }}><input style={{ ...inputStyle, width: 70, padding: 7 }} type="number" min="0" value={v.minStock} onChange={e => setV(i, 'minStock', e.target.value)} /></td>
                      <td style={{ padding: 3 }}>{!v.id && form.variants.length > 1 && <button type="button" onClick={() => setForm({ ...form, variants: form.variants.filter((_, j) => j !== i) })} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><Trash2 size={15} color="#e11d48" /></button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}><Button type="button" variant="ghost" onClick={() => addSize(0)}><Plus size={14} /> Add size</Button><span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>Enter = next row (new row on the last one) · ↑ ↓ move between rows · Tab = next column</span></div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
              Hardware without sizes: leave length/width empty. Pack price empty = pieces × piece price. Wholesale price empty = retail price is used.
            </div>
            {form.id && !can('price.manage') && (
              <div data-testid="common-price-note" style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 700 }}>
                Prices of existing sizes are common to all branches: only the Owner or Admin can change them. A new size can be priced here.{branchMode ? ' For this branch only, use the "Branch price" button in the list.' : ''}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
              <Button type="submit">Save item</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={!!branchEdit} onClose={() => setBranchEdit(null)} title="Branch price (this warehouse only)" width={440}>
        {branchEdit && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontWeight: 700 }}>{branchEdit.variant.product.name} · {branchEdit.variant.sizeLabel}</div>
            <Field label="Unit">
              <select style={inputStyle} value={branchEdit.unitId} onChange={e => setBranchEdit({ ...branchEdit, unitId: e.target.value })}>
                {branchEdit.units.map(u => <option key={u.unitId} value={u.unitId}>{u.code} ({u.factor} pcs)</option>)}
              </select>
            </Field>
            <Field label="Price type">
              <select style={inputStyle} value={branchEdit.priceType} onChange={e => setBranchEdit({ ...branchEdit, priceType: e.target.value })}>
                <option value="retail">Retail</option><option value="wholesale">Wholesale</option>
              </select>
            </Field>
            <Field label="Branch price" hint="Leave empty to go back to the common price">
              <input type="number" min="0" style={inputStyle} value={branchEdit.price} onChange={e => setBranchEdit({ ...branchEdit, price: e.target.value })} />
            </Field>
            <Button onClick={saveBranchPrice}>Save</Button>
          </div>
        )}
      </Modal>
    </Page>
  );
};

export default Items;
