import type { RomeDB, Statement, WriteCallOptions } from './database';
import { Float64, Record, type Value } from '@romedb/client';

type Bindable = string | number | null | bigint | boolean;

export interface RqlStatement {
    bind(...values: Bindable[]): RqlBound;
}

export interface RqlBound {
    first<T>(): Promise<T | null>;
    all<T>(): Promise<{ results: T[] }>;
    run(): Promise<{ meta: { changes?: number } }>;
}

export interface RqlDatabase {
    prepare(sql: string): RqlStatement;
}

export interface RqlDatabaseOptions {
    kind?: string;
    signal?: AbortSignal;
    /** Statements that create the tables. Use `CREATE ... IF NOT EXISTS`, because they can run again. */
    schema?: string | readonly string[];
}

/** Gives RomeDB the `prepare().bind()` API of D1. */
export function rqlDatabase(db: RomeDB, options: RqlDatabaseOptions = {}): RqlDatabase {
    const schema = (typeof options.schema === 'string' ? [options.schema] : options.schema ?? [])
        .flatMap(text => text.split(/;\s*(?:\n|$)/)).map(text => text.trim()).filter(Boolean);
    let created: Promise<unknown> | undefined;
    const ready = () => {
        if (!schema.length) return undefined;
        created ??= schema.reduce<Promise<unknown>>((before, rql) => before.then(() => db.write([{ rql }], { kind: options.kind ?? 'rql', ...(options.signal ? { signal: options.signal } : {}) })), Promise.resolve());
        created.catch(() => { created = undefined; });
        return created;
    };
    return {
        prepare(sql: string): RqlStatement {
            const text = numberPlaceholders(sql);
            const reading = /^\s*(?:SELECT|WITH)\b/i.test(sql) && !/\bRETURNING\b/i.test(sql);
            return {
                bind(...values: Bindable[]): RqlBound {
                    const params: { [key: string]: Value } = {};
                    values.forEach((value, index) => { params[`$p${index + 1}`] = value as Value; });
                    const statement = values.length ? { rql: text, params } : { rql: text };
                    const call: WriteCallOptions = { kind: options.kind ?? 'rql', retryConflicts: 5, ...(options.signal ? { signal: options.signal } : {}) };
                    const execute = async () => {
                        await ready();
                        return reading ? db.read([statement], call) : db.write([statement], call);
                    };
                    const rows = async () => {
                        const result = (await execute()).results[0]!;
                        return result.rows.map(row => Object.fromEntries(result.columns.map((name, index) => [name, plain(row[index]!)])));
                    };
                    return {
                        async first<T>() { return ((await rows())[0] ?? null) as T | null; },
                        async all<T>() { return { results: await rows() as T[] }; },
                        async run() { return { meta: { changes: Number((await execute()).results[0]!.affected) } }; },
                    };
                },
            };
        },
    };
}

export function rqlStatement(statement: { readonly sql: string; readonly params: readonly Bindable[] }): Statement {
    const params: { [key: string]: Value } = {};
    statement.params.forEach((value, index) => { params[`$p${index + 1}`] = value as Value; });
    const rql = numberPlaceholders(statement.sql);
    return statement.params.length ? { rql, params } : { rql };
}

/** @internal */
export function numberPlaceholders(sql: string): string {
    let out = '';
    let index = 0;
    for (let i = 0; i < sql.length; i++) {
        const char = sql[i]!;
        if (char === "'" || char === '"') {
            const end = closing(sql, i, char);
            out += sql.slice(i, end + 1);
            i = end;
        } else if (sql.startsWith('--', i) || sql.startsWith('/*', i)) {
            const line = char === '-';
            const close = sql.indexOf(line ? '\n' : '*/', i + 2);
            const end = close < 0 ? sql.length : close + (line ? 1 : 2);
            out += sql.slice(i, end);
            i = end - 1;
        } else if (char === '?') out += `$p${++index}`;
        else out += char;
    }
    return out;
}

function closing(sql: string, start: number, quote: string): number {
    for (let i = start + 1; i < sql.length; i++) {
        if (sql[i] === quote) {
            if (sql[i + 1] === quote) { i++; continue; }
            return i;
        }
    }
    return sql.length - 1;
}

function plain(value: Value): unknown {
    if (typeof value === 'bigint') return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value;
    if (value instanceof Float64) return value.value;
    if (value instanceof Record) return `${value.table}:${String(value.key)}`;
    return value;
}
