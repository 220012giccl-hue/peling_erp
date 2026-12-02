// The business day is Pakistan time (UTC+5, no daylight saving) wherever the server runs.
// A bill made after 12 at night belongs to the new date. Times are stored in UTC.
const HOURS = 5;

const today = () => new Date(Date.now() + HOURS * 3600000).toISOString().slice(0, 10);
const monthStart = () => `${today().slice(0, 8)}01`;
const dayStart = (day) => new Date(`${day}T00:00:00+05:00`);
const dayEnd = (day) => new Date(`${day}T23:59:59+05:00`);
// SQL: the Pakistan date of a stored time, and today's Pakistan date.
const sqlDay = (column) => `DATE(DATE_ADD(${column}, INTERVAL ${HOURS} HOUR))`;
const sqlToday = sqlDay('UTC_TIMESTAMP()');

// Raw queries format a Date in the computer's own time zone; stored times are UTC, so send UTC text.
const utcParams = (params) => Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v instanceof Date ? v.toISOString().slice(0, 19).replace('T', ' ') : v]));

module.exports = { utcParams, today, monthStart, dayStart, dayEnd, sqlDay, sqlToday };
