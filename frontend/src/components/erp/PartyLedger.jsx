// Customer / supplier statement with running balance (current warehouse or all).
import React, { useState } from 'react';
import { erp } from '../../api';
import { Printer, Eye } from 'lucide-react';
import { Modal, Button, inputStyle } from '../ui';
import { Table, useLoad, money, dateTimeFmt, printPage, viewPage } from './common';

const PartyLedger = ({ type, party, onClose }) => {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const l = useLoad(() => erp.get(`/parties/${type}/${party.id}/ledger`, { from: from || undefined, to: to || undefined }).then(r => r.data), [from, to, party.id]);
  return (
    <Modal open onClose={onClose} title={`Statement · ${party.name}`} width={900}>
      <div style={{ display: 'flex', gap: 10, marginBottom: 12, alignItems: 'center' }}>
        <input type="date" style={{ ...inputStyle, width: 170 }} value={from} onChange={e => setFrom(e.target.value)} />
        <input type="date" style={{ ...inputStyle, width: 170 }} value={to} onChange={e => setTo(e.target.value)} />
        <span style={{ marginLeft: 'auto', fontWeight: 800 }}>Opening {money(l.data?.opening)} · Closing {money(l.data?.closing)}</span>
        <Button variant="ghost" onClick={() => viewPage(`/print/statement/${party.id}?${new URLSearchParams({ type, name: party.name, ...(from ? { from } : {}), ...(to ? { to } : {}) })}`)}><Eye size={15} /> View</Button>
        <Button variant="ghost" onClick={() => printPage(`/print/statement/${party.id}?${new URLSearchParams({ type, name: party.name, ...(from ? { from } : {}), ...(to ? { to } : {}) })}`)}><Printer size={15} /> Print</Button>
      </div>
      <Table rows={l.data?.entries || []} columns={[
        { label: 'Date', render: r => dateTimeFmt(r.entryDate) }, { label: 'WH', render: r => r.Warehouse?.code }, { label: 'Type', render: r => r.docType.replace(/_/g, ' ') },
        { label: 'Doc', key: 'docNo' }, { label: 'Details', key: 'narration', wrap: true },
        { label: 'Debit', align: 'right', render: r => (Number(r.debit) ? money(r.debit) : '') }, { label: 'Credit', align: 'right', render: r => (Number(r.credit) ? money(r.credit) : '') },
        { label: 'Balance', align: 'right', render: r => <b>{money(r.balance)}</b> },
      ]} />
    </Modal>
  );
};

export default PartyLedger;
