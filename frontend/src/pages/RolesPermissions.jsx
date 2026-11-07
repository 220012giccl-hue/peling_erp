import React, { useEffect, useMemo, useState } from 'react';
import { ShieldCheck, Copy, Plus, Lock, Save } from 'lucide-react';
import { rolesAPI, warehousesAPI } from '../api';
import { useAuth } from '../context/AuthContext';
import { Page, Button, Field, Badge, Modal, Notice, inputStyle, card, errMsg } from '../components/ui';

const MODULE_LABEL = {
  dashboard: 'Dashboard', warehouse: 'Warehouses', users: 'Users & roles', settings: 'Settings', catalog: 'Items & prices',
  sensitive: 'Cost & profit', stock: 'Stock', purchase: 'Purchases', sales: 'Sales', customers: 'Customers & receipts',
  transfer: 'Stock transfer', gatepass: 'Gate pass', cash: 'Cash & expenses', reports: 'Reports', control: 'Control', hr: 'HR',
};
const LEGACY = ['admin', 'manager', 'cashier', 'inventory', 'finance', 'hr', 'operations', 'expenses'];

const RolesPermissions = () => {
  const { can } = useAuth();
  const editable = can('role.manage');
  const [roles, setRoles] = useState([]);
  const [catalog, setCatalog] = useState({ modules: {}, limitKeys: [] });
  const [warehouses, setWarehouses] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [role, setRole] = useState(null);
  const [tab, setTab] = useState('rights');
  const [perms, setPerms] = useState(new Set());
  const [limits, setLimits] = useState([]);
  const [details, setDetails] = useState({});
  const [notice, setNotice] = useState(null);
  const [newRole, setNewRole] = useState(null); // { mode: 'new'|'clone', name, scope, rank }

  const loadRoles = () => rolesAPI.getAll().then(r => setRoles(r.data));
  useEffect(() => {
    loadRoles();
    rolesAPI.catalog().then(r => setCatalog(r.data));
    warehousesAPI.getAll().then(r => setWarehouses(r.data));
  }, []);

  const openRole = async (id) => {
    setSelectedId(id);
    setNotice(null);
    const r = await rolesAPI.get(id);
    setRole(r.data);
    setPerms(new Set(r.data.permissions));
    setLimits(r.data.RoleLimits.map(l => ({ limitKey: l.limitKey, warehouseId: l.warehouseId, value: String(Number(l.value)) })));
    setDetails({ name: r.data.name, description: r.data.description || '', rank: r.data.rank, legacyRole: r.data.legacyRole, isActive: r.data.isActive });
  };
  useEffect(() => { if (!selectedId && roles.length) openRole(roles[0].id); }, [roles]);

  const locked = !editable || role?.code === 'owner';
  const toggle = (code) => {
    if (locked) return;
    const next = new Set(perms);
    next.has(code) ? next.delete(code) : next.add(code);
    setPerms(next);
  };
  const toggleModule = (codes, on) => {
    if (locked) return;
    const next = new Set(perms);
    codes.forEach(c => (on ? next.add(c) : next.delete(c)));
    setPerms(next);
  };

  const dirtyRights = role && (perms.size !== role.permissions.length || role.permissions.some(c => !perms.has(c)));

  const run = async (fn, okText) => {
    setNotice(null);
    try {
      const r = await fn();
      if (r?.data?.id) {
        setRole(r.data);
        setPerms(new Set(r.data.permissions));
      }
      await loadRoles();
      setNotice({ type: 'success', text: okText });
    } catch (e) {
      setNotice({ type: 'error', text: errMsg(e) });
    }
  };

  const saveRights = () => run(() => rolesAPI.setPermissions(role.id, [...perms]), 'Rights saved. Users with this role get the change immediately.');
  const saveLimits = () => run(() => rolesAPI.setLimits(role.id, limits), 'Limits saved.');
  const saveDetails = () => run(() => rolesAPI.update(role.id, { ...details, rank: Number(details.rank) }), 'Role details saved.');

  const createRole = async (e) => {
    e.preventDefault();
    try {
      const r = newRole.mode === 'clone'
        ? await rolesAPI.clone(role.id, { name: newRole.name })
        : await rolesAPI.create({ name: newRole.name, scope: newRole.scope, rank: Number(newRole.rank), permissions: [] });
      setNewRole(null);
      await loadRoles();
      openRole(r.data.id);
    } catch (err) { setNotice({ type: 'error', text: errMsg(err) }); setNewRole(null); }
  };

  // Limits grid helpers: one row per (key, warehouse); NULL warehouse = common value.
  const limitValue = (key, wid) => limits.find(l => l.limitKey === key && (l.warehouseId || null) === wid)?.value ?? '';
  const setLimit = (key, wid, value) => {
    const rest = limits.filter(l => !(l.limitKey === key && (l.warehouseId || null) === wid));
    setLimits(value === '' ? rest : [...rest, { limitKey: key, warehouseId: wid, value }]);
  };
  const [limitWarehouse, setLimitWarehouse] = useState('');

  const modules = useMemo(() => Object.entries(catalog.modules), [catalog]);

  return (
    <Page title="Roles & Permissions" subtitle="Tick what each role can do. Changes apply to every user with that role."
      actions={editable && (
        <>
          <Button variant="ghost" disabled={!role} onClick={() => setNewRole({ mode: 'clone', name: `${role.name} (copy)` })}><Copy size={15} /> Clone role</Button>
          <Button onClick={() => setNewRole({ mode: 'new', name: '', scope: 'warehouse', rank: 20 })}><Plus size={15} /> New role</Button>
        </>
      )}>
      <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: 20, alignItems: 'start' }}>
        {/* Role list */}
        <div data-tour="roles-list" style={{ ...card, padding: 10 }}>
          {roles.map(r => (
            <button key={r.id} onClick={() => openRole(r.id)} style={{
              width: '100%', textAlign: 'left', padding: '10px 12px', borderRadius: 12, border: 'none', cursor: 'pointer', marginBottom: 2,
              background: selectedId === r.id ? 'rgba(var(--theme-primary-rgb),0.1)' : 'transparent', opacity: r.isActive ? 1 : 0.55,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 800, color: selectedId === r.id ? 'var(--theme-primary)' : 'var(--text-main)' }}>{r.name}</span>
                <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 700 }}>{r.userCount} users</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 700 }}>
                Level {r.rank} · {r.scope === 'global' ? 'All warehouses' : 'Per warehouse'}
              </div>
            </button>
          ))}
        </div>

        {/* Editor */}
        {role && (
          <div data-tour="roles-editor" style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ShieldCheck size={20} color="var(--theme-primary)" />
                  <h2 style={{ margin: 0, fontSize: 22, fontWeight: 900, color: 'var(--text-main)' }}>{role.name}</h2>
                  {role.isSystem && <Badge>System</Badge>}
                  {locked && <Badge bg="#fef3c7" color="#b45309"><Lock size={10} /> Read only</Badge>}
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600, marginTop: 4 }}>{role.description}</div>
              </div>
              <div style={{ display: 'flex', gap: 4, background: 'var(--bg-body)', borderRadius: 12, padding: 4 }}>
                {[['rights', `Rights (${perms.size})`], ['limits', 'Limits'], ['details', 'Details']].map(([k, l]) => (
                  <button key={k} onClick={() => setTab(k)} style={{ padding: '8px 14px', borderRadius: 10, border: 'none', cursor: 'pointer', fontWeight: 800, fontSize: 13,
                    background: tab === k ? '#0f172a' : 'transparent', color: tab === k ? 'white' : '#64748b' }}>{l}</button>
                ))}
              </div>
            </div>

            {notice && <div style={{ marginBottom: 14 }}><Notice type={notice.type}>{notice.text}</Notice></div>}

            {tab === 'rights' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14 }}>
                  {modules.map(([mod, items]) => {
                    const codes = items.map(p => p.code);
                    const onCount = codes.filter(c => perms.has(c)).length;
                    return (
                      <div key={mod} style={{ border: '1px solid var(--border-main)', borderRadius: 14, padding: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                          <span style={{ fontWeight: 900, fontSize: 14, color: 'var(--text-main)' }}>{MODULE_LABEL[mod] || mod}</span>
                          <label style={{ fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', display: 'flex', gap: 4, alignItems: 'center' }}>
                            <input type="checkbox" disabled={locked} checked={onCount === codes.length}
                              ref={el => { if (el) el.indeterminate = onCount > 0 && onCount < codes.length; }}
                              onChange={e => toggleModule(codes, e.target.checked)} /> All
                          </label>
                        </div>
                        {items.map(p => (
                          <label key={p.code} title={p.code} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '4px 0', fontSize: 13, fontWeight: 600,
                            color: p.isSensitive ? '#be123c' : 'var(--text-main)', cursor: locked ? 'default' : 'pointer' }}>
                            <input type="checkbox" disabled={locked} checked={perms.has(p.code)} onChange={() => toggle(p.code)} style={{ marginTop: 3 }} />
                            <span>{p.name}{p.isSensitive && ' ⚠'}</span>
                          </label>
                        ))}
                      </div>
                    );
                  })}
                </div>
                {!locked && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16, gap: 10 }}>
                    <Button variant="ghost" disabled={!dirtyRights} onClick={() => setPerms(new Set(role.permissions))}>Undo</Button>
                    <Button disabled={!dirtyRights} onClick={saveRights}><Save size={15} /> Save rights</Button>
                  </div>
                )}
              </>
            )}

            {tab === 'limits' && (
              <>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 12 }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-muted)' }}>Branch-specific value for:</span>
                  <select style={{ ...inputStyle, width: 260 }} value={limitWarehouse} onChange={e => setLimitWarehouse(e.target.value)}>
                    <option value="">— none —</option>
                    {warehouses.map(w => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
                  </select>
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                  <thead>
                    <tr style={{ textAlign: 'left', color: 'var(--text-muted)', fontSize: 11, textTransform: 'uppercase' }}>
                      <th style={{ padding: 8 }}>Limit</th><th style={{ padding: 8, width: 170 }}>All warehouses</th>
                      {limitWarehouse && <th style={{ padding: 8, width: 170 }}>{warehouses.find(w => w.id === limitWarehouse)?.code} only</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {catalog.limitKeys.map(k => (
                      <tr key={k.key} style={{ borderTop: '1px solid var(--border-main)' }}>
                        <td style={{ padding: 8, fontWeight: 700, color: 'var(--text-main)' }}>{k.name}</td>
                        <td style={{ padding: 8 }}>
                          <input type="number" min="0" disabled={locked} placeholder="no right" style={{ ...inputStyle, padding: '8px 10px' }}
                            value={limitValue(k.key, null)} onChange={e => setLimit(k.key, null, e.target.value)} />
                        </td>
                        {limitWarehouse && (
                          <td style={{ padding: 8 }}>
                            <input type="number" min="0" disabled={locked} placeholder="same as all" style={{ ...inputStyle, padding: '8px 10px' }}
                              value={limitValue(k.key, limitWarehouse)} onChange={e => setLimit(k.key, limitWarehouse, e.target.value)} />
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
                  Empty = this role cannot do it alone; it goes for approval. Branch values override the common value in that branch.
                </p>
                {!locked && <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button onClick={saveLimits}><Save size={15} /> Save limits</Button></div>}
              </>
            )}

            {tab === 'details' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 520 }}>
                <Field label="Name"><input disabled={locked} style={inputStyle} value={details.name} onChange={e => setDetails({ ...details, name: e.target.value })} /></Field>
                <Field label="Description"><input disabled={locked} style={inputStyle} value={details.description} onChange={e => setDetails({ ...details, description: e.target.value })} /></Field>
                <Field label="Level (rank)" hint="A user can only manage users with a lower level. Owner 100, Admin 90, Warehouse Manager 50.">
                  <input type="number" min="1" max="99" disabled={locked} style={inputStyle} value={details.rank} onChange={e => setDetails({ ...details, rank: e.target.value })} />
                </Field>
                <Field label="Old screens treat this role as" hint="Used by older pages until they move to rights">
                  <select disabled={locked} style={inputStyle} value={details.legacyRole} onChange={e => setDetails({ ...details, legacyRole: e.target.value })}>
                    {LEGACY.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                </Field>
                <label style={{ display: 'flex', gap: 8, fontWeight: 700, color: 'var(--text-main)' }}>
                  <input type="checkbox" disabled={locked} checked={!!details.isActive} onChange={e => setDetails({ ...details, isActive: e.target.checked })} /> Active
                </label>
                <div>Scope: <b>{role.scope === 'global' ? 'All warehouses' : 'Given per warehouse'}</b> · Code: <code>{role.code}</code></div>
                {!locked && <div><Button onClick={saveDetails}><Save size={15} /> Save details</Button></div>}
              </div>
            )}
          </div>
        )}
      </div>

      <Modal open={!!newRole} onClose={() => setNewRole(null)} title={newRole?.mode === 'clone' ? `Clone ${role?.name}` : 'New role'} width={440}>
        {newRole && (
          <form onSubmit={createRole} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Field label="Role name"><input required style={inputStyle} value={newRole.name} onChange={e => setNewRole({ ...newRole, name: e.target.value })} /></Field>
            {newRole.mode === 'new' && (
              <>
                <Field label="Scope">
                  <select style={inputStyle} value={newRole.scope} onChange={e => setNewRole({ ...newRole, scope: e.target.value })}>
                    <option value="warehouse">Given per warehouse</option>
                    <option value="global">All warehouses</option>
                  </select>
                </Field>
                <Field label="Level (rank)"><input type="number" min="1" max="89" style={inputStyle} value={newRole.rank} onChange={e => setNewRole({ ...newRole, rank: e.target.value })} /></Field>
              </>
            )}
            <Button type="submit">Create</Button>
          </form>
        )}
      </Modal>
    </Page>
  );
};

export default RolesPermissions;
