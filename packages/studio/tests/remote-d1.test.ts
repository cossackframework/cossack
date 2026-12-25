import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRemoteD1Connection, selectD1Binding } from '../src/testing';

const directories: string[] = [];
const repositoryModules = path.resolve(import.meta.dirname, '../../../node_modules');

async function fixture(env = "{ DB: bindings.d1({ name: mode + '-db', id: mode + '-id' }) }") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-studio-remote-'));
  directories.push(root);
  await fs.symlink(repositoryModules, path.join(root, 'node_modules'), 'junction');
  await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}');
  await fs.writeFile(path.join(root, 'cloudflare.config.ts'), `import { bindings, defineConfig } from 'cf/config';
export default defineConfig(({ mode }) => ({ worker: { name: 'fixture', compatibilityDate: '2026-06-06', env: ${env} } }));`);
  return root;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) =>
    fs.rm(directory, { recursive: true, force: true }),
  ));
});

describe('remote D1', () => {
  it('auto-selects one binding, validates requested bindings, and supports a prompt', async () => {
    const single = [{ binding: 'DB' }];
    expect((await selectD1Binding(single)).binding).toBe('DB');
    await expect(selectD1Binding(single, 'NOPE')).rejects.toThrow('Available bindings: DB');
    await expect(selectD1Binding([])).rejects.toThrow('No D1 database bindings');
    expect((await selectD1Binding(
      [{ binding: 'A' }, { binding: 'B' }],
      undefined,
      async () => 'B',
    )).binding).toBe('B');
  });

  it('queries the database of the selected mode', async () => {
    const root = await fixture();
    const command = vi.fn().mockResolvedValue([
      { success: true, results: [{ id: 1 }], meta: { changes: 2, last_row_id: 3 } },
    ]);
    const connection = await createRemoteD1Connection({ projectRoot: root, mode: 'staging', command });
    const result = await connection.execute('SELECT ?', ['a']);
    expect(command.mock.calls).toEqual([[
      ['d1', 'query', 'staging-id', '--body', JSON.stringify({ batch: [{ sql: 'SELECT ?', params: ['a'] }] })],
    ]]);
    expect(result).toMatchObject({ rows: [{ id: 1 }], affectedRows: 2, insertId: '3' });
    expect(connection.info).toMatchObject({ provider: 'd1-remote', label: 'staging-db', remote: true, binding: 'DB', mode: 'staging' });
    expect((await createRemoteD1Connection({ projectRoot: root, command })).info.label).toBe('production-db');
  });

  it('finds the ID of a database that the configuration names only', async () => {
    const root = await fixture("{ DB: bindings.d1({ name: 'main' }) }");
    const command = vi.fn(async (args: readonly string[]) => args[1] === 'list'
      ? [{ name: 'main', uuid: 'found-id' }] : [{ success: true, results: [], meta: {} }]);
    const connection = await createRemoteD1Connection({ projectRoot: root, command });
    await connection.execute('SELECT 1');
    expect(command.mock.lastCall![0][2]).toBe('found-id');
  });

  it('reports a binding that the mode does not declare', async () => {
    const root = await fixture("mode === 'staging' ? {} : { DB: bindings.d1({ id: 'x' }) }");
    await expect(createRemoteD1Connection({ projectRoot: root, mode: 'staging', command: vi.fn() }))
      .rejects.toThrow('No D1 database bindings');
    await expect(createRemoteD1Connection({ projectRoot: root, binding: 'NOPE', command: vi.fn() }))
      .rejects.toThrow('Available bindings: DB');
  });

  it('sends a batch as one command and maps one result per statement', async () => {
    const root = await fixture();
    const command = vi.fn().mockResolvedValue([
      { success: true, results: [{ n: 1 }], meta: { changes: 0 } },
      { success: true, results: [], meta: { changes: 1, last_row_id: 7 } },
    ]);
    const connection = await createRemoteD1Connection({ projectRoot: root, command });
    const statements = [
      { sql: 'SELECT 1 AS n -- first;' },
      { sql: 'DELETE FROM items WHERE name = ?', parameters: ['a;b'] },
    ];
    const results = await connection.batch(statements);
    expect(command).toHaveBeenCalledTimes(1);
    expect(JSON.parse(command.mock.calls[0]![0][4])).toEqual({ batch: [
      { sql: 'SELECT 1 AS n -- first;', params: [] },
      { sql: 'DELETE FROM items WHERE name = ?', params: ['a;b'] },
    ] });
    expect(results.map(({ rows, affectedRows, insertId }) => ({ rows, affectedRows, insertId }))).toEqual([
      { rows: [{ n: 1 }], affectedRows: 0, insertId: undefined },
      { rows: [], affectedRows: 1, insertId: '7' },
    ]);
    await expect(connection.batch([{ sql: 'SELECT 1' }, { sql: 'SELECT 2' }, { sql: 'SELECT 3' }]))
      .rejects.toThrow('Cloudflare returned 2 result(s) for 3 statement(s).');
    expect(await connection.batch([])).toEqual([]);
    expect(command).toHaveBeenCalledTimes(2);
  });

  it('surfaces command failures and failed statements', async () => {
    const root = await fixture();
    const failed = await createRemoteD1Connection({ projectRoot: root,
      command: async () => { throw new Error('cf d1 query failed: Not authenticated'); } });
    await expect(failed.execute('SELECT 1')).rejects.toThrow('Not authenticated');
    const rejected = await createRemoteD1Connection({ projectRoot: root,
      command: async () => [{ success: false, error: 'no such table: x' }] });
    await expect(rejected.execute('SELECT * FROM x')).rejects.toThrow('no such table: x');
  });
});
