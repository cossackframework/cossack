import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { compareReports, createProgram, describePackage } from '../../../scripts/public-api.mjs';

vi.setConfig({ testTimeout: 30_000 });

let folder;
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

function report(source) {
  folder ??= fs.mkdtempSync(path.join(os.tmpdir(), 'cossack-api-'));
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, 'index.ts');
  fs.writeFileSync(file, source);
  return describePackage(createProgram([file]), [{ specifier: 'example', file }]);
}

const BASE = `
interface Options { retries?: number }
export class Client { private secret = 1; #hidden = 2; constructor(options?: Options) {} send(text: string): Promise<void> { return Promise.resolve(); } }
export function connect(url: string, options?: Options): Client { return new Client(options); }
export type Mode = 'fast' | 'slow';
export const _internal = 1;
`;

it('describes the names and types that a project can use', () => {
  expect(report(BASE)).toBe(`# example

class Client
  constructor(options?: Options)
  send(text: string): Promise<void>
type Mode = 'fast' | 'slow'
function connect(url: string, options?: Options): Client

# Used by the exports

interface Options
  retries?: number
`);
});

it.each([
  ['a removed export', "export type Mode = 'fast' | 'slow';", '', "example: type Mode = 'fast' | 'slow'"],
  ['a changed parameter', 'send(text: string)', 'send(text: number)', 'example: class Client > send(text: string): Promise<void>'],
  ['a renamed option of a type that is not exported', 'retries?: number', 'attempts?: number', 'Used by the exports: interface Options > retries?: number'],
])('finds %s', (_name, before, after, line) => {
  const { removed } = compareReports(report(BASE), report(BASE.replace(before, after)));
  expect(removed).toEqual([line]);
});

it('ignores a change of private and internal parts', () => {
  const next = BASE.replace('secret = 1', "secret = 'x'").replace('_internal = 1', '_internal = 2').replace('return Promise.resolve();', 'return Promise.resolve(undefined);');
  expect(compareReports(report(BASE), report(next))).toEqual({ removed: [], added: [] });
});

it('leaves out an export that its comment marks @internal', () => {
  const marked = `${BASE}/** For the framework. @internal */\nexport function wire(): Mode { return 'fast'; }\n/** @internal */\nexport const LIMIT = 3;\n`;
  expect(report(marked)).toBe(report(BASE));
});
