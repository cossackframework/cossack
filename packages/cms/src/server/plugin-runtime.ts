import type { ActionPoint, ExtensionPoint, FilterContext, FilterPoint } from '@cossackframework/core/hooks';
import { CmsError } from '../errors';
import { EXTENSION_POINTS, pluginJob } from '../hooks';
import { ISOLATE_PROTOCOL, serverBlocks, type IsolateCall, type IsolatePoint, type IsolateRun } from '../isolation';
import { isPluginPoint, manifestProblems, providedPoints, requestedGrants, UNRESTRICTED_GRANT, type CmsPluginManifest } from '../manifest';
import type { Principal } from '../permissions';
import { pluginSettingsGroupId } from '../plugin-settings';
import { resolveResource } from '../resource';
import { pluginCapabilities, type PluginJobContext } from './capabilities';
import { serveIsolatedCall, type IsolatedPluginCode, type IsolatedWork } from './isolation';
import type { HostKernel } from './kernel';
import type { DrawnBlock, HostedPlugin, PluginContext, PluginRegistrationLike } from './plugin-types';
import type { Block } from '../blocks';
import { checkDrawnBlocks } from './drawn-blocks';

const ISOLATED_WORK_MS = 60_000;
const DRAW_MS = 2_000;

function isolatedCode(registration: PluginRegistrationLike): IsolatedPluginCode | null {
    const isolation = registration.isolation;
    return isolation?.mode === 'isolated' && typeof isolation.code === 'string' && typeof isolation.hash === 'string'
        ? { name: registration.name, version: registration.version, code: isolation.code, hash: isolation.hash } : null;
}

export class PluginRuntime {
    readonly #kernel: HostKernel;
    readonly plugins = new Map<string, HostedPlugin>();
    readonly points = new Map<string, { readonly point: ExtensionPoint; readonly plugin: string }>();
    readonly #isolated = new Map<string, { readonly context: PluginContext; readonly code: IsolatedPluginCode }>();

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
    }

    add(registration: PluginRegistrationLike): void {
        const manifest = (registration.manifest ?? { schemaVersion: 1, name: registration.name, version: registration.version }) as CmsPluginManifest;
        const problems = manifestProblems(manifest);
        if (manifest.name !== registration.name) problems.push(`The manifest names ${String(manifest.name)}, not ${registration.name}.`);
        if (isolatedCode(registration) && !this.#kernel.runner) problems.push('It runs isolated, and this application has no Worker Loader binding (LOADER) to run it. Add the binding, or add the plugin with --in-app.');
        const resources: string[] = [];
        if (!problems.length) {
            for (const declaration of manifest.resources ?? []) resources.push(this.#kernel.definitions.register(resolveResource({ ...declaration, owner: registration.name }, registration.name)).id);
        }
        this.plugins.set(registration.name, { registration, manifest, problems, resources, requested: problems.length ? [] : requestedGrants(manifest), commands: new Map(), blocks: new Map() });
    }

    resolvePoints(): void {
        for (const plugin of this.plugins.values()) {
            if (plugin.problems.length) continue;
            for (const point of providedPoints(plugin.manifest)) this.points.set(point.name, { point, plugin: plugin.manifest.name });
        }
        for (const plugin of [...this.plugins.values()]) {
            if (plugin.problems.length) continue;
            const problems: string[] = [];
            for (const hook of plugin.manifest.hooks ?? []) {
                if (!isPluginPoint(hook.point)) continue;
                const provided = this.points.get(hook.point);
                if (!provided) problems.push(`hooks: ${hook.point} is provided by no installed plugin.`);
                else if (provided.point.version !== hook.version) problems.push(`hooks: ${hook.point} is version ${provided.point.version}, not ${hook.version}.`);
            }
            if (problems.length) this.plugins.set(plugin.manifest.name, { ...plugin, problems, requested: [] });
        }
    }

    register(plugin: HostedPlugin): void {
        const register = plugin.registration.module?.register;
        const isolated = isolatedCode(plugin.registration);
        if (plugin.problems.length || (!isolated && typeof register !== 'function')) return;
        const name = plugin.manifest.name;
        const active = () => this.#kernel.host.plugins.active(name);
        const declared = new Set((plugin.manifest.hooks ?? []).map(hook => hook.point));
        const provided = new Set((plugin.manifest.provides ?? []).map(declaration => declaration.point));
        const declaredCommands = new Set((plugin.manifest.commands ?? []).map(command => command.name));
        const drawnBlocks = serverBlocks(plugin.manifest);
        const anyPoint = plugin.manifest.permissions?.unrestricted === true;
        const checkHook = (point: ExtensionPoint) => {
            if (!anyPoint && !declared.has(point.name)) throw new Error(`Plugin ${name} registers ${point.name}, which its manifest does not declare in hooks.`);
            const known = this.points.get(point.name);
            if (known && (known.point.kind !== point.kind || known.point.version !== point.version)) throw new Error(`Plugin ${name} registers ${point.name} as a version ${point.version} ${point.kind}; ${known.plugin} provides a version ${known.point.version} ${known.point.kind}.`);
        };
        const checkProvided = (point: ExtensionPoint) => {
            const known = this.points.get(point.name);
            if (!provided.has(point.name) || !known) throw new Error(`Plugin ${name} invokes ${point.name}, which its manifest does not declare in provides.`);
            if (known.point.kind !== point.kind || known.point.version !== point.version) throw new Error(`Plugin ${name} invokes ${point.name} as a version ${point.version} ${point.kind}, not the version ${known.point.version} ${known.point.kind} it provides.`);
        };
        const allowed = async (grant: string, what: string): Promise<void> => {
            if (!(await active())) throw new CmsError('CMS_UNAVAILABLE', `Plugin ${name} is not active.`);
            const granted = this.#kernel.activation.granted(name, await this.#kernel.activation.state());
            if (!granted.has(grant) && !granted.has(UNRESTRICTED_GRANT)) throw new CmsError('CMS_FORBIDDEN', `Plugin ${name} is not granted ${what}.`);
        };
        const capabilities = pluginCapabilities({ name, manifest: plugin.manifest, allowed, files: this.#kernel.host.files, mail: this.#kernel.host.mail, mailFrom: this.#kernel.mailFrom, users: this.#kernel.host.users, cache: this.#kernel.host.cache,
            outbox: this.#kernel.host.outbox, secrets: this.#kernel.secrets, ai: this.#kernel.host.ai, payments: this.#kernel.host.payments.provider, now: this.#kernel.now, queued: () => this.#kernel.host.outbox.written(),
            ...(isolated ? { jobRunner: (job: string, payload: unknown, ctx: PluginJobContext) => this.#runIsolated(name, { kind: 'job', name: job, payload, scheduledAt: ctx.scheduledAt, principal: ctx.principal }, 'work', [ctx.principal]) } : {}) });
        this.#kernel.hooks.addAction(pluginJob, async (event, ctx) => { if (event.plugin === name) await capabilities.runJob(event, { signal: ctx.signal }); }, { plugin: name });
        const context: PluginContext = {
            name,
            version: plugin.manifest.version,
            resources: plugin.resources,
            hooks: {
                addAction: (point, handler, options = {}) => {
                    checkHook(point);
                    this.#kernel.hooks.addAction(point, async (payload, ctx) => { if (await active()) await handler(payload, ctx); }, { ...options, plugin: name });
                },
                addFilter: (point, handler, options = {}) => {
                    checkHook(point);
                    this.#kernel.hooks.addFilter(point, async (value, ctx) => await active() ? handler(value, ctx) : value, { ...options, plugin: name });
                },
                point: ((pointName: string, kind: 'action' | 'filter') => {
                    const known = this.points.get(pointName);
                    if (!known || (!anyPoint && !declared.has(pointName) && !provided.has(pointName))) throw new Error(`Plugin ${name} asks for ${pointName}, which its manifest does not declare in hooks or provides.`);
                    if (known.point.kind !== kind) throw new Error(`${pointName} is ${known.point.kind === 'action' ? 'an action' : 'a filter'}, not ${kind === 'action' ? 'an action' : 'a filter'}.`);
                    return known.point;
                }) as PluginContext['hooks']['point'],
                doAction: async (point, payload, options) => {
                    checkProvided(point);
                    if (!(await active())) return Object.freeze({ ok: true, outcomes: Object.freeze([]), failed: Object.freeze([]) });
                    return this.#kernel.hooks.doAction(point, payload, options);
                },
                applyFilters: async (point, value, input, options) => {
                    checkProvided(point);
                    if (!(await active())) return value;
                    return this.#kernel.hooks.applyFilters(point, value, ...[input, options] as never);
                },
            },
            commands: {
                add: (command, handler) => {
                    if (!declaredCommands.has(command)) throw new Error(`Plugin ${name} adds command ${command}, which its manifest does not declare.`);
                    plugin.commands.set(command, handler);
                },
            },
            blocks: {
                add: (block, draw) => {
                    if (!drawnBlocks.has(block)) throw new Error(`Plugin ${name} draws block ${block}, which its manifest does not declare with "server": true.`);
                    plugin.blocks.set(block, draw);
                },
                refresh: async () => {
                    if (await active()) await this.#kernel.host.purge.queue(`Plugin ${name}`, { tags: [this.#kernel.host.purge.tag.plugin(name)] });
                },
            },
            cms: this.#kernel.host.plugins.for(name),
            files: capabilities.files,
            mail: capabilities.mail,
            jobs: capabilities.jobs,
            users: capabilities.users,
            cache: capabilities.cache,
            secrets: capabilities.secrets,
            ai: capabilities.ai,
            payments: capabilities.payments,
            unrestricted: async () => {
                await allowed(UNRESTRICTED_GRANT, 'unrestricted access');
                return { db: this.#kernel.db, host: this.#kernel.host, env: this.#kernel.env };
            },
            settings: {
                get: async field => {
                    if (!(await active())) throw new CmsError('CMS_UNAVAILABLE', `Plugin ${name} is not active.`);
                    const fields = plugin.manifest.settings?.fields;
                    if (typeof field !== 'string' || !fields || !Object.hasOwn(fields, field)) throw new CmsError('CMS_NOT_FOUND', `Unknown setting of plugin ${name}.`);
                    return structuredClone(await this.#kernel.host.settings.get(`${pluginSettingsGroupId(name)}.${field}`));
                },
                all: async () => {
                    if (!(await active())) throw new CmsError('CMS_UNAVAILABLE', `Plugin ${name} is not active.`);
                    const values = await this.#kernel.host.settings.all();
                    return Object.fromEntries(Object.keys(plugin.manifest.settings?.fields ?? {}).map(field => [field, structuredClone(values[`${pluginSettingsGroupId(name)}.${field}`])]));
                },
            },
            fetch: async (input, init) => {
                const granted = this.#kernel.activation.granted(name, await this.#kernel.activation.state());
                const unrestricted = granted.has(UNRESTRICTED_GRANT);
                const hosts = [...granted].filter(grant => grant.startsWith('network:')).map(grant => grant.slice('network:'.length));
                const check = (url: URL) => {
                    if (!unrestricted && !hosts.some(host => host === url.hostname || (host.startsWith('*.') && url.hostname.endsWith(host.slice(1))))) {
                        throw new CmsError('CMS_FORBIDDEN', `Plugin ${name} is not granted network access to ${url.hostname}.`);
                    }
                };
                let url = new URL(input instanceof Request ? input.url : String(input));
                check(url);
                if (unrestricted) return this.#kernel.fetch(input, init);
                // Follow redirects here, so that each hop is checked against the granted hosts.
                const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
                const redirect = init?.redirect ?? (input instanceof Request ? input.redirect : 'follow');
                let response = await this.#kernel.fetch(input, { ...init, redirect: 'manual' });
                const location = () => response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
                if (redirect === 'manual' || !location()) return response;
                if (redirect === 'error') throw new TypeError(`Plugin ${name}'s request was redirected.`);
                if (method !== 'GET' && method !== 'HEAD') return response;
                const given = init?.headers ?? (input instanceof Request ? input.headers : undefined);
                const headers = given && new Headers(given);
                const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
                for (let hop = 0; hop < 5 && location(); hop++) {
                    const next = new URL(location()!, url);
                    check(next);
                    if (next.origin !== url.origin) for (const name of ['authorization', 'cookie', 'proxy-authorization']) headers?.delete(name);
                    url = next;
                    await response.body?.cancel().catch(() => undefined);
                    response = await this.#kernel.fetch(url.href, { method, redirect: 'manual', ...(headers ? { headers } : {}), ...(signal ? { signal } : {}) });
                }
                if (location()) throw new CmsError('CMS_UNAVAILABLE', `Plugin ${name}'s request was redirected too many times.`);
                return response;
            },
        };
        if (isolated) this.#registerIsolated(plugin, context, isolated);
        else (register as (context: PluginContext) => void)(context);
    }

    isolatedCall(name: string, member: string, args: readonly unknown[], principals: readonly Principal[]): Promise<unknown> {
        const isolated = this.#isolated.get(name);
        if (!isolated) return Promise.reject(new CmsError('CMS_NOT_FOUND', `Plugin ${name} does not run isolated on this site.`));
        return serveIsolatedCall(isolated.context, member, args, principals);
    }

    #registerIsolated(plugin: HostedPlugin, context: PluginContext, code: IsolatedPluginCode): void {
        const name = plugin.manifest.name;
        this.#isolated.set(name, { context, code });
        for (const hook of plugin.manifest.hooks ?? []) {
            const point = this.#pointNamed(hook.point);
            if (!point) continue;
            const options = { priority: hook.priority ?? 10 };
            if (point.kind === 'action') {
                context.hooks.addAction(point as ActionPoint<unknown>, async (payload, ctx) => { await this.#runIsolated(name, { kind: 'action', point: point.name, payload }, 'hook', [], ctx.deadline); }, options);
            } else {
                context.hooks.addFilter(point as FilterPoint<unknown, unknown>, (value, ctx) => this.#runIsolated(name, { kind: 'filter', point: point.name, value, input: (ctx as FilterContext<unknown>).input }, 'hook', [], ctx.deadline), options);
            }
        }
        for (const block of serverBlocks(plugin.manifest)) {
            context.blocks.add(block, data => this.#runIsolated(name, { kind: 'block', name: block, data }, 'hook', [], Date.now() + DRAW_MS) as Promise<DrawnBlock[]>);
        }
        for (const command of plugin.manifest.commands ?? []) {
            context.commands.add(command.name, (input, { principal }) => this.#runIsolated(name, { kind: 'command', name: command.name, input, principal }, 'work', [principal]));
        }
    }

    async drawBlock(type: string, data: { readonly [field: string]: unknown }): Promise<Block[]> {
        const [name = '', block = ''] = type.split('/');
        const plugin = this.plugins.get(name);
        if (!plugin || plugin.problems.length || !serverBlocks(plugin.manifest).has(block) || !(await this.#kernel.host.plugins.active(name))) return [];
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const draw = plugin.blocks.get(block);
            if (!draw) throw new Error('its server code does not call context.blocks.add() for it.');
            const late = new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => { const error = new Error(`it did not finish in ${DRAW_MS / 1_000} seconds.`); controller.abort(error); reject(error); }, DRAW_MS);
            });
            return checkDrawnBlocks(await Promise.race([draw(structuredClone(data), { signal: controller.signal }), late]), this.#kernel.host.blocks.types);
        } catch (error) {
            console.error(`[cossack] COSSACK_PLUGIN_BLOCK: ${type} is not shown: ${(error as Error).message}`);
            return [];
        } finally { clearTimeout(timer); }
    }

    #pointNamed(name: string): ExtensionPoint | undefined {
        return this.points.get(name)?.point ?? EXTENSION_POINTS.find(point => point.name === name);
    }

    #isolatePoints(plugin: HostedPlugin): IsolatePoint[] {
        const names = [...(plugin.manifest.hooks ?? []).map(hook => hook.point), ...(plugin.manifest.provides ?? []).map(point => point.point)];
        return names.flatMap(pointName => {
            const point = this.#pointNamed(pointName);
            return point ? [{ name: point.name, kind: point.kind, version: point.version, timeoutMs: point.timeoutMs }] : [];
        });
    }

    async #runIsolated(name: string, run: IsolateRun, work: IsolatedWork, principals: readonly Principal[], deadline = Date.now() + ISOLATED_WORK_MS): Promise<unknown> {
        const isolated = this.#isolated.get(name);
        const plugin = this.plugins.get(name);
        if (!isolated || !plugin || !this.#kernel.runner) throw new CmsError('CMS_UNAVAILABLE', `Plugin ${name} cannot run isolated here.`);
        const call: IsolateCall = { protocol: ISOLATE_PROTOCOL, site: this.#kernel.site, deadline, resources: plugin.resources, points: this.#isolatePoints(plugin), payments: this.#kernel.host.payments.provider?.name ?? null, run };
        try {
            return await this.#kernel.runner.run(isolated.code, call, { site: this.#kernel.site, plugin: name, deadline, principals }, work);
        } catch (error) {
            if ((error as { name?: unknown } | null)?.name === 'DataCloneError') {
                throw Object.assign(new Error(`Plugin ${name} could not be called with ${run.kind === 'action' || run.kind === 'filter' ? run.point : run.name}: its data cannot be copied into the plugin's Worker (${(error as Error).message}).`), { code: 'COSSACK_PLUGIN_PAYLOAD' });
            }
            throw error;
        }
    }
}
