const crypto = require('crypto');

// Returns an error message, or null when the password is acceptable.
function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Password must be at least 8 characters';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and numbers';
  return null;
}

// Temporary password for admin resets, e.g. "Kp7-mQ2x-9Lw".
function generateTempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(9);
  const s = [...bytes].map(b => chars[b % chars.length]).join('');
  return `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6, 9)}${Math.floor(Math.random() * 10)}`;
}

module.exports = { validatePassword, generateTempPassword };
