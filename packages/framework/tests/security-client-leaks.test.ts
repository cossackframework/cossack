import 'reflect-metadata';
import { afterAll, describe, expect, it } from 'vitest';
import { build } from 'vite';
import { cossackSecurityPlugin } from '../src/vite-security-plugin';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
const I = `import { Cossack, CossackService, Page, Server, Client, Service } from '@cossackframework/core';\nimport { html } from '@cossackframework/renderer';\n`;
const page = (m: string, top = '', opt = `{ transport: 'http' }`) => `${I}${top}\n@Page(${opt}) export default class A extends Cossack {\n${m}\nrender() { return html\`<p>x</p>\`; }\n}`;
const P = 'src/pages/index.ts';
const lib = { 'src/lib/stripe.ts': `class Stripe { constructor(readonly k: string) { console.log(k.length); } charge(n: any) { return n; } }\nexport const stripe = new Stripe('SECRET_MARKER');` };
const cases: Record<string, Record<string, string>> = {
  control: { [P]: page(`@Server() async pay(n: any) { return stripe.charge(n); }`, `import { stripe } from '@/lib/stripe';`), ...lib },
  overload: { [P]: page(`async pay(n: string): Promise<any>;\nasync pay(n: number): Promise<any>;\n@Server() async pay(n: any) { return stripe.charge(n); }`, `import { stripe } from '@/lib/stripe';`), ...lib },
  'overload local const': { [P]: page(`async pay(n: string): Promise<any>;\nasync pay(n: number): Promise<any>;\n@Server() async pay(n: any) { return stripe.charge(n); }`, `import { Stripe } from '@/lib/sdk';\nconst stripe = new Stripe('SECRET_MARKER');`), 'src/lib/sdk.ts': `export class Stripe { constructor(readonly k: string) { console.log(k.length); } charge(n: any) { return n; } }` },
  'overload local const control': { [P]: page(`@Server() async pay(n: any) { return stripe.charge(n); }`, `import { Stripe } from '@/lib/sdk';\nconst stripe = new Stripe('SECRET_MARKER');`), 'src/lib/sdk.ts': `export class Stripe { constructor(readonly k: string) { console.log(k.length); } charge(n: any) { return n; } }` },
  'param-default import': { [P]: page(`@Server() async pay(n: any, api = stripe) { return api.charge(n); }`, `import { stripe } from '@/lib/stripe';`), ...lib },
  'param-default literal': { [P]: page(`@Server() async pay(n: any, k = 'SECRET_MARKER') { return k + n; }`) },
  'field-as': { [P]: page(`@Server() pay = (async (n: number) => ({ n, k: 'SECRET_MARKER' })) as (n: number) => Promise<any>;`) },
  'field-paren': { [P]: page(`@Server() pay = (async (n: number) => ({ n, k: 'SECRET_MARKER' }));`) },
  'field-wrapped': { [P]: page(`@Server() pay = withLog(async (n: number) => ({ n, k: 'SECRET_MARKER' }));`, `const withLog = (f: any) => (...a: any[]) => f(...a);`) },
  'builtin service render': { [P]: page(`onMount() { console.log(Invoices); }`, `import { Invoices } from '@/services/invoices';`), 'src/services/invoices.ts': `import { CossackService, Service, Server } from '@cossackframework/core';\n@Service() export class Invoices extends CossackService { @Server() async render(id: string) { return 'SECRET_MARKER' + id; } }` },
  'comment client': { [P]: page(`@Server({ timeout: 30_000 /* @Client start() shows a spinner */ }) async pay() { return 'SECRET_MARKER'; }`) },
  'nonexported helper control': { [P]: page(`async init() { await loadUsers(); }`, `async function loadUsers() { return fetch('https://x', { headers: { a: 'SECRET_MARKER' } }); }`) },
  'arrow handler': { [P]: `${I}@Page({ transport: 'http' }) export default class A extends Cossack { @Server() save = async () => { return 'SECRET_MARKER'; }; render() { return html\`<b @click=\${this.save}></b>\`; } }` },
  'mixin': { [P]: `${I}import { WithAudit } from '@/lib/with-audit';\n@Page() export default class A extends WithAudit(Cossack) { render() { return html\`\`; } }`, 'src/lib/with-audit.ts': `import type { Cossack } from '@cossackframework/core';\nexport const WithAudit = <T extends new (...a: any[]) => Cossack>(Base: T) => class extends Base { async audit() { return 'SECRET_MARKER'; } };` },
  'workspace base': { [P]: `${I}import { AdminLayout } from '@acme/kit';\nexport default class A extends AdminLayout { async init() { return 'SECRET_MARKER'; } render() { return html\`\`; } }`, 'packages/kit/package.json': '{"name":"@acme/kit","type":"module","main":"index.ts","peerDependencies":{"@cossackframework/core":"*"}}', 'packages/kit/index.ts': `import { Cossack } from '@cossackframework/core';\nexport class AdminLayout extends Cossack { async init() { return 'KIT_OK'; } }` },
  'middleware ts control': { [P]: page('', `import { guard } from '@/middlewares/guard';`, `{ middlewares: [guard] }`), 'src/middlewares/guard.ts': `export const guard = async (c: any, n: any) => c.req.header('k') === 'SECRET_MARKER' ? n() : c.text('no');` },
  'middleware js': { [P]: page('', `import { guard } from '@/middlewares/guard';`, `{ middlewares: [guard] }`), 'src/middlewares/guard.js': `export const guard = async (c, n) => c.req.header('k') === 'SECRET_MARKER' ? n() : c.text('no');` },
  'server js': { [P]: page(`@Client() go() { return sign('a'); }`, `import { sign } from '@/server/sign';`), 'src/server/sign.js': `export const sign = x => x + 'SECRET_MARKER';` },
  'server ts control': { [P]: page(`@Client() go() { return sign('a'); }`, `import { sign } from '@/server/sign';`), 'src/server/sign.ts': `export const sign = (x: string) => x + 'SECRET_MARKER';` },
  'server json': { [P]: page(`@Client() go() { return keys.k; }`, `import keys from '@/server/keys.json';`), 'src/server/keys.json': `{"k":"SECRET_MARKER"}` },
  'auth star': { [P]: page('', `import { auth } from '@/auth';`, `{ middlewares: [auth.middleware] }`), 'src/auth.ts': `import { makeAuth } from './lib/make-auth';\nexport * from './lib/roles';\nexport const auth = makeAuth({ secret: 'SECRET_MARKER' });`, 'src/lib/roles.ts': `export const roles = ['admin'];`, 'src/lib/make-auth.ts': `export const makeAuth = (o: any) => ({ middleware: async (c: any, n: any) => o.secret ? n() : c.text('') });` },
  'auth control': { [P]: page('', `import { auth } from '@/auth';`, `{ middlewares: [auth.middleware] }`), 'src/auth.ts': `import { makeAuth } from './lib/make-auth';\nexport const auth = makeAuth({ secret: 'SECRET_MARKER' });`, 'src/lib/make-auth.ts': `export const makeAuth = (o: any) => ({ middleware: async (c: any, n: any) => o.secret ? n() : c.text('') });` },
  'auth star framework': { [P]: page('', `import { auth } from '@/auth';`, `{ middlewares: [auth.middleware] }`), 'src/auth.ts': `import { createAuth } from '@cossackframework/auth';\nexport * from './lib/roles';\nexport const auth = createAuth({ secret: 'SECRET_MARKER' });`, 'src/lib/roles.ts': `export const roles = ['admin'];` },
  'bare crypto': { [P]: page(`@Client() go() { return sign('a'); }`, `import { sign } from '@/lib/sign';`), 'src/lib/sign.ts': `import { createHmac } from 'crypto';\nexport const sign = (x: string) => createHmac('sha256', 'SECRET_MARKER').update(x).digest('hex');` },
  'param type metadata': { [P]: page(`@Server() async pay(range: Gateway) { return 1; }`, `import { Gateway } from '@/lib/gateway';`), 'src/lib/gateway.ts': `export class Gateway { static key = 'SECRET_MARKER'; }\nconsole.log(Gateway.key);` },
  'static same name': { [P]: page(`@Client() load() { return 1; } static async load() { return 'SECRET_MARKER'; }`) },
  'validate server': { [P]: `import { Validate } from '@cossackframework/core';\n` + page(`@Server() @Validate({}) async a() { return 'SECRET_MARKER'; }`) },
  'undecorated wrapped field': { [P]: page(`@Server() accessorless = check satisfies unknown;`, `const check = async () => 'SECRET_MARKER';`) },
  'init default': { [P]: page(`async init(k = 'SECRET_MARKER') { return k; }`) },
  'loader default': { [P]: page(`users = server$(async (k = 'SECRET_MARKER') => k, { initial: '' });`, `import { server$ } from '@cossackframework/core';`) },
  'trailing comma': { [P]: page(`@Server() async pay(a: string, k = 'SECRET_MARKER',) { return a + k; }`) },
  'server head': { [P]: page(`@Server() async head() { return 'SECRET_MARKER'; }`) },
  'config js': { [P]: page(`onMount() { console.log(app); }`, `import app from '@/config/app';`), 'src/config/app.js': `export default { k: 'SECRET_MARKER' };` },
};

const roots: string[] = [];
afterAll(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })));

async function bundle(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'cossack-leak-'));
  roots.push(root);
  const all: Record<string, string> = {
    'src/client.ts': `const pages = { "/src/pages/index.ts": () => import("/src/pages/index.ts") };\n(window as any).start(pages);`,
    'tsconfig.json': JSON.stringify({ compilerOptions: { experimentalDecorators: true, emitDecoratorMetadata: true, target: 'ESNext' } }),
    ...files,
  };
  for (const [file, source] of Object.entries(all)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), source);
  }
  if (files['packages/kit/index.ts']) {
    mkdirSync(join(root, 'node_modules/@acme'), { recursive: true });
    symlinkSync(join(root, 'packages/kit'), join(root, 'node_modules/@acme/kit'));
  }
  const warnings: string[] = [];
  await build({
    root, configFile: false, logLevel: 'silent',
    plugins: [cossackSecurityPlugin({ devWarning: false })],
    resolve: { alias: { '@': join(root, 'src') } },
    build: { outDir: 'dist', rollupOptions: { input: 'src/client.ts', external: [/^@cossackframework\//], onwarn: warning => { warnings.push(warning.message); } } },
  });
  const code = readdirSync(join(root, 'dist'), { recursive: true }).map(String).filter(file => file.endsWith('.js'))
    .map(file => readFileSync(join(root, 'dist', file), 'utf8')).join('\n');
  return { code, warnings };
}

const failures: Record<string, RegExp> = {
  mixin: /cannot classify class/,
  'workspace base': /cannot classify class/,
  'server json': /imports a file from src\/server/,
  'auth star': /replace `export \*` with named exports/,
  'auth star framework': /replace `export \*` with named exports/,
};

describe('server code in the minified browser build', () => {
  for (const [name, files] of Object.entries(cases)) {
    it(name, async () => {
      if (failures[name]) return expect(bundle(files)).rejects.toThrow(failures[name]);
      expect((await bundle(files)).code).not.toContain('SECRET_MARKER');
    });
  }

  it('warns about an export of a page that only server code uses', async () => {
    const only = await bundle({ [P]: page(`async init() { return KEY; }`, `export const KEY = 'x';`) });
    expect(only.warnings.join()).toMatch(/only server code uses the export KEY/);
    const shared = await bundle({ [P]: page(`async init() { return KEY; } onMount() { console.log(KEY); }`, `export const KEY = 'x';`) });
    expect(shared.warnings.join()).not.toMatch(/only server code/);
  });

  it('keeps browser code that looks similar', async () => {
    const { code } = await bundle({ [P]: page(`local = (async () => 'KEEP_FIELD') as () => Promise<string>;
      @Client() go(n = 'KEEP_DEFAULT') { return n; } @Client() static load() { return 'KEEP_STATIC'; } load() { return 1; }`) });
    for (const kept of ['KEEP_FIELD', 'KEEP_DEFAULT', 'KEEP_STATIC']) expect(code).toContain(kept);
  });
});
