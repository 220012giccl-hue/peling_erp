// Daily check: stock = movements, invoice/bill dues = posted receipts/payments.
// Usage: node scripts/check-stock.js   (exit code 1 when something is wrong)
// Schedule it with Windows Task Scheduler or cron once a day.
require('dotenv').config();
const { sequelize } = require('../models');
const stockCheck = require('../services/stockCheckService');

(async () => {
  const result = await stockCheck.run();
  console.log(`Checked ${result.stockRows} stock rows, ${result.invoices} invoices, ${result.bills} bills at ${result.checkedAt.toISOString()}`);
  if (result.problems.length) {
    console.error(`PROBLEMS: ${result.problems.length}`);
    console.table(result.problems);
  } else {
    console.log('All good.');
  }
  await sequelize.close();
  process.exit(result.problems.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
