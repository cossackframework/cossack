import fs from 'node:fs/promises';
import path from 'node:path';
import { findBrowserCodeProblems } from '@cossackframework/framework/security-check';
import { compileTypes, prepareTypes } from './commands/typecheck.js';
import { inspectProject } from './inspection-service.js';
import { checkLinks } from './link-check.js';
import { diagnosticCode, diagnosticMessage } from './output.js';
import { checkProjectTemplates } from './template-check.js';

const exists = file => fs.access(file).then(() => true, () => false);
/** What only a deployment needs. */
const DEPLOYMENT = new Set(['COSSACK_APP_URL_INVALID', 'COSSACK_BINDING_PLACEHOLDER']);
const ORDER = { error: 0, warning: 1, info: 2 };

function withPlace(diagnostic) {
  const { file, line, column, source } = diagnostic;
  return { ...diagnostic, ...(source || !file ? {} : { source: [file, line, line && column].filter(Boolean).join(':') }) };
}

/** Runs every local check and returns one list of problems. */
export async function checkProject(root, { mode, hints = false } = {}) {
  const inspect = scope => () => inspectProject(root, { scope, mode, check: true });
  const parts = {
    types: async () => ({ diagnostics: await compileTypes(root) }),
    templates: async () => ({ diagnostics: checkProjectTemplates(root, { hints }).diagnostics.map(item => item.severity === 'hint' ? { ...item, severity: 'info' } : item) }),
    'browser-code': () => findBrowserCodeProblems(root),
    routes: async () => ({ diagnostics: [...(await inspect('routes')()).diagnostics, ...await checkLinks(root)] }),
    providers: inspect('providers'),
    ...(await exists(path.join(root, 'src/lang')) ? { localization: inspect('localization') } : {}),
    ...(await exists(path.join(root, 'src/schedules.json')) ? { schedules: inspect('schedules') } : {}),
    ...(await exists(path.join(root, 'src/workflows.json')) ? { workflows: inspect('workflows') } : {}),
    ...(await exists(path.join(root, 'cloudflare.config.ts')) ? { cloudflare: async () => ({ diagnostics: (await inspect('cloudflare')()).diagnostics.map(item =>
      !mode && DEPLOYMENT.has(item.code) ? { ...item, severity: 'warning', message: `Before you deploy: ${item.message}` } : item) }) } : {}),
  };
  const setup = await prepareTypes(root);
  const results = setup.length ? [['types', setup]] : await Promise.all(Object.entries(parts).map(async ([name, run]) => {
    try { return [name, (await run()).diagnostics ?? []]; }
    catch (error) {
      const code = diagnosticCode(error, 'COSSACK_INSPECTION_FAILED');
      return [name, [{ code, severity: 'error', message: diagnosticMessage(error, code) }]];
    }
  }));
  const seen = new Set();
  const diagnostics = results.flatMap(([check, list]) => list.map(item => ({ check, ...withPlace(item) })))
    .filter(item => {
      if (item.severity === 'info' && !hints) return false;
      const key = [item.code, item.source, item.message].join('\n');
      return !seen.has(key) && seen.add(key);
    })
    .sort((a, b) => (ORDER[a.severity] ?? 1) - (ORDER[b.severity] ?? 1));
  const count = severity => diagnostics.filter(item => item.severity === severity).length;
  const checks = Object.fromEntries(results.map(([name, list]) => [name, list.some(item => item.severity === 'error') ? 'failed' : 'passed']));
  return { ok: !count('error'), data: { scope: 'all', errors: count('error'), warnings: count('warning'), checks }, diagnostics };
}

export const formatDiagnostic = ({ source, severity, code, message }) => `${source ? `${source} - ` : ''}${severity} ${code}: ${message}`;
