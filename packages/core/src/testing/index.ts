import { AsyncLocalStorage } from 'node:async_hooks';
import type { Context } from 'hono';
import { setRequestContextGetter } from '../shared/request-context';
import { createRootServiceScope, type ServiceScope, type ServiceScopeRequestContext } from '../shared/service-scope';
import { readRpcHttpError, readRpcJsonResponse } from '../shared/rpc-json';
import { readRpcStream, RPC_STREAM_CONTENT_TYPE } from '../shared/rpc-stream';
import { SEALED_STATE_KEY } from '../shared/locked-state';
import { TRANSPORT_ROUTES } from '../shared/transport-routes';
import { parseWire, stringifyWire } from '../shared/wire';

const requestAls = new AsyncLocalStorage<RequestScopeOptions>();
let activeScopes = 0;
let previousGetter: (() => Context | undefined) | null = null;

export interface RequestScopeOptions extends ServiceScopeRequestContext {}

/** Runs `fn` with a request context and a service scope. config() and env() do not work here. */
export async function withRequestScope<T>(
    options: RequestScopeOptions,
    fn: (scope: { serviceScope: ServiceScope }) => Promise<T> | T,
): Promise<T> {
    if (activeScopes++ === 0) {
        previousGetter = setRequestContextGetter(() => {
            const scope = requestAls.getStore();
            return scope ? scope.context : previousGetter?.();
        });
    }

    try {
        return await requestAls.run(options, async () => {
            const serviceScope = createRootServiceScope();
            serviceScope.bindRequest(options);
            try { return await fn({ serviceScope }); }
            finally { await serviceScope.disposeAsync(); }
        });
    } finally {
        if (--activeScopes === 0) {
            setRequestContextGetter(previousGetter);
            previousGetter = null;
        }
    }
}

/** The default export of `src/index.ts`, or the `app` of a Node application. */
export interface TestWorker {
    fetch(request: Request, env?: any, context?: any): Response | Promise<Response>;
}

export interface TestAppOptions {
    /** The bindings and variables. `testBindings()` of `cossack/testing` makes them. */
    env?: unknown;
    /** The origin of the requests. Default: `http://localhost`. */
    url?: string;
    /** Headers of every request. */
    headers?: HeadersInit;
    /** The cookies of the visitor at the start. */
    cookies?: Record<string, string>;
}

export interface TestPage<State = Record<string, any>> {
    readonly status: number;
    /** The address after redirects. */
    readonly url: string;
    readonly html: string;
    /** The text that a visitor reads, on one line. */
    readonly text: string;
    /** The public state of the page. `call()` updates it. */
    readonly state: State;
    /** Where the last call sent the visitor, if it called `this.redirect()`. */
    readonly redirect: string | undefined;
    /** Calls a server method as the browser does. A refused call throws an `RpcError`. A generator returns its values as an array. */
    call<Result = any>(method: string, ...args: unknown[]): Promise<Result>;
}

export interface TestApp {
    /** The cookies of the visitor. Responses change them. */
    readonly cookies: Map<string, string>;
    request(path: string, init?: RequestInit): Promise<Response>;
    /** Opens a page and follows redirects. */
    open<State = Record<string, any>>(path: string, init?: RequestInit): Promise<TestPage<State>>;
    /** Waits for the work that the app passed to `waitUntil()`. */
    settled(): Promise<void>;
}

const REDIRECTS = 10;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };

function readableText(html: string): string {
    return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|template|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
        .replace(/<\/?(?:a|abbr|b|code|em|i|kbd|mark|small|span|strong|sub|sup|u)\b[^>]*>/gi, '').replace(/<[^>]*>/g, ' ')
        .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal, hex, name) =>
            decimal ? String.fromCodePoint(Number(decimal)) : hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : ENTITIES[name] ?? whole)
        .replace(/\s+/g, ' ').trim();
}

function pageState(html: string): Record<string, any> | undefined {
    const text = /<script\b[^>]*\bid="cossack-state"[^>]*>([\s\S]*?)<\/script\s*>/i.exec(html)?.[1];
    return text === undefined ? undefined : parseWire(text);
}

function keepCookies(cookies: Map<string, string>, response: Response): void {
    for (const header of response.headers.getSetCookie()) {
        const [pair, ...attributes] = header.split(';');
        const at = pair.indexOf('=');
        const name = pair.slice(0, at).trim();
        const expired = attributes.some(attribute => {
            const [key, value = ''] = attribute.trim().split(/=(.*)/s);
            return /^max-age$/i.test(key) ? Number(value) <= 0 : /^expires$/i.test(key) && Date.parse(value) <= Date.now();
        });
        if (expired) cookies.delete(name);
        else cookies.set(name, pair.slice(at + 1).trim());
    }
}

/** Sends requests to the application in the test process, as one visitor with cookies. */
export function createTestApp(worker: TestWorker, options: TestAppOptions = {}): TestApp {
    const origin = new URL(options.url ?? 'http://localhost').origin;
    const cookies = new Map(Object.entries(options.cookies ?? {}));
    const background = new Set<Promise<unknown>>();
    const context = {
        waitUntil(promise: Promise<unknown>) { background.add(Promise.resolve(promise).catch(() => { })); },
        passThroughOnException() { },
        props: {},
    };

    const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
        const headers = new Headers(options.headers);
        new Headers(init.headers).forEach((value, name) => headers.set(name, value));
        if (cookies.size && !headers.has('Cookie')) headers.set('Cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
        if (init.method && !['GET', 'HEAD'].includes(init.method.toUpperCase()) && !headers.has('Origin')) headers.set('Origin', origin);
        const response = await worker.fetch(new Request(new URL(path, origin), { redirect: 'manual', ...init, headers }), options.env, context);
        keepCookies(cookies, response);
        return response;
    };

    const open = async <State>(path: string, init?: RequestInit): Promise<TestPage<State>> => {
        let url = new URL(path, origin);
        let response = await request(url.href, init);
        for (let count = 0; response.status >= 300 && response.status < 400 && response.headers.has('Location'); count++) {
            if (count === REDIRECTS) throw new Error(`${path} redirects more than ${REDIRECTS} times.`);
            url = new URL(response.headers.get('Location')!, url);
            if (url.origin !== origin) break;
            response = await request(url.href, { headers: init?.headers });
        }
        const html = await response.text();
        const initial = pageState(html);
        const state: Record<string, unknown> = { ...initial?.public };
        let sealed = state[SEALED_STATE_KEY] as { values: Record<string, unknown> } | undefined;
        delete state[SEALED_STATE_KEY];
        let redirect: string | undefined;

        const apply = ({ [SEALED_STATE_KEY]: next, ...changes }: Record<string, any>) => {
            if (next) { sealed = next; Object.assign(changes, next.values); }
            for (const [key, value] of Object.entries(changes)) if (!key.startsWith('_cossack_')) state[key] = value;
        };
        const call = async (method: string, ...payload: unknown[]) => {
            if (!initial?.componentRouteId) throw new Error(`${url.pathname} answered ${response.status} without the state of a page, so it has no server methods.`);
            redirect = undefined;
            const locked = new Set(Object.keys(sealed?.values ?? {}));
            const reply = await request(`${TRANSPORT_ROUTES.rpc}${url.search}`, {
                method: 'POST',
                headers: { ...Object.fromEntries(new Headers(init?.headers)), 'Content-Type': 'application/json', Accept: `${RPC_STREAM_CONTENT_TYPE}, application/json` },
                body: stringifyWire({
                    componentRouteId: initial.componentRouteId, pageRouteId: initial.componentRouteId, pageParams: initial.metadata?.params ?? {},
                    scopeKey: initial.scopeKey, action: method, payload,
                    state: { ...Object.fromEntries(Object.entries(state).filter(([key]) => !locked.has(key))), ...(sealed ? { [SEALED_STATE_KEY]: sealed } : {}) },
                }),
            });
            if (!reply.ok) throw await readRpcHttpError(reply);
            if (reply.headers.get('Content-Type')?.startsWith(RPC_STREAM_CONTENT_TYPE)) {
                const values: unknown[] = [];
                for await (const frame of readRpcStream(reply)) {
                    if (frame.type === 'error') throw Object.assign(new Error(frame.message), { code: frame.code, fieldErrors: frame.fieldErrors });
                    apply(frame.state);
                    if (frame.type !== 'done') values.push(frame.value);
                }
                return values;
            }
            if (!reply.headers.get('Content-Type')?.includes('json')) return reply;
            const data = await readRpcJsonResponse(reply, 'component');
            if (typeof data._cossack_redirect === 'string') redirect = data._cossack_redirect;
            else apply(data);
            return data._cossack_return;
        };
        return { status: response.status, url: url.href, html, text: readableText(html), state: state as State, get redirect() { return redirect; }, call: call as TestPage['call'] };
    };

    return {
        cookies, request, open: open as TestApp['open'],
        async settled() { while (background.size) { const work = [...background]; background.clear(); await Promise.all(work); } },
    };
}
