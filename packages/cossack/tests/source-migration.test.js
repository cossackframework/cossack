import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applySourceMigration, planSourceMigration } from '../src/source-migration.js';

let root;
const write = async (file, text) => { await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true }); await fs.writeFile(path.join(root, file), text); };
const read = file => fs.readFile(path.join(root, file), 'utf8');
/** Migrates one file and returns its text and the notes. */
async function migrate(text, file = 'src/pages/index.ts', options) {
  await write(file, text);
  const plan = await planSourceMigration(root, undefined, options);
  await applySourceMigration(root, plan);
  return { text: await read(file), notes: plan.notes, files: [...plan.writes.keys()] };
}

beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-source-')); });
afterEach(() => fs.rm(root, { recursive: true, force: true }));

describe('settings', () => {
  const settingsOnly = (text, file) => migrate(text, file, { settingsOnly: true });

  it('keeps the value of a missing variable or binding', async () => {
    const result = await settingsOnly(`import type { EnvFunction } from '@cossackframework/framework/config';
export default ({ env }: { env: EnvFunction }) => ({
  key: env('APP_SECRET'), name: env('APP_NAME', 'Cossack'), list: split(env('LIST')), cache: binding<KVNamespace>('CACHE'),
});
`, 'src/config/app.ts');
    expect(result).toMatchObject({ notes: [], text: `import type { EnvFunction } from '@cossackframework/framework/config';
export default ({ env }: { env: EnvFunction }) => ({
  key: env('APP_SECRET', ''), name: env('APP_NAME', 'Cossack'), list: split(env('LIST', '')), cache: binding<KVNamespace>('CACHE', null),
});
` });
  });

  it('changes nothing else for a project of a later release', async () => {
    await write('tsconfig.json', '{ "compilerOptions": { "emitDecoratorMetadata": true } }');
    const result = await settingsOnly(`import { Cossack } from '@cossackframework/core';\nexport class Page extends Cossack<Env> { init() { env('A'); } }\n`);
    expect(result.files).toEqual(['src/pages/index.ts']);
    expect(result.text).toContain("extends Cossack<Env> { init() { env('A', ''); } }");
  });

  it('renames the functions that throw', async () => {
    const result = await settingsOnly(`import { env, requireBinding, requireEnv } from '@cossackframework/framework/config';
export const open = () => connect(requireBinding<D1Database>('DB'), requireEnv('TOKEN'), env('REGION'));
`, 'src/open.ts');
    expect(result.text).toBe(`import { env, binding } from '@cossackframework/framework/config';
export const open = () => connect(binding<D1Database>('DB'), env('TOKEN'), env('REGION', ''));
`);
  });

  it('replaces this.env, and names each binding that is now required', async () => {
    const result = await settingsOnly(`import { Cossack, type CossackProps } from '@cossackframework/core';
export class Page extends Cossack<Props> {
  async init() {
    await this.env.DB.prepare('');
    await this.env.CACHE?.get('a');
    if (!this.env.MAIL) return;
    open(this.env);
  }
}
`);
    expect(result.text).toBe(`import { Cossack, type CossackProps } from '@cossackframework/core';
export class Page extends Cossack<Props> {
  async init() {
    await binding('DB').prepare('');
    await binding('CACHE', null)?.get('a');
    if (!binding('MAIL', null)) return;
    open(this.c.env);
  }
}
`);
    expect(result.notes).toEqual([expect.stringMatching(/^src\/pages\/index\.ts:4: this\.env\.DB is now binding\('DB'\)/)]);
  });

  it('leaves functions of the project with the same name, and names configVariable()', async () => {
    const own = `const env = (name: string) => process.env[name];\nfunction binding(name: string) {}\nenv('A'); binding('B');\n`;
    expect(await settingsOnly(own, 'src/own.ts')).toEqual({ text: own, notes: [], files: [] });
    expect((await settingsOnly(`const port = requireConfigVariable('PORT', 'number');\n`, 'src/port.ts')).notes).toEqual([expect.stringContaining('src/port.ts:1: requireConfigVariable() is gone.')]);
  });
});

describe('type arguments', () => {
  it('drops the environment and the options, and registers the environment once', async () => {
    const result = await migrate(`import { Cossack, CossackService, server$ } from '@cossackframework/core';
export default class Users extends Cossack<Env, { Resources: 'users' }> {
  users = server$(() => [], { initial: [] });
}
export class Plain extends Cossack<{}> {}
export class Service extends CossackService<Env> {}
let current: Cossack<any>;
`);
    expect(result.text).toBe(`import { Cossack, CossackService, server$ } from '@cossackframework/core';
export default class Users extends Cossack {
  users = server$(() => [], { initial: [] });
}
export class Plain extends Cossack {}
export class Service extends CossackService {}
let current: Cossack;
`);
    expect(result.notes).toEqual([]);
    expect(await read('src/env.d.ts')).toContain('interface CossackRegister {\n    env: Env;');
  });

  it('keeps an argument that a component used as the type of its props', async () => {
    const text = `import { Cossack } from '@cossackframework/core';
export class Card extends Cossack<{ heading: string }> { render() { return this.props.heading; } }
`;
    expect(await migrate(text)).toEqual({ text, notes: [], files: [] });
  });

  it('names the environment types that it cannot register', async () => {
    const result = await migrate(`import { Cossack } from '@cossackframework/core';
import type { Bindings } from '../types';
export class Page extends Cossack<Bindings> { init() { return this.env.DB; } }
export abstract class Base<E> extends Cossack<E> {}
`);
    expect(result.text).toContain('class Page extends Cossack {');
    expect(result.text).toContain('class Base<E> extends Cossack {}');
    expect(result.notes).toEqual([expect.stringContaining('src/pages/index.ts:3: this.env.DB is now'), expect.stringContaining('src/pages/index.ts:3: The environment had the type Bindings'), expect.stringContaining('src/pages/index.ts:4: Base passed its type parameter E')]);
    expect(result.files).toEqual(['src/pages/index.ts']);
  });

  it('leaves another class with the same name and an existing env.d.ts', async () => {
    await write('src/env.d.ts', '// own\n');
    const own = `import { Page } from '@cossackframework/core';\nclass Cossack<T> {}\nexport class Own extends Cossack<Env> {}\n`;
    expect((await migrate(own)).text).toBe(own);
    await migrate(`import { Cossack } from '@cossackframework/core';\nexport class Page extends Cossack<Env> {}\n`);
    expect(await read('src/env.d.ts')).toBe('// own\n');
  });
});

describe('event handlers', () => {
  it('adds @Server() to a handler without a decorator', async () => {
    const result = await migrate(`import { Cossack, Client, html } from '@cossackframework/core';
export class Counter extends Cossack {
  count = 0;

  increment() { this.count++; }
  @Client() open() {}
  save = async () => {};
  helper() { return 1; }
  render() { return html\`<button @click=\${this.increment} @focus=\${this.open}>\${this.helper()}</button><i @click=\${() => this.save()}></i>\`; }
}
`);
    expect(result.text).toContain("import { Cossack, Client, html, Server } from '@cossackframework/core';");
    expect(result.text).toContain('  @Server()\n  increment() {');
    expect(result.text).toContain('  @Server()\n  save = async');
    expect(result.text).toContain('\n  helper()');
    expect(result.text).toContain('\n  @Client() open()');
    expect(result.notes).toEqual([expect.stringContaining('Counter.increment got @Server()'), expect.stringContaining('Counter.save got @Server()')]);
    expect((await migrate(result.text)).text).toBe(result.text);
  });

  it('finds the handlers of a class whose base is in another file', async () => {
    await write('src/lib/base.ts', `import { Cossack } from '@cossackframework/core';\nexport class Base extends Cossack {}\n`);
    const result = await migrate(`import { html, Server as OnServer } from '@cossackframework/core';
import { Base } from '@/lib/base';
export class Users extends Base { remove() {} render() { return html\`<b @click=\${this.remove}></b>\`; } }
`);
    expect(result.text).toContain('extends Base { @OnServer() remove() {}');
  });
});

describe('injection', () => {
  it('moves constructor parameters to injected fields', async () => {
    await write('src/pages/layout.ts', `import { Cossack, Page } from '@cossackframework/core';
import { Audit } from '../services/audit';
@Page({ services: [Audit, Billing] }) export default class Layout extends Cossack {}
`);
    const result = await migrate(`import { Service, CossackService } from '@cossackframework/core';
import { Audit } from './audit';
import { Clock } from './clock';
@Service({ scope: 'transient' })
export class Billing extends CossackService {
  constructor(private audit: Audit, public readonly clock: Clock) { super(); }
}
@Service() class Setup {
  constructor(private audit: Audit) { start(); }
}
`, 'src/services/billing.ts');
    expect(result.text).toBe(`import { Service, CossackService, Inject } from '@cossackframework/core';
import { Audit } from './audit';
import { Clock } from './clock';
@Service()
export class Billing extends CossackService {
  @Inject(Audit) private audit!: Audit;
  @Inject(Clock) public readonly clock!: Clock;
}
@Service() class Setup {
  @Inject(Audit) private audit!: Audit;
  constructor() { start(); }
}
`);
    expect(result.notes).toEqual([expect.stringContaining('src/services/billing.ts:6: No layout declares Clock.')]);
  });

  it('lists a constructor that uses its parameters', async () => {
    const text = `import { Service } from '@cossackframework/core';
@Service() export class Report { constructor(private audit: Audit) { audit.start(); } }
class Other { constructor(private value: Audit) {} }
`;
    const result = await migrate(text, 'src/services/report.ts');
    expect(result.text).toBe(text);
    expect(result.notes).toEqual([expect.stringContaining('src/services/report.ts:2: Report has constructor parameters')]);
  });
});

it('writes the relations of a query as an object', async () => {
  const result = await migrate(`import { User } from '@/models/User';
export const one = () => User.findOne({ where: { id: 1 }, relations: ['posts', 'team'] });
export const many = (names: string[]) => User.find({ with: [...names] });
export const other = list.find({ with: true });
`, 'src/services/users.ts');
  expect(result.text).toContain("User.findOne({ where: { id: 1 }, with: { posts: true, team: true } })");
  expect(result.notes).toEqual([expect.stringContaining('src/services/users.ts:3: Write the relations as an object')]);
});

describe('column types', () => {
  it('writes the type that the property had', async () => {
    const result = await migrate(`import { Column, PrimaryColumn, Entity } from '@cossackframework/database';
@Entity() export class Person {
  @PrimaryColumn() declare id: string;
  @Column({ unique: true }) declare age: number | null;
  @Column({}) declare status: 'draft' | 'live';
  @Column() declare born: Date;
  @Column('text') declare bio: string;
  @Column({ type: 'json' }) declare tags: string[];
  @Column() declare odd: Record<string, string>;
}
`, 'src/models/Person.ts');
    expect(result.text).toContain("@PrimaryColumn('varchar') declare id");
    expect(result.text).toContain("@Column({ type: 'integer', unique: true }) declare age");
    expect(result.text).toContain("@Column('varchar') declare status");
    expect(result.text).toContain("@Column('datetime') declare born");
    expect(result.text).toContain("@Column('text') declare bio");
    expect(result.text).toContain("@Column({ type: 'json' }) declare tags");
    expect(result.notes).toEqual([expect.stringContaining('src/models/Person.ts:9: odd needs a column type')]);
  });

  it.each([['first', '{\n  "compilerOptions": {\n    "emitDecoratorMetadata": true,\n    "strict": true\n  }\n}'],
    ['last', '{\n  "compilerOptions": {\n    "strict": true,\n    "emitDecoratorMetadata": true\n  }\n}']])('removes the compiler option from tsconfig.json (%s)', async (_place, config) => {
    await write('tsconfig.json', config);
    await applySourceMigration(root, await planSourceMigration(root));
    expect(await read('tsconfig.json')).toBe('{\n  "compilerOptions": {\n    "strict": true\n  }\n}');
  });
});

describe('names', () => {
  it('writes the new transport, the pending navigation and plain getters', async () => {
    const result = await migrate(`import { Cossack, Page, Computed } from '@cossackframework/core';
@Page({ transport: 'durable-object', stateful: true })
export default class Room extends Cossack {
  driver = 'durable-object';
  @Computed()
  get total() { return this._pendingNavigation ? 1 : 0; }
}
`);
    expect(result.text).toBe(`import { Cossack, Page } from '@cossackframework/core';
@Page({ transport: 'websocket', stateful: true })
export default class Room extends Cossack {
  driver = 'durable-object';
  get total() { return this.navigationPending ? 1 : 0; }
}
`);
  });

  it('calls the methods of @On("mount") from the hook', async () => {
    const result = await migrate(`import { Cossack, On, Client } from '@cossackframework/core';
export class First extends Cossack {
  @On('mount')
  start() {}

  @On('mount') @Client() listen() {}
}
class Second extends First {
  onMount() {
    this.focus();
  }
  onNavigateComplete() {}
  @On('mount') load() {}
  @On('navigate-complete') track(path: string) {}
}
class Third extends First {
  @On('navigate-complete')
  track(path: string) {}
}
`);
    expect(result.text).toBe(`import { Cossack, Client } from '@cossackframework/core';
export class First extends Cossack {
  onMount() {
    this.start();
    this.listen();
  }

  start() {}

  @Client() listen() {}
}
class Second extends First {
  onMount() {
    this.load();
    this.focus();
  }
  onNavigateComplete(pathname: string) {
    this.track(pathname);
  }
  load() {}
  track(path: string) {}
}
class Third extends First {
  onNavigateComplete(pathname: string) {
    super.onNavigateComplete(pathname);
    this.track(pathname);
  }

  track(path: string) {}
}
`);
  });
});

it('replaces the contact page of a new project if nobody edited it', async () => {
  const old = await fs.readFile(new URL('./fixtures/contact-page-1.0.0-rc.4.txt', import.meta.url), 'utf8');
  const page = await fs.readFile(new URL('../../scaffold/template/src/pages/(public)/contact/index.ts', import.meta.url), 'utf8');
  expect(await migrate(old)).toMatchObject({ text: page, notes: [] });
  expect(await migrate(old.replaceAll('\n', '\r\n'))).toMatchObject({ text: page, notes: [] });
  const edited = await migrate(`${old}\n// Mine\n`);
  expect(edited.text).not.toBe(page);
  expect(edited.notes).toContainEqual(expect.stringContaining('which this release removes'));
});

it('lists the files that use a removed form name', async () => {
  const text = `import { Cossack, Validate as Check, storeRules } from '@cossackframework/core';
export default class Contact extends Cossack {
  async post() { return this.c.getFormData({ rules: {} }); }
}
`;
  const { text: after, notes } = await migrate(text);
  expect(after).toBe(text);
  expect(notes).toEqual([expect.stringMatching(/^src\/pages\/index\.ts uses Validate, storeRules, getFormData\(\{ … \}\), which this release removes\./)]);
  expect((await migrate(`import { Cossack } from '@cossackframework/core';\nexport default class A extends Cossack { post() { return this.c.getFormData(schema); } }\n`)).notes).toEqual([]);
});
