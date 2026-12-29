import { blockProblems, CORE_BLOCKS, flattenBlocks, validateBlocks, type Block, type BlockDeclaration } from './blocks';
import { blocksShapeProblem } from './block-shape';
import { collectionProblems, LOCALE, type CollectionDefinition } from './collections';
import { editorLayoutProblems, editorLayoutShapeProblem } from './editor-layout';
import { FIELD_BLOCKS, fieldGroupProblems, type FieldGroup } from './field-groups';
import { defineAction, defineFilter, type ExtensionPoint } from '@cossackframework/core/hooks';
import { cronProblem } from './cron';
import { EXTENSION_POINTS } from './hooks';
import { memberRuleProblems, OWNER_NAME, resourceProblems, type ResourceAction, type ResourceDeclaration } from './resource';
import type { ThemeManifest } from './theme';
import { themeProblems } from './theme-check';
import { pluginSettingsProblems, type PluginSettingsDeclaration } from './plugin-settings';

export interface CommandOption {
    readonly type: 'string' | 'number' | 'boolean';
    readonly description?: string;
    readonly required?: boolean;
}

export interface PluginCommand {
    readonly name: string;
    readonly description: string;
    readonly options?: { readonly [name: string]: CommandOption };
    readonly permission?: string;
}

export type UserAction = 'read' | 'write';
export const CAPABILITIES = Object.freeze(['files', 'mail', 'jobs', 'cache', 'ai', 'payments', 'unrestricted'] as const);
export type Capability = (typeof CAPABILITIES)[number];
export const UNRESTRICTED_GRANT = 'capability:unrestricted';
/** `cron` has five UTC fields, with Sunday as 1. `name` is the job handler. */
export interface PluginSchedule {
    readonly name: string;
    readonly cron: string;
    readonly description?: string;
}

export interface ProvidedPoint {
    readonly point: string;
    readonly kind: 'action' | 'filter';
    readonly version: number;
    /** Milliseconds. The default is 5000. */
    readonly timeoutMs?: number;
    readonly description?: string;
}

export interface SlotLink {
    readonly label: string;
    readonly href: string;
    readonly permission?: string;
    readonly icon?: string;
}

export interface PluginRole {
    readonly id: string;
    readonly name: string;
    readonly permissions: readonly string[];
}

export const PLUGIN_ROLE_PERMISSIONS: ReadonlySet<string> = new Set(['cms:dashboard', 'cms:upload']);

export interface PluginAuthor {
    readonly name: string;
    readonly url?: string;
    readonly email?: string;
}

export interface CmsPluginManifest {
    readonly schemaVersion: 1;
    readonly name: string;
    readonly version: string;
    readonly description?: string;
    readonly author?: PluginAuthor;
    readonly compatibility?: { readonly [pkg: string]: string };
    readonly dependencies?: { readonly [pkg: string]: string };
    readonly resources?: readonly ResourceDeclaration[];
    readonly collections?: readonly Omit<CollectionDefinition, 'builtin' | 'plugin'>[];
    readonly blocks?: readonly BlockDeclaration[];
    readonly fieldGroups?: readonly Omit<FieldGroup, 'plugin'>[];
    readonly patterns?: readonly ManifestPattern[];
    readonly editor?: readonly { readonly collection: string; readonly tabs?: readonly Block[]; readonly sidebar?: readonly Block[] }[];
    /** `priority` orders this plugin's handlers among other plugins'. Lower runs first. */
    readonly hooks?: readonly { readonly point: string; readonly version: number; readonly priority?: number }[];
    readonly provides?: readonly ProvidedPoint[];
    readonly permissions?: {
        /** Example: `{ "cms/posts": ["read"] }`. */
        readonly resources?: { readonly [resource: string]: readonly ResourceAction[] };
        readonly network?: readonly string[];
        readonly define?: readonly string[];
        readonly files?: boolean;
        readonly mail?: boolean;
        readonly jobs?: boolean;
        readonly cache?: boolean;
        readonly ai?: boolean;
        readonly payments?: boolean;
        /** `context.unrestricted()` gives the database, the host and every binding. */
        readonly unrestricted?: boolean;
        readonly users?: readonly UserAction[];
        readonly secrets?: readonly string[];
    };
    readonly ui?: {
        readonly slots?: { readonly [slot: string]: readonly SlotLink[] };
    };
    readonly commands?: readonly PluginCommand[];
    /** IDs start with `<plugin>-`. A role that the site already has stays as it is. */
    readonly roles?: readonly PluginRole[];
    readonly schedules?: readonly PluginSchedule[];
    /** `false` keeps the plugin in the application instead of its own Worker. */
    readonly isolation?: false;
    readonly settings?: PluginSettingsDeclaration;
    readonly theme?: ThemeManifest;
    readonly logo?: string;
    readonly cover?: string;
    readonly translations?: readonly string[];
    readonly package?: string;
    readonly [field: string]: unknown;
}

export const HOST_SLOTS = Object.freeze(['dashboard.nav', 'dashboard.overview', 'dashboard.taskbar', 'site.taskbar'] as const);
export type HostSlot = (typeof HOST_SLOTS)[number];

export interface ManifestPattern {
    readonly slug: string;
    readonly title: string;
    readonly synced?: boolean;
    readonly starter?: readonly string[];
    readonly blocks: readonly Block[];
}
const PATTERN_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const KNOWN_FIELDS = new Set(['schemaVersion', 'name', 'version', 'description', 'author', 'compatibility', 'dependencies', 'resources', 'collections', 'blocks', 'fieldGroups', 'patterns', 'editor', 'hooks', 'permissions', 'ui', 'provides', 'commands', 'roles', 'schedules', 'settings', 'theme', 'logo', 'cover', 'translations', 'package', 'source', 'isolation']);
const COLLECTION_NAME = /^[a-z][a-zA-Z0-9_]{0,40}$/;
const ARTWORK = /^assets\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(?:png|jpe?g|webp|gif|avif|svg)$/;
const HOST = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^localhost$/;
const ACTIONS = new Set(['read', 'create', 'update', 'delete']);
const USER_ACTIONS = new Set(['read', 'write']);
const SECRET_NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
const RESERVED_SECRET = /^(?:ROMEDB_|APP_|CMS_|CLOUDFLARE_|SMTP_|S3_|TURNSTILE_|OAUTH_|COSSACK_)|^(?:MAIL_FROM|EMAIL|AI|DB|KV|R2|STORAGE)$/;
const SCHEDULE_NAME = /^[a-z][a-z0-9-]{0,40}$/;
const POINT = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;

export function isPluginPoint(point: string): boolean {
    return POINT.test(point) && point.includes('.') && !point.startsWith('cms.');
}

export function pointOwner(point: string): string {
    return point.slice(0, point.indexOf('.'));
}

export function providedPoints(manifest: CmsPluginManifest): ExtensionPoint[] {
    return (manifest.provides ?? []).map(declaration => {
        const options = { version: declaration.version, ...(declaration.timeoutMs !== undefined ? { timeoutMs: declaration.timeoutMs } : {}) };
        return declaration.kind === 'action' ? defineAction(declaration.point, options) : defineFilter(declaration.point, options);
    });
}

const LIST_FIELDS = ['hooks', 'commands'] as const;

export const RESERVED_PLUGIN_NAMES: ReadonlySet<string> = new Set(['cms', 'app', 'core', 'system', 'form', 'editor', 'cossack', 'framework']);
export const RESERVED_PLUGIN_PREFIX = 'cms-';

export function manifestProblems(manifest: unknown): string[] {
    const problems: string[] = [];
    if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) return ['The manifest must be an object.'];
    const value = manifest as CmsPluginManifest;
    if (value.schemaVersion !== 1) problems.push('schemaVersion must be 1.');
    if (typeof value.name !== 'string' || !OWNER_NAME.test(value.name) || value.name.length > 64) problems.push('name must be a plugin name.');
    else if (RESERVED_PLUGIN_NAMES.has(value.name) || value.name.startsWith(RESERVED_PLUGIN_PREFIX)) problems.push(`name ${value.name} is reserved.`);
    if (typeof value.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value.version)) problems.push('version must be a semantic version.');
    for (const key of Object.keys(value)) if (!KNOWN_FIELDS.has(key)) problems.push(`${key} is not a manifest field.`);
    // A value that is not a list would throw here, and then the host would not start.
    const lists = [...LIST_FIELDS.filter(key => value[key] !== undefined && !Array.isArray(value[key])),
        ...(['network', 'define'] as const).filter(key => value.permissions?.[key] !== undefined && !Array.isArray(value.permissions[key])).map(key => `permissions.${key}`)];
    if (value.permissions !== undefined && (value.permissions === null || typeof value.permissions !== 'object' || Array.isArray(value.permissions))) lists.push('permissions');
    if (lists.length) return [...problems, ...lists.map(key => key === 'permissions' ? 'permissions must be an object.' : `${key} must be a list.`)];
    if (value.settings !== undefined) problems.push(...pluginSettingsProblems(value.settings));
    if (value.translations !== undefined && (!Array.isArray(value.translations) || value.translations.length > 50 || new Set(value.translations).size !== value.translations.length
        || value.translations.some(code => typeof code !== 'string' || !LOCALE.test(code)))) problems.push('translations lists at most 50 distinct language codes, such as vi or pt-br.');
    const name = value.name;
    const resourceNames = new Set<string>();
    for (const [index, resource] of (Array.isArray(value.resources) ? value.resources : value.resources === undefined ? [] : [null]).entries()) {
        if (!resource || typeof resource !== 'object') { problems.push(`resources[${index}] must be a resource declaration.`); continue; }
        if (resource.owner !== undefined && resource.owner !== name) problems.push(`resources[${index}] must belong to the plugin.`);
        for (const problem of resourceProblems({ ...resource, owner: name })) problems.push(`resource ${resource.name}: ${problem}`);
        if (resourceNames.has(resource.name)) problems.push(`resource ${resource.name} is declared twice.`);
        resourceNames.add(resource.name);
    }
    if (Array.isArray(value.resources) && typeof name === 'string') {
        const declared = (id: string) => (value.resources as ResourceDeclaration[]).find(resource => resource && typeof resource === 'object' && `${name}/${resource.name}` === id);
        for (const resource of value.resources) {
            if (!resource || typeof resource !== 'object' || !resource.fields || typeof resource.fields !== 'object') continue;
            for (const problem of memberRuleProblems(resource, name, declared)) problems.push(`resource ${resource.name}: ${problem}`);
        }
    }
    const collectionNames = new Set<string>();
    for (const [index, collection] of (Array.isArray(value.collections) ? value.collections : value.collections === undefined ? [] : [null]).entries()) {
        if (!collection || typeof collection !== 'object') { problems.push(`collections[${index}] must be a collection definition.`); continue; }
        if ('builtin' in collection || 'plugin' in collection) problems.push(`collection ${collection.name}: builtin and plugin are set by the host.`);
        for (const problem of collectionProblems(collection as CollectionDefinition)) problems.push(`collection ${collection.name}: ${problem}`);
        if (collectionNames.has(collection.name)) problems.push(`collection ${collection.name} is declared twice.`);
        collectionNames.add(collection.name);
    }
    const blockNames = new Set<string>();
    for (const [index, block] of (Array.isArray(value.blocks) ? value.blocks : value.blocks === undefined ? [] : [null]).entries()) {
        if (!block || typeof block !== 'object') { problems.push(`blocks[${index}] must be a block declaration.`); continue; }
        problems.push(...blockProblems(block, name));
        if (blockNames.has(block.name)) problems.push(`block ${block.name} is declared twice.`);
        blockNames.add(block.name);
    }
    const groupTypes = new Map([...CORE_BLOCKS, ...FIELD_BLOCKS].map(block => [block.name, block]));
    const groupIds = new Set<string>();
    for (const [index, group] of (Array.isArray(value.fieldGroups) ? value.fieldGroups : value.fieldGroups === undefined ? [] : [null]).entries()) {
        if (!group || typeof group !== 'object') { problems.push(`fieldGroups[${index}] must be a field group.`); continue; }
        const id = String(group.id);
        if ('plugin' in group) problems.push(`field group ${id}: plugin is set by the host.`);
        if (typeof group.id !== 'string' || !group.id.startsWith(`${name}-`)) problems.push(`field group ${id}: IDs start with ${name}-.`);
        for (const problem of fieldGroupProblems(group as FieldGroup, groupTypes).problems) problems.push(`field group ${id}: ${problem}`);
        if (groupIds.has(id)) problems.push(`field group ${id} is declared twice.`);
        groupIds.add(id);
    }
    const patternTypes = new Map([...CORE_BLOCKS, ...(Array.isArray(value.blocks) ? value.blocks as BlockDeclaration[] : [])].filter(block => block && typeof block.name === 'string').map(block => [block.name, block]));
    const patternSlugs = new Set<string>();
    const patterns = Array.isArray(value.patterns) ? value.patterns : value.patterns === undefined ? [] : [null];
    if (patterns.length > 24) problems.push('patterns lists at most 24 patterns.');
    for (const [index, pattern] of patterns.entries()) {
        if (!pattern || typeof pattern !== 'object') { problems.push(`patterns[${index}] must be a pattern.`); continue; }
        const slug = String(pattern.slug);
        if (typeof pattern.slug !== 'string' || !PATTERN_SLUG.test(pattern.slug) || pattern.slug.length > 40) problems.push(`patterns[${index}]: slug is 1 to 40 lowercase letters, digits and hyphens.`);
        else if (patternSlugs.has(slug)) problems.push(`pattern ${slug} is declared twice.`);
        patternSlugs.add(slug);
        if (typeof pattern.title !== 'string' || !pattern.title.trim() || pattern.title.length > 120) problems.push(`pattern ${slug}: needs a title of at most 120 characters.`);
        if (pattern.synced !== undefined && typeof pattern.synced !== 'boolean') problems.push(`pattern ${slug}: synced is on or off.`);
        if (pattern.starter !== undefined && (!Array.isArray(pattern.starter) || !pattern.starter.every((entry: unknown) => typeof entry === 'string' && COLLECTION_NAME.test(entry)))) problems.push(`pattern ${slug}: starter lists collection names.`);
        const shape = blocksShapeProblem(pattern.blocks);
        if (shape) { problems.push(`pattern ${slug}: blocks ${shape}`); continue; }
        if (!(pattern.blocks as unknown[]).length) problems.push(`pattern ${slug}: needs at least one block.`);
        for (const [path, error] of Object.entries(validateBlocks(pattern.blocks as Block[], patternTypes).errors)) problems.push(`pattern ${slug}: block ${path} ${error}`);
    }
    const editorCollections = new Set<string>();
    for (const [index, entry] of (Array.isArray(value.editor) ? value.editor : value.editor === undefined ? [] : [null]).entries()) {
        if (!entry || typeof entry !== 'object' || typeof entry.collection !== 'string' || !COLLECTION_NAME.test(entry.collection)) { problems.push(`editor[${index}] must name a collection.`); continue; }
        const layout = { tabs: entry.tabs ?? [], sidebar: entry.sidebar ?? [] };
        const shape = editorLayoutShapeProblem(layout);
        if (shape) problems.push(`editor ${entry.collection}: the layout ${shape}`);
        else problems.push(...editorLayoutProblems(layout, { partial: true }).problems.map(problem => `editor ${entry.collection}: ${problem}`));
        if (editorCollections.has(entry.collection)) problems.push(`editor ${entry.collection} is declared twice.`);
        editorCollections.add(entry.collection);
    }
    const provided = new Set<string>();
    for (const [index, declaration] of (Array.isArray(value.provides) ? value.provides : value.provides === undefined ? [] : [null]).entries()) {
        if (!declaration || typeof declaration !== 'object') { problems.push(`provides[${index}] must be an extension point declaration.`); continue; }
        const point = String(declaration.point);
        if (typeof declaration.point !== 'string' || !isPluginPoint(declaration.point) || pointOwner(declaration.point) !== name) problems.push(`provides: ${point} must be named ${name}.<name>.`);
        else if (provided.has(point)) problems.push(`provides: ${point} is declared twice.`);
        provided.add(point);
        if (declaration.kind !== 'action' && declaration.kind !== 'filter') problems.push(`provides: ${point} must be an action or a filter.`);
        if (!Number.isSafeInteger(declaration.version) || declaration.version < 1) problems.push(`provides: ${point} needs a version of 1 or more.`);
        if (declaration.timeoutMs !== undefined && (!Number.isSafeInteger(declaration.timeoutMs) || declaration.timeoutMs < 1 || declaration.timeoutMs > 600_000)) problems.push(`provides: ${point} timeoutMs must be 1 to 600000.`);
        if (declaration.description !== undefined && (typeof declaration.description !== 'string' || declaration.description.length > 300)) problems.push(`provides: ${point} description is at most 300 characters.`);
    }
    const points = new Map(EXTENSION_POINTS.map(point => [point.name, point.version]));
    for (const hook of value.hooks ?? []) {
        const point = hook?.point;
        if (typeof point === 'string' && isPluginPoint(point)) {
            if (!Number.isSafeInteger(hook.version) || hook.version < 1) problems.push(`hooks: ${point} needs a version of 1 or more.`);
        } else if (!points.has(point)) problems.push(`hooks: ${String(point)} is not a CMS extension point.`);
        else if (hook.version !== points.get(point)) problems.push(`hooks: ${point} is version ${points.get(point)}, not ${String(hook.version)}.`);
        if (hook?.priority !== undefined && (!Number.isSafeInteger(hook.priority) || hook.priority < -1000 || hook.priority > 1000)) problems.push(`hooks: ${String(point)} priority must be a whole number from -1000 to 1000.`);
    }
    if (value.isolation !== undefined && value.isolation !== false) problems.push('isolation can only be false, which keeps the plugin in the application.');
    const permissions = value.permissions ?? {};
    for (const [resource, actions] of Object.entries(permissions.resources ?? {})) {
        if (!/^[a-z][a-z0-9-]*\/[a-z][a-z0-9_]*$/.test(resource)) problems.push(`permissions.resources: ${resource} is not a resource ID.`);
        if (!Array.isArray(actions) || !actions.length || actions.some(action => !ACTIONS.has(action))) problems.push(`permissions.resources.${resource} must list read, create, update or delete.`);
    }
    for (const host of permissions.network ?? []) if (typeof host !== 'string' || !HOST.test(host)) problems.push(`permissions.network: ${String(host)} is not a host name.`);
    for (const permission of permissions.define ?? []) {
        if (typeof permission !== 'string' || !permission.startsWith(`${name}:`) || !/^[a-z0-9-]+:[a-z][a-z0-9._-]{0,63}$/.test(permission)) problems.push(`permissions.define: ${String(permission)} must be named ${name}:<name>.`);
    }
    for (const capability of CAPABILITIES) if (permissions[capability] !== undefined && typeof permissions[capability] !== 'boolean') problems.push(`permissions.${capability} is true or false.`);
    if (permissions.users !== undefined && (!Array.isArray(permissions.users) || !permissions.users.length || permissions.users.some(action => !USER_ACTIONS.has(action)))) problems.push('permissions.users must list read or write.');
    if (permissions.secrets !== undefined && !Array.isArray(permissions.secrets)) problems.push('permissions.secrets must list binding names.');
    for (const secret of Array.isArray(permissions.secrets) ? permissions.secrets : []) {
        if (typeof secret !== 'string' || !SECRET_NAME.test(secret)) problems.push(`permissions.secrets: ${String(secret)} must be an upper-case binding name.`);
        else if (RESERVED_SECRET.test(secret)) problems.push(`permissions.secrets: ${secret} belongs to the host.`);
    }
    const schedules = Array.isArray(value.schedules) ? value.schedules : value.schedules === undefined ? [] : [null];
    if (schedules.length > 20) problems.push('schedules: at most 20.');
    if (schedules.length && permissions.jobs !== true && permissions.unrestricted !== true) problems.push('schedules need permissions.jobs.');
    const scheduleNames = new Set<string>();
    for (const [index, schedule] of schedules.entries()) {
        if (!schedule || typeof schedule !== 'object') { problems.push(`schedules[${index}] must be an object.`); continue; }
        if (typeof schedule.name !== 'string' || !SCHEDULE_NAME.test(schedule.name)) problems.push(`schedules[${index}] needs a name of lowercase letters, digits and hyphens.`);
        else if (scheduleNames.has(schedule.name)) problems.push(`schedules: ${schedule.name} is listed twice.`);
        else scheduleNames.add(schedule.name);
        const problem = cronProblem(schedule.cron);
        if (problem) problems.push(`schedules[${index}]: cron ${problem}`);
        if (schedule.description !== undefined && (typeof schedule.description !== 'string' || schedule.description.length > 200)) problems.push(`schedules[${index}]: description is up to 200 characters.`);
    }
    for (const [slot, links] of Object.entries(value.ui?.slots ?? {})) {
        if (!(HOST_SLOTS as readonly string[]).includes(slot)) problems.push(`ui.slots: ${slot} is not a host slot (${HOST_SLOTS.join(', ')}).`);
        for (const link of Array.isArray(links) ? links : []) {
            if (typeof link?.label !== 'string' || !link.label || link.label.length > 60) problems.push(`ui.slots.${slot}: links need a label.`);
            if (typeof link?.href !== 'string' || !link.href.startsWith('/') || link.href.startsWith('//')) problems.push(`ui.slots.${slot}: link ${String(link?.label)} needs a same-site path.`);
            if (link?.icon !== undefined && (typeof link.icon !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(link.icon) || link.icon.length > 60)) problems.push(`ui.slots.${slot}: link ${String(link?.label)} names its icon in lowercase words joined by hyphens, such as chart-2.`);
        }
    }
    if (value.theme !== undefined) {
        problems.push(...themeProblems(value.theme));
        for (const [area, entry] of Object.entries((value.theme as ThemeManifest | null)?.areas ?? {})) {
            const blocks = entry && typeof entry === 'object' ? entry.blocks : undefined;
            if (!Array.isArray(blocks) || blocksShapeProblem(blocks)) continue;
            const types = new Map<string, BlockDeclaration>(CORE_BLOCKS.map(block => [block.name, block]));
            for (const block of flattenBlocks(blocks)) if (!types.has(block.type)) types.set(block.type, { name: block.type, label: block.type, fields: {}, children: {} });
            for (const [path, problem] of Object.entries(validateBlocks(blocks, types).errors)) problems.push(`theme.areas.${area}.blocks ${path} ${problem}`);
        }
    }
    if (value.author !== undefined) problems.push(...authorProblems(value.author));
    for (const key of ['logo', 'cover'] as const) {
        if (value[key] !== undefined && (typeof value[key] !== 'string' || !ARTWORK.test(value[key]))) problems.push(`${key} must name a PNG, JPEG, WebP, GIF, AVIF or SVG file in assets/, such as assets/${key}.png.`);
    }
    const roles = Array.isArray(value.roles) ? value.roles : value.roles === undefined ? [] : [null];
    if (roles.length > 10) problems.push('roles: at most 10.');
    const roleIds = new Set<string>();
    for (const [index, role] of roles.entries()) {
        if (!role || typeof role !== 'object') { problems.push(`roles[${index}] must be a role.`); continue; }
        const id = String(role.id);
        if (typeof role.id !== 'string' || !role.id.startsWith(`${name}-`) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(role.id) || role.id.length > 80) problems.push(`roles[${index}]: IDs start with ${name}- and are lowercase letters, digits and hyphens.`);
        else if (roleIds.has(id)) problems.push(`roles: ${id} is declared twice.`);
        roleIds.add(id);
        if (typeof role.name !== 'string' || !role.name.trim() || role.name.length > 80) problems.push(`roles: ${id} needs a name of at most 80 characters.`);
        if (!Array.isArray(role.permissions) || role.permissions.length > 50) { problems.push(`roles: ${id} lists at most 50 permissions.`); continue; }
        for (const permission of role.permissions) {
            const own = typeof permission === 'string' && (permission.startsWith(`${name}:`) || permission.startsWith(`${name}/`)) && /^[a-z0-9-]+[:/][a-z0-9:/._*-]{1,127}$/.test(permission);
            if (!own && !PLUGIN_ROLE_PERMISSIONS.has(permission)) problems.push(`roles: ${id} may hold ${[...PLUGIN_ROLE_PERMISSIONS].join(', ')} and ${name}'s own permissions, not ${String(permission)}.`);
        }
    }
    const commandNames = new Set<string>();
    for (const command of value.commands ?? []) {
        if (typeof command?.name !== 'string' || !/^[a-z][a-z0-9-]{0,40}$/.test(command.name) || commandNames.has(command.name)) problems.push(`commands: ${String(command?.name)} needs a unique lowercase name.`);
        commandNames.add(command?.name);
        if (typeof command?.description !== 'string' || !command.description) problems.push(`commands: ${String(command?.name)} needs a description.`);
        for (const [option, rule] of Object.entries(command?.options ?? {})) {
            if (!/^[a-z][a-z0-9-]{0,40}$/.test(option) || !['string', 'number', 'boolean'].includes(rule?.type)) problems.push(`commands: ${command.name} option ${option} needs a type of string, number or boolean.`);
        }
    }
    return problems;
}

export class ManifestError extends Error {
    readonly problems: readonly string[];
    constructor(problems: readonly string[]) {
        super(`Invalid plugin manifest: ${problems.join(' ')}`);
        this.name = 'ManifestError';
        this.problems = problems;
    }
}

/** @internal */
export function validateManifest(manifest: unknown): CmsPluginManifest {
    const problems = manifestProblems(manifest);
    if (problems.length) throw new ManifestError(problems);
    return manifest as CmsPluginManifest;
}

export function requestedGrants(manifest: CmsPluginManifest): string[] {
    const grants: string[] = [];
    for (const [resource, actions] of Object.entries(manifest.permissions?.resources ?? {})) for (const action of actions) grants.push(`resource:${resource}:${action}`);
    for (const host of manifest.permissions?.network ?? []) grants.push(`network:${host}`);
    for (const hook of manifest.hooks ?? []) grants.push(`hook:${hook.point}`);
    for (const capability of CAPABILITIES) if (manifest.permissions?.[capability] === true) grants.push(`capability:${capability}`);
    for (const action of manifest.permissions?.users ?? []) grants.push(`users:${action}`);
    for (const secret of manifest.permissions?.secrets ?? []) grants.push(`secret:${secret}`);
    return [...new Set(grants)].sort();
}

export function commandInput(command: PluginCommand, input: { readonly [name: string]: unknown }): { values: { [name: string]: string | number | boolean }; problems: string[] } {
    const values: { [name: string]: string | number | boolean } = {};
    const problems: string[] = [];
    const options = command.options ?? {};
    for (const key of Object.keys(input)) if (!Object.hasOwn(options, key)) problems.push(`--${key} is not an option of ${command.name}.`);
    for (const [name, rule] of Object.entries(options)) {
        const raw = input[name];
        if (raw === undefined) { if (rule.required) problems.push(`--${name} is required.`); continue; }
        if (rule.type === 'boolean') values[name] = raw === true || raw === 'true';
        else if (rule.type === 'number') {
            const number = typeof raw === 'number' ? raw : Number(raw);
            if (!Number.isFinite(number)) problems.push(`--${name} must be a number.`);
            else values[name] = number;
        } else if (typeof raw === 'string' && raw.length <= 1000) values[name] = raw;
        else problems.push(`--${name} must be text.`);
    }
    return { values, problems };
}

const AUTHOR_KEYS = new Set(['name', 'url', 'email']);

function authorProblems(author: unknown): string[] {
    if (!author || typeof author !== 'object' || Array.isArray(author)) return ['author is an object: { "name": "Acme", "url": "https://acme.example", "email": "hello@acme.example" }.'];
    const { name, url, email } = author as Record<string, unknown>;
    const problems: string[] = [];
    for (const key of Object.keys(author)) if (!AUTHOR_KEYS.has(key)) problems.push(`author.${key} is not an author field (name, url, email).`);
    if (typeof name !== 'string' || !name.trim() || name.length > 120) problems.push('author.name is a name of at most 120 characters.');
    if (url !== undefined && (typeof url !== 'string' || !/^https?:\/\/[^\s]{1,300}$/.test(url))) problems.push('author.url is a web address starting with https://.');
    if (email !== undefined && (typeof email !== 'string' || email.length > 191 || !/^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/.test(email))) problems.push('author.email is an email address, such as hello@acme.example.');
    return problems;
}
