import React from 'react';

import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  useLocation,
} from 'react-router-dom';

import {
  AnimatePresence,
  motion,
} from 'framer-motion';

import Sidebar from './components/Sidebar';
import ThemeToggle from './components/ThemeToggle';
import NotificationCenter from './components/NotificationCenter';
import TourProvider from './components/tour/Tour';
import { isHiddenScreen } from './utils/features';

// ======================================================
// PAGES
// ======================================================

import HR from './pages/HR';

import Employees from './pages/Employees';
import AddEmployee from './pages/AddEmployee';
import EmployeeProfile from './pages/EmployeeProfile';

import Users from './pages/Users';
import Attendance from './pages/Attendance';
import Leaves from './pages/Leaves';

// ======================================================
// NEW EMPLOYEE LEAVE FORM
// ======================================================

import EmployeeLeaveForm from './pages/EmployeeLeaveForm';

import Payroll from './pages/Payroll';
import ShiftAudit from './pages/ShiftAudit';

import Login from './pages/Login';
import Landing from './pages/Landing';

import ChangePassword from './pages/ChangePassword';
import Warehouses from './pages/Warehouses';
import RolesPermissions from './pages/RolesPermissions';
import ErpDashboard from './pages/erp/Dashboard';
import Items from './pages/erp/Items';
import Stock from './pages/erp/Stock';
import Purchases from './pages/erp/Purchases';
import PurchaseOrderForm from './pages/erp/PurchaseOrderForm';
import { RetailPOS, Wholesale } from './pages/erp/Sell';
import Invoices from './pages/erp/Invoices';
import ErpCustomers from './pages/erp/Customers';
import Transfers from './pages/erp/Transfers';
import Gate from './pages/erp/Gate';
import Cash from './pages/erp/Cash';
import Approvals from './pages/erp/Approvals';
import ErpReports from './pages/erp/ErpReports';
import BusinessSettings from './pages/erp/BusinessSettings';
import PrintDoc from './pages/erp/PrintDoc';
import PrintStatement from './pages/erp/PrintStatement';
import ErpCredit from './pages/erp/Credit';
import ShopkeeperPasses from './pages/erp/ShopkeeperPasses';
import Welcome from './pages/erp/Welcome';

// ======================================================
// AUTH
// ======================================================

import {
  AuthProvider,
  useAuth,
} from './context/AuthContext';

import {
  LanguageProvider,
  useLanguage,
} from './context/LanguageContext';

import {
  ThemeProvider,
} from './context/ThemeContext';

import PrivateRoute from './components/PrivateRoute';

import {
  getDefaultRoute,
} from './utils/routing';

// ======================================================
// PAGE TRANSITION
// ======================================================

const PageTransition = ({ children }) => (
  <motion.div
    initial={{
      opacity: 0,
      y: 15,
    }}
    animate={{
      opacity: 1,
      y: 0,
    }}
    exit={{
      opacity: 0,
      y: -15,
    }}
    transition={{
      duration: 0.4,
      ease: [0.22, 1, 0.36, 1],
    }}
  >
    {children}
  </motion.div>
);

// ======================================================
// APP CONTENT
// ======================================================

function AppContent() {
  const {
    token,
    user,
    logout,
  } = useAuth();

  const location = useLocation();
  const [menuOpen, setMenuOpen] = React.useState(false);
  React.useEffect(() => { setMenuOpen(false); }, [location.pathname]);

  const {
    isRTL,
  } = useLanguage();

  // ====================================================
  // PUBLIC ROUTES
  // ====================================================

  if (!token) {
    return (
      <Routes>

        {/* LANDING */}

        <Route
          path="/"
          element={<Landing />}
        />

        {/* LOGIN */}

        <Route
          path="/login"
          element={<Login />}
        />

        {/* PUBLIC FALLBACK */}

        <Route
          path="*"
          element={
            <Navigate
              to="/"
              replace
            />
          }
        />

      </Routes>
    );
  }

  // ====================================================
  // FORCED PASSWORD CHANGE (after admin reset / first login)
  // ====================================================

  if (user?.mustChangePassword) {
    return (
      <Routes>
        <Route path="*" element={<ChangePassword />} />
      </Routes>
    );
  }

  if (location.pathname.startsWith('/print/')) {
    return (
      <Routes>
        <Route path="/print/statement/:id" element={<PrivateRoute><PrintStatement /></PrivateRoute>} />
        <Route path="/print/:docType/:id" element={<PrivateRoute><PrintDoc /></PrivateRoute>} />
      </Routes>
    );
  }

  if (isHiddenScreen(location.pathname)) {
    return <Navigate to="/" replace />;
  }

  // ====================================================
  // SIDEBAR / MAIN CONTENT
  // ====================================================

  // ====================================================
  // AUTHENTICATED APP
  // ====================================================

  return (
    <TourProvider>
    <div
      className="
        flex
        min-h-screen
        bg-body
        relative
        text-text-main
        font-sans
        overflow-hidden
      "
    >

      {/* ==================================================
          BACKGROUND ORBS
      ================================================== */}

      <div className="orb-container">

        <div className="orb orb-1" />

        <div className="orb orb-2" />

      </div>

      {/* ==================================================
          SIDEBAR
      ================================================== */}

      <Sidebar
        onLogout={logout}
        user={user}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
      />

      <div className="erp-topbar">
        <button onClick={() => setMenuOpen(true)} aria-label="Menu" style={{ width: 40, height: 40, borderRadius: 10, border: '1px solid var(--border-main)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: 20, cursor: 'pointer' }}>☰</button>
        <ThemeToggle compact />
        <span style={{ fontWeight: 900, color: 'var(--text-main)', fontSize: 15, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', paddingRight: 56 }}>{user?.name}</span>
      </div>

      {/* ==================================================
          NOTIFICATIONS
      ================================================== */}

      <NotificationCenter
        user={user}
      />


      {/* ==================================================
          MAIN
      ================================================== */}

      <div
        className={`erp-main flex-1 flex flex-col relative ${isRTL ? 'rtl' : ''}`}
        style={undefined}
      >

        <div
          className="
            flex-1
            overflow-y-auto
          "
        >

          <AnimatePresence
            mode="wait"
          >

            <Routes
              location={location}
              key={location.pathname}
            >

              {/* ========================================
                  DASHBOARD
              ======================================== */}

              <Route
                path="/"
                element={
                  <PrivateRoute perm={['dashboard.view', 'dashboard.all']}>
                    <PageTransition>
                      <ErpDashboard />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  MANAGER
              ======================================== */}

              

              {/* ========================================
                  RETURNS
              ======================================== */}

              

              {/* ========================================
                  CUSTOMER ORDERS (Portal)
              ======================================== */}

              

              {/* ========================================
                  INVENTORY
              ======================================== */}

              

              {/* ========================================
                  SALES
              ======================================== */}

              

              {/* ========================================
                  SALES HISTORY
              ======================================== */}

              

              {/* ========================================
                  REVENUE
              ======================================== */}

              

              {/* ========================================
                  HR
              ======================================== */}

              <Route
                path="/hr"
                element={
                  <PrivateRoute
                    roles={[
                      'admin',
                      'hr',
                    ]}
                  >
                    <PageTransition>
                      <HR />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  EMPLOYEES
              ======================================== */}

              <Route
                path="/employees"
                element={
                  <PrivateRoute
                    roles={[
                      'admin',
                      'hr',
                      'manager',
                    ]}
                  >
                    <PageTransition>
                      <Employees />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  ADD EMPLOYEE
              ======================================== */}

              <Route
                path="/employees/add"
                element={
                  <PrivateRoute
                    roles={[
                      'admin',
                      'hr',
                    ]}
                  >
                    <PageTransition>
                      <AddEmployee />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  EMPLOYEE PROFILE
              ======================================== */}

              <Route
                path="/employee/:id"
                element={
                  <PrivateRoute
                    roles={[
                      'admin',
                      'hr',
                      'manager',
                    ]}
                  >
                    <PageTransition>
                      <EmployeeProfile />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  ATTENDANCE
              ======================================== */}

              <Route
                path="/attendance"
                element={
                  <PrivateRoute
                    roles={[
                      'admin',
                      'manager',
                      'cashier',
                      'hr',
                      'inventory',
                      'finance',
                      'staff',
                      'operations',
                      'pharmacist',
                      'expenses',
                    ]}
                  >
                    <PageTransition>
                      <Attendance />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  SHIFT AUDIT
              ======================================== */}

              <Route
                path="/shift-audit"
                element={
                  <PrivateRoute
                    roles={[
                      'admin',
                      'hr',
                    ]}
                  >
                    <PageTransition>
                      <ShiftAudit />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  ADMIN / HR LEAVES MANAGEMENT
              ======================================== */}

              <Route
                path="/leaves"
                element={
                  <PrivateRoute
                    roles={[
                      'admin',
                      'manager',
                      'cashier',
                      'hr',
                      'inventory',
                      'finance',
                      'staff',
                      'operations',
                      'pharmacist',
                      'expenses',
                    ]}
                  >
                    <PageTransition>
                      <Leaves />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  EMPLOYEE APPLY FOR LEAVE
              ======================================== */}


<Route
  path="/employee/apply-leave"
  element={
    <PrivateRoute
      roles={[
        'admin',
        'manager',
        'cashier',
        'hr',
        'inventory',
        'finance',
        'staff',
        'operations',
        'pharmacist',
        'expenses',
      ]}
    >
      <PageTransition>
        <EmployeeLeaveForm />
      </PageTransition>
    </PrivateRoute>
  }
/>
             

              {/* ========================================
                  PAYROLL
              ======================================== */}

              <Route
                path="/payroll"
                element={
                  <PrivateRoute
                    roles={[
                      'admin',
                      'hr',
                    ]}
                  >
                    <PageTransition>
                      <Payroll />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  PROJECT COSTING
              ======================================== */}

              

              {/* ========================================
                  LOANS
              ======================================== */}

              

              {/* ========================================
                  BI DASHBOARD
              ======================================== */}

              

              {/* ========================================
                  REPORTS
              ======================================== */}

              

              {/* ========================================
                  ALERTS
              ======================================== */}

              

              {/* ========================================
                  OVERTIME
              ======================================== */}

              

              {/* ========================================
                  MIGRATION
              ======================================== */}

              

              {/* ========================================
                  SUPPLIERS
              ======================================== */}

              

              {/* ========================================
                  CUSTOMERS
              ======================================== */}

              <Route
                path="/credit"
                element={
                  <PrivateRoute perm="customer.view">
                    <PageTransition>
                      <ErpCredit />
                    </PageTransition>
                  </PrivateRoute>
                }
              />
              <Route
                path="/customers"
                element={
                  <PrivateRoute perm="customer.view">
                    <PageTransition>
                      <ErpCustomers />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  EXPENSES
              ======================================== */}

              

              {/* Old screens now live in the multi-warehouse modules */}
              <Route path="/sales" element={<Navigate to="/pos" replace />} />
              <Route path="/sales/history" element={<Navigate to="/invoices" replace />} />
              <Route path="/inventory" element={<Navigate to="/items" replace />} />
              <Route path="/returns" element={<Navigate to="/invoices" replace />} />
              <Route path="/suppliers" element={<Navigate to="/purchases" replace />} />
              <Route path="/expenses" element={<Navigate to="/cash" replace />} />
              <Route path="/reports" element={<Navigate to="/business-reports" replace />} />
              <Route path="/revenue" element={<Navigate to="/customers" replace />} />
              <Route path="/manager" element={<Navigate to="/" replace />} />
              <Route path="/eod" element={<Navigate to="/cash" replace />} />
              <Route path="/bi-dashboard" element={<Navigate to="/" replace />} />
              <Route path="/customer-orders" element={<Navigate to="/welcome" replace />} />
              <Route path="/delivery" element={<Navigate to="/gate" replace />} />

              {/* ========================================
                  MULTI-WAREHOUSE ERP
              ======================================== */}

              <Route
                path="/items"
                element={
                  <PrivateRoute perm={'product.view'}>
                    <PageTransition>
                      <Items />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/stock"
                element={
                  <PrivateRoute perm={['stock.view', 'stock.viewAll']}>
                    <PageTransition>
                      <Stock />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/purchases/orders/new"
                element={
                  <PrivateRoute perm={['po.create']}>
                    <PageTransition>
                      <PurchaseOrderForm />
                    </PageTransition>
                  </PrivateRoute>
                }
              />
              <Route
                path="/purchases/orders/:id"
                element={
                  <PrivateRoute perm={['po.create']}>
                    <PageTransition>
                      <PurchaseOrderForm />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/purchases"
                element={
                  <PrivateRoute perm={['po.view', 'grn.create', 'pbill.create', 'supplier.view']}>
                    <PageTransition>
                      <Purchases />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/pos"
                element={
                  <PrivateRoute perm={'sale.retail.create'}>
                    <PageTransition>
                      <RetailPOS />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/wholesale"
                element={
                  <PrivateRoute perm={'sale.wholesale.create'}>
                    <PageTransition>
                      <Wholesale />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/invoices"
                element={
                  <PrivateRoute perm={['sale.view', 'sale.viewAll']}>
                    <PageTransition>
                      <Invoices />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/transfers"
                element={
                  <PrivateRoute perm={['transfer.request', 'transfer.approve', 'transfer.dispatch', 'transfer.receive']}>
                    <PageTransition>
                      <Transfers />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/delivery-passes"
                element={
                  <PrivateRoute perm="deliverypass.view">
                    <PageTransition>
                      <ShopkeeperPasses />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/gate"
                element={
                  <PrivateRoute perm={['gatepass.view', 'report.gatepass']}>
                    <PageTransition>
                      <Gate />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/cash"
                element={
                  <PrivateRoute perm={['cash.view', 'expense.create', 'expense.approve', 'spay.create']}>
                    <PageTransition>
                      <Cash />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/approvals"
                element={
                  <PrivateRoute perm={['approval.view', 'po.approve', 'stock.adjust.approve', 'expense.approve', 'sale.discount.approve']}>
                    <PageTransition>
                      <Approvals />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/business-reports"
                element={
                  <PrivateRoute perm={['report.sales', 'report.purchase', 'report.stock', 'report.cash', 'report.tax', 'report.gatepass', 'report.profit']}>
                    <PageTransition>
                      <ErpReports />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/settings"
                element={
                  <PrivateRoute perm={['settings.view', 'settings.manage']}>
                    <PageTransition>
                      <BusinessSettings />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route path="/welcome" element={<PrivateRoute><Welcome /></PrivateRoute>} />

              {/* ========================================
                  WAREHOUSES / ROLES / PASSWORD
              ======================================== */}

              <Route
                path="/warehouses"
                element={
                  <PrivateRoute perm="warehouse.view">
                    <PageTransition>
                      <Warehouses />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/roles"
                element={
                  <PrivateRoute perm={['role.manage', 'user.access.edit']}>
                    <PageTransition>
                      <RolesPermissions />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              <Route
                path="/change-password"
                element={
                  <PrivateRoute>
                    <ChangePassword />
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  USERS
              ======================================== */}

              <Route
                path="/users"
                element={
                  <PrivateRoute perm="user.view">
                    <PageTransition>
                      <Users />
                    </PageTransition>
                  </PrivateRoute>
                }
              />

              {/* ========================================
                  EOD
              ======================================== */}

              

              {/* ========================================
                  DELIVERY
              ======================================== */}

              

              {/* ========================================
                  FALLBACK
              ======================================== */}

              <Route
                path="*"
                element={
                  <Navigate
                    to={getDefaultRoute(user?.role)}
                    replace
                  />
                }
              />

            </Routes>

          </AnimatePresence>

        </div>

      </div>

    </div>
    </TourProvider>
  );
}

// ======================================================
// MAIN APP
// ======================================================

function App() {
  return (
    <ThemeProvider>
      <LanguageProvider>

        <AuthProvider>

          <Router
            future={{
              v7_startTransition: true,
              v7_relativeSplatPath: true,
            }}
          >

            <AppContent />

          </Router>

        </AuthProvider>

      </LanguageProvider>
    </ThemeProvider>
  );
}

export default App;