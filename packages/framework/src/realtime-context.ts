import { Context, type MiddlewareHandler } from 'hono';
import { assertResponseHeadersMutable, getLocaleCatalog, RESPONSE_HEADER_STATE_KEY } from '@cossackframework/core/internal';
import configuredMiddlewares from 'virtual:cossack-middlewares';
import { gatePluginMiddlewares } from './plugin-activity.js';
import configFactories, { requirements as configRequirements, environment as configEnvironment } from 'virtual:cossack-config';
import { ensureRequestContextAlsWired, runWithContext } from './request-context-als.js';
import { withRuntimeRouteParams } from './runtime-websocket.js';
import { TRANSPORT_GUARD_PATH, TRANSPORT_TARGET_PATH } from './transport-routes.js';
import { prepareConfigStore, runWithConfig } from './config.js';
import { ensureLocaleAlsWired, runWithLocale } from './i18n-context.js';
import { cloneRealtimeIdentity, snapshotRealtimeRequest, type RealtimeIdentity, type RealtimeRequestSnapshot } from './realtime-identity.js';

export { captureRealtimeIdentity, RealtimeIdentityConfigurationError, snapshotRealtimeRequest } from './realtime-identity.js';
export type { RealtimeIdentity, RealtimeRequestSnapshot } from './realtime-identity.js';

function contextFromSnapshot(snapshot: RealtimeRequestSnapshot): Context {
    const c = withRuntimeRouteParams(new Context(new Request(snapshot.url, { headers: snapshot.headers }), {
        env: snapshot.env, path: snapshot.path,
    }), snapshot.params);
    if (snapshot.guardPath) c.set(TRANSPORT_GUARD_PATH as never, snapshot.guardPath as never);
    if (snapshot.targetPath) c.set(TRANSPORT_TARGET_PATH as never, snapshot.targetPath as never);
    return c;
}

function settingsOf(env: Record<string, unknown>, context = defaultConfigContext()) {
    return prepareConfigStore(configFactories as Record<string, unknown>, env, { requirements: configRequirements, context });
}

const defaultConfigContext = (): NonNullable<RealtimeRequestSnapshot['configContext']> =>
    ({ runtime: 'cloudflare', ...(configEnvironment ? { environment: configEnvironment } : {}) });

/** Runs Durable Object code that belongs to no request with the settings of the application. */
export async function withDurableObjectSettings<T>(env: Record<string, unknown>, operation: () => Promise<T>): Promise<T> {
    return runWithConfig(settingsOf(env), operation);
}

export async function revalidateRealtimeIdentity(
    original: Context | RealtimeRequestSnapshot,
    params: Record<string, string>,
    identity: RealtimeIdentity | null,
    middlewares: readonly MiddlewareHandler[],
    check: (context: Context) => boolean | Promise<boolean>,
    locale?: string,
): Promise<boolean> {
    const snapshot = isRealtimeRequestSnapshot(original) ? original : snapshotRealtimeRequest(original, params, locale);
    return (await withRealtimeAuthorization(snapshot, identity, middlewares, check, async () => true)) !== null;
}

function isRealtimeRequestSnapshot(value: Context | RealtimeRequestSnapshot): value is RealtimeRequestSnapshot {
    return typeof (value as RealtimeRequestSnapshot).url === 'string' && Array.isArray((value as RealtimeRequestSnapshot).headers) &&
        typeof (value as RealtimeRequestSnapshot).path === 'string' && (value as RealtimeRequestSnapshot).params !== undefined;
}

export async function withRealtimeAuthorization<T>(
    original: RealtimeRequestSnapshot,
    identity: RealtimeIdentity | null,
    middlewares: readonly MiddlewareHandler[],
    check: (context: Context) => boolean | Promise<boolean>,
    operation: (context: Context) => T | Promise<T>,
): Promise<{ context: Context; value: T } | null> {
    const c = contextFromSnapshot(original);
    try { c.set('cossack.realtimeIdentity', cloneRealtimeIdentity(identity ?? { version: 1, provider: '', data: null })); }
    catch { return null; }
    c.set(RESPONSE_HEADER_STATE_KEY, { committed: true });
    const writeHeader = c.header.bind(c);
    const header = (function(name: string, value?: string, options?: Parameters<Context['header']>[2]) {
        if (arguments.length === 1) return writeHeader(name);
        // The response is already sent, so a new cookie cannot reach the browser.
        if (name.toLowerCase() === 'set-cookie') assertResponseHeadersMutable(c);
        return c;
    }) as typeof c.header;
    // `header` is a getter, so an assignment throws.
    Object.defineProperty(c, 'header', { value: header, configurable: true, writable: true });
    ensureRequestContextAlsWired();
    let outcome: { context: Context; value: T } | null = null;
    let index = -1;
    const stack = [...gatePluginMiddlewares(configuredMiddlewares), ...middlewares];
    let operationStarted = false;
    let operationFailed = false;
    const dispatch = async (position: number): Promise<void> => {
        if (position <= index) throw new Error('next() called multiple times');
        index = position;
        const middleware = stack[position];
        if (!middleware) {
            if (await check(c)) {
                operationStarted = true;
                try { outcome = { context: c, value: await operation(c) }; }
                catch (error) { operationFailed = true; throw error; }
            }
            return;
        }
        const response = await middleware(c, () => dispatch(position + 1));
        if (response && !operationStarted) outcome = null;
    };
    try {
        const configContext = original.configContext ?? defaultConfigContext();
        const store = settingsOf(original.env as Record<string, unknown>, configContext);
        c.set('cossack.configContext', configContext);
        ensureLocaleAlsWired();
        await runWithContext(c, () => runWithConfig(store, () =>
            runWithLocale({ locale: original.locale, messages: getLocaleCatalog(original.locale) ?? {} }, () => dispatch(0))));
    }
    catch (error) {
        if (operationFailed) throw error;
        return null;
    }
    return outcome;
}
