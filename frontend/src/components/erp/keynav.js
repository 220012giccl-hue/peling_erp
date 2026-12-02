// Excel-style keyboard entry in line tables: Enter (or ↓) moves to the same column in the
// next row, ↑ to the previous row; on the last row only Enter calls onLastRow (e.g. add a row).
// Attach to the <table>: onKeyDown={e => tableKeyNav(e, { onLastRow })}.
const FIELDS = 'input:not([type=checkbox]):not([disabled]), select:not([disabled])';

export function tableKeyNav(e, { onLastRow } = {}) {
  if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
  const el = e.target;
  if (!el.matches || !el.matches(FIELDS)) return;
  if (el.tagName === 'SELECT' && e.key !== 'Enter') return; // arrows change the select value
  const row = el.closest('tr');
  const table = el.closest('table');
  if (!row || !table) return;
  e.preventDefault();
  const col = [...row.querySelectorAll(FIELDS)].indexOf(el);
  const rows = [...table.querySelectorAll('tbody tr')];
  const i = rows.indexOf(row);
  const target = e.key === 'ArrowUp' ? rows[i - 1] : rows[i + 1];
  if (target) {
    const fields = target.querySelectorAll(FIELDS);
    const next = fields[Math.min(col, fields.length - 1)];
    if (next) { next.focus(); if (next.select) next.select(); }
  } else if (e.key === 'Enter' && onLastRow) {
    // Only Enter adds a row; the Down arrow on the last row does nothing.
    onLastRow(col);
  }
}

// After a row was added, focus the same column of the last row.
export function focusLastRow(tableEl, col = 0) {
  setTimeout(() => {
    const rows = tableEl?.querySelectorAll('tbody tr');
    const last = rows?.[rows.length - 1];
    const fields = last?.querySelectorAll(FIELDS);
    const f = fields?.[Math.min(col, (fields?.length || 1) - 1)];
    if (f) { f.focus(); if (f.select) f.select(); }
  }, 50);
}
