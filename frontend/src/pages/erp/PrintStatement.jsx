// Printable customer / supplier statement with running balance (A4).
import React, { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { erp } from '../../api';
import { money, dateTimeFmt, reportPrintFailed } from '../../components/erp/common';

const PrintStatement = () => {
  const { id } = useParams();
  const [params] = useSearchParams();
  const [data, setData] = useState(null);
  const [biz, setBiz] = useState({});
  const [error, setError] = useState('');
  const printed = useRef(false); // one print dialog per page, even if the data loads twice
  const type = params.get('type') === 'suppliers' ? 'suppliers' : 'customers';
  const from = params.get('from') || undefined;
  const to = params.get('to') || undefined;

  useEffect(() => {
    Promise.all([erp.get(`/parties/${type}/${id}/ledger`, { from, to }), erp.get('/business/profile')])
      .then(([l, b]) => { setData(l.data); setBiz(b.data); if (!printed.current && params.get('view') !== '1') { printed.current = true; setTimeout(() => window.print(), 400); } })
      .catch(e => { setError(e.response?.data?.message || 'Cannot load statement'); reportPrintFailed(); });
  }, [type, id, from, to]);

  if (error) return <div style={{ padding: 30 }}>{error}</div>;
  if (!data) return <div style={{ padding: 30 }}>Loading...</div>;
  const cell = { padding: '4px 6px', borderBottom: '1px solid #ddd', textAlign: 'left' };
  const right = { ...cell, textAlign: 'right' };
  return (
    <div style={{ background: 'white', color: '#000', minHeight: '100vh', fontFamily: "'Outfit', Arial, sans-serif" }}>
      <style>{'@page { size: A4; margin: 10mm; } @media print { .noprint { display: none } } @media screen and (max-width: 800px) { .print-sheet { width: auto !important; } .print-lines { overflow-x: auto; } }'}</style>
      <div className="noprint" style={{ padding: 10, background: '#f1f5f9' }}><button onClick={() => window.print()}>Print</button></div>
      <div className="print-sheet" style={{ width: '190mm', margin: '0 auto', fontSize: 12, padding: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '2px solid #000', paddingBottom: 6 }}>
          <div><div style={{ fontWeight: 900, fontSize: 17 }}>{biz.name}</div>{biz.address && <div>{biz.address}</div>}{biz.phone && <div>{biz.phone}</div>}</div>
          <div style={{ textAlign: 'right' }}><div style={{ fontWeight: 900, fontSize: 15 }}>STATEMENT</div>{(from || to) && <div>{from || '...'} to {to || 'today'}</div>}</div>
        </div>
        <div style={{ margin: '8px 0' }}><b>{params.get('name')}</b></div>
        <div className="print-lines"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr style={{ borderBottom: '1px solid #000' }}><th style={cell}>Date</th><th style={cell}>Branch</th><th style={cell}>Type</th><th style={cell}>Doc</th><th style={cell}>Details</th><th style={right}>Debit</th><th style={right}>Credit</th><th style={right}>Balance</th></tr></thead>
          <tbody>
            {Number(data.opening) !== 0 && <tr><td style={cell} colSpan={7}>Opening balance</td><td style={right}>{money(data.opening)}</td></tr>}
            {data.entries.map(e => (
              <tr key={e.id}><td style={cell}>{dateTimeFmt(e.entryDate)}</td><td style={cell}>{e.Warehouse?.code}</td><td style={cell}>{e.docType.replace(/_/g, ' ')}</td><td style={cell}>{e.docNo}</td><td style={cell}>{e.narration}</td>
                <td style={right}>{Number(e.debit) ? money(e.debit) : ''}</td><td style={right}>{Number(e.credit) ? money(e.credit) : ''}</td><td style={right}>{money(e.balance)}</td></tr>
            ))}
          </tbody>
        </table></div>
        <div style={{ textAlign: 'right', fontWeight: 900, fontSize: 15, marginTop: 8 }}>Closing balance {money(data.closing)}</div>
      </div>
    </div>
  );
};

export default PrintStatement;
