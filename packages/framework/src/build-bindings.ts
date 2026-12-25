import { cloudflareBindingNames, findCloudflareConfig, readCloudflareDeclarationConfig } from './config-preflight.js';
export async function readBuildBindingNames(root: string, mode?: string): Promise<string[]> {
  const config = await findCloudflareConfig(root);
  if (!config) throw new Error('COSSACK_BUILD_BINDINGS_UNKNOWN: No cloudflare.config.ts found.');
  return cloudflareBindingNames(await readCloudflareDeclarationConfig(root, config, mode));
}
