const uuidv7 = () => require('crypto').randomUUID();
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const UserSession = sequelize.define('UserSession', {
  id: { type: DataTypes.UUID, defaultValue: uuidv7, primaryKey: true },
  userId: { type: DataTypes.UUID, allowNull: false },
  userAgent: { type: DataTypes.STRING(255) },
  ip: { type: DataTypes.STRING(64) },
  expiresAt: { type: DataTypes.DATE, allowNull: false },
  lastSeenAt: { type: DataTypes.DATE },
  revokedAt: { type: DataTypes.DATE, allowNull: true },
  revokedReason: { type: DataTypes.STRING(80) },
}, {
  tableName: 'user_sessions', freezeTableName: true, timestamps: true,
  indexes: [{ fields: ['userId'] }],
});

module.exports = UserSession;
