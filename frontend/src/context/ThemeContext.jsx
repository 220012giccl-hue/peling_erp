// Appearance: light / dark / system mode + an accent colour, applied as CSS variables.
// Stored per browser (erp_mode, erp_accent). Old `erp_theme` values are migrated.
import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';

const ThemeContext = createContext();
export const useTheme = () => useContext(ThemeContext);

export const accents = {
  blue: { name: 'Blue', primary: '#2563eb', hover: '#1d4ed8', rgb: '37, 99, 235', dark: { primary: '#60a5fa', hover: '#93c5fd', rgb: '96, 165, 250' } },
  green: { name: 'Green', primary: '#16a34a', hover: '#15803d', rgb: '22, 163, 74', dark: { primary: '#4ade80', hover: '#86efac', rgb: '74, 222, 128' } },
  teal: { name: 'Teal', primary: '#0d9488', hover: '#0f766e', rgb: '13, 148, 136', dark: { primary: '#2dd4bf', hover: '#5eead4', rgb: '45, 212, 191' } },
  purple: { name: 'Purple', primary: '#7c3aed', hover: '#6d28d9', rgb: '124, 58, 237', dark: { primary: '#a78bfa', hover: '#c4b5fd', rgb: '167, 139, 250' } },
  orange: { name: 'Orange', primary: '#ea580c', hover: '#c2410c', rgb: '234, 88, 12', dark: { primary: '#fb923c', hover: '#fdba74', rgb: '251, 146, 60' } },
  gold: { name: 'Gold', primary: '#ca8a04', hover: '#a16207', rgb: '202, 138, 4', dark: { primary: '#facc15', hover: '#fde047', rgb: '250, 204, 21' } },
  rose: { name: 'Rose', primary: '#e11d48', hover: '#be123c', rgb: '225, 29, 72', dark: { primary: '#fb7185', hover: '#fda4af', rgb: '251, 113, 133' } },
};

const SURFACES = {
  light: { bgBody: '#f6f7fb', bgSurface: '#ffffff', bgHover: '#f1f5f9', textMain: '#0f172a', textMuted: '#64748b', borderMain: '#e2e8f0', shadow: '0 8px 32px rgba(15,23,42,0.06)' },
  dark: { bgBody: '#0b1220', bgSurface: '#151e2f', bgHover: '#1f2a3d', textMain: '#f1f5f9', textMuted: '#94a3b8', borderMain: '#283447', shadow: '0 8px 32px rgba(0,0,0,0.45)' },
};

const LEGACY = { blue: ['light', 'blue'], blueDark: ['dark', 'blue'], gold: ['dark', 'gold'], green: ['light', 'green'], purple: ['dark', 'purple'], cream: ['light', 'orange'], black: ['dark', 'blue'] };

export const ThemeProvider = ({ children }) => {
  const [mode, setMode] = useState(() => {
    const saved = localStorage.getItem('erp_mode');
    if (saved) return saved;
    const old = localStorage.getItem('erp_theme');
    return old && LEGACY[old] ? LEGACY[old][0] : 'light';
  });
  const [accent, setAccent] = useState(() => {
    const saved = localStorage.getItem('erp_accent');
    if (saved && accents[saved]) return saved;
    const old = localStorage.getItem('erp_theme');
    return old && LEGACY[old] ? LEGACY[old][1] : 'blue';
  });
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches || false);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return undefined;
    const fn = (e) => setSystemDark(e.matches);
    mq.addEventListener ? mq.addEventListener('change', fn) : mq.addListener(fn);
    return () => (mq.removeEventListener ? mq.removeEventListener('change', fn) : mq.removeListener(fn));
  }, []);

  const isDark = mode === 'dark' || (mode === 'system' && systemDark);

  useEffect(() => {
    localStorage.setItem('erp_mode', mode);
    localStorage.setItem('erp_accent', accent);
    const a = accents[accent] || accents.blue;
    const p = isDark ? a.dark : a;
    const s = isDark ? SURFACES.dark : SURFACES.light;
    const root = document.documentElement;
    root.setAttribute('data-theme', isDark ? 'dark' : 'light');
    root.style.colorScheme = isDark ? 'dark' : 'light';
    const vars = {
      '--theme-primary': p.primary, '--theme-hover': p.hover, '--theme-primary-rgb': p.rgb,
      '--theme-100': isDark ? `rgba(${p.rgb}, 0.18)` : `rgba(${a.rgb}, 0.12)`, '--theme-500': p.primary, '--theme-600': p.hover, '--theme-700': a.hover,
      '--bg-body': s.bgBody, '--bg-surface': s.bgSurface, '--bg-hover': s.bgHover, '--text-main': s.textMain, '--text-muted': s.textMuted,
      '--border-main': s.borderMain, '--shadow-card': s.shadow,
      '--btn-bg': isDark ? '#f1f5f9' : '#0f172a', '--btn-text': isDark ? '#0f172a' : '#ffffff',
    };
    Object.entries(vars).forEach(([k, v]) => root.style.setProperty(k, v));
    document.body.style.backgroundColor = s.bgBody;
    document.body.style.color = s.textMain;
  }, [mode, accent, isDark]);

  // Kept for older components that still read themeName/themes.
  const themes = useMemo(() => Object.fromEntries(Object.entries(accents).map(([k, v]) => [k, { name: v.name, primary: v.primary }])), []);

  return (
    <ThemeContext.Provider value={{ mode, setMode, accent, setAccent, accents, isDark, themeName: accent, setThemeName: setAccent, themes }}>
      {children}
    </ThemeContext.Provider>
  );
};
