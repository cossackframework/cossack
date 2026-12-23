import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        'blocks/index': resolve(__dirname, 'src/blocks/index.ts'),
      },
      formats: ['es'],
    },
    rolldownOptions: {
      external: [
        '@cossackframework/core',
        '@cossackframework/renderer',
        /^@cossackframework\/solar-icons(?:\/|$)/,
        'codemirror',
        /^@codemirror\//,
        /^@lezer\//,
      ],
      output: {
        // With one output file, bundlers keep every component, so keep one file for each.
        preserveModules: true,
        preserveModulesRoot: resolve(__dirname, 'src'),
      },
    },
  },
});
