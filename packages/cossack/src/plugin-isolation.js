import fs from 'node:fs/promises';
import path from 'node:path';
import { findCloudflareConfig } from '@cossackframework/framework/config-preflight';
import { PLUGIN_LOADER_BINDING, pluginPlacement } from '@cossackframework/framework/plugin-isolation';
import { addCloudflareBinding, detectProjectRuntime } from '@cossackframework/scaffold';

export async function pluginRuntime(root, name) {
  const runtime = (await detectProjectRuntime(root)) ?? 'node';
  return { ...pluginPlacement(root, { name, version: '', manifest: `src/plugins/${name}/plugin.json`, directory: path.resolve(root, 'src/plugins', name) }, runtime), runtime };
}

export function runtimeLine(name, placement) {
  if (placement.mode === 'isolated') {
    return placement.server
      ? `${name} runs isolated: its server code gets a Worker of its own, and reaches only what it is granted.`
      : `${name} has no server code to run.`;
  }
  return `${name} runs in the application. ${placement.reason} Its permissions are checked at build, not enforced.`;
}

export async function ensureWorkerLoader(root) {
  const file = await findCloudflareConfig(root);
  if (!file) return null;
  const text = await fs.readFile(file, 'utf8');
  if (new RegExp(`\\b${PLUGIN_LOADER_BINDING}\\b`).test(text)) return null;
  const binding = 'bindings.workerLoader()';
  const updated = addCloudflareBinding(text, PLUGIN_LOADER_BINDING, binding);
  if (!updated) throw Object.assign(new Error(`Add ${PLUGIN_LOADER_BINDING}: ${binding} to "env" in cloudflare.config.ts, then run the command again.`),
    { code: 'COSSACK_CONFIG_EDIT_UNSUPPORTED' });
  await fs.writeFile(file, updated);
  return file;
}
