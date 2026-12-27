import { createHookRegistry, type HookRegistry } from '@cossackframework/core/hooks';
import type { RomeDB, WorkLimits } from '@cossackframework/romedb';
import { SiteActivation } from './activation';
import { SiteDefinitions } from './definitions';
import type { CmsHost, CmsOptions } from './host';
import type { PluginRunner } from './isolation';
import { memoryPeople, type PeoplePort } from './people';
import { PluginRuntime } from './plugin-runtime';
import type { ThemeInfo } from './themes';

export const DEFAULT_RESERVED_PATHS: readonly string[] = Object.freeze(['api', 'auth', 'dashboard', 'feed', 'media', 'preview', 'search', 'author', 'indexnow', 'sitemaps']);

/** The state that the namespaces of `CmsHost` share. Nothing outside this folder gets it. */
export class HostKernel {
    readonly host: CmsHost;
    readonly db: RomeDB;
    readonly network: RomeDB;
    readonly site: string;
    readonly hooks: HookRegistry;
    readonly now: () => number;
    readonly fetch: typeof globalThis.fetch;
    readonly people: PeoplePort;
    readonly runner: PluginRunner | null;
    readonly secrets: (name: string) => string | undefined;
    readonly env: Readonly<Record<string, unknown>>;
    readonly mailFrom: string;
    readonly reservedPaths: ReadonlySet<string>;
    readonly readLimits: WorkLimits;
    readonly writeLimits: WorkLimits;
    readonly themes = new Map<string, ThemeInfo>();
    readonly definitions: SiteDefinitions;
    readonly activation: SiteActivation;
    readonly runtime: PluginRuntime;

    constructor(host: CmsHost, options: CmsOptions) {
        this.host = host;
        this.db = options.db;
        this.network = options.network ?? options.db;
        this.site = options.site ?? 'main';
        this.hooks = options.hooks ?? createHookRegistry();
        this.now = options.now ?? Date.now;
        this.fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
        this.people = options.people ?? memoryPeople({ now: this.now });
        this.runner = options.runner ?? null;
        this.secrets = options.secrets ?? (() => undefined);
        this.env = options.env ?? {};
        this.mailFrom = options.mailFrom ?? 'no-reply@example.com';
        this.reservedPaths = new Set(options.reservedPaths ?? DEFAULT_RESERVED_PATHS);
        this.readLimits = { rowsRead: 50_000, vmSteps: 2_000_000, ...options.workLimits?.read };
        this.writeLimits = { rowsRead: 50_000, rowMutations: 1_000, vmSteps: 2_000_000, ...options.workLimits?.write };
        this.definitions = new SiteDefinitions(this);
        this.activation = new SiteActivation(this, options.activationTtlMs === undefined ? {} : { ttlMs: options.activationTtlMs });
        this.runtime = new PluginRuntime(this);
        this.definitions.declareResources(options);
        for (const registration of options.plugins ?? []) this.runtime.add(registration);
        this.runtime.resolvePoints();
        this.definitions.declareTypes(options);
    }

    purgeSite(reason: string): Promise<void> {
        return this.purgeLater(reason, {});
    }

    async purgeLater(reason: string, input: { tags?: readonly string[]; urls?: readonly string[] }): Promise<void> {
        if (input.tags && !input.tags.length && !input.urls?.length) return;
        try { await this.host.purge.queue(reason, input); }
        catch (error) { console.error(`[cms] could not queue a cache purge (${reason})`, error); }
    }
}
