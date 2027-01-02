import { owningComponent } from './child-target';
import { isServerRenderChild, joinServerRenderPass } from './server-render-pass';
import { diagnoseHydrationState, hydrationBoundaryMetadata } from './hydration-diagnostics';
import { enterHydration, hydrationWait, leaveHydration } from './hydration-schedule';
import type { HydrationDiagnosticMetadata } from '@cossackframework/renderer';
import { logRuntimeFailure, type RuntimeFailureContext } from './server-diagnostics';
import type { DevelopmentSocketDispatch } from './development-socket-dispatch';
import { registerDevelopmentInspector, inspectDevelopmentScopes, developmentName, developmentData, type DevelopmentComponentDetails } from './development-inspection';
import { enforceActionInput } from './action-input';
import { serverMethodUploadLimit } from './upload-stream';
import { enforceActionAuthorization, getAuthorizationFailure } from './action-authorization';
import { collectServerMethodMetadata } from './server-method-metadata';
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
import { holdSealedState, lockedStateKeys } from './locked-state';
import { createStateChanges, RpcError, isUncertainRpcError, rpcCancellations, sendRpcFrame, type RpcStreamFrame, describeUnsupportedStateValue } from './rpc-stream';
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
import { adoptForms, captureForms, hydrateForms, serializeForms } from './form';
import { StateContainer } from './state-container';
import { collectClientMethodMetadata, collectMetadataRecord, collectMethodRegistrations, collectReactiveMetadata, collectTaskRegistrations } from './reactive-metadata';
import { noteOptimisticWrite } from './optimistic-state';
import { assertDeclaredNames } from './declared-names';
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
import type { RegisteredEnv } from './register';
import type { User } from './user';
import type { RedirectStatusCode } from 'hono/utils/http-status';
import { ServerResourceSerializationError, type ServerResourceOptions, type ServerResourceName, type ServerResourceStatus, type ServerResourceReconciliation } from './server-resource';
import { toWireValue, WIRE_TAG } from './wire';
import { defineInjection, injectedServices } from './container';
import type { ServiceScope } from './service-scope';

let rpcReconstructionDepth = 0;
/** Stops the loop of a component that writes state in every render. */
const MAX_UPDATE_RERUNS = 25;
import { bindHotMethod, hotUpdateFailed, hotUpdates, trackHotInstance } from './hot-update';
import { TaskCommitError, type TaskContext } from './task';
import { getActionIdentityScope, type ActionIdentity } from './action-identity-scope';

function tracksChangedPath(track: readonly (string | symbol)[], changedPaths: Set<string>): boolean {
    for (const dep of track) if (matchesTrackedPath(dep, changedPaths)) return true;
    return false;
}
const ignoreTaskSettlement = () => {};
const NO_CHILD_STATES: Record<string, SerializedComponentState> = Object.freeze({});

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

function createDebounce(fn: Function, ms: number): { fn: (...args: any[]) => void; cancel: () => void } {
    let timer: ReturnType<typeof setTimeout> | null = null;
    return {
        fn: (...args: any[]) => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => { timer = null; fn(...args); }, ms);
        },
        // Without this, a pending call runs on a destroyed component.
        cancel: () => {
            if (timer) clearTimeout(timer);
            timer = null;
        },
    };
}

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

function attachTemplateOwner(value: unknown, owner: CossackElement): void {
    if (value && typeof value === 'object' && (value as any)._type === 'COMPONENT') {
        const componentResult = value as any;
        componentResult.parent = owner;
        componentResult.serviceScope = (owner as any)._getServiceScope?.();
        attachTemplateOwner(componentResult.children, owner);
        return;
    }
    if (isTemplateResult(value)) {
        const ownedTemplate = value as TemplateResult & { __cossackOwner?: CossackElement };
        // This template already belongs to a page or layout. Do not take its components.
        if (ownedTemplate.__cossackOwner && ownedTemplate.__cossackOwner !== owner) return;
        ownedTemplate.__cossackOwner = owner;
        for (const nested of value.values) attachTemplateOwner(nested, owner);
        return;
    }
    if (Array.isArray(value)) {
        for (const nested of value) attachTemplateOwner(nested, owner);
    }
}

// Never serialized. Only the same class can use a draft, and only once.
const navigationDrafts = new WeakMap<object, { constructor: Function; values: Map<string, unknown>; forms?: ReturnType<typeof captureForms> }>();
const rendererScopeAttachments = new WeakMap<ServiceScope, Set<Promise<void>>>();
const retiringNavigationScopes = new WeakSet<ServiceScope>();

export abstract class Cossack<Props extends Record<string, any> = Record<string, any>> extends CossackElement<Props> {
    private _serviceScope?: ServiceScope;
    private _ownsServiceScope = false;
    private _serviceScopeLifetime?: ServiceScope;
    private _serviceInjectionCleanups?: Map<string | symbol, () => void>;
    private _cleanupCompletion?: Promise<unknown[]>;
    /** The cleanup ended without an error and without a wait, so there is no `_cleanupCompletion`. */
    private _cleanedUp = false;
    private _ownServerResources?: Map<string, ServerResourceEntry>;
    private _keptServerResources?: (own: Map<string, ServerResourceEntry>) => Map<string, ServerResourceEntry>;
    private _bindingServerResource = false;
    private _resourceReconciliations?: WeakMap<object, Map<string, Promise<ServerResourceReconciliation>>>;
    static readonly __cossackResourceFields: readonly string[] = [];

    private _serverResourceKey(
        name: string,
        args: readonly unknown[],
        subject: 'dependencies' | 'result' = 'dependencies',
    ): string {
        const ancestors = new WeakSet<object>();
        const normalize = (value: unknown): unknown => {
            if (value === undefined && subject === 'dependencies') {
                throw new TypeError('undefined dependency; use null for an absent value');
            }
            if (typeof value === 'bigint') return toWireValue(value);
            if (typeof value === 'function' || typeof value === 'symbol') {
                throw new TypeError(`unsupported dependency type ${typeof value}`);
            }
            if (typeof value === 'number' && !Number.isFinite(value)) {
                throw new TypeError('non-finite number');
            }
            if (!value || typeof value !== 'object') return value;
            if (ancestors.has(value)) throw new TypeError('circular dependency');
            ancestors.add(value);
            try {
                const tagged = toWireValue(value, normalize);
                if (tagged) return tagged;
                if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
                    throw new TypeError(`unsupported dependency ${value.constructor?.name || 'object'}`);
                }
                if (typeof (value as { toJSON?: unknown }).toJSON === 'function') {
                    throw new TypeError('custom toJSON hook');
                }
                if (Object.hasOwn(value, WIRE_TAG)) throw new TypeError(`reserved field ${WIRE_TAG}`);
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

    public __serverResourceResult<Value>(name: string, value: Value): Value {
        this._serverResourceKey(name, [value], 'result');
        return value;
    }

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
        const deferred = options.defer === true && this.isServer;
        if (!deferred && !this._bindingServerResource && rpcReconstructionDepth === 0 && !entry.resolved && !entry.pending && !entry.failed) {
            this._loadServerResource(name, entry);
        }
        return entry.value as TValue | undefined;
    }

    private _loadServerResource(name: string, entry: ServerResourceEntry): Promise<unknown> {
        const loader = entry.loader!;
        entry.pending = Promise.resolve().then(loader).then((value) => {
                if (this._serverResources.get(name) !== entry || this._phase === LifecyclePhase.Destroyed) return;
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
                        if (!(error instanceof RpcError && error.code === 'COSSACK_RPC_CANCELLED') && !isLeavingPage()) console.error(`[Cossack server$:${name}]`, error);
                        // The view also shows the error, so render again.
                        void this.requestUpdate();
                    }
                }
                if (this.isServer && this._serverResources.get(name) === entry && this._phase !== LifecyclePhase.Destroyed) throw error;
            });
        return entry.pending;
    }

    /** The loading state, value and error of a `server$` field. */
    public resourceStatus$<Name extends keyof this & string>(name: ServerResourceName<Name>): ServerResourceStatus<this[Name]> {
        this._bindServerResourceField(name);
        const entry = this._serverResources.get(name);
        if (!entry) {
            throw new Error(`[Cossack] Unknown server$ resource "${name}". Declare it with server$() first.`);
        }
        if (entry.pending) {
            return { state: 'pending', hasValue: entry.hasValue, value: entry.value, stale: entry.hasValue } as ServerResourceStatus<this[Name]>;
        }
        if (entry.failed) {
            return { state: 'error', hasValue: entry.hasValue, value: entry.value, error: entry.error, stale: false } as ServerResourceStatus<this[Name]>;
        }
        return { state: entry.resolved ? 'ready' : 'pending', hasValue: entry.hasValue, value: entry.value,
            stale: entry.hasValue && !entry.resolved } as ServerResourceStatus<this[Name]>;
    }

    private _bindServerResourceField(name: string, suppressLoad = false): void {
        // An unknown name must not run an unrelated getter.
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

    public async refresh$<Name extends keyof this & string>(name: ServerResourceName<Name>): Promise<void> {
        this._bindServerResourceField(name, true);
        const previous = this._serverResources.get(name);
        if (!previous) throw new Error(`[Cossack] Unknown server$ resource "${name}".`);
        // A new entry, so that an older load cannot write into it.
        const entry: ServerResourceEntry = { ...previous, error: undefined, failed: false,
            pending: undefined, resolved: false };
        this._serverResources.set(name, entry);
        const pending = entry.loader ? this._loadServerResource(name, entry) : undefined;
        void this.requestUpdate();
        await pending;
    }

    /** Load a `server$` field that `render()` does not read. Rejects when the load fails. */
    public async load$<Name extends keyof this & string>(name: ServerResourceName<Name>): Promise<this[Name]> {
        for (;;) {
            this._bindServerResourceField(name);
            const entry = this._serverResources.get(name);
            if (!entry) throw new Error(`[Cossack] Unknown server$ resource "${name}". Declare it with server$() first.`);
            if (entry.failed) throw entry.error;
            if (entry.resolved) return entry.value as this[Name];
            if (!entry.pending && !entry.loader) throw new Error(`[Cossack] Cannot load server$ resource "${name}" now.`);
            await (entry.pending ?? this._loadServerResource(name, entry)).catch(() => undefined);
            if (this._phase === LifecyclePhase.Destroyed) {
                throw new Error(`[Cossack] Cannot load server$ resource "${name}" after ${this.constructor.name} was destroyed.`);
            }
            if (this._serverResources.get(name) === entry && entry.failed) throw entry.error;
        }
    }

    /** After an RPC failure with an unknown result, reload these `server$` fields. */
    public reconcile$<Name extends keyof this & string>(
        failure: unknown, name: ServerResourceName<Name>, ...otherNames: ServerResourceName<Name>[]
    ): Promise<ServerResourceReconciliation<Name>> {
        const names = [...new Set([name, ...otherNames])];
        const result = (state: 'not-needed' | 'recovered' | 'disposed' | 'superseded') =>
            Object.freeze({ state, resources: Object.freeze(names) }) as ServerResourceReconciliation<Name>;
        const failed = (error: unknown) => Object.freeze({ state: 'failed' as const,
            resources: Object.freeze(names), error });
        if (!isUncertainRpcError(failure)) return Promise.resolve(result('not-needed'));
        if (this._phase === LifecyclePhase.Destroyed) return Promise.resolve(result('disposed'));
        try {
            for (const key of names) {
                if (typeof key !== 'string' || !key) throw new Error('[Cossack] Recovery needs a server$ resource name.');
                this._bindServerResourceField(key, true);
                if (!this._serverResources.get(key)?.loader) throw new Error(`[Cossack] Unknown server$ resource "${key}".`);
            }
        } catch (error) { return Promise.resolve(failed(error)); }
        const identity = JSON.stringify(names.slice().sort().map(key => [key, this._serverResources.get(key)!.argsKey]));
        const reconciliations = this._resourceReconciliations ??= new WeakMap();
        let recoveries = reconciliations.get(failure);
        if (!recoveries) reconciliations.set(failure, recoveries = new Map());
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
                for (const entry of entries.values()) if (entry.failed) return failed(entry.error);
                return result('recovered');
            } catch (error) {
                if (this._phase === LifecyclePhase.Destroyed) return result('disposed');
                return failed(error);
            }
        };
        let complete!: (value: ServerResourceReconciliation<Name>) => void;
        const pending = new Promise<ServerResourceReconciliation<Name>>(resolve => { complete = resolve; });
        recoveries.set(identity, pending as Promise<ServerResourceReconciliation>);
        void operation().then(complete);
        return pending;
    }

    public invalidate$<Name extends keyof this & string>(name: ServerResourceName<Name>): void {
        this._bindServerResourceField(name, true);
        if (!this._serverResources.delete(name)) throw new Error(`[Cossack] Unknown server$ resource "${name}".`);
        if (!this.isServer) void this.requestUpdate();
    }

    private get _serverResources(): Map<string, ServerResourceEntry> {
        if (!this._ownServerResources) {
            const own = new Map<string, ServerResourceEntry>();
            this._ownServerResources = this._keptServerResources?.(own) ?? own;
        }
        return this._ownServerResources;
    }
    private set _serverResources(resources: Map<string, ServerResourceEntry>) { this._ownServerResources = resources; }

    /** `kept` runs when the component first uses `server$` data. Most components have none. */
    public _frameworkKeepServerResources(kept: (own: Map<string, ServerResourceEntry>) => Map<string, ServerResourceEntry>): void {
        this._keptServerResources = kept;
    }

    public __serverResourcePending(): Promise<unknown>[] {
        return [...this._ownServerResources?.values() ?? []].flatMap((entry) => entry.pending ? [entry.pending] : []);
    }
    protected container?: Element;
    private _updateCommitting = false;
    private _updateRerunRequested = false;
    protected isServer: boolean = isServer;
    
    private _c!: Context;
    private _user?: User;
    private _actionIdentity?: { user: User | undefined; context?: Context };
    private _env!: RegisteredEnv;
    private _runtimeInfo?: CossackRuntimeInfo;

    protected get c(): Context & CossackContext {
        if (!this._scopedIdentity()) this._assertUnambiguousIdentity('c');
        return this._ambientContext();
    }
    private _scopedIdentity(): ActionIdentity | undefined {
        const identity = getActionIdentityScope()?.get();
        return identity?.owner === this ? identity : undefined;
    }
    private _ambientContext(): Context & CossackContext {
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
    private _ambientUser(): User | undefined {
        const identity = this._scopedIdentity() ?? this._actionIdentity;
        return identity ? identity.user : this._user || this.consume(UserContext);
    }

    private _detachedStreams = 0;
    private _identityWindow = 0;

    /** A stream that left the queue makes the current caller unknown, so throw instead of guessing. */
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

    protected get env(): RegisteredEnv { return this._env || this.consume(EnvContext) as RegisteredEnv; }
    protected set env(val: RegisteredEnv) { this._env = val; }

    protected get runtime(): CossackRuntimeInfo {
        return this._runtimeInfo || this.consume(RuntimeContext) || { platform: 'web' };
    }
    protected set runtime(val: CossackRuntimeInfo) { this._runtimeInfo = val; }

    /** Set on a `404` or `error` page: its status and request ID. */
    protected get boundary(): CossackBoundaryInfo | undefined {
        if (this.isServer) {
            const context = this._ambientContext() as { get?: (key: string) => unknown } | undefined;
            return readBoundaryInfo(typeof context?.get === 'function' ? context.get(BOUNDARY_CONTEXT_KEY) : undefined);
        }
        if (this._frameworkBootstrapped) return this._cossack_boundary;
        const root = this.consume(RootContext) as Cossack | undefined;
        return root && root !== this ? root.boundary : undefined;
    }

    public activeComponents: Map<string, Cossack> = new Map();
    private _retiredServerComponents: Set<Cossack> = new Set();

    private _stateContainer = new StateContainer();
    /** The state fields that stay plain fields, so the container does not have them. */
    private _plainStateKeys?: readonly string[];
    private _storeProxies?: Map<string, object>;
    private _childrenStateRegistry: Record<string, SerializedComponentState> = NO_CHILD_STATES;

    private _currentPage?: Cossack;

    private _serverMethodsProxied = false;

    public __cossack_proxies: Map<string, (...args: any[]) => any> = new Map();

    public __cossack_componentRouteId?: string;
    /** `null` means that the server gave no connection. */
    public __cossack_realtime?: RealtimeDescriptor | null;
    public __cossack_rpcOwner?: string;
    public __cossack_httpCall?: boolean;

    public __cossackAssertNotRendering(methodName?: string): void {
        if (!isRenderingFn()) return;
        const msg =
            '[Cossack] ' +
            (methodName ? `${this.constructor.name}.${methodName}` : 'A server method') +
            ' was called during a synchronous render phase (render/head/loadingTemplate). Server methods return Promises that ' +
            'render as "[object Promise]". Move the call into an event handler, ' +
            'or load data in get()/init() before render.';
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

    @Client()
    private websocket?: WebSocket;
    private _sseConnection?: EventSource;

    public loading: Record<string, number> = {};
    private _lastHeadTags?: string;

    private _visibleTaskObservers?: Map<string | symbol, { observer: IntersectionObserver, observed: Set<Element> }>;

    @Server({ rpc: false })
    private _runtime?: CossackServerRuntime;

    private dirtyProperties: Set<string> = new Set();
    private broadcastScheduled: boolean = false;
    private isMounted: boolean = false;
    private skipRenderTasks: boolean = false;
    private isRunningTasks: boolean = false;
    private _taskExecutions = new Map<string | symbol, AbortController>();
    private _taskGenerations?: Map<string | symbol, number>;
    private _taskCleanupPending?: Map<string | symbol, Promise<void>>;
    private isBootstrapping: boolean = false;
    private _frameworkBootstrapped = false;
    private eventCleanupFns: (() => void)[] = [];
    private _dirtyPaths: Set<string> = new Set();
    private _taskCleanups?: Map<string | symbol, () => unknown>;

    protected _phase: LifecyclePhase = LifecyclePhase.Creating;
    private _phaseTransitionStack: LifecyclePhase[] = [];

    private _heldNavigation: (() => void) | null = null;

    public declare static __source?: { file: string; line?: number; column?: number };

    public override get hydrationMetadata(): HydrationDiagnosticMetadata | undefined {
        return import.meta.env?.DEV ? hydrationBoundaryMetadata(this.constructor) : undefined;
    }

    constructor() {
        super();
        assertDeclaredNames(this.constructor);
        this._id = 'root';
        this.autoBindMethods();
        if (hotUpdates) trackHotInstance(this);
        if (import.meta.env?.DEV) registerDevelopmentInspector(this, fields => {
            const metadata = collectReactiveMetadata(this.constructor);
            const clientKeys = new Set([...metadata.clientState, ...metadata.clientStore]);
            const resources: DevelopmentComponentDetails['resources'] = { entries: [], truncated: (this._ownServerResources?.size ?? 0) > 64 };
            for (const [name, entry] of this._ownServerResources ?? []) {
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
        this._settlePhase(LifecyclePhase.Mounted, [LifecyclePhase.Creating, LifecyclePhase.Mounted]);

        if (!this._serviceScope) {
            const parent = this.getParentComponent() as any;
            if (parent?._getServiceScope) this._serviceScope = parent._getServiceScope();
        }
        this._prepareInjectedServices();
        const realtime = !this._frameworkBootstrapped && isRealtimeComponent(this);
        if (realtime) this.provide(RealtimeHostContext, this);
        this.registerSelf();
        if (this.isServer) joinServerRenderPass(this);
        this.initializeState();
        this._navigationClientDraft = undefined;
        super.connectedCallback();

        // `component()` children are never bootstrapped, so this is where they mount.
        if (!this.isServer && !this.isMounted) {
            this.isMounted = true;
            this._frameworkMount();
        }
        if (realtime && !this.isServer && !this.websocket && !this.isInPhase(LifecyclePhase.Destroyed)) this.connectWebSocket();
    }

    willUpdate(changedProperties: Map<string | number | symbol, unknown>) {
        if (this._phase === LifecyclePhase.Destroyed) {
            return;
        }

        this._transitionToPhase(LifecyclePhase.Updating, [
            LifecyclePhase.Creating,
            LifecyclePhase.Bootstrapping,
            LifecyclePhase.Mounted
        ]);

        try {
            this.initializeState();
            super.willUpdate(changedProperties);
        } finally {
            this._restorePhase();
        }
    }

    private registerSelf() {
        if (!this._id) return;
        const parent = owningComponent(this) as Cossack | undefined ?? this.consume(RootContext);
        if (parent && parent !== this) parent.registerComponent(this);
    }

    public registerComponent(component: Cossack) {
        if (component._id) {
            const previous = this.activeComponents.get(component._id);
            if (this.isServer && previous && previous !== component) {
                this._retiredServerComponents.add(previous);
            }
            this.activeComponents.set(component._id, component);
            const childState = this._childrenStateRegistry === NO_CHILD_STATES ? undefined : this._childrenStateRegistry[component._id];
            if (childState) {
                // A later child can reuse this ID and must not get the old state.
                if (!this.isServer) delete this._childrenStateRegistry[component._id];
                component._childrenStateRegistry = childState.children ?? {};
                component.initializeState(childState);
            }
        }
    }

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

    private autoBindMethods() {
        const prototypes = this._componentPrototypes();
        const bound = prototypes.length > 1 ? new Set<string>() : undefined;
        for (const proto of prototypes) {
            for (const name of Object.getOwnPropertyNames(proto)) {
                if (name === 'constructor' || bound?.has(name)) continue;
                bound?.add(name);
                const descriptor = Object.getOwnPropertyDescriptor(proto, name);
                if (descriptor && typeof descriptor.value === 'function') {
                    this._setOwnMethod(name, descriptor, hotUpdates ? bindHotMethod(this, proto, name) : descriptor.value.bind(this));
                }
            }
        }
    }

    /** A read-only method cannot be assigned over, so define an own property. */
    private _setOwnMethod(name: string, descriptor: PropertyDescriptor, value: unknown): void {
        if (descriptor.writable === false) {
            Object.defineProperty(this, name, { value, writable: true, configurable: true, enumerable: false });
        } else {
            this.setProperty(name, value);
        }
    }

    private _componentPrototypes(): object[] {
        const prototypes: object[] = [];
        for (let proto = Object.getPrototypeOf(this); proto && proto !== Cossack.prototype && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
            prototypes.push(proto);
        }
        return prototypes;
    }

    public _setServiceScope(scope: ServiceScope, owns = false): void {
        this._serviceScope = scope;
        this._ownsServiceScope = owns;
        this._prepareInjectedServices();
    }

    public _getServiceScope(): ServiceScope | undefined {
        return this._serviceScope;
    }

    public _ownServiceScopeLifetime(scope: ServiceScope): void {
        this._serviceScopeLifetime = scope;
    }

    public _prepareInjectedServices(): void {
        for (const [propertyKey, serviceClass] of injectedServices(this)) {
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
                    resolved = this._serviceScope.resolve(serviceClass, this);
                    (this._serviceInjectionCleanups ??= new Map()).set(
                        propertyKey,
                        this._serviceScope.subscribe(serviceClass, this),
                    );
                    didResolve = true;
                }
                return resolved;
            };
            (getter as any).__cossackInject = true;
            defineInjection(this, propertyKey, getter);
        }
    }

    private _transitionToPhase(newPhase: LifecyclePhase, allowedFrom: LifecyclePhase[]): void {
        if (this._phase === LifecyclePhase.Destroyed) {
            return;
        }

        if (!allowedFrom.includes(this._phase)) {
            throw new Error(
                `[Cossack] Invalid phase transition from ${this._phase} to ${newPhase}. ` +
                `Allowed transitions: ${allowedFrom.join(', ')}.`
            );
        }

        this._phaseTransitionStack.push(this._phase);
        this._phase = newPhase;
    }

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

    private _restorePhase(): void {
        // A hook can destroy the component, and nothing may bring it back.
        if (this.isInPhase(LifecyclePhase.Destroyed)) {
            this._phaseTransitionStack.length = 0;
            return;
        }
        const previousPhase = this._phaseTransitionStack.pop();
        if (previousPhase !== undefined) {
            this._phase = previousPhase;
        }
    }

    protected isInPhase(phase: LifecyclePhase): boolean {
        return this._phase === phase;
    }

    protected isInAnyPhase(phases: LifecyclePhase[]): boolean {
        return phases.includes(this._phase);
    }

    public getPhase(): LifecyclePhase {
        return this._phase;
    }

    protected getParentComponent(): CossackElement | undefined {
        return (this as unknown as CossackElementInternal).__parent;
    }

    protected getMethod(name: string | symbol): DynamicFunction | undefined {
        const value = (this as any)[name];
        return typeof value === 'function' ? (value as DynamicFunction) : undefined;
    }

    protected hasMethod(name: string | symbol): boolean {
        return typeof (this as any)[name] === 'function';
    }

    protected getProperty(name: string | symbol): unknown {
        return (this as any)[name];
    }

    protected setProperty(name: string | symbol, value: unknown): void {
        (this as any)[name] = value;
    }

    private _resolveFlashBinding(
        key: string,
        opt: boolean | string,
        kind: 'flash' | 'old',
    ): unknown {
        if (opt === undefined || opt === false) return undefined;
        const flashKey = opt === true ? key : opt;
        return kind === 'flash' ? flashed(flashKey) : old(flashKey);
    }

    protected getInitialStateFromWindow(): SerializedComponentState | undefined {
        if (typeof window === 'undefined') return undefined;
        const win = window as unknown as CossackInternalState;
        return win.__INITIAL_STATE__;
    }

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
        this.props = { page } as unknown as Props;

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
            this.__cossack_realtime = readRealtimeDescriptor(clientInitialState);
            // Only the root of the page payload carries the user.
            this.user = user ?? clientInitialState?.user;
            const metadata = clientInitialState?.metadata || {};
            this._cossack_params = metadata.params || {};
            this._cossack_boundary = readBoundaryInfo(metadata.boundary);
            this._cossack_path = metadata.pathname || window.location.pathname;
            this._cossack_url = new URL(metadata.url ?? window.location.href, window.location.href).href;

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
            (hydratedContext.req as any)._component = this;

            this.c = createCossackContext(hydratedContext, false);
        }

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

        if (initialState?.children) {
            this._childrenStateRegistry = initialState.children;
        }

        if (!stageNavigation) await this.runTasks();
        if (this.isInPhase(LifecyclePhase.Destroyed)) return;

        if (this.isServer) {
            this.proxyClientMethods();
        } else {
            if (!stageNavigation) this._frameworkConnectClientTransport();
        }

        // The build removes `get()` and `init()` from the browser bundle.
        if (this.isServer) {
            if (!skipGet) {
                if (this._stopsForResponse(await this.get())) return;
                if (this.isInPhase(LifecyclePhase.Destroyed)) return;
            }
            if (!skipInit) {
                if (this._stopsForResponse(await this.init())) return;
                if (this.isInPhase(LifecyclePhase.Destroyed)) return;
            }
        }

        this.isBootstrapping = false;

        // Mounting before the page has loaded would replace the server HTML with an empty shell.
        if (this.container && !this.isServer && !deferMount && !stageNavigation) {
            this.skipRenderTasks = true;
            try {
                this.mount(this.container as HTMLElement);
            } finally {
                this.skipRenderTasks = false;
            }
        }

        if (this.isInPhase(LifecyclePhase.Destroyed)) return;

        if (!deferMount && !stageNavigation) this._frameworkActivateNavigation();
        bootstrapped = true;

        } finally {
            this.isBootstrapping = false;
            this._restorePhase();
            if (bootstrapped) this._settlePhase(LifecyclePhase.Mounted, [LifecyclePhase.Creating]);
        }
    }

    /** `get()` or `init()` answered the request with this response, so the server renders no page. */
    public __cossack_response?: Response;
    private _redirectResponse?: Response;

    private _stopsForResponse(result: unknown): boolean {
        this.__cossack_response = result instanceof Response ? result : this._redirectResponse;
        return this.__cossack_response !== undefined;
    }

    private _frameworkConnectClientTransport(): void {
        const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', this.constructor);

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

    public static _frameworkForkClientDraft(token: object): object | undefined {
        const draft = navigationDrafts.get(token);
        if (!draft || !Object.is(draft.constructor, this)) return undefined;
        const fork = Object.freeze({});
        navigationDrafts.set(fork, { constructor: draft.constructor, values: snapshotNavigationDraft(draft.values), forms: draft.forms });
        return fork;
    }

    @Client()
    public _frameworkCaptureClientDraft(): object | undefined {
        if (this.isServer || this._phase === LifecyclePhase.Destroyed) return undefined;
        const { clientState, clientStore } = collectReactiveMetadata(this.constructor);
        const values = new Map<string, unknown>();
        for (const key of [...clientState, ...clientStore]) {
            if (this._stateContainer.isInitialized(key)) values.set(key, this._stateContainer.getInternal(key));
        }
        const token = Object.freeze({});
        navigationDrafts.set(token, { constructor: this.constructor, values: snapshotNavigationDraft(values), forms: captureForms(this) });
        return token;
    }

    @Client()
    public _frameworkRestoreClientDraft(token: object): boolean {
        if (this.isServer || this._phase !== LifecyclePhase.Creating) return false;
        const draft = navigationDrafts.get(token);
        if (!draft || draft.constructor !== this.constructor) return false;
        navigationDrafts.delete(token);
        this._navigationClientDraft = draft.values;
        return true;
    }

    @Client()
    public _frameworkAdoptClientDraft(token: object): boolean {
        if (this.isServer || this.isMounted || this.isInPhase(LifecyclePhase.Destroyed)) return false;
        const draft = navigationDrafts.get(token);
        if (!draft || draft.constructor !== this.constructor) return false;
        navigationDrafts.delete(token);
        for (const [key, value] of draft.values) {
            if (!this._stateContainer.isInitialized(key)) continue;
            this._stateContainer.setInternal(key, value);
            this._storeProxies?.delete(key);
        }
        adoptForms(this, draft.forms);
        return true;
    }

    private _rendererRelease?: () => void;
    private _navigationScopeRemoval?: Promise<void>;

    /** The renderer calls this before the first render of a component that takes over HTML from the server. */
    public _frameworkHydrating(): void { enterHydration(this); }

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
            for (const entry of releases) if (entry.scope === owned) entry.release();
            void Promise.resolve(this._cleanupCompletion).then(() => {
                for (const entry of releases) if (entry.scope !== owned) entry.release();
            });
        };
    }

    public _frameworkRendererDetached(): void {
        const release = this._rendererRelease;
        this._rendererRelease = undefined;
        release?.();
    }

    public _frameworkRetireNavigationScope(): void {
        const scope = this._serviceScopeLifetime ?? (this._ownsServiceScope ? this._serviceScope : undefined);
        if (!scope || this._navigationScopeRemoval) return;
        retiringNavigationScopes.add(scope);
        this._navigationScopeRemoval = Promise.all([...rendererScopeAttachments.get(scope) ?? []]).then(() => {});
    }

    private _hydrateServerResources(resources: NonNullable<SerializedComponentState['serverResources']>): void {
        for (const [name, resource] of Object.entries(resources)) {
            if (this._serverResources.has(name)) continue;
            this._serverResources.set(name, { argsKey: resource.argsKey, value: resource.value, hasValue: true, resolved: true });
        }
    }

    public _frameworkCaptureNavigationContext(): () => void {
        const path = this._cossack_path;
        const url = this._cossack_url;
        const params = this._cossack_params;
        const boundary = this._cossack_boundary;
        const user = this._ambientUser();
        const children = this._childrenStateRegistry;
        const scope = this._serviceScope;
        const request = scope?.getRequestContext();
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

    @Client()
    public _frameworkHydrateNavigationResources(state: SerializedComponentState, pathname: string, destination: string,
        user: User | undefined): void {
        if (this.isServer || this._phase === LifecyclePhase.Destroyed) return;
        const resources = new Map<string, ServerResourceEntry>();
        for (const [name, resource] of Object.entries(state.serverResources ?? {})) {
            this.__serverResourceResult(name, resource.value);
            resources.set(name, { argsKey: resource.argsKey, value: resource.value, hasValue: true, resolved: true });
        }
        this._serverResources = resources;
        this.updatePath(pathname, destination);
        this._cossack_params = { ...state.metadata?.params };
        this._cossack_boundary = readBoundaryInfo(state.metadata?.boundary);
        this.user = user;
        this.provide(UserContext, user);
        this._serviceScope?.bindRequest({ context: this._ambientContext(), user: this._ambientUser(), env: this.env });
        this._childrenStateRegistry = state.children ?? {};
    }
    private _urlStateCache?: WeakMap<object, { url: string; values: unknown }>;

    /** Read typed values from the URL query. */
    @Shared()
    public urlState<S extends Record<string, UrlCodec<UrlValue>>>(definition: UrlStateDefinition<S>): UrlStateValues<S> {
        const current = this.c?.req.url;
        if (typeof current !== 'string') throw new Error('[Cossack] urlState() requires a request context. Read it in a getter or after bootstrap.');
        const cached = this._urlStateCache?.get(definition);
        if (cached?.url === current) return cached.values as UrlStateValues<S>;
        const values = definition.read(current).values;
        (this._urlStateCache ??= new WeakMap()).set(definition, { url: current, values });
        return values;
    }

    public isActive(path: string, exact: boolean = true): boolean {
        const current = this.c.req.path;
        if (exact) {
            return current === path;
        }
        return current.startsWith(path);
    }

    private _failureContext(action?: string, requestId?: string, context?: Context): RuntimeFailureContext {
        let header: string | undefined;
        let runtime: string | undefined;
        if (this.isServer) {
            try {
                const request = context ?? this._ambientContext();
                const read = typeof request?.get === 'function' ? (key: string) => request.get(key) : undefined;
                // Before the response exists, reading `res` makes Hono build it twice.
                header = read?.('cossack.requestId') ?? request?.res?.headers?.get('X-Cossack-Request-Id') ?? undefined;
                runtime = read?.('cossack.configContext')?.runtime;
            } catch { }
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
        // Without this check, a WebSocket message could call any inherited method.
        if (!isRpcCallableAction(this.constructor, action)) {
            if (requestId !== undefined) send({ v: 1, type: 'error', requestId,
                code: 'COSSACK_RPC_FORBIDDEN', message: `Action '${action}' is not a callable server method.` });
            return Promise.resolve();
        }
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
        // A streaming action leaves the queue after its first `next()` starts.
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
        const changes = createStateChanges();
        let iterator: AsyncIterator<unknown> | undefined;
        let detached = false;
        const identity = this._actionIdentity;
        const scope = getActionIdentityScope();
        const callIdentity: ActionIdentity = { owner: this, user, context: identity?.context, socket: clientContext };
        const scoped = <T>(step: () => T): T => scope ? scope.run(callIdentity, step) : step();
        const withIdentity = <T>(step: () => T): T => {
            const previous = this._actionIdentity, previousSocket = this._cossack_ws_context;
            this._actionIdentity = identity;
            this._cossack_ws_context = clientContext;
            try { return this._withIdentityWindow(() => scoped(step)); }
            finally { this._actionIdentity = previous; this._cossack_ws_context = previousSocket; }
        };
        try {
            const actionClass = this.constructor;
            const limit = getRateLimitForAction(actionClass, action);
            if (limit) {
                // Components of the same class share one budget, whatever socket or request ID the client uses.
                let root: Cossack = this;
                let parent = this.getParentComponent();
                const seen = new Set<CossackElement>();
                while (parent && !seen.has(parent)) {
                    seen.add(parent);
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
            const validatedPayload = await enforceActionInput(
                this.constructor, action, payload || [],
                { signal: cancellation.controller.signal });
            await enforceActionAuthorization(actionClass, action, validatedPayload,
                this._actionIdentity.context, cancellation.controller.signal);
            if (cancellation.cancelled) return;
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
                // The stream runs in its own identity scope, so other actions can run between its steps.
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
                                value: next.value, state: changes(this.getPublicState()) });
                            break;
                        }
                        send({ v: 1, type: 'yield', requestId,
                            value: next.value, state: changes(this.getPublicState()) });
                        if (cancellation.cancelled) break;
                        step = withIdentity(() => stream.next());
                    }
                }
            } else if (requestId !== undefined && !cancellation.cancelled) {
                if (import.meta.env?.DEV) development?.returned('value');
                send({ v: 1, type: 'done', requestId,
                    value: result, state: changes(this.getPublicState()) });
            }
        } catch (e) {
            if (requestId !== undefined && !cancellation.cancelled) {
                const denial = getAuthorizationFailure(e);
                send({ v: 1, type: 'error', requestId,
                    code: denial?.code ?? (isActionValidationError(e) ? e.validationCode : isClientVisibleError(e) ? 'COSSACK_RPC_CLIENT_ERROR'
                        : e instanceof RpcError ? e.code : 'COSSACK_RPC_INTERNAL_ERROR'),
                    fieldErrors: isActionValidationError(e) || e instanceof RpcError ? e.fieldErrors : undefined,
                    message: denial?.message ?? (isClientVisibleError(e) || e instanceof RpcError ? e.message : 'Internal Server Error') });
            }
            const expected = cancellation.cancelled || !!getAuthorizationFailure(e) || isActionValidationError(e)
                || isClientVisibleError(e)
                || (e instanceof RpcError && (e.code === 'COSSACK_RPC_CANCELLED' || e.code === 'COSSACK_RPC_RATE_LIMITED'));
            if (!expected) {
                logRuntimeFailure(failureContext, 'action', 'COSSACK_RPC_INTERNAL_ERROR', e);
                if (import.meta.env?.DEV) console.error(`[Cossack] Server action '${this.constructor.name}.${action}' failed:`, e);
            }
        } finally {
            if (iterator) {
                const stream = iterator;
                try { await (detached ? withIdentity(() => stream.return?.(undefined)) : stream.return?.(undefined)); }
                catch (error) { logRuntimeFailure(failureContext, 'action-cleanup', 'COSSACK_RPC_CLEANUP_FAILED', error); }
            }
            if (detached) this._detachedStreams--;
            else {
                this._actionIdentity = undefined;
                this._cossack_ws_context = undefined;
            }
            if (requestId === undefined) {
                const ws = clientContext as { readyState?: number; send: (d: string) => void };
                // `WebSocket` is not always a global on Node. 1 is OPEN.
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

    private async runTasks(changedPaths?: Set<string>, initialTrigger = 'bootstrap'): Promise<boolean> {
        if (this._phase === LifecyclePhase.Destroyed) return true;
        if (this.isRunningTasks) return false;
        this.isRunningTasks = true;
        try {
            const allTasks = collectTaskRegistrations(this.constructor, this.isServer);
            let trigger: string | undefined;
            for (const { propertyKey: task, track } of allTasks) {
                if (changedPaths !== undefined && track && track.length > 0 && !tracksChangedPath(track, changedPaths)) continue;
                if (!this.hasMethod(task)) continue;
                trigger ??= changedPaths !== undefined
                    ? `dependency change (${[...changedPaths].map(String).join(', ')})`
                    : initialTrigger;
                this._taskExecutions.get(task)?.abort();
                this._taskExecutions.delete(task);
                const generations = this._taskGenerations ??= new Map();
                const generation: number = (generations.get(task) ?? 0) + 1;
                generations.set(task, generation);
                const previousCleanup = this._runTaskCleanup(task, undefined, trigger);
                this._startTask(task, generation, trigger, previousCleanup).catch(ignoreTaskSettlement);
            }
        } finally {
            this.isRunningTasks = false;
        }
        return true;
    }

    private async _startTask(task: string | symbol, generation: number, trigger: string,
        previousCleanup: Promise<void> | undefined): Promise<void> {
        let controller: AbortController | undefined;
        try {
            if (previousCleanup) await previousCleanup;
            if (this._taskSuperseded(task, generation)) return;
            controller = new AbortController();
            this._taskExecutions.set(task, controller);
            const context = this._createTaskContext(task, controller, trigger);
            const taskMethod = this.getMethod(task);
            const result = (taskMethod as any)(controller.signal, context);
            const resolved = result && typeof result.then === 'function' ? await result : result;
            if (controller.signal.aborted) {
                // A cancelled setup can still return a cleanup function.
                if (typeof resolved === 'function') await this._runTaskCleanup(task, resolved,
                    this._phase === LifecyclePhase.Destroyed ? 'disposal after cancelled setup' : `${trigger} (cancelled setup)`);
                return;
            }
            if (typeof resolved === 'function') {
                (this._taskCleanups ??= new Map()).set(task, resolved as () => unknown);
            }
        } catch (e: any) {
            if (controller ? controller.signal.aborted : this._taskSuperseded(task, generation)) return;
            if (this.isServer) logRuntimeFailure(this._failureContext(String(task)), 'task-setup', 'COSSACK_TASK_FAILED', e);
            else console.error(
                `[Cossack] Task '${String(task)}' on ${this.constructor.name} failed during ${trigger} (${e instanceof TaskCommitError ? 'commit' : 'setup'}):`, e);
        }
        // Keep the controller: subscriptions from the setup can still use its signal.
    }

    private _taskSuperseded(task: string | symbol, generation: number): boolean {
        return this._phase === LifecyclePhase.Destroyed || this._taskGenerations?.get(task) !== generation;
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

    private _runTaskCleanup(task: string | symbol, lateCleanup?: () => unknown, trigger = 'disposal'): Promise<void> | undefined {
        const previous = this._taskCleanupPending?.get(task);
        const cleanup = lateCleanup ?? this._taskCleanups?.get(task);
        if (!cleanup) return previous;
        if (!lateCleanup) this._taskCleanups?.delete(task);
        const failureContext = this._failureContext(String(task));
        const report = (error: unknown) => {
            if (this.isServer) logRuntimeFailure(failureContext, 'task-cleanup', 'COSSACK_TASK_CLEANUP_FAILED', error);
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
        (this._taskCleanupPending ??= new Map()).set(task, pending);
        void pending.finally(() => {
            if (this._taskCleanupPending?.get(task) === pending) this._taskCleanupPending.delete(task);
        });
        return pending;
    }

    private setupEventListeners() {
        if (this.isServer) return;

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

        // `component()` children have no container, so listen on the parent and filter by their markers.
        const rangeKey = Symbol.for('@cossackframework/renderer/component-range');
        const range = this.container ? undefined
            : (this as unknown as Record<symbol, { readonly start: Comment; readonly end: Comment } | undefined>)[rangeKey];
        if (range && typeof document !== 'undefined') {
            const domEvents = collectMethodRegistrations(this.constructor, 'cossack:dom-events');
            const inRange = (node: unknown): boolean => node instanceof Node
                && (range.start.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
                && (range.end.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;
            let cancelled = false;
            this.eventCleanupFns.push(() => { cancelled = true; });
            // The markers are in a fragment until the current render inserts them.
            queueMicrotask(() => {
                if (cancelled) return;
                const parent = range.start.parentNode;
                const target: EventTarget = parent && parent.nodeType !== Node.DOCUMENT_FRAGMENT_NODE ? parent : document;
                for (const { eventName, propertyKey } of domEvents) {
                    if (!this.hasMethod(propertyKey)) continue;
                    const method = this.getMethod(propertyKey) as Function;
                    attach(target, eventName, function (this: unknown, event: Event) {
                        if (inRange(event.target)) return method.call(this, event);
                    });
                }
            });
        }
        const onTarget: EventTarget | undefined = range ? undefined : this.container
            || (this._frameworkBootstrapped && typeof document !== 'undefined' ? document : undefined);
        const domEvents = collectMethodRegistrations(this.constructor, 'cossack:dom-events');
        if (!onTarget && !range) {
            for (const { eventName } of domEvents) {
                if (import.meta.env?.DEV) {
                    console.warn(`[Cossack] @On('${eventName}') on ${this.constructor.name} was not attached: this component has no container or rendered range. Use a template event binding (e.g. @${eventName}=\${...}) on the element instead.`);
                }
            }
        } else if (onTarget) {
            for (const { eventName, propertyKey } of domEvents) {
                if (this.hasMethod(propertyKey)) {
                    const method = this.getMethod(propertyKey);
                    attach(onTarget, eventName, method as any);
                }
            }
        }

        if (typeof document !== 'undefined') {
            const documentEvents = collectMethodRegistrations(this.constructor, 'cossack:document-events');
            for (const { eventName, propertyKey, options } of documentEvents) {
                if (this.hasMethod(propertyKey)) {
                    const method = this.getMethod(propertyKey);
                    attach(document, eventName, method as any, options);
                }
            }
        }

        if (typeof window !== 'undefined') {
            const windowEvents = collectMethodRegistrations(this.constructor, 'cossack:window-events');
            for (const { eventName, propertyKey, options } of windowEvents) {
                if (this.hasMethod(propertyKey)) {
                    const method = this.getMethod(propertyKey);
                    attach(window, eventName, method as any, options);
                }
            }
        }
    }

    /** Runs after the RPC proxies are installed, so a `@Server` method limits its calls to the server. */
    private setupRateLimitedMethods() {
        if (this.isServer) return;

        const apply = (metaKey: 'cossack:debounce' | 'cossack:throttle', wrap: (fn: Function, ms: number) => Function, kind: string) => {
            const entries = collectMetadataRecord<number>(this.constructor, metaKey);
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

        const visibleTasks = collectMethodRegistrations(this.constructor, 'cossack:visible-tasks');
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
                    if (import.meta.env?.DEV) {
                        console.warn(`[Cossack] @VisibleTask '${String(propertyKey)}' on ${this.constructor.name} was not set up: the component has no container (nested component() children and pages composed into the App have none). Use strategy 'document-ready' or observe an element from onMount().`);
                    }
                    continue;
                }

                let initialTargets: Element[] = [];
                if (options.selector) {
                    initialTargets = Array.from(this.container.querySelectorAll(options.selector));
                    if (initialTargets.length === 0) {
                        console.warn(`[Cossack] VisibleTask '${String(propertyKey)}' specifies selector '${options.selector}', but no elements were found in the component container.`);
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
                        observer.unobserve(entry.target);
                        observed.delete(entry.target);
                    }
                }, { threshold: options.threshold || 0 });

                for (const el of initialTargets) {
                    observer.observe(el);
                }

                (this._visibleTaskObservers ??= new Map()).set(propertyKey, { observer, observed });
            }
        }
    }

    private initializeState(serializedState?: SerializedComponentState) {
        if (this._plainStateKeys) return;
        // Browser only, because on the server this state can come from a client.
        if (!this.isServer && serializedState?.serverResources) this._hydrateServerResources(serializedState.serverResources);
        if (!this.isServer && serializedState?.forms) hydrateForms(this, serializedState.forms);
        const { state: stateProperties, store: storeProperties, clientState: clientStateProperties,
            clientStore: clientStoreProperties, keys: allKeys, publicKeys } = collectReactiveMetadata(this.constructor);

        let source: Record<string, unknown> | undefined;
        const stateSource = (): Record<string, unknown> => source ??= this.isServer
            ? (serializedState?.public || {})
            : (serializedState?.public || (this._id === 'root' ? this.getInitialStateFromWindow()?.public : undefined) || {});

        if (!this.isServer) {
            const seal = serializedState?.seal;
            const locked = seal ? [...lockedStateKeys(this)] : [];
            if (seal) holdSealedState(this, { seal, values: Object.fromEntries(locked.map(key => [key, stateSource()[key]])) });
        }

        // An accessor makes every other field of the instance slower, so the server adds one only where something follows the writes.
        const untracked = this.isServer && !collectTaskRegistrations(this.constructor, true).length;
        const plain = untracked && isServerRenderChild(this) && !isRealtimeComponent(this);
        if (plain) this._plainStateKeys = publicKeys;

        for (const key of allKeys) {
            if (this._stateContainer.isInitialized(key)) {
                continue;
            }

            const isStore = !!storeProperties[key] || clientStoreProperties.has(key);
            const isClientOnly = clientStateProperties.has(key) || clientStoreProperties.has(key);
            if (isClientOnly && untracked) continue;
            const isPublic = !isClientOnly;

            let value = isClientOnly && this._navigationClientDraft?.has(key)
                ? this._navigationClientDraft.get(key) : this.getProperty(key);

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

            const hydrated = isClientOnly ? undefined : stateSource()[key];
            if (hydrated !== undefined || (!isClientOnly && Object.hasOwn(stateSource(), key))) {
                if (import.meta.env?.DEV && !this.isServer) {
                    diagnoseHydrationState(value, hydrated, String(key), this.hydrationMetadata);
                }
                value = hydrated;
            }

            if (plain) {
                if (value !== this.getProperty(key)) this.setProperty(key, value);
                continue;
            }

            if (isPublic) {
                this._stateContainer.setPublic(key, value);
            } else {
                this._stateContainer.setInternal(key, value);
            }

            const triggerReactivity = (path?: string) => {
                noteStateWrite(this, key);
                const current = isPublic
                    ? this._stateContainer.getPublic(key)
                    : this._stateContainer.getInternal(key);
                this._applyStateChange(key, current, current, isPublic, path);
            };

            if (isStore) {
                const readStoreValue = () => {
                    const raw = isPublic
                        ? this._stateContainer.getPublic(key)
                        : this._stateContainer.getInternal(key);
                    // Methods of Date, Map, Set and class instances throw on a Proxy.
                    if (raw === null || typeof raw !== 'object' || !isPlainObjectOrArray(raw)) {
                        return raw;
                    }
                    let cached = this._storeProxies?.get(key);
                    if (!cached) {
                        cached = createStoreProxy(
                            raw as Record<PropertyKey, unknown>,
                            key,
                            (_storeKey, path) => triggerReactivity(path),
                        );
                        (this._storeProxies ??= new Map()).set(key, cached);
                    }
                    return cached;
                };

                Object.defineProperty(this, key, {
                    get: () => readStoreValue(),
                    set: (newValue: any) => {
                        // Record it even when the value is the same, so the reply carries a reset field.
                        noteStateWrite(this, key);
                        // Assigning a store's own proxy would wrap a proxy in a proxy.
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
                            this._storeProxies?.delete(key);

                            triggerReactivity();

                        }
                    },
                    enumerable: true,
                    configurable: true,
                });
            } else {
                Object.defineProperty(this, key, {
                    get: () => {
                        const raw = isPublic
                            ? this._stateContainer.getPublic(key)
                            : this._stateContainer.getInternal(key);
                        if (import.meta.env?.DEV === true && raw !== null && typeof raw === 'object' && isPlainObjectOrArray(raw)) {
                            return this._diagnoseShallowMutation(key, raw as Record<PropertyKey, unknown>, String(key), isClientOnly);
                        }
                        return raw;
                    },
                    set: (newValue: any) => {
                        noteStateWrite(this, key);
                        newValue = this._shallowMutationRaw?.get(newValue) ?? newValue;
                        const oldValue = isPublic
                            ? this._stateContainer.getPublic(key)
                            : this._stateContainer.getInternal(key);

                        if (oldValue !== newValue) {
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

        if (!this.isServer) {
            this._setupServerMethodProxies();
        }
    }

    private _shallowMutationWarned?: Set<string>;
    private _shallowMutationProxies?: Map<string, WeakMap<object, object>>;
    private _shallowMutationRaw?: WeakMap<object, object>;
    private _diagnoseShallowMutation<T extends Record<PropertyKey, unknown>>(key: string, raw: T, path = String(key), clientOnly = false): T {
        const byKey = this._shallowMutationProxies ??= new Map();
        let proxies = byKey.get(key);
        if (!proxies) byKey.set(key, proxies = new WeakMap());
        const cache = proxies;
        const cached = cache.get(raw);
        if (cached) return cached as T;
        const component = this;
        const warn = (operation: string, property: PropertyKey) => {
            if (component._shallowMutationWarned?.has(key)) return;
            (component._shallowMutationWarned ??= new Set()).add(key);
            const decorator = clientOnly ? 'ClientState' : 'State';
            const store = clientOnly ? 'ClientStore' : 'Store';
            console.warn(`[Cossack] COSSACK_STATE_MUTATED_IN_PLACE: a ${operation} of ${component.constructor.name}.${path}.${String(property)} starts no render, ` +
                `because @${decorator}() sees only a new value of ${String(key)}. ` +
                `Replace the value, for example this.${String(key)} = ${Array.isArray(component[key as keyof typeof component]) ? `[...this.${String(key)}, item]` : `{ ...this.${String(key)}, name: value }`}, or declare the field with @${store}().`);
        };
        const proxy = new Proxy(raw, {
            get(target, property, receiver) {
                const value = Reflect.get(target, property, receiver);
                if (value === null || typeof value !== 'object') return value;
                const descriptor = Reflect.getOwnPropertyDescriptor(target, property);
                // A Proxy must return the exact value of a frozen property.
                if (descriptor && !descriptor.configurable && 'value' in descriptor && !descriptor.writable) return value;
                const known = cache.get(value);
                if (known) return known;
                if (component._shallowMutationRaw?.has(value)) return value;
                return isPlainObjectOrArray(value)
                    ? component._diagnoseShallowMutation(key, value as Record<PropertyKey, unknown>, `${path}.${String(property)}`, clientOnly) : value;
            },
            set(target, property, value) {
                value = component._shallowMutationRaw?.get(value) ?? value;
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
        (this._shallowMutationRaw ??= new WeakMap()).set(proxy, raw);
        return proxy;
    }

    private _applyStateChange(
        key: string,
        oldValue: unknown,
        newValue: unknown,
        isPublic: boolean,
        path?: string,
    ): void {
        if (!this.isServer) noteOptimisticWrite(this, key);
        this._dirtyPaths.add(path ?? String(key));
        if (isPublic) {
            if (this.isServer) {
                this._scheduleStateBroadcast(key);
            } else if (!this.isBootstrapping) {
                this.requestUpdate(key, oldValue);
            }
        } else {
            if (!this.isServer && !this.isBootstrapping) {
                this.requestUpdate(key, oldValue);
            }
        }
        void newValue;
    }

    private _scheduleStateBroadcast(changedKey: string) {
        this.dirtyProperties.add(changedKey);
        if (!this.broadcastScheduled) {
            this.broadcastScheduled = true;
            queueMicrotask(() => { void this._flushStateBroadcast(); });
        }
    }

    private async _flushStateBroadcast(): Promise<void> {
        let snapshotTaken = false;
        let persisted: Promise<void> | undefined;
        try {
            const paths = new Set(this._dirtyPaths);
            this._dirtyPaths.clear();
            const ran = await this.runTasks(paths);
            if (!ran) {
                for (const p of paths) this._dirtyPaths.add(p);
            }
            const partialState: Record<string, any> = {};
            for (const key of this.dirtyProperties) {
                partialState[key] = this._stateContainer.getPublic(key);
            }
            // Clear first: a write during delivery needs a broadcast of its own.
            this.dirtyProperties.clear();
            this.broadcastScheduled = false;
            snapshotTaken = true;

            this._runtime?.broadcastState(partialState);
            persisted = this._runtime?.persistState();
        } catch (error) {
            logRuntimeFailure(this._failureContext(), 'delivery', 'COSSACK_RUNTIME_FAILED', error);
        } finally {
            if (!snapshotTaken) this.broadcastScheduled = false;
        }
        if (!persisted) return;
        try {
            await persisted;
        } catch (error) {
            logRuntimeFailure(this._failureContext(), 'delivery', 'COSSACK_RUNTIME_FAILED', error);
        }
    }

    private _setupServerMethodProxies() {
        setupServerMethodProxiesFn(this);
    }

    @Server()
    private proxyClientMethods() {
        const clientMethods = collectClientMethodMetadata(this.constructor);
        for (const key in clientMethods) {
            if (isSharedMethod(this.constructor, key)) continue;
            if (!this.hasMethod(key)) continue;

            this.setProperty(key, (...args: any[]) => {
                if (!this.isServer) {
                    console.warn(`[Cossack] Client method '${String(key)}' cannot be called from the client.`);
                    return;
                }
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

    public render(): TemplateResult | null { return null; }
    /** Runs on the server when the page renders, and before each server method that a browser calls over HTTP. */
    public async get(): Promise<any> {}
    /** Runs on the server when the page renders, and not for a server method call. */
    public init(): any {}

    public head(context: HeadContext): HeadValue {
        return {};
    }

    updated(changedProperties: Map<string | number | symbol, unknown>) {
        super.updated(changedProperties);
        // Child components keep the prototype method and must not replace the page head.
        if (!this.isServer && this.updateHead !== Cossack.prototype.updateHead) {
            this.updateHead();
        }
    }

    @Client()
    public updateHead() {
        const emptyCtx: HeadContext = { title: '', description: '', image: '', meta: [], links: [], scripts: [], tags: [] };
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
        // Component IDs must match those of a standalone RPC render.
        this.resetRenderState();
        enterRender();
        const pushedForDirectComposition = instanceStack[instanceStack.length - 1] !== this;
        if (pushedForDirectComposition) pushCurrentInstance(this);
        try {
            let output: unknown;
            if (this.loading.init && this.hasMethod('loadingTemplate')) {
                const method = this.getMethod('loadingTemplate');
                output = (method as any)();
            } else {
                output = this.render();
            }
            let template = output == null
                ? null
                : isTemplateResult(output) ? output : html`${output}`;
            attachTemplateOwner(template, this);

            const source = import.meta.env?.DEV ? (this.constructor as any).__source : undefined;
            if (template && source) {
                const Ctor = this.constructor as any;
                if (!Ctor.__devStrings) {
                    const marker = JSON.stringify(source);
                    const strings = [`<!--cossack-start:${marker}-->`, `<!--cossack-end:${marker}-->`];
                    (strings as any).raw = strings;
                    Ctor.__devStrings = strings;
                }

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
            return await (methodFn as any).call(this);
        }
        return false;
    }

    /** True while a navigation waits for `confirmNavigation()`. */
    public get navigationPending(): boolean {
        return this._heldNavigation !== null;
    }

    public _frameworkHoldNavigation(navigate: () => void): void {
        this._heldNavigation = navigate;
    }

    @Client()
    public confirmNavigation(allow: boolean) {
        const navigation = this._heldNavigation;
        this._heldNavigation = null;
        if (allow && navigation) {
            navigation();
        } else {
            this.requestUpdate();
        }
    }

    public _frameworkRetireChildren(): void {
        for (const child of this.activeComponents.values()) this._retiredServerComponents.add(child);
        this.activeComponents.clear();
    }

    /** A call renders the parents without their `server$` data. This starts the loads that were left out. */
    public _frameworkUnloadedResources(): Promise<unknown>[] {
        return [...this._ownServerResources ?? []].filter(([, entry]) => entry.loader && !entry.resolved && !entry.failed)
            .map(([name, entry]) => entry.pending ?? this._loadServerResource(name, entry));
    }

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

        const template = this._getWrappedTemplate();

        let res = '';
        if (template) {
            if (this.isServer) {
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
    
    /** A write during the commit would join the running update and be lost, so mark a second pass. */
    public override requestUpdate(name?: string, oldValue?: unknown) {
        if (this._updateCommitting) this._updateRerunRequested = true;
        return super.requestUpdate(name, oldValue);
    }

    protected async performUpdate() {
        return this._performOwnedUpdate(() => true, false);
    }

    public _frameworkRenderNavigation(isCurrent: () => boolean): Promise<boolean> {
        return this._performOwnedUpdate(isCurrent, true);
    }

    private async _performOwnedUpdate(isCurrent: () => boolean, propagateError: boolean) {
        const active = () => isCurrent() && !this.isInPhase(LifecyclePhase.Destroyed);
        if (!isCurrent()) return false;
        if (this._phase === LifecyclePhase.Destroyed) {
            return false;
        }

        await Promise.resolve();
        for (let wait = hydrationWait(this); wait; wait = hydrationWait(this)) await wait;

        if ((this._phase as LifecyclePhase) === LifecyclePhase.Destroyed || !isCurrent()) {
            leaveHydration(this);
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
                // Callers of `requestUpdate()` wait for the last pass.
                await Promise.resolve();
                if (!active()) break;
            }
        } finally {
            leaveHydration(this);
            this._updateRerunRequested = false;
            if (elementInternal.__updatePromise === pendingUpdate) {
                elementInternal.__changedProperties = new Map();
                elementInternal.__updatePromise = null;
            }
        }
        return shouldUpdate;
    }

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
                controllers.forEach((c: any) => { if (active()) c.hostUpdate?.(); });
                if (!active()) return false;

                if (!this.skipRenderTasks) {
                    const paths = new Set(this._dirtyPaths);
                    this._dirtyPaths.clear();
                    void this.runTasks(paths).then(ran => {
                        if (!ran) for (const p of paths) this._dirtyPaths.add(p);
                    });
                }

                if (!active()) return false;
                this.willUpdate(changedProperties);
                if (!isCurrent() || this.isInPhase(LifecyclePhase.Destroyed)) return false;

                elementInternal.__changedProperties = new Map();
                this._updateCommitting = true;
                this.resetRenderState();
                pushCurrentInstance(this);

                const template = this._getWrappedTemplate();

                if (!isCurrent() || this.isInPhase(LifecyclePhase.Destroyed)) {
                    popCurrentInstance();
                    return false;
                }
                elementInternal.__notifyListeners(template);

                popCurrentInstance();

                if (!active()) return false;
                this.updated(changedProperties);

                controllers.forEach((c: any) => { if (active()) c.hostUpdated?.(); });
            }
        } catch (e) {
            if (instanceStack[instanceStack.length - 1] === this) {
                popCurrentInstance();
            }
            if (propagateError) throw e;
            if (failureContext) logRuntimeFailure(failureContext, 'dispatch', 'COSSACK_RUNTIME_FAILED', e);
            else console.error('Error during update:', e);
            if (hotUpdates) hotUpdateFailed(this);
        } finally {
            this._updateCommitting = false;
        }
        return shouldUpdate;
    }

    /** Runs once in the browser after the first render. */
    public onMount(): void {}

    /** Runs before the component is destroyed. Close connections and timers here. */
    public onCleanup(): void {}

    /** Runs after the first load and each client navigation, on the App, the layouts, the page and the mounted components. */
    public onNavigateComplete(pathname: string): void {}

    public _frameworkMount(): void {
        this.setupVisibleTasks();
        this.setupRateLimitedMethods();
        this.setupEventListeners();
        this.onMount();
    }

    public _frameworkNavigateComplete(pathname: string): void {
        if (this.isInPhase(LifecyclePhase.Destroyed)) return;
        this.refreshVisibleTasks();
        this.onNavigateComplete(pathname);
    }

    private refreshVisibleTasks() {
        const visibleTasks = collectMethodRegistrations(this.constructor, 'cossack:visible-tasks');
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

    public static _onUpdateUrlState?: (
        sourceUrl: string, build: (current: string) => string,
        isCurrent: () => boolean, options?: NavigateOptions,
    ) => Promise<NavigateResult>;

    /** Change typed query values and navigate. */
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

    /** Navigate in the browser and wait for the result. */
    @Client()
    public navigate(url: string, options?: NavigateOptions): Promise<NavigateResult> {
        if (!Cossack._onNavigate) return Promise.resolve({ outcome: 'failed', url,
            error: new Error('[Cossack] Client navigation is not initialized.') });
        return Cossack._onNavigate(url, options);
    }

    /** Set to false for HTML that no browser hydrates, such as an email. */
    public static SSR_HYDRATABLE = true;

    public redirect(url: string, status?: RedirectStatusCode): Response | void;
    public redirect(url: string, options: {
        status?: RedirectStatusCode;
        types?: string[];
        scroll?: NavigateOptions['scroll'];
    }): Response | void;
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
                // `_onNavigate` also adds the history entry.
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
        return this._redirectResponse = this.c.redirect(url, status);
    }

    /** Go to the previous page of this site, or to `fallback`. On the server, return the result. */
    public back(fallback = '/'): Response | void {
        if (!this.isServer) {
            if (typeof history !== 'undefined' && history.length > 1) {
                history.back();
                return;
            }
            return this.redirect(fallback);
        }
        const referer = this.c.req.header('referer');
        let target = fallback;
        if (referer) {
            try { if (new URL(referer).origin === new URL(this.c.req.url).origin) target = referer; }
            catch { }
        }
        return this._redirectResponse = this.c.redirect(target, 302);
    }

    /** Run a change in a View Transition, or directly when the browser has none. */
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
            await this.requestUpdate();
        };
        // Older browsers never run the update of the object form.
        const transition = types?.length && supportsViewTransitionTypes()
            ? (document as any).startViewTransition({ update, types })
            : (document as any).startViewTransition(update);
        // A newer transition rejects `ready`, but the DOM update still finishes.
        void transition.ready.catch(() => {});
        void transition.finished.catch(() => {});
        await transition.updateCallbackDone;
        return result;
    }

    /** Runs the `@OnEvent(eventName)` methods of the page in every connected browser. */
    public broadcastEvent(eventName: string, ...payload: any[]) {
        if (!this.isServer) {
            console.warn('[Cossack] broadcastEvent() can only be called on the server.');
            return;
        }
        const owner = this._runtime ? this : (this.consume(RealtimeHostContext) ?? this.consume(RootContext) ?? this) as Cossack;
        if (owner._runtime) {
            owner._runtime.broadcastEvent(eventName, payload);
            return;
        }
        const transport = (Reflect.getMetadata('page:options', owner.constructor) as PageOptions | undefined)?.transport ?? 'http';
        // A realtime page also renders once over HTTP, before any browser is connected.
        if (transport !== 'http' && !owner.__cossack_httpCall) return;
        throw Object.assign(new Error(`[Cossack] broadcastEvent('${eventName}') in ${this.constructor.name} reaches no browser, because ${transport === 'http'
            ? `${owner.constructor.name} has no realtime transport. Write @Page({ transport: 'websocket' }) or @Page({ transport: 'sse' }) on ${owner.constructor.name}, or return the data from the method.`
            : `the method runs over HTTP. Remove the transport of ${this.constructor.name}, so that it uses the connection of ${owner.constructor.name}.`}`),
        { code: 'COSSACK_BROADCAST_UNAVAILABLE' });
    }

    public getInitialState(): SerializedComponentState {
        const ambient = this._ambientContext() as Context | undefined;
        const params = ambient?.req.param() || {};
        const requestUrl = ambient?.req.url;
        const destination = typeof requestUrl === 'string' ? new URL(requestUrl, 'https://cossack.invalid') : undefined;
        const boundary = this.isServer ? this.boundary : this._cossack_boundary;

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
        Object.assign(serializedState, this._serializeServerResources());

        const pageOptions: PageOptions | undefined = Reflect.getMetadata('page:options', this.constructor);
        if (pageOptions?.transport === 'http' || pageOptions?.transport === 'sse') {
            const children = this._childServerResources();
            if (children) serializedState.children = children;
            return serializedState;
        }

        const childrenState: Record<string, SerializedComponentState> = {};
        for (const [id, comp] of this.activeComponents) {
            childrenState[id] = comp.getInitialState();
        }
        serializedState.children = childrenState;

        return serializedState;
    }

    private _childServerResources(): Record<string, SerializedComponentState> | undefined {
        const states: Record<string, SerializedComponentState> = {};
        for (const [id, child] of this.activeComponents) {
            const own = child._serializeServerResources();
            const children = child._childServerResources();
            if (Object.keys(own).length || children) states[id] = { public: {}, ...own, ...(children ? { children } : {}) };
        }
        return Object.keys(states).length ? states : undefined;
    }

    private _serializeServerResources(): Pick<SerializedComponentState, 'serverResources' | 'forms'> {
        const resolved = [...this._ownServerResources ?? []].filter(([, entry]) => entry.resolved);
        const forms = serializeForms(this);
        return { ...(forms ? { forms } : {}), ...(resolved.length ? { serverResources: Object.fromEntries(
            resolved.map(([name, entry]) => [name, { argsKey: entry.argsKey, value: entry.value }])) } : {}) };
    }

    public getPublicState(): Record<string, unknown> {
        return this._readPublicState('public state');
    }

    private _stateSerializationWarned?: Map<string, string>;
    private _readPublicState(boundary: string): Record<string, unknown> {
        const state = this._plainStateKeys
            ? Object.fromEntries(this._plainStateKeys.map(key => [key, this.getProperty(key)]))
            : this._stateContainer.getPublicState();
        if (import.meta.env?.DEV === true) {
            for (const [field, value] of Object.entries(state)) {
                const issue = describeUnsupportedStateValue(value, `state.${field}`);
                if (!issue) { this._stateSerializationWarned?.delete(field); continue; }
                if (this._stateSerializationWarned?.get(field) === issue) continue;
                (this._stateSerializationWarned ??= new Map()).set(field, issue);
                console.warn(`[Cossack] Unsupported public state on ${this.constructor.name} field '${field}' ` +
                    `during ${boundary}: ${issue}. Use plain data, Date, Map, Set or bigint, or keep browser-owned values in @ClientState/@ClientStore.`);
            }
        }
        return state;
    }


    /** The state of the SSE and WebSocket connections. */
    public get realtime(): RealtimeStatusRecord {
        return realtimeStatus(this);
    }

    public destroy() {
        leaveHydration(this);
        if (this._phase === LifecyclePhase.Destroyed) return;
        this._transitionToPhase(LifecyclePhase.Destroyed, [
            LifecyclePhase.Creating,
            LifecyclePhase.Bootstrapping,
            LifecyclePhase.Mounted,
            LifecyclePhase.Updating
        ]);

        this._navigationClientDraft = undefined;
        if (this._taskExecutions.size) {
            for (const controller of this._taskExecutions.values()) controller.abort();
            this._taskExecutions.clear();
        }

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
        // `clear()` allocates a new table, also for an empty collection, and most components have no children.
        if (this._retiredServerComponents.size || this.activeComponents.size) {
            for (const child of new Set([...this._retiredServerComponents, ...this.activeComponents.values()])) {
                release(() => child._destroyAsChild());
            }
            this._retiredServerComponents.clear();
            this.activeComponents.clear();
        }
        release(() => this.onCleanup());
        for (const cleanup of this._serviceInjectionCleanups?.values() ?? []) release(cleanup);
        this._serviceInjectionCleanups?.clear();
        for (const taskKey of [...this._taskCleanups?.keys() ?? []]) {
            release(() => this._runTaskCleanup(taskKey));
        }
        this._taskCleanups?.clear();
        for (const cleanup of this._taskCleanupPending?.values() ?? []) release(() => cleanup);
        if (!this.isServer) {
            release(() => disconnectWebSocket(this));

            release(() => disconnectSSE(this));

            this._visibleTaskObservers?.forEach(({ observer }) => release(() => observer.disconnect()));
            this._visibleTaskObservers?.clear();

            this.eventCleanupFns.forEach(cleanup => release(cleanup));
            this.eventCleanupFns = [];

            this._storeProxies?.clear();
        }
        if (this._ownsServiceScope || this._serviceScopeLifetime) {
            const scope = this._serviceScopeLifetime ?? this._serviceScope;
            // Asynchronous cleanup hooks can still use the services.
            const facilities = this._navigationScopeRemoval ? [...pending, this._navigationScopeRemoval] : pending;
            release(() => facilities.length
                ? Promise.all(facilities).then(() => scope?.disposeAsync())
                : scope?.disposeAsync());
            this._ownsServiceScope = false;
            this._serviceScopeLifetime = undefined;
        }
        this._ownServerResources?.clear();
        this._resourceReconciliations = undefined;
        const syncErrors = errors.slice();
        if (pending.length) {
            const failureContext = this._failureContext();
            this._cleanupCompletion = Promise.all(pending).then(() => errors);
            void this._cleanupCompletion.then(allErrors => {
                for (const error of allErrors.slice(syncErrors.length)) {
                    if (this.isServer) logRuntimeFailure(failureContext, 'component-cleanup', 'COSSACK_COMPONENT_CLEANUP_FAILED', error);
                    else console.error(`[Cossack] Error cleaning up ${this.constructor.name}:`, error);
                }
            });
        } else if (errors.length) {
            this._cleanupCompletion = Promise.resolve(errors);
        } else {
            this._cleanedUp = true;
        }
        if (syncErrors.length) throw new AggregateError(syncErrors, `[Cossack] Failed to clean up ${this.constructor.name}.`);
    }

    /** Returns a promise only if there is something to wait for. A page can have hundreds of children. */
    private _destroyAsChild(): Promise<void> | undefined {
        if (this.destroy !== Cossack.prototype.destroy || this.destroyAsync !== Cossack.prototype.destroyAsync) return this.destroyAsync();
        try { this.destroy(); } catch (error) {
            if (!this._cleanupCompletion) return Promise.reject(error);
        }
        return this._cleanedUp ? undefined : this.destroyAsync();
    }

    public async destroyAsync(): Promise<void> {
        try { this.destroy(); } catch (error) {
            if (!this._cleanupCompletion && !this._cleanedUp) throw error;
        }
        const errors = await this._cleanupCompletion;
        if (errors?.length) throw new AggregateError(errors, `[Cossack] Failed to clean up ${this.constructor.name}.`);
    }
}
