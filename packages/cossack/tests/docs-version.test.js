import fs from 'node:fs/promises';
import { expect, it } from 'vitest';

const read = file => fs.readFile(new URL(`../../../${file}`, import.meta.url), 'utf8');

it.each(['docs/upgrading.md', 'docs/versioning.md'])('%s runs the current version of the CLI', async file => {
  const { version } = JSON.parse(await read('package.json'));
  const versions = [...(await read(file)).matchAll(/dlx cossack@(\S+)/g)].map(match => match[1]);
  expect(versions.length).toBeGreaterThan(0);
  expect(new Set(versions)).toEqual(new Set([version]));
});
