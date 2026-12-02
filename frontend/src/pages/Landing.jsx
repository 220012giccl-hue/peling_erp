// Public landing page: the business's own name, logo, products, highlights, branches and contacts
// (Owner sets them in Business settings > Website & login page). Staff sign in and mark attendance here.
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Clock, Facebook, Globe, Instagram, Layers, LogIn, Mail, MapPin, Menu, MessageCircle, Music2, Phone, X, Youtube } from 'lucide-react';
import { useBrand, brandColors, telHref, waHref } from '../utils/brand';
import AttendanceKiosk from '../components/AttendanceKiosk';

const SOCIALS = [
  { key: 'facebook', label: 'Facebook', Icon: Facebook },
  { key: 'instagram', label: 'Instagram', Icon: Instagram },
  { key: 'youtube', label: 'YouTube', Icon: Youtube },
  { key: 'tiktok', label: 'TikTok', Icon: Music2 },
  { key: 'website', label: 'Website', Icon: Globe },
];
// "Your entire interior, in one place" -> ["Your entire interior,", "in one place"]: the end is shown in gold.
const splitTagline = (t) => {
  const i = t.lastIndexOf(',');
  if (i > 0 && i < t.length - 2) return [t.slice(0, i + 1), t.slice(i + 1).trim()];
  const w = t.split(/\s+/);
  return w.length > 3 ? [w.slice(0, -2).join(' '), w.slice(-2).join(' ')] : [t, ''];
};
const isMobile = (phone) => /^0?3\d{9}$|^\+?923\d{9}$/.test(String(phone).replace(/[^0-9+]/g, ''));

export const BrandMark = ({ brand, size = 44 }) => {
  const c = brandColors(brand);
  if (brand?.logoUrl) return <img src={brand.logoUrl} alt={brand.name} style={{ width: size, height: size, objectFit: 'contain' }} />;
  const initials = String(brand?.name || 'ERP').split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase();
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', background: c.gradient, color: '#1a1408', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: size * 0.38 }}>{initials}</div>
  );
};

const Landing = () => {
  const navigate = useNavigate();
  const brand = useBrand();
  const [menu, setMenu] = useState(false);
  const [attendance, setAttendance] = useState(false);
  if (!brand) return <div style={{ minHeight: '100vh', background: '#fff' }} />;

  const c = brandColors(brand);
  const site = brand.site || {};
  const name = brand.name || 'ERP';
  const products = site.products || [];
  const features = site.features || [];
  const branches = site.branches || [];
  const socials = site.socials || {};
  const email = site.email || brand.email;
  const contacts = branches.flatMap(b => b.contacts || []);
  const firstContact = contacts[0] || (brand.phone ? { phone: brand.phone } : null);
  const links = [
    products.length && { id: 'products', label: 'Products' },
    features.length && { id: 'why', label: 'Why us' },
    branches.length && { id: 'branches', label: 'Branches' },
    { id: 'contact', label: 'Contact' },
  ].filter(Boolean);
  const go = (id) => { setMenu(false); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }); };
  const signIn = () => navigate('/login');
  const openAttendance = () => { setMenu(false); setAttendance(true); };
  const socialLinks = SOCIALS.filter(s => socials[s.key]);

  return (
    <div className="gl" style={{ '--gold': c.base, '--gold-light': c.light, '--gold-dark': c.dark, '--gold-grad': c.gradient }}>
      <style>{CSS}</style>

      {(email || firstContact || socialLinks.length > 0) && (
        <div className="gl-top">
          <div className="gl-wrap gl-top-in">
            <div className="gl-top-info">
              {firstContact && <a href={telHref(firstContact.phone)}><Phone size={13} /> {firstContact.phone}</a>}
              {email && <a href={`mailto:${email}`}><Mail size={13} /> {email}</a>}
            </div>
            <div className="gl-top-soc">
              {socialLinks.map(({ key, label, Icon }) => <a key={key} href={socials[key]} target="_blank" rel="noopener noreferrer" aria-label={label} title={label}><Icon size={14} /></a>)}
            </div>
          </div>
        </div>
      )}

      <header className="gl-nav">
        <div className="gl-wrap gl-nav-in">
          <button className="gl-brand" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
            <BrandMark brand={brand} size={44} />
            <span>{name}</span>
          </button>
          <nav className={`gl-links ${menu ? 'open' : ''}`}>
            {links.map(l => <button key={l.id} onClick={() => go(l.id)}>{l.label}</button>)}
            <button className="gl-btn gl-btn-line gl-nav-cta" onClick={openAttendance}><Clock size={16} /> Attendance</button>
            <button className="gl-btn gl-btn-gold gl-nav-cta gl-nav-cta2" onClick={signIn}><LogIn size={16} /> Staff Sign In</button>
          </nav>
          <button className="gl-burger" aria-label="Menu" onClick={() => setMenu(m => !m)}>{menu ? <X size={22} /> : <Menu size={22} />}</button>
        </div>
      </header>

      <section className="gl-hero">
        <div className="gl-wrap gl-hero-in">
          <div className="gl-hero-text">
            <div className="gl-badge"><span className="gl-dot" /> {name}</div>
            {(() => {
              const [lead, gold] = splitTagline(site.tagline || 'Business management portal');
              return (
                <h1>
                  <span className="gl-h1-lead">{lead}</span>
                  {gold && (
                    <span className="gl-h1-gold">
                      {gold}
                      <svg viewBox="0 0 300 18" preserveAspectRatio="none" aria-hidden="true"><path d="M3 13 C 80 4, 200 2, 297 9" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" /></svg>
                    </span>
                  )}
                </h1>
              );
            })()}
            {site.about && <p className="gl-lead">{site.about}</p>}
            <div className="gl-cta">
              <button className="gl-btn gl-btn-gold" onClick={signIn}>Staff Sign In <ArrowRight size={17} /></button>
              <button className="gl-btn gl-btn-line" onClick={openAttendance}><Clock size={16} /> Attendance</button>
            </div>
            {branches.length > 0 && (
              <div className="gl-chips">{branches.map(b => <span key={b.name}><MapPin size={13} /> {b.name}</span>)}</div>
            )}
          </div>
          <div className="gl-hero-art">
            <div className="gl-flutes" aria-hidden="true" />
            <div className="gl-logo-card">
              <BrandMark brand={brand} size={190} />
              <b>{name}</b>
              {firstContact && <a href={telHref(firstContact.phone)}><Phone size={14} /> {firstContact.phone}</a>}
            </div>
          </div>
        </div>
        {(products.length > 0 || branches.length > 0) && (
          <div className="gl-wrap">
            <div className="gl-stats">
              {products.length > 0 && <div><b>{products.length}+</b><span>Product lines</span></div>}
              {branches.length > 0 && <div><b>{branches.length}</b><span>{branches.length === 1 ? 'Branch' : 'Branches'}</span></div>}
              {contacts.length > 0 && <div><b>{contacts.length}</b><span>Direct contacts</span></div>}
              <div><b>PK</b><span>Nationwide delivery</span></div>
            </div>
          </div>
        )}
      </section>

      {products.length > 0 && (
        <section id="products" className="gl-section">
          <div className="gl-wrap">
            <div className="gl-head">
              <div className="gl-eyebrow">What we supply</div>
              <h2>Our products</h2>
            </div>
            <div className="gl-grid">
              {products.map((p, i) => (
                <article key={i} className="gl-card">
                  <div className="gl-card-top"><span className="gl-icon"><Layers size={18} /></span><span className="gl-num">{String(i + 1).padStart(2, '0')}</span></div>
                  <h3>{p.name}</h3>
                  {p.text && <p>{p.text}</p>}
                </article>
              ))}
            </div>
          </div>
        </section>
      )}

      {features.length > 0 && (
        <section id="why" className="gl-section gl-section-alt">
          <div className="gl-wrap">
            <div className="gl-head">
              <div className="gl-eyebrow">Why choose us</div>
              <h2>Built to last, easy to install</h2>
            </div>
            <div className="gl-feats">
              {features.map((f, i) => (
                <div key={i} className="gl-feat">
                  <CheckCircle2 size={22} />
                  <div><b>{f.name}</b>{f.text && <p>{f.text}</p>}</div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {branches.length > 0 && (
        <section id="branches" className="gl-section">
          <div className="gl-wrap">
            <div className="gl-head">
              <div className="gl-eyebrow">Visit or call</div>
              <h2>Our branches</h2>
            </div>
            <div className="gl-grid gl-grid-branches">
              {branches.map((b, i) => (
                <article key={i} className="gl-card gl-branch">
                  <h3>{b.name}</h3>
                  {b.address && <p className="gl-addr"><MapPin size={16} /> <span>{b.address}</span></p>}
                  <div className="gl-contacts">
                    {(b.contacts || []).map((ct, j) => (
                      <div key={j} className="gl-contact">
                        <div>
                          {ct.name && <div className="gl-contact-name">{ct.name}</div>}
                          <a href={telHref(ct.phone)}>{ct.phone}</a>
                        </div>
                        <div className="gl-contact-acts">
                          <a href={telHref(ct.phone)} aria-label={`Call ${ct.phone}`}><Phone size={16} /></a>
                          {isMobile(ct.phone) && <a href={waHref(ct.phone)} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${ct.phone}`}><MessageCircle size={16} /></a>}
                        </div>
                      </div>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>
      )}

      <section id="contact" className="gl-section gl-section-alt">
        <div className="gl-wrap">
          <div className="gl-band">
            <div>
              <div className="gl-eyebrow">Get in touch</div>
              <h2>{name}</h2>
              <div className="gl-band-lines">
                {email && <a href={`mailto:${email}`}><Mail size={16} /> {email}</a>}
                {socials.whatsapp && <a href={waHref(socials.whatsapp)} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} /> WhatsApp {socials.whatsapp}</a>}
                {!branches.length && brand.phone && <a href={telHref(brand.phone)}><Phone size={16} /> {brand.phone}</a>}
                {!branches.length && brand.address && <span><MapPin size={16} /> {brand.address}</span>}
              </div>
              <div className="gl-socials">
                {socialLinks.map(({ key, label, Icon }) => (
                  <a key={key} href={socials[key]} target="_blank" rel="noopener noreferrer" aria-label={label} title={label}><Icon size={18} /></a>
                ))}
              </div>
            </div>
            <div className="gl-staff">
              <b>Staff portal</b>
              <p>Sales, stock, purchases and accounts for authorised staff. Mark your attendance with your own login.</p>
              <div className="gl-staff-acts">
                <button className="gl-btn gl-btn-gold" onClick={signIn}>Sign In <ArrowRight size={16} /></button>
                <button className="gl-btn gl-btn-line" onClick={openAttendance}><Clock size={16} /> Attendance</button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer className="gl-foot">
        <div className="gl-wrap gl-foot-in">
          <span>© {new Date().getFullYear()} {name}. All rights reserved.</span>
          <span>Access for authorised staff only.</span>
        </div>
      </footer>
      <AttendanceKiosk open={attendance} onClose={() => setAttendance(false)} />
    </div>
  );
};

const CSS = `
.gl { min-height: 100vh; background: #fff; color: #1f1b14; font-family: 'Outfit', sans-serif; }
.gl * { box-sizing: border-box; }
.gl a { color: inherit; text-decoration: none; }
.gl button { font-family: inherit; }
.gl-wrap { max-width: 1180px; margin: 0 auto; padding: 0 24px; }
.gl-top { background: #1f1c17; color: #d8d2c4; font-size: 13px; }
.gl-top-in { display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 38px; }
.gl-top-info { display: flex; gap: 22px; flex-wrap: wrap; }
.gl-top-info a, .gl-top-soc a { display: inline-flex; align-items: center; gap: 6px; }
.gl-top-info a:hover, .gl-top-soc a:hover { color: var(--gold-light); }
.gl-top-soc { display: flex; gap: 14px; }
.gl-nav { position: sticky; top: 0; z-index: 20; background: rgba(255,255,255,0.96); backdrop-filter: blur(10px); border-bottom: 1px solid #ece6d8; }
.gl-nav-in { display: flex; align-items: center; justify-content: space-between; height: 76px; gap: 16px; }
.gl-brand { display: flex; align-items: center; gap: 12px; background: none; border: 0; color: #1f1b14; cursor: pointer; font-size: 20px; font-weight: 800; letter-spacing: -0.01em; text-align: left; min-width: 0; padding: 0; }
.gl-brand span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gl-links { display: flex; align-items: center; gap: 4px; }
.gl-links > button:not(.gl-btn) { background: none; border: 0; color: #4a443a; font-size: 15px; font-weight: 600; padding: 10px 14px; border-radius: 10px; cursor: pointer; }
.gl-links > button:not(.gl-btn):hover { color: var(--gold-dark); background: #faf6ec; }
.gl-burger { display: none; background: #fff; border: 1px solid #e2dccd; color: #1f1b14; border-radius: 10px; padding: 8px; cursor: pointer; }
.gl-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 12px 22px; border-radius: 10px; font-weight: 700; font-size: 15px; cursor: pointer; border: 0; white-space: nowrap; transition: background .15s, border-color .15s, color .15s; }
.gl-btn-gold { background: var(--gold); color: #fff; box-shadow: 0 6px 16px -8px var(--gold-dark); }
.gl-btn-gold:hover { background: var(--gold-dark); }
.gl-btn-line { border: 1.5px solid #d9d1bf; color: #1f1b14; background: #fff; }
.gl-btn-line:hover { border-color: var(--gold); color: var(--gold-dark); }
.gl-nav-cta { padding: 10px 16px; margin-left: 8px; }
.gl-nav-cta2 { margin-left: 0; }
.gl-eyebrow { display: inline-block; font-size: 12px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; color: var(--gold-dark); margin-bottom: 12px; }
.gl-hero { background: linear-gradient(180deg, #faf7f0 0%, #fff 100%); border-bottom: 1px solid #f0ebdf; padding: 64px 0 40px; }
.gl-hero-in { display: grid; grid-template-columns: 1.2fr 0.8fr; gap: 48px; align-items: center; }
.gl-hero h1 { font-size: clamp(36px, 5vw, 62px); line-height: 1.06; font-weight: 800; letter-spacing: -0.03em; margin: 0 0 20px; color: #1a1610; }
.gl-h1-lead { display: block; }
.gl-h1-gold { position: relative; display: inline-block; padding-bottom: 6px; background: linear-gradient(100deg, var(--gold-dark) 0%, var(--gold) 55%, var(--gold-dark) 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
.gl-h1-gold svg { position: absolute; left: 0; right: 0; bottom: -6px; width: 100%; height: 16px; color: var(--gold); opacity: .55; }
.gl-badge { display: inline-flex; align-items: center; gap: 8px; padding: 7px 14px 7px 10px; border-radius: 999px; background: #fff; border: 1px solid #ece2c8; color: var(--gold-dark); font-size: 13px; font-weight: 800; letter-spacing: .04em; margin-bottom: 18px; box-shadow: 0 6px 18px -12px rgba(60,45,10,0.35); }
.gl-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--gold); box-shadow: 0 0 0 4px rgba(201,151,28,0.18); }
.gl-hero-art { position: relative; }
.gl-flutes { position: absolute; inset: -18px 6% -18px 6%; border-radius: 26px; background: repeating-linear-gradient(90deg, rgba(201,151,28,0.10) 0 10px, rgba(201,151,28,0.02) 10px 22px); -webkit-mask-image: linear-gradient(180deg, transparent, #000 18%, #000 82%, transparent); mask-image: linear-gradient(180deg, transparent, #000 18%, #000 82%, transparent); }
.gl-logo-card { position: relative; }
.gl-lead { font-size: 17px; line-height: 1.7; color: #5c5548; max-width: 600px; margin: 0 0 28px; }
.gl-cta { display: flex; flex-wrap: wrap; gap: 12px; }
.gl-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 24px; }
.gl-chips span { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; background: #fff; border: 1px solid #e8e1d0; color: #4a443a; font-size: 13px; font-weight: 600; }
.gl-chips svg { color: var(--gold-dark); }
.gl-hero-art { display: flex; justify-content: center; }
.gl-logo-card { width: 100%; max-width: 340px; display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 34px 24px; background: #fff; border: 1px solid #ece6d8; border-radius: 20px; box-shadow: 0 24px 50px -30px rgba(60,45,10,0.35); text-align: center; }
.gl-logo-card b { font-size: 20px; color: #1a1610; }
.gl-logo-card a { display: inline-flex; align-items: center; gap: 6px; color: var(--gold-dark); font-weight: 700; }
.gl-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-top: 44px; }
.gl-stats div { background: #fff; border: 1px solid #ece6d8; border-radius: 14px; padding: 16px 18px; }
.gl-stats b { display: block; font-size: 24px; font-weight: 800; color: var(--gold-dark); }
.gl-stats span { font-size: 13px; color: #6b6457; font-weight: 600; }
.gl-section { padding: 76px 0; background: #fff; }
.gl-section-alt { background: #faf7f0; border-top: 1px solid #f0ebdf; border-bottom: 1px solid #f0ebdf; }
.gl-head { margin-bottom: 32px; }
.gl-head h2, .gl-band h2 { font-size: clamp(26px, 3.2vw, 36px); font-weight: 800; letter-spacing: -0.02em; margin: 0; color: #1a1610; }
.gl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 16px; }
.gl-grid-branches { grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); }
.gl-card { background: #fff; border: 1px solid #ece6d8; border-radius: 16px; padding: 22px; transition: border-color .2s, box-shadow .2s; }
.gl-card:hover { border-color: var(--gold-light); box-shadow: 0 14px 30px -22px rgba(60,45,10,0.4); }
.gl-card-top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
.gl-icon { width: 38px; height: 38px; border-radius: 10px; display: flex; align-items: center; justify-content: center; background: #f8f1df; color: var(--gold-dark); }
.gl-num { font-size: 12px; font-weight: 800; letter-spacing: .1em; color: #b3aa98; }
.gl-card h3 { font-size: 18px; font-weight: 700; margin: 0 0 6px; color: #1a1610; }
.gl-card p { margin: 0; color: #6b6457; font-size: 14.5px; line-height: 1.55; }
.gl-feats { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.gl-feat { display: flex; gap: 14px; align-items: flex-start; background: #fff; border: 1px solid #ece6d8; border-radius: 14px; padding: 18px; }
.gl-feat svg { flex: none; color: var(--gold-dark); margin-top: 1px; }
.gl-feat b { font-size: 16px; color: #1a1610; }
.gl-feat p { margin: 4px 0 0; color: #6b6457; font-size: 14px; line-height: 1.5; }
.gl-branch h3 { font-size: 21px; margin-bottom: 10px; }
.gl-addr { display: flex; gap: 10px; align-items: flex-start; margin-bottom: 16px !important; }
.gl-addr svg { flex: none; margin-top: 3px; color: var(--gold-dark); }
.gl-contacts { display: flex; flex-direction: column; gap: 10px; }
.gl-contact { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 12px; background: #faf7f0; border: 1px solid #f0ebdf; }
.gl-contact-name { font-size: 13px; color: #7a7262; font-weight: 600; }
.gl-contact a { font-weight: 700; font-size: 16px; color: #1a1610; }
.gl-contact-acts { display: flex; gap: 8px; }
.gl-contact-acts a { width: 36px; height: 36px; border-radius: 10px; display: flex; align-items: center; justify-content: center; background: #fff; border: 1px solid #e8e1d0; color: var(--gold-dark); }
.gl-contact-acts a:hover { background: var(--gold); border-color: var(--gold); color: #fff; }
.gl-band { display: grid; grid-template-columns: 1.2fr 0.8fr; gap: 28px; align-items: center; padding: 36px; border-radius: 20px; background: #fff; border: 1px solid #ece6d8; }
.gl-band-lines { display: flex; flex-direction: column; gap: 10px; margin: 16px 0; color: #4a443a; font-weight: 600; }
.gl-band-lines a, .gl-band-lines span { display: inline-flex; align-items: center; gap: 10px; overflow-wrap: anywhere; }
.gl-band-lines svg { color: var(--gold-dark); flex: none; }
.gl-band-lines a:hover { color: var(--gold-dark); }
.gl-socials { display: flex; gap: 10px; flex-wrap: wrap; }
.gl-socials a { width: 42px; height: 42px; border-radius: 12px; border: 1px solid #e2dccd; display: flex; align-items: center; justify-content: center; color: #4a443a; background: #fff; }
.gl-socials a:hover { border-color: var(--gold); color: var(--gold-dark); }
.gl-staff { display: flex; flex-direction: column; gap: 10px; padding: 24px; border-radius: 16px; background: #faf7f0; border: 1px solid #f0ebdf; }
.gl-staff b { color: #1a1610; font-size: 18px; }
.gl-staff p { margin: 0 0 6px; color: #6b6457; font-size: 14px; line-height: 1.5; }
.gl-staff-acts { display: flex; flex-wrap: wrap; gap: 10px; }
.gl-foot { background: #1f1c17; padding: 22px 0; color: #b9b2a3; font-size: 13px; }
.gl-foot-in { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
@media (max-width: 900px) {
  .gl-hero { padding: 40px 0 32px; }
  .gl-hero-in, .gl-band { grid-template-columns: 1fr; }
  .gl-hero-art { order: -1; }
  .gl-logo-card { max-width: 260px; padding: 22px; }
  .gl-logo-card img, .gl-logo-card > div { width: 130px !important; height: 130px !important; }
  .gl-stats { grid-template-columns: repeat(2, 1fr); margin-top: 32px; }
  .gl-section { padding: 56px 0; }
  .gl-band { padding: 24px; }
}
@media (max-width: 760px) {
  .gl-wrap { padding: 0 16px; }
  .gl-top-info a:nth-child(2) { display: none; }
  .gl-burger { display: inline-flex; }
  .gl-brand { font-size: 17px; }
  .gl-links { display: none; position: absolute; top: 76px; left: 0; right: 0; flex-direction: column; align-items: stretch; padding: 12px 16px 18px; background: #fff; border-bottom: 1px solid #ece6d8; box-shadow: 0 16px 30px -20px rgba(0,0,0,0.25); }
  .gl-links.open { display: flex; }
  .gl-nav-cta, .gl-nav-cta2 { margin: 6px 0 0; }
  .gl-grid-branches, .gl-feats { grid-template-columns: 1fr; }
  .gl-lead { font-size: 16px; }
}
`;

export default Landing;
