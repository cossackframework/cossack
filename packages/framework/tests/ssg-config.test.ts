// @vitest-environment node
import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import * as path from 'node:path';

/** The Workers test environment replaces `node:fs`. createRequire gets the real one. */
const require = createRequire(import.meta.url);
const fs = require('node:fs') as typeof import('node:fs');
const os = require('node:os') as typeof import('node:os');

import { linkCloudflarePackages, writeCloudflareConfig } from './fixtures/cloudflare-project';
import { getSiteUrl, DEFAULT_SITE_URL } from '../src/ssg-config';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ssg-config-'));
}

function writeFile(dir: string, name: string, content: string): void {
  fs.writeFileSync(path.join(dir, name), content, 'utf-8');
}

describe('ssg-config', () => {
  let dir: string;

  beforeEach(() => {
    dir = tempDir();
    vi.stubEnv('APP_URL', undefined);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  const url = (value: string) => ({ env: { APP_URL: { type: 'text', value } } });

  it('reads APP_URL of the build mode from cloudflare.config.ts', async () => {
    await linkCloudflarePackages(dir);
    await writeCloudflareConfig(dir, url('https://production.test'), { staging: url('https://staging.test'), preview: { env: {} } });
    expect(await getSiteUrl({ projectRoot: dir })).toBe('https://production.test');
    expect(await getSiteUrl({ projectRoot: dir, mode: 'staging' })).toBe('https://staging.test');
    expect(await getSiteUrl({ projectRoot: dir, mode: 'preview' })).toBe(DEFAULT_SITE_URL);
    writeFile(dir, '.env.preview', 'APP_URL=https://preview.test');
    expect(await getSiteUrl({ projectRoot: dir, mode: 'preview' })).toBe('https://preview.test');
    vi.stubEnv('APP_URL', 'https://shell.test');
    expect(await getSiteUrl({ projectRoot: dir })).toBe('https://shell.test');
  });

  it('resolves the dotenv files of the mode in Vite precedence order', async () => {
    writeFile(dir, '.env', 'APP_URL=https://base.test');
    writeFile(dir, '.env.staging', 'APP_URL=https://staging.test');
    writeFile(dir, '.env.local', 'APP_URL=https://local.test');
    expect(await getSiteUrl({ projectRoot: dir, mode: 'staging' })).toBe('https://local.test');
    writeFile(dir, '.env.staging.local', 'APP_URL=https://staging-local.test');
    expect(await getSiteUrl({ projectRoot: dir, mode: 'staging' })).toBe('https://staging-local.test');
    vi.stubEnv('APP_URL', 'https://explicit.test');
    expect(await getSiteUrl({ projectRoot: dir, mode: 'staging' })).toBe('https://explicit.test');
  });

  it('reads APP_URL from .env of a project without Cloudflare', async () => {
    writeFile(dir, '.env', `# comment\nAPP_URL=https://dotenv.test\n`);

    expect(await getSiteUrl({ projectRoot: dir })).toBe('https://dotenv.test');
  });

  it('strips quotes in .env values', async () => {
    writeFile(dir, '.env', `APP_URL="https://quoted.test"\n`);

    expect(await getSiteUrl({ projectRoot: dir })).toBe('https://quoted.test');
  });

  it('returns DEFAULT_SITE_URL when nothing is configured', async () => {
    expect(await getSiteUrl({ projectRoot: dir })).toBe(DEFAULT_SITE_URL);
    expect(DEFAULT_SITE_URL).toBe('https://example.com');
  });
});
