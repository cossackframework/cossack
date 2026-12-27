import type { CmsPluginManifest } from './manifest';
import type { Principal } from './permissions';

/** Increase it when either side changes what a call means. */
export const ISOLATE_PROTOCOL = 1;

export interface IsolatePoint {
    readonly name: string;
    readonly kind: 'action' | 'filter';
    readonly version: number;
    readonly timeoutMs: number;
}

export type IsolateRun =
    | { readonly kind: 'action'; readonly point: string; readonly payload: unknown }
    | { readonly kind: 'filter'; readonly point: string; readonly value: unknown; readonly input: unknown }
    | { readonly kind: 'block'; readonly name: string; readonly data: { readonly [field: string]: unknown } }
    | { readonly kind: 'command'; readonly name: string; readonly input: { readonly [name: string]: string | number | boolean }; readonly principal: Principal }
    | { readonly kind: 'job'; readonly name: string; readonly payload: unknown; readonly scheduledAt: number | null; readonly principal: Principal };

export interface IsolateCall {
    readonly protocol: typeof ISOLATE_PROTOCOL;
    /** Registrations are kept per site, because `register()` may read the site's settings. */
    readonly site: string;
    /** Unix milliseconds. The bridge refuses calls after this time. */
    readonly deadline: number;
    readonly resources: readonly string[];
    readonly points: readonly IsolatePoint[];
    readonly payments: string | null;
    readonly run: IsolateRun;
}

export const ISOLATE_MEMBERS = [
    'settings.get', 'settings.all',
    'resource.get', 'resource.list', 'resource.count', 'resource.search', 'resource.create', 'resource.update', 'resource.delete',
    'cms.batch',
    'fetch',
    'files.upload', 'files.get', 'files.list', 'files.open', 'files.update', 'files.delete',
    'mail.send',
    'jobs.enqueue',
    'blocks.refresh',
    'users.get', 'users.findByEmail', 'users.list', 'users.create', 'users.setMeta',
    'cache.get', 'cache.set', 'cache.delete',
    'secrets.get',
    'ai.complete',
    'payments.checkout',
    'hooks.doAction', 'hooks.applyFilters',
] as const;

export type IsolateMember = typeof ISOLATE_MEMBERS[number];

export interface IsolateBridge {
    call(member: IsolateMember, args: readonly unknown[]): Promise<unknown>;
}

export interface IsolateEntrypoint {
    run(call: IsolateCall, bridge: IsolateBridge): Promise<unknown>;
}

/** The names, without the plugin's prefix, of the blocks that server code draws. */
export function serverBlocks(manifest: CmsPluginManifest): Set<string> {
    return new Set((manifest.blocks ?? []).filter(block => block.server === true).map(block => block.name.slice(block.name.indexOf('/') + 1)));
}
