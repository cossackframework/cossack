import { createContext } from '@cossackframework/renderer';
import './metadata';
import type { PageOptions } from './decorators';

export const REALTIME_COMPONENT_ID_PROPERTY = '__cossackRealtimeId';

/** Own property only, because a subclass is another component. */
export function realtimeComponentId(constructor: unknown): string | undefined {
    if (typeof constructor !== 'function' || !Object.hasOwn(constructor, REALTIME_COMPONENT_ID_PROPERTY)) return undefined;
    const id = (constructor as unknown as Record<string, unknown>)[REALTIME_COMPONENT_ID_PROPERTY];
    return typeof id === 'string' && id ? id : undefined;
}

function transportOf(constructor: unknown): PageOptions['transport'] {
    return typeof constructor === 'function'
        ? (Reflect.getMetadata('page:options', constructor) as PageOptions | undefined)?.transport
        : undefined;
}

export function isRealtimeComponent(component: unknown): boolean {
    const constructor = (component as { constructor?: unknown } | null)?.constructor;
    return transportOf(constructor) === 'durable-object' && realtimeComponentId(constructor) !== undefined;
}

export function isRealtimeHost(host: unknown): boolean {
    const transport = transportOf((host as { constructor?: unknown } | null)?.constructor);
    return transport === 'durable-object' || transport === 'websocket';
}

export const RealtimeHostContext = createContext<object | null>(null);

export interface RealtimeDescriptor {
    owner: 'page' | 'layout';
    target: string;
}

/** `null` means the server gave no connection. `undefined` means the state does not say. */
export function readRealtimeDescriptor(state: unknown): RealtimeDescriptor | null | undefined {
    if (!state || typeof state !== 'object') return undefined;
    if (Object.hasOwn(state, 'realtime')) {
        const value = (state as { realtime?: unknown }).realtime;
        if (!value || typeof value !== 'object') return null;
        const { owner, target } = value as Record<string, unknown>;
        return (owner === 'page' || owner === 'layout') && typeof target === 'string' && target ? { owner, target } : null;
    }
    const target = (state as { realtimeTarget?: unknown }).realtimeTarget;
    return typeof target === 'string' && target ? { owner: 'page', target } : undefined;
}
