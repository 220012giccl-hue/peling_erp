// Business profile (printed on invoices), sales tax rates and print layouts.
import React, { useEffect, useState } from 'react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, card, errMsg } from '../../components/ui';
import { Table, useLoad } from '../../components/erp/common';

const DOCS = [['invoice_retail', 'Retail invoice'], ['invoice_wholesale', 'Wholesale invoice'], ['gatepass', 'Gate pass'], ['quotation', 'Quotation']];

const BusinessSettings = () => {
  const { can } = useAuth();
  const profile = useLoad(() => erp.get('/business/profile').then(r => r.data));
  const taxes = useLoad(() => erp.get('/catalog/tax-rates').then(r => r.data));
  const prefs = useLoad(() => erp.get('/business/print-preferences').then(r => r.data));
  const settings = useLoad(() => erp.get('/business/settings').then(r => r.data));
  const [p, setP] = useState({});
  const [tax, setTax] = useState({ name: '', percent: '' });
  const [msg, setMsg] = useState(null);
  useEffect(() => { if (profile.data) setP(profile.data); }, [profile.data]);
  const run = async (fn, text) => { setMsg(null); try { await fn(); setMsg({ type: 'success', text }); taxes.reload(); prefs.reload(); settings.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } };
  const editable = can('settings.manage');

  return (
    <Page title="Business settings" subtitle="Name and tax numbers printed on invoices, sales tax rates and printer layouts.">
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 18 }}>
        <div data-tour="set-profile" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <b>Business profile</b>
          {['name', 'legalName', 'ntn', 'strn', 'phone', 'email', 'address', 'logoUrl'].map(f => (
            <Field key={f} label={f === 'ntn' ? 'NTN' : f === 'strn' ? 'STRN' : f.replace(/([A-Z])/g, ' $1')}>
              <input disabled={!editable} style={inputStyle} value={p[f] || ''} onChange={e => setP({ ...p, [f]: e.target.value })} />
            </Field>
          ))}
          {editable && <Button onClick={() => run(() => erp.put('/business/profile', p), 'Profile saved')}>Save profile</Button>}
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
          <div data-tour="set-print" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <b>My printer layouts</b>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Thermal 80mm for the counter, A5 for small bills and gate passes, A4 for full invoices.</div>
            {DOCS.map(([docType, label]) => {
              const cur = (prefs.data || []).find(x => x.docType === docType)?.layout || (docType === 'invoice_retail' ? 'thermal80' : docType === 'gatepass' ? 'a5' : 'a4');
              return (
                <div key={docType} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ width: 160, fontWeight: 700 }}>{label}</span>
                  <select style={{ ...inputStyle, width: 160 }} value={cur} onChange={e => run(() => erp.put('/business/print-preferences', { docType, layout: e.target.value }), 'Saved')}>
                    <option value="thermal80">Thermal 80mm</option><option value="a5">A5</option><option value="a4">A4</option>
                  </select>
                </div>
              );
            })}
          </div>
          {editable && settings.data && (
            <div data-tour="set-options" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <b>Options</b>
              <label style={{ fontWeight: 700 }}><input type="checkbox" checked={!!settings.data['invoice.showSqft']} onChange={e => run(() => erp.put('/business/settings', { values: { 'invoice.showSqft': e.target.checked } }), 'Saved')} /> Show sq ft on invoices</label>
              <Field label="Invoice footer"><input style={inputStyle} defaultValue={settings.data['invoice.footer']} onBlur={e => run(() => erp.put('/business/settings', { values: { 'invoice.footer': e.target.value } }), 'Saved')} /></Field>
            </div>
          )}
        </div>
      </div>
    </Page>
  );
};

export default BusinessSettings;
