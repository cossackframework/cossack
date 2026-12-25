import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';

export type BuildBudgets = Record<string, { warning?: number; error?: number }>;
export interface AuxiliaryBuildBudget { worker: string; budgets: BuildBudgets; }
export interface BudgetPolicies { primary: BuildBudgets; auxiliary: AuxiliaryBuildBudget[]; }
/** The JSON that `cf workers check` prints. */
export interface WorkerCheck {
  bundle: { sizeBytes: number; gzipSizeBytes: number };
  startup: { profileWindowMs: number; activeTimeMs: number };
}
export type WorkerCheckRunner = (root: string, options: { mode: string; worker?: string }) => Promise<WorkerCheck>;

const kib = (bytes: number) => Math.round(bytes / 1024 * 100) / 100;
const METRICS: Record<string, { unit: 'KiB' | 'ms'; read(check: WorkerCheck): number }> = {
  uploadKiB: { unit: 'KiB', read: check => kib(check.bundle.sizeBytes) },
  gzipUploadKiB: { unit: 'KiB', read: check => kib(check.bundle.gzipSizeBytes) },
  localStartupProfileMs: { unit: 'ms', read: check => check.startup.profileWindowMs },
  localStartupActiveMs: { unit: 'ms', read: check => check.startup.activeTimeMs },
};
const failure = (code: string, message: string) => Object.assign(new Error(message), { code });
const invalid = () => failure('COSSACK_BUILD_BUDGET_INVALID',
  `Build budgets must use positive warning or error limits for ${Object.keys(METRICS).join(', ')}.`);
const invalidAuxiliary = () => failure('COSSACK_AUXILIARY_BUILD_BUDGET_INVALID',
  'cossack.auxiliaryBuildBudgets must be a list of { worker, budgets } with a different Worker name in each entry.');
const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function validateBuildBudgets(input: unknown): BuildBudgets {
  if (!isObject(input)) throw invalid();
  for (const [metric, limits] of Object.entries(input)) {
    if (!Object.hasOwn(METRICS, metric) || !isObject(limits) || !Object.keys(limits).length) throw invalid();
    for (const [severity, limit] of Object.entries(limits)) {
      if (!['warning', 'error'].includes(severity) || typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) throw invalid();
    }
    if (limits.warning > limits.error) throw invalid();
  }
  return input;
}

export async function readBudgetPolicies(root: string): Promise<BudgetPolicies> {
  let settings;
  try { settings = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).cossack; }
  catch { throw failure('COSSACK_BUILD_BUDGET_READ_FAILED', 'Cannot read project build budgets. Check package.json.'); }
  const auxiliary = settings?.auxiliaryBuildBudgets ?? [];
  if (!Array.isArray(auxiliary)) throw invalidAuxiliary();
  const names = new Set<string>();
  for (const entry of auxiliary) {
    if (!isObject(entry) || typeof entry.worker !== 'string' || !entry.worker || names.has(entry.worker)) throw invalidAuxiliary();
    names.add(entry.worker);
    validateBuildBudgets(entry.budgets);
  }
  return { primary: validateBuildBudgets(settings?.buildBudgets ?? {}), auxiliary };
}

export const hasBudgets = ({ primary, auxiliary }: BudgetPolicies): boolean => Object.keys(primary).length > 0 || auxiliary.length > 0;

export const runWorkerCheck: WorkerCheckRunner = async (root, { mode, worker }) => {
  const manifestPath = createRequire(path.join(root, 'package.json')).resolve('cf/package.json');
  const { bin } = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'cossack-budget-'));
  try {
    const stdout = await new Promise<string>((resolve, reject) => execFile(process.execPath,
      [path.resolve(path.dirname(manifestPath), typeof bin === 'string' ? bin : bin.cf), 'workers', 'check', '--prebuilt', '--mode', mode,
        '--outfile', path.join(directory, 'startup.cpuprofile'), ...(worker ? ['--worker', worker] : [])],
      { cwd: root, timeout: 60_000, maxBuffer: 1024 * 1024 }, (error, output) => error ? reject(error) : resolve(output)));
    return JSON.parse(stdout);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
};

export function evaluateBuildBudgets(budgets: BuildBudgets, check: WorkerCheck) {
  const measurements = [];
  const diagnostics: { code: string; severity: 'error' | 'warning'; message: string }[] = [];
  for (const [metric, limits] of Object.entries(budgets)) {
    const { unit, read } = METRICS[metric]!;
    const value = read(check);
    measurements.push({ metric, value, unit, limits });
    const severity = limits.error !== undefined && value > limits.error ? 'error'
      : limits.warning !== undefined && value > limits.warning ? 'warning' : undefined;
    if (severity) diagnostics.push({ code: 'COSSACK_BUILD_BUDGET_EXCEEDED', severity,
      message: `${metric} is ${value} ${unit}; the limit is ${limits[severity]} ${unit}.` });
  }
  return { measurements, diagnostics, valid: !diagnostics.some(item => item.severity === 'error') };
}
export type BudgetResult = ReturnType<typeof evaluateBuildBudgets>;
export interface BudgetReport { primary: BudgetResult; auxiliary: (BudgetResult & { worker: string })[]; }

export async function checkBuildBudgets(root: string, policies: BudgetPolicies, mode: string, run: WorkerCheckRunner = runWorkerCheck): Promise<BudgetReport> {
  const measure = async (budgets: BuildBudgets, worker?: string): Promise<BudgetResult> => {
    if (!Object.keys(budgets).length) return { measurements: [], diagnostics: [], valid: true };
    try { return evaluateBuildBudgets(budgets, await run(root, { mode, worker })); }
    catch (error) {
      return { measurements: [], valid: false, diagnostics: [{ code: 'COSSACK_BUILD_BUDGET_MEASUREMENT_FAILED', severity: 'error',
        message: `cf workers check could not measure ${worker ? `Worker ${worker}` : 'the Worker'}: ${error instanceof Error ? error.message : error}` }] };
    }
  };
  const auxiliary = [];
  const primary = await measure(policies.primary);
  for (const { worker, budgets } of policies.auxiliary) auxiliary.push({ worker, ...await measure(budgets, worker) });
  return { primary, auxiliary };
}

export function summarizeBudgets({ primary, auxiliary }: BudgetReport) {
  const diagnostics = [...primary.diagnostics, ...auxiliary.flatMap(item =>
    item.diagnostics.map(diagnostic => ({ ...diagnostic, message: `${item.worker}: ${diagnostic.message}` })))];
  return { diagnostics, valid: primary.valid && auxiliary.every(item => item.valid) };
}
