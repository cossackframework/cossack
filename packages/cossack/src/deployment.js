import { cloudflareBindingNames, readCloudflareDeclarationConfig, findCloudflareConfig } from '@cossackframework/framework/config-preflight';
import path from 'node:path';
import { DeploymentError, ASSETS_RUN_WORKER_FIRST, checkReservedPaths, isPolicyPreservingRunWorkerFirst } from '@cossackframework/framework/deployment-artifact';
export { DeploymentError, inspectBuiltDeployment, removeCloudflareOutput } from '@cossackframework/framework/deployment-artifact';
import { exists } from './fs-utils.js';

export const DEFAULT_MODE = 'production';

const RESOURCE_GROUPS = {
  d1_databases: { id: 'database_id', name: 'database_name', provisioned: true, kind: 'D1 database' },
  kv_namespaces: { id: 'id', provisioned: true, kind: 'KV namespace' },
  r2_buckets: { name: 'bucket_name', provisioned: true, kind: 'R2 bucket' },
  hyperdrive: { id: 'id', kind: 'Hyperdrive configuration' },
  services: { name: 'service', kind: 'Worker service' },
  workflows: { name: 'name', kind: 'Workflow' },
  queues: { name: 'queue', provisioned: true, kind: 'Queue' },
};
const SECRET_NAME = /(?:SECRET|TOKEN|PASSWORD|PRIVATE_KEY|ACCESS_KEY)/i;
const PLACEHOLDER = /^(?:0{8}-0{4}-0{4}-0{4}-0{12}|0{32}|PLEASE_CHANGE.*|YOUR[_ -].*|<.*>|xxx)$/i;

const isSet = value => typeof value === 'string' && value.trim().length > 0;

function planBinding(type, name, id, resourceName) {
  const { kind, provisioned } = RESOURCE_GROUPS[type];
  const resource = isSet(id) ? id : isSet(resourceName) ? resourceName : null;
  const base = { type, name, resource, referenceKind: isSet(id) ? 'id' : 'name', remote: 'not-checked' };
  if ([id, resourceName].some(value => isSet(value) && PLACEHOLDER.test(value))) {
    return { ...base, configuration: 'unresolved', nextAction: `Replace the placeholder for this ${kind}.` };
  }
  if (isSet(id) || (resource && !RESOURCE_GROUPS[type].id)) {
    return { ...base, configuration: 'configured', nextAction: `Check that this ${kind} exists in the account that you deploy to.` };
  }
  return provisioned
    ? { ...base, configuration: 'provisioned', nextAction: `cf deploy creates this ${kind} if the Worker does not have one yet.` }
    : { ...base, configuration: 'unresolved', nextAction: `Select a ${kind} for this binding.` };
}

export async function readDeploymentConfig(root, { mode = DEFAULT_MODE, isPreview = false } = {}) {
  const configPath = await findCloudflareConfig(root);
  if (!configPath) throw new DeploymentError('COSSACK_CLOUDFLARE_CONFIG_MISSING', 'No cloudflare.config.ts was found. Check the project root.');
  return { configPath, config: await readCloudflareDeclarationConfig(root, configPath, mode, isPreview) };
}

export async function inspectDeployment(root, mode = DEFAULT_MODE, { isPreview = false } = {}) {
  const { config, configPath } = await readDeploymentConfig(root, { mode, isPreview });
  const diagnostics = [];
  const bindings = [];
  const error = (code, message) => diagnostics.push({ code, severity: 'error', message });
  if (cloudflareBindingNames(config).includes('COSSACK_SSE') &&
      (!config.compatibility_flags?.includes('enable_request_signal') ||
       config.compatibility_flags.includes('disable_request_signal'))) {
    error('COSSACK_REQUEST_SIGNAL_REQUIRED',
      `Add enable_request_signal to compatibilityFlags and remove disable_request_signal so disconnected RPC callers cancel pending work.`);
  }
  if (config.assets && !isPolicyPreservingRunWorkerFirst(config.assets.run_worker_first)) {
    error('COSSACK_ASSETS_WORKER_FIRST_REQUIRED',
      `Set assets.runWorkerFirst to true or to ${JSON.stringify(ASSETS_RUN_WORKER_FIRST)}. To serve static pages without the Worker, add their paths after it, such as "!/docs/*". Any other value lets Cloudflare serve public files before authentication and route policies run.`);
  }
  for (const diagnostic of checkReservedPaths(root)) error(diagnostic.code, diagnostic.message);
  if (config.assets && config.assets.binding !== 'ASSETS') {
    error('COSSACK_ASSETS_BINDING_REQUIRED', 'Name the bindings.assets() binding ASSETS.');
  }
  for (const name of Object.keys(config.vars ?? {})) {
    if (SECRET_NAME.test(name)) error('COSSACK_SECRET_IN_VARS',
      `Declare ${name} with bindings.secret(), and remove its value from cloudflare.config.ts.`);
    else if (typeof config.vars[name] === 'string' && PLACEHOLDER.test(config.vars[name])) {
      error('COSSACK_VARIABLE_PLACEHOLDER', `Replace the placeholder for ${name}.`);
    }
  }
  const appUrl = config.vars?.APP_URL;
  if (appUrl !== undefined) {
    try {
      const url = new URL(appUrl);
      if (!['http:', 'https:'].includes(url.protocol) || url.hostname === 'example.com') throw new Error();
    } catch { error('COSSACK_APP_URL_INVALID', 'Set APP_URL to the application URL for this mode.'); }
  }
  for (const [type, fields] of Object.entries(RESOURCE_GROUPS)) {
    for (const binding of (type === 'queues' ? config.queues?.producers : config[type]) ?? []) {
      const plan = planBinding(type, binding.binding, binding[fields.id], binding[fields.name]);
      bindings.push(plan);
      if (plan.configuration === 'unresolved') error('COSSACK_BINDING_PLACEHOLDER', `${binding.binding}: ${plan.nextAction}`);
    }
  }
  for (const binding of config.durable_objects?.bindings ?? []) {
    bindings.push({ type: 'durable_objects', name: binding.name, className: binding.class_name,
      configuration: binding.class_name ? 'configured' : 'unresolved', remote: 'not-checked' });
  }
  if (!config.main || !await exists(path.resolve(root, config.main))) error('COSSACK_WORKER_ENTRY_MISSING',
    'The configured Worker entry file does not exist.');
  return {
    config,
    summary: { projectRoot: root, configPath, mode,
      worker: config.name ?? null, bindings,
      requiredSecrets: config.secrets?.required ?? [],
      remoteSecrets: 'not-checked' },
    diagnostics,
  };
}
