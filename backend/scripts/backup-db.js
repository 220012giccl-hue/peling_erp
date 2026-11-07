// Daily database backup with mysqldump → backend/backups/<db>-YYYY-MM-DD-HHmm.sql.gz
// Keeps the newest 30 files. Usage: npm run db:backup   (set MYSQLDUMP in .env if not found)
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');

const CANDIDATES = [
  process.env.MYSQLDUMP,
  'C:/xampp/mysql/bin/mysqldump.exe',
  'C:/Program Files/MySQL/MySQL Server 8.0/bin/mysqldump.exe',
  '/usr/bin/mysqldump',
].filter(Boolean);
const bin = CANDIDATES.find(p => fs.existsSync(p));
if (!bin) { console.error('mysqldump not found; set MYSQLDUMP in .env'); process.exit(2); }

const dir = path.join(__dirname, '..', 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const file = path.join(dir, `${process.env.DB_NAME}-${stamp.slice(0, 8)}-${stamp.slice(8)}.sql.gz`);

const args = ['-h', process.env.DB_HOST || '127.0.0.1', '-P', String(process.env.DB_PORT || 3306), '-u', process.env.DB_USER || 'root',
  // --no-tablespaces: on MySQL 8 a one-database user has no PROCESS right and the dump would stop.
  '--single-transaction', '--no-tablespaces', '--routines', '--triggers', process.env.DB_NAME];
const env = { ...process.env, MYSQL_PWD: process.env.DB_PASS || '' }; // password via env, not argv
const dump = spawn(bin, args, { env });
const out = fs.createWriteStream(file);
dump.stdout.pipe(zlib.createGzip()).pipe(out);
let err = '';
dump.stderr.on('data', d => { err += d; });
dump.on('close', (code) => {
  if (code !== 0) { console.error(err || `mysqldump exited ${code}`); fs.rmSync(file, { force: true }); process.exit(1); }
  out.on('finish', () => {
    const size = (fs.statSync(file).size / 1024).toFixed(1);
    console.log(`Backup written: ${file} (${size} KB)`);
    const old = fs.readdirSync(dir).filter(f => f.endsWith('.sql.gz')).sort().reverse().slice(30);
    old.forEach(f => fs.rmSync(path.join(dir, f)));
    if (old.length) console.log(`Removed ${old.length} old backup(s)`);
  });
});
