import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkBuildBudgets, hasBudgets, readBudgetPolicies, summarizeBudgets } from '@cossackframework/framework/build-budgets';
import { BUDGET_REPORT_ENV } from '@cossackframework/framework/vite-build-budgets';

/** Calls `build(env)`. The build measures the budgets, so do it here only if its Vite configuration has no budget plugin. */
export async function buildWithBudgets(root, mode, build) {
  const policies = await readBudgetPolicies(root);
  if (!hasBudgets(policies)) return { exitCode: await build({}) };
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cossack-budget-'));
  const file = path.join(directory, 'report.json');
  try {
    const exitCode = await build({ [BUDGET_REPORT_ENV]: file });
    const written = await fs.readFile(file, 'utf8').then(JSON.parse, () => undefined);
    if (exitCode && !written) return { exitCode };
    const report = written ?? await checkBuildBudgets(root, policies, mode);
    const { valid, diagnostics } = summarizeBudgets(report);
    return { exitCode: valid ? exitCode : 1, budgets: { buildBudgets: report.primary, auxiliaryBuildBudgets: report.auxiliary }, diagnostics };
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
}
