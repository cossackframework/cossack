import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readBuiltWorkerConfig } from './config-preflight.js';
import { readCloudflareOutput } from './cloudflare-output.js';
import { isFrameworkAssetPattern } from '@cossackframework/core/static-assets';
import { describeUncoveredClientOutput, uncoveredClientOutput } from './static-asset-routing.js';
export { ASSETS_RUN_WORKER_FIRST, STATIC_ASSET_DIRECTORY, isFrameworkAssetPattern, isPolicyPreservingRunWorkerFirst, isStaticAssetFile } from '@cossackframework/core/static-assets';
export { checkStaticAssetNamespace, describeUncoveredClientOutput, uncoveredClientOutput } from './static-asset-routing.js';
export type { StaticAssetNamespaceDiagnostic, StaticAssetNamespaceOptions, StaticAssetRouteFact } from './static-asset-routing.js';
export { checkReservedPaths, checkTransportRouteNamespace } from './reserved-paths.js';
export type { ReservedPathDiagnostic, TransportRouteDiagnostic, TransportRouteNamespaceOptions } from './reserved-paths.js';
export { RESERVED_TRANSPORT_PATHS, TRANSPORT_ROUTES, findReservedTransportPath } from './transport-routes.js';
export type { ReservedTransportPath } from './transport-routes.js';
const TARGET_FIELDS = ['name', 'compatibility_date', 'compatibility_flags', 'vars', 'secrets', 'd1_databases', 'kv_namespaces', 'r2_buckets', 'hyperdrive', 'services', 'workflows',
  'durable_objects', 'queues', 'vectorize', 'analytics_engine_datasets', 'send_email', 'ai', 'browser', 'images', 'version_metadata',
  'mtls_certificates', 'dispatch_namespaces', 'pipelines', 'secrets_store_secrets', 'ratelimits', 'worker_loaders', 'vpc_services', 'vpc_networks',
  'containers', 'cloudchamber', 'unsafe', 'ai_search', 'ai_search_namespaces', 'agent_memory', 'websearch', 'artifacts', 'media', 'stream', 'unsafe_hello_world', 'flagship',
  'exports', 'triggers', 'routes', 'route', 'tail_consumers'];
export class DeploymentError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export { clientOutputDirectory, removeCloudflareOutput } from './cloudflare-output.js';

export async function inspectBuiltDeployment(root: string, expected: Record<string, any>, mode = 'production'): Promise<string> {
  const output = await readCloudflareOutput(root);
  if (!output) throw new DeploymentError('COSSACK_DEPLOY_ARTIFACT_MISSING',
    'The build did not write .cloudflare/output. Enable the Cloudflare Vite plugin.');
  if (output.mode !== mode) throw new DeploymentError('COSSACK_DEPLOY_TARGET_MISMATCH',
    `The build used mode "${output.mode}", not "${mode}".`);
  const built = await readBuiltWorkerConfig(root, output.worker);
  const mismatch = (field: string) => new DeploymentError('COSSACK_DEPLOY_TARGET_MISMATCH',
    `Built ${field} differs from cloudflare.config.ts. Check the Vite configuration.`);
  for (const field of TARGET_FIELDS) if (!isDeepStrictEqual(built[field], expected[field])) throw mismatch(field);
  for (const field of ['binding', 'run_worker_first', 'html_handling', 'not_found_handling']) {
    if (!isDeepStrictEqual(built.assets?.[field], expected.assets?.[field])) throw mismatch(`assets.${field}`);
  }
  if (isFrameworkAssetPattern(built.assets?.run_worker_first)) {
    let manifest: unknown;
    try { manifest = JSON.parse(await fs.readFile(path.join(output.directory, 'assets/.vite/manifest.json'), 'utf8')); }
    catch { manifest = undefined; }
    const uncovered = uncoveredClientOutput(manifest);
    if (uncovered.length) throw new DeploymentError('COSSACK_ASSETS_PATTERN_UNCOVERED', describeUncoveredClientOutput(uncovered));
  }
  return output.directory;
}
