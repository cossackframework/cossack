import { logConfigRequirementFailure } from './config-diagnostics.js';
import { logRuntimeFailure } from '@cossackframework/core/server-diagnostics';
import { createServerFailureContext, logServerFailure, reportServerFailure, setServerFailureHandler, type ServerFailureHandler } from './server-logging.js';
export type { ServerFailure, ServerFailureHandler } from './server-logging.js';
import { refuseCrossSiteForms } from './form-origin.js';
import { HTTPException } from 'hono/http-exception';
import { developmentRpcEvidence, developmentRpcInvoked, developmentRpcReturned, developmentRpcStream, developmentRpcNative } from './transports/development-trace.js';
import { getModuleDefault } from './module-default.js';
import { getForwardedServerMethodClass } from '@cossackframework/core';
// src/router.ts
import { AsyncLocalStorage } from 'node:async_hooks';
import { Hono, type Context, type Handler, type Next } from 'hono';
import { renderRoot, TemplateHelpers } from './root.js';
import { Page, PageOptions, Cossack, User, setPublicUserProjection, toPublicUser, BOUNDARY_CONTEXT_KEY, type CossackBoundaryInfo, type CossackRuntimeInfo, type Middleware, type PublicUserProjection } from '@cossackframework/core';
import {
  createInstance,
  createRootServiceScope,
  snapshotRpcValue,
  RpcError,
  getServiceState,
  isOriginAllowed,
  isRpcCallableAction,
  sanitizeClientState,
  sanitizeServiceState,
  recordStateWrites,
  replyState,
  unsentStateKeys,
  measureCallState,
  collectServerMethodMetadata,
} from '@cossackframework/core';
import { enforceMethodRateLimit } from '@cossackframework/core';
import { enforceActionInput, enforceActionAuthorization, getAuthorizationFailure, isActionValidationError, isClientVisibleError } from '@cossackframework/core';
import { RPC_JSON_RESPONSE_MAX_BYTES, RPC_RESPONSE_LIMIT_HEADER, serverMethodResponseLimit, serverMethodUploadLimit, uploadTooLarge, validateRpcByteLimit } from '@cossackframework/core';

/**
 * RPC allowlist that also accepts @Server methods on injected @Service
 * dependencies. Service methods are forwarded onto the component instance at
 * runtime but their cossack:server-methods metadata lives on the service class
 * (verified against the installed forwarding function), so the base
 * isRpcCallableAction (which walks the component's own prototype chain) would
 * reject them.
 */
function isRpcCallableActionOrService(instance: any, action: unknown): boolean {
  if (isRpcCallableAction(instance.constructor, action)) return true;
  const serviceClass = getForwardedServerMethodClass(instance, action);
  return serviceClass !== undefined && isRpcCallableAction(serviceClass, action);
}

/** Change only the action's signal; preserve Hono/native Request receivers. */
function withRpcSignal(c: Context, signal: AbortSignal): Context {
  const raw = new Proxy(c.req.raw, {
    get(target, property) {
      if (property === 'signal') return signal;
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const req = new Proxy(c.req, {
    get(target, property) {
      if (property === 'raw') return raw;
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return new Proxy(c, {
    set(target, property, value) { return Reflect.set(target, property, value, target); },
    get(target, property) {
      if (property === 'req') return req;
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

const rpcResponseWarnings = new Set<string>();

/**
 * Answer a server method call with JSON within its response limit (`@Server({ maxResponseBytes })`,
 * else `rpc.maxResponseBytes`, else 1 MiB). Over the limit, the call fails here, before the
 * body goes over the wire, and the server logs it; the browser would otherwise refuse it
 * with nothing in the server's log. In development, a response over half the limit warns.
 */
function rpcJsonResponse(c: Context, data: Record<string, unknown>, limit: number, logContext: RpcFailureContext): Response {
  const body = JSON.stringify(data);
  const bytes = new TextEncoder().encode(body).byteLength;
  if (bytes > limit) {
    logRpcFailure(logContext, 'response', 'COSSACK_RPC_RESPONSE_TOO_LARGE', { bytes, limitBytes: limit });
    return c.json({ error: `The response of '${logContext.action}' is ${bytes} bytes, over its limit of ${limit} bytes. ` +
      'Page the data, return less state, use an HTTP route, or raise maxResponseBytes (at most 16 MiB).',
      code: 'COSSACK_RPC_RESPONSE_TOO_LARGE', requestId: logContext.requestId }, 500);
  }
  if (import.meta.env.DEV && bytes > limit / 2) {
    const key = `${logContext.route}#${logContext.action}#${limit}`;
    if (!rpcResponseWarnings.has(key)) {
      rpcResponseWarnings.add(key);
      console.warn(`[cossack] ${logContext.route} '${logContext.action}' answered ${bytes} bytes, more than half of its ${limit}-byte response limit. ` +
        'Over the limit, the call fails with COSSACK_RPC_RESPONSE_TOO_LARGE.');
    }
  }
  if (limit !== RPC_JSON_RESPONSE_MAX_BYTES) c.header(RPC_RESPONSE_LIMIT_HEADER, String(limit));
  c.header('Content-Type', 'application/json');
  return c.body(body, 200);
}

const callStateWarnings = new Set<string>();

/**
 * Development: at SSR, warn about a component whose state is over half the request limit.
 * Each call to its server methods sends that state back (without its `send: false` fields),
 * so its calls would fail with `COSSACK_RPC_REQUEST_TOO_LARGE` before anything says why.
 */
function warnLargeCallState(components: readonly (readonly [string, Cossack])[], limit: number): void {
  const inherited = new Set(Object.keys(collectServerMethodMetadata(Cossack)));
  for (const [path, instance] of components) {
    const key = `${path}#${limit}`;
    if (callStateWarnings.has(key)) continue;
    // A component without server methods of its own never sends its state.
    if (!Object.keys(collectServerMethodMetadata(instance.constructor)).some(name => !inherited.has(name))) continue;
    const measured = measureCallState(instance, instance.getPublicState());
    if (!measured || measured.bytes <= limit / 2) continue;
    callStateWarnings.add(key);
    const over = measured.bytes > limit
      ? `over the ${limit}-byte request limit: its server method calls fail with COSSACK_RPC_REQUEST_TOO_LARGE`
      : `over half of the ${limit}-byte request limit, and each call to its server methods sends it back`;
    console.warn(`[cossack] ${path} renders ${measured.size} of state, ${over}. Largest fields: ${measured.largest}. ` +
      'Keep a field out of calls with @State({ send: false }), or raise rpc.maxRequestBytes.');
  }
}

function serializeRpcResult(value: unknown, state: unknown) {
  return { value: snapshotRpcValue(value, 'value'), state: snapshotRpcValue(state, 'state') };
}

/** Preserve action-owned cookies when Hono merges its existing Context response. */
async function rpcRedirectResponse(c: Context, result: unknown, send: (data: Record<string, unknown>) => Response): Promise<Response | undefined> {
  const response = result instanceof Response ? result : undefined;
  const existingCookies = new Set(c.res.headers.getSetCookie());
  for (const value of response?.headers.getSetCookie() ?? []) {
    if (!existingCookies.has(value)) {
      c.header('Set-Cookie', value, { append: true });
      existingCookies.add(value);
    }
  }
  const location = response && response.status >= 300 && response.status < 400
    ? response.headers.get('Location') ?? c.res.headers.get('Location')
    : c.res.headers.get('Location');
  if (!location) return undefined;
  // Fetch must receive RPC metadata rather than follow the redirect into HTML.
  await response?.body?.cancel();
  c.header('Location', undefined);
  // A method that called this.redirect() and returned a value completes with it in the
  // browser, so the call's declared type holds while the browser navigates.
  const value = response ? undefined : snapshotRpcValue(result, 'value');
  return send(value === undefined ? { _cossack_redirect: location } : { _cossack_redirect: location, _cossack_return: value });
}
import { createApiHandler, getAuthoredRouteMember } from './api-handler.js';
import { createChainedComponent, createServiceScopeChain } from './service-scope-chain.js';
import registry from 'virtual:cossack-pages';
import realtimeRegistry from 'virtual:cossack-realtime-components';
import configuredMiddlewares from 'virtual:cossack-middlewares';
import configFactories, { requirements as configRequirements, environment as configEnvironment } from 'virtual:cossack-config';
import { SSR_MANIFEST_ASSET_PATH } from './runtime-constants.js';
import { computeRouteIds, filePathToRoutePath, filePathToHttpRoute, getModulePreloads, compareHttpRoutes, resolvePageRouteFiles, resolveLayoutPaths, resolveNearestSpecialPage, createNotFoundResolver, classifyRoute, APP_ROUTE_ID, type RouterContext } from './route-ids.js';
import { CossackElement, escapeHtml, html } from '@cossackframework/renderer';
import { collectComponentStyles, type ComponentStyle } from '@cossackframework/renderer/server';
import {
  handleSseEndpoint,
  syncSseState,
  registerSseStoreEntry,
  resolveSseScopeKey,
  getSseScopeStub,
  isCloudflareRuntime,
  sseBindingMissingMessage,
  sseBindingMissingResponse,
  hydrateSseScopeState,
  attachCoordinatorRuntime,
} from './transports/sse.js';
import { handleWebSocketProxy } from './transports/websocket.js';
import { getRequestUpload } from './transports/upload-stream.js';
import { readRpcRequest, RPC_JSON_REQUEST_MAX_BYTES, RPC_UPLOAD_REQUEST_MAX_BYTES } from './transports/http.js';
import { discardRequestBody } from './request-body.js';
import { protectTransport } from './transports/security.js';
import { TRANSPORT_ROUTES } from './transport-routes.js';
import { resolveComponentRpcTarget, resolveServiceRpcTarget } from './transports/rpc-target.js';
import { createLocaleMiddleware } from './middlewares/locale.js';
import { createFlashMiddleware } from './middlewares/flash.js';
import { createRequestContextMiddleware } from './middlewares/request-context.js';
import { runWithContext } from './request-context-als.js';
import { createCorsMiddleware } from './middlewares/cors.js';
import { getLocale, getLocaleCatalog, getDefaultLocale } from '@cossackframework/core';
import { runWithConfig, prepareConfigStore } from './config.js';
import type { ConfigRuntime, ConfigRequirementContext } from './config-requirements.js';
import { assertRuntimeTransportSupport, type CossackRuntimeAdapter } from './runtime-adapter.js';
import { withRuntimeRouteParams } from './runtime-websocket.js';
import { createAssetsMiddleware } from './assets.js';
import { isRealtimeOwner, realtimeConnectionScopeKey, realtimeInstanceName, resolveRealtimeOwnerScope, type RealtimeOwner } from './realtime-scope.js';
import { realtimeOwnerMiddlewares, resolveRealtimeConnection } from './transports/realtime-target.js';
import { createRpcStreamResponse, isRpcStream, retainRpcResponseBody } from './transports/rpc-stream.js';
import { logRpcFailure, type RpcFailureContext } from './transports/rpc-logging.js';
import { retainResponseLifetime } from './response-lifetime.js';
import { captureRealtimeIdentity, snapshotRealtimeRequest, withRealtimeAuthorization } from './realtime-context.js';
import { gatePluginMiddlewares, setPluginActivity } from './plugin-activity.js';

// Side-effect: register the i18n helpers (`__`, `setLocale`, ...) on
// `globalThis` so bare `__('key')` calls in `render()` resolve during SSR.
// This is needed because apps import `createApp` from this `./router`
// subpath, not the framework's main entry (which also imports i18n-globals).
import './i18n-globals.js';
// Side-effect: register the config accessors (`config`, `env`, `binding`) on
// `globalThis` so bare calls in user middleware/auth/pages resolve during SSR.
// Same reason as i18n-globals above: apps import `createApp` from this
// `./router` subpath, not the framework's main entry.
import './config-globals.js';

// In production builds, the SSR bundle is emitted BEFORE the client build
// produces dist/client/.vite/manifest.json. We therefore cannot use a static
// or dynamic `import()` for the manifest — the bundler (rolldown) resolves
// the path at build time regardless of where the expression sits, and the
// file does not exist yet. Instead we read it at request time via the same
// runtime mechanism used for CSS: env.ASSETS.fetch. Node adapters provide
// the same interface with filesystem access kept outside this module.
let _manifest: Record<string, any> | undefined;
async function getManifest(env?: any): Promise<Record<string, any>> {
  if (_manifest !== undefined) return _manifest;
  // In dev there is no client manifest: Vite serves source on demand, so
  // return empty and let renderRoot emit dev paths.
  if (import.meta.env?.DEV) {
    _manifest = {};
    return _manifest;
  }
  // A production page without the manifest links the development paths, which are a 404, so
  // it would render with no styles or scripts and no error. Fail the request instead, and say why.
  if (!env?.ASSETS?.fetch) throw missingManifest('env.ASSETS is not set');
  let response: Response;
  try {
    // The manifest is copied to SSR_MANIFEST_ASSET_PATH by the cossackPages plugin's
    // writeBundle hook (the default .vite/ location is excluded by the Cloudflare plugin's
    // .assetsignore). The Node adapter's createStaticAssets reads dist/client the same way.
    response = await env.ASSETS.fetch(new Request(`https://assets.local${SSR_MANIFEST_ASSET_PATH}`));
  } catch {
    throw missingManifest(`env.ASSETS.fetch failed for ${SSR_MANIFEST_ASSET_PATH}`);
  }
  if (!response.ok) throw missingManifest(`env.ASSETS answered ${response.status} for ${SSR_MANIFEST_ASSET_PATH}`);
  try {
    _manifest = JSON.parse(await response.text()) as Record<string, any>;
  } catch {
    throw missingManifest(`${SSR_MANIFEST_ASSET_PATH} is not valid JSON`);
  }
  return _manifest;
}

let missingManifestLogged = false;
function missingManifest(reason: string): Error {
  const error = new Error(
    `[Cossack] The production client manifest could not be loaded: ${reason}. ` +
    'Pages need it to link their styles and scripts. On Node, pass the built client as ' +
    "env.ASSETS = createStaticAssets({ root: './dist/client' }) from @cossackframework/node-adapter, " +
    'or build the entry with nodeApplication(), which passes it.',
  );
  (error as Error & { code?: string }).code = 'COSSACK_CLIENT_MANIFEST_MISSING';
  if (!missingManifestLogged) {
    missingManifestLogged = true;
    console.error(error.message);
  }
  return error;
}

/**
 * Builds the localization payload embedded in `window.__INITIAL_STATE__` so
 * the client can render translated text on first paint without fetching.
 *
 * Ships the active locale's catalog plus the default fallback (when they
 * differ). Other locales are code-split and dynamic-imported by `setLocale`.
 * Returns `undefined` when no catalog is registered (the project has no
 * `src/lang/` folder), so the payload is omitted entirely for apps without
 * localization.
 */
function buildLocaleHydrationData(): { locale: string; messages: Record<string, string>; defaultLocale?: string; defaultMessages?: Record<string, string> } | undefined {
  const locale = getLocale();
  const messages = getLocaleCatalog(locale);
  // No catalog registered → the feature is inactive (no src/lang/ folder).
  // Omit the payload entirely rather than embedding an empty catalog.
  if (!messages) return undefined;
  const def = getDefaultLocale();
  const data: { locale: string; messages: Record<string, string>; defaultLocale?: string; defaultMessages?: Record<string, string> } = { locale, messages };
  if (def && def !== locale) {
    const defMsgs = getLocaleCatalog(def);
    if (defMsgs) {
      data.defaultLocale = def;
      data.defaultMessages = defMsgs;
    }
  }
  return data;
}

/**
 * Resolves a `<link rel="modulepreload">` href for the predicted non-default
 * locale chunk, when one is needed. Returns `undefined` when the active
 * locale is already the default (no preload necessary) or when the manifest
 * can't resolve the chunk (dev mode, missing src/lang file, etc.).
 */
function getLocalePreloadHref(manifest: Record<string, any>): string | undefined {
  const locale = getLocale();
  if (!locale || locale === getDefaultLocale()) return undefined;
  // Vite emits each `src/lang/<locale>.json` as its own chunk; the manifest
  // key is the source path.
  const entry = manifest[`src/lang/${locale}.json`];
  if (!entry?.file) return undefined;
  return `/${entry.file}`;
}

const { pages, layouts } = registry;
/** Route key -> rendered plugin whose `pages/` the module comes from (pages and layouts). */
const owners: Record<string, string> = registry.owners ?? {};
const sources: Record<string, string> = registry.sources ?? {};
/**
 * Development only: loads the modules of the named pages into `pages`. A page not loaded yet
 * is `undefined` there; the keys are complete from the start. Absent when every page is
 * imported up front (builds).
 */
const loadPages = registry.load;
const HTTP_HANDLER_EXPORTS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] as const;
/** A function the router can call as a handler. Classes, component or not, are never handlers. */
function isHandlerFunction(value: unknown): value is Handler {
  return typeof value === 'function' && !/^class[\s{]/.test(Function.prototype.toString.call(value));
}
/**
 * The module shape the static classifier (`page-inspection`) and the client stubs
 * recognize as a functional HTTP handler: a default function, or without a default
 * export, GET/POST/… functions. A default export of any other shape is not a handler.
 */
function isHttpHandlerExports(module: Record<string, unknown>): boolean {
  const main = getModuleDefault(module);
  if (main !== undefined) return isHandlerFunction(main);
  return HTTP_HANDLER_EXPORTS.some(method => isHandlerFunction(module[method]));
}
/** 404 and error components have source identities, not URLs, and render through renderNotFound. */
function isBoundaryPath(path: string): boolean {
  const kind = classifyRoute(filePathToHttpRoute(path));
  return kind === '404' || kind === 'error';
}
// Realtime child components, by build-time registry id.
const realtimeComponents: Record<string, new () => Cossack> = realtimeRegistry?.components ?? {};
const realtimeComponentIds = new Map<Function, string>(Object.entries(realtimeComponents).map(([id, Component]) => [Component, id]));

/** Maximum byte size for inlining CSS (25 KiB). */
const CSS_INLINE_THRESHOLD = 25600;

/**
 * Cached inlining decision: `undefined` = not decided yet, `null` = do not
 * inline (no CSS entry, fetch failed, or too large), string = CSS to inline.
 */
let cachedInlineCss: string | null | undefined;

/**
 * Read the entry-client CSS file and return its content if below the inline threshold.
 * Returns `undefined` in dev mode or if the CSS exceeds the threshold.
 * Both the positive and the negative decision are cached after the first read,
 * so SSR does not re-fetch and re-encode the bundle on every request.
 */
async function getInlineCss(env: any): Promise<string | undefined> {
  if (cachedInlineCss !== undefined) return cachedInlineCss ?? undefined;

  const manifest = await getManifest(env);
  const entry = manifest['src/client/entry-client.ts'];
  if (!entry?.css?.[0]) {
    cachedInlineCss = null;
    return undefined;
  }

  const cssPath = `/${entry.css[0]}`;

  // Without an assets binding there is nothing to read yet; decide later.
  if (!env?.ASSETS?.fetch) return undefined;
  try {
    const res = await env.ASSETS.fetch(new Request(`https://assets.local${cssPath}`));
    if (!res.ok) {
      await res.body?.cancel();
      cachedInlineCss = null;
      return undefined;
    }
    const cssText = await res.text();

    if (new TextEncoder().encode(cssText).length <= CSS_INLINE_THRESHOLD) {
      cachedInlineCss = cssText;
      return cssText;
    }

    // CSS too large: don't inline, and cache the decision.
    cachedInlineCss = null;
    return undefined;
  } catch (e) {
    // Non-fatal: CSS inlining is an optimisation. Emit fixed failure metadata.
    logRuntimeFailure({ runtime: 'unknown', action: 'inline-client-css' }, 'initialization');
    cachedInlineCss = null;
    return undefined;
  }
}

/**
 * Convert a file path to a simplified route path.
 * Re-exported from ./route-ids for any internal callers; the canonical
 * implementation lives there so the SSR router and the SSG build agree.
 */
export { filePathToRoutePath };

// Components resolve by direct class reference (component(Card, ...) captures
// the constructor), so no name-registry population is needed. The `components`
// glob was removed from the vite plugin to allow tree-shaking — eagerly loading
// src/components/ would pull in every re-exported component (e.g. a UI barrel).

// Generate secure IDs for components (single source of truth: ./route-ids).
// The same computation runs in the SSG build via the Vite-plugin-emitted
// `cossack-routes.json`, so client hydration IDs always match the server's.
const { routeIdMap, routePathToIdMap, routePathToFilePathMap } = computeRouteIds(
  Object.keys(pages),
  Object.keys(layouts),
);
const APP_ID = APP_ROUTE_ID;

export type PageModule = {
  [key: string]: (new () => Cossack) | Handler | Record<string, Handler>;
};

function getLayoutStack(pagePath: string) {
  return resolveLayoutPaths(pagePath, Object.keys(layouts), owners);
}

/**
 * Collect modulepreload hrefs for the current page.
 * Returns an empty array in dev mode (Vite handles module loading natively).
 * In production, collects the page chunk and all its transitive JS imports.
 */
function findNearestSpecialPage(pagePath: string, type: '404' | 'error') {
  const path = resolveNearestSpecialPage(pagePath, Object.keys(pages), type, owners);
  return path ? { path, component: getModuleDefault(pages[path] as object) as new () => Cossack } : null;
}

const TRANSPORT_PATH = /^\/(?:crpc|upload)$|^\/(?:sse|ws)\//;

/**
 * A browser navigation to a page route: GET/HEAD, not a transport or API path,
 * and an Accept header that asks for HTML. Such requests receive an HTML error
 * document; API routes, transports and other clients keep JSON errors.
 */
function wantsHtmlDocument(c: Context): boolean {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return false;
  const path = c.req.path;
  if (TRANSPORT_PATH.test(path) || classifyRoute(path) === 'api') return false;
  return (c.req.header('accept') ?? '').toLowerCase().includes('text/html');
}

export interface CreateAppOptions {
  AppComponent?: new (...args: any[]) => any;
  htmlTemplate?: string | ((helpers: TemplateHelpers) => string);
  /**
   * Allowed Origin values for HTTP RPC, uploads, WebSockets and SSE. Defaults to
   * same-origin (the request's own origin). Set this for multi-origin
   * deployments. RPC/uploads/WebSockets require Origin. Same-origin SSE may omit it.
   */
  allowedOrigins?: string[];
  /**
   * Byte limits of server method calls. A larger request gets 413
   * `COSSACK_RPC_REQUEST_TOO_LARGE` and a `cossack.rpc.failure` log line.
   */
  rpc?: {
    /**
     * The largest JSON request of a call (`/crpc`): its arguments and the component's state,
     * without its `send: false` fields. Default 1 MiB, at most 16 MiB. In development, SSR
     * warns about a page whose state is over half of it.
     */
    maxRequestBytes?: number;
    /** The largest multipart call (`/upload`), files included. Default 32 MiB. */
    maxUploadBytes?: number;
    /**
     * The largest JSON response of a server method call: its value and the state it
     * changed. Default 1 MiB, at most 16 MiB; `@Server({ maxResponseBytes })` sets it per
     * method. A larger response fails with `COSSACK_RPC_RESPONSE_TOO_LARGE` and a
     * `cossack.rpc.failure` log line; in development, one over half of it logs a warning.
     */
    maxResponseBytes?: number;
  };
  /**
   * Localization options. The locale middleware always runs (it's a no-op
   * when the project has no `src/lang/` folder). Enable `autoDetectBrowser`
   * to honor the `Accept-Language` header for visitors without a locale
   * cookie. Disabled by default because it can affect caching/SEO.
   */
  i18n?: {
    autoDetectBrowser?: boolean;
  };
  /** Optional process runtime integration (for example the Node adapter). */
  runtimeAdapter?: CossackRuntimeAdapter;
  /**
   * Called for every failure the framework answers itself, with its log line and the thrown
   * error: a page that fails while it loads or draws, a server method, an API handler and a
   * middleware. The framework's production log holds nothing of the error, because it cannot
   * know what an application may log; this function decides that for the application. It
   * cannot change the answer, and what it throws is dropped (`docs/server-logging.md`).
   */
  onServerFailure?: ServerFailureHandler;
  /**
   * Extra user fields to expose in the browser hydration payload
   * (`this.user` on the client). By default only `{ id }` is serialized; `id`
   * always comes from the authenticated user. Return only non-sensitive data.
   */
  publicUser?: PublicUserProjection;
  /**
   * Whether a rendered plugin's routes answer this request. The pages, layouts
   * and HTTP handlers under `src/plugins/<name>/pages` are registered at build
   * time; a host that activates plugins at runtime (the CMS) returns false for
   * an inactive one, and the request is not found, exactly like an unknown URL,
   * before any of the plugin's guards or handlers run. The same applies to RPC,
   * SSE and WebSocket requests addressed to the plugin's components, and an
   * inactive plugin's 404 boundaries do not render for unknown URLs. Without
   * this option every plugin route is live.
   */
  isPluginActive?: (plugin: string, c: Context) => boolean | Promise<boolean>;
}

@Page({ transport: 'http' })
class RouterFallbackApp extends Cossack {
  render() {
    return html`${this.children}`;
  }
}

export function createApp(options: CreateAppOptions = {}) {
  setPublicUserProjection(options.publicUser);
  setServerFailureHandler(options.onServerFailure);
  // strict:false so trailing slashes match (e.g. /dashboard/ -> /dashboard).
  // Hono's getPathNoStrict strips a single trailing slash before route matching,
  // so users get the same page whether or not they type the slash.
  const app = new Hono<{ Bindings: CloudflareBindings; Variables: { user?: User; db?: any; 'cossack.configContext'?: Pick<ConfigRequirementContext, 'runtime' | 'environment'> } }>({ strict: false });
  app.onError(async (error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    // The route whose chain was running: Hono's matchedRoutes lists every pattern the URL
    // matches (a catch-all included), not the one that ran or was denied.
    // Before any route ran (a global middleware failed), the most specific page route the URL
    // matches: routes are registered most specific first, so the first one, not the catch-all.
    // A route of an inactive plugin is no route: the URL is the app's, as for an unknown URL.
    // Only a denial asks the host which plugins are active: other failures name a route for the log alone.
    const denial = getAuthorizationFailure(error);
    let ran = runningRoute(c);
    if (ran === undefined) {
      for (const route of c.req.matchedRoutes) {
        if (route.path === '*' || !pagePathByRoute.has(route.path) || skipped(c, route.path) || (denial && await inactiveRoute(c, route.path))) continue;
        ran = route.path;
        break;
      }
    }
    ran ??= c.req.matchedRoutes.findLast(route => route.path !== '*')?.path;
    const context = createServerFailureContext(c, {
      route: ran ?? 'unknown',
      action: 'request', runtime: options.runtimeAdapter?.name ?? 'cloudflare',
    });
    logConfigRequirementFailure(error);
    if (denial) {
      if (wantsHtmlDocument(c) && !(await matchedEndpoint(c))) {
        const anchor = (ran ? pagePathByRoute.get(ran) : undefined) ?? (await resolveActiveNotFound(c))?.path;
        return renderDenialDocument(c, denial, anchor, context.requestId);
      }
      return c.json({ error: denial.message, code: denial.code, requestId: context.requestId }, denial.status);
    }
    logServerFailure(context, 'request', 'middleware', 'COSSACK_REQUEST_INTERNAL', error);
    // A browser that asked for a page gets the nearest error page, as for a failed render.
    if (wantsHtmlDocument(c) && !(await matchedEndpoint(c))) {
      const anchor = (ran ? pagePathByRoute.get(ran) : undefined) ?? (await resolveActiveNotFound(c))?.path;
      return renderFailureDocument(c, anchor, context);
    }
    return c.json({ error: 'Internal Server Error', code: 'COSSACK_REQUEST_INTERNAL', requestId: context.requestId }, 500);
  });
  const resolveNotFound = createNotFoundResolver(Object.keys(pages));
  /** Hono route pattern -> page file path, filled while page routes register. */
  const pagePathByRoute = new Map<string, string>();
  const executedPolicies = Symbol('cossack:executed-route-policies');
  const policy = (source: string, index: number, middleware: Middleware): Middleware => async (c, next) => {
    const context = c as Context & { [executedPolicies]?: Set<string> };
    const executed = context[executedPolicies] ??= new Set();
    const key = JSON.stringify([source, index]);
    if (executed.has(key)) return next();
    executed.add(key);
    return middleware(c, next);
  };
  /**
   * An inactive plugin's module answers like an unknown URL, before its own guards
   * run. Keyed by plugin, so a request asks the host once however many of the
   * plugin's layouts and pages are in the stack.
   */
  const pluginGate = (plugin: string): Middleware => policy(`plugin:${plugin}`, 0, async (c, next) => {
    if (!options.isPluginActive || await options.isPluginActive(plugin, c)) return next();
    return renderNotFound(c);
  });
  /**
   * A route of a plugin that is off for this request steps aside, as an unknown URL would: its
   * first middleware marks the route skipped, and every middleware and handler of that route
   * (its layouts' guards included) then calls `next()`, so a broader route (the app's catch-all)
   * answers, or Hono's not-found when nothing else matches.
   */
  const skippedRoutes = Symbol('cossack:skipped-plugin-routes');
  const skipped = (c: Context, path: string) => (c as Context & { [skippedRoutes]?: Set<string> })[skippedRoutes]?.has(path) === true;
  const routeGate = (path: string, plugin: string): Middleware => async (c, next) => {
    if (options.isPluginActive && !(await options.isPluginActive(plugin, c))) {
      ((c as Context & { [skippedRoutes]?: Set<string> })[skippedRoutes] ??= new Set()).add(path);
    }
    return next();
  };
  const skippable = <H extends (c: Context, next: Next) => unknown>(path: string, handler: H): H =>
    (async (c: Context, next: Next) => skipped(c, path) ? next() : handler(c, next)) as unknown as H;
  /**
   * The route whose middleware and handlers are running, set as each route's chain starts (a
   * skipped plugin route never sets it): the route a denial or failure belongs to.
   */
  const runningRoutes = Symbol('cossack:running-route');
  const markRoute = (httpRoute: string): Middleware => async (c, next) => {
    (c as Context & { [runningRoutes]?: string })[runningRoutes] = httpRoute;
    return next();
  };
  const runningRoute = (c: Context): string | undefined => (c as Context & { [runningRoutes]?: string })[runningRoutes];
  const getMiddlewares = (componentPath: string): Middleware[] => {
    const paths = new Set([...getLayoutStack(componentPath), componentPath]);
    return [...paths].flatMap(path => {
      const module = pages[path] || layouts[path];
      const component = path === '/src/App' ? options.AppComponent ?? RouterFallbackApp : module && getModuleDefault(module);
      const middlewares: Middleware[] = typeof component === 'function'
        ? (Reflect.getMetadata('page:options', component) as PageOptions | undefined)?.middlewares ?? [] : [];
      const owner = owners[path];
      const gate = owner && !isBoundaryPath(path) ? [pluginGate(owner)] : [];
      return [...gate, ...middlewares.map((middleware, index) => policy(path, index, middleware))];
    });
  };

  const resolveRuntimeInfo = async (): Promise<CossackRuntimeInfo> => ({
    platform: 'web',
    ...(options.runtimeAdapter ? {
      ...(await options.runtimeAdapter.getClientMetadata?.()),
      adapter: options.runtimeAdapter.name,
    } : {}),
  });

  // Shared context passed to transport handlers
  const routerContext: RouterContext = {
    routeIdMap,
    loadPages,
    routePathToIdMap,
    routePathToFilePathMap,
    pages,
    layouts,
    owners,
    allowedOrigins: options.allowedOrigins,
    rpcBodyLimits: { jsonBytes: validateRpcByteLimit(options.rpc?.maxRequestBytes, 'rpc.maxRequestBytes'), uploadBytes: options.rpc?.maxUploadBytes },
    rpcResponseLimit: validateRpcByteLimit(options.rpc?.maxResponseBytes, 'rpc.maxResponseBytes') ?? RPC_JSON_RESPONSE_MAX_BYTES,
    runtimeInfo: resolveRuntimeInfo,
    getMiddlewares,
    realtimeComponents,
  };

  // Unread request bodies — on Workers, sending a response while the request
  // body is still unread (an early rejection, a denied handler, a handler that
  // ignores its body) leaves the sender writing after the response; workerd
  // then fails the next request on that connection. Drain whatever the
  // pipeline left unread, within the upload limit, before the response leaves.
  // Outermost on purpose: it also covers responses produced by `app.onError`.
  const unreadBodyLimit = options.rpc?.maxUploadBytes ?? RPC_UPLOAD_REQUEST_MAX_BYTES;
  app.use('*', async (c, next) => {
    await next();
    // A streamed upload holds the body; one whose reply still reads it discards the rest itself.
    const upload = getRequestUpload(c);
    if (upload?.retained) return;
    upload?.close();
    await discardRequestBody(c.req.raw, unreadBodyLimit);
  });

  // Request-context middleware — scopes the Hono `Context` into
  // AsyncLocalStorage FIRST so `cookie()` / `session()` / `getRequestContext()`
  // work from anywhere downstream (including the user middlewares below).
  app.use('*', createRequestContextMiddleware());

  // Config middleware — evaluates each config factory from `src/config/*.ts`
  // with the request's env bindings and wraps the remainder of the request in
  // a per-request AsyncLocalStorage scope so `config()` / `env()` resolve the
  // right values for each visitor. Registered early so every downstream
  // middleware and handler can read config. Absent `src/config/` → no-op
  // (the factories object is empty). Workers-correct: env bindings (`c.env`)
  // are only available inside the request handler, so config is built per
  // request, not once at module load.
  app.use('*', async (c, next) => {
    const envBindings = c.env as unknown as Record<string, unknown>;
    const configContext = { runtime: (options.runtimeAdapter ? ['cloudflare', 'node'].includes(options.runtimeAdapter.name) ? options.runtimeAdapter.name : 'unknown' : 'cloudflare') as ConfigRuntime,
      ...(configEnvironment ? { environment: configEnvironment } : {}) };
    const store = prepareConfigStore(configFactories as Record<string, unknown>, envBindings, {
      requirements: configRequirements, context: configContext,
    });
    c.set('cossack.configContext', configContext);
    return runWithConfig(store, () => next());
  });

  // Built-in API CORS runs inside the request config scope but before project
  // middleware, so valid preflights avoid auth/database work and downstream
  // API responses (including errors) receive CORS headers.
  app.use('*', createCorsMiddleware());

  // Global request middlewares from `src/bootstrap/middlewares.ts` (db client,
  // auth session, feature flags, ...). Each is registered in array order,
  // before the locale middleware. The registry is the Laravel-style "kernel"
  // list — definitions live in `src/middlewares/*.ts`. Absent file → no-op.
  // A plugin's middleware runs only while the plugin is active for the request.
  setPluginActivity(options.isPluginActive);
  for (const middleware of gatePluginMiddlewares(configuredMiddlewares, () => options.isPluginActive)) {
    app.use('*', middleware as any);
  }

  // Locale middleware — resolves per-request locale and wraps the remainder
  // of the request in an AsyncLocalStorage scope so `__()` / `getLocale()`
  // resolve the right locale for each visitor. No-op without `src/lang/`.
  const contentLocales = new Map<string, string>();
  for (const source of resolvePageRouteFiles(Object.keys(pages))) {
    if (!/\.mdx?$/.test(source)) continue;
    const component = getModuleDefault(pages[source]);
    const locale = typeof component === 'function' ? (component as any).markdownFrontmatter?.locale : undefined;
    if (typeof locale === 'string') contentLocales.set(filePathToRoutePath(source), locale);
  }
  app.use('*', createLocaleMiddleware({ autoDetectBrowser: options.i18n?.autoDetectBrowser,
    resolveLocale: context => contentLocales.get(context.req.path.replace(/\/$/, '') || '/'),
  }));

  // Flash middleware — two-phase signed-cookie lifecycle for flash data
  // (POST writes → GET reads once). No-op (no cookie, no outgoing data) when
  // flash isn't used; throws only if flash is used without an APP_SECRET.
  app.use('*', createFlashMiddleware());
  // Worker-first routing keeps global auth/config and page/layout policies in
  // front of static HTML and files. Missing assets continue to SSR/API routes.
  app.use('*', createAssetsMiddleware(routerContext));

  /**
   * The browser-facing target of a realtime layout or component for this
   * request, or `undefined` when its scope fails (throws or returns no key):
   * the owner then renders without a connection. The upgrade recomputes it.
   */
  const realtimeTargetFor = async (c: Context, owner: RealtimeOwner, params: Record<string, string>): Promise<string | undefined> => {
    let name: string;
    try { name = realtimeInstanceName(owner, await resolveRealtimeOwnerScope(c, owner), params); }
    catch (error) {
      if (import.meta.env.DEV && !getAuthorizationFailure(error)) {
        console.warn(`[Cossack] The realtime scope of ${owner.id} failed for this request; it renders without a connection.`);
      }
      return undefined;
    }
    return options.runtimeAdapter ? name : c.env.COSSACK_OBJECT.idFromName(name).toString();
  };

  /** Targets of the realtime components rendered below `roots`, by registry id. */
  const collectRealtimeComponentTargets = async (c: Context, roots: readonly Cossack[]): Promise<Record<string, string>> => {
    const owners = new Map<string, RealtimeOwner>();
    const visit = (component: Cossack, depth: number) => {
      if (depth > 64) return;
      for (const child of component.activeComponents.values()) {
        const childOptions = Reflect.getMetadata('page:options', child.constructor) as PageOptions | undefined;
        if (isRealtimeOwner('component', childOptions)) {
          const id = realtimeComponentIds.get(child.constructor);
          if (!id) {
            throw Object.assign(new Error(`[Cossack] COSSACK_REALTIME_COMPONENT_UNREGISTERED: ${child.constructor.name} uses ` +
              "transport: 'durable-object' but is not in the realtime component registry. Export it from a file under src/ " +
              "and pass @Component() a literal options object with transport: 'durable-object' and scope."),
            { code: 'COSSACK_REALTIME_COMPONENT_UNREGISTERED' });
          }
          owners.set(id, { kind: 'component', id, options: childOptions });
        }
        visit(child, depth + 1);
      }
    };
    for (const root of roots) visit(root, 0);
    const targets: Record<string, string> = {};
    for (const [id, owner] of owners) {
      assertRuntimeTransportSupport(options.runtimeAdapter, owner.options);
      const target = await realtimeTargetFor(c, owner, {});
      if (target) targets[id] = target;
    }
    return targets;
  };

  const createSsrHandler = (PageComponent: new () => Cossack, path: string, pageOptions?: PageOptions) => {
    return async (c: Context) => {
      const failureContext = createServerFailureContext(c, { route: filePathToHttpRoute(path),
        action: 'render', runtime: options.runtimeAdapter?.name ?? 'cloudflare' });
      const inlineCss = await getInlineCss(c.env);
      const runtimeInfo = await resolveRuntimeInfo();
      const requestServiceScope = createRootServiceScope();
      const requestComponents: Cossack[] = [];

      try {
        const user = c.get('user');
        requestServiceScope.bindRequest({ context: c, user, env: c.env });
        const appInstance = createInstance(options.AppComponent ?? RouterFallbackApp, { serviceScope: requestServiceScope });
        requestComponents.push(appInstance);
        const layoutInstances: any[] = [];
        const layoutPaths = getLayoutStack(path);

        // Compute scopeKey once — used for SSE store, DO ID, and client initial state.
        const scopeKey = await resolveSseScopeKey(c, pageOptions);

        // For durable-object transport, query the DO for existing state before SSR
        // Only for stateful pages — stateless DOs don't persist state
        let doInitialState: any = undefined;
        // A realtime page's instance: the page plus its route params, or the
        // page plus its checked scope key.
        const doIdName = pageOptions?.transport === 'durable-object'
          ? realtimeInstanceName({ kind: 'page', id: path, options: pageOptions }, pageOptions.scope ? scopeKey : undefined, c.req.param() || {})
          : '';
        assertRuntimeTransportSupport(options.runtimeAdapter, pageOptions);
        if (!options.runtimeAdapter && pageOptions?.transport === 'durable-object' && pageOptions?.stateful === true) {
          try {
            const doBinding = c.env.COSSACK_OBJECT;
            const id = doBinding.idFromName(doIdName);
            const stub = doBinding.get(id);

            // Build query params for on-demand DO initialization
            // Pass the file path since the DO registry is keyed by file path
            const queryParams = new URLSearchParams({
              componentPath: path,
              url: c.req.url,
              params: JSON.stringify(c.req.param() || {}),
            });

            // Query the DO for current state via HTTP
            const stateRequest = new Request(`http://dummy.local/state?${queryParams.toString()}`, {
              method: 'GET',
            });
            const stateResponse = await stub.fetch(stateRequest);
            if (stateResponse.ok) {
              const responseData = await stateResponse.json();
              // Extract public state from SerializedComponentState
              if (responseData.public) {
                doInitialState = responseData.public;
              } else if (!responseData.error) {
                // If no public field but no error, use the response directly
                doInitialState = responseData;
              }
            }
          } catch (e) {
            // DO might not exist yet, or other error - proceed with default state
            logRuntimeFailure({ runtime: 'cloudflare', route: path, action: 'read-state' }, 'initial-state');
          }
        }

        // Bootstrap App
        await appInstance.bootstrap({ context: c, user, env: c.env, runtime: runtimeInfo, page: c.req.path });

        // Bootstrap Layouts
        const layoutStates: Record<string, any> = {};
        // Realtime layouts: the instance each one connects to. A layout whose
        // scope fails for this request (an anonymous visitor of a per-user
        // layout) renders without one and stays offline.
        const layoutRealtime: Record<string, string> = {};
        const { scope: activeServiceScope } = await createServiceScopeChain({
          componentPath: path, layouts, owners, routePathToIdMap, scopeKey,
          facilities: { context: c, user, env: c.env }, root: requestServiceScope,
          onLayout: async ({ path: lPath, component: LComp, scope: layoutServiceScope }) => {
            const layoutOptions = Reflect.getMetadata('page:options', LComp) as PageOptions | undefined;
            if (isRealtimeOwner('layout', layoutOptions)) {
              assertRuntimeTransportSupport(options.runtimeAdapter, layoutOptions);
              const target = await realtimeTargetFor(c, { kind: 'layout', id: lPath, options: layoutOptions }, c.req.param() || {});
              if (target) layoutRealtime[lPath] = target;
            }
            const lInst = createInstance(LComp, { serviceScope: layoutServiceScope, ownsServiceScope: true });
            requestComponents.push(lInst);
            await lInst.bootstrap({ context: c, user, env: c.env, runtime: runtimeInfo, page: c.req.path });
            layoutInstances.push(lInst);
            layoutStates[lPath] = lInst.getInitialState();
          },
        });

        const pageInstance = createInstance(PageComponent, { serviceScope: activeServiceScope });
        requestComponents.push(pageInstance);
        // A page defers init() past SSR only when it opts in with both
        // loadingTemplate() (the skeleton SSR renders) and clientInit() (the
        // client-side step that calls init() over RPC once hydrated). Nothing
        // else runs init() after hydration: it is stripped from the client
        // bundle, so a `loading.ts` file or loadingTemplate() alone must not
        // skip it. `loading.ts` only shows during client navigation while the
        // next page is fetched.
        const hasLoadingTemplate = typeof (pageInstance as any).loadingTemplate === 'function';
        const hasClientInit = typeof (pageInstance as any).clientInit === 'function';
        const shouldSkipInit = hasLoadingTemplate && hasClientInit;

        // Bootstrap Page with retrieved DO initial state (if any)
        await pageInstance.bootstrap({
          context: c,
          user,
          env: c.env,
          runtime: runtimeInfo,
          page: c.req.path,
          initialState: doInitialState,
          skipInit: shouldSkipInit,
        });

        // If we skipped init, set loading state so loadingTemplate() renders during SSR.
        // clientInit() then calls init() via RPC to get the actual data.
        if (shouldSkipInit) {
          (pageInstance as any).loading.init = 1;
        }

        // For SSE transport, connect the shared scope before rendering so SSR
        // renders the authoritative state. On Cloudflare the coordinator owns
        // the scope: first initialization wins and later requests hydrate the
        // snapshot instead of overwriting it. Node keeps the
        // process-local store entry for the SSE endpoint and /crpc.
        let registerLocalSseState = false;
        if (pageOptions?.transport === 'sse') {
          const componentRouteId = routePathToIdMap.get(path);
          const sseStub = componentRouteId ? getSseScopeStub(c.env, componentRouteId, scopeKey) : undefined;
          if (sseStub) {
            const initialized = await sseStub.initialize(JSON.stringify(pageInstance.getPublicState()));
            if (!initialized.fresh) {
              try { hydrateSseScopeState(pageInstance, JSON.parse(initialized.state)); }
              catch { throw new Error('[Cossack SSE] scope state is not valid JSON.'); }
            }
          } else if (isCloudflareRuntime()) {
            throw new Error(`${sseBindingMissingMessage()} (page: ${path})`);
          } else {
            registerLocalSseState = true;
          }
        }

        // Wrap rendering
        let body: any;
        let finalHtml = '';
        let componentStyles: ComponentStyle[] = [];
        const resourceOwners = [pageInstance, ...layoutInstances, appInstance];
        for (let pass = 0; pass < 10; pass++) {
          body = (pageInstance as any)._getWrappedTemplate();
          for (let i = layoutInstances.length - 1; i >= 0; i--) {
            layoutInstances[i].children = body;
            body = layoutInstances[i]._getWrappedTemplate();
          }
          appInstance.children = body;
          ({ result: finalHtml, styles: componentStyles } = collectComponentStyles(() => appInstance._render()));
          const pending = resourceOwners.flatMap((owner) => owner.__serverResourcePending());
          if (!pending.length) break;
          if (pass === 9) throw new Error('[Cossack server$] SSR resources did not stabilize after 10 render passes.');
          await Promise.all(pending);
        }
        layoutPaths.forEach((layoutPath, index) => {
          layoutStates[layoutPath] = layoutInstances[index].getInitialState();
          const target = layoutRealtime[layoutPath];
          if (target) layoutStates[layoutPath].realtime = { owner: 'layout', target };
        });
        // Realtime child components rendered by the App, the layouts or the
        // page: one server-computed instance per registry id.
        const realtimeComponentTargets = await collectRealtimeComponentTargets(c, [appInstance, ...layoutInstances, pageInstance]);
        // The process-local store keeps a detached snapshot of the rendered
        // state, never this instance: the request destroys it in `finally`.
        if (registerLocalSseState) registerSseStoreEntry(routerContext, path, scopeKey, pageInstance.getPublicState());

        // Head Merging (page → layouts → app, inside-out)
        const headTags = Cossack.composeHead(pageInstance, layoutInstances, appInstance);

        const pageInitialState = pageInstance.getInitialState();
        if (import.meta.env.DEV) {
          warnLargeCallState([[path, pageInstance], ...layoutPaths.map((layoutPath, index) => [layoutPath, layoutInstances[index]] as const),
            ['/src/App', appInstance]], routerContext.rpcBodyLimits?.jsonBytes ?? RPC_JSON_REQUEST_MAX_BYTES);
        }

        // For durable-object transport, emit the page's one realtime target
        // (the WebSocket proxy recomputes and compares it) and the routePath
        // the client WebSocket connection needs.
        if (pageOptions?.transport === 'durable-object') {
          // Process-local runtimes name the shared instance exactly as Cloudflare
          // names its Durable Object, so a page behaves the same on both.
          // Cloudflare addresses the object by the string form of its id.
          const target: string = options.runtimeAdapter
            ? doIdName
            : c.env.COSSACK_OBJECT.idFromName(doIdName).toString();
          pageInitialState.realtimeTarget = target;
          pageInitialState.realtime = { owner: 'page', target };
          if (pageInitialState.metadata) pageInitialState.metadata.routePath = filePathToRoutePath(path);
        }

        const kind = classifyRoute(filePathToHttpRoute(path));
        const boundary = kind === '404' || kind === 'error';
        if (boundary && pageInitialState.metadata) pageInitialState.metadata.routePath = path;
        const finalInitialState = {
          ...pageInitialState,
          // Once for the page, its layouts and the App: component states omit it.
          user: toPublicUser(user),
          routePath: boundary ? path : filePathToRoutePath(path),
          componentPath: path,
          _cossackBoundary: boundary ? { type: kind, source: path } : undefined,
          componentRouteId: routePathToIdMap.get(path),
          appRouteId: 'cossack_app', // Route ID for the App component (root)
          pathname: c.req.path,
          channels: pageOptions?.channels || ['global'],
          transport: pageOptions?.transport || 'http',
          scopeKey,
          _app_state: appInstance.getInitialState(),
          _layout_stack: layoutPaths.map((p) => ({
            path: p,
            state: layoutStates[p],
            componentRouteId: routePathToIdMap.get(p),
          })), // Keep file paths and their RPC target IDs for layouts
          // Localization: hydrate the active locale's catalog (and the default
          // fallback if different) so `__()` works on the client immediately.
          // Other locales are dynamic-imported on demand by `setLocale()`.
          __cossackLang: buildLocaleHydrationData(),
          runtime: runtimeInfo,
          ...(Object.keys(realtimeComponentTargets).length ? { realtimeComponents: realtimeComponentTargets } : {}),
        };

        c.header('X-Cossack-Request-Id', failureContext.requestId);
        c.header('Content-Type', 'text/html');
        // Personalized HTML must never be stored by shared caches.
        if (user) c.header('Cache-Control', 'private, no-store');
        const manifest = await getManifest(c.env);
        const modulePreloads = getModulePreloads(manifest, path, layoutPaths, sources);
        return c.body(
          renderRoot({
            body: finalHtml,
            initialState: finalInitialState,
            manifest,
            headTags,
            componentStyles,
            inlineCss,
            modulePreloads,
            htmlTemplate: options.htmlTemplate,
            lang: getLocale(),
            localePreloadHref: getLocalePreloadHref(manifest),
          }),
        );
      } catch (err) {
        const denial = getAuthorizationFailure(err);
        if (denial) {
          const requestId = c.res.headers.get('X-Cossack-Request-Id') ?? crypto.randomUUID();
          c.header('X-Cossack-Request-Id', requestId);
          if (wantsHtmlDocument(c)) return renderDenialDocument(c, denial, path, requestId);
          return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
        }
        c.header('X-Cossack-Request-Id', failureContext.requestId);
        logServerFailure(failureContext, 'ssr', 'render', 'COSSACK_SSR_INTERNAL', err);
        const errorPage = findNearestSpecialPage(path, 'error');
        if (errorPage && path !== errorPage.path) {
          c.status(500);
          return renderBoundary(errorPage.component, errorPage.path, c, { type: 'error', status: 500, requestId: failureContext.requestId });
        }
        return c.html(plainFailure('COSSACK_SSR_INTERNAL', failureContext), 500);
      } finally {
        for (const instance of requestComponents.reverse()) {
          try { await instance.destroyAsync(); }
          catch (error) { logServerFailure(failureContext, 'ssr', 'component-cleanup', 'COSSACK_SSR_CLEANUP_FAILED', error); }
        }
        try { await requestServiceScope.disposeAsync(); }
        catch (error) { logServerFailure(failureContext, 'ssr', 'service-cleanup', 'COSSACK_SSR_CLEANUP_FAILED', error); }
      }
    };
  };

  /** Development diagnostics retain correlation without publishing application exceptions. */
  const plainFailure = (code: string, context: { requestId: string; route: string }) => import.meta.env.DEV
    ? `<h1>Internal Server Error</h1><pre>${code}
Request ID: ${escapeHtml(context.requestId)}
Route: ${escapeHtml(context.route)}</pre>`
    : '<h1>Internal Server Error</h1>';

  /** `info` is what the boundary page reads as `this.boundary`, on the server and after hydration. */
  const renderBoundary = async (component: new () => Cossack, path: string, c: Context, info: CossackBoundaryInfo) => {
    c.set(BOUNDARY_CONTEXT_KEY as never, info as never);
    const middlewares = getMiddlewares(path);
    const handler = createSsrHandler(component, path, Reflect.getMetadata('page:options', component));
    // Preserve Hono's original route index and the selected parameter proxy.
    let index = -1;
    const dispatch = async (position: number): Promise<void> => {
      if (position <= index) throw new Error('next() called multiple times');
      index = position;
      const middleware = middlewares[position];
      if (!middleware) { c.res = await handler(c); return; }
      const response = await middleware(c, () => dispatch(position + 1));
      if (response instanceof Response) c.res = response;
    };
    await dispatch(0);
    return c.res;
  };

  /** Route patterns of functional HTTP handlers. Their failures are never HTML documents. */
  const endpointRoutes = new Set<string>();
  /** Routes whose module loads on first use (development), each with its loader. */
  const deferredRoutes = new Map<string, () => Promise<unknown>>();
  /** Hono route pattern -> handler file path, for handler routes. */
  const endpointPathByRoute = new Map<string, string>();
  /** Whether the route that ran is a functional endpoint (not one a skipped plugin route only matched). */
  /**
   * Whether the host has the plugin on, asked once per request and plugin. While answering a
   * failure, a hook that throws counts as off (as the CMS hook answers), so the error handler
   * itself never fails.
   */
  const pluginAnswers = Symbol('cossack.pluginActive');
  const pluginActiveOnce = (c: Context, owner: string): Promise<boolean> => {
    if (!options.isPluginActive) return Promise.resolve(true);
    const store = c as unknown as { [pluginAnswers]?: Map<string, Promise<boolean>> };
    const answers = store[pluginAnswers] ??= new Map();
    let answer = answers.get(owner);
    if (!answer) {
      answer = Promise.resolve().then(() => options.isPluginActive!(owner, c)).then(Boolean, () => false);
      answers.set(owner, answer);
    }
    return answer;
  };
  /** Whether a route belongs to a plugin the request's host has turned off. */
  const inactiveRoute = async (c: Context, route: string): Promise<boolean> => {
    const file = pagePathByRoute.get(route) ?? endpointPathByRoute.get(route);
    const owner = file ? owners[file] : undefined;
    return Boolean(owner && !(await pluginActiveOnce(c, owner)));
  };
  const matchedEndpoint = async (c: Context): Promise<boolean> => {
    const ran = runningRoute(c);
    if (ran !== undefined) return endpointRoutes.has(ran);
    // A route that has not run yet is a page or an endpoint only once its module is loaded.
    for (const route of c.req.matchedRoutes) await deferredRoutes.get(route.path)?.();
    for (const route of c.req.matchedRoutes) if (endpointRoutes.has(route.path) && !(await inactiveRoute(c, route.path))) return true;
    return false;
  };

  /** Unknown-URL resolvers without the pages of the given inactive plugins, compiled once per set. */
  const resolversExcluding = new Map<string, ReturnType<typeof createNotFoundResolver>>();
  const resolveNotFoundExcluding = (plugins: ReadonlySet<string>) => {
    const key = [...plugins].sort().join(',');
    let resolver = resolversExcluding.get(key);
    if (!resolver) {
      if (resolversExcluding.size >= 32) resolversExcluding.clear();
      resolver = createNotFoundResolver(Object.keys(pages).filter(path => !plugins.has(owners[path] ?? '')));
      resolversExcluding.set(key, resolver);
    }
    return resolver;
  };

  /**
   * The response for a URL no route owns, and for a route of an inactive plugin.
   * API paths, transports and clients that ask for JSON (but not HTML) get a
   * machine-readable 404. Every other request, including a browser form POST to
   * a page path, renders the nearest HTML 404 boundary. A boundary of an
   * inactive plugin does not render; the next source ancestor's does.
   */
  /** The nearest not-found page for the URL, skipping pages of plugins the host turned off. */
  const resolveActiveNotFound = async (c: Context) => {
    const inactive = new Set<string>();
    let selected = resolveNotFound(c.req.path);
    while (selected && options.isPluginActive) {
      const owner = owners[selected.path];
      if (!owner || await pluginActiveOnce(c, owner)) break;
      inactive.add(owner);
      selected = resolveNotFoundExcluding(inactive)(c.req.path);
    }
    return selected;
  };
  const renderNotFound = async (c: Context): Promise<Response> => {
    const accept = c.req.header('accept') ?? '';
    const wantsJson = /\bapplication\/(?:[\w.+-]+\+)?json\b/i.test(accept) && !/\btext\/html\b/i.test(accept);
    if (classifyRoute(c.req.path) === 'api' || TRANSPORT_PATH.test(c.req.path) || wantsJson) {
      return c.json({ error: 'Not Found', code: 'COSSACK_NOT_FOUND' }, 404);
    }
    const selected = await resolveActiveNotFound(c);
    if (selected) {
      const chosen = selected;
      const component = getModuleDefault(pages[chosen.path] as object) as new () => Cossack;
      const context = withRuntimeRouteParams(c, chosen.params);
      c.status(404);
      // The id the page's response carries, made now so the page can show it.
      const { requestId } = createServerFailureContext(c, { route: filePathToHttpRoute(chosen.path), action: 'render',
        runtime: options.runtimeAdapter?.name ?? 'cloudflare' });
      return runWithContext(context, () => renderBoundary(component, chosen.path, context, { type: '404', status: 404, requestId }));
    }
    return c.text('404 Not Found', 404);
  };

  /**
   * Browser navigations that are denied (401/403) render the nearest error
   * boundary with the denial status, like SSR failures render it with 500.
   * Without a usable boundary (or when the boundary itself is denied) a
   * minimal HTML document carries the status instead.
   */
  const renderDenialDocument = async (
    c: Context, denial: { status: 401 | 403; message: string }, anchorPath: string | undefined, requestId: string,
  ): Promise<Response> => {
    c.header('X-Cossack-Request-Id', requestId);
    // A denial is never cached, whatever an earlier middleware set.
    c.header('Cache-Control', 'private, no-store');
    const errorPage = anchorPath ? findNearestSpecialPage(anchorPath, 'error') : null;
    if (errorPage && anchorPath !== errorPage.path) {
      try {
        c.status(denial.status);
        return await renderBoundary(errorPage.component, errorPage.path, c, { type: 'error', status: denial.status, requestId });
      } catch (error) {
        logServerFailure(createServerFailureContext(c, { route: filePathToHttpRoute(errorPage.path), action: 'render',
          runtime: options.runtimeAdapter?.name ?? 'cloudflare' }), 'ssr', 'render', 'COSSACK_SSR_INTERNAL', error);
      }
    }
    return c.html(`<h1>${escapeHtml(denial.message)}</h1>`, denial.status);
  };

  /**
   * A browser navigation whose middleware failed renders the nearest error page with
   * status 500, like a page that fails while it renders. The middleware that failed does
   * not run again; the error page's own middleware that has not run yet does. Without a
   * usable error page, a minimal HTML document carries the status.
   */
  const renderFailureDocument = async (
    c: Context, anchorPath: string | undefined, failure: { requestId: string; route: string },
  ): Promise<Response> => {
    c.header('X-Cossack-Request-Id', failure.requestId);
    // A failure is never cached, whatever an earlier middleware set.
    c.header('Cache-Control', 'private, no-store');
    const errorPage = anchorPath ? findNearestSpecialPage(anchorPath, 'error') : null;
    if (errorPage && anchorPath !== errorPage.path) {
      try {
        c.status(500);
        return await renderBoundary(errorPage.component, errorPage.path, c, { type: 'error', status: 500, requestId: failure.requestId });
      } catch (error) {
        logServerFailure(createServerFailureContext(c, { route: filePathToHttpRoute(errorPage.path), action: 'render',
          runtime: options.runtimeAdapter?.name ?? 'cloudflare' }), 'ssr', 'render', 'COSSACK_SSR_INTERNAL', error);
      }
    }
    return c.html(plainFailure('COSSACK_REQUEST_INTERNAL', failure), 500);
  };

  // Transport routes, registered before application routes. The build rejects
  // routes at these paths using the same TRANSPORT_ROUTES.
  if (import.meta.env.DEV) {
    app.use(TRANSPORT_ROUTES.rpc, developmentRpcEvidence());
    app.use(TRANSPORT_ROUTES.upload, developmentRpcEvidence());
  }
  app.use(TRANSPORT_ROUTES.rpc, protectTransport(routerContext));
  app.use(TRANSPORT_ROUTES.upload, protectTransport(routerContext));
  app.use(TRANSPORT_ROUTES.sse, protectTransport(routerContext));
  // Each component has one realtime connection: `/ws/:id`, where `id` is the
  // server-computed target emitted during SSR. The server recomputes it below.
  app.use(TRANSPORT_ROUTES.websocket, protectTransport(routerContext));
  if (options.runtimeAdapter?.handleWebSocketUpgrade) {
    app.get(TRANSPORT_ROUTES.websocket, async (c) => {
      if (!isOriginAllowed(c.req.header('origin'), c.req.url, options.allowedOrigins)) {
        return c.text('Origin not allowed', 403);
      }
      const target = c.req.param('id');
      // The owner, page and params are client input; protectTransport already
      // ran the guards for the same resolution.
      const resolved = resolveRealtimeConnection(routerContext, name => c.req.query(name));
      if ('error' in resolved) return c.text(resolved.message, resolved.status);
      const { owner, Component: ComponentClass, guardPath, params: routeParams } = resolved.target;
      try {
        assertRuntimeTransportSupport(options.runtimeAdapter, owner.options);
      } catch (error) {
        return c.text(error instanceof Error ? error.message : String(error), 400);
      }
      // The target is recomputed from the owner, never trusted from the
      // client: without `scope`, one shared instance per page plus route
      // params (or per layout plus its own params), as on Cloudflare; with
      // `scope`, the owner plus its scope key. A scope function that throws or
      // returns no key rejects the upgrade (fail closed).
      const componentContext = withRuntimeRouteParams(c, routeParams);
      const scopeKey = await realtimeConnectionScopeKey(componentContext, owner);
      const objectName = async (context: Context) =>
        realtimeInstanceName(owner, await resolveRealtimeOwnerScope(context, owner), routeParams);
      const expectedTarget = realtimeInstanceName(owner, owner.options?.scope ? scopeKey : undefined, routeParams);
      let rejectAuthorization = target !== expectedTarget;

      const pathname = c.req.query('pathname') || '/';
      const user = c.get('user');
      let identity: Awaited<ReturnType<typeof captureRealtimeIdentity>>;
      try { identity = await captureRealtimeIdentity(c); }
      catch { identity = null; rejectAuthorization = true; }
      const originalUserId = (user as { id?: unknown } | undefined)?.id;
      const authSnapshot = snapshotRealtimeRequest(c, routeParams, getLocale());
      // Every action repeats the upgrade's checks: the same guard stack, the
      // same user, and a scope that still names this instance.
      const guards = [...getMiddlewares(guardPath), ...realtimeOwnerMiddlewares(owner)];
      const authorize = async (operation: (fresh: Context) => Promise<void>) => !rejectAuthorization && (await withRealtimeAuthorization(
        authSnapshot, identity, guards, async fresh =>
          fresh.get('user')?.id === originalUserId && await objectName(fresh) === expectedTarget,
        operation,
      )) !== null;
      const runtimeInfo = await resolveRuntimeInfo();
      return options.runtimeAdapter!.handleWebSocketUpgrade!(c, {
        target: expectedTarget,
        componentId: owner.id,
        pathname,
        user,
        context: componentContext,
        authorize,
        rejectAuthorization,
        env: c.env as unknown as Record<string, unknown>,
        createComponent: async () => {
          // A page or layout is built inside its layouts' service scopes, as
          // SSR builds it. A realtime component is shared by every page that
          // embeds it, so it gets a root scope of its own.
          const instance = await createChainedComponent({
            component: ComponentClass, componentPath: owner.id,
            layouts: owner.kind === 'component' ? {} : layouts, owners, routePathToIdMap, scopeKey,
            facilities: { context: componentContext, user, env: c.env },
            bootstrap: { context: componentContext, user, env: c.env, runtime: runtimeInfo, page: pathname },
          });
          try { instance._render(); }
          catch (error) { await instance.destroyAsync(); throw error; }
          return instance;
        },
      });
    });
  } else {
    app.get(TRANSPORT_ROUTES.websocket, handleWebSocketProxy(routerContext));
  }
  app.get(TRANSPORT_ROUTES.sse, handleSseEndpoint(routerContext));
  // JSON and multipart differ only at decoding. Ownership, validation,
  // streaming, cookies and cleanup use the same action pipeline.
  const handleRpc: Handler = async (c) => {
    const startedAt = performance.now();
    const body = await readRpcRequest(c, routerContext.rpcBodyLimits);
    const { componentRouteId, action, state, payload, target, scopeKey: clientScopeKey } = body;
    const requestId = c.res.headers.get('X-Cossack-Request-Id') ?? crypto.randomUUID();
    if (typeof action !== 'string' || !action) return c.json({ error: 'Invalid action', code: 'COSSACK_RPC_REQUEST_INVALID', requestId }, 400);
    // Materialize prepared middleware headers before an action can return an
    // independently constructed stream Response. Hono merges an existing res,
    // but otherwise drops prepared headers when assigning that raw Response.
    c.res.headers.set('X-Cossack-Request-Id', requestId);
    const user = c.get('user');
    const runtimeInfo = await resolveRuntimeInfo();
    const runtime = runtimeInfo.adapter ?? (isCloudflareRuntime() ? 'cloudflare-workers' : runtimeInfo.platform);
    const logContextFor = (route: string): RpcFailureContext => ({ requestId, route, action, runtime, startedAt });
    const upload = getRequestUpload(c);
    /** Refuse a call whose file does not arrive the way its method takes it, before the file is read. */
    const refuseUpload = (constructor: unknown, logContext: RpcFailureContext): Response | undefined => {
      const limit = serverMethodUploadLimit(constructor, action);
      if ((limit === undefined) !== (upload === undefined)) {
        return c.json({ error: upload ? `'${action}' does not take a streamed upload` : `'${action}' takes one streamed file`,
          code: 'COSSACK_RPC_REQUEST_INVALID', requestId }, 400);
      }
      if (!upload || limit === undefined || upload.size <= limit) return undefined;
      const error = uploadTooLarge(upload.size, limit);
      logRpcFailure(logContext, 'request', 'COSSACK_RPC_UPLOAD_TOO_LARGE', { bytes: upload.size, limitBytes: limit });
      return c.json({ error: error.message, code: error.code, requestId }, 413);
    };

    // Explicit layout-service RPC. The client addresses the owning layout and
    // stable service slot; no service fields or methods are projected onto a
    // component instance, so component names cannot collide with service names.
    // The service is built under the page the browser is on, with that page's
    // checked route params and server-computed scope key, as during SSR.
    // protectTransport already ran the page's layout and page guards.
    if (body.service !== undefined) {
      const target = resolveServiceRpcTarget(routerContext, body);
      if (!target) return c.json({ error: 'Invalid service target', code: 'COSSACK_RPC_REQUEST_INVALID', requestId }, 400);
      const { ownerPath, slot, pagePath } = target;
      const ownerRouteId = body.service.ownerRouteId as string;
      const logContext = logContextFor(ownerPath);
      const pageContext = withRuntimeRouteParams(c, target.params);

      const requestScope = createRootServiceScope();
      requestScope.bindRequest({ context: pageContext, user, env: c.env });
      let responseOwnsCleanup = false;
      try {
        const pageOptions = Reflect.getMetadata('page:options', getModuleDefault(pages[pagePath]) as object) as PageOptions | undefined;
        const chain = await createServiceScopeChain({
          componentPath: pagePath, layouts, owners, routePathToIdMap, scopeKey: await resolveSseScopeKey(pageContext, pageOptions),
          facilities: { context: pageContext, user, env: c.env }, root: requestScope,
        });
        const ownerScope = chain.layouts.find(layout => layout.path === ownerPath)?.scope;
        if (!ownerScope) return c.json({ error: 'Service owner is not active' }, 400);
        const owned = ownerScope.getOwnedService(slot);
        if (!owned) return c.json({ error: `Unknown service slot '${slot}'` }, 404);

        // A `send: false` field keeps its initial value, whatever the request sent.
        const unsent = unsentStateKeys(owned.instance);
        const safeState = Object.fromEntries(Object.entries(sanitizeServiceState(owned.serviceClass, state))
          .filter(([key]) => !unsent.has(key)));
        ownerScope.hydrateOwnedService(slot, safeState);
        const serviceWrites = recordStateWrites(owned.instance);
        const serviceReplyState = () => replyState(owned.instance, getServiceState(owned.instance), serviceWrites.keys);
        if (!isRpcCallableAction(owned.serviceClass, action)) {
          return c.json({ error: `Action '${String(action)}' is not a callable service method`, code: 'COSSACK_RPC_FORBIDDEN', requestId }, 403);
        }
        const rateLimited = await enforceMethodRateLimit(pageContext, owned.serviceClass, action, `crpc-service:${ownerRouteId}:${slot}`);
        if (rateLimited) return rateLimited;
        const refused = refuseUpload(owned.serviceClass, logContext);
        if (refused) return refused;

        let actionResult: unknown;
        try {
          const validatedServicePayload = await enforceActionInput(owned.serviceClass, action, Array.isArray(payload) ? payload : [], { signal: c.req.raw.signal });
          await enforceActionAuthorization(owned.serviceClass, action, validatedServicePayload, pageContext, c.req.raw.signal);
          if (c.req.raw.signal.aborted) throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.');
          if (import.meta.env.DEV) developmentRpcInvoked(c);
          actionResult = await owned.instance[action](...(validatedServicePayload as any[]));
          if (import.meta.env.DEV) developmentRpcReturned(c, actionResult instanceof Response ? 'native' : 'value');
        } catch (e: any) {
          const denial = getAuthorizationFailure(e);
          if (denial) return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
          if (e instanceof RpcError && e.code === 'COSSACK_RPC_CANCELLED') {
            return Response.json({ error: e.message, code: e.code, requestId }, { status: 499 });
          }
          if (isActionValidationError(e)) {
            return c.json({ error: e.message, code: 'COSSACK_VALIDATION_FAILED',
              fieldErrors: e.fieldErrors, requestId }, 400);
          }
          if (isClientVisibleError(e)) {
            return c.json({ error: e.message, code: 'COSSACK_RPC_CLIENT_ERROR', requestId }, 400);
          }
          reportServerFailure(logRpcFailure(logContext, 'action'), e, c);
          return c.json({ error: 'Internal Server Error', code: 'COSSACK_RPC_INTERNAL_ERROR', requestId }, 500);
        }
        // Generator results stream through the same response-local protocol as
        // component calls; the stream owns request-scope cleanup until it ends.
        if (isRpcStream(actionResult)) {
          const finishResponseLifetime = retainResponseLifetime(c);
          const response = createRpcStreamResponse({
            ...(import.meta.env.DEV ? { developmentTrace: developmentRpcStream(c, requestId) } : {}),
            result: actionResult, requestId, signal: c.req.raw.signal, logContext,
            getState: serviceReplyState,
            cleanup: async () => {
              try { await requestScope.disposeAsync(); }
              finally {
                try { await upload?.finish(c.req.raw, unreadBodyLimit); }
                finally { await finishResponseLifetime?.(); }
              }
            },
          });
          responseOwnsCleanup = true;
          upload?.retain();
          return response;
        }

        const responseLimit = serverMethodResponseLimit(owned.serviceClass, action) ?? routerContext.rpcResponseLimit!;
        const send = (data: Record<string, unknown>) => rpcJsonResponse(c, data, responseLimit, logContext);
        const redirectResponse = await rpcRedirectResponse(c, actionResult, send);
        if (redirectResponse) return redirectResponse;
        if (actionResult instanceof Response) {
          const finishResponseLifetime = retainResponseLifetime(c);
          responseOwnsCleanup = true;
          upload?.retain();
          return await retainRpcResponseBody(actionResult, c.req.raw.signal, async () => {
            try { await requestScope.disposeAsync(); }
            finally {
              try { await upload?.finish(c.req.raw, unreadBodyLimit); }
              finally { await finishResponseLifetime?.(); }
            }
          }, import.meta.env.DEV ? developmentRpcNative(c, requestId) : undefined, logContext);
        }
        const serialized = serializeRpcResult(actionResult, serviceReplyState());
        return send({
          _cossack_service_state: serialized.state,
          ...(serialized.value !== undefined ? { _cossack_return: serialized.value } : {}),
        });
      } catch (error) {
        const denial = getAuthorizationFailure(error);
        if (denial) return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
        if (!isActionValidationError(error) && !isClientVisibleError(error) &&
            !(error instanceof RpcError && error.code === 'COSSACK_RPC_CANCELLED')) {
          reportServerFailure(logRpcFailure(logContext, 'request'), error, c);
        }
        return c.json({ error: error instanceof RpcError ? error.message : 'Internal Server Error',
          code: error instanceof RpcError ? error.code : 'COSSACK_RPC_INTERNAL_ERROR', requestId }, 500);
      } finally {
        // Match component RPC: await scoped-service cleanup so onDispose
        // hooks finish before the response completes.
        if (!responseOwnsCleanup) await requestScope.disposeAsync();
      }
    }

    // The page's route params, checked as protectTransport checked them before
    // running the guards. The component, its scope key and its actions see them.
    const resolved = resolveComponentRpcTarget(routerContext, body);
    if ('error' in resolved) {
      return resolved.error === 'component' ? c.json({ error: 'Invalid component ID' }, 400)
        : c.json({ error: 'Invalid route params', code: 'COSSACK_RPC_REQUEST_INVALID', requestId }, 400);
    }
    const { componentPath } = resolved.target;
    const logContext = logContextFor(componentPath);

    let ComponentClass: new (...args: any[]) => Cossack;
    if (componentPath === '/src/App') {
      ComponentClass = options.AppComponent ?? RouterFallbackApp;
    } else {
      const module = pages[componentPath] || layouts[componentPath];
      if (!module) return c.json({ error: 'Component not found' }, 404);
      ComponentClass = getModuleDefault(module as object) as new (...args: any[]) => Cossack;
      if (typeof ComponentClass !== 'function') return c.json({ error: 'Invalid component' }, 500);
    }
    // Resolve and authorize scope before constructors, rendering, or user actions.
    const targetPageOptions = Reflect.getMetadata('page:options', ComponentClass) as PageOptions | undefined;
    let effectiveScopeKey = await resolveSseScopeKey(c, undefined);
    let componentContext: Context = withRuntimeRouteParams(c, resolved.target.params);
    if (targetPageOptions?.transport === 'sse') {
      effectiveScopeKey = await resolveSseScopeKey(componentContext, targetPageOptions);
      if (clientScopeKey !== effectiveScopeKey) return c.json({ error: 'Invalid SSE scope' }, 403);
    }

    // Cloudflare's distributed backend serializes scope actions inside the
    // coordinator Durable Object and hydrates them from the authoritative
    // snapshot instead of the browser's state. Node keeps executing
    // against the process-local store.
    const sseStub = targetPageOptions?.transport === 'sse'
      ? getSseScopeStub(c.env, componentRouteId, effectiveScopeKey) : undefined;
    if (targetPageOptions?.transport === 'sse' && !sseStub && isCloudflareRuntime()) {
      return sseBindingMissingResponse();
    }

    const actionCancellation = sseStub ? new AbortController() : undefined;
    if (actionCancellation) componentContext = withRpcSignal(componentContext, actionCancellation.signal);

    const requestScope = createRootServiceScope();
    requestScope.bindRequest({ context: componentContext, user, env: c.env });
    let componentInstance: Cossack | undefined;
    let responseOwnsCleanup = false;
    let finishResponseLifetime: (() => Promise<void>) | undefined;
    let cleanupPromise: Promise<void> | undefined;
    const cleanup = () => cleanupPromise ??= (async () => {
      try { await componentInstance?.destroyAsync(); }
      finally {
        try { await requestScope.disposeAsync(); }
        finally {
          try { await upload?.finish(c.req.raw, unreadBodyLimit); }
          finally { await finishResponseLifetime?.(); }
        }
      }
    })();

    // Apply received state to a component instance. First restrict to the
    // component's own @State keys (sanitizeClientState) to block overwrites of
    // internal/security-sensitive props. Then also apply keys in the instance's
    // actual public state — covers @State from injected @Service dependencies
    // (synced into the container) which must round-trip or per-action service
    // state would reset on every call.
    // A `send: false` field keeps its initial value, whatever the request (or an SSE
    // snapshot) holds: the reply carries it only when the method assigns it.
    const applyReceivedState = (instance: any, source: Record<string, unknown> | undefined) => {
      const unsent = unsentStateKeys(instance);
      const safeState = sanitizeClientState(instance.constructor, source);
      for (const key in safeState) {
        if (!unsent.has(key)) instance[key] = safeState[key];
      }
      const publicStateKeys = new Set(Object.keys(instance.getPublicState()));
      if (source && typeof source === 'object') {
        for (const key of Object.keys(source)) {
          if (key in safeState || unsent.has(key)) continue;
          if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
          if (publicStateKeys.has(key)) instance[key] = (source as Record<string, unknown>)[key];
        }
      }
    };

    const runComponentAction = async (
      authoritativeState: Record<string, unknown> | undefined,
    ): Promise<Response> => {
      try {
        if (componentContext.req.raw.signal.aborted) throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.');
        const { scope: activeScope } = await createServiceScopeChain({
          componentPath, layouts, owners, routePathToIdMap, scopeKey: effectiveScopeKey,
          facilities: { context: componentContext, user, env: c.env }, root: requestScope,
        });
        componentInstance = createInstance(ComponentClass, { serviceScope: activeScope });
        componentInstance.__cossack_rpcOwner = componentPath;
        const coordinatorRuntime = sseStub ? attachCoordinatorRuntime(componentInstance, sseStub) : undefined;
        await componentInstance.bootstrap({ context: componentContext, user, env: c.env, runtime: runtimeInfo, skipInit: true });
        if (authoritativeState !== undefined) applyReceivedState(componentInstance, authoritativeState);
        else if (!target || target === componentInstance._id) applyReceivedState(componentInstance, state);
        // A call to the page or layout itself is refused before its tree is rendered; a child
        // target exists only after rendering, and is checked below.
        if ((!target || target === componentInstance._id) && !isRpcCallableActionOrService(componentInstance, action)) {
          return c.json({ error: `Action '${action}' is not a callable server method`, code: 'COSSACK_RPC_FORBIDDEN', requestId }, 403);
        }
        componentInstance.__renderRpcTarget();
        let targetInstance: any = componentInstance;
        if (target && target !== targetInstance._id) {
          if (targetInstance.activeComponents.has(target)) targetInstance = targetInstance.activeComponents.get(target);
          else return c.json({ error: `Target component '${target}' not found`, code: 'COSSACK_RPC_NOT_FOUND', requestId }, 404);
        }

        // On the coordinator path the authoritative scope snapshot replaces the
        // browser snapshot, so a stale tab cannot overwrite shared state. Child
        // targets still receive the client state because the scope tracks the
        // page's public state, not child-local state. Hydrate the page before
        // rendering so conditional children match the authoritative snapshot.
        if (authoritativeState !== undefined) {
          if (targetInstance !== componentInstance) applyReceivedState(targetInstance, state);
        } else {
          applyReceivedState(targetInstance, state);
        }

        // Authorisation gate: only @Server-registered methods are RPC-callable.
        // Prevents crafted requests from invoking framework-internal methods
        // (bootstrap, getMethod, setProperty, getPublicState, destroy, ...).
        // Includes @Server methods on injected @Service dependencies (forwarded
        // onto the component instance but registered on the service class).
        if (!isRpcCallableActionOrService(targetInstance, action)) {
          return c.json({ error: `Action '${action}' is not a callable server method`, code: 'COSSACK_RPC_FORBIDDEN', requestId }, 403);
        }

        // Rate-limit gate: enforce any @RateLimit declared on the action.
        // If this is a forwarded @Service method, the metadata lives on the service class.
        const rateLimitConstructor = isRpcCallableAction(targetInstance.constructor, action)
          ? targetInstance.constructor
          : getForwardedServerMethodClass(targetInstance, action);

        const rateLimited = await enforceMethodRateLimit(componentContext, rateLimitConstructor, action,
          JSON.stringify(['crpc', componentPath, (rateLimitConstructor as typeof Cossack).name]));
        if (rateLimited) return rateLimited;
        const refused = refuseUpload(getForwardedServerMethodClass(targetInstance, action) ?? targetInstance.constructor, logContext);
        if (refused) return refused;

        if (typeof targetInstance[action] !== 'function') return c.json({ error: `Action '${action}' not found` }, 404);

        // RT-02: enforce @Server({ input }) before the method runs. Coerced
        // values replace the raw payload; failures return stable field errors.
        let validatedPayload: unknown[] = payload as any[];
        try {
          validatedPayload = await enforceActionInput(
            getForwardedServerMethodClass(targetInstance, action) ?? targetInstance.constructor, action, payload || [],
            { signal: componentContext.req.raw.signal });
          await enforceActionAuthorization(getForwardedServerMethodClass(targetInstance, action) ?? targetInstance.constructor,
            action, validatedPayload, componentContext, componentContext.req.raw.signal);
        } catch (validation) {
          const denial = getAuthorizationFailure(validation);
          if (denial) return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
          if (validation instanceof RpcError && validation.code === 'COSSACK_RPC_CANCELLED') {
            return Response.json({ error: validation.message, code: validation.code, requestId }, { status: 499 });
          }
          if (isActionValidationError(validation)) {
            return c.json({ error: validation.message, code: 'COSSACK_VALIDATION_FAILED',
              fieldErrors: validation.fieldErrors, requestId }, 400);
          }
          throw validation;
        }

        if (componentContext.req.raw.signal.aborted) throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.');

        // The `send: false` fields the method assigns come back; the others stay out of the
        // reply and of SSE publications, which would otherwise carry their initial values.
        const targetWrites = recordStateWrites(targetInstance);
        const pageWrites = targetInstance === componentInstance ? targetWrites : recordStateWrites(componentInstance);
        const targetState = () => replyState(targetInstance, targetInstance.getPublicState(), targetWrites.keys);
        const pageState = () => replyState(componentInstance!, componentInstance!.getPublicState(), pageWrites.keys);

        // Await promises before inspecting the result. Awaiting an async generator
        // does not pull it; its response owns iteration and request-context lifetime.
        let actionResult: unknown;
        try {
          if (import.meta.env.DEV) developmentRpcInvoked(c);
          actionResult = await targetInstance[action](...(validatedPayload as any[]));
          if (import.meta.env.DEV) developmentRpcReturned(c, actionResult instanceof Response ? 'native' : 'value');
        } catch (e: any) {
          const denial = getAuthorizationFailure(e);
          if (denial) return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
          if (isActionValidationError(e)) {
            return c.json({ error: e.message, code: 'COSSACK_VALIDATION_FAILED',
              fieldErrors: e.fieldErrors, requestId }, 400);
          }
          if (isClientVisibleError(e)) {
            return c.json({ error: e.message, code: 'COSSACK_RPC_CLIENT_ERROR', requestId }, 400);
          }
          reportServerFailure(logRpcFailure(logContext, 'action'), e, c);
          return c.json({ error: 'Internal Server Error', code: 'COSSACK_RPC_INTERNAL_ERROR', requestId }, 500);
        }
        if (componentContext.req.raw.signal.aborted) {
          if (actionResult instanceof Response) void actionResult.body?.cancel().catch(() => {});
          throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.');
        }
        if (isRpcStream(actionResult)) {
          finishResponseLifetime = retainResponseLifetime(c);
          let localSseCursor: number | undefined;
          const response = createRpcStreamResponse({
            ...(import.meta.env.DEV ? { developmentTrace: developmentRpcStream(c, requestId) } : {}),
            result: actionResult, requestId, signal: componentContext.req.raw.signal, logContext,
            getState: targetState,
            getScopeState: sseStub && targetInstance !== componentInstance ? pageState : undefined,
            getStateCursor: !sseStub && targetPageOptions?.transport === 'sse' && targetInstance === componentInstance
              ? () => localSseCursor : undefined,
            // The coordinator publishes every frame's state itself; only the
            // process-local backend needs the store sync.
            onState: coordinatorRuntime
              ? () => coordinatorRuntime.flush()
              : targetPageOptions?.transport === 'sse'
                ? () => { localSseCursor = syncSseState(`${componentRouteId}:${effectiveScopeKey}`, pageState(), requestId); } : undefined,
            cleanup,
          });
          responseOwnsCleanup = true;
          upload?.retain();
          return response;
        }

        // Ordinary results publish the final scope state once. Through the
        // coordinator this is an explicit publish (the DO passes non-stream
        // responses through without inspecting them); locally it bumps the
        // store's version counter for the polling endpoint.
        const publishScopeState = async () => {
          await coordinatorRuntime?.flush();
          if (sseStub) {
            const snapshot = await sseStub.publish(JSON.stringify(pageState()), requestId);
            if (targetInstance === componentInstance) c.header('X-Cossack-SSE-Cursor', String(snapshot.cursor));
            return;
          }
          if (targetPageOptions?.transport === 'sse') {
            const cursor = syncSseState(`${componentRouteId}:${effectiveScopeKey}`, pageState(), requestId);
            if (targetInstance === componentInstance && cursor !== undefined) c.header('X-Cossack-SSE-Cursor', String(cursor));
          }
          return Promise.resolve();
        };
        const responseLimit = serverMethodResponseLimit(getForwardedServerMethodClass(targetInstance, action) ?? targetInstance.constructor, action)
          ?? routerContext.rpcResponseLimit!;
        const send = (data: Record<string, unknown>) => rpcJsonResponse(c, data, responseLimit, logContext);
        const redirectResponse = await rpcRedirectResponse(c, actionResult, send);
        if (redirectResponse) {
          await publishScopeState();
          return redirectResponse;
        }
        if (actionResult instanceof Response) {
          await publishScopeState();
          finishResponseLifetime = retainResponseLifetime(c);
          responseOwnsCleanup = true;
          upload?.retain();
          return await retainRpcResponseBody(actionResult, componentContext.req.raw.signal, cleanup,
            import.meta.env.DEV ? developmentRpcNative(c, requestId) : undefined, logContext);
        }

        // Get the state of the component that was actually modified
        const serialized = serializeRpcResult(actionResult, targetState());
        await publishScopeState();

        // Non-streaming path: regular method return
        if (serialized.value !== undefined) {
          (serialized.state as any)._cossack_return = serialized.value;
        }

        return send(serialized.state as Record<string, unknown>);
      } catch (error) {
        // Unexpected framework failures (construction, DI, serialization) still
        // produce one JSON RPC error on both backends.
        const denial = getAuthorizationFailure(error);
        if (denial) return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
        if (!isActionValidationError(error) && !isClientVisibleError(error) &&
            !(error instanceof RpcError && error.code === 'COSSACK_RPC_CANCELLED')) {
          reportServerFailure(logRpcFailure(logContext, 'request'), error, c);
        }
        return c.json({ error: error instanceof RpcError ? error.message : 'Internal Server Error',
          code: error instanceof RpcError ? error.code : 'COSSACK_RPC_INTERNAL_ERROR', requestId }, 500);
      } finally {
        if (!responseOwnsCleanup) await cleanup();
      }
    };

    if (sseStub) {
      // A private operation ID is distinct from caller-controlled correlation.
      const operationId = crypto.randomUUID();
      const inRequest = AsyncLocalStorage.snapshot();
      const signal = c.req.raw.signal;
      let cancelSent = false;
      let bodyOwnsCancellation = false;
      let stopBody: (() => void) | undefined;
      const cancel = () => {
        actionCancellation!.abort();
        if (cancelSent) { stopBody?.(); return; }
        cancelSent = true;
        const pending = sseStub.cancel(operationId).catch(error => {
          logRpcFailure(logContext, 'coordinator-cancellation', 'COSSACK_RPC_CLEANUP_FAILED');
        });
        // Incoming disconnect cleanup must survive the cancelled invocation.
        try { c.executionCtx.waitUntil(pending); } catch { /* process-local test adapter */ }
        void pending;
        stopBody?.();
      };
      try {
        if (signal.aborted) return Response.json({ error: 'RPC call was cancelled.', code: 'COSSACK_RPC_CANCELLED', requestId }, { status: 499 });
        const responsePromise = sseStub.execute(
          snapshot => inRequest(async () => runWithContext(componentContext,
            () => runComponentAction(JSON.parse(snapshot)))),
          operationId, async () => { actionCancellation!.abort(); },
        );
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) cancel();
        const response = await responsePromise;
        if (signal.aborted) {
          cancel();
          void response.body?.cancel().catch(() => {});
          return Response.json({ error: 'RPC call was cancelled.', code: 'COSSACK_RPC_CANCELLED', requestId }, { status: 499 });
        }
        if (!response.body) return response;
        const reader = response.body.getReader();
        let closed = false;
        let output!: ReadableStreamDefaultController<Uint8Array>;
        const finishBody = () => {
          if (closed) return;
          closed = true;
          signal.removeEventListener('abort', cancel);
          reader.releaseLock();
        };
        stopBody = () => {
          if (closed) return;
          void reader.cancel().catch(() => {});
          finishBody();
          try { output.close(); } catch { /* consumer already cancelled */ }
        };
        const ownedBody = new ReadableStream<Uint8Array>({
          start: controller => { output = controller; },
          pull: async controller => {
            if (closed) return;
            try {
              const next = await reader.read();
              if (closed) return;
              if (next.done) { finishBody(); controller.close(); }
              else controller.enqueue(next.value);
            } catch (error) {
              if (closed) return;
              logRpcFailure(logContext, 'coordinator-stream');
              finishBody(); controller.error(error);
            }
          },
          cancel,
        }, { highWaterMark: 0 });
        bodyOwnsCancellation = true;
        if (signal.aborted) cancel();
        return new Response(ownedBody, { status: response.status, statusText: response.statusText, headers: response.headers });
      } catch (error) {
        await cleanup();
        logRpcFailure(logContext, 'coordinator-action');
        return c.json({ error: 'Internal Server Error', code: 'COSSACK_RPC_INTERNAL_ERROR', requestId }, 500);
      } finally {
        if (!bodyOwnsCancellation) signal.removeEventListener('abort', cancel);
        if (!responseOwnsCleanup) await cleanup();
      }
    }
    return runComponentAction(undefined);
  };
  app.post(TRANSPORT_ROUTES.rpc, handleRpc);
  app.post(TRANSPORT_ROUTES.upload, handleRpc);

  // Register all routes.
  //
  // Sort by route specificity (literal > param > catch-all) before registering
  // so that a static sibling like `/dashboard/users/new` is registered before
  // `/dashboard/users/:id`. Hono's RegExpRouter otherwise lets an
  // earlier-registered param route shadow a later static sibling at the same
  // path position — and `import.meta.glob` yields keys in lexicographic order,
  // where `[id]` sorts before `new`, which broke `/dashboard/users/new`
  // (matched `:id = 'new'`). See `compareHttpRoutes` for the comparator.
  const apiHandlerOptions = (componentPath: string) => ({
    componentPath, layouts, owners, routePathToIdMap, runtimeInfo: resolveRuntimeInfo,
    maxBodyBytes: options.rpc?.maxUploadBytes ?? RPC_UPLOAD_REQUEST_MAX_BYTES,
  });
  const pagePaths = resolvePageRouteFiles(Object.keys(pages)).sort((a, b) =>
    compareHttpRoutes(filePathToHttpRoute(a), filePathToHttpRoute(b)),
  );
  /** Where a route's handlers go: `null` is path middleware, `ALL` every method. */
  type RouteTarget = { add(method: string | null, handler: Handler | Middleware): void };
  /** Register what the module at `path` answers: a page, its HTTP methods, or a functional handler. */
  const registerRoute = (target: RouteTarget, path: string, httpRoute: string, module: any): void => {
    const mainExport = getModuleDefault(module);

    // 1. Check if it's a Cossack Component
    if (mainExport && typeof mainExport === 'function' && mainExport.prototype instanceof Cossack) {
      const PageComponent = mainExport as new () => Cossack;
      const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', PageComponent);
      const combinedMiddlewares = getMiddlewares(path);

      // Register path-scoped middleware once so it runs ahead of every method handler
      // on this route. Hono types route handlers as a fixed-length tuple, so a
      // variable-length middleware spread can't be type-checked — `app.use` avoids that
      // and lets the handlers below be registered as plain single-handler routes.
      const pageOwner = owners[path];
      if (pageOwner) target.add(null, routeGate(path, pageOwner));
      const step = <H extends (c: Context, next: Next) => unknown>(handler: H): H => pageOwner ? skippable(path, handler) : handler;
      target.add(null, step(markRoute(httpRoute)));
      for (const middleware of combinedMiddlewares) {
        target.add(null, step(middleware));
      }
      // A class that does not override render() is a pure API route: GET must
      // return JSON (via the API handler) rather than render HTML. A class that
      // overrides render() is a page, so GET renders HTML through the SSR
      // handler as usual (it may still expose post/put/etc. as JSON endpoints).
      const isApiRoute =
        pageOptions?.transport === 'http' &&
        !getAuthoredRouteMember(PageComponent, 'render');

      if (isApiRoute) {
        // GET -> JSON. `get()` is the canonical HTTP-GET handler; `init()` is
        // kept as a server-side alias for backward compatibility.
        target.add('GET', step(createApiHandler(PageComponent, ['get', 'init'], apiHandlerOptions(path))));
      } else {
        const ssrHandler = createSsrHandler(PageComponent, path, pageOptions);
        target.add('GET', step(ssrHandler));
      }

      // Handle class-based HTTP method handlers for hybrid pages
      // This allows pages to both render HTML AND handle API requests (e.g., form POST)
      if (pageOptions?.transport === 'http') {
        const httpMethods = ['post', 'put', 'patch', 'delete'];
        for (const method of httpMethods) {
          // Only authored methods (stopping before Cossack.prototype) become
          // routes; a framework default can never expose a public verb.
          if (typeof getAuthoredRouteMember(PageComponent, method)?.value === 'function') {
            const handler = createApiHandler(PageComponent, method, apiHandlerOptions(path));
            target.add(method.toUpperCase(), step(pageOptions.allowCrossSiteForms ? handler : refuseCrossSiteForms(handler)));
          }
        }
      }
    }
    // 2. A functional HTTP handler, at any path (`/api/items`, `/webhooks/crm`,
    // `/feed.xml`): a default function handles every method and takes precedence;
    // GET/POST/… exports handle their own (Nuxt/Next style).
    else if (isHttpHandlerExports(module)) {
      endpointRoutes.add(httpRoute);
      endpointPathByRoute.set(httpRoute, path);
      const owner = owners[path];
      if (owner) target.add(null, routeGate(path, owner));
      const step = <H extends (c: Context, next: Next) => unknown>(handler: H): H => owner ? skippable(path, handler) : handler;
      target.add(null, step(markRoute(httpRoute)));
      if (isHandlerFunction(mainExport)) target.add('ALL', step(mainExport));
      for (const method of HTTP_HANDLER_EXPORTS) {
        if (isHandlerFunction(module[method])) target.add(method, step(module[method]));
      }
    }
  };
  const direct = (httpRoute: string): RouteTarget => ({
    add: (method, handler) => method === null ? app.use(httpRoute, handler as Middleware)
      : (app as any)[method === 'ALL' ? 'all' : method.toLowerCase()](httpRoute, handler),
  });
  /**
   * Development: a page's module loads with the first request for its route, so the server
   * starts without evaluating every page. The route keeps its place among the others; its
   * handlers are collected once and run in the order the router would have registered them.
   */
  const deferred = (path: string, httpRoute: string): Middleware => {
    let collected: Promise<{ method: string | null; handler: Handler | Middleware }[]> | undefined;
    const collect = () => collected ??= loadPages!([path]).then(() => {
      const handlers: { method: string | null; handler: Handler | Middleware }[] = [];
      registerRoute({ add: (method, handler) => { handlers.push({ method, handler }); } }, path, httpRoute, pages[path]);
      return handlers;
    }).catch(error => { collected = undefined; throw error; });
    deferredRoutes.set(httpRoute, collect);
    return async (c, next) => {
      const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;
      const chain = (await collect()).filter(entry => entry.method === null || entry.method === 'ALL' || entry.method === method);
      let index = -1;
      const dispatch = async (position: number): Promise<void> => {
        if (position <= index) throw new Error('next() called multiple times');
        index = position;
        const entry = chain[position];
        if (!entry) return next();
        const response = await (entry.handler as Middleware)(c, () => dispatch(position + 1));
        if (response instanceof Response && !c.finalized) c.res = response;
      };
      await dispatch(0);
      return c.finalized ? c.res : undefined;
    };
  };
  for (const path of pagePaths) {
    const httpRoute = filePathToHttpRoute(path);

    if (httpRoute.endsWith('/404') || httpRoute.endsWith('/error')) continue;
    pagePathByRoute.set(httpRoute, path);

    if (loadPages && pages[path] === undefined) app.all(httpRoute, deferred(path, httpRoute));
    else registerRoute(direct(httpRoute), path, httpRoute, pages[path]);
  }

  app.notFound(renderNotFound);

  return app;
}
