// Small shared building blocks for the admin screens (same look as the rest of the app).
import React from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Eye, EyeOff } from 'lucide-react';

export const inputStyle = {
  width: '100%', padding: '12px 14px', borderRadius: 12, border: '1px solid var(--border-main)',
  fontSize: 14, fontWeight: 600, background: 'var(--bg-surface)', color: 'var(--text-main)', boxSizing: 'border-box',
};

export const card = {
  background: 'var(--bg-surface)', borderRadius: 20, padding: 24, border: '1px solid var(--border-main)', boxShadow: 'var(--shadow-card)',
};

export const Page = ({ title, subtitle, actions, children }) => (
  <div className="erp-page">
    <header data-tour="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28, gap: 16, flexWrap: 'wrap' }}>
      <div>
        <h1 style={{ fontSize: 30, fontWeight: 900, color: 'var(--text-main)', margin: 0 }}>{title}</h1>
        {subtitle && <p style={{ color: 'var(--text-muted)', fontWeight: 600, margin: '6px 0 0' }}>{subtitle}</p>}
      </div>
      <div data-tour="page-actions" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{actions}</div>
    </header>
    {children}
  </div>
);

export const Button = ({ variant = 'primary', children, style, ...rest }) => {
  const variants = {
    primary: { background: 'var(--btn-bg, #0f172a)', color: 'var(--btn-text, #fff)', border: 'none' },
    theme: { background: 'var(--theme-primary)', color: 'white', border: 'none' },
    ghost: { background: 'var(--bg-surface)', color: 'var(--text-main)', border: '1px solid var(--border-main)' },
    danger: { background: '#fff1f2', color: '#e11d48', border: '1px solid #fecdd3' },
    success: { background: '#f0fdf4', color: '#16a34a', border: '1px solid #bbf7d0' },
  };
  return (
    <button {...rest} style={{
      padding: '10px 18px', borderRadius: 12, fontWeight: 800, fontSize: 13, cursor: rest.disabled ? 'not-allowed' : 'pointer',
      opacity: rest.disabled ? 0.55 : 1, display: 'inline-flex', alignItems: 'center', gap: 8, ...variants[variant], ...style,
    }}>
      {children}
    </button>
  );
};

export const Field = ({ label, hint, children, as: Tag = 'label' }) => (
  <Tag style={{ display: 'block' }}>
    <span style={{ display: 'block', fontSize: 12, fontWeight: 800, color: 'var(--text-muted)', marginBottom: 6, textTransform: 'uppercase' }}>{label}</span>
    {children}
    {hint && <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{hint}</span>}
  </Tag>
);

export const Badge = ({ color = '#475569', bg = '#f1f5f9', children }) => (
  <span style={{ padding: '3px 10px', borderRadius: 999, background: bg, color, fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap' }}>{children}</span>
);

export const Modal = ({ open, onClose, title, width = 560, children }) => createPortal(
  <AnimatePresence>
    {open && (
      <div className="erp-modal-wrap" style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}
          style={{ position: 'absolute', inset: 0, background: 'rgba(15,23,42,0.35)' }} />
        <motion.div className="erp-modal" initial={{ scale: 0.95, y: 16 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95 }}
          style={{ background: 'var(--bg-surface)', borderRadius: 24, width: '100%', maxWidth: width, maxHeight: '90vh', overflowY: 'auto', position: 'relative', padding: 28 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <h2 style={{ fontSize: 20, fontWeight: 900, margin: 0, color: 'var(--text-main)' }}>{title}</h2>
            <button onClick={onClose} style={{ background: 'transparent', border: 'none', cursor: 'pointer' }}><X size={22} color="#64748b" /></button>
          </div>
          {children}
        </motion.div>
      </div>
    )}
  </AnimatePresence>,
  document.body,
);

// Password field with an eye button to show or hide what was typed.
export const PasswordInput = ({ style, ...rest }) => {
  const [show, setShow] = React.useState(false);
  return (
    <div style={{ position: 'relative' }}>
      <input {...rest} type={show ? 'text' : 'password'} style={{ ...inputStyle, ...style, paddingRight: 44 }} />
      <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? 'Hide password' : 'Show password'} title={show ? 'Hide password' : 'Show password'}
        style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', cursor: 'pointer', padding: 6, color: 'var(--text-muted)', display: 'flex' }}>
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
};

export const Notice = ({ type = 'info', children }) => {
  const c = { info: ['#eff6ff', '#1d4ed8'], error: ['#fef2f2', '#b91c1c'], success: ['#f0fdf4', '#15803d'], warn: ['#fffbeb', '#b45309'] }[type];
  return <div style={{ background: c[0], color: c[1], padding: '10px 14px', borderRadius: 12, fontWeight: 700, fontSize: 13 }}>{children}</div>;
};

export const errMsg = (e, fallback = 'Something went wrong') => e?.response?.data?.message || fallback;
