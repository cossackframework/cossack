import './metadata';
import { isEndpoint, markEndpoint } from './endpoint';
import { storageCapabilities, storageRequirements, readStorageCapabilities, assertStorageRequirements, type StorageCapabilities, type StorageRequirements } from './storage-capabilities';
import { assertRateLimitKey as assertKey, rateLimitNamespace, rateLimitStorageKey, redisEndpoint, redisToken } from './rate-limit-policy';
import type { Context } from 'hono';
import { routePath } from 'hono/route';
import { assertRateLimitNotAborted, readRateLimitResponse, runRateLimitOperation, rateLimitTimeout, RATE_LIMIT_RESPONSE_MAX_BYTES, type RateLimitHitOptions } from './rate-limit-io';
export { RATE_LIMIT_RESPONSE_MAX_BYTES, type RateLimitHitOptions } from './rate-limit-io';

export const RATE_LIMIT_METADATA_KEY = 'cossack:rate-limit';

export interface RateLimitOptions {
    requires?: StorageRequirements;
    /** Milliseconds. Default: 60,000. */
    window?: number;
    /** Requests allowed per window. Default: 60. 0 refuses all. */
    max?: number;
    /** Who to count. Default: the user ID, or the client IP. */
    key?: (c: Context) => string;
    message?: string;
    backendTimeoutMs?: number;
}

/** Where the counts are kept. The default store counts for one process only. */
export interface RateLimitStore {
    readonly capabilities?: StorageCapabilities;
    /** Count one request. `resetAt` is in Unix milliseconds. */
    hit(key: string, windowMs: number, options?: RateLimitHitOptions): Promise<{ count: number; resetAt: number }> | { count: number; resetAt: number };
}

const RATE_LIMIT_COUNTER_KEY = 'cossack:rate-limit:counter';
const MAX_ALARM_TIMESTAMP = 8_640_000_000_000_000;
type RateLimitCounter = { count: number; resetAt: number };

function validWindow(windowMs: number, now: number): boolean {
    return Number.isSafeInteger(windowMs) && windowMs > 0 && windowMs <= MAX_ALARM_TIMESTAMP - now;
}

function assertWindow(windowMs: number): void {
    if (!validWindow(windowMs, Date.now())) {
        throw new Error('[Cossack] Rate-limit window must be positive integer milliseconds within the timestamp range.');
    }
}

function assertRateLimitOptions(options: unknown): asserts options is RateLimitOptions {
    if (!options || typeof options !== 'object' || Array.isArray(options) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(options)) ||
        Object.keys(options).some(key => !['window', 'max', 'key', 'message', 'backendTimeoutMs', 'requires'].includes(key))) {
        throw new Error('[Cossack] Rate-limit options must be an object with window (milliseconds), max, key, message, backendTimeoutMs or requires.');
    }
}

function hasMethod(value: unknown, method: string): boolean {
    return value !== null && (typeof value === 'object' || typeof value === 'function') &&
        typeof (value as Record<string, unknown>)[method] === 'function';
}

function credential(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
}

function readCounter(value: unknown): RateLimitCounter {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('[Cossack] Invalid rate-limit counter returned by storage.');
    }
    const { count, resetAt } = value as Partial<RateLimitCounter>;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0 ||
        typeof resetAt !== 'number' || !Number.isSafeInteger(resetAt) || resetAt <= 0 || resetAt > MAX_ALARM_TIMESTAMP) {
        throw new Error('[Cossack] Invalid rate-limit counter returned by storage.');
    }
    return { count, resetAt };
}

const MEMORY_SWEEP_BATCH = 8;

interface MemoryBucket {
    readonly key: string;
    count: number;
    readonly resetAt: number;
    older?: MemoryBucket;
    newer?: MemoryBucket;
}

/** Counters in memory. When full, the oldest window is dropped and its count is lost. */
export class InMemoryRateLimitStore implements RateLimitStore {
    readonly capabilities = storageCapabilities('rate-limit', 'memory');
    private readonly entries = new Map<string, MemoryBucket>();
    private readonly maxEntries: number;
    private oldest: MemoryBucket | undefined;
    private newest: MemoryBucket | undefined;
    private sweep: MemoryBucket | undefined;

    constructor(maxEntries = 10_000) {
        if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 100000) {
            throw new Error('[Cossack] Rate-limit maxEntries must be an integer between 1 and 100000.');
        }
        this.maxEntries = maxEntries;
    }

    hit(key: string, windowMs: number, options: RateLimitHitOptions = {}): { count: number; resetAt: number } {
        assertStorageRequirements(this.capabilities, options.requires);
        assertKey(key); assertWindow(windowMs);
        rateLimitTimeout(options);
        assertRateLimitNotAborted(options.signal);
        const now = Date.now();
        const existing = this.entries.get(key);
        if (existing && now < existing.resetAt) {
            existing.count = readCounter({ count: existing.count + 1, resetAt: existing.resetAt }).count;
            return { count: existing.count, resetAt: existing.resetAt };
        }
        if (existing) this.remove(existing);
        else if (this.entries.size >= this.maxEntries) this.makeRoom(now);
        const bucket: MemoryBucket = { key, count: 1, resetAt: now + windowMs, older: this.newest };
        if (this.newest) this.newest.newer = bucket; else this.oldest = bucket;
        this.newest = bucket;
        this.entries.set(key, bucket);
        return { count: 1, resetAt: bucket.resetAt };
    }

    prune(now: number): void {
        for (let bucket = this.oldest; bucket;) {
            const next = bucket.newer;
            if (now >= bucket.resetAt) this.remove(bucket);
            bucket = next;
        }
    }

    private makeRoom(now: number): void {
        while (this.oldest && now >= this.oldest.resetAt) this.remove(this.oldest);
        // A long window can hide shorter ones that expired, so check a few on each insert.
        const batch = Math.min(MEMORY_SWEEP_BATCH, this.entries.size);
        for (let examined = 0; examined < batch && this.entries.size >= this.maxEntries; examined++) {
            const bucket = this.sweep ?? this.oldest;
            if (!bucket) break;
            this.sweep = bucket.newer;
            if (now >= bucket.resetAt) this.remove(bucket);
        }
        // Refusing new keys would let a flood of keys block everyone.
        if (this.entries.size >= this.maxEntries && this.oldest) this.remove(this.oldest);
    }

    private remove(bucket: MemoryBucket): void {
        if (this.sweep === bucket) this.sweep = bucket.newer;
        if (bucket.older) bucket.older.newer = bucket.newer; else this.oldest = bucket.newer;
        if (bucket.newer) bucket.newer.older = bucket.older; else this.newest = bucket.older;
        bucket.older = bucket.newer = undefined;
        this.entries.delete(bucket.key);
    }
}

export interface RateLimitKvNamespace {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface KvRateLimitStoreOptions {
    namespace?: string;
}

/** Counts are approximate: KV has no atomic increment and allows one write per second to a key. */
export class KvRateLimitStore implements RateLimitStore {
    readonly capabilities = storageCapabilities('rate-limit', 'kv');
    private readonly namespace: string;

    constructor(
        private readonly kv: RateLimitKvNamespace,
        options: KvRateLimitStoreOptions = {},
    ) {
        if (!hasMethod(kv, 'get') || !hasMethod(kv, 'put')) {
            throw new Error('[Cossack] RATE_LIMITS requires a KV binding with get/put methods.');
        }
        this.namespace = options.namespace === undefined ? 'cossack:rl:' : options.namespace;
        rateLimitNamespace(this.namespace);
    }

    async hit(key: string, windowMs: number, options: RateLimitHitOptions = {}): Promise<{ count: number; resetAt: number }> {
        assertStorageRequirements(this.capabilities, options.requires);
        assertKey(key); assertWindow(windowMs);
        return runRateLimitOperation(options, async signal => {
            const kvKey = rateLimitStorageKey(this.namespace, key);
            const entry = await this.read(kvKey);
            assertRateLimitNotAborted(signal);
            const now = Date.now();
            assertWindow(windowMs);
            const next = readCounter(entry && now < entry.resetAt
                ? { count: entry.count + 1, resetAt: entry.resetAt }
                : { count: 1, resetAt: now + windowMs });
            // KV refuses a TTL below 60 seconds.
            const ttl = Math.max(60, Math.ceil((next.resetAt - now) / 1000));
            await this.kv.put(kvKey, JSON.stringify(next), { expirationTtl: ttl });
            assertRateLimitNotAborted(signal);
            return next;
        });
    }

    private async read(kvKey: string): Promise<RateLimitCounter | undefined> {
        const raw = await this.kv.get(kvKey);
        if (raw === null) return undefined;
        try {
            if (typeof raw !== 'string' || raw.length > RATE_LIMIT_RESPONSE_MAX_BYTES ||
                new TextEncoder().encode(raw).byteLength > RATE_LIMIT_RESPONSE_MAX_BYTES) throw new Error();
            return readCounter(JSON.parse(raw));
        } catch {
            throw new Error('[Cossack] Invalid rate-limit counter returned by KV storage.');
        }
    }
}

export interface RateLimitDurableObjectNamespace {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> };
}

/** Holds one exact counter. Export it from the Worker and bind it in `cloudflare.config.ts`. */
export class RateLimitDurableObject {
    state: DurableObjectState;
    env: any;

    constructor(state: DurableObjectState, env: any) {
        this.state = state;
        this.env = env;
    }

    async fetch(request: Request): Promise<Response> {
        const url = new URL(request.url);
        const windowMs = Number(url.searchParams.get('window') ?? '60000');
        if (!validWindow(windowMs, Date.now())) {
            return Response.json({ error: 'Rate-limit window must be positive integer milliseconds within the alarm range.',
                code: 'COSSACK_RATE_LIMIT_CONFIG_INVALID' }, { status: 400 });
        }
        const counter = await this.state.storage.transaction(async txn => {
            const stored = await txn.get<unknown>(RATE_LIMIT_COUNTER_KEY);
            const previous = stored === undefined ? undefined : readCounter(stored);
            const now = Date.now();
            if (!validWindow(windowMs, now)) {
                throw new Error('[Cossack] Rate-limit window exceeds the alarm range.');
            }
            const fresh = !previous || now >= previous.resetAt;
            const next = fresh ? { count: 1, resetAt: now + windowMs }
                : readCounter({ count: previous.count + 1, resetAt: previous.resetAt });
            await txn.put(RATE_LIMIT_COUNTER_KEY, next);
            if (fresh) await txn.setAlarm(next.resetAt);
            return next;
        });
        return Response.json(counter);
    }

    async alarm(): Promise<void> {
        await this.state.storage.transaction(async txn => {
            const stored = await txn.get<unknown>(RATE_LIMIT_COUNTER_KEY);
            const counter = stored === undefined ? undefined : readCounter(stored);
            if (!counter || Date.now() >= counter.resetAt) {
                await txn.delete(RATE_LIMIT_COUNTER_KEY);
                await txn.deleteAlarm();
            } else {
                await txn.setAlarm(counter.resetAt);
            }
        });
    }
}

/** Exact counters across all instances, with one Durable Object for each key. */
export class DurableObjectRateLimitStore implements RateLimitStore {
    readonly capabilities = storageCapabilities('rate-limit', 'durable-object');
    constructor(private readonly ns: RateLimitDurableObjectNamespace) {
        if (!hasMethod(ns, 'idFromName') || !hasMethod(ns, 'get')) {
            throw new Error('[Cossack] RATE_LIMIT_DO requires a Durable Object namespace binding.');
        }
    }

    async hit(key: string, windowMs: number, options: RateLimitHitOptions = {}): Promise<{ count: number; resetAt: number }> {
        assertStorageRequirements(this.capabilities, options.requires);
        assertKey(key); assertWindow(windowMs);
        return runRateLimitOperation(options, async signal => {
            const id = this.ns.idFromName(key);
            const stub = this.ns.get(id);
            const res = await stub.fetch(`https://rate-limit/?window=${windowMs}`, { signal });
            return readCounter(await readRateLimitResponse(res, signal));
        });
    }
}

export interface RedisRateLimitStoreOptions {
    /** Default: `UPSTASH_REDIS_REST_URL`. */
    url?: string;
    /** Default: `UPSTASH_REDIS_REST_TOKEN`. */
    token?: string;
    namespace?: string;
    fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

const REDIS_RATE_LIMIT_SCRIPT =
    "local c=redis.call('INCR',KEYS[1]) if c==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]) end return {c,redis.call('PTTL',KEYS[1])}";

/** Exact counters through the Upstash REST API, on Workers and Node. */
export class RedisRateLimitStore implements RateLimitStore {
    readonly capabilities = storageCapabilities('rate-limit', 'redis');
    private readonly url: string;
    private readonly token: string;
    private readonly namespace: string;
    private readonly fetchFn: (input: string, init?: RequestInit) => Promise<Response>;

    constructor(options: RedisRateLimitStoreOptions = {}) {
        const env = (typeof globalThis !== 'undefined' && (globalThis as any).process?.env) || {};
        this.url = redisEndpoint(options.url === undefined ? env.UPSTASH_REDIS_REST_URL : options.url);
        this.token = options.token === undefined ? env.UPSTASH_REDIS_REST_TOKEN ?? '' : options.token;
        this.namespace = options.namespace === undefined ? 'cossack:rl:' : options.namespace;
        rateLimitNamespace(this.namespace);
        this.fetchFn = options.fetch === undefined ? globalThis.fetch.bind(globalThis) : options.fetch;
        redisToken(this.token);
        if (typeof this.fetchFn !== 'function') throw new Error('[Cossack] Redis fetch must be a function.');
        if (!credential(this.url) || !credential(this.token)) {
            throw new Error(
                '[Cossack] RedisRateLimitStore requires a Upstash REST url + token. ' +
                    'Pass them explicitly or set UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.',
            );
        }
    }

    async hit(key: string, windowMs: number, options: RateLimitHitOptions = {}): Promise<{ count: number; resetAt: number }> {
        assertStorageRequirements(this.capabilities, options.requires);
        assertKey(key); assertWindow(windowMs);
        return runRateLimitOperation(options, async signal => {
            const kvKey = rateLimitStorageKey(this.namespace, key);
            const res = await this.fetchFn(this.url, {
                method: 'POST', signal, redirect: 'manual',
                headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(['EVAL', REDIS_RATE_LIMIT_SCRIPT, '1', kvKey, String(windowMs)]),
        });
        const data = await readRateLimitResponse(res, signal) as { result?: unknown; error?: unknown } | null;
        if (!data || typeof data !== 'object' || Array.isArray(data) || 'error' in data ||
            !Array.isArray(data.result) || data.result.length !== 2) {
            throw new Error('[Cossack] RedisRateLimitStore returned an invalid or error response.');
        }
        const [count, pttl] = data.result;
        if (typeof pttl !== 'number' || !Number.isSafeInteger(pttl) || pttl < 0) {
            throw new Error('[Cossack] RedisRateLimitStore returned an invalid counter TTL.');
        }
        return readCounter({ count, resetAt: Date.now() + pttl });
        });
    }
}

export function redisRateLimitStoreFromEnv(
    env: Record<string, string | undefined>,
    options: Omit<RedisRateLimitStoreOptions, 'url' | 'token'> = {},
): RedisRateLimitStore {
    if (!credential(env.UPSTASH_REDIS_REST_URL) || !credential(env.UPSTASH_REDIS_REST_TOKEN)) {
        throw new Error('[Cossack] Upstash credentials must be supplied by the selected environment.');
    }
    return new RedisRateLimitStore({
        ...options,
        url: env.UPSTASH_REDIS_REST_URL,
        token: env.UPSTASH_REDIS_REST_TOKEN,
    });
}

let defaultStore: RateLimitStore | undefined;
const processDefaultStore = (): RateLimitStore => defaultStore ??= new InMemoryRateLimitStore();
let manualStore: RateLimitStore | undefined;
interface StoreSelection {
    mode: 'durable-object' | 'redis' | 'kv';
    binding?: unknown;
    url?: string;
    token?: string;
}
let configuredStores = new WeakMap<object, StoreSelection & { store: RateLimitStore }>();

/** Use one store for the whole process. This overrides the `rateLimit` setting. */
export function setRateLimitStore(store: RateLimitStore): void {
    if (!hasMethod(store, 'hit')) throw new Error('[Cossack] Rate-limit store requires a hit method.');
    manualStore = store;
}

export function getRateLimitStore(env?: Record<string, unknown>): RateLimitStore {
    return configureRateLimitFromEnv(env);
}

export function __resetRateLimitForTests(): void {
    defaultStore = undefined;
    manualStore = undefined;
    configuredStores = new WeakMap();
}

/** Reads the `rateLimit` setting: `kv`, `durable-object`, `redis` or memory. */
export function configureRateLimitFromEnv(env: Record<string, unknown> | undefined): RateLimitStore {
    if (manualStore) return manualStore;
    if (env == null) return processDefaultStore();
    if (typeof env !== 'object' || Array.isArray(env)) {
        throw new Error('[Cossack] Rate-limit environment must be an object.');
    }
    const raw = env.rateLimit === undefined ? env.RATE_LIMIT : env.rateLimit;
    if (raw === undefined) return processDefaultStore();
    if (typeof raw !== 'string' || !raw.trim()) {
        throw new Error('[Cossack] rateLimit must name a supported backend.');
    }
    const mode = raw.trim().toLowerCase();
    let selection: StoreSelection;
    switch (mode) {
        case 'durable-object':
        case 'do':
            selection = { mode: 'durable-object', binding: env.RATE_LIMIT_DO };
            break;
        case 'kv':
            selection = { mode: 'kv', binding: env.RATE_LIMITS };
            break;
        case 'redis':
        case 'upstash': {
            const url = env.UPSTASH_REDIS_REST_URL;
            const token = env.UPSTASH_REDIS_REST_TOKEN;
            if (!credential(url) || !credential(token)) {
                throw new Error('[Cossack] Upstash requires UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in the selected environment.');
            }
            selection = { mode: 'redis', url, token };
            break;
        }
        default:
            throw new Error('[Cossack] Unknown rateLimit mode. Use durable-object, redis, or kv.');
    }
    const cached = configuredStores.get(env);
    if (cached && cached.mode === selection.mode && cached.binding === selection.binding &&
        cached.url === selection.url && cached.token === selection.token) return cached.store;
    const store = selection.mode === 'durable-object'
        ? new DurableObjectRateLimitStore(selection.binding as RateLimitDurableObjectNamespace)
        : selection.mode === 'kv' ? new KvRateLimitStore(selection.binding as RateLimitKvNamespace)
        : new RedisRateLimitStore({ url: selection.url, token: selection.token });
    configuredStores.set(env, { ...selection, store });
    return store;
}

const clientAddresses = new WeakMap<Request, string>();
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/;

/** Node adapters call this, so that `getClientIp()` does not need client headers. */
export function setClientAddress(request: Request, address: string | undefined | null): void {
    if (typeof address === 'string' && address) clientAddresses.set(request, address);
}

function isCloudflareWorkers(): boolean {
    return (globalThis as { navigator?: { userAgent?: unknown } }).navigator?.userAgent === 'Cloudflare-Workers';
}

function trustedProxyHeader(env: Record<string, unknown> | undefined): string | undefined {
    if (!env || typeof env !== 'object') return undefined;
    const raw = env.rateLimitTrustProxy === undefined ? env.RATE_LIMIT_TRUST_PROXY : env.rateLimitTrustProxy;
    if (raw === undefined || raw === '') return undefined;
    const header = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!HEADER_NAME.test(header)) {
        throw new Error('[Cossack] RATE_LIMIT_TRUST_PROXY must name the single header set by your trusted proxy (e.g. x-forwarded-for).');
    }
    return header;
}

function socketAddress(c: Context): string | undefined {
    const raw = c.req?.raw;
    const recorded = raw ? clientAddresses.get(raw) : undefined;
    if (recorded) return recorded;
    const env = (c as unknown as { env?: Record<string, any> }).env;
    const incoming = env?.incoming ?? env?.server?.incoming;
    const address = incoming?.socket?.remoteAddress;
    return typeof address === 'string' && address ? address : undefined;
}

/** Ignores proxy headers unless `RATE_LIMIT_TRUST_PROXY` names the one your proxy sets. */
export function getClientIp(c: Context): string {
    const header = (name: string) => (c.req.header?.(name) as string | undefined | null) || '';
    const trusted = trustedProxyHeader((c as unknown as { env?: Record<string, unknown> }).env);
    if (trusted) {
        const value = trusted === 'x-forwarded-for'
            ? header(trusted).split(',').map(part => part.trim()).filter(Boolean).pop()
            : header(trusted).trim();
        if (value) return value;
    } else if (isCloudflareWorkers()) {
        const value = header('cf-connecting-ip').trim();
        if (value) return value;
    }
    return socketAddress(c) || 'anonymous';
}

export function defaultRateLimitKey(c: Context): string {
    const user = (c.get as (key: string) => unknown)('user') as { id?: string } | undefined;
    return user && user.id ? `user:${user.id}` : `ip:${getClientIp(c)}`;
}

export async function enforceRateLimit(
    c: Context,
    scopeKey: string,
    options: RateLimitOptions,
): Promise<Response | null> {
    const blocked = await evaluateRateLimit(c, scopeKey, options);
    if (!blocked) return null;
    const requestId = c.res?.headers.get('X-Cossack-Request-Id');
    const response = c.json({ error: blocked.message, code: 'COSSACK_RPC_RATE_LIMITED',
        ...(requestId ? { requestId } : {}) }, 429);
    response.headers.set('Retry-After', String(blocked.retryAfter));
    return response;
}

export async function evaluateRateLimit(
    c: Context,
    scopeKey: string,
    options: RateLimitOptions,
    signal: AbortSignal | undefined = c.req?.raw?.signal,
): Promise<{ message: string; retryAfter: number } | null> {
    assertRateLimitOptions(options);
    const store = configureRateLimitFromEnv((c as unknown as { env?: Record<string, unknown> }).env);
    const capabilities = readStorageCapabilities(store.capabilities, 'rate-limit');
    const requirements = storageRequirements(options.requires);
    assertStorageRequirements(capabilities, requirements);
    const windowMs = options.window === undefined ? 60_000 : options.window;
    const max = options.max === undefined ? 60 : options.max;
    assertWindow(windowMs);
    if (!Number.isSafeInteger(max) || max < 0) {
        throw new Error('[Cossack] Rate-limit max must be a non-negative safe integer.');
    }
    if (options.key !== undefined && typeof options.key !== 'function') {
        throw new Error('[Cossack] Rate-limit key must be a function.');
    }
    if (options.message !== undefined && typeof options.message !== 'string') {
        throw new Error('[Cossack] Rate-limit message must be a string.');
    }
    assertKey(scopeKey);
    const caller = options.key ? options.key(c) : defaultRateLimitKey(c);
    assertKey(caller);
    const { count, resetAt } = await runRateLimitOperation({ signal, timeoutMs: options.backendTimeoutMs },
        async operationSignal => readCounter(await store.hit(JSON.stringify([scopeKey, caller]), windowMs,
            { signal: operationSignal, timeoutMs: options.backendTimeoutMs, requires: requirements })));
    if (count <= max) return null;

    const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
    return { message: options.message ?? 'Too Many Requests', retryAfter };
}

export function getRateLimitForAction(constructor: unknown, action: string): RateLimitOptions | undefined {
    if (!action) return undefined;
    let proto: object | null = typeof constructor === 'function' ? constructor : null;
    while (proto !== null && proto !== Function.prototype) {
        const store = Reflect.getOwnMetadata(RATE_LIMIT_METADATA_KEY, proto) as
            | Record<string, RateLimitOptions>
            | undefined;
        if (store && Object.prototype.hasOwnProperty.call(store, action)) {
            assertRateLimitOptions(store[action]);
            return store[action];
        }
        proto = Object.getPrototypeOf(proto);
    }
    return undefined;
}

export async function enforceMethodRateLimit(
    c: Context,
    constructor: unknown,
    action: string,
    scopePrefix: string,
): Promise<Response | null> {
    const options = getRateLimitForAction(constructor, action);
    if (options === undefined) return null;
    return enforceRateLimit(c, `${scopePrefix}:${action}`, options);
}

type HonoHandler = (c: Context) => unknown;

/** Use it on a `@Server` method, or wrap an API handler: `RateLimit(options, handler)`. */
export function RateLimit(options: RateLimitOptions): MethodDecorator;
export function RateLimit<T extends HonoHandler>(handler: T): T;
export function RateLimit<T extends HonoHandler>(options: RateLimitOptions, handler: T): T;
export function RateLimit(first: RateLimitOptions | HonoHandler, second?: HonoHandler): any {
    if (typeof second === 'function') {
        return wrapHandler(first as RateLimitOptions, second);
    }
    if (typeof first === 'function') {
        return wrapHandler({}, first);
    }
    const opts = first as RateLimitOptions;
    return (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => {
        const store: Record<string, RateLimitOptions> = Reflect.hasOwnMetadata(RATE_LIMIT_METADATA_KEY, target.constructor)
            ? Reflect.getOwnMetadata(RATE_LIMIT_METADATA_KEY, target.constructor)
            : {};
        store[String(propertyKey)] = opts;
        Reflect.defineMetadata(RATE_LIMIT_METADATA_KEY, store, target.constructor);
        return descriptor;
    };
}

/** The route pattern, so that `/items/1` and `/items/2` share one limit. */
function rateLimitRoute(c: Context): string {
    try {
        // `routePath()` fails for a context from another copy of Hono.
        const template = routePath(c);
        if (template) return template;
    } catch { }
    return c.req.path;
}

function wrapHandler(options: RateLimitOptions, handler: HonoHandler): HonoHandler {
    const limited = async (c: Context) => {
        const blocked = await enforceRateLimit(c, `route:${c.req.method}:${rateLimitRoute(c)}`, options);
        if (blocked) return blocked;
        assertRateLimitNotAborted(c.req?.raw?.signal);
        return handler(c);
    };
    return isEndpoint(handler) ? markEndpoint(limited) : limited;
}

export function inspectRateLimitStore(env?: Record<string, unknown>): StorageCapabilities {
    return readStorageCapabilities(configureRateLimitFromEnv(env).capabilities, 'rate-limit');
}
