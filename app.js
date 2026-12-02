// Hostinger entry file: first brings the database up to date (creates the tables,
// roles and the owner on the first run), then starts the ERP (API + website).
// Settings come from the environment variables set in hPanel (or a backend/.env file).
const path = require('path');
require(path.join(__dirname, 'backend', 'node_modules', 'dotenv')).config({ path: path.join(__dirname, 'backend', '.env') });

const migrator = require('./backend/db/migrator');

(async () => {
  try {
    const done = await migrator.up();
    console.log(done.length ? `Database updated: ${done.map(m => m.name).join(', ')}` : 'Database is up to date.');
  } catch (err) {
    console.error('[FATAL] Database update failed:', err.message);
    process.exit(1);
  }
  // BRAND_DIR=ghousia: on the first run fill the business name, logo and public page from backend/brand/ghousia.
  try { await require('./backend/services/brandSeed').apply(); } catch (err) { console.error('[brand] skipped:', err.message); }
  require('./backend/server').start();
})();
