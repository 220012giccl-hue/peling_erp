// Outgoing email (password reset codes) through any SMTP server: Hostinger mail, Brevo, Gmail.
// Settings come from .env / hPanel environment variables: SMTP_HOST, SMTP_PORT, SMTP_SECURE,
// SMTP_USER, SMTP_PASS, MAIL_FROM (address), MAIL_FROM_NAME.
const nodemailer = require('nodemailer');

let transport = null;
let sent = []; // tests read the last messages here instead of sending

const isTest = () => process.env.NODE_ENV === 'test' || process.env.MAIL_TEST === '1';
const configured = () => isTest() || Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

function getTransport() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT || 465);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === '1' || process.env.SMTP_SECURE === 'true' : port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transport;
}

async function send({ to, subject, text, html }) {
  const fromAddress = process.env.MAIL_FROM || process.env.SMTP_USER;
  const fromName = process.env.MAIL_FROM_NAME || process.env.BUSINESS_NAME || 'ERP';
  const msg = { from: { name: fromName, address: fromAddress }, to, subject, text, html };
  if (isTest()) { sent.push(msg); return; }
  await getTransport().sendMail(msg);
}

module.exports = { configured, send, sentForTests: () => sent, clearForTests: () => { sent = []; } };
