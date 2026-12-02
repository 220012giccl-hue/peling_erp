require('dotenv').config();
const jwt = require('jsonwebtoken');
const { User, UserSession } = require('../models');

if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is not set');
}

const SESSION_TOUCH_MS = 5 * 60 * 1000;

const auth = async (req, res, next) => {
  const authHeader = req.header('Authorization') || req.header('authorization');
  const token = authHeader?.split(' ')[1]?.trim();

  if (!token) {
    return res.status(401).json({ message: 'No token, authorization denied' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.isCustomer) {
      req.user = { id: decoded.id, role: 'customer', email: decoded.email, isCustomer: true };
      return next();
    }

    const user = await User.findByPk(decoded.id);
    if (!user) {
      return res.status(401).json({ message: 'Token is not valid' });
    }
    if (user.isActive === false) {
      return res.status(403).json({ message: 'Your account has been deactivated. Please contact administration.' });
    }

    // Every staff token belongs to a session that an admin can revoke.
    const session = decoded.sid ? await UserSession.findByPk(decoded.sid) : null;
    if (!session || session.userId !== user.id || session.revokedAt || session.expiresAt < new Date()) {
      return res.status(401).json({ message: 'Session ended. Please log in again.', code: 'SESSION_ENDED' });
    }
    if (!session.lastSeenAt || Date.now() - session.lastSeenAt.getTime() > SESSION_TOUCH_MS) {
      session.update({ lastSeenAt: new Date() }).catch(() => {});
    }

    // Until the password is changed, only the change-password and me endpoints work.
    if (user.mustChangePassword && !/\/api\/auth\/(change-password|skip-password-change|me|logout)/.test(req.originalUrl)) {
      return res.status(403).json({ message: 'Please change your password first.', code: 'MUST_CHANGE_PASSWORD' });
    }

    req.user = {
      id: user.id,
      role: user.role,
      email: user.email,
      name: user.name,
      isOwner: user.isOwner,
      allWarehouses: user.allWarehouses,
      permVersion: user.permVersion,
      defaultWarehouseId: user.defaultWarehouseId,
      sessionId: session.id,
    };
    next();
  } catch (err) {
    res.status(401).json({ message: 'Token is not valid' });
  }
};

// Legacy check used by the older routes (users.role). New routes use permit().
const roleCheck = (roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'Access denied: insufficient permissions' });
    }
    next();
  };
};

module.exports = { auth, roleCheck };
