import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { typecheckCommand } from '../src/commands/typecheck.js';

let root;

async function write(relative, value) {
  const file = path.join(root, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, typeof value === 'string' ? value : JSON.stringify(value));
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-typecheck-host-'));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

describe('cossack typecheck and the mounted packages', () => {
  it('gives a package\'s steps for a project behind its template, before any type error', async () => {
    await write('package.json', { name: 'app', cossack: { packages: ['@acme/kit'], template: '0.9.2' } });
    await write('node_modules/@acme/kit/app/src/.keep', '');
    await write('node_modules/@acme/kit/package.json', { name: '@acme/kit', version: '0.9.3', cossack: { root: 'app/src', host: [],
      hostTemplate: '0.9.3', hostSteps: { '0.9.3': ['src/bootstrap/middlewares.ts: list ormRequestMiddleware first.'] } } });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(typecheckCommand([], { flags: {}, cwd: root })).resolves.toBe(1);
    const message = errors.mock.calls.map(([line]) => String(line)).join('\n');
    expect(message).toContain('COSSACK_PACKAGE_HOST_OUTDATED');
    expect(message).toContain('needs project files from template 0.9.3, and this project is at 0.9.2');
    expect(message).toContain('  - src/bootstrap/middlewares.ts: list ormRequestMiddleware first.');
  });
});

describe('cossack typecheck --json', () => {
  async function application(tsc) {
    await write('package.json', { name: 'app' });
    await write('src/pages/index.ts', '@Page({})\nexport default class Home {}');
    await write('node_modules/typescript/package.json', { name: 'typescript', bin: { tsc: './tsc.cjs' } });
    await write('node_modules/typescript/tsc.cjs', tsc);
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const code = await typecheckCommand([], { flags: { json: true }, cwd: root });
    expect(errors).not.toHaveBeenCalled();
    expect(output).toHaveBeenCalledOnce();
    return { code, result: JSON.parse(output.mock.calls[0][0]) };
  }

  it('succeeds without diagnostics when the types are correct', async () => {
    const { code, result } = await application('');
    expect(code).toBe(0);
    expect(result).toEqual({ schemaVersion: 1, command: 'typecheck', ok: true, data: { errors: 0 }, diagnostics: [] });
  });

  it('returns each compiler error with its place', async () => {
    const { code, result } = await application(`console.log([
      "src/a (1).ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      "  The expected type comes from property 'count'.",
      "src/b.ts(10,1): error TS1005: ';' expected.",
      "error TS5023: Unknown compiler option 'x'.",
    ].join('\\r\\n')); process.exit(2);`);
    expect(code).toBe(1);
    expect(result).toMatchObject({ ok: false, data: { errors: 3 } });
    expect(result.diagnostics).toEqual([
      { code: 'TS2322', severity: 'error', message: "Type 'string' is not assignable to type 'number'.\n  The expected type comes from property 'count'.",
        file: 'src/a (1).ts', line: 3, column: 7, source: 'src/a (1).ts:3:7' },
      { code: 'TS1005', severity: 'error', message: "';' expected.", file: 'src/b.ts', line: 10, column: 1, source: 'src/b.ts:10:1' },
      { code: 'TS5023', severity: 'error', message: "Unknown compiler option 'x'." },
    ]);
  });

  it('reports a compiler that fails without an error line', async () => {
    const { code, result } = await application("console.error('PRIVATE_CRASH'); process.exit(3);");
    expect(code).toBe(1);
    expect(result.diagnostics).toEqual([{ code: 'COSSACK_TYPECHECK_FAILED', severity: 'error', message: expect.stringContaining('without --json') }]);
  });

  it('reports a missing compiler', async () => {
    await write('package.json', { name: 'app' });
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await typecheckCommand([], { flags: { json: true }, cwd: root })).toBe(1);
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ command: 'typecheck', ok: false, diagnostics: [{ code: 'COSSACK_PROJECT_TOOL_MISSING' }] });
  });

  it('returns the problems of a mounted package', async () => {
    await write('package.json', { name: 'app', cossack: { packages: ['@acme/kit'], template: '0.9.2' } });
    await write('node_modules/@acme/kit/app/src/.keep', '');
    await write('node_modules/@acme/kit/package.json', { name: '@acme/kit', version: '0.9.3', cossack: { root: 'app/src', host: [], hostTemplate: '0.9.3' } });
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await typecheckCommand([], { flags: { json: true }, cwd: root })).toBe(1);
    expect(JSON.parse(output.mock.calls[0][0])).toMatchObject({ command: 'typecheck', ok: false, diagnostics: [{ code: 'COSSACK_PACKAGE_HOST_OUTDATED', severity: 'error' }] });
  });
});
