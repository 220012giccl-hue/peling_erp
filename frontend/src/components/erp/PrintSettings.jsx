// Print settings: which paper each document prints on and the size of each paper.
// The Owner sets the default for all branches; an Admin or Head may set their own branch.
import React, { useEffect, useState } from 'react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Button, Notice, inputStyle, card, errMsg, Badge } from '../ui';
import { PAPERS } from '../../pages/erp/PrintDoc';

const DOCS = [['invoice_retail', 'Retail invoice / slip'], ['invoice_wholesale', 'Wholesale invoice'], ['gatepass', 'Gate pass'], ['quotation', 'Quotation'], ['order', 'Sale order'], ['po', 'Purchase order']];
const FIELDS = [['widthMm', 'Print width (mm)'], ['fontPx', 'Font size'], ['marginMm', 'Margin (mm)']];
const SOURCE = { default: 'Standard setting', owner: 'Owner default', branch: 'This branch' };

const PrintSettings = () => {
  const { can, warehouseId } = useAuth();
  const isOwnerLevel = can('settings.manage');
  const hasBranch = !!warehouseId && warehouseId !== 'all';
  const canBranch = hasBranch && (isOwnerLevel || can('settings.branch'));
  const [scope, setScope] = useState(isOwnerLevel ? 'all' : 'branch');
  const [info, setInfo] = useState(null); // { merged, global, source }
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);

  const load = async () => {
    const [m, s] = await Promise.all([erp.get('/business/settings'), erp.get('/business/settings/sources')]);
    setInfo({ merged: m.data, global: s.data.global, source: s.data.source });
  };
  useEffect(() => { load().catch(e => setMsg({ type: 'error', text: errMsg(e) })); }, [warehouseId]);
  useEffect(() => {
    if (!info) return;
    const base = scope === 'all' ? info.global : info.merged;
    setForm({ formats: { ...base['print.formats'] }, papers: JSON.parse(JSON.stringify(base['print.papers'])) });
  }, [info, scope]);

  if (!isOwnerLevel && !canBranch) {
    // Read-only: show what this branch prints on.
    if (!info) return null;
    return (
      <div data-tour="set-print" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <b>Print settings</b>
        {DOCS.map(([d, label]) => <div key={d} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{label}</span><b>{PAPERS[info.merged['print.formats']?.[d]]?.label || '—'}</b></div>)}
      </div>
    );
  }
  if (!form) return null;
  const branchOwn = info.source['print.formats'] === 'branch' || info.source['print.papers'] === 'branch';
  const save = async () => {
    setMsg(null);
    try {
      await erp.put('/business/settings', { branch: scope === 'branch', values: { 'print.formats': form.formats, 'print.papers': form.papers } });
      setMsg({ type: 'success', text: scope === 'all' ? 'Print settings saved for all branches' : 'Print settings saved for this branch' });
      await load();
    } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  const reset = async () => {
    setMsg(null);
    try {
      await erp.put('/business/settings', { branch: true, values: {}, reset: ['print.formats', 'print.papers'] });
      setMsg({ type: 'success', text: 'This branch now uses the owner default' });
      await load();
    } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  const setPaper = (paper, f, v) => setForm({ ...form, papers: { ...form.papers, [paper]: { ...form.papers[paper], [f]: v } } });

  return (
    <div data-tour="set-print" data-testid="print-settings" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b>Print settings</b>
        {hasBranch && <Badge>{SOURCE[info.source['print.formats']] || 'Standard setting'}</Badge>}
      </div>
      {msg && <Notice type={msg.type}>{msg.text}</Notice>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {isOwnerLevel && <Button variant={scope === 'all' ? undefined : 'ghost'} onClick={() => setScope('all')}>Default for all branches</Button>}
        {canBranch && <Button variant={scope === 'branch' ? undefined : 'ghost'} onClick={() => setScope('branch')}>This branch only</Button>}
      </div>
      {scope === 'branch' && !hasBranch && <Notice type="warn">Select a branch in the sidebar first.</Notice>}
      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
        {scope === 'all' ? 'Every branch prints with these settings unless the branch sets its own.' : 'Only this branch. Other branches keep the owner default.'}
      </div>

      <b style={{ fontSize: 13 }}>Paper for each document</b>
      {DOCS.map(([d, label]) => (
        <div key={d} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ width: 170, fontWeight: 700 }}>{label}</span>
          <select aria-label={`Paper for ${label}`} style={{ ...inputStyle, width: 170 }} value={form.formats[d]} onChange={e => setForm({ ...form, formats: { ...form.formats, [d]: e.target.value } })}>
            {Object.entries(PAPERS).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}
          </select>
        </div>
      ))}

      <b style={{ fontSize: 13 }}>Paper sizes</b>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr><th style={{ textAlign: 'left', padding: 4 }}>Paper</th>{FIELDS.map(([f, l]) => <th key={f} style={{ textAlign: 'left', padding: 4 }}>{l}</th>)}</tr></thead>
          <tbody>{Object.entries(PAPERS).map(([paper, x]) => (
            <tr key={paper}>
              <td style={{ padding: 4, fontWeight: 700, whiteSpace: 'nowrap' }}>{x.label}</td>
              {FIELDS.map(([f, l]) => (
                <td key={f} style={{ padding: 4 }}>
                  <input type="number" aria-label={`${x.label} ${l}`} style={{ ...inputStyle, width: 90, padding: 6 }} value={form.papers[paper]?.[f] ?? ''} onChange={e => setPaper(paper, f, e.target.value)} />
                </td>
              ))}
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Print width is the printable area: about 48 mm for a 58 mm roll, 72 mm for an 80 mm roll. Narrow slips print each item on two lines so amounts never overlap.</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Button disabled={scope === 'branch' && !hasBranch} onClick={save}>Save print settings</Button>
        {scope === 'branch' && branchOwn && <Button variant="ghost" onClick={reset}>Use owner default</Button>}
      </div>
    </div>
  );
};

export default PrintSettings;
