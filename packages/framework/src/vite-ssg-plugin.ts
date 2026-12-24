// Do not import the renderer statically here: Vite loads this file with its configuration.

import type { Plugin, PluginOption, InlineConfig } from 'vite';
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
  const failedEnvironments = new Set<string>();

  return {
    name: 'cossack-ssg',
    // closeBundle also runs when the dev server stops.
    apply: 'build',

    configResolved(config) {
      buildMode = config.mode;
      projectRoot = config.root || projectRoot;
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

      const entry = await loadEntry(projectRoot, buildMode, outDir, options.plugins ?? []);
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
      alias: {
        '@': path.resolve(projectRoot, 'src'),
      },
    },
    plugins: [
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
