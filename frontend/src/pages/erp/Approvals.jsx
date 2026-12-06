// Approvals inbox: discount, credit, PO, adjustments, returns, expenses, transfer loss.
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { erp } from '../../api';
import { Page, Button, Notice, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, dateTimeFmt, Status } from '../../components/erp/common';

const LABEL = { po: 'Purchase order', discount: 'Discount', credit_override: 'Over credit limit', below_cost: 'Below cost price', stock_adjust: 'Stock adjustment',
  stock_count: 'Stock count', transfer_loss: 'Transfer shortage', pbill_mismatch: 'Bill rate differs from PO', expense: 'Expense', sale_cancel: 'Cancel invoice',
  purchase_return: 'Purchase return', sale_return: 'Sale return' };

const Approvals = () => {
  const [status, setStatus] = useState('pending');
  const list = useLoad(() => erp.get('/approvals', { status }).then(r => r.data), [status]);
  const [msg, setMsg] = useState(null);
  const navigate = useNavigate();
  const decide = async (a, decision) => {
    setMsg(null);
    try { await erp.post(`/approvals/${a.id}/${decision}`, {}); setMsg({ type: 'success', text: `${LABEL[a.type]} ${decision}d` }); list.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  return (
    <Page title="Approvals" subtitle="Requests above a person's limit. You can approve only within your own limit and never your own request.">
      <Tabs value={status} onChange={setStatus} tabs={[{ key: 'pending', label: 'Waiting' }, { key: 'approved', label: 'Approved (not yet used)' }, { key: 'used', label: 'Done' }, { key: 'rejected', label: 'Rejected' }]} />
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
      <Table rows={list.data || []} columns={[
        { label: 'When', render: r => dateTimeFmt(r.requestedAt) }, { label: 'WH', render: r => r.Warehouse?.code }, { label: 'What', render: r => <b>{LABEL[r.type] || r.type}</b> },
        { label: 'Details', wrap: true, render: r => (
          <div style={{ maxWidth: 340 }}>
            {[r.details?.docNo, r.details?.customer, r.details?.reason].filter(Boolean).join(' · ')}
            {r.details?.notes && <div data-testid="approval-reason" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginTop: 3 }}>Reason: {r.details.notes}</div>}
            {r.refType === 'stock_adjustment' && <div><button type="button" onClick={() => navigate(`/stock/adjustments/${r.refId}`)} style={{ border: 'none', background: 'none', padding: 0, marginTop: 3, color: 'var(--theme-primary)', fontWeight: 800, cursor: 'pointer', fontSize: 12 }}>View items, difference and value</button></div>}
          </div>
        ) },
        { label: 'Amount', align: 'right', render: r => (r.amount !== null ? (r.type === 'discount' ? `${Number(r.amount)}%` : money(r.amount)) : '') },
        { label: 'By', render: r => r.Requester?.name }, { label: 'Status', render: r => <Status value={r.status} /> }, { label: 'Decided', render: r => r.Decider?.name || '' },
        { label: '', render: r => r.status === 'pending' && (r.canDecide
          ? <div style={{ display: 'flex', gap: 6 }}><Button variant="success" style={{ padding: '5px 10px' }} onClick={() => decide(r, 'approve')}>Approve</Button><Button variant="danger" style={{ padding: '5px 10px' }} onClick={() => decide(r, 'reject')}>Reject</Button></div>
          : <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>needs higher level</span>) },
      ]} />
    </Page>
  );
};

export default Approvals;
