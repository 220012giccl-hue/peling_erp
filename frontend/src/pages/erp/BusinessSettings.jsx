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
            <Table rows={taxes.data || []} columns={[{ label: 'Name', key: 'name' }, { label: '%', render: r => Number(r.percent) }, { label: 'Default', render: r => (r.isDefault ? 'yes' : '') }]} />
            {editable && (
              <div style={{ display: 'flex', gap: 8 }}>
                <input placeholder="Name" style={inputStyle} value={tax.name} onChange={e => setTax({ ...tax, name: e.target.value })} />
                <input type="number" placeholder="%" style={{ ...inputStyle, width: 90 }} value={tax.percent} onChange={e => setTax({ ...tax, percent: e.target.value })} />
                <Button disabled={!tax.name} onClick={() => run(() => erp.post('/catalog/tax-rates', { name: tax.name, percent: Number(tax.percent || 0) }), 'Tax rate added')}>Add</Button>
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
