import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { extractPageOptionsFromAst, isHttpHandlerModule } from './page-inspection.js';
import { scanPageSources } from './plugin-sources.js';
import { resolvePageRouteFiles, ssgNotSelected } from './route-ids.js';

const canHaveSsg = (file: string, owners: Readonly<Record<string, string>>) =>
  !file.includes('/src/pages/api/') && owners[file] === undefined && !file.endsWith('/404/index.ts') && !file.endsWith('/error/index.ts');

/** The report for an application without static pages. `null` if a page has `ssg`, or if its source does not tell. */
export async function routesWithoutSsg(projectRoot: string, pageKeys: readonly string[] | undefined) {
  if (!pageKeys) return null;
  const { sources, plugins } = scanPageSources(projectRoot, true);
  const files = resolvePageRouteFiles([...pageKeys]);
  for (const file of files) {
    if (!canHaveSsg(file, plugins)) continue;
    if (!file.endsWith('.ts')) return null;
    const code = readFileSync(resolve(projectRoot, (sources[file] ?? file).slice(1)), 'utf8');
    const facts = await extractPageOptionsFromAst(code);
    if (facts?.method === 'ast' && facts.options) {
      if (facts.options.ssg) return null;
    } else if (!await isHttpHandlerModule(code)) return null;
  }
  return files.map(ssgNotSelected);
}
