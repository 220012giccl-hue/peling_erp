// Print view for invoices, gate passes, quotations, sale orders, purchase orders, purchases and returns. Layout follows the printer:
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
const FALLBACK_FORMAT = { invoice_retail: 'thermal80', invoice_wholesale: 'a4', gatepass: 'a5', quotation: 'a4', order: 'a4', po: 'a4', pbill: 'a4', preturn: 'a4', sreturn: 'a4' };

const wrap = { overflowWrap: 'anywhere', wordBreak: 'break-word', minWidth: 0 };
const num = { whiteSpace: 'nowrap' };

// A label and a value on one row: the label wraps, the value never breaks or runs into the label.
const Row = ({ label, value, style, testid }) => (
  <div data-testid={testid} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, ...style }}><span style={wrap}>{label}</span><span style={num}>{value}</span></div>
);

// Amount in words, Pakistani style (thousand, lakh, crore): 125000 -> "Rupees One Lakh Twenty Five Thousand Only".
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const below100 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const below1000 = (n) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', below100(n % 100)].filter(Boolean).join(' ');
const intWords = (n) => {
  if (!n) return 'Zero';
  const parts = [];
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lakh = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(`${intWords(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (n) parts.push(below1000(n));
  return parts.join(' ');
};
export const amountInWords = (value) => {
  const v = Math.abs(Number(value) || 0);
  const rupees = Math.floor(v);
  const paisa = Math.round((v - rupees) * 100);
  return `Rupees ${intWords(rupees)}${paisa ? ` and ${below100(paisa)} Paisa` : ''} Only`;
};

// Gate pass: what it is for, how its party is named, who signs it.
const GATE_KIND = {
  sale: { kind: 'Sale delivery', party: 'Deliver to', sign: ['Issued by', 'Gate keeper', 'Received by'] },
  shop_delivery: { kind: 'Shopkeeper delivery', party: 'Deliver to', sign: ['Issued by', 'Gate keeper', 'Received by'] },
  returnable_out: { kind: 'Returnable (comes back)', party: 'Given to', sign: ['Issued by', 'Gate keeper', 'Taken by'] },
  returnable_back: { kind: 'Returnable came back', party: 'Returned by', sign: ['Received by', 'Gate keeper', 'Returned by'] },
  other_out: { kind: 'Goods out', party: 'Given to', sign: ['Issued by', 'Gate keeper', 'Taken by'] },
  transfer_out: { kind: 'Stock transfer out', party: 'Sent to', sign: ['Issued by', 'Gate keeper', 'Driver'] },
  transfer_in: { kind: 'Stock transfer in', party: 'Received from', sign: ['Received by', 'Gate keeper', 'Driver'] },
  sale_return: { kind: 'Sale return (goods in)', party: 'Received from', sign: ['Received by', 'Gate keeper', 'Customer'] },
  purchase_receipt: { kind: 'Purchase (goods in)', party: 'Received from', sign: ['Received by', 'Gate keeper', 'Driver'] },
  purchase_return: { kind: 'Return to supplier', party: 'Supplier', sign: ['Issued by', 'Gate keeper', 'Driver'] },
};
const REF_LABEL = { invoice: 'Invoice no.', stock_transfer: 'Transfer no.', sale_return: 'Return no.', purchase_return: 'Return no.', purchase_bill: 'Purchase no.', goods_receipt: 'Receipt no.' };
const PAY = { paid: 'Paid', credit: 'Credit', partly_paid: 'Partly paid' };

const PrintDoc = () => {
  const { docType, id } = useParams();
  const [params] = useSearchParams();
  const [doc, setDoc] = useState(null);
  const [biz, setBiz] = useState({});
  const [settings, setSettings] = useState(null);
  const [qr, setQr] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const urls = { invoice: '/selling/invoices', gatepass: '/gate-passes', order: '/selling/orders', po: '/purchase/orders', pbill: '/purchase/bills',
      preturn: '/purchase/returns', sreturn: '/selling/returns', quotation: '/selling/quotations' };
    const url = `${urls[docType] || urls.quotation}/${id}`;
    Promise.all([erp.get(url), erp.get('/business/profile'), erp.get('/business/settings').catch(() => ({ data: {} }))])
      .then(async ([d, b, s]) => {
        setDoc(d.data); setBiz(b.data); setSettings(s.data || {});
        const pass = docType === 'gatepass' ? d.data : d.data.gatePasses?.find(g => g.status !== 'cancelled');
        if (pass?.qrToken) setQr(await QRCode.toDataURL(pass.qrToken, { margin: 1, width: 160 }));
      })
      .catch(e => { setError(e.response?.data?.message || 'Cannot load document'); reportPrintFailed(); });
  }, [docType, id]);

  const printed = useRef(false); // one print dialog per page, even if the data loads twice
  // ?view=1 only shows the document (View button); otherwise the print dialog opens by itself.
  const viewOnly = params.get('view') === '1';
  useEffect(() => { if (doc && settings && !printed.current && !viewOnly) { printed.current = true; setTimeout(() => window.print(), 400); } }, [doc, settings, viewOnly]);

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
  const isBill = docType === 'pbill';
  const isPRet = docType === 'preturn';
  const isSRet = docType === 'sreturn';
  const fromSupplier = isPO || isBill || isPRet; // the party is a supplier
  const total = doc.grandTotal ?? doc.totalAmount;
  const priced = isGate && doc.type === 'shop_delivery'; // shopkeeper pass: prices shown, every pass on its own
  const lines = doc.Items.filter(i => !priced || Number(i.qty) > 0);
  const title = priced ? 'DELIVERY GATE PASS' : isGate ? `GATE PASS (${doc.direction.toUpperCase()})` : isInvoice ? (doc.saleType === 'retail' ? 'SALE RECEIPT' : (Number(doc.taxTotal) > 0 ? 'SALES TAX INVOICE' : 'INVOICE')) : docType === 'order' ? 'SALE ORDER' : isPO ? 'PURCHASE ORDER' : isBill ? 'PURCHASE INVOICE' : isPRet ? 'PURCHASE RETURN' : isSRet ? 'SALE RETURN' : 'QUOTATION';
  const party = fromSupplier ? doc.Supplier?.name : isGate ? doc.partyName : doc.Customer?.isWalkIn ? (doc.customerName || 'Walk-in customer') : doc.Customer?.name;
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

  const docDate = doc.invoiceDate || doc.issuedAt || doc.orderDate || doc.billDate || doc.returnDate || doc.date;
  const isQuote = docType === 'quotation';
  const day = (d) => (d ? dateTimeFmt(d).split(',')[0] : '');
  const cap = (t) => (t ? String(t).replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()) : '');
  // What a gate pass is for decides how its party is named and who signs it.
  const gk = isGate ? (GATE_KIND[doc.type] || { kind: doc.direction === 'in' ? 'Goods in' : 'Goods out', party: doc.direction === 'in' ? 'Received from' : 'Given to', sign: ['Issued by', 'Gate keeper', 'Received by'] }) : null;
  const partyLabel = isGate ? gk.party : fromSupplier ? 'Supplier' : isQuote ? 'Quotation for' : isSRet ? 'Returned by' : 'Bill to';
  const partyPhone = fromSupplier ? doc.Supplier?.phone : isGate ? '' : (doc.Customer?.phone || doc.customerPhone);
  const partyAddress = fromSupplier ? doc.Supplier?.address : isGate ? '' : doc.Customer?.address;
  const partyTax = fromSupplier ? doc.Supplier?.taxNo : isGate ? '' : doc.Customer?.taxNo;
  // Details: only the facts this document has; nothing is printed as an empty dash.
  const details = (isGate ? [
    ['Pass type', gk.kind],
    [REF_LABEL[doc.refType] || 'Reference', doc.refType === 'delivery_pass' ? '' : doc.refNo],
    ['Expected back', day(doc.expectedReturnDate)],
    ['Vehicle', doc.vehicleNo],
    ['Driver', [doc.driverName, doc.driverPhone].filter(Boolean).join(' · ')],
    ['Transporter', doc.transporter],
    ['Bilty no.', doc.biltyNo],
  ] : isPO ? [
    ['Deliver to', doc.DeliveryWarehouse?.name],
    ['Expected by', day(doc.expectedDate)],
    ['Payment terms', Number(doc.paymentTermsDays) ? `${doc.paymentTermsDays} days` : ''],
  ] : isBill ? [
    ['Supplier bill', doc.supplierBillNo],
    ['From order', doc.Order?.docNo],
    ['Payment', PAY[doc.paymentStatus] || cap(doc.paymentStatus)],
    ['Due date', Number(doc.dueAmount) > 0 ? day(doc.dueDate) : ''],
    ['Status', cap(doc.status)],
  ] : isPRet || isSRet ? [
    [isSRet ? 'Invoice no.' : 'Purchase no.', isSRet ? (doc.Invoice?.docNo || 'Open return') : (doc.Bill ? [doc.Bill.docNo, doc.Bill.supplierBillNo].filter(Boolean).join(' · ') : 'Open return')],
    ['Reason', doc.reason],
    ['Status', cap(doc.status)],
  ] : isQuote ? [
    ['Sale type', doc.saleType === 'retail' ? 'Retail' : 'Wholesale'],
    ['Valid until', day(doc.validUntil)],
    ['Salesman', doc.Salesman?.name],
  ] : [
    ['Sale type', doc.saleType === 'retail' ? 'Retail' : 'Wholesale'],
    ['Payment', PAY[doc.paymentStatus] || cap(doc.paymentStatus)],
    ['Due date', Number(doc.dueAmount) > 0 ? day(doc.dueDate) : ''],
    ['Salesman', doc.Salesman?.name],
  ]).filter(([, v]) => v);
  const remarks = isGate ? doc.remarks : (doc.notes && !/^Gate passes/i.test(doc.notes) ? doc.notes : '');
  // Who made the document: shown on the first signature line and in the footer.
  const madeBy = isGate ? doc.Issuer?.name : (doc.Creator?.name || doc.Salesman?.name || '');
  const prep = madeBy ? `Prepared by: ${madeBy}` : 'Prepared by';
  const signs = isGate ? gk.sign.map((s, n) => (n === 0 && doc.Issuer?.name ? `${s}: ${doc.Issuer.name}` : s))
    : isPO || isPRet ? [prep, 'Approved by', 'Supplier'] : isBill ? [prep, 'Checked by', 'Approved by'] : isQuote ? [prep, 'Accepted by customer'] : [prep, 'Customer signature'];
  // Papers offered on the screen bar: the usual four, Custom only when Business settings use it.
  const offered = Object.keys(PAPERS).filter(k => k !== 'custom' || layout === 'custom' || Object.values(formats).includes('custom'));
  const paperQuery = (k) => { const q = new URLSearchParams(params); q.set('layout', k); return q.toString(); };
  const navy = '#0f172a';
  const soft = '#f1f5f9';
  const muted = '#475569';
  const th = { ...cell, background: soft, borderBottom: `1.5px solid ${navy}`, fontWeight: 800, fontSize: font - 1, textTransform: 'uppercase', letterSpacing: '.03em' };
  const thR = { ...th, ...num, textAlign: 'right' };
  const cap3 = { fontSize: font - 2, fontWeight: 800, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 3 };
  const box = { ...wrap, border: '1px solid #cbd5e1', borderRadius: 6, padding: '8px 10px' };
  const dash = <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />;
  const hasDisc = lines.some(i => Number(i.discountAmount));
  const hasTax = Number(doc.taxTotal) > 0;

  return (
    <div style={{ background: 'white', color: '#000', minHeight: '100vh', fontFamily: thermal ? "'Courier New', monospace" : "'Outfit', Arial, sans-serif" }}>
      <style>{`@page { size: ${pageSize}; margin: ${marginMm}mm; }
        .print-sheet, .print-sheet * { box-sizing: border-box; } .print-sheet { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .pd-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
        .pd-title { text-align: right; max-width: 48%; }
        .pd-boxes { display: grid; grid-template-columns: ${details.length ? '1fr 1fr' : '1fr'}; gap: 12px; }
        .pd-sum { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; }
        .pd-totals { width: ${layout === 'a5' ? 'min(100%, 250px)' : 'min(100%, 300px)'}; flex: none; }
        .pd-sign { display: flex; justify-content: space-between; gap: 24px; }
        .pd-sign > div { flex: 1 1 0; min-width: 0; max-width: 200px; }
        .pd-qr { display: flex; align-items: center; justify-content: center; gap: 14px; }
        @media print { .noprint { display: none !important } body { background: white; margin: 0 } }
        @media screen { .print-sheet { box-shadow: 0 4px 24px rgba(15,23,42,.12); padding: ${thermal ? '10px 8px' : '14mm 12mm'} !important; margin: 18px auto !important; background: #fff; } }
        @media screen and (max-width: 800px) { .print-sheet { width: auto !important; margin: 12px !important; padding: 16px !important; } }
        @media screen and (max-width: 640px) {
          .pbar { position: static !important; } .pbar-papers { width: 100%; } .pbar-papers a { flex: 1; text-align: center; }
          .pd-head { flex-direction: column; gap: 10px; } .pd-title { text-align: left; max-width: 100%; }
          .pd-boxes { grid-template-columns: 1fr; }
          .pd-sum { flex-direction: column-reverse; } .pd-totals { width: 100%; }
          .pd-sign { gap: 12px; } .pd-sign > div { max-width: none; }
          .pd-qr { flex-direction: column; text-align: center; }
          .pd-table thead { display: none; }
          .pd-table, .pd-table tbody, .pd-table tr, .pd-table td { display: block; width: 100% !important; }
          .pd-table tr { border-bottom: 1px solid #cbd5e1; padding: 6px 0; background: #fff !important; }
          .pd-table td { border: none !important; padding: 2px 0 !important; text-align: right !important; display: flex; justify-content: space-between; gap: 10px; }
          .pd-table td[data-label]::before { content: attr(data-label); color: ${muted}; font-weight: 600; }
          .pd-table td.pd-item { display: block; text-align: left !important; font-size: ${font + 1}px; }
          .pd-table td.pd-no { display: none; }
        }`}</style>
      <div className="noprint pbar" style={{ position: 'sticky', top: 0, zIndex: 5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 16px', background: '#fff', borderBottom: '1px solid #e2e8f0', fontFamily: "'Outfit', Arial, sans-serif", fontSize: 14 }}>
        <span style={{ fontWeight: 800, color: muted }}>Paper</span>
        <div className="pbar-papers" style={{ display: 'flex', gap: 4, background: soft, padding: 4, borderRadius: 10 }}>
          {offered.map(k => (
            <a key={k} href={`?${paperQuery(k)}`} data-paper-link={k} style={{ padding: '6px 12px', borderRadius: 8, textDecoration: 'none', fontWeight: 800, fontSize: 13, whiteSpace: 'nowrap',
              background: k === layout ? navy : 'transparent', color: k === layout ? '#fff' : '#334155' }}>{k === 'thermal58' ? 'Slip 58 mm' : k === 'thermal80' ? 'Slip 80 mm' : PAPERS[k].label}</a>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, marginLeft: 'auto' }}>
          <button type="button" onClick={() => window.print()} style={{ font: 'inherit', cursor: 'pointer', padding: '9px 20px', borderRadius: 10, border: 'none', background: navy, color: '#fff', fontWeight: 800 }}>Print</button>
          <button type="button" onClick={() => window.close()} style={{ font: 'inherit', cursor: 'pointer', padding: '9px 14px', borderRadius: 10, border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 700 }}>Close</button>
        </div>
      </div>

      <div className="print-sheet" data-paper={layout} style={{ width: `${widthMm}mm`, maxWidth: '100%', margin: '0 auto', fontSize: font, lineHeight: 1.35, overflow: 'hidden', color: '#000' }}>
        {thermal ? (
          <div className="print-head" style={{ textAlign: 'center', paddingBottom: 4 }}>
            <div style={{ ...wrap, fontWeight: 900, fontSize: font + 4 }}>{biz.name}</div>
            {doc.Warehouse?.name && <div style={wrap}>{doc.Warehouse.name}</div>}
            {biz.address && <div style={wrap}>{biz.address}</div>}
            {biz.phone && <div style={wrap}>Ph: {biz.phone}</div>}
            {(biz.ntn || biz.strn) && <div style={wrap}>{biz.ntn && `NTN ${biz.ntn}`} {biz.strn && `STRN ${biz.strn}`}</div>}
            {dash}
            <div style={{ fontWeight: 900, fontSize: font + 2 }}>{title}</div>
            <Row label="No." value={doc.docNo} />
            <Row label="Date" value={dateTimeFmt(docDate)} />
            {priced && doc.revision > 0 && <div style={{ fontWeight: 900 }}>REVISED ({doc.revision})</div>}
          </div>
        ) : (
          <div className="print-head pd-head" style={{ paddingBottom: 10, borderBottom: `2.5px solid ${navy}` }}>
            <div style={{ ...wrap, flex: 1, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              {biz.logoUrl && <img src={biz.logoUrl} alt="" style={{ height: layout === 'a4' ? 56 : 44, width: 'auto', objectFit: 'contain', flex: 'none' }} />}
              <div style={{ minWidth: 0 }}>
                <div style={{ ...wrap, fontWeight: 900, fontSize: font + 7, color: navy, lineHeight: 1.15 }}>{biz.name}</div>
                {doc.Warehouse?.name && <div style={{ ...wrap, fontWeight: 700 }}>{doc.Warehouse.name}</div>}
                {biz.address && <div style={{ ...wrap, color: '#334155' }}>{biz.address}</div>}
                {biz.phone && <div style={{ color: '#334155' }}>Ph: {biz.phone}</div>}
                {biz.email && <div style={{ ...wrap, color: '#334155' }}>{biz.email}</div>}
                {(biz.ntn || biz.strn) && <div style={{ ...wrap, color: '#334155' }}>{[biz.ntn && `NTN ${biz.ntn}`, biz.strn && `STRN ${biz.strn}`].filter(Boolean).join(' · ')}</div>}
              </div>
            </div>
            <div className="pd-title" style={wrap}>
              <div style={{ display: 'inline-block', background: navy, color: '#fff', fontWeight: 900, fontSize: font + 3, letterSpacing: '.05em', padding: '5px 12px', borderRadius: 4 }}>{title}</div>
              <div style={{ marginTop: 6 }}>No. <b>{doc.docNo}</b></div>
              <div>Date: <b style={num}>{dateTimeFmt(docDate)}</b></div>
              {priced && doc.revision > 0 && <div style={{ fontWeight: 900 }}>REVISED ({doc.revision})</div>}
            </div>
          </div>
        )}

        {doc.status === 'cancelled' && <div style={{ ...wrap, border: '3px solid #000', textAlign: 'center', fontWeight: 900, fontSize: font + 6, margin: '8px 0' }}>CANCELLED{doc.cancelReason && !/^cancell?ed$/i.test(doc.cancelReason.trim()) ? `: ${doc.cancelReason}` : ''}</div>}

        {thermal ? (
          <div style={{ ...wrap, margin: '4px 0' }}>
            {dash}
            <div><b>{partyLabel}:</b> {party}</div>
            {partyPhone && <div>Ph: {partyPhone}</div>}
            {partyTax && <div>Tax no. {partyTax}</div>}
            {details.map(([l, v]) => <Row key={l} label={l} value={v} />)}
          </div>
        ) : (
          <div className="pd-boxes" style={{ margin: '12px 0' }}>
            <div style={box}>
              <div style={cap3}>{partyLabel}</div>
              <div style={{ fontWeight: 900, fontSize: font + 1 }}>{party || '—'}</div>
              {partyPhone && <div>Ph: {partyPhone}</div>}
              {partyAddress && <div>{partyAddress}</div>}
              {partyTax && <div>Tax no. {partyTax}</div>}
            </div>
            {details.length > 0 && (
              <div style={box} data-testid="print-details">
                <div style={cap3}>Details</div>
                {details.map(([l, v]) => (
                  <div key={l} style={{ display: 'flex', gap: 8 }}><span style={{ color: muted, flex: 'none', width: 92 }}>{l}</span><b style={{ ...wrap, minWidth: 0 }}>{v}</b></div>
                ))}
              </div>
            )}
          </div>
        )}

        {thermal ? (
          <div className="print-lines" data-testid="slip-lines" style={{ borderTop: '1px dashed #000' }}>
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
            {isGate && <Row label="Total pieces" value={qtyFmt(lines.reduce((a, i) => a + Number(i.qtyPcs), 0))} style={{ fontWeight: 800, marginTop: 4 }} />}
          </div>
        ) : (
          <div className="print-lines"><table className="pd-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr>
              <th style={{ ...th, width: 26 }}>#</th>
              <th style={{ ...th, width: '100%' }}>Item</th><th style={thR}>Qty</th>
              {isGate && <th style={thR}>Pcs</th>}
              {showPrice && <th style={thR}>Rate</th>}
              {!isGate && hasDisc && <th style={thR}>Disc</th>}
              {!isGate && hasTax && <th style={thR}>Tax</th>}
              {showPrice && <th style={thR}>Amount</th>}
            </tr></thead>
            <tbody>{lines.map((i, n) => (
              <tr key={i.id} style={{ background: n % 2 ? '#f8fafc' : '#fff' }}>
                <td className="pd-no" style={{ ...cell, color: '#64748b' }}>{n + 1}</td>
                <td className="pd-item" style={{ ...cell, ...wrap, fontWeight: 700 }}>{itemName(i)}</td>
                <td data-label="Qty" style={right}>{qtyFmt(i.qty)} {i.Unit?.code}{Number(i.bonusQty) > 0 ? ` + ${qtyFmt(i.bonusQty)} bonus` : ''}</td>
                {isGate && <td data-label="Pieces" style={right}>{qtyFmt(i.qtyPcs)}</td>}
                {showPrice && <td data-label="Rate" style={right}>{money(i.rate)}</td>}
                {!isGate && hasDisc && <td data-label="Discount" style={right}>{Number(i.discountAmount) ? money(i.discountAmount) : '0'}</td>}
                {!isGate && hasTax && <td data-label="Tax" style={right}>{money(i.taxAmount)}</td>}
                {showPrice && <td data-label="Amount" style={{ ...right, fontWeight: 800 }}>{money(i.lineTotal)}</td>}
              </tr>
            ))}</tbody>
          </table>
          {isGate && !priced && <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}><Row label="Total pieces" value={qtyFmt(lines.reduce((a, i) => a + Number(i.qtyPcs), 0))} style={{ fontWeight: 900, gap: 16 }} /></div>}
          </div>
        )}

        {!isGate && (
          <div className="pd-sum" style={{ marginTop: 8 }}>
            {!thermal && (
              <div style={{ ...wrap, flex: 1, fontSize: font - 1 }}>
                <div style={cap3}>Amount in words</div>
                <div data-testid="amount-words" style={{ fontWeight: 700 }}>{amountInWords(total)}</div>
              </div>
            )}
            <div className="pd-totals" data-testid="print-totals" style={thermal ? { width: '100%' } : undefined}>
              {[['Subtotal', doc.subTotal], ['Discount', -Number(doc.discountTotal)], ['Sales tax', doc.taxTotal], [doc.extraChargeReason || 'Extra charges', doc.extraCharges]].filter(([, v]) => Number(v)).map(([l, v]) => (
                <Row key={l} label={l} value={money(v)} style={{ padding: '2px 0' }} />
              ))}
              <Row label="Total" value={`Rs ${money(total)}`} style={{ fontWeight: 900, fontSize: font + 3, borderTop: `1.5px solid ${navy}`, borderBottom: thermal ? 'none' : `1.5px solid ${navy}`, padding: '4px 0', marginTop: 4, background: thermal ? 'transparent' : soft }} />
              {isInvoice && <>
                {Number(doc.returnedAmount) > 0 && <Row label="Returned" value={`- ${money(doc.returnedAmount)}`} />}
                {Object.entries(byMethod).map(([m, amount]) => <Row key={m} testid="paid-by" label={m} value={money(amount)} style={{ textTransform: 'capitalize' }} />)}
                <Row label="Total received" value={money(doc.receivedAmount)} style={{ fontWeight: 700 }} />
                {Number(doc.refundedAmount) > 0 && <Row label="Refunded" value={`- ${money(doc.refundedAmount)}`} />}
                {Number(doc.dueAmount) > 0 && <Row label="Balance due" value={`Rs ${money(doc.dueAmount)}`} style={{ fontWeight: 900 }} />}
              </>}
              {isBill && doc.status === 'posted' && <>
                <Row label="Paid" value={money(doc.paidAmount)} style={{ fontWeight: 700 }} />
                {Number(doc.dueAmount) > 0 && <Row label="Balance due" value={`Rs ${money(doc.dueAmount)}`} style={{ fontWeight: 900 }} />}
              </>}
              {isSRet && Number(doc.refundAmount) > 0 && <Row label="Refunded" value={money(doc.refundAmount)} style={{ fontWeight: 700 }} />}
            </div>
          </div>
        )}

        {priced && <Row testid="pass-total" label="Total of this pass" value={money(doc.totalAmount)} style={{ fontWeight: 900, fontSize: font + 3, borderTop: `1.5px solid ${navy}`, marginTop: 6, padding: '4px 0' }} />}
        {isInvoice && doc.deliveryPasses?.length > 0 && <div data-testid="invoice-passes" style={{ ...wrap, marginTop: 8 }}><b>Gate passes:</b> {doc.deliveryPasses.map(x => x.docNo).join(', ')}</div>}
        {remarks && <div style={{ ...wrap, marginTop: 8 }}><b>Remarks:</b> {remarks}</div>}

        {qr && !pass && (
          <div className="pd-qr" style={{ marginTop: 12 }}>
            <img src={qr} alt="gate pass QR" style={{ width: thermal ? Math.min(110, widthMm * 2.5) : 104, flex: 'none' }} />
            {!thermal ? (
              <div style={{ fontSize: font - 1 }}><b>Scan at the gate</b><div>Pass no. {isGate ? doc.docNo : (doc.gatePasses || []).find(g => g.status !== 'cancelled')?.docNo}</div></div>
            ) : <div style={{ fontSize: font - 1 }}>Scan at the gate</div>}
          </div>
        )}
        {!thermal && (
          <div className="print-sign pd-sign" style={{ marginTop: 44 }}>
            {signs.map(s => (
              <div key={s} style={{ ...wrap, borderTop: '1px solid #000', paddingTop: 4, textAlign: 'center', fontSize: font - 1 }}>{s}</div>
            ))}
          </div>
        )}
        {settings['invoice.footer'] && <div style={{ ...wrap, textAlign: 'center', marginTop: thermal ? 8 : 16, fontSize: font - 1, fontWeight: 700 }}>{thermal && dash}{settings['invoice.footer']}</div>}
        <div data-testid="made-by" style={{ ...wrap, textAlign: 'center', marginTop: 6, fontSize: font - 3, color: '#64748b' }}>{madeBy ? `${isGate ? 'Issued' : 'Made'} by ${madeBy} · ` : ''}Printed {dateTimeFmt(new Date())}</div>
      </div>

      {pass && (
        <div className="print-sheet" data-testid="print-gatepass" style={{ width: `${widthMm}mm`, maxWidth: '100%', margin: '0 auto', fontSize: font, lineHeight: 1.3, overflow: 'hidden', pageBreakBefore: 'always', breakBefore: 'page', paddingTop: thermal ? 14 : 0, borderTop: thermal ? '2px dashed #000' : 'none' }}>
          <div className={thermal ? '' : 'pd-head'} style={{ textAlign: thermal ? 'center' : 'left', display: 'flex', flexDirection: thermal ? 'column' : undefined, gap: 6, borderBottom: '2px solid #000', paddingBottom: 6, marginTop: thermal ? 8 : 0 }}>
            <div style={{ ...wrap, flex: 1 }}>
              <div style={{ fontWeight: 900, fontSize: font + 5 }}>{biz.name}</div>
              <div>{doc.Warehouse?.name}</div>
            </div>
            <div className={thermal ? '' : 'pd-title'} style={{ ...wrap, textAlign: thermal ? 'center' : undefined }}>
              <div style={{ fontWeight: 900, fontSize: font + 3 }}>GATE PASS (OUT)</div>
              <div>No. <b>{pass.docNo}</b></div>
              <div>Invoice <b>{doc.docNo}</b></div>
              <div>Date &amp; time: <b style={num}>{dateTimeFmt(pass.issuedAt || doc.invoiceDate)}</b></div>
            </div>
          </div>
          <div style={{ ...wrap, margin: '6px 0' }}><b>Customer:</b> {party}{(doc.Customer?.phone || doc.customerPhone) ? ` · ${doc.Customer?.phone || doc.customerPhone}` : ''}</div>
          <table className={thermal ? '' : 'pd-table'} style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ borderBottom: '1px solid #000' }}>
              <th style={{ ...cell, width: '100%' }}>Item</th><th style={right}>Qty</th><th style={right}>Pcs</th>
            </tr></thead>
            <tbody>{passLines.map(i => (
              <tr key={i.id}>
                <td className="pd-item" style={{ ...cell, ...wrap, fontWeight: 700 }}>{itemName(i)}</td>
                <td data-label="Qty" style={right}>{qtyFmt(i.qty)} {i.Unit?.code}</td>
                <td data-label="Pieces" style={right}>{qtyFmt(i.qtyPcs)}</td>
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
          <div className={thermal ? '' : 'pd-sign'} style={{ display: 'flex', flexDirection: thermal ? 'column' : undefined, gap: thermal ? 14 : undefined, marginTop: thermal ? 16 : 40 }}>
            {['Issued by', 'Gate keeper', 'Received by'].map(x => <div key={x} style={{ borderTop: '1px solid #000', paddingTop: 4, textAlign: 'center', fontSize: font - 1 }}>{x}</div>)}
          </div>
        </div>
      )}
    </div>
  );
};

export default PrintDoc;
