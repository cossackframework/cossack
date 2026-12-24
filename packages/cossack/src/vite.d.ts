import type { ConfigEnv, PluginOption, UserConfig } from 'vite';
import type { CossackPagesOptions } from '@cossackframework/framework/vite-plugin';

export interface CossackAppOptions {
  root?: string;
  /** Used when the project does not record a runtime. */
  runtime?: 'cloudflare' | 'node';
  /** Replaces the framework's Markdown processor. */
  markdownProcessor?: CossackPagesOptions['markdownProcessor'];
  /** Defaults to `wrangler.jsonc`. */
  configPath?: string;
  budgets?: Record<string, unknown>;
  /** `capabilities` is merged with the project's own. */
  pages?: CossackPagesOptions;
  security?: Record<string, unknown>;
  ssg?: Record<string, unknown> | false;
  cloudflare?: Record<string, unknown>;
  node?: Record<string, unknown>;
  /** `false` builds the browser and the server code one after the other on Node, which needs less memory. */
  parallelBuild?: boolean;
  parts?: Array<(context: { root: string; runtime: string; mode: string; command: 'build' | 'serve' }) => unknown>;
  plugins?: PluginOption[];
  /** Merged last, so it wins. */
  config?: UserConfig | ((env: ConfigEnv) => UserConfig | Promise<UserConfig>);
}

/** The Vite configuration of a Cossack application: `export default cossackApp()`. */
export function cossackApp(options?: CossackAppOptions): (env: ConfigEnv) => Promise<UserConfig>;

export function projectModule(root: string, specifier: string): string | null;
