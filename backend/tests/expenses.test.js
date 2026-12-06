// Expense heads (add / rename / remove unused), expense list filtered by date and head, totals for the period.
process.env.DB_NAME = 'erp_paneling_test';
const request = require('supertest');
const { app } = require('../server');
const { sequelize, Expense } = require('../models');

const api = () => request(app);
const tok = {};
const ids = {};
const as = (who) => ({ Authorization: `Bearer ${tok[who]}`, 'X-Warehouse-Id': ids.w });
const ok = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

afterAll(async () => { await sequelize.close(); });
beforeAll(async () => {
  tok.owner = (await api().post('/api/auth/login').send({ login: 'owner@test.local', password: 'Owner12345' })).body.token;
  ids.w = ok(await api().post('/api/warehouses').set({ Authorization: `Bearer ${tok.owner}` }).send({ code: 'EXH', name: 'Expense Heads', type: 'both' }), 'w').id;
});

test('expense heads: add, no duplicates, rename, remove only when unused', async () => {
  const med = ok(await api().post('/api/cash/expense-categories').set(as('owner')).send({ name: '  Medical  ' }), 'medical');
  expect(med.name).toBe('Medical');
  const dup = await api().post('/api/cash/expense-categories').set(as('owner')).send({ name: 'Medical' });
  expect([dup.status, dup.body.message]).toEqual([400, 'Expense head "Medical" already exists']);
  const lunch = ok(await api().post('/api/cash/expense-categories').set(as('owner')).send({ name: 'Lunch' }), 'lunch');
  ok(await api().post('/api/cash/expenses').set(as('owner')).send({ categoryId: lunch.id, amount: 300, date: '2026-11-03' }), 'l1 before rename');
  expect(ok(await api().put(`/api/cash/expense-categories/${lunch.id}`).set(as('owner')).send({ name: 'Staff lunch' }), 'rename').name).toBe('Staff lunch');
  ok(await api().post('/api/cash/expenses').set(as('owner')).send({ categoryId: med.id, amount: 500, description: 'first aid', date: '2026-11-03' }), 'exp');
  const del = await api().delete(`/api/cash/expense-categories/${med.id}`).set(as('owner'));
  expect([del.status, del.body.message]).toEqual([400, '"Medical" has 1 expense(s) and cannot be removed. Rename it instead.']);
  const spare = ok(await api().post('/api/cash/expense-categories').set(as('owner')).send({ name: 'Spare head' }), 'spare');
  ok(await api().delete(`/api/cash/expense-categories/${spare.id}`).set(as('owner')), 'delete unused');
  ids.med = med.id; ids.lunch = lunch.id;
});

test('expense list by date and head, with totals for the period', async () => {
  ok(await api().post('/api/cash/expenses').set(as('owner')).send({ categoryId: ids.lunch, amount: 200, date: '2026-11-10' }), 'l2');
  ok(await api().post('/api/cash/expenses').set(as('owner')).send({ categoryId: ids.med, amount: 1000, date: '2026-12-01' }), 'm2');
  const nov = ok(await api().get('/api/cash/expenses?from=2026-11-01&to=2026-11-30').set(as('owner')), 'nov');
  expect(nov.map(e => Number(e.amount)).sort((a, b) => a - b)).toEqual([200, 300, 500]);
  const lunchOnly = ok(await api().get(`/api/cash/expenses?categoryId=${ids.lunch}`).set(as('owner')), 'lunch');
  expect(lunchOnly.length).toBe(2);
  const sum = ok(await api().get('/api/cash/expenses/summary?from=2026-11-01&to=2026-11-30').set(as('owner')), 'sum');
  expect([Number(sum.total), Number(sum.paid), sum.count]).toEqual([1000, 1000, 3]);
  expect(sum.byHead.map(h => [h.name, Number(h.amount), h.count])).toEqual([['Medical', 500, 1], ['Staff lunch', 500, 2]]);
  const all = ok(await api().get('/api/cash/expenses/summary').set(as('owner')), 'all');
  expect(Number(all.total)).toBe(2000);
  expect(await Expense.count({ where: { warehouseId: ids.w } })).toBe(4);
});
