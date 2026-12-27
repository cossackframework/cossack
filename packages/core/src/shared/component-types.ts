import type { TemplateResult, CossackElement } from '@cossackframework/renderer';
import type { Context } from 'hono';
import type { User } from './user';
import type { HydratedContext } from './context';
import type { FormSnapshot } from './form';

export enum LifecyclePhase {
    /** Built, but not bootstrapped or connected yet. */
    Creating = 'Creating',
    Bootstrapping = 'Bootstrapping',
    /** Ready and idle. */
    Mounted = 'Mounted',
    Updating = 'Updating',
    Destroyed = 'Destroyed',
}

export interface ComponentState {
    public: Record<string, unknown>;
    internal: Record<string, unknown>;
    children: Record<string, SerializedComponentState>;
}

export interface CossackBoundaryInfo {
    type: '404' | 'error';
    /** The response status, such as 403, 404 or 500. */
    status: number;
    /** The value of the `X-Cossack-Request-Id` response header. */
    requestId?: string;
}

export const BOUNDARY_CONTEXT_KEY = 'cossack.boundary';

export function readBoundaryInfo(value: unknown): CossackBoundaryInfo | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const { type, status, requestId } = value as Record<string, unknown>;
    if ((type !== '404' && type !== 'error') || typeof status !== 'number' || !Number.isInteger(status)) return undefined;
    return { type, status, ...(typeof requestId === 'string' && requestId ? { requestId } : {}) };
}

export interface SerializedComponentState {
    public: Record<string, unknown>;
    /** The signature of the locked fields in `public`. */
    seal?: string;
    services?: Record<string, Record<string, unknown>>;
    internal?: Record<string, unknown>;
    metadata?: {
        componentId: string;
        /** @deprecated Use routePath instead - kept for backward compatibility */
        componentPath?: string;
        routePath?: string;
        pathname?: string;
        url?: string;
        params?: Record<string, string>;
        boundary?: CossackBoundaryInfo;
    };
    /** The browser-visible user. Only the root of the page payload carries it. */
    user?: User;
    realtimeTarget?: string;
    /** `null` means that the server gave no connection for this request. */
    realtime?: { owner: 'page' | 'layout'; target: string } | null;
    realtimeComponents?: Record<string, string>;
    children?: Record<string, SerializedComponentState>;
    componentRouteId?: string;
    appRouteId?: string;
    routePath?: string;
    transport?: string;
    scopeKey?: string;
    serverResources?: Record<string, { argsKey: string; value: unknown }>;
    forms?: Record<string, FormSnapshot>;
    runtime?: Record<string, unknown>;
}

export interface CossackOptions {
  Channels?: string;
}

export interface CossackRuntimeInfo extends Record<string, unknown> {
  /** `web`, unless a runtime adapter sets another name. */
  platform: string;
  adapter?: string;
}

export interface BootstrapOptions {
  container?: Element | string;
  initialState?: any;
  context?: Context | HydratedContext;
  user?: User;
  env?: any;
  runtime?: CossackRuntimeInfo;
  page?: string;
  skipInit?: boolean;
  /** HTTP method handlers set this, so `get()` does not run before `post()` or twice for a GET. */
  skipGet?: boolean;
  /** Do not run `onMount()` and `clientInit()` yet. */
  deferMount?: boolean;
  stageNavigation?: boolean;
}

export type DynamicFunction = (...args: unknown[]) => unknown;

export type ComponentMethods = Record<string, DynamicFunction>;

export interface CossackElementInternal {
    __parent?: CossackElement & { registerComponent?(comp: any): void };
    __changedProperties: Map<string | number | symbol, unknown>;
    __updatePromise: Promise<boolean> | null;
    __controllers: unknown[];
    __notifyListeners(template: TemplateResult | null): void;
}

export interface CossackInternalState {
    __INITIAL_STATE__?: SerializedComponentState;
}

export interface DynamicPropertyAccess {
    [key: string]: unknown;
}

export const RESERVED_STATE_KEYS: ReadonlySet<string> = new Set([
    'loading',
    'isServer',
    'params',
    // Copying these onto an instance would change its prototype.
    '__proto__',
    'constructor',
    'prototype',
]);
