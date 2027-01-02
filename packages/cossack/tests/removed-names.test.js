import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatch } from '../src/dispatch.js';
import { currentNames, currentScript } from '../src/removed-names.js';

afterEach(() => vi.restoreAllMocks());

describe('removed names of commands and options', () => {
  it.each([
    [['g', 'p', 'about', '--ni'], '"cossack g" is now "cossack generate". "cossack generate p" is now "cossack generate page". "--ni" is now "--no-index".'],
    [['d', 'c', 'Card', '-f'], '"cossack d" is now "cossack delete". "cossack delete c" is now "cossack delete component". "-f" is now "--force".'],
    [['migrate', 'latest', '--remote'], '"cossack migrate" is now "cossack migration". "cossack migration latest" is now "cossack migration up". "--remote" is now "--target remote".'],
    [['migration:up'], '"cossack migration:up" is now "cossack migration up".'],
    [['migrate:latest', '--local'], '"cossack migrate:latest" is now "cossack migration latest". "cossack migration latest" is now "cossack migration up". "--local" is now "--target local".'],
    [['seed', 'run', '--only', 'roles'], '"cossack seed" is now "cossack seeder".'],
    [['studio', '--remote'], '"--remote" is now "--target remote".'],
    [['add', 'database', '--dialect=private-value', '-y'], '"--dialect" is now "--database". "-y" is now "--yes".'],
    [['ssg', '-m', 'staging'], '"cossack ssg" is now "cossack build". "-m" is now "--mode".'],
    [['lang', 'init'], '"cossack lang init" is now "cossack lang publish".'],
    [['v'], '"cossack v" is now "cossack version".'],
    [['-V'], '"cossack -V" is now "cossack --version".'],
    [['help'], '"cossack help" is now "cossack --help".'],
    [['migration', 'help'], '"cossack migration help" is now "cossack migration --help".'],
  ])('%j stops with the name to write', async (argv, message) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatch(argv)).toBe(1);
    expect(error.mock.calls).toEqual([[message]]);
    expect(log).not.toHaveBeenCalled();
    expect(await dispatch([...argv, '--json'])).toBe(1);
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ ok: false, data: null,
      diagnostics: [{ code: 'COSSACK_NAME_REMOVED', severity: 'error', message }] });
  });

  it.each([
    [['dev', '-f', 'x', '--', '-m']], [['generate', 'page', 'g']], [['call', '/tasks', 'add', '--', '-f']],
    [['example:g', '-f']], [['deploy', '--remote']], [['--help']], [['-h']], [['--version']], [[]],
  ])('leaves %j alone', argv => {
    const { tokens, notes } = currentNames(argv);
    expect(notes).toEqual([]);
    expect(tokens.flat()).toEqual(argv);
  });

  it.each([
    ['cossack migrate up', 'cossack migration up'],
    ['cossack migration up --remote && cossack deploy', 'cossack migration up --target remote && cossack deploy'],
    ['node --env-file-if-exists=.env ./node_modules/cossack/bin/cossack.js migration latest  --mode="my mode" --local',
      'node --env-file-if-exists=.env ./node_modules/cossack/bin/cossack.js migration up  --mode="my mode" --target local'],
    ['concurrently "cossack dev" "cossack studio --remote"', 'concurrently "cossack dev" "cossack studio --target remote"'],
    ["pnpm exec cossack g page 'my page' --ni; pnpm dlx cossack@1.0.0-rc.7 seed run", "pnpm exec cossack generate page 'my page' --no-index; pnpm dlx cossack@1.0.0-rc.7 seeder run"],
    ['cossack migration:up', 'cossack migration up'],
    ['cossack ssg -m staging', 'cossack build --mode staging'],
    ['cossack migration status --remote=false', 'cossack migration status --target local'],
  ])('rewrites the script %j', (script, expected) => {
    expect(currentScript(script)).toBe(expected);
    expect(currentScript(expected)).toBe(expected);
  });

  it.each(['pnpm --filter cossack test', 'cf d1 migrations apply DB --remote', 'cossack example:stats --local', 'echo cossack', 'vite build -m staging'])(
    'leaves the script %j alone', script => { expect(currentScript(script)).toBe(script); });
});
