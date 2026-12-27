import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { compactTable } from '../src/database-schema.js';
import { readDevLog, readDevServer } from '../src/dev-log.js';

const roots = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });
async function project(files = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-dev-log-'));
  roots.push(root);
  await fs.mkdir(path.join(root, '.cossack/dev'), { recursive: true });
  for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(root, '.cossack/dev', name), text);
  return root;
}

it('reads entries of several lines, and only the problems', async () => {
  const root = await project({ log: '10:00:00.000 out ready\n10:00:01.000 out POST /crpc 200\n10:00:02.000 err Error: no\n    at a.ts:1\n10:00:03.000 out [COSSACK_ROUTE_UNKNOWN] x\n' });
  expect(readDevLog(root)).toHaveLength(4);
  expect(readDevLog(root, { limit: 1 })).toEqual(['10:00:03.000 out [COSSACK_ROUTE_UNKNOWN] x']);
  expect(readDevLog(root, { errors: true })).toEqual(['10:00:02.000 err Error: no\n    at a.ts:1', '10:00:03.000 out [COSSACK_ROUTE_UNKNOWN] x']);
});

it('says how to start the server when it does not run', async () => {
  const stopped = await project({ 'server.json': JSON.stringify({ url: 'http://localhost:1', pid: 2 ** 30 }) });
  for (const root of [await project(), stopped]) expect(() => readDevServer(root)).toThrow('Start it with cossack dev');
  expect(readDevServer(await project({ 'server.json': JSON.stringify({ url: 'http://localhost:1', pid: process.pid }) })).url).toBe('http://localhost:1');
});

it('describes the columns, references and indexes of a table', () => {
  const column = (columnName, databaseType, extra) => ({ columnName, propertyName: columnName, databaseType, nullable: false, primary: false, unique: false, ...extra });
  expect(compactTable({ columns: [column('id', 'TEXT', { primary: true }), column('owner', 'TEXT'), column('note', 'TEXT', { nullable: true })],
    relations: [{ propertyName: 'owner', targetTableName: 'users' }], indexes: [{ columns: ['owner', 'note'], unique: true }] }))
    .toEqual({ columns: { id: 'TEXT primary key', owner: 'TEXT not null references users', note: 'TEXT' }, indexes: ['unique (owner, note)'] });
});
