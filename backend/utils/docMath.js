// Line and document totals in paisa. Tax is on the value after discount (D12).
const { lineP, pctP, fromP, toP } = require('./money');

function line({ qty, rate, discountPercent = 0, discountAmount, taxPercent = 0 }) {
  const grossP = lineP(qty, rate);
  const discP = discountAmount !== undefined && discountAmount !== null && discountAmount !== ''
    ? Math.min(toP(discountAmount), grossP)
    : pctP(grossP, discountPercent);
  const netP = grossP - discP;
  const taxP = pctP(netP, taxPercent);
  return { grossP, discP, netP, taxP, totalP: netP + taxP };
}

function totals(lines, { extraChargesP = 0, roundToRupee = false } = {}) {
  const t = lines.reduce((a, l) => ({ grossP: a.grossP + l.grossP, discP: a.discP + l.discP, taxP: a.taxP + l.taxP, totalP: a.totalP + l.totalP }),
    { grossP: 0, discP: 0, taxP: 0, totalP: 0 });
  let grandP = t.totalP + extraChargesP;
  let roundP = 0;
  if (roundToRupee) {
    roundP = Math.round(grandP / 100) * 100 - grandP;
    grandP += roundP;
  }
  return {
    subTotal: fromP(t.grossP), discountTotal: fromP(t.discP), taxTotal: fromP(t.taxP),
    roundOff: fromP(roundP), grandTotal: fromP(grandP), grandP,
  };
}

module.exports = { line, totals };
