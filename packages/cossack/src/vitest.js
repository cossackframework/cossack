import { fileURLToPath } from 'node:url';
import { cossackApp } from './vite.js';

const file = name => fileURLToPath(new URL(`./testing/${name}`, import.meta.url));

/** The Vitest configuration of a Cossack application: `export default cossackTest()`. */
export function cossackTest({ config, ...options } = {}) {
  return cossackApp({
    ...options, testing: true, ssg: false,
    config: async env => {
      const { mergeConfig } = await import('vite');
      const own = typeof config === 'function' ? await config(env) : config ?? {};
      return mergeConfig({
        resolve: { dedupe: ['@cossackframework/database', 'vitest'], alias: { 'cloudflare:workers': file('cloudflare-workers.js') } },
        test: {
          environment: 'node',
          include: ['src/**/*.test.ts', 'src/**/*.spec.ts'],
          // The first test builds the application, which is slow on a busy computer.
          testTimeout: 30_000,
          setupFiles: [file('setup.js')],
          // The packages import virtual modules of the Vite plugins, and the tests must share one copy of them.
          server: { deps: { inline: [/[\\/]@cossackframework[\\/]/, /[\\/]packages[\\/][\w-]+[\\/](?:dist|src|app)[\\/]/, /[\\/]cossack[\\/]src[\\/]testing[\\/]/, /[\\/]hono[\\/]/] } },
        },
      }, own);
    },
  });
}
