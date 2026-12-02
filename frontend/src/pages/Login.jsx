// Staff sign in, in the business's own name, logo and colour (Business settings > Website & login page).
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Lock, Mail } from 'lucide-react';
import { erp } from '../api';
import { useAuth } from '../context/AuthContext';
import { getDefaultRoute } from '../utils/routing';
import { useBrand, brandColors } from '../utils/brand';
import { BrandMark } from './Landing';

const Login = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const brand = useBrand();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [mode, setMode] = useState('login'); // login | forgot (ask for the code) | reset (code + new password)
  const [info, setInfo] = useState('');

  useEffect(() => {
    // A stale token from an old session must not be sent from the login page.
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      // The login name is trimmed (a pasted space is a common mistake); the password is used exactly as typed.
      const data = await login(email.trim(), password);
      if (data.user?.mustChangePassword) {
        navigate('/change-password', { replace: true });
        return;
      }
      navigate(getDefaultRoute(data.user?.role || 'cashier'), { replace: true });
    } catch (err) {
      setError(err.response?.data?.message || 'Invalid login or password.');
    } finally {
      setLoading(false);
    }
  };

  const c = brandColors(brand);
  const site = brand?.site || {};
  const name = brand?.name || 'ERP';

  return (
    <div className="gx" style={{ '--gold': c.base, '--gold-light': c.light, '--gold-dark': c.dark, '--gold-grad': c.gradient }}>
      <style>{CSS}</style>
      <aside className="gx-side">
        <button className="gx-back" onClick={() => navigate('/')}><ArrowLeft size={16} /> Home</button>
        <div className="gx-side-mid">
          <div className="gx-logo">{brand && <BrandMark brand={brand} size={150} />}</div>
          <h1>{name}</h1>
          {site.tagline && <p>{site.tagline}</p>}
        </div>
        <div className="gx-side-foot">Staff portal · authorised access only</div>
      </aside>

      <main className="gx-main">
        {mode === 'login' ? (
        <form className="gx-form" onSubmit={handleSubmit}>
          <div className="gx-mobile-brand">{brand && <BrandMark brand={brand} size={56} />}<b>{name}</b></div>
          <h2>Staff Sign In</h2>
          <p className="gx-sub">Sign in with the login given by your administrator.</p>

          {info && <div className="gx-ok" role="status"><CheckCircle2 size={17} /> {info}</div>}
          {error && <div className="gx-error" role="alert"><AlertCircle size={17} /> {error}</div>}

          <label className="gx-label" htmlFor="gx-login">Email, phone or username</label>
          <div className="gx-input">
            <Mail size={17} />
            <input id="gx-login" type="text" placeholder="name@company.com" required autoComplete="username"
              value={email} onChange={e => setEmail(e.target.value)} />
          </div>

          <label className="gx-label" htmlFor="gx-pass">Password</label>
          <div className="gx-input">
            <Lock size={17} />
            <input id="gx-pass" type={showPass ? 'text' : 'password'} placeholder="••••••••" required autoComplete="current-password"
              value={password} onChange={e => setPassword(e.target.value)} />
            <button type="button" className="gx-eye" aria-label={showPass ? 'Hide password' : 'Show password'} onClick={() => setShowPass(v => !v)}>
              {showPass ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>

          <div className="gx-row">
            <button type="button" className="gx-link" onClick={() => { setError(''); setInfo(''); setMode('forgot'); }}>Forgot password?</button>
          </div>

          <button type="submit" className="gx-submit" disabled={loading}>
            {loading ? <><span className="gx-spin" /> Signing in...</> : 'Sign In'}
          </button>
        </form>
        ) : (
          <ForgotPassword brand={brand} name={name} startEmail={email.includes('@') ? email.trim() : ''}
            mode={mode} setMode={setMode}
            onDone={(msg) => { setInfo(msg); setError(''); setPassword(''); setMode('login'); }} />
        )}
      </main>
    </div>
  );
};

// Forgot password: the code goes to the account's email (works 10 minutes), then a new password is set.
function ForgotPassword({ brand, name, startEmail, mode, setMode, onDone }) {
  const [email, setEmail] = useState(startEmail);
  const [code, setCode] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const sendCode = async (e) => {
    e?.preventDefault();
    setError(''); setInfo(''); setBusy(true);
    try {
      const { data } = await erp.post('/auth/forgot-password', { email: email.trim() });
      setInfo(data.message);
      setCode('');
      setMode('reset');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not reach the server. Please try again.');
    } finally { setBusy(false); }
  };

  const reset = async (e) => {
    e.preventDefault();
    setError('');
    if (pass !== pass2) { setError('The two new passwords are not the same'); return; }
    setBusy(true);
    try {
      const { data } = await erp.post('/auth/reset-password', { email: email.trim(), code: code.trim(), newPassword: pass });
      onDone(data.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not reach the server. Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <form className="gx-form" onSubmit={mode === 'forgot' ? sendCode : reset} data-testid="forgot-form">
      <div className="gx-mobile-brand">{brand && <BrandMark brand={brand} size={56} />}<b>{name}</b></div>
      <h2>{mode === 'forgot' ? 'Forgot password' : 'Set a new password'}</h2>
      <p className="gx-sub">{mode === 'forgot'
        ? 'Enter the email of your account. We will send a 6-digit code to it.'
        : 'Enter the 6-digit code from your email and choose a new password.'}</p>

      {info && <div className="gx-ok" role="status"><CheckCircle2 size={17} /> {info}</div>}
      {error && <div className="gx-error" role="alert"><AlertCircle size={17} /> {error}</div>}

      <label className="gx-label" htmlFor="gx-fp-email">Email</label>
      <div className="gx-input">
        <Mail size={17} />
        <input id="gx-fp-email" type="email" required autoComplete="email" placeholder="name@company.com" readOnly={mode === 'reset'}
          value={email} onChange={e => setEmail(e.target.value)} />
      </div>

      {mode === 'reset' && <>
        <label className="gx-label" htmlFor="gx-fp-code">6-digit code</label>
        <div className="gx-input">
          <KeyRound size={17} />
          <input id="gx-fp-code" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} placeholder="123456"
            value={code} onChange={e => setCode(e.target.value.replace(/[^0-9]/g, ''))} />
        </div>
        <label className="gx-label" htmlFor="gx-fp-pass">New password</label>
        <div className="gx-input">
          <Lock size={17} />
          <input id="gx-fp-pass" type={show ? 'text' : 'password'} required autoComplete="new-password" placeholder="At least 8 letters and numbers"
            value={pass} onChange={e => setPass(e.target.value)} />
          <button type="button" className="gx-eye" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(v => !v)}>
            {show ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </div>
        <label className="gx-label" htmlFor="gx-fp-pass2">Confirm new password</label>
        <div className="gx-input">
          <Lock size={17} />
          <input id="gx-fp-pass2" type={show ? 'text' : 'password'} required autoComplete="new-password"
            value={pass2} onChange={e => setPass2(e.target.value)} />
        </div>
        <p className="gx-hint">At least 8 characters, with letters and numbers.</p>
      </>}

      <button type="submit" className="gx-submit" disabled={busy}>
        {busy ? <><span className="gx-spin" /> Please wait...</> : mode === 'forgot' ? 'Send code' : 'Change password'}
      </button>
      <div className="gx-row gx-row-split">
        <button type="button" className="gx-link" onClick={() => setMode('login')}><ArrowLeft size={13} /> Back to sign in</button>
        {mode === 'reset' && <button type="button" className="gx-link" disabled={busy} onClick={sendCode}>Send a new code</button>}
      </div>
    </form>
  );
}

const CSS = `
.gx { min-height: 100vh; display: grid; grid-template-columns: 1fr 1fr; font-family: 'Outfit', sans-serif; background: #fff; }
.gx * { box-sizing: border-box; }
.gx-side { position: relative; overflow: hidden; display: flex; flex-direction: column; justify-content: space-between; padding: 40px 48px; color: #1f1b14;
  background: linear-gradient(180deg, #faf7f0 0%, #f4eedf 100%); border-right: 1px solid #ece6d8; }
.gx-back { align-self: flex-start; display: inline-flex; align-items: center; gap: 8px; background: #fff; border: 1px solid #e2dccd; color: #4a443a; padding: 8px 14px; border-radius: 10px; cursor: pointer; font: inherit; font-weight: 700; font-size: 14px; }
.gx-back:hover { color: var(--gold-dark); border-color: var(--gold); }
.gx-side-mid { text-align: center; display: flex; flex-direction: column; align-items: center; }
.gx-logo { width: 220px; height: 220px; border-radius: 28px; display: flex; align-items: center; justify-content: center; margin-bottom: 26px;
  background: #fff; border: 1px solid #ece6d8; box-shadow: 0 24px 50px -30px rgba(60,45,10,0.35); }
.gx-side h1 { font-size: clamp(28px, 3vw, 38px); font-weight: 800; letter-spacing: -0.02em; margin: 0 0 8px; color: #1a1610; }
.gx-side p { margin: 0; color: #6b6457; font-size: 17px; }
.gx-side-foot { text-align: center; color: #8d8470; font-size: 13px; letter-spacing: .04em; }
.gx-main { display: flex; align-items: center; justify-content: center; padding: 40px 24px; }
.gx-form { width: 100%; max-width: 420px; display: flex; flex-direction: column; }
.gx-mobile-brand { display: none; align-items: center; gap: 12px; margin-bottom: 26px; font-size: 18px; color: #1f1a10; }
.gx-form h2 { font-size: 34px; font-weight: 900; letter-spacing: -0.02em; margin: 0 0 6px; color: #1f1a10; }
.gx-sub { margin: 0 0 26px; color: #6b6352; font-size: 15px; }
.gx-error { display: flex; gap: 10px; align-items: center; padding: 12px 14px; border-radius: 12px; background: #fdecec; color: #b42318; font-weight: 700; font-size: 14px; margin-bottom: 18px; }
.gx-label { font-size: 13px; font-weight: 800; color: #3d3627; margin: 0 0 8px; }
.gx-input { position: relative; display: flex; align-items: center; margin-bottom: 18px; }
.gx-input > svg { position: absolute; left: 15px; color: #8d8470; pointer-events: none; }
.gx-input input { width: 100%; padding: 14px 46px; border-radius: 13px; border: 1.5px solid #ddd5c3; background: #fff; color: #1f1a10; font: inherit; font-size: 15px; font-weight: 600; outline: none; transition: border-color .15s, box-shadow .15s; }
.gx-input input:focus { border-color: var(--gold); box-shadow: 0 0 0 4px rgba(201,162,39,0.18); }
.gx-eye { position: absolute; right: 10px; background: none; border: 0; color: #8d8470; cursor: pointer; padding: 6px; display: flex; }
.gx-row { display: flex; justify-content: flex-end; margin: -6px 0 12px; }
.gx-link { background: none; border: 0; color: var(--gold-dark); font: inherit; font-weight: 800; font-size: 13px; cursor: pointer; padding: 0; }
.gx-ok { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; border-radius: 12px; background: #e9f7ef; color: #146c3c; font-weight: 700; font-size: 14px; line-height: 1.45; margin-bottom: 18px; }
.gx-ok svg, .gx-error svg { flex: none; margin-top: 1px; }
.gx-hint { margin: -8px 0 14px; color: #6b6352; font-size: 13px; }
.gx-row-split { justify-content: space-between; margin: 16px 0 0; }
.gx-link { display: inline-flex; align-items: center; gap: 4px; }
.gx-link:disabled { opacity: .6; cursor: not-allowed; }
.gx-input input[readonly] { background: #f1ede2; color: #6b6352; }
.gx-submit { margin-top: 6px; padding: 15px; border-radius: 12px; border: 0; background: var(--gold); color: #fff; font: inherit; font-size: 16px; font-weight: 900; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 10px; box-shadow: 0 14px 30px -14px var(--gold-dark); }
.gx-submit:disabled { opacity: .7; cursor: not-allowed; }
.gx-spin { width: 17px; height: 17px; border: 2px solid #fff; border-top-color: transparent; border-radius: 50%; animation: gxspin .7s linear infinite; }
@keyframes gxspin { to { transform: rotate(360deg); } }
@media (max-width: 860px) {
  .gx { grid-template-columns: 1fr; }
  .gx-side { display: none; }
  .gx-mobile-brand { display: flex; }
  .gx-main { align-items: flex-start; padding: 40px 16px; }
}
`;

export default Login;
