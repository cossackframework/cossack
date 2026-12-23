/** Decides which plugins run in their own Worker. Only plugins with nothing but server code can. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { dirname, relative, resolve, sep } from 'node:path';
import type { Plugin as RolldownPlugin } from 'rolldown';
import { PLUGIN_MANIFEST_FILE, PLUGIN_SERVER_ENTRY, type RenderedPlugin } from './plugin-sources.js';

export const PLUGIN_IN_APP_PARTS = ['ui.ts', 'pages', 'components', 'middlewares.ts', 'config', 'templates'] as const;

export const PLUGIN_LOADER_BINDING = 'LOADER';

export const ISOLATE_RUNTIME_IMPORTS = ['cloudflare:workers', 'node:async_hooks'] as const;

export interface PluginIsolationOptions {
  readonly runtime: string;
}

export type PluginIsolation =
  | {
    readonly mode: 'isolated';
    readonly code?: string;
    readonly hash?: string;
    readonly bytes?: number;
  }
  | { readonly mode: 'app'; readonly reason: string };

export class PluginIsolationError extends Error {
  readonly code = 'COSSACK_PLUGIN_ISOLATED_IMPORT';
  readonly file: string;
  constructor(file: string, message: string) {
    super(`[Cossack] COSSACK_PLUGIN_ISOLATED_IMPORT: ${message}`);
    this.name = 'PluginIsolationError';
    this.file = file;
  }
}

export function pluginInAppReason(projectRoot: string, plugin: RenderedPlugin): string | null {
  const directory = plugin.directory;
  const parts = PLUGIN_IN_APP_PARTS.filter(part => existsSync(resolve(directory, part)));
  if (parts.length) return `It has ${parts.map(part => part.includes('.') ? part : `${part}/`).join(', ')}, which ${parts.length === 1 ? 'runs' : 'run'} in the application.`;
  const manifest = JSON.parse(readFileSync(resolve(projectRoot, plugin.manifest), 'utf8')) as { permissions?: { unrestricted?: unknown }; isolation?: unknown };
  if (manifest.permissions?.unrestricted === true) return 'It has unrestricted access, which reaches the application directly.';
  if (manifest.isolation === false) return 'It was added with --in-app.';
  return null;
}

export function pluginPlacement(projectRoot: string, plugin: RenderedPlugin, runtime: string):
  { readonly mode: 'isolated'; readonly server: boolean } | { readonly mode: 'app'; readonly reason: string; readonly server: boolean } {
  const server = existsSync(resolve(plugin.directory, PLUGIN_SERVER_ENTRY));
  const reason = pluginInAppReason(projectRoot, plugin);
  if (reason) return { mode: 'app', reason, server };
  if (runtime !== 'cloudflare') return { mode: 'app', reason: `${runtimeLabel(runtime)} has no Worker Loader, so its server code runs in the application.`, server };
  return { mode: 'isolated', server };
}

export async function pluginIsolation(projectRoot: string, plugins: readonly RenderedPlugin[], options: PluginIsolationOptions, runtime: string):
  Promise<{ entries: Record<string, PluginIsolation>; watchFiles: string[] }> {
  const entries: Record<string, PluginIsolation> = {};
  const watchFiles: string[] = [];
  for (const plugin of plugins) {
    const placement = pluginPlacement(projectRoot, plugin, runtime);
    if (placement.mode === 'app' || !placement.server) { entries[plugin.name] = placement.mode === 'app' ? { mode: 'app', reason: placement.reason } : { mode: 'isolated' }; continue; }
    const bundle = await bundleIsolatedPlugin(projectRoot, plugin, options);
    entries[plugin.name] = { mode: 'isolated', code: bundle.code, hash: bundle.hash, bytes: bundle.bytes };
    watchFiles.push(...bundle.watchFiles);
  }
  return { entries, watchFiles };
}

const ENTRY = '\0cossack-isolate-entry';

export async function bundleIsolatedPlugin(projectRoot: string, plugin: RenderedPlugin, options: PluginIsolationOptions):
  Promise<{ code: string; hash: string; bytes: number; watchFiles: string[] }> {
  const server = resolve(plugin.directory, PLUGIN_SERVER_ENTRY);
  const manifest = resolve(plugin.directory, PLUGIN_MANIFEST_FILE);
  const runtimeFile = createRequire(resolve(projectRoot, 'package.json')).resolve(options.runtime);
  const runtimeRoot = packageRoot(runtimeFile);
  const pluginsRoot = dirname(plugin.directory);
  const source = (file: string) => relative(projectRoot, file).split(sep).join('/');
  const guard: RolldownPlugin = {
    name: 'cossack-isolate',
    async resolveId(id, importer, resolveOptions) {
      if (id === ENTRY) return ENTRY;
      if (!id.startsWith('cloudflare:') && !isBuiltin(id)) {
        if (importer === undefined || importer === ENTRY) return null;
        // An unresolved import stays external and stops the Worker from starting.
        const resolved = await this.resolve(id, importer, { ...resolveOptions, skipSelf: true });
        if (resolved) return resolved;
        throw new PluginIsolationError(source(server), `${source(server)} imports ${id}${source(importer) === source(server) ? '' : ` through ${source(importer)}`}, which cannot be found. Install it in the application, or fix the import.`);
      }
      const fromRuntime = importer !== undefined && importer !== ENTRY && isInside(importer, runtimeRoot) && !isInside(importer, pluginsRoot);
      if (fromRuntime && (ISOLATE_RUNTIME_IMPORTS as readonly string[]).includes(id)) return { id, external: true };
      const through = importer && importer !== ENTRY ? source(importer) : source(server);
      throw new PluginIsolationError(source(server), `${source(server)} imports ${id}${through === source(server) ? '' : ` through ${through}`}, which an isolated plugin cannot use: its server code runs in its own Worker with no Node.js built-ins or platform modules. Remove the import, or add the plugin with --in-app.`);
    },
    load(id) {
      if (id !== ENTRY) return null;
      return `import * as plugin from ${JSON.stringify(server)};
import manifest from ${JSON.stringify(manifest)};
import isolate from ${JSON.stringify(runtimeFile)};
export default isolate(plugin, manifest);
`;
    },
  };
  const { rolldown } = await import('rolldown');
  const build = await rolldown({
    input: ENTRY,
    cwd: projectRoot,
    platform: 'neutral',
    plugins: [guard],
    resolve: { conditionNames: ['workerd', 'worker', 'browser', 'import', 'module', 'default'], mainFields: ['module', 'main'] },
    logLevel: 'silent',
  }).catch((error: unknown) => { throw isolationCause(error) ?? error; });
  try {
    const { output } = await build.generate({ format: 'esm', codeSplitting: false }).catch((error: unknown) => { throw isolationCause(error) ?? error; });
    const code = output[0].code;
    const watchFiles = (await build.watchFiles).filter(file => !file.startsWith('\0') && existsSync(file));
    return { code, hash: createHash('sha256').update(code).digest('hex'), bytes: Buffer.byteLength(code), watchFiles };
  } finally {
    await build.close();
  }
}

export function isolationReport(entries: Readonly<Record<string, PluginIsolation>>): string[] {
  return Object.entries(entries).flatMap(([name, entry]) => entry.mode === 'isolated' && entry.bytes !== undefined
    ? [`[cossack] Isolated plugin ${name}: ${(entry.bytes / 1024).toFixed(1)} KB`] : []);
}

function isolationCause(error: unknown): PluginIsolationError | undefined {
  // Rolldown puts its own `code` on the error and moves ours to `pluginCode`.
  const errors = (error as { errors?: unknown[] } | null)?.errors;
  const cause = (Array.isArray(errors) ? errors : [error]).find(entry => entry instanceof PluginIsolationError
    || (entry as { pluginCode?: unknown } | null)?.pluginCode === 'COSSACK_PLUGIN_ISOLATED_IMPORT') as PluginIsolationError | undefined;
  return cause ? new PluginIsolationError(cause.file, cause.message.replace(/^\[Cossack\] COSSACK_PLUGIN_ISOLATED_IMPORT: /, '')) : undefined;
}

function runtimeLabel(runtime: string): string {
  return ({ node: 'Node.js', deno: 'Deno' } as Record<string, string>)[runtime] ?? 'This runtime';
}

function packageRoot(file: string): string {
  let directory = dirname(file);
  while (!existsSync(resolve(directory, 'package.json'))) {
    const parent = dirname(directory);
    if (parent === directory) return dirname(file);
    directory = parent;
  }
  return directory;
}

function isInside(file: string, directory: string): boolean {
  const path = relative(directory, file);
  return path !== '' && !path.startsWith('..') && !path.startsWith(sep) && !/^[A-Za-z]:/.test(path);
}
