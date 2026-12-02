// Walk-in tutorial ("tour") for every screen: a spotlight on one element at a time with a short
// explanation. Steps live in tours.js and are keyed by route. Each step may need a right (perm) and
// is skipped when its element is not on the page (hidden tab, no right, phone drawer closed).
// The tour opens by itself the first time a user visits a screen (per user, per screen, remembered in
// localStorage) and can be reopened any time from the "Tour" button at the bottom right.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { HelpCircle, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { tourFor, ORIENTATION } from './tours';

const TourCtx = createContext({ available: false, running: false, start: () => false });
export const useTour = () => useContext(TourCtx);

const AUTO_KEY = 'erp_tour_auto'; // 'off' = never open tours automatically (user choice / UI tests)
const seenKey = (userId, key) => `erp_tour_seen:${userId || 'anon'}:${key}`;
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

const PAD = 8;
const visible = (el) => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth;
};
const find = (sel) => (sel ? document.querySelector(sel) : null);

// On a desktop the Tour button sits in the sidebar (slot #erp-tour-slot) so it never covers a row;
// on a phone it floats at the bottom right.
function TourButton({ onClick }) {
  const [slot, setSlot] = useState(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1025px)');
    const find = () => setSlot(mq.matches ? document.getElementById('erp-tour-slot') : null);
    const raf = requestAnimationFrame(find);
    const timer = setInterval(find, 1500);
    mq.addEventListener('change', find);
    return () => { cancelAnimationFrame(raf); clearInterval(timer); mq.removeEventListener('change', find); };
  }, []);
  const btn = (
    <button type="button" className={`erp-tour-fab ${slot ? 'in-side' : ''}`} data-tour="tour-fab" onClick={onClick} title="Show me around this screen" aria-label="Tour">
      <HelpCircle size={slot ? 16 : 18} /><span className="erp-tour-fab-text">Tour</span>
    </button>
  );
  return slot ? createPortal(btn, slot) : btn;
}

export function TourProvider({ children }) {
  const { user, canAny } = useAuth();
  const location = useLocation();
  const def = tourFor(location.pathname);
  const [run, setRun] = useState(null); // { key, steps, i }
  const pollRef = useRef(null);

  const usable = useCallback((steps) => steps
    .filter(s => !s.perm || canAny([].concat(s.perm)))
    .filter(s => !s.sel || visible(find(s.sel))), [canAny]);

  const start = useCallback(() => {
    if (!def) return false;
    const firstTime = !store.get(seenKey(user?.id, ORIENTATION.key));
    const steps = usable([...def.steps, ...(firstTime ? ORIENTATION.steps : [])]);
    if (!steps.length) return false;
    setRun({ key: def.key, steps, i: 0 });
    return true;
  }, [def, usable, user]);

  // Open by itself on the first visit of a screen, once the screen has rendered its content.
  useEffect(() => {
    setRun(null);
    clearInterval(pollRef.current);
    if (!def || !user || store.get(AUTO_KEY) === 'off' || store.get(seenKey(user.id, def.key))) return undefined;
    let tries = 0;
    pollRef.current = setInterval(() => {
      tries += 1;
      const ready = visible(find(def.ready || def.steps.find(s => s.sel)?.sel));
      if (ready || tries >= 15) {
        clearInterval(pollRef.current);
        if (document.querySelector('.erp-modal')) return; // never over a dialog
        start();
      }
    }, 400);
    return () => clearInterval(pollRef.current);
  }, [location.pathname, user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => {
    if (run) {
      store.set(seenKey(user?.id, run.key), '1');
      store.set(seenKey(user?.id, ORIENTATION.key), '1');
    }
    setRun(null);
  };

  const value = { available: !!def, running: !!run, start };
  return (
    <TourCtx.Provider value={value}>
      {children}
      {def && !run && (
        <TourButton onClick={start} />
      )}
      {run && <TourOverlay run={run} setRun={setRun} onClose={close} />}
    </TourCtx.Provider>
  );
}

function TourOverlay({ run, setRun, onClose }) {
  const step = run.steps[run.i];
  const [rect, setRect] = useState(null);
  const cardRef = useRef(null);
  const [cardH, setCardH] = useState(0);
  const last = run.i === run.steps.length - 1;
  const [auto, setAuto] = useState(store.get(AUTO_KEY) !== 'off');

  const measure = useCallback(() => {
    const el = find(step.sel);
    if (!el || !visible(el)) { setRect(null); return; }
    const r = el.getBoundingClientRect();
    setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
  }, [step]);

  useEffect(() => {
    const el = find(step.sel);
    if (el) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    const t1 = setTimeout(measure, 60);
    const t2 = setTimeout(measure, 420);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => { clearTimeout(t1); clearTimeout(t2); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true); };
  }, [step, measure]);

  useEffect(() => { if (cardRef.current) setCardH(cardRef.current.offsetHeight); }, [step, rect]);

  const next = () => (last ? onClose() : setRun({ ...run, i: run.i + 1 }));
  const back = () => run.i > 0 && setRun({ ...run, i: run.i - 1 });
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleAuto = (on) => { setAuto(on); store.set(AUTO_KEY, on ? 'on' : 'off'); };

  // Card position: under the target, else above, else beside it; centred when there is no target.
  const vw = window.innerWidth; const vh = window.innerHeight;
  const w = Math.min(380, vw - 32);
  const h = cardH || 220;
  let cardStyle;
  if (rect) {
    const below = rect.top + rect.height + 14;
    const left = Math.max(16, Math.min(rect.left, vw - w - 16));
    if (below + h <= vh - 16) cardStyle = { top: below, left };
    else if (rect.top - 14 - h >= 16) cardStyle = { top: rect.top - 14 - h, left };
    else {
      const right = rect.left + rect.width + 14;
      cardStyle = { top: Math.max(16, Math.min(rect.top, vh - h - 16)), left: right + w <= vw ? right : Math.max(16, rect.left - w - 14) };
    }
  } else cardStyle = { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' };

  return createPortal(
    <div className="erp-tour" role="dialog" aria-label="Screen tour">
      <div className="erp-tour-block" />
      {rect
        ? <div className="erp-tour-spot" style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} />
        : <div className="erp-tour-dim" />}
      <div ref={cardRef} className="erp-tour-card" style={{ ...cardStyle, width: w }}>
        <div className="erp-tour-head">
          <span className="erp-tour-count">Step {run.i + 1} of {run.steps.length}</span>
          <button type="button" className="erp-tour-x" onClick={onClose} aria-label="Close tour"><X size={16} /></button>
        </div>
        <div className="erp-tour-title">{step.title}</div>
        <div className="erp-tour-body">{step.body}</div>
        {step.tip && <div className="erp-tour-tip">{step.tip}</div>}
        <div className="erp-tour-foot">
          <label className="erp-tour-auto"><input type="checkbox" checked={auto} onChange={e => toggleAuto(e.target.checked)} /> Show tours on new screens</label>
          <div className="erp-tour-btns">
            {!last && <button type="button" className="erp-tour-btn ghost" onClick={onClose}>Skip</button>}
            {run.i > 0 && <button type="button" className="erp-tour-btn ghost" onClick={back}>Back</button>}
            <button type="button" className="erp-tour-btn" onClick={next}>{last ? 'Done' : 'Next'}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default TourProvider;
