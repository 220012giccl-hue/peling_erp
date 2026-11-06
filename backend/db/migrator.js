// Runs migrations in backend/migrations with Umzug, tracked in table `SequelizeMeta`.
// Usage:  node db/migrator.js up | down | status
require('dotenv').config();
const path = require('path');
const { Umzug, SequelizeStorage } = require('umzug');
const { Sequelize } = require('sequelize');
const { sequelize } = require('../models');

const migrator = new Umzug({
  migrations: {
    glob: ['migrations/*.js', { cwd: path.join(__dirname, '..') }],
    resolve: ({ name, path: file, context }) => {
      const m = require(file);
      return { name, up: () => m.up(context, Sequelize), down: () => m.down(context, Sequelize) };
    },
  },
  context: sequelize.getQueryInterface(),
  storage: new SequelizeStorage({ sequelize }),
  logger: console,
});

module.exports = migrator;

if (require.main === module) {
  const cmd = process.argv[2] || 'up';
  (async () => {
    try {
      if (cmd === 'up') await migrator.up();
      else if (cmd === 'down') await migrator.down();
      else if (cmd === 'status') {
        console.log('Executed:', (await migrator.executed()).map(m => m.name));
        console.log('Pending :', (await migrator.pending()).map(m => m.name));
      } else throw new Error(`Unknown command ${cmd}`);
      await sequelize.close();
    } catch (err) {
      console.error(err);
      process.exit(1);
    }
  })();
}
