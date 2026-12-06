const puppeteer = require('puppeteer-core');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: 'new' });
  const p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:5176/login', { waitUntil: 'networkidle2' });
  await p.type('input[type=email], input[name=email], input[type=text]', 'owner@erp.local'); await p.type('input[type=password]', 'Owner1234');
  await p.keyboard.press('Enter'); await wait(4000);
  const skip = await p.$('[data-testid=cp-skip]'); if (skip) { await skip.click(); await wait(2500); }
  const ids = await p.evaluate(async () => { const g = async (u) => { const r = await fetch('/api' + u, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, 'X-Warehouse-Id': 'all' } }); const j = await r.json(); return (j.rows || j)[0]?.id; };
    return { invoice: await g('/selling/invoices?saleType=retail'), wholesale: await g('/selling/invoices?saleType=wholesale'), gatepass: await g('/gate-passes'), quotation: await g('/selling/quotations'), po: await g('/purchase/orders') }; });
  await p.evaluateOnNewDocument(() => { window.print = () => {}; });
  const bad = [];
  for (const [k, id] of Object.entries(ids)) {
    const type = k === 'wholesale' ? 'invoice' : k;
    for (const l of ['thermal58', 'thermal80', 'a5', 'a4']) {
      for (const vw of [1100, 390]) {
        await p.setViewport({ width: vw, height: 900 });
        await p.goto(`http://localhost:5176/print/${type}/${id}?layout=${l}`, { waitUntil: 'networkidle2' }); await wait(700);
        const r = await p.evaluate(() => {
          const out = [];
          if (document.documentElement.scrollWidth > window.innerWidth + 2) out.push('sideways scroll ' + document.documentElement.scrollWidth);
          for (const sheet of document.querySelectorAll('.print-sheet')) {
            const S = sheet.getBoundingClientRect();
            const leaves = [...sheet.querySelectorAll('*')].filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
            const boxes = leaves.flatMap(e => { const rg = document.createRange(); rg.selectNodeContents(e); return [...rg.getClientRects()].filter(x => x.width > 0).map(x => ({ x, t: e.innerText.slice(0, 20), e })); });
            for (const a of boxes) if (a.x.left < S.left - 1 || a.x.right > S.right + 1) { out.push('outside ' + a.t); break; }
            for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) { const a = boxes[i], c = boxes[j]; if (a.e.contains(c.e) || c.e.contains(a.e)) continue;
              const w = Math.min(a.x.right, c.x.right) - Math.max(a.x.left, c.x.left), h = Math.min(a.x.bottom, c.x.bottom) - Math.max(a.x.top, c.x.top);
              if (w > 1 && h > 1) { out.push(`overlap "${a.t}"/"${c.t}"`); i = boxes.length; break; } }
          }
          return out;
        });
        if (!(await p.$('.print-sheet'))) r.push('no sheet');
        if (r.length) bad.push(`${k} ${l} ${vw}: ${r.join('; ')}`);
      }
    }
  }
  console.log(JSON.stringify(ids)); console.log(bad.length ? bad.join('\n') : 'ALL OK'); console.log('errors', JSON.stringify(errs));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
