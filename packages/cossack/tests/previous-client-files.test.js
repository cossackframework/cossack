import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIENT_FILES_LIST, keepPreviousClientFiles } from '../src/previous-client-files.js';

const HOUR = 60 * 60 * 1000;
const origin = 'https://app.test';
const config = { name: 'app', assets: { binding: 'ASSETS' }, vars: { APP_URL: `${origin}/` } };
const hash = body => createHash('sha256').update(body).digest('hex');
let root, live, requests;

const directory = () => path.join(root, '.cloudflare/output/v1/workers/default/assets');
const read = name => fs.readFile(path.join(directory(), name), 'utf8');
const readList = async () => JSON.parse(await read(CLIENT_FILES_LIST));

async function build(files) {
  await fs.rm(directory(), { recursive: true, force: true });
  for (const [name, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(directory(), name)), { recursive: true });
    await fs.writeFile(path.join(directory(), name), body);
  }
}
/** What cf does: the output becomes the whole site. */
async function deploy(files, options) {
  await build(files);
  const result = await keepPreviousClientFiles(root, config, options);
  live = new Map();
  for (const entry of await fs.readdir(directory(), { recursive: true, withFileTypes: true })) if (entry.isFile()) {
    const file = path.join(entry.parentPath, entry.name);
    live.set(`/${path.relative(directory(), file)}`, await fs.readFile(file));
  }
  return result;
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-previous-files-'));
  live = new Map(); requests = [];
  vi.stubGlobal('fetch', vi.fn(async (address, options) => {
    const url = new URL(address);
    requests.push(url);
    expect(options.redirect).toBe('error');
    const body = live.get(decodeURIComponent(url.pathname));
    return body === undefined ? new Response('Not found', { status: 404 }) : new Response(body);
  }));
});
afterEach(async () => { vi.unstubAllGlobals(); await fs.rm(root, { recursive: true, force: true }); });

describe('client files of earlier builds', () => {
  it('stay available after the next deployment', async () => {
    expect(await deploy({ 'index.html': 'one', 'assets/entry.A.js': 'old', 'assets/same.js': 'same' })).toEqual({ kept: 0, diagnostics: [] });
    expect(await deploy({ 'index.html': 'two', 'assets/entry.B.js': 'new', 'assets/same.js': 'same' })).toEqual({ kept: 1, diagnostics: [] });
    expect(await read('assets/entry.A.js')).toBe('old');
    expect(await read('assets/entry.B.js')).toBe('new');
    expect(await read('index.html')).toBe('two');
    expect(requests.every(url => url.searchParams.has('deploy'))).toBe(true);
  });

  it('leave a day after the deployment that replaced them', async () => {
    await deploy({ 'assets/a.js': 'a' }, { now: 0 });
    await deploy({ 'assets/b.js': 'b' }, { now: 100 * HOUR });
    await deploy({ 'assets/c.js': 'c' }, { now: 110 * HOUR });
    expect(Object.keys((await readList()).files).sort()).toEqual(['assets/a.js', 'assets/b.js', 'assets/c.js']);
    await deploy({ 'assets/d.js': 'd' }, { now: 125 * HOUR });
    expect(Object.keys((await readList()).files).sort()).toEqual(['assets/b.js', 'assets/c.js', 'assets/d.js']);
    await expect(read('assets/a.js')).rejects.toThrow('ENOENT');
  });

  it('count as current again when a build has them again', async () => {
    await deploy({ 'assets/a.js': 'a' }, { now: 0 });
    await deploy({ 'assets/b.js': 'b' }, { now: HOUR });
    await deploy({ 'assets/a.js': 'a' }, { now: 2 * HOUR });
    expect((await readList()).files['assets/a.js']).toEqual({ sha256: hash('a') });
  });

  it('never replace a file of the new build, and leave out source maps', async () => {
    await deploy({ 'assets/plain.js': 'old', 'assets/old.js.map': '{}' });
    expect((await deploy({ 'assets/plain.js': 'new' })).kept).toBe(0);
    expect(await read('assets/plain.js')).toBe('new');
  });

  it('go at once with keep: false, also for the deployment after it', async () => {
    await deploy({ 'assets/leak.js': 'secret' });
    requests = [];
    await deploy({ 'assets/b.js': 'b' }, { keep: false });
    expect(requests).toEqual([]);
    await deploy({ 'assets/c.js': 'c' });
    expect(Object.keys((await readList()).files).sort()).toEqual(['assets/b.js', 'assets/c.js']);
  });

  it('refuse names outside assets/ and content that differs from the list', async () => {
    const names = ['../evil.js', 'assets/../../evil.js', '/etc/evil.js', 'index.html', 'assets/.hidden', 'assets\\..\\evil.js', 'assets//x.js'];
    const files = Object.fromEntries([...names, 'assets/changed.js', 'assets/gone.js'].map(name => [name, { sha256: hash('evil') }]));
    live.set(`/${CLIENT_FILES_LIST}`, JSON.stringify({ worker: 'app', files }));
    live.set('/assets/changed.js', 'changed by a proxy');
    await build({ 'index.html': 'ours', 'assets/b.js': 'b' });
    const result = await keepPreviousClientFiles(root, config);
    expect(result).toMatchObject({ kept: 0, diagnostics: [{ code: 'COSSACK_DEPLOY_PREVIOUS_FILES', severity: 'warning', message: expect.stringContaining('2 of 2') }] });
    expect(requests.map(url => url.pathname).sort()).toEqual(['/assets/changed.js', '/assets/cossack-files.json', '/assets/gone.js']);
    expect(Object.keys((await readList()).files)).toEqual(['assets/b.js']);
    expect(await read('index.html')).toBe('ours');
  });

  it.each([
    ['a connection timeout', () => { throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }); }],
    ['status 503', () => new Response('', { status: 503 })],
    ['status 429', () => new Response('', { status: 429 })],
    ['a connection that ends early', () => new Response(new ReadableStream({ start: stream => stream.error(new TypeError('terminated')) }))],
  ])('are asked for again after %s', async (_name, fail) => {
    await deploy({ 'assets/a.js': 'a' });
    const answer = fetch.getMockImplementation();
    const attempts = new Map();
    fetch.mockImplementation(async (address, options) => {
      const name = new URL(address).pathname;
      attempts.set(name, (attempts.get(name) ?? 0) + 1);
      return attempts.get(name) < 2 ? fail() : answer(address, options);
    });
    expect(await deploy({ 'assets/b.js': 'b' })).toEqual({ kept: 1, diagnostics: [] });
    expect(await read('assets/a.js')).toBe('a');
    expect(Object.fromEntries(attempts)).toEqual({ '/assets/cossack-files.json': 2, '/assets/a.js': 2 });
  });

  it.each([[403, 1], [503, 3]])('with status %i are asked for %i times', async (status, count) => {
    fetch.mockResolvedValue(new Response('', { status }));
    await build({ 'assets/b.js': 'b' });
    const { diagnostics } = await keepPreviousClientFiles(root, config);
    expect(diagnostics[0].message).toContain(`answered ${status}`);
    expect(fetch).toHaveBeenCalledTimes(count);
  });

  it.each([
    ['another Worker', () => live.set(`/${CLIENT_FILES_LIST}`, JSON.stringify({ worker: 'other', files: {} })), 'is not the Worker app'],
    ['a page instead of the list', () => live.set(`/${CLIENT_FILES_LIST}`, '<html>'), 'could not be read'],
    ['no connection', () => fetch.mockRejectedValue(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } })), 'ENOTFOUND'],
  ])('only warn about %s', async (_name, prepare, message) => {
    prepare();
    await build({ 'assets/b.js': 'b' });
    const { kept, diagnostics } = await keepPreviousClientFiles(root, config);
    expect(kept).toBe(0);
    expect(diagnostics).toEqual([expect.objectContaining({ severity: 'warning', message: expect.stringContaining(message) })]);
    expect((await readList()).worker).toBe('app');
  });

  it.each([undefined, 'http://localhost:5173', 'nonsense'])('ask for no file when APP_URL is %s', async APP_URL => {
    await build({ 'assets/b.js': 'b' });
    const { diagnostics } = await keepPreviousClientFiles(root, { ...config, vars: { APP_URL } });
    expect(diagnostics[0].message).toContain('Set APP_URL');
    expect(requests).toEqual([]);
  });

  it('do nothing for a Worker without static files', async () => {
    expect(await keepPreviousClientFiles(root, { name: 'app' })).toEqual({ kept: 0, diagnostics: [] });
    await expect(readList()).rejects.toThrow('ENOENT');
  });
});
