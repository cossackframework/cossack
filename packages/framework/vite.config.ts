/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import path from 'path';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';
import { cossackPages, cossackLang, cossackMiddlewares, cossackConfig } from './src/vite-plugin.ts';
import { cossackSecurityPlugin } from './src/vite-security-plugin.ts';
import { cossackSsg } from './src/vite-ssg-plugin.ts';
import { processMarkdown } from './src/markdown-processor.ts';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';
import { workspaceDependencies } from './dev/workspace-dependencies.ts';
import { cossackDevTools } from './dev/devtools.ts';

const demoIconDependencies = [
  '@cossackframework/solar-icons/add-circle',
  '@cossackframework/solar-icons/alt-arrow-down',
  '@cossackframework/solar-icons/arrow-right',
  '@cossackframework/solar-icons/cart',
  '@cossackframework/solar-icons/chart',
  '@cossackframework/solar-icons/check-circle',
  '@cossackframework/solar-icons/close-circle',
  '@cossackframework/solar-icons/database',
  '@cossackframework/solar-icons/document-text',
  '@cossackframework/solar-icons/folder',
  '@cossackframework/solar-icons/eye',
  '@cossackframework/solar-icons/eye-closed',
  '@cossackframework/solar-icons/hamburger-menu',
  '@cossackframework/solar-icons/home',
  '@cossackframework/solar-icons/lock',
  '@cossackframework/solar-icons/magnifier',
  '@cossackframework/solar-icons/pen-new-square',
  '@cossackframework/solar-icons/refresh-circle',
  '@cossackframework/solar-icons/routing-2',
  '@cossackframework/solar-icons/server',
  '@cossackframework/solar-icons/settings',
  '@cossackframework/solar-icons/trash-bin-minimalistic',
  '@cossackframework/solar-icons/users-group-rounded',
  '@cossackframework/solar-icons/widget-2',
];

// The UI and the application must share one renderer, so bundle these together.
const sharedDevelopmentDependencies = [
  '@cossackframework/core',
  '@cossackframework/core/devtools',
  '@cossackframework/core/routes',
  '@cossackframework/renderer',
  '@cossackframework/ui',
  '@cossackframework/ui/blocks',
  ...demoIconDependencies,
];

const testWorkerLimit = 16;

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    ...(availableParallelism() - 1 > testWorkerLimit ? { maxWorkers: testWorkerLimit } : {}),
  },
  plugins: [
    workspaceDependencies(['@cossackframework/core', '@cossackframework/renderer', '@cossackframework/ui']
      .map(specifier => path.dirname(fileURLToPath(import.meta.resolve(specifier))))),
    tailwindcss(),
    // The Cloudflare plugin does not work with Vitest 4.
    ...(process.env.VITEST ? [] : [
      cloudflare({
        viteEnvironment: { name: 'ssr' },
      }),
    ]),
    cossackSecurityPlugin({
      devWarning: true,
    }),
    cossackPages({ markdownProcessor: processMarkdown }),
    cossackLang(),
    cossackMiddlewares(),
    cossackConfig(),
    cossackSsg(),
    ...(process.env.VITEST ? [] : [cossackDevTools()]),
  ],
  build: {
    minify: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      '~': path.resolve(import.meta.dirname, './dist/client'),
    },
  },
  environments: {
    client: {
      optimizeDeps: { include: sharedDevelopmentDependencies },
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
            codeSplitting: {
              groups: [
                {
                  test: /@cossackframework\/(core|renderer)/,
                  name: 'cossack-framework',
                },
                {
                  test: /node_modules/,
                  name: 'vendor',
                },
              ],
            },
          }
        },
      },
    },
    ssr: {
      optimizeDeps: {
        include: [
          ...sharedDevelopmentDependencies,
          '@cossackframework/renderer/server',
          'hono',
          'hono/http-exception',
          'hono/router/trie-router',
          'hono/cookie',
          'hono/cors',
          'reflect-metadata',
          '@aws-sdk/client-s3',
        ],
      },
    },
  },
});
