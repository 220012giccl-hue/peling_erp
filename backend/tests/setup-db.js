// Jest global setup: fresh test database, migrated and seeded.
require('dotenv').config();
const mysql = require('mysql2/promise');

module.exports = async () => {
  process.env.DB_NAME = 'erp_paneling_test';
  process.env.OWNER_PASSWORD = 'Owner12345';
  process.env.OWNER_EMAIL = 'owner@test.local';
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST, port: process.env.DB_PORT || 3306, user: process.env.DB_USER, password: process.env.DB_PASS,
  });
  await conn.query('DROP DATABASE IF EXISTS `erp_paneling_test`');
  await conn.query('CREATE DATABASE `erp_paneling_test` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
  await conn.end();

  const migrator = require('../db/migrator');
  await migrator.up();
  const { sequelize, Role, Permission, RoleLimit } = require('../models');
  // An all-branch role for tests of rules that need a top non-owner user (the real Admin works in one branch).
  const top = await Role.create({ code: 'test_top', name: 'Test Top', rank: 90, scope: 'global', legacyRole: 'admin' });
  await top.setPermissions(await Permission.findAll());
  const admin = await Role.findOne({ where: { code: 'admin' } });
  const limits = await RoleLimit.findAll({ where: { roleId: admin.id }, raw: true });
  await RoleLimit.bulkCreate(limits.map(({ id, ...l }) => ({ ...l, roleId: top.id })));
  await sequelize.close();
};
