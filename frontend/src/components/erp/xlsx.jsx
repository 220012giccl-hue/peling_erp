// Template / Import / Export buttons for bulk Excel work (customers, suppliers, ...).
import React, { useState } from 'react';
import * as XLSX from 'xlsx';
import { Upload, Download, FileSpreadsheet } from 'lucide-react';
import { erp } from '../../api';
import { Button, errMsg } from '../ui';

export const readRows = async (file) => {
  const wb = XLSX.read(await file.arrayBuffer());
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
};

export const writeXlsx = (name, rows, sheet = 'Sheet1') => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), sheet);
  XLSX.writeFile(wb, `${name}-${new Date().toISOString().slice(0, 10)}.xlsx`);
};

// headers: column names of the template; example: one sample row; rows: current data for export;
// importUrl: POST { rows } → { created, updated, errors }.
export const ExcelButtons = ({ name, headers, example, rows, importUrl, onDone }) => {
  const [busy, setBusy] = useState(false);
  const template = () => {
    const ws = XLSX.utils.aoa_to_sheet([headers, example || []]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, name);
    XLSX.writeFile(wb, `${name}-import-template.xlsx`);
  };
  const exportRows = () => writeXlsx(name, (rows || []).map(r => Object.fromEntries(headers.map(h => [h, r[h] ?? '']))), name);
  const importFile = async (file) => {
    setBusy(true);
    try {
      const data = await readRows(file);
      const res = await erp.post(importUrl, { rows: data });
      onDone(res.data);
    } catch (e) {
      onDone({ created: 0, updated: 0, errors: [{ row: '-', message: errMsg(e) }] });
    } finally { setBusy(false); }
  };
  return (
    <>
      <Button variant="ghost" onClick={template}><FileSpreadsheet size={15} /> Template</Button>
      <label style={{ cursor: busy ? 'wait' : 'pointer' }}>
        <input type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} disabled={busy} onChange={e => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ''; }} />
        <span style={{ padding: '10px 18px', borderRadius: 12, fontWeight: 800, fontSize: 13, border: '1px solid var(--border-main)', display: 'inline-flex', gap: 8, alignItems: 'center' }}><Upload size={15} /> {busy ? 'Importing...' : 'Import Excel'}</span>
      </label>
      <Button variant="ghost" onClick={exportRows} disabled={!rows?.length}><Download size={15} /> Export</Button>
    </>
  );
};
