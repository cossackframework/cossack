import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../bin/cossack.js', import.meta.url));

function describe(column, relations) {
  const target = relations.find(relation => relation.propertyName === column.propertyName);
  return [column.databaseType, column.primary && 'primary key', !column.nullable && !column.primary && 'not null', column.unique && 'unique',
    target && `references ${target.targetTableName}`].filter(Boolean).join(' ');
}

export function compactTable(entity) {
  return {
    columns: Object.fromEntries(entity.columns.map(column => [column.columnName, describe(column, entity.relations)])),
    ...(entity.indexes.length ? { indexes: entity.indexes.map(index => `${index.unique ? 'unique ' : ''}(${index.columns.join(', ')})`) } : {}),
  };
}

/** The tables of the database. A separate process, so that it reads the current configuration. */
export async function readDatabaseSchema(root, { table } = {}, signal) {
  const stdout = await new Promise((resolve, reject) => {
    execFile(process.execPath, [bin, 'schema', 'inspect', '--json'], { cwd: root, signal, maxBuffer: 64 * 1024 * 1024 },
      (error, output) => output ? resolve(output) : reject(error));
  });
  const { ok, data, diagnostics } = JSON.parse(stdout);
  if (!ok) return { ok, data: null, diagnostics };
  const { dialect, inspection } = data;
  const tables = inspection.schema.entities.filter(entity => !table || entity.tableName === table);
  if (table && !tables.length) {
    return { ok: false, data: { dialect, tables: inspection.schema.entities.map(entity => entity.tableName) },
      diagnostics: [{ code: 'COSSACK_DATABASE_TABLE_UNKNOWN', severity: 'error', message: `The database has no table '${table}'.` }] };
  }
  return { ok, diagnostics, data: { dialect, tables: Object.fromEntries(tables.map(entity => [entity.tableName, compactTable(entity)])) } };
}
