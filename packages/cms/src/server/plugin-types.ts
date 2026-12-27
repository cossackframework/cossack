import type { ActionHandler, ActionPoint, ActionReport, FilterHandler, FilterPoint, InvokeOptions } from '@cossackframework/core/hooks';
import type { RomeDB } from '@cossackframework/romedb';
import type { Block } from '../blocks';
import type { CmsPluginManifest } from '../manifest';
import type { Principal } from '../permissions';
import type { RecordMeta, RecordOf, RecordShape } from '../records';
import type { ResourceAction } from '../resource';
import type { PluginAi, PluginCache, PluginFiles, PluginJobs, PluginMail, PluginPayments, PluginSecrets, PluginUsers } from './capabilities';
import type { CmsHost } from './host';
import type { NetworkPluginState } from './network-policy';
import type { BatchGuard, BatchWrite, OperationContext, ResourceRepository } from './repository';

export interface PluginRegistrationLike {
    readonly name: string;
    readonly version: string;
    readonly manifest?: { readonly [field: string]: unknown };
    readonly module?: { readonly [name: string]: unknown } | null;
    readonly ui?: { readonly [name: string]: unknown } | null;
    readonly templates?: { readonly [stem: string]: { readonly [name: string]: unknown } };
    readonly assets?: { readonly [path: string]: string };
    readonly isolation?: {
        readonly mode: 'isolated' | 'app';
        readonly reason?: string;
        readonly code?: string;
        readonly hash?: string;
        readonly bytes?: number;
    };
}

export interface CommandContext {
    readonly principal: Principal;
    readonly signal?: AbortSignal;
}

export type CommandHandler = (input: { readonly [name: string]: string | number | boolean }, context: CommandContext) => unknown | Promise<unknown>;

/** A block as server code returns it. The site gives each block its ID. */
export interface DrawnBlock {
    readonly type: string;
    readonly data?: { readonly [field: string]: unknown };
    readonly layout?: Block['layout'];
    readonly style?: Block['style'];
    readonly children?: readonly DrawnBlock[];
}

export type BlockDrawer = (data: { readonly [field: string]: unknown }, context: { readonly signal: AbortSignal }) => readonly DrawnBlock[] | Promise<readonly DrawnBlock[]>;

export interface PluginContext {
    readonly name: string;
    readonly version: string;
    readonly resources: readonly string[];
    readonly hooks: {
        addAction<P>(point: ActionPoint<P>, handler: ActionHandler<P>, options?: { priority?: number }): void;
        addFilter<V, I>(point: FilterPoint<V, I>, handler: FilterHandler<V, I>, options?: { priority?: number }): void;
        point<P>(name: string, kind: 'action'): ActionPoint<P>;
        point<V, I = undefined>(name: string, kind: 'filter'): FilterPoint<V, I>;
        /** Nothing runs while the plugin is inactive. */
        doAction<P>(point: ActionPoint<P>, payload: P, options?: InvokeOptions): Promise<ActionReport>;
        applyFilters<V, I>(point: FilterPoint<V, I>, value: V, input: I, options?: InvokeOptions): Promise<V>;
    };
    /** Runs with `cossack <plugin>:<command>`. */
    readonly commands: { add(name: string, handler: CommandHandler): void };
    readonly blocks: {
        /** Draws a block that the manifest declares with `"server": true`. */
        add(name: string, draw: BlockDrawer): void;
        /** Removes the pages that show a block of this plugin from the page cache. */
        refresh(): Promise<void>;
    };
    readonly cms: PluginCms;
    readonly settings: {
        get(name: string): Promise<unknown>;
        all(): Promise<Readonly<Record<string, unknown>>>;
    };
    readonly fetch: typeof globalThis.fetch;
    readonly files: PluginFiles;
    readonly mail: PluginMail;
    readonly jobs: PluginJobs;
    readonly users: PluginUsers;
    readonly cache: PluginCache;
    readonly secrets: PluginSecrets;
    readonly ai: PluginAi;
    readonly payments: PluginPayments;
    /** Needs `permissions.unrestricted` and a grant from a network admin. */
    readonly unrestricted: () => Promise<PluginUnrestricted>;
}

export interface PluginUnrestricted {
    readonly db: RomeDB;
    readonly host: CmsHost;
    readonly env: Readonly<Record<string, unknown>>;
}

export interface PluginCms {
    resource<const Id extends string>(id: Id): PluginResource<RecordOf<Id>>;
    batch(writes: readonly BatchWrite[], context: OperationContext & { readonly guards?: readonly BatchGuard[] }): Promise<(RecordShape | null)[]>;
}

export type PluginResource<R extends RecordMeta = RecordShape> = Pick<ResourceRepository<R>, 'get' | 'list' | 'count' | 'search' | 'create' | 'update' | 'delete'> & {
    checkGrant(action: ResourceAction): Promise<void>;
};

export interface PluginAuthorView { readonly name: string; readonly url: string; readonly email: string }

export interface PluginStatus {
    readonly name: string;
    readonly version: string;
    readonly description: string;
    readonly author: PluginAuthorView | null;
    readonly logo: string | null;
    readonly cover: string | null;
    readonly themeOnly: boolean;
    readonly unrestricted: boolean;
    readonly runtime: 'isolated' | 'app';
    readonly runtimeReason?: string;
    readonly active: boolean;
    readonly reason?: string;
    readonly missing: readonly string[];
    readonly requests: readonly string[];
    readonly network: NetworkPluginState;
}

export interface ActivationStatus {
    readonly resources: { readonly id: string; readonly active: boolean }[];
    readonly plugins: readonly PluginStatus[];
}

export interface HostedPlugin {
    readonly registration: PluginRegistrationLike;
    readonly manifest: CmsPluginManifest;
    readonly problems: readonly string[];
    readonly resources: readonly string[];
    readonly requested: readonly string[];
    readonly commands: Map<string, CommandHandler>;
    readonly blocks: Map<string, BlockDrawer>;
}

export const PLUGIN_ENABLED = 'plugin:enabled';

export function authorOf(plugin: HostedPlugin): { author: PluginAuthorView | null } {
    const author = plugin.manifest.author;
    if (!author || typeof author !== 'object' || typeof author.name !== 'string') return { author: null };
    return { author: { name: author.name.trim(), url: typeof author.url === 'string' ? author.url : '', email: typeof author.email === 'string' ? author.email : '' } };
}

export function artwork(plugin: HostedPlugin): { logo: string | null; cover: string | null } {
    const assets = plugin.registration.assets ?? {};
    const pick = (declared: unknown, name: string) => (typeof declared === 'string' ? assets[declared] : undefined)
        ?? ['svg', 'png', 'webp', 'jpg', 'jpeg', 'gif', 'avif'].map(extension => assets[`assets/${name}.${extension}`]).find(Boolean) ?? null;
    return { logo: pick(plugin.manifest.logo, 'logo'), cover: pick(plugin.manifest.cover, 'cover') };
}

export function isThemeOnly(manifest: CmsPluginManifest): boolean {
    return manifest.theme !== undefined && manifest.settings === undefined && !manifest.resources?.length && !manifest.collections?.length && !manifest.blocks?.length && !manifest.hooks?.length && !manifest.commands?.length
        && !Object.keys(manifest.ui?.slots ?? {}).length && !Object.keys(manifest.permissions?.resources ?? {}).length && !manifest.permissions?.network?.length && !manifest.permissions?.define?.length && manifest.permissions?.unrestricted !== true;
}
