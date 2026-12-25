import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { transformSync } from 'esbuild';
import { createApp, renderRecipe, resolveRecipe } from '../src/index.js';
import { projectNameProblem } from '../src/registry.js';
import { readWorker } from './cloudflare-config.js';

const temporaryDirectories = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory => fs.rm(directory, { recursive: true, force: true })));
});

function syntaxErrors(file, text) {
  try {
    transformSync(text, { loader: 'ts', sourcefile: file });
    return [];
  } catch (error) {
    return error.errors?.map(item => item.text) ?? [String(error)];
  }
}

describe('project name validation', () => {
  it.each(['my-app', 'app2', 'a', 'cossack-app-2026'])('accepts %s', name => {
    expect(projectNameProblem(name)).toBeNull();
  });

  it.each([
    ['My-App', /lowercase/],
    ['my_app', /lowercase letters, digits and dashes/],
    ['my app', /lowercase letters, digits and dashes/],
    ['-app', /start and end/],
    ['app-', /start and end/],
    ['.hidden', /lowercase letters, digits and dashes/],
    ['a'.repeat(64), /63/],
    ['http', /Node\.js built-in/],
    ['', /empty/],
  ])('rejects %j', (name, message) => {
    expect(projectNameProblem(name)).toMatch(message);
  });

  it('createApp rejects an invalid name before writing anything', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-name-'));
    temporaryDirectories.push(root);
    await expect(createApp('Bad Name', { cwd: root, adapter: 'cloudflare', preset: 'minimal', interactive: false }))
      .rejects.toMatchObject({ code: 'COSSACK_PROJECT_NAME_INVALID' });
    expect(await fs.readdir(root)).toEqual([]);
  });

  it('createApp validates only the final path segment', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-name-'));
    temporaryDirectories.push(root);
    const result = await createApp('Nested Dir/my-app', { cwd: root, adapter: 'cloudflare', preset: 'minimal', interactive: false, dryRun: true });
    expect(result.status).toBe('dry-run');
  });
});

describe('generated files escape the project name', () => {
  const name = 'we"ird\'s \\ app';

  it('keeps cloudflare.config.ts valid for every feature', async () => {
    const recipe = resolveRecipe({ adapter: 'cloudflare', preset: 'minimal', features: 'database,jobs,workflows' });
    const files = await renderRecipe(recipe, { projectName: name });
    const config = readWorker(files.get('cloudflare.config.ts').content.toString('utf8'));
    expect(config.name).toBe(name);
    expect([config.env.DB.name, config.env.JOB_STATE.name]).toEqual([`${name}-db`, `${name}-job-state`]);
    expect(config.env.JOBS.name).toBe(`${name}-jobs`);
    expect(config.env.WORKFLOWS.name).toBe(`${name}-approval`);
    expect(config.env.JOB_NAMESPACE.value).toBe(`${name}-jobs-default`);
  });
});
