/** For work on the framework itself. `COSSACK_LOCAL=1 pnpm dev` bundles the packages in this list. */
import type { UserConfig } from 'vite';

const devConfig: UserConfig = {
  environments: {
    ssr: {
      optimizeDeps: {
        include: [
          '@cossackframework/ui',
          '@cossackframework/auth',
          '@cossackframework/database',
        ],
      },
    },
  },
};

export default devConfig;
