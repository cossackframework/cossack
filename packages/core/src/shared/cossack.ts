import { diagnoseHydrationState, hydrationBoundaryMetadata } from './hydration-diagnostics';
import type { HydrationDiagnosticMetadata } from '@cossackframework/renderer';
import { logRuntimeFailure, type RuntimeFailureContext } from './server-diagnostics';
import type { DevelopmentSocketDispatch } from './development-socket-dispatch';
import { registerDevelopmentInspector, inspectDevelopmentScopes, developmentName, developmentData, type DevelopmentComponentDetails } from './development-inspection';
import { enforceActionInput } from './action-input';
import { serverMethodUploadLimit } from './upload-stream';
import { enforceActionAuthorization, getAuthorizationFailure } from './action-authorization';
import { collectServerMethodMetadata } from './server-method-metadata';
// src/shared/cossack.ts
import {
    renderToString,
    html,
    TemplateResult,
    CossackElement,
    isTemplateResult,
    createContext,
    pushCurrentInstance,
    popCurrentInstance,
    instanceStack
} from '@cossackframework/renderer';
import { isServer } from './environment';
import type { UrlCodec, UrlValue, UrlStateDefinition, UrlStateValues, UrlStatePatch, ExactUrlStatePatch } from './url-state';
import { Client, PageOptions, Server, ClientState, Shared } from './decorators';
import { isActionValidationError, isClientVisibleError } from './errors';
import { RpcError, isUncertainRpcError, rpcCancellations, sendRpcFrame, type RpcStreamFrame, describeUnsupportedStateValue } from './rpc-stream';
import { isLeavingPage } from './page-exit';
import { evaluateRateLimit, getRateLimitForAction } from './rate-limit';
import { enterRender, exitRender, isRendering as isRenderingFn } from './server-fn';
import { noteStateWrite } from './call-state';
import type { Context } from 'hono';
import type { CossackServerRuntime } from './runtime';
import {
    connectWebSocket as connectWebSocketFn,
    connectSSE as connectSSEFn,
    disconnectSSE,
    disconnectWebSocket,
    realtimeStatus,
    type RealtimeStatusRecord,
} from './transport-connections';
import {
    proxyHttpMethods as proxyHttpMethodsFn,
    proxyServerMethods as proxyServerMethodsFn,
    setupServerMethodProxies as setupServerMethodProxiesFn,
    isRpcCallableAction,
} from './method-proxy';
import { isSharedMethod } from './shared-method';
import { isRealtimeComponent, readRealtimeDescriptor, RealtimeHostContext, type RealtimeDescriptor } from './realtime-owner';
import { HeadTag, HeadContext, HeadValue, composeHead as composeHeadFn, type Headed } from './head';
import {
    buildHeadContext as buildHeadContextFn,
    mergeHead as mergeHeadFn,
    applyHeadTags as applyHeadTagsFn,
} from './head';
import { createCossackContext, HydratedContext, EnvContext, UserContext, RequestContext, RuntimeContext, CossackContext } from './context';
import {
    getError as getErrorFn,
    hasError as hasErrorFn,
    validateProperty as validatePropertyFn,
    validateAll as validateAllFn,
    clearErrors as clearErrorsFn,
    clearValidationError as clearValidationErrorFn,
    setValidationError as setValidationErrorFn,
    getValidationErrorProperty as getValidationErrorPropertyFn,
} from './validation';
import {
    bootstrapServices as bootstrapServicesFn,
    registerServiceState as registerServiceStateFn,
    forwardServiceMethods as forwardServiceMethodsFn,
    proxyServiceMethods as proxyServiceMethodsFn,
    findServiceInstance as findServiceInstanceFn,
    getConstructorParamNames as getConstructorParamNamesFn,
    getForwardedServerMethodClass,
} from './service-bootstrap';
import { StateContainer } from './state-container';
import { collectReactiveMetadata, collectTaskRegistrations } from './reactive-metadata';
import { noteOptimisticWrite } from './optimistic-state';
import { createStoreProxy, isPlainObjectOrArray, matchesTrackedPath, toRawStoreValue } from './store';
import { snapshotNavigationDraft } from './navigation-draft';
import { flashed, old } from './flash';
import { LifecyclePhase, BOUNDARY_CONTEXT_KEY, readBoundaryInfo } from './component-types';
import { supportsViewTransitions, supportsViewTransitionTypes, type NavigateOptions, type NavigateResult } from '../client/navigation';
import type {
    ComponentState,
    SerializedComponentState,
    CossackOptions,
    BootstrapOptions,
    DynamicFunction,
    CossackElementInternal,
    CossackInternalState,
    CossackRuntimeInfo,
    CossackBoundaryInfo,
} from './component-types';
import type { User } from './user';
import type { RedirectStatusCode } from 'hono/utils/http-status';
import { ServerResourceSerializationError, type ServerResourceOptions, type ServerResourceName, type ServerResourceValue, type ServerResourceStatus, type ServerResourceReconciliation } from './server-resource';
import type { ServiceClass } from './container';
import type { ServiceScope } from './service-scope';

// RPC tree reconstruction is synchronous, including nested renderer components.
// It binds resource getters without dispatching unrelated read operations.
let rpcReconstructionDepth = 0;
/** Re-renders chained onto one update before the loop is stopped (state written on every render). */
const MAX_UPDATE_RERUNS = 25;
import { TaskCommitError, type TaskContext } from './task';
import { getActionIdentityScope, type ActionIdentity } from './action-identity-scope';

/** Segment-wise prefix match in either direction, without splitting paths. */
function tracksChangedPath(track: readonly (string | symbol)[], changedPaths: Set<string>): boolean {
    for (const dep of track) if (matchesTrackedPath(dep, changedPaths)) return true;
    return false;
}
/** Task settlement is reported inside `_startTask`; never surface it twice. */
const ignoreTaskSettlement = () => {};

// Re-export public types so `export * from './shared/cossack'` in index.ts
// continues to surface them to consumers. Split runtime vs type-only so
// bundlers with isolatedModules don't try to resolve types as values.
export { LifecyclePhase, BOUNDARY_CONTEXT_KEY };
export type {
    ComponentState,
    SerializedComponentState,
    CossackOptions,
    BootstrapOptions,
    CossackRuntimeInfo,
    CossackBoundaryInfo,
};

export const RootContext = createContext<Cossack | null>(null);

interface ServerResourceEntry {
    argsKey: string;
    value: unknown;
    hasValue: boolean;
    resolved: boolean;
    pending?: Promise<unknown>;
    error?: unknown;
    failed?: boolean;
    loader?: () => unknown;
}

/**
 * Wraps `fn` in a trailing-edge debounce: each call resets the timer, so `fn`
 * only runs once after `ms` milliseconds of inactivity (with the latest args).
 * Shared by `@OnWindow({ debounce })`, `@OnDocument({ debounce })`, and the
 * `@Debounce(ms)` method decorator.
 */
function createDebounce(fn: Function, ms: number): { fn: (...args: any[]) => void; cancel: () => void } {
    let timer: ReturnType<typeof setTimeout> | null = null;
    return {
        fn: (...args: any[]) => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => { timer = null; fn(...args); }, ms);
        },
        // Registered in the component's cleanup list so a pending trailing
        // call never runs against a destroyed component.
        cancel: () => {
            if (timer) clearTimeout(timer);
            timer = null;
        },
    };
}

/**
 * Wraps `fn` in a leading-edge throttle: the first call runs immediately, and
 * further calls within the `ms` window are ignored. Shared by
 * `@OnWindow({ throttle })`, `@OnDocument({ throttle })`, and the
 * `@Throttle(ms)` method decorator.
 */
function createThrottle(fn: Function, ms: number) {
    let lastCall = 0;
    return (...args: any[]) => {
        const now = Date.now();
        if (now - lastCall >= ms) {
            lastCall = now;
            fn(...args);
        }
    };
}

/**
 * Direct framework composition can evaluate a page template before the
 * renderer begins walking it. Stamp component() results with that page as
 * their owner so nested components inherit the correct scope/context even
 * when core and renderer are separate bundled module instances.
 */
function attachTemplateOwner(value: unknown, owner: CossackElement): void {
    if (value && typeof value === 'object' && (value as any)._type === 'COMPONENT') {
        const componentResult = value as any;
        // The component() helper may observe an outer composition stack (for
        // example App while it is interpolating a page template). The class
        // whose render() produced this result is the authoritative parent.
        componentResult.parent = owner;
        componentResult.serviceScope = (owner as any)._getServiceScope?.();
        attachTemplateOwner(componentResult.children, owner);
        return;
    }
    if (isTemplateResult(value)) {
        const ownedTemplate = value as TemplateResult & { __cossackOwner?: CossackElement };
        // Layout/App composition interpolates an already-evaluated child
        // template. Do not walk into it and steal its component ownership.
        if (ownedTemplate.__cossackOwner && ownedTemplate.__cossackOwner !== owner) return;
        ownedTemplate.__cossackOwner = owner;
        for (const nested of value.values) attachTemplateOwner(nested, owner);
        return;
    }
    if (Array.isArray(value)) {
        for (const nested of value) attachTemplateOwner(nested, owner);
    }
}

// Local capabilities never enter serialized state. Only the original class can
// consume one, once; raw store targets receive fresh proxies in their new owner.
const navigationDrafts = new WeakMap<object, { constructor: Function; values: Map<string, unknown> }>();
const rendererScopeAttachments = new WeakMap<ServiceScope, Set<Promise<void>>>();
const retiringNavigationScopes = new WeakSet<ServiceScope>();

export abstract class Cossack<Env = any, T extends CossackOptions = {}> extends CossackElement {
    private _serviceScope?: ServiceScope;
    private _ownsServiceScope = false;
    private _serviceScopeLifetime?: ServiceScope;
    private _serviceInjectionCleanups = new Map<string | symbol, () => void>();
    private _cleanupCompletion?: Promise<unknown[]>;
    private _serverResources = new Map<string, ServerResourceEntry>();
    private _bindingServerResource = false;
    private _resourceReconciliations = new WeakMap<object, Map<string, Promise<ServerResourceReconciliation>>>();
    /** @internal Compiler-owned named resource fields, separately stored per class. */
    static readonly __cossackResourceFields: readonly string[] = [];

    private _serverResourceKey(
        name: string,
        args: readonly unknown[],
        subject: 'dependencies' | 'result' = 'dependencies',
    ): string {
        const ancestors = new WeakSet<object>();
        // Validate before JSON calls toJSON(), and detect ancestor cycles rather
        // than treating repeated references in an otherwise acyclic tree as cycles.
        const normalize = (value: unknown): unknown => {
            if (value === undefined && subject === 'dependencies') {
                throw new TypeError('undefined dependency; use null for an absent value');
            }
            if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
                throw new TypeError(`unsupported dependency type ${typeof value}`);
            }
            if (typeof value === 'number' && !Number.isFinite(value)) {
                throw new TypeError('non-finite number');
            }
            if (!value || typeof value !== 'object') return value;
            if (ancestors.has(value)) throw new TypeError('circular dependency');
            if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
                throw new TypeError(`unsupported dependency ${value.constructor?.name || 'object'}`);
            }
            if (typeof (value as { toJSON?: unknown }).toJSON === 'function') {
                throw new TypeError('custom toJSON hook');
            }
            ancestors.add(value);
            try {
                return Array.isArray(value)
                    ? Array.from(value, normalize)
                    : Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize((value as Record<string, unknown>)[key])]));
            } finally { ancestors.delete(value); }
        };
        try {
            return JSON.stringify(normalize(args)) ?? '[]';
        } catch (error) {
            throw new ServerResourceSerializationError(name, `${subject} is not transport-safe: ${(error as Error).message}`);
        }
    }

    /** @internal Entry point emitted by the server$ compiler transform. */
    public __serverResourceResult<Value>(name: string, value: Value): Value {
        this._serverResourceKey(name, [value], 'result');
        return value;
    }

    /** @internal Entry point emitted by the server$ compiler transform. */
    public __serverResource<TValue, TArgs extends readonly unknown[]>(
        name: string,
        loader: (...args: TArgs) => Promise<TValue> | TValue,
        options: ServerResourceOptions<TValue, TArgs> = {},
    ): TValue | undefined {
        if (this._phase === LifecyclePhase.Destroyed) {
            throw new Error(`[Cossack] Cannot read server$ resource "${name}" after ${this.constructor.name} was destroyed.`);
        }
        const args = (options.deps?.() ?? []) as TArgs;
        const argsKey = this._serverResourceKey(name, args);
        let entry = this._serverResources.get(name);
        if (!entry || entry.argsKey !== argsKey) {
            entry = { argsKey, value: entry?.hasValue ? entry.value : options.initial, hasValue: entry?.hasValue || 'initial' in options, resolved: false };
            this._serverResources.set(name, entry);
        }
        entry.loader = () => loader(...args);
        if (!this._bindingServerResource && rpcReconstructionDepth === 0 && !entry.resolved && !entry.pending && !entry.failed) {
            this._loadServerResource(name, entry);
        }
        return entry.value as TValue | undefined;
    }

    private _loadServerResource(name: string, entry: ServerResourceEntry): Promise<unknown> {
        // Scheduling the invocation also captures synchronous exceptions.
        const loader = entry.loader!;
        entry.pending = Promise.resolve().then(loader).then((value) => {
                if (this._serverResources.get(name) !== entry || this._phase === LifecyclePhase.Destroyed) return;
                // Results use the same JSON-safe contract as hydration/RPC.
                this.__serverResourceResult(name, value);
                entry.value = value;
                entry.hasValue = true;
                entry.resolved = true;
                entry.error = undefined;
                entry.failed = false;
                entry.pending = undefined;
                if (!this.isServer) void this.requestUpdate();
                return value;
            }).catch((error) => {
                if (this._serverResources.get(name) === entry && this._phase !== LifecyclePhase.Destroyed) {
                    entry.pending = undefined;
                    entry.error = error;
                    entry.failed = true;
                    if (!this.isServer) {
                        // A load cut off by leaving the page, or cancelled on purpose, is no failure to report.
                        if (!(error instanceof RpcError && error.code === 'COSSACK_RPC_CANCELLED') && !isLeavingPage()) console.error(`[Cossack server$:${name}]`, error);
                        // Error status is observable state too. Notify the view
                        // after settlement so it can offer retry without an
                        // unrelated state change or a successful refresh.
                        void this.requestUpdate();
                    }
                }
                if (this.isServer && this._serverResources.get(name) === entry && this._phase !== LifecyclePhase.Destroyed) throw error;
            });
        return entry.pending;
    }

    /**
     * Observe a server$ resource's lifecycle (RT-03): `pending` while loading
     * (or refreshing), `error` with the last failure, `value`/`hasValue` for
     * the latest data, and `stale` true when a new load runs over existing
     * data. Returns a plain snapshot; unknown resources fail loudly.
     */
    public resourceStatus$<Name extends ServerResourceName<T, this>>(name: Name): ServerResourceStatus<ServerResourceValue<T, this, Name>> {
        this._bindServerResourceField(name);
        const entry = this._serverResources.get(name);
        if (!entry) {
            throw new Error(`[Cossack] Unknown server$ resource "${name}". Declare it with server$() first.`);
        }
        if (entry.pending) {
            return { state: 'pending', hasValue: entry.hasValue, value: entry.value, stale: entry.hasValue } as ServerResourceStatus<ServerResourceValue<T, this, Name>>;
        }
        if (entry.failed) {
            return { state: 'error', hasValue: entry.hasValue, value: entry.value, error: entry.error, stale: false } as ServerResourceStatus<ServerResourceValue<T, this, Name>>;
        }
        // Not resolved and not failed: either a cold first load or the window
        // between refresh$() clearing the entry and the loader restarting —
        // existing data is stale in both cases.
        return { state: entry.resolved ? 'ready' : 'pending', hasValue: entry.hasValue, value: entry.value,
            stale: entry.hasValue && !entry.resolved } as ServerResourceStatus<ServerResourceValue<T, this, Name>>;
    }

    private _bindServerResourceField(name: string, suppressLoad = false): void {
        // Only compiler-declared fields may be evaluated here. An unknown name
        // must not execute an unrelated getter. Include inherited declarations.
        for (let constructor = this.constructor; constructor; constructor = Object.getPrototypeOf(constructor)) {
            const fields = Object.getOwnPropertyDescriptor(constructor, '__cossackResourceFields')?.value as readonly string[] | undefined;
            if (!fields?.includes(name)) continue;
            const previousBinding = this._bindingServerResource;
            this._bindingServerResource = suppressLoad;
            try { Reflect.get(this, name); }
            finally { this._bindingServerResource = previousBinding; }
            return;
        }
    }

    public async refresh$<Name extends ServerResourceName<T, this>>(name: Name): Promise<void> {
        // Bind current arguments without starting a duplicate load. This also
        // works before the field is read or immediately after hydration.
        this._bindServerResourceField(name, true);
        const previous = this._serverResources.get(name);
        if (!previous) throw new Error(`[Cossack] Unknown server$ resource "${name}".`);
        // Each refresh owns a new entry, so older loads cannot publish into it.
        const entry: ServerResourceEntry = { ...previous, error: undefined, failed: false,
            pending: undefined, resolved: false };
        this._serverResources.set(name, entry);
        const pending = entry.loader ? this._loadServerResource(name, entry) : undefined;
        void this.requestUpdate();
        await pending;
    }

    /**
     * Resolve a named resource for its current dependencies. Use it where
     * render() does not read the field, such as an event handler: a plain
     * field read starts a lazy load and returns the previous or `initial`
     * value. Shares an in-flight load, rejects with the load's error, and
     * follows dependency changes made while waiting.
     */
    public async load$<Name extends ServerResourceName<T, this>>(name: Name): Promise<ServerResourceValue<T, this, Name>> {
        for (;;) {
            this._bindServerResourceField(name);
            const entry = this._serverResources.get(name);
            if (!entry) throw new Error(`[Cossack] Unknown server$ resource "${name}". Declare it with server$() first.`);
            if (entry.failed) throw entry.error;
            if (entry.resolved) return entry.value as ServerResourceValue<T, this, Name>;
            if (!entry.pending) throw new Error(`[Cossack] Cannot load server$ resource "${name}" now.`);
            // Server loads reject; client loads record the error on the entry.
            await entry.pending.catch(() => undefined);
            if (this._phase === LifecyclePhase.Destroyed) {
                throw new Error(`[Cossack] Cannot load server$ resource "${name}" after ${this.constructor.name} was destroyed.`);
            }
            // A newer entry (changed deps, refresh, or invalidation) is bound on the next pass.
            if (this._serverResources.get(name) === entry && entry.failed) throw entry.error;
        }
    }

    /** Read declared resources after an uncertain RPC failure, without retrying its action. */
    public reconcile$<Name extends ServerResourceName<T, this>>(
        failure: unknown, name: Name, ...otherNames: Name[]
    ): Promise<ServerResourceReconciliation<Name>> {
        const names = [...new Set([name, ...otherNames])];
        const result = (state: 'not-needed' | 'recovered' | 'disposed' | 'superseded') =>
            Object.freeze({ state, resources: Object.freeze(names) }) as ServerResourceReconciliation<Name>;
        const failed = (error: unknown) => Object.freeze({ state: 'failed' as const,
            resources: Object.freeze(names), error });
        if (!isUncertainRpcError(failure)) return Promise.resolve(result('not-needed'));
        if (this._phase === LifecyclePhase.Destroyed) return Promise.resolve(result('disposed'));
        // Validate all targets before any read starts. Binding may evaluate
        // compiler-declared dependency getters, but suppresses loader dispatch.
        try {
            for (const key of names) {
                if (typeof key !== 'string' || !key) throw new Error('[Cossack] Recovery needs a server$ resource name.');
                this._bindServerResourceField(key, true);
                if (!this._serverResources.get(key)?.loader) throw new Error(`[Cossack] Unknown server$ resource "${key}".`);
            }
        } catch (error) { return Promise.resolve(failed(error)); }
        const identity = JSON.stringify(names.slice().sort().map(key => [key, this._serverResources.get(key)!.argsKey]));
        let recoveries = this._resourceReconciliations.get(failure);
        if (!recoveries) this._resourceReconciliations.set(failure, recoveries = new Map());
        const existing = recoveries.get(identity);
        if (existing) return existing as Promise<ServerResourceReconciliation<Name>>;
        const operation = async (): Promise<ServerResourceReconciliation<Name>> => {
            const entries = new Map<string, ServerResourceEntry>();
            try {
                const reads = names.map(key => {
                    const pending = this.refresh$(key);
                    entries.set(key, this._serverResources.get(key)!);
                    return pending;
                });
                await Promise.all(reads);
                if (this._phase === LifecyclePhase.Destroyed) return result('disposed');
                if ([...entries].some(([key, entry]) => this._serverResources.get(key) !== entry)) return result('superseded');
                // Client refresh resolves after exposing its error in status.
                // It must not masquerade as a successful authoritative read.
                for (const entry of entries.values()) if (entry.failed) return failed(entry.error);
                return result('recovered');
            } catch (error) {
                if (this._phase === LifecyclePhase.Destroyed) return result('disposed');
                return failed(error);
            }
        };
        // Publish before starting the refreshes, then bind their entries now.
        // Deferring that binding could let two dependency identities read the
        // same later dependency. The resource's loader still starts in a microtask.
        let complete!: (value: ServerResourceReconciliation<Name>) => void;
        const pending = new Promise<ServerResourceReconciliation<Name>>(resolve => { complete = resolve; });
        recoveries.set(identity, pending as Promise<ServerResourceReconciliation>);
        void operation().then(complete);
        return pending;
    }

    public invalidate$<Name extends ServerResourceName<T, this>>(name: Name): void {
        // Like refresh$/load$/resourceStatus$, accept a declared field that
        // was never read. Binding suppresses the load; the next read starts it.
        this._bindServerResourceField(name, true);
        if (!this._serverResources.delete(name)) throw new Error(`[Cossack] Unknown server$ resource "${name}".`);
        if (!this.isServer) void this.requestUpdate();
    }

    /** @internal Promises collected during the current synchronous SSR pass. */
    public __serverResourcePending(): Promise<unknown>[] {
        return [...this._serverResources.values()].flatMap((entry) => entry.pending ? [entry.pending] : []);
    }
    // Standard Properties
    protected container?: Element;
    /** True while an update pass renders and commits; writes then request a re-run. */
    private _updateCommitting = false;
    private _updateRerunRequested = false;
    protected isServer: boolean = isServer;
    
    private _c!: Context;
    private _user?: User;
    private _actionIdentity?: { user: User | undefined; context?: Context };
    private _env!: Env;
    private _runtimeInfo?: CossackRuntimeInfo;

    protected get c(): Context & CossackContext {
        if (!this._scopedIdentity()) this._assertUnambiguousIdentity('c');
        return this._ambientContext();
    }
    /** The identity of the action call whose async context is running, when the framework wired a scope. */
    private _scopedIdentity(): ActionIdentity | undefined {
        const identity = getActionIdentityScope()?.get();
        return identity?.owner === this ? identity : undefined;
    }
    /** @internal Framework-owned read of the current context, bypassing the stream identity guard. */
    private _ambientContext(): Context & CossackContext {
        // The context is wrapped by `createCossackContext`, whose proxy adds
        // `getFormData` at runtime. Cast through to the augmented type so
        // `this.c.getFormData` type-checks for developers.
        const scoped = this._scopedIdentity();
        return ((scoped ? scoped.context : this._actionIdentity?.context) || this._c || this.consume(RequestContext)) as Context & CossackContext;
    }
    protected set c(val: Context) {
        this._c = val;
    }

    protected get user(): User | undefined {
        if (!this._scopedIdentity()) this._assertUnambiguousIdentity('user');
        return this._ambientUser();
    }
    /** @internal Framework-owned read of the current user, bypassing the stream identity guard. */
    private _ambientUser(): User | undefined {
        const identity = this._scopedIdentity() ?? this._actionIdentity;
        return identity ? identity.user : this._user || this.consume(UserContext);
    }

    /**
     * Number of streaming actions that left the action queue and are still
     * running, and the depth of synchronous segments whose identity is known.
     * See `_runAction` for the streaming identity semantics.
     */
    private _detachedStreams = 0;
    private _identityWindow = 0;

    /**
     * Defense in depth for reads outside any action-identity scope (e.g. a
     * callback that escaped async context) while a detached stream runs: the
     * reader cannot be determined, so refuse rather than return the identity
     * of whichever queued action currently owns the instance slots.
     */
    private _assertUnambiguousIdentity(name: string): void {
        if (this._detachedStreams > 0 && this._identityWindow === 0) {
            throw new Error(`[Cossack] this.${name} is ambiguous here: a streaming @Server action on ${this.constructor.name} `
                + 'is still running, so the caller cannot be determined after an await. Read this.user/this.c '
                + 'synchronously (before the first await of the action, or of each stream step) and keep it in a local variable.');
        }
    }

    private _withIdentityWindow<T>(step: () => T): T {
        this._identityWindow++;
        try { return step(); }
        finally { this._identityWindow--; }
    }
    protected set user(val: User | undefined) { this._user = val; }

    protected get env(): Env { return this._env || this.consume(EnvContext) as Env; }
    protected set env(val: Env) { this._env = val; }

    /** Runtime adapter and platform for shared server code. */
    protected get runtime(): CossackRuntimeInfo {
        return this._runtimeInfo || this.consume(RuntimeContext) || { platform: 'web' };
    }
    protected set runtime(val: CossackRuntimeInfo) { this._runtimeInfo = val; }

    /**
     * Set while a `404` or `error` page answers the request: the kind of page, the response
     * status and the request id of the failure record. `undefined` on every other page.
     */
    protected get boundary(): CossackBoundaryInfo | undefined {
        if (this.isServer) {
            const context = this._ambientContext() as { get?: (key: string) => unknown } | undefined;
            return readBoundaryInfo(typeof context?.get === 'function' ? context.get(BOUNDARY_CONTEXT_KEY) : undefined);
        }
        if (this._frameworkBootstrapped) return this._cossack_boundary;
        const root = this.consume(RootContext) as Cossack | undefined;
        return root && root !== this ? root.boundary : undefined;
    }

    public props: Record<string, any> = {};

    // Component Registry (Server-Side mostly)
    public activeComponents: Map<string, Cossack> = new Map();
    private _retiredServerComponents: Set<Cossack> = new Set();

    // Unified State Management
    private _stateContainer = new StateContainer();
    /**
     * Top-level reactive Proxy caches for `@Store` / `@ClientStore` properties,
     * keyed by store property name. Child proxies (for nested objects/arrays)
     * live in the module-level WeakMap inside store.ts. The cache is invalidated
     * by the setter on whole-store reassignment so a fresh proxy tree is built
     * over the new target.
     */
    private _storeProxies = new Map<string, object>();
    /** Serialized children state for restoration during hydration */
    private _childrenStateRegistry: Record<string, SerializedComponentState> = {};

    // Track the current page component (client-side only)
    private _currentPage?: Cossack;

    // Track if server methods have been proxied to prevent re-proxying
    private _serverMethodsProxied = false;

    // Map of server-only method names to their proxy functions
    // This allows client methods to call server-only methods seamlessly
    public __cossack_proxies: Map<string, (...args: any[]) => any> = new Map();

    /** HTTP RPC route ID for this exact hydrated component (page or layout). */
    public __cossack_componentRouteId?: string;
    /**
     * @internal Server-computed realtime connection of a bootstrapped page or
     * layout, from its SSR state. `null`: the server emitted no target.
     */
    public __cossack_realtime?: RealtimeDescriptor | null;
    /** @internal Canonical server route owner, assigned by the runtime. */
    public __cossack_rpcOwner?: string;

    /**
     * Throw (dev) or warn (prod) if a server-only method is being invoked during
     * a render pass. Called by the client `@Server` stubs generated by the
     * security plugin so that a stripped method called from `render()` fails
     * loudly instead of returning a Promise that renders as "[object Promise]".
     */
    public __cossackAssertNotRendering(methodName?: string): void {
        // Uses the shared render-depth flag (see ./server-fn.ts).
        if (!isRenderingFn()) return;
        const msg =
            '[Cossack] ' +
            (methodName ? `${this.constructor.name}.${methodName}` : 'A server method') +
            ' was called during a synchronous render phase (render/head/loadingTemplate). Server methods return Promises that ' +
            'render as "[object Promise]". Move the call into an event handler, ' +
            'or load data in get()/init() before render.';
        // The app's Vite build flag, not NODE_ENV (absent in browsers).
        if (!import.meta.env?.DEV) {
            // eslint-disable-next-line no-console
            console.warn(msg);
            return;
        }
        throw new Error(msg);
    }

    @ClientState()
    private _cossack_path: string = '';

    @Server({ rpc: false })
    private _cossack_ws_context?: unknown;

    /** The component's one realtime connection (client side). */
    @Client()
    private websocket?: WebSocket;
    private _sseConnection?: EventSource;

    public loading: Record<string, number> = {};
    private _lastHeadTags?: string;

    // Track observed elements per visible task for auto-refresh on navigation
    private _visibleTaskObservers: Map<string | symbol, { observer: IntersectionObserver, observed: Set<Element> }> = new Map();

    @Server({ rpc: false })
    private _runtime?: CossackServerRuntime;

    private dirtyProperties: Set<string> = new Set();
    private broadcastScheduled: boolean = false;
    private isMounted: boolean = false;
    private skipRenderTasks: boolean = false;
    private isRunningTasks: boolean = false;
    /** Cancellation controllers for started task executions (RT-05). */
    private _taskExecutions = new Map<string | symbol, AbortController>();
    /** Latest requested execution per task; a request waiting for cleanup starts only if it is still the latest. */
    private _taskGenerations = new Map<string | symbol, number>();
    private _taskCleanupPending = new Map<string | symbol, Promise<void>>();
    private isBootstrapping: boolean = false;
    /** Set once bootstrap() ran (App, layouts, pages); component() children are never bootstrapped. */
    private _frameworkBootstrapped = false;
    private eventCleanupFns: (() => void)[] = [];
    /**
     * Dotted paths of state changes accumulated since the last task run, used
     * to filter `@Task({ track })` deps. Top-level keys report as their own
     * name; nested store mutations report `storeKey.a.b`.
     */
    private _dirtyPaths: Set<string> = new Set();
    /**
     * Cleanup functions returned by tracked/untracked tasks, keyed by task
     * property key. Invoked before the next run of the task and on destroy().
     */
    private _taskCleanups: Map<string | symbol, () => unknown> = new Map();
    /**
     * Method keys registered via `@On('navigate-complete')`. Stored so the
     * framework can invoke them whenever `onNavigateComplete()` runs.
     */
    private _navigateCompleteHandlers: (string | symbol)[] = [];

    // Lifecycle phase management
    protected _phase: LifecyclePhase = LifecyclePhase.Creating;
    private _phaseTransitionStack: LifecyclePhase[] = [];

    // Navigation blocking state
    public _pendingNavigation: (() => void) | null = null;

    // DevTools Metadata (Injected by Vite plugin)
    public declare static __source?: { file: string; line?: number; column?: number };

    public override get hydrationMetadata(): HydrationDiagnosticMetadata | undefined {
        return import.meta.env?.DEV ? hydrationBoundaryMetadata(this.constructor) : undefined;
    }

    constructor() {
        super();
        this._id = 'root'; // Default for root components (App, Page)
        this.autoBindMethods();
        if (import.meta.env?.DEV) registerDevelopmentInspector(this, fields => {
            const metadata = collectReactiveMetadata(this.constructor);
            const clientKeys = new Set([...metadata.clientState, ...metadata.clientStore]);
            const resources: DevelopmentComponentDetails['resources'] = { entries: [], truncated: this._serverResources.size > 64 };
            for (const [name, entry] of this._serverResources) {
                if (resources.entries.length >= 64) break;
                resources.entries.push({ name: developmentName(name), state: entry.pending ? 'pending' : entry.failed ? 'error' : entry.resolved ? 'ready' : 'pending',
                    hasValue: !!entry.hasValue, stale: !!entry.hasValue && (!!entry.pending || (!entry.failed && !entry.resolved)) });
            }
            const bound = new Set<string>();
            let constructor = this.constructor, depth = 0;
            while (constructor && depth++ < 16) {
                const declared = Object.getOwnPropertyDescriptor(constructor, '__cossackResourceFields')?.value;
                if (Array.isArray(declared)) for (const name of declared) {
                    if (typeof name !== 'string' || bound.has(name) || this._serverResources.has(name)) continue;
                    if (resources.entries.length >= 64) { resources.truncated = true; break; }
                    bound.add(name); resources.entries.push({ name: developmentName(name), state: 'unbound', hasValue: false, stale: false });
                }
                constructor = Object.getPrototypeOf(constructor);
            }
            if (constructor) resources.truncated = true;
            const transports: DevelopmentComponentDetails['transports'] = { entries: [], truncated: false };
            const record = developmentData(this, '__realtimeStatus');
            const statuses = record ? [developmentData(record, 'sse'), developmentData(record, 'websocket')] : [];
            for (const [index, status] of statuses.entries()) {
                if (transports.entries.length >= 64) { transports.truncated = true; break; }
                const state = developmentData(status, 'state'), attempts = developmentData(status, 'attempts');
                if (!['connecting', 'open', 'reconnecting', 'closed'].includes(state)) continue;
                transports.entries.push({ transport: index === 0 ? 'sse' : 'websocket', slot: index,
                    state, attempts: Number.isSafeInteger(attempts) && attempts >= 0 ? attempts : 0,
                    resynced: developmentData(status, 'resynced') === true });
            }
            return { lifecycle: this._phase, state: this._stateContainer.developmentSnapshot(fields, clientKeys),
                resources, scopes: inspectDevelopmentScopes(this._serviceScope), transports };
        });
    }

    connectedCallback() {
        if (this.isInPhase(LifecyclePhase.Destroyed)) return;
        // A connected component rests in Mounted until it is destroyed.
        this._settlePhase(LifecyclePhase.Mounted, [LifecyclePhase.Creating, LifecyclePhase.Mounted]);

        if (!this._serviceScope) {
            const parent = this.getParentComponent() as any;
            if (parent?._getServiceScope) this._serviceScope = parent._getServiceScope();
        }
        this._prepareInjectedServices();
        // A realtime component hosts its subtree: descendants without a
        // transport of their own use its connection and live instance.
        const realtime = !this._frameworkBootstrapped && isRealtimeComponent(this);
        if (realtime) this.provide(RealtimeHostContext, this);
        // Register first so parent can provide restored child state
        this.registerSelf();
        this.initializeState();
        this._navigationClientDraft = undefined;
        super.connectedCallback();

        // Child components rendered via component() go through
        // connectedCallback() but NOT bootstrap(). Without this, their
        // onMount() / @On('mount') / setupEventListeners() / @VisibleTask
        // observers would never fire. Root/page components call
        // _frameworkMount() from bootstrap() (guarded by isMounted), so
        // this is a no-op for them.
        if (!this.isServer && !this.isMounted) {
            this.isMounted = true;
            this._frameworkMount();
        }
        // A realtime component has exactly one connection of its own,
        // separate from its page's, opened once it is mounted.
        if (realtime && !this.isServer && !this.websocket && !this.isInPhase(LifecyclePhase.Destroyed)) this.connectWebSocket();
    }

    willUpdate(changedProperties: Map<string | number | symbol, unknown>) {
        // Skip if component is already destroyed
        if (this._phase === LifecyclePhase.Destroyed) {
            return;
        }

        // Updating lasts for willUpdate() only, then the previous phase
        // returns: Mounted for a connected or bootstrapped component,
        // Creating for an instance rendered without either.
        this._transitionToPhase(LifecyclePhase.Updating, [
            LifecyclePhase.Creating,
            LifecyclePhase.Bootstrapping,
            LifecyclePhase.Mounted
        ]);

        try {
            // Don't call registerSelf on updates - it's only for initial registration
            // This prevents re-initializing with old state from childrenStateRegistry
            this.initializeState();
            super.willUpdate(changedProperties);
        } finally {
            // Restore phase after update complete
            this._restorePhase();
        }
    }

    private registerSelf() {
        // Use __parent directly instead of RootContext
        // RootContext points to the App component, but we need the actual rendering parent
        const parent = this.getParentComponent();
        if (parent && parent !== this && this._id && typeof (parent as any).registerComponent === 'function') {
            (parent as any).registerComponent(this);
        } else {
            // Fall back to RootContext for root-level components
            const root = this.consume(RootContext);
            if (root && root !== this && this._id) {
                root.registerComponent(this);
            }
        }
    }

    public registerComponent(component: Cossack) {
        // If this component doesn't have the child state but is the App component,
        // it might be a client-side render where the actual parent is in the rendering tree.
        // Try to find the actual parent component that has the child state.
        if (!this._childrenStateRegistry[component._id] && this._id === 'root') {
            // Check current page first (if it exists and has the child state)
            if (this._currentPage && this._currentPage._childrenStateRegistry && this._currentPage._childrenStateRegistry[component._id]) {
                this._currentPage.registerComponent(component);
                return;
            }

            // Search through activeComponents to find the component that should have this child
            for (const [id, comp] of this.activeComponents) {
                if (comp._childrenStateRegistry && comp._childrenStateRegistry[component._id]) {
                    comp.registerComponent(component);
                    return;
                }
            }
        }

        if (component._id) {
            const previous = this.activeComponents.get(component._id);
            if (this.isServer && previous && previous !== component) {
                this._retiredServerComponents.add(previous);
            }
            this.activeComponents.set(component._id, component);
            const childState = this._childrenStateRegistry[component._id];
            if (childState) {
                // In the browser, restored state belongs to the one instance
                // that hydrates the SSR child. Consume it so a later child that
                // reuses the id never inherits a sibling's state. Server render
                // passes create fresh instances for the same positional ids and
                // must each receive the state again.
                if (!this.isServer) delete this._childrenStateRegistry[component._id];
                component.initializeState(childState);
            }
        }
    }

    // Set the current page component (for client-side rendering)
    public setCurrentPage(page: Cossack) {
        this._currentPage = page;
    }

    public static buildHeadContext(tags: HeadTag[]): HeadContext {
        return buildHeadContextFn(tags);
    }

    public static mergeHead(context: HeadContext, value: HeadValue): HeadTag[] {
        return mergeHeadFn(context, value);
    }

    public static composeHead(page: Headed, layouts: Headed[], app: Headed): HeadTag[] {
        return composeHeadFn(page, layouts, app);
    }

    public static applyHeadTags(tags: HeadTag[]) {
        applyHeadTagsFn(tags);
    }

    /**
     * Bind every method of the component's classes, from its own class up to (not including)
     * `Cossack`, so a method passed as a callback keeps `this`. A page may extend an
     * application base class: the nearest definition wins.
     */
    private autoBindMethods() {
        const bound = new Set<string>(['constructor']);
        for (const proto of this._componentPrototypes()) {
            for (const name of Object.getOwnPropertyNames(proto)) {
                if (bound.has(name)) continue;
                bound.add(name);
                const descriptor = Object.getOwnPropertyDescriptor(proto, name);
                if (descriptor && typeof descriptor.value === 'function') {
                    this._setOwnMethod(name, descriptor, descriptor.value.bind(this));
                }
            }
        }
    }

    /**
     * Put a method on the instance. A read-only method of a class (defined with
     * `Object.defineProperty`) cannot be assigned over, so the instance gets its own property.
     */
    private _setOwnMethod(name: string, descriptor: PropertyDescriptor, value: unknown): void {
        if (descriptor.writable === false) {
            Object.defineProperty(this, name, { value, writable: true, configurable: true, enumerable: false });
        } else {
            this.setProperty(name, value);
        }
    }

    /** The component's prototypes, its own class first, up to and not including `Cossack`'s. */
    private _componentPrototypes(): object[] {
        const prototypes: object[] = [];
        for (let proto = Object.getPrototypeOf(this); proto && proto !== Cossack.prototype && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
            prototypes.push(proto);
        }
        return prototypes;
    }

    /**
     * Bootstrap services injected via constructor parameters.
     * Delegates to bootstrapServices() in service-bootstrap.ts.
     */
    private _bootstrapServices(): void {
        bootstrapServicesFn(this);
    }

    /** @internal Attach the routing layer's active service scope. */
    public _setServiceScope(scope: ServiceScope, owns = false): void {
        this._serviceScope = scope;
        this._ownsServiceScope = owns;
        this._prepareInjectedServices();
    }

    /** @internal Used by renderer-created descendants to inherit their parent scope. */
    public _getServiceScope(): ServiceScope | undefined {
        return this._serviceScope;
    }

    /** @internal Own cleanup of a runtime scope tree without claiming its service state. */
    public _ownServiceScopeLifetime(scope: ServiceScope): void {
        this._serviceScopeLifetime = scope;
    }

    /** @internal True when legacy constructor DI must not flatten a scoped service. */
    public _isExplicitlyScopedService(serviceClass: ServiceClass, instance: unknown): boolean {
        const owner = this._serviceScope?.getOwnerScope(serviceClass);
        return !!owner && owner.resolveDeclared(serviceClass) === instance;
    }

    /** @internal Make legacy constructor injection reactive when it resolves a layout declaration. */
    public _subscribeScopedConstructorService(serviceClass: ServiceClass): void {
        const key = `constructor:${serviceClass.name}`;
        if (!this._serviceScope || this._serviceInjectionCleanups.has(key)) return;
        this._serviceInjectionCleanups.set(key, this._serviceScope.subscribe(serviceClass, this));
    }

    /** @internal Materialize lazy @Inject accessors after derived fields exist. */
    public _prepareInjectedServices(): void {
        const injections = Reflect.getMetadata('cossack:inject', this.constructor) as
            | Map<string | symbol, ServiceClass>
            | undefined;
        if (!injections) return;
        for (const [propertyKey, serviceClass] of injections) {
            const descriptor = Object.getOwnPropertyDescriptor(this, propertyKey);
            if (descriptor?.get && (descriptor.get as any).__cossackInject) continue;
            let resolved: unknown;
            let didResolve = false;
            const getter = () => {
                if (!didResolve) {
                    if (!this._serviceScope) {
                        const parent = this.getParentComponent() as any;
                        if (parent?._getServiceScope) this._serviceScope = parent._getServiceScope();
                    }
                    if (!this._serviceScope) {
                        throw new Error(
                            `[Cossack] Cannot inject ${serviceClass.name || '<anonymous>'} into ${this.constructor.name}: ` +
                            'the component is not attached to an active layout service scope.',
                        );
                    }
                    resolved = this._serviceScope.resolveDeclared(serviceClass, this);
                    this._serviceInjectionCleanups.set(
                        propertyKey,
                        this._serviceScope.subscribe(serviceClass, this),
                    );
                    didResolve = true;
                }
                return resolved;
            };
            (getter as any).__cossackInject = true;
            Object.defineProperty(this, propertyKey, {
                get: getter,
                set: () => {
                    throw new Error(`[Cossack] Injected property ${String(propertyKey)} is read-only.`);
                },
                enumerable: false,
                configurable: true,
            });
        }
    }

    private _registerServiceState(serviceInstance: any): void {
        registerServiceStateFn(this, serviceInstance);
    }

    private _forwardServiceMethods(serviceInstance: any): void {
        forwardServiceMethodsFn(this, serviceInstance);
    }

    private _proxyServiceMethods(serviceInstance: any): void {
        proxyServiceMethodsFn(this, serviceInstance);
    }

    private _findServiceInstance(serviceClass: new (...args: any[]) => any): any | null {
        return findServiceInstanceFn(this, serviceClass);
    }

    private _getConstructorParamNames(): string[] {
        return getConstructorParamNamesFn(this);
    }

    /**
     * Transition to a new lifecycle phase with validation.
     * Prevents invalid state transitions that could cause bugs.
     */
    private _transitionToPhase(newPhase: LifecyclePhase, allowedFrom: LifecyclePhase[]): void {
        // Silently return if component is destroyed (defensive programming)
        if (this._phase === LifecyclePhase.Destroyed) {
            return;
        }

        if (!allowedFrom.includes(this._phase)) {
            throw new Error(
                `[Cossack] Invalid phase transition from ${this._phase} to ${newPhase}. ` +
                `Allowed transitions: ${allowedFrom.join(', ')}.`
            );
        }

        // Push current phase to stack for restoration
        this._phaseTransitionStack.push(this._phase);
        this._phase = newPhase;
    }

    /**
     * Enter a resting phase (Mounted). Unlike `_transitionToPhase`, nothing
     * restores the previous phase afterwards.
     */
    private _settlePhase(phase: LifecyclePhase, allowedFrom: LifecyclePhase[]): void {
        if (this._phase === LifecyclePhase.Destroyed) return;
        if (!allowedFrom.includes(this._phase)) {
            throw new Error(
                `[Cossack] Invalid phase transition from ${this._phase} to ${phase}. ` +
                `Allowed transitions: ${allowedFrom.join(', ')}.`
            );
        }
        this._phase = phase;
    }

    /**
     * Restore the previous lifecycle phase.
     * Used when a lifecycle operation completes.
     */
    private _restorePhase(): void {
        // Disposal can happen inside a lifecycle hook or across an await.
        // No enclosing operation may restore a live phase after that point.
        if (this.isInPhase(LifecyclePhase.Destroyed)) {
            this._phaseTransitionStack.length = 0;
            return;
        }
        const previousPhase = this._phaseTransitionStack.pop();
        if (previousPhase !== undefined) {
            this._phase = previousPhase;
        }
    }

    /**
     * Check if the component is in a specific lifecycle phase.
     */
    protected isInPhase(phase: LifecyclePhase): boolean {
        return this._phase === phase;
    }

    /**
     * Check if the component is in one of the specified lifecycle phases.
     */
    protected isInAnyPhase(phases: LifecyclePhase[]): boolean {
        return phases.includes(this._phase);
    }

    /**
     * Get the current lifecycle phase for debugging purposes.
     */
    public getPhase(): LifecyclePhase {
        return this._phase;
    }

    // ========== Type-safe internal property access helpers ==========

    /**
     * Get parent component from the render tree.
     */
    protected getParentComponent(): CossackElement | undefined {
        return (this as unknown as CossackElementInternal).__parent;
    }

    /**
     * Get a method by name with type-safe function access.
     * Returns undefined if the method doesn't exist or isn't a function.
     */
    protected getMethod(name: string | symbol): DynamicFunction | undefined {
        const value = (this as any)[name];
        return typeof value === 'function' ? (value as DynamicFunction) : undefined;
    }

    /**
     * Check if a method exists on this component.
     */
    protected hasMethod(name: string | symbol): boolean {
        return typeof (this as any)[name] === 'function';
    }

    /**
     * Get a property value by name.
     */
    protected getProperty(name: string | symbol): unknown {
        return (this as any)[name];
    }

    /**
     * Set a property value by name.
     */
    protected setProperty(name: string | symbol, value: unknown): void {
        (this as any)[name] = value;
    }

    /**
     * Resolve an auto-bind value for a @State/@Store property from flash or old
     * input. Returns `undefined` on the client (or when no flash store is wired),
     * so the caller falls back to the class-field initializer. `opt` is `true`
     * (use the property name as the key) or an explicit key string (old-input
     * keys support dot-paths, e.g. `'address.street'`). `false`/`undefined`
     * mean "no binding" — return undefined to keep the initializer.
     */
    private _resolveFlashBinding(
        key: string,
        opt: boolean | string,
        kind: 'flash' | 'old',
    ): unknown {
        if (opt === undefined || opt === false) return undefined;
        const flashKey = opt === true ? key : opt;
        return kind === 'flash' ? flashed(flashKey) : old(flashKey);
    }

    /**
     * Get the initial state from window (client-side only).
     */
    protected getInitialStateFromWindow(): SerializedComponentState | undefined {
        if (typeof window === 'undefined') return undefined;
        const win = window as unknown as CossackInternalState;
        return win.__INITIAL_STATE__;
    }

    /**
     * Get internal element properties from CossackElement base class.
     */
    protected getElementInternal(): CossackElementInternal {
        return this as unknown as CossackElementInternal;
    }

    public async bootstrap({ container, initialState, context, user, env, runtime, page, skipInit, skipGet, deferMount, stageNavigation }: BootstrapOptions = {}) {
        if (this.isInPhase(LifecyclePhase.Destroyed)) return;
        this._transitionToPhase(LifecyclePhase.Bootstrapping, [LifecyclePhase.Creating]);
        let bootstrapped = false;

        try {
            this.__cossack_componentRouteId = initialState?.componentRouteId;
            this.isBootstrapping = true;
            this._frameworkBootstrapped = true;

            if (!this._id) this._id = 'root';

        if (typeof container === 'string') {
            this.container = document.querySelector(container) || undefined;
        } else {
            this.container = container;
        }
        
        this.user = user;
        this.props = { page };

        this._wrapLifecycleMethods();

        if (this.isServer) {
            if (!context) {
                throw new Error('[Cossack] Context must be provided during bootstrap on the server.');
            }
            this.c = createCossackContext(context, true);
            this.env = env;
            this.runtime = runtime ?? { platform: 'web' };
        } else {
            const clientInitialState = initialState || this.getInitialStateFromWindow();
            this.runtime = (clientInitialState?.runtime as CossackRuntimeInfo | undefined) ?? { platform: 'web' };
            // A page or layout connects to the realtime target in its own state.
            this.__cossack_realtime = readRealtimeDescriptor(clientInitialState);
            // The page payload carries the user once, at its root. The framework
            // passes it to layouts and the App, whose own states omit it.
            this.user = user ?? clientInitialState?.user;
            const metadata = clientInitialState?.metadata || {};
            this._cossack_params = metadata.params || {};
            this._cossack_boundary = readBoundaryInfo(metadata.boundary);
            this._cossack_path = metadata.pathname || window.location.pathname;
            this._cossack_url = new URL(metadata.url ?? window.location.href, window.location.href).href;

            // Capture component reference for the getter
            const component = this;
            const hydratedContext: HydratedContext = {
                req: {
                    param: (key?: string) => key ? component._cossack_params[key] : component._cossack_params,
                    get path() { return (this as any)._component?._cossack_path || component._cossack_path; },
                    get url() { return component._cossack_url ?? window.location.href; },
                    query: (key?: string) => {
                         const url = new URL(component._cossack_url ?? window.location.href);
                         if (key) return url.searchParams.get(key);
                         const params: Record<string, string> = {};
                         url.searchParams.forEach((value, k) => {
                             params[k] = value;
                         });
                         return params;
                    }
                }
            };
            // Link the hydrated context to this component instance
            (hydratedContext.req as any)._component = this;

            this.c = createCossackContext(hydratedContext, false);
        }

        // Provide Contexts (After initialization)
        this.provide(RootContext, this);
        this.provide(EnvContext, this.env);
        this.provide(UserContext, this._ambientUser());
        this.provide(RequestContext, this._ambientContext());
        this.provide(RuntimeContext, this.runtime);

        if (!stageNavigation) this._serviceScope?.bindRequest({ context: this._ambientContext(), user: this._ambientUser(), env: this.env });

        this.initializeState(initialState);
        this._navigationClientDraft = undefined;

        for (const [name, resource] of Object.entries(initialState?.serverResources ?? {}) as [string, { argsKey: string; value: unknown }][]) {
            this._serverResources.set(name, { argsKey: resource.argsKey, value: resource.value, hasValue: true, resolved: true });
        }

        // Bootstrap injected services
        this._bootstrapServices();

        // Restore children state registry for nested component initialization
        if (initialState?.children) {
            this._childrenStateRegistry = initialState.children;
        }

        // Run tasks after state initialization
        if (!stageNavigation) await this.runTasks();
        if (this.isInPhase(LifecyclePhase.Destroyed)) return;

        if (this.isServer) {
            this.proxyClientMethods();
        } else {
            if (!stageNavigation) this._frameworkConnectClientTransport();
        }

        // Perform initialization (wrapped hooks). get()/init() are server-only;
        // the security plugin strips them from client bundles, so we must not
        // invoke them during hydration (use clientInit() for client-side setup).
        if (this.isServer) {
            if (!skipGet) {
                await this.get();
                if (this.isInPhase(LifecyclePhase.Destroyed)) return;
            }
            if (!skipInit) {
                await this.init();
                if (this.isInPhase(LifecyclePhase.Destroyed)) return;
            }
        }

        this.isBootstrapping = false;

        // Mount to DOM if we have a container (for root/app components).
        // Honour `deferMount`: when set, the caller takes responsibility for
        // invoking `mount()` once the component tree is fully composed. This is
        // critical for the client app bootstrap — mounting before the page
        // content is loaded would render the App shell with empty `children`,
        // wiping the SSR DOM and flashing an empty main (a major CLS source).
        if (this.container && !this.isServer && !deferMount && !stageNavigation) {
            this.skipRenderTasks = true;
            try {
                this.mount(this.container as HTMLElement);
            } finally {
                this.skipRenderTasks = false;
            }
        }

        if (this.isInPhase(LifecyclePhase.Destroyed)) return;

        // Call onMount() and clientInit() for all components (not just those with containers)
        // Page components don't have containers, but they still need their lifecycle hooks
        if (!deferMount && !stageNavigation) this._frameworkActivateNavigation();
        bootstrapped = true;

        } finally {
            this.isBootstrapping = false;
            this._restorePhase();
            // A bootstrapped component rests in Mounted; a failed bootstrap
            // returns to Creating.
            if (bootstrapped) this._settlePhase(LifecyclePhase.Mounted, [LifecyclePhase.Creating]);
        }
    }

    private _frameworkConnectClientTransport(): void {
        const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', this.constructor);

        // Get server methods directly from Reflect metadata instead of serialized state
        const serverMethodsMetadata = collectServerMethodMetadata(this.constructor);
        const serverMethods = Object.entries(serverMethodsMetadata)
            .filter(([name]) => !isSharedMethod(this.constructor, name))
            .map(([name, options]: [string, any]) => ({
                name,
                channel: options.channel || 'global',
            }));

        if (pageOptions?.transport === 'http') {
            this.proxyHttpMethods(serverMethods);
        } else if (pageOptions?.transport === 'sse') {
            this.connectSSE();
            this.proxyHttpMethods(serverMethods);
        } else {
            this.connectWebSocket();
            this.proxyServerMethods(serverMethods);
        }
    }

    /** @internal Activate a prepared browser owner once, after publishing its tree. */
    public _frameworkActivateNavigation(): void {
        if (this.isServer || this.isMounted || this.isInPhase(LifecyclePhase.Destroyed)) return;
        this._serviceScope?.bindRequest({ context: this._ambientContext(), user: this._ambientUser(), env: this.env });
        this.isMounted = true;
        this._frameworkMount();
        if (this.isInPhase(LifecyclePhase.Destroyed)) return;
        if (this.hasMethod('clientInit')) {
            const method = this.getMethod('clientInit');
            if (method) Promise.resolve((method as any)()).catch((error: Error) => console.error('clientInit error:', error));
        }
    }

    private _navigationPublished = false;

    /** @internal Start prepared transport only when its navigation publishes. */
    public async _frameworkPublishNavigation(): Promise<void> {
        if (this.isServer || this.isMounted || this._navigationPublished || this.isInPhase(LifecyclePhase.Destroyed)) return;
        this._navigationPublished = true;
        this._serviceScope?.bindRequest({ context: this._ambientContext(), user: this._ambientUser(), env: this.env });
        await this.runTasks();
        if (this.isInPhase(LifecyclePhase.Destroyed)) return;
        this._frameworkConnectClientTransport();
        this._frameworkActivateNavigation();
    }

    private _wrapLifecycleMethods() {
        const wrap = (methodName: 'init' | 'get' | 'clientInit') => {
            // The nearest class that defines it, an application base class included, before any proxy is set up.
            const proto = this._componentPrototypes().find(candidate => Object.hasOwn(candidate, methodName));
            const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, methodName) : undefined;
            const original = descriptor?.value;
            if (!original || typeof original !== 'function') return;

            const wrapped = async (...args: any[]) => {
                this.loading.init = (this.loading.init || 0) + 1;
                if (!this.isServer) {
                    this.requestUpdate();
                }
                try {
                    return await (original as any).apply(this, args);
                } finally {
                    this.loading.init--;
                    if (this.loading.init <= 0) delete this.loading.init;
                    if (!this.isServer) {
                        this.requestUpdate();
                    }
                }
            };
            (wrapped as any).__cossack_wrapped = true;
            this._setOwnMethod(methodName, descriptor!, wrapped);
        };

        wrap('init');
        wrap('get');
        // Wrap clientInit if it exists for client-only initialization with loading state
        wrap('clientInit');
    }

    @Client()
    public updatePath(path: string, url?: string) {
        this._cossack_path = path;
        if (url !== undefined) this._cossack_url = new URL(url, typeof window === 'undefined' ? 'https://cossack.invalid' : window.location.href).href;
    }

    private _cossack_url?: string;
    private _cossack_params: Record<string, string> = {};
    private _cossack_boundary?: CossackBoundaryInfo;
    private _navigationClientDraft?: Map<string, unknown>;

    /** @internal Fork an unconsumed capability without reading its former owner. */
    public static _frameworkForkClientDraft(token: object): object | undefined {
        const draft = navigationDrafts.get(token);
        if (!draft || !Object.is(draft.constructor, this)) return undefined;
        const fork = Object.freeze({});
        navigationDrafts.set(fork, { constructor: draft.constructor, values: snapshotNavigationDraft(draft.values) });
        return fork;
    }

    /** @internal Capture browser-owned declarations without serialization or proxy getters. */
    @Client()
    public _frameworkCaptureClientDraft(): object | undefined {
        if (this.isServer || this._phase === LifecyclePhase.Destroyed) return undefined;
        const { clientState, clientStore } = collectReactiveMetadata(this.constructor);
        const values = new Map<string, unknown>();
        for (const key of [...clientState, ...clientStore]) {
            if (this._stateContainer.isInitialized(key)) values.set(key, this._stateContainer.getInternal(key));
        }
        const token = Object.freeze({});
        navigationDrafts.set(token, { constructor: this.constructor, values: snapshotNavigationDraft(values) });
        return token;
    }

    /** @internal Restore only a local capability before the new owner bootstraps. */
    @Client()
    public _frameworkRestoreClientDraft(token: object): boolean {
        if (this.isServer || this._phase !== LifecyclePhase.Creating) return false;
        const draft = navigationDrafts.get(token);
        if (!draft || draft.constructor !== this.constructor) return false;
        navigationDrafts.delete(token);
        this._navigationClientDraft = draft.values;
        return true;
    }

    /** @internal Adopt the latest local draft after preparation, before activation. */
    @Client()
    public _frameworkAdoptClientDraft(token: object): boolean {
        if (this.isServer || this.isMounted || this.isInPhase(LifecyclePhase.Destroyed)) return false;
        const draft = navigationDrafts.get(token);
        if (!draft || draft.constructor !== this.constructor) return false;
        navigationDrafts.delete(token);
        for (const [key, value] of draft.values) {
            if (!this._stateContainer.isInitialized(key)) continue;
            this._stateContainer.setInternal(key, value);
            this._storeProxies.delete(key);
        }
        return true;
    }

    private _rendererRelease?: () => void;
    private _navigationScopeRemoval?: Promise<void>;

    /** @internal Called only by the client renderer for a mounted component part. */
    public _frameworkRendererAttached(): void {
        if (this.isServer || this._rendererRelease || this.isInPhase(LifecyclePhase.Destroyed)) return;
        if (!this._serviceScope) this._serviceScope = (this.getParentComponent() as any)?._getServiceScope?.();
        const scopes: ServiceScope[] = [];
        for (let scope = this._serviceScope; scope; scope = scope.parent) {
            if (retiringNavigationScopes.has(scope)) throw new Error('[Cossack] Cannot attach a component to a retiring navigation scope.');
            scopes.push(scope);
        }
        const owned = this._serviceScopeLifetime ?? (this._ownsServiceScope ? this._serviceScope : undefined);
        const releases = scopes.map(scope => {
            let release!: () => void;
            const detached = new Promise<void>(resolve => { release = resolve; });
            let attachments = rendererScopeAttachments.get(scope);
            if (!attachments) rendererScopeAttachments.set(scope, attachments = new Set());
            attachments.add(detached);
            return { scope, release: () => {
                attachments!.delete(detached);
                release();
            } };
        });
        this._rendererRelease = () => {
            // An owned scope can itself be waiting for this DOM lease. Release
            // it first; keep ancestors alive through asynchronous child cleanup.
            for (const entry of releases) if (entry.scope === owned) entry.release();
            void Promise.resolve(this._cleanupCompletion).then(() => {
                for (const entry of releases) if (entry.scope !== owned) entry.release();
            });
        };
    }

    /** @internal Called after renderer disconnection and component destruction. */
    public _frameworkRendererDetached(): void {
        const release = this._rendererRelease;
        this._rendererRelease = undefined;
        release?.();
    }

    /** @internal Retire abandoned scopes only after their DOM consumers detach. */
    public _frameworkRetireNavigationScope(): void {
        const scope = this._serviceScopeLifetime ?? (this._ownsServiceScope ? this._serviceScope : undefined);
        if (!scope || this._navigationScopeRemoval) return;
        retiringNavigationScopes.add(scope);
        this._navigationScopeRemoval = Promise.all([...rendererScopeAttachments.get(scope) ?? []]).then(() => {});
    }

    /** Seed resolved server$ entries from serialized SSR state without replacing live entries. */
    private _hydrateServerResources(resources: NonNullable<SerializedComponentState['serverResources']>): void {
        for (const [name, resource] of Object.entries(resources)) {
            if (this._serverResources.has(name)) continue;
            this._serverResources.set(name, { argsKey: resource.argsKey, value: resource.value, hasValue: true, resolved: true });
        }
    }

    /** @internal Restore retained request/resource ownership after an abandoned publication. */
    public _frameworkCaptureNavigationContext(): () => void {
        const path = this._cossack_path;
        const url = this._cossack_url;
        const params = this._cossack_params;
        const boundary = this._cossack_boundary;
        const user = this._ambientUser();
        const children = this._childrenStateRegistry;
        const scope = this._serviceScope;
        const request = scope?.getRequestContext();
        // Pending results belonged to the old entry identities. On recovery,
        // unresolved reads can start again instead of joining discarded work.
        const resources = new Map([...this._serverResources].map(([name, entry]) =>
            [name, { ...entry, pending: undefined }] as const));
        return () => {
            if (this.isInPhase(LifecyclePhase.Destroyed)) return;
            this._cossack_path = path;
            this._cossack_url = url;
            this._cossack_params = params;
            this._cossack_boundary = boundary;
            this.user = user;
            this.provide(UserContext, user);
            this._childrenStateRegistry = children;
            this._serverResources = resources;
            if (request) scope?.bindRequest(request);
        };
    }

    /**
     * @internal Replace SSR resource ownership in a retained browser component.
     * `user` is the destination payload's root user: component states omit it.
     */
    @Client()
    public _frameworkHydrateNavigationResources(state: SerializedComponentState, pathname: string, destination: string,
        user: User | undefined): void {
        if (this.isServer || this._phase === LifecyclePhase.Destroyed) return;
        const resources = new Map<string, ServerResourceEntry>();
        for (const [name, resource] of Object.entries(state.serverResources ?? {})) {
            this.__serverResourceResult(name, resource.value);
            resources.set(name, { argsKey: resource.argsKey, value: resource.value, hasValue: true, resolved: true });
        }
        // Replace entries before changing dependencies. Late old loads cannot
        // settle into the new map; matching SSR arguments need no second RPC.
        this._serverResources = resources;
        this.updatePath(pathname, destination);
        this._cossack_params = { ...state.metadata?.params };
        this._cossack_boundary = readBoundaryInfo(state.metadata?.boundary);
        this.user = user;
        this.provide(UserContext, user);
        this._serviceScope?.bindRequest({ context: this._ambientContext(), user: this._ambientUser(), env: this.env });
        this._childrenStateRegistry = state.children ?? {};
    }
    private _urlStateCache = new WeakMap<object, { url: string; values: unknown }>();

    /** Read immutable query values from this request/destination, including during hydration. */
    @Shared()
    public urlState<S extends Record<string, UrlCodec<UrlValue>>>(definition: UrlStateDefinition<S>): UrlStateValues<S> {
        const current = this.c?.req.url;
        if (typeof current !== 'string') throw new Error('[Cossack] urlState() requires a request context. Read it in a getter or after bootstrap.');
        const cached = this._urlStateCache.get(definition);
        if (cached?.url === current) return cached.values as UrlStateValues<S>;
        const values = definition.read(current).values;
        this._urlStateCache.set(definition, { url: current, values });
        return values;
    }

    public isActive(path: string, exact: boolean = true): boolean {
        const current = this.c.req.path;
        if (exact) {
            return current === path;
        }
        return current.startsWith(path);
    }

    /**
     * Serialised queue of in-flight RPC actions on this instance.
     *
     * In a Durable Object (or Node adapter) a single component instance serves
     * many WebSocket clients, whose action messages can dispatch concurrently.
     * `_cossack_ws_context` (used by @Client method proxies to route
     * client-actions back to the originating socket) is per-instance state, so
     * overlapping actions would cross-route: client A's action body could fire
     * a @Client call against client B's socket. Serialising execution — one
     * action at a time per instance — eliminates the race. It also bounds
     * re-entrancy on shared component state.
     */
    private _failureContext(action?: string, requestId?: string, context?: Context): RuntimeFailureContext {
        let header: string | undefined;
        let runtime: string | undefined;
        // Logging must not turn a partial/synthetic context into a lifecycle failure.
        if (this.isServer) {
            try {
                const request = context ?? this._ambientContext();
                header = request?.res?.headers?.get('X-Cossack-Request-Id') ?? undefined;
                runtime = typeof request?.get === 'function' ? request.get('cossack.configContext')?.runtime : undefined;
            } catch { /* Unavailable metadata is represented by the fixed fallback. */ }
        }
        return { requestId: requestId ?? header,
            route: this.__cossack_rpcOwner ?? this.__cossack_componentRouteId,
            action, component: this.constructor.name,
            runtime: runtime ?? this._runtimeInfo?.adapter ?? 'unknown',
            startedAt: performance.now() };
    }

    private _actionQueue: Promise<void> = Promise.resolve();

    public executeAction(action: string, payload: any[], user: User | undefined, clientContext: unknown, requestId?: string,
        requestContext?: Context, development?: DevelopmentSocketDispatch): Promise<void> {
        if (!isServer) return Promise.reject(new Error('[Cossack] Server actions can only execute on the server.'));
        const send = (frame: RpcStreamFrame) => sendRpcFrame(clientContext, frame, import.meta.env?.DEV ? development?.frame : undefined);
        // Authorisation gate: only @Server-registered methods may be invoked
        // remotely. Without this, any public/inherited method (bootstrap,
        // setProperty, getPublicState, destroy, ...) would be callable by a
        // crafted WebSocket message, bypassing the client-side stripping.
        if (!isRpcCallableAction(getForwardedServerMethodClass(this, action) ?? this.constructor, action)) {
            if (requestId !== undefined) send({ v: 1, type: 'error', requestId,
                code: 'COSSACK_RPC_FORBIDDEN', message: `Action '${action}' is not a callable server method.` });
            return Promise.resolve();
        }
        // Chain onto the queue so actions run one at a time. The runner catches
        // its own errors so a failing action never breaks the chain for later
        // callers (and never surfaces as an unhandled rejection).
        const cancellation = { cancelled: false, controller: new AbortController(), close: undefined as (() => void) | undefined };
        if (requestId !== undefined) {
            const hooks = rpcCancellations(clientContext);
            if (hooks.has(requestId)) {
                send({ v: 1, type: 'error', requestId,
                    code: 'COSSACK_RPC_REQUEST_DUPLICATE', message: 'A call with this request ID is already active.' });
                return Promise.resolve();
            }
            hooks.set(requestId, () => { cancellation.cancelled = true; cancellation.controller.abort(); cancellation.close?.(); });
        }
        // The queue turn ends when the action settles or, for a streaming
        // action, as soon as its first `next()` has been invoked (`release`).
        // The returned promise still settles only when the whole call ends.
        let release!: () => void;
        const turn = new Promise<void>((resolve) => { release = resolve; });
        const run = async () => {
            try {
                if (cancellation.cancelled) return;
                await this._runAction(action, payload, user, clientContext, requestId, cancellation, requestContext, development, release);
            } finally {
                release();
                if (requestId !== undefined) rpcCancellations(clientContext).delete(requestId);
            }
        };
        const done = this._actionQueue.then(run, run);
        this._actionQueue = turn;
        return done;
    }

    private async _runAction(action: string, payload: any[], user: any, clientContext: unknown,
        requestId: string | undefined, cancellation: { cancelled: boolean; controller: AbortController; close?: () => void }, requestContext?: Context, development?: DevelopmentSocketDispatch,
        releaseQueue?: () => void): Promise<void> {
        // Class methods remain reachable through the component prototype.
        // Guard this implementation too, so retaining Cossack does not retain
        // the server dispatcher and its validation/rate-limit dependencies.
        if (!isServer) throw new Error('[Cossack] Server actions can only execute on the server.');
        const send = (frame: RpcStreamFrame) => sendRpcFrame(clientContext, frame, import.meta.env?.DEV ? development?.frame : undefined);
        const actionMethod = this.getMethod(action);
        if (!actionMethod) {
            if (requestId !== undefined) send({ v: 1, type: 'error', requestId,
                code: 'COSSACK_RPC_NOT_FOUND', message: `Action '${action}' not found.` });
            return;
        }
        this._cossack_ws_context = clientContext;
        const context = requestContext ? createCossackContext(requestContext, true) : this._ambientContext();
        this._actionIdentity = {
            user,
            context: context && new Proxy(context, {
                get(target, property) {
                    if (property === 'get') return (key: string) => key === 'user' ? user : target.get(key);
                    const value = Reflect.get(target, property, target);
                    return typeof value === 'function' ? value.bind(target) : value;
                },
            }),
        };
        const failureContext = this._failureContext(action, requestId, requestContext);
        let iterator: AsyncIterator<unknown> | undefined;
        let detached = false;
        const identity = this._actionIdentity;
        const scope = getActionIdentityScope();
        const callIdentity: ActionIdentity = { owner: this, user, context: identity?.context, socket: clientContext };
        // Enters this call's async identity scope (when wired) so continuations
        // after `await` inside the method/generator keep resolving this caller.
        const scoped = <T>(step: () => T): T => scope ? scope.run(callIdentity, step) : step();
        // Runs `step` synchronously with this call's identity, then restores
        // whatever identity (another queued action's, or none) was current.
        const withIdentity = <T>(step: () => T): T => {
            const previous = this._actionIdentity, previousSocket = this._cossack_ws_context;
            this._actionIdentity = identity;
            this._cossack_ws_context = clientContext;
            try { return this._withIdentityWindow(() => scoped(step)); }
            finally { this._actionIdentity = previous; this._cossack_ws_context = previousSocket; }
        };
        try {
            const actionClass = getForwardedServerMethodClass(this, action) ?? this.constructor;
            const limit = getRateLimitForAction(actionClass, action);
            if (limit) {
                // Counter ownership is independent of socket/request/child IDs.
                // Siblings of the same class share an action budget. Identity
                // comes from the runtime's authenticated peer, never payload.
                let root: Cossack = this;
                let parent = this.getParentComponent();
                const seen = new Set<CossackElement>();
                while (parent && !seen.has(parent)) {
                    seen.add(parent);
                    // Renderer/UI parents need not be Cossack components.
                    // Keep the canonical route even above an unowned wrapper.
                    if (parent instanceof Cossack && (parent.__cossack_rpcOwner || !root.__cossack_rpcOwner)) root = parent;
                    parent = (parent as unknown as CossackElementInternal).__parent;
                }
                const rateContext = new Proxy(context ?? {} as Context, {
                    get: (target, property) => {
                        if (property === 'get') return (key: string) => key === 'user' ? user : target.get?.(key);
                        if (property === 'env') return context?.env ?? this.env;
                        if (property === 'req' && !target.req) return { header: () => undefined };
                        const value = Reflect.get(target, property, target);
                        return typeof value === 'function' ? value.bind(target) : value;
                    },
                });
                const blocked = await evaluateRateLimit(rateContext,
                    `${JSON.stringify(['crpc', root.__cossack_rpcOwner ?? root.constructor.name, actionClass.name])}:${action}`, limit, cancellation.controller.signal);
                if (blocked) throw new RpcError('COSSACK_RPC_RATE_LIMITED', blocked.message);
                if (cancellation.cancelled) return;
            }
            if (serverMethodUploadLimit(actionClass, action) !== undefined) {
                throw new RpcError('COSSACK_RPC_REQUEST_INVALID', `'${action}' takes a streamed file: call it over HTTP or SSE.`);
            }
            // RT-02: enforce @Server({ input }) before the method runs; a
            // failed contract rejects with client-visible field errors.
            const validatedPayload = await enforceActionInput(
                getForwardedServerMethodClass(this, action) ?? this.constructor, action, payload || [],
                { signal: cancellation.controller.signal });
            await enforceActionAuthorization(actionClass, action, validatedPayload,
                this._actionIdentity.context, cancellation.controller.signal);
            if (cancellation.cancelled) return;
            // Arguments are entirely client-controlled. Identity belongs in the
            // action context, never an appended positional argument that
            // a longer client payload could displace.
            // Inherited prototype actions may not have been auto-bound by the
            // most-derived constructor. Preserve the component receiver here.
            if (import.meta.env?.DEV) development?.invoked();
            const result = await this._withIdentityWindow(() => scoped(() => (actionMethod as any).apply(this, validatedPayload as any[])));
            if (requestId !== undefined && result instanceof Response) {
                if (import.meta.env?.DEV) development?.returned('native');
                await result.body?.cancel().catch(() => {});
                throw new RpcError('COSSACK_RPC_HTTP_RESPONSE_REQUIRED',
                    'Native HTTP responses require an HTTP or SSE action. WebSocket actions must return data.');
            }
            if (requestId !== undefined && result !== null && typeof result === 'object' && Symbol.asyncIterator in result) {
                if (import.meta.env?.DEV) development?.returned('stream');
                const stream = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]();
                iterator = stream;
                cancellation.close = () => { withIdentity(() => { void stream.return?.(undefined)?.catch(() => {}); }); };
                // Streaming semantics: with an async action-identity scope wired
                // (the framework wires AsyncLocalStorage), the stream holds the
                // per-component action queue only until its first `next()` has
                // been invoked, so a long-lived stream cannot block other callers'
                // actions. Every `next()`/`return()` runs inside this call's
                // scope, so `this.user`/`this.c`/@Client calls resolve to the
                // stream caller even after `await`, while other actions resolve
                // their own. Unscoped reads while a detached stream runs throw
                // instead of guessing. Without a wired scope (core used alone),
                // the stream keeps the queue until it ends: identity stays
                // correct, but one stream serializes the component's actions.
                if (!cancellation.cancelled) {
                    let step = withIdentity(() => stream.next());
                    if (scope) {
                        detached = true;
                        this._detachedStreams++;
                        this._actionIdentity = undefined;
                        this._cossack_ws_context = undefined;
                        releaseQueue?.();
                    }
                    while (true) {
                        const next = await step;
                        if (cancellation.cancelled) break;
                        if (next.done) {
                            send({ v: 1, type: 'done', requestId,
                                value: next.value, state: this.getPublicState() });
                            break;
                        }
                        send({ v: 1, type: 'yield', requestId,
                            value: next.value, state: this.getPublicState() });
                        if (cancellation.cancelled) break;
                        step = withIdentity(() => stream.next());
                    }
                }
            } else if (requestId !== undefined && !cancellation.cancelled) {
                if (import.meta.env?.DEV) development?.returned('value');
                send({ v: 1, type: 'done', requestId,
                    value: result, state: this.getPublicState() });
            }
        } catch (e) {
            // Error boundary: log and continue so the runtime doesn't receive an
            // unhandled rejection and so `loading[action]` is always released.
            if (requestId !== undefined && !cancellation.cancelled) {
                const denial = getAuthorizationFailure(e);
                send({ v: 1, type: 'error', requestId,
                    code: denial?.code ?? (isActionValidationError(e) ? e.validationCode : isClientVisibleError(e) ? 'COSSACK_RPC_CLIENT_ERROR'
                        : e instanceof RpcError ? e.code : 'COSSACK_RPC_INTERNAL_ERROR'),
                    fieldErrors: isActionValidationError(e) || e instanceof RpcError ? e.fieldErrors : undefined,
                    message: denial?.message ?? (isClientVisibleError(e) || e instanceof RpcError ? e.message : 'Internal Server Error') });
            }
            // Match the HTTP path's classification: authorization denials,
            // validation and client-visible errors, rate limits and
            // cancellations are expected outcomes, not internal failures.
            const expected = cancellation.cancelled || !!getAuthorizationFailure(e) || isActionValidationError(e)
                || isClientVisibleError(e)
                || (e instanceof RpcError && (e.code === 'COSSACK_RPC_CANCELLED' || e.code === 'COSSACK_RPC_RATE_LIMITED'));
            if (!expected) {
                logRuntimeFailure(failureContext, 'action', 'COSSACK_RPC_INTERNAL_ERROR');
                // The redacted record carries no exception; show it locally.
                if (import.meta.env?.DEV) console.error(`[Cossack] Server action '${this.constructor.name}.${action}' failed:`, e);
            }
        } finally {
            if (iterator) {
                const stream = iterator;
                try { await (detached ? withIdentity(() => stream.return?.(undefined)) : stream.return?.(undefined)); }
                catch { logRuntimeFailure(failureContext, 'action-cleanup', 'COSSACK_RPC_CLEANUP_FAILED'); }
            }
            // A detached stream no longer owns the shared identity slots; a
            // queued action may be using them now.
            if (detached) this._detachedStreams--;
            else {
                this._actionIdentity = undefined;
                this._cossack_ws_context = undefined;
            }
            // Legacy completion signal for callers without a request id. The
            // correlated protocol manages its own call lifecycle.
            if (requestId === undefined) {
                const ws = clientContext as { readyState?: number; send: (d: string) => void };
                // Use the numeric literal (1 === WebSocket.OPEN) rather than the
                // global so this works in the Node adapter where `WebSocket` is
                // imported from 'ws' and may not be a global.
                if (ws && ws.readyState === 1) {
                    ws.send(JSON.stringify({ type: 'action-complete', action }));
                }
            }
        }
    }

    @Client()
    private connectWebSocket() {
        connectWebSocketFn(this);
    }

    @Client()
    private connectSSE() {
        connectSSEFn(this);
    }

    @Client()
    private proxyHttpMethods(serverMethods: { name: string }[]) {
        proxyHttpMethodsFn(this, serverMethods);
    }

    @Client()
    private proxyServerMethods(serverMethods: { name: string, channel: string }[]) {
        proxyServerMethodsFn(this, serverMethods);
    }

    /**
     * Runs every registered task (`@Task` always; `@ServerTask` on the server;
     * `@ClientTask` on the client).
     *
     * When `changedPaths` is omitted (bootstrap mount run, SSR `_render`) all
     * tasks run. When it is provided (state broadcasts, client re-renders) a
     * task with a `track` list runs only if one of its tracked deps matches a
     * changed path (segment-wise prefix either direction — see
     * `matchesTrackedPath`); a task without `track` always runs (legacy
     * behavior).
     *
     * A task may return a cleanup function (React `useEffect` style). The
     * previous cleanup runs before each re-run, and all are drained on
     * `destroy()`.
     */
    /**
     * @returns `true` if the tasks ran, `false` if skipped (another run was in
     *           progress). Callers use the return value to decide whether to
     *           preserve accumulated paths for the in-progress run.
     */
    private async runTasks(changedPaths?: Set<string>, initialTrigger = 'bootstrap'): Promise<boolean> {
        if (this._phase === LifecyclePhase.Destroyed) return true;
        if (this.isRunningTasks) return false;
        this.isRunningTasks = true;
        try {
            // Merged across inheritance once per class, not on every run.
            const allTasks = collectTaskRegistrations(this.constructor, this.isServer);
            // Each task runs under its own cancellation identity. Dependency
            // changes abort the previous signal; owned commits gate reactive
            // writes even when an external operation ignores cancellation. Slow tasks
            // do not block siblings, and cleanup stays ordered per task.
            // A task that does not run allocates nothing. One that does gets
            // its controller and context only when it actually starts.
            let trigger: string | undefined;
            for (const { propertyKey: task, track } of allTasks) {
                if (changedPaths !== undefined && track && track.length > 0 && !tracksChangedPath(track, changedPaths)) continue;
                if (!this.hasMethod(task)) continue;
                trigger ??= changedPaths !== undefined
                    ? `dependency change (${[...changedPaths].map(String).join(', ')})`
                    : initialTrigger;
                // Cancel the previous execution before re-invoking, then run
                // its cleanup (React style, still ordered per task).
                this._taskExecutions.get(task)?.abort();
                this._taskExecutions.delete(task);
                const generation = (this._taskGenerations.get(task) ?? 0) + 1;
                this._taskGenerations.set(task, generation);
                const previousCleanup = this._runTaskCleanup(task, undefined, trigger);
                // Async tasks settle in the background; a rejected task already
                // logged its own diagnostic (never unhandled).
                this._startTask(task, generation, trigger, previousCleanup).catch(ignoreTaskSettlement);
            }
        } finally {
            this.isRunningTasks = false;
        }
        return true;
    }

    /**
     * Start one requested task execution. While the previous cleanup is
     * pending, a newer request or disposal can supersede this one; it then
     * never gets a controller or context, because nothing could observe them.
     */
    private async _startTask(task: string | symbol, generation: number, trigger: string,
        previousCleanup: Promise<void> | undefined): Promise<void> {
        let controller: AbortController | undefined;
        try {
            if (previousCleanup) await previousCleanup;
            // An earlier task in the same run can destroy the component.
            if (this._taskSuperseded(task, generation)) return;
            controller = new AbortController();
            this._taskExecutions.set(task, controller);
            const context = this._createTaskContext(task, controller, trigger);
            const taskMethod = this.getMethod(task);
            const result = (taskMethod as any)(controller.signal, context);
            const resolved = result && typeof result.then === 'function' ? await result : result;
            if (controller.signal.aborted) {
                // An async setup can acquire resources before noticing cancellation.
                if (typeof resolved === 'function') await this._runTaskCleanup(task, resolved,
                    this._phase === LifecyclePhase.Destroyed ? 'disposal after cancelled setup' : `${trigger} (cancelled setup)`);
                return;
            }
            if (typeof resolved === 'function') {
                this._taskCleanups.set(task, resolved as () => unknown);
            }
        } catch (e: any) {
            if (controller ? controller.signal.aborted : this._taskSuperseded(task, generation)) return; // cancelled work stops quietly
            if (this.isServer) logRuntimeFailure(this._failureContext(String(task)), 'task-setup', 'COSSACK_TASK_FAILED');
            else console.error(
                `[Cossack] Task '${String(task)}' on ${this.constructor.name} failed during ${trigger} (${e instanceof TaskCommitError ? 'commit' : 'setup'}):`, e);
        }
        // Keep this identity until rerun/disposal: completed setup
        // can leave subscriptions that still use its signal.
    }

    private _taskSuperseded(task: string | symbol, generation: number): boolean {
        return this._phase === LifecyclePhase.Destroyed || this._taskGenerations.get(task) !== generation;
    }

    private _createTaskContext(task: string | symbol, controller: AbortController, trigger: string): TaskContext {
        const current = () => !controller.signal.aborted && this._phase !== LifecyclePhase.Destroyed &&
            this._taskExecutions.get(task) === controller;
        return Object.freeze({
            signal: controller.signal,
            task,
            component: this.constructor.name,
            trigger,
            get isCurrent() { return current(); },
            commit: (values: Record<string, unknown>) => {
                if (!current()) return false;
                if (!values || typeof values !== 'object' ||
                    (Object.getPrototypeOf(values) !== Object.prototype && Object.getPrototypeOf(values) !== null)) {
                    throw new TaskCommitError('pass a plain object of reactive field values, not a callback or promise.');
                }
                const fields = Reflect.ownKeys(values).map(key => {
                    const descriptor = Object.getOwnPropertyDescriptor(values, key)!;
                    if (typeof key !== 'string' || !this._stateContainer.isInitialized(key)) {
                        throw new TaskCommitError(`"${String(key)}" is not an initialized reactive field on ${this.constructor.name}.`);
                    }
                    if (!('value' in descriptor)) throw new TaskCommitError(`"${key}" must be a data property.`);
                    return [key, descriptor.value] as const;
                });
                for (const [key, value] of fields) {
                    if (!current()) return false;
                    if (!Reflect.set(this, key, value)) throw new TaskCommitError(`"${key}" is not writable.`);
                }
                return current();
            },
        });
    }

    /**
     * Invoke (and drop) the stored cleanup function for a task, if any.
     * Swallows errors so one failing cleanup can't abort sibling tasks.
     */
    private _runTaskCleanup(task: string | symbol, lateCleanup?: () => unknown, trigger = 'disposal'): Promise<void> | undefined {
        const previous = this._taskCleanupPending.get(task);
        const cleanup = lateCleanup ?? this._taskCleanups.get(task);
        if (!cleanup) return previous;
        if (!lateCleanup) this._taskCleanups.delete(task);
        const failureContext = this._failureContext(String(task));
        const report = (error: unknown) => {
            if (this.isServer) logRuntimeFailure(failureContext, 'task-cleanup', 'COSSACK_TASK_CLEANUP_FAILED');
            else console.error(`[Cossack] Task '${String(task)}' on ${this.constructor.name} failed during ${trigger} (cleanup):`, error);
        };
        const invoke = () => {
            try {
                const result = cleanup();
                if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
                    return Promise.resolve(result).then(() => {}, report);
                }
            } catch (e) {
                report(e);
            }
        };
        const pending = previous ? previous.then(invoke) : invoke();
        if (!pending) return;
        this._taskCleanupPending.set(task, pending);
        void pending.finally(() => {
            if (this._taskCleanupPending.get(task) === pending) this._taskCleanupPending.delete(task);
        });
        return pending;
    }

    /**
     * Processes `@On('mount')` and `@On('navigate-complete')` lifecycle event
     * handlers registered via the `@On` decorator.
     *
     * - `'mount'` handlers run immediately (called once during `onMount()`).
     * - `'navigate-complete'` handlers are stored in `_navigateCompleteHandlers`
     *   and replayed every time `onNavigateComplete()` runs.
     *
     * This is a client-only feature; it is a no-op on the server.
     */
    private setupLifecycleEventHandlers() {
        if (this.isServer) return;

        const domEvents = Reflect.getMetadata('cossack:dom-events', this.constructor) || [];
        for (const { eventName, propertyKey } of domEvents) {
            if (eventName === 'mount') {
                if (this.hasMethod(propertyKey)) {
                    try {
                        (this.getMethod(propertyKey) as any).call(this);
                    } catch (e) {
                        console.error(`[Cossack] Error in @On('mount') handler '${String(propertyKey)}':`, e);
                    }
                }
            } else if (eventName === 'navigate-complete') {
                this._navigateCompleteHandlers.push(propertyKey);
            }
        }
    }

    private setupEventListeners() {
        if (this.isServer) return;

        // Helper to attach and track events, with optional throttle/debounce
        const attach = (target: EventTarget, eventName: string, method: Function, options?: { throttle?: number; debounce?: number }) => {
            let handler = method.bind(this);
            if (options?.throttle) {
                handler = createThrottle(handler, options.throttle);
            } else if (options?.debounce) {
                const debounced = createDebounce(handler, options.debounce);
                handler = debounced.fn;
                this.eventCleanupFns.push(debounced.cancel);
            }
            target.addEventListener(eventName, handler as EventListener);
            this.eventCleanupFns.push(() => target.removeEventListener(eventName, handler as EventListener));
        };

        // 1. @On (Component/Container Events)
        // Regular components delegate through their container element. Page and
        // layout components don't have one (their content is composed into the
        // App), so fall back to document-level delegation — a page-level @On
        // handler is expected to observe events across the whole page.
        // component() children have no container; the renderer gives them the
        // comment markers around their output instead. Delegate from the
        // markers' parent and only handle events whose target lies between
        // the markers, so siblings and the rest of the page never trigger it.
        // Same registered symbol as the renderer's COMPONENT_RANGE.
        const rangeKey = Symbol.for('@cossackframework/renderer/component-range');
        const range = this.container ? undefined
            : (this as unknown as Record<symbol, { readonly start: Comment; readonly end: Comment } | undefined>)[rangeKey];
        if (range && typeof document !== 'undefined') {
            const domEvents = Reflect.getMetadata('cossack:dom-events', this.constructor) || [];
            const inRange = (node: unknown): boolean => node instanceof Node
                && (range.start.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
                && (range.end.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
            let cancelled = false;
            this.eventCleanupFns.push(() => { cancelled = true; });
            // Top-level markers sit in the renderer's staging fragment until
            // the current render inserts it; resolve the parent afterwards.
            queueMicrotask(() => {
                if (cancelled) return;
                const parent = range.start.parentNode;
                const target: EventTarget = parent && parent.nodeType !== Node.DOCUMENT_FRAGMENT_NODE ? parent : document;
                for (const { eventName, propertyKey } of domEvents) {
                    if (eventName === 'mount' || eventName === 'navigate-complete') continue;
                    if (!this.hasMethod(propertyKey)) continue;
                    const method = this.getMethod(propertyKey) as Function;
                    attach(target, eventName, function (this: unknown, event: Event) {
                        if (inRange(event.target)) return method.call(this, event);
                    });
                }
            });
        }
        // Bootstrapped pages and layouts without a container still delegate from
        // document. A component() child with neither container nor range (for
        // example rendered outside the renderer) skips @On rather than firing
        // for every unrelated event on the page.
        const onTarget: EventTarget | undefined = range ? undefined : this.container
            || (this._frameworkBootstrapped && typeof document !== 'undefined' ? document : undefined);
        const domEvents = Reflect.getMetadata('cossack:dom-events', this.constructor) || [];
        if (!onTarget && !range) {
            for (const { eventName } of domEvents) {
                if (eventName === 'mount' || eventName === 'navigate-complete') continue;
                if (import.meta.env?.DEV) {
                    console.warn(`[Cossack] @On('${eventName}') on ${this.constructor.name} was not attached: this component has no container or rendered range. Use a template event binding (e.g. @${eventName}=\${...}) on the element instead.`);
                }
            }
        } else if (onTarget) {
            for (const { eventName, propertyKey } of domEvents) {
                // Lifecycle events are handled by setupLifecycleEventHandlers()
                if (eventName === 'mount' || eventName === 'navigate-complete') continue;
                if (this.hasMethod(propertyKey)) {
                    const method = this.getMethod(propertyKey);
                    attach(onTarget, eventName, method as any);
                }
            }
        }

        // 2. @OnDocument
        if (typeof document !== 'undefined') {
            const documentEvents = Reflect.getMetadata('cossack:document-events', this.constructor) || [];
            for (const { eventName, propertyKey, options } of documentEvents) {
                if (this.hasMethod(propertyKey)) {
                    const method = this.getMethod(propertyKey);
                    attach(document, eventName, method as any, options);
                }
            }
        }

        // 3. @OnWindow
        if (typeof window !== 'undefined') {
            const windowEvents = Reflect.getMetadata('cossack:window-events', this.constructor) || [];
            for (const { eventName, propertyKey, options } of windowEvents) {
                if (this.hasMethod(propertyKey)) {
                    const method = this.getMethod(propertyKey);
                    attach(window, eventName, method as any, options);
                }
            }
        }
    }

    /**
     * Wraps methods decorated with `@Debounce(ms)` / `@Throttle(ms)` so any
     * direct call to them is rate-limited. Runs client-only and *after* server
     * method proxies are installed (`bootstrap` runs proxying before
     * `_frameworkMount`), so a `@Server` method gets its RPC *proxy*
     * debounced/throttled — ideal for search-as-you-type hitting the server.
     *
     * Each wrapper closes over its own timer/last-call timestamp, created fresh
     * per instance, so there is no leakage between component instances.
     */
    private setupRateLimitedMethods() {
        if (this.isServer) return;

        const apply = (metaKey: 'cossack:debounce' | 'cossack:throttle', wrap: (fn: Function, ms: number) => Function, kind: string) => {
            const entries: Record<string, number> | undefined = Reflect.getMetadata(metaKey, this.constructor);
            if (!entries) return;
            for (const propertyKey of Object.keys(entries)) {
                const ms = entries[propertyKey];
                if (!this.hasMethod(propertyKey)) {
                    console.warn(
                        `[Cossack] @${kind}(${ms}) is applied to '${propertyKey}' but the method ` +
                        `is not callable on the client. Pair it with @Client, @Shared, @On, or ` +
                        `@Server so the method (or its RPC proxy) is available client-side.`,
                    );
                    continue;
                }
                const bound = (this.getMethod(propertyKey) as any).bind(this);
                this.setProperty(propertyKey, wrap(bound, ms));
            }
        };

        apply('cossack:debounce', (fn, ms) => {
            const debounced = createDebounce(fn, ms);
            this.eventCleanupFns.push(debounced.cancel);
            return debounced.fn;
        }, 'Debounce');
        apply('cossack:throttle', createThrottle, 'Throttle');
    }

    private setupVisibleTasks() {
        if (this.isServer) return;

        const visibleTasks = Reflect.getMetadata('cossack:visible-tasks', this.constructor) || [];
        for (const { propertyKey, options } of visibleTasks) {
            const strategy = options.strategy || 'intersection-observer';

            if (!this.hasMethod(propertyKey)) continue;

            if (strategy === 'document-ready') {
                try {
                    const method = this.getMethod(propertyKey);
                    (method as any).call(this, null, null);
                } catch (e) {
                    console.error(`[Cossack] Error in visible task '${String(propertyKey)}':`, e);
                }
                continue;
            }

            if (strategy === 'intersection-observer') {
                if (!this.container) {
                    // Never observe document-level stand-ins: a nested
                    // component() child has no container of its own.
                    if (import.meta.env?.DEV) {
                        console.warn(`[Cossack] @VisibleTask '${String(propertyKey)}' on ${this.constructor.name} was not set up: the component has no container (nested component() children and pages composed into the App have none). Use strategy 'document-ready' or observe an element from onMount().`);
                    }
                    continue;
                }

                // Collect initial target elements. When a selector is provided we
                // observe every match; otherwise we observe the container itself.
                let initialTargets: Element[] = [];
                if (options.selector) {
                    initialTargets = Array.from(this.container.querySelectorAll(options.selector));
                    if (initialTargets.length === 0) {
                        console.warn(`[Cossack] VisibleTask '${String(propertyKey)}' specifies selector '${options.selector}', but no elements were found in the component container.`);
                        // Fall through: refreshVisibleTasks() may add targets later.
                    }
                } else {
                    initialTargets = this.container ? [this.container] : [];
                }

                const observed = new Set<Element>(initialTargets);

                const observer = new IntersectionObserver((entries) => {
                    for (const entry of entries) {
                        if (!entry.isIntersecting) continue;
                        try {
                            const method = this.getMethod(propertyKey);
                            (method as any).call(this, entry.target, entry);
                        } catch (e) {
                            console.error(`[Cossack] Error in visible task '${String(propertyKey)}':`, e);
                        }
                        // Run once per element: unobserve THIS element only so
                        // selector-matched siblings can still fire independently.
                        observer.unobserve(entry.target);
                        observed.delete(entry.target);
                    }
                }, { threshold: options.threshold || 0 });

                for (const el of initialTargets) {
                    observer.observe(el);
                }

                this._visibleTaskObservers.set(propertyKey, { observer, observed });
            }
        }
    }

    /**
     * Initialize state properties using the unified state container.
     * Sets up reactive getters/setters for all @State, @ClientState,
     * @Store, and @ClientStore properties.
     *
     * @State / @ClientState use a plain reactive setter (reassignment triggers
     * reactivity). @Store / @ClientStore additionally wrap their value in a
     * recursive reactive Proxy (see store.ts) so nested mutations trigger the
     * same broadcast / re-render path at any depth.
     */
    private initializeState(serializedState?: SerializedComponentState) {
        // Nested component() children receive their SSR state here (via the
        // parent's registry) rather than through bootstrap(); hydrate their
        // server$ results too so they neither refetch nor flash `initial`.
        // Client only: on the server, serialized state may come from a client.
        if (!this.isServer && serializedState?.serverResources) this._hydrateServerResources(serializedState.serverResources);
        const { state: stateProperties, store: storeProperties, clientState: clientStateProperties,
            clientStore: clientStoreProperties, keys: allKeys } = collectReactiveMetadata(this.constructor);

        // Determine the state source based on environment. Resolved only when
        // a field still needs initialization: willUpdate() calls this on every
        // update, when every field is normally initialized already.
        let source: Record<string, unknown> | undefined;
        const stateSource = (): Record<string, unknown> => source ??= this.isServer
            ? (serializedState?.public || {})
            : (serializedState?.public || (this._id === 'root' ? this.getInitialStateFromWindow()?.public : undefined) || {});

        for (const key of allKeys) {
            // Skip if this property has already been initialized (to prevent resetting state)
            if (this._stateContainer.isInitialized(key)) {
                continue;
            }

            // Determine the kind of state for this key.
            const isStore = !!storeProperties[key] || clientStoreProperties.has(key);
            const isClientOnly = clientStateProperties.has(key) || clientStoreProperties.has(key);
            const isPublic = !isClientOnly; // @State / @Store are public; @ClientState / @ClientStore are internal

            // Get initial value from state source or from existing property value
            let value = isClientOnly && this._navigationClientDraft?.has(key)
                ? this._navigationClientDraft.get(key) : this.getProperty(key);

            // Auto-bind from flash/old (server-only). `flash`/`old` are set via
            // @State/@Store options; the bound value wins over the class-field
            // initializer, mirroring the manual `old('x') ?? ''` pattern. On the
            // client flashed()/old() return undefined, so the initializer is kept
            // and the SSR-bound value arrives via the hydration overlay below.
            const flashOpt = (stateProperties[key]?.flash ?? storeProperties[key]?.flash) as boolean | string | undefined;
            const oldOpt = flashOpt === undefined
                ? (stateProperties[key]?.old ?? storeProperties[key]?.old) as boolean | string | undefined
                : undefined;
            if (flashOpt !== undefined) {
                const bound = this._resolveFlashBinding(String(key), flashOpt, 'flash');
                if (bound !== undefined) value = bound;
            } else if (oldOpt !== undefined) {
                const bound = this._resolveFlashBinding(String(key), oldOpt, 'old');
                if (bound !== undefined) value = bound;
            }

            // Only sync properties that are NOT client-only
            const hydrated = isClientOnly ? undefined : stateSource()[key];
            if (hydrated !== undefined) {
                if (import.meta.env?.DEV && !this.isServer) {
                    diagnoseHydrationState(value, hydrated, String(key), this.hydrationMetadata);
                }
                value = hydrated;
            }

            // Store the raw value in the appropriate container. Object/array
            // store values are wrapped in a Proxy on read (lazily); primitive
            // store values behave like a plain @State (reassignment triggers
            // reactivity). Coercion is intentionally avoided so primitives
            // (string/number/boolean) keep their real value.
            if (isPublic) {
                this._stateContainer.setPublic(key, value);
            } else {
                this._stateContainer.setInternal(key, value);
            }

            // The reactive trigger shared by the plain setter and the store
            // Proxy. Routes to broadcast (server, public) or requestUpdate
            // (client), honoring the bootstrapping suppression. `path` carries
            // the dotted mutation path for `@Task({ track })` filtering.
            const triggerReactivity = (path?: string) => {
                noteStateWrite(this, key);
                const current = isPublic
                    ? this._stateContainer.getPublic(key)
                    : this._stateContainer.getInternal(key);
                this._applyStateChange(key, current, current, isPublic, path);
            };

            if (isStore) {
                // Helper: only object/array values get a reactive Proxy.
                // Primitives are returned raw so methods like trim()/toFixed()
                // work, and so serialization reflects the real value.
                const readStoreValue = () => {
                    const raw = isPublic
                        ? this._stateContainer.getPublic(key)
                        : this._stateContainer.getInternal(key);
                    // Only plain objects/arrays are wrapped in a reactive Proxy.
                    // Built-ins (Date/Map/Set/RegExp) and class instances are
                    // returned raw — proxying them throws on method calls.
                    if (raw === null || typeof raw !== 'object' || !isPlainObjectOrArray(raw)) {
                        return raw;
                    }
                    // Object/array: return the cached top-level proxy so nested
                    // mutations are reactive. Child proxies (nested objects/
                    // arrays) live in the module-level WeakMap inside store.ts.
                    let cached = this._storeProxies.get(key);
                    if (!cached) {
                        cached = createStoreProxy(
                            raw as Record<PropertyKey, unknown>,
                            key,
                            (_storeKey, path) => triggerReactivity(path),
                        );
                        this._storeProxies.set(key, cached);
                    }
                    return cached;
                };

                Object.defineProperty(this, key, {
                    get: () => readStoreValue(),
                    set: (newValue: any) => {
                        // An assignment counts even when the value is unchanged: a
                        // `send: false` store a method resets must still come back.
                        noteStateWrite(this, key);
                        // Assigning the store's own proxy (or a nested store
                        // proxy) back must store the raw target; otherwise
                        // reads would wrap a proxy in a proxy.
                        newValue = toRawStoreValue(newValue);
                        const oldValue = isPublic
                            ? this._stateContainer.getPublic(key)
                            : this._stateContainer.getInternal(key);

                        if (oldValue !== newValue) {
                            if (isPublic) {
                                this._stateContainer.setPublic(key, newValue);
                            } else {
                                this._stateContainer.setInternal(key, newValue);
                            }
                            // Drop the cached proxy so the next read builds a
                            // fresh proxy tree over the new target (or returns
                            // a raw primitive if newValue is not an object).
                            this._storeProxies.delete(key);

                            triggerReactivity();

                        }
                    },
                    enumerable: true,
                    configurable: true,
                });
            } else {
                // Plain @State / @ClientState reactive getter/setter.
                Object.defineProperty(this, key, {
                    get: () => {
                        const raw = isPublic
                            ? this._stateContainer.getPublic(key)
                            : this._stateContainer.getInternal(key);
                        // DEV diagnostic (RT-04): plain @State is shallow —
                        // assigning re-renders, mutating a nested object in
                        // place does not. Warn once per field when that
                        // happens, naming the component and the fix. Bundlers
                        // replace import.meta.env?.DEV, eliminating this from
                        // production output.
                        if (import.meta.env?.DEV === true && raw !== null && typeof raw === 'object' && isPlainObjectOrArray(raw)) {
                            return this._diagnoseShallowMutation(key, raw as Record<PropertyKey, unknown>, String(key), isClientOnly);
                        }
                        return raw;
                    },
                    set: (newValue: any) => {
                        noteStateWrite(this, key);
                        newValue = this._shallowMutationRaw.get(newValue) ?? newValue;
                        const oldValue = isPublic
                            ? this._stateContainer.getPublic(key)
                            : this._stateContainer.getInternal(key);

                        if (oldValue !== newValue) {
                            // Update the container
                            if (isPublic) {
                                this._stateContainer.setPublic(key, newValue);
                            } else {
                                this._stateContainer.setInternal(key, newValue);
                            }

                            this._applyStateChange(key, oldValue, newValue, isPublic);

                        }
                    },
                    enumerable: true,
                    configurable: true,
                });
            }
        }

        // Setup server method proxies for nested components (client-side only)
        if (!this.isServer) {
            this._setupServerMethodProxies();
        }
    }

    /**
     * DEV-only shallow-mutation diagnostic (RT-04): a transparent Proxy over
     * plain-object/array @State values that warns the first time a nested
     * mutation happens without a re-render trigger, naming the component and
     * field and pointing at the fixes. Warnings fire once per field per
     * instance. Never active in production builds.
     * @internal
     */
    private _shallowMutationWarned = new Set<string>();
    private _shallowMutationProxies = new Map<string, WeakMap<object, object>>();
    private _shallowMutationRaw = new WeakMap<object, object>();
    private _diagnoseShallowMutation<T extends Record<PropertyKey, unknown>>(key: string, raw: T, path = String(key), clientOnly = false): T {
        let proxies = this._shallowMutationProxies.get(key);
        if (!proxies) this._shallowMutationProxies.set(key, proxies = new WeakMap());
        const cache = proxies;
        const cached = cache.get(raw);
        if (cached) return cached as T;
        const component = this;
        const warn = (operation: string, property: PropertyKey) => {
            if (component._shallowMutationWarned.has(key)) return;
            component._shallowMutationWarned.add(key);
            const decorator = clientOnly ? 'ClientState' : 'State';
            const store = clientOnly ? 'ClientStore' : 'Store';
            console.warn(`[Cossack] Nested ${operation} on plain @${decorator} '${String(key)}' of ` +
                `${component.constructor.name} at ${path}.${String(property)} does not re-render. ` +
                `Assign a new value to this.${String(key)} or declare the field with @${store}().`);
        };
        const proxy = new Proxy(raw, {
            // Every read of the state in a render comes through here: text, numbers and
            // proxies already made return before any other work.
            get(target, property, receiver) {
                const value = Reflect.get(target, property, receiver);
                if (value === null || typeof value !== 'object') return value;
                const descriptor = Reflect.getOwnPropertyDescriptor(target, property);
                // Proxy invariants require returning the exact value of frozen properties.
                if (descriptor && !descriptor.configurable && 'value' in descriptor && !descriptor.writable) return value;
                const known = cache.get(value);
                if (known) return known;
                // A copy made through a proxy (`{ ...this.values, title }`) holds the nested
                // proxies: wrapping them again would add a layer on every assignment.
                if (component._shallowMutationRaw.has(value)) return value;
                return isPlainObjectOrArray(value)
                    ? component._diagnoseShallowMutation(key, value as Record<PropertyKey, unknown>, `${path}.${String(property)}`, clientOnly) : value;
            },
            set(target, property, value) {
                value = component._shallowMutationRaw.get(value) ?? value;
                const descriptor = Object.getOwnPropertyDescriptor(target, property);
                const changed = !descriptor || !('value' in descriptor) || !Object.is(descriptor.value, value);
                const result = Reflect.set(target, property, value);
                if (result && changed) warn('mutation', property);
                return result;
            },
            deleteProperty(target, property) {
                const existed = Object.hasOwn(target, property);
                const result = Reflect.deleteProperty(target, property);
                if (result && existed) warn('delete', property);
                return result;
            },
        });
        cache.set(raw, proxy);
        this._shallowMutationRaw.set(proxy, raw);
        return proxy;
    }

    /**
     * Apply a state change through the reactivity pipeline. Shared by the
     * @State/@ClientState setters and the @Store/@ClientStore Proxy triggers.
     *
     * - Public state (@State/@Store) on the server: schedule a broadcast to
     *   connected clients + persistence.
     * - Public state on the client: request a re-render (unless bootstrapping).
     * - Client-only state (@ClientState/@ClientStore): re-render on the client
     *   only (never broadcast).
     *
     * The `oldValue`/`newValue` are forwarded to `requestUpdate` for lifecycle
     * hooks (PropertyValues); for store Proxy triggers they are the same store
     * reference (the nested mutation did not reassign the top-level object).
     */
    private _applyStateChange(
        key: string,
        oldValue: unknown,
        newValue: unknown,
        isPublic: boolean,
        path?: string,
    ): void {
        if (!this.isServer) noteOptimisticWrite(this, key);
        // Record the dotted path for `@Task({ track })` filtering. For nested
        // store mutations `path` is `storeKey.a.b`; for plain state / top-level
        // assignments it falls back to the property key.
        this._dirtyPaths.add(path ?? String(key));
        if (isPublic) {
            if (this.isServer) {
                this._scheduleStateBroadcast(key);
            } else if (!this.isBootstrapping) {
                this.requestUpdate(key, oldValue);
            }
        } else {
            // Client-only state: just trigger re-render on client
            if (!this.isServer && !this.isBootstrapping) {
                this.requestUpdate(key, oldValue);
            }
        }
        // Reference newValue so it is part of the signature for future hooks;
        // currently only forwarded indirectly via the broadcast payload.
        void newValue;
    }

    /**
     * Schedule state broadcast to connected clients.
     * Batches updates and broadcasts them together via microtask.
     */
    private _scheduleStateBroadcast(changedKey: string) {
        this.dirtyProperties.add(changedKey);
        if (!this.broadcastScheduled) {
            this.broadcastScheduled = true;
            queueMicrotask(() => { void this._flushStateBroadcast(); });
        }
    }

    /**
     * Deliver the batched state change. Any failure (a throwing task, a socket
     * `send` throwing inside `broadcastState`, a rejected storage put) is
     * logged as a delivery failure and never wedges the component: the batch
     * flag is always released so the next state change broadcasts again.
     */
    private async _flushStateBroadcast(): Promise<void> {
        let snapshotTaken = false;
        let persisted: Promise<void> | undefined;
        try {
            // Snapshot so async tasks don't observe paths added during the
            // run, and clear so the next cycle starts fresh. If runTasks
            // early-returns (isRunningTasks), the snapshot is unused but
            // _dirtyPaths was already cleared — so re-add the paths to keep
            // them visible to the in-progress run.
            const paths = new Set(this._dirtyPaths);
            this._dirtyPaths.clear();
            const ran = await this.runTasks(paths);
            if (!ran) {
                // Another run was in progress; preserve these paths for it.
                for (const p of paths) this._dirtyPaths.add(p);
            }
            const partialState: Record<string, any> = {};
            for (const key of this.dirtyProperties) {
                partialState[key] = this._stateContainer.getPublic(key);
            }
            // Release the batch before delivery: writes made by delivery or
            // while persistence is pending schedule their own broadcast.
            this.dirtyProperties.clear();
            this.broadcastScheduled = false;
            snapshotTaken = true;

            this._runtime?.broadcastState(partialState);
            persisted = this._runtime?.persistState();
        } catch {
            logRuntimeFailure(this._failureContext(), 'delivery');
        } finally {
            // Keep undelivered keys dirty so the next change re-sends them.
            if (!snapshotTaken) this.broadcastScheduled = false;
        }
        if (!persisted) return;
        try {
            await persisted;
        } catch {
            logRuntimeFailure(this._failureContext(), 'delivery');
        }
    }

    private _setupServerMethodProxies() {
        setupServerMethodProxiesFn(this);
    }

    @Server()
    private proxyClientMethods() {
        const clientMethods = Reflect.getMetadata('cossack:client-methods', this.constructor) || {};
        for (const key in clientMethods) {
            if (isSharedMethod(this.constructor, key)) continue;
            if (!this.hasMethod(key)) continue;

            this.setProperty(key, (...args: any[]) => {
                if (!this.isServer) {
                    console.warn(`[Cossack] Client method '${String(key)}' cannot be called from the client.`);
                    return;
                }
                // The socket slot has the same ambiguity as this.user while a
                // detached stream runs; never deliver to another caller's socket.
                const scoped = this._scopedIdentity();
                if (!scoped) this._assertUnambiguousIdentity(`${String(key)}()`);
                const socket = scoped ? scoped.socket : this._cossack_ws_context;
                if (!socket) {
                    console.warn(`[Cossack] Client method '${String(key)}' was called from a non-WebSocket context and could not be sent.`);
                    return;
                }
                this._runtime?.sendClientAction(socket, key, args);
            });
        }
    }

    @Server()
    private validateChannels() {
        const pageOptions = Reflect.getMetadata('page:options', this.constructor);
        const definedChannels = new Set(pageOptions?.channels || ['global']);
        if (!definedChannels.has('global')) {
            definedChannels.add('global');
        }

        const { state, store } = collectReactiveMetadata(this.constructor);
        const stateProperties = { ...state, ...store };
        for (const prop in stateProperties) {
            const channel = stateProperties[prop].channel || 'global';
            if (!definedChannels.has(channel)) {
                throw new Error(`[Cossack] State property '${prop}' uses channel '${channel}', which is not defined in the @Page decorator for ${this.constructor.name}.`);
            }
        }

        const serverMethods = collectServerMethodMetadata(this.constructor);
        for (const method in serverMethods) {
            const channel = serverMethods[method].channel || 'global';
            if (!definedChannels.has(channel)) {
                throw new Error(`[Cossack] Server method '${method}' uses channel '${channel}', which is not defined in the @Page decorator for ${this.constructor.name}.`);
            }
        }
    }

    // ========== Validation Methods ==========

    public getError(propertyName: string): string | undefined {
        return getErrorFn(this, propertyName);
    }

    public hasError(propertyName: string): boolean {
        return hasErrorFn(this, propertyName);
    }

    public async validateProperty(propertyName: string, trigger?: 'input' | 'blur' | 'submit'): Promise<boolean> {
        return validatePropertyFn(this, propertyName, trigger);
    }

    public async validateAll(trigger?: 'input' | 'blur' | 'submit'): Promise<boolean> {
        return validateAllFn(this, trigger);
    }

    public clearErrors(): void {
        clearErrorsFn(this);
    }

    private clearValidationError(propertyName: string): void {
        clearValidationErrorFn(this, propertyName);
    }

    private setValidationError(propertyName: string, message: string): void {
        setValidationErrorFn(this, propertyName, message);
    }

    private getValidationErrorProperty(): string {
        return getValidationErrorPropertyFn(this);
    }

    public render(): TemplateResult | null { return null; }
    public async get(): Promise<any> {}
    public async init(): Promise<any> {}

    public head(context: HeadContext): HeadValue {
        return {};
    }

    // Overriding CossackElement updated to handle head updates
    updated(changedProperties: Map<string | number | symbol, unknown>) {
        super.updated(changedProperties);
        // The framework replaces updateHead on the App, active layouts, and
        // current page with a callback that composes the entire head stack.
        // Renderer-created child components retain the prototype method and
        // must not replace the document head with their own empty head().
        if (!this.isServer && this.updateHead !== Cossack.prototype.updateHead) {
            this.updateHead();
        }
    }

    @Client()
    public updateHead() {
        // NOTE: In a multi-layout scenario on the client, we need access to the whole stack
        // to correctly re-run header merging. For now, we'll keep it simple as most head
        // updates are page-specific. Complex layout-based head updates might need the App instance.
        const emptyCtx: HeadContext = { title: '', description: '', image: '', meta: [], links: [], scripts: [], tags: [] };
        // Mark the head window so a @Server method invoked from head() is caught
        // (same footgun as render(): a server call returns a Promise the head
        // machinery would stringify as "[object Promise]"). See `_render`.
        enterRender();
        let value: HeadValue;
        try {
            value = this.head(emptyCtx);
        } finally {
            exitRender();
        }
        const tags = Cossack.mergeHead(emptyCtx, value);
        const serialized = JSON.stringify(tags);
        if (serialized === this._lastHeadTags) return;
        this._lastHeadTags = serialized;
        Cossack.applyHeadTags(tags);
    }

    public _getWrappedTemplate(): TemplateResult | null {
        // Direct SSR/layout composition must use the same child IDs as a
        // standalone RPC render, including repeated resource render passes.
        this.resetRenderState();
        // Mark the render window around every render()/loadingTemplate()
        // invocation. `_getWrappedTemplate` is the single chokepoint used by
        // `_render()` and `performUpdate()` (this package) AND by the framework's
        // direct composition calls (router.ts / ssg-renderer.ts / client app.ts),
        // so guarding here covers all paths uniformly. A @Server method invoked
        // from render()/loadingTemplate() returns a Promise the synchronous
        // renderer would stringify as "[object Promise]"; the client stubs call
        // `__cossackAssertNotRendering` which throws in dev / warns in prod.
        enterRender();
        const pushedForDirectComposition = instanceStack[instanceStack.length - 1] !== this;
        if (pushedForDirectComposition) pushCurrentInstance(this);
        try {
            // Special case: check if we should render a loading UI instead of standard output
            let output: unknown;
            if (this.loading.init && this.hasMethod('loadingTemplate')) {
                const method = this.getMethod('loadingTemplate');
                output = (method as any)();
            } else {
                output = this.render();
            }
            // Keep the internal contract honest even for JavaScript consumers
            // or methods explicitly typed as `any`: ownership, scoped-style
            // finalization, and devtools wrapping should always receive either
            // a TemplateResult or null.
            let template = output == null
                ? null
                : isTemplateResult(output) ? output : html`${output}`;
            attachTemplateOwner(template, this);

            // Exclude source-marker handling from production, even when an
            // application class happens to retain development metadata.
            const source = import.meta.env?.DEV ? (this.constructor as any).__source : undefined;
            if (template && source) {
                const Ctor = this.constructor as any;
                if (!Ctor.__devStrings) {
                    const marker = JSON.stringify(source);
                    // Create a stable TemplateStringsArray with the marker embedded
                    // We use manual construction to avoid interpolation issues with comments
                    // and to ensure stable references for the renderer.
                    const strings = [`<!--cossack-start:${marker}-->`, `<!--cossack-end:${marker}-->`];
                    (strings as any).raw = strings;
                    Ctor.__devStrings = strings;
                }

                // Wrap the template. The new template has 1 value (the original template).
            // The strings array has 2 parts (start marker, end marker).
            template = new TemplateResult(Ctor.__devStrings, [template]);
        }
        const finalize = (this as any)._finalizeRenderOutput;
        return (typeof finalize === 'function' ? finalize.call(this, template) : template) as TemplateResult | null;
        } finally {
            if (pushedForDirectComposition && instanceStack[instanceStack.length - 1] === this) {
                popCurrentInstance();
            }
            exitRender();
        }
    }

    @Client()
    public async _checkPreventNavigation(): Promise<boolean> {
        const method = Reflect.getMetadata('cossack:prevent-navigation', this.constructor);
        if (method && this.hasMethod(method)) {
            const methodFn = this.getMethod(method);
            // Call with proper 'this' context - method returns true to PREVENT navigation
            return await (methodFn as any).call(this);
        }
        return false;
    }

    @Client()
    public confirmNavigation(allow: boolean) {
        if (allow && this._pendingNavigation) {
            const nav = this._pendingNavigation;
            this._pendingNavigation = null;
            nav();
        } else {
            this._pendingNavigation = null;
            this.requestUpdate();
        }
    }

    /** @internal Reconstruct deterministic RPC child targets without unrelated resource I/O. */
    public __renderRpcTarget(): string {
        rpcReconstructionDepth++;
        try { return this._render(); }
        finally { rpcReconstructionDepth--; }
    }

    public _render(): string {
        if (!this.isServer && !this.skipRenderTasks) {
            this.runTasks(undefined, 'render');
        }

        pushCurrentInstance(this);
        this.resetRenderState();

        // `_getWrappedTemplate` self-guards the render window (so that direct
        // framework callers — router/ssg-renderer/client app — are covered too,
        // not just `_render`/`performUpdate`), so no enterRender/exitRender wrap
        // is needed here.
        const template = this._getWrappedTemplate();

        let res = '';
        if (template) {
            if (this.isServer) {
                // Emit hydratable SSR (node positions wrapped in marker
                // comments) so the client can hydrate the existing DOM in
                // place instead of wiping and rebuilding it. Controlled by a
                // static flag so non-hydrating SSR contexts can opt out.
                const ssrOpts = Cossack.SSR_HYDRATABLE ? { hydrate: true } : {};
                if (isTemplateResult(template)) {
                    res = renderToString(template, ssrOpts);
                } else {
                    res = renderToString(html`${template}`, ssrOpts);
                }
            }
        }

        popCurrentInstance();
        return res;
    }

    public getInitialHtml(): string {
        return this._render();
    }
    
    /**
     * The renderer's `requestUpdate()` joins the in-flight update promise, so a
     * write from `updated()`, a controller's `hostUpdated()`, or a nested
     * child's `onMount()` during the parent commit would otherwise be dropped.
     * Mark a re-run instead; `_performOwnedUpdate` chains it.
     */
    public override requestUpdate(name?: string, oldValue?: unknown) {
        if (this._updateCommitting) this._updateRerunRequested = true;
        return super.requestUpdate(name, oldValue);
    }

    // Override performUpdate to wrap template with devtools markers for client-side rendering
    protected async performUpdate() {
        return this._performOwnedUpdate(() => true, false);
    }

    /** @internal Render a navigation without joining a stale application update promise. */
    public _frameworkRenderNavigation(isCurrent: () => boolean): Promise<boolean> {
        return this._performOwnedUpdate(isCurrent, true);
    }

    private async _performOwnedUpdate(isCurrent: () => boolean, propagateError: boolean) {
        const active = () => isCurrent() && !this.isInPhase(LifecyclePhase.Destroyed);
        if (!isCurrent()) return false;
        // Skip if component is destroyed
        if (this._phase === LifecyclePhase.Destroyed) {
            return false;
        }

        await Promise.resolve();

        // Check again after async boundary (component may have been destroyed during await)
        // Use type assertion to avoid TS narrowing issue
        if ((this._phase as LifecyclePhase) === LifecyclePhase.Destroyed || !isCurrent()) {
            return false;
        }

        const elementInternal = this.getElementInternal();
        const pendingUpdate = elementInternal.__updatePromise;
        let shouldUpdate = false;
        let reruns = 0;
        try {
            for (;;) {
                this._updateRerunRequested = false;
                if (this._performOwnedUpdatePass(isCurrent, propagateError)) shouldUpdate = true;
                if (!this._updateRerunRequested || !active()) break;
                if (++reruns > MAX_UPDATE_RERUNS) {
                    if (import.meta.env?.DEV) {
                        console.warn(`[Cossack] ${this.constructor.name} kept requesting a re-render while updating; stopped after ${MAX_UPDATE_RERUNS} re-renders in one update. A state write in updated(), a controller hostUpdated(), or a child onMount() probably changes state on every render.`);
                    }
                    break;
                }
                // Let synchronous follow-up writes batch into the re-run. The
                // original update promise stays installed so callers awaiting
                // `requestUpdate()` observe the final commit.
                await Promise.resolve();
                if (!active()) break;
            }
        } finally {
            this._updateRerunRequested = false;
            if (elementInternal.__updatePromise === pendingUpdate) {
                elementInternal.__changedProperties = new Map();
                elementInternal.__updatePromise = null;
            }
        }
        return shouldUpdate;
    }

    /** One synchronous willUpdate → render → commit → updated pass. */
    private _performOwnedUpdatePass(isCurrent: () => boolean, propagateError: boolean): boolean {
        const active = () => isCurrent() && !this.isInPhase(LifecyclePhase.Destroyed);
        const failureContext = this.isServer ? this._failureContext() : undefined;
        let shouldUpdate = false;
        const elementInternal = this.getElementInternal();
        const changedProperties = elementInternal.__changedProperties;
        const controllers = elementInternal.__controllers;
        try {
            shouldUpdate = this.shouldUpdate(changedProperties);
            if (shouldUpdate) {
                // Controller hostUpdate
                controllers.forEach((c: any) => { if (active()) c.hostUpdate?.(); });
                if (!active()) return false;

                // Run @Task methods before willUpdate/render. On the server,
                // tasks run during `bootstrap()` and state broadcasts. On the
                // client, `_render()` also calls `runTasks()` — this block
                // ensures the same happens during client-side prop-driven
                // re-renders via `performUpdate()`. Without it, tasks only fire
                // on mount and on the component's own @State broadcasts, never
                // on a prop change (e.g. a Modal reacting to an `open` prop).
                if (!this.skipRenderTasks) {
                    // Snapshot so tasks (some async) see a stable view; clear
                    // so the next render cycle starts fresh. If runTasks is
                    // already in progress (early-returns), re-add the paths so
                    // the in-progress run observes them instead of dropping them.
                    const paths = new Set(this._dirtyPaths);
                    this._dirtyPaths.clear();
                    void this.runTasks(paths).then(ran => {
                        if (!ran) for (const p of paths) this._dirtyPaths.add(p);
                    });
                }

                if (!active()) return false;
                this.willUpdate(changedProperties);
                if (!isCurrent() || this.isInPhase(LifecyclePhase.Destroyed)) return false;

                // Writes from here on (render commit, nested child mounts,
                // updated(), hostUpdated()) are not reflected in this pass:
                // collect them in a fresh map and request a re-run.
                elementInternal.__changedProperties = new Map();
                this._updateCommitting = true;
                this.resetRenderState();
                pushCurrentInstance(this);

                // `_getWrappedTemplate` self-guards the render window (see `_render`).
                const template = this._getWrappedTemplate();

                if (!isCurrent() || this.isInPhase(LifecyclePhase.Destroyed)) {
                    popCurrentInstance();
                    return false;
                }
                elementInternal.__notifyListeners(template);

                popCurrentInstance();

                if (!active()) return false;
                this.updated(changedProperties);

                // Controller hostUpdated
                controllers.forEach((c: any) => { if (active()) c.hostUpdated?.(); });
            }
        } catch (e) {
            if (instanceStack[instanceStack.length - 1] === this) {
                popCurrentInstance();
            }
            if (propagateError) throw e;
            if (failureContext) logRuntimeFailure(failureContext, 'dispatch', 'COSSACK_RUNTIME_FAILED');
            else console.error('Error during update:', e);
        } finally {
            this._updateCommitting = false;
        }
        return shouldUpdate;
    }

    // ========== Lifecycle hooks ==========
    //
    // These are user-facing hooks. The base implementations are intentionally
    // empty — the framework runs its own lifecycle setup (@VisibleTask observers,
    // event listeners, @On('mount') / @On('navigate-complete') handlers) via
    // _frameworkMount() and _frameworkNavigateComplete(), which are called by
    // the framework at the appropriate times. Override these hooks freely;
    // no super call is needed.

    /**
     * Called once after the component's first client render. Override to
     * initialize client-only state, start timers, or kick off side effects.
     * No need to call `super.onMount()`.
     */
    public onMount(): void {}

    /**
     * Called immediately before the component is destroyed. Override to
     * release resources, close connections, or cancel timers. No need to
     * call `super.onCleanup()`.
     */
    public onCleanup(): void {}

    /**
     * Called after every SPA navigation completes on the App, active layouts,
     * and current page. Override to react to route changes in persistent
     * layouts without wiring document-level navigation events. No need to
     * call `super.onNavigateComplete()`.
     */
    public onNavigateComplete(pathname: string): void {}

    /**
     * @internal Called by the framework during bootstrap and client init.
     * Runs the internal lifecycle setup (visible-task observers, @On('mount')
     * handlers, DOM event listeners), then calls the user's `onMount()` hook.
     */
    public _frameworkMount(): void {
        this.setupVisibleTasks();
        this.setupLifecycleEventHandlers();
        this.setupEventListeners();
        this.setupRateLimitedMethods();
        this.onMount();
    }

    /**
     * @internal Called by the framework after SPA navigation. Refreshes
     * visible-task observers, fires @On('navigate-complete') handlers, then
     * calls the user's `onNavigateComplete()` hook.
     */
    public _frameworkNavigateComplete(pathname: string): void {
        this.refreshVisibleTasks();
        for (const propertyKey of this._navigateCompleteHandlers) {
            const key = String(propertyKey);
            if (this.hasMethod(key)) {
                try {
                    (this.getMethod(key) as any).call(this, pathname);
                } catch (e) {
                    console.error(`[Cossack] Error in @On('navigate-complete') handler '${String(propertyKey)}':`, e);
                }
            }
        }
        this.onNavigateComplete(pathname);
    }

    private refreshVisibleTasks() {
        const visibleTasks = Reflect.getMetadata('cossack:visible-tasks', this.constructor) || [];
        for (const { propertyKey, options } of visibleTasks) {
            const observerInfo = this._visibleTaskObservers?.get(propertyKey);
            if (!observerInfo) continue;
            const { observer, observed } = observerInfo;
            const selector = options.selector;
            if (!selector || !this.container) continue;
            const elements = Array.from(this.container.querySelectorAll(selector));
            for (const el of elements) {
                if (!observed.has(el as Element)) {
                    observer.observe(el as Element);
                    (observed as Set<Element>).add(el as Element);
                }
            }
        }
    }

    public static _onNavigate?: (url: string, options?: NavigateOptions) => Promise<NavigateResult>;

    /** @internal The framework owns pending query intent alongside navigation. */
    public static _onUpdateUrlState?: (
        sourceUrl: string, build: (current: string) => string,
        isCurrent: () => boolean, options?: NavigateOptions,
    ) => Promise<NavigateResult>;

    /** Merge a typed patch with the latest pending query intent, then navigate. */
    @Client()
    public updateUrlState<S extends Record<string, UrlCodec<UrlValue>>, P extends UrlStatePatch<S>>(
        definition: UrlStateDefinition<S>, patch: ExactUrlStatePatch<S, P>, options?: NavigateOptions,
    ): Promise<NavigateResult> {
        const current = () => this._phase !== LifecyclePhase.Destroyed;
        const sourceUrl = this.c?.req.url;
        if (!current() || typeof sourceUrl !== 'string' || !Cossack._onUpdateUrlState) {
            return Promise.resolve({ outcome: 'failed', url: sourceUrl ?? '',
                error: new Error('[Cossack] URL state updates require an active browser navigation owner.') });
        }
        return Cossack._onUpdateUrlState(sourceUrl, base => definition.url(base, patch), current, options);
    }

    /** Await the SPA navigation outcome on the client. */
    @Client()
    public navigate(url: string, options?: NavigateOptions): Promise<NavigateResult> {
        if (!Cossack._onNavigate) return Promise.resolve({ outcome: 'failed', url,
            error: new Error('[Cossack] Client navigation is not initialized.') });
        return Cossack._onNavigate(url, options);
    }

    /**
     * When true (default), server-side rendering emits hydratable marker
     * comments around dynamic node positions so the client can hydrate the
     * existing DOM in place. Set to false for SSR contexts that do not pair
     * with client hydration (e.g. rendering to a string for email/API output).
     */
    public static SSR_HYDRATABLE = true;

    public redirect(url: string, status?: RedirectStatusCode): Response | void;
    public redirect(url: string, options: {
        status?: RedirectStatusCode;
        types?: string[];
        scroll?: NavigateOptions['scroll'];
    }): Response | void;
    // Redirect is intentionally universal: server actions return an HTTP
    // redirect, while client handlers delegate to the SPA router. Marking it
    // @Server caused client bootstrap to replace this implementation with an
    // RPC proxy, turning local navigation into a /crpc call + full reload.
    @Shared()
    public redirect(
        url: string,
        statusOrOptions: RedirectStatusCode | {
            status?: RedirectStatusCode;
            types?: string[];
            scroll?: NavigateOptions['scroll'];
        } = 302,
    ): Response | void {
        if (!this.isServer) {
            const opts = typeof statusOrOptions === 'object' ? statusOrOptions : {};
            if (Cossack._onNavigate) {
                // _onNavigate (the SPA entry) performs the navigation AND the
                // history.pushState on success. Pushing state here too would
                // create two history entries per redirect (Back needed twice).
                const options: NavigateOptions = {
                    types: opts.types,
                    scroll: opts.scroll,
                };
                Cossack._onNavigate(
                    url,
                    options.types || options.scroll ? options : undefined,
                );
            } else {
                window.location.href = url;
            }
            return;
        }
        const status = typeof statusOrOptions === 'object' ? (statusOrOptions.status ?? 302) : statusOrOptions;
        // Return the Response so API/HTTP handlers (createApiHandler) propagate
        // the redirect. The CRPC path also reads c.res.headers Location.
        return this.c.redirect(url, status);
    }

    /**
     * Redirect back to the previous page (the request's `Referer`), with an
     * optional fallback if there is no same-origin referer. Pairs naturally with `flash()`
     * for the POST→redirect→GET pattern:
     *
     *   async post() {
     *     flash('success', 'Saved!');
     *     return this.back('/forms');   // must `return` to propagate the redirect
     *   }
     *
     * Returns the redirect Response on the server (like `redirect()`); performs
     * client-side `history.back()` on the client, falling back to the URL.
     */
    public back(fallback = '/'): Response | void {
        if (!this.isServer) {
            if (typeof history !== 'undefined' && history.length > 1) {
                history.back();
                return;
            }
            return this.redirect(fallback);
        }
        // Referer is client-controlled: only follow it within this origin.
        const referer = this.c.req.header('referer');
        let target = fallback;
        if (referer) {
            try { if (new URL(referer).origin === new URL(this.c.req.url).origin) target = referer; }
            catch { /* Malformed or relative referer: use the fallback. */ }
        }
        return this.c.redirect(target, 302);
    }

    /**
     * Wrap a DOM-mutating callback in a same-route View Transition.
     *
     * Use this to animate state changes that don't involve a navigation —
     * tab switches, list reordering, expanding a panel, etc. On the server,
     * or when the browser lacks View Transitions support, the callback runs
     * directly with no transition.
     *
     * `types` correspond to `::view-transition-group(.<type>)` CSS selectors
     * and let authors apply different animations per call site.
     *
     * The returned promise resolves with the callback's result once the
     * transition's snapshot is ready (i.e. after the reactive re-render
     * triggered by the callback has committed). If the browser skips the
     * transition (e.g. a subsequent transition supersedes it), the promise
     * still resolves with the callback's result.
     */
    public async startViewTransition<T>(
        callback: () => T | Promise<T>,
        types?: string[],
    ): Promise<T | void> {
        if (this.isServer || !supportsViewTransitions()) {
            return await callback();
        }
        let result: T | undefined;
        const update = async () => {
            result = await callback();
            // Ensure the reactive re-render commits before the browser
            // snapshots the new state.
            await this.requestUpdate();
        };
        // The object form is only understood by engines with types support;
        // older engines (Chrome < 125, Safari 18) never run its update.
        const transition = types?.length && supportsViewTransitionTypes()
            ? (document as any).startViewTransition({ update, types })
            : (document as any).startViewTransition(update);
        // A superseding transition may reject `ready` even though its DOM
        // update still completes. Observe the animation promises to prevent
        // unhandled rejections, and await the standard DOM-update promise.
        void transition.ready.catch(() => {});
        void transition.finished.catch(() => {});
        await transition.updateCallbackDone;
        return result;
    }

    public broadcastEvent(eventName: string, ...payload: any[]) {
        if (!this.isServer) {
            console.warn('[Cossack] broadcastEvent() can only be called on the server.');
            return;
        }
        this._runtime?.broadcastEvent(eventName, payload);
    }

    /**
     * Serialize the component's state for transmission between server and client.
     * Returns a unified SerializedComponentState containing public state, metadata, and children.
     * It never contains the user: the page hydration payload carries the
     * browser-visible user once, at its root (`SerializedComponentState.user`).
     */
    public getInitialState(): SerializedComponentState {
        const ambient = this._ambientContext() as Context | undefined;
        const params = ambient?.req.param() || {};
        const requestUrl = ambient?.req.url;
        const destination = typeof requestUrl === 'string' ? new URL(requestUrl, 'https://cossack.invalid') : undefined;
        const boundary = this.isServer ? this.boundary : this._cossack_boundary;

        // Build the serialized state object
        const serializedState: SerializedComponentState = {
            public: this._readPublicState('initial state'),
            metadata: {
                componentId: this.constructor.name,
                pathname: ambient?.req.path,
                url: destination ? destination.pathname + destination.search : undefined,
                params,
                ...(boundary ? { boundary } : {}),
            },
        };
        if (this._ownsServiceScope) {
            serializedState.services = this._serviceScope?.serializeOwnedState();
        }
        if (this._serverResources.size) {
            serializedState.serverResources = Object.fromEntries(
                [...this._serverResources].filter(([, entry]) => entry.resolved).map(([name, entry]) => [name, { argsKey: entry.argsKey, value: entry.value }]),
            );
        }

        // Note: serverMethods is no longer included in serialized state for security.
        // Client-side proxies are set up using Reflect metadata directly in _setupServerMethodProxies.

        const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', this.constructor);
        if (pageOptions?.transport === 'http' || pageOptions?.transport === 'sse') {
            return serializedState;
        }

        // Add nested children states
        const childrenState: Record<string, SerializedComponentState> = {};
        for (const [id, comp] of this.activeComponents) {
            childrenState[id] = comp.getInitialState();
        }
        serializedState.children = childrenState;

        return serializedState;
    }

    /**
     * Get only the public state (for HTTP transport state sync).
     * This is a simple accessor that returns the public state from the container.
     */
    public getPublicState(): Record<string, unknown> {
        return this._readPublicState('public state');
    }

    private _stateSerializationWarned = new Map<string, string>();
    private _readPublicState(boundary: string): Record<string, unknown> {
        const state = this._stateContainer.getPublicState();
        if (import.meta.env?.DEV === true) {
            for (const [field, value] of Object.entries(state)) {
                const issue = describeUnsupportedStateValue(value, `state.${field}`);
                if (!issue) { this._stateSerializationWarned.delete(field); continue; }
                if (this._stateSerializationWarned.get(field) === issue) continue;
                this._stateSerializationWarned.set(field, issue);
                console.warn(`[Cossack] Unsupported public state on ${this.constructor.name} field '${field}' ` +
                    `during ${boundary}: ${issue}. Use JSON-compatible data, or keep browser-owned values in @ClientState/@ClientStore.`);
            }
        }
        return state;
    }


    /**
     * Realtime connection status for this component (client side): the SSE
     * subscription state and the component's one WebSocket connection. Values
     * update on connect, failure, reconnect, delivery, and snapshot
     * resynchronization; renders can read `this.realtime.sse.state` or
     * `this.realtime.websocket.state` directly.
     */
    public get realtime(): RealtimeStatusRecord {
        return realtimeStatus(this);
    }

    public destroy() {
        if (this._phase === LifecyclePhase.Destroyed) return;
        const failureContext = this._failureContext();
        // Transition to Destroyed phase from any phase except already Destroyed
        this._transitionToPhase(LifecyclePhase.Destroyed, [
            LifecyclePhase.Creating,
            LifecyclePhase.Bootstrapping,
            LifecyclePhase.Mounted,
            LifecyclePhase.Updating
        ]);

        // Revoke task ownership before any application/descendant cleanup runs.
        this._navigationClientDraft = undefined;
        for (const controller of this._taskExecutions.values()) controller.abort();
        this._taskExecutions.clear();

        const errors: unknown[] = [];
        const pending: Promise<void>[] = [];
        const release = (cleanup: () => unknown) => {
            try {
                const result = cleanup();
                if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
                    pending.push(Promise.resolve(result).then(() => {}, error => { errors.push(error); }));
                }
            } catch (error) { errors.push(error); }
        };
        // Drain descendants and each independent cleanup even when a user
        // hook fails. Publish the completion so server renders can await it.
        for (const child of new Set([...this._retiredServerComponents, ...this.activeComponents.values()])) {
            release(() => child.destroyAsync());
        }
        this._retiredServerComponents.clear();
        this.activeComponents.clear();
        release(() => this.onCleanup());
        for (const cleanup of this._serviceInjectionCleanups.values()) release(cleanup);
        this._serviceInjectionCleanups.clear();
        // Drain task cleanup functions (React `useEffect` style). Runs on
        // both server and client since tasks themselves run on both.
        for (const taskKey of [...this._taskCleanups.keys()]) {
            release(() => this._runTaskCleanup(taskKey));
        }
        this._taskCleanups.clear();
        for (const cleanup of this._taskCleanupPending.values()) release(() => cleanup);
        if (!this.isServer) {
            release(() => disconnectWebSocket(this));

            release(() => disconnectSSE(this));

            // Disconnect @VisibleTask IntersectionObservers — otherwise they
            // retain references to the destroyed component and keep firing
            // callbacks that mutate destroyed state.
            this._visibleTaskObservers.forEach(({ observer }) => release(() => observer.disconnect()));
            this._visibleTaskObservers.clear();

            // Clean up event listeners
            this.eventCleanupFns.forEach(cleanup => release(cleanup));
            this.eventCleanupFns = [];

            // Drop cached store proxies so their raw targets (and the
            // component's state) can be GC'd once the component is gone.
            this._storeProxies.clear();
        }
        if (this._ownsServiceScope || this._serviceScopeLifetime) {
            const scope = this._serviceScopeLifetime ?? this._serviceScope;
            // Keep request facilities available until asynchronous
            // component/descendant hooks have finished using services.
            const facilities = this._navigationScopeRemoval ? [...pending, this._navigationScopeRemoval] : pending;
            release(() => facilities.length
                ? Promise.all(facilities).then(() => scope?.disposeAsync())
                : scope?.disposeAsync());
            this._ownsServiceScope = false;
            this._serviceScopeLifetime = undefined;
        }
        this._serverResources.clear();
        this._resourceReconciliations = new WeakMap();
        const syncErrors = errors.slice();
        this._cleanupCompletion = Promise.all(pending).then(() => errors);
        // Synchronous callers cannot await hooks; observe rejected hooks here.
        void this._cleanupCompletion.then(allErrors => {
            for (const error of allErrors.slice(syncErrors.length)) {
                if (this.isServer) logRuntimeFailure(failureContext, 'component-cleanup', 'COSSACK_COMPONENT_CLEANUP_FAILED');
                else console.error(`[Cossack] Error cleaning up ${this.constructor.name}:`, error);
            }
        });
        if (syncErrors.length) throw new AggregateError(syncErrors, `[Cossack] Failed to clean up ${this.constructor.name}.`);
    }

    /** Destroy once and wait for component, descendant, and scoped-service hooks. */
    public async destroyAsync(): Promise<void> {
        try { this.destroy(); } catch (error) {
            if (!this._cleanupCompletion) throw error;
        }
        const errors = await this._cleanupCompletion;
        if (errors?.length) throw new AggregateError(errors, `[Cossack] Failed to clean up ${this.constructor.name}.`);
    }
}
