// Attendance window on the public landing page. Each person types their own login and password
// and presses Check In or Check Out; nothing stays signed in, so the next person can use it at once.
import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Eye, EyeOff, Lock, LogIn, LogOut, User, X } from 'lucide-react';
import { erp } from '../api';

const time = (v) => {
  const d = new Date(v);
  const today = new Date().toDateString() === d.toDateString();
  const t = d.toLocaleTimeString('en-PK', { hour: 'numeric', minute: '2-digit' });
  return today ? t : `${d.toLocaleDateString('en-PK', { day: 'numeric', month: 'short' })}, ${t}`;
};
const span = (min) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h ${m} min` : `${m} min`;
};

export default function AttendanceKiosk({ open, onClose }) {
  const [action, setAction] = useState('in');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { kind: ok|warn|error, title, lines }
  const loginRef = useRef(null);
  const clearTimer = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setTimeout(() => loginRef.current?.focus(), 50);
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => () => clearTimeout(clearTimer.current), []);
  useEffect(() => { if (!open) { setResult(null); setLogin(''); setPassword(''); } }, [open]);

  if (!open) return null;

  const show = (r) => {
    setResult(r);
    clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(() => setResult(null), 20000);
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = await erp.post('/attendance/kiosk', { action, login: login.trim(), password });
      if (data.status === 'checked_in') {
        show({ kind: 'ok', title: `${data.name}, you are checked in`, lines: [`Check-in time: ${time(data.clockIn)}`, ...(data.lateMinutes > 0 ? [`Late by ${span(data.lateMinutes)}`] : [])] });
      } else {
        show({ kind: 'ok', title: `${data.name}, you are checked out`, lines: [`Checked in: ${time(data.clockIn)}`, `Checked out: ${time(data.clockOut)}`, `Time worked: ${span(data.workedMinutes)}`] });
      }
      setLogin('');
      setShowPass(false);
      loginRef.current?.focus();
    } catch (err) {
      const d = err.response?.data || {};
      if (d.code === 'ALREADY_IN') {
        show({ kind: 'warn', title: `${d.name}, you are already checked in`, lines: [`Checked in at ${time(d.clockIn)}. Check out first.`] });
        setLogin('');
      } else if (d.code === 'NOT_IN') {
        show({ kind: 'warn', title: `${d.name}, you are not checked in`, lines: ['Check in first.'] });
        setLogin('');
      } else {
        show({ kind: 'error', title: d.message || 'Could not reach the server. Please try again.', lines: [] });
      }
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  const Icon = result?.kind === 'ok' ? CheckCircle2 : AlertCircle;

  return (
    <div className="ak-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <style>{CSS}</style>
      <div className="ak" role="dialog" aria-modal="true" aria-labelledby="ak-title" data-testid="attendance-kiosk">
        <button className="ak-x" aria-label="Close" onClick={onClose}><X size={20} /></button>
        <div className="ak-head"><Clock size={22} /><h2 id="ak-title">Attendance</h2></div>
        <p className="ak-sub">Enter your own username and password, then choose Check In or Check Out.</p>

        <div className="ak-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={action === 'in'} className={action === 'in' ? 'on' : ''} onClick={() => { setAction('in'); setResult(null); }}><LogIn size={16} /> Check In</button>
          <button type="button" role="tab" aria-selected={action === 'out'} className={action === 'out' ? 'on' : ''} onClick={() => { setAction('out'); setResult(null); }}><LogOut size={16} /> Check Out</button>
        </div>

        {result && (
          <div className={`ak-res ak-${result.kind}`} role="status" data-testid="attendance-result">
            <Icon size={22} />
            <div><b>{result.title}</b>{result.lines.map((l, i) => <div key={i}>{l}</div>)}</div>
          </div>
        )}

        <form onSubmit={submit} autoComplete="off">
          <label className="ak-label" htmlFor="ak-login">Email, phone, username or employee code</label>
          <div className="ak-input">
            <User size={17} />
            <input id="ak-login" ref={loginRef} required autoComplete="off" value={login} onChange={e => setLogin(e.target.value)} />
          </div>
          <label className="ak-label" htmlFor="ak-pass">Password or attendance PIN</label>
          <div className="ak-input">
            <Lock size={17} />
            <input id="ak-pass" type={showPass ? 'text' : 'password'} required autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} />
            <button type="button" className="ak-eye" aria-label={showPass ? 'Hide password' : 'Show password'} onClick={() => setShowPass(v => !v)}>
              {showPass ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
          <button type="submit" className="ak-go" disabled={busy}>
            {busy ? 'Please wait...' : action === 'in' ? <><LogIn size={17} /> Check In</> : <><LogOut size={17} /> Check Out</>}
          </button>
        </form>
      </div>
    </div>
  );
}

const CSS = `
.ak-back { position: fixed; inset: 0; z-index: 60; background: rgba(31,28,23,0.55); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: 16px; overflow-y: auto; }
.ak { position: relative; width: 100%; max-width: 440px; background: #fff; border: 1px solid #ece6d8; border-radius: 20px; padding: 28px; color: #1f1b14; font-family: 'Outfit', sans-serif; box-shadow: 0 30px 80px -24px rgba(0,0,0,0.4); }
.ak * { box-sizing: border-box; }
.ak-x { position: absolute; top: 14px; right: 14px; background: none; border: 0; color: #8d8470; cursor: pointer; padding: 6px; border-radius: 8px; display: flex; }
.ak-x:hover { color: #1f1b14; }
.ak-head { display: flex; align-items: center; gap: 10px; color: var(--gold-dark, #8a6a12); }
.ak-head h2 { margin: 0; font-size: 26px; font-weight: 800; color: #1a1610; }
.ak-sub { margin: 8px 0 20px; color: #6b6457; font-size: 14px; line-height: 1.5; }
.ak-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding: 5px; background: #f4efe2; border-radius: 14px; margin-bottom: 18px; }
.ak-tabs button { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 11px; border: 0; border-radius: 10px; background: transparent; color: #5c5548; font: inherit; font-weight: 800; font-size: 15px; cursor: pointer; }
.ak-tabs button.on { background: #fff; color: var(--gold-dark, #8a6a12); box-shadow: 0 2px 8px -2px rgba(60,45,10,0.25); }
.ak-res { display: flex; gap: 12px; align-items: flex-start; padding: 14px; border-radius: 14px; margin-bottom: 16px; font-size: 14px; line-height: 1.5; }
.ak-res b { display: block; font-size: 15px; margin-bottom: 2px; }
.ak-res svg { flex: none; margin-top: 1px; }
.ak-ok { background: #e9f7ef; border: 1px solid #b7e2c8; color: #146c3c; }
.ak-warn { background: #fdf5e2; border: 1px solid #f0d99a; color: #7a5a06; }
.ak-error { background: #fdecec; border: 1px solid #f5c2c0; color: #b42318; }
.ak-label { display: block; font-size: 13px; font-weight: 800; color: #3d3627; margin: 0 0 8px; }
.ak-input { position: relative; display: flex; align-items: center; margin-bottom: 16px; }
.ak-input > svg { position: absolute; left: 14px; color: #8d8470; pointer-events: none; }
.ak-input input { width: 100%; padding: 13px 44px; border-radius: 12px; border: 1.5px solid #ddd5c3; background: #fff; color: #1f1b14; font: inherit; font-size: 15px; font-weight: 600; outline: none; }
.ak-input input:focus { border-color: var(--gold, #C9A227); }
.ak-eye { position: absolute; right: 8px; background: none; border: 0; color: #8d8470; cursor: pointer; padding: 6px; display: flex; }
.ak-go { width: 100%; margin-top: 4px; padding: 14px; border: 0; border-radius: 12px; background: var(--gold, #C9A227); color: #fff; font: inherit; font-size: 16px; font-weight: 900; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; }
.ak-go:disabled { opacity: .7; cursor: not-allowed; }
@media (max-width: 480px) { .ak { padding: 22px 18px; } }
`;
