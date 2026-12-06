// Selling: retail counter and wholesale invoice, with quotations for both (a quotation becomes an invoice directly).
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Notice, errMsg } from '../../components/ui';
import { Table, Tabs, useLoad, money, dateTimeFmt, Status, NeedWarehouse, printPage, viewPage, useUrlTab } from '../../components/erp/common';
import SaleScreen from '../../components/erp/SaleScreen';

// Shown only to users who may make both kinds of invoice. Switching starts a new bill.
const SaleTypeSwitch = ({ current }) => {
  const { can } = useAuth();
  const navigate = useNavigate();
  if (!(can('sale.retail.create') && can('sale.wholesale.create'))) return null;
  return (
    <>
      <Button variant={current === 'retail' ? 'primary' : 'ghost'} onClick={() => navigate('/pos')}>Retail</Button>
      <Button variant={current === 'wholesale' ? 'primary' : 'ghost'} onClick={() => navigate('/wholesale')}>Wholesale</Button>
    </>
  );
};

const printUrl = (kind, id, layout) => `/print/${kind === 'quotes' ? 'quotation' : 'order'}/${id}?layout=${layout}`;

const customerOf = (doc) => (doc.Customer?.isWalkIn ? (doc.customerName || 'Walk-in customer') : doc.Customer?.name);

// The desk: invoice screen and quotation list. New / view quotation are their own pages (SaleDocs.jsx).
// Sale orders are not used (owner: keep selling simple); old links to the orders tab open quotations.
const SellingDesk = ({ saleType }) => {
  const { can } = useAuth();
  const navigate = useNavigate();
  const retail = saleType === 'retail';
  const desk = retail ? 'pos' : 'wholesale';
  const [tab, setTab] = useUrlTab('invoice');
  const quotes = useLoad(() => (tab === 'quotes' ? erp.get('/selling/quotations', { saleType }).then(r => r.data) : Promise.resolve([])), [tab]);
  const [msg, setMsg] = useState(null);
  const [billQuote, setBillQuote] = useState(null);
  const changeTab = (t) => { setTab(t); setBillQuote(null); };
  useEffect(() => { if (tab === 'orders') setTab('quotes'); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  // "Make invoice" from a quotation page: /pos?tab=invoice&quote=<id>
  useEffect(() => {
    const qid = new URLSearchParams(window.location.search).get('quote');
    if (!qid) return;
    erp.get(`/selling/quotations/${qid}`).then(r => setBillQuote({ ...r.data })).catch(e => setMsg({ type: 'error', text: errMsg(e) }));
  }, []);

  const open = (kind, r) => navigate(`/${desk}/${kind}/${r.id}`);
  return (
    <Page title={retail ? 'Retail counter' : 'Wholesale'} subtitle={retail ? 'Fast billing. Gate pass is printed with the bill; the gate keeper scans it.' : 'Registered customers, wholesale prices, credit within limit. Delivery leaves with a gate pass.'} actions={<SaleTypeSwitch current={saleType} />}>
      {(!retail || can('quotation.create')) && <Tabs value={tab} onChange={changeTab} tabs={[{ key: 'invoice', label: retail ? 'Counter' : 'New invoice' }, { key: 'quotes', label: 'Quotations', show: can('quotation.create') }]} />}
      {msg && <div style={{ marginBottom: 12 }}><Notice type={msg.type}>{msg.text}</Notice></div>}
      {tab === 'invoice' && <SaleScreen saleType={saleType} quote={billQuote} onQuoteClosed={() => setBillQuote(null)} />}
      {tab !== 'invoice' && (
        <NeedWarehouse>
          <div style={{ marginBottom: 12 }}><Button data-testid="new-saledoc" onClick={() => navigate(`/${desk}/${tab}/new`)}><Plus size={15} /> New quotation</Button></div>
          {tab === 'quotes' && <Table rows={quotes.data || []} onRow={r => open('quotes', r)} empty={quotes.loading ? 'Loading...' : 'No quotations yet'} columns={[
            { label: 'No.', key: 'docNo' }, { label: 'Date & time', render: r => dateTimeFmt(r.date) }, { label: 'Customer', render: r => customerOf(r) },
            { label: 'Total', align: 'right', render: r => money(r.grandTotal) }, { label: 'Status', render: r => <Status value={r.status} /> },
            { label: '', render: r => (<div style={{ display: 'flex', gap: 6 }} onClick={e => e.stopPropagation()}>
              <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => open('quotes', r)}>View</Button>
              <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => viewPage(printUrl('quotes', r.id, 'a4'))}>View</Button>
              <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => printPage(printUrl('quotes', r.id, 'a4'))}>Print</Button>
              {r.status === 'sent' && can(`sale.${saleType}.create`) && <Button variant="theme" style={{ padding: '5px 10px' }} onClick={() => { setBillQuote({ ...r }); setTab('invoice'); }}>Make invoice</Button>}
            </div>) },
          ]} />}
        </NeedWarehouse>
      )}
    </Page>
  );
};

export const RetailPOS = () => <SellingDesk saleType="retail" />;
export const Wholesale = () => <SellingDesk saleType="wholesale" />;
