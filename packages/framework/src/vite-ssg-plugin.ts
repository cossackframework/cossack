// Do not import the renderer statically here: Vite loads this file with its configuration.

import type { Alias, Plugin, PluginOption, InlineConfig, ResolvedConfig } from 'vite';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mountedPackages } from './package-mounts.js';

export interface CossackSsgOptions {
  enabled?: boolean;
  /** Defaults to `APP_URL` from the environment, cloudflare.config.ts or .env. */
  baseUrl?: string;
  outDir?: string;
  plugins?: PluginOption[];
}

const SSG_ENTRY_ID = 'virtual:cossack-ssg-entry';

export function cossackSsg(options: CossackSsgOptions = {}): Plugin {
  const enabled = options.enabled !== false;
  let buildMode = 'production';
  let projectRoot = process.cwd();
  let resolvedConfig: ResolvedConfig | undefined;
  const failedEnvironments = new Set<string>();
  /** The URL each imported asset has in the client build, by module id. */
  const clientAssets = new Map<string, string>();

  return {
    name: 'cossack-ssg',
    // closeBundle also runs when the dev server stops.
    apply: 'build',

    configResolved(config) {
      buildMode = config.mode;
      projectRoot = config.root || projectRoot;
      resolvedConfig = config;
      if (!enabled || config.command !== 'build') return;
      const owner = config.configFile || projectRoot;
      const ownIndex = config.plugins.findIndex(plugin => plugin.name === 'cossack-ssg');
      for (const name of ['cossack-security', 'cossack-pages', 'cossack-lang', 'cossack-middlewares', 'cossack-config']) {
        const index = config.plugins.findIndex(plugin => plugin.name === name);
        if (index < 0 || index > ownIndex) {
          throw new Error(`[cossack/ssg] COSSACK_SSG_PLUGIN_COMPATIBILITY: ${owner}: ` +
            `${index < 0 ? 'Missing required plugin' : 'Required plugin must run before cossack-ssg'} ${name}. ` +
            'Register the Cossack compiler plugins before cossackSsg() in your Vite configuration.');
        }
      }
    },

    buildStart() { failedEnvironments.delete(this.environment?.name ?? 'client'); },
    buildEnd(error) { if (error) failedEnvironments.add(this.environment?.name ?? 'client'); },
    renderError() { failedEnvironments.add(this.environment?.name ?? 'client'); },

    generateBundle(_options, bundle) {
      if (!enabled || !resolvedConfig || (this.environment?.name ?? 'client') !== 'client') return;
      clientAssets.clear();
      for (const id of this.getModuleIds()) {
        if (!isAssetModule(id, resolvedConfig)) continue;
        const url = clientAssetUrl(id, this.getModuleInfo(id)?.code, {
          base: resolvedConfig.base,
          fileName: reference => this.getFileName(reference),
          stylesheet: source => Object.values(bundle).find(output =>
            output.type === 'asset' && output.originalFileNames.includes(source))?.fileName,
        });
        if (url !== undefined) clientAssets.set(id, url);
      }
    },

    async closeBundle() {
      if (this.environment?.name !== 'client') return;
      if (!enabled || failedEnvironments.has(this.environment?.name ?? 'client')) return;
      if (process.env.VITEST) return;

      const fs: typeof import('node:fs') = requireRealFs();
      const path = await import('node:path');

      const outDir = path.resolve(projectRoot,
        options.outDir || this.environment?.config?.build?.outDir || 'dist/client');

      console.log('[cossack/ssg] Starting static rendering...');

      const manifestPath = path.join(outDir, 'cossack-routes.json');
      if (!fs.existsSync(manifestPath)) {
        throw new Error(`[cossack/ssg] COSSACK_SSG_MANIFEST_MISSING: ${manifestPath}. ` +
          'The cossack-pages compiler must emit its routes manifest before SSG runs.');
      }
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

      const { routesWithoutSsg } = await import('./ssg-selection.js');
      const { getSiteUrl } = await import('./ssg-config.js');
      const baseUrl = options.baseUrl || await getSiteUrl({ projectRoot, mode: buildMode });
      console.log(`[cossack/ssg] Using base URL: ${baseUrl}`);

      const skipped = options.plugins?.length ? null : await routesWithoutSsg(projectRoot, manifest.pageKeys);
      if (skipped) {
        fs.writeFileSync(path.join(outDir, 'cossack-ssg-report.json'), JSON.stringify({ version: 1, outcomes: skipped }, null, 2) + '\n', 'utf-8');
        console.log('[cossack/ssg] No page uses static rendering.');
        return;
      }

      // Assets that only server code imports, so the client build has no file for them.
      const serverAssets = new Map<string, string>();
      const entry = await loadEntry(projectRoot, buildMode, outDir, options.plugins ?? [], resolvedConfig?.resolve?.alias ?? [],
        resolvedConfig && ssgAssets(resolvedConfig, clientAssets, serverAssets));
      const result = await entry.runSsg({ manifest, outDir, baseUrl });
      if (result.outcomes) {
        fs.writeFileSync(path.join(outDir, 'cossack-ssg-report.json'),
          JSON.stringify({ version: 1, outcomes: result.outcomes }, null, 2) + '\n', 'utf-8');
      }

      const renderedPages = entry.drainRenderedHtml();
      if (result.failed.length > 0) {
        // Write nothing after a failure, or a redirect page can end up in the output.
        throw new Error(
          `[cossack/ssg] ${result.failed.length} route(s) failed:\n` +
            result.failed.map((r) => {
              const outcome = result.outcomes?.find(candidate => candidate.status === 'failed' && candidate.routePath === r.routePath);
              return `  - ${outcome?.sourceFile ? `${outcome.sourceFile} (${r.routePath})` : r.routePath}: ${r.error}`;
            }).join('\n'),
        );
      }
      const plannedPages = renderedPages.map(page => ({ ...page,
        outputFilePath: getOutputFilePath(page.routePath, outDir, path) }));
      const outputFiles = new Set<string>();
      for (const page of plannedPages) {
        if (outputFiles.has(page.outputFilePath)) {
          throw new Error(`[cossack/ssg] Multiple routes write ${page.outputFilePath}. Check static parameters and route groups.`);
        }
        outputFiles.add(page.outputFilePath);
      }
      if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

      const renderedRoutes: string[] = [];
      for (const { routePath, html, outputFilePath } of plannedPages) {
        const outputDir = path.dirname(outputFilePath);
        if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });
        fs.writeFileSync(outputFilePath, html, 'utf-8');
        console.log(`[cossack/ssg] Written: ${outputFilePath}`);
        renderedRoutes.push(routePath);
      }
      // Publish a server-only asset only when a page refers to it.
      for (const [fileName, source] of serverAssets) {
        if (!renderedPages.some(page => page.html.includes(fileName))) continue;
        const target = path.join(outDir, fileName);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
        console.log(`[cossack/ssg] Written: ${target}`);
      }

      if (renderedRoutes.length > 0) {
        console.log('\n[cossack/ssg] Generating sitemap...');
        const sitemap = (await import('./sitemap-generator.js')).generateSitemapFromUrls(
          [...new Set(plannedPages.map(page => page.canonicalUrl ?? page.routePath))],
          { baseUrl, lastmod: new Date() },
        );
        fs.writeFileSync(path.join(outDir, 'sitemap.xml'), sitemap, 'utf-8');
        console.log(`[cossack/ssg] Written: ${path.join(outDir, 'sitemap.xml')}`);

        fs.writeFileSync(
          path.join(outDir, 'routes.json'),
          JSON.stringify(renderedRoutes, null, 2) + '\n',
          'utf-8',
        );
      }

      console.log('\n[cossack/ssg] Generated SSG files:');
      listFiles(outDir, '', fs, path);

      console.log('\n[cossack/ssg] SSG build complete!');
    },
  };
}

export default cossackSsg;

// `runnerImport` is a development environment, where Vite gives an imported asset
// its source path (`/src/fonts/x.woff2`). Static pages need the URL the client
// build gave it, so the client build records the URLs and the runner loads them.

const cleanId = (id: string) => id.replace(/[?#].*$/, '');
const isStylesheet = (id: string) => /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)$/.test(cleanId(id));

/** Whether Vite resolves the module to the URL of a file. */
function isAssetModule(id: string, config: ResolvedConfig): boolean {
  if (id.startsWith('\0') || /[?&](?:raw|worker|sharedworker)\b/.test(id)) return false;
  return /[?&]url\b/.test(id) || config.assetsInclude(cleanId(id));
}

/** The base of a URL in HTML. A relative base (`./`) has no meaning there. */
const urlBase = (base: string) => /^(?:\/|https?:)/.test(base) ? base : '/';

/**
 * The URL in the client build's code for an asset: `export default "<url>"`, where
 * Vite keeps a placeholder for an emitted file until it renders the chunk.
 */
function clientAssetUrl(id: string, code: string | null | undefined, output: {
  base: string;
  fileName(reference: string): string;
  stylesheet(source: string): string | undefined;
}): string | undefined {
  const literal = code?.match(/export default ("(?:[^"\\]|\\.)*");?\s*$/)?.[1];
  if (!literal) return undefined;
  const value = JSON.parse(literal) as string;
  if (value.startsWith('data:')) return value;
  const url = (fileName: string, postfix = '') => encodeURI(urlBase(output.base) + fileName) + postfix;
  const asset = value.match(/^__VITE_ASSET__([\w$]+)__(?:\$_(.*?)__)?$/);
  if (asset) return url(output.fileName(asset[1]!), asset[2]);
  if (value.startsWith('__VITE_CSS_URL__')) {
    const fileName = output.stylesheet(cleanId(id));
    return fileName === undefined ? undefined : url(fileName);
  }
  // A file of the public directory: its development URL is already right.
  return undefined;
}

/**
 * Give the runner the client build's URL for each asset. An asset that only server
 * code imports is not in the client build: it gets a name here, and `serverAssets`
 * (file name to source) tells the caller what to write.
 */
function ssgAssets(config: ResolvedConfig, clientAssets: ReadonlyMap<string, string>, serverAssets: Map<string, string>): Plugin {
  return {
    name: 'cossack-ssg-assets',
    enforce: 'pre',
    async load(id) {
      const module = (url: string) => ({ code: `export default ${JSON.stringify(url)}`, moduleType: 'js' as const });
      const built = clientAssets.get(id);
      if (built !== undefined) return module(built);
      const source = cleanId(id);
      const fs = requireRealFs();
      if (!isAssetModule(id, config) || /[?&]inline\b/.test(id) || !fs.existsSync(source)) return;
      if (isStylesheet(id)) {
        this.warn(`[cossack/ssg] ${source} is imported with ?url only by server code, so the client build has no file for it. ` +
          'Import it from code that also runs in the browser, or put it in the public directory.');
        return;
      }
      const path = await import('node:path');
      const { name, ext } = path.parse(source);
      const hash = createHash('sha256').update(fs.readFileSync(source)).digest('base64url').slice(0, 8);
      const fileName = path.posix.join(config.build.assetsDir, `${name.replace(/[^\w.-]+/g, '_')}.${hash}${ext}`);
      serverAssets.set(fileName, source);
      return module(urlBase(config.base) + fileName);
    },
  };
}

interface SsgEntryModule {
  runSsg: (args: {
    manifest: unknown;
    outDir: string;
    baseUrl?: string;
  }) => Promise<{ rendered: string[]; failed: { routePath: string; error: string }[];
    outcomes?: { routePath: string; sourceFile: string; status: string; [key: string]: unknown }[] }>;
  drainRenderedHtml: () => { routePath: string; html: string; canonicalUrl?: string }[];
}

async function loadEntry(
  projectRoot: string,
  mode: string,
  clientDirectory: string,
  applicationPlugins: PluginOption[],
  aliases: readonly Alias[],
  assets: Plugin | undefined,
): Promise<SsgEntryModule> {
  const { runnerImport } = await import('vite');
  const path = await import('node:path');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const entryFilePath = path.resolve(here, 'ssg-entry');

  const {
    cossackPages,
    cossackLang,
    cossackMiddlewares,
    cossackConfig,
    getConfiguredMarkdownProcessor,
  } = await import(
    './vite-plugin.js'
  );
  const { cossackSecurityPlugin } = await import('./vite-security-plugin.js');

  const inlineConfig: InlineConfig = {
    root: projectRoot,
    mode,
    define: {
      'import.meta.env.COSSACK_SSG_ROOT': JSON.stringify(projectRoot),
      'import.meta.env.COSSACK_SSG_CLIENT': JSON.stringify(clientDirectory),
    },
    environments: {
      inline: {
        resolve: {
          // Node cannot strip types inside node_modules.
          noExternal: ['@cossackframework/framework', '@cossackframework/ui', '@cossackframework/solar-icons', ...mountedPackages(projectRoot).map(mounted => mounted.name)],
        },
      },
    },
    // The runner does not read vite.config.ts, so set the aliases again.
    resolve: {
      alias: [...aliases, { find: '@', replacement: path.resolve(projectRoot, 'src') }],
    },
    plugins: [
      assets,
      ...applicationPlugins,
      cossackPages({ markdownProcessor: getConfiguredMarkdownProcessor(), deferPages: false }),
      cossackLang(),
      cossackMiddlewares(),
      cossackConfig(),
      cossackSecurityPlugin(),
      {
        name: 'cossack-ssg-entry-resolver',
        resolveId(id) {
          if (id === SSG_ENTRY_ID) return '\0' + SSG_ENTRY_ID;
        },
        load(id) {
          if (id === '\0' + SSG_ENTRY_ID) {
            return `export { runSsg, drainRenderedHtml } from '${entryFilePath}';`;
          }
        },
      },
    ],
  };

  const { module } = await runnerImport<SsgEntryModule>(SSG_ENTRY_ID, inlineConfig);
  return module;
}

type PathLike = typeof import('node:path');

/** Refuses paths outside `outDir`, such as a param of `../../x`. */
export function getOutputFilePath(
  routePath: string,
  outputDir: string,
  path: PathLike = createRequire(import.meta.url)('node:path'),
): string {
  let normalizedPath = routePath;
  if (!normalizedPath.startsWith('/')) normalizedPath = '/' + normalizedPath;
  if (normalizedPath !== '/' && normalizedPath.endsWith('/')) {
    normalizedPath = normalizedPath.slice(0, -1);
  }
  if (normalizedPath === '/' || normalizedPath === '') {
    return path.join(outputDir, 'index.html');
  }

  const segments = normalizedPath.split('/').filter(Boolean);
  const candidate = path.join(outputDir, ...segments, 'index.html');
  const resolvedRoot = path.resolve(outputDir);
  const resolvedFile = path.resolve(candidate);
  if (resolvedFile !== resolvedRoot && !resolvedFile.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`[cossack/ssg] Refusing to write outside output directory: ${routePath}`);
  }
  return candidate;
}

function listFiles(
  dir: string,
  prefix: string,
  fs: typeof import('node:fs'),
  path: PathLike,
): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      console.log(`${prefix}${entry.name}/`);
      listFiles(entryPath, prefix + '  ', fs, path);
    } else {
      const size = fs.statSync(entryPath).size;
      console.log(`${prefix}${entry.name} (${formatSize(size)})`);
    }
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

let _realFs: typeof import('node:fs') | undefined;
function requireRealFs(): typeof import('node:fs') {
  if (_realFs) return _realFs;
  const require = createRequire(import.meta.url);
  _realFs = require('node:fs') as typeof import('node:fs');
  return _realFs;
}
