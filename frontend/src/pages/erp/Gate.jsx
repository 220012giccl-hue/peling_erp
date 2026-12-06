// Gate keeper screen (scan QR / type number → verify or reject) and the gate register,
// plus manual returnable / other passes.
import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ScanLine, CheckCircle, XCircle, Printer, ArrowLeft, Eye } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, card, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, qtyFmt, dateTimeFmt, Status, NeedWarehouse, printPage, viewPage } from '../../components/erp/common';
import LineEditor, { linesPayload } from '../../components/erp/LineEditor';

const Gate = () => {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [tab, setTab] = useState(params.get('tab') || (can('gatepass.verify') ? 'gate' : 'register'));
  const [code, setCode] = useState('');
  const [pass, setPass] = useState(null);
  const [msg, setMsg] = useState(() => (params.get('saved') ? { type: 'success', text: params.get('saved') } : null));
  const [filter, setFilter] = useState('');
  const register = useLoad(() => (tab !== 'gate' ? erp.get('/gate-passes', filter ? { [filter.split(':')[0]]: filter.split(':')[1] } : {}).then(r => r.data) : Promise.resolve([])), [tab, filter]);

  const lookup = async (e) => {
    e?.preventDefault();
    setMsg(null); setPass(null);
    try { setPass((await erp.get(`/gate-passes/lookup/${encodeURIComponent(code.trim())}`)).data); } catch (err) { setMsg({ type: 'error', text: errMsg(err) }); }
  };
  const act = async (kind) => {
    try {
      const body = kind === 'reject' ? { reason: window.prompt('Why is the load wrong?') || '' } : {};
      if (kind === 'reject' && !body.reason) return;
      await erp.post(`/gate-passes/${pass.id}/${kind}`, body);
      setMsg({ type: kind === 'verify' ? 'success' : 'warn', text: kind === 'verify' ? `${pass.docNo} verified — vehicle may pass` : `${pass.docNo} rejected` });
      setPass(null); setCode('');
    } catch (err) { setMsg({ type: 'error', text: errMsg(err) }); }
  };

  return (
    <Page title="Gate pass" subtitle="Nothing leaves or enters without a gate pass. The gate keeper checks goods and vehicle against it.">
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'gate', label: 'At the gate', show: can('gatepass.verify') }, { key: 'register', label: 'Gate register' }]} />
      <NeedWarehouse>
        {tab === 'gate' && (
          <div style={{ maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <form data-tour="gate-scan" onSubmit={lookup} style={{ display: 'flex', gap: 10 }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <ScanLine size={20} style={{ position: 'absolute', left: 14, top: 16, color: 'var(--text-muted)' }} />
                <input autoFocus placeholder="Scan QR or type pass / invoice number" style={{ ...inputStyle, padding: '16px 16px 16px 46px', fontSize: 18 }} value={code} onChange={e => setCode(e.target.value)} />
              </div>
              <Button type="submit" style={{ padding: '0 24px' }}>Find</Button>
            </form>
            {msg && <Notice type={msg.type}>{msg.text}</Notice>}
            {pass && (
              <div style={{ ...card, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontSize: 22, fontWeight: 900 }}>{pass.docNo}</div><Status value={pass.status} />
                </div>
                <div style={{ fontWeight: 700 }}>{pass.direction === 'out' ? 'OUT' : 'IN'} · {pass.type.replace(/_/g, ' ')} · {pass.refNo || ''} · {pass.partyName || ''}</div>
                <div style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Vehicle {pass.vehicleNo || '—'} · Driver {pass.driverName || '—'} {pass.driverPhone || ''}</div>
                <table style={{ width: '100%', fontSize: 16 }}>
                  <tbody>{pass.Items.map(i => (
                    <tr key={i.id} style={{ borderTop: '1px solid var(--border-main)' }}>
                      <td style={{ padding: 8, fontWeight: 700 }}>{i.ProductVariant?.Product?.name} · {i.ProductVariant?.sizeLabel}</td>
                      <td style={{ padding: 8, textAlign: 'right', fontWeight: 900 }}>{qtyFmt(i.qty)} {i.Unit?.code}</td>
                      <td style={{ padding: 8, textAlign: 'right', color: 'var(--text-muted)' }}>{qtyFmt(i.qtyPcs)} pcs</td>
                    </tr>
                  ))}</tbody>
                </table>
                {pass.status === 'issued' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <Button variant="success" style={{ justifyContent: 'center', padding: 18, fontSize: 18 }} onClick={() => act('verify')}><CheckCircle size={20} /> Correct — let it pass</Button>
                    <Button variant="danger" style={{ justifyContent: 'center', padding: 18, fontSize: 18 }} onClick={() => act('reject')}><XCircle size={20} /> Wrong — reject</Button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {tab === 'register' && (
          <>
            <div data-tour="gate-register-actions" style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <select style={{ ...inputStyle, width: 240 }} value={filter} onChange={e => setFilter(e.target.value)}>
                <option value="">All passes</option><option value="status:issued">Waiting at gate</option><option value="direction:out">Out</option><option value="direction:in">In</option><option value="overdueReturnable:1">Overdue returnables</option>
              </select>
              {can('gatepass.issue') && <Button variant="ghost" data-testid="manual-pass" onClick={() => navigate('/gate/manual')}>Manual pass (returnable / other)</Button>}
            </div>
            <Table rows={register.data || []} columns={[
              { label: 'No.', key: 'docNo' }, { label: 'Issued', render: r => dateTimeFmt(r.issuedAt) }, { label: 'Dir', render: r => r.direction.toUpperCase() }, { label: 'Type', render: r => r.type.replace(/_/g, ' ') },
              { label: 'Ref', key: 'refNo' }, { label: 'Party', key: 'partyName' }, { label: 'Vehicle', key: 'vehicleNo' }, { label: 'Status', render: r => <Status value={r.status} /> },
              { label: 'Verified', render: r => (r.verifiedAt ? `${r.Verifier?.name || ''} ${dateTimeFmt(r.verifiedAt)}` : '') },
              { label: '', render: r => (<div style={{ display: 'flex', gap: 6 }}>
                <Button variant="ghost" title="View" aria-label="View" style={{ padding: '4px 8px' }} onClick={() => viewPage(`/print/gatepass/${r.id}`)}><Eye size={13} /></Button>
                <Button variant="ghost" title="Print" aria-label="Print" style={{ padding: '4px 8px' }} onClick={() => printPage(`/print/gatepass/${r.id}`)}><Printer size={13} /></Button>
                {r.type === 'returnable_out' && r.status === 'verified' && can('gatepass.verify') && <Button variant="ghost" style={{ padding: '4px 8px' }} onClick={async () => { await erp.post(`/gate-passes/${r.id}/return`, {}); register.reload(); }}>Came back</Button>}
                {['issued', 'rejected'].includes(r.status) && r.type !== 'shop_delivery' && can('gatepass.cancel') && <Button variant="danger" style={{ padding: '4px 8px' }} onClick={async () => { await erp.post(`/gate-passes/${r.id}/cancel`, {}); register.reload(); }}>Cancel</Button>}
              </div>) },
            ]} />
          </>
        )}
      </NeedWarehouse>

    </Page>
  );
};

// Manual gate pass (returnable / other goods going out) on its own page: /gate/manual
export const ManualPass = () => {
  const navigate = useNavigate();
  const [form, setForm] = useState({ type: 'returnable_out', partyName: '', expectedReturnDate: '', remarks: '', vehicleNo: '', lines: [] });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const back = '/gate?tab=register';
  const save = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.lines.length) return setError('Add at least one item');
    if (form.type === 'returnable_out' && !form.expectedReturnDate) return setError('Enter the date the goods should come back');
    setSaving(true);
    try {
      const r = await erp.post('/gate-passes', { ...form, items: linesPayload(form.lines) });
      navigate(`${back}&saved=${encodeURIComponent(`Gate pass ${r.data?.docNo || ''} issued`.replace(/\s+/g, ' '))}`);
    } catch (err) { setError(errMsg(err)); window.scrollTo({ top: 0, behavior: 'smooth' }); } finally { setSaving(false); }
  };
  return (
    <Page title="Manual gate pass" subtitle="Goods going out without a sale: returnable (must come back) or other (scrap, gift, sample)."
      actions={<Button variant="ghost" onClick={() => navigate(back)}><ArrowLeft size={15} /> Back to gate register</Button>}>
      <NeedWarehouse>
        <form data-testid="manual-form" onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {error && <div data-testid="manual-error"><Notice type="error">{error}</Notice></div>}
          <section style={card}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <Field label="Type"><select aria-label="Pass type" style={inputStyle} value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}><option value="returnable_out">Returnable (must come back)</option><option value="other_out">Other (scrap, gift...)</option></select></Field>
              <Field label="Given to *"><input aria-label="Given to" style={inputStyle} value={form.partyName} onChange={e => setForm({ ...form, partyName: e.target.value })} /></Field>
              {form.type === 'returnable_out' && <Field label="Expected back *"><input aria-label="Expected back" type="date" style={inputStyle} value={form.expectedReturnDate} onChange={e => setForm({ ...form, expectedReturnDate: e.target.value })} /></Field>}
              <Field label="Vehicle no."><input aria-label="Vehicle no." style={inputStyle} value={form.vehicleNo} onChange={e => setForm({ ...form, vehicleNo: e.target.value })} /></Field>
            </div>
          </section>
          <section style={card}>
            <div style={{ fontWeight: 900, marginBottom: 10 }}>Items going out</div>
            <LineEditor lines={form.lines} onChange={lines => setForm({ ...form, lines })} showRate={false} />
          </section>
          <section style={card}>
            <Field label="Reason / remarks"><input aria-label="Remarks" style={inputStyle} value={form.remarks} onChange={e => setForm({ ...form, remarks: e.target.value })} /></Field>
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button type="button" variant="ghost" onClick={() => navigate(back)}>Cancel</Button>
            <Button type="submit" data-testid="manual-save" disabled={saving}>{saving ? 'Saving...' : 'Issue pass'}</Button>
          </div>
        </form>
      </NeedWarehouse>
    </Page>
  );
};

export default Gate;
