// Print view for invoices, gate passes, quotations and sale orders. Layout follows the printer:
// thermal80 (counter slip), a5 (half page) or a4 (full invoice). Uses the browser print dialog.
import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { erp } from '../../api';
import { money, qtyFmt, dateTimeFmt } from '../../components/erp/common';

const PAGE = {
  thermal80: { size: '80mm auto', width: '72mm', font: 11 },
  a5: { size: 'A5', width: '138mm', font: 11 },
  a4: { size: 'A4', width: '190mm', font: 12 },
};

const PrintDoc = () => {
  const { docType, id } = useParams();
  const [params] = useSearchParams();
  const [prefLayout, setPrefLayout] = useState(null);
  const layout = PAGE[params.get('layout')] ? params.get('layout') : (prefLayout || 'a4');
  const [doc, setDoc] = useState(null);
  const [biz, setBiz] = useState({});
  const [settings, setSettings] = useState({});
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const url = docType === 'invoice' ? `/selling/invoices/${id}` : docType === 'gatepass' ? `/gate-passes/${id}` : docType === 'order' ? `/selling/orders/${id}` : `/selling/quotations/${id}`;
    Promise.all([erp.get(url), erp.get('/business/profile'), erp.get('/business/settings'), erp.get('/business/print-preferences').catch(() => ({ data: [] }))])
      .then(async ([d, b, s, pr]) => {
        setDoc(d.data); setBiz(b.data); setSettings(s.data);
        // Layout follows the printer the user picked in Business settings (D13).
        const prefKey = docType === 'invoice' ? `invoice_${d.data.saleType}` : docType;
        const pref = pr.data.find(x => x.docType === prefKey)?.layout;
        setPrefLayout(pref || (docType === 'invoice' && d.data.saleType === 'retail' ? 'thermal80' : docType === 'gatepass' ? 'a5' : 'a4'));
        const pass = docType === 'gatepass' ? d.data : d.data.gatePasses?.find(g => g.status !== 'cancelled');
        if (pass?.qrToken) setQr(await QRCode.toDataURL(pass.qrToken, { margin: 1, width: 160 }));
      })
      .catch(e => setError(e.response?.data?.message || 'Cannot load document'));
  }, [docType, id]);

  useEffect(() => { if (doc && prefLayout) setTimeout(() => window.print(), 400); }, [doc, prefLayout]);

  if (error) return <div style={{ padding: 30 }}>{error}</div>;
  if (!doc) return <div style={{ padding: 30 }}>Loading...</div>;
  const p = PAGE[layout];
  const thermal = layout === 'thermal80';
  const isInvoice = docType === 'invoice';
  const isGate = docType === 'gatepass';
  const title = isGate ? `GATE PASS (${doc.direction.toUpperCase()})` : isInvoice ? (doc.saleType === 'retail' ? 'SALE RECEIPT' : (Number(doc.taxTotal) > 0 ? 'SALES TAX INVOICE' : 'INVOICE')) : docType === 'order' ? 'SALE ORDER' : 'QUOTATION';
  const party = isGate ? doc.partyName : doc.Customer?.isWalkIn ? (doc.customerName || 'Walk-in customer') : doc.Customer?.name;
  const cell = { padding: thermal ? '2px 0' : '4px 6px', borderBottom: thermal ? 'none' : '1px solid #ddd', textAlign: 'left' };
  const right = { ...cell, textAlign: 'right' };

  return (
    <div style={{ background: 'white', color: '#000', minHeight: '100vh', fontFamily: thermal ? 'monospace' : "'Outfit', Arial, sans-serif" }}>
      <style>{`@page { size: ${p.size}; margin: ${thermal ? '2mm' : '10mm'}; } @media print { .noprint { display: none } body { background: white } } @media screen and (max-width: 800px) { .print-sheet { width: auto !important; } .print-head, .print-sign { flex-wrap: wrap; } .print-lines { overflow-x: auto; } }`}</style>
      <div className="noprint" style={{ padding: 10, display: 'flex', gap: 8, background: '#f1f5f9' }}>
        {Object.keys(PAGE).map(l => <a key={l} href={`?layout=${l}`} style={{ fontWeight: l === layout ? 900 : 500 }}>{l}</a>)}
        <button onClick={() => window.print()}>Print</button>
      </div>
      <div className="print-sheet" style={{ width: p.width, margin: '0 auto', fontSize: p.font, padding: thermal ? 0 : 8 }}>
        <div className="print-head" style={{ textAlign: thermal ? 'center' : 'left', display: 'flex', justifyContent: 'space-between', flexDirection: thermal ? 'column' : 'row', gap: 6, borderBottom: '2px solid #000', paddingBottom: 6 }}>
          <div>
            {!thermal && biz.logoUrl && <img src={biz.logoUrl} alt="" style={{ height: 44 }} />}
            <div style={{ fontWeight: 900, fontSize: p.font + 5 }}>{biz.name}</div>
            <div>{doc.Warehouse?.name} {biz.phone ? `· ${biz.phone}` : ''}</div>
            {biz.address && <div>{biz.address}</div>}
            {(biz.ntn || biz.strn) && <div>{biz.ntn && `NTN ${biz.ntn}`} {biz.strn && `STRN ${biz.strn}`}</div>}
          </div>
          <div style={{ textAlign: thermal ? 'center' : 'right' }}>
            <div style={{ fontWeight: 900, fontSize: p.font + 3 }}>{title}</div>
            <div>No. <b>{doc.docNo}</b></div>
            <div>{dateTimeFmt(doc.invoiceDate || doc.issuedAt || doc.orderDate || doc.date)}</div>
            {isGate && doc.refNo && <div>Ref {doc.refNo}</div>}
          </div>
        </div>

        {doc.status === 'cancelled' && <div style={{ border: '3px solid #000', textAlign: 'center', fontWeight: 900, fontSize: p.font + 6, margin: '6px 0' }}>CANCELLED{doc.cancelReason ? ` — ${doc.cancelReason}` : ''}</div>}
        <div style={{ margin: '6px 0' }}>
          <b>{isGate ? 'To / from' : 'Customer'}:</b> {party}
          {!isGate && doc.Customer?.phone && ` · ${doc.Customer.phone}`}
          {!isGate && doc.Customer?.taxNo && ` · Tax no. ${doc.Customer.taxNo}`}
          {isGate && <div>Vehicle {doc.vehicleNo || '—'} · Driver {doc.driverName || '—'} {doc.driverPhone || ''}</div>}
        </div>

        <div className="print-lines"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr style={{ borderBottom: '1px solid #000' }}>
            <th style={cell}>Item</th><th style={right}>Qty</th>
            {!isGate && <><th style={right}>Rate</th>{!thermal && <th style={right}>Disc</th>}{!thermal && Number(doc.taxTotal) > 0 && <th style={right}>Tax</th>}<th style={right}>Amount</th></>}
            {isGate && <th style={right}>Pcs</th>}
          </tr></thead>
          <tbody>{doc.Items.map(i => (
            <tr key={i.id}>
              <td style={cell}>{i.ProductVariant?.Product?.name}<div style={{ fontSize: p.font - 1 }}>{i.ProductVariant?.sizeLabel}{settings['invoice.showSqft'] && i.ProductVariant?.areaSqftPerPc ? ` · ${qtyFmt(i.ProductVariant.areaSqftPerPc * i.qtyPcs)} sqft` : ''}</div></td>
              <td style={right}>{qtyFmt(i.qty)} {i.Unit?.code}</td>
              {!isGate && <><td style={right}>{money(i.rate)}</td>{!thermal && <td style={right}>{Number(i.discountAmount) ? money(i.discountAmount) : ''}</td>}
                {!thermal && Number(doc.taxTotal) > 0 && <td style={right}>{money(i.taxAmount)}</td>}<td style={right}>{money(i.lineTotal)}</td></>}
              {isGate && <td style={right}>{qtyFmt(i.qtyPcs)}</td>}
            </tr>
          ))}</tbody>
        </table></div>

        {!isGate && (
          <div style={{ marginTop: 6, marginLeft: 'auto', width: thermal ? '100%' : '50%' }}>
            {[['Subtotal', doc.subTotal], ['Discount', -Number(doc.discountTotal)], ['Sales tax', doc.taxTotal], ['Extra charges', doc.extraCharges]].filter(([, v]) => Number(v)).map(([l, v]) => (
              <div key={l} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{l}</span><span>{money(v)}</span></div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 900, fontSize: p.font + 3, borderTop: '1px solid #000', marginTop: 4 }}><span>Total</span><span>{money(doc.grandTotal)}</span></div>
            {isInvoice && <>
              {Number(doc.returnedAmount) > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Returned</span><span>- {money(doc.returnedAmount)}</span></div>}
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Received</span><span>{money(doc.receivedAmount)}</span></div>
              {Number(doc.refundedAmount) > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Refunded</span><span>- {money(doc.refundedAmount)}</span></div>}
              {Number(doc.dueAmount) > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}><span>Balance due</span><span>{money(doc.dueAmount)}</span></div>}
            </>}
          </div>
        )}

        {qr && (
          <div style={{ textAlign: 'center', marginTop: 10 }}>
            <img src={qr} alt="gate pass QR" style={{ width: thermal ? 110 : 120 }} />
            <div style={{ fontSize: p.font - 1 }}>Gate pass — show at the gate</div>
          </div>
        )}
        {isGate && !thermal && (
          <div className="print-sign" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 40 }}>
            <div>Issued by: {doc.Issuer?.name}</div><div>Gate keeper: ____________</div><div>Driver: ____________</div>
          </div>
        )}
        <div style={{ textAlign: 'center', marginTop: 12, fontSize: p.font - 1 }}>{settings['invoice.footer']}</div>
      </div>
    </div>
  );
};

export default PrintDoc;
