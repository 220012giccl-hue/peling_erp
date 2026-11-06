import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { authAPI } from '../api';
import { useAuth } from '../context/AuthContext';
import { getDefaultRoute } from '../utils/routing';
import { Button, Field, Notice, inputStyle, errMsg } from '../components/ui';

const ChangePassword = () => {
  const { user, updateUser, logout, refreshAccess } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const forced = !!user?.mustChangePassword;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.newPassword !== form.confirm) return setError('New passwords do not match');
    setSaving(true);
    try {
      const res = await authAPI.changePassword({ currentPassword: form.currentPassword, newPassword: form.newPassword });
      updateUser({ ...user, ...res.data.user, mustChangePassword: false });
      await refreshAccess();
      navigate(getDefaultRoute(res.data.user.role), { replace: true });
    } catch (err) {
      setError(errMsg(err, 'Could not change password'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-body)', padding: 24, fontFamily: "'Outfit', sans-serif" }}>
      <form onSubmit={submit} style={{ background: 'var(--bg-surface)', borderRadius: 24, padding: 36, width: '100%', maxWidth: 420, border: '1px solid var(--border-main)', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 44, height: 44, borderRadius: 12, background: 'var(--theme-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white' }}>
            <KeyRound size={20} />
          </div>
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 900, margin: 0, color: 'var(--text-main)' }}>Change password</h1>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>{user?.name}</div>
          </div>
        </div>
        {forced && <Notice type="warn">Your password was set by an administrator. Choose your own password to continue.</Notice>}
        {error && <Notice type="error">{error}</Notice>}
        <Field label={forced ? 'Temporary password' : 'Current password'}>
          <input type="password" required autoComplete="current-password" style={inputStyle}
            value={form.currentPassword} onChange={e => setForm({ ...form, currentPassword: e.target.value })} />
        </Field>
        <Field label="New password" hint="At least 8 characters, with letters and numbers">
          <input type="password" required autoComplete="new-password" style={inputStyle}
            value={form.newPassword} onChange={e => setForm({ ...form, newPassword: e.target.value })} />
        </Field>
        <Field label="Confirm new password">
          <input type="password" required autoComplete="new-password" style={inputStyle}
            value={form.confirm} onChange={e => setForm({ ...form, confirm: e.target.value })} />
        </Field>
        <Button type="submit" disabled={saving} style={{ justifyContent: 'center', padding: 14 }}>
          {saving ? 'Saving...' : 'Save password'}
        </Button>
        <Button type="button" variant="ghost" onClick={logout} style={{ justifyContent: 'center' }}>Sign out</Button>
      </form>
    </div>
  );
};

export default ChangePassword;
