const requiredEnvVars = ['DB_HOST', 'DB_NAME', 'DB_USER', 'JWT_SECRET'];
const express = require('express');

const http = require('http');
const socket = require('./socket');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
require('dotenv').config();
for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    console.error(`[FATAL] Missing required environment variable: ${envVar}`);
    process.exit(1);
  }
}
const { sequelize } = require('./models');

const app = express();
const server = http.createServer(app);

// Disable Powered-By header
app.disable('x-powered-by');

// Security headers via Helmet (with script evaluation relaxed for local setup)
app.use(helmet({
  contentSecurityPolicy: false,
}));

// CORS Configuration
const allowedOrigins = process.env.CORS_ORIGIN 
  ? process.env.CORS_ORIGIN.split(',') 
  : ['http://localhost:5173'];

const corsOptions = {
  origin: function (origin, callback) {
    // Allow requests with no origin (like mobile apps or curl requests)
    // Or if origin is in the allowed list
    if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true
};
app.use(cors(corsOptions));

// Socket.io initialization with credentials and security CORS
const io = socket.init(server);

// Bulk import sends up to 2000 rows in one request; the 100 KB default refused big files.
app.use(express.json({ limit: '5mb' }));

// Global XSS Sanitization Middleware
function sanitizeHtml(str) {
  if (typeof str !== 'string') return str;
  return str.replace(/<script[^>]*>([\s\S]*?)<\/script>/gi, '')
            .replace(/on\w+="[^"]*"/gi, '')
            .replace(/on\w+='[^']*'/gi, '')
            .replace(/javascript:[^"']*/gi, '');
}
function sanitizeObject(obj) {
  if (!obj) return obj;
  for (let key in obj) {
    if (typeof obj[key] === 'string') {
      obj[key] = sanitizeHtml(obj[key]);
    } else if (typeof obj[key] === 'object') {
      sanitizeObject(obj[key]);
    }
  }
}
app.use((req, res, next) => {
  if (req.body) sanitizeObject(req.body);
  if (req.query) sanitizeObject(req.query);
  next();
});

// Rate Limiting (Brute force protection)
// Behind Nginx: TRUST_PROXY=1 makes req.ip the visitor, so the login limit is per person, not one shared IP.
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30, // Limit each IP to 30 login attempts per window
  message: { message: 'Too many login attempts from this IP, please try again after 15 minutes.' }
});
app.use('/api/auth/login', loginLimiter);
app.use('/api/auth/customer-login', loginLimiter);
// Landing-page attendance: one screen is shared by all staff, so a higher limit than sign-in.
app.use('/api/attendance/kiosk', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: { message: 'Too many attempts from this device, please try again after 15 minutes.' }
}));

// Routes
// Old single-store modules (legacy POS, inventory, customer portal, rides). They write to the
// old tables, not to the multi-warehouse stock, so they are off unless LEGACY_PORTAL=1.
const legacy = (name) => (process.env.LEGACY_PORTAL === '1'
  ? require(`./routes/${name}`)
  : (req, res) => res.status(410).json({ message: `The old ${name} module is switched off. Use the multi-warehouse screens.` }));
app.use('/api/public', legacy('public'));
app.use('/api/sales', legacy('sales'));
app.use('/api/returns', legacy('returns'));
app.use('/api/customers', legacy('customers'));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/inventory', legacy('inventory'));
app.use('/api/hr', require('./routes/hr'));
app.use('/api/users', require('./routes/users'));
app.use('/api/warehouses', require('./routes/warehouses'));
app.use('/api/roles', require('./routes/roles'));
app.use('/api/catalog', require('./routes/catalog'));
app.use('/api/stock', require('./routes/stock'));
app.use('/api/parties', require('./routes/parties'));
app.use('/api/purchase', require('./routes/purchase'));
app.use('/api/selling', require('./routes/selling'));
app.use('/api/credit', require('./routes/credit'));
app.use('/api/transfers', require('./routes/transfers'));
app.use('/api/gate-passes', require('./routes/gatepasses'));
app.use('/api/delivery-passes', require('./routes/deliveryPasses'));
app.use('/api/cash', require('./routes/cash'));
app.use('/api/approvals', require('./routes/approvals'));
app.use('/api/business', require('./routes/business'));
app.use('/api/analytics', require('./routes/analytics'));
app.use('/api/analytics/reports', require('./routes/moreReports'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/shifts', require('./routes/shifts'));
app.use('/api/manager', legacy('manager'));
app.use('/api/employees', require('./routes/employees'));
app.use('/api/attendance', require('./routes/attendance'));
app.use('/api/staff', require('./routes/staff'));
app.use('/api/leaves', require('./routes/leaves'));
app.use('/api/payroll', require('./routes/payroll'));
app.use('/api/expenses', legacy('expenses'));
app.use('/api/settings', legacy('settings'));
app.use('/api/suppliers', legacy('suppliers'));
app.use('/api/rides', legacy('rides'));
app.use('/api/reports', legacy('reports'));

// Production on one PC/server: serve the built frontend (frontend/dist) from the API,
// so branches only need http://<server-ip>:PORT. Set SERVE_FRONTEND=1 and run `npm run build` in frontend.
if (process.env.SERVE_FRONTEND === '1') {
  const path = require('path');
  const fs = require('fs');
  const dist = path.join(__dirname, '..', 'frontend', 'dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { maxAge: '1h', index: false }));
    app.get(/^(?!\/api|\/socket\.io).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
    console.log('Serving frontend from', dist);
  } else {
    console.warn('SERVE_FRONTEND=1 but frontend/dist not found. Run `npm run build` in frontend.');
  }
}

// Health Check Endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    database: 'connected',
    jwt: !!process.env.JWT_SECRET,
    socket: io ? 'running' : 'stopped',
    version: process.env.npm_package_version || '1.0.0',
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || 'development'
  });
});

// Basic route
app.get('/', (req, res) => {
  res.send('ERP API is running...');
});

// Socket.IO logic
io.on('connection', (socket) => {
  console.log('New client connected:', socket.id);
  
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 5002;


// Start server (skipped when required by tests)
function start() {
  return sequelize
    .authenticate()
    .then(() => {
      console.log('Database connection verified.');
      return sequelize.getQueryInterface().showAllTables().then(tables => {
        const requiredTables = ['users', 'roles', 'permissions', 'warehouses'];
        const missing = requiredTables.filter(t => !tables.includes(t));
        if (missing.length > 0) {
          console.error(`[FATAL] Missing required database tables: ${missing.join(', ')}. Please run 'npm run db:setup'`);
          process.exit(1);
        }
        // HOST=127.0.0.1 on a server behind Nginx, so the app is not reachable directly from the internet.
        server.listen(PORT, process.env.HOST || undefined, () => console.log(`Server running on port ${PORT}`));
      });
    })
    .catch(err => {
      console.error('[FATAL] Unable to connect to the database:', err.message);
      process.exit(1);
    });
}

if (require.main === module) start();

module.exports = { app, server, start };
