// Business profile (printed on invoices), sales tax rates and print layouts.
import React, { useEffect, useState } from 'react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, card, errMsg } from '../../components/ui';
import { Table, useLoad } from '../../components/erp/common';
import PrintSettings from '../../components/erp/PrintSettings';
import SiteSettings from '../../components/erp/SiteSettings';
import { refreshGateCheck } from '../../utils/gateCheck';

const BusinessSettings = () => {
  const { can } = useAuth();
  const profile = useLoad(() => erp.get('/business/profile').then(r => r.data));
  const taxes = useLoad(() => erp.get('/catalog/tax-rates').then(r => r.data));
  const settings = useLoad(() => erp.get('/business/settings').then(r => r.data));
  const [p, setP] = useState({});
  const [tax, setTax] = useState({ name: '', percent: '' });
  const [editTax, setEditTax] = useState(null); // { id, name, percent } while a row is being edited
  const [delTax, setDelTax] = useState(null);   // id of the row asking "Remove?"
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (profile.data) setP(profile.data); }, [profile.data]);
  const run = async (fn, text) => { setMsg(null); try { await fn(); setMsg({ type: 'success', text }); taxes.reload(); settings.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } };
  const editable = can('settings.manage');

  return (
    <Page title="Business settings" subtitle="Name and tax numbers printed on invoices, sales tax rates, printer layouts and the public website.">
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 18 }}>
        <div data-tour="set-profile" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <b>Business profile</b>
          {['name', 'legalName', 'ntn', 'strn', 'phone', 'email', 'address'].map(f => (
            <Field key={f} label={f === 'ntn' ? 'NTN' : f === 'strn' ? 'STRN' : f.replace(/([A-Z])/g, ' $1')}>
              <input disabled={!editable} style={inputStyle} value={p[f] || ''} onChange={e => setP({ ...p, [f]: e.target.value })} />
            </Field>
          ))}
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>The logo is uploaded under Website &amp; login page.</div>
          {editable && <Button onClick={() => run(() => { const { logoUrl, ...rest } = p; return erp.put('/business/profile', rest); }, 'Profile saved')}>Save profile</Button>}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div data-tour="set-tax" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <b>Sales tax rates</b>
            <Table rows={taxes.data || []} empty="No tax rates yet" columns={[
              { label: 'Name', render: r => (editTax?.id === r.id
                ? <input data-testid="tax-edit-name" style={{ ...inputStyle, minWidth: 120 }} value={editTax.name} onChange={e => setEditTax({ ...editTax, name: e.target.value })} />
                : r.name) },
              { label: '%', render: r => (editTax?.id === r.id
                ? <input data-testid="tax-edit-percent" type="number" min="0" max="100" style={{ ...inputStyle, width: 80 }} value={editTax.percent} onChange={e => setEditTax({ ...editTax, percent: e.target.value })} />
                : Number(r.percent)) },
              { label: 'Default', render: r => (r.isDefault ? 'yes' : '') },
              ...(editable ? [{ label: '', render: r => (
                editTax?.id === r.id ? (
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <Button data-testid="tax-save" disabled={!String(editTax.name).trim()} onClick={() => run(async () => { await erp.put(`/catalog/tax-rates/${r.id}`, { name: editTax.name, percent: Number(editTax.percent || 0) }); setEditTax(null); }, 'Tax rate saved')}>Save</Button>
                    <Button variant="ghost" onClick={() => setEditTax(null)}>Cancel</Button>
                  </div>
                ) : delTax === r.id ? (
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', alignItems: 'center' }}>
                    <span style={{ fontSize: 12, fontWeight: 700 }}>Remove “{r.name}”?</span>
                    <Button data-testid="tax-remove-yes" variant="danger" onClick={() => run(async () => { setDelTax(null); await erp.delete(`/catalog/tax-rates/${r.id}`); }, 'Tax rate removed')}>Yes, remove</Button>
                    <Button variant="ghost" onClick={() => setDelTax(null)}>No</Button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <Button data-testid="tax-edit" variant="ghost" onClick={() => { setDelTax(null); setEditTax({ id: r.id, name: r.name, percent: Number(r.percent) }); }}>Edit</Button>
                    <Button data-testid="tax-remove" variant="ghost" style={{ color: '#dc2626' }} onClick={() => { setEditTax(null); setDelTax(r.id); }}>Remove</Button>
                  </div>
                )) }] : []),
            ]} />
            {editable && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input data-testid="tax-name" placeholder="Name (e.g. GST)" style={{ ...inputStyle, flex: '1 1 140px' }} value={tax.name} onChange={e => setTax({ ...tax, name: e.target.value })} />
                <input data-testid="tax-percent" type="number" min="0" max="100" placeholder="%" style={{ ...inputStyle, width: 90 }} value={tax.percent} onChange={e => setTax({ ...tax, percent: e.target.value })} />
                <Button disabled={!tax.name.trim()} onClick={() => run(async () => { await erp.post('/catalog/tax-rates', { name: tax.name, percent: Number(tax.percent || 0) }); setTax({ name: '', percent: '' }); }, 'Tax rate added')}>Add</Button>
              </div>
            )}
          </div>
          <PrintSettings />
          {editable && settings.data && (
            <div data-tour="set-options" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <b>Options</b>
              <label style={{ fontWeight: 700 }}><input type="checkbox" checked={!!settings.data['invoice.showSqft']} onChange={e => run(() => erp.put('/business/settings', { values: { 'invoice.showSqft': e.target.checked } }), 'Saved')} /> Show sq ft on invoices</label>
              {settings.data['gatepass.verifyAtGate'] !== undefined && <label style={{ fontWeight: 700 }}><input type="checkbox" checked={!!settings.data['gatepass.verifyAtGate']} onChange={e => run(async () => { await erp.put('/business/settings', { values: { 'gatepass.verifyAtGate': e.target.checked } }); await refreshGateCheck(); }, 'Saved')} /> Gate check: the gate keeper verifies every gate pass before it can be billed (shows the Gate check screen)</label>}
              <Field label="Invoice footer"><input style={inputStyle} defaultValue={settings.data['invoice.footer']} onBlur={e => run(() => erp.put('/business/settings', { values: { 'invoice.footer': e.target.value } }), 'Saved')} /></Field>
            </div>
          )}
        </div>
        <SiteSettings editable={editable} />
      </div>
    </Page>
  );
};

export default BusinessSettings;
