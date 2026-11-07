// Pieces shared by the user list and the user editor.
import React from 'react';
import { Button, Modal, Notice, inputStyle } from '../ui';

export const AssignmentsEditor = ({ value, onChange, roles, warehouses, disabled }) => {
  const update = (i, patch) => onChange(value.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {value.map((a, i) => {
        const role = roles.find(r => r.id === a.roleId);
        const global = role?.scope === 'global';
        return (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8 }}>
            <select disabled={disabled} style={inputStyle} value={a.roleId}
              onChange={e => {
                const r = roles.find(x => x.id === e.target.value);
                update(i, { roleId: e.target.value, warehouseId: r?.scope === 'global' ? null : (a.warehouseId || warehouses[0]?.id || null) });
              }}>
              <option value="">— role —</option>
              {roles.filter(r => r.isActive && r.code !== 'owner').map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <select disabled={disabled || global} style={inputStyle} value={global ? '' : (a.warehouseId || '')}
              onChange={e => update(i, { warehouseId: e.target.value || null })}>
              {global ? <option value="">All warehouses</option> : <option value="">— warehouse —</option>}
              {!global && warehouses.map(w => <option key={w.id} value={w.id}>{w.name} ({w.code})</option>)}
            </select>
            <Button type="button" variant="ghost" disabled={disabled} onClick={() => onChange(value.filter((_, j) => j !== i))}>Remove</Button>
          </div>
        );
      })}
      <div>
        <Button type="button" variant="ghost" disabled={disabled}
          onClick={() => onChange([...value, { roleId: '', warehouseId: warehouses[0]?.id || null }])}>+ Add role</Button>
      </div>
    </div>
  );
};

export const TempPasswordModal = ({ data, onClose }) => (
  <Modal open={!!data} onClose={onClose} title="Temporary password" width={420}>
    {data && (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Notice type="warn">Give this password to {data.name}. It is shown only once. They must change it at first login.</Notice>
        <div style={{ fontFamily: 'monospace', fontSize: 26, fontWeight: 900, textAlign: 'center', padding: 16, background: 'var(--bg-body)', borderRadius: 12, letterSpacing: 2 }}>
          {data.password}
        </div>
        <Button onClick={() => { navigator.clipboard?.writeText(data.password); }} variant="ghost" style={{ justifyContent: 'center' }}>Copy</Button>
        <Button onClick={onClose} style={{ justifyContent: 'center' }}>Done</Button>
      </div>
    )}
  </Modal>
);
