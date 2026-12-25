import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

const OUTPUT = '.cloudflare/output/v1';

/** The browser files of a build. */
export function clientOutputDirectory(root: string, runtime: string): string {
  return join(root, runtime === 'cloudflare' ? `${OUTPUT}/workers/default/assets` : 'dist/client');
}

export interface CloudflareOutput {
  mode: string;
  isPreview: boolean;
  worker: Record<string, any>;
  directory: string;
}

const json = async (file: string) => JSON.parse(await readFile(file, 'utf8'));

export async function readCloudflareOutput(root: string): Promise<CloudflareOutput | undefined> {
  const directory = join(root, OUTPUT, 'workers/default');
  try {
    const { buildContext } = await json(join(root, OUTPUT, 'config.json'));
    return { mode: buildContext.mode, isPreview: buildContext.isPreview, worker: await json(join(directory, 'worker.config.json')), directory };
  } catch { return undefined; }
}

/** Without this, a failed build leaves the output of an earlier one to deploy. */
export function removeCloudflareOutput(root: string): Promise<void> {
  return rm(join(root, OUTPUT), { recursive: true, force: true });
}
