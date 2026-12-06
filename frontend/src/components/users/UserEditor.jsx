// Edit one user: profile, login & password, access, status & sessions, history.
// Each tab is enabled only when the server says this person may manage the user (user.manage flags).
import React, { useEffect, useState } from 'react';
import { usersAPI, rolesAPI } from '../../api';
import { Button, Field, Badge, Modal, Notice, inputStyle, errMsg, card } from '../ui';
import { AssignmentsEditor, TempPasswordModal } from './shared';

const TABS = [
  ['profile', 'Profile'], ['login', 'Login & password'], ['access', 'Access'],
  ['status', 'Status & sessions'], ['preview', 'What can they do?'], ['history', 'History'],
];

// asPage: shown inside a page (/users/:id) instead of a window.
const UserEditor = ({ userId, roles, warehouses, onClose, onChanged, asPage = false }) => {
  const [u, setU] = useState(null);
  const [tab, setTab] = useState('profile');
  const [notice, setNotice] = useState(null);
  const [temp, setTemp] = useState(null);
  const [profile, setProfile] = useState({});
  const [login, setLogin] = useState({});
  const [assignments, setAssignments] = useState([]);
  const [allWarehouses, setAllWarehouses] = useState(false);
  const [sessions, setSessions] = useState([]);
  const [history, setHistory] = useState([]);
  const [effective, setEffective] = useState(null);
  const [previewWh, setPreviewWh] = useState('');
  const [catalog, setCatalog] = useState([]);
  const [override, setOverride] = useState({ permissionCode: '', warehouseId: '', effect: 'deny', reason: '', expiresAt: '' });
  const [newPassword, setNewPassword] = useState('');

  const load = async () => {
    const r = await usersAPI.get(userId);
    const d = r.data;
    setU(d);
    setProfile({ name: d.name, defaultWarehouseId: d.defaultWarehouseId || '' });
    setLogin({ email: d.email, phone: d.phone, username: d.username || '' });
    setAssignments(d.WarehouseRoles.map(a => ({ roleId: a.roleId, warehouseId: a.warehouseId })));
    setAllWarehouses(d.allWarehouses);
  };
  useEffect(() => { load().catch(e => setNotice({ type: 'error', text: errMsg(e) })); }, [userId]);
  useEffect(() => {
    if (tab === 'status' && u?.manage.sessions) usersAPI.getSessions(userId).then(r => setSessions(r.data)).catch(() => {});
    if (tab === 'history') usersAPI.getHistory(userId).then(r => setHistory(r.data)).catch(() => setHistory([]));
    if (tab === 'access' && !catalog.length) rolesAPI.catalog().then(r => setCatalog(Object.values(r.data.modules).flat())).catch(() => {});
    if (tab === 'preview') usersAPI.getEffective(userId, previewWh || 'all').then(r => setEffective(r.data)).catch(() => {});
  }, [tab, previewWh, u]);

  const act = async (fn, okText, after) => {
    setNotice(null);
    try {
      const r = await fn();
      setNotice({ type: 'success', text: r?.data?.message || okText });
      if (after) after(r);
      await load();
      onChanged?.();
    } catch (e) { setNotice({ type: 'error', text: errMsg(e) }); }
  };

  if (!u) return null;
  const m = u.manage;
  const readOnly = text => <Notice type="info">{text}</Notice>;

  return (
    <Wrap asPage={asPage} onClose={onClose} title={u.name}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        {u.isOwner && <Badge bg="#fef3c7" color="#b45309">Owner</Badge>}
        {!u.isActive && <Badge bg="#fee2e2" color="#b91c1c">Inactive</Badge>}
        {u.isLocked && <Badge bg="#fee2e2" color="#b91c1c">Locked</Badge>}
        {u.mustChangePassword && <Badge bg="#fffbeb" color="#b45309">Must change password</Badge>}
        {u.lastLoginAt && <Badge>Last login {new Date(u.lastLoginAt).toLocaleString()}</Badge>}
      </div>
      <div style={{ display: 'flex', gap: 4, background: 'var(--bg-body)', borderRadius: 12, padding: 4, marginBottom: 16, flexWrap: 'wrap' }}>
        {TABS.map(([k, l]) => (
          <button key={k} onClick={() => { setTab(k); setNotice(null); }} style={{ padding: '8px 12px', borderRadius: 10, border: 'none', cursor: 'pointer', fontWeight: 800, fontSize: 13,
            background: tab === k ? '#0f172a' : 'transparent', color: tab === k ? 'white' : '#64748b' }}>{l}</button>
        ))}
      </div>
      {notice && <div style={{ marginBottom: 14 }}><Notice type={notice.type}>{notice.text}</Notice></div>}

      {tab === 'profile' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {!m.edit && readOnly('You cannot edit this user.')}
          <Field label="Full name"><input disabled={!m.edit} style={inputStyle} value={profile.name} onChange={e => setProfile({ ...profile, name: e.target.value })} /></Field>
          <Field label="Default warehouse">
            <select disabled={!m.edit} style={inputStyle} value={profile.defaultWarehouseId} onChange={e => setProfile({ ...profile, defaultWarehouseId: e.target.value })}>
              <option value="">— none —</option>
              {warehouses.map(w => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
            </select>
          </Field>
          {m.edit && <div><Button onClick={() => act(() => usersAPI.updateProfile(userId, profile), 'Saved')}>Save profile</Button></div>}
        </div>
      )}

      {tab === 'login' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {!m.credentials && readOnly('You cannot change this user\'s login.')}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <Field label="Email"><input disabled={!m.credentials} style={inputStyle} value={login.email} onChange={e => setLogin({ ...login, email: e.target.value })} /></Field>
            <Field label="Phone"><input disabled={!m.credentials} style={inputStyle} value={login.phone} onChange={e => setLogin({ ...login, phone: e.target.value })} /></Field>
            <Field label="Username"><input disabled={!m.credentials} style={inputStyle} value={login.username} onChange={e => setLogin({ ...login, username: e.target.value })} /></Field>
          </div>
          {m.credentials && (
            <>
              <div><Button onClick={() => act(() => usersAPI.updateCredentials(userId, login), 'Saved')}>Save login details</Button></div>
              <div style={{ borderTop: '1px solid var(--border-main)', paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontWeight: 900, color: 'var(--text-main)' }}>Reset password</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>
                  Nobody can see the current password. Set a temporary one (or leave empty to generate). The user is logged out and must change it at next login.
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                  <input type="text" placeholder="temporary password (optional)" style={{ ...inputStyle, maxWidth: 280 }} value={newPassword} onChange={e => setNewPassword(e.target.value)} />
                  <Button variant="danger" onClick={() => act(() => usersAPI.resetPassword(userId, newPassword || undefined), 'Password reset',
                    r => { setTemp({ name: u.name, password: r.data.tempPassword }); setNewPassword(''); })}>Reset password</Button>
                </div>
                {u.isLocked && <div><Button variant="success" onClick={() => act(() => usersAPI.unlock(userId), 'Unlocked')}>Unlock account</Button></div>}
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'access' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {!m.access && readOnly('You cannot change this user\'s access.')}
          <Field as="div" label="Roles per warehouse">
            <AssignmentsEditor value={assignments} onChange={setAssignments} roles={roles} warehouses={warehouses} disabled={!m.access} />
          </Field>
          <label style={{ display: 'flex', gap: 8, fontWeight: 700, fontSize: 14, color: 'var(--text-main)' }}>
            <input type="checkbox" disabled={!m.access} checked={allWarehouses} onChange={e => setAllWarehouses(e.target.checked)} /> Can switch to all warehouses
          </label>
          {m.access && (
            <div><Button onClick={() => act(() => usersAPI.setWarehouseRoles(userId, { assignments: assignments.filter(a => a.roleId), allWarehouses }), 'Saved')}>
              Save access
            </Button></div>
          )}

          <div style={{ borderTop: '1px solid var(--border-main)', paddingTop: 14 }}>
            <div style={{ fontWeight: 900, color: 'var(--text-main)', marginBottom: 8 }}>Personal exceptions</div>
            {u.Overrides.length === 0 && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>None</div>}
            {u.Overrides.map(o => (
              <div key={o.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0', fontSize: 13 }}>
                <Badge bg={o.effect === 'deny' ? '#fee2e2' : '#dcfce7'} color={o.effect === 'deny' ? '#b91c1c' : '#15803d'}>{o.effect}</Badge>
                <b>{o.Permission?.name}</b>
                <span style={{ color: 'var(--text-muted)' }}>{o.Warehouse ? o.Warehouse.code : 'all warehouses'}{o.reason ? ` · ${o.reason}` : ''}{o.expiresAt ? ` · until ${new Date(o.expiresAt).toLocaleDateString()}` : ''}</span>
                {m.access && <Button variant="ghost" style={{ padding: '4px 10px' }} onClick={() => act(() => usersAPI.removeOverride(userId, o.id), 'Removed')}>Remove</Button>}
              </div>
            ))}
            {m.access && (
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1.2fr 0.8fr 1.2fr 1fr auto', gap: 8, marginTop: 10 }}>
                <select style={inputStyle} value={override.permissionCode} onChange={e => setOverride({ ...override, permissionCode: e.target.value })}>
                  <option value="">— right —</option>
                  {catalog.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}
                </select>
                <select style={inputStyle} value={override.warehouseId} onChange={e => setOverride({ ...override, warehouseId: e.target.value })}>
                  <option value="">All warehouses</option>
                  {warehouses.map(w => <option key={w.id} value={w.id}>{w.code}</option>)}
                </select>
                <select style={inputStyle} value={override.effect} onChange={e => setOverride({ ...override, effect: e.target.value })}>
                  <option value="deny">Deny</option><option value="allow">Allow</option>
                </select>
                <input placeholder="reason" style={inputStyle} value={override.reason} onChange={e => setOverride({ ...override, reason: e.target.value })} />
                <input type="date" style={inputStyle} value={override.expiresAt} onChange={e => setOverride({ ...override, expiresAt: e.target.value })} />
                <Button disabled={!override.permissionCode} onClick={() => act(() => usersAPI.addOverride(userId, {
                  ...override, warehouseId: override.warehouseId || null, expiresAt: override.expiresAt || null,
                }), 'Saved', () => setOverride({ permissionCode: '', warehouseId: '', effect: 'deny', reason: '', expiresAt: '' }))}>Add</Button>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'status' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {m.deactivate ? (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <span style={{ fontWeight: 700 }}>Account is <b>{u.isActive ? 'active' : 'inactive'}</b></span>
              <Button variant={u.isActive ? 'danger' : 'success'} onClick={() => act(() => usersAPI.setStatus(userId, !u.isActive), 'Saved')}>
                {u.isActive ? 'Deactivate' : 'Activate'}
              </Button>
            </div>
          ) : readOnly('You cannot change this user\'s status.')}
          {m.sessions && (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <div style={{ fontWeight: 900, color: 'var(--text-main)' }}>Logged-in devices ({sessions.length})</div>
                <Button variant="danger" disabled={!sessions.length} onClick={() => act(() => usersAPI.revokeSessions(userId), 'Logged out', () => setSessions([]))}>
                  Log out everywhere
                </Button>
              </div>
              {sessions.map(s => (
                <div key={s.id} style={{ fontSize: 13, padding: '6px 0', borderTop: '1px solid var(--border-main)', color: 'var(--text-muted)' }}>
                  <b style={{ color: 'var(--text-main)' }}>{(s.userAgent || 'Unknown device').slice(0, 70)}</b> · {s.ip} · last seen {s.lastSeenAt ? new Date(s.lastSeenAt).toLocaleString() : '—'}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'preview' && (
        <div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontWeight: 700, fontSize: 13 }}>In warehouse:</span>
            <select style={{ ...inputStyle, width: 260 }} value={previewWh} onChange={e => setPreviewWh(e.target.value)}>
              <option value="">All warehouses (global roles only)</option>
              {warehouses.map(w => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
            </select>
          </div>
          {effective && (
            <>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8 }}>
                Level {effective.rank} · {effective.permissions.length} rights
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                {effective.permissions.map(c => <Badge key={c}>{c}</Badge>)}
              </div>
              {Object.keys(effective.limits).length > 0 && (
                <div style={{ fontSize: 13 }}>
                  <b>Limits:</b> {Object.entries(effective.limits).map(([k, v]) => `${k} = ${v}`).join(' · ')}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div style={{ maxHeight: 360, overflowY: 'auto' }}>
          {history.length === 0 && <div style={{ color: 'var(--text-muted)' }}>No changes recorded.</div>}
          {history.map(h => (
            <div key={h.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border-main)', fontSize: 13 }}>
              <div><b>{h.title || h.action.replace(/_/g, ' ').toLowerCase()}</b> <span style={{ color: 'var(--text-muted)' }}>by {h.User?.name || 'system'} · {new Date(h.createdAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span></div>
              {(h.details || []).map((d, i) => <div key={i} style={{ color: 'var(--text-muted)', fontSize: 12.5, marginTop: 2, overflowWrap: 'anywhere' }}>{d}</div>)}
            </div>
          ))}
        </div>
      )}

      <TempPasswordModal data={temp} onClose={() => setTemp(null)} />
    </Wrap>
  );
};

const Wrap = ({ asPage, onClose, title, children }) => (asPage
  ? <div data-testid="user-page" style={{ ...card, maxWidth: 980 }}>{children}</div>
  : <Modal open onClose={onClose} title={title} width={820}>{children}</Modal>);

export default UserEditor;
