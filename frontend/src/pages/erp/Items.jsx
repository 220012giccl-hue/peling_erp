// Items: PVC paneling + hardware with sizes, box/piece units, common and branch prices, Excel import.
import React, { useState } from 'react';
import { Plus, Pencil } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { priceOf } from './ItemForm';
import { DataTools } from '../../components/erp/xlsx';
import { itemColumns, itemExamples } from '../../components/erp/dataColumns';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, errMsg, Badge } from '../../components/ui';
import { Table, Tabs, useLoad, money, unitsOf, boxDisplay, useUrlTab } from '../../components/erp/common';

const priceCell = (v) => (v === '' ? '—' : money(v));

const Items = () => {
  const { can, access, warehouseId } = useAuth();
  const [tab, setTab] = useUrlTab('items');
  const [search, setSearch] = useState('');
  const [itemType, setItemType] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const items = useLoad(() => erp.get('/catalog/products', { search, itemType, categoryId }).then(r => r.data), [search, itemType, categoryId]);
  const types = useLoad(() => erp.get('/catalog/item-types').then(r => r.data));
  const cats = useLoad(() => erp.get('/catalog/categories').then(r => r.data));
  const diffs = useLoad(() => (tab === 'diffs' ? erp.get('/catalog/price-differences').then(r => r.data) : Promise.resolve([])), [tab]);
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(() => new URLSearchParams(window.location.search).get('saved'));
  const [branchEdit, setBranchEdit] = useState(null);


  // Export every size with prices and stock per warehouse, in the same layout as the import template.
  // The export follows the filters on the screen (type, category, search).
  const exportItems = async () => {
    const all = (await erp.get('/catalog/products', { search, itemType, categoryId })).data;
    const byId = Object.fromEntries((access.warehouses || []).map(w => [w.id, w.code]));
    return all.flatMap(p => p.Variants.map(v => {
      const pack = unitsOf(v).filter(u => !u.isBase).sort((x, y) => y.factor - x.factor)[0];
      const stock = Object.fromEntries((access.warehouses || []).map(w => [`stock_${w.code}`, 0]));
      (v.Stocks || []).forEach(st => { if (byId[st.warehouseId]) stock[`stock_${byId[st.warehouseId]}`] = Number(st.qty); });
      return {
        itemCode: p.code || '', itemName: p.name, itemType: p.itemType, category: p.Category?.name || '', design: p.designName || '', colour: p.colour || '',
        length: v.lengthValue ?? '', lengthUnit: v.lengthUnit || '', width: v.widthValue ?? '', widthUnit: v.widthUnit || '', thicknessMm: v.thicknessMm ?? '',
        sku: v.sku, barcode: v.barcode || '', packUnit: pack?.code || '', pcsPerPack: pack?.factor || 1,
        retailPiece: priceOf(v, 'pcs', 'retail'), retailPack: pack ? priceOf(v, pack.code, 'retail') : '', wholesalePack: pack ? priceOf(v, pack.code, 'wholesale') : '',
        wholesalePiece: priceOf(v, 'pcs', 'wholesale'), purchasePrice: v.purchasePrice ?? v.Stocks?.[0]?.avgCost ?? '', minStock: Number(v.minStock) || 0, ...stock,
      };
    }));
  };
  // Sizes with no stock (in the selected warehouse, or in every warehouse when "All" is selected), in the import
  // layout: fill the stock columns in Excel and import the file back to put the stock in.
  const zeroWh = (access.warehouses || []).find(w => w.id === warehouseId);
  const exportZeroStock = async () => (await exportItems()).filter(r => (zeroWh
    ? !(Number(r[`stock_${zeroWh.code}`]) > 0)
    : (access.warehouses || []).every(w => !(Number(r[`stock_${w.code}`]) > 0))));
  // "Stock <code>" columns become the opening stock per branch code.
  const toImportRow = (row) => {
    const out = { openingStock: {} };
    for (const [k, v] of Object.entries(row)) {
      if (k.startsWith('stock_')) { if (v !== '' && v !== null && v !== undefined) out.openingStock[k.slice(6)] = v; } else if (v !== '') out[k] = v;
    }
    return out;
  };
  const columns = itemColumns(access.warehouses || []);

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
        <DataTools name="items" title="Items" columns={columns} examples={itemExamples(access.warehouses || [])} importUrl="/catalog/products/import"
          canImport={can('product.import')} canExport={can('product.export')} exportRows={exportItems} mapRow={toImportRow}
          moreExports={[{ label: `Zero-stock items only (Excel)${zeroWh ? ` · ${zeroWh.code}` : ''}`, file: 'items-zero-stock', rows: exportZeroStock }]}
          guide={'Enter one row per size on the "Items" sheet; rows with the same item name are sizes of one item. Keep the column names in row 1. Prices are in Rs; stock is in pieces.'}
          onImported={() => items.reload()} />
        {can('product.create') && <Button data-testid="add-item" onClick={() => navigate('/items/new')}><Plus size={15} /> Add item</Button>}
      </>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'items', label: 'Items & prices' }, { key: 'diffs', label: 'Branch price differences', show: can('price.view') }]} />
      {saved && <div style={{ marginBottom: 14 }} data-testid="item-saved"><Notice type="success">{saved}</Notice></div>}
      {error && <div style={{ marginBottom: 14 }}><Notice type="error">{error}</Notice></div>}

      {tab === 'items' && (
        <>
          <div data-tour="items-search" style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <input placeholder="Search name, code, design..." style={{ ...inputStyle, maxWidth: 320 }} value={search} onChange={e => setSearch(e.target.value)} />
            <select aria-label="Item type filter" style={{ ...inputStyle, maxWidth: 180 }} value={itemType} onChange={e => setItemType(e.target.value)}>
              <option value="">All types</option>
              {(types.data || ['paneling', 'hardware']).map(t => <option key={t} value={t}>{String(t).replace(/\w/g, c => c.toUpperCase())}</option>)}
            </select>
            <select aria-label="Category filter" style={{ ...inputStyle, maxWidth: 220 }} value={categoryId} onChange={e => setCategoryId(e.target.value)}>
              <option value="">All categories</option>
              {(cats.data || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <Table rows={rows} empty={items.loading ? 'Loading...' : 'No items yet'} columns={[
            { label: 'Code', render: r => r.product.code },
            { label: 'Item', render: r => <span><b>{r.product.name}</b>{r.product.isSample && <> <Badge bg="#fef3c7" color="#b45309">sample</Badge></>}</span> },
            { label: 'Category', render: r => r.product.Category?.name || '—' },
            { label: 'Size', render: r => r.sizeLabel },
            { label: 'Stock here', render: r => (r.Stocks?.length ? boxDisplay(r.Stocks.reduce((a, s) => a + Number(s.qty), 0), r.units) : '—') },
            { label: 'SKU', key: 'sku' },
            { label: 'Pack', render: r => { const p = r.units.find(u => !u.isBase); return p ? `${p.code} = ${p.factor} pcs` : 'pcs'; } },
            { label: 'Retail /pc', align: 'right', render: r => priceCell(priceOf(r, 'pcs', 'retail')) },
            { label: 'Wholesale /pack', align: 'right', render: r => { const p = r.units.find(u => !u.isBase); return priceCell(p ? priceOf(r, p.code, 'wholesale') : priceOf(r, 'pcs', 'wholesale')); } },
            { label: '', render: r => (
              <div style={{ display: 'flex', gap: 6 }}>
                {can('product.edit') && <Button variant="ghost" aria-label="Edit item" title="Edit item" style={{ padding: '5px 10px' }} onClick={() => navigate(`/items/${r.product.id}`)}><Pencil size={13} /></Button>}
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
