// Shared helpers for bulk imports (Excel / CSV rows sent by the browser).
// Every import can run as a check first: body.dryRun = true runs exactly the same code
// inside a transaction and rolls it back, so nothing is saved.
const { sequelize } = require('../models');
const { fail } = require('./http');

const DRY = 'IMPORT_CHECK_ONLY';
const MAX_ROWS = 2000;

const isDryRun = (req) => req.body?.dryRun === true || req.body?.dryRun === 'true';

// Runs one record (or one group of rows) in its own transaction.
async function runUnit(dryRun, fn) {
  try {
    return await sequelize.transaction(async (t) => {
      const out = await fn(t);
      if (dryRun) throw Object.assign(new Error(DRY), { code: DRY, out });
      return out;
    });
  } catch (err) {
    if (err.code === DRY) return err.out;
    throw err;
  }
}

// Rows from the request with their sheet row number (header = row 1).
function importRows(req) {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (!rows.length) throw fail('The file has no rows to import');
  if (rows.length > MAX_ROWS) throw fail(`Import at most ${MAX_ROWS} rows at a time`);
  return rows.map((r, i) => ({ ...r, _row: Number(r._row) || i + 2 }));
}

const text = (v) => (v === undefined || v === null ? '' : String(v).trim());
const blank = (v) => text(v) === '';

// "yes", "true", "1" → true; "no", "false", "0" → false; anything else → undefined.
function yesNo(v) {
  const s = text(v).toLowerCase();
  if (['yes', 'y', 'true', '1'].includes(s)) return true;
  if (['no', 'n', 'false', '0'].includes(s)) return false;
  return undefined;
}

// A number from a cell, or an error message.
function num(v, label, { min = 0, allowZero = true } = {}) {
  if (blank(v)) return { value: undefined };
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n)) return { error: `${label} must be a number` };
  if (n < min || (!allowZero && n === 0)) return { error: `${label} must be ${allowZero ? `${min} or more` : `more than ${min}`}` };
  return { value: n };
}

// YYYY-MM-DD, DD-MM-YYYY or DD/MM/YYYY → Date at noon (Pakistan business day safe), or an error.
function dateCell(v, label) {
  const s = text(v);
  if (!s) return { value: undefined };
  let y; let m; let d;
  let hit = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (hit) [, y, m, d] = hit;
  else if ((hit = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) [, d, m, y] = hit;
  else return { error: `${label} must be a date like 2026-11-20 or 20/11/2026` };
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 7, 0, 0));
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== Number(d) || date.getUTCMonth() !== Number(m) - 1) return { error: `${label} is not a valid date` };
  if (date.getTime() > Date.now() + 86400000) return { error: `${label} cannot be in the future` };
  return { value: date };
}

module.exports = { isDryRun, runUnit, importRows, text, blank, yesNo, num, dateCell, MAX_ROWS };
