// Staff & payroll: employees (employee only / with sign-in), daily attendance sheet, leaves, monthly payroll and
// the payroll rules (/staff?tab=...). Add / edit employee is its own page (/staff/new, /staff/:id);
// each payslip opens on its own page (/staff/payslip/:employeeId?year=&month=).
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Plus, Printer, Pencil } from 'lucide-react';
import { erp } from '../../api';
import { useAuth } from '../../context/AuthContext';
import { Page, Button, Field, Notice, inputStyle, errMsg, card, PasswordInput } from '../../components/ui';
import { Table, Tabs, useLoad, money, dateFmt, Status, localDay, useUrlTab } from '../../components/erp/common';

const tm = (v) => (v ? new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase() : '—');
const hhmm = (v) => (v ? new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
const mins = (m) => (m ? `${Math.floor(m / 60) ? `${Math.floor(m / 60)} h ` : ''}${m % 60 ? `${m % 60} min` : ''}`.trim() : '—');
const DAYS_LABEL = { 7: '7 days (no off day)', 6: '6 days (Sunday off)', 5: '5 days (Saturday + Sunday off)' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const savedNotice = () => { const t = new URLSearchParams(window.location.search).get('saved'); return t ? { type: 'success', text: t } : null; };

// ---------------- employees ----------------
const Employees = () => {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const list = useLoad(() => erp.get('/staff/employees').then(r => r.data));
  const [msg] = useState(savedNotice);
  const rows = (list.data || []).filter(e => !q || `${e.name} ${e.empCode} ${e.phone || ''} ${e.position || ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {msg && <div data-testid="staff-saved"><Notice type={msg.type}>{msg.text}</Notice></div>}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <input aria-label="Search staff" style={{ ...inputStyle, maxWidth: 320 }} placeholder="Search name, code, phone" value={q} onChange={e => setQ(e.target.value)} />
        <span style={{ marginLeft: 'auto', fontSize: 12.5, fontWeight: 700, color: 'var(--text-muted)' }}>{rows.length} employee(s) · Monthly pay Rs {money(rows.filter(e => e.status === 'active').reduce((s, e) => s + Number(e.salary || 0), 0))}</span>
      </div>
      <Table rows={rows} empty={list.loading ? 'Loading...' : 'No employees yet. Add the first one.'} onRow={can('hr.manage') ? (r => navigate(`/staff/${r.id}`)) : undefined} columns={[
        { label: 'Code', key: 'empCode' }, { label: 'Name', render: r => <b>{r.name}</b> }, { label: 'Position', key: 'position' },
        { label: 'Type', render: r => (r.kind === 'login' ? <span>With sign-in<div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{r.login?.username || r.login?.email || r.login?.phone}</div></span> : <span>Employee only<div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{r.pinSet ? 'Code + PIN' : 'No PIN yet'}</div></span>) },
        { label: 'Duty', render: r => (r.dutyStart && r.dutyEnd ? `${r.dutyStart} – ${r.dutyEnd}` : 'Rules default') },
        { label: 'Days / week', render: r => r.workDaysPerWeek || 'Default' },
        { label: 'Monthly pay', align: 'right', render: r => <b>{money(r.salary)}</b> },
        { label: 'Overtime', render: r => (r.overtimeEnabled ? `Rs ${money(r.overtimeRate)} / hour` : 'No') },
        { label: 'Status', render: r => <Status value={r.status} /> },
        { label: '', render: r => can('hr.manage') && <Button variant="ghost" aria-label={`Edit ${r.name}`} style={{ padding: '5px 10px' }} onClick={e => { e.stopPropagation(); navigate(`/staff/${r.id}`); }}><Pencil size={13} /></Button> },
      ]} />
    </div>
  );
};

// ---------------- daily attendance ----------------
const AttendanceSheet = () => {
  const { can } = useAuth();
  const [date, setDate] = useState(localDay());
  const sheet = useLoad(() => erp.get('/staff/attendance', { date }).then(r => r.data), [date]);
  const [edit, setEdit] = useState(null); // { employeeId, in, out }
  const [msg, setMsg] = useState(null);
  const save = async (body, text) => {
    setMsg(null);
    try { await erp.post('/staff/attendance', { date, ...body }); setMsg({ type: 'success', text }); setEdit(null); sheet.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  const rows = sheet.data?.rows || [];
  const count = (st) => rows.filter(r => r.status === st).length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="Date"><input aria-label="Attendance date" type="date" max={localDay()} style={{ ...inputStyle, width: 170 }} value={date} onChange={e => setDate(e.target.value)} /></Field>
        <div data-testid="att-counts" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 13, fontWeight: 800 }}>
          <span>Present {count('present')}</span>·<span style={{ color: '#b45309' }}>Late {count('late')}</span>·<span style={{ color: '#b91c1c' }}>Absent {count('absent')}</span>·<span>On leave {count('on_leave')}</span>
          {count('not_in_yet') > 0 && <>·<span>Not in yet {count('not_in_yet')}</span></>}
          ·<span style={{ color: '#c2410c' }}>Did not sign out {rows.filter(r => r.missedSignOut).length}</span>
        </div>
      </div>
      <Notice type="info">Staff with sign-in are marked when they sign in (first sign-in = start) and sign out. Employees without sign-in use their code + PIN on the Attendance screen before sign-in. A day without sign-out is counted up to the duty end.</Notice>
      {msg && <Notice type={msg.type}>{msg.text}</Notice>}
      <Table rows={rows} rowKey="employeeId" empty={sheet.loading ? 'Loading...' : 'No active employees'} columns={[
        { label: 'Code', key: 'empCode' }, { label: 'Name', render: r => <b>{r.name}</b> }, { label: 'Duty', key: 'duty' },
        { label: 'In', render: r => (edit?.employeeId === r.employeeId ? <input aria-label="Time in" type="time" style={{ ...inputStyle, padding: 6, width: 120 }} value={edit.in} onChange={e => setEdit({ ...edit, in: e.target.value })} /> : tm(r.in)) },
        { label: 'Out', render: r => (edit?.employeeId === r.employeeId ? <input aria-label="Time out" type="time" style={{ ...inputStyle, padding: 6, width: 120 }} value={edit.out} onChange={e => setEdit({ ...edit, out: e.target.value })} />
          : r.working ? <span style={{ color: '#15803d', fontWeight: 700 }}>Working</span> : r.missedSignOut ? <span data-testid="missed-signout" style={{ color: '#c2410c', fontWeight: 800 }}>Did not sign out</span> : tm(r.out)) },
        { label: 'Late', render: r => (r.lateMinutes ? mins(r.lateMinutes) : '') },
        { label: 'Status', render: r => <><Status value={r.status} />{r.leaveType && <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}> {r.leaveType}</span>}</> },
        { label: 'By', render: r => ({ login: 'Sign-in', kiosk: 'Attendance screen', manual: 'Marked by manager' }[r.source] || '') },
        { label: '', render: r => can('attendance.manage') && (edit?.employeeId === r.employeeId ? (
          <div style={{ display: 'flex', gap: 6 }}>
            <Button style={{ padding: '5px 10px' }} onClick={() => save({ employeeId: r.employeeId, in: edit.in, out: edit.out }, `Attendance of ${r.name} saved`)}>Save</Button>
            <Button variant="danger" style={{ padding: '5px 10px' }} onClick={() => save({ employeeId: r.employeeId, absent: true }, `${r.name} marked absent`)}>Absent</Button>
            <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setEdit(null)}>Cancel</Button>
          </div>
        ) : <Button variant="ghost" aria-label={`Mark ${r.name}`} style={{ padding: '5px 10px' }} onClick={() => setEdit({ employeeId: r.employeeId, in: hhmm(r.in) || (r.duty || '').slice(0, 5), out: hhmm(r.out) })}>Mark / correct</Button>) },
      ]} />
    </div>
  );
};

// ---------------- leaves ----------------
const Leaves = () => {
  const { can } = useAuth();
  const [status, setStatus] = useState('');
  const leaves = useLoad(() => erp.get('/staff/leaves', status ? { status } : {}).then(r => r.data), [status]);
  const emps = useLoad(() => erp.get('/staff/employees', { status: 'active' }).then(r => r.data));
  const [form, setForm] = useState({ employeeId: '', type: 'casual', startDate: localDay(), endDate: localDay(), reason: '' });
  const [reject, setReject] = useState(null); // { id, reason }
  const [msg, setMsg] = useState(null);
  const run = async (fn, text) => { setMsg(null); try { await fn(); setMsg({ type: 'success', text }); leaves.reload(); return true; } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); return false; } };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {can('leave.approve') && (
        <form data-testid="leave-add" onSubmit={async e => { e.preventDefault(); if (await run(() => erp.post('/staff/leaves', form), 'Leave saved (approved)')) setForm({ ...form, reason: '' }); }} style={{ ...card, padding: 16 }}>
          <div style={{ fontWeight: 900, marginBottom: 10 }}>Record a leave</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, alignItems: 'end' }}>
            <Field label="Employee"><select aria-label="Leave employee" style={inputStyle} value={form.employeeId} onChange={e => setForm({ ...form, employeeId: e.target.value })}><option value="">— Select —</option>{(emps.data || []).map(x => <option key={x.id} value={x.id}>{x.name} ({x.empCode})</option>)}</select></Field>
            <Field label="Type"><select aria-label="Leave type" style={inputStyle} value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}>{['casual', 'medical', 'annual', 'unpaid', 'other'].map(t => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}</select></Field>
            <Field label="From"><input aria-label="Leave from" type="date" style={inputStyle} value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value, endDate: form.endDate < e.target.value ? e.target.value : form.endDate })} /></Field>
            <Field label="To"><input aria-label="Leave to" type="date" style={inputStyle} value={form.endDate} onChange={e => setForm({ ...form, endDate: e.target.value })} /></Field>
            <Field label="Reason"><input aria-label="Leave reason" style={inputStyle} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></Field>
            <Button type="submit" disabled={!form.employeeId}>Save leave</Button>
          </div>
        </form>
      )}
      {msg && <Notice type={msg.type}>{msg.text}</Notice>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <select aria-label="Leave status filter" style={{ ...inputStyle, width: 200 }} value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All leaves</option><option value="pending">Waiting approval</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
        </select>
      </div>
      <Table rows={leaves.data || []} empty={leaves.loading ? 'Loading...' : 'No leaves'} columns={[
        { label: 'Employee', render: r => <b>{r.employeeName}</b> }, { label: 'Type', key: 'type' },
        { label: 'From', render: r => dateFmt(r.startDate) }, { label: 'To', render: r => dateFmt(r.endDate) }, { label: 'Days', key: 'days' },
        { label: 'Reason', render: r => r.reason || '', wrap: true }, { label: 'Status', render: r => <><Status value={r.status} />{r.rejectionReason && <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{r.rejectionReason}</div>}</> },
        { label: '', render: r => can('leave.approve') && r.status !== 'rejected' && (reject?.id === r.id ? (
          <div style={{ display: 'flex', gap: 6 }}>
            <input aria-label="Reject reason" autoFocus placeholder="Why rejected" style={{ ...inputStyle, padding: 6, width: 170 }} value={reject.reason} onChange={e => setReject({ ...reject, reason: e.target.value })} />
            <Button variant="danger" style={{ padding: '5px 10px' }} onClick={async () => { if (await run(() => erp.put(`/staff/leaves/${r.id}`, { status: 'rejected', rejectionReason: reject.reason }), 'Leave rejected')) setReject(null); }}>Reject</Button>
            <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setReject(null)}>Cancel</Button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 6 }}>
            {r.status === 'pending' && <Button style={{ padding: '5px 10px' }} onClick={() => run(() => erp.put(`/staff/leaves/${r.id}`, { status: 'approved' }), 'Leave approved')}>Approve</Button>}
            <Button variant="ghost" style={{ padding: '5px 10px' }} onClick={() => setReject({ id: r.id, reason: '' })}>Reject</Button>
          </div>
        )) },
      ]} />
    </div>
  );
};

// ---------------- payroll ----------------
const Payroll = () => {
  const { can } = useAuth();
  const navigate = useNavigate();
  const now = new Date();
  const [ym, setYm] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });
  const pay = useLoad(() => erp.get('/staff/payroll', ym).then(r => r.data), [ym.year, ym.month]);
  const [msg, setMsg] = useState(null);
  const save = async (final) => {
    setMsg(null);
    try { const r = await erp.post('/staff/payroll', { ...ym, final }); setMsg({ type: 'success', text: final ? `Payroll of ${MONTHS[ym.month - 1]} ${ym.year} is final: ${r.data.payslips} payslip(s), Rs ${money(r.data.totalAmount)}` : `Payroll of ${MONTHS[ym.month - 1]} ${ym.year} saved: ${r.data.payslips} payslip(s), Rs ${money(r.data.totalAmount)}` }); pay.reload(); } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); }
  };
  const d = pay.data;
  const final = d?.run?.status === 'finalized';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="Month"><select aria-label="Payroll month" style={{ ...inputStyle, width: 160 }} value={ym.month} onChange={e => setYm({ ...ym, month: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></Field>
        <Field label="Year"><input aria-label="Payroll year" type="number" style={{ ...inputStyle, width: 110 }} value={ym.year} onChange={e => setYm({ ...ym, year: Number(e.target.value) })} /></Field>
        {d?.run && <span style={{ fontWeight: 800 }}>Saved: <Status value={d.run.status} /></span>}
        {can('payroll.finalize') && !final && (
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <Button variant="ghost" onClick={() => save(false)}>Save payroll</Button>
            <Button onClick={() => save(true)}>Make final</Button>
          </div>
        )}
      </div>
      {d && <Notice type="info">Rules: duty {d.rules.dutyStart} – {d.rules.dutyEnd}, grace {d.rules.graceMinutes} min, late minutes cut up to {d.rules.lateCutLimitMinutes} min, then half day; signed in at or after {d.rules.absentAfter} = absent; {d.rules.allowedLeavesPerMonth} paid leave(s) a month. Days still to come are not cut.</Notice>}
      {msg && <Notice type={msg.type}>{msg.text}</Notice>}
      <Table rows={d?.rows || []} rowKey="employeeId" empty={pay.loading ? 'Loading...' : 'No employees'} onRow={r => navigate(`/staff/payslip/${r.employeeId}?year=${ym.year}&month=${ym.month}`)} columns={[
        { label: 'Employee', render: r => <><b>{r.name}</b><div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{r.empCode}</div></> },
        { label: 'Pay', align: 'right', render: r => money(r.monthlyPay) }, { label: 'Per day', align: 'right', render: r => money(r.perDay) },
        { label: 'Present', align: 'right', key: 'present' }, { label: 'Late', align: 'right', render: r => (r.lateDays ? `${r.lateDays} (${r.lateMinutes} min)` : 0) },
        { label: 'Half days', align: 'right', key: 'halfDays' }, { label: 'Absent', align: 'right', key: 'absents' },
        { label: 'Leave paid / unpaid', align: 'right', render: r => `${r.paidLeaves} / ${r.unpaidLeaves}` },
        { label: 'No sign-out', align: 'right', key: 'missedSignOuts' },
        { label: 'Cut', align: 'right', render: r => <span style={{ color: r.totalCut ? '#b91c1c' : undefined }}>{money(r.totalCut)}</span> },
        { label: 'Overtime', align: 'right', render: r => (r.overtimeAmount ? `${money(r.overtimeAmount)} (${mins(r.overtimeMinutes)})` : '') },
        { label: 'Net pay', align: 'right', render: r => <b>{money(r.net)}</b> },
      ]} />
      {d && <div data-testid="payroll-total" style={{ textAlign: 'right', fontWeight: 900, fontSize: 18 }}>Total net pay: Rs {money(d.total)}</div>}
    </div>
  );
};

// ---------------- payroll rules ----------------
const RULE_FIELDS = [
  ['dutyStart', 'Duty start', 'time', 'Default for everyone; an employee can have own times'],
  ['dutyEnd', 'Duty end', 'time', 'A day without sign-out is counted up to this time'],
  ['workDaysPerWeek', 'Working days per week', 'days', 'Per day pay = monthly pay ÷ working days of the month'],
  ['graceMinutes', 'Grace minutes', 'number', 'Late up to this: no cut'],
  ['lateCutLimitMinutes', 'Late cut limit (minutes)', 'number', 'Up to this: the actual late minutes are cut. Later: half a day is cut'],
  ['absentAfter', 'Counted absent if signed in at or after', 'time', 'Moves with an employee’s own duty start'],
  ['allowedLeavesPerMonth', 'Paid leaves allowed a month', 'number', 'More leaves in the month are cut like an absent day'],
];
const Rules = () => {
  const { can } = useAuth();
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  useEffect(() => { erp.get('/staff/rules').then(r => setForm(r.data)).catch(e => setMsg({ type: 'error', text: errMsg(e) })); }, []);
  const edit = can('payroll.finalize');
  const save = async (e) => {
    e.preventDefault(); setMsg(null);
    try { const r = await erp.put('/staff/rules', form); setForm(r.data); setMsg({ type: 'success', text: 'Payroll rules saved' }); } catch (err) { setMsg({ type: 'error', text: errMsg(err) }); }
  };
  if (!form) return msg ? <Notice type={msg.type}>{msg.text}</Notice> : <div>Loading...</div>;
  const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
  const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const start = toMin(form.dutyStart);
  return (
    <form data-testid="rules-form" onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 860 }}>
      {msg && <Notice type={msg.type}>{msg.text}</Notice>}
      <section style={card}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
          {RULE_FIELDS.map(([k, label, type, hint]) => (
            <Field key={k} label={label} hint={hint}>
              {type === 'days'
                ? <select aria-label={label} disabled={!edit} style={inputStyle} value={form[k]} onChange={e => setForm({ ...form, [k]: Number(e.target.value) })}>{[7, 6, 5].map(n => <option key={n} value={n}>{DAYS_LABEL[n]}</option>)}</select>
                : <input aria-label={label} disabled={!edit} type={type} min={type === 'number' ? 0 : undefined} style={inputStyle} value={form[k]} onChange={e => setForm({ ...form, [k]: type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value })} />}
            </Field>
          ))}
        </div>
      </section>
      <section data-testid="rules-example" style={{ ...card, padding: 16, fontSize: 13.5, lineHeight: 1.7 }}>
        <b>How a day is counted (duty {form.dutyStart}):</b><br />
        Sign-in up to {fmt(start + Number(form.graceMinutes || 0))}: full day · up to {fmt(start + Number(form.lateCutLimitMinutes || 0))}: late minutes cut ·
        after that: half day cut · at or after {form.absentAfter}: absent (one day cut) · no attendance and no leave: absent.
      </section>
      {edit && <div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button type="submit" data-testid="rules-save">Save rules</Button></div>}
    </form>
  );
};

// ---------------- the page ----------------
const TABS = ['employees', 'attendance', 'leaves', 'payroll', 'rules'];
const Staff = () => {
  const { can, canAny } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useUrlTab('employees', TABS);
  return (
    <Page title="Staff & payroll" subtitle="Employees, daily attendance, leaves and monthly pay from attendance, leaves and overtime."
      actions={tab === 'employees' && can('hr.manage') && <Button data-testid="add-employee" onClick={() => navigate('/staff/new')}><Plus size={15} /> Add employee</Button>}>
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'employees', label: 'Employees', show: canAny(['hr.view', 'hr.manage', 'payroll.run']) },
        { key: 'attendance', label: 'Daily attendance', show: canAny(['attendance.manage', 'hr.view', 'hr.manage']) },
        { key: 'leaves', label: 'Leaves', show: canAny(['leave.approve', 'hr.view', 'hr.manage']) },
        { key: 'payroll', label: 'Payroll', show: can('payroll.run') },
        { key: 'rules', label: 'Payroll rules', show: canAny(['hr.view', 'hr.manage', 'payroll.run']) },
      ]} />
      {tab === 'employees' && <Employees />}
      {tab === 'attendance' && <AttendanceSheet />}
      {tab === 'leaves' && <Leaves />}
      {tab === 'payroll' && <Payroll />}
      {tab === 'rules' && <Rules />}
    </Page>
  );
};
export default Staff;

// ---------------- add / edit employee ----------------
export const StaffForm = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [form, setForm] = useState(id ? null : { kind: 'employee', firstName: '', lastName: '', empCode: '', phone: '', cnic: '', address: '', position: '', joiningDate: localDay(), salary: '', dutyStart: '', dutyEnd: '', workDaysPerWeek: '', overtimeEnabled: false, overtimeRate: '', pin: '', userId: '', status: 'active' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const errorBox = useRef(null);
  const nextCode = useLoad(() => (id ? Promise.resolve(null) : erp.get('/staff/employees/next-code').then(r => r.data.code)));
  const logins = useLoad(() => erp.get('/staff/free-logins', form?.userId ? { keep: form.userId } : {}).then(r => r.data), [form?.userId && id ? form.userId : '']);
  const rules = useLoad(() => erp.get('/staff/rules').then(r => r.data));

  useEffect(() => {
    if (!id) return;
    erp.get(`/staff/employees/${id}`).then(r => setForm({ ...r.data, pin: '', userId: r.data.userId || '', salary: r.data.salary ?? '', overtimeRate: r.data.overtimeRate ?? '', dutyStart: r.data.dutyStart || '', dutyEnd: r.data.dutyEnd || '', workDaysPerWeek: r.data.workDaysPerWeek || '' }))
      .catch(e => setError(errMsg(e, 'Employee not found')));
  }, [id]);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async (e) => {
    e.preventDefault(); setError(''); setSaving(true);
    try {
      const body = { ...form, workDaysPerWeek: form.workDaysPerWeek ? Number(form.workDaysPerWeek) : null, salary: form.salary === '' ? 0 : Number(form.salary), overtimeRate: form.overtimeEnabled ? Number(form.overtimeRate || 0) : null };
      delete body.login; delete body.User; delete body.name;
      const r = id ? await erp.put(`/staff/employees/${id}`, body) : await erp.post('/staff/employees', body);
      navigate(`/staff?saved=${encodeURIComponent(`${r.data.name} (${r.data.empCode}) saved`)}`);
    } catch (err) {
      setError(errMsg(err)); setTimeout(() => errorBox.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    } finally { setSaving(false); }
  };
  const row = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 };
  const R = rules.data;
  return (
    <Page title={id ? 'Edit employee' : 'Add employee'} subtitle="Duty time, working days, pay and overtime are used for attendance and payroll."
      actions={<Button variant="ghost" onClick={() => navigate('/staff')}><ArrowLeft size={15} /> Back to staff</Button>}>
      {!form && (error ? <Notice type="error">{error}</Notice> : <div>Loading...</div>)}
      {form && (
        <form data-testid="staff-form" onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 960 }}>
          {error && <div ref={errorBox} data-testid="staff-error"><Notice type="error">{error}</Notice></div>}
          <section style={card}>
            <div style={{ fontWeight: 900, marginBottom: 12 }}>Type</div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {[['employee', 'Employee only', 'No sign-in. Marks attendance with code + PIN on the Attendance screen.'], ['login', 'Employee with sign-in', 'Uses the system. Sign-in and sign-out mark the attendance.']].map(([k, l, h]) => (
                <label key={k} data-testid={`kind-${k}`} style={{ flex: '1 1 260px', border: `2px solid ${form.kind === k ? 'var(--theme-primary)' : 'var(--border-main)'}`, borderRadius: 14, padding: 14, cursor: 'pointer' }}>
                  <input type="radio" name="kind" checked={form.kind === k} onChange={() => setForm({ ...form, kind: k })} style={{ marginRight: 8 }} /><b>{l}</b>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>{h}</div>
                </label>
              ))}
            </div>
            <div style={{ ...row, marginTop: 14 }}>
              {form.kind === 'login' ? (
                <Field label="Sign-in account *" hint={<>Login, password and rights are in <Link to="/users">Settings › Users</Link> (the Owner can change anyone’s login and password there).</>}>
                  <select aria-label="Sign-in account" style={inputStyle} value={form.userId} onChange={set('userId')}>
                    <option value="">— Select —</option>{(logins.data || []).map(u => <option key={u.id} value={u.id}>{u.name} ({u.username || u.email || u.phone})</option>)}
                  </select>
                </Field>
              ) : (
                <Field label={form.pinSet ? 'New attendance PIN (leave empty to keep)' : 'Attendance PIN *'} hint="4 to 8 digits. The employee types the employee code and this PIN on the Attendance screen.">
                  <PasswordInput aria-label="Attendance PIN" inputMode="numeric" style={inputStyle} value={form.pin} onChange={set('pin')} autoComplete="new-password" />
                </Field>
              )}
            </div>
          </section>
          <section style={card}>
            <div style={{ fontWeight: 900, marginBottom: 12 }}>Employee</div>
            <div style={row}>
              <Field label="First name *"><input aria-label="First name" required style={inputStyle} value={form.firstName} onChange={set('firstName')} /></Field>
              <Field label="Last name"><input aria-label="Last name" style={inputStyle} value={form.lastName || ''} onChange={set('lastName')} /></Field>
              <Field label="Employee code" hint={id ? '' : 'Leave empty for the next number'}><input aria-label="Employee code" style={inputStyle} placeholder={nextCode.data || ''} value={form.empCode || ''} onChange={set('empCode')} /></Field>
              <Field label="Position"><input aria-label="Position" style={inputStyle} value={form.position || ''} onChange={set('position')} placeholder="e.g. Salesman, Helper" /></Field>
              <Field label="Phone"><input aria-label="Phone" type="tel" style={inputStyle} value={form.phone || ''} onChange={set('phone')} /></Field>
              <Field label="CNIC"><input aria-label="CNIC" style={inputStyle} value={form.cnic || ''} onChange={set('cnic')} placeholder="35202-1234567-1" /></Field>
              <Field label="Joining date"><input aria-label="Joining date" type="date" style={inputStyle} value={form.joiningDate || ''} onChange={set('joiningDate')} /></Field>
              <Field label="Status"><select aria-label="Status" style={inputStyle} value={form.status} onChange={set('status')}>{['active', 'on_leave', 'inactive', 'resigned'].map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></Field>
              <div style={{ gridColumn: '1 / -1' }}><Field label="Address"><input aria-label="Address" style={inputStyle} value={form.address || ''} onChange={set('address')} /></Field></div>
            </div>
          </section>
          <section style={card}>
            <div style={{ fontWeight: 900, marginBottom: 12 }}>Duty and pay</div>
            <div style={row}>
              <Field label="Duty start" hint={R ? `Empty = ${R.dutyStart}` : ''}><input aria-label="Duty start" type="time" style={inputStyle} value={form.dutyStart} onChange={set('dutyStart')} /></Field>
              <Field label="Duty end" hint={R ? `Empty = ${R.dutyEnd}` : ''}><input aria-label="Duty end" type="time" style={inputStyle} value={form.dutyEnd} onChange={set('dutyEnd')} /></Field>
              <Field label="Working days per week"><select aria-label="Working days per week" style={inputStyle} value={form.workDaysPerWeek} onChange={set('workDaysPerWeek')}><option value="">{R ? `Rules default (${R.workDaysPerWeek})` : 'Rules default'}</option>{[7, 6, 5].map(n => <option key={n} value={n}>{DAYS_LABEL[n]}</option>)}</select></Field>
              <Field label="Monthly pay (Rs) *"><input aria-label="Monthly pay" type="number" min="0" style={inputStyle} value={form.salary} onChange={set('salary')} /></Field>
              <Field as="div" label="Overtime">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, padding: '10px 0' }}><input aria-label="Overtime allowed" type="checkbox" checked={!!form.overtimeEnabled} onChange={set('overtimeEnabled')} /> Pay overtime after duty end</label>
              </Field>
              {form.overtimeEnabled && <Field label="Overtime rate (Rs per hour) *"><input aria-label="Overtime rate" type="number" min="0" style={inputStyle} value={form.overtimeRate} onChange={set('overtimeRate')} /></Field>}
            </div>
          </section>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button type="button" variant="ghost" onClick={() => navigate('/staff')}>Cancel</Button>
            <Button type="submit" data-testid="staff-save" disabled={saving}>{saving ? 'Saving...' : 'Save employee'}</Button>
          </div>
        </form>
      )}
    </Page>
  );
};

// ---------------- payslip ----------------
export const Payslip = () => {
  const { employeeId } = useParams();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const year = Number(sp.get('year')); const month = Number(sp.get('month'));
  const data = useLoad(() => erp.get('/staff/payroll', { year, month, employeeId }).then(r => r.data), [employeeId, year, month]);
  const r = data.data?.rows?.[0];
  return (
    <Page title="Payslip" subtitle={`${MONTHS[month - 1] || ''} ${year}`}
      actions={<><Button variant="ghost" onClick={() => navigate('/staff?tab=payroll')}><ArrowLeft size={15} /> Back to payroll</Button><Button onClick={() => window.print()}><Printer size={15} /> Print</Button></>}>
      {data.error && <Notice type="error">{data.error}</Notice>}
      {!r && !data.error && <div>Loading...</div>}
      {r && (
        <div data-testid="payslip" style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 980 }}>
          <section style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div><div style={{ fontSize: 20, fontWeight: 900 }}>{r.name}</div><div style={{ color: 'var(--text-muted)', fontWeight: 700 }}>{r.empCode} · Duty {r.duty.start} – {r.duty.end} · {r.duty.workDaysPerWeek} days a week</div></div>
              <div style={{ textAlign: 'right' }}><div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-muted)' }}>NET PAY</div><div data-testid="payslip-net" style={{ fontSize: 26, fontWeight: 900 }}>Rs {money(r.net)}</div></div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8, marginTop: 14, fontSize: 13.5 }}>
              {[['Monthly pay', `Rs ${money(r.monthlyPay)}`], ['Working days', r.workingDays], ['Per day', `Rs ${money(r.perDay)}`], ['Present', r.present],
                ['Late', `${r.lateDays} day(s), ${r.lateMinutes} min → Rs ${money(r.cuts.late)}`], ['Half days', `${r.halfDays} → Rs ${money(r.cuts.halfDay)}`],
                ['Absent', `${r.absents} → Rs ${money(r.cuts.absent)}`], ['Leaves', `${r.paidLeaves} paid, ${r.unpaidLeaves} unpaid → Rs ${money(r.cuts.unpaidLeave)}`],
                ['Before joining', `${r.notJoined} day(s) → Rs ${money(r.cuts.notJoined)}`], ['Did not sign out', `${r.missedSignOuts} day(s)`],
                ['Overtime', `${mins(r.overtimeMinutes)} → Rs ${money(r.overtimeAmount)}`], ['Total cut', `Rs ${money(r.totalCut)}`]].map(([k, v]) => (
                <div key={k}><span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>{k}: </span><b>{v}</b></div>
              ))}
            </div>
          </section>
          <Table rows={r.days} rowKey="date" columns={[
            { label: 'Date', render: x => `${dateFmt(x.date)} ${new Date(`${x.date}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short' })}` },
            { label: 'Status', render: x => <Status value={x.status} /> }, { label: 'In', render: x => (x.in ? tm(x.in) : '') }, { label: 'Out', render: x => (x.out ? tm(x.out) : '') },
            { label: 'Late', render: x => (x.lateMinutes ? `${x.lateMinutes} min` : '') }, { label: 'Overtime', render: x => (x.overtimeMinutes ? mins(x.overtimeMinutes) : '') },
            { label: 'Cut', align: 'right', render: x => (x.cut ? money(x.cut) : '') }, { label: 'Note', key: 'note', wrap: true },
          ]} />
        </div>
      )}
    </Page>
  );
};
