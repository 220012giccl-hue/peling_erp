import React, { useState, useEffect } from 'react';
import { 
  User, Shield, Mail, Phone, Plus, Search, MoreVertical, 
  ShieldCheck, UserPlus, Trash2, X, ToggleLeft, ToggleRight,
  Activity, Settings, ChevronRight, Clock, AlertCircle, CheckCircle
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { adminAPI } from '../api';
import { useAuth } from '../context/AuthContext';
import UserManager from '../components/users/UserManager';

const TABS = ['Users', 'Audit Log', 'System Settings'];

const Users = () => {
  const [activeTab, setActiveTab] = useState('Users');
  const { can } = useAuth();
  const tabs = TABS.filter(t => t === 'Users' || (t === 'Audit Log' ? can('audit.view') : can('settings.manage')));

  // Audit log state
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditPage, setAuditPage] = useState(1);
  const [auditSearch, setAuditSearch] = useState('');

  // Settings state
  const [settings, setSettings] = useState({ storeName: '', currency: 'USD', taxRate: '', geofenceRadius: '', shiftStart: '', shiftEnd: '' });
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  useEffect(() => {
    if (activeTab === 'Audit Log' && auditLogs.length === 0) fetchAuditLogs();
    if (activeTab === 'System Settings' && !settingsLoaded) fetchSettings();
  }, [activeTab]);

  const fetchAuditLogs = async () => {
    setAuditLoading(true);
    try {
      const res = await adminAPI.getAuditLogs({ page: auditPage, limit: 50 });
      setAuditLogs(res.data?.logs || res.data || []);
    } catch (err) { console.error(err); }
    finally { setAuditLoading(false); }
  };

  const fetchSettings = async () => {
    try {
      const res = await adminAPI.getSettings();
      if (res.data) setSettings(s => ({ ...s, ...res.data }));
      setSettingsLoaded(true);
    } catch (err) { console.error(err); }
  };

  const handleSaveSettings = async () => {
    setSettingsSaving(true);
    try {
      await adminAPI.updateSettings(settings);
      alert('Settings saved successfully!');
    } catch (err) { alert(err.response?.data?.message || 'Failed to save settings'); }
    finally { setSettingsSaving(false); }
  };

  const ACTION_COLOR = {
    POST:   { bg: '#dcfce7', color: '#16a34a' },
    PUT:    { bg: '#dbeafe', color: '#2563eb' },
    DELETE: { bg: '#fee2e2', color: '#ef4444' },
    GET:    { bg: '#f1f5f9', color: 'var(--text-muted)' },
  };

  const filteredLogs = auditLogs.filter(l =>
    l.endpoint?.toLowerCase().includes(auditSearch.toLowerCase()) ||
    l.User?.name?.toLowerCase().includes(auditSearch.toLowerCase()) ||
    l.action?.toLowerCase().includes(auditSearch.toLowerCase())
  );

  return (
    <div style={{ padding: 40, minHeight: '100vh', background: 'var(--bg-body)', fontFamily: "'Outfit', sans-serif" }}>
      <header style={{ marginBottom: 32 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
          <div>
            <h1 style={{ fontSize: 32, fontWeight: 900, color: 'var(--text-main)' }}>System Access Control</h1>
            <p style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Users, their login, warehouses and roles. Warehouse heads see their own staff.</p>
          </div>
          {activeTab === 'Audit Log' && (
            <div style={{ position: 'relative' }}>
              <Search size={18} style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
              <input value={auditSearch} onChange={e => setAuditSearch(e.target.value)} placeholder="Filter logs..."
                style={{ padding: '12px 12px 12px 44px', borderRadius: 14, border: '1px solid var(--border-main)', width: 300, fontWeight: 600 }} />
            </div>
          )}
        </div>

        {/* Tab Bar */}
        <div data-tour="users-tabs" style={{ display: 'flex', gap: 4, background: 'var(--bg-surface)', borderRadius: 16, padding: 6, width: 'fit-content', border: '1px solid var(--border-main)' }}>
          {tabs.map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              style={{ padding: '10px 20px', borderRadius: 12, border: 'none', cursor: 'pointer', fontWeight: 800, fontSize: 14, transition: 'all 0.2s',
                background: activeTab === tab ? '#0f172a' : 'transparent',
                color: activeTab === tab ? 'white' : '#64748b' }}>
              {tab === 'Users' && <User size={14} style={{ display: 'inline', marginRight: 8 }} />}
              {tab === 'Audit Log' && <Activity size={14} style={{ display: 'inline', marginRight: 8 }} />}
              {tab === 'System Settings' && <Settings size={14} style={{ display: 'inline', marginRight: 8 }} />}
              {tab}
            </button>
          ))}
        </div>
      </header>

      {/* USERS TAB */}
      {activeTab === 'Users' && <UserManager />}

      {/* AUDIT LOG TAB */}
      {activeTab === 'Audit Log' && (
        <div style={{ background: 'var(--bg-surface)', borderRadius: 24, overflow: 'hidden', border: '1px solid var(--border-main)' }}>
          {auditLoading ? (
            <div style={{ padding: 60, textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>Loading audit trail...</div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: 'var(--bg-body)', borderBottom: '1px solid #f1f5f9' }}>
                  {['Time', 'User', 'Action', 'Endpoint', 'Status', 'IP'].map(h => (
                    <th key={h} style={{ padding: '18px 20px', fontSize: 11, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', textAlign: 'left' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredLogs.length === 0 && (
                  <tr><td colSpan={6} style={{ padding: 60, textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>No audit records found</td></tr>
                )}
                {filteredLogs.map((log, idx) => {
                  const ac = ACTION_COLOR[log.method] || ACTION_COLOR.GET;
                  return (
                    <tr key={idx} style={{ borderBottom: '1px solid #f8fafc' }}>
                      <td style={{ padding: '12px 20px', fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>
                        <div>{new Date(log.createdAt).toLocaleDateString()}</div>
                        <div style={{ color: 'var(--text-muted)' }}>{new Date(log.createdAt).toLocaleTimeString()}</div>
                      </td>
                      <td style={{ padding: '12px 20px' }}>
                        <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--text-main)' }}>{log.User?.name || 'System'}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>{log.User?.role}</div>
                      </td>
                      <td style={{ padding: '12px 20px' }}>
                        <span style={{ padding: '4px 10px', borderRadius: 8, background: ac.bg, color: ac.color, fontSize: 11, fontWeight: 800 }}>
                          {log.method || log.action}
                        </span>
                      </td>
                      <td style={{ padding: '12px 20px', fontSize: 12, color: 'var(--text-main)', fontWeight: 600, fontFamily: 'monospace' }}>
                        {log.endpoint || log.resource}
                      </td>
                      <td style={{ padding: '12px 20px' }}>
                        <span style={{ padding: '4px 8px', borderRadius: 6, fontSize: 11, fontWeight: 800,
                          background: log.statusCode >= 400 ? '#fee2e2' : '#dcfce7',
                          color: log.statusCode >= 400 ? '#ef4444' : '#16a34a' }}>
                          {log.statusCode || 200}
                        </span>
                      </td>
                      <td style={{ padding: '12px 20px', fontSize: 12, color: 'var(--text-muted)', fontWeight: 600, fontFamily: 'monospace' }}>
                        {log.ipAddress || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* SYSTEM SETTINGS TAB */}
      {activeTab === 'System Settings' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
          {[
            { section: 'Business Identity', fields: [
              { label: 'BUSINESS NAME', key: 'storeName', placeholder: 'Business name' },
              { label: 'CURRENCY CODE', key: 'currency', placeholder: 'USD' },
              { label: 'TAX RATE (%)', key: 'taxRate', placeholder: '8', type: 'number' },
            ]},
            { section: 'Attendance & HR', fields: [
              { label: 'SHIFT START TIME', key: 'shiftStart', placeholder: '09:00', type: 'time' },
              { label: 'SHIFT END TIME', key: 'shiftEnd', placeholder: '18:00', type: 'time' },
              { label: 'GEOFENCE RADIUS (metres)', key: 'geofenceRadius', placeholder: '500', type: 'number' },
            ]},
          ].map(({ section, fields }) => (
            <div key={section} style={{ background: 'var(--bg-surface)', borderRadius: 24, padding: 32, border: '1px solid var(--border-main)' }}>
              <h2 style={{ fontSize: 18, fontWeight: 900, color: 'var(--text-main)', marginBottom: 24 }}>{section}</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                {fields.map(f => (
                  <div key={f.key}>
                    <label style={{ display: 'block', fontSize: 12, fontWeight: 800, color: 'var(--text-muted)', marginBottom: 8 }}>{f.label}</label>
                    <input type={f.type || 'text'} value={settings[f.key] || ''} onChange={e => setSettings({...settings, [f.key]: e.target.value})}
                      placeholder={f.placeholder}
                      style={{ width: '100%', padding: '13px 16px', borderRadius: 12, border: '1px solid var(--border-main)', fontWeight: 600, fontSize: 14 }} />
                  </div>
                ))}
              </div>
            </div>
          ))}
          <div style={{ gridColumn: '1/-1' }}>
            <button onClick={handleSaveSettings} disabled={settingsSaving}
              style={{ padding: '18px 48px', borderRadius: 16, background: '#0f172a', color: 'white', border: 'none', fontWeight: 900, fontSize: 16, cursor: 'pointer' }}>
              {settingsSaving ? 'Saving...' : '💾 Save All Settings'}
            </button>
          </div>
        </div>
      )}

    </div>
  );
};

export default Users;
