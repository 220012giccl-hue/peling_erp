// Appearance panel: light / dark / system mode and the accent colour.
import React from 'react';
import { Sun, Moon, Monitor, Check } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { Modal } from './ui';

const Appearance = ({ open, onClose }) => {
  const { mode, setMode, accent, setAccent, accents, isDark } = useTheme();
  const modes = [['light', 'Light', <Sun size={18} />], ['dark', 'Dark', <Moon size={18} />], ['system', 'System', <Monitor size={18} />]];
  return (
    <Modal open={open} onClose={onClose} title="Appearance" width={460}>
      <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 8 }}>Mode</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 20 }}>
        {modes.map(([key, label, icon]) => (
          <button key={key} onClick={() => setMode(key)} style={{
            padding: '12px 8px', borderRadius: 12, cursor: 'pointer', fontWeight: 800, fontSize: 13, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
            border: `2px solid ${mode === key ? 'var(--theme-primary)' : 'var(--border-main)'}`, background: mode === key ? 'var(--theme-100)' : 'var(--bg-surface)', color: 'var(--text-main)',
          }}>{icon}{label}{key === 'system' && <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>now {isDark && mode === 'system' ? 'dark' : mode === 'system' ? 'light' : ''}</span>}</button>
        ))}
      </div>
      <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 8 }}>Accent colour</div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {Object.entries(accents).map(([key, a]) => (
          <button key={key} title={a.name} onClick={() => setAccent(key)} style={{
            width: 40, height: 40, borderRadius: '50%', border: 'none', cursor: 'pointer', background: isDark ? a.dark.primary : a.primary,
            outline: accent === key ? `3px solid ${isDark ? a.dark.primary : a.primary}` : 'none', outlineOffset: 3, display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>{accent === key && <Check size={18} color={isDark ? '#0b1220' : '#fff'} />}</button>
        ))}
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600, marginTop: 16 }}>Saved on this device. Each user can pick their own.</div>
    </Modal>
  );
};

export default Appearance;
