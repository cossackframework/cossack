import { bindings, defineConfig, exports } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'cossack',
    entrypoint,
    compatibilityDate: '2026-06-06',
    compatibilityFlags: ['nodejs_compat', 'enable_request_signal'],
    assets: { runWorkerFirst: true },
    env: {
      ASSETS: bindings.assets(),
      APP_SECRET: bindings.secret(),
      APP_URL: bindings.text('https://cossack.dev'),
      APP_LOCALE: bindings.text('en'),
    },
    exports: {
      AppDurableObject: exports.durableObject({ storage: 'legacy-kv' }),
      SseDurableObject: exports.durableObject({ storage: 'sqlite' }),
    },
  },
});
