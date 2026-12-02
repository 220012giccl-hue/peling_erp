// Business name, logo and public page content for the landing and login pages (GET /api/business/public).
import { useEffect, useState } from 'react';
import { erp } from '../api';

export const DEFAULT_BRAND = '#C9A227';

let cached = null;
export function loadBrand(force = false) {
  if (!cached || force) cached = erp.get('/business/public').then(r => r.data || {}).catch(() => ({})).then((b) => { applyHead(b); return b; });
  return cached;
}

// Browser tab: the business name and its logo as the icon.
function applyHead(b) {
  try {
    if (b.name) document.title = b.name;
    if (b.logoUrl) {
      for (const rel of ['icon', 'apple-touch-icon']) {
        let link = document.querySelector(`link[rel="${rel}"]`);
        if (!link) { link = document.createElement('link'); link.rel = rel; document.head.appendChild(link); }
        link.removeAttribute('type');
        link.href = b.logoUrl;
      }
    }
  } catch { /* ignore */ }
}

export function useBrand() {
  const [brand, setBrand] = useState(null);
  useEffect(() => { let on = true; loadBrand().then(b => { if (on) setBrand(b); }); return () => { on = false; }; }, []);
  return brand;
}

// '#C9A227' -> lighter / darker shades for gradients.
export function shade(hex, amount) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount))));
  const r = f(n >> 16), g = f((n >> 8) & 255), b = f(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

export function brandColors(brand) {
  const c = (brand && brand.site && brand.site.brandColor) || DEFAULT_BRAND;
  return { base: c, light: shade(c, 0.45), dark: shade(c, -0.35), gradient: `linear-gradient(135deg, ${shade(c, 0.45)} 0%, ${c} 45%, ${shade(c, -0.35)} 100%)` };
}

export const telHref = (phone) => `tel:${String(phone || '').replace(/[^0-9+]/g, '')}`;
// 03234040070 -> https://wa.me/923234040070
export const waHref = (phone) => {
  let d = String(phone || '').replace(/[^0-9]/g, '');
  if (d.startsWith('0')) d = `92${d.slice(1)}`;
  return `https://wa.me/${d}`;
};
