// User list + create, for the Admin (all warehouses) and Warehouse Heads (own staff).
import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { UserPlus, Mail, Phone, AtSign, Lock, KeyRound, Search, ArrowLeft } from 'lucide-react';
import { usersAPI, rolesAPI } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Badge, Notice, PasswordInput, inputStyle, card, errMsg } from '../ui';
import UserEditor from './UserEditor';
import { AssignmentsEditor, TempPasswordModal } from './shared';

const EMPTY = { name: '', email: '', phone: '', username: '', password: '', allWarehouses: false, assignments: [] };

// Add user (/users/new) and open a user (/users/:id) on their own pages.
export const UserNew = () => {
  const { access, warehouseId } = useAuth();
  const navigate = useNavigate();
  const [roles, setRoles] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [temp, setTemp] = useState(null);
  const [saving, setSaving] = useState(false);
  const warehouses = access.warehouses || [];
  useEffect(() => {
    rolesAPI.getAll().then(r => {
      setRoles(r.data);
      const defaultRole = r.data.find(x => x.code === 'cashier');
      // ?warehouse= comes from "Add staff" on a warehouse page: the new user starts in that warehouse.
      const asked = new URLSearchParams(window.location.search).get('warehouse');
      const wid = (asked && warehouses.some(w => w.id === asked)) ? asked : warehouseId && warehouseId !== 'all' ? warehouseId : warehouses[0]?.id;
      setForm(f => ({ ...f, assignments: [{ roleId: defaultRole?.id || '', warehouseId: wid || null }] }));
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async (e) => {
    e.preventDefault();
    setError(''); setSaving(true);
    try {
      const r = await usersAPI.create({ ...form, password: form.password || undefined, username: form.username || undefined, assignments: form.assignments.filter(a => a.roleId) });
      if (r.data.tempPassword) setTemp({ name: form.name, password: r.data.tempPassword, id: r.data.id });
      else navigate(`/users/${r.data.id}?saved=${encodeURIComponent(`User ${form.name} created`)}`);
    } catch (err) { setError(errMsg(err)); window.scrollTo({ top: 0, behavior: 'smooth' }); } finally { setSaving(false); }
  };

  return (
    <Page title="Add user" subtitle="A sign-in account: login, password, roles and warehouses. To pay and track attendance, link it to an employee in Staff & payroll."
      actions={<Button variant="ghost" onClick={() => navigate('/users')}><ArrowLeft size={15} /> Back to users</Button>}>
      <form data-testid="user-form" onSubmit={create} style={{ ...card, display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 820 }}>
        {error && <div data-testid="user-error"><Notice type="error">{error}</Notice></div>}
        <Field label="Full name"><input aria-label="Full name" required style={inputStyle} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
          <Field label="Email"><input aria-label="Email" required type="email" style={inputStyle} value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Phone"><input aria-label="Phone" required style={inputStyle} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label="Username (optional)"><input aria-label="Username" style={inputStyle} value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} /></Field>
          <Field label="Password (optional)" hint="Leave empty to generate a temporary one">
            <PasswordInput aria-label="Password" autoComplete="new-password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} />
          </Field>
        </div>
        <Field as="div" label="Roles and warehouses">
          <AssignmentsEditor value={form.assignments} onChange={assignments => setForm({ ...form, assignments })} roles={roles} warehouses={warehouses} />
        </Field>
        {access.canSeeAll && (
          <label style={{ display: 'flex', gap: 8, fontWeight: 700, fontSize: 14, color: 'var(--text-main)' }}>
            <input type="checkbox" checked={form.allWarehouses} onChange={e => setForm({ ...form, allWarehouses: e.target.checked })} />
            Can switch to all warehouses
          </label>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <Button type="button" variant="ghost" onClick={() => navigate('/users')}>Cancel</Button>
          <Button type="submit" data-testid="user-save" disabled={saving}>{saving ? 'Saving...' : 'Create user'}</Button>
        </div>
      </form>
      <TempPasswordModal data={temp} onClose={() => { const id = temp?.id; setTemp(null); navigate(id ? `/users/${id}` : '/users'); }} />
    </Page>
  );
};

export const UserPage = () => {
  const { id } = useParams();
  const { access } = useAuth();
  const navigate = useNavigate();
  const [roles, setRoles] = useState([]);
  const saved = new URLSearchParams(window.location.search).get('saved');
  useEffect(() => { rolesAPI.getAll().then(r => setRoles(r.data)).catch(() => {}); }, []);
  return (
    <Page title="User" subtitle="Profile, login and password, roles and warehouses, sessions and history."
      actions={<Button variant="ghost" onClick={() => navigate('/users')}><ArrowLeft size={15} /> Back to users</Button>}>
      {saved && <div style={{ marginBottom: 12 }}><Notice type="success">{saved}</Notice></div>}
      <UserEditor asPage userId={id} roles={roles} warehouses={access.warehouses || []} onClose={() => navigate('/users')} onChanged={() => {}} />
    </Page>
  );
};

const UserManager = () => {
  const { can, warehouseId, user: me } = useAuth();
  const navigate = useNavigate();
  const [users, setUsers] = useState([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  const load = () => usersAPI.getAll(search ? { search } : {}).then(r => setUsers(r.data)).catch(e => setError(errMsg(e)));
  useEffect(() => { load(); }, [warehouseId]);
  const shown = users.filter(u => !search || [u.name, u.email, u.phone, u.username].some(v => v?.toLowerCase().includes(search.toLowerCase())));

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 18, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative' }}>
          <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
          <input data-tour="users-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, email, phone..."
            style={{ ...inputStyle, paddingLeft: 40, width: 300 }} />
        </div>
        {can('user.create') && <Button data-tour="users-add" onClick={() => navigate('/users/new')}><UserPlus size={16} /> Add user</Button>}
      </div>
      {error && <div style={{ marginBottom: 12 }}><Notice type="error">{error}</Notice></div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: 18 }}>
        {shown.map(u => (
          <div key={u.id} style={{ ...card, opacity: u.isActive ? 1 : 0.6, cursor: 'pointer' }} onClick={() => navigate(`/users/${u.id}`)}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <div style={{ width: 48, height: 48, borderRadius: 14, background: 'var(--bg-body)', color: 'var(--theme-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 20 }}>
                  {u.name?.charAt(0)}
                </div>
                <div>
                  <div style={{ fontWeight: 900, fontSize: 16, color: 'var(--text-main)' }}>{u.name}{u.id === me?.id && ' (you)'}</div>
                  <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                    {u.isOwner && <Badge bg="#fef3c7" color="#b45309">Owner</Badge>}
                    {!u.isActive && <Badge bg="#fee2e2" color="#b91c1c">Inactive</Badge>}
                    {u.isLocked && <Badge bg="#fee2e2" color="#b91c1c"><Lock size={10} /> Locked</Badge>}
                    {u.mustChangePassword && <Badge bg="#fffbeb" color="#b45309"><KeyRound size={10} /> Temp password</Badge>}
                  </div>
                </div>
              </div>
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 3, marginBottom: 12 }}>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Mail size={13} /> {u.email}</span>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Phone size={13} /> {u.phone}</span>
              {u.username && <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><AtSign size={13} /> {u.username}</span>}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {u.WarehouseRoles.map(a => (
                <Badge key={a.id} bg="rgba(var(--theme-primary-rgb),0.1)" color="var(--theme-primary)">
                  {a.Role?.name} · {a.Warehouse ? a.Warehouse.code : 'All'}
                </Badge>
              ))}
            </div>
          </div>
        ))}
        {!shown.length && <div style={{ color: 'var(--text-muted)', fontWeight: 700 }}>No users in this view.</div>}
      </div>

    </>
  );
};

export default UserManager;
