import { defineConfig } from 'vite'
import path from 'path'

const sourceRoot = path.resolve(__dirname, 'src');

export default defineConfig({
  // The application's Vite mode decides, so do not replace it in the library build.
  define: { 'import.meta.env.DEV': 'import.meta.env?.DEV' },
  plugins: [{
    name: 'cossack-environment-boundary',
    enforce: 'pre',
    resolveId(id, importer) {
      if (!importer || !id.startsWith('.')) return;
      const target = path.resolve(path.dirname(importer), id).replace(/\.(?:js|ts)$/, '');
      if (target === path.join(sourceRoot, 'shared/environment')) {
        // The application's build picks the server or the browser file.
        return { id: '#cossack-environment', external: true };
      }
    },
  }],
  resolve: {
    tsconfigPaths: true,
  },
  build: {
    sourcemap: true,
    lib: {
      entry: {
        index: path.resolve(__dirname, 'src/index.ts'),
        internal: path.resolve(__dirname, 'src/internal.ts'),
        'storage/index': path.resolve(__dirname, 'src/storage/index.ts'),
        'workflows/index': path.resolve(__dirname, 'src/workflows/index.ts'),
        'jobs/index': path.resolve(__dirname, 'src/jobs/index.ts'),
        'schedules/index': path.resolve(__dirname, 'src/schedules/index.ts'),
        'notifications/index': path.resolve(__dirname, 'src/notifications/index.ts'),
        'hooks/index': path.resolve(__dirname, 'src/hooks/index.ts'),
        'testing/index': path.resolve(__dirname, 'src/testing/index.ts'),
        'testing/browser': path.resolve(__dirname, 'src/testing/browser.ts'),
        input: path.resolve(__dirname, 'src/input.ts'),
        'app-model': path.resolve(__dirname, 'src/app-model.ts'),
        devtools: path.resolve(__dirname, 'src/devtools.ts'),
        'shared/server-diagnostics': path.resolve(__dirname, 'src/shared/server-diagnostics.ts'),
        'shared/static-assets': path.resolve(__dirname, 'src/shared/static-assets.ts'),
        'shared/removed-methods': path.resolve(__dirname, 'src/shared/removed-methods.ts'),
        'shared/prebundle-dependencies': path.resolve(__dirname, 'src/shared/prebundle-dependencies.ts'),
        'shared/routes': path.resolve(__dirname, 'src/shared/routes.ts'),
        'shared/transport-routes': path.resolve(__dirname, 'src/shared/transport-routes.ts'),
        'shared/environment': path.resolve(__dirname, 'src/shared/environment.ts'),
        'shared/browser-environment': path.resolve(__dirname, 'src/shared/browser-environment.ts'),
        // Types only, but strict ESM needs a `.js` file beside the declaration.
        'shared/user': path.resolve(__dirname, 'src/shared/user.ts'),
        'shared/runtime-adapter': path.resolve(__dirname, 'src/shared/runtime-adapter.ts'),
      },
      name: '@cossackframework/core',
      formats: ['es'],
    },
    outDir: 'dist',
    rolldownOptions: {
      external: [
        '@cossackframework/renderer',
        'node:async_hooks',
        /^hono(?:\/|$)/,
        'reflect-metadata',
      ],
      output: {
        preserveModules: true,
        preserveModulesRoot: sourceRoot,
        banner: (chunk) => chunk.facadeModuleId?.startsWith(sourceRoot)
          ? `// @ts-self-types="./${path.posix.basename(chunk.fileName, '.js')}.d.ts"`
          : '',
      },
    },
  },
});
