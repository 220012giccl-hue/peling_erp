// Business settings > Website & login page: logo, tagline, about, products, branches, contacts.
// Saved as the setting "site.public" (Owner / settings.manage) and shown on the public landing and login pages.
import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Upload, ExternalLink } from 'lucide-react';
import { erp } from '../../api';
import { Button, Field, Notice, inputStyle, card, errMsg } from '../ui';
import { loadBrand, DEFAULT_BRAND } from '../../utils/brand';

const EMPTY = { tagline: '', about: '', brandColor: DEFAULT_BRAND, email: '', products: [], features: [], branches: [], socials: {} };
const SOCIAL_FIELDS = [
  ['facebook', 'Facebook link'], ['instagram', 'Instagram link'], ['youtube', 'YouTube link'],
  ['tiktok', 'TikTok link'], ['website', 'Website link'], ['whatsapp', 'WhatsApp number'],
];
const small = { ...inputStyle, padding: '8px 10px' };
const rowBox = { border: '1px solid var(--border-main)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 };

// Shrinks the picture (longest side 600 px) so the logo stays small and loads fast.
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { reject(new Error('Choose a PNG, JPG or WebP picture')); return; }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 600 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      let out = canvas.toDataURL('image/webp', 0.9);
      if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/png');
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This picture could not be read')); };
    img.src = url;
  });
}

const SiteSettings = ({ editable }) => {
  const [site, setSite] = useState(null);
  const [logoUrl, setLogoUrl] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    loadBrand(true).then(b => { setSite({ ...EMPTY, ...(b.site || {}), socials: { ...(b.site?.socials || {}) } }); setLogoUrl(b.logoUrl || null); });
  }, []);
  if (!site) return null;

  const set = (patch) => setSite(s => ({ ...s, ...patch }));
  const setProduct = (i, patch) => set({ products: site.products.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const setFeature = (i, patch) => set({ features: site.features.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const setBranch = (i, patch) => set({ branches: site.branches.map((b, j) => (j === i ? { ...b, ...patch } : b)) });
  const setContact = (bi, ci, patch) => setBranch(bi, { contacts: site.branches[bi].contacts.map((c, j) => (j === ci ? { ...c, ...patch } : c)) });

  const run = async (fn, text) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ type: 'success', text }); loadBrand(true); } catch (e) { setMsg({ type: 'error', text: e.message && !e.response ? e.message : errMsg(e) }); } finally { setBusy(false); }
  };
  const upload = (file) => run(async () => {
    const dataUrl = await shrinkImage(file);
    const r = await erp.put('/business/logo', { dataUrl });
    setLogoUrl(r.data.logoUrl);
  }, 'Logo saved. It now shows on the website, login page and printed invoices.');
  const save = () => run(() => erp.put('/business/settings', { values: { 'site.public': {
    ...site,
    products: site.products.filter(p => p.name.trim()),
    features: (site.features || []).filter(f => f.name.trim()),
    branches: site.branches.filter(b => b.name.trim()).map(b => ({ ...b, contacts: (b.contacts || []).filter(c => c.phone.trim()) })),
  } } }), 'Website saved');

  return (
    <div data-tour="set-site" style={{ ...card, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <b>Website & login page</b>
        <a href="/" target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontWeight: 700, fontSize: 13, color: 'var(--theme-primary)' }}>Open public page <ExternalLink size={14} /></a>
      </div>
      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Shown to everyone who opens the website, before sign in. The business name, phone and address come from the business profile.</div>
      {msg && <Notice type={msg.type}>{msg.text}</Notice>}

      <Field label="Logo">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ width: 84, height: 84, borderRadius: 14, border: '1px solid var(--border-main)', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
            {logoUrl ? <img src={logoUrl} alt="Logo" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} /> : <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>No logo</span>}
          </div>
          {editable && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input ref={fileRef} data-testid="logo-file" type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }}
                onChange={e => { const f = e.target.files[0]; e.target.value = ''; if (f) upload(f); }} />
              <Button disabled={busy} onClick={() => fileRef.current.click()}><Upload size={15} /> {logoUrl ? 'Change logo' : 'Upload logo'}</Button>
              {logoUrl && <Button variant="ghost" disabled={busy} onClick={() => run(async () => { await erp.delete('/business/logo'); setLogoUrl(null); }, 'Logo removed')}><Trash2 size={15} /> Remove</Button>}
            </div>
          )}
        </div>
      </Field>

      <Field label="Tagline" hint="One line under the name, e.g. Your entire interior, in one place">
        <input disabled={!editable} style={inputStyle} maxLength={120} value={site.tagline} onChange={e => set({ tagline: e.target.value })} />
      </Field>
      <Field label="About the business">
        <textarea disabled={!editable} rows={3} maxLength={600} style={{ ...inputStyle, resize: 'vertical' }} value={site.about} onChange={e => set({ about: e.target.value })} />
      </Field>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 10 }}>
        <Field label="Public email"><input disabled={!editable} style={inputStyle} value={site.email} onChange={e => set({ email: e.target.value })} /></Field>
        <Field label="Brand colour">
          <input disabled={!editable} type="color" style={{ ...inputStyle, padding: 4, height: 44 }} value={site.brandColor || DEFAULT_BRAND} onChange={e => set({ brandColor: e.target.value })} />
        </Field>
      </div>

      <b style={{ fontSize: 14 }}>Products</b>
      {site.products.map((p, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr auto', gap: 8 }}>
          <input disabled={!editable} style={small} placeholder="Product name" maxLength={80} value={p.name} onChange={e => setProduct(i, { name: e.target.value })} />
          <input disabled={!editable} style={small} placeholder="Short description" maxLength={240} value={p.text} onChange={e => setProduct(i, { text: e.target.value })} />
          {editable && <Button variant="ghost" aria-label="Remove product" onClick={() => set({ products: site.products.filter((_, j) => j !== i) })}><Trash2 size={15} /></Button>}
        </div>
      ))}
      {editable && site.products.length < 24 && <Button variant="ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set({ products: [...site.products, { name: '', text: '' }] })}><Plus size={15} /> Add product</Button>}

      <b style={{ fontSize: 14 }}>Why choose us (highlights)</b>
      {(site.features || []).map((f, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr auto', gap: 8 }}>
          <input disabled={!editable} style={small} placeholder="Title, e.g. Waterproof" maxLength={60} value={f.name} onChange={e => setFeature(i, { name: e.target.value })} />
          <input disabled={!editable} style={small} placeholder="Short text" maxLength={160} value={f.text} onChange={e => setFeature(i, { text: e.target.value })} />
          {editable && <Button variant="ghost" aria-label="Remove highlight" onClick={() => set({ features: site.features.filter((_, j) => j !== i) })}><Trash2 size={15} /></Button>}
        </div>
      ))}
      {editable && (site.features || []).length < 8 && <Button variant="ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set({ features: [...(site.features || []), { name: '', text: '' }] })}><Plus size={15} /> Add highlight</Button>}

      <b style={{ fontSize: 14 }}>Branches</b>
      {site.branches.map((b, i) => (
        <div key={i} style={rowBox}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
            <input disabled={!editable} style={small} placeholder="Branch name, e.g. Lahore Branch" maxLength={80} value={b.name} onChange={e => setBranch(i, { name: e.target.value })} />
            {editable && <Button variant="ghost" aria-label="Remove branch" onClick={() => set({ branches: site.branches.filter((_, j) => j !== i) })}><Trash2 size={15} /></Button>}
          </div>
          <input disabled={!editable} style={small} placeholder="Address" maxLength={240} value={b.address} onChange={e => setBranch(i, { address: e.target.value })} />
          {(b.contacts || []).map((ct, j) => (
            <div key={j} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 8 }}>
              <input disabled={!editable} style={small} placeholder="Contact name" maxLength={80} value={ct.name} onChange={e => setContact(i, j, { name: e.target.value })} />
              <input disabled={!editable} style={small} placeholder="Phone, e.g. 0323-4040070" maxLength={30} value={ct.phone} onChange={e => setContact(i, j, { phone: e.target.value })} />
              {editable && <Button variant="ghost" aria-label="Remove contact" onClick={() => setBranch(i, { contacts: b.contacts.filter((_, k) => k !== j) })}><Trash2 size={15} /></Button>}
            </div>
          ))}
          {editable && (b.contacts || []).length < 6 && <Button variant="ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setBranch(i, { contacts: [...(b.contacts || []), { name: '', phone: '' }] })}><Plus size={15} /> Add contact</Button>}
        </div>
      ))}
      {editable && site.branches.length < 10 && <Button variant="ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set({ branches: [...site.branches, { name: '', address: '', contacts: [{ name: '', phone: '' }] }] })}><Plus size={15} /> Add branch</Button>}

      <b style={{ fontSize: 14 }}>Social links</b>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
        {SOCIAL_FIELDS.map(([k, label]) => (
          <Field key={k} label={label}>
            <input disabled={!editable} style={small} placeholder={k === 'whatsapp' ? '03xxxxxxxxx' : 'https://...'} value={site.socials[k] || ''} onChange={e => set({ socials: { ...site.socials, [k]: e.target.value } })} />
          </Field>
        ))}
      </div>

      {editable && <Button disabled={busy} onClick={save}>Save website</Button>}
    </div>
  );
};

export default SiteSettings;
