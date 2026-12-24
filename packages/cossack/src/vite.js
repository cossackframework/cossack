import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { mergeConfig } from 'vite';

const packageOf = specifier => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

function exportTarget(exports, subpath) {
  const conditional = value => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) { for (const item of value) { const found = conditional(item); if (found) return found; } return undefined; }
    if (!value || typeof value !== 'object') return undefined;
    for (const [condition, target] of Object.entries(value)) {
      if (!['import', 'node', 'module-sync', 'default'].includes(condition)) continue;
      const found = conditional(target);
      if (found) return found;
    }
    return undefined;
  };
  if (exports && typeof exports === 'object' && !Array.isArray(exports) && Object.keys(exports).some(key => key.startsWith('.'))) {
    return conditional(exports[subpath]);
  }
  return subpath === '.' ? conditional(exports) : undefined;
}

function packageDirectory(root, name) {
  for (let current = root; ; current = path.dirname(current)) {
    const candidate = path.join(current, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return fs.realpathSync(candidate);
    if (path.dirname(current) === current) return null;
  }
}

export function packageEntries(root, name) {
  const directory = packageDirectory(root, name);
  if (!directory) return [];
  const exported = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')).exports;
  if (!exported || typeof exported !== 'object' || !Object.keys(exported).some(key => key.startsWith('.'))) return [name];
  return Object.keys(exported).filter(key => key.startsWith('.') && !key.includes('*') && !/\.(?:json|css)$/.test(key))
    .map(key => name + key.slice(1));
}

/** The CLI cannot resolve the project's dependencies itself under a strict install. */
export function projectModule(root, specifier) {
  const name = packageOf(specifier);
  const directory = packageDirectory(root, name);
  if (!directory) return null;
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
  const subpath = `.${specifier.slice(name.length)}`;
  const target = manifest.exports !== undefined ? exportTarget(manifest.exports, subpath)
    : subpath === '.' ? manifest.module ?? manifest.main ?? 'index.js' : subpath;
  if (target) return path.join(directory, target);
  try { return createRequire(path.join(root, 'package.json')).resolve(specifier); } catch { return null; }
}

/** Version 2 reads only `cloudflare.config.ts`, and Cossack projects keep `wrangler.jsonc`. */
export function cloudflarePluginProblem(root) {
  const directory = packageDirectory(root, '@cloudflare/vite-plugin');
  if (!directory) return null;
  const { version } = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
  if (!(Number.parseInt(version, 10) >= 2)) return null;
  return { code: 'COSSACK_CLOUDFLARE_VITE_PLUGIN_UNSUPPORTED', severity: 'error',
    message: `@cloudflare/vite-plugin ${version} does not read wrangler.jsonc, so Cossack does not support it. Install @cloudflare/vite-plugin@^1.48.0.` };
}

async function projectImport(root, specifier, required = true) {
  const file = projectModule(root, specifier);
  if (!file) {
    if (!required) return null;
    throw new Error(`[cossack] ${specifier} is not installed in this project. Install ${packageOf(specifier)} and run the command again.`);
  }
  return import(pathToFileURL(file).href);
}

export const VITE_MODULE_PATHS = ['/@vite/*', '/@fs/*', '/@id/*', '/node_modules/*', '/src/*'];

/** In development, send Vite's own requests past the Worker.
With `run_worker_first`, every module request goes through the Worker first. */
export function viteRequestsSkipTheWorker(workerConfig) {
  const rules = workerConfig?.assets?.run_worker_first;
  const skipped = VITE_MODULE_PATHS.map(pattern => `!${pattern}`);
  if (Array.isArray(rules)) return { assets: { run_worker_first: skipped.filter(rule => !rules.includes(rule)) } };
  return rules === true ? { assets: { run_worker_first: ['/*', ...skipped] } } : {};
}

export function mergeWorkerConfigs(customizers, workerConfig, context, serving = false) {
  let merged = {};
  for (const customizer of customizers) {
    const addition = typeof customizer === 'function' ? customizer(workerConfig, context) : customizer;
    if (addition) merged = mergeConfig(merged, addition);
  }
  return serving ? mergeConfig(merged, viteRequestsSkipTheWorker(workerConfig)) : merged;
}

async function romedbPart(root, { runtime }) {
  const { romedbDev, romedbDevVars } = await projectImport(root, '@cossackframework/romedb/dev');
  return {
    setup: [romedbDev()],
    cloudflare: { config: () => romedbDevVars() },
    ...(runtime === 'node'
      ? { config: { environments: { ssr: { resolve: { external: ['@romedb/client', '@romedb/node'] } } } } }
      : {}),
  };
}

async function projectRecipe(root) {
  const { readManifest, resolveManifestRecipe, recipeCapabilityRequirements, ormOnRomeDB } = await import('@cossackframework/scaffold');
  try {
    const manifest = await readManifest(root);
    if (!manifest) return null;
    const recipe = resolveManifestRecipe(manifest);
    return { runtime: recipe.adapter, features: recipe.resolvedFeatures, ormOnRomeDB: ormOnRomeDB(recipe),
      requirements: recipeCapabilityRequirements(recipe) };
  } catch { return null; }
}

export function cossackApp(options = {}) {
  return async (env) => {
    const { mode, command, isSsrBuild } = env;
    const root = options.root ? path.resolve(options.root) : process.cwd();
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const installed = { ...manifest.dependencies, ...manifest.devDependencies };
    const has = name => Object.hasOwn(installed, name);
    const recipe = await projectRecipe(root);
    const runtime = options.runtime ?? recipe?.runtime ?? manifest.cossack?.runtime ?? 'cloudflare';
    const features = new Set(recipe?.features ?? []);

    const framework = await projectImport(root, '@cossackframework/framework/vite-plugin');
    const { cossackSecurityPlugin } = await projectImport(root, '@cossackframework/framework/vite-security-plugin');
    const { cossackSsg } = await projectImport(root, '@cossackframework/framework/vite-ssg-plugin');
    const { mountedPackages } = await projectImport(root, '@cossackframework/framework/package-mounts');

    const parts = [];
    for (const mounted of mountedPackages(root)) {
      if (!mounted.vite) continue;
      const module = await import(pathToFileURL(mounted.vite).href);
      if (typeof module.cossackVite !== 'function') throw new Error(`[cossack] ${mounted.name}: ${mounted.vite} does not export cossackVite.`);
      parts.push(await module.cossackVite({ root, mode, command, runtime }) ?? {});
    }
    for (const part of options.parts ?? []) parts.push(await part({ root, mode, command, runtime }) ?? {});
    if (recipe?.ormOnRomeDB && !features.has('cms')) parts.push(await romedbPart(root, { runtime }));
    const partOptions = key => Object.assign({}, ...parts.map(part => part[key] ?? {}));

    const wrangler = options.configPath ? { configPath: options.configPath } : {};
    const plugins = [];
    for (const part of parts) plugins.push(...(part.setup ?? []));
    if (runtime === 'node') {
      const { cossackNode } = await projectImport(root, '@cossackframework/node-adapter/vite');
      plugins.push(cossackNode({ ...options.node }));
    }
    const tailwind = await projectImport(root, '@tailwindcss/vite', false);
    if (tailwind) plugins.push(tailwind.default());
    if (runtime === 'cloudflare') {
      const problem = cloudflarePluginProblem(root);
      if (problem) throw Object.assign(new Error(`[cossack] ${problem.message}`), { code: problem.code });
      const { cloudflare } = await projectImport(root, '@cloudflare/vite-plugin');
      const given = { ...partOptions('cloudflare'), ...options.cloudflare };
      const customizers = [...parts.map(part => part.cloudflare?.config), options.cloudflare?.config].filter(Boolean);
      const serving = command === 'serve';
      const { config: _config, ...rest } = given;
      plugins.push(cloudflare({ viteEnvironment: { name: 'ssr' }, ...rest, ...wrangler,
        ...(serving || customizers.length ? { config: (workerConfig, context) => mergeWorkerConfigs(customizers, workerConfig, context, serving) } : {}) }),
        framework.cossackBuildBudgets({ ...wrangler, ...options.budgets }));
    }
    plugins.push(cossackSecurityPlugin({ devWarning: true, ...options.security }));
    let markdownProcessor = options.markdownProcessor;
    if (!markdownProcessor && features.has('markdown')) {
      ({ processMarkdown: markdownProcessor } = await projectImport(root, '@cossackframework/framework/markdown-processor'));
    }
    const capabilities = recipe || options.pages?.capabilities ? {
      ...(recipe ? { runtime, requirements: recipe.requirements } : {}),
      ...options.pages?.capabilities,
    } : undefined;
    plugins.push(framework.cossackPages({
      ...partOptions('pages'),
      ...wrangler,
      ...(markdownProcessor ? { markdownProcessor } : {}),
      ...options.pages,
      ...(capabilities ? { capabilities } : {}),
    }));
    plugins.push(framework.cossackLang(), framework.cossackMiddlewares(), framework.cossackConfig({ ...wrangler }));
    if (features.has('workflows')) plugins.push(framework.cossackWorkflows());
    if (features.has('schedules')) plugins.push(framework.cossackSchedules());
    if (parts.some(part => part.pluginPolicy)) {
      const { cossackPluginPolicy } = await import('./plugin-policy.js');
      plugins.push(cossackPluginPolicy());
    }
    for (const part of parts) plugins.push(...(part.plugins ?? []));
    if (options.ssg !== false) plugins.push(cossackSsg({ ...wrangler, ...options.ssg }));
    plugins.push(...(options.plugins ?? []));

    const optional = ['@cossackframework/ui', '@cossackframework/solar-icons', '@cossackframework/auth', '@cossackframework/database'].filter(has);
    // List every entry. A second copy of the renderer prints repeat() as text.
    const sharedEntries = command === 'serve'
      ? ['@cossackframework/core', '@cossackframework/renderer'].flatMap(name => packageEntries(root, name)) : [];
    const base = {
      // Tailwind reloads the page when a file of unknown type changes, such as a database file.
      server: { watch: { ignored: ['**/.wrangler/**', '**/storage/**', '**/.cossack/*-pending/**'] } },
      plugins,
      build: { minify: true },
      resolve: {
        // With two copies, Vite's optimizer starts again and again and reloads the browser.
        dedupe: ['@cossackframework/core', '@cossackframework/renderer', '@cossackframework/framework',
          ...optional.filter(name => name !== '@cossackframework/database'), 'hono', 'reflect-metadata'],
        alias: { '@': path.join(root, 'src'), '~': path.join(root, 'dist/client') },
      },
      environments: {
        client: {
          build: {
            outDir: 'dist/client',
            target: 'esnext',
            manifest: true,
            rolldownOptions: {
              input: 'src/client/entry-client.ts',
              output: {
                entryFileNames: 'assets/[name].[hash].js',
                chunkFileNames: 'assets/[name].[hash].js',
                assetFileNames: 'assets/[name].[hash][extname]',
                format: 'esm',
              },
            },
          },
        },
        ssr: {
          build: {
            sourcemap: true,
            // Both builds need the same CSS target, or each one emits its own stylesheet hash.
            cssTarget: 'esnext',
            rolldownOptions: { output: { assetFileNames: 'assets/[name].[hash][extname]' } },
          },
          // Solar Icons publishes TypeScript, which Node cannot load directly.
          resolve: { noExternal: ['hono', 'css-tree', ...optional.filter(name => /\/(ui|solar-icons)$/.test(name)),
            // Node starts faster with one file than with hundreds of modules.
            // Hono middleware must use the same copy of Hono as the application, or it cannot read the route.
            ...(runtime === 'node' && command === 'build' ? [/^@cossackframework\//, /^@hono\//] : [])] },
          // A dependency that Vite finds late replaces the SSR cache under the running Worker.
          dev: { preTransformRequests: true },
          optimizeDeps: {
            include: [
              '@cossackframework/renderer > parse5',
              ...sharedEntries,
              ...optional.filter(name => name !== '@cossackframework/solar-icons'),
              ...(has('@cossackframework/ui') ? ['@cossackframework/ui/blocks'] : []),
              '@cossackframework/framework/cache',
              '@cossackframework/framework/api',
              '@cossackframework/framework/client/devtools',
              // Node bundles only the entries listed here, and two copies of Hono do not share route data.
              'hono',
              'hono/cookie',
              'hono/http-exception',
              'hono/route',
            ],
            ...(sharedEntries.length ? {} : { exclude: ['@cossackframework/core', '@cossackframework/renderer'] }),
          },
        },
      },
    };
    // `vite build --ssr` builds only the server.
    if (runtime === 'node' && command === 'build' && !isSsrBuild) {
      Object.assign(base.environments.ssr.build, { ssr: true, outDir: 'dist/server' });
      base.environments.ssr.build.rolldownOptions.input = 'src/index.ts';
      base.builder = { buildApp: async ({ build, environments }) => { 
        if (options.parallelBuild !== false) await Promise.all([build(environments.client), build(environments.ssr)]);
        else for (const environment of [environments.client, environments.ssr]) await build(environment);
      } };
    }
    let config = base;
    for (const part of parts) if (part.config) config = mergeConfig(config, part.config);
    const own = typeof options.config === 'function' ? await options.config(env) : options.config;
    return own ? mergeConfig(config, own) : config;
  };
}
