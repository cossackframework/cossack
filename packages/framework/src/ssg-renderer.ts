import { logRuntimeFailure } from '@cossackframework/core/server-diagnostics';
import type { ConfigRequirementCollection } from './config-requirements.js';
import './i18n-globals.js';
import './config-globals.js';
import { getModuleDefault } from './module-default.js';
import * as fs from 'fs';
import * as path from 'path';
import { Cossack, Page, PageOptions } from '@cossackframework/core';
import { __lockedStateKeys, __ServerRenderPass, createInstance, createRootServiceScope } from '@cossackframework/core/internal';
import { html } from '@cossackframework/renderer';
import { collectComponentStyles, type ComponentStyle } from '@cossackframework/renderer/server';
import { getLocale, getSupportedLocales, getDefaultLocale } from '@cossackframework/core';
import { getLocaleCatalog, DEFAULT_LOCALE } from '@cossackframework/core/internal';
import { renderRoot, TemplateHelpers } from './root.js';
import { runWithConfig, prepareConfigStore, type ConfigFactory } from './config.js';
import { ensureLocaleAlsWired, runWithLocale } from './i18n-context.js';
import type { MiddlewareHandler } from 'hono';
import { runPublicSsgRequest } from './ssg-request.js';
import { resolveSseScopeKey } from './transports/sse.js';
import { createServiceScopeChain } from './service-scope-chain.js';

export interface SsgLocaleInput {
    catalogs: Record<string, Record<string, string>>;
    defaultLocale?: string;
}

export type { PageOptions, SsgOptions } from '@cossackframework/core';

export type HtmlTemplate = string | ((helpers: TemplateHelpers) => string);

interface LayoutModule {
  default: new (...args: any[]) => Cossack;
}

import type { SsgRoute } from './sitemap-generator.js';

/** Do not import the demo App here: its decorators need browser globals. */
@Page({ transport: 'http' })
class SsgFallbackApp extends Cossack {
  render() {
    return html`${this.children}`;
  }
}

function requirePage(instance: Cossack, routePath: string): void {
  if (!instance.__cossack_response) return;
  throw new Error(`[Cossack SSG] ${instance.constructor.name} answers ${routePath} with a redirect or a response. A static page needs HTML. Remove ssg from the page, or do not redirect in init().`);
}

export { filePathToRoutePath, getModulePreloads } from './route-ids.js';
import { filePathToRoutePath, getModulePreloads, resolvePageRouteFiles, resolveLayoutPaths, resolveStaticRoutePath } from './route-ids.js';

function ssgLocaleStore(catalogs: Record<string, Record<string, string>>, requestedDefault?: string) {
    const locales = Object.keys(catalogs);
    const requested = requestedDefault || DEFAULT_LOCALE;
    const locale = locales.includes(requested) ? requested : locales[0] || DEFAULT_LOCALE;
    return { locale, messages: catalogs[locale] ?? {}, defaultLocale: locale, catalogs };
}

function rendersPerRequest(layout: unknown): boolean {
  const component = layout ? getModuleDefault(layout as Record<string, unknown>) : undefined;
  const ssg = component ? (Reflect.getMetadata('page:options', component) as PageOptions | undefined)?.ssg : undefined;
  return ssg === false || (typeof ssg === 'object' && ssg.enabled === false);
}

export function collectSsgRoutes(pages: Record<string, unknown>, layouts: Record<string, LayoutModule>, owners: Readonly<Record<string, string>> = {}): SsgRoute[] {
  const routes: SsgRoute[] = [];
  const layoutKeys = Object.keys(layouts);

  for (const path of resolvePageRouteFiles(Object.keys(pages))) {
    const module = pages[path] as any;

    if (path.includes('/src/pages/api/')) continue;
    if (owners[path] !== undefined) continue;
    if (resolveLayoutPaths(path, layoutKeys, owners).some(layout => rendersPerRequest(layouts[layout]))) continue;

    if (path.endsWith('/404/index.ts') || path.endsWith('/error/index.ts')) continue;

    const mainExport = getModuleDefault(module);

    if (mainExport && typeof mainExport === 'function' && mainExport.prototype instanceof Cossack) {
      const PageComponent = mainExport as new () => Cossack;
      const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', PageComponent);

      if (pageOptions?.ssg && (typeof pageOptions.ssg !== 'object' || pageOptions.ssg.enabled !== false)) {
        const routePath = filePathToRoutePath(path);
        routes.push({
          routePath,
          filePath: path,
          component: PageComponent,
          pageOptions,
          ...(/\.mdx?$/.test(path) && (PageComponent as any).markdownFrontmatter ? { frontmatter: (PageComponent as any).markdownFrontmatter } : {}),
        });
      }
    }
  }

  return routes;
}

export async function renderSsgPage(
  PageComponent: new (...args: any[]) => Cossack,
  routePath: string,
  staticParams?: Record<string, string>,
  layouts: Record<string, LayoutModule> = {},
  baseUrl: string = 'https://example.com',
  AppComponent?: new (...args: any[]) => any,
  htmlTemplate?: HtmlTemplate,
  pageFilePath?: string,
  componentRouteId?: string,
  configFactories?: Record<string, ConfigFactory>,
  localeInput?: SsgLocaleInput,
  filePathToId: Record<string, string> = {},
  requestMiddlewares: readonly MiddlewareHandler[] = [],
  configRequirements: ConfigRequirementCollection = {},
): Promise<string> {
  const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', PageComponent);

  const sourcePath = pageFilePath ?? `/src/pages${routePath}/index.ts`;
  const layoutPaths = resolveLayoutPaths(sourcePath, Object.keys(layouts));
  const routeMiddlewares = [
    ...layoutPaths.flatMap(layoutPath =>
      (Reflect.getMetadata('page:options', layouts[layoutPath].default) as PageOptions | undefined)?.middlewares ?? []),
    ...(pageOptions?.middlewares ?? []),
  ];

  const envBindings: Record<string, unknown> = { APP_URL: baseUrl };
  const configStore = prepareConfigStore(configFactories ?? {}, envBindings, { requirements: configRequirements, context: { runtime: 'ssg' } });

  const configLocale = (configStore.config.app as Record<string, unknown> | undefined)?.locale;
  const contentLocale = /\.mdx?$/.test(sourcePath) ? (PageComponent as any).markdownFrontmatter?.locale : undefined;
  const localeStore = ssgLocaleStore(localeInput?.catalogs ?? {},
    typeof configLocale === 'string' ? configLocale : localeInput?.defaultLocale);
  if (contentLocale) {
    const catalogs = localeInput?.catalogs ?? {};
    const active = Object.keys(catalogs).find(locale => locale.toLowerCase() === contentLocale.toLowerCase());
    if (Object.keys(catalogs).length && !active) throw Object.assign(new Error('Markdown locale has no application catalog.'), { code: 'COSSACK_MARKDOWN_LOCALE_UNAVAILABLE' });
    localeStore.locale = active ?? contentLocale;
    localeStore.messages = catalogs[localeStore.locale] ?? {};
  }
  ensureLocaleAlsWired();

  return runWithConfig(configStore, () => runWithLocale(localeStore, () => runPublicSsgRequest({
    routePath: resolveStaticRoutePath(routePath, staticParams ?? {}), pageFilePath: sourcePath,
    baseUrl, env: envBindings, middlewares: requestMiddlewares, routeMiddlewares,
  }, async (context) => {
    const render = async () => {
    const requestServiceScope = createRootServiceScope();
    requestServiceScope.bindRequest({ context, env: envBindings });
    const renderInstances: Cossack[] = [];
    let renderFailed = false;
    let renderError: unknown;
    try {
      const scopeKey = await resolveSseScopeKey(context, pageOptions);

      if (!AppComponent) {
        console.warn(
          '[cossack/ssg] No AppComponent was passed to renderSsgPage(); falling back to a minimal server-safe App. ' +
            'Pass your App (e.g. via `cossack build` or renderSsgPage(..., App)) so your head()/title are applied.',
        );
      }
      const appInstance = createInstance(AppComponent ?? SsgFallbackApp, { serviceScope: requestServiceScope }) as Cossack;
      renderInstances.push(appInstance);
      await appInstance.bootstrap({ context, env: envBindings, page: context.req.path });
      requirePage(appInstance, routePath);

      const layoutInstances: Cossack[] = [];
      const layoutStates: Record<string, any> = {};
      const { scope: activeServiceScope } = await createServiceScopeChain({
        componentPath: sourcePath, layouts, routePathToIdMap: new Map(Object.entries(filePathToId)), scopeKey,
        facilities: { context, env: envBindings }, root: requestServiceScope,
        onLayout: async ({ path: layoutPath, component: LComp, scope: layoutServiceScope }) => {
          const lInst = createInstance(LComp, { serviceScope: layoutServiceScope, ownsServiceScope: true });
          renderInstances.push(lInst);
          await lInst.bootstrap({ context, env: envBindings, page: context.req.path });
          requirePage(lInst, routePath);
          layoutInstances.push(lInst);
          layoutStates[layoutPath] = lInst.getInitialState();
        },
      });

      const pageInstance = createInstance(PageComponent, { serviceScope: activeServiceScope });
      renderInstances.push(pageInstance);

      const initialState =
        staticParams && Object.keys(staticParams).length > 0
          ? { public: staticParams, internal: {}, children: {} }
          : undefined;

      await pageInstance.bootstrap({
        context,
        env: envBindings,
        page: context.req.path,
        initialState,
      });
      requirePage(pageInstance, routePath);

      let body: any;
      let finalHtml = '';
      let componentStyles: ComponentStyle[] = [];
      const renderPass = new __ServerRenderPass([pageInstance, ...layoutInstances, appInstance]);
      for (let pass = 0; pass < 10; pass++) {
        renderPass.run(() => {
          body = (pageInstance as any)._getWrappedTemplate();
          for (let i = layoutInstances.length - 1; i >= 0; i--) {
            layoutInstances[i].children = body;
            body = layoutInstances[i]._getWrappedTemplate();
          }
          appInstance.children = body;
          ({ result: finalHtml, styles: componentStyles } = collectComponentStyles(() => appInstance._render()));
        });
        const pending = renderPass.pending();
        if (!pending.length) break;
        if (pass === 9) throw new Error('[Cossack server$] SSG resources did not stabilize after 10 render passes.');
        await Promise.all(pending);
      }
      layoutPaths.forEach((layoutPath, index) => {
        layoutStates[layoutPath] = layoutInstances[index].getInitialState();
      });

      let headTags = Cossack.composeHead(pageInstance, layoutInstances, appInstance);
      const contentMetadata = /\.mdx?$/.test(sourcePath) ? (PageComponent as any).markdownFrontmatter : undefined;
      if (contentMetadata) {
        const canonical = new URL(contentMetadata.canonical ?? filePathToRoutePath(sourcePath), baseUrl).href;
        headTags = headTags.filter(tag => !(tag.tag === 'link' && tag.attributes?.rel === 'canonical'));
        headTags.push({ tag: 'link', attributes: { rel: 'canonical', href: canonical } });
      }

      for (const instance of [pageInstance, ...layoutInstances, appInstance]) {
        const [field] = pageOptions?.hydrate === false ? [] : __lockedStateKeys(instance);
        if (field) throw new Error(`[Cossack SSG] ${instance.constructor.name}.${field} is locked state, which a static page cannot have. Remove ssg from ${routePath}, or keep the value on the server.`);
      }

      // The client finds the page module by route pattern, so do not send the real URL.
      const pageInitialState = pageInstance.getInitialState();

      const finalInitialState = {
        ...pageInitialState,
        routePath: pageFilePath ? filePathToRoutePath(pageFilePath) : routePath,
        componentRouteId: componentRouteId ?? routePath,
        appRouteId: 'cossack_app',
        pathname: context.req.path,
        channels: pageOptions?.channels || ['global'],
        transport: pageOptions?.transport || 'http',
        scopeKey,
        _app_state: appInstance.getInitialState(),
        _layout_stack: layoutPaths.map((layoutPath) => ({
          path: layoutPath,
          state: layoutStates[layoutPath],
          componentRouteId: filePathToId[layoutPath],
        })),
      };

      const manifest = readManifestFile();
      const modulePreloads = getModulePreloads(manifest, pageFilePath ?? '', layoutPaths);

      const supported = getSupportedLocales();
      const activeLocale = getLocale();
      const langHydration =
        supported.length > 0
          ? {
              locale: activeLocale,
              messages: getLocaleCatalog(activeLocale) || {},
              ...(getDefaultLocale() !== activeLocale
                ? {
                    defaultLocale: getDefaultLocale(),
                    defaultMessages: getLocaleCatalog(getDefaultLocale()) || {},
                  }
                : {}),
            }
          : undefined;

      const localePreloadEntry = manifest[`src/lang/${activeLocale}.json`];
      const localePreloadHref =
        localePreloadEntry?.file && activeLocale !== getDefaultLocale()
          ? `/${localePreloadEntry.file}`
          : undefined;

      const html = renderRoot({
        body: finalHtml,
        hydrate: pageOptions?.hydrate,
        initialState: {
          ...finalInitialState,
          ...(langHydration ? { __cossackLang: langHydration } : {}),
        },
        manifest,
        headTags,
        componentStyles,
        modulePreloads,
        htmlTemplate,
        lang: activeLocale,
        localePreloadHref,
      });

      return html;
    } catch (error) {
      renderFailed = true;
      renderError = error;
      throw error;
    } finally {
      const errors: unknown[] = [];
      for (const instance of renderInstances.reverse()) {
        try { await instance.destroyAsync(); } catch (error) { errors.push(error); logRuntimeFailure({ runtime: 'node', component: 'ssg-renderer' }, 'component-cleanup', 'COSSACK_COMPONENT_CLEANUP_FAILED', error); }
      }
      try { await requestServiceScope.disposeAsync(); } catch (error) { errors.push(error); logRuntimeFailure({ runtime: 'node', component: 'ssg-renderer' }, 'service-cleanup', 'COSSACK_SERVICE_CLEANUP_FAILED', error); }
      if (errors.length) {
        throw new AggregateError(renderFailed ? [renderError, ...errors] : errors,
          `[cossack/ssg] Static rendering failed during ${renderFailed ? 'rendering and cleanup' : 'cleanup'}.`,
          renderFailed ? { cause: renderError } : undefined);
      }
    }
    };
    return contentLocale ? runWithLocale(localeStore, render) : render();
  })));
}

function readManifestFile(): Record<string, any> {
  try {
    const manifestPath = path.join(import.meta.env.COSSACK_SSG_CLIENT ?? path.join(process.cwd(), 'dist/client'), '.vite/manifest.json');
    const manifestContent = fs.readFileSync(manifestPath, 'utf-8');
    return JSON.parse(manifestContent);
  } catch (e) {
    logRuntimeFailure({ runtime: 'node', component: 'ssg-manifest' }, 'initialization', 'COSSACK_RUNTIME_FAILED', e);
    return {};
  }
}

export async function getStaticParams(pageOptions: PageOptions): Promise<Record<string, string>[]> {
  if (typeof pageOptions.ssg === 'object' && pageOptions.ssg.generateStaticParams) {
    return await pageOptions.ssg.generateStaticParams();
  }
  return [{}];
}
