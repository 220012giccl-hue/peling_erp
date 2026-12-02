// Bell with what needs attention in the selected warehouse: approvals waiting for me,
// my approved requests, passes at the gate, low stock, pending leaves (HR).
// Refreshes every minute and at once when the server pushes an 'erp:notify' event.
import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Bell, AlertTriangle, ClipboardCheck, DoorOpen, Calendar, CheckCircle, X } from 'lucide-react';
import { io } from 'socket.io-client';
import { useNavigate } from 'react-router-dom';
import { erp, leaveAPI } from '../api';
import { useAuth } from '../context/AuthContext';
import { loadGateCheck } from '../utils/gateCheck';

const NotificationCenter = () => {
  const navigate = useNavigate();
  const { user, can, canAny, warehouseId, token } = useAuth();
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState([]);
  // On a desktop the bell sits in the sidebar (slot #erp-bell-slot), so it never covers page buttons.
  const [slot, setSlot] = useState(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1025px)');
    const find = () => setSlot(mq.matches ? document.getElementById('erp-bell-slot') : null);
    const raf = requestAnimationFrame(find);
    const timer = setInterval(find, 1500); // the sidebar can re-render (collapse) and give a new slot
    mq.addEventListener('change', find);
    return () => { cancelAnimationFrame(raf); clearInterval(timer); mq.removeEventListener('change', find); };
  }, []);
  const panelPos = () => {
    if (!slot) return { position: 'absolute', top: 60, right: 0 };
    const side = document.querySelector('.erp-sidebar')?.getBoundingClientRect();
    return { position: 'fixed', left: (side ? side.right : 280) + 12, bottom: 24 };
  };

  const load = useCallback(async () => {
    if (!token || !warehouseId) return;
    const out = [];
    const safe = (p) => p.catch(() => ({ data: [] }));
    const jobs = [];
    if (canAny(['approval.view', 'po.approve', 'stock.adjust.approve', 'expense.approve', 'sale.discount.approve'])) {
      jobs.push(safe(erp.get('/approvals', { status: 'pending' })).then(r => {
        const mine = r.data.filter(a => a.canDecide);
        if (mine.length) out.push({ id: 'approvals', icon: <ClipboardCheck size={18} color="#b45309" />, title: 'Approvals waiting', message: `${mine.length} request(s) need your decision`, link: '/approvals' });
      }));
    }
    jobs.push(safe(erp.get('/approvals/mine')).then(r => {
      const ok = r.data.filter(a => a.status === 'approved');
      if (ok.length) out.push({ id: 'mine', icon: <CheckCircle size={18} color="#15803d" />, title: 'Your request was approved', message: `${ok.length} approved — continue the sale/order to use it`, link: '/pos' });
    }));
    if (can('gatepass.verify')) {
      jobs.push(loadGateCheck().then(on => on && safe(erp.get('/gate-passes', { status: 'issued' }))).then(r => {
        if (!r?.data) return;
        if (r.data.length) out.push({ id: 'gate', icon: <DoorOpen size={18} color="var(--theme-primary)" />, title: 'Passes at the gate', message: `${r.data.length} pass(es) waiting to be verified`, link: '/gate' });
      }));
    }
    if (canAny(['stock.view', 'po.create'])) {
      jobs.push(safe(erp.get('/stock', { low: 1 })).then(r => {
        if (r.data.length) out.push({ id: 'low', icon: <AlertTriangle size={18} color="#f59e0b" />, title: 'Low stock', message: `${r.data.length} size(s) at or below minimum`, link: '/stock' });
      }));
    }
    if (['admin', 'hr', 'manager'].includes(user?.role)) {
      jobs.push(safe(leaveAPI.getPending()).then(r => {
        if (r.data?.length) out.push({ id: 'leave', icon: <Calendar size={18} color="var(--theme-primary)" />, title: 'Pending leave requests', message: `${r.data.length} waiting`, link: '/leaves' });
      }));
    }
    await Promise.all(jobs);
    setItems(out);
  }, [token, warehouseId, user, can, canAny]);

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    let socket = null;
    try {
      socket = io('/', { auth: { token }, transports: ['websocket', 'polling'] });
      socket.on('erp:notify', () => load());
    } catch { /* socket optional */ }
    return () => { clearInterval(t); socket?.disconnect(); };
  }, [load, token]);

  const visible = items.filter(i => !dismissed.includes(i.id));

  const bell = (
    <div className={`notif-bell ${slot ? 'notif-bell-side' : ''}`} style={slot ? { position: 'relative', zIndex: 100 } : { position: 'fixed', top: 24, right: 24, zIndex: 100 }}>
      <button aria-label="Notifications" title="Notifications" onClick={() => setOpen(!open)} style={{ width: slot ? 44 : 48, height: slot ? 40 : 48, borderRadius: slot ? 12 : 14, background: slot ? 'var(--bg-body)' : 'var(--bg-surface)', border: slot ? 'none' : '1px solid var(--border-main)', boxShadow: slot ? 'none' : '0 4px 12px rgba(0,0,0,0.05)', cursor: 'pointer', position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Bell size={20} color="var(--text-main)" />
        {visible.length > 0 && <span style={{ position: 'absolute', top: 10, right: 10, width: 10, height: 10, borderRadius: '50%', background: '#ef4444', border: '2px solid var(--bg-surface)' }} />}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="notif-panel" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }}
            style={{ ...panelPos(), width: 360, maxWidth: 'calc(100vw - 24px)', maxHeight: '70vh', overflowY: 'auto', background: 'var(--bg-surface)', border: '1px solid var(--border-main)', borderRadius: 20, boxShadow: '0 20px 40px rgba(0,0,0,0.12)' }}>
            <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border-main)', fontWeight: 900, color: 'var(--text-main)', display: 'flex', justifyContent: 'space-between' }}>
              <span>Needs attention</span><span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{visible.length}</span>
            </div>
            {visible.length === 0 && <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontWeight: 700 }}>Nothing waiting for you</div>}
            {visible.map(n => (
              <div key={n.id} style={{ display: 'flex', gap: 12, padding: 14, borderBottom: '1px solid var(--border-main)', alignItems: 'flex-start' }}>
                <div style={{ marginTop: 2 }}>{n.icon}</div>
                <div style={{ flex: 1, cursor: 'pointer' }} onClick={() => { navigate(n.link); setOpen(false); }}>
                  <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--text-main)' }}>{n.title}</div>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 600 }}>{n.message}</div>
                </div>
                <button onClick={() => setDismissed([...dismissed, n.id])} style={{ border: 'none', background: 'transparent', cursor: 'pointer' }}><X size={16} color="var(--text-muted)" /></button>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
  return slot ? createPortal(bell, slot) : bell;
};

export default NotificationCenter;
