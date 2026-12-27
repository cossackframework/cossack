import type { ConfigEnv } from 'vite';
import type { ViteUserConfig } from 'vitest/config';
import type { CossackAppOptions } from './vite.js';

export interface CossackTestOptions extends Omit<CossackAppOptions, 'config' | 'ssg' | 'cloudflare' | 'node'> {
  /** Vite and Vitest options. They win over the preset. */
  config?: ViteUserConfig | ((env: ConfigEnv) => ViteUserConfig | Promise<ViteUserConfig>);
}

/** The Vitest configuration of a Cossack application: `export default cossackTest()`. */
export function cossackTest(options?: CossackTestOptions): (env: ConfigEnv) => Promise<ViteUserConfig>;
