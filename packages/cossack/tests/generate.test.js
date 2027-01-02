import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { generateCommand } from '../src/commands/generate.js';
import { deleteCommand } from '../src/commands/delete.js';
import { pluginsCommand } from '../src/commands/plugins.js';
import { readPluginDirectory } from '@cossackframework/scaffold/plugins';
import { createServer } from 'node:http';

let tmp;
let ctx;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cossack-gen-'));
  fs.writeFileSync(path.join(tmp, 'package.json'), '{"name":"app"}');
  ctx = { cwd: tmp, flags: {}, force: false, dryRun: false };
});

describe('project root resolution', () => {
  it('generates relative to the project root when run from a nested directory', async () => {
    const nested = path.join(tmp, 'src', 'pages');
    fs.mkdirSync(nested, { recursive: true });
    ctx.cwd = nested;
    expect(await generateCommand(['page', 'nested-page'], ctx)).toBe(0);
    expect(fs.existsSync(path.join(tmp, 'src/pages/nested-page/index.ts'))).toBe(true);
    expect(fs.existsSync(path.join(nested, 'src'))).toBe(false);
  });

  it('deletes relative to the project root when run from a nested directory', async () => {
    expect(await generateCommand(['component', 'card'], ctx)).toBe(0);
    const generated = fs.readdirSync(path.join(tmp, 'src/components'));
    expect(generated.length).toBeGreaterThan(0);
    const nested = path.join(tmp, 'src', 'components');
    ctx.cwd = nested;
    ctx.force = true;
    expect(await deleteCommand(['component', 'card'], ctx)).toBe(0);
    expect(fs.readdirSync(path.join(tmp, 'src/components'))).toEqual([]);
  });
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('generate page', () => {
  it('creates folder index.ts with class + decorator', async () => {
    const code = await generateCommand(['page', 'my-page'], ctx);
    expect(code).toBe(0);
    const file = path.join(tmp, 'src/pages/my-page/index.ts');
    expect(fs.existsSync(file)).toBe(true);
    const content = fs.readFileSync(file, 'utf8');
    expect(content).toContain('@Page()');
    expect(content).toContain('export default class MyPagePage extends Cossack');
  });

  it('supports nested path', async () => {
    await generateCommand(['page', '/dashboard/my-page'], ctx);
    expect(
      fs.existsSync(path.join(tmp, 'src/pages/dashboard/my-page/index.ts')),
    ).toBe(true);
  });

  it('supports custom md extension', async () => {
    await generateCommand(['page', 'my-page.md'], ctx);
    const file = path.join(tmp, 'src/pages/my-page/index.md');
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toMatch(/^---\ntitle:/);
  });

  it('refuses overwrite without --force', async () => {
    expect(await generateCommand(['page', 'x'], ctx)).toBe(0);
    expect(await generateCommand(['page', 'x'], ctx)).toBe(1);
  });

  it('overwrites with --force', async () => {
    await generateCommand(['page', 'x'], ctx);
    ctx.force = true;
    expect(await generateCommand(['page', 'x'], ctx)).toBe(0);
  });

  it('dry-run writes nothing', async () => {
    ctx.dryRun = true;
    await generateCommand(['page', 'x'], ctx);
    expect(fs.existsSync(path.join(tmp, 'src/pages/x/index.ts'))).toBe(false);
  });

  it('--head adds a head() method with default title/description', async () => {
    ctx.flags = { head: true };
    await generateCommand(['page', 'my-page'], ctx);
    const file = path.join(tmp, 'src/pages/my-page/index.ts');
    const content = fs.readFileSync(file, 'utf8');
    expect(content).toContain('head() {');
    expect(content).toContain('title: "My Page"');
    expect(content).toContain('description: "My Page"');
    expect(content).toContain('<h1 class="text-2xl font-bold">My Page</h1>');
    expect(content).toContain('<p class="mt-2 text-gray-600">My Page</p>');
  });

  it('--title/--description override head() values', async () => {
    ctx.flags = { title: 'My Custom Title', description: 'My custom description' };
    await generateCommand(['page', 'x'], ctx);
    const content = fs.readFileSync(
      path.join(tmp, 'src/pages/x/index.ts'),
      'utf8',
    );
    expect(content).toContain('head() {');
    expect(content).toContain('title: "My Custom Title"');
    expect(content).toContain('description: "My custom description"');
    expect(content).toContain('<h1 class="text-2xl font-bold">My Custom Title</h1>');
    expect(content).toContain(
      '<p class="mt-2 text-gray-600">My custom description</p>',
    );
  });

  it('--description on a .md page adds frontmatter description', async () => {
    ctx.flags = { description: 'custom desc' };
    await generateCommand(['page', 'x.md'], ctx);
    const content = fs.readFileSync(path.join(tmp, 'src/pages/x/index.md'), 'utf8');
    expect(content).toMatch(/^---\ntitle:/);
    expect(content).toMatch(/description: custom desc/);
  });

  it('default (no --head) omits head() method', async () => {
    await generateCommand(['page', 'plain'], ctx);
    const content = fs.readFileSync(
      path.join(tmp, 'src/pages/plain/index.ts'),
      'utf8',
    );
    expect(content).not.toContain('head() {');
  });

  it('--no-index generates a flat file instead of a directory', async () => {
    ctx.flags = { 'no-index': true };
    await generateCommand(['page', 'hello'], ctx);
    expect(fs.existsSync(path.join(tmp, 'src/pages/hello.ts'))).toBe(true);
    expect(fs.existsSync(path.join(tmp, 'src/pages/hello/index.ts'))).toBe(false);
    const content = fs.readFileSync(path.join(tmp, 'src/pages/hello.ts'), 'utf8');
    expect(content).toContain('export default class HelloPage extends Cossack');
  });

  it('--no-index supports nested + md', async () => {
    ctx.flags = { 'no-index': true };
    await generateCommand(['page', '/docs/intro.md'], ctx);
    expect(fs.existsSync(path.join(tmp, 'src/pages/docs/intro.md'))).toBe(true);
    expect(fs.existsSync(path.join(tmp, 'src/pages/docs/intro/index.md'))).toBe(false);
  });
});

describe('generate component / service / middleware / layout', () => {
  it('component (pascal file + named export)', async () => {
    await generateCommand(['component', 'user-widget'], ctx);
    const file = path.join(tmp, 'src/components/UserWidget.ts');
    expect(fs.existsSync(file)).toBe(true);
    const c = fs.readFileSync(file, 'utf8');
    expect(c).toContain('@Component()');
    expect(c).toContain('export class UserWidget extends Cossack');
  });

  it('service (pascal + Service suffix)', async () => {
    await generateCommand(['service', 'counter'], ctx);
    const file = path.join(tmp, 'src/services/CounterService.ts');
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toContain(
      'export class CounterService',
    );
  });

  it('middleware (kebab file + camel export)', async () => {
    await generateCommand(['middleware', 'request-logger'], ctx);
    const file = path.join(tmp, 'src/middlewares/request-logger.ts');
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toContain(
      'export const requestLoggerMiddleware',
    );
  });

  it('layout (folder layout.ts)', async () => {
    await generateCommand(['layout', 'dashboard'], ctx);
    const file = path.join(tmp, 'src/pages/dashboard/layout.ts');
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toContain(
      "export default class DashboardLayout",
    );
  });

  it('layout nested path -> src/pages/<segments>/<leaf>/layout.ts', async () => {
    await generateCommand(['layout', 'admin/dashboard'], ctx);
    const file = path.join(tmp, 'src/pages/admin/dashboard/layout.ts');
    expect(fs.existsSync(file)).toBe(true);
    const content = fs.readFileSync(file, 'utf8');
    expect(content).toContain('export default class DashboardLayout');
    expect(content).toContain('@Page({ transport: \'http\' })');
  });
});

describe('aliases', () => {
  it('single-letter type aliases resolve (p/c/l/m/s)', async () => {
    expect(await generateCommand(['page', 'p1'], ctx)).toBe(0);
    expect(await generateCommand(['component', 'c1'], ctx)).toBe(0);
    expect(await generateCommand(['layout', 'l1'], ctx)).toBe(0);
    expect(await generateCommand(['middleware', 'm1'], ctx)).toBe(0);
    expect(await generateCommand(['service', 's1'], ctx)).toBe(0);
  });

  it('unknown type errors', async () => {
    expect(await generateCommand(['z', 'nope'], ctx)).toBe(1);
  });
});

describe('delete', () => {
  it('removes a page file and cleans up empty dir', async () => {
    await generateCommand(['page', 'gone'], ctx);
    const file = path.join(tmp, 'src/pages/gone/index.ts');
    expect(fs.existsSync(file)).toBe(true);

    ctx.force = true;
    const code = await deleteCommand(['page', 'gone'], ctx);
    expect(code).toBe(0);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(path.join(tmp, 'src/pages/gone'))).toBe(false);
  });

  it('keeps the dir if it still has other source files', async () => {
    await generateCommand(['page', 'mixed'], ctx);
    fs.writeFileSync(
      path.join(tmp, 'src/pages/mixed/layout.ts'),
      '// layout',
    );
    ctx.force = true;
    await deleteCommand(['page', 'mixed'], ctx);
    expect(fs.existsSync(path.join(tmp, 'src/pages/mixed/layout.ts'))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(tmp, 'src/pages/mixed'))).toBe(true);
  });

  it('errors when target missing', async () => {
    ctx.force = true;
    expect(await deleteCommand(['page', 'nope'], ctx)).toBe(1);
  });

  it('removes a flat (--no-index) page file', async () => {
    ctx.flags = { 'no-index': true };
    await generateCommand(['page', 'flat'], ctx);
    const file = path.join(tmp, 'src/pages/flat.ts');
    expect(fs.existsSync(file)).toBe(true);
    ctx.flags = {};
    ctx.force = true;
    const code = await deleteCommand(['page', 'flat'], ctx);
    expect(code).toBe(0);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('deletes component / service / middleware', async () => {
    await generateCommand(['component', 'widget'], ctx);
    await generateCommand(['service', 'auth'], ctx);
    await generateCommand(['middleware', 'log'], ctx);
    ctx.force = true;
    expect(await deleteCommand(['component', 'widget'], ctx)).toBe(0);
    expect(await deleteCommand(['service', 'auth'], ctx)).toBe(0);
    expect(await deleteCommand(['middleware', 'log'], ctx)).toBe(0);
  });
});

describe('generate model / migration / seeder', () => {
  it('registers the model in the list that a new project has', async () => {
    const index = path.join(tmp, 'src/models/index.ts');
    fs.mkdirSync(path.dirname(index), { recursive: true });
    const before = "import 'reflect-metadata';\nimport { CacheItem } from './CacheItem';\n\nexport { CacheItem } from './CacheItem';\n\nexport const models = [CacheItem] as const;\n";
    fs.writeFileSync(index, before);
    expect(await generateCommand(['model', 'Task'], { ...ctx, dryRun: true })).toBe(0);
    expect(fs.readFileSync(index, 'utf8')).toBe(before);
    expect(await generateCommand(['model', 'Task'], ctx)).toBe(0);
    const after = "import 'reflect-metadata';\nimport { CacheItem } from './CacheItem';\nimport { Task } from './Task';\n\nexport { CacheItem } from './CacheItem';\nexport { Task } from './Task';\n\nexport const models = [CacheItem, Task] as const;\n";
    expect(fs.readFileSync(index, 'utf8')).toBe(after);
    expect(await generateCommand(['model', 'Task'], { ...ctx, force: true })).toBe(0);
    expect(fs.readFileSync(index, 'utf8')).toBe(after);
    fs.writeFileSync(index, 'export const models = makeModels();\n');
    expect(await generateCommand(['model', 'Post'], ctx)).toBe(0);
    expect(fs.readFileSync(index, 'utf8')).toBe('export const models = makeModels();\n');
  });

  it('creates a decorated Active Record model under src/models/', async () => {
    expect(await generateCommand(['model', 'User'], ctx)).toBe(0);
    const file = path.join(tmp, 'src/models/User.ts');
    expect(fs.existsSync(file)).toBe(true);
    const content = fs.readFileSync(file, 'utf8');
    expect(content).toContain('export class User extends BaseEntity');
    expect(content).toContain('@Entity()');
    expect(content).toContain('@PrimaryGeneratedColumn()');
  });

  it('creates a timestamped migration under src/migrations/', async () => {
    expect(await generateCommand(['migration', 'create_posts'], ctx)).toBe(0);
    const dir = path.join(tmp, 'src/migrations');
    const files = fs.readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{4}_\d{2}_\d{2}_\d{6}_create_posts\.ts$/);
    const content = fs.readFileSync(path.join(dir, files[0]), 'utf8');
    expect(content).toContain("name: 'create_posts'");
    expect(content).toContain('async up({ orm, schema })');
    expect(content).toContain('async down({ orm, schema })');
  });

  it('creates a seeder under src/seeders/', async () => {
    expect(await generateCommand(['seeder', 'users'], ctx)).toBe(0);
    const file = path.join(tmp, 'src/seeders/users.ts');
    expect(fs.existsSync(file)).toBe(true);
    const content = fs.readFileSync(file, 'utf8');
    expect(content).toContain('defineSeeder');
    expect(content).toContain("name: 'users'");
    expect(content).toContain('async run({ orm, sql })');
  });
});

/** Runs a command with --json and returns its result. */
async function result(run) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  ctx.flags = { ...ctx.flags, json: true };
  try { await run(); return JSON.parse(log.mock.calls.at(-1)[0]); }
  finally { log.mockRestore(); }
}
const failure = async run => (await result(run)).diagnostics[0]?.code;

describe('generate plugin and theme', () => {
  it('writes a package that cossack add plugin accepts', async () => {
    ctx.flags = { package: true };
    expect(await generateCommand(['plugin', 'support-desk'], ctx)).toBe(0);
    ctx.flags = { package: true, standalone: true };
    expect(await generateCommand(['theme', 'plain-theme'], ctx)).toBe(0);
    const plugin = await readPluginDirectory(path.join(tmp, 'support-desk'));
    expect(plugin.manifest).toMatchObject({ name: 'support-desk', resources: [{ name: 'items' }], blocks: [{ name: 'support-desk/notice' }] });
    expect([...plugin.files.keys()]).toContain('pages/dashboard/support-desk/index.ts');
    const theme = await readPluginDirectory(path.join(tmp, 'plain-theme'));
    expect(theme.manifest.theme.extends).toBeUndefined();
    expect([...theme.files.keys()]).toEqual(expect.arrayContaining(['templates/layout.ts', 'templates/entry.ts', 'templates/archive.ts']));
    expect(JSON.parse(fs.readFileSync(path.join(tmp, 'plain-theme/package.json'), 'utf8')).keywords).toEqual(['cossack-plugin', 'cossack-theme']);
  });

  it('refuses a reserved name, an existing folder and a project without the CMS', async () => {
    expect(await failure(() => generateCommand(['plugin', 'desk'], ctx))).toBe('COSSACK_CMS_NOT_INSTALLED');
    ctx.flags = { package: true };
    expect(await failure(() => generateCommand(['plugin', 'cms-desk'], ctx))).toBe('COSSACK_PLUGIN_MANIFEST_INVALID');
    expect(await generateCommand(['plugin', 'desk'], ctx)).toBe(0);
    expect(await failure(() => generateCommand(['plugin', 'desk'], ctx))).toBe('COSSACK_FILE_EXISTS');
  });
});

describe('plugins search', () => {
  it('lists the npm packages with the plugin keyword', async () => {
    const asked = [];
    const registry = createServer((request, response) => {
      asked.push(new URL(request.url, 'http://registry').searchParams.get('text'));
      if (asked.length > 1) { response.statusCode = 500; response.end(); return; }
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ objects: [{ package: { name: '@acme/night', version: '1.2.0', description: 'A dark theme', keywords: ['cossack-plugin', 'cossack-theme'] } }] }));
    });
    await new Promise(resolve => registry.listen(0, '127.0.0.1', resolve));
    const before = process.env.npm_config_registry;
    process.env.npm_config_registry = `http://127.0.0.1:${registry.address().port}/`;
    try {
      const { data } = await result(() => pluginsCommand(['search', 'dark', 'theme'], ctx));
      expect(asked).toEqual(['keywords:cossack-plugin dark theme']);
      expect(data.plugins).toEqual([{ package: '@acme/night', version: '1.2.0', description: 'A dark theme', theme: true, added: false }]);
      expect(await failure(() => pluginsCommand(['search'], ctx))).toBe('COSSACK_PLUGIN_SEARCH_FAILED');
    } finally {
      if (before === undefined) delete process.env.npm_config_registry; else process.env.npm_config_registry = before;
      registry.close();
    }
  });
});
