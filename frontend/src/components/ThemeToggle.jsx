// One click between light and dark (the Appearance panel still has System and the accent colour).
import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

export default function ThemeToggle({ compact = false }) {
  const { isDark, setMode } = useTheme();
  const label = isDark ? 'Switch to light mode' : 'Switch to dark mode';
  return (
    <button type="button" data-testid="theme-toggle" aria-label={label} title={label} onClick={() => setMode(isDark ? 'light' : 'dark')}
      style={{
        flex: 'none', width: compact ? 40 : 44, height: compact ? 40 : 'auto', minHeight: 40, borderRadius: compact ? 10 : 12,
        border: compact ? '1px solid var(--border-main)' : 'none', background: compact ? 'var(--bg-surface)' : 'var(--bg-body)',
        color: 'var(--theme-primary)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
      {isDark ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}
