import { resolve } from 'path';
import path from 'path';
import { defineConfig } from 'vite';

const sourceRoot = resolve(import.meta.dirname, 'src');

export default defineConfig({
  // The application's Vite mode decides, so do not replace it in the library build.
  define: { 'import.meta.env.DEV': 'import.meta.env?.DEV' },
  build: {
    lib: {
      entry: {
        index: resolve(import.meta.dirname, 'src/index.ts'),
        browser: resolve(import.meta.dirname, 'src/browser.ts'),
        server: resolve(import.meta.dirname, 'src/server.ts'),
        attributes: resolve(import.meta.dirname, 'src/attributes.ts'),
        template: resolve(import.meta.dirname, 'src/template.ts'),
        diagnostics: resolve(import.meta.dirname, 'src/diagnostics.ts'),
      },
      formats: ['es'],
    },
    rolldownOptions: {
      external: [
        'parse5',
        'css-tree/parser',
        'css-tree/generator',
        'css-tree/walker',
      ],
      output: {
        // Separate modules, so that applications can drop unused exports.
        preserveModules: true,
        preserveModulesRoot: sourceRoot,
        banner: (chunk) => chunk.facadeModuleId?.startsWith(sourceRoot)
          ? `// @ts-self-types="./${path.posix.basename(chunk.fileName, '.js')}.d.ts"`
          : '',
      },
    },
  },
  test: {
    environment: 'happy-dom',
    testTimeout: 20_000, hookTimeout: 30_000,
  }
});
