import type { Block } from '../blocks';
import type { EditorLayoutAddition } from '../editor-layout';
import { CmsError } from '../errors';
import { UNRESTRICTED_GRANT, type PluginCommand, type SlotLink } from '../manifest';
import { hasPermission, isNetworkAdmin, PERMISSIONS, principalId, type Principal } from '../permissions';
import type { ResourceAction } from '../resource';
import { unrestrictedGrantAudit } from './audit';
import { batchResource } from './batch';
import type { HostKernel } from './kernel';
import { pluginState } from './network-policy';
import { seedFieldGroups, seedPatterns, seedRoles } from './plugin-seeds';
import { PLUGIN_ENABLED, type CommandContext, type PluginCms, type PluginResource, type PluginStatus } from './plugin-types';
import type { OperationContext } from './repository';
import type { DueSchedule } from './schedules';

export class CmsPlugins {
    readonly #kernel: HostKernel;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
    }

    activeNames(): readonly string[] {
        return [...this.#kernel.activation.activePlugins];
    }

    /** An upgrade that requests more stays inactive until it is granted again. */
    async grant(name: string, principal: Principal, options: { unrestricted?: boolean } = {}): Promise<PluginStatus> {
        if (!hasPermission(principal, PERMISSIONS.managePlugins)) throw new CmsError('CMS_FORBIDDEN', 'Not allowed to manage plugins.');
        const plugin = this.#kernel.runtime.plugins.get(name);
        const network = pluginState((await this.#kernel.activation.state()).policy, name);
        if (!plugin || network === 'hidden') throw new CmsError('CMS_NOT_FOUND', `Unknown plugin ${name}.`);
        if (network === 'network') throw new CmsError('CMS_FORBIDDEN', `The network activates ${name} on every site.`);
        if (plugin.problems.length) throw new CmsError('CMS_VALIDATION', `Plugin ${name} has an invalid manifest: ${plugin.problems.join(' ')}`);
        const unrestricted = plugin.requested.includes(UNRESTRICTED_GRANT);
        if (unrestricted && !options.unrestricted) throw new CmsError('CMS_CONFLICT', `Plugin ${name} was not enabled: unrestricted access has to be confirmed on its own.`);
        if (unrestricted && !isNetworkAdmin(principal)) throw new CmsError('CMS_FORBIDDEN', 'Only a network admin can grant unrestricted access.');
        const now = this.#kernel.now();
        await this.#kernel.db.write([
            ...(unrestricted ? [unrestrictedGrantAudit(name, principalId(principal), now)] : []),
            { rql: 'DELETE FROM cms_grants WHERE subject = $subject', params: { $subject: `plugin:${name}` } },
            ...[PLUGIN_ENABLED, ...plugin.requested].map((permission, index) => ({
                rql: 'INSERT INTO cms_grants (id, subject, permission, revision, created_at) VALUES ($id, $subject, $permission, $revision, $now)',
                params: { $id: `${name}:${index}:${now}`, $subject: `plugin:${name}`, $permission: permission, $revision: now, $now: now },
            })),
        ], { kind: 'cms.grants', retryConflicts: 5 });
        this.#kernel.activation.forget();
        await this.#kernel.activation.refreshPlugins();
        await this.#kernel.purgeSite('plugins');
        await seedFieldGroups(this.#kernel, plugin, principal);
        await seedPatterns(this.#kernel, plugin, principal);
        await seedRoles(this.#kernel, plugin);
        return this.#kernel.activation.pluginStatus(plugin, await this.#kernel.activation.state());
    }

    async revoke(name: string, principal: Principal): Promise<void> {
        if (!hasPermission(principal, PERMISSIONS.managePlugins)) throw new CmsError('CMS_FORBIDDEN', 'Not allowed to manage plugins.');
        if (pluginState((await this.#kernel.activation.state()).policy, name) === 'network') throw new CmsError('CMS_FORBIDDEN', `The network keeps ${name} active on every site.`);
        await this.#kernel.db.write([{ rql: 'DELETE FROM cms_grants WHERE subject = $subject', params: { $subject: `plugin:${name}` } }], { kind: 'cms.grants', retryConflicts: 5 });
        this.#kernel.activation.forget();
        await this.#kernel.activation.refreshPlugins();
        await this.#kernel.purgeSite('plugins');
    }

    commands(): { plugin: string; command: PluginCommand }[] {
        return [...this.#kernel.runtime.plugins.values()].flatMap(plugin => (plugin.manifest.commands ?? []).map(command => ({ plugin: plugin.manifest.name, command })));
    }

    async run(plugin: string, name: string, input: { readonly [option: string]: string | number | boolean }, context: CommandContext): Promise<unknown> {
        const hosted = this.#kernel.runtime.plugins.get(plugin);
        const command = hosted?.manifest.commands?.find(entry => entry.name === name);
        const handler = hosted?.commands.get(name);
        if (!hosted || !command || !handler) throw new CmsError('CMS_NOT_FOUND', `Unknown command ${plugin}:${name}.`);
        if (!hasPermission(context.principal, PERMISSIONS.dashboard) || (command.permission && !hasPermission(context.principal, command.permission))) {
            throw new CmsError(context.principal.kind === 'anonymous' ? 'CMS_UNAUTHENTICATED' : 'CMS_FORBIDDEN', `Not allowed to run ${plugin}:${name}.`);
        }
        if (!(await this.#kernel.activation.pluginActive(plugin))) throw new CmsError('CMS_UNAVAILABLE', `Plugin ${plugin} is not active.`);
        return handler(input, context);
    }

    async slotLinks(slot: string, principal: Principal): Promise<(SlotLink & { plugin: string })[]> {
        const links: (SlotLink & { plugin: string })[] = [];
        for (const plugin of this.#kernel.runtime.plugins.values()) {
            const entries = plugin.manifest.ui?.slots?.[slot] ?? [];
            if (!entries.length || !(await this.#kernel.activation.pluginActive(plugin.manifest.name))) continue;
            for (const link of entries) if (!link.permission || hasPermission(principal, link.permission)) links.push({ ...link, plugin: plugin.manifest.name });
        }
        return links;
    }

    editorLayouts(collection: string): EditorLayoutAddition[] {
        return [...this.#kernel.runtime.plugins.values()].filter(plugin => !plugin.problems.length && this.#kernel.activation.activePlugins.has(plugin.manifest.name))
            .flatMap(plugin => (plugin.manifest.editor ?? []).filter(entry => entry.collection === collection)
                .map(entry => ({ plugin: plugin.manifest.name, layout: { tabs: entry.tabs ?? [], sidebar: entry.sidebar ?? [] } })));
    }

    for(name: string): PluginCms {
        const cms: PluginCms = {
            batch: async (writes, context) => {
                if (!Array.isArray(writes)) throw new CmsError('CMS_VALIDATION', 'A batch is a list of writes.');
                for (const write of writes) {
                    const id = write && typeof write === 'object' ? batchResource(write) : undefined;
                    if (typeof id !== 'string') throw new CmsError('CMS_VALIDATION', 'A write creates, updates or deletes a record.');
                    await cms.resource(id).checkGrant('create' in write ? 'create' : 'update' in write ? 'update' : 'delete');
                }
                for (const guard of context?.guards ?? []) await cms.resource(String(guard?.resource)).checkGrant('read');
                return this.#kernel.host.batch(writes, context);
            },
            resource: ((id: string): PluginResource => {
                const plugin = this.#kernel.runtime.plugins.get(name);
                const own = (plugin?.resources.includes(id) || plugin?.manifest.collections?.some(collection => `cms/${collection.name}` === id)) ?? false;
                const requested = new Set((plugin?.requested ?? []).filter(grant => grant.startsWith(`resource:${id}:`)).map(grant => grant.slice(`resource:${id}:`.length) as ResourceAction));
                const unrestricted = plugin?.requested.includes(UNRESTRICTED_GRANT) ?? false;
                if (!own && !requested.size && !unrestricted) throw new CmsError('CMS_FORBIDDEN', `Plugin ${name} has no grant for ${id}.`);
                const repository = this.#kernel.definitions.repository(id);
                const check = (action: ResourceAction): Promise<void> => {
                    if (own) return Promise.resolve();
                    if (!unrestricted && !requested.has(action)) throw new CmsError('CMS_FORBIDDEN', `Plugin ${name} may not ${action} ${id}.`);
                    return this.#kernel.activation.state().then(state => {
                        const granted = this.#kernel.activation.granted(name, state);
                        if (!granted.has(`resource:${id}:${action}`) && !granted.has(UNRESTRICTED_GRANT)) throw new CmsError('CMS_FORBIDDEN', `Plugin ${name} is not granted ${action} on ${id}.`);
                    });
                };
                return {
                    get: (key, context) => check('read').then(() => repository.get(key, context)),
                    list: (options, context) => check('read').then(() => repository.list(options, context)),
                    count: (filter, context) => check('read').then(() => repository.count(filter, context)),
                    search: (query, options, context) => check('read').then(() => repository.search(query, options, context)),
                    create: (input, context) => check('create').then(() => repository.create(input, context)),
                    update: (key, patch, context) => check('update').then(() => repository.update(key, patch, context)),
                    delete: (key, context) => check('delete').then(() => repository.delete(key, context)),
                    checkGrant: async action => { await check(action); },
                };
            }) as PluginCms['resource'],
        };
        return cms;
    }

    active(name: string): Promise<boolean> { return this.#kernel.activation.pluginActive(name); }

    /** Empty for a block that no plugin draws on the server, and after an error. */
    drawBlock(type: string, data: { readonly [field: string]: unknown }): Promise<Block[]> {
        return this.#kernel.runtime.drawBlock(type, data);
    }

    isolatedCall(name: string, member: string, args: readonly unknown[], principals: readonly Principal[]): Promise<unknown> {
        return this.#kernel.runtime.isolatedCall(name, member, args, principals);
    }
}

export async function dueSchedules(kernel: HostKernel): Promise<DueSchedule[]> {
    const state = await kernel.activation.state();
    const due: DueSchedule[] = [];
    for (const plugin of kernel.runtime.plugins.values()) {
        if (plugin.problems.length || !plugin.manifest.schedules?.length) continue;
        const granted = kernel.activation.granted(plugin.manifest.name, state);
        if (!granted.has('capability:jobs') && !granted.has(UNRESTRICTED_GRANT)) continue;
        if (!(await kernel.activation.pluginStatus(plugin, state)).active) continue;
        for (const schedule of plugin.manifest.schedules) due.push({ plugin: plugin.manifest.name, name: schedule.name, cron: schedule.cron });
    }
    return due;
}
