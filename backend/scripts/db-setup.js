// Creates the database if it does not exist, then runs all pending migrations
// (baseline tables + system seed). Never drops data.
require('dotenv').config();
const mysql = require('mysql2/promise');

(async () => {
  const name = process.env.DB_NAME;
  if (!/^[A-Za-z0-9_]+$/.test(name || '')) throw new Error('DB_NAME must be letters, numbers or _');
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST, port: process.env.DB_PORT || 3306, user: process.env.DB_USER, password: process.env.DB_PASS,
  });
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.end();
  console.log(`Database ${name} ready.`);

  const migrator = require('../db/migrator');
  await migrator.up();
  const { sequelize } = require('../models');
  await sequelize.close();
  console.log('Migrations complete.');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
