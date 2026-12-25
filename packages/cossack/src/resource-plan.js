import { inspectDeployment } from './deployment.js';
import { runProjectToolCaptured } from './project-tools.js';

const LOOKUPS = {
  d1_databases: ({ id, name }) => id ? { args: ['d1', 'get', id] } : { args: ['d1', 'list', '--name', name], find: item => item.name === name },
  kv_namespaces: ({ id }) => ({ args: ['kv', 'namespaces', 'get', id] }),
  r2_buckets: ({ name }) => ({ args: ['r2', 'buckets', 'get', name] }),
  hyperdrive: ({ id }) => ({ args: ['hyperdrive', 'get', id] }),
  queues: ({ name }) => ({ args: ['queues', 'list', '--name', name], find: item => item.queue_name === name }),
};

async function lookUp(root, binding, accountId, run) {
  const reference = { [binding.referenceKind]: binding.resource };
  const lookup = binding.resource && LOOKUPS[binding.type]?.(reference);
  if (!lookup) return 'not-checked';
  const { code, stdout, stderr } = await run(root, 'cf', lookup.args, accountId ? { env: { CLOUDFLARE_ACCOUNT_ID: accountId } } : {});
  if (code) {
    if (/\b404\b|not found|does not exist/i.test(stderr)) return 'missing';
    throw Object.assign(new Error(`cf ${lookup.args.slice(0, 2).join(' ')} failed: ${stderr.trim().slice(-2000)}`), { code: 'COSSACK_RESOURCE_LOOKUP_FAILED' });
  }
  return !lookup.find || JSON.parse(stdout).some(lookup.find) ? 'found' : 'missing';
}

/** The Cloudflare resources of the Worker. `verify` asks Cloudflare if they exist. */
export async function planResources(root, { accountId, mode, verify = false, run = runProjectToolCaptured } = {}) {
  const { summary } = await inspectDeployment(root, mode);
  const resources = [];
  for (const binding of summary.bindings) {
    resources.push({ ...binding, remote: verify ? await lookUp(root, binding, accountId, run) : 'not-checked' });
  }
  return { mode: summary.mode, worker: summary.worker, configPath: summary.configPath, resources };
}
