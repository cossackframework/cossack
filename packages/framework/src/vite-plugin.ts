export { cossackWorkflows } from './vite-workflows.js';
export { cossackSchedules } from './vite-schedules.js';
export { cossackBuildBudgets } from './vite-build-budgets.js';
export { cossackDevelopmentErrors } from './vite-development-errors.js';
import { checkConfigBuildRequirements } from './config-preflight.js';
import type { ConfigRuntime } from './config-requirements.js';
import { generateConfigTypes, discoverConfigSources } from './config-codegen.js';
import { parseSync, searchForWorkspaceRoot, type Plugin, type ViteDevServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { logRuntimeFailure } from '@cossackframework/core/server-diagnostics';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { installDevelopmentTraceBridge, TRACE_BRIDGE_MODULE } from './vite-development-traces.js';
import { installPublicReloadPrivacy } from './vite-public-diagnostics.js';
import { buildTemplateCheck, formatTemplateDiagnostic, startDevelopmentTemplateChecks } from './vite-template-diagnostics.js';
import { clientOptimizedDependencies, linkedDependenciesConfig, linkedDependencyFolders, restartOnLinkedRebuilds, ssrOptimizedDependencies, type LinkedDependency } from './vite-dependency-optimization.js';
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { resolve, dirname, relative } from 'path';
import { discoverGetHandlers, generateRoutes, ROUTES_MODULE_ID, ROUTES_SOURCE_PATH } from './route-codegen.js';
import { PLUGINS_MODULE_ID, overrideReport, pageDirectories, pluginEntries, pluginLocations, pluginRegistryModule, readRenderedPlugins, scanPageSources } from './plugin-sources.js';
import { hostContractProblems, moduleMap, mountedPackages, projectPath, servedFile, servedPrebundle, servedSpecifierFile, type MapEntry } from './package-mounts.js';
import { isolationReport, PLUGIN_LOADER_BINDING, pluginIsolation, PluginIsolationError, type PluginIsolationOptions } from './plugin-isolation.js';
export { scanPagesDir } from './route-codegen.js';
import { SSR_MANIFEST_ASSET_PATH } from './runtime-constants.js';
import { checkCapabilityRequirements, type CapabilityUse, type RuntimeName } from './runtime-capabilities.js';
import { extractPageOptionsFromAst, isHttpHandlerModule } from './page-inspection.js';
import { readBuildBindingNames } from './build-bindings.js';
import { classifyRoute, filePathToHttpRoute, filePathToRoutePath } from './route-ids.js';
import { validateMarkdownFrontmatter, isValidatedMarkdownFrontmatter } from './markdown-frontmatter.js';
import { describeUncoveredClientOutput, uncoveredClientOutput, type StaticAssetRouteFact } from './static-asset-routing.js';
import { checkReservedPaths, type ReservedPathDiagnostic } from './reserved-paths.js';
import { findRealtimeComponents, realtimeFileLabel, realtimeIdAssignments, realtimeRegistryModule, scanRealtimeComponents,
  REALTIME_COMPONENTS_MODULE_ID, type RealtimeRegistryDiagnostic } from './realtime-registry.js';
export { findRealtimeComponents, scanRealtimeComponents, realtimeRegistryModule, REALTIME_COMPONENTS_MODULE_ID } from './realtime-registry.js';

export { SSR_MANIFEST_ASSET_PATH } from './runtime-constants.js';

const virtualModuleId = 'virtual:cossack-pages';
const resolvedVirtualModuleId = '\0' + virtualModuleId;
/** Lists page names without importing the pages, so a layout can use it without an import cycle. */
const PAGE_FILES_MODULE_ID = 'virtual:cossack-page-files';
const resolvedPageFilesModuleId = '\0' + PAGE_FILES_MODULE_ID;

const resolvedRealtimeComponentsModuleId = '\0' + REALTIME_COMPONENTS_MODULE_ID;
const resolvedPluginsModuleId = '\0' + PLUGINS_MODULE_ID;

const langVirtualModuleId = 'virtual:cossack-lang';
const resolvedLangVirtualModuleId = '\0' + langVirtualModuleId;

function directoryEntries(directory: string, keyPrefix: string, test: (name: string) => boolean): MapEntry[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).filter(entry => !entry.isDirectory() && test(entry.name))
    .map(entry => ({ key: keyPrefix + entry.name, file: resolve(directory, entry.name) }));
}

const posixPath = (file: string) => file.replaceAll('\\', '/');
const isUnder = (directory: string, file: string) => posixPath(file).startsWith(posixPath(directory).replace(/\/?$/, '/'));

function reloadOnTreeChange(server: ViteDevServer, moduleId: string, affects: (file: string) => boolean): void {
  const changed = (file: string) => {
    if (!affects(resolve(file))) return;
    let found = false;
    for (const environment of Object.values(server.environments ?? {})) {
      const module = environment.moduleGraph.getModuleById(moduleId);
      if (module) { environment.moduleGraph.invalidateModule(module); found = true; }
    }
    if (found) server.ws.send({ type: 'full-reload' });
  };
  server.watcher.on('add', changed).on('unlink', changed);
  server.httpServer?.once('close', () => { server.watcher.off('add', changed).off('unlink', changed); });
}

function routeKeyOf(projectRoot: string, file: string): string {
  const served = servedFile(projectRoot, file);
  const path = served ? '/src/' + served.path : projectPath(projectRoot, file);
  return path.replace(/^\/src\/plugins\/[^/]+\/pages\//, '/src/pages/');
}

function escapeHtmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function injectMarkdownByline(html: string, author: string, date: string): string {
  if (!author && !date) return html;
  const authorMarkup = author ? `<span>By ${escapeHtmlText(author)}</span>` : '';
  const separator = author && date ? '<span aria-hidden="true">·</span>' : '';
  const dateMarkup = date
    ? `<time datetime="${escapeHtmlText(date)}">${escapeHtmlText(date)}</time>`
    : '';
  const byline = `<p class="mdx-byline mt-3 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">${authorMarkup}${separator}${dateMarkup}</p>`;
  const headingEnd = html.indexOf('</h1>');
  const insertionIndex = headingEnd >= 0 ? headingEnd + '</h1>'.length : 0;
  return html.slice(0, insertionIndex) + byline + html.slice(insertionIndex);
}

export interface MarkdownResult {
  html: string;
  frontmatter: unknown;
}

export type MarkdownProcessor = (
  source: string,
  id: string,
) => MarkdownResult | Promise<MarkdownResult>;


export function scanEntryFiles(root: string, markdown: boolean): string[] {
  const { origins, pageKeys, layoutKeys } = scanPageSources(root, markdown);
  const files = new Set<string>();
  for (const key of [...pageKeys, ...layoutKeys]) {
    const file = origins[key]?.file;
    if (file && /\.[cm]?tsx?$/.test(file)) files.add(file.replaceAll('\\', '/').replace(/[()[\]{}!*?@+|]/g, '\\$&'));
  }
  return [...files].sort();
}

export interface CossackPagesOptions {
  configPath?: string;
  /** Saves browser traces in the project for the CLI and MCP. Development only. */
  developmentTraces?: boolean;
  /** Binding names only, not values. */
  capabilities?: {
    runtime: Exclude<RuntimeName, 'unknown'>;
    bindings?: readonly string[];
    environment?: string;
    requirements?: readonly CapabilityUse[];
  };
  /** Add one with `cossack add markdown`. */
  markdownProcessor?: MarkdownProcessor;
  /** Runs server code of plugins in their own Workers. Only on Cloudflare. */
  pluginIsolation?: PluginIsolationOptions;
  /** Template errors fail the build. Default true. */
  templateDiagnostics?: boolean;
  /** In development, loads a page with its first request. Default true. */
  deferPages?: boolean;
}

let configuredMarkdownProcessor: MarkdownProcessor | undefined;

export function getConfiguredMarkdownProcessor(): MarkdownProcessor | undefined {
  return configuredMarkdownProcessor;
}

export function cossackPages(options: CossackPagesOptions = {}): Plugin {
  let projectRoot = process.cwd();
  let templatesChecked = false;
  let templateCheck: ReturnType<typeof buildTemplateCheck> | undefined;
  let overridesReported = false;
  let publicDirectory: string | false = 'public';
  let developmentBase = '/';
  let traceBridge: ReturnType<typeof installDevelopmentTraceBridge> | undefined;
  let linkedFolders: LinkedDependency[] = [];
  if (options.markdownProcessor) {
    configuredMarkdownProcessor = options.markdownProcessor;
  }
  const markdownEnabled = typeof options.markdownProcessor === 'function';
  let warnedAboutMarkdown = false;
  const warnIfMarkdownIsUnconfigured = (warn: (message: string) => void) => {
    if (markdownEnabled || warnedAboutMarkdown) return;
    const { markdownKeys } = scanPageSources(projectRoot, false);
    if (markdownKeys.length === 0) return;
    warnedAboutMarkdown = true;
    warn(
      '[cossack] Markdown routes were omitted because no markdownProcessor is configured. ' +
      'Run `cossack add markdown` to enable .md and .mdx pages.',
    );
  };

  let reportedReservedPaths = new Set<string>();
  const unreportedReservedPaths = (diagnostics: readonly ReservedPathDiagnostic[]) => {
    const messages = diagnostics.map(diagnostic => diagnostic.message);
    const fresh = messages.filter(message => !reportedReservedPaths.has(message));
    reportedReservedPaths = new Set(messages);
    return fresh.length ? `[cossack] ${fresh.join('\n')}` : undefined;
  };
  const reservedPaths = (routes: readonly StaticAssetRouteFact[]) =>
    checkReservedPaths(projectRoot, { publicDir: publicDirectory, routes });

  let reportedRealtime = new Set<string>();
  const unreportedRealtime = (diagnostics: readonly RealtimeRegistryDiagnostic[]) => {
    const messages = diagnostics.map(diagnostic => diagnostic.message);
    const fresh = messages.filter(message => !reportedRealtime.has(message));
    reportedRealtime = new Set(messages);
    return fresh.length ? `[cossack] ${fresh.join('\n')}` : undefined;
  };

  let capabilityPages = new Set<string>();
  let capabilityBindings: readonly string[] = [];
  let bindingsRead = false;
  const refreshCapabilityPages = () => {
    const { pageKeys, sources } = scanPageSources(projectRoot, markdownEnabled);
    capabilityPages = new Set(pageKeys.map(key => resolve(projectRoot, (sources[key] ?? key).slice(1)).replaceAll('\\', '/')));
  };
  const pageRequirement = async (file: string) => {
    const key = routeKeyOf(projectRoot, file);
    let transport = 'http';
    let stateful = false;
    let line: number | undefined;
    if (file.endsWith('.ts')) {
      const source = readFileSync(file, 'utf8');
      if (await isHttpHandlerModule(source)) return {};
      const facts = await extractPageOptionsFromAst(source);
      if (facts?.method !== 'ast' || !facts.options) return {
        parseError: !!(facts && 'parseError' in facts && facts.parseError),
        diagnostic: {
          code: 'COSSACK_CAPABILITY_REQUIREMENTS_UNKNOWN', id: file,
          message: `${key}: page transport requirements are unknown. ${facts?.reason ?? 'Source parser unavailable.'}`,
        },
      };
      transport = facts.options.transport ?? 'http';
      stateful = facts.options.stateful === true;
      line = facts.decoratorLine ?? undefined;
    }
    const requirement: CapabilityUse = { feature: 'page transport', source: { file, line },
      requires: { transports: [transport as 'http' | 'sse' | 'durable-object'],
        ...(transport === 'durable-object' && stateful ? { durableState: true } : {}) } };
    return { requirement };
  };

  return {
    name: 'cossack-pages',
    enforce: 'pre',
    // Node cannot resolve `virtual:cossack-*` or load TypeScript in node_modules, so bundle these.
    config(userConfig, env) {
      const include = clientOptimizedDependencies(import.meta.url);
      const root = userConfig.root ? resolve(userConfig.root) : process.cwd();
      const mounted = mountedPackages(root);
      const served = servedPrebundle(root);
      include.push(...served.client.filter(name => !include.includes(name)));
      const serverInclude = [...ssrOptimizedDependencies(), ...served.server];
      const inlined = ['@cossackframework/framework', '@cossackframework/ui', '@cossackframework/solar-icons', ...mounted.map(entry => entry.name)];
      // Browser and server must read the same `import.meta.env.DEV`, or hydration fails.
      if (env.command === 'serve') inlined.push('@cossackframework/core');
      const linkedRoots = mounted.filter(entry => entry.linked).map(entry => entry.directory);
      const client = [...include, ...(userConfig.environments?.client?.optimizeDeps?.include ?? []), ...(userConfig.optimizeDeps?.include ?? [])];
      const ssr = [...serverInclude, ...(userConfig.environments?.ssr?.optimizeDeps?.include ?? []), ...(userConfig.ssr?.optimizeDeps?.include ?? [])];
      const clientLinked = env.command === 'serve' ? linkedDependencyFolders(root, client) : [];
      const ssrLinked = env.command === 'serve' ? linkedDependencyFolders(root, ssr) : [];
      linkedFolders = [...new Map([...clientLinked, ...ssrLinked].map(entry => [entry.folder, entry])).values()];
      // A dependency found during a request gets bundled next to a copy already in use.
      const scanEntries = env.command === 'serve' && options.deferPages !== false
        ? scanEntryFiles(root, markdownEnabled) : [];
      const devServer = {
        // Vite answers every preflight itself, so the application's CORS settings have no effect.
        ...(env.command === 'serve' && userConfig.server?.cors === undefined ? { cors: false } : {}),
        ...(linkedRoots.length && env.command === 'serve' ? { fs: { allow: [searchForWorkspaceRoot(root), ...linkedRoots] } } : {}),
      };
      return {
        ...(Object.keys(devServer).length ? { server: devServer } : {}),
        ssr: {
          noExternal: inlined,
        },
        environments: {
          client: {
            optimizeDeps: {
              include,
              ...linkedDependenciesConfig(clientLinked),
            },
          },
          ssr: {
            optimizeDeps: { include: serverInclude, ...(scanEntries.length ? { entries: scanEntries } : {}), ...linkedDependenciesConfig(ssrLinked) },
            resolve: {
              noExternal: inlined,
            },
          },
        },
      };
    },
    configResolved(config) {
      projectRoot = config.root;
      publicDirectory = config.publicDir || false;
      developmentBase = config.base;
      generateRoutes(projectRoot, { includeMarkdown: markdownEnabled });
    },
    async buildStart() {
      readRenderedPlugins(projectRoot);
      const { manifest } = generateRoutes(projectRoot, { includeMarkdown: markdownEnabled });
      const host = hostContractProblems(projectRoot)[0];
      if (host) this.error({ code: host.code, message: host.message });
      if (!overridesReported) {
        overridesReported = true;
        for (const line of overrideReport(projectRoot, scanPageSources(projectRoot, markdownEnabled).overrides)) this.info(line);
      }
      if (options.templateDiagnostics !== false && this.environment?.mode !== 'dev' && !templatesChecked) {
        templatesChecked = true;
        templateCheck = buildTemplateCheck(projectRoot, this.environment?.name ?? 'client');
      }
      const reserved = reservedPaths(manifest.routes);
      if (this.environment?.mode === 'dev') {
        const message = unreportedReservedPaths(reserved);
        if (message) this.warn(message);
      } else if (reserved.length) {
        const message = `[cossack] ${reserved.map(diagnostic => diagnostic.message).join('\n')}`;
        this.error({ code: reserved[0]!.code, message, id: reserved[0]!.file });
      }
      if (options.capabilities) {
        const { runtime } = options.capabilities;
        const bindings = options.capabilities.bindings ?? (runtime === 'cloudflare'
          ? await readBuildBindingNames(projectRoot, options.capabilities.environment ?? process.env.CLOUDFLARE_ENV, options.configPath) : []);
        const requirements: CapabilityUse[] = [...(options.capabilities.requirements ?? [])];
        capabilityBindings = bindings;
        bindingsRead = true;
        refreshCapabilityPages();
        for (const file of [...capabilityPages].sort()) {
          this.addWatchFile(file);
          const result = await pageRequirement(file);
          if (result.diagnostic) {
            if (this.environment?.mode === 'dev' && result.parseError) {
              this.warn(result.diagnostic);
              continue;
            }
            this.error(result.diagnostic);
          }
          if (result.requirement) requirements.push(result.requirement);
        }
        const pageSources = scanPageSources(projectRoot, false);
        for (const key of pageSources.layoutKeys) {
          const file = resolve(projectRoot, (pageSources.sources[key] ?? key).slice(1));
          const facts = await extractPageOptionsFromAst(readFileSync(file, 'utf8'));
          if (facts?.method !== 'ast' || facts.options?.transport !== 'durable-object') continue;
          requirements.push({ feature: 'realtime layout', source: { file, line: facts.decoratorLine ?? undefined },
            requires: { transports: ['durable-object'], ...(facts.options.stateful === true ? { durableState: true } : {}) } });
        }
        for (const component of scanRealtimeComponents(projectRoot).components) {
          requirements.push({ feature: 'realtime component', source: { file: component.path ?? resolve(projectRoot, component.file.slice(1)), line: component.line },
            requires: { transports: ['durable-object'] } });
        }
        const diagnostics = checkCapabilityRequirements(runtime, requirements, bindings);
        const first = diagnostics[0];
        if (first) this.error({
          code: first.code,
          message: diagnostics.map(diagnostic => `${diagnostic.source.file}${diagnostic.source.line ? `:${diagnostic.source.line}` : ''}: ${diagnostic.message}`).join('\n'),
          id: first.source.file,
          ...(first.source.line ? { loc: { file: first.source.file, line: first.source.line, column: first.source.column ?? 0 } } : {}),
        });
      }
      const realtime = scanRealtimeComponents(projectRoot);
      if (realtime.diagnostics.length) {
        const message = `[cossack] ${realtime.diagnostics.map(diagnostic => diagnostic.message).join('\n')}`;
        if (this.environment?.mode === 'dev') {
          const fresh = unreportedRealtime(realtime.diagnostics);
          if (fresh) this.warn(fresh);
        } else this.error({ code: realtime.diagnostics[0]!.code, message, id: resolve(projectRoot, realtime.diagnostics[0]!.file.slice(1)) });
      }
      warnIfMarkdownIsUnconfigured((message) => this.warn(message));
    },
    // The check runs next to the bundling. Vite empties the output folder after this hook.
    async buildEnd(error) {
      const check = templateCheck;
      templateCheck = undefined;
      if (error) return check?.abandon();
      if (!check) return;
      const result = await check.result();
      if ('unavailable' in result) {
        if (check.first) this.warn(result.unavailable);
        return;
      }
      if (result.warnings.length && check.first) this.warn(`[cossack] Template warnings:\n${result.warnings.map(formatTemplateDiagnostic).join('\n')}`);
      const first = result.errors[0];
      if (first) this.error({
        code: first.code,
        message: `[cossack] Template errors:\n${result.errors.map(formatTemplateDiagnostic).join('\n')}`,
        id: resolve(projectRoot, first.file),
        loc: { file: resolve(projectRoot, first.file), line: first.line, column: first.column - 1 },
      });
    },
    resolveId(id) {
      if (id === TRACE_BRIDGE_MODULE) return '\0' + id;
      if (id === ROUTES_MODULE_ID) return resolve(projectRoot, ROUTES_SOURCE_PATH);
      if (id === virtualModuleId) {
        return resolvedVirtualModuleId;
      }
      if (id === REALTIME_COMPONENTS_MODULE_ID) return resolvedRealtimeComponentsModuleId;
      if (id === PLUGINS_MODULE_ID) return resolvedPluginsModuleId;
      if (id === PAGE_FILES_MODULE_ID) return resolvedPageFilesModuleId;
      if (id.charCodeAt(0) !== 46 && id.charCodeAt(0) !== 47 && id.charCodeAt(0) !== 0) return servedSpecifierFile(projectRoot, id) ?? undefined;
    },
    load(id) {
      if (id === '\0' + TRACE_BRIDGE_MODULE) {
        if (!traceBridge) return 'export {};';
        const entry = fileURLToPath(new URL('./client/development-trace-bridge.js', import.meta.url)).replaceAll('\\', '/');
        return `import { enableDevTools } from '@cossackframework/framework/client/devtools';
          import { connectDevelopmentTraceBridge } from ${JSON.stringify(entry)};
          connectDevelopmentTraceBridge(${JSON.stringify(traceBridge.token)}, import.meta.hot, enableDevTools());`;
      }
      if (id === resolvedPluginsModuleId) {
        const plugins = readRenderedPlugins(projectRoot);
        for (const plugin of plugins) this.addWatchFile(resolve(projectRoot, plugin.manifest));
        const server = this.environment?.name !== 'client';
        if (!server || !options.pluginIsolation) return pluginRegistryModule(projectRoot, plugins, server);
        const isolationOptions = options.pluginIsolation;
        return pluginIsolation(projectRoot, plugins, isolationOptions, options.capabilities?.runtime ?? 'unknown').then(({ entries, watchFiles }) => {
          for (const file of watchFiles) this.addWatchFile(file);
          const needing = Object.entries(entries).filter(([, entry]) => entry.mode === 'isolated' && entry.code !== undefined).map(([name]) => name);
          const bindings = bindingsRead ? capabilityBindings : options.capabilities?.bindings;
          if (needing.length && options.capabilities?.runtime === 'cloudflare' && bindings && !bindings.includes(PLUGIN_LOADER_BINDING)) {
            this.error({ code: 'COSSACK_PLUGIN_ISOLATION_BINDING', message: `[cossack] COSSACK_PLUGIN_ISOLATION_BINDING: ${needing.join(', ')} ${needing.length === 1 ? 'runs' : 'run'} isolated and ${needing.length === 1 ? 'needs' : 'need'} the Worker Loader binding. Add "worker_loaders": [{ "binding": "${PLUGIN_LOADER_BINDING}" }] to the Wrangler configuration (Dynamic Workers need the Workers Paid plan), or add the plugin with --in-app.` });
          }
          if (this.environment?.mode !== 'dev') for (const line of isolationReport(entries)) this.environment?.logger?.info(line);
          return pluginRegistryModule(projectRoot, plugins, true, entries);
        }, (error: unknown) => {
          if (error instanceof PluginIsolationError) this.error({ code: error.code, message: error.message, id: resolve(projectRoot, error.file) });
          throw error;
        });
      }
      if (id === resolvedPageFilesModuleId) {
        const keys = [...scanPageSources(projectRoot, markdownEnabled).pageKeys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        return `export default ${JSON.stringify(keys)};\n`;
      }
      if (id === resolvedRealtimeComponentsModuleId) {
        return realtimeRegistryModule(scanRealtimeComponents(projectRoot).components, this.environment?.name !== 'client');
      }
      if (id === resolvedVirtualModuleId) {
        const isSsrEnvironment = this.environment?.name !== 'client';

        const pageSources = scanPageSources(projectRoot, markdownEnabled);
        const entries = (keys: readonly string[]): MapEntry[] => keys.map(key => ({ key, file: pageSources.origins[key]!.file }));
        const elsewhere = Object.fromEntries(Object.entries(pageSources.sources).filter(([key, source]) => key !== source && pageSources.origins[key]));

        // Load each page on first use, because importing every CMS page at start is slow.
        const deferPages = isSsrEnvironment && this.environment?.mode === 'dev' && options.deferPages !== false;
        const upFront = (key: string) => {
          if (/\.mdx?$/.test(key)) return true;
          try { const kind = classifyRoute(filePathToHttpRoute(key)); return kind === '404' || kind === 'error'; }
          catch { return true; }
        };
        const deferredPages = (keys: readonly string[]) => {
          const sorted = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
          return `
          ${moduleMap('pagesUpFront', projectRoot, entries(sorted.filter(upFront)), { eager: true })}
          ${moduleMap('pageLoaders', projectRoot, entries(sorted.filter(key => !upFront(key))), { eager: false })}
          const pages = {};
          for (const key of ${JSON.stringify(sorted)}) pages[key] = pagesUpFront[key];
          const loading = {};
          const load = keys => Promise.all(keys.map(key => {
            if (typeof key !== 'string' || !Object.hasOwn(pageLoaders, key)) return undefined;
            // The router answers a failed page with a redacted 500, so the reason is printed
            // here, in the developer's terminal. The next request tries the import again.
            return loading[key] ??= pageLoaders[key]().then(module => { pages[key] = module; }, error => {
              delete loading[key];
              console.error('[cossack] ' + key + ' failed to load:', error);
              throw error;
            });
          })).then(() => undefined);
          `;
        };

        return `
          ${!isSsrEnvironment && traceBridge ? `import ${JSON.stringify(TRACE_BRIDGE_MODULE)};` : ''}
          // Route key -> plugin name, so the router can ask the host whether a plugin's routes answer.
          const owners = ${JSON.stringify(pageSources.plugins)};
          // Route key -> real source path, where it differs from the key. The build manifest is keyed by it.
          const sources = ${isSsrEnvironment ? JSON.stringify(elsewhere) : '{}'};
          ${deferPages ? deferredPages(pageSources.pageKeys) : moduleMap('pages', projectRoot, entries(pageSources.pageKeys), { eager: isSsrEnvironment })}

          // Layouts: eager on SSR (synchronous server rendering), lazy on the
          // client. A layout often pulls in heavy deps (e.g. the dashboard
          // layout imports the whole @cossackframework/ui barrel); eager-loading
          // every layout on the client would force those deps onto routes that
          // don't use them (e.g. the public landing page loading the dashboard
          // sidebar). The client resolves layouts via dynamic import in app.ts.
          ${moduleMap('layouts', projectRoot, entries(pageSources.layoutKeys), { eager: isSsrEnvironment })}

          // Loading states: always eager (small, needed immediately for UX)
          ${moduleMap('loadings', projectRoot, entries(pageSources.loadingKeys), { eager: true })}

          // Components resolve by direct class reference (component(Card, ...)
          // captures the constructor), so no registry glob is needed. Eagerly
          // globbing src/components/ would pull in every re-exported component
          // (e.g. a UI barrel) and defeat tree-shaking.
          const components = {};

          // Functional HTTP handler routes: client navigation loads them as documents, without fetching first.
          const handlers = ${isSsrEnvironment ? '[]' : JSON.stringify(discoverGetHandlers(projectRoot, markdownEnabled))};

          export default { pages, layouts, loadings, components, owners, sources, handlers${deferPages ? ', load' : ''} };
        `;
      }
    },
    transformIndexHtml() {
      if (!traceBridge) return;
      return [{ tag: 'script', attrs: { type: 'module', src: developmentBase + '@id/__x00__' + TRACE_BRIDGE_MODULE }, injectTo: 'body' }];
    },
    closeBundle() { traceBridge?.dispose(); traceBridge = undefined; },
    configureServer: {
      // Runs after the Cloudflare plugin adds its request proxy.
      order: 'post',
      handler(server) {
        const restoreReloadPrivacy = installPublicReloadPrivacy(server);
        server.httpServer?.once('close', restoreReloadPrivacy);
        if (linkedFolders.length && server.httpServer && !server.config.server?.middlewareMode) {
          server.httpServer.once('close', restartOnLinkedRebuilds(server, linkedFolders));
        }
        if (options.templateDiagnostics !== false && server.httpServer && !server.config.server?.middlewareMode) {
          const logger = server.config.logger;
          const checks = startDevelopmentTemplateChecks(projectRoot, (file, diagnostics) => {
            if (!diagnostics.length) logger.info(`[cossack] ${file}: templates are clean.`, { timestamp: true });
            for (const diagnostic of diagnostics) {
              const line = `[cossack] ${formatTemplateDiagnostic(diagnostic)}`;
              if (diagnostic.severity === 'error') logger.error(line, { timestamp: true });
              else logger.warn(line, { timestamp: true });
            }
          }, message => logger.warn(message, { timestamp: true }));
          if (checks) {
            const changed = (file: string) => {
              const path = relative(projectRoot, file);
              if (!path.startsWith('..') && !path.split(/[\\/]/).includes('node_modules') && /\.(?:[cm]?ts|tsx)$/.test(path)) checks.changed([file]);
            };
            server.watcher.on('add', changed).on('unlink', changed).on('change', changed);
            server.httpServer?.once('close', () => {
              server.watcher.off('add', changed).off('unlink', changed).off('change', changed);
              checks.close();
            });
          }
        }
        if (options.developmentTraces) traceBridge = installDevelopmentTraceBridge(server, projectRoot);
        const sourceDirectory = resolve(projectRoot, 'src');
        const updateRealtime = (file: string) => {
          if (!file.endsWith('.ts') || (!isUnder(sourceDirectory, resolve(file)) && !servedFile(projectRoot, resolve(file)))) return;
          for (const environment of Object.values(server.environments ?? {})) {
            const module = environment.moduleGraph.getModuleById(resolvedRealtimeComponentsModuleId);
            if (module) environment.moduleGraph.invalidateModule(module);
          }
          const diagnostics = unreportedRealtime(scanRealtimeComponents(projectRoot).diagnostics);
          if (diagnostics) server.config.logger.warn(diagnostics, { timestamp: true });
        };
        server.watcher.on('add', updateRealtime).on('unlink', updateRealtime).on('change', updateRealtime);
        server.httpServer?.once('close', () => {
          server.watcher.off('add', updateRealtime).off('unlink', updateRealtime).off('change', updateRealtime);
        });
        const registryFacts = () => {
          const scanned = scanPageSources(projectRoot, markdownEnabled);
          return JSON.stringify([discoverGetHandlers(projectRoot, markdownEnabled), scanned.sources, scanned.loadingKeys]);
        };
        let knownHandlers: string | undefined;
        try { knownHandlers = registryFacts(); } catch { }
        for (const mounted of mountedPackages(projectRoot)) if (mounted.linked) server.watcher.add(mounted.root);
        const update = (file: string) => {
          if (!/\.(?:ts|mdx?)$/.test(file) || !pageDirectories(projectRoot).some(directory => isUnder(directory, resolve(file)))) return;
          try {
            if (options.capabilities) refreshCapabilityPages();
            const generated = generateRoutes(projectRoot, { includeMarkdown: markdownEnabled });
            const handlers = registryFacts();
            if (knownHandlers !== undefined && handlers !== knownHandlers) {
              for (const environment of Object.values(server.environments ?? {})) {
                for (const id of [resolvedVirtualModuleId, resolvedPageFilesModuleId]) {
                  const module = environment.moduleGraph.getModuleById(id);
                  if (module) environment.moduleGraph.invalidateModule(module);
                }
              }
              server.ws.send({ type: 'full-reload' });
            }
            knownHandlers = handlers;
            if (!generated.changed) return;
            const reserved = unreportedReservedPaths(reservedPaths(generated.manifest.routes));
            if (reserved) server.config.logger.warn(reserved, { timestamp: true });
            const module = server.moduleGraph.getModuleById(generated.file);
            if (module) server.moduleGraph.invalidateModule(module);
          } catch (error) { server.config.logger.error(String(error)); }
        };
        server.watcher.on('add', update).on('unlink', update).on('change', update);
        server.httpServer?.once('close', () => {
          server.watcher.off('add', update).off('unlink', update).off('change', update);
        });
        if (options.capabilities?.runtime !== 'cloudflare') return;
        const requestStarts = new WeakMap<IncomingMessage, number>();
        server.middlewares.use((request, _response, next) => {
          requestStarts.set(request, performance.now());
          next();
        });
        return () => {
          // Shows the full error in the terminal and not in the page.
          server.middlewares.use((error: unknown, request: IncomingMessage, response: ServerResponse, next: (error?: unknown) => void) => {
            if (response.headersSent) { next(error); return; }
            const requestId = randomUUID();
            server.config.logger.error(error instanceof Error ? error.stack ?? error.message : String(error));
            logRuntimeFailure({ requestId, runtime: 'cloudflare', startedAt: requestStarts.get(request) }, 'dispatch');
            response.statusCode = 500;
            response.setHeader('Content-Type', 'application/json; charset=utf-8');
            response.setHeader('Cache-Control', 'no-store');
            response.setHeader('X-Cossack-Request-Id', requestId);
            response.end(JSON.stringify({ error: 'Internal Server Error', code: 'COSSACK_RUNTIME_FAILED', requestId }));
          });
        };
      },
    },
    async transform(code, id) {
      const isDev = this.environment?.mode === 'dev';
      const file = id.split('?')[0].replaceAll('\\', '/');
      if (isDev && options.capabilities && capabilityPages.has(file)) {
        const result = await pageRequirement(file);
        if (result.diagnostic && !result.parseError) this.error(result.diagnostic);
        if (result.requirement) {
          const first = checkCapabilityRequirements(options.capabilities.runtime,
            [result.requirement], capabilityBindings)[0];
          if (first) this.error({ code: first.code, id: file,
            message: `${file}${first.source.line ? `:${first.source.line}` : ''}: ${first.message}` });
        }
      }
      const applicationSource = file.startsWith(resolve(projectRoot, 'src').replaceAll('\\', '/') + '/') || servedFile(projectRoot, file) !== null;
      if (isDev && id.endsWith('.ts') && applicationSource) {
        const parsed = parseSync(id, code);
        if (!parsed.errors.length) {
          const edits: { offset: number; text: string }[] = [];
          const visit = (node: any) => {
            if (!node || typeof node !== 'object') return;
            if ((node.type === 'ClassDeclaration' || node.type === 'ClassExpression') && node.superClass
              && !node.body.body.some((member: any) => member.key?.name === '__source')) {
              const classStart = node.start;
              const offset = node.body.start + 1;
              const beforeClass = code.slice(0, classStart);
              const sourceInfo = JSON.stringify({ file: relative(projectRoot, id).replaceAll('\\', '/'),
                line: beforeClass.split('\n').length, column: beforeClass.length - beforeClass.lastIndexOf('\n') });
              // On the same line, so the line numbers in stack traces stay correct.
              edits.push({ offset, text: ` static __source = ${sourceInfo};` });
            }
            for (const [key, value] of Object.entries(node)) {
              if (key === 'parent') continue;
              if (Array.isArray(value)) value.forEach(visit);
              else if (value && typeof value === 'object') visit(value);
            }
          };
          visit(parsed.program);
          for (const edit of edits.sort((a, b) => b.offset - a.offset)) code = code.slice(0, edit.offset) + edit.text + code.slice(edit.offset);
        }
      }

      if (id.endsWith('.mdx') || id.endsWith('.md')) {
        if (!options.markdownProcessor) {
          warnIfMarkdownIsUnconfigured((message) => this.warn(message));
          return;
        }
        const result = await options.markdownProcessor(code, id);
        const frontmatter = isValidatedMarkdownFrontmatter(result.frontmatter) ? result.frontmatter
          : validateMarkdownFrontmatter(result.frontmatter, { source: code, filename: id, extensions: (options.markdownProcessor as any).frontmatterExtensions });
        const sourceRoute = filePathToRoutePath(routeKeyOf(projectRoot, id.split('?')[0]!));
        if (frontmatter.aliases?.length && /\[|:[A-Za-z_]/.test(sourceRoute)) {
          this.error({ code: 'COSSACK_MARKDOWN_ALIAS_DYNAMIC', id,
            message: 'Markdown output aliases require a static source route.' });
        }
        const htmlContent = result.html;
        const author = typeof frontmatter.author === 'string' ? frontmatter.author : '';
        const date = typeof frontmatter.date === 'string' ? frontmatter.date : '';
        const renderedMarkdown = injectMarkdownByline(htmlContent, author, date);

        return {
          code: `
            import { Cossack } from '@cossackframework/core';
            import { html, unsafeHTML } from '@cossackframework/renderer';

            const markdownContent = ${JSON.stringify(renderedMarkdown)};

            class MdxPage extends Cossack {
              static markdownFrontmatter = Object.freeze(${JSON.stringify(frontmatter)});
              head() {
                return {
                  title: ${JSON.stringify(frontmatter.title || '')},
                  description: ${JSON.stringify(frontmatter.description || '')},
                  image: ${JSON.stringify(frontmatter.image || '')},
                  links: [{ tag: 'link', attributes: { rel: 'canonical', href: new URL(${JSON.stringify(frontmatter.canonical ?? sourceRoute)} , this.isServer ? this.c.req.url : globalThis.location.href).href } }]
                };
              }

              render() {
                return html\`<div class="mdx-content">
                  \${unsafeHTML(markdownContent)}
                </div>\`;
              }
            }

            // Manually define metadata since decorators require extra build steps
            // when generated from a plugin transform hook. .md/.mdx pages are
            // static content (no server logic), so pre-render them by default —
            // they can't opt in via @Page({ ssg: true }) like .ts pages because
            // they aren't TypeScript.
            Reflect.defineMetadata('page:options', { transport: 'http', ssg: ${frontmatter.ssg !== false} }, MdxPage);

            export default MdxPage;
          `,
          map: null,
        };
      }

      if (file.endsWith('.ts') && !file.endsWith('.d.ts') && applicationSource) {
        let original: string | undefined;
        try { original = readFileSync(file, 'utf8'); } catch { original = undefined; }
        if (original?.includes('durable-object')) {
          const { components } = findRealtimeComponents(original, realtimeFileLabel(projectRoot, file) ?? '/' + relative(projectRoot, file).replaceAll('\\', '/'));
          if (components.length) code += realtimeIdAssignments(components);
        }
      }

      return { code, map: null };
    },
    writeBundle() {
      // Cloudflare does not serve the `.vite` folder, so copy the manifest.
      if (this.environment?.name !== 'client') return;

      const clientOutDir = resolve(projectRoot, this.environment.config.build.outDir);
      const src = resolve(clientOutDir, '.vite', 'manifest.json');
      if (!existsSync(src)) {
        this.warn('[cossack] No client build manifest at .vite/manifest.json; production pages will not load client scripts. ' +
          'Set build.manifest: true for the client environment.');
        return;
      }

      try {
        const data = readFileSync(src, 'utf-8');
        const uncovered = uncoveredClientOutput(JSON.parse(data));
        if (uncovered.length) this.warn(`[cossack] ${describeUncoveredClientOutput(uncovered)}`);
        const destDir = clientOutDir;
        if (!existsSync(destDir)) mkdirSync(destDir, { recursive: true });
        const dest = resolve(destDir, 'cossack-manifest.json');
        writeFileSync(dest, data);
      } catch (e) {
        this.error(`[cossack] Could not emit cossack-manifest.json: ${e instanceof Error ? e.message : String(e)}`);
      }

      try {
        emitRoutesManifest(projectRoot, clientOutDir, markdownEnabled);
      } catch (e) {
        this.error(`[cossack] Could not emit routes manifest: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  };
}

function emitRoutesManifest(projectRoot: string, clientOutDir: string, includeMarkdown: boolean) {
  const { manifest } = generateRoutes(projectRoot, { includeMarkdown });
  if (!existsSync(clientOutDir)) mkdirSync(clientOutDir, { recursive: true });
  writeFileSync(resolve(clientOutDir, 'cossack-routes.json'), JSON.stringify(manifest, null, 2));
}

/** The server loads every catalog. The browser loads one file per locale when it needs it. */
export function cossackLang(): Plugin {
  let projectRoot = process.cwd();
  const json = (name: string) => name.endsWith('.json');
  return {
    name: 'cossack-lang',
    enforce: 'pre',
    configResolved(config) { projectRoot = config.root; },
    configureServer(server) {
      reloadOnTreeChange(server, resolvedLangVirtualModuleId, file => file.endsWith('.json') &&
        (isUnder(resolve(projectRoot, 'src/lang'), file) || pluginLocations(projectRoot).some(plugin =>
          isUnder(resolve(plugin.directory, 'lang'), file) || isUnder(resolve(plugin.directory, 'translations'), file))));
    },
    resolveId(id) {
      if (id === langVirtualModuleId) return resolvedLangVirtualModuleId;
    },
    load(id) {
      if (id !== resolvedLangVirtualModuleId) return;
      const isSsrEnvironment = this.environment?.name !== 'client';
      const plugins = pluginLocations(projectRoot);
      const nested = plugins.flatMap(plugin => {
        const directory = resolve(plugin.directory, 'translations');
        if (!existsSync(directory)) return [];
        return readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory())
          .flatMap(entry => directoryEntries(resolve(directory, entry.name), `/src/plugins/${plugin.name}/translations/${entry.name}/`, json));
      });
      const eager = isSsrEnvironment;
      return `
        // One entry per src/lang/<locale>.json. Eager on the server, lazy on the
        // client so each locale becomes its own chunk (code splitting).
        ${moduleMap('modules', projectRoot, directoryEntries(resolve(projectRoot, 'src/lang'), '/src/lang/', json), { eager })}
        // Plugin catalogs (src/plugins/<name>/lang/<locale>.json) join the
        // application's locales under '<name>::key'.
        ${moduleMap('pluginModules', projectRoot, pluginEntries(plugins, 'lang/', json), { eager })}
        // Language packs: a plugin's translations/<locale>.json translates the
        // application's own keys, translations/<locale>/<plugin>.json another
        // plugin's. Packs add their locales.
        ${moduleMap('packModules', projectRoot, [...pluginEntries(plugins, 'translations/', json), ...nested], { eager })}
        function messagesOf(mod) { return (mod && mod.default) ? mod.default : (mod || {}); }
        function extractLocale(globKey) {
          const parts = globKey.split('/');
          const file = parts[parts.length - 1];
          return file.replace(/\.json$/, '');
        }

        // Each locale's sources in merge order: plugins' own catalogs, then packs,
        // then the application's, so application keys win and packs override plugins.
        const sources = {};
        const add = (locale, rank, order, prefix, mod) => (sources[locale] ??= []).push({ rank, order, prefix, mod });
        for (const [key, mod] of Object.entries(pluginModules)) add(extractLocale(key), 0, key, key.split('/')[3] + '::', mod);
        for (const [key, mod] of Object.entries(packModules)) {
          const parts = key.split('/');
          if (parts.length === 6) add(extractLocale(key), 1, key, '', mod);
          else add(parts[5], 1, key, extractLocale(key) + '::', mod);
        }
        for (const [key, mod] of Object.entries(modules)) add(extractLocale(key), 2, key, '', mod);
        for (const list of Object.values(sources)) list.sort((a, b) => a.rank - b.rank || (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
        function merge(list, loaded) {
          const merged = {};
          list.forEach((source, index) => {
            for (const [name, value] of Object.entries(messagesOf(loaded[index]))) merged[source.prefix + name] = value;
          });
          return merged;
        }

        const defaultLocale = ${JSON.stringify(process.env.APP_LOCALE || 'en')} || 'en';
        // The application's catalogs and packs name the locales; plugins' own catalogs only join them.
        const named = Object.keys(sources).filter(locale => sources[locale].some(source => source.rank > 0));
        // A pack never makes its language the default: the source text is the default's catalog.
        if (named.length && !named.includes(defaultLocale) && Object.keys(packModules).length) { named.push(defaultLocale); sources[defaultLocale] ??= []; }

        const supportedLocales = named
          .sort((a, b) => {
            // Default locale first so wildcard / fallback behavior prefers
            // the configured default (APP_LOCALE) instead of hardcoding 'en'.
            if (a === defaultLocale) return -1;
            if (b === defaultLocale) return 1;
            return a.localeCompare(b);
          });

        // Lazy loaders used by the client. On the server these are pre-resolved
        // (eager), but we keep the same call signature for a unified API.
        const catalogs = {};
        for (const locale of supportedLocales) {
          const list = sources[locale];
          if (${isSsrEnvironment ? 'true' : 'false'}) {
            const messages = merge(list, list.map(source => source.mod));
            catalogs[locale] = () => Promise.resolve({ default: messages });
          } else if (list.length === 1 && !list[0].prefix) {
            catalogs[locale] = list[0].mod;
          } else {
            catalogs[locale] = async () => ({ default: merge(list, await Promise.all(list.map(source => source.mod()))) });
          }
        }

        async function loadCatalog(locale) {
          const loader = catalogs[locale];
          if (!loader) return undefined;
          const loaded = await loader();
          return (loaded && loaded.default) ? loaded.default : loaded;
        }

        export { defaultLocale, supportedLocales, catalogs, loadCatalog };
      `;
    },
  };
}

const middlewaresVirtualModuleId = 'virtual:cossack-middlewares';
const resolvedMiddlewaresVirtualModuleId = '\0' + middlewaresVirtualModuleId;

export function cossackMiddlewares(): Plugin {
  let projectRoot = process.cwd();
  return {
    name: 'cossack-middlewares',
    enforce: 'pre',
    configResolved(config) { projectRoot = config.root; },
    configureServer(server) {
      reloadOnTreeChange(server, resolvedMiddlewaresVirtualModuleId, file => file.endsWith('middlewares.ts') &&
        (file === resolve(projectRoot, 'src/bootstrap/middlewares.ts') || pluginLocations(projectRoot).some(plugin => file === resolve(plugin.directory, 'middlewares.ts'))));
    },
    resolveId(id) {
      if (id === middlewaresVirtualModuleId) return resolvedMiddlewaresVirtualModuleId;
    },
    load(id) {
      if (id !== resolvedMiddlewaresVirtualModuleId) return;
      const isSsrEnvironment = this.environment?.name !== 'client';
      if (!isSsrEnvironment) {
        return `const middlewares = [];\nexport default middlewares;\n`;
      }
      const registry = resolve(projectRoot, 'src/bootstrap/middlewares.ts');
      const packages = mountedPackages(projectRoot).filter(mounted => mounted.middlewares !== undefined)
        .map(mounted => ({ key: mounted.name, file: resolve(mounted.root, mounted.middlewares!) }));
      return `
        // Loads src/bootstrap/middlewares.ts (if present): an absent file resolves to [].
        ${moduleMap('modules', projectRoot, existsSync(registry) ? [{ key: '/src/bootstrap/middlewares.ts', file: registry }] : [], { eager: true })}
        const mod = modules['/src/bootstrap/middlewares.ts'];
        // Mounted packages' middleware runs after the application's, in package name order.
        ${moduleMap('packageModules', projectRoot, packages, { eager: true })}
        // Plugin middleware (src/plugins/<name>/middlewares.ts) runs last, in plugin name order.
        ${moduleMap('pluginModules', projectRoot, pluginEntries(pluginLocations(projectRoot), 'middlewares.ts'), { eager: true })}
        const middlewares = [...((mod && mod.default) || [])];
        for (const key of Object.keys(packageModules).sort()) {
          const list = packageModules[key].default;
          if (!Array.isArray(list)) throw new Error('[Cossack] COSSACK_PACKAGE_MOUNT_INVALID: the middleware module of ' + key + ' must default-export an array of middleware.');
          middlewares.push(...list);
        }
        for (const key of Object.keys(pluginModules).sort()) {
          const list = pluginModules[key].default;
          if (!Array.isArray(list)) throw new Error('[Cossack] COSSACK_PLUGIN_MIDDLEWARE_INVALID: ' + key.slice(1) + ' must default-export an array of middleware.');
          // Tagged with the plugin's name, so the router runs them only while it is active.
          const plugin = key.split('/')[3];
          middlewares.push(...list.map(middleware => Object.assign((c, next) => middleware(c, next), { cossackPlugin: plugin })));
        }
        export default middlewares;
      `;
    },
  };
}

const configVirtualModuleId = 'virtual:cossack-config';
const resolvedConfigVirtualModuleId = '\0' + configVirtualModuleId;

export function cossackConfig(options: { runtime?: ConfigRuntime; environment?: string; configPath?: string } = {}): Plugin {
  let projectRoot = '';
  let selectedEnvironment: string | undefined;
  let isBuild = false;
  const preflight = async () => {
    const result = await checkConfigBuildRequirements(projectRoot, { runtime: options.runtime, environment: selectedEnvironment, configPath: options.configPath });
    if (!result.valid) { const first = result.diagnostics.find(diagnostic => diagnostic.severity === 'error')!; throw Object.assign(new Error(result.diagnostics.map(diagnostic => `${diagnostic.code}: ${diagnostic.message}`).join('\n')), { code: first.code }); }
  };
  return {
    name: 'cossack-config',
    enforce: 'pre',
    async configResolved(config) {
      projectRoot = config.root;
      isBuild = config.command === 'build';
      selectedEnvironment = options.environment ?? process.env.CLOUDFLARE_ENV;
      if (isBuild) await preflight();
      generateConfigTypes(projectRoot);
    },
    async buildStart() {
      if (!isBuild) return;
      for (const file of ['src/config', 'package.json', '.cossack/scaffold.json', 'wrangler.jsonc', 'wrangler.json', 'wrangler.toml']) this.addWatchFile(resolve(projectRoot, file));
      const selectedConfig = options.configPath ?? process.env.CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH;
      if (selectedConfig) this.addWatchFile(resolve(projectRoot, selectedConfig));
      for (const { source } of discoverConfigSources(projectRoot)) this.addWatchFile(resolve(projectRoot, source));
      await preflight();
      generateConfigTypes(projectRoot);
    },
    configureServer(server) {
      const directory = resolve(projectRoot, 'src/config');
      const isConfig = (file: string) => file.endsWith('.ts') && (isUnder(directory, file) ||
        pluginLocations(projectRoot).some(plugin => isUnder(resolve(plugin.directory, 'config'), file)));
      const update = (file: string) => {
        if (isConfig(resolve(file))) {
          try { generateConfigTypes(projectRoot); }
          catch (error) { server.config.logger.error(String(error)); }
        }
      };
      reloadOnTreeChange(server, resolvedConfigVirtualModuleId, isConfig);
      server.watcher.add(directory);
      for (const event of ['add', 'unlink', 'change'] as const) server.watcher.on(event, update);
      server.httpServer?.once('close', () => {
        for (const event of ['add', 'unlink', 'change'] as const) server.watcher.off(event, update);
      });
    },
    resolveId(id) {
      if (id === configVirtualModuleId) return resolvedConfigVirtualModuleId;
    },
    load(id) {
      if (id !== resolvedConfigVirtualModuleId) return;
      const isSsrEnvironment = this.environment?.name !== 'client';
      if (!isSsrEnvironment) {
        return `const configs = {};\nexport const requirements = {};\nexport const environment = null;\nexport default configs;\n`;
      }
      return `
        // Loads src/config/*.ts (if present). Globs the well-known config
        // directory so an absent folder resolves to {} (no-op).
        ${moduleMap('modules', projectRoot, discoverConfigSources(projectRoot).filter(entry => !entry.key.includes('::')).map(entry => ({ key: `/src/config/${entry.key}.ts`, file: entry.file })), { eager: true })}
        // Plugin configuration joins under '<plugin>::<file>'.
        ${moduleMap('pluginModules', projectRoot, discoverConfigSources(projectRoot).filter(entry => entry.key.includes('::')).map(entry => ({ key: `/src/plugins/${entry.key.split('::')[0]}/config/${entry.key.split('::')[1]}.ts`, file: entry.file })), { eager: true })}
        const configs = {};
        const requirements = {};
        for (const [filePath, mod] of [...Object.entries(modules), ...Object.entries(pluginModules)]) {
          const parts = filePath.split('/');
          const file = parts.pop().replace(/\\.ts$/, '');
          const name = parts[2] === 'plugins' ? parts[3] + '::' + file : file;
          configs[name] = mod.default;
          if (mod.requirements !== undefined) requirements[name] = mod.requirements;
        }
        export { requirements };
        export const environment = ${JSON.stringify(selectedEnvironment ?? null)};
        export default configs;
      `;
    },
  };
}
