// Sale return without an invoice: stock comes back and the return is recorded. Money is settled separately.
import React, { useState } from 'react';
import { erp } from '../../api';
import { Button, Field, Modal, Notice, inputStyle, errMsg, card } from '../ui';
import { useLoad } from './common';
import LineEditor, { linesPayload } from './LineEditor';

// asPage: inside a page (/invoices/returns/open) instead of a window.
const OpenReturn = ({ onClose, onSaved, asPage = false }) => {
  const [search, setSearch] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [lines, setLines] = useState([]);
  const [reason, setReason] = useState('');
  const [condition, setCondition] = useState('good');
  const [refundBy, setRefundBy] = useState('cash');
  const [msg, setMsg] = useState(null);
  const [saving, setSaving] = useState(false);
  const customers = useLoad(() => erp.get('/parties/customers', search.trim() ? { search: search.trim() } : {}).then(r => r.data), [search]);

  const save = async () => {
    setSaving(true); setMsg(null);
    try {
      const r = await erp.post('/selling/returns/open', { customerId: customerId || undefined, customerName, reason, refundBy: refundBy || undefined,
        items: linesPayload(lines).map(l => ({ variantId: l.variantId, unitId: l.unitId, qty: l.qty, condition, ...(l.rate !== undefined ? { rate: l.rate } : {}) })) });
      onSaved(`Open return ${r.data.docNo} saved`);
    } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } finally { setSaving(false); }
  };

  return (
    <Wrap asPage={asPage} onClose={onClose}>
      <div data-testid="open-return" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {msg && <Notice type={msg.type}>{msg.text}</Notice>}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
          <Field label="Find customer"><input style={inputStyle} placeholder="Name or phone" value={search} onChange={e => setSearch(e.target.value)} /></Field>
          <Field label="Customer">
            <select aria-label="Customer" style={inputStyle} value={customerId} onChange={e => setCustomerId(e.target.value)}>
              <option value="">Walk-in customer</option>
              {(customers.data || []).filter(c => !c.isWalkIn).map(c => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}
            </select>
          </Field>
          {!customerId && <Field label="Walk-in name (optional)"><input style={inputStyle} value={customerName} onChange={e => setCustomerName(e.target.value)} /></Field>}
        </div>
        <LineEditor lines={lines} onChange={setLines} unitKey="isRetailDefault" />
        <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>Leave the rate empty to use the price list.</div>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 12 }}>
          <Field label="Reason"><input aria-label="Reason" style={inputStyle} value={reason} onChange={e => setReason(e.target.value)} /></Field>
          <Field label="Condition"><select aria-label="Condition" style={inputStyle} value={condition} onChange={e => setCondition(e.target.value)}><option value="good">Good (restock)</option><option value="damaged">Damaged</option><option value="defective">Defective</option></select></Field>
          <Field label="Refund by"><select aria-label="Refund by" style={inputStyle} value={refundBy} onChange={e => setRefundBy(e.target.value)}><option value="">No refund</option><option value="cash">Cash</option><option value="bank">Bank</option><option value="card">Card</option></select></Field>
        </div>
        <Button disabled={!lines.length || !reason.trim() || saving} onClick={save}>Save open return</Button>
      </div>
    </Wrap>
  );
};

const Wrap = ({ asPage, onClose, children }) => (asPage
  ? <div style={{ ...card }}>{children}</div>
  : <Modal open onClose={onClose} title="Open return (no invoice)" width={900}>{children}</Modal>);

export default OpenReturn;
