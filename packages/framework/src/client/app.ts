import { captureNavigationFocus } from './navigation-focus.js';
import { createNavigationTrace, emitNavigationDiagnostic, type NavigationTrace } from './navigation-diagnostics.js';
import { NavigationOwner } from './navigation-owner.js';
import { SharedPageRequests } from './shared-page-requests.js';
import { notifyComponents } from './notify-components.js';
import { getModuleDefault } from '../module-default.js';
import { Cossack, supportsViewTransitions, supportsViewTransitionTypes, type NavigateOptions, type NavigateResult, type NavigationScrollBehavior } from '@cossackframework/core';
import {
    __parseWire, applyNavigationScroll, createNavigationHistoryState, createInstance, createLayoutServiceScope, createRootServiceScope,
    getNavigationHistoryLocation, navigationHistoryStateAt, enableClientNavigation, finishHydration, LifecyclePhase, saveCurrentScrollPosition, startHydration,
    type NavigationHistoryLocation, __isClientOutdated, __reportClientBuild,
} from '@cossackframework/core/internal';
import { registerLocale, getDefaultLocale, getLocale } from '@cossackframework/core';
import { setSupportedLocales, setDefaultLocale, setLocaleLoader, __hydrateLocale } from '@cossackframework/core/internal';
import { CossackElement, LiveSlot, captureRenderDrafts } from '@cossackframework/renderer';
import { classifyRoute, computeRouteIds, createRouteMatcher, filePathToHttpRoute, filePathToRoutePath, resolvePageRouteFiles } from '../route-ids.js';
import { NAVIGATION_CONTENT_TYPE, NAVIGATION_HEADER, type NavigationPage } from '../navigation-page.js';
import registry from 'virtual:cossack-pages';
import { supportedLocales, defaultLocale, loadCatalog } from 'virtual:cossack-lang';
import '../i18n-globals.js';

const { pages, layouts, loadings } = registry;
const { routeIdMap } = computeRouteIds(Object.keys(pages), Object.keys(layouts));
const handlerRoutes = new Set(registry.handlers ?? []);
const matchRoute = handlerRoutes.size ? createRouteMatcher(Object.keys(pages)) : () => null;

function isHandlerUrl(url: string): boolean {
  if (!handlerRoutes.size) return false;
  const target = new URL(url, window.location.href);
  if (target.origin !== window.location.origin) return false;
  const route = matchRoute(target.pathname);
  return route !== null && handlerRoutes.has(route);
}

const routeToFilePath = new Map<string, string>();
for (const filePath of resolvePageRouteFiles(Object.keys(pages))) {
    const kind = classifyRoute(filePathToHttpRoute(filePath));
    if (kind === '404' || kind === 'error') continue;
    const routePath = filePathToRoutePath(filePath);
    routeToFilePath.set(routePath, filePath);
}

declare global {
  interface Window {
    __INITIAL_STATE__: any;
  }
}

export interface CreateClientAppOptions {
  container: HTMLElement | string;
  AppComponent: new (...args: any[]) => any;
  /** Uses the browser's View Transitions for page changes. Default false. */
  viewTransitions?: boolean;
  progressBar?: boolean;
  navigation?: {
    /** `auto` scrolls to the top or fragment, and restores the position on back and forward. */
    scroll?: NavigationScrollBehavior;
  };
}

const PAGE_CACHE_MAX = 20;
type CachedPage = { state: any; lang?: string; url: string };
const pageCache = new Map<string, CachedPage>();
let pageCacheEpoch = 0;

function pageCacheKey(url: string): string {
  const parsed = new URL(url, window.location.href);
  return parsed.pathname + parsed.search;
}

function invalidatePageCache() {
  const entries = pageCache.size;
  pageCache.clear();
  inFlightPages.clear();
  pageCacheEpoch++;
  emitNavigationDiagnostic(null, { phase: 'invalidate', entries });
}

if (typeof globalThis !== 'undefined') {
  (globalThis as { __cossack_invalidatePageCache?: () => void }).__cossack_invalidatePageCache =
    invalidatePageCache;
}

let progressBar: HTMLDivElement | null = null;

function setProgress(percent: number) {
  const bar = progressBar;
  if (!bar) return;
  bar.style.opacity = percent > 0 && percent < 100 ? '1' : bar.style.opacity;
  bar.style.width = percent + '%';
  if (percent >= 100) {
    setTimeout(() => {
      bar.style.opacity = '0';
      setTimeout(() => { bar.style.width = '0%'; }, 400);
    }, 200);
  }
}

function readStateElement(doc: Document) {
  const text = doc.getElementById('cossack-state')?.textContent;
  if (!text) return null;
  try { return __parseWire(text); }
  catch (e) {
    console.error('Failed to parse state JSON', e);
    return null;
  }
}

function parseStateFromHTML(html: string) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const state = readStateElement(doc);
  if (state) return {
    state,
    build: doc.getElementById('cossack-state')?.dataset.build,
    lang: doc.documentElement.getAttribute('lang') ?? '',
    modulePreloads: Array.from(
      doc.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"][href]')
    ).map((link) => link.href),
  };
  return null;
}

/** Preload hints in a fetched document do nothing, so copy them to the live one. */
function preloadPageModules(urls: readonly string[]): void {
  for (const url of urls) {
    const href = new URL(url, window.location.href).href;
    const alreadyPreloaded = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"][href]')
    ).some((link) => link.href === href);
    if (alreadyPreloaded) continue;

    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = href;
    link.dataset.cossackPrefetch = '';
    document.head.appendChild(link);
  }
}

const inFlightPages = new SharedPageRequests<CachedPage>();

/** The server runs a newer client, so the next page needs a full load. */
class OutdatedClientError extends Error {
  constructor(readonly url: string) { super(`A new version serves ${url}`); }
}

class NotAPageError extends Error {
  constructor(readonly url: string) { super(`Not a page: ${url}`); }
}

function applyPageLocale(langState: { locale?: string; messages?: Record<string, string>; defaultLocale?: string; defaultMessages?: Record<string, string> } | undefined, lang: string) {
  if (langState && typeof langState === 'object' && langState.locale) {
    if (langState.defaultMessages && langState.defaultLocale) registerLocale(langState.defaultLocale, langState.defaultMessages);
    if (langState.locale !== getLocale() || langState.messages) __hydrateLocale(langState.locale, langState.messages);
  } else if (lang && lang !== getLocale()) {
    __hydrateLocale(lang);
  }
  if (lang && document.documentElement.lang !== lang) document.documentElement.lang = lang;
}

async function fetchPage(url: string, signal?: AbortSignal, trace: NavigationTrace = event => emitNavigationDiagnostic(null, event)) {
  signal?.throwIfAborted();
  const key = pageCacheKey(url);
  const cached = pageCache.get(key);
  if (cached) {
    trace({ phase: 'cache', decision: 'hit' });
    pageCache.delete(key);
    pageCache.set(key, cached);
    return cached;
  }
  trace({ phase: 'cache', decision: inFlightPages.has(key) ? 'shared' : 'miss' });
  const requestEpoch = pageCacheEpoch;
  return inFlightPages.read(key, async requestSignal => {
    const response = await fetch(key, { signal: requestSignal, headers: { [NAVIGATION_HEADER]: '1' } });
    requestSignal.throwIfAborted();
    const text = await response.text();
    requestSignal.throwIfAborted();
    // Static files and caches answer with the whole document.
    const parsed = response.headers.get('Content-Type')?.startsWith(NAVIGATION_CONTENT_TYPE)
      ? __parseWire(text) as NavigationPage : parseStateFromHTML(text);
    __reportClientBuild(parsed?.build);
    const boundary = parsed?.state?._cossackBoundary;
    const source = routeIdMap.get(parsed?.state?.componentRouteId);
    const expectedKind = response.status === 404 ? '404' : 'error';
    const validBoundary = Boolean(boundary && boundary.type === expectedKind && boundary.source === source &&
      source && pages[source] && classifyRoute(filePathToHttpRoute(source)) === expectedKind);
    if (!response.ok && !validBoundary) throw new Error(`Failed to load page: ${response.status} ${response.statusText}`);

    if (parsed) {
      const data = { state: parsed.state, lang: parsed.lang, url: response.url || new URL(key, window.location.href).href };
      preloadPageModules(parsed.modulePreloads);
      // An action can clear the cache during this fetch, so do not store the old page.
      if (!response.ok || requestEpoch !== pageCacheEpoch) return data;
      pageCache.set(key, data);
      if (pageCache.size > PAGE_CACHE_MAX) {
        const oldest = pageCache.keys().next().value;
        if (oldest !== undefined) pageCache.delete(oldest);
      }
      return data;
    }

    if (response.ok) throw new NotAPageError(response.url || new URL(key, window.location.href).href);
    throw new Error('Failed to load page state');
  }, signal);
}

export async function createClientApp({
  container,
  AppComponent,
  viewTransitions: viewTransitionsEnabled = false,
  progressBar: progressBarEnabled = false,
  navigation: { scroll: defaultScrollBehavior = 'auto' } = {},
}: CreateClientAppOptions) {
  const containerEl =
    typeof container === 'string'
      ? document.querySelector(container)
      : container;

  if (!containerEl) {
    console.error('Could not find root container');
    return;
  }

  window.__INITIAL_STATE__ ??= readStateElement(document) ?? undefined;

  window.history.scrollRestoration = 'manual';
  let committedHistory: NavigationHistoryLocation = { group: crypto.getRandomValues(new Uint32Array(4)).join('-'), position: 0 };
  window.history.replaceState(navigationHistoryStateAt(window.history.state, committedHistory), '', window.location.href);
  saveCurrentScrollPosition();
  let scrollSaveFrame: number | undefined;
  window.addEventListener('scroll', () => {
    if (scrollSaveFrame !== undefined) return;
    scrollSaveFrame = window.requestAnimationFrame(() => {
      scrollSaveFrame = undefined;
      // On back and forward, the browser is on the new history entry before its page shows.
      const entry = getNavigationHistoryLocation(window.history.state);
      if (entry && (entry.group !== committedHistory.group || entry.position !== committedHistory.position)) return;
      saveCurrentScrollPosition();
    });
  }, { passive: true });

  if (!window.__INITIAL_STATE__?._cossackBoundary) pageCache.set(pageCacheKey(window.location.href), {
    // Hydration changes this object in place.
    state: structuredClone(window.__INITIAL_STATE__),
    lang: document.documentElement.lang,
    url: new URL(pageCacheKey(window.location.href), window.location.href).href,
  });

  setSupportedLocales(supportedLocales);
  setLocaleLoader(async (locale) => (await loadCatalog(locale)) || {});

  const langState = (window as any).__INITIAL_STATE__?.__cossackLang;
  if (langState && typeof langState === 'object') {
    const effectiveDefault =
      langState.defaultLocale ||
      supportedLocales[0] ||
      defaultLocale ||
      getDefaultLocale();
    setDefaultLocale(effectiveDefault);
    if (langState.defaultMessages && langState.defaultLocale) {
      registerLocale(langState.defaultLocale, langState.defaultMessages);
    }
    __hydrateLocale(langState.locale, langState.messages);
  } else {
    const effectiveDefault =
      supportedLocales.includes(defaultLocale)
        ? defaultLocale
        : supportedLocales[0] || defaultLocale || getDefaultLocale();
    setDefaultLocale(effectiveDefault);
    if (supportedLocales.length > 0) {
      const msgs = await loadCatalog(effectiveDefault);
      if (msgs) __hydrateLocale(effectiveDefault, msgs);
    }
  }

  window.addEventListener('localechange', ((e: CustomEvent) => {
    if (e.detail?.locale) document.documentElement.lang = e.detail.locale;
  }) as EventListener);

  if (progressBarEnabled && !progressBar) {
    const style = document.createElement('style');
    style.textContent = `
      #cossack-progress {
        position: fixed; top: 0; left: 0; width: 0%; height: 2px;
        background: #3b82f6; z-index: 9999;
        transition: width 0.3s ease, opacity 0.4s ease;
        pointer-events: none; opacity: 0;
      }
    `;
    document.head.appendChild(style);
    progressBar = document.createElement('div');
    progressBar.id = 'cossack-progress';
    document.body.appendChild(progressBar);
  }

  // Needed without `viewTransitions` too: a component can call startViewTransition().
  if (!document.getElementById('cossack-view-transitions-reduced-motion')) {
    const reducedMotionStyle = document.createElement('style');
    reducedMotionStyle.id = 'cossack-view-transitions-reduced-motion';
    reducedMotionStyle.textContent = `
      @media (prefers-reduced-motion: reduce) {
        ::view-transition-old(*),
        ::view-transition-new(*),
        ::view-transition-group(*) {
          animation-duration: 0s !important;
          animation-delay: 0s !important;
        }
      }
    `;
    document.head.appendChild(reducedMotionStyle);
  }

  let clientServiceRoot = createRootServiceScope();
  let appInstance = createInstance(AppComponent, { serviceScope: clientServiceRoot });
  const rootListeners = new WeakMap<Cossack, () => void>();
  const attachRoot = (instance: Cossack, hydrate = false) => {
    if (instance._frameworkAttachRenderRoot) {
      rootListeners.set(instance, instance._frameworkAttachRenderRoot(containerEl as HTMLElement, () => appInstance === instance, hydrate));
    } else instance.mount(containerEl as HTMLElement, hydrate);
  };
  const releaseRootScope = (scope: ReturnType<typeof createRootServiceScope>, instances: Cossack[]) => {
    void Promise.allSettled(instances.map(instance => Promise.resolve().then(() => instance.destroyAsync?.())))
      .then(() => scope.disposeAsync()).catch(error => console.error('Navigation root cleanup failed:', error));
  };
  
  let currentPage: Cossack | null = null;
  let currentLayoutInstances: Cossack[] = [];
  let isDisplayingLoadingState = false;
  let loadingPage: Cossack | undefined;
  let currentPageFile: string | undefined;
  let currentPageUrl: string | undefined;
  let currentPageState: any;
  let committedUrl = window.location.href;
  let publication: object | undefined;
  const ownershipKey = (state: any) => JSON.stringify([
    state?.user ?? null, state?.runtime ?? null,
    state?.transport ?? 'http', state?.scopeKey ?? null, state?.realtimeTarget ?? null,
  ]);
  const layoutOwnership = new WeakMap<Cossack, string>();
  const layoutOwnershipKey = (state: any, pageState: any, Component: Function) => ownershipKey({
    user: pageState?.user, runtime: pageState?.runtime,
    scopeKey: state?.realtime ? null : pageState?.scopeKey,
    transport: state?.transport ?? Reflect.getMetadata('page:options', Component)?.transport ?? 'http',
    realtimeTarget: state?.realtime?.target ?? state?.realtimeTarget,
  });
  const rootOwnershipKey = (state: any) => layoutOwnershipKey(state?._app_state ?? {}, state, AppComponent);
  let rootOwnership = rootOwnershipKey(window.__INITIAL_STATE__);

  /** The place of a page or a layout in the document, so that it can render without the components around it. */
  const slots = new WeakMap<Cossack, LiveSlot>();

  const composeContent = (rendered?: { instance: Cossack; template: unknown }) => {
    if (!currentPage) return null;
    const place = (instance: Cossack) => {
      const slot = slots.get(instance) ?? new LiveSlot();
      slots.set(instance, slot);
      slot.value = rendered?.instance === instance ? rendered.template : (instance as any)._getWrappedTemplate();
      return slot;
    };
    let body = place(loadingPage ?? currentPage);
    for (let i = currentLayoutInstances.length - 1; i >= 0; i--) {
       const layout = currentLayoutInstances[i];
       layout.children = body;
       body = place(layout);
    }
    return body;
  }

  const triggerAppUpdate = async (isCurrent: () => boolean = () => true, page?: { instance: Cossack; template: unknown }, hydrate = false) => {
      const expectedPublication = publication;
      const allowed = () => publication === expectedPublication && isCurrent();
      if (!allowed()) return false;
      let rendered: boolean;
      if (appInstance._frameworkRenderNavigation) {
        appInstance.children = composeContent(page);
        // An error in one component is logged on the first load, and the rest of the app still starts.
        rendered = await (hydrate ? appInstance.requestUpdate() : appInstance._frameworkRenderNavigation(allowed));
      } else {
        await appInstance.updateComplete;
        if (!allowed()) return false;
        appInstance.children = composeContent(page);
        rendered = await appInstance.requestUpdate();
      }
      if (allowed()) syncHead();
      return rendered;
  };

  let _lastHeadTagsJson: string | undefined;

  const syncHead = () => {
    if (!currentPage) return;
    const headTags = Cossack.composeHead(currentPage, currentLayoutInstances, appInstance);

    const serialized = JSON.stringify(headTags);
    if (serialized === _lastHeadTagsJson) return;
    _lastHeadTagsJson = serialized;
    Cossack.applyHeadTags(headTags);
  };

  appInstance.updateHead = syncHead;

  const initialAppState = window.__INITIAL_STATE__._app_state ?? window.__INITIAL_STATE__;
  await appInstance.bootstrap({
    container: containerEl as Element,
    initialState: { ...initialAppState, metadata: { ...initialAppState?.metadata, url: window.location.href } },
    user: window.__INITIAL_STATE__.user,
    skipInit: true,
    deferMount: true,
  });

  const currentLayoutsMap = new Map<string, Cossack>();

  const notifyNavigationComplete = (pathname: string) => {
    appInstance._frameworkNavigateComplete(pathname);
    for (const layout of currentLayoutInstances) {
      layout._frameworkNavigateComplete(pathname);
    }
    currentPage?._frameworkNavigateComplete(pathname);
    const notified = publication;
    void notifyComponents([appInstance, ...currentLayoutInstances, ...(currentPage ? [currentPage] : [])], pathname,
      () => publication === notified);
  };

  const prepareComponent = async (initialState: any, destination?: string, owner?: NavigationOwner, trace?: NavigationTrace) => {
    const isCurrent = () => !owner?.signal.aborted;
    const assertCurrent = () => owner?.assertCurrent();
    const destinationUrl = destination ?? initialState?.metadata?.url ?? window.location.href;
    initialState = { ...initialState, metadata: { ...initialState?.metadata, url: destinationUrl } };
    const routePath = initialState?.routePath || initialState?.componentPath;
    const layoutStack = initialState?._layout_stack || [];
    const pathname = initialState?.pathname || window.location.pathname;
    if (!routePath) throw new Error('Could not find routePath or componentPath in initial state');

    const identified = routeIdMap.get(initialState?.componentRouteId);
    const componentPath = identified && pages[identified] ? identified
      : initialState?.componentPath && pages[initialState.componentPath] ? initialState.componentPath
      : routeToFilePath.get(routePath) || routePath;

    const pageModuleLoader = pages[componentPath] as (() => Promise<any>) | undefined;
    if (!pageModuleLoader) throw new Error(`Component module loader not found for path: ${componentPath}`);
    const module = await pageModuleLoader();
    if (!module) throw new Error(`Failed to load module for path: ${componentPath}`);
    const PageComponent = getModuleDefault(module) as new () => Cossack;
    if (!PageComponent) throw new Error(`Failed to load page component for path: ${componentPath}`);
    const layoutComponents = new Map<string, new () => Cossack>();
    await Promise.all(layoutStack.map(async ({ path }: { path: string }) => {
      const entry = layouts[path];
      if (!entry) throw new Error(`Layout module loader not found for path: ${path}`);
      const loaded = typeof entry === 'function' ? await entry() : entry;
      const LayoutComponent = getModuleDefault(loaded) as new () => Cossack;
      if (!LayoutComponent) throw new Error(`Failed to load layout module for path: ${path}`);
      layoutComponents.set(path, LayoutComponent);
    }));
    assertCurrent();
    const staged = new Set<Cossack>();
    let finalized = false;
    let abandoned = false;
    let rollback: (() => void) | undefined;
    let retire: (() => void) | undefined;
    let rollbackDrafts: ReturnType<typeof captureRenderDrafts> | undefined;
    let destinationDrafts: ReturnType<typeof captureRenderDrafts> | undefined;
    let preparedRoot: ReturnType<typeof createRootServiceScope> | undefined;
    const dispose = () => {
      owner?.signal.removeEventListener('abort', dispose);
      if (finalized || abandoned) return;
      abandoned = true;
      destinationDrafts?.discard();
      for (const instance of staged) instance._frameworkRetireNavigationScope?.();
      if (rollback) rollback();
      else rollbackDrafts?.discard();
      for (const instance of [...staged].reverse()) {
        rootListeners.get(instance)?.();
        rootListeners.delete(instance);
        try { instance.destroy(); } catch (error) { console.error('Navigation cleanup failed:', error); }
      }
      if (preparedRoot) releaseRootScope(preparedRoot, [...staged]);
      staged.clear();
    };
    owner?.signal.addEventListener('abort', dispose, { once: true });
    const hookUpdates = (instance: Cossack) => {
      const active = () => currentPage === instance || currentLayoutInstances.includes(instance);
      instance.updateHead = () => { if (active()) syncHead(); };
      let output: { template: unknown } | undefined;
      let placed = false;
      if (typeof instance.addRenderListener === 'function') instance.addRenderListener(template => {
        placed = active() && !loadingPage && slots.get(instance)?.update(template) === true;
        output = placed ? undefined : { template };
      });
      const takeOutput = (): { instance: Cossack; template: unknown } | undefined => {
        const rendered = output;
        output = undefined;
        return rendered && { instance, template: rendered.template };
      };
      let composed: { update: unknown; render: Promise<boolean> } | undefined;
      const original = instance.requestUpdate.bind(instance);
      instance.requestUpdate = async (name?: string, oldValue?: unknown) => {
        if (!active() || (instance as any)._phase === LifecyclePhase.Destroyed) return false;
        output = undefined;
        placed = false;
        const update = original(name, oldValue);
        await update;
        if (!active()) return false;
        if (placed) { syncHead(); return true; }
        if (!(update instanceof Promise) || composed?.update !== update) {
          composed = { update, render: triggerAppUpdate(active, takeOutput()) };
        }
        await composed.render;
        return true;
      };
    };
    try {
      const nextRootOwnership = rootOwnershipKey(initialState);
      let nextApp = appInstance;
      if (currentPageState && rootOwnership !== nextRootOwnership) {
        preparedRoot = createRootServiceScope();
        nextApp = createInstance(AppComponent, { serviceScope: preparedRoot });
        trace?.bindComponent?.(nextApp, 'app');
        staged.add(nextApp);
        const root = nextApp;
        root.updateHead = () => { if (appInstance === root) syncHead(); };
        const appState = initialState._app_state ?? initialState;
        await root.bootstrap({ container: containerEl as HTMLElement, initialState: { ...appState,
          metadata: { ...appState?.metadata, url: destinationUrl } }, user: initialState.user, skipInit: true, stageNavigation: true });
        assertCurrent();
      }
      if (nextApp === appInstance) trace?.bindComponent?.(nextApp, 'app');
      const nextLayouts = new Map<string, Cossack>();
      const nextRoot = preparedRoot ?? clientServiceRoot;
      let activeServiceScope = nextRoot;
      for (const { path, state, componentRouteId } of layoutStack) {
        assertCurrent();
        let instance = currentLayoutsMap.get(path);
        if (instance && (instance._getServiceScope()?.parent !== activeServiceScope ||
          layoutOwnership.get(instance) !== layoutOwnershipKey(state, initialState, instance.constructor))) instance = undefined;
        if (!instance) {
          const Layout = layoutComponents.get(path)!;
          const scope = createLayoutServiceScope(activeServiceScope, Layout, {
            ownerRouteId: componentRouteId, ownerRoutePath: path,
            initialState: state?.services, scopeKey: initialState?.scopeKey,
          });
          try { instance = createInstance(Layout, { serviceScope: scope, ownsServiceScope: true }); }
          catch (error) { await scope.disposeAsync(); throw error; }
          trace?.bindComponent?.(instance, 'layout');
          staged.add(instance);
          hookUpdates(instance);
          await instance.bootstrap({ initialState: { ...state,
            metadata: { ...state?.metadata, url: destinationUrl }, componentRouteId,
            realtime: state?.realtime ?? null },
            user: initialState.user, skipInit: true, stageNavigation: true });
          assertCurrent();
          layoutOwnership.set(instance, layoutOwnershipKey(state, initialState, Layout));
        } else trace?.bindComponent?.(instance, 'layout');
        nextLayouts.set(path, instance);
        activeServiceScope = instance._getServiceScope() || activeServiceScope;
      }
      const nextPage = createInstance(PageComponent, { serviceScope: activeServiceScope });
      trace?.bindComponent?.(nextPage, 'page');
      staged.add(nextPage);
      hookUpdates(nextPage);
      await nextPage.bootstrap({ initialState, skipInit: true, stageNavigation: true });
      assertCurrent();
      nextPage.updatePath(pathname, destinationUrl);

      return {
        dispose,
        finish() {
          assertCurrent();
          finalized = true;
          owner?.signal.removeEventListener('abort', dispose);
          rollback = undefined;
          rollbackDrafts?.discard();
          retire?.();
        },
        async commit(onMutation?: (state: any) => void, hydrate = false) {
          assertCurrent();
          const samePage = currentPage && currentPageFile === componentPath && currentPageUrl &&
            currentPage.constructor === nextPage.constructor &&
            new URL(currentPageUrl, window.location.href).pathname === new URL(destinationUrl, window.location.href).pathname &&
            currentPage._getServiceScope() === activeServiceScope && ownershipKey(currentPageState) === ownershipKey(initialState);
          const restoreFocus = samePage ? captureNavigationFocus(containerEl) : undefined;
          const draft = samePage ? currentPage?._frameworkCaptureClientDraft?.() : undefined;
          if (draft) nextPage._frameworkAdoptClientDraft(draft);
          const oldPage = currentPage;
          const oldLayouts = currentLayoutInstances;
          const oldMap = new Map(currentLayoutsMap);
          const oldFile = currentPageFile;
          const oldUrl = currentPageUrl;
          const oldState = currentPageState;
          const oldInitial = window.__INITIAL_STATE__;
          const oldPublication = publication;
          const oldApp = appInstance;
          const oldRoot = clientServiceRoot;
          const oldRootOwnership = rootOwnership;
          const token = {};
          rollbackDrafts = captureRenderDrafts(containerEl);
          destinationDrafts = captureRenderDrafts(containerEl);
          const restorers = [appInstance, ...oldLayouts, ...(oldPage ? [oldPage] : [])]
            .map(instance => instance._frameworkCaptureNavigationContext?.());
          const staleLayouts = oldLayouts.filter(layout => ![...nextLayouts.values()].includes(layout));
          trace?.({ phase: 'layouts', retained: [...nextLayouts.values()].filter(layout => oldLayouts.includes(layout)).length,
            created: [...nextLayouts.values()].filter(layout => !oldLayouts.includes(layout)).length, retired: staleLayouts.length, rootReplaced: oldApp !== nextApp });
          retire = () => {
            const errors: unknown[] = [];
            const outgoing = [...(oldPage ? [oldPage] : []), ...staleLayouts, ...(oldApp !== nextApp ? [oldApp] : [])];
            for (const instance of outgoing) instance._frameworkRetireNavigationScope?.();
            for (const instance of outgoing) {
              rootListeners.get(instance)?.();
              rootListeners.delete(instance);
              try { instance.destroy(); } catch (error) { errors.push(error); }
            }
            if (oldApp !== nextApp) releaseRootScope(oldRoot, outgoing);
            if (errors.length) throw new AggregateError(errors, '[Cossack] Outgoing navigation cleanup failed.');
          };
          rollback = () => {
            if (publication !== token) return;
            publication = oldPublication;
            appInstance = oldApp;
            clientServiceRoot = oldRoot;
            rootOwnership = oldRootOwnership;
            currentPage = oldPage;
            currentLayoutInstances = oldLayouts;
            currentLayoutsMap.clear();
            for (const [path, instance] of oldMap) currentLayoutsMap.set(path, instance);
            currentPageFile = oldFile;
            currentPageUrl = oldUrl;
            currentPageState = oldState;
            window.__INITIAL_STATE__ = oldInitial;
            for (const restore of restorers) restore?.();
            appInstance.setCurrentPage(oldPage!);
            loadingPage = undefined;
            isDisplayingLoadingState = false;
            rollbackDrafts?.restore(() => publication === oldPublication);
            void triggerAppUpdate(() => publication === oldPublication)
              .then(rendered => { if (rendered !== false && publication === oldPublication) restoreFocus?.(); })
              .catch(error => console.error('Navigation recovery render failed:', error));
          };
          publication = token;
          appInstance = nextApp;
          clientServiceRoot = nextRoot;
          rootOwnership = nextRootOwnership;
          onMutation?.(initialState);
          appInstance._frameworkHydrateNavigationResources?.(initialState._app_state ?? initialState, pathname, destinationUrl, initialState.user);
          appInstance.updatePath(pathname, destinationUrl);
          assertCurrent();
          for (const { path, state } of layoutStack) {
            const instance = nextLayouts.get(path)!;
            if (!staged.has(instance)) instance._frameworkHydrateNavigationResources?.(state ?? {}, pathname, destinationUrl, initialState.user);
            instance.updatePath(pathname, destinationUrl);
            assertCurrent();
          }
          currentLayoutsMap.clear();
          for (const [path, instance] of nextLayouts) currentLayoutsMap.set(path, instance);
          currentLayoutInstances = [...nextLayouts.values()];
          currentPage = nextPage;
          currentPageFile = componentPath;
          currentPageUrl = destinationUrl;
          currentPageState = initialState;
          appInstance.setCurrentPage(nextPage);
          loadingPage = undefined;
          isDisplayingLoadingState = false;
          assertCurrent();
          for (const instance of staged) {
            assertCurrent();
            await instance._frameworkPublishNavigation?.();
          }
          assertCurrent();
          if (oldApp !== nextApp) attachRoot(nextApp);
          destinationDrafts?.restore(() => publication === token,
            samePage && oldPage ? [[oldPage, nextPage]] : []);
          // The first render of the app takes over the HTML from the server.
          if (hydrate) {
            startHydration();
            attachRoot(nextApp, true);
          }
          const rendered = await triggerAppUpdate(isCurrent, undefined, hydrate);
          assertCurrent();
          if (rendered === false) throw Object.assign(new Error('[Cossack] App declined the navigation render.'), {
            code: 'COSSACK_NAVIGATION_RENDER_SKIPPED',
          });
          restoreFocus?.();
          const sourceFile = import.meta.env.DEV ? (nextPage.constructor as any).__source?.file : undefined;
          if (import.meta.env.DEV && sourceFile) {
            void import('./devtools.js').then(({ registerDevToolsInstance }) => {
              if (currentPage === nextPage && isCurrent()) registerDevToolsInstance(sourceFile, nextPage);
            }).catch(error => console.error('DevTools registration failed:', error));
          }
        },
      };
    } catch (error) {
      dispose();
      throw error;
    }
  };

  const initial = await prepareComponent(window.__INITIAL_STATE__, window.location.href);
  await initial.commit(undefined, true);
  initial.finish();
  appInstance.isMounted = true;
  appInstance._frameworkMount();
  notifyNavigationComplete(window.location.pathname);

  const initialPublication = publication;
  void finishHydration().then(() => {
    // A navigation that is already done has sent its own event.
    if (publication !== initialPublication) return;
    (window as any).__cossackReady = true;
    document.dispatchEvent(new CustomEvent('cossack:ready', {
      bubbles: true,
      detail: { pathname: window.location.pathname, navigationType: 'initial' }
    }));
  });

  let navigationSequence = 0;
  let activeOwner: NavigationOwner | undefined;
  let commitQueue: Promise<void> = Promise.resolve();
  type QueryIntent = { url: string; isCurrent: () => boolean };
  let pendingQuery: QueryIntent | undefined;
  type HistoryMove = {
    target: NavigationHistoryLocation; url: string; confirm: boolean;
    promise: Promise<NavigateResult>; finish: (result: NavigateResult) => void;
    arrived: () => void;
  };
  let historyMove: HistoryMove | undefined;
  let latestHistory = committedHistory;
  const sameHistory = (left: NavigationHistoryLocation | undefined, right: NavigationHistoryLocation) =>
    left?.group === right.group && left.position === right.position;
  const moveHistory = (target: NavigationHistoryLocation, targetUrl: string, confirm = false): Promise<NavigateResult> => {
    const active = getNavigationHistoryLocation(window.history.state);
    const failed = () => ({ outcome: 'failed' as const, url: targetUrl,
      error: Object.assign(new Error('[Cossack] Could not restore the owned history entry.'), { code: 'COSSACK_NAVIGATION_HISTORY_RESTORE_FAILED' }) });
    if (!active || active.group !== target.group) return Promise.resolve(failed());
    if (sameHistory(active, target) && new URL(targetUrl, window.location.href).href === window.location.href) {
      return confirm ? navigate(targetUrl, true, { navigationType: 'traverse' }) : Promise.resolve({ outcome: 'completed', url: targetUrl });
    }
    historyMove?.finish({ outcome: 'superseded', url: historyMove.url });
    let resolve!: (result: NavigateResult) => void;
    const promise = new Promise<NavigateResult>(done => { resolve = done; });
    const move: HistoryMove = { target, url: new URL(targetUrl, window.location.href).href, confirm, promise,
      arrived: () => clearTimeout(timer),
      finish: result => {
        clearTimeout(timer);
        if (historyMove === move) historyMove = undefined;
        resolve(result);
      } };
    const timer = setTimeout(() => move.finish(failed()), 2000);
    historyMove = move;
    try { window.history.go(target.position - active.position); }
    catch { move.finish(failed()); }
    return promise;
  };
  const navigate = async (url: string, force = false, options?: NavigateOptions, intent?: QueryIntent): Promise<NavigateResult> => {
    if (intent && !intent.isCurrent()) return { outcome: 'canceled', url };
    if (!intent) pendingQuery = undefined;
    const trace = createNavigationTrace();
    let outcome: NavigateResult['outcome'] = 'failed';
    const settle = (result: NavigateResult) => { outcome = result.outcome; return result; };
    const seq = ++navigationSequence;
    activeOwner?.abort();
    const owner = new NavigationOwner();
    activeOwner = owner;
    let prepared: Awaited<ReturnType<typeof prepareComponent>> | undefined;
    let ownLoading: Cossack | undefined;
    const navigationType = options?.navigationType ?? (options?.history === 'replace' ? 'replace' : 'push');
    trace({ phase: 'start', navigationType });
    const requestedHistory = getNavigationHistoryLocation(window.history.state);
    let navigationCommitted = false;
    let restorationAttempted = false;

    try {
      if (!force && currentPage && !isDisplayingLoadingState) {
          const prevented = await owner.wait(currentPage._checkPreventNavigation());
          if (seq !== navigationSequence) return settle({ outcome: 'superseded', url });
          if (intent && !intent.isCurrent()) return settle({ outcome: 'canceled', url });
          if (prevented) {
              currentPage._frameworkHoldNavigation(async () => {
                  if (navigationType === 'traverse' && requestedHistory) await moveHistory(requestedHistory, url, true);
                  else await navigate(url, true, options);
              });
              if (navigationType === 'traverse') {
                restorationAttempted = true;
                const restored = await moveHistory(committedHistory, committedUrl);
                if (seq !== navigationSequence) return settle({ outcome: 'superseded', url });
                if (restored.outcome !== 'completed') throw restored.error;
              }
              await owner.wait(currentPage.requestUpdate());
              return settle({ outcome: 'canceled', url });
          }
      }

      if (navigationType !== 'traverse') {
        saveCurrentScrollPosition();
      }

      document.dispatchEvent(new CustomEvent('cossack:before-navigate', {
        bubbles: true,
        detail: {
          fromPathname: window.location.pathname,
          toPathname: url,
          navigationType,
          types: options?.types,
          scroll: options?.scroll ?? defaultScrollBehavior,
        }
      }));

      setProgress(30);

      const urlObj = new URL(url, window.location.href);
      const otherSite = /^https?:$/.test(urlObj.protocol) && urlObj.origin !== window.location.origin;
      if (otherSite || isHandlerUrl(urlObj.href)) throw new NotAPageError(urlObj.href);
      const cleanPath = urlObj.pathname.replace(/\/$/, '') || '/index';
      const potentialLoadingPath = `/src/pages${cleanPath}/loading.ts`;
      const LoadingCompClass = loadings[potentialLoadingPath] ? getModuleDefault(loadings[potentialLoadingPath]) as new () => Cossack : null;

      const queryTransition = currentPageUrl && new URL(currentPageUrl, window.location.href).pathname === urlObj.pathname;
      if (LoadingCompClass && !isDisplayingLoadingState && !queryTransition) {
          isDisplayingLoadingState = true;
          const loadingScope = currentLayoutInstances.at(-1)?._getServiceScope() || clientServiceRoot;
          const loadingInstance = createInstance(LoadingCompClass, { serviceScope: loadingScope });
          trace.bindComponent?.(loadingInstance, 'loading');
          ownLoading = loadingInstance;
          loadingPage = loadingInstance;

          const originalRequestUpdate = loadingInstance.requestUpdate.bind(loadingInstance);
          loadingInstance.requestUpdate = async (name?: string, oldValue?: unknown): Promise<boolean> => {
              if ((loadingInstance as any)._phase === LifecyclePhase.Destroyed) {
                  return false;
              }
              const p = originalRequestUpdate(name, oldValue);
              await p;
              await triggerAppUpdate();
              return true;
          };

          await owner.wait(loadingInstance.bootstrap({ skipInit: true }));
          if (seq !== navigationSequence) return settle({ outcome: 'superseded', url });
          await owner.wait(triggerAppUpdate(() => !owner.signal.aborted));
      }

      if (!intent && __isClientOutdated()) throw new OutdatedClientError(url);
      const { state: cachedState, lang, url: responseUrl } = await owner.wait(fetchPage(url, owner.signal, trace));
      if (seq !== navigationSequence) {
        return settle({ outcome: 'superseded', url });
      }
      if (intent && !intent.isCurrent()) return settle({ outcome: 'canceled', url });
      if (!intent && __isClientOutdated()) throw new OutdatedClientError(responseUrl);
      setProgress(100);

      const requestedUrl = new URL(url, window.location.href);
      const destination = new URL(responseUrl, window.location.href);
      if (!destination.hash) destination.hash = requestedUrl.hash;
      const destinationUrl = destination.pathname + destination.search + destination.hash;
      const redirected = destination.pathname !== requestedUrl.pathname || destination.search !== requestedUrl.search;
      const state = structuredClone(cachedState);
      applyPageLocale(state.__cossackLang, lang ?? '');
      prepared = await owner.wait(prepareComponent(state, destinationUrl, owner, trace));
      let ownerDisposed = false;
      const commit = async () => {
        if (seq !== navigationSequence) return;
        if (intent && !intent.isCurrent()) { ownerDisposed = true; return; }
        owner.assertCurrent();
        await prepared!.commit(preparedState => {
          window.__INITIAL_STATE__ = preparedState;
        });
        owner.assertCurrent();
        if (seq !== navigationSequence) return;
        if (navigationType === 'push') {
          const active = getNavigationHistoryLocation(window.history.state);
          const position = active?.group === committedHistory.group ? active.position + 1 : committedHistory.position + 1;
          window.history.pushState(navigationHistoryStateAt(createNavigationHistoryState(), { group: committedHistory.group, position }), '', destinationUrl);
        } else if (navigationType === 'replace') {
          window.history.replaceState(window.history.state, '', destinationUrl);
        } else if (redirected) {
          window.history.replaceState(window.history.state, '', destinationUrl);
        }
        committedUrl = new URL(destinationUrl, window.location.href).href;
        committedHistory = getNavigationHistoryLocation(window.history.state) ?? committedHistory;
        latestHistory = committedHistory;
        navigationCommitted = true;
        prepared!.finish();
        owner.assertCurrent();
        const scrollDecision = applyNavigationScroll(
          destinationUrl,
          options?.scroll ?? defaultScrollBehavior,
          navigationType,
        );
        trace({ phase: 'scroll', behavior: options?.scroll ?? defaultScrollBehavior, decision: scrollDecision });
        saveCurrentScrollPosition();
        notifyNavigationComplete(state.pathname);
      };

      const performCommit = async () => {
        if (seq !== navigationSequence) return;
        if (viewTransitionsEnabled && supportsViewTransitions()) {
          // Older browsers throw on the object form.
          const useTypes = !!(options?.types?.length) && supportsViewTransitionTypes();
          trace({ phase: 'transition', decision: useTypes ? 'typed' : options?.types?.length ? 'types-unsupported' : 'callback' });
          const transition = useTypes
            ? (document as any).startViewTransition({ update: commit, types: options.types })
            : (document as any).startViewTransition(commit);
          // `ready` rejects when a newer transition starts, but the DOM update still runs.
          void transition.ready.catch(() => trace({ phase: 'transition', decision: 'animation-skipped' }));
          void transition.finished.catch(() => {});
          await transition.updateCallbackDone;
        } else {
          trace({ phase: 'transition', decision: viewTransitionsEnabled ? 'unsupported' : 'disabled' });
          await commit();
        }
      };
      const committed = commitQueue.then(() => {
        owner.assertCurrent();
        return owner.wait(performCommit());
      });
      commitQueue = committed.catch(() => {});
      await owner.wait(committed);
      if (seq !== navigationSequence) return settle({ outcome: 'superseded', url });
      if (ownerDisposed) return settle({ outcome: 'canceled', url });

      (window as any).__cossackReady = true;
      document.dispatchEvent(new CustomEvent('cossack:ready', {
        bubbles: true,
        detail: {
          pathname: state.pathname,
          navigationType,
          types: options?.types,
          scroll: options?.scroll ?? defaultScrollBehavior,
        }
      }));
      return settle({ outcome: redirected ? 'redirected' : 'completed', url: destinationUrl });
    } catch (error) {
      prepared?.dispose();
      if (seq !== navigationSequence) return settle({ outcome: 'superseded', url });
      if (!intent && !navigationCommitted && __isClientOutdated()) {
        const target = new URL(error instanceof OutdatedClientError ? error.url : url, window.location.href);
        if (!target.hash) target.hash = new URL(url, window.location.href).hash;
        const destination = target.href;
        // On back and forward, the address is the destination already.
        if (navigationType === 'traverse') window.location.reload();
        else if (navigationType === 'replace') window.location.replace(destination);
        else window.location.assign(destination);
        return settle({ outcome: 'failed', url, error });
      }
      if (navigationType === 'traverse' && !navigationCommitted && !restorationAttempted) {
        await moveHistory(committedHistory, committedUrl);
        if (seq !== navigationSequence) return settle({ outcome: 'superseded', url });
      }
      if (error instanceof NotAPageError) {
        window.location.assign(error.url);
        return settle({ outcome: 'failed', url, error });
      }
      console.error('Navigation failed:', error);
      // Call preventDefault() in a listener to stop the full reload.
      const handled = document.dispatchEvent(new CustomEvent('cossack:navigation-error', {
        bubbles: true,
        cancelable: true,
        detail: { url, error, fromPathname: window.location.pathname },
      }));
      if (!handled) {
        return settle({ outcome: 'failed', url, error });
      }
      if (navigationType === 'traverse' || navigationCommitted) window.location.reload();
      else window.location.assign(url);
      return settle({ outcome: 'failed', url, error });
    } finally {
      prepared?.dispose();
      if (ownLoading) {
        if (loadingPage === ownLoading) {
          loadingPage = undefined;
          isDisplayingLoadingState = false;
          void triggerAppUpdate().catch(error => console.error('Loading restoration failed:', error));
        }
        ownLoading.destroy();
      }
      owner.dispose();
      if (activeOwner === owner) activeOwner = undefined;
      trace({ phase: 'finish', outcome, committed: navigationCommitted });
    }
  };

  /** The browser also fires `popstate` when it follows a `#` link, and it scrolls to the target itself. */
  const isFollowedFragment = (url: string): boolean => {
    const active = getNavigationHistoryLocation(window.history.state);
    const target = new URL(url, window.location.href);
    const shown = new URL(committedUrl);
    if (active) {
      latestHistory = active;
      return sameHistory(active, committedHistory) && target.href === shown.href && target.hash !== '';
    }
    if (!window.location.href.includes('#') || target.pathname !== shown.pathname || target.search !== shown.search) return false;
    latestHistory = { group: committedHistory.group, position: latestHistory.position + 1 };
    window.history.replaceState(navigationHistoryStateAt(window.history.state, latestHistory), '', window.location.href);
    return true;
  };

  const dispatchNavigate = async (url: string, options?: NavigateOptions): Promise<NavigateResult> => {
    if (options?.navigationType === 'traverse' && isFollowedFragment(url) && (options.scroll ?? defaultScrollBehavior) === 'auto') {
      options = { ...options, scroll: 'preserve' };
    }
    const move = historyMove;
    if (move && options?.navigationType === 'traverse') {
      if (sameHistory(getNavigationHistoryLocation(window.history.state), move.target) &&
        new URL(url, window.location.href).href === move.url) {
        historyMove = undefined;
        move.arrived();
        const result = move.confirm ? await navigate(url, true, options) : { outcome: 'completed' as const, url };
        move.finish(result);
        return result;
      }
      move.finish({ outcome: 'superseded', url: move.url });
    } else if (move) await move.promise;
    return navigate(url, false, options);
  };
  Cossack._onNavigate = dispatchNavigate;
  (globalThis as { __cossack_navigate?: typeof dispatchNavigate }).__cossack_navigate = dispatchNavigate;
  Cossack._onUpdateUrlState = async (sourceUrl, build, isCurrent, options) => {
    if (historyMove) await historyMove.promise;
    const source = new URL(sourceUrl, window.location.href);
    const committed = new URL(committedUrl, window.location.href);
    if (!isCurrent() || source.pathname !== committed.pathname || source.search !== committed.search) {
      return { outcome: 'canceled', url: source.pathname + source.search + source.hash };
    }
    let target: string;
    try { target = build(pendingQuery?.isCurrent() ? pendingQuery.url : committedUrl); }
    catch (error) { return { outcome: 'failed', url: committed.pathname + committed.search + committed.hash, error }; }
    const intent: QueryIntent = { url: target, isCurrent };
    pendingQuery = intent;
    try { return await navigate(target, false, options, intent); }
    finally { if (pendingQuery === intent) pendingQuery = undefined; }
  };

  enableClientNavigation(
    dispatchNavigate,
    async (url) => {
      if (!isHandlerUrl(url) && !pageCache.has(pageCacheKey(url))) {
        fetchPage(url).catch(() => {});
      }
    }
  );
  return { navigate: dispatchNavigate };
}
