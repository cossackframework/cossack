import type { CollectionDefinition } from '../collections';
import { CmsError } from '../errors';
import { UNRESTRICTED_GRANT } from '../manifest';
import { systemPrincipal } from '../permissions';
import { declarationHash, type Resource } from '../resource';
import { HOST_STEPS, HOST_TABLES, hostSchemaMismatch, unknownHostSteps } from './host-schema';
import type { HostKernel } from './kernel';
import { pluginState, readPolicy, type NetworkPolicy } from './network-policy';
import { seedFieldGroups, seedPatterns, seedRoles } from './plugin-seeds';
import { artwork, authorOf, isThemeOnly, PLUGIN_ENABLED, type ActivationStatus, type HostedPlugin, type PluginStatus } from './plugin-types';
import { migrate, planSchema, readCatalog, type MigrationReport, type SchemaPlan } from './schema';
import { sharedRead } from './shared-read';
import { seedThemeGroups } from './themes';

export interface Activation {
    readonly hashes: ReadonlyMap<string, string>;
    readonly grants: ReadonlyMap<string, ReadonlySet<string>>;
    readonly hostVersions: ReadonlySet<number>;
    readonly policy: NetworkPolicy;
}

export class SiteActivation {
    readonly #kernel: HostKernel;
    readonly #activationTtl: number;
    activePlugins: ReadonlySet<string> = new Set<string>();
    #activation: { at: number; state: Promise<Activation> } | undefined;
    #definitions: { at: number; state: Promise<void> } | undefined;
    #upgrading: Promise<void> | undefined;
    #seedingTheme = false;
    #installed = false;

    constructor(kernel: HostKernel, options: { ttlMs?: number }) {
        this.#kernel = kernel;
        this.#activationTtl = options.ttlMs ?? 30_000;
    }

    /** The next check reads the grants and the schema state again. */
    forget(): void {
        this.#activation = undefined;
    }

    expire(): void {
        this.#activation = undefined;
        this.#definitions = undefined;
    }

    ready(options: { force?: boolean } = {}): Promise<void> {
        return sharedRead(() => this.#ready(options));
    }

    #ready(options: { force?: boolean }): Promise<void> {
        const now = this.#kernel.now();
        if (options.force || !this.#definitions || now - this.#definitions.at > this.#activationTtl) {
            // Do not start the activation reads here. On Workers it made every later request hang.
            const state = this.#kernel.definitions.load().then(() => options.force ? undefined : this.#upgrade()).then(() => this.refreshPlugins());
            this.#definitions = { at: now, state };
            state.catch(() => { this.#definitions = undefined; });
        }
        return this.#definitions.state;
    }

    async refreshPlugins(): Promise<void> {
        const state = await this.state().catch(() => null);
        const active = new Set<string>();
        if (state) for (const plugin of this.#kernel.runtime.plugins.values()) if ((await this.pluginStatus(plugin, state)).active) active.add(plugin.manifest.name);
        this.activePlugins = active;
        // Storing the groups loads the definitions again, so this guard stops a loop.
        if (state?.hostVersions.has(1) && !this.#seedingTheme) {
            this.#seedingTheme = true;
            try { await seedThemeGroups(this.#kernel, await this.#kernel.host.themes.active().catch(() => null)); }
            finally { this.#seedingTheme = false; }
        }
    }

    async #upgrade(): Promise<void> {
        const state = await this.state();
        if (!state.hostVersions.has(1)) return;
        const hostPending = HOST_STEPS.some(step => !state.hostVersions.has(step.version));
        const stale: string[] = [];
        for (const collection of this.#kernel.definitions.collections.values()) {
            const resource = this.#kernel.definitions.resources.get(`cms/${collection.name}`);
            if (resource && state.hashes.get(resource.id) !== await declarationHash(resource)) stale.push(resource.id);
        }
        for (const resource of this.#kernel.definitions.resources.values()) {
            if (resource.internal && state.hashes.get(resource.id) !== await declarationHash(resource)) stale.push(resource.id);
        }
        const networkActive = [...this.#kernel.runtime.plugins.values()].filter(plugin => !plugin.problems.length && pluginState(state.policy, plugin.manifest.name) === 'network');
        for (const id of networkActive.flatMap(plugin => plugin.resources)) {
            const resource = this.#kernel.definitions.resources.get(id);
            if (resource && !stale.includes(id) && state.hashes.get(id) !== await declarationHash(resource)) stale.push(id);
        }
        if (hostPending || stale.length) {
            this.#upgrading ??= migrate(this.#kernel.db, this.#kernel.definitions.stored, { now: this.#kernel.now, only: stale }).then(report => {
                if (report.failed) console.error(`[cms] could not upgrade the schema: ${report.failed.message}`);
            }).catch(error => console.error('[cms] could not upgrade the schema', error)).finally(() => {
                this.#upgrading = undefined;
                this.#activation = undefined;
                this.#installed = false;
            });
            await this.#upgrading;
        }
        for (const plugin of networkActive) {
            if (plugin.manifest.fieldGroups?.length && !this.#kernel.definitions.groups.some(group => group.plugin === plugin.manifest.name)) await seedFieldGroups(this.#kernel, plugin, systemPrincipal('network')).catch(error => console.error(`[cms] could not add the field groups of ${plugin.manifest.name}`, error));
            await seedPatterns(this.#kernel, plugin, systemPrincipal('network'), { onlyIfNone: true }).catch(error => console.error(`[cms] could not add the patterns of ${plugin.manifest.name}`, error));
            await seedRoles(this.#kernel, plugin, { onlyIfNone: true }).catch(error => console.error(`[cms] could not add the roles of ${plugin.manifest.name}`, error));
        }
    }

    async assertActive(resource: Resource, options: { fresh?: boolean } = {}): Promise<void> {
        const collection = resource.owner === 'cms' && this.#kernel.definitions.collections.has(resource.name);
        const recorded = async () => {
            if (!(options.fresh && collection)) return (await this.state()).hashes.get(resource.id);
            const result = await this.#kernel.db.read([{ rql: 'SELECT declaration_hash FROM cms_schema_state WHERE resource = $id', params: { $id: resource.id } }]);
            return result.results[0]!.rows[0]?.[0] as string | undefined;
        };
        let current = this.#kernel.definitions.resources.get(resource.id) ?? resource;
        let hash = await recorded();
        if (hash !== await declarationHash(current) && collection) {
            this.#activation = undefined;
            await this.ready({ force: true });
            current = this.#kernel.definitions.resources.get(resource.id) ?? current;
            hash = await recorded();
        }
        if (hash !== await declarationHash(current)) {
            throw new CmsError('CMS_UNAVAILABLE', `${resource.id} is waiting for a schema migration.`, { lasting: true });
        }
        const owner = collection ? this.#kernel.definitions.collections.get(resource.name)?.plugin ?? resource.owner : resource.owner;
        const plugin = this.#kernel.runtime.plugins.get(owner);
        if (plugin && !(await this.pluginStatus(plugin, await this.state())).active) throw new CmsError('CMS_UNAVAILABLE', `Plugin ${owner} is not active.`, { lasting: true });
    }

    async status(): Promise<ActivationStatus> {
        const state = await this.state();
        const resources = await Promise.all(this.#kernel.definitions.visible.map(async resource => ({ id: resource.id, active: state.hashes.get(resource.id) === await declarationHash(resource) })));
        const plugins = await Promise.all([...this.#kernel.runtime.plugins.values()].map(plugin => this.pluginStatus(plugin, state)));
        return { resources, plugins };
    }

    async plan(options: { signal?: AbortSignal } = {}): Promise<SchemaPlan> {
        return planSchema(this.#kernel.definitions.stored, await readCatalog(this.#kernel.db, this.#kernel.definitions.stored.map(resource => resource.storage), options));
    }

    async migrate(options: { signal?: AbortSignal } = {}): Promise<MigrationReport> {
        const report = await migrate(this.#kernel.db, this.#kernel.definitions.stored, { ...options, now: this.#kernel.now });
        this.#activation = undefined;
        return report;
    }

    async installed(): Promise<boolean> {
        if (this.#installed) return true;
        const result = await this.#kernel.db.read([{ rql: 'INFO FOR DB' }]);
        const tables = new Set(((result.results[0]!.rows[0]![0] as { tables?: { name: string }[] }).tables ?? []).map(table => table.name));
        this.#installed = HOST_TABLES.every(name => tables.has(name));
        return this.#installed;
    }

    shown(collection: CollectionDefinition): boolean {
        return !collection.plugin || this.activePlugins.has(collection.plugin);
    }

    async pluginActive(name: string): Promise<boolean> {
        const plugin = this.#kernel.runtime.plugins.get(name);
        return plugin ? (await this.pluginStatus(plugin, await this.state())).active : false;
    }

    async pluginStatus(plugin: HostedPlugin, state: Activation): Promise<PluginStatus> {
        const themeOnly = isThemeOnly(plugin.manifest);
        const network = themeOnly ? 'available' : pluginState(state.policy, plugin.manifest.name);
        const base = { name: plugin.registration.name, version: plugin.registration.version, description: typeof plugin.manifest.description === 'string' ? plugin.manifest.description : '', ...authorOf(plugin), ...artwork(plugin), themeOnly,
            unrestricted: plugin.requested.includes(UNRESTRICTED_GRANT), requests: [PLUGIN_ENABLED, ...plugin.requested], network,
            runtime: plugin.registration.isolation?.mode === 'isolated' ? 'isolated' as const : 'app' as const,
            ...(plugin.registration.isolation?.mode === 'app' && plugin.registration.isolation.reason ? { runtimeReason: plugin.registration.isolation.reason } : {}) };
        if (plugin.problems.length) return { ...base, active: false, reason: `Invalid manifest: ${plugin.problems.join(' ')}`, missing: [] };
        if (themeOnly) return { ...base, active: true, missing: [] };
        if (network === 'hidden') return { ...base, active: false, reason: 'Hidden by the network.', missing: [] };
        const unmigrated: string[] = [];
        for (const id of [...plugin.resources, ...(plugin.manifest.collections ?? []).map(collection => `cms/${collection.name}`)]) {
            const resource = this.#kernel.definitions.resources.get(id);
            if (!resource || state.hashes.get(id) !== await declarationHash(resource)) unmigrated.push(id);
        }
        const granted = this.granted(plugin.manifest.name, state);
        const missing = [PLUGIN_ENABLED, ...plugin.requested].filter(grant => !granted.has(grant));
        if (unmigrated.length) return { ...base, active: false, reason: `Waiting for a migration of ${unmigrated.join(', ')}.`, missing };
        if (missing.length && network === 'network') return { ...base, active: false, reason: `Needs the network's grant for ${missing.join(', ')}.`, missing };
        if (missing.length) return { ...base, active: false, reason: granted.size ? `Needs a new grant for ${missing.join(', ')}.` : 'Not enabled.', missing };
        return { ...base, active: true, missing: [] };
    }

    granted(name: string, state: Activation): ReadonlySet<string> {
        const network = state.policy.plugins.get(name);
        if (network?.state === 'hidden') return new Set();
        if (network?.state === 'network') return new Set([PLUGIN_ENABLED, ...network.grants]);
        return state.grants.get(`plugin:${name}`) ?? new Set<string>();
    }

    state(): Promise<Activation> {
        return sharedRead(() => this.#readState());
    }

    #readState(): Promise<Activation> {
        const now = this.#kernel.now();
        if (!this.#activation || now - this.#activation.at > this.#activationTtl) {
            // Do not cache an open policy after a failed read. It would show hidden plugins.
            const policy = readPolicy(this.#kernel.network);
            policy.catch(() => undefined);
            const state = this.#kernel.db.read([
                { rql: 'SELECT resource, declaration_hash FROM cms_schema_state ORDER BY resource LIMIT 1000' },
                { rql: "SELECT subject, permission FROM cms_grants WHERE subject LIKE 'plugin:%' ORDER BY subject, permission LIMIT 1000" },
                { rql: "SELECT version FROM cms_migrations WHERE kind = 'host' LIMIT 100" },
            ]).then(async result => {
                const hostVersions = new Set(result.results[2]!.rows.map(([version]) => Number(version as bigint)));
                const unknown = unknownHostSteps(hostVersions);
                if (unknown.length) throw new CmsError('CMS_SCHEMA_MISMATCH', hostSchemaMismatch(unknown));
                const grants = new Map<string, Set<string>>();
                for (const [subject, permission] of result.results[1]!.rows) {
                    const set = grants.get(subject as string) ?? new Set<string>();
                    set.add(permission as string);
                    grants.set(subject as string, set);
                }
                return {
                    hashes: new Map(result.results[0]!.rows.map(([resource, hash]) => [resource as string, hash as string])), grants,
                    hostVersions, policy: await policy,
                };
            }).catch(async error => {
                if (/cms_schema_state|cms_grants|cms_migrations|no such table|not found/i.test(String((error as Error).message))) return { hashes: new Map<string, string>(), grants: new Map<string, Set<string>>(), hostVersions: new Set<number>(), policy: await policy };
                throw error;
            });
            this.#activation = { at: now, state };
            state.catch(() => { this.#activation = undefined; });
        }
        return this.#activation.state;
    }
}
