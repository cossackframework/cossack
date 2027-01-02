import { logConfigRequirementFailure } from './config-diagnostics.js';
import { logRuntimeFailure } from '@cossackframework/core/server-diagnostics';
import { createServerFailureContext, preparedHeader, keepPreparedHeaders, logServerFailure, reportServerFailure, setServerFailureHandler, type ServerFailureHandler } from './server-logging.js';
export type { ServerFailure, ServerFailureHandler } from './server-logging.js';
import { refuseCrossSiteForms } from './form-origin.js';
import { HTTPException } from 'hono/http-exception';
import { developmentRpcEvidence, developmentRpcInvoked, developmentRpcReturned, developmentRpcStream, developmentRpcNative } from './transports/development-trace.js';
import { getModuleDefault } from './module-default.js';
import {
    __createStateChanges, __lockedStateKeys, __openSealedState, __SEALED_STATE_KEY, __sealState, __WIRE_UNDEFINED, type __SealContext, __parseWire,
    __snapshotStateRecord, __stringifyWire, __CLIENT_BUILD_HEADER, __resolveRpcChild, __ServerRenderPass,
} from '@cossackframework/core/internal';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Hono, type Context, type Handler, type Next } from 'hono';
import { matchedRoutes } from './hono-route.js';
import { clientBuild, renderRoot, TemplateHelpers } from './root.js';
import { cachedPage, type PageStore } from './page-cache.js';
import { NAVIGATION_CONTENT_TYPE, NAVIGATION_HEADER, type NavigationPage } from './navigation-page.js';
import {
    Page, PageOptions, Cossack, User, setPublicUserProjection, toPublicUser, type CossackBoundaryInfo, type CossackRuntimeInfo, type Middleware,
    type PublicUserProjection,
} from '@cossackframework/core';
import { BOUNDARY_CONTEXT_KEY } from '@cossackframework/core/internal';
import { bindOwnDurableObjects } from './own-durable-objects.js';
import { RpcError } from '@cossackframework/core';
import {
    createInstance, createRootServiceScope, snapshotRpcValue, getServiceState, isOriginAllowed, isRpcCallableAction, sanitizeClientState, sanitizeServiceState,
    recordStateWrites, replyState, unsentStateKeys, measureCallState, collectServerMethodMetadata,
} from '@cossackframework/core/internal';
import { enforceMethodRateLimit } from '@cossackframework/core/internal';
import { getAuthorizationFailure, isActionValidationError, isClientVisibleError } from '@cossackframework/core';
import { enforceActionInput, enforceActionAuthorization } from '@cossackframework/core/internal';
import { RPC_JSON_RESPONSE_MAX_BYTES, RPC_RESPONSE_LIMIT_HEADER, serverMethodResponseLimit, serverMethodUploadLimit, uploadTooLarge, validateRpcByteLimit } from '@cossackframework/core/internal';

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

function warnLargeCallState(components: readonly (readonly [string, Cossack])[], limit: number): void {
  const inherited = new Set(Object.keys(collectServerMethodMetadata(Cossack)));
  for (const [path, instance] of components) {
    const key = `${path}#${limit}`;
    if (callStateWarnings.has(key)) continue;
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

function serializeRpcResult(value: unknown, state: Record<string, unknown>) {
  return { value: snapshotRpcValue(value, 'value'), state: { ...__snapshotStateRecord(state) } };
}

const sealContext = (c: Context, params?: Record<string, string>): __SealContext => ({
  secret: resolveSecret(c, 'APP_SECRET'), userId: c.get('user')?.id, params,
});

/** The state of a page or layout in the HTML. */
async function browserState(c: Context, instance: Cossack, pageOptions?: PageOptions, params?: Record<string, string>): Promise<ReturnType<Cossack['getInitialState']>> {
  const state = instance.getInitialState();
  // The server keeps the state of a realtime page, so a call cannot change it.
  const serverKeepsState = pageOptions?.transport === 'sse' || pageOptions?.transport === 'websocket';
  const sealed = serverKeepsState ? undefined : await __sealState(instance, state.public, sealContext(c, params));
  return { ...state, ...(sealed ? { seal: sealed.seal } : {}),
    public: Object.fromEntries(Object.entries(state.public).map(([key, value]) => [key, value === undefined ? __WIRE_UNDEFINED : value])) };
}

class ResponseInstead {
  constructor(readonly response: Response) {}
}

/** `init()` can answer with a response, or redirect without returning it. */
function stopForResponse(c: Context, instance: Cossack): void {
  const location = instance.__cossack_response ? undefined : preparedHeader(c, 'Location');
  const response = instance.__cossack_response ?? (location ? c.redirect(location) : undefined);
  if (response) throw new ResponseInstead(response);
}

async function rpcRedirectResponse(c: Context, result: unknown, send: (data: Record<string, unknown>) => Response): Promise<Response | undefined> {
  const response = result instanceof Response ? result : undefined;
  const prepared = (c.finalized ? c.res : c.body(null)).headers;
  const existingCookies = new Set(response ? prepared.getSetCookie() : []);
  for (const value of response?.headers.getSetCookie() ?? []) {
    if (!existingCookies.has(value)) {
      c.header('Set-Cookie', value, { append: true });
      existingCookies.add(value);
    }
  }
  const location = response && response.status >= 300 && response.status < 400
    ? response.headers.get('Location') ?? prepared.get('Location')
    : prepared.get('Location');
  if (!location) return undefined;
  // fetch() follows a redirect to HTML, so send the redirect as JSON.
  await response?.body?.cancel();
  c.header('Location', undefined);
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
import { documentHeaders } from './document-headers.js';
import { notFoundDocument } from './not-found-document.js';
import { CossackElement, escapeHtml, html } from '@cossackframework/renderer';
import { collectComponentStyles, type ComponentStyle } from '@cossackframework/renderer/server';
import {
  handleSseEndpoint,
  readSseState,
  syncSseState,
  registerSseStoreEntry,
  resolveSseScopeKey,
  getSseScopeStub,
  isCloudflareRuntime,
  sseBindingMissingMessage,
  sseBindingMissingResponse,
  hydrateSseScopeState,
  attachCoordinatorRuntime,
  attachLocalSseRuntime,
} from './transports/sse.js';
import { handleWebSocketProxy } from './transports/websocket.js';
import { getRequestUpload } from './transports/upload-stream.js';
import { isRpcBodyRead, readRpcRequest, RPC_JSON_REQUEST_MAX_BYTES, RPC_UPLOAD_REQUEST_MAX_BYTES } from './transports/http.js';
import { discardRequestBody } from './request-body.js';
import { protectTransport } from './transports/security.js';
import { TRANSPORT_ROUTES } from './transport-routes.js';
import { resolveComponentRpcTarget, resolveServiceRpcTarget } from './transports/rpc-target.js';
import { createLocaleMiddleware } from './middlewares/locale.js';
import { createFlashMiddleware, resolveSecret } from './middlewares/flash.js';
import { createRequestContextMiddleware } from './middlewares/request-context.js';
import { runWithContext } from './request-context-als.js';
import { createCorsMiddleware } from './middlewares/cors.js';
import { getLocale, getDefaultLocale } from '@cossackframework/core';
import { getLocaleCatalog } from '@cossackframework/core/internal';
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

import './i18n-globals.js';
import './config-globals.js';

// The server bundle is built before the client manifest exists, so read it at request time.
let _manifest: Record<string, any> | undefined;
async function getManifest(env?: any): Promise<Record<string, any>> {
  if (_manifest !== undefined) return _manifest;
  if (import.meta.env?.DEV) {
    _manifest = {};
    return _manifest;
  }
  // Without a manifest the page links files that do not exist, so fail with a clear error.
  if (!env?.ASSETS?.fetch) throw missingManifest('env.ASSETS is not set');
  let response: Response;
  try {
    // Cloudflare does not serve the `.vite` folder, so the build copies the manifest to this path.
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

function buildLocaleHydrationData(): { locale: string; messages: Record<string, string>; defaultLocale?: string; defaultMessages?: Record<string, string> } | undefined {
  const locale = getLocale();
  const messages = getLocaleCatalog(locale);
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

function getLocalePreloadHref(manifest: Record<string, any>): string | undefined {
  const locale = getLocale();
  if (!locale || locale === getDefaultLocale()) return undefined;
  const entry = manifest[`src/lang/${locale}.json`];
  if (!entry?.file) return undefined;
  return `/${entry.file}`;
}

const { pages, layouts } = registry;
const owners: Record<string, string> = registry.owners ?? {};
const sources: Record<string, string> = registry.sources ?? {};
const loadPages = registry.load;
const HTTP_HANDLER_EXPORTS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] as const;
function isHandlerFunction(value: unknown): value is Handler {
  return typeof value === 'function' && !/^class[\s{]/.test(Function.prototype.toString.call(value));
}
const answersWithResponse = (path: string, handler: Handler): Handler => async (c, next) => {
  const result: unknown = await handler(c, next);
  if (result === undefined || result === null || result instanceof Response || (typeof result === 'object' && 'headers' in result)) return result as Response;
  throw new Error(`[Cossack] ${path} exports a function, so it is an HTTP endpoint and must return a Response. For a page, export a class that extends Cossack.`);
};
function isHttpHandlerExports(module: Record<string, unknown>): boolean {
  const main = getModuleDefault(module);
  if (main !== undefined) return isHandlerFunction(main);
  return HTTP_HANDLER_EXPORTS.some(method => isHandlerFunction(module[method]));
}
function isBoundaryPath(path: string): boolean {
  const kind = classifyRoute(filePathToHttpRoute(path));
  return kind === '404' || kind === 'error';
}
const realtimeComponents: Record<string, new () => Cossack> = realtimeRegistry?.components ?? {};
const realtimeComponentIds = new Map<Function, string>(Object.entries(realtimeComponents).map(([id, Component]) => [Component, id]));

const CSS_INLINE_THRESHOLD = 25600;

let cachedInlineCss: string | null | undefined;

async function getInlineCss(env: any): Promise<string | undefined> {
  if (cachedInlineCss !== undefined) return cachedInlineCss ?? undefined;

  const manifest = await getManifest(env);
  const entry = manifest['src/client/entry-client.ts'];
  if (!entry?.css?.[0]) {
    cachedInlineCss = null;
    return undefined;
  }

  const cssPath = `/${entry.css[0]}`;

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

    cachedInlineCss = null;
    return undefined;
  } catch (e) {
    logRuntimeFailure({ runtime: 'unknown', action: 'inline-client-css' }, 'initialization', 'COSSACK_RUNTIME_FAILED', e);
    cachedInlineCss = null;
    return undefined;
  }
}

export { filePathToRoutePath };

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

function findNearestSpecialPage(pagePath: string, type: '404' | 'error') {
  const path = resolveNearestSpecialPage(pagePath, Object.keys(pages), type, owners);
  return path ? { path, component: getModuleDefault(pages[path] as object) as new () => Cossack } : null;
}

const TRANSPORT_PATH = /^\/(?:crpc|upload)$|^\/(?:sse|ws)\//;

function wantsHtmlDocument(c: Context): boolean {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return false;
  const path = c.req.path;
  if (TRANSPORT_PATH.test(path) || classifyRoute(path) === 'api') return false;
  return (c.req.header('accept') ?? '').toLowerCase().includes('text/html');
}

function wantsJsonOnly(c: Context): boolean {
  const accept = c.req.header('accept') ?? '';
  return /\bapplication\/(?:[\w.+-]+\+)?json\b/i.test(accept) && !/\btext\/html\b/i.test(accept);
}

export interface CreateAppOptions {
  AppComponent?: new (...args: any[]) => any;
  htmlTemplate?: string | ((helpers: TemplateHelpers) => string);
  /** Origins that can send transport requests. Defaults to the same origin. */
  allowedOrigins?: string[];
  /** Request and response limits of server method calls, in bytes. */
  rpc?: {
    /** Largest JSON request, with the component's state. Default 1 MiB, at most 16 MiB. */
    maxRequestBytes?: number;
    /** Largest upload request, with its files. Default 32 MiB. */
    maxUploadBytes?: number;
    /** Largest JSON response. Default 1 MiB, at most 16 MiB. `@Server({ maxResponseBytes })` overrides it. */
    maxResponseBytes?: number;
  };
  /** `autoDetectBrowser` uses the Accept-Language header. It is off because it affects caching and SEO. */
  i18n?: {
    autoDetectBrowser?: boolean;
  };
  runtimeAdapter?: CossackRuntimeAdapter;
  /** Receives every failure the framework answers, with the error. The production log omits the error. */
  onServerFailure?: ServerFailureHandler;
  /** Extra user fields for the browser. Only `id` is sent by default. Do not return secret data. */
  publicUser?: PublicUserProjection;
  /** Return false to hide the pages and handlers of a plugin. Without it every plugin is on. */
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
  // Matches `/dashboard/` as `/dashboard`.
  const app = new Hono<{ Bindings: Env; Variables: { user?: User; db?: any; 'cossack.configContext'?: Pick<ConfigRequirementContext, 'runtime' | 'environment'> } }>({ strict: false });
  app.onError(async (error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    const denial = getAuthorizationFailure(error);
    let ran = runningRoute(c);
    if (ran === undefined) {
      for (const route of matchedRoutes(c)) {
        if (route.path === '*' || !pagePathByRoute.has(route.path) || skipped(c, route.path) || (denial && await inactiveRoute(c, route.path))) continue;
        ran = route.path;
        break;
      }
    }
    ran ??= matchedRoutes(c).findLast(route => route.path !== '*')?.path;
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
    // The page that failed to load can fail again here.
    if (wantsHtmlDocument(c) && !(await matchedEndpoint(c).catch(() => false))) {
      const anchor = (ran ? pagePathByRoute.get(ran) : undefined) ?? (await resolveActiveNotFound(c))?.path;
      return renderFailureDocument(c, anchor, context, error);
    }
    return c.json({ error: 'Internal Server Error', code: 'COSSACK_REQUEST_INTERNAL', requestId: context.requestId }, 500);
  });
  const resolveNotFound = createNotFoundResolver(Object.keys(pages));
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
  const pluginGate = (plugin: string): Middleware => policy(`plugin:${plugin}`, 0, async (c, next) => {
    if (!options.isPluginActive || await options.isPluginActive(plugin, c)) return next();
    return renderNotFound(c);
  });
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

  app.use('*', documentHeaders);

  if (!options.runtimeAdapter) app.use('*', async (c, next) => {
    let context: { exports?: Record<string, unknown> } | undefined;
    try { context = c.executionCtx as typeof context; } catch { }
    bindOwnDurableObjects(c.env as unknown as Record<string, unknown>, context?.exports);
    await next();
  });

  // On Workers, an unread request body breaks the next request on the connection.
  const unreadBodyLimit = options.rpc?.maxUploadBytes ?? RPC_UPLOAD_REQUEST_MAX_BYTES;
  app.use('*', async (c, next) => {
    await next();
    const upload = getRequestUpload(c);
    if (upload?.retained) return;
    upload?.close();
    // Outside Workers, a GET request has no body, and reading it makes the Node.js server build a full Request.
    if (options.runtimeAdapter && (c.req.method === 'GET' || c.req.method === 'HEAD')) return;
    if (!isRpcBodyRead(c)) await discardRequestBody(c.req.raw, unreadBodyLimit);
  });

  app.use('*', createRequestContextMiddleware());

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

  // Before the project's middleware, so a preflight skips sign-in and database work.
  app.use('*', createCorsMiddleware());

  // Before the project's middleware, so it can call setRequestLocale().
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

  setPluginActivity(options.isPluginActive);
  for (const middleware of gatePluginMiddlewares(configuredMiddlewares, () => options.isPluginActive)) {
    app.use('*', middleware as any);
  }

  app.use('*', createFlashMiddleware());
  app.use('*', createAssetsMiddleware(routerContext, { immutable: !options.runtimeAdapter && !import.meta.env?.DEV }));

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
              "transport: 'websocket' but is not in the realtime component registry. Export it from a file under src/ " +
              "and pass @Component() a literal options object with transport: 'websocket' and scope."),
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
    const render = createPageRenderer(PageComponent, path, pageOptions);
    const cache = pageOptions?.cache;
    if (!cache) return render;
    return async (c: Context) => {
      const store = !import.meta.env.DEV && isCloudflareRuntime() ? (caches as unknown as { default: PageStore }).default : undefined;
      const version = `${clientBuild(await getManifest(c.env)) ?? ''}-${getLocale()}`;
      return cachedPage(c, cache, version, store, () => render(c));
    };
  };

  const createPageRenderer = (PageComponent: new () => Cossack, path: string, pageOptions?: PageOptions) => {
    const route = filePathToHttpRoute(path);
    const kind = classifyRoute(route);
    return async (c: Context): Promise<Response> => {
      const failureContext = createServerFailureContext(c, { route,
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

        const scopeKey = await resolveSseScopeKey(c, pageOptions);

        let doInitialState: any = undefined;
        const doIdName = pageOptions?.transport === 'websocket'
          ? realtimeInstanceName({ kind: 'page', id: path, options: pageOptions }, pageOptions.scope ? scopeKey : undefined, c.req.param() || {})
          : '';
        assertRuntimeTransportSupport(options.runtimeAdapter, pageOptions);
        if (!options.runtimeAdapter && pageOptions?.transport === 'websocket' && pageOptions?.stateful === true) {
          try {
            const doBinding = c.env.COSSACK_OBJECT;
            const id = doBinding.idFromName(doIdName);
            const stub = doBinding.get(id);

            const queryParams = new URLSearchParams({
              componentPath: path,
              url: c.req.url,
              params: JSON.stringify(c.req.param() || {}),
            });

            const stateRequest = new Request(`http://dummy.local/state?${queryParams.toString()}`, {
              method: 'GET',
            });
            const stateResponse = await stub.fetch(stateRequest);
            if (stateResponse.ok) {
              const responseData = __parseWire(await stateResponse.text());
              if (Object.keys(responseData.public ?? {}).length) doInitialState = { public: responseData.public };
            }
          } catch (e) {
            logRuntimeFailure({ runtime: 'cloudflare', route: path, action: 'read-state' }, 'initial-state', 'COSSACK_RUNTIME_FAILED', e);
          }
        }

        await appInstance.bootstrap({ context: c, user, env: c.env, runtime: runtimeInfo, page: c.req.path });
        stopForResponse(c, appInstance);

        const layoutStates: Record<string, any> = {};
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
            stopForResponse(c, lInst);
            layoutInstances.push(lInst);
          },
        });

        const pageInstance = createInstance(PageComponent, { serviceScope: activeServiceScope });
        requestComponents.push(pageInstance);
        // clientInit() must call init() here. Nothing else runs it after hydration.
        const hasLoadingTemplate = typeof (pageInstance as any).loadingTemplate === 'function';
        const hasClientInit = typeof (pageInstance as any).clientInit === 'function';
        const shouldSkipInit = hasLoadingTemplate && hasClientInit;

        await pageInstance.bootstrap({
          context: c,
          user,
          env: c.env,
          runtime: runtimeInfo,
          page: c.req.path,
          initialState: doInitialState,
          skipInit: shouldSkipInit || doInitialState !== undefined,
        });
        stopForResponse(c, pageInstance);

        if (shouldSkipInit) {
          (pageInstance as any).loading.init = 1;
        }

        let registerLocalSseState = false;
        if (pageOptions?.transport === 'sse') {
          const componentRouteId = routePathToIdMap.get(path);
          const sseStub = componentRouteId ? getSseScopeStub(c.env, componentRouteId, scopeKey) : undefined;
          if (sseStub) {
            const initialized = await sseStub.initialize(__stringifyWire(pageInstance.getPublicState()));
            if (!initialized.fresh) {
              try { hydrateSseScopeState(pageInstance, __parseWire(initialized.state)); }
              catch { throw new Error('[Cossack SSE] scope state is not valid JSON.'); }
            }
          } else if (isCloudflareRuntime()) {
            throw new Error(`${sseBindingMissingMessage()} (page: ${path})`);
          } else {
            registerLocalSseState = true;
          }
        }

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
          if (pass === 9) throw new Error('[Cossack server$] SSR resources did not stabilize after 10 render passes.');
          await Promise.all(pending);
        }
        await Promise.all(layoutPaths.map(async (layoutPath, index) => {
          layoutStates[layoutPath] = await browserState(c, layoutInstances[index]);
          const target = layoutRealtime[layoutPath];
          if (target) layoutStates[layoutPath].realtime = { owner: 'layout', target };
        }));
        const realtimeComponentTargets = await collectRealtimeComponentTargets(c, [appInstance, ...layoutInstances, pageInstance]);
        if (registerLocalSseState) registerSseStoreEntry(routerContext, path, scopeKey, pageInstance.getPublicState());

        const headTags = Cossack.composeHead(pageInstance, layoutInstances, appInstance);

        c.header('X-Cossack-Request-Id', failureContext.requestId);
        c.header('Content-Type', 'text/html; charset=utf-8');
        if (user) c.header('Cache-Control', 'private, no-store');
        const manifest = await getManifest(c.env);
        const document = { body: finalHtml, manifest, headTags, componentStyles, inlineCss,
          htmlTemplate: options.htmlTemplate, lang: getLocale(), nonce: c.get('secureHeadersNonce') };
        if (pageOptions?.hydrate === false) return c.body(renderRoot({ ...document, hydrate: false }));

        const pageInitialState = await browserState(c, pageInstance, pageOptions, c.req.param() || {});
        if (import.meta.env.DEV) {
          warnLargeCallState([[path, pageInstance], ...layoutPaths.map((layoutPath, index) => [layoutPath, layoutInstances[index]] as const),
            ['/src/App', appInstance]], routerContext.rpcBodyLimits?.jsonBytes ?? RPC_JSON_REQUEST_MAX_BYTES);
        }

        if (pageOptions?.transport === 'websocket') {
          const target: string = options.runtimeAdapter
            ? doIdName
            : c.env.COSSACK_OBJECT.idFromName(doIdName).toString();
          pageInitialState.realtimeTarget = target;
          pageInitialState.realtime = { owner: 'page', target };
          if (pageInitialState.metadata) pageInitialState.metadata.routePath = filePathToRoutePath(path);
        }

        const boundary = kind === '404' || kind === 'error';
        if (boundary && pageInitialState.metadata) pageInitialState.metadata.routePath = path;
        const finalInitialState = {
          ...pageInitialState,
          user: toPublicUser(user),
          routePath: boundary ? path : filePathToRoutePath(path),
          componentPath: path,
          _cossackBoundary: boundary ? { type: kind, source: path } : undefined,
          componentRouteId: routePathToIdMap.get(path),
          appRouteId: 'cossack_app',
          pathname: c.req.path,
          channels: pageOptions?.channels || ['global'],
          transport: pageOptions?.transport || 'http',
          scopeKey,
          _app_state: await browserState(c, appInstance),
          _layout_stack: layoutPaths.map((p) => ({
            path: p,
            state: layoutStates[p],
            componentRouteId: routePathToIdMap.get(p),
          })),
          __cossackLang: buildLocaleHydrationData(),
          runtime: runtimeInfo,
          ...(Object.keys(realtimeComponentTargets).length ? { realtimeComponents: realtimeComponentTargets } : {}),
        };

        const modulePreloads = getModulePreloads(manifest, path, layoutPaths, sources);
        if (c.req.header(NAVIGATION_HEADER)) {
          const page: NavigationPage = { state: finalInitialState, build: clientBuild(manifest), lang: getLocale(), modulePreloads };
          c.header('Content-Type', NAVIGATION_CONTENT_TYPE);
          c.header('Cache-Control', 'private, no-store');
          return c.body(__stringifyWire(page));
        }
        return c.body(
          renderRoot({
            ...document,
            initialState: finalInitialState,
            modulePreloads,
            localePreloadHref: getLocalePreloadHref(manifest),
          }),
        );
      } catch (err) {
        if (err instanceof ResponseInstead) return err.response;
        const denial = getAuthorizationFailure(err);
        if (denial) {
          const requestId = c.res.headers.get('X-Cossack-Request-Id') ?? crypto.randomUUID();
          c.header('X-Cossack-Request-Id', requestId);
          if (wantsHtmlDocument(c)) return renderDenialDocument(c, denial, path, requestId);
          return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
        }
        c.header('X-Cossack-Request-Id', failureContext.requestId);
        if (err instanceof HTTPException) return renderHttpException(c, err, path, failureContext.requestId);
        logServerFailure(failureContext, 'ssr', 'render', 'COSSACK_SSR_INTERNAL', err);
        const errorPage = findNearestSpecialPage(path, 'error');
        const development = wantsHtmlDocument(c) && await developmentFailure(c, err, 'COSSACK_SSR_INTERNAL', failureContext, !!errorPage && path !== errorPage.path);
        if (development) return development;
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

  const renderHttpException = async (c: Context, error: HTTPException, path: string, requestId: string): Promise<Response> => {
    // A boundary page that throws would render itself again.
    if (error.res || error.status < 400 || isBoundaryPath(path) || wantsJsonOnly(c)) return error.getResponse();
    const type = error.status === 404 ? '404' : 'error';
    const boundary = findNearestSpecialPage(path, type);
    if (!boundary) return error.getResponse();
    c.status(error.status);
    return renderBoundary(boundary.component, boundary.path, c, { type, status: error.status, requestId });
  };

  const developmentFailure = async (c: Context, error: unknown, code: string, failure: { requestId: string; route: string }, hasErrorPage: boolean): Promise<Response | undefined> => {
    if (!import.meta.env.DEV || !import.meta.env.COSSACK_ERROR_ROOT || error === undefined) return undefined;
    if (hasErrorPage && c.req.query('cossack-error-page') !== undefined) return undefined;
    const { renderDevelopmentError, APPLICATION_ERROR_QUERY } = await import('./development-error.js');
    const own = new URL(c.req.url);
    own.searchParams.set(APPLICATION_ERROR_QUERY, '');
    c.header('Cache-Control', 'no-store');
    return c.html(renderDevelopmentError(error, {
      root: import.meta.env.COSSACK_ERROR_ROOT, base: import.meta.env.BASE_URL, code, ...failure,
      nonce: c.get('secureHeadersNonce'), ...(hasErrorPage ? { errorPageUrl: own.pathname + own.search } : {}),
    }), 500);
  };

  const plainFailure = (code: string, context: { requestId: string; route: string }) => import.meta.env.DEV
    ? `<h1>Internal Server Error</h1><pre>${code}
Request ID: ${escapeHtml(context.requestId)}
Route: ${escapeHtml(context.route)}</pre>`
    : '<h1>Internal Server Error</h1>';

  const renderBoundary = async (component: new () => Cossack, path: string, c: Context, info: CossackBoundaryInfo) => {
    c.set(BOUNDARY_CONTEXT_KEY as never, info as never);
    const middlewares = getMiddlewares(path);
    const handler = createSsrHandler(component, path, Reflect.getMetadata('page:options', component));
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

  const endpointRoutes = new Set<string>();
  const deferredRoutes = new Map<string, () => Promise<unknown>>();
  const endpointPathByRoute = new Map<string, string>();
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
  const inactiveRoute = async (c: Context, route: string): Promise<boolean> => {
    const file = pagePathByRoute.get(route) ?? endpointPathByRoute.get(route);
    const owner = file ? owners[file] : undefined;
    return Boolean(owner && !(await pluginActiveOnce(c, owner)));
  };
  const matchedEndpoint = async (c: Context): Promise<boolean> => {
    const ran = runningRoute(c);
    if (ran !== undefined) return endpointRoutes.has(ran);
    for (const route of matchedRoutes(c)) await deferredRoutes.get(route.path)?.();
    for (const route of matchedRoutes(c)) if (endpointRoutes.has(route.path) && !(await inactiveRoute(c, route.path))) return true;
    return false;
  };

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
    if (classifyRoute(c.req.path) === 'api' || TRANSPORT_PATH.test(c.req.path) || wantsJsonOnly(c)) {
      return c.json({ error: 'Not Found', code: 'COSSACK_NOT_FOUND' }, 404);
    }
    const selected = await resolveActiveNotFound(c);
    if (selected) {
      const chosen = selected;
      const component = getModuleDefault(pages[chosen.path] as object) as new () => Cossack;
      const context = withRuntimeRouteParams(c, chosen.params);
      c.status(404);
      const { requestId } = createServerFailureContext(c, { route: filePathToHttpRoute(chosen.path), action: 'render',
        runtime: options.runtimeAdapter?.name ?? 'cloudflare' });
      return runWithContext(context, () => renderBoundary(component, chosen.path, context, { type: '404', status: 404, requestId }));
    }
    const accept = c.req.header('accept') ?? '';
    return accept.toLowerCase().includes('text/html') ? c.html(notFoundDocument(getLocale(), c.get('secureHeadersNonce')), 404) : c.text('404 Not Found', 404);
  };

  const renderDenialDocument = async (
    c: Context, denial: { status: 401 | 403; message: string }, anchorPath: string | undefined, requestId: string,
  ): Promise<Response> => {
    c.header('X-Cossack-Request-Id', requestId);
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

  const renderFailureDocument = async (
    c: Context, anchorPath: string | undefined, failure: { requestId: string; route: string }, cause?: unknown,
  ): Promise<Response> => {
    c.header('X-Cossack-Request-Id', failure.requestId);
    c.header('Cache-Control', 'private, no-store');
    const errorPage = anchorPath ? findNearestSpecialPage(anchorPath, 'error') : null;
    const development = await developmentFailure(c, cause, 'COSSACK_REQUEST_INTERNAL', failure, !!errorPage && anchorPath !== errorPage.path);
    if (development) return development;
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

  if (import.meta.env.DEV) {
    app.use(TRANSPORT_ROUTES.rpc, developmentRpcEvidence());
    app.use(TRANSPORT_ROUTES.upload, developmentRpcEvidence());
  }
  if (!import.meta.env?.DEV) for (const route of [TRANSPORT_ROUTES.rpc, TRANSPORT_ROUTES.upload]) app.use(route, async (c, next) => {
    const assets = c.env?.ASSETS as { fetch?: unknown } | undefined;
    const build = assets?.fetch ? clientBuild(await getManifest(c.env).catch(() => undefined)) : undefined;
    // Hono builds the response again for a header that comes after it.
    if (build) c.header(__CLIENT_BUILD_HEADER, build);
    await next();
    if (build && !c.res.headers.has(__CLIENT_BUILD_HEADER)) c.header(__CLIENT_BUILD_HEADER, build);
  });
  app.use(TRANSPORT_ROUTES.rpc, protectTransport(routerContext));
  app.use(TRANSPORT_ROUTES.upload, protectTransport(routerContext));
  app.use(TRANSPORT_ROUTES.sse, protectTransport(routerContext));
  app.use(TRANSPORT_ROUTES.websocket, protectTransport(routerContext));
  if (options.runtimeAdapter?.handleWebSocketUpgrade) {
    app.get(TRANSPORT_ROUTES.websocket, async (c) => {
      if (!isOriginAllowed(c.req.header('origin'), c.req.url, options.allowedOrigins)) {
        return c.text('Origin not allowed', 403);
      }
      const target = c.req.param('id');
      const resolved = resolveRealtimeConnection(routerContext, name => c.req.query(name));
      if ('error' in resolved) return c.text(resolved.message, resolved.status);
      const { owner, Component: ComponentClass, guardPath, params: routeParams } = resolved.target;
      try {
        assertRuntimeTransportSupport(options.runtimeAdapter, owner.options);
      } catch (error) {
        return c.text(error instanceof Error ? error.message : String(error), 400);
      }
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
  const handleRpc: Handler = async (c) => {
    const startedAt = performance.now();
    const body = await readRpcRequest(c, routerContext.rpcBodyLimits);
    const { componentRouteId, action, state, payload, target, scopeKey: clientScopeKey } = body;
    const requestId = preparedHeader(c, 'X-Cossack-Request-Id') ?? crypto.randomUUID();
    if (typeof action !== 'string' || !action) return c.json({ error: 'Invalid action', code: 'COSSACK_RPC_REQUEST_INVALID', requestId }, 400);
    c.header('X-Cossack-Request-Id', requestId);
    const user = c.get('user');
    const runtimeInfo = await resolveRuntimeInfo();
    const runtime = runtimeInfo.adapter ?? (isCloudflareRuntime() ? 'cloudflare-workers' : runtimeInfo.platform);
    const logContextFor = (route: string): RpcFailureContext => ({ requestId, route, action, runtime, startedAt });
    const upload = getRequestUpload(c);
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

        const unsent = unsentStateKeys(owned.instance);
        const safeState = Object.fromEntries(Object.entries(sanitizeServiceState(owned.serviceClass, state))
          .filter(([key]) => !unsent.has(key)));
        const serviceChanges = __createStateChanges(safeState);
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
            keepPreparedHeaders(c);
            return Response.json({ error: e.message, code: e.code, requestId }, { status: 499 });
          }
          if (isActionValidationError(e)) {
            return c.json({ error: e.message, code: 'COSSACK_VALIDATION_FAILED',
              fieldErrors: e.fieldErrors, requestId }, 400);
          }
          if (isClientVisibleError(e)) {
            return c.json({ error: e.message, code: 'COSSACK_RPC_CLIENT_ERROR', requestId }, 400);
          }
          reportServerFailure(logRpcFailure(logContext, 'action', 'COSSACK_RPC_INTERNAL_ERROR', { error: e }), e, c);
          return c.json({ error: 'Internal Server Error', code: 'COSSACK_RPC_INTERNAL_ERROR', requestId }, 500);
        }
        if (isRpcStream(actionResult)) {
          const finishResponseLifetime = retainResponseLifetime(c);
          const response = createRpcStreamResponse({
            ...(import.meta.env.DEV ? { developmentTrace: developmentRpcStream(c, requestId) } : {}),
            result: actionResult, requestId, signal: c.req.raw.signal, logContext,
            getState: () => serviceChanges(serviceReplyState()),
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
          keepPreparedHeaders(c);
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
          keepPreparedHeaders(c);
          return await retainRpcResponseBody(actionResult, c.req.raw.signal, async () => {
            try { await requestScope.disposeAsync(); }
            finally {
              try { await upload?.finish(c.req.raw, unreadBodyLimit); }
              finally { await finishResponseLifetime?.(); }
            }
          }, import.meta.env.DEV ? developmentRpcNative(c, requestId) : undefined, logContext);
        }
        const serialized = serializeRpcResult(actionResult, serviceChanges(serviceReplyState()));
        return send({
          _cossack_service_state: serialized.state,
          ...(serialized.value !== undefined ? { _cossack_return: serialized.value } : {}),
        });
      } catch (error) {
        const denial = getAuthorizationFailure(error);
        if (denial) return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
        if (!isActionValidationError(error) && !isClientVisibleError(error) &&
            !(error instanceof RpcError && error.code === 'COSSACK_RPC_CANCELLED')) {
          reportServerFailure(logRpcFailure(logContext, 'request', 'COSSACK_RPC_INTERNAL_ERROR', { error }), error, c);
        }
        return c.json({ error: error instanceof RpcError ? error.message : 'Internal Server Error',
          code: error instanceof RpcError ? error.code : 'COSSACK_RPC_INTERNAL_ERROR', requestId }, 500);
      } finally {
        if (!responseOwnsCleanup) await requestScope.disposeAsync();
      }
    }

    const resolved = resolveComponentRpcTarget(routerContext, body);
    if ('error' in resolved) {
      return resolved.error === 'component' ? c.json({ error: 'Invalid component ID', code: 'COSSACK_RPC_NOT_FOUND', requestId }, 400)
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
    const targetPageOptions = Reflect.getMetadata('page:options', ComponentClass) as PageOptions | undefined;
    let effectiveScopeKey = await resolveSseScopeKey(c, undefined);
    let componentContext: Context = withRuntimeRouteParams(c, resolved.target.params);
    if (targetPageOptions?.transport === 'sse') {
      effectiveScopeKey = await resolveSseScopeKey(componentContext, targetPageOptions);
      if (clientScopeKey !== effectiveScopeKey) return c.json({ error: 'Invalid SSE scope' }, 403);
    }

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

    const sealing = sealContext(componentContext, layouts[componentPath] ? undefined : componentContext.req.param() || {});
    const serverState = targetPageOptions?.transport === 'sse' && !sseStub
      ? () => readSseState(`${componentRouteId}:${effectiveScopeKey}`) : undefined;
    const applyReceivedState = async (instance: any, source: Record<string, unknown> | undefined, trusted = false) => {
      const unsent = unsentStateKeys(instance);
      const locked = __lockedStateKeys(instance);
      const refused = (key: string) => unsent.has(key) || (!trusted && locked.has(key));
      const safeState = sanitizeClientState(instance.constructor, source);
      for (const key in safeState) {
        if (!refused(key)) instance[key] = safeState[key];
      }
      const publicStateKeys = new Set(Object.keys(instance.getPublicState()));
      if (source && typeof source === 'object') {
        for (const key of Object.keys(source)) {
          if (key in safeState || refused(key)) continue;
          if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
          if (publicStateKeys.has(key)) instance[key] = (source as Record<string, unknown>)[key];
        }
      }
      if (trusted || !locked.size) return;
      if (instance === componentInstance && targetPageOptions?.transport === 'sse') {
        const current = serverState?.();
        for (const key of locked) if (current && Object.hasOwn(current, key)) instance[key] = current[key];
      } else Object.assign(instance, await __openSealedState(instance, source, sealing));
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
        const sseRuntime = sseStub ? attachCoordinatorRuntime(componentInstance, sseStub)
          : targetPageOptions?.transport === 'sse' ? attachLocalSseRuntime(componentInstance, `${componentRouteId}:${effectiveScopeKey}`) : undefined;
        await componentInstance.bootstrap({ context: componentContext, user, env: c.env, runtime: runtimeInfo, skipInit: true });
        if (!sseRuntime) componentInstance.__cossack_httpCall = true;
        if (componentInstance.__cossack_response) {
          const answered = componentInstance.__cossack_response;
          return await rpcRedirectResponse(c, answered, data => rpcJsonResponse(c, data, routerContext.rpcResponseLimit!, logContext)) ?? (keepPreparedHeaders(c), answered);
        }
        const targetsChild = !!target && target !== componentInstance._id;
        // The shared state replaces the browser's, so an old tab cannot overwrite it.
        if (authoritativeState !== undefined) await applyReceivedState(componentInstance, authoritativeState, true);
        else await applyReceivedState(componentInstance, targetsChild ? body.targetPath?.[0].state : state);
        if (!targetsChild && !isRpcCallableAction(componentInstance.constructor, action)) {
          return c.json({ error: `Action '${action}' is not a callable server method`, code: 'COSSACK_RPC_FORBIDDEN', requestId }, 403);
        }
        let targetInstance: any = componentInstance;
        if (targetsChild) {
          targetInstance = await __resolveRpcChild(componentInstance, target, body.targetPath, applyReceivedState);
          if (!targetInstance) return c.json({ error: `Target component '${target}' not found. ` +
            'The server renders the parent again to find it, so the parent must render it from state, a server$ field or params, ' +
            'and components in a list must get different props.', code: 'COSSACK_RPC_NOT_FOUND', requestId }, 404);
        }

        const sealed = state?.[__SEALED_STATE_KEY]?.values;
        const targetChanges = __createStateChanges(state && typeof state === 'object'
          ? { ...state, ...(sealed && Object.fromEntries([...__lockedStateKeys(targetInstance)].map(key => [key, sealed[key]]))) } : undefined);
        if (targetInstance !== componentInstance) await applyReceivedState(targetInstance, state);

        if (!isRpcCallableAction(targetInstance.constructor, action)) {
          return c.json({ error: `Action '${action}' is not a callable server method`, code: 'COSSACK_RPC_FORBIDDEN', requestId }, 403);
        }

        const rateLimited = await enforceMethodRateLimit(componentContext, targetInstance.constructor, action,
          JSON.stringify(['crpc', componentPath, targetInstance.constructor.name]));
        if (rateLimited) return rateLimited;
        const refused = refuseUpload(targetInstance.constructor, logContext);
        if (refused) return refused;

        if (typeof targetInstance[action] !== 'function') return c.json({ error: `Action '${action}' not found` }, 404);

        let validatedPayload: unknown[] = payload as any[];
        try {
          validatedPayload = await enforceActionInput(
            targetInstance.constructor, action, payload || [],
            { signal: componentContext.req.raw.signal });
          await enforceActionAuthorization(targetInstance.constructor,
            action, validatedPayload, componentContext, componentContext.req.raw.signal);
        } catch (validation) {
          const denial = getAuthorizationFailure(validation);
          if (denial) return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
          if (validation instanceof RpcError && validation.code === 'COSSACK_RPC_CANCELLED') {
            keepPreparedHeaders(c);
            return Response.json({ error: validation.message, code: validation.code, requestId }, { status: 499 });
          }
          if (isActionValidationError(validation)) {
            return c.json({ error: validation.message, code: 'COSSACK_VALIDATION_FAILED',
              fieldErrors: validation.fieldErrors, requestId }, 400);
          }
          throw validation;
        }

        if (componentContext.req.raw.signal.aborted) throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.');

        const targetWrites = recordStateWrites(targetInstance);
        const pageWrites = targetInstance === componentInstance ? targetWrites : recordStateWrites(componentInstance);
        const targetState = () => replyState(targetInstance, targetInstance.getPublicState(), targetWrites.keys);
        const lockedKeys = targetPageOptions?.transport === 'sse' && targetInstance === componentInstance
          ? [] : [...__lockedStateKeys(targetInstance)];
        const targetReply = async () => {
          const changed = targetChanges(targetState());
          if (!lockedKeys.some(key => Object.hasOwn(changed, key))) return changed;
          const { values, seal } = (await __sealState(targetInstance, targetInstance.getPublicState(), sealing))!;
          for (const key of lockedKeys) delete changed[key];
          changed[__SEALED_STATE_KEY] = { values: __snapshotStateRecord(values), seal };
          return changed;
        };
        const pageState = () => replyState(componentInstance!, componentInstance!.getPublicState(), pageWrites.keys);

        // Await does not start an async generator, so a stream still runs later.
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
          reportServerFailure(logRpcFailure(logContext, 'action', 'COSSACK_RPC_INTERNAL_ERROR', { error: e }), e, c);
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
            getState: targetReply,
            getScopeState: sseStub ? pageState : undefined,
            scopeTarget: targetInstance === componentInstance,
            getStateCursor: !sseStub && targetPageOptions?.transport === 'sse' && targetInstance === componentInstance
              ? () => localSseCursor : undefined,
            onState: sseStub
              ? () => sseRuntime!.flush()
              : targetPageOptions?.transport === 'sse'
                ? () => { localSseCursor = syncSseState(`${componentRouteId}:${effectiveScopeKey}`, pageState(), requestId); } : undefined,
            cleanup,
          });
          responseOwnsCleanup = true;
          upload?.retain();
          keepPreparedHeaders(c);
          return response;
        }

        const publishScopeState = async () => {
          await sseRuntime?.flush();
          if (sseStub) {
            const snapshot = await sseStub.publish(__stringifyWire(pageState()), requestId);
            if (targetInstance === componentInstance) c.header('X-Cossack-SSE-Cursor', String(snapshot.cursor));
            return;
          }
          if (targetPageOptions?.transport === 'sse') {
            const cursor = syncSseState(`${componentRouteId}:${effectiveScopeKey}`, pageState(), requestId);
            if (targetInstance === componentInstance && cursor !== undefined) c.header('X-Cossack-SSE-Cursor', String(cursor));
          }
          return Promise.resolve();
        };
        const responseLimit = serverMethodResponseLimit(targetInstance.constructor, action)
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
          keepPreparedHeaders(c);
          return await retainRpcResponseBody(actionResult, componentContext.req.raw.signal, cleanup,
            import.meta.env.DEV ? developmentRpcNative(c, requestId) : undefined, logContext);
        }

        const serialized = serializeRpcResult(actionResult, await targetReply());
        await publishScopeState();

        if (serialized.value !== undefined) {
          (serialized.state as any)._cossack_return = serialized.value;
        }

        return send(serialized.state as Record<string, unknown>);
      } catch (error) {
        const denial = getAuthorizationFailure(error);
        if (denial) return c.json({ error: denial.message, code: denial.code, requestId }, denial.status);
        if (error instanceof RpcError && error.code === 'COSSACK_STATE_LOCKED') {
          return c.json({ error: error.message, code: error.code, requestId }, 400);
        }
        if (!isActionValidationError(error) && !isClientVisibleError(error) &&
            !(error instanceof RpcError && error.code === 'COSSACK_RPC_CANCELLED')) {
          reportServerFailure(logRpcFailure(logContext, 'request', 'COSSACK_RPC_INTERNAL_ERROR', { error }), error, c);
        }
        return c.json({ error: error instanceof RpcError ? error.message : 'Internal Server Error',
          code: error instanceof RpcError ? error.code : 'COSSACK_RPC_INTERNAL_ERROR', requestId }, 500);
      } finally {
        if (!responseOwnsCleanup) await cleanup();
      }
    };

    if (sseStub) {
      keepPreparedHeaders(c);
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
          logRpcFailure(logContext, 'coordinator-cancellation', 'COSSACK_RPC_CLEANUP_FAILED', { error });
        });
        try { c.executionCtx.waitUntil(pending); } catch { }
        void pending;
        stopBody?.();
      };
      try {
        if (signal.aborted) return Response.json({ error: 'RPC call was cancelled.', code: 'COSSACK_RPC_CANCELLED', requestId }, { status: 499 });
        const responsePromise = sseStub.execute(
          snapshot => inRequest(async () => runWithContext(componentContext,
            () => runComponentAction(__parseWire(snapshot)))),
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
          try { output.close(); } catch { }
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
              logRpcFailure(logContext, 'coordinator-stream', 'COSSACK_RPC_INTERNAL_ERROR', { error });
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
        logRpcFailure(logContext, 'coordinator-action', 'COSSACK_RPC_INTERNAL_ERROR', { error });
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

  // Hono lets an earlier `/users/:id` hide a later `/users/new`, so sort specific routes first.
  const apiHandlerOptions = (componentPath: string) => ({
    componentPath, layouts, owners, routePathToIdMap, runtimeInfo: resolveRuntimeInfo,
    maxBodyBytes: options.rpc?.maxUploadBytes ?? RPC_UPLOAD_REQUEST_MAX_BYTES,
  });
  const pagePaths = resolvePageRouteFiles(Object.keys(pages)).sort((a, b) =>
    compareHttpRoutes(filePathToHttpRoute(a), filePathToHttpRoute(b)),
  );
  type RouteTarget = { add(method: string | null, handler: Handler | Middleware): void };
  const registerRoute = (target: RouteTarget, path: string, httpRoute: string, module: any): void => {
    const mainExport = getModuleDefault(module);

    if (mainExport && typeof mainExport === 'function' && mainExport.prototype instanceof Cossack) {
      const PageComponent = mainExport as new () => Cossack;
      const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', PageComponent);
      const combinedMiddlewares = getMiddlewares(path);

      const pageOwner = owners[path];
      if (pageOwner) target.add(null, routeGate(path, pageOwner));
      const step = <H extends (c: Context, next: Next) => unknown>(handler: H): H => pageOwner ? skippable(path, handler) : handler;
      target.add(null, step(markRoute(httpRoute)));
      for (const middleware of combinedMiddlewares) {
        target.add(null, step(middleware));
      }
      // A class without its own render() is an API route, so GET returns JSON.
      const isApiRoute =
        pageOptions?.transport === 'http' &&
        !getAuthoredRouteMember(PageComponent, 'render');

      if (isApiRoute) {
        // `init()` is the old name of `get()`.
        target.add('GET', step(createApiHandler(PageComponent, ['get', 'init'], apiHandlerOptions(path))));
      } else {
        const ssrHandler = createSsrHandler(PageComponent, path, pageOptions);
        target.add('GET', step(ssrHandler));
      }

      if (pageOptions?.transport === 'http') {
        const httpMethods = ['post', 'put', 'patch', 'delete'];
        for (const method of httpMethods) {
          if (typeof getAuthoredRouteMember(PageComponent, method)?.value === 'function') {
            const handler = createApiHandler(PageComponent, method, apiHandlerOptions(path));
            target.add(method.toUpperCase(), step(pageOptions.allowCrossSiteForms ? handler : refuseCrossSiteForms(handler)));
          }
        }
      }
    }
    else if (isHttpHandlerExports(module)) {
      endpointRoutes.add(httpRoute);
      endpointPathByRoute.set(httpRoute, path);
      const owner = owners[path];
      if (owner) target.add(null, routeGate(path, owner));
      const step = <H extends (c: Context, next: Next) => unknown>(handler: H): H => owner ? skippable(path, handler) : handler;
      target.add(null, step(markRoute(httpRoute)));
      if (isHandlerFunction(mainExport)) target.add('ALL', step(answersWithResponse(path, mainExport)));
      for (const method of HTTP_HANDLER_EXPORTS) {
        const handler = module[method];
        if (isHandlerFunction(handler)) target.add(method, step(answersWithResponse(path, handler)));
      }
    } else if (import.meta.env.DEV) {
      const named = Object.entries(module ?? {}).find(([, value]) => typeof value === 'function' && value.prototype instanceof Cossack);
      if (named) console.warn(`[Cossack] ${httpRoute} has no page. ${path}: write \`export default class ${named[0]}\`.`);
    }
  };
  const direct = (httpRoute: string): RouteTarget => ({
    add: (method, handler) => method === null ? app.use(httpRoute, handler as Middleware)
      : (app as any)[method === 'ALL' ? 'all' : method.toLowerCase()](httpRoute, handler),
  });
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
