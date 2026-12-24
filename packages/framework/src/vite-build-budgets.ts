import type { Plugin } from 'vite';
import { writeFile } from 'node:fs/promises';
import { checkBuildBudgets, hasBudgets, readBudgetPolicies, summarizeBudgets, type BudgetPolicies } from './build-budgets.js';
import { resolveConfigRuntime } from './config-preflight.js';
import type { ConfigRuntime } from './config-requirements.js';

/** The CLI passes a file here to read the measurements of the build. */
export const BUDGET_REPORT_ENV = 'COSSACK_BUDGET_REPORT';

export function cossackBuildBudgets(options: { runtime?: ConfigRuntime } = {}): Plugin {
  let root = '';
  let mode = '';
  let policies: BudgetPolicies | undefined;
  const fail = (code: string, message: string): never => { throw Object.assign(new Error(`${code}: ${message}`), { code }); };
  return {
    name: 'cossack-build-budgets',
    enforce: 'post',
    apply: 'build',
    async configResolved(config) {
      ({ root, mode } = config);
      const declared = await readBudgetPolicies(root);
      if (!hasBudgets(declared)) return;
      if (await resolveConfigRuntime(root, options.runtime) !== 'cloudflare') {
        fail('COSSACK_BUILD_BUDGET_RUNTIME_UNSUPPORTED', 'Build budgets measure a Cloudflare Worker, and this project does not build one.');
      }
      policies = declared;
    },
    buildApp: {
      order: 'post',
      async handler(builder) {
        if (!policies) return;
        const report = await checkBuildBudgets(root, policies, mode);
        if (process.env[BUDGET_REPORT_ENV]) await writeFile(process.env[BUDGET_REPORT_ENV], JSON.stringify(report));
        const { diagnostics, valid } = summarizeBudgets(report);
        for (const { severity, code, message } of diagnostics) if (severity === 'warning') builder.config.logger.warn(`${code}: ${message}`);
        if (!valid) fail('COSSACK_BUILD_BUDGET_FAILED', diagnostics.map(item => `${item.code}: ${item.message}`).join('\n'));
      },
    },
  };
}
