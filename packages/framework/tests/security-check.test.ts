import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { findBrowserCodeProblems } from '../src/security-check';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cossack-security-check-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

function file(name: string, source: string): void {
  mkdirSync(dirname(join(root, name)), { recursive: true });
  writeFileSync(join(root, name), source);
}

const page = (members: string, imports = '') => `import { Client, Cossack, Page, Server, Server as Remote } from '@cossackframework/core';
import * as core from '@cossackframework/core';
${imports}
const schema = {} as any, options = {} as any;
const withLog = (run: any) => run;

@Page()
export default class Todo extends Cossack {
${members}
  render() { return ''; }
}
`;
const missing = async () => (await findBrowserCodeProblems(root)).diagnostics.filter(item => item.code === 'COSSACK_SERVER_INPUT_MISSING');

it('warns about a server method that takes arguments without a schema', async () => {
  file('src/pages/index.ts', page(`  @Server() async remove(id: string) {}`));
  const { diagnostics } = await findBrowserCodeProblems(root);
  expect(diagnostics).toEqual([{
    code: 'COSSACK_SERVER_INPUT_MISSING', severity: 'warning', file: 'src/pages/index.ts', line: 9,
    message: 'Todo.remove takes arguments without a schema, so it receives whatever a visitor sends. Add one: @Server({ input }).',
  }]);
});

it.each([
  ['other options', `@Server({ timeout: 1000 }) async save(id: string) {}`],
  ['only authorize', `@Server({ authorize: () => true }) async save(id: string) {}`],
  ['a renamed decorator', `@Remote() async save(id: string) {}`],
  ['a namespace', `@core.Server() async save(id: string) {}`],
  ['a default value', `@Server() async save(id = '') {}`],
  ['a destructured argument', `@Server() async save({ id }: { id: string }) {}`],
  ['rest arguments', `@Server() async save(...ids: string[]) {}`],
  ['a generator', `@Server() async *save(id: string) { yield id; }`],
  ['a function field', `@Server() save = async (id: string) => {};`],
])('warns for %s', async (_name, member) => {
  file('src/pages/index.ts', page(`  ${member}`));
  expect((await missing()).map(item => item.message.split(' ')[0])).toEqual(['Todo.save']);
});

it.each([
  ['a schema', `@Server({ input: schema }) async save(id: string) {}`],
  ['a shorthand schema', `@Server({ input }) async save(id: string) {}`, `import { input } from './schema';`],
  ['no arguments', `@Server() async save() {}`],
  ['a this parameter', `@Server() async save(this: Todo) {}`],
  ['a method that the browser cannot call', `@Server({ rpc: false }) async save(id: string) {}`],
  ['a wrapped function', `@Server() save = withLog(async (id: string) => {});`],
  ['a browser method', `@Client() save(id: string) {}`],
  ['a helper', `@Server() async save() { this.write('1'); }\n  private async write(id: string) {}`],
])('does not warn for %s', async (_name, member, imports = '') => {
  file('src/pages/index.ts', page(`  ${member}`, imports));
  expect(await missing()).toEqual([]);
});

it('checks the components and services that a page imports, but no other file', async () => {
  file('src/pages/index.ts', page(`  form = Form;\n  orders = Orders;`, `import { Form } from '../components/Form';\nimport { Orders } from '@/services/orders';`));
  file('src/components/Form.ts', page(`  @Server() async send(text: string) {}`).replace('default class Todo', 'class Form'));
  file('src/services/orders.ts', `import { CossackService, Server } from '@cossackframework/core';
export class Orders extends CossackService { @Server() async pay(id: string) {} }`);
  file('src/components/Unused.ts', page(`  @Server() async send(text: string) {}`));
  expect((await missing()).map(item => item.file).sort()).toEqual(['src/components/Form.ts', 'src/services/orders.ts']);
});

it('reports the method next to an undecorated handler', async () => {
  file('src/pages/index.ts', page(`  @Server() async remove(id: string) {}\n  save() {}`)
    .replace(`return '';`, `return core.html\`<button @click=\${() => this.save()}>x</button>\`;`));
  expect((await findBrowserCodeProblems(root)).diagnostics.map(item => item.code)).toEqual(['COSSACK_HANDLER_UNDECORATED', 'COSSACK_SERVER_INPUT_MISSING']);
});
