/// <reference types="vite/client" />

declare module 'virtual:cossack-pages' {
  interface PageModule {
    default: unknown;
  }

  type PageModuleLoader = () => Promise<PageModule>;

  interface LayoutModule {
    default: new () => import('@cossackframework/core').Cossack;
  }

  type LayoutModuleLoader = () => Promise<LayoutModule>;

  interface LoadingModule {
    default: unknown;
  }

  interface ComponentModule {
    [key: string]: unknown;
  }

  interface CossackPagesRegistry {
    pages: Record<string, PageModule | PageModuleLoader>;
    layouts: Record<string, LayoutModule | LayoutModuleLoader>;
    loadings: Record<string, LoadingModule | undefined>;
    components: Record<string, ComponentModule>;
    owners?: Record<string, string>;
    sources?: Record<string, string>;
    handlers?: string[];
    /** In development a page loads on first use. Unknown keys are ignored. */
    load?: (keys: readonly (string | undefined)[]) => Promise<void>;
  }

  const registry: CossackPagesRegistry;
  export default registry;
}

declare module 'virtual:cossack-ssg' {
  export { collectSsgRoutes, renderSsgPage, getStaticParams, filePathToRoutePath } from './ssg-renderer';
  export { generateSitemap } from './sitemap-generator';
}

declare module 'virtual:cossack-lang' {
  type TranslationCatalog = Record<string, string>;

  type CatalogLoader = () => Promise<{ default: TranslationCatalog } | TranslationCatalog>;

  export const defaultLocale: string;
  export const supportedLocales: string[];
  export const catalogs: Record<string, CatalogLoader>;
  export function loadCatalog(locale: string): Promise<TranslationCatalog | undefined>;
}

declare module 'virtual:cossack-middlewares' {
  import type { MiddlewareHandler } from 'hono';
  const middlewares: MiddlewareHandler[];
  export default middlewares;
}

declare module 'virtual:cossack-config' {
  import type { ConfigFactory } from './config';
  const configs: Record<string, ConfigFactory>;
  export const requirements: import('./config-requirements').ConfigRequirementCollection;
  export const environment: string | null;
  export default configs;
}

declare module 'virtual:cossack-page-files' {
  const files: readonly string[];
  export default files;
}

declare module 'virtual:cossack-plugins' {
  const plugins: readonly import('./plugin-registry').PluginRegistration[];
  export { plugins };
  export default plugins;
}

declare module 'virtual:cossack-realtime-components' {
  interface CossackRealtimeComponentRegistry {
    components: Record<string, new () => import('@cossackframework/core').Cossack>;
  }
  const registry: CossackRealtimeComponentRegistry;
  export default registry;
}

declare module 'tsx/esm/api' {
  export function tsImport(name: string, defaultCase?: unknown): Promise<Record<string, unknown>>;
}

declare const __: typeof import('@cossackframework/core')['__'];
declare function setLocale(locale: string): Promise<void>;
declare function getLocale(): string;
declare function isLocale(locale: string): boolean;
