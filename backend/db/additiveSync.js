// Creates missing tables and adds missing columns for the given models.
// Never drops or changes existing columns, so it is safe on a database with data.
async function additiveSync(sequelize, models, transaction) {
  const qi = sequelize.getQueryInterface();
  const tables = (await qi.showAllTables()).map(t => (typeof t === 'string' ? t : t.tableName));
  for (const model of models) {
    const table = model.getTableName();
    if (!tables.includes(table)) {
      await model.sync({ transaction });
      continue;
    }
    const existing = await qi.describeTable(table);
    for (const [name, attr] of Object.entries(model.rawAttributes)) {
      const column = attr.field || name;
      if (existing[column]) continue;
      if (attr.type && attr.type.key === 'VIRTUAL') continue; // not a real column (e.g. Employee.fullName)
      const def = { ...attr };
      delete def.primaryKey;
      delete def.unique; // added as an index below
      if (def.allowNull === false && def.defaultValue === undefined) def.allowNull = true;
      await qi.addColumn(table, column, def, { transaction });
      if (attr.unique) await qi.addIndex(table, [column], { unique: true, transaction });
    }
    // Indexes declared on the model
    const existingIdx = (await qi.showIndex(table)).map(i => i.name);
    for (const idx of model.options.indexes || []) {
      const name = idx.name || `${table}_${idx.fields.join('_')}`.toLowerCase();
      if (!existingIdx.includes(name)) {
        await qi.addIndex(table, idx.fields, { ...idx, name, transaction }).catch(() => {});
      }
    }
  }
}

module.exports = additiveSync;
