// Money is calculated in integer paisa and quantities in thousandths, so totals never drift.
const toP = (x) => Math.round(Number(x || 0) * 100);
const fromP = (p) => Math.round(p) / 100;
const qtyM = (x) => Math.round(Number(x || 0) * 1000);
const fromM = (m) => Math.round(m) / 1000;

// qty × rate in paisa
const lineP = (qty, rate) => Math.round((qtyM(qty) * toP(rate)) / 1000);
// percent of an amount in paisa
const pctP = (amountP, pct) => Math.round((amountP * Number(pct || 0)) / 100);

const round3 = (x) => Math.round(Number(x || 0) * 1000) / 1000;
const round4 = (x) => Math.round(Number(x || 0) * 10000) / 10000;

module.exports = { toP, fromP, qtyM, fromM, lineP, pctP, round3, round4 };
