import type { ConfigEnv, PluginOption, UserConfig } from 'vite';
import type { CossackPagesOptions } from '@cossackframework/framework/vite-plugin';

export interface CossackAppOptions {
  root?: string;
  /** Used when the project does not record a runtime. */
  runtime?: 'cloudflare' | 'node';
  /** Replaces the framework's Markdown processor. */
  markdownProcessor?: CossackPagesOptions['markdownProcessor'];
  /** `capabilities` is merged with the project's own. */
  pages?: CossackPagesOptions;
  security?: Record<string, unknown>;
  ssg?: Record<string, unknown> | false;
  /** Options of `@cloudflare/vite-plugin`. `config` gets the configuration and returns the one to use. */
  cloudflare?: Record<string, unknown>;
  node?: Record<string, unknown>;
  parts?: Array<(context: { root: string; runtime: string; mode: string; command: 'build' | 'serve' }) => unknown>;
  plugins?: PluginOption[];
  /** Merged last, so it wins. */
  config?: UserConfig | ((env: ConfigEnv) => UserConfig | Promise<UserConfig>);
}

/** The Vite configuration of a Cossack application: `export default cossackApp()`. */
export function cossackApp(options?: CossackAppOptions): (env: ConfigEnv) => Promise<UserConfig>;

export function projectModule(root: string, specifier: string): string | null;
