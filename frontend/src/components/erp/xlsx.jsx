// Bulk import / export for a screen (items, customers, suppliers, purchases):
// "Template" (Excel with an Instructions sheet, or CSV), "Import" (Excel or CSV, checked first, then confirmed)
// and "Export" (Excel or CSV). Column names in the file may be the label ("Item name") or the key ("itemName").
import React, { useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { Upload, Download, FileSpreadsheet, ChevronDown } from 'lucide-react';
import { erp } from '../../api';
import { Button, Modal, Notice, errMsg } from '../ui';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const normKey = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const cellText = (v) => (v === undefined || v === null ? '' : String(v).trim());

function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const widths = (aoa) => (aoa[0] || []).map((_, c) => ({ wch: Math.min(48, Math.max(10, ...aoa.map(r => cellText(r[c]).length + 2))) }));

// Writes sheets ({ name, rows: array of arrays }) as .xlsx, or the first sheet as UTF-8 .csv.
export function writeBook(fileBase, sheets, type = 'xlsx') {
  if (type === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(XLSX.utils.aoa_to_sheet(sheets[0].rows));
    saveBlob(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }), `${fileBase}.csv`);
    return;
  }
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    ws['!cols'] = widths(s.rows);
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  XLSX.writeFile(wb, `${fileBase}.xlsx`);
}

// Reads the first sheet of an Excel or CSV file. Dates become YYYY-MM-DD; CSV values stay as typed.
export async function readSheet(file) {
  const isCsv = /\.csv$/i.test(file.name);
  const wb = isCsv
    ? XLSX.read((await file.text()).replace(/^﻿/, ''), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer(), { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return { headers: [], rows: [] };
  if (!isCsv) {
    for (const [ref, cell] of Object.entries(ws)) {
      if (ref[0] === '!' || cell.t !== 'n' || !cell.z || !XLSX.SSF.is_date(cell.z)) continue;
      const d = XLSX.SSF.parse_date_code(cell.v);
      if (!d) continue;
      cell.t = 's';
      cell.v = `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
      delete cell.w;
    }
  }
  const headers = (XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false })[0] || []).map(cellText);
  const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true })
    .map(r => ({ raw: r, row: (r.__rowNum__ ?? 0) + 1 }))
    .filter(r => Object.values(r.raw).some(v => cellText(v) !== ''));
  return { headers, rows };
}

const Menu = ({ label, icon, items, testId }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div ref={ref} style={{ position: 'relative', display: 'inline-block' }}>
      <Button variant="ghost" data-testid={testId} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>{icon} {label} <ChevronDown size={14} /></Button>
      {open && (
        <div role="menu" style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 60, minWidth: 220, background: 'var(--bg-surface)', border: '1px solid var(--border-main)', borderRadius: 12, boxShadow: '0 12px 32px rgba(15,23,42,0.18)', padding: 6 }}>
          {items.map(it => (
            <button key={it.label} role="menuitem" type="button" onClick={() => { setOpen(false); it.onClick(); }}
              style={{ display: 'block', width: '100%', textAlign: 'left', padding: '9px 12px', border: 'none', background: 'transparent', color: 'var(--text-main)', fontWeight: 700, fontSize: 13, borderRadius: 8, cursor: 'pointer' }}>
              {it.label}
              {it.hint && <div style={{ fontWeight: 500, fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{it.hint}</div>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

const Tile = ({ label, value, tone }) => (
  <div style={{ flex: '1 1 120px', border: '1px solid var(--border-main)', borderRadius: 12, padding: '10px 12px' }}>
    <div style={{ fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
    <div style={{ fontSize: 22, fontWeight: 900, color: tone || 'var(--text-main)' }}>{value}</div>
  </div>
);

const cellStyle = { padding: '7px 8px', borderBottom: '1px solid var(--border-main)', fontSize: 12, verticalAlign: 'top', color: 'var(--text-main)' };
const headStyle = { ...cellStyle, fontWeight: 800, color: 'var(--text-muted)', textAlign: 'left', position: 'sticky', top: 0, background: 'var(--bg-surface)' };
const rowsText = (r) => {
  const list = r.rows?.length ? r.rows : [r.row];
  return list.length > 3 ? `${list[0]}–${list[list.length - 1]}` : list.join(', ');
};

/*
  name      file base name, e.g. "customers"
  title     shown in the window and sheet names, e.g. "Customers"
  columns   [{ key, label, required, help, example }] in file order (help/example go to the Instructions sheet)
  examples  sample rows ({ key: value }) placed in the template; rows equal to them are skipped on import
  importUrl POST { rows, dryRun, fileName } -> { created, updated, errors:[{ row, rows?, label?, message }], notes, results }
  mapRow    optional (row) => row sent to the server
  exportRows () => rows ({ key: value }) or a Promise of them; exportColumns defaults to columns
  guide     one or two sentences for the top of the Instructions sheet
*/
// moreExports: [{ label, file, rows: () => Promise<rows> }] extra Excel exports in the same layout (e.g. only zero-stock items).
export const DataTools = ({ name, title, columns, examples = [], importUrl, mapRow, exportRows, exportColumns, canImport = true, canExport = true, guide, onImported, moreExports = [] }) => {
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(null); // { fileName, send, raw, headers, clientErrors, check, done, error }
  const fileRef = useRef(null);
  const label = (c) => c.label || c.key;

  const example = (ex) => columns.map(c => ex[c.key] ?? '');
  const template = (type) => {
    const data = [columns.map(label), ...examples.map(example)];
    const instructions = [
      [`${title} import template`],
      [guide || `Enter one row per record on the "${title}" sheet. Keep the column names in row 1.`],
      ['The example rows are skipped automatically. Replace them with your own data or delete them.'],
      ['Columns marked "Required" must be filled. Leave optional columns empty when they do not apply.'],
      [],
      ['Column', 'Required', 'What to enter', 'Example'],
      ...columns.map(c => [label(c), c.required ? 'Required' : 'Optional', c.help || '', cellText(c.example ?? examples[0]?.[c.key])]),
    ];
    writeBook(`${name}-import-template`, [{ name: title, rows: data }, { name: 'Instructions', rows: instructions }], type);
  };

  const doExport = async (type, getRows = exportRows, file = name) => {
    const cols = exportColumns || columns;
    try {
      const rows = await getRows();
      if (!rows.length) { setReview({ error: 'There is nothing to export.' }); return; }
      writeBook(`${file}-${today()}`, [{ name: title, rows: [cols.map(label), ...rows.map(r => cols.map(c => r[c.key] ?? ''))] }], type);
    } catch (e) { setReview({ error: errMsg(e, 'Export failed. Please try again.') }); }
  };

  const pick = async (file) => {
    setBusy(true);
    try {
      const sheet = await readSheet(file);
      const byNorm = new Map();
      columns.forEach(c => { byNorm.set(normKey(c.key), c.key); byNorm.set(normKey(label(c)), c.key); });
      const headerKey = Object.fromEntries(sheet.headers.map(h => [h, byNorm.get(normKey(h))]));
      const present = new Set(Object.values(headerKey).filter(Boolean));
      const missing = columns.filter(c => c.required && !present.has(c.key)).map(label);
      if (!sheet.rows.length) throw new Error('The file has no data rows. Fill in the template and try again.');
      if (missing.length) throw new Error(`The file is missing the column${missing.length > 1 ? 's' : ''} ${missing.map(m => `"${m}"`).join(', ')}. Download the template to see the correct format.`);
      const exampleKeys = examples.map(ex => columns.map(c => cellText(ex[c.key])).join('\u0001'));
      const clientErrors = [];
      const send = [];
      for (const r of sheet.rows) {
        const row = { _row: r.row };
        for (const [h, v] of Object.entries(r.raw)) {
          const k = headerKey[h];
          if (k) row[k] = typeof v === 'string' ? v.trim() : v;
        }
        if (exampleKeys.includes(columns.map(c => cellText(row[c.key])).join('\u0001'))) {
          clientErrors.push({ row: r.row, label: 'Example row', message: 'This is the example row from the template. Replace it with your own data or delete it.', example: true });
          continue;
        }
        send.push(mapRow ? mapRow(row, r.raw) : row);
      }
      const base = { fileName: file.name, send, raw: sheet.rows, headers: sheet.headers, clientErrors };
      if (!send.length) { setReview({ ...base, check: { created: 0, updated: 0, errors: [], notes: [], results: [] } }); return; }
      const { data } = await erp.post(importUrl, { rows: send, dryRun: true, fileName: file.name });
      setReview({ ...base, check: data });
    } catch (e) {
      setReview({ fileName: file.name, error: e.response ? errMsg(e) : e.message });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const confirm = async () => {
    setBusy(true);
    try {
      const { data } = await erp.post(importUrl, { rows: review.send, fileName: review.fileName });
      setReview(r => ({ ...r, done: data }));
      onImported?.(data);
    } catch (e) {
      setReview(r => ({ ...r, error: errMsg(e) }));
    } finally { setBusy(false); }
  };

  const shown = review?.done || review?.check;
  const allErrors = shown ? [...(review.clientErrors || []), ...(shown.errors || [])].sort((a, b) => (a.row || 0) - (b.row || 0)) : [];
  const errorRows = new Set(allErrors.flatMap(e => (e.rows?.length ? e.rows : [e.row])));
  const ready = shown ? (shown.created || 0) + (shown.updated || 0) : 0;

  const errorReport = () => {
    const problem = new Map();
    allErrors.forEach(e => (e.rows?.length ? e.rows : [e.row]).forEach(n => problem.set(n, problem.has(n) ? `${problem.get(n)} ${e.message}` : e.message)));
    const headers = review.headers.length ? review.headers : columns.map(label);
    const rows = review.raw.filter(r => problem.has(r.row)).map(r => [...headers.map(h => r.raw[h] ?? ''), r.row, problem.get(r.row)]);
    writeBook(`${name}-import-errors-${today()}`, [{ name: 'Errors', rows: [[...headers, 'Row in original file', 'Problem'], ...rows] }]);
  };

  return (
    <>
      {canImport && importUrl && (
        <Menu testId={`${name}-template`} label="Template" icon={<FileSpreadsheet size={15} />} items={[
          { label: 'Excel template (.xlsx)', hint: 'Includes an Instructions sheet', onClick: () => template('xlsx') },
          { label: 'CSV template (.csv)', hint: 'Column names and example rows', onClick: () => template('csv') },
        ]} />
      )}
      {canImport && importUrl && (
        <label style={{ cursor: busy ? 'wait' : 'pointer' }}>
          <input ref={fileRef} data-testid={`${name}-import-file`} aria-label={`Import ${title.toLowerCase()} file`} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} disabled={busy}
            onChange={e => { if (e.target.files[0]) pick(e.target.files[0]); }} />
          <span style={{ padding: '10px 18px', borderRadius: 12, fontWeight: 800, fontSize: 13, border: '1px solid var(--border-main)', background: 'var(--bg-surface)', color: 'var(--text-main)', display: 'inline-flex', gap: 8, alignItems: 'center' }}>
            <Upload size={15} /> {busy && !review ? 'Checking file...' : 'Import'}
          </span>
        </label>
      )}
      {canExport && exportRows && (
        <Menu testId={`${name}-export`} label="Export" icon={<Download size={15} />} items={[
          { label: 'Excel (.xlsx)', onClick: () => doExport('xlsx') },
          { label: 'CSV (.csv)', onClick: () => doExport('csv') },
          ...moreExports.map(x => ({ label: x.label, onClick: () => doExport('xlsx', x.rows, x.file || name) })),
        ]} />
      )}

      <Modal open={!!review} onClose={() => !busy && setReview(null)} title={review?.done ? `Import complete · ${title}` : `Review import · ${title}`} width={860}>
        {review && (
          <div data-testid="import-review" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {review.fileName && <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>File: {review.fileName}</div>}
            {review.error && <Notice type="error">{review.error}</Notice>}
            {shown && (
              <>
                {review.done
                  ? <Notice type={allErrors.length ? 'warn' : 'success'}>{`Import complete: ${review.done.created || 0} added, ${review.done.updated || 0} updated.`}{allErrors.length ? ` ${errorRows.size} row(s) were not imported.` : ''}</Notice>
                  : <Notice type="info">Nothing has been saved yet. Check the summary below, then select Confirm import.</Notice>}
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <Tile label="Rows in file" value={review.raw.length} />
                  <Tile label={review.done ? 'Added' : 'Will be added'} value={shown.created || 0} tone="#15803d" />
                  <Tile label={review.done ? 'Updated' : 'Will be updated'} value={shown.updated || 0} tone="#1d4ed8" />
                  <Tile label="Rows with errors" value={errorRows.size} tone={errorRows.size ? '#b91c1c' : undefined} />
                </div>
                {(shown.notes || []).length > 0 && <Notice type="warn">{shown.notes.join(' · ')}</Notice>}
                {allErrors.length > 0 && (
                  <div>
                    <div style={{ fontWeight: 800, marginBottom: 6, color: 'var(--text-main)' }}>Rows with errors{!review.done && ' (these rows will be skipped)'}</div>
                    <div style={{ maxHeight: 220, overflow: 'auto', border: '1px solid var(--border-main)', borderRadius: 10 }}>
                      <table data-testid="import-errors" style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <thead><tr><th style={headStyle}>Row</th><th style={headStyle}>Record</th><th style={headStyle}>Problem</th></tr></thead>
                        <tbody>{allErrors.slice(0, 300).map((e, i) => (
                          <tr key={i}><td style={{ ...cellStyle, whiteSpace: 'nowrap' }}>{rowsText(e)}</td><td style={cellStyle}>{e.label || ''}</td><td style={cellStyle}>{e.message}</td></tr>
                        ))}</tbody>
                      </table>
                    </div>
                  </div>
                )}
                {(shown.results || []).length > 0 && (
                  <div>
                    <div style={{ fontWeight: 800, marginBottom: 6, color: 'var(--text-main)' }}>{review.done ? 'Imported' : 'Ready to import'}</div>
                    <div style={{ maxHeight: 240, overflow: 'auto', border: '1px solid var(--border-main)', borderRadius: 10 }}>
                      <table data-testid="import-ready" style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <thead><tr><th style={headStyle}>Row</th><th style={headStyle}>Action</th><th style={headStyle}>Record</th><th style={headStyle}>Details</th></tr></thead>
                        <tbody>{shown.results.slice(0, 300).map((r, i) => (
                          <tr key={i}>
                            <td style={{ ...cellStyle, whiteSpace: 'nowrap' }}>{rowsText(r)}</td>
                            <td style={cellStyle}><span style={{ fontWeight: 800, color: r.action === 'update' ? '#1d4ed8' : '#15803d' }}>{r.action === 'update' ? 'Update' : 'New'}</span></td>
                            <td style={{ ...cellStyle, fontWeight: 700 }}>{r.label}</td><td style={cellStyle}>{r.detail}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </div>
                    {shown.results.length > 300 && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>Showing the first 300 of {shown.results.length}.</div>}
                  </div>
                )}
                {!review.done && allErrors.length > 0 && ready > 0 && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Only the rows without errors will be imported. Download the error report, correct those rows and import that file again.</div>}
                {!review.done && ready === 0 && <Notice type="warn">There is nothing to import. Correct the rows with errors and try again.</Notice>}
              </>
            )}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              {shown && allErrors.length > 0 && <Button variant="ghost" onClick={errorReport}><Download size={15} /> Download error report</Button>}
              {review.done || !shown
                ? <Button onClick={() => setReview(null)}>Close</Button>
                : <>
                  <Button variant="ghost" disabled={busy} onClick={() => setReview(null)}>Cancel</Button>
                  <Button disabled={busy || ready === 0} onClick={confirm}>{busy ? 'Importing...' : `Confirm import (${ready})`}</Button>
                </>}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
};
