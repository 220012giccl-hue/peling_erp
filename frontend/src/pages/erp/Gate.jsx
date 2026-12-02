// Gate keeper screen (scan QR / type number → verify or reject) and the gate register,
// plus manual returnable / other passes.
import React, { useState } from 'react';
import { ScanLine, CheckCircle, XCircle, Printer } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Modal, Notice, inputStyle, card, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, qtyFmt, dateTimeFmt, Status, NeedWarehouse, printPage } from '../../components/erp/common';
import LineEditor, { linesPayload } from '../../components/erp/LineEditor';

const Gate = () => {
  const { can } = useAuth();
  const [tab, setTab] = useState(can('gatepass.verify') ? 'gate' : 'register');
  const [code, setCode] = useState('');
  const [pass, setPass] = useState(null);
  const [msg, setMsg] = useState(null);
  const [filter, setFilter] = useState('');
  const register = useLoad(() => (tab !== 'gate' ? erp.get('/gate-passes', filter ? { [filter.split(':')[0]]: filter.split(':')[1] } : {}).then(r => r.data) : Promise.resolve([])), [tab, filter]);
  const [manual, setManual] = useState(null);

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
              {can('gatepass.issue') && <Button variant="ghost" onClick={() => setManual({ type: 'returnable_out', partyName: '', expectedReturnDate: '', remarks: '', vehicleNo: '', lines: [] })}>Manual pass (returnable / other)</Button>}
            </div>
            <Table rows={register.data || []} columns={[
              { label: 'No.', key: 'docNo' }, { label: 'Issued', render: r => dateTimeFmt(r.issuedAt) }, { label: 'Dir', render: r => r.direction.toUpperCase() }, { label: 'Type', render: r => r.type.replace(/_/g, ' ') },
              { label: 'Ref', key: 'refNo' }, { label: 'Party', key: 'partyName' }, { label: 'Vehicle', key: 'vehicleNo' }, { label: 'Status', render: r => <Status value={r.status} /> },
              { label: 'Verified', render: r => (r.verifiedAt ? `${r.Verifier?.name || ''} ${dateTimeFmt(r.verifiedAt)}` : '') },
              { label: '', render: r => (<div style={{ display: 'flex', gap: 6 }}>
                <Button variant="ghost" style={{ padding: '4px 8px' }} onClick={() => printPage(`/print/gatepass/${r.id}`)}><Printer size={13} /></Button>
                {r.type === 'returnable_out' && r.status === 'verified' && can('gatepass.verify') && <Button variant="ghost" style={{ padding: '4px 8px' }} onClick={async () => { await erp.post(`/gate-passes/${r.id}/return`, {}); register.reload(); }}>Came back</Button>}
                {['issued', 'rejected'].includes(r.status) && r.type !== 'shop_delivery' && can('gatepass.cancel') && <Button variant="danger" style={{ padding: '4px 8px' }} onClick={async () => { await erp.post(`/gate-passes/${r.id}/cancel`, {}); register.reload(); }}>Cancel</Button>}
              </div>) },
            ]} />
          </>
        )}
      </NeedWarehouse>

      <Modal open={!!manual} onClose={() => setManual(null)} title="Manual gate pass" width={860}>
        {manual && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
              <Field label="Type"><select style={inputStyle} value={manual.type} onChange={e => setManual({ ...manual, type: e.target.value })}><option value="returnable_out">Returnable (must come back)</option><option value="other_out">Other (scrap, gift...)</option></select></Field>
              <Field label="Given to"><input style={inputStyle} value={manual.partyName} onChange={e => setManual({ ...manual, partyName: e.target.value })} /></Field>
              {manual.type === 'returnable_out' && <Field label="Expected back"><input type="date" style={inputStyle} value={manual.expectedReturnDate} onChange={e => setManual({ ...manual, expectedReturnDate: e.target.value })} /></Field>}
            </div>
            <LineEditor lines={manual.lines} onChange={lines => setManual({ ...manual, lines })} showRate={false} />
            <Field label="Reason / remarks"><input style={inputStyle} value={manual.remarks} onChange={e => setManual({ ...manual, remarks: e.target.value })} /></Field>
            <Button disabled={!manual.lines.length} onClick={async () => {
              try { await erp.post('/gate-passes', { ...manual, items: linesPayload(manual.lines) }); setManual(null); register.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); setManual(null); }
            }}>Issue pass</Button>
          </div>
        )}
      </Modal>
    </Page>
  );
};

export default Gate;
