import type { HookRegistry } from '@cossackframework/core/hooks';
import type { StorageProvider } from '@cossackframework/core/storage';
import type { RomeDB, WorkLimits } from '@cossackframework/romedb';
import type { BlockDeclaration } from '../blocks';
import { menuBeforeSave, termBeforeSave } from '../hooks';
import { imageWidths } from '../images';
import type { CmsModule } from '../module';
import { evaluateRule, hasPermission, PERMISSIONS } from '../permissions';
import { pluginSettingsGroupId } from '../plugin-settings';
import type { RecordOf, RecordShape } from '../records';
import type { ResourceDeclaration } from '../resource';
import { analytics as analyticsGroup, appearance, cache as cacheGroup, dashboard as dashboardGroup, email as emailGroup, general, interfaceGroup, media, type SettingsGroup } from '../settings';
import type { TaxonomyDeclaration } from '../taxonomy';
import type { UpdatesOptions } from '../updates';
import type { AiProvider } from './ai';
import { CmsAreas } from './areas';
import { CmsAttempts } from './attempts';
import { CmsAudit } from './audit';
import { CmsAutomations } from './automations';
import { CmsAutosaves } from './autosaves';
import { writeBatch } from './batch';
import { CmsCache } from './cache';
import { CmsCollections } from './collections';
import { CmsComments } from './comments';
import { CmsDrafts } from './drafts';
import { CmsEntries } from './entries';
import { CmsFieldGroups } from './field-groups';
import { FileService, type FileServiceOptions, type ImageSettings } from './files';
import { CmsForms } from './forms';
import { subscribeHost } from './host-events';
import type { ImageTransformer } from './images';
import { CmsIndexNow } from './indexnow';
import type { PluginRunner } from './isolation';
import { HostKernel } from './kernel';
import { CmsLanguages } from './languages';
import { lockedView } from './locked';
import { siteMailer, type CmsMailer, type MailTransport } from './mail';
import { resolveMenu } from './menu-links';
import { CmsMenus } from './menus';
import { CmsNotes, type NoteAnnouncedEvent } from './notes';
import { Outbox, type OutboxOptions } from './outbox';
import { CmsPayments, type PaymentsProvider } from './payments';
import type { PeoplePort } from './people';
import type { ActivationStatus, PluginRegistrationLike } from './plugin-types';
import { CmsPlugins, dueSchedules } from './plugins';
import { CmsPreviews } from './previews';
import { CmsPurge, type CachePurger } from './purge';
import { CmsRedirects } from './redirects';
import type { BatchGuard, BatchWrite, OperationContext, ResourceRepository } from './repository';
import { CmsSchedules } from './schedules';
import { checkWidgets, CmsBlocks } from './site-blocks';
import { CmsSchema } from './site-schema';
import { SiteSearch } from './site-search';
import { CmsSettings } from './site-settings';
import { CmsTaxonomies } from './taxonomies';
import { CmsThemes, hostTheme } from './themes';
import { CmsTraffic } from './traffic';
import { CmsUsers } from './users';
import { CmsWebhooks } from './webhooks';

export interface CmsOptions {
    readonly db: RomeDB;
    readonly people?: PeoplePort;
    /** Webhooks may use plain HTTP and private networks. Use it only in development. */
    readonly localWebhooks?: boolean;
    /** On Node, pass `publicOnlyFetch` from `@cossackframework/cms/node`. */
    readonly webhookFetch?: typeof globalThis.fetch;
    /** The database of the main site. The default is `db`. */
    readonly network?: RomeDB;
    readonly announceNote?: (host: CmsHost, event: NoteAnnouncedEvent) => Promise<void>;
    readonly site?: string;
    readonly resources?: readonly ResourceDeclaration[];
    readonly modules?: readonly CmsModule[];
    readonly plugins?: readonly PluginRegistrationLike[];
    readonly hooks?: HookRegistry;
    readonly now?: () => number;
    readonly workLimits?: { readonly read?: WorkLimits; readonly write?: WorkLimits };
    /** Milliseconds. The default is 30 seconds. */
    readonly activationTtlMs?: number;
    readonly outbox?: OutboxOptions;
    readonly fetch?: typeof globalThis.fetch;
    /** Without it, isolated plugins stay inactive. */
    readonly runner?: PluginRunner | null;
    readonly siteUrl?: string | (() => string | undefined);
    readonly purgers?: readonly CachePurger[];
    /** Without it, `files` is null. */
    readonly storage?: StorageProvider;
    readonly files?: FileServiceOptions;
    readonly images?: ImageTransformer;
    readonly taxonomies?: readonly TaxonomyDeclaration[];
    readonly blocks?: readonly BlockDeclaration[];
    readonly settings?: readonly SettingsGroup[];
    /** First path segments that entries at the site root cannot use as slugs. */
    readonly reservedPaths?: readonly string[];
    /** Milliseconds. The default is 1500. */
    readonly themeLoaderTimeoutMs?: number;
    /** Characters of JSON. The default is 65536. */
    readonly themeDataLimit?: number;
    /** Without it, no email is sent. */
    readonly mail?: MailTransport;
    readonly mailFrom?: string;
    /** Each provider reads `<PROVIDER>_CLIENT_ID` and `<PROVIDER>_CLIENT_SECRET`. */
    readonly oauth?: readonly string[];
    /** Reads a binding that a plugin names in `permissions.secrets`. */
    readonly secrets?: (name: string) => string | undefined;
    readonly env?: Readonly<Record<string, unknown>>;
    readonly ai?: AiProvider;
    readonly payments?: PaymentsProvider;
}

export class CmsHost {
    readonly #kernel: HostKernel;
    readonly db: RomeDB;
    readonly site: string;
    readonly hooks: HookRegistry;
    readonly entries: CmsEntries;
    readonly collections: CmsCollections;
    readonly taxonomies: CmsTaxonomies;
    readonly fieldGroups: CmsFieldGroups;
    readonly blocks: CmsBlocks;
    readonly languages: CmsLanguages;
    readonly schema: CmsSchema;
    readonly plugins: CmsPlugins;
    readonly themes: CmsThemes;
    readonly menus: CmsMenus;
    readonly areas: CmsAreas;
    readonly settings: CmsSettings;
    readonly users: CmsUsers;
    readonly files: FileService | null;
    readonly forms: CmsForms;
    readonly comments: CmsComments;
    readonly search: SiteSearch;
    readonly previews: CmsPreviews;
    readonly autosaves: CmsAutosaves;
    readonly drafts: CmsDrafts;
    readonly notes: CmsNotes;
    readonly redirects: CmsRedirects;
    readonly webhooks: CmsWebhooks;
    readonly automations: CmsAutomations;
    readonly schedules: CmsSchedules;
    readonly outbox: Outbox;
    readonly cache: CmsCache;
    readonly purge: CmsPurge;
    readonly indexnow: CmsIndexNow;
    readonly traffic: CmsTraffic;
    readonly attempts: CmsAttempts;
    readonly audit: CmsAudit;
    readonly mail: CmsMailer | null;
    readonly ai: AiProvider | null;
    readonly payments: CmsPayments;
    readonly oauth: readonly string[];

    constructor(options: CmsOptions) {
        const kernel = new HostKernel(this, options);
        const modules = options.modules ?? [];
        this.#kernel = kernel;
        this.db = kernel.db;
        this.site = kernel.site;
        this.hooks = kernel.hooks;
        this.schema = new CmsSchema(kernel);
        this.entries = new CmsEntries(kernel);
        this.collections = new CmsCollections(kernel);
        this.fieldGroups = new CmsFieldGroups(kernel);
        this.blocks = new CmsBlocks(kernel);
        this.languages = new CmsLanguages(kernel);
        this.plugins = new CmsPlugins(kernel);
        this.themes = new CmsThemes(kernel, { ...(options.themeLoaderTimeoutMs === undefined ? {} : { loaderTimeoutMs: options.themeLoaderTimeoutMs }), ...(options.themeDataLimit === undefined ? {} : { dataLimit: options.themeDataLimit }) });
        this.users = new CmsUsers(kernel);
        this.redirects = new CmsRedirects(kernel.db, { now: kernel.now, changed: () => kernel.purgeSite('redirects') });
        this.traffic = new CmsTraffic(kernel.db, { now: kernel.now });
        this.webhooks = new CmsWebhooks(kernel.db, { now: kernel.now, fetch: options.webhookFetch ?? kernel.fetch, local: options.localWebhooks === true });
        this.comments = new CmsComments(kernel, { changed: entries => kernel.purgeLater('comments', { tags: entries.filter(entry => entry.resource.startsWith('cms/')).map(entry => this.purge.tag.entry(entry.resource.slice(4), entry.recordId)) }) });
        this.oauth = Object.freeze([...new Set((options.oauth ?? []).filter(provider => /^[a-z0-9_-]{1,64}$/.test(provider)))]);
        this.mail = options.mail ? siteMailer({ transport: options.mail, from: kernel.mailFrom, site: kernel.site, hooks: kernel.hooks, settings: () => this.settings.all(),
            siteUrl: typeof options.siteUrl === 'function' ? options.siteUrl : () => options.siteUrl as string | undefined }) : null;
        const mail = this.mail;
        this.forms = new CmsForms(kernel, { ...(mail ? { mail: { send: message => mail.send({ ...message, kind: 'form' }) } } : {}), mailFrom: kernel.mailFrom });
        this.attempts = new CmsAttempts(kernel.db, { now: kernel.now });
        this.search = new SiteSearch(kernel);
        subscribeHost(kernel, options);
        this.outbox = new Outbox(kernel.db, kernel.hooks, { now: kernel.now, written: () => this.menus.refresh(), ...options.outbox });
        this.taxonomies = new CmsTaxonomies(kernel, {
            taxonomies: () => kernel.definitions.taxonomies,
            beforeSave: (draft, input) => kernel.hooks.applyFilters(termBeforeSave, draft, input),
            checkMeta: taxonomy => (meta, previous, principal) => kernel.definitions.checkMeta({ kind: 'taxonomy', name: taxonomy }, meta, previous, principal),
            fields: taxonomy => kernel.definitions.termValues(taxonomy),
            usage: name => kernel.definitions.visible.flatMap(resource => Object.entries(resource.fields)
                .filter(([, declaration]) => declaration.taxonomy === name).map(([field]) => ({ resource: resource.id, storage: resource.storage, field }))),
            canAssign: (principal, taxonomy) => this.taxonomies.usage(taxonomy.name).some(({ resource: id }) => {
                const resource = kernel.definitions.resources.get(id);
                return resource !== undefined && (evaluateRule(resource.access.create, principal) !== 'deny' || evaluateRule(resource.access.update, principal) !== 'deny');
            }),
            slugChanged: (taxonomy, from, to, guard) => taxonomy.path ? this.redirects.automatic(`/${taxonomy.path}/${from}`, `/${taxonomy.path}/${to}`, { guard: guard.rql, params: guard.params }) : [],
            changed: () => kernel.purgeSite('terms'),
        });
        for (const resource of kernel.definitions.declared.values()) for (const [name, declaration] of Object.entries(resource.fields)) {
            if (declaration.taxonomy && !kernel.definitions.builtinTaxonomies.has(declaration.taxonomy)) throw new Error(`${resource.id}.${name} uses taxonomy ${declaration.taxonomy}, which no module declares.`);
        }
        const groups = [general, interfaceGroup, media, emailGroup, appearance, dashboardGroup, cacheGroup, analyticsGroup, ...modules.flatMap(module => module.settings ?? []), ...(options.settings ?? [])];
        for (const group of groups) {
            if (group.plugin !== undefined || group.id.startsWith('plugin:')) throw new Error('Plugin settings namespaces and ownership are assigned by the CMS host.');
        }
        for (const plugin of kernel.runtime.plugins.values()) {
            const declaration = plugin.manifest.settings;
            if (plugin.problems.length || !declaration) continue;
            groups.push({ ...declaration, id: pluginSettingsGroupId(plugin.manifest.name), plugin: plugin.manifest.name, json: true, permission: PERMISSIONS.manageSettings });
        }
        for (const plugin of kernel.runtime.plugins.values()) {
            if (!plugin.manifest.theme) continue;
            const theme = hostTheme(kernel, plugin, new Set(groups.map(group => group.id)));
            if (theme.options && !theme.problems.length) groups.push(theme.options);
            kernel.themes.set(theme.name, theme);
        }
        this.settings = new CmsSettings(kernel.db, groups, { now: kernel.now, changed: () => kernel.purgeSite('settings') });
        this.indexnow = new CmsIndexNow(this.settings, { now: kernel.now, fetch: kernel.fetch, siteUrl: typeof options.siteUrl === 'function' ? options.siteUrl : () => options.siteUrl as string | undefined });
        this.menus = new CmsMenus(kernel.db, { now: kernel.now, checkMeta: (meta, previous, principal) => kernel.definitions.checkMeta({ kind: 'menus' }, meta, previous, principal), resolve: (items, locale) => resolveMenu(kernel, items, locale), beforeSave: (items, input) => kernel.hooks.applyFilters(menuBeforeSave, items, input), changed: () => kernel.purgeSite('menus') });
        this.areas = new CmsAreas(kernel.db, { now: kernel.now, check: blocks => checkWidgets(kernel, blocks), changed: () => kernel.purgeSite('areas') });
        this.previews = new CmsPreviews(kernel);
        this.autosaves = new CmsAutosaves(kernel);
        this.drafts = new CmsDrafts(kernel.db, { now: kernel.now, sharedFields: id => kernel.definitions.sharedFields(id) });
        this.notes = new CmsNotes(kernel.db, { now: kernel.now });
        this.files = options.storage ? new FileService(kernel.db, options.storage, { now: kernel.now, ...(options.images ? { images: options.images } : {}), imageSettings: () => imageSettings(kernel), changed: () => kernel.purgeSite('media'), ...options.files }) : null;
        this.cache = new CmsCache(kernel.db, { now: kernel.now });
        this.audit = new CmsAudit(kernel.db, { now: kernel.now });
        this.ai = options.ai ?? null;
        this.payments = new CmsPayments(kernel, options.payments ?? null);
        this.automations = new CmsAutomations(kernel.db, {
            mail: this.mail, mailFrom: kernel.mailFrom, now: kernel.now,
            principal: id => this.users.principal(id),
            redact: async (collection, record, principal) => {
                const fields = kernel.definitions.collections.has(collection) ? kernel.definitions.resourceById(`cms/${collection}`).fields : {};
                const editor = kernel.definitions.collections.has(collection) && await kernel.definitions.repository(`cms/${collection}`).canUpdate(record as RecordShape, { principal });
                const seen = editor ? record : lockedView(record as RecordShape, fields);
                const hidden = Object.entries(fields).filter(([, field]) => field.access?.read && !hasPermission(principal, field.access.read)).map(([name]) => name);
                return hidden.length ? Object.fromEntries(Object.entries(seen).filter(([name]) => !hidden.includes(name))) : seen;
            },
        });
        this.schedules = new CmsSchedules(kernel.db, { outbox: this.outbox, now: kernel.now, schedules: () => dueSchedules(kernel), queued: () => this.outbox.written() });
        this.purge = new CmsPurge({ outbox: this.outbox, hooks: kernel.hooks, cache: this.cache, site: kernel.site, purgers: options.purgers ?? [], now: kernel.now, queued: () => this.outbox.written() });
        for (const module of modules) module.register?.({ hooks: kernel.hooks, settings: this.settings, taxonomies: this.taxonomies, collection: name => kernel.definitions.collections.get(name), blocks: () => kernel.definitions.blocks, now: kernel.now });
        for (const plugin of kernel.runtime.plugins.values()) kernel.runtime.register(plugin);
        if (!options.hooks) this.hooks.freeze();
    }

    now(): number { return this.#kernel.now(); }

    /** The records of one resource, such as `cms/posts` or `my-plugin/orders`. */
    resource<const Id extends string>(id: Id): ResourceRepository<RecordOf<Id>> { return this.#kernel.definitions.repository(id) as unknown as ResourceRepository<RecordOf<Id>>; }

    batch(writes: readonly BatchWrite[], context: OperationContext & { readonly guards?: readonly BatchGuard[] }): Promise<(RecordShape | null)[]> {
        return writeBatch(this.#kernel, writes, context);
    }

    /** Reads the stored definitions. Call it once per request. */
    ready(options: { force?: boolean } = {}): Promise<void> { return this.#kernel.activation.ready(options); }

    /** Which resources are migrated, and which plugins are active and why. */
    status(): Promise<ActivationStatus> { return this.#kernel.activation.status(); }
}

async function imageSettings(kernel: HostKernel): Promise<ImageSettings> {
    const settings = await kernel.host.settings.all();
    return { widths: imageWidths(settings['media.imageWidths']), quality: settings['media.imageQuality'], maxWidth: settings['media.maxImageWidth'] };
}

export type CmsProjectOptions = Partial<Pick<CmsOptions,
    'reservedPaths' | 'blocks' | 'settings' | 'taxonomies' | 'payments' | 'ai' | 'purgers' | 'mail' | 'mailFrom' | 'files' | 'oauth'>> & {
    readonly updates?: UpdatesOptions;
};

export type CmsProjectConfig = CmsProjectOptions |
    ((env: Readonly<Record<string, unknown>>, site: { readonly id: string; readonly host?: string | null }) => CmsProjectOptions);

export function createCMS(options: CmsOptions): CmsHost {
    return new CmsHost(options);
}
