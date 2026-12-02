// Print view for invoices, gate passes, quotations and sale orders. Layout follows the printer:
// thermal 58/80mm (counter slip), A5, A4 or a custom width, set in Business settings. Uses the browser print dialog.
import React, { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { erp } from '../../api';
import { money, qtyFmt, dateTimeFmt, reportPrintFailed } from '../../components/erp/common';

// Paper sizes come from Business settings (Owner default, a branch may change its own); these are the fallbacks.
export const PAPERS = {
  thermal58: { label: 'Thermal 58mm', widthMm: 48, fontPx: 10, marginMm: 1 },
  thermal80: { label: 'Thermal 80mm', widthMm: 72, fontPx: 11, marginMm: 2 },
  a5: { label: 'A5', widthMm: 128, fontPx: 11, marginMm: 10 },
  a4: { label: 'A4', widthMm: 190, fontPx: 12, marginMm: 10 },
  custom: { label: 'Custom', widthMm: 100, fontPx: 11, marginMm: 3 },
};
const FALLBACK_FORMAT = { invoice_retail: 'thermal80', invoice_wholesale: 'a4', gatepass: 'a5', quotation: 'a4', order: 'a4', po: 'a4' };

const wrap = { overflowWrap: 'anywhere', wordBreak: 'break-word', minWidth: 0 };
const num = { whiteSpace: 'nowrap' };

// A label and a value on one row: the label wraps, the value never breaks or runs into the label.
const Row = ({ label, value, style, testid }) => (
  <div data-testid={testid} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, ...style }}><span style={wrap}>{label}</span><span style={num}>{value}</span></div>
);

const PrintDoc = () => {
  const { docType, id } = useParams();
  const [params] = useSearchParams();
  const [doc, setDoc] = useState(null);
  const [biz, setBiz] = useState({});
  const [settings, setSettings] = useState(null);
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const url = docType === 'invoice' ? `/selling/invoices/${id}` : docType === 'gatepass' ? `/gate-passes/${id}` : docType === 'order' ? `/selling/orders/${id}` : docType === 'po' ? `/purchase/orders/${id}` : `/selling/quotations/${id}`;
    Promise.all([erp.get(url), erp.get('/business/profile'), erp.get('/business/settings').catch(() => ({ data: {} }))])
      .then(async ([d, b, s]) => {
        setDoc(d.data); setBiz(b.data); setSettings(s.data || {});
        const pass = docType === 'gatepass' ? d.data : d.data.gatePasses?.find(g => g.status !== 'cancelled');
        if (pass?.qrToken) setQr(await QRCode.toDataURL(pass.qrToken, { margin: 1, width: 160 }));
      })
      .catch(e => { setError(e.response?.data?.message || 'Cannot load document'); reportPrintFailed(); });
  }, [docType, id]);

  const printed = useRef(false); // one print dialog per page, even if the data loads twice
  useEffect(() => { if (doc && settings && !printed.current) { printed.current = true; setTimeout(() => window.print(), 400); } }, [doc, settings]);

  if (error) return <div style={{ padding: 30 }}>{error}</div>;
  if (!doc || !settings) return <div style={{ padding: 30 }}>Loading...</div>;
  // Paper: ?layout= for this print only, else the branch / owner setting for this document.
  const formatKey = docType === 'invoice' ? `invoice_${doc.saleType}` : docType;
  const formats = { ...FALLBACK_FORMAT, ...(settings['print.formats'] || {}) };
  const layout = PAPERS[params.get('layout')] ? params.get('layout') : (PAPERS[formats[formatKey]] ? formats[formatKey] : 'a4');
  const p = { ...PAPERS[layout], ...((settings['print.papers'] || {})[layout] || {}) };
  const font = Number(p.fontPx) || 11;
  const widthMm = Number(p.widthMm) || 72;
  const marginMm = Number(p.marginMm) || 0;
  const pageSize = layout === 'a4' ? 'A4' : layout === 'a5' ? 'A5' : `${widthMm + 2 * marginMm}mm auto`;
  const thermal = widthMm <= 90; // narrow slip: each line on two rows so values never collide
  const isInvoice = docType === 'invoice';
  const isGate = docType === 'gatepass';
  const isPO = docType === 'po';
  const priced = isGate && doc.type === 'shop_delivery'; // shopkeeper pass: prices shown, every pass on its own
  const lines = doc.Items.filter(i => !priced || Number(i.qty) > 0);
  const title = priced ? 'DELIVERY GATE PASS' : isGate ? `GATE PASS (${doc.direction.toUpperCase()})` : isInvoice ? (doc.saleType === 'retail' ? 'SALE RECEIPT' : (Number(doc.taxTotal) > 0 ? 'SALES TAX INVOICE' : 'INVOICE')) : docType === 'order' ? 'SALE ORDER' : isPO ? 'PURCHASE ORDER' : 'QUOTATION';
  const party = isPO ? doc.Supplier?.name : isGate ? doc.partyName : doc.Customer?.isWalkIn ? (doc.customerName || 'Walk-in customer') : doc.Customer?.name;
  const cell = { padding: '4px 6px', borderBottom: '1px solid #ddd', textAlign: 'left', verticalAlign: 'top' };
  const right = { ...cell, ...num, textAlign: 'right' };
  const showPrice = !isGate || priced;
  // Money received on this invoice, one line per method (cash, card, bank...).
  const byMethod = {};
  (doc.Allocations || []).filter(a => a.CustomerReceipt?.status === 'posted').forEach(a => {
    const m = a.CustomerReceipt.method;
    byMethod[m] = (byMethod[m] || 0) + Number(a.amount);
  });
  // An invoice prints with its gate pass (owner decision): a second sheet with the goods and quantities to take.
  const pass = isInvoice && params.get('pass') !== '0' ? (doc.gatePasses || []).find(g => g.status !== 'cancelled') : null;
  const passLines = pass ? doc.Items.map(i => {
    const onPass = (pass.Items || []).find(x => x.refItemId === i.id);
    return onPass ? { ...i, qty: Number(onPass.qty), qtyPcs: Number(onPass.qtyPcs) } : null;
  }).filter(Boolean) : [];
  const itemName = (i) => <>{i.ProductVariant?.Product?.name}<div style={{ fontSize: font - 1, fontWeight: 400 }}>{i.ProductVariant?.sizeLabel}{settings['invoice.showSqft'] && i.ProductVariant?.areaSqftPerPc ? ` · ${qtyFmt(i.ProductVariant.areaSqftPerPc * i.qtyPcs)} sqft` : ''}</div></>;

  return (
    <div style={{ background: 'white', color: '#000', minHeight: '100vh', fontFamily: thermal ? 'monospace' : "'Outfit', Arial, sans-serif" }}>
      <style>{`@page { size: ${pageSize}; margin: ${marginMm}mm; } .print-sheet, .print-sheet * { box-sizing: border-box; } @media print { .noprint { display: none } body { background: white; margin: 0 } } @media screen and (max-width: 800px) { .print-sheet { width: auto !important; } .print-lines { overflow-x: auto; } }`}</style>
      <div className="noprint" style={{ padding: 10, display: 'flex', flexWrap: 'wrap', gap: 8, background: '#f1f5f9' }}>
        {Object.entries(PAPERS).map(([l, x]) => <a key={l} href={`?layout=${l}`} style={{ fontWeight: l === layout ? 900 : 500 }}>{x.label}</a>)}
        <button onClick={() => window.print()}>Print</button>
      </div>
      <div className="print-sheet" data-paper={layout} style={{ width: `${widthMm}mm`, maxWidth: '100%', margin: '0 auto', fontSize: font, lineHeight: 1.3, overflow: 'hidden' }}>
        <div className="print-head" style={{ textAlign: thermal ? 'center' : 'left', display: 'flex', justifyContent: 'space-between', flexDirection: thermal ? 'column' : 'row', gap: 6, borderBottom: '2px solid #000', paddingBottom: 6 }}>
          <div style={{ ...wrap, flex: 1 }}>
            {!thermal && biz.logoUrl && <img src={biz.logoUrl} alt="" style={{ height: 44 }} />}
            <div style={{ fontWeight: 900, fontSize: font + 5 }}>{biz.name}</div>
            <div>{doc.Warehouse?.name} {biz.phone ? `· ${biz.phone}` : ''}</div>
            {biz.address && <div>{biz.address}</div>}
            {(biz.ntn || biz.strn) && <div>{biz.ntn && `NTN ${biz.ntn}`} {biz.strn && `STRN ${biz.strn}`}</div>}
          </div>
          <div style={{ ...wrap, textAlign: thermal ? 'center' : 'right', maxWidth: thermal ? '100%' : '50%' }}>
            <div style={{ fontWeight: 900, fontSize: font + 3 }}>{title}</div>
            <div>No. <b>{doc.docNo}</b></div>
            <div>Date &amp; time: <b style={num}>{dateTimeFmt(doc.invoiceDate || doc.issuedAt || doc.orderDate || doc.date)}</b></div>
            {isGate && doc.refNo && <div>Ref {doc.refNo}</div>}
            {priced && doc.revision > 0 && <div style={{ fontWeight: 900 }}>REVISED ({doc.revision})</div>}
          </div>
        </div>

        {doc.status === 'cancelled' && <div style={{ ...wrap, border: '3px solid #000', textAlign: 'center', fontWeight: 900, fontSize: font + 6, margin: '6px 0' }}>CANCELLED{doc.cancelReason ? `: ${doc.cancelReason}` : ''}</div>}
        <div style={{ ...wrap, margin: '6px 0' }}>
          <b>{isGate ? 'To / from' : isPO ? 'Supplier' : 'Customer'}:</b> {party}
          {!isGate && (doc.Customer?.phone || doc.customerPhone) && ` · ${doc.Customer?.phone || doc.customerPhone}`}
          {!isGate && doc.Customer?.taxNo && ` · Tax no. ${doc.Customer.taxNo}`}
          {isGate && <div>Vehicle {doc.vehicleNo || '—'} · Driver {doc.driverName || '—'} {doc.driverPhone || ''}</div>}
        </div>

        {thermal ? (
          <div className="print-lines" data-testid="slip-lines" style={{ borderTop: '1px solid #000' }}>
            {lines.map(i => (
              <div key={i.id} className="slip-line" style={{ padding: '3px 0', borderBottom: '1px dashed #999' }}>
                <div style={{ ...wrap, fontWeight: 700 }}>{itemName(i)}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: 8 }}>
                  <span style={num}>{qtyFmt(i.qty)} {i.Unit?.code}{isGate ? ` · ${qtyFmt(i.qtyPcs)} pcs` : ''}{showPrice ? ` × ${money(i.rate)}` : ''}</span>
                  {showPrice && <span style={{ ...num, fontWeight: 700, marginLeft: 'auto' }}>{money(i.lineTotal)}</span>}
                </div>
                {!isGate && Number(i.discountAmount) > 0 && <Row label="Discount" value={`- ${money(i.discountAmount)}`} style={{ fontSize: font - 1 }} />}
                {!isGate && Number(i.taxAmount) > 0 && <Row label="Sales tax" value={money(i.taxAmount)} style={{ fontSize: font - 1 }} />}
              </div>
            ))}
          </div>
        ) : (
          <div className="print-lines"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ borderBottom: '1px solid #000' }}>
              <th style={{ ...cell, width: '100%' }}>Item</th><th style={right}>Qty</th>
              {!isGate && <><th style={right}>Rate</th><th style={right}>Disc</th>{Number(doc.taxTotal) > 0 && <th style={right}>Tax</th>}<th style={right}>Amount</th></>}
              {isGate && <th style={right}>Pcs</th>}
              {priced && <><th style={right}>Rate</th><th style={right}>Amount</th></>}
            </tr></thead>
            <tbody>{lines.map(i => (
              <tr key={i.id}>
                <td style={{ ...cell, ...wrap }}>{itemName(i)}</td>
                <td style={right}>{qtyFmt(i.qty)} {i.Unit?.code}</td>
                {!isGate && <><td style={right}>{money(i.rate)}</td><td style={right}>{Number(i.discountAmount) ? money(i.discountAmount) : ''}</td>
                  {Number(doc.taxTotal) > 0 && <td style={right}>{money(i.taxAmount)}</td>}<td style={right}>{money(i.lineTotal)}</td></>}
                {isGate && <td style={right}>{qtyFmt(i.qtyPcs)}</td>}
                {priced && <><td style={right}>{money(i.rate)}</td><td style={right}>{money(i.lineTotal)}</td></>}
              </tr>
            ))}</tbody>
          </table></div>
        )}

        {!isGate && (
          <div data-testid="print-totals" style={{ marginTop: 6, marginLeft: 'auto', width: thermal ? '100%' : 'min(100%, 320px)' }}>
            {[['Subtotal', doc.subTotal], ['Discount', -Number(doc.discountTotal)], ['Sales tax', doc.taxTotal], ['Extra charges', doc.extraCharges]].filter(([, v]) => Number(v)).map(([l, v]) => (
              <Row key={l} label={l} value={money(v)} />
            ))}
            <Row label="Total" value={money(doc.grandTotal)} style={{ fontWeight: 900, fontSize: font + 3, borderTop: '1px solid #000', marginTop: 4 }} />
            {isInvoice && <>
              {Number(doc.returnedAmount) > 0 && <Row label="Returned" value={`- ${money(doc.returnedAmount)}`} />}
              {Object.entries(byMethod).map(([m, amount]) => <Row key={m} testid="paid-by" label={m} value={money(amount)} style={{ textTransform: 'capitalize' }} />)}
              <Row label="Total received" value={money(doc.receivedAmount)} style={{ fontWeight: 700 }} />
              {Number(doc.refundedAmount) > 0 && <Row label="Refunded" value={`- ${money(doc.refundedAmount)}`} />}
              {Number(doc.dueAmount) > 0 && <Row label="Balance due" value={money(doc.dueAmount)} style={{ fontWeight: 800 }} />}
            </>}
          </div>
        )}

        {priced && <Row testid="pass-total" label="Total of this pass" value={money(doc.totalAmount)} style={{ fontWeight: 900, fontSize: font + 3, borderTop: '1px solid #000', marginTop: 6 }} />}
        {isInvoice && doc.deliveryPasses?.length > 0 && <div data-testid="invoice-passes" style={{ ...wrap, marginTop: 6 }}><b>Gate passes:</b> {doc.deliveryPasses.map(x => x.docNo).join(', ')}</div>}

        {qr && !pass && (
          <div style={{ textAlign: 'center', marginTop: 10 }}>
            <img src={qr} alt="gate pass QR" style={{ width: thermal ? Math.min(110, widthMm * 2.5) : 120 }} />
            <div style={{ fontSize: font - 1 }}>Gate pass — show at the gate</div>
          </div>
        )}
        {isGate && !thermal && (
          <div className="print-sign" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, marginTop: 40 }}>
            <div>Issued by: {doc.Issuer?.name}</div><div>Gate keeper: ____________</div><div>Driver: ____________</div>
          </div>
        )}
        <div style={{ ...wrap, textAlign: 'center', marginTop: 12, fontSize: font - 1 }}>{settings['invoice.footer']}</div>
      </div>

      {pass && (
        <div className="print-sheet" data-testid="print-gatepass" style={{ width: `${widthMm}mm`, maxWidth: '100%', margin: '0 auto', fontSize: font, lineHeight: 1.3, overflow: 'hidden', pageBreakBefore: 'always', breakBefore: 'page', paddingTop: thermal ? 14 : 0, borderTop: thermal ? '2px dashed #000' : 'none' }}>
          <div style={{ textAlign: thermal ? 'center' : 'left', display: 'flex', justifyContent: 'space-between', flexDirection: thermal ? 'column' : 'row', gap: 6, borderBottom: '2px solid #000', paddingBottom: 6, marginTop: thermal ? 8 : 0 }}>
            <div style={{ ...wrap, flex: 1 }}>
              <div style={{ fontWeight: 900, fontSize: font + 5 }}>{biz.name}</div>
              <div>{doc.Warehouse?.name}</div>
            </div>
            <div style={{ ...wrap, textAlign: thermal ? 'center' : 'right' }}>
              <div style={{ fontWeight: 900, fontSize: font + 3 }}>GATE PASS (OUT)</div>
              <div>No. <b>{pass.docNo}</b></div>
              <div>Invoice <b>{doc.docNo}</b></div>
              <div>Date &amp; time: <b style={num}>{dateTimeFmt(pass.issuedAt || doc.invoiceDate)}</b></div>
            </div>
          </div>
          <div style={{ ...wrap, margin: '6px 0' }}><b>Customer:</b> {party}{(doc.Customer?.phone || doc.customerPhone) ? ` · ${doc.Customer?.phone || doc.customerPhone}` : ''}</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ borderBottom: '1px solid #000' }}>
              <th style={{ ...cell, width: '100%' }}>Item</th><th style={right}>Qty</th><th style={right}>Pcs</th>
            </tr></thead>
            <tbody>{passLines.map(i => (
              <tr key={i.id}>
                <td style={{ ...cell, ...wrap }}>{itemName(i)}</td>
                <td style={right}>{qtyFmt(i.qty)} {i.Unit?.code}</td>
                <td style={right}>{qtyFmt(i.qtyPcs)}</td>
              </tr>
            ))}</tbody>
          </table>
          <div style={{ ...wrap, marginTop: 6, fontWeight: 700 }}>Total pieces: {qtyFmt(passLines.reduce((a, i) => a + Number(i.qtyPcs), 0))}</div>
          {qr && (
            <div style={{ textAlign: 'center', marginTop: 10 }}>
              <img src={qr} alt="gate pass QR" style={{ width: thermal ? Math.min(110, widthMm * 2.5) : 120 }} />
              <div style={{ fontSize: font - 1 }}>Show this pass at the gate</div>
            </div>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, marginTop: thermal ? 16 : 36 }}>
            <div>Issued by: ____________</div><div>Gate keeper: ____________</div><div>Received by: ____________</div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PrintDoc;
