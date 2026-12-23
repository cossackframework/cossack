import { CmsError } from '../errors';
import type { PluginJobEvent } from '../hooks';
import { RESERVED_PLUGIN_NAMES, type CmsPluginManifest } from '../manifest';
import { mediaUrl, type MediaKind } from '../media';
import { systemPrincipal, type Principal } from '../permissions';
import type { CmsCache } from './cache';
import type { CmsFile, FileMetadata, FileService } from './files';
import type { CmsMailer } from './mail';
import type { Outbox } from './outbox';
import type { CmsUser, CmsUsers } from './users';
import type { AiProvider, AiRequest } from './ai';
import type { Checkout, CheckoutInput, PaymentsProvider } from './payments';

export interface PluginFiles {
    /** A stream needs `size`. */
    upload(file: { name: string; contentType: string; size?: number; body: ReadableStream<Uint8Array> | Uint8Array | string } & FileMetadata): Promise<CmsFile>;
    get(id: string): Promise<CmsFile | null>;
    list(options?: { kind?: MediaKind; search?: string; limit?: number; offset?: number }): Promise<{ items: CmsFile[]; total: number }>;
    open(id: string): Promise<{ file: CmsFile; body: ReadableStream<Uint8Array> } | null>;
    update(id: string, patch: FileMetadata): Promise<CmsFile>;
    delete(id: string): Promise<void>;
    url(file: { readonly id: string; readonly name: string }): string;
}

export interface PluginMail {
    send(message: { to: string; subject: string; text: string; replyTo?: string }): Promise<void>;
}

export interface PluginJobContext {
    readonly principal: Principal;
    readonly scheduledAt: number | null;
    readonly signal?: AbortSignal;
}
export type PluginJobHandler<P = unknown> = (payload: P, context: PluginJobContext) => unknown;

export interface PluginJobs {
    handle<P = unknown>(name: string, handler: PluginJobHandler<P>): void;
    /** A `key` queues once, and later calls return false. The payload is JSON up to 64 KB. */
    enqueue(name: string, payload?: unknown, options?: { at?: number; delayMs?: number; key?: string }): Promise<boolean>;
}

export interface PluginUser {
    readonly id: string;
    readonly email: string;
    readonly name: string;
    readonly slug: string | null;
    readonly avatar: string | null;
    readonly status: 'active' | 'disabled';
    readonly roles: readonly string[];
    readonly createdAt: number;
    readonly meta: unknown;
}

export interface PluginUsers {
    get(id: string): Promise<PluginUser | null>;
    findByEmail(email: string): Promise<PluginUser | null>;
    list(options?: { search?: string; role?: string; limit?: number; offset?: number }): Promise<{ items: PluginUser[]; total: number }>;
    /** A role is allowed only when all its permissions belong to the plugin. */
    create(input: { email: string; name: string; password?: string; roles?: readonly string[] }): Promise<PluginUser>;
    setMeta(id: string, value: unknown): Promise<boolean>;
}

export interface PluginCache {
    get<T = unknown>(key: string): Promise<T | undefined>;
    set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void>;
    delete(key: string): Promise<void>;
    remember<T>(key: string, ttlMs: number, compute: () => Promise<T>): Promise<T>;
}

export interface PluginAi {
    complete(request: AiRequest): Promise<string>;
}

export interface PluginPayments {
    checkout(input: CheckoutInput): Promise<Checkout>;
    readonly provider: string | null;
}

export interface PluginSecrets {
    get(name: string): Promise<string | undefined>;
}

export interface PluginCapabilities {
    readonly files: PluginFiles;
    readonly mail: PluginMail;
    readonly jobs: PluginJobs;
    readonly users: PluginUsers;
    readonly cache: PluginCache;
    readonly secrets: PluginSecrets;
    readonly ai: PluginAi;
    readonly payments: PluginPayments;
    runJob(event: PluginJobEvent, context: { signal?: AbortSignal }): Promise<void>;
}

export interface CapabilityHost {
    readonly name: string;
    readonly manifest: CmsPluginManifest;
    allowed(grant: string, what: string): Promise<void>;
    readonly jobRunner?: (name: string, payload: unknown, context: PluginJobContext) => Promise<unknown>;
    readonly files: FileService | null;
    readonly mail: CmsMailer | null;
    readonly mailFrom: string;
    readonly users: CmsUsers;
    readonly cache: CmsCache;
    readonly outbox: Outbox;
    readonly secrets: (name: string) => string | undefined;
    readonly ai: AiProvider | null;
    readonly payments: PaymentsProvider | null;
    readonly now: () => number;
    readonly queued: () => void;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const JOB_NAME = /^[a-z][a-z0-9-]{0,40}$/;
const JOB_KEY = /^[\x21-\x7e]{1,120}$/;
const CACHE_KEY = /^[\x21-\x7e]{1,150}$/;
const MAX_PAYLOAD = 64 * 1024;
const MAX_TEXT = 100 * 1024;
const MAX_DELAY = 366 * 24 * 60 * 60_000;

export function pluginMetaKey(plugin: string): string {
    const safe = plugin.replace(/-/g, '_');
    if (safe.length <= 37) return `_p_${safe}`;
    let hash = 0x811c9dc5;
    for (const char of plugin) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 0x01000193) >>> 0; }
    return `_p_${safe.slice(0, 28)}_${hash.toString(16).padStart(8, '0')}`;
}

export function pluginCapabilities(host: CapabilityHost): PluginCapabilities {
    const { name } = host;
    const owner = `plugin:${name}`;
    const principal = systemPrincipal(owner);
    const metaKey = pluginMetaKey(name);
    const handlers = new Map<string, PluginJobHandler>();

    const storage = (): FileService => {
        if (!host.files) throw new CmsError('CMS_UNAVAILABLE', 'The site has no file storage.');
        return host.files;
    };
    const own = async (id: string): Promise<CmsFile> => {
        const file = await storage().get(id);
        if (!file) throw new CmsError('CMS_NOT_FOUND', 'File not found.');
        if (file.owner !== owner) throw new CmsError('CMS_FORBIDDEN', `Plugin ${name} does not own this file.`);
        return file;
    };
    const files: PluginFiles = {
        upload: async file => {
            await host.allowed('capability:files', 'files');
            const service = storage();
            const { body, size: declared, ...metadata } = file;
            let stream: ReadableStream<Uint8Array>;
            let size: number;
            if (typeof body === 'string' || body instanceof Uint8Array) {
                const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body.slice();
                size = bytes.byteLength;
                stream = new Response(bytes.buffer as ArrayBuffer).body!;
            } else {
                if (!Number.isSafeInteger(declared) || (declared as number) < 0) throw new CmsError('CMS_VALIDATION', 'A streamed upload needs its size.');
                size = declared as number;
                stream = body;
            }
            return service.upload({ ...metadata, size, body: stream }, { principal, owner });
        },
        get: async id => { await host.allowed('capability:files', 'files'); return storage().get(id); },
        list: async (options = {}) => { await host.allowed('capability:files', 'files'); return storage().list({ ...options, owner }); },
        open: async id => { await host.allowed('capability:files', 'files'); return storage().open(id); },
        update: async (id, patch) => { await host.allowed('capability:files', 'files'); await own(id); return storage().update(id, patch, { principal }); },
        delete: async id => { await host.allowed('capability:files', 'files'); await own(id); await storage().delete(id, { principal }); },
        url: file => mediaUrl(file),
    };

    const mail: PluginMail = {
        send: async message => {
            await host.allowed('capability:mail', 'mail');
            if (!host.mail) throw new CmsError('CMS_UNAVAILABLE', 'The site cannot send email: no sender is configured.');
            if (typeof message?.to !== 'string' || message.to.length > 320 || !EMAIL.test(message.to)) throw new CmsError('CMS_VALIDATION', 'to must be one email address.');
            if (typeof message.subject !== 'string' || !message.subject.trim() || message.subject.length > 200) throw new CmsError('CMS_VALIDATION', 'subject is 1 to 200 characters.');
            if (typeof message.text !== 'string' || !message.text.trim() || message.text.length > MAX_TEXT) throw new CmsError('CMS_VALIDATION', 'text is up to 100 KB.');
            if (message.replyTo !== undefined && (typeof message.replyTo !== 'string' || !EMAIL.test(message.replyTo))) throw new CmsError('CMS_VALIDATION', 'replyTo must be an email address.');
            await host.mail.send({ kind: 'plugin', plugin: host.name, to: message.to, from: host.mailFrom, subject: message.subject.trim(), text: message.text, ...(message.replyTo ? { replyTo: message.replyTo } : {}) });
        },
    };

    const jobs: PluginJobs = {
        handle: (jobName, handler) => {
            if (typeof jobName !== 'string' || !JOB_NAME.test(jobName)) throw new Error(`Plugin ${name} names job ${String(jobName)}; job names are lowercase letters, digits and hyphens.`);
            if (typeof handler !== 'function') throw new Error(`Plugin ${name} handles job ${jobName} without a function.`);
            if (handlers.has(jobName)) throw new Error(`Plugin ${name} handles job ${jobName} twice.`);
            handlers.set(jobName, handler as PluginJobHandler);
        },
        enqueue: async (jobName, payload = null, options = {}) => {
            await host.allowed('capability:jobs', 'jobs');
            const known = typeof jobName === 'string' && (handlers.has(jobName) || (host.jobRunner !== undefined && JOB_NAME.test(jobName)));
            if (!known) throw new CmsError('CMS_NOT_FOUND', `Plugin ${name} has no handler for job ${String(jobName)}.`);
            const json = JSON.stringify(payload ?? null);
            if (json === undefined || json.length > MAX_PAYLOAD) throw new CmsError('CMS_LIMIT', 'A job payload is JSON up to 64 KB.');
            const now = host.now();
            let at = now;
            if (options.at !== undefined) {
                if (!Number.isFinite(options.at)) throw new CmsError('CMS_VALIDATION', 'at must be a time in milliseconds.');
                at = Math.max(now, Math.floor(options.at));
            } else if (options.delayMs !== undefined) {
                if (!Number.isFinite(options.delayMs) || options.delayMs < 0) throw new CmsError('CMS_VALIDATION', 'delayMs must be a non-negative number.');
                at = now + Math.floor(options.delayMs);
            }
            if (at - now > MAX_DELAY) throw new CmsError('CMS_VALIDATION', 'A job runs within a year.');
            if (options.key !== undefined && (typeof options.key !== 'string' || !JOB_KEY.test(options.key))) throw new CmsError('CMS_VALIDATION', 'A job key is 1-120 printable characters without spaces.');
            const eventId = `job:${name}:${jobName}:${options.key ?? crypto.randomUUID()}`;
            const event: PluginJobEvent = { eventId, topic: 'plugin.job', at: now, plugin: name, name: jobName, payload: JSON.parse(json) as unknown, scheduledAt: null, key: options.key ?? null };
            const queued = await host.outbox.enqueue('plugin.job', event, { availableAt: at, ignoreDuplicate: options.key !== undefined });
            if (queued) host.queued();
            return queued;
        },
    };

    const view = (user: CmsUser): PluginUser => Object.freeze({
        id: user.id, email: user.email, name: user.name, slug: user.slug, avatar: user.avatar, status: user.status, roles: Object.freeze([...user.roles]),
        createdAt: user.createdAt, meta: Object.hasOwn(user.meta, metaKey) ? structuredClone(user.meta[metaKey]) : null,
    });
    const assignable = async (): Promise<Set<string>> => {
        const roles = await host.users.roles({ limit: 100 });
        const own = (permission: string) => !RESERVED_PLUGIN_NAMES.has(name) && (permission.startsWith(`${name}:`) || permission.startsWith(`${name}/`));
        return new Set(roles.filter(role => role.permissions.every(own)).map(role => role.id));
    };
    const users: PluginUsers = {
        get: async id => { await host.allowed('users:read', 'reading members'); const user = await host.users.get(id); return user ? view(user) : null; },
        findByEmail: async email => { await host.allowed('users:read', 'reading members'); const user = await host.users.findByEmail(email); return user ? view(user) : null; },
        list: async (options = {}) => {
            await host.allowed('users:read', 'reading members');
            const page = await host.users.list(options);
            return { items: page.items.map(view), total: page.total };
        },
        create: async input => {
            await host.allowed('users:write', 'creating members');
            const roles = [...new Set(input.roles ?? [])];
            if (roles.length) {
                const allowed = await assignable();
                for (const role of roles) if (!allowed.has(role)) throw new CmsError('CMS_FORBIDDEN', `Plugin ${name} may not assign the role ${role}.`);
            }
            return view(await host.users.create({ email: input.email, name: input.name, roles, ...(input.password !== undefined ? { password: input.password } : {}) }));
        },
        setMeta: async (id, value) => {
            await host.allowed('users:write', 'writing members');
            return host.users.setSystemMeta(id, metaKey, value === undefined ? null : value);
        },
    };

    const prefix = `plugin:${name}:`;
    const cacheKey = (key: string): string => {
        if (typeof key !== 'string' || !CACHE_KEY.test(key)) throw new CmsError('CMS_VALIDATION', 'Cache keys are 1-150 printable characters without spaces.');
        return prefix + key;
    };
    const cache: PluginCache = {
        get: async key => { await host.allowed('capability:cache', 'the cache'); return host.cache.get(cacheKey(key)); },
        set: async (key, value, ttlMs) => { await host.allowed('capability:cache', 'the cache'); await host.cache.set(cacheKey(key), value, ttlMs); },
        delete: async key => { await host.allowed('capability:cache', 'the cache'); await host.cache.delete(cacheKey(key)); },
        remember: async (key, ttlMs, compute) => { await host.allowed('capability:cache', 'the cache'); return (await host.cache.remember(cacheKey(key), ttlMs, compute)).value; },
    };

    const declaredSecrets = new Set(host.manifest.permissions?.secrets ?? []);
    const anySecret = host.manifest.permissions?.unrestricted === true;
    const secrets: PluginSecrets = {
        get: async secret => {
            if (typeof secret !== 'string' || (!anySecret && !declaredSecrets.has(secret))) throw new CmsError('CMS_FORBIDDEN', `Plugin ${name} does not declare the secret ${String(secret)}.`);
            await host.allowed(`secret:${secret}`, `the secret ${secret}`);
            return host.secrets(secret);
        },
    };

    const ai: PluginAi = {
        complete: async request => {
            await host.allowed('capability:ai', 'the AI provider');
            if (!host.ai) throw new CmsError('CMS_UNAVAILABLE', 'The application has no AI provider.');
            return host.ai.complete(request);
        },
    };
    const payments: PluginPayments = {
        get provider() { return host.payments?.name ?? null; },
        checkout: async input => {
            await host.allowed('capability:payments', 'payments');
            if (!host.payments) throw new CmsError('CMS_UNAVAILABLE', 'The application has no payments provider.');
            return host.payments.checkout(input);
        },
    };

    const runJob = async (event: PluginJobEvent, context: { signal?: AbortSignal }): Promise<void> => {
        await host.allowed('capability:jobs', 'jobs');
        const runner = host.jobRunner;
        const handler = handlers.get(event.name) ?? (runner ? ((payload: unknown, context: PluginJobContext) => runner(event.name, payload, context)) : undefined);
        if (!handler) throw new CmsError('CMS_NOT_FOUND', `Plugin ${name} has no handler for job ${event.name}.`);
        await handler(event.payload, { principal, scheduledAt: event.scheduledAt, ...(context.signal ? { signal: context.signal } : {}) });
    };

    return Object.freeze({ files, mail, jobs, users, cache, secrets, ai, payments, runJob });
}
