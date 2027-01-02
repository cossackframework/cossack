import {
    ClientError,
    connect,
    encodeValue,
    validatePrepared,
    type BatchResult,
    type Client,
    type DatabaseFile,
    type DatabaseInfo,
    type FileExportOptions,
    type PreparedWrite,
    type RemoteDatabase,
    type RequestOptions,
    type Statement as ClientStatement,
    type Value,
    type WarmResult,
    type WorkLimits,
} from '@romedb/client';
import { pendingCursor, preparedRequestId, type PendingCursor, type PendingWrite, type PendingWriteStore } from './pending';

export interface EmbeddedClient extends Client {
    readonly url: string;
    readonly sequenceKnown: boolean;
    exportFile(options?: FileExportOptions): Promise<DatabaseFile>;
}

export type DatabaseClient = RemoteDatabase | EmbeddedClient;

export interface Statement { rql: string; params?: { [key: string]: Value } }

export const REQUIRED_ENGINE_VERSION = '0.2.22';

export interface RomeDBWorkLimits {
    read: WorkLimits;
    write: WorkLimits;
}

export interface RomeDBRetryOptions {
    attempts?: number;
    /** Longest wait before a retry, in milliseconds. Default 2000. */
    maxDelayMs?: number;
}

export interface RomeDBOptions {
    url: string;
    token?: string;
    /** Opens the database, for example with `connectNode` from `@cossackframework/romedb/node`. */
    connect?: () => Promise<DatabaseClient>;
    /** Writes are saved here before they are sent. Use a durable store in production. */
    pending: PendingWriteStore;
    workLimits?: Partial<RomeDBWorkLimits>;
    engineVersion?: string;
    timeoutMs?: number;
    retry?: RomeDBRetryOptions;
    fetch?: typeof globalThis.fetch;
    now?: () => number;
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
    /** Decide what happened to an old write, by its `kind`. */
    reconcilers?: { [kind: string]: Reconciler };
    /** Signal of the current request. On Workers, pass one, because calls of an ended request never settle. */
    requestSignal?: () => AbortSignal | undefined;
}

/** Return `committed` or `absent`. Any other result keeps the write pending. */
export type Reconciler = (write: PendingWrite, db: RomeDB) => Promise<'committed' | 'absent' | 'unknown'>;

export interface ReadCallOptions extends RequestOptions {
    afterSequence?: number;
    workLimits?: WorkLimits;
}

export interface WriteCallOptions extends ReadCallOptions {
    requestId?: string;
    ifSequence?: number;
    kind?: string;
    /** How often to run a batch again after a write conflict. Default 0.
Use it only when the statements are also correct on newer data. */
    retryConflicts?: number;
}

export interface RecoveryReport {
    confirmed: string[];
    rolledBack: string[];
    reconciled: string[];
    pending: string[];
    unreadable: string[];
}

export class EngineVersionError extends Error {
    readonly engineVersion: string | undefined;
    readonly required: string;
    constructor(engineVersion: string | undefined, required: string) {
        super(engineVersion === undefined
            ? `The RomeDB engine did not report its release; RomeDB ${required} or later is required.`
            : `RomeDB engine ${engineVersion} is older than the required ${required}.`);
        this.name = 'EngineVersionError';
        this.engineVersion = engineVersion;
        this.required = required;
    }
}

export const MAX_STATEMENTS = 32;
/** 64 KiB. Used when the engine reports no limit. */
export const LOCAL_REQUEST_BYTES = 65_536;
export const CLOUD_REQUEST_BYTES = 1_048_576;
/** 256 KiB. Used when the engine reports no limit. */
export const RESULT_BYTES = 262_144;
export const MAX_ROWS = 1_000;

export class RequestTooLargeError extends Error {
    readonly cause: unknown;
    constructor(cause: unknown) {
        super(`The database request is too large: ${(cause as Error)?.message ?? cause}`);
        this.name = 'RequestTooLargeError';
        this.cause = cause;
    }
}

/** @internal */
export function statementBytes(statements: readonly Statement[]): number {
    const encoded = statements.map(statement => ({ sql: statement.rql, ...(statement.params ? { params: Object.fromEntries(Object.entries(statement.params).map(([key, value]) => [key, encodeValue(value)])) } : {}) }));
    return new TextEncoder().encode(JSON.stringify(encoded)).length;
}

function tooLarge(error: unknown): error is RangeError {
    return error instanceof RangeError && /request exceeds|1\.\.32 statements/.test(error.message);
}

/** The write was sent, but its result is unknown. It stays saved, and `recover()` finds the result. */
export class UncertainWriteError extends Error {
    readonly requestId: string;
    readonly request: PreparedWrite;
    readonly cause: unknown;
    constructor(request: PreparedWrite, cause: unknown) {
        super('The database write was sent but not confirmed. It is saved and will be recovered with the same request.');
        this.name = 'UncertainWriteError';
        this.requestId = preparedRequestId(request);
        this.request = request;
        this.cause = cause;
    }
}

export function isClientFull(error: unknown): boolean {
    return error instanceof ClientError && error.code === 'RDB_LIMIT' && (error.limit === 'client-requests' || error.limit === 'client-bytes');
}

const CONFLICT_WAIT_MS = 20;
/** Total wait for a free place, and the longest single wait, when the client is full. */
const FULL_CLIENT_WAIT_MS = 5_000;
const FULL_CLIENT_STEP_MS = 250;

const DEFAULT_LIMITS: RomeDBWorkLimits = {
    read: { rowsRead: 50_000, vmSteps: 2_000_000 },
    write: { rowsRead: 50_000, rowMutations: 1_000, vmSteps: 2_000_000 },
};

export class RomeDB {
    readonly url: string;
    readonly pending: PendingWriteStore;
    readonly #options: RomeDBOptions;
    readonly #limits: RomeDBWorkLimits;
    readonly #required: string;
    readonly #attempts: number;
    readonly #maxDelay: number;
    readonly #sleep: NonNullable<RomeDBOptions['sleep']>;
    readonly #now: () => number;
    #client: Promise<DatabaseClient> | undefined;
    #preflight: Promise<DatabaseInfo> | undefined;

    constructor(options: RomeDBOptions) {
        if (!options.pending) throw new TypeError('RomeDB requires a pending write store');
        this.#options = options;
        this.url = options.url;
        this.pending = options.pending;
        this.#limits = { read: { ...DEFAULT_LIMITS.read, ...options.workLimits?.read }, write: { ...DEFAULT_LIMITS.write, ...options.workLimits?.write } };
        this.#required = options.engineVersion ?? REQUIRED_ENGINE_VERSION;
        this.#attempts = options.retry?.attempts ?? 3;
        if (!Number.isInteger(this.#attempts) || this.#attempts < 1 || this.#attempts > 10) throw new RangeError('retry.attempts must be 1..10');
        this.#maxDelay = options.retry?.maxDelayMs ?? 2_000;
        this.#sleep = options.sleep ?? sleep;
        this.#now = options.now ?? Date.now;
    }

    async maxRequestBytes(): Promise<number> {
        return (await this.#connection()).limits.maxRequestBytes;
    }

    async maxResultBytes(): Promise<number> {
        return (await this.#connection()).limits.maxResultBytes;
    }

    async sequence(): Promise<number> {
        return (await this.#connection()).sequence;
    }

    preflight(options: RequestOptions = {}): Promise<DatabaseInfo> {
        this.#preflight ??= this.#connection().then(async client => {
            const info = await client.info(options);
            checkEngine(info.engineVersion, this.#required);
            return info;
        });
        this.#preflight.catch(() => { this.#preflight = undefined; });
        return this.#preflight;
    }

    async read(statements: Statement[], options: ReadCallOptions = {}): Promise<BatchResult> {
        const scoped = this.#scoped(options);
        const call = { ...scoped, workLimits: scoped.workLimits ?? this.#limits.read };
        const place = this.#placeWait();
        for (let attempt = 1; ;) {
            const client = await this.#connection();
            try {
                return await client.read(clientStatements(statements), call);
            } catch (error) {
                if (tooLarge(error)) throw new RequestTooLargeError(error);
                const delay = isClientFull(error) ? place(call.signal) : this.#retryDelay(error, attempt++, call.signal);
                if (delay === undefined) throw error;
                await this.#wait(delay, call.signal);
            }
        }
    }

    /** Runs one atomic batch. It saves the batch first, so an unknown result can be recovered. */
    async write(statements: Statement[], options: WriteCallOptions = {}): Promise<BatchResult> {
        const call = this.#scoped(options);
        const retries = call.retryConflicts ?? 0;
        let conflicts = 0;
        const place = this.#placeWait();
        for (;;) {
            const client = await this.#connection();
            const started = this.#now();
            try {
                return await this.#writeOnce(client, statements, conflicts === 0 ? call : { ...call, requestId: undefined });
            } catch (error) {
                if (isClientFull(error)) {
                    const delay = place(call.signal);
                    if (delay === undefined) throw error;
                    await this.#wait(delay, call.signal);
                    continue;
                }
                if (conflicts >= retries || !(error instanceof ClientError) || error.outcome !== 'rolled-back' || error.code !== 'RDB_WRITE_CONFLICT') throw error;
                await this.#sleep(this.#conflictDelay(++conflicts, this.#now() - started), call.signal).catch(() => {});
            }
        }
    }

    #conflictDelay(conflicts: number, attemptMs: number): number {
        const span = Math.min(this.#maxDelay, Math.max(CONFLICT_WAIT_MS, attemptMs) * 2 ** (conflicts - 1));
        return Math.ceil(span / 2 + Math.random() * span / 2);
    }

    async #writeOnce(client: DatabaseClient, statements: Statement[], options: WriteCallOptions): Promise<BatchResult> {
        if (options.afterSequence === undefined && !client.sequenceKnown) await this.preflight(options);
        let request: PreparedWrite;
        try {
            request = client.prepareWrite(clientStatements(statements), { ...options, workLimits: options.workLimits ?? this.#limits.write });
        } catch (error) {
            if (tooLarge(error)) throw new RequestTooLargeError(error);
            throw error;
        }
        const id = preparedRequestId(request);
        await this.pending.put(id, { request, savedAt: this.#now(), ...(options.kind === undefined ? {} : { kind: options.kind }) });
        let lastError: unknown;
        for (let attempt = 1; ; attempt++) {
            try {
                const result = attempt === 1 ? await client.submit(request, options) : await client.recover(request, options);
                await this.#forget(id);
                return result;
            } catch (error) {
                lastError = error;
                if (!(error instanceof ClientError)) throw new UncertainWriteError(request, error);
                if (error.outcome === 'rolled-back' || (error.outcome === 'not-sent' && attempt === 1)) {
                    await this.#forget(id);
                    throw error;
                }
                if (options.signal?.aborted) break;
                const delay = this.#retryDelay(error, attempt, options.signal, true);
                if (delay === undefined) break;
                await this.#sleep(delay, options.signal).catch(() => {});
                if (options.signal?.aborted) break;
            }
        }
        throw new UncertainWriteError(request, lastError);
    }

    async #forget(id: string): Promise<void> {
        await this.pending.delete(id).catch(() => {});
    }

    async recover(id: string, options: RequestOptions = {}): Promise<'confirmed' | 'rolled-back' | 'reconciled' | 'pending' | 'missing'> {
        const write = await this.pending.get(id);
        if (!write) return 'missing';
        const client = await this.#connection();
        if (client.databaseId === undefined) await this.preflight(options);
        if (write.request.url !== client.url) return 'pending';
        // A reopened file or a restored database has a new id, so no receipt can confirm this write.
        if (write.request.databaseId === client.databaseId) {
            try {
                await client.recover(write.request, options);
                await this.pending.delete(id);
                return 'confirmed';
            } catch (error) {
                if (error instanceof ClientError && error.outcome === 'rolled-back') {
                    await this.pending.delete(id);
                    return 'rolled-back';
                }
                if (!this.#outsideReceiptWindow(write, client.sequence)) return 'pending';
            }
        }
        const reconcile = write.kind === undefined ? undefined : this.#options.reconcilers?.[write.kind];
        if (!reconcile) return 'pending';
        const decision = await reconcile(write, this);
        if (decision === 'committed' || decision === 'absent') {
            await this.pending.delete(id);
            return 'reconciled';
        }
        return 'pending';
    }

    /** Recovers saved writes, oldest first. Run it on a schedule. */
    async recoverPending(options: RequestOptions & { limit?: number } = {}): Promise<RecoveryReport> {
        const report: RecoveryReport = { confirmed: [], rolledBack: [], reconciled: [], pending: [], unreadable: [] };
        const limit = Math.max(1, options.limit ?? 100);
        let attempts = 0;
        let scanned = 0;
        let after: PendingCursor | undefined;
        const unreadable = new Set<string>();
        while (attempts < limit && scanned < limit * 20) {
            const page = await this.pending.list({ limit, ...(after ? { after } : {}) });
            for (const id of this.pending.unreadable?.() ?? []) unreadable.add(id);
            if (!page.length) break;
            for (const write of page) {
                scanned++;
                after = pendingCursor(write);
                const id = after.id;
                if (await this.#unresolvable(write, options)) {
                    report.pending.push(id);
                    continue;
                }
                if (attempts >= limit) break;
                attempts++;
                const status = await this.recover(id, options).catch(() => 'pending' as const);
                if (status === 'confirmed') report.confirmed.push(id);
                else if (status === 'rolled-back') report.rolledBack.push(id);
                else if (status === 'reconciled') report.reconciled.push(id);
                else if (status === 'pending') report.pending.push(id);
            }
            if (page.length < limit) break;
        }
        report.unreadable.push(...unreadable);
        return report;
    }

    async #unresolvable(write: PendingWrite, options: RequestOptions): Promise<boolean> {
        const client = await this.#connection();
        if (client.databaseId === undefined) await this.preflight(options);
        if (write.request.url !== client.url) return true;
        if (write.request.databaseId === client.databaseId) return false;
        return write.kind === undefined || !this.#options.reconcilers?.[write.kind];
    }

    /** Exports the database as a `.romedb` file, with sessions and credentials.
Use `emptyTables` to leave out rows. Read `body` to the end or cancel it. */
    async exportFile(options: FileExportOptions = {}): Promise<DatabaseFile> {
        await this.preflight(options.signal ? { signal: options.signal } : {});
        return (await this.#connection()).exportFile(options);
    }

    async warm(options: RequestOptions = {}): Promise<WarmResult | undefined> {
        const client = await this.#connection();
        return cloud(client) ? client.warm(options) : undefined;
    }

    async close(): Promise<void> {
        const client = this.#client;
        this.#client = undefined;
        this.#preflight = undefined;
        if (client) await (await client.catch(() => undefined))?.close();
    }

    async #wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
        try { await this.#sleep(ms, signal); }
        catch (cause) {
            if (signal?.aborted) throw new ClientError('RDB_CANCELLED', 'Request cancelled before dispatch', 'not-sent', { cause });
            throw cause;
        }
    }

    #scoped<T extends RequestOptions>(options: T): T {
        if (options.signal !== undefined) return options;
        const signal = this.#options.requestSignal?.();
        return signal ? { ...options, signal } : options;
    }

    #connection(): Promise<DatabaseClient> {
        if (!this.#client) {
            const { url, token, timeoutMs, fetch } = this.#options;
            const open = this.#options.connect ?? (() => connect({
                url, token: token ?? '', warm: false,
                ...(timeoutMs === undefined ? {} : { timeoutMs }),
                ...(fetch === undefined ? {} : { fetch }),
            }));
            const opening: Promise<DatabaseClient> = open().then(async client => {
                if (!cloud(client)) {
                    try {
                        const info = await client.info();
                        checkEngine(info.engineVersion, this.#required);
                        if (this.#client === opening) this.#preflight = Promise.resolve(info);
                    } catch (error) { await client.close(); throw error; }
                }
                return client;
            });
            this.#client = opening;
            opening.catch(() => { if (this.#client === opening) { this.#client = undefined; this.#preflight = undefined; } });
        }
        return this.#client;
    }

    /** The request was not sent, so a full client does not use up `retry.attempts`. */
    #placeWait(): (signal: AbortSignal | undefined) => number | undefined {
        let refusals = 0;
        let waited = 0;
        return signal => {
            if (signal?.aborted || waited >= FULL_CLIENT_WAIT_MS) return undefined;
            const delay = Math.min(this.#maxDelay, FULL_CLIENT_STEP_MS, 25 * 2 ** ++refusals) + Math.ceil(Math.random() * 50);
            waited += delay;
            return delay;
        };
    }

    #retryDelay(error: unknown, attempt: number, signal: AbortSignal | undefined, writing = false): number | undefined {
        if (attempt >= this.#attempts || signal?.aborted || !(error instanceof ClientError)) return undefined;
        if (error.code === 'RDB_CANCELLED' || error.code === 'RDB_AUTH' || error.code === 'RDB_FORBIDDEN' || error.code === 'RDB_CLOSED') return undefined;
        if (isClientFull(error)) return undefined;
        const backpressure = error.status === 503 || error.status === 429;
        if (!backpressure && !(writing && error.outcome === 'unknown') && !(error.outcome === 'read-failed' && (error.code === 'RDB_TRANSPORT' || error.status === undefined))) return undefined;
        const base = error.retryAfterMs ?? 50 * 2 ** (attempt - 1);
        return Math.min(this.#maxDelay, base) + Math.floor(Math.random() * 25);
    }

    #outsideReceiptWindow(write: PendingWrite, current: number): boolean {
        const { afterSequence } = validatePrepared(write.request);
        return current - afterSequence >= 64;
    }
}

export function createRomeDB(options: RomeDBOptions): RomeDB {
    return new RomeDB(options);
}

export function compareVersions(a: string, b: string): number {
    const pa = a.split('-')[0]!.split('.').map(Number);
    const pb = b.split('-')[0]!.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (diff !== 0) return Math.sign(diff);
    }
    return 0;
}

function clientStatements(statements: Statement[]): ClientStatement[] {
    if (!Array.isArray(statements)) throw new TypeError('statements require an array');
    return statements.map(statement => {
        if (statement === null || typeof statement !== 'object' || typeof statement.rql !== 'string' || Object.keys(statement).some(key => key !== 'rql' && key !== 'params')) {
            throw new TypeError('statement requires RomeQL text in `rql` and optional params');
        }
        return statement.params === undefined ? { sql: statement.rql } : { sql: statement.rql, params: statement.params };
    });
}

function cloud(client: DatabaseClient): client is RemoteDatabase {
    return 'cloud' in client && client.cloud;
}

function checkEngine(version: string | undefined, required: string): void {
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+/.test(version) || compareVersions(version, required) < 0) throw new EngineVersionError(version, required);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
        const abort = () => { clearTimeout(timer); reject(signal!.reason); };
        signal?.addEventListener('abort', abort, { once: true });
    });
}
