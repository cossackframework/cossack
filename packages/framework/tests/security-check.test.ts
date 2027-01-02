import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { importsFromCore, REMOVED_EXPORTS } from '../src/removed-exports';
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

it('refuses a server method that takes arguments without a schema', async () => {
  file('src/pages/index.ts', page(`  @Server() async remove(id: string) {}`));
  const { diagnostics } = await findBrowserCodeProblems(root);
  expect(diagnostics).toEqual([{
    code: 'COSSACK_SERVER_INPUT_MISSING', severity: 'error', file: 'src/pages/index.ts', line: 9,
    message: 'Todo.remove takes arguments without a schema, so it receives whatever a visitor sends. Write @Server({ input: input.object({ ... }) }), or type each argument as unknown and check it in the method.',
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
  ['one argument that is not unknown', `@Server() async save(id: unknown, name: string) {}`],
])('reports %s', async (_name, member) => {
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
  ['unknown arguments, which the method must check', `@Server() async save(id: unknown, name?: unknown, size: unknown = 1, ...rest: unknown[]) {}`],
])('accepts %s', async (_name, member, imports = '') => {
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

const mistakes = async () => (await findBrowserCodeProblems(root)).diagnostics.filter(item => item.code !== 'COSSACK_SERVER_INPUT_MISSING').map(({ code, severity, line }) => [code, severity, line]);
const shown = (members: string, body = "return `${this.count}`;") => page(members).replace("render() { return ''; }", `render() { ${body} }`);

it.each([
  ['an environment variable in render()', shown('', 'return process.env.APP_SECRET;'), 'COSSACK_ENV_IN_BROWSER_CODE', 10],
  ['an environment variable in a browser method', shown('  @Client() log() { console.log(process.env["TOKEN"]); }'), 'COSSACK_ENV_IN_BROWSER_CODE', 9],
  ['window in a field', shown('  width = window.innerWidth;'), 'COSSACK_BROWSER_GLOBAL_ON_SERVER', 9],
  ['localStorage in render()', shown('', "return localStorage.getItem('name');"), 'COSSACK_BROWSER_GLOBAL_ON_SERVER', 10],
  ['a changed field that a list shows', shown('  count = 0;\n  @Client() add() { this.count++; }', 'const row = () => html`<i>${[1].map(() => this.count)}</i>`; return row();'), 'COSSACK_FIELD_NOT_STATE', 10],
  ['a changed field that is not state', shown('  count = 0;\n  @Client() add() { this.count++; }'), 'COSSACK_FIELD_NOT_STATE', 10],
])('warns about %s', async (_name, source, code, line) => {
  file('src/pages/index.ts', source);
  expect(await mistakes()).toEqual([[code, 'warning', line]]);
});

it.each([
  ['NODE_ENV', shown('', "return process.env.NODE_ENV;")],
  ['an environment variable in server code', shown('  async init() { process.env.APP_SECRET; }\n  @Server() async send() { process.env.APP_SECRET; }')],
  ['a guarded global', shown("  width = typeof window === 'undefined' ? 0 : window.innerWidth;")],
  ['a global in a handler of the template', shown('', 'return () => window.scrollTo(0, 0);')],
  ['a global in onMount()', shown('  onMount() { window.scrollTo(0, 0); }')],
  ['a local name', shown('', 'const document = { title: 1 }; return document.title;')],
  ['a field that render() does not read', shown('  timer = 0;\n  @Client() start() { this.timer = 1; }', "return '';")],
  ['a field that only an event handler of the template reads', shown('  drag = false;\n  @Client() start() { this.drag = true; }', 'return html`<b @click=${() => this.drag}></b>`;')],
  ['a field that only a handler in a variable reads', shown('  drag = false;\n  @Client() start() { this.drag = true; }', 'const select = () => { if (this.drag) return; }; return html`<b @click=${select}></b>`;')],
  ['a field with requestUpdate()', shown('  count = 0;\n  @Client() add() { this.count++; this.requestUpdate(); }')],
  ['a field that changes together with state', shown("  count = 0;\n  @core.State() open = false;\n  @Client() add() { this.count++; this.open = true; }")],
])('says nothing about %s', async (_name, source) => {
  file('src/pages/index.ts', source);
  expect(await mistakes()).toEqual([]);
});

it.each(['export default function Home() { return html`<h1>Hi</h1>`; }', 'export default () => html`<h1>Hi</h1>`;'])('refuses a page file that exports a function: %s', async source => {
  file('src/pages/index.ts', `import { html } from '@cossackframework/core';\n${source}`);
  expect(await mistakes()).toEqual([['COSSACK_PAGE_NOT_A_CLASS', 'error', 2]]);
});

it.each([
  ['a default function', 'src/pages/api/a.ts', '\nexport default c => c.text("x");', 'COSSACK_ENDPOINT_FORM', 2, 'as default'],
  ['a plain function', 'src/pages/api/a.ts', '\nexport async function POST(c) {}', 'COSSACK_ENDPOINT_FORM', 2, 'POST is a plain function'],
  ['a class without render()', 'src/pages/feed/index.ts', "import { Cossack } from '@cossackframework/core';\nexport default class Feed extends Cossack { init() {} }", 'COSSACK_ENDPOINT_FORM', 2, 'Feed has no render()'],
  ['get() in a page', 'src/pages/index.ts', page('  async get() {}'), 'COSSACK_METHOD_REMOVED', 9, '.get() is not a lifecycle method'],
])('refuses %s and names the replacement', async (_name, path, source, code, line, message) => {
  file(path, source);
  const { diagnostics } = await findBrowserCodeProblems(root);
  expect(diagnostics).toMatchObject([{ code, severity: 'error', file: path, line, message: expect.stringContaining(message) }]);
  expect(diagnostics[0]!.message).toContain('defineApi');
  expect(diagnostics[0]!.message).not.toContain(root);
});

it.each(['clientInit', 'loadingTemplate'])('refuses %s() and names server$', async name => {
  file('src/pages/index.ts', page(`  ${name}() {}`));
  const { diagnostics } = await findBrowserCodeProblems(root);
  expect(diagnostics).toMatchObject([{ code: 'COSSACK_METHOD_REMOVED', severity: 'error', line: 9, message: expect.stringMatching(/server\$.*defer: true.*resourceStatus\$/) }]);
});

const rows = '  @core.State() rows: string[] = [];\n';
it.each([
  ['a query', rows + '  async init() { this.rows = await load(this.c.req.param("id"), this.user); }'],
  ['a @Server() init()', rows + '  @Server() async init() { const all = await load(); this.rows = all.map((row: string) => { return row; }); }'],
])('suggests server$ for state that only init() fills: %s', async (_name, members) => {
  file('src/pages/index.ts', page(members));
  expect(await mistakes()).toEqual([['COSSACK_INIT_LOADS_DATA', 'warning', 10]]);
});

it.each([
  ['a guard', rows + '  async init() { if (!this.user) return; this.rows = await load(); }'],
  ['a redirect', rows + '  async init() { this.rows = await load(); if (!this.rows.length) this.redirect("/"); }'],
  ['an error', rows + '  async init() { if (!this.user) throw new Error(); this.rows = await load(); }'],
  ['a permission check', rows + '  async init() { await requireOwner(this.c); this.rows = await load(); }'],
  ['a header', rows + '  async init() { this.c.header("x", "1"); this.rows = await load(); }'],
  ['other work', rows + '  async init() { await this.refresh(); this.rows = await load(); }\n  @Server() refresh() {}'],
  ['a state that depends on another', rows + '  @core.State() page = 1;\n  async init() { this.rows = await load(this.page); }'],
  ['state that the user edits', rows + '  async init() { this.rows = await load(); }\n  @Client() add() { this.rows = [...this.rows, "x"]; }'],
  ['state that the template edits', rows + '  async init() { this.rows = await load(); }\n  row = () => bind(this, "rows");'],
  ['state that a server method reads', rows + '  async init() { this.rows = await load(); }\n  @Server() count() { return this.rows.length; }'],
  ['state of a channel', '  @core.State({ channel: "a" }) rows: string[] = [];\n  async init() { this.rows = await load(); }'],
  ['a dynamic name', rows + '  async init() { this.rows = await load(); }\n  @Client() change(name: string) { (this as any)[name] = []; (this as any).x; this[name] = []; }'],
])('says nothing about init() with %s', async (_name, members) => {
  file('src/pages/index.ts', page(members));
  expect(await mistakes()).toEqual([]);
});

it('says nothing about init() of a stateful page', async () => {
  file('src/pages/index.ts', page(rows + '  async init() { this.rows = await load(); }').replace('@Page()', "@Page({ transport: 'websocket', stateful: true })"));
  expect(await mistakes()).toEqual([]);
});

it('accepts endpoints, and a layout without render()', async () => {
  file('src/pages/api/a.ts', "import { defineApi } from '@cossackframework/framework/api';\nimport { mine } from '@/mine';\nexport const GET = defineApi({ handler: () => new Response() });\nexport const POST = mine(() => 1);");
  file('src/pages/layout.ts', "import { Cossack } from '@cossackframework/core';\nexport default class Root extends Cossack {}");
  expect(await mistakes()).toEqual([]);
});

it.each(['head', 'onMount'])('refuses @Server() on %s()', async name => {
  file('src/pages/index.ts', page(`  @Server() ${name}() {}`));
  const { diagnostics } = await findBrowserCodeProblems(root);
  expect(diagnostics.at(-1)).toMatchObject({ severity: 'error', message: `${name}() runs in the browser, so it cannot have @Server(). Remove the decorator. Line 9.` });
});

it.each([
  ['@cossackframework/renderer', 'when', 'ternary'],
  ['@cossackframework/renderer', 'choose', 'ternary for each case'],
  ['@cossackframework/renderer', 'map', 'rows.map('],
  ['@cossackframework/renderer', 'range', 'Array.from('],
  ['@cossackframework/renderer', 'classMap', 'class="tab ${'],
  ['@cossackframework/renderer', 'styleMap', 'style="color: ${'],
  ['@cossackframework/core', 'Ref', 'inputRef = createRef<HTMLInputElement>()'],
  ['@cossackframework/core/input', 'parseInput', 'await validate(schema, value)'],
])('refuses the import of %s %s and names the replacement', async (source, name, replacement) => {
  file('src/pages/index.ts', page(''));
  file('src/old.ts', `import { html } from '@cossackframework/core';\nimport {\n  ${name},\n} from '${source}';\nexport const old = [html, ${name}];`);
  const { diagnostics } = await findBrowserCodeProblems(root);
  expect(diagnostics).toEqual([{ code: 'COSSACK_EXPORT_REMOVED', severity: 'error', file: 'src/old.ts', line: 3, message: expect.stringContaining(replacement) }]);
});

it.each([
  ['@cossackframework/renderer', 'html'],
  ['@cossackframework/renderer', 'type TemplateResult'],
  ['@cossackframework/renderer/server', 'html'],
  ['@cossackframework/core/input', 'input'],
  ['@cossackframework/core/url-state', 'defineUrlState'],
  ['@cossackframework/core/routes', 'createRouteBuilder'],
])('refuses the second path %s of %s', async (source, name) => {
  file('src/pages/index.ts', page(''));
  file('src/old.ts', `import { ${name} } from '${source}';\nexport const old = 1;`);
  expect((await findBrowserCodeProblems(root)).diagnostics).toEqual([{ code: 'COSSACK_EXPORT_REMOVED', severity: 'error', file: 'src/old.ts', line: 1,
    message: `Import ${name.replace('type ', '')} from '@cossackframework/core'.` }]);
});

it('names core only for an export that core has', async () => {
  const program = readFileSync(resolve(import.meta.dirname, '../../core/src/index.ts'), 'utf8');
  const exported = new Set(program.match(/[\w$]+/g));
  for (const [source, names] of Object.entries(REMOVED_EXPORTS)) {
    for (const name of Object.keys(names)) if (importsFromCore(source, name)) expect(exported, `${source} ${name}`).toContain(name);
  }
});

it('refuses a flat page and names its folder, but not an endpoint, a helper or Markdown', async () => {
  file('src/pages/index.ts', page(''));
  file('src/pages/(public)/about.ts', page(''));
  file('src/pages/404.ts', page(''));
  file('src/plugins/shop/pages/cart.ts', page(''));
  file('src/pages/feed.xml.ts', "import { defineApi } from '@cossackframework/framework/api';\nexport const GET = defineApi({ handler: ({ c }) => c.text('') });");
  file('src/pages/guide.md', '# Guide');
  const { diagnostics } = await findBrowserCodeProblems(root);
  expect(diagnostics.filter(item => item.code === 'COSSACK_PAGE_FILE_FLAT').map(item => [item.file, /to (\S+),/.exec(item.message)![1]]).sort()).toEqual([
    ['src/pages/(public)/about.ts', 'src/pages/(public)/about/index.ts'],
    ['src/pages/404.ts', 'src/pages/404/index.ts'],
    ['src/plugins/shop/pages/cart.ts', 'src/plugins/shop/pages/cart/index.ts'],
  ]);
});

it('accepts functions of the application with the name of a removed helper', async () => {
  file('src/pages/index.ts', page(''));
  file('src/mine.ts', "import { html, repeat } from '@cossackframework/core';\nimport { when, map } from './lists';\nexport const range = [html, repeat, when, map];");
  expect((await findBrowserCodeProblems(root)).diagnostics).toEqual([]);
});

const named = (members: string) => page(members).replace('Cossack, Page,', 'ClientState, ClientTask, Cossack, CossackService, OnEvent, Optimistic, Page, Shared, State, Task, Task as Watch,');
const found = async () => (await findBrowserCodeProblems(root)).diagnostics.map(({ code, severity, line, message }) => ({ code, severity, line, message }));

it('refuses a name in @Optimistic() and in track that matches nothing', async () => {
  file('src/pages/index.ts', named(`  @State() query = ''; @ClientState() form = { email: '' }; plain = 1;
  @Server() async save() {}
  @Optimistic('sav') preview() {}
  @Optimistic('save') works() {}
  @Task({ track: ['qeury', 'form', 'query'] as const }) load() {}
  @Watch({ track: ['plain'] }) watch() {}`));
  expect(await found()).toEqual([
    { code: 'COSSACK_OPTIMISTIC_ACTION_UNKNOWN', severity: 'error', line: 11, message: "@Optimistic('sav') on Todo.preview() names no @Server() method, so it never runs. Write one of these names: save." },
    { code: 'COSSACK_TASK_FIELD_UNKNOWN', severity: 'error', line: 13, message: "The task Todo.load() tracks 'qeury', which is not a state field, so no change of it starts the task. Write one of these fields, or add @State() to the field: query, form." },
    { code: 'COSSACK_TASK_FIELD_UNKNOWN', severity: 'error', line: 14, message: "The task Todo.watch() tracks 'plain', which is not a state field, so no change of it starts the task. Write one of these fields, or add @State() to the field: query, form." },
  ]);
});

it('leaves the names of a class with a base class to the runtime', async () => {
  file('src/components/Base.ts', named('  @State() id = 0; @Server() async save() {}').replace('default class Todo', 'class Base'));
  file('src/pages/index.ts', named(`  @Optimistic('save') preview() {}\n  @Task({ track: ['id'] }) load() {}`).replace('extends Cossack', 'extends Base').replace("import * as core", "import { Base } from '../components/Base';\nimport * as core"));
  expect(await found()).toEqual([]);
});

const inPlace = async (members: string, options = '') => {
  file('src/pages/index.ts', named(members).replace('@Page()', `@Page(${options})`));
  return (await found()).map(({ code, severity, line, message }) => { expect([code, severity]).toEqual(['COSSACK_STATE_MUTATED_IN_PLACE', 'warning']); return `${line} ${message}`; });
};

it.each([
  ['push()', '@State() items: string[] = [];', `@Client() add() { this.items.push('a'); }`, 'changes items in place, so the page does not render the change. Assign a new value, for example this.items = [...this.items, item].'],
  ['a list that only the type names', '@ClientState() items!: Array<string>;', `onMount() { this.items.sort(); }`, 'this.items = [...this.items, item]'],
  ['a field of an object', `@ClientState() form = { name: '', tags: [''] };`, `@Client() add() { this.form.name = 'a'; }`, 'this.form = { ...this.form, name: value }.'],
  ['a list in an object', `@State() form = { tags: [''] };`, `@OnEvent('x') add() { this.form.tags.push('a'); }`, 'this.form = { ...this.form, name: value }'],
  ['an index', '@State() items = [1];', `@Client() add() { this.items[0]++; }`, 'this.items = ['],
  ['delete', '@State() form: Record<string, string> = {};', `@Client() add() { delete this.form.name; }`, 'this.form = {'],
  ['a Set', '@ClientState() tags = new Set<string>();', `@Client() add() { this.tags.add('a'); }`, 'this.tags = new Set(this.tags).add(item).'],
  ['a Map', '@State() tags: Map<string, string> = new Map();', `@Client() add() { this.tags.delete('a'); }`, 'this.tags = new Map(this.tags).set(key, value).'],
  ['the same value assigned again', '@State() items = [1];', `@Client() add() { this.items.push(1); this.items = this.items; }`, 'this.items = ['],
  ['a change in a timer', '@State() items = [1];', `onMount() { setInterval(() => { this.items.push(1); }, 1); }`, 'this.items = ['],
])('warns about %s', async (_name, field, method, message) => {
  const result = await inPlace(`  ${field}\n  ${method}`);
  expect(result).toEqual([expect.stringMatching(/^10 Todo\.(?:add|onMount)\(\) changes /)]);
  expect(result[0]).toContain(message);
});

it('warns about a change in a browser method of a service', async () => {
  file('src/services/cart.ts', `import { Client, CossackService, Service, State } from '@cossackframework/core';
@Service()
export class CartService extends CossackService {
  @State() lines: string[] = [];
  @Client() add(line: string) { this.lines.push(line); }
}`);
  file('src/pages/index.ts', named('').replace("import * as core", "import '../services/cart';\nimport * as core"));
  expect(await found()).toEqual([expect.objectContaining({ code: 'COSSACK_STATE_MUTATED_IN_PLACE', line: 5, message: expect.stringContaining('this.lines = [...this.lines, item].') })]);
});

it('warns about a change in a handler of the template', async () => {
  file('src/pages/index.ts', named('  @State() items = [1];').replace("return '';", 'return core.html`<b @click=${() => this.items.push(1)}>${this.items.map(item => item)}</b>`;'));
  expect((await found()).map(({ code, line }) => [code, line])).toEqual([['COSSACK_STATE_MUTATED_IN_PLACE', 10]]);
});

it('warns about a server method only on a page with live connections', async () => {
  const members = '  @State() items = [1];\n  async init() { this.items.push(1); }\n  @Server() async add() { this.items.push(1); }';
  expect(await inPlace(members)).toEqual([]);
  expect(await inPlace(members, "{ transport: 'sse' }")).toEqual([]);
  expect(await inPlace(members, "{ transport: 'websocket' }")).toEqual([expect.stringMatching(/^11 Todo\.add\(\) changes items in place, so the other browsers do not get the change\./)]);
});

it.each([
  ['a new value', '@State() items = [1];', `@Client() add() { this.items.push(1); this.items = [...this.items]; }`],
  ['a helper that assigns the field', '@State() items = [1];', `@Client() add() { this.items.push(1); this.refresh(); }\n  private refresh() { this.items = [...this.items]; }`],
  ['a helper without a decorator', '@State() items = [1];', `@Client() add() { this.change(); this.items = [...this.items]; }\n  private change() { this.items.push(1); }`],
  ['requestUpdate()', '@State() items = [1];', `@Client() add() { this.items.push(1); this.requestUpdate(); }`],
  ['a plain field', 'items = [1];', `@Client() add() { this.items.push(1); }`],
  ['a method that changes nothing', '@State() items = [1];', `@Client() add() { this.items.map(String).push('a'); this.items.slice().sort(); [...this.items].reverse(); }`],
  ['an object with its own methods', '@State() stack = create();', `@Client() add() { this.stack.push(1); }`],
  ['a preview, which compares the values', '@State() items = [1];', `@Server() async save() {}\n  @Optimistic('save') add() { this.items.push(1); }`],
  ['a task, which runs before the page renders', '@State() items = [1];', `@Task() add() { this.items.push(1); }`],
])('says nothing about in-place changes with %s', async (_name, field, method) => {
  expect(await inPlace(`  ${field}\n  ${method}`)).toEqual([]);
});

it('names the replacement of a removed import of a subpath and of another package', async () => {
  file('src/jobs/index.ts', `import { createD1JobStore } from '@cossackframework/framework/jobs';\nimport { snakeCase as snake, sql } from '@cossackframework/database';\nexport { createD1JobStore, snake, sql };`);
  const { diagnostics } = await findBrowserCodeProblems(root);
  expect(diagnostics.map(({ code, line, message }) => [code, line, message])).toEqual([
    ['COSSACK_EXPORT_REMOVED', 1, 'createD1JobStore(db) is now createSqlJobStore(db).'],
    ['COSSACK_EXPORT_REMOVED', 2, 'snakeCase(name) is now defaultNamingStrategy.columnName(name).'],
  ]);
});

it('names the replacement of a removed import in every file of the project', async () => {
  file('src/pages/index.ts', `import { Cossack, Page, Store } from '@cossackframework/core';\n@Page()\nexport default class Cart extends Cossack {\n  @Store() cart = { lines: [] };\n  render() { return ''; }\n}`);
  file('src/server/draft.ts', `import {\n  ClientStore as Draft,\n  type StoreOptions,\n} from '@cossackframework/core';\nexport { Draft };`);
  file('src/other.ts', `import { Store } from './store';\nimport { createStore } from '@cossackframework/core';\nexport { Store, createStore };`);
  const { diagnostics } = await findBrowserCodeProblems(root);
  expect(diagnostics.map(({ code, severity, file, line }) => [code, severity, file, line]).sort()).toEqual([
    ['COSSACK_EXPORT_REMOVED', 'error', 'src/pages/index.ts', 1],
    ['COSSACK_EXPORT_REMOVED', 'error', 'src/server/draft.ts', 2],
    ['COSSACK_EXPORT_REMOVED', 'error', 'src/server/draft.ts', 3],
  ]);
  expect(diagnostics.find(item => item.line === 1)!.message)
    .toBe('@Store() is now @State(). Assign a new value to change it: this.cart = { ...this.cart, lines: [...this.cart.lines, line] }.');
});

it('names what replaces the removed functions of the settings and this.env', async () => {
  file('src/services/mail.ts', `import { CossackService, Service } from '@cossackframework/core';
import { requireEnv } from '@cossackframework/framework/config';
@Service()
export class MailService extends CossackService {
  send() { return this.env.EMAIL.send(requireEnv('FROM')); }
}
export class Own extends CossackService { env = {}; read() { return this.env; } }`);
  file('src/server/room.ts', `import { DurableObject } from 'cloudflare:workers';\nimport { __ } from '@cossackframework/core';\nexport class Room extends DurableObject { read() { return this.env.DB; } }`);
  const { diagnostics } = await findBrowserCodeProblems(root);
  expect(diagnostics.filter(item => item.code === 'COSSACK_EXPORT_REMOVED').map(({ severity, file, line, message }) => [severity, file, line, message.split('. ')[0]])).toEqual([
    ['error', 'src/services/mail.ts', 2, "requireEnv('NAME') is now env('NAME'), a global function that needs no import"],
    ['error', 'src/services/mail.ts', 5, 'this.env is gone'],
  ]);
});
