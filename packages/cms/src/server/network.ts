import type { RomeDB } from '@cossackframework/romedb';
import type { StorageMetadata, StorageProvider } from '@cossackframework/core/storage';
import { CmsError } from '../errors';
import type { SiteCreatedEvent } from '../hooks';
import { LOCALE } from '../collections';
import { slugify } from '../fields';
import { DEFAULT_ROLES, isNetworkAdmin, principalId, systemPrincipal, type Principal } from '../permissions';
import { unrestrictedGrantAudit } from './audit';
import type { CmsHost } from './host';
import { PLUGIN_ENABLED, type PluginStatus } from './plugin-types';
import { pluginState, POLICY_KEYS, readPolicy, type NetworkPluginState, type NetworkPolicy, type NetworkThemeState, type StoredPluginStates, type StoredThemeStates } from './network-policy';
import { missingTable, sharedRead } from './shared-read';
import { seedStarterContent } from './seed';
import { MAIN_SITE, RESERVED_SITE_IDS, siteHost, type SiteRecord, type SitesStore, type SiteStatus } from './sites';

export interface NetworkSite {
    readonly id: string;
    readonly name: string | null;
    readonly database: string;
    readonly status: SiteStatus;
    readonly host: string | null;
}

export type SiteResolution =
    | { readonly kind: 'site'; readonly site: NetworkSite }
    | { readonly kind: 'redirect'; readonly host: string; readonly site: string }
    | { readonly kind: 'archived'; readonly site: NetworkSite }
    | { readonly kind: 'missing' };

export interface CmsNetworkOptions {
    readonly db: RomeDB;
    readonly host: (site: NetworkSite, db: RomeDB) => CmsHost;
    /** Without it, the network is the main site only. */
    readonly open?: (site: NetworkSite) => RomeDB;
    readonly directory?: { create(name: string): Promise<string>; delete(id: string): Promise<void> };
    readonly hostUrl?: (host: string) => string;
    /** Example: `example.com`. The default is the network host without `www.`. */
    readonly subdomainSuffix?: () => string | undefined;
    readonly fetch?: typeof globalThis.fetch;
    readonly networkHost?: () => string | undefined;
    /** The default is 32. The least recently used host is dropped first. */
    readonly maxHosts?: number;
    /** Milliseconds. The default is 30 seconds. */
    readonly cacheMs?: number;
    readonly now?: () => number;
    readonly sites: SitesStore;
    readonly inSite?: <T>(site: NetworkSite, work: () => Promise<T>) => Promise<T>;
    readonly memberSites?: (accountId: string) => Promise<readonly string[]>;
}

export const MAIN: NetworkSite = Object.freeze({ id: MAIN_SITE, name: null, database: MAIN_SITE, status: 'active', host: null });

export class CmsNetwork {
    readonly db: RomeDB;
    readonly sites: SitesStore;
    readonly #options: CmsNetworkOptions;
    readonly #now: () => number;
    readonly #hosts = new Map<string, CmsHost>();
    readonly #lookups = new Map<string, { at: number; value: Promise<SiteResolution> }>();
    #count: { at: number; value: Promise<number> } | undefined;
    #enabled: { at: number; value: Promise<boolean> } | undefined;

    constructor(options: CmsNetworkOptions) {
        this.db = options.db;
        this.#options = options;
        this.#now = options.now ?? Date.now;
        this.sites = options.sites;
    }

    get multisite(): boolean {
        return this.#options.open !== undefined;
    }

    get main(): CmsHost {
        return this.hostOf(MAIN);
    }

    async hostById(id: string): Promise<CmsHost | null> {
        if (id === MAIN_SITE) return this.main;
        const record = await this.sites.get(id);
        return record && record.status !== 'creating' && record.status !== 'deleted' ? this.hostOf(networkSite(record)) : null;
    }

    async databaseOf(id: string): Promise<RomeDB> {
        if (id === MAIN_SITE) return this.db;
        const record = await this.sites.get(id);
        if (!record) throw new CmsError('CMS_NOT_FOUND', `No site with the ID ${id}.`);
        return this.hostOf(networkSite(record)).db;
    }

    hostOf(site: NetworkSite): CmsHost {
        const kept = this.#hosts.get(site.database);
        if (kept) {
            this.#hosts.delete(site.database);
            this.#hosts.set(site.database, kept);
            return kept;
        }
        if (site.database !== MAIN_SITE && !this.#options.open) throw new Error(`Site ${site.id} needs a site database provider.`);
        const db = site.database === MAIN_SITE ? this.db : this.#options.open!(site);
        const host = this.#options.host(site, db);
        if (host.site !== site.id && (host as { site?: string }).site !== undefined) throw new Error(`The host factory must pass site: '${site.id}' to createCMS.`);
        this.#hosts.set(site.database, host);
        const limit = Math.max(this.#options.maxHosts ?? 32, 2);
        for (const [database, dropped] of this.#hosts) {
            if (this.#hosts.size <= limit) break;
            if (database === MAIN_SITE) continue;
            this.#hosts.delete(database);
            const timer = setTimeout(() => { dropped.db.close().catch(() => undefined); }, 60_000) as { unref?: () => void };
            timer.unref?.();
        }
        return host;
    }

    resolve(host: string): Promise<SiteResolution> {
        return sharedRead(() => this.#lookup(host));
    }

    #lookup(host: string): Promise<SiteResolution> {
        const name = siteHost(host);
        const now = this.#now();
        const cached = this.#lookups.get(name);
        if (cached && now - cached.at < (this.#options.cacheMs ?? 30_000)) return cached.value;
        const value = this.#resolve(name);
        if (this.#lookups.size >= 1000) this.#lookups.delete(this.#lookups.keys().next().value!);
        this.#lookups.set(name, { at: now, value });
        value.catch(() => this.#lookups.delete(name));
        return value;
    }

    enabled(): Promise<boolean> {
        return sharedRead(() => this.#readEnabled());
    }

    #readEnabled(): Promise<boolean> {
        const now = this.#now();
        if (!this.#enabled || now - this.#enabled.at >= (this.#options.cacheMs ?? 30_000)) {
            const value = this.state<boolean>(ENABLED).then(stored => stored === true, error => {
                if (missingTable(error, /cms_network/i)) return false;
                throw error;
            });
            this.#enabled = { at: now, value };
            value.catch(() => { if (this.#enabled?.value === value) this.#enabled = undefined; });
        }
        return this.#enabled.value;
    }

    async setEnabled(enabled: boolean, context: { principal: Principal }): Promise<void> {
        requireNetworkAdmin(context.principal);
        await this.setState(ENABLED, enabled);
        this.invalidate();
    }

    get canAddSites(): boolean {
        return this.multisite && this.#options.directory !== undefined;
    }

    get subdomainSuffix(): string {
        return siteHost(this.#options.subdomainSuffix?.() ?? '') || siteHost(this.#options.networkHost?.() ?? '').replace(/^www\./, '');
    }

    async createSite(input: NewSite, context: { principal: Principal }): Promise<SiteRecord> {
        requireNetworkAdmin(context.principal);
        return this.#createSite(input);
    }

    async #createSite(input: NewSite): Promise<SiteRecord> {
        const directory = this.#options.directory;
        if (!directory || !this.#options.open) throw new CmsError('CMS_UNAVAILABLE', 'This network cannot add sites yet: it needs a provider for site databases.');
        if (!(await this.enabled())) throw new CmsError('CMS_UNAVAILABLE', 'Turn the network on in Settings before adding sites.');
        const slug = slugify(input.name, 40) || 'site';
        const id = input.id ?? (RESERVED_SITE_IDS.has(slug) ? `${slug}-site` : slug);
        if (input.language && !LOCALE.test(input.language)) throw new CmsError('CMS_VALIDATION', 'Enter a language code, such as en or pt-br.', { fields: { language: 'is invalid.' } });
        const admin = await this.#account(input.admin);
        if (!admin || admin.status !== 'active') throw new CmsError('CMS_VALIDATION', 'Choose an active account as the first administrator.', { fields: { admin: 'is invalid.' } });
        let record = await this.sites.get(id);
        if (record && (record.status !== 'creating' || input.starter)) throw new CmsError('CMS_CONFLICT', 'A site with this ID exists.', { fields: { id: 'is taken.' } });
        if (!record) {
            record = await this.sites.create({ id, name: input.name, database: `pending-${id}`, status: 'creating', domains: [{ host: await this.#address(input.host), primary: true, verifiedAt: this.#now() }] });
            this.invalidate();
        }
        const done = (step: CreationStep) => record!.step !== null && CREATION_STEPS.indexOf(record!.step as CreationStep) >= CREATION_STEPS.indexOf(step);
        if (!done('database')) record = (await this.sites.update(id, { database: await directory.create(`site-${id}`), step: 'database' }))!;
        const host = this.hostOf(networkSite(record));
        await this.inSite(networkSite(record), async () => {
        if (!done('schema')) {
            const report = await host.schema.migrate();
            if (report.failed) throw new CmsError('CMS_UNAVAILABLE', `The site's schema could not be applied: ${report.failed.message}`);
            await host.ready({ force: true });
            record = (await this.sites.update(id, { step: 'schema' }))!;
        }
        if (!done('seeded')) {
            const system = systemPrincipal('network');
            const defaults = await this.settings();
            for (const role of DEFAULT_ROLES) await host.users.defineRole({ ...role, permissions: [...role.permissions] });
            host.schema.refresh();
            await host.ready();
            await host.settings.update('general', { siteTitle: record!.name, adminEmail: admin.email }, { principal: system });
            const language = input.language || defaults.defaultLanguage;
            if (language && host.settings.groups.some(group => group.id === 'languages')) await host.settings.update('languages', { default: language }, { principal: system });
            if (defaults.defaultTheme && (await host.themes.available()).some(theme => theme.name === defaults.defaultTheme)) await host.themes.activate(defaults.defaultTheme, system);
            const policy = await this.policy();
            for (const name of defaults.defaultPlugins) {
                if (pluginState(policy, name) === 'available') await host.plugins.grant(name, system).catch(error => console.warn(`[cms] site ${id} could not enable ${name}: ${(error as Error).message}`));
            }
            record = (await this.sites.update(id, { step: 'seeded' }))!;
        }
        if (!done('members')) {
            await host.users.addMember(admin.id);
            await host.users.setRoles(admin.id, ['admin']);
            const principal = input.starter ? await host.users.principal(admin.id) : null;
            if (principal) await seedStarterContent(host, { principal }).catch(error => console.warn(`[cms] starter content for site ${id}: ${(error as Error).message}`));
            const event: SiteCreatedEvent = { eventId: `site.created:${id}`, topic: 'site.created', at: this.#now(),
                site: { id, name: record!.name, host: networkSite(record!).host }, admin: { id: admin.id, email: admin.email, name: admin.name } };
            if (await host.outbox.enqueue('site.created', event, { ignoreDuplicate: true })) host.outbox.written();
            record = (await this.sites.update(id, { step: 'members' }))!;
        }
        });
        record = (await this.sites.update(id, { status: 'active', step: null }))!;
        this.invalidate();
        await host.outbox.dispatch({ limit: 10 }).catch(error => console.error(`[cms] site ${id}: delivering its first events failed`, error));
        return record;
    }

    async registerSite(input: SiteRegistration, context: { principal: Principal }): Promise<SiteRecord> {
        const principal = context.principal;
        if (principal.kind !== 'user') throw new CmsError('CMS_UNAUTHENTICATED', 'Sign in to register a site.');
        const site = await this.checkSiteRegistration(input);
        const account = await this.#account(principal.id);
        if (!account || account.status !== 'active') throw new CmsError('CMS_FORBIDDEN', 'Confirm your email address before registering a site.');
        if (!(await this.main.attempts.attempt('site-registration', `account:${account.id}`, SITE_REGISTRATIONS.perAccount, SITE_REGISTRATIONS.windowMs))) {
            throw new CmsError('CMS_LIMIT', 'This account registered as many sites as a day allows. Try again tomorrow.');
        }
        return this.#createSite({ ...site, admin: account.id, starter: true });
    }

    async checkSiteRegistration(input: SiteRegistration): Promise<{ id: string; name: string; host: string; language?: string }> {
        if (!(await this.settings()).siteRegistration || !this.canAddSites || !(await this.enabled())) throw new CmsError('CMS_FORBIDDEN', 'This network does not let people register sites.');
        if (typeof input?.name !== 'string' || !input.name.trim() || input.name.length > 120) throw new CmsError('CMS_VALIDATION', 'Enter a site name of at most 120 characters.', { fields: { name: 'is required.' } });
        if (input.language !== undefined && (typeof input.language !== 'string' || (input.language && !LOCALE.test(input.language)))) throw new CmsError('CMS_VALIDATION', 'Enter a language code, such as en or pt-br.', { fields: { language: 'is invalid.' } });
        const host = await this.#address(typeof input.host === 'string' ? input.host : '');
        const suffix = (await this.settings()).subdomainSuffix || this.subdomainSuffix;
        const label = host.slice(0, host.length - ((host.endsWith('.localhost') ? 'localhost' : suffix).length + 1));
        if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(label) || RESERVED_SITE_IDS.has(label) || label === 'www') {
            throw new CmsError('CMS_VALIDATION', `Choose one name before .${suffix || 'localhost'}: up to 40 lowercase letters, digits and hyphens.`, { fields: { host: 'is invalid.' } });
        }
        if (await this.sites.get(label) || await this.sites.siteOf(host) || host === siteHost(this.#options.networkHost?.() ?? '')) throw new CmsError('CMS_CONFLICT', 'This address is taken. Choose another.', { fields: { host: 'is taken.' } });
        return { id: label, name: input.name.trim(), host, ...(input.language ? { language: input.language } : {}) };
    }

    async setSiteStatus(id: string, status: 'active' | 'archived' | 'deleted', context: { principal: Principal }): Promise<SiteRecord> {
        requireNetworkAdmin(context.principal);
        const record = await this.sites.get(id);
        if (!record || record.status === 'creating') throw new CmsError('CMS_NOT_FOUND', 'There is no such site.');
        const updated = (await this.sites.update(id, { status }))!;
        this.invalidate();
        return updated;
    }

    async purgeDeleted(options: { olderThanMs?: number } = {}): Promise<string[]> {
        const directory = this.#options.directory;
        if (!directory) return [];
        const purged: string[] = [];
        for (const record of await this.sites.deletedBefore(this.#now() - (options.olderThanMs ?? 30 * 24 * 60 * 60_000))) {
            if (!record.database.startsWith('pending-')) {
                await this.hostOf(networkSite(record)).files?.purgeStorage();
                await this.release(record.database);
                await directory.delete(record.database);
            }
            await this.sites.remove(record.id);
            purged.push(record.id);
        }
        if (purged.length) this.invalidate();
        return purged;
    }

    async release(database: string): Promise<void> {
        const host = this.#hosts.get(database);
        if (!host || database === MAIN_SITE) return;
        this.#hosts.delete(database);
        await host.db.close();
    }

    async addDomain(id: string, host: string, context: { principal: Principal }): Promise<SiteRecord | null> {
        requireNetworkAdmin(context.principal);
        const record = await this.sites.addDomain(id, host);
        this.invalidate();
        return record;
    }

    async checkDomain(id: string, host: string, context: { principal: Principal; primary?: boolean }): Promise<boolean> {
        requireNetworkAdmin(context.principal);
        const name = siteHost(host);
        if (!name) return false;
        const base = this.#options.hostUrl?.(name) ?? `https://${name}`;
        const answer = await (this.#options.fetch ?? ((input, init) => globalThis.fetch(input, init)))(`${base}/.well-known/cossack-site`, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
            .then(async response => response.ok ? (await response.text()).trim() : '', () => '');
        if (answer !== id) return false;
        const verified = await this.sites.verifyDomain(id, name, { primary: context.primary ?? true });
        this.invalidate();
        return verified;
    }

    async removeDomain(id: string, host: string, context: { principal: Principal }): Promise<boolean> {
        requireNetworkAdmin(context.principal);
        const removed = await this.sites.removeDomain(id, host);
        this.invalidate();
        return removed;
    }

    async settings(): Promise<NetworkSettings> {
        const stored = await this.state<Partial<NetworkSettings>>('settings') ?? {};
        const text = (value: unknown) => typeof value === 'string' ? value : '';
        return {
            name: text(stored.name), subdomainSuffix: text(stored.subdomainSuffix), defaultTheme: text(stored.defaultTheme), defaultLanguage: text(stored.defaultLanguage),
            defaultPlugins: Array.isArray(stored.defaultPlugins) ? stored.defaultPlugins.filter((name): name is string => typeof name === 'string') : [],
            siteExports: stored.siteExports === 'self' ? 'self' : 'request',
            siteRegistration: stored.siteRegistration === true,
        };
    }

    async saveSettings(patch: Partial<NetworkSettings>, context: { principal: Principal }): Promise<NetworkSettings> {
        requireNetworkAdmin(context.principal);
        const next = { ...await this.settings(), ...patch };
        if (typeof next.name !== 'string' || next.name.length > 120) throw new CmsError('CMS_VALIDATION', 'Enter a network name of at most 120 characters.', { fields: { name: 'is too long.' } });
        if (next.subdomainSuffix && !siteHost(next.subdomainSuffix)) throw new CmsError('CMS_VALIDATION', 'Enter a domain, such as example.com.', { fields: { subdomainSuffix: 'is invalid.' } });
        if (next.defaultTheme && !this.main.themes.all().some(theme => theme.name === next.defaultTheme && !theme.problems.length)) throw new CmsError('CMS_VALIDATION', 'Choose an installed theme.', { fields: { defaultTheme: 'is unknown.' } });
        const plugins = new Set((await this.main.status()).plugins.filter(plugin => !plugin.themeOnly).map(plugin => plugin.name));
        const unknown = next.defaultPlugins.filter(name => !plugins.has(name));
        if (unknown.length) throw new CmsError('CMS_VALIDATION', `Unknown plugins: ${unknown.join(', ')}.`, { fields: { defaultPlugins: 'are unknown.' } });
        if (next.defaultLanguage && !LOCALE.test(next.defaultLanguage)) throw new CmsError('CMS_VALIDATION', 'Enter a language code, such as en or pt-br.', { fields: { defaultLanguage: 'is invalid.' } });
        if (next.siteExports !== 'request' && next.siteExports !== 'self') throw new CmsError('CMS_VALIDATION', 'Site exports are request or self.', { fields: { siteExports: 'is invalid.' } });
        if (typeof next.siteRegistration !== 'boolean') throw new CmsError('CMS_VALIDATION', 'Site registration is on or off.', { fields: { siteRegistration: 'is invalid.' } });
        const saved: NetworkSettings = {
            name: next.name.trim(), subdomainSuffix: next.subdomainSuffix ? siteHost(next.subdomainSuffix) : '',
            defaultTheme: next.defaultTheme, defaultPlugins: [...new Set(next.defaultPlugins)], defaultLanguage: next.defaultLanguage, siteExports: next.siteExports,
            siteRegistration: next.siteRegistration,
        };
        await this.setState('settings', saved);
        return saved;
    }

    async exportRequests(): Promise<Map<string, ExportRequest>> {
        const now = this.#now();
        const stored = await this.state<StoredExportRequests>(EXPORTS) ?? {};
        const requests = new Map<string, ExportRequest>();
        for (const [site, entry] of Object.entries(stored)) {
            const expiresAt = entry.approvedAt ? entry.approvedAt + EXPORT_APPROVAL_MS : null;
            if (expiresAt === null || expiresAt > now) requests.set(site, { site, requestedBy: entry.requestedBy, requestedAt: entry.requestedAt, approvedBy: entry.approvedBy ?? null, approvedAt: entry.approvedAt ?? null, expiresAt });
        }
        return requests;
    }

    async exportAccess(site: string): Promise<{ allowed: boolean; request: ExportRequest | null }> {
        const request = site === MAIN_SITE ? null : (await this.exportRequests()).get(site) ?? null;
        const allowed = site === MAIN_SITE || (await this.settings()).siteExports === 'self' || request?.approvedAt != null;
        return { allowed, request };
    }

    async requestExport(site: string, context: { principal: Principal }): Promise<ExportRequest> {
        if (context.principal.kind !== 'user') throw new CmsError('CMS_UNAUTHENTICATED', 'Sign in to request an export.');
        const record = await this.sites.get(site);
        if (!record || (record.status !== 'active' && record.status !== 'archived')) throw new CmsError('CMS_NOT_FOUND', 'There is no such site.');
        const by = context.principal.id;
        await this.#updateExports(stored => {
            if (stored[site] && !stored[site]!.approvedAt) return;
            stored[site] = { requestedBy: by, requestedAt: this.#now() };
        });
        return (await this.exportRequests()).get(site)!;
    }

    async withdrawExport(site: string, context: { principal: Principal }): Promise<void> {
        if (context.principal.kind !== 'user') throw new CmsError('CMS_UNAUTHENTICATED', 'Sign in to withdraw an export request.');
        await this.#updateExports(stored => { delete stored[site]; });
    }

    async answerExport(site: string, approve: boolean, context: { principal: Principal }): Promise<ExportRequest | null> {
        requireNetworkAdmin(context.principal);
        const by = principalId(context.principal);
        await this.#updateExports(stored => {
            const current = stored[site];
            if (!current) throw new CmsError('CMS_NOT_FOUND', 'This site has not requested an export.');
            if (!approve) delete stored[site];
            else stored[site] = { requestedBy: current.requestedBy, requestedAt: current.requestedAt, approvedBy: by, approvedAt: this.#now() };
        });
        return approve ? (await this.exportRequests()).get(site)! : null;
    }

    async #updateExports(change: (stored: StoredExportRequests) => void): Promise<void> {
        await this.#updateValue<StoredExportRequests>(EXPORTS, stored => {
            for (const [id, value] of Object.entries(stored)) if (value.approvedAt && value.approvedAt + EXPORT_APPROVAL_MS <= this.#now()) delete stored[id];
            change(stored);
        }, 'Export requests changed meanwhile. Try again.');
    }

    async #updateValue<T extends object>(key: string, change: (stored: T) => void, conflict: string): Promise<void> {
        for (let attempt = 0; attempt < 8; attempt++) {
            const read = await this.db.read([{ rql: 'SELECT value FROM cms_network WHERE key = $key', params: { $key: key } }]);
            const previous = read.results[0]!.rows[0]?.[0] as string | undefined;
            const stored = (previous === undefined ? {} : JSON.parse(previous)) as T;
            change(stored);
            const params = { $key: key, $value: JSON.stringify(stored), $now: this.#now(), ...(previous === undefined ? {} : { $previous: previous }) };
            const written = await this.db.write([previous === undefined
                ? { rql: 'INSERT INTO cms_network (key, value, updated_at) VALUES ($key, $value, $now) ON CONFLICT (key) DO NOTHING', params }
                : { rql: 'UPDATE cms_network SET value = $value, updated_at = $now WHERE key = $key AND value = $previous', params }], { kind: 'cms.network', retryConflicts: 5 });
            if (written.results[0]!.affected === 1n) return;
        }
        throw new CmsError('CMS_CONFLICT', conflict);
    }

    policy(): Promise<NetworkPolicy> {
        return readPolicy(this.db);
    }

    async setPluginState(name: string, state: NetworkPluginState, context: { principal: Principal; unrestricted?: boolean }): Promise<PluginStatus> {
        requireNetworkAdmin(context.principal);
        const plugin = (await this.main.status()).plugins.find(entry => entry.name === name && !entry.themeOnly);
        if (!plugin) throw new CmsError('CMS_NOT_FOUND', `Unknown plugin ${name}.`);
        if (state === 'network' && plugin.reason?.startsWith('Invalid manifest')) throw new CmsError('CMS_VALIDATION', `${name} cannot be activated: ${plugin.reason}`);
        if (state === 'network' && plugin.unrestricted && !context.unrestricted) throw new CmsError('CMS_CONFLICT', `Plugin ${name} was not enabled: unrestricted access has to be confirmed on its own.`);
        await this.#updateValue<StoredPluginStates>(POLICY_KEYS.plugins, stored => {
            if (state === 'available') delete stored[name];
            else stored[name] = state === 'network' ? { state, grants: plugin.requests.filter(grant => grant !== PLUGIN_ENABLED) } : { state };
        }, 'Plugin states changed meanwhile. Try again.');
        if (state === 'network' && plugin.unrestricted) await this.main.db.write([unrestrictedGrantAudit(name, principalId(context.principal), this.#now())], { kind: 'cms.grants' });
        this.#expireHosts();
        await this.main.ready();
        return (await this.main.status()).plugins.find(entry => entry.name === name)!;
    }

    async setThemeState(name: string, state: NetworkThemeState, context: { principal: Principal }): Promise<void> {
        requireNetworkAdmin(context.principal);
        if (!this.main.themes.all().some(theme => theme.name === name)) throw new CmsError('CMS_NOT_FOUND', `Unknown theme ${name}.`);
        await this.#updateValue<StoredThemeStates>(POLICY_KEYS.themes, stored => {
            if (state === 'hidden') stored[name] = 'hidden';
            else delete stored[name];
        }, 'Theme states changed meanwhile. Try again.');
        this.#expireHosts();
    }

    #expireHosts(): void {
        this.main.schema.refresh();
        for (const host of this.#hosts.values()) host.schema.refresh();
    }

    async state<T>(key: string): Promise<T | undefined> {
        const result = await this.db.read([{ rql: 'SELECT value FROM cms_network WHERE key = $key', params: { $key: key } }]);
        const value = result.results[0]!.rows[0]?.[0];
        return value === undefined ? undefined : JSON.parse(value as string) as T;
    }

    async setState(key: string, value: unknown): Promise<void> {
        await this.db.write([{ rql: 'INSERT INTO cms_network (key, value, updated_at) SELECT $key, $value, $now WHERE 1 = 1 ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
            params: { $key: key, $value: JSON.stringify(value), $now: this.#now() } }], { kind: 'cms.network', retryConflicts: 5 });
    }

    async #account(id: string): Promise<{ id: string; email: string; name: string; status: string } | null> {
        return this.main.users.get(id);
    }

    inSite<T>(site: NetworkSite, work: () => Promise<T>): Promise<T> {
        return this.#options.inSite ? this.#options.inSite(site, work) : work();
    }

    async memberSites(accountId: string): Promise<NetworkSite[]> {
        const ids = [MAIN_SITE, ...await this.#options.memberSites?.(accountId) ?? []];
        const sites: NetworkSite[] = ids.includes(MAIN_SITE) ? [MAIN] : [];
        if (!(await this.enabled())) return sites;
        const records = new Map((await this.sites.getMany(ids)).map(record => [record.id, record]));
        for (const id of ids) {
            const record = records.get(id);
            if (record && (record.status === 'active' || record.status === 'archived')) sites.push(networkSite(record));
        }
        return sites;
    }

    async updates(options: { limit?: number; offset?: number } = {}): Promise<{ site: NetworkSite; name: string; pending: number }[]> {
        const records = (await this.sites.list({ status: 'active', limit: options.limit ?? 50, offset: options.offset ?? 0 })).items;
        const sites: { site: NetworkSite; name: string }[] = [{ site: MAIN, name: (await this.settings()).name || 'Main site' }, ...records.map(record => ({ site: networkSite(record), name: record.name }))];
        const found: { site: NetworkSite; name: string; pending: number }[] = [];
        for (const entry of sites) {
            const plan = await this.hostOf(entry.site).schema.plan().catch(() => null);
            const pending = plan ? plan.steps.filter(step => step.kind === 'host').length : 0;
            if (pending) found.push({ ...entry, pending });
        }
        return found;
    }

    async upgrade(context: { principal: Principal; limit?: number }): Promise<{ upgraded: string[]; failed: { site: string; message: string }[] }> {
        requireNetworkAdmin(context.principal);
        const upgraded: string[] = [];
        const failed: { site: string; message: string }[] = [];
        for (const { site } of (await this.updates()).slice(0, context.limit ?? 10)) {
            const report = await this.hostOf(site).schema.migrate().catch(error => ({ failed: { message: (error as Error).message } }));
            if (report.failed) failed.push({ site: site.id, message: report.failed.message });
            else upgraded.push(site.id);
        }
        return { upgraded, failed };
    }

    async #address(host: string): Promise<string> {
        const name = siteHost(host);
        const suffix = (await this.settings()).subdomainSuffix || this.subdomainSuffix;
        if (!name || (suffix && !name.endsWith(`.${suffix}`) && !name.endsWith('.localhost'))) {
            throw new CmsError('CMS_VALIDATION', suffix ? `New sites start at an address ending in .${suffix}; add their own domains once they exist.` : 'Enter the site\'s address, such as blog.example.com.', { fields: { host: 'is invalid.' } });
        }
        return name;
    }

    invalidate(): void {
        this.#lookups.clear();
        this.#count = undefined;
        this.#enabled = undefined;
    }

    async #resolve(name: string): Promise<SiteResolution> {
        const main: SiteResolution = { kind: 'site', site: MAIN };
        if (!this.multisite || (await this.#siteCount()) === 0) return main;
        const network = siteHost(this.#options.networkHost?.() ?? '');
        if (!name) return { kind: 'missing' };
        if (name === network) return main;
        const found = await this.sites.siteOf(name);
        if (!(await this.enabled())) return found && found.site !== MAIN_SITE ? { kind: 'missing' } : main;
        if (!found) return { kind: 'missing' };
        if (found.site === MAIN_SITE) return found.domain.primary || !network ? main : { kind: 'redirect', host: network, site: MAIN_SITE };
        const record = await this.sites.get(found.site);
        if (!record || record.status === 'creating' || record.status === 'deleted') return { kind: 'missing' };
        const site = networkSite(record);
        if (!found.domain.primary && site.host) return { kind: 'redirect', host: site.host, site: site.id };
        return record.status === 'archived' ? { kind: 'archived', site } : { kind: 'site', site };
    }

    #siteCount(): Promise<number> {
        const now = this.#now();
        if (!this.#count || now - this.#count.at >= (this.#options.cacheMs ?? 30_000)) {
            const value = this.sites.count();
            this.#count = { at: now, value };
            value.catch(() => { this.#count = undefined; });
        }
        return this.#count.value;
    }
}

export interface NetworkSettings {
    readonly name: string;
    readonly subdomainSuffix: string;
    readonly defaultTheme: string;
    readonly defaultPlugins: readonly string[];
    readonly defaultLanguage: string;
    readonly siteExports: SiteExportPolicy;
    readonly siteRegistration: boolean;
}

export const SITE_REGISTRATIONS = Object.freeze({ perAccount: 3, windowMs: 24 * 60 * 60_000 });

export interface SiteRegistration {
    readonly name: string;
    readonly host: string;
    readonly language?: string;
}

export type SiteExportPolicy = 'request' | 'self';

export interface ExportRequest {
    readonly site: string;
    readonly requestedBy: string;
    readonly requestedAt: number;
    readonly approvedBy: string | null;
    readonly approvedAt: number | null;
    readonly expiresAt: number | null;
}

type StoredExportRequests = Record<string, { requestedBy: string; requestedAt: number; approvedBy?: string; approvedAt?: number }>;

export interface NewSite {
    readonly name: string;
    readonly id?: string;
    readonly host: string;
    readonly admin: string;
    readonly starter?: boolean;
    readonly language?: string;
}

const ENABLED = 'enabled';
const EXPORTS = 'exports';
const EXPORT_APPROVAL_MS = 7 * 24 * 60 * 60_000;

const CREATION_STEPS = ['database', 'schema', 'seeded', 'members'] as const;
type CreationStep = typeof CREATION_STEPS[number];

function requireNetworkAdmin(principal: Principal): void {
    if (principal.kind !== 'system' && !isNetworkAdmin(principal)) throw new CmsError('CMS_FORBIDDEN', 'Only network admins manage sites.');
}

export function networkSite(record: SiteRecord): NetworkSite {
    return Object.freeze({ id: record.id, name: record.name, database: record.database, status: record.status, host: record.domains.find(domain => domain.primary)?.host ?? null });
}

export function prefixedStorage(storage: StorageProvider, prefix: string): StorageProvider {
    if (!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/$/.test(prefix)) throw new TypeError('A storage prefix is path segments ending in a slash.');
    const strip = <T extends StorageMetadata | null>(metadata: T): T => metadata && metadata.key.startsWith(prefix) ? { ...metadata, key: metadata.key.slice(prefix.length) } : metadata;
    return {
        name: storage.name,
        put: async (key, body, options) => strip(await storage.put(prefix + key, body, options)),
        get: async (key, options) => strip(await storage.get(prefix + key, options)),
        head: async (key, options) => strip(await storage.head(prefix + key, options)),
        delete: (key, options) => storage.delete(prefix + key, options),
        ...(storage.presign ? { presign: (key: string, options: Parameters<NonNullable<StorageProvider['presign']>>[1]) => storage.presign!(prefix + key, options) } : {}),
    };
}
