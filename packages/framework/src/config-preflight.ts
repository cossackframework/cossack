import { readFile, access, realpath } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OWN_DURABLE_OBJECTS } from './own-durable-objects.js';
import { inspectConfigRequirements } from './config-inspection.js';
import { checkConfigRequirements, type BindingKind, type ConfigRuntime, type ConfigRequirementDiagnostic } from './config-requirements.js';

const CLOUDFLARE_CONFIG = 'cloudflare.config.ts';
const WRANGLER_CONFIGS = ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml'];
const RUNTIMES = ['cloudflare', 'node'] as const;
export class ConfigPreflightError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'ConfigPreflightError'; }
}
async function exists(file: string) { try { await access(file); return true; } catch { return false; } }
async function json(file: string): Promise<any> { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return undefined; } }
export async function findCloudflareConfig(root: string): Promise<string | undefined> {
  const file = join(root, CLOUDFLARE_CONFIG);
  if (await exists(file)) return file;
  for (const name of WRANGLER_CONFIGS) {
    if (await exists(join(root, name))) throw new ConfigPreflightError('COSSACK_WRANGLER_CONFIG_UNSUPPORTED',
      `Cossack reads cloudflare.config.ts, not ${name}. Run "cossack upgrade" to convert it, or see docs/upgrading.md.`);
  }
}
export async function resolveConfigRuntime(root: string, explicit?: ConfigRuntime): Promise<ConfigRuntime> {
  if (explicit) return explicit;
  const manifest = await json(join(root, '.cossack/scaffold.json'));
  const recorded = manifest?.runtime ?? manifest?.adapter;
  if (RUNTIMES.includes(recorded)) return recorded;
  const pkg = await json(join(root, 'package.json'));
  if (RUNTIMES.includes(pkg?.cossack?.runtime)) return pkg.cossack.runtime;
  const dependencies = { ...pkg?.dependencies, ...pkg?.devDependencies };
  if (dependencies['@cossackframework/node-adapter']) return 'node';
  if (dependencies['@cloudflare/vite-plugin'] || dependencies.cf || await exists(join(root, CLOUDFLARE_CONFIG))) return 'cloudflare';
  return 'unknown';
}
async function installedPackage(from: string, name: string): Promise<string | undefined> {
  for (let current = from; ; current = dirname(current)) {
    const candidate = join(current, 'node_modules', name);
    if (await exists(join(candidate, 'package.json'))) return realpath(candidate);
    if (dirname(current) === current) return undefined;
  }
}
/** The project depends on the plugin, and only the plugin depends on this package. */
async function configModule(root: string): Promise<typeof import('@cloudflare/config')> {
  const plugin = await installedPackage(root, '@cloudflare/vite-plugin');
  const directory = plugin && await installedPackage(plugin, '@cloudflare/config');
  if (!directory) throw new ConfigPreflightError('COSSACK_CLOUDFLARE_CONFIG_UNAVAILABLE', 'Install the project dependencies, including @cloudflare/vite-plugin 2 or later, before checking Cloudflare configuration.');
  const entry = (await json(join(directory, 'package.json'))).exports['.'];
  return import(pathToFileURL(join(directory, typeof entry === 'string' ? entry : entry.import)).href);
}
/** The configuration for one Vite mode, with the field names of a Wrangler configuration. */
export async function readCloudflareDeclarationConfig(root: string, configPath: string, mode = 'production', isPreview = false): Promise<Record<string, any>> {
  const { loadAndParseConfig, convertToWranglerConfig } = await configModule(root);
  let parsed;
  try { parsed = (await loadAndParseConfig(configPath, { mode, isPreview })).config; }
  catch (error) { throw new ConfigPreflightError('COSSACK_CLOUDFLARE_CONFIG_INVALID', `Cannot load ${relative(root, configPath)}: ${error instanceof Error ? error.message : error}`); }
  if (!parsed.worker) throw new ConfigPreflightError('COSSACK_CLOUDFLARE_CONFIG_INVALID', `${relative(root, configPath)} does not define a Worker.`);
  return convertToWranglerConfig(parsed);
}
/** Gives the Worker of a build the same shape as `readCloudflareDeclarationConfig`. */
export async function readBuiltWorkerConfig(root: string, worker: Record<string, any>): Promise<Record<string, any>> {
  const { convertToWranglerConfig } = await configModule(root);
  return convertToWranglerConfig({ worker } as any);
}
function bindingKinds(config: Record<string, any>): Record<string, BindingKind> {
  const kinds: Record<string, BindingKind> = Object.create(null);
  const add = (name: unknown, kind: BindingKind) => { if (typeof name === 'string') kinds[name] = kind; };
  const groups: Record<string, BindingKind> = { d1_databases: 'd1', kv_namespaces: 'kv', r2_buckets: 'r2', services: 'service', hyperdrive: 'object', workflows: 'object', vectorize: 'object', analytics_engine_datasets: 'object', dispatch_namespaces: 'object', send_email: 'object', mtls_certificates: 'object', pipelines: 'object', secrets_store_secrets: 'object', worker_loaders: 'object' };
  for (const [field, kind] of Object.entries(groups)) for (const binding of config[field] ?? []) add(binding.binding, kind);
  for (const binding of config.send_email ?? []) add(binding.name, 'object');
  for (const binding of config.durable_objects?.bindings ?? []) add(binding.name, 'durable-object');
  for (const [name, className] of Object.entries(OWN_DURABLE_OBJECTS)) if (config.exports?.[className]?.storage) add(name, 'durable-object');
  for (const binding of config.queues?.producers ?? []) add(binding.binding, 'object');
  for (const field of ['ai', 'browser', 'assets', 'images', 'version_metadata']) add(config[field]?.binding, 'object');
  return kinds;
}
export function cloudflareBindingNames(config: Record<string, any>): string[] { return Object.keys(bindingKinds(config)).sort(); }
export interface ConfigInspectionOptions { runtime?: ConfigRuntime; mode?: string; check?: boolean; }
export async function inspectConfigurationRequirements(root: string, { runtime: explicit, mode, check = false }: ConfigInspectionOptions = {}) {
  const inspection = await inspectConfigRequirements(root);
  const diagnostics: (Pick<ConfigRequirementDiagnostic, 'code' | 'severity' | 'message'> & Partial<ConfigRequirementDiagnostic>)[] = [...inspection.diagnostics];
  const runtime = await resolveConfigRuntime(root, explicit);
  const configPath = runtime === 'cloudflare' ? await findCloudflareConfig(root) : undefined;
  const data = { factories: inspection.factories, runtime, mode: mode ?? null,
    evaluation: 'not-performed', validation: 'not-performed', remoteResources: 'not-checked', remoteSecrets: 'not-checked',
    unverifiedSecrets: [] as string[], variableTypes: undefined as Record<string, import('./config-requirements.js').VariableType> | undefined,
    declaredSecrets: undefined as string[] | undefined, declarationSource: undefined as string | undefined };
  if (check) {
    if (runtime !== 'cloudflare' || !configPath) {
      diagnostics.push({ code: 'COSSACK_CONFIG_CHECK_UNAVAILABLE', severity: 'error', message: 'Configuration declaration checks require a Cloudflare project with a cloudflare.config.ts file. Process and development environment values are not inspected.' });
    } else {
      const config = await readCloudflareDeclarationConfig(root, configPath, mode);
      const collection = Object.fromEntries(inspection.factories.filter(factory => factory.status === 'declared').map(factory => [factory.key, factory.requirements!]));
      const result = checkConfigRequirements(collection, config.vars ?? {}, { runtime, environment: mode, mode: 'declarations', bindingKinds: bindingKinds(config), secretNames: config.secrets?.required ?? [] });
      diagnostics.push(...result.diagnostics);
      data.validation = 'declarations-only'; data.variableTypes = result.variableTypes; data.unverifiedSecrets = result.unverifiedSecrets;
      data.declaredSecrets = config.secrets?.required ?? []; data.declarationSource = relative(root, configPath);
    }
  }
  return { ...data, diagnostics, valid: !diagnostics.some(diagnostic => diagnostic.severity === 'error') };
}
export async function checkConfigBuildRequirements(root: string, options: Omit<ConfigInspectionOptions, 'check'> = {}) {
  const runtime = await resolveConfigRuntime(root, options.runtime);
  const result = await inspectConfigurationRequirements(root, { ...options, runtime, check: runtime === 'cloudflare' });
  if (runtime !== 'cloudflare') {
    const collection = Object.fromEntries(result.factories.filter(factory => factory.status === 'declared').map(factory => [factory.key, factory.requirements!]));
    const checked = checkConfigRequirements(collection, {}, { runtime, environment: options.mode });
    result.diagnostics.push(...checked.diagnostics.filter(diagnostic => ['COSSACK_CONFIG_REQUIREMENTS_INVALID', 'COSSACK_CONFIG_REQUIREMENT_CONFLICT', 'COSSACK_CONFIG_RUNTIME_UNSUPPORTED'].includes(diagnostic.code)));
    result.variableTypes = checked.variableTypes; result.validation = 'metadata-only';
    result.valid = !result.diagnostics.some(diagnostic => diagnostic.severity === 'error');
  }
  return { ...result, runtimeValues: runtime === 'cloudflare' ? 'declarations-only' : 'not-checked' };
}
