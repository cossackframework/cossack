import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commandSpecs } from '../src/command-specs.js';
import { changeCloudflareConfig } from './fixtures/cloudflare-project.js';
import { createLinkedApp } from './fixtures/linked-app.js';

const bin = fileURLToPath(new URL('../bin/cossack.js', import.meta.url));

// These write files or data that later commands read.
const NODE_FIRST = ['lang publish', 'migration up', 'migration snapshot', 'typecheck', 'build', 'ssg'];
const NODE = [
  'create sample --adapter node --preset minimal --dry-run',
  'generate page team --dry-run',
  'delete page about --dry-run',
  'add ui --dry-run',
  'remove markdown --dry-run',
  'adapter cloudflare --database d1 --dry-run',
  'plugins list', 'plugins check',
  'lang init --dry-run', 'lang add es --dry-run', 'lang extract --dry-run', 'lang check', 'lang types --dry-run',
  'migration status', 'migration plan', 'migration check', 'migration latest --dry-run', 'migration down --dry-run',
  'migration generate next --dry-run', 'migration squash all --dry-run',
  'seeder list', 'seeder run --dry-run',
  'schema inspect', 'schema pull --dry-run', 'schema diff', 'schema check',
  'inspect routes', 'inspect routes /blog/hello', 'inspect providers',
  'check routes', 'check templates',
  'routes', 'routes --generate --dry-run', 'routes --markdown',
  'config', 'config --generate --dry-run',
  'docs', 'docs --package @cossackframework/core', 'docs forms', 'docs search file upload', 'explain COSSACK_ROUTE_UNKNOWN',
  'traces', 'test-results', 'specs', 'specs --schema', 'info', 'version',
  'image optimize --dry-run',
];
const CLOUDFLARE = ['check providers', 'config --check', 'inspect workflows', 'check workflows', 'inspect schedules', 'check schedules', 'inspect cloudflare', 'check cloudflare', 'resources plan'];
const CLOUDFLARE_LAST = ['deploy --dry-run'];
const SKIPPED = {
  call: 'needs a running development server', logs: 'needs a running development server',
  dev: 'runs until it is stopped', start: 'runs until it is stopped', studio: 'runs until it is stopped',
  eject: 'needs a mounted package', preview: 'needs a Cloudflare account', cms: 'needs a running CMS', upgrade: 'needs the package registry',
  'migration baseline': 'needs a database without a migration history', 'migration rehash': 'needs a changed migration',
  'plugins search': 'needs the npm registry', 'plugins upgrade': 'needs an installed plugin', 'plugins remove': 'needs an installed plugin',
};

const applications = {};
let workspace;

function execute(argv, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...argv, '--json'], { cwd, env: { ...process.env, VITEST: '', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', code => resolve({ code, stdout, stderr }));
  });
}

async function succeeds(line, cwd) {
  const argv = line.split(' ');
  const { code, stdout, stderr } = await execute(argv, cwd);
  const lines = stdout.trimEnd().split('\n');
  expect(lines, stdout).toHaveLength(1);
  const envelope = JSON.parse(lines[0]);
  expect(envelope, stdout.slice(0, 2000)).toMatchObject({ schemaVersion: 1, command: argv[0], ok: true });
  expect(Object.keys(envelope).sort()).toEqual(['command', 'data', 'diagnostics', 'ok', 'schemaVersion']);
  expect(envelope.data).not.toBeUndefined();
  for (const diagnostic of envelope.diagnostics) {
    expect(diagnostic).toMatchObject({ code: expect.any(String), message: expect.any(String) });
    // An inspection succeeds if it can read the project, and lists the errors that it found.
    expect(argv[0] === 'inspect' ? ['error', 'warning', 'info'] : ['warning', 'info']).toContain(diagnostic.severity);
  }
  expect(code).toBe(0);
  expect(stderr).toBe('');
}

beforeAll(async () => {
  workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-json-contract-'));
  const node = await createLinkedApp({ adapter: 'node', features: ['markdown', 'database'], prefix: 'cossack-json-contract-node-' });
  const cloudflare = await createLinkedApp({ adapter: 'cloudflare', features: ['workflows', 'schedules'], prefix: 'cossack-json-contract-cloudflare-' });
  applications.node = node.root;
  applications.cloudflare = cloudflare.root;
  applications.parents = [node.parent, cloudflare.parent, workspace];
  await changeCloudflareConfig(cloudflare.root, config => { config.vars = { ...config.vars, APP_URL: 'https://contract.example.com' }; });
  await fs.mkdir(path.join(node.root, 'src/pages/blog'), { recursive: true });
  await fs.writeFile(path.join(node.root, 'src/pages/blog/hello.md'), '---\ntitle: Hello\nssg: true\n---\n\n# Hello\n');
  await fs.mkdir(path.join(node.root, 'src/pages/about'), { recursive: true });
  await fs.writeFile(path.join(node.root, 'src/pages/about/index.ts'), "import { Cossack, Page } from '@cossackframework/core';\nimport { html } from '@cossackframework/renderer';\n\n@Page()\nexport default class About extends Cossack {\n  render() { return html`<p>About</p>`; }\n}\n");
});
afterAll(async () => { await Promise.all((applications.parents ?? []).map(root => fs.rm(root, { recursive: true, force: true }))); });

it('covers every command and subcommand that accepts --json', () => {
  const covered = [...NODE_FIRST, ...NODE, ...CLOUDFLARE, ...CLOUDFLARE_LAST].map(line => line.split(' '));
  const missing = Object.values(commandSpecs).filter(spec => spec.globals.includes('json') && !SKIPPED[spec.name]).flatMap(spec =>
    (spec.subcommands ? Object.keys(spec.subcommands).map(sub => [spec.name, sub]) : [[spec.name]])
      .filter(name => !SKIPPED[name.join(' ')] && !covered.some(argv => name.every((part, index) => argv[index] === part)))
      .map(name => name.join(' ')));
  expect(missing).toEqual([]);
});

describe('the --json envelope of a command that succeeds', () => {
  it.each(NODE_FIRST)('cossack %s', async line => { await succeeds(line, applications.node); });
  it.concurrent.each(NODE)('cossack %s', async line => { await succeeds(line, line.startsWith('create') ? workspace : applications.node); });
  it.concurrent.each(CLOUDFLARE)('cossack %s', async line => { await succeeds(line, applications.cloudflare); });
  it.each(CLOUDFLARE_LAST)('cossack %s', async line => { await succeeds(line, applications.cloudflare); });
});
