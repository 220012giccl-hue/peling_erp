// ======================================================
// src/api.js
// COMPLETE API FILE
// ======================================================

import axios from 'axios';
import { mockDB } from './utils/mockDB';

// ======================================================
// AXIOS INSTANCE
// ======================================================

const API = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

// ======================================================
// AUTH TOKEN
// ======================================================

API.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');

    config.headers = config.headers || {};
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    // Selected warehouse ('all' for owner/admin overview)
    const warehouse = localStorage.getItem('erp_warehouse');
    if (warehouse && !config.headers['X-Warehouse-Id']) {
      config.headers['X-Warehouse-Id'] = warehouse;
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// ======================================================
// GLOBAL RESPONSE HANDLER
// ======================================================

API.interceptors.response.use(
  (response) => {
    return response;
  },

  (error) => {
    const status = error?.response?.status;
    const url = error?.config?.url || '';

    console.error('API ERROR:', {
      status,
      url,
      message: error?.response?.data?.message,
      data: error?.response?.data,
    });

    if (status === 403 && error?.response?.data?.code === 'MUST_CHANGE_PASSWORD') {
      if (window.location.pathname !== '/change-password') window.location.href = '/change-password';
    }

    if (status === 401) {
      const hadToken = !!error?.config?.headers?.Authorization;
      const onLogin = window.location.pathname === '/login';
      // Only a logged-in session that was ended sends the user back to login. A 401 on the
      // login page itself (or on a request that carried no token) must never reload the page.
      // Landing-page attendance and forgot password check a password of their own: a wrong one never ends the session.
      const ownPassword = ['/auth/login', '/auth/change-password', '/auth/forgot-password', '/auth/reset-password', '/attendance/kiosk'].some(u => url.includes(u));
      if (hadToken && !onLogin && !ownPassword) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('erp_warehouse');
        window.location.href = '/login';
      }
    }

    return Promise.reject(error);
  }
);

// ======================================================
// AUTH API
// ======================================================

export const authAPI = {
  login: (data) => API.post('/auth/login', data),
  getMe: () => API.get('/auth/me'),
  getPermissions: (warehouse) => API.get('/auth/me/permissions', { params: warehouse ? { warehouse } : {} }),
  changePassword: (data) => API.post('/auth/change-password', data),
  skipPasswordChange: () => API.post('/auth/skip-password-change'),
  logout: () => API.post('/auth/logout').catch(() => null),
};

// ======================================================
// WAREHOUSES / ROLES API
// ======================================================

export const warehousesAPI = {
  getAll: (params) => API.get('/warehouses', { params }),
  get: (id) => API.get(`/warehouses/${id}`),
  create: (data) => API.post('/warehouses', data),
  update: (id, data) => API.put(`/warehouses/${id}`, data),
  setStatus: (id, isActive) => API.put(`/warehouses/${id}/status`, { isActive }),
  updateSequence: (id, docType, data) => API.put(`/warehouses/${id}/sequences/${docType}`, data),
};

export const rolesAPI = {
  catalog: () => API.get('/roles/catalog'),
  getAll: () => API.get('/roles'),
  get: (id) => API.get(`/roles/${id}`),
  create: (data) => API.post('/roles', data),
  clone: (id, data) => API.post(`/roles/${id}/clone`, data),
  update: (id, data) => API.put(`/roles/${id}`, data),
  setPermissions: (id, permissions) => API.put(`/roles/${id}/permissions`, { permissions }),
  setLimits: (id, limits) => API.put(`/roles/${id}/limits`, { limits }),
};

// ======================================================
// SALES API
// ======================================================

export const salesAPI = {
  getAnalytics: (params) => API.get('/sales/analytics', { params }),
  getHistory: (params) => API.get('/sales/history', { params }),
  getHeldSales: () => API.get('/sales/held'),
  getTodayStats: () => API.get('/sales/stats'),
  createSale: (data) => API.post('/sales', data),
  voidSale: (id, reason) => API.post(`/sales/${id}/void`, { reason }),
  applyPromo: (code) => API.post('/sales/discount', { code }),
  getEOD: () => API.get('/sales/eod'),
  closeEOD: (data) => API.post('/sales/eod/close', data),
};

// ======================================================
// CUSTOMER API
// ======================================================

export const customerAPI = {
  getCustomers: (params) => API.get('/customers', { params }),
  search: (query) => API.get('/customers/search', { params: { query } }),
  create: (data) => API.post('/customers', data),
  delete: (id) => API.delete(`/customers/${id}`),
  getHistory: (id) => API.get(`/customers/${id}/history`),
  getOutstanding: () => API.get('/customers/outstanding'),
  redeemLoyalty: (data) => API.post('/customers/loyalty/redeem', data),
  payCredit: (data) => API.post('/customers/credit/pay', data),
};

// ======================================================
// INVENTORY API
// ======================================================

export const inventoryAPI = {
  getProducts: (params) => API.get('/inventory/products', { params }),
  getCategories: () => API.get('/inventory/categories'),
  addProduct: (data) => API.post('/inventory/products', data),
  updateProduct: (id, data) => API.put(`/inventory/products/${id}`, data),
  getAlerts: () => API.get('/inventory/alerts'),
  restock: (data) => API.post('/inventory/restock', data),
  adjustStock: (data) => API.post('/inventory/adjust', data),
  getMovementLogs: () => API.get('/inventory/logs'),
  importCSV: (data) => API.post('/inventory/import', data),
  getPredictive: () => API.get('/inventory/predictive'),
  autoGeneratePO: () => API.post('/inventory/auto-po'),
  getAutoDiscount: () => API.get('/inventory/auto-discount'),
};

// ======================================================
// HR API
// ======================================================

export const hrAPI = {
  getEmployees: () =>
    Promise.resolve({
      data: mockDB.data.employees,
    }),

  addEmployee: async (data) => {
    const employee = await mockDB.addEmployee(data);

    return {
      data: employee,
    };
  },

  getStats: async () => {
    const stats = await mockDB.getStats();

    return {
      data: stats,
    };
  },
};

// ======================================================
// SHIFT API
// ======================================================

export const shiftAPI = {
  getActiveShift: () =>
    API.get('/shifts/active'),

  startShift: () =>
    API.post('/shifts/start'),

  endShift: () =>
    API.post('/shifts/end'),

  getHistory: () =>
    API.get('/shifts/history'),
};

// ======================================================
// MANAGER API
// ======================================================

export const managerAPI = {
  getDashboard: () => API.get('/manager/dashboard'),
  getSalesSummary: (range) => API.get(`/manager/sales-summary?range=${range}`),
  
  getEmployees: () =>
    Promise.resolve({
      data: mockDB.data.employees,
    }),

  getPendingLeaves: () =>
    API.get('/leaves/pending'),

  updateLeave: (id, data) =>
    API.put(`/manager/leaves/${id}`, data),

  getActiveStaff: () =>
    API.get('/manager/staff/active'),
};

// ======================================================
// SETTINGS API
// ======================================================

export const settingsAPI = {
  get: () =>
    API.get('/settings'),

  update: (data) =>
    API.post('/settings', data),
};

// ======================================================
// EMPLOYEE API
// ======================================================

export const employeeAPI = {
  getAll: () =>
    Promise.resolve({
      data: mockDB.data.employees,
    }),

  getById: (id) =>
    Promise.resolve({
      data: mockDB.data.employees.find(
        (employee) =>
          String(employee.id) === String(id) ||
          String(employee._id) === String(id) ||
          String(employee.employeeId) === String(id)
      ),
    }),

  create: async (data) => {
    const employee = await mockDB.addEmployee(data);

    return {
      data: employee,
    };
  },

  update: async (id, data) => {
    const employee = await mockDB.updateEmployee(
      id,
      data
    );

    return {
      data: employee,
    };
  },

  delete: (id) =>
    Promise.resolve({
      data: {
        id,
        message: 'Employee deleted successfully',
      },
    }),

  getDepartments: () =>
    Promise.resolve({
      data: mockDB.data.departments,
    }),

  getProjects: () =>
    Promise.resolve({
      data: mockDB.data.projects,
    }),

  getDesignations: () =>
    API.get('/employees/designations'),

  resetPassword: (id, newPassword) =>
    API.post(
      `/employees/${id}/reset-password`,
      {
        newPassword,
      }
    ),
};

// ======================================================
// USERS API
// ======================================================

export const usersAPI = {
  getAll: (params) => API.get('/users', { params }),
  get: (id) => API.get(`/users/${id}`),
  create: (data) => API.post('/users', data),
  updateProfile: (id, data) => API.put(`/users/${id}`, data),
  updateCredentials: (id, data) => API.put(`/users/${id}/credentials`, data),
  resetPassword: (id, password) => API.post(`/users/${id}/reset-password`, password ? { password } : {}),
  unlock: (id) => API.post(`/users/${id}/unlock`),
  setStatus: (id, isActive) => API.put(`/users/${id}/status`, { isActive }),
  getSessions: (id) => API.get(`/users/${id}/sessions`),
  revokeSessions: (id) => API.delete(`/users/${id}/sessions`),
  setWarehouseRoles: (id, data) => API.put(`/users/${id}/warehouse-roles`, data),
  addOverride: (id, data) => API.post(`/users/${id}/overrides`, data),
  removeOverride: (id, overrideId) => API.delete(`/users/${id}/overrides/${overrideId}`),
  getEffective: (id, warehouse) => API.get(`/users/${id}/effective`, { params: { warehouse } }),
  getHistory: (id) => API.get(`/users/${id}/history`),
};

// ======================================================
// ATTENDANCE API
// ======================================================

export const attendanceAPI = {
  getToday: () =>
    Promise.resolve({
      data: mockDB.data.attendance.filter(
        (attendance) =>
          attendance.date ===
          new Date()
            .toISOString()
            .split('T')[0]
      ),
    }),

  getActive: () =>
    Promise.resolve({
      data: mockDB.data.attendance.filter(
        (attendance) =>
          !attendance.clockOut
      ),
    }),

  getMyActive: () =>
    Promise.resolve({
      data: mockDB.data.attendance.filter(
        (attendance) =>
          !attendance.clockOut &&
          attendance.employeeId === 'EMP-001'
      ),
    }),

  getMyHistory: () =>
    Promise.resolve({
      data: mockDB.data.attendance.filter(
        (attendance) =>
          attendance.employeeId === 'EMP-001'
      ),
    }),

  clockIn: (data) =>
    Promise.resolve({
      data: {
        ...data,
        message: 'Clocked in successfully',
      },
    }),

  clockOut: () =>
    Promise.resolve({
      data: {
        message: 'Clocked out successfully',
      },
    }),
};

// ======================================================
// OVERTIME API
// ======================================================

export const overtimeAPI = {
  getPending: () =>
    mockDB.getOvertime().then((data) => ({
      data: Array.isArray(data)
        ? data.filter(
            (item) =>
              String(item.status).toLowerCase() ===
              'pending'
          )
        : [],
    })),

  getAll: () =>
    mockDB.getOvertime().then((data) => ({
      data: Array.isArray(data)
        ? data
        : [],
    })),

  approve: (id) =>
    mockDB
      .updateOvertimeStatus(id, 'Approved')
      .then((data) => ({
        data,
      })),

  reject: (id) =>
    mockDB
      .updateOvertimeStatus(id, 'Rejected')
      .then((data) => ({
        data,
      })),
};

// ======================================================
// LEAVE API
// ======================================================

export const leaveAPI = {
  // ----------------------------------------------------
  // APPLY
  // ----------------------------------------------------

  apply: async (data) => {
    try {
      const response = await API.post(
        '/leaves/apply',
        data
      );

      return response;
    } catch (error) {
      console.error(
        'Apply Leave Error:',
        error?.response?.data || error
      );

      throw error;
    }
  },

  // ----------------------------------------------------
  // MY LEAVES
  // ----------------------------------------------------

  getMy: async () => {
    try {
      const response = await API.get(
        '/leaves/my'
      );

      return response;
    } catch (error) {
      console.error(
        'Get My Leaves Error:',
        error?.response?.data || error
      );

      throw error;
    }
  },

  // ----------------------------------------------------
  // MY BALANCE
  // ----------------------------------------------------

  getMyBalance: async () => {
    try {
      const response = await API.get(
        '/leaves/my-balance'
      );

      return response;
    } catch (error) {
      console.error(
        'Get My Leave Balance Error:',
        error?.response?.data || error
      );

      throw error;
    }
  },

  // ----------------------------------------------------
  // GET ALL LEAVES
  // ----------------------------------------------------

  getAll: async () => {
    try {
      const response = await API.get(
        '/leaves'
      );

      let leaves = [];

      if (Array.isArray(response.data)) {
        leaves = response.data;
      } else if (
        Array.isArray(response.data?.leaves)
      ) {
        leaves = response.data.leaves;
      } else if (
        Array.isArray(response.data?.data)
      ) {
        leaves = response.data.data;
      } else if (
        Array.isArray(response.data?.rows)
      ) {
        leaves = response.data.rows;
      }

      return {
        ...response,
        data: leaves,
      };
    } catch (error) {
      console.error(
        'Get All Leaves Error:',
        error?.response?.data || error
      );

      throw error;
    }
  },

  // ----------------------------------------------------
  // GET PENDING LEAVES
  // ----------------------------------------------------

  getPending: async () => {
    try {
      const response = await API.get(
        '/leaves/pending'
      );

      let leaves = [];

      if (Array.isArray(response.data)) {
        leaves = response.data;
      } else if (
        Array.isArray(response.data?.leaves)
      ) {
        leaves = response.data.leaves;
      } else if (
        Array.isArray(response.data?.data)
      ) {
        leaves = response.data.data;
      } else if (
        Array.isArray(response.data?.rows)
      ) {
        leaves = response.data.rows;
      }

      return {
        ...response,
        data: leaves,
      };
    } catch (error) {
      console.error(
        'Get Pending Leaves Error:',
        error?.response?.data || error
      );

      throw error;
    }
  },

  // ----------------------------------------------------
  // UPDATE STATUS
  // ----------------------------------------------------

  updateStatus: async (
    id,
    status,
    reason = ''
  ) => {
    try {
      if (
        id === undefined ||
        id === null ||
        id === ''
      ) {
        throw new Error(
          'Leave ID is required.'
        );
      }

      const normalizedStatus = String(
        status || ''
      )
        .trim()
        .toLowerCase();

      const allowedStatuses = [
        'approved',
        'rejected',
        'withdrawn',
      ];

      if (
        !allowedStatuses.includes(
          normalizedStatus
        )
      ) {
        throw new Error(
          `Invalid leave status: ${normalizedStatus}`
        );
      }

      const payload = {
        status: normalizedStatus,

        rejectionReason:
          normalizedStatus === 'rejected'
            ? String(reason || '').trim() ||
              'Leave request rejected.'
            : null,
      };

      console.log(
        'UPDATE LEAVE STATUS:',
        {
          id,
          payload,
        }
      );

      const response = await API.put(
        `/leaves/${id}/status`,
        payload
      );

      return response;
    } catch (error) {
      console.error(
        'Update Leave Status Error:',
        error?.response?.data || error
      );

      throw error;
    }
  },

  // ----------------------------------------------------
  // APPROVE
  // ----------------------------------------------------

  approve: async (id) => {
    return leaveAPI.updateStatus(
      id,
      'approved'
    );
  },

  // ----------------------------------------------------
  // REJECT
  // ----------------------------------------------------

  reject: async (
    id,
    reason = ''
  ) => {
    return leaveAPI.updateStatus(
      id,
      'rejected',
      reason
    );
  },

  // ----------------------------------------------------
  // WITHDRAW
  // ----------------------------------------------------

  withdraw: async (id) => {
    return leaveAPI.updateStatus(
      id,
      'withdrawn'
    );
  },

  // ----------------------------------------------------
  // EMPLOYEE LEAVE HISTORY
  // ----------------------------------------------------

  getByEmployee: async (id) => {
    try {
      if (
        id === undefined ||
        id === null ||
        id === ''
      ) {
        throw new Error(
          'Employee ID is required.'
        );
      }

      return await API.get(
        `/leaves/employee/${id}`
      );
    } catch (error) {
      console.error(
        'Get Employee Leaves Error:',
        error?.response?.data || error
      );

      throw error;
    }
  },

  // ----------------------------------------------------
  // EMPLOYEE BALANCE
  // ----------------------------------------------------

  getBalanceByEmployee: async (id) => {
    try {
      if (
        id === undefined ||
        id === null ||
        id === ''
      ) {
        throw new Error(
          'Employee ID is required.'
        );
      }

      return await API.get(
        `/leaves/balance/${id}`
      );
    } catch (error) {
      console.error(
        'Get Employee Leave Balance Error:',
        error?.response?.data || error
      );

      throw error;
    }
  },
};

// ======================================================
// PAYROLL API
// ======================================================

export const payrollAPI = {
  run: (month, year) =>
    Promise.resolve({
      data: [],
    }),

  getHistory: () =>
    Promise.resolve({
      data: [],
    }),

  getPayslips: (runId) =>
    API.get(
      `/payroll/runs/${runId}/payslips`
    ),

  updatePayslip: (id, data) =>
    API.put(
      `/payroll/payslips/${id}`,
      data
    ),

  finalizeRun: (runId) =>
    API.put(
      `/payroll/runs/${runId}/finalize`
    ),
};

// ======================================================
// EXPENSE API
// ======================================================

export const expenseAPI = {
  getAll: () =>
    Promise.resolve({
      data: [
        {
          id: 1,
          date: '2026-08-01',
          description: 'Office Supplies',
          amount: 350,
          category: 'Admin',
          status: 'Approved',
          employeeId: 'EMP-002',
        },
        {
          id: 2,
          date: '2026-08-05',
          description: 'Site Transportation',
          amount: 1200,
          category: 'Logistics',
          status: 'Pending',
          employeeId: 'EMP-001',
        },
      ],
    }),

  getPending: () =>
    Promise.resolve({
      data: [
        {
          id: 2,
          date: '2026-08-05',
          description: 'Site Transportation',
          amount: 1200,
          category: 'Logistics',
          status: 'Pending',
          employeeId: 'EMP-001',
        },
      ],
    }),

  add: (data) =>
    Promise.resolve({
      data: {
        ...data,
        id: Date.now(),
      },
    }),

  update: (id, data) =>
    Promise.resolve({
      data: {
        ...data,
        id,
      },
    }),

  delete: (id) =>
    Promise.resolve({
      data: {
        id,
        message: 'Expense deleted',
      },
    }),

  updateStatus: (id, status) =>
    Promise.resolve({
      data: {
        id,
        status,
      },
    }),
};

// ======================================================
// SUPPLIER API
// ======================================================

export const supplierAPI = {
  getAll: () =>
    API.get('/suppliers'),

  add: (data) =>
    API.post('/suppliers', data),

  update: (id, data) =>
    API.put(
      `/suppliers/${id}`,
      data
    ),

  createOrder: (data) =>
    API.post(
      '/suppliers/orders',
      data
    ),

  getOrders: () =>
    API.get('/suppliers/orders'),

  receiveOrder: (id, data) =>
    API.put(
      `/suppliers/orders/${id}/receive`,
      data
    ),
};

// ======================================================
// ADMIN API
// ======================================================

export const adminAPI = {
  getDashboardStats: () =>
    API.get('/admin/dashboard'),

  getAuditLogs: (params) =>
    API.get(
      '/admin/audit-logs',
      {
        params,
      }
    ),

  getSettings: () =>
    API.get('/admin/settings'),

  updateSettings: (data) =>
    API.put(
      '/admin/settings',
      data
    ),
};

// ======================================================
// RIDES API
// ======================================================

export const ridesAPI = {
  getAll: () =>
    API.get('/rides'),

  create: (data) =>
    API.post('/rides', data),

  getDrivers: () =>
    API.get('/rides/drivers'),

  assign: (id, driverId) =>
    API.put(
      `/rides/${id}/assign`,
      {
        driverId,
      }
    ),

  updateStatus: (id, status) =>
    API.put(
      `/rides/${id}/status`,
      {
        status,
      }
    ),
};

// ======================================================
// REPORTS API
// ======================================================

export const reportsAPI = {
  getRevenue: (params) => API.get('/reports/revenue', { params }),
  getPnL: (params) => API.get('/reports/pnl', { params }),
  getTopProducts: (limit) => API.get('/reports/topproducts', { params: { limit } }),
  getSalesperson: () => API.get('/reports/salesperson'),
  getDaily: () => API.get('/reports/daily'),
  getInventoryValuation: () => API.get('/reports/inventory-valuation'),
  getDeadStock: () => API.get('/reports/dead-stock'),
  getCustomerReport: (id) => API.get(`/reports/customer/${id}`),
};

// ======================================================
// ADVANCE API
// ======================================================

export const advanceAPI = {
  request: (data) =>
    API.post(
      '/payroll/advance/request',
      data
    ),

  getMy: () =>
    API.get(
      '/payroll/advance/my'
    ),

  getAll: () =>
    Promise.resolve({
      data: mockDB.data.loans,
    }),

  approve: (id, status) =>
    API.put(
      `/payroll/advance/${id}/approve`,
      {
        status,
      }
    ),
};

// ======================================================
// DEFAULT EXPORT
// ======================================================

export const returnAPI = {
  getAll: () => API.get('/returns'),
  getById: (id) => API.get(`/returns/${id}`),
  create: (data) => API.post('/returns', data),
  updateStatus: (id, status) => API.patch(`/returns/${id}/status`, { status }),
  complete: (id) => API.patch(`/returns/${id}/complete`),
};

export default API;
// ======================================================
// MULTI-WAREHOUSE ERP API (catalog, stock, purchase, selling, transfers, gate pass, cash, reports)
// ======================================================

export const erp = {
  get: (url, params) => API.get(url, { params }),
  post: (url, data) => API.post(url, data),
  put: (url, data) => API.put(url, data),
  del: (url) => API.delete(url),
  delete: (url) => API.delete(url), // same as del; both names are used
};
