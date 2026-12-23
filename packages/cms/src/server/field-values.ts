import { Float64, RecordId, Vector, type RomeDB, type Statement, type Value } from '@cossackframework/romedb';
import { SYSTEM_META } from '../field-groups';
import { readByIds } from './budget';
import { validateValue, type FieldDeclaration } from '../fields';
import type { Resource } from '../resource';

export function storedValue(declaration: FieldDeclaration, value: unknown, storageOf: (resourceId: string) => string): Value {
    if (value === null) return null;
    if (declaration.multiple) return (value as unknown[]).map(item => storedValue({ ...declaration, multiple: false }, item, storageOf));
    switch (declaration.kind) {
        case 'bigint': return BigInt(value as string | bigint);
        case 'number': return new Float64(value as number);
        case 'reference': return new RecordId(storageOf(declaration.target!), value as string);
        case 'vector': return Vector.float32(value as number[]);
        case 'json': case 'blocks': case 'richtext': case 'rows': return storedJson(value);
        default: return value as Value;
    }
}

export function publicValue(declaration: FieldDeclaration, value: Value): unknown {
    if (value === null) return null;
    if (declaration.multiple) return Array.isArray(value) ? value.map(item => publicValue({ ...declaration, multiple: false }, item)) : [];
    switch (declaration.kind) {
        case 'integer': case 'datetime': return Number(value as bigint);
        case 'bigint': return String(value);
        case 'number': return value instanceof Float64 ? value.value : Number(value as bigint);
        case 'reference': return value instanceof RecordId ? String(value.key) : null;
        case 'json': case 'blocks': case 'richtext': case 'rows': return toJson(value);
        case 'vector': {
            const bytes = (value as Vector).bytes;
            return [...new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4))];
        }
        default: return value;
    }
}

export function storedJson(value: unknown): Value {
    if (typeof value === 'number') return Number.isInteger(value) ? value : new Float64(value);
    if (Array.isArray(value)) return value.map(storedJson);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, storedJson(entry)]));
    return value as Value;
}

export function toJson(value: Value): unknown {
    if (typeof value === 'bigint') return Number(value);
    if (value instanceof Float64) return value.value;
    if (value instanceof RecordId) return `${value.table}:${String(value.key)}`;
    if (Array.isArray(value)) return value.map(toJson);
    if (value && typeof value === 'object' && !(value instanceof Uint8Array) && !(value instanceof Vector)) {
        return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, toJson(entry)]));
    }
    return value;
}


const BOOKKEEPING = new Set(['id', '_rev', '_op', '_createdAt', '_updatedAt', '_owner', '_media']);
const quote = (name: string) => `"${name}"`;

export interface FieldValuesOptions {
    readonly resource: () => Resource;
    readonly storageOf: (resourceId: string) => string;
    readonly media?: (values: { readonly [field: string]: unknown }) => readonly string[];
    readonly now?: () => number;
}

/** Clear a value with UNSET. RomeDB refuses null in the parent of an indexed nested field. */
/** The engine's message names a document index in hex. */
export function uniqueFieldOf(message: string): string | undefined {
    const index = /UNIQUE constraint failed: __romedb_i_([0-9a-f]+)/i.exec(message);
    if (!index) return undefined;
    return (index[1]!.match(/../g) ?? []).map(pair => String.fromCharCode(parseInt(pair, 16))).join('').split('__u_')[1] ?? '';
}

export class FieldValues {
    readonly #db: RomeDB;
    readonly #options: FieldValuesOptions;
    readonly #now: () => number;

    constructor(db: RomeDB, options: FieldValuesOptions) {
        this.#db = db;
        this.#options = options;
        this.#now = options.now ?? Date.now;
    }

    get storage(): string { return this.#options.resource().storage; }

    #id(key: string): RecordId { return new RecordId(this.storage, key); }

    #stored(name: string, value: unknown): Value {
        const declaration = this.#options.resource().fields[name];
        return declaration ? storedValue(declaration, value, this.#options.storageOf) : storedJson(value);
    }

    save(key: string, values: { readonly [field: string]: unknown }, previous: { readonly [field: string]: unknown } | null, op: string, guard?: { readonly rql: string; readonly params: { readonly [key: string]: Value } }): Statement[] {
        const now = this.#now();
        const id = this.#id(key);
        const present = Object.entries(values).filter(([name, value]) => !BOOKKEEPING.has(name) && value !== undefined && value !== null);
        const cleared = Object.keys(previous ?? {}).filter(name => !BOOKKEEPING.has(name) && (values[name] === undefined || values[name] === null));
        const media = this.#options.media ? [...new Set(this.#options.media(Object.fromEntries(present)))].sort() : [];
        const params: { [key: string]: Value } = { $id: id, $op: op, $now: now };
        const assignments = ['"_rev" = "_rev" + 1', '"_op" = $op', '"_updatedAt" = $now'];
        present.forEach(([name, value], index) => { params[`$v${index}`] = this.#stored(name, value); assignments.push(`${quote(name)} = $v${index}`); });
        if (media.length) { params.$media = media; assignments.push('"_media" = $media'); }
        const when = guard ? ` AND ${guard.rql}` : '';
        const guarded = guard?.params ?? {};
        return [
            { rql: `INSERT INTO ${this.storage} ("id", "_rev", "_op", "_createdAt", "_updatedAt") SELECT $id, 1, $op, $now, $now WHERE true${when} ON CONFLICT ("id") DO NOTHING`, params: { $id: id, $op: op, $now: now, ...guarded } },
            { rql: `UPDATE ${this.storage} SET ${assignments.join(', ')} WHERE id = $id${when}`, params: { ...params, ...guarded } },
            ...(cleared.length || !media.length ? [{ rql: `UPDATE ${this.storage} UNSET ${[...cleared, ...(media.length ? [] : ['_media'])].map(quote).join(', ')} WHERE id = $id${when}`, params: { $id: id, ...guarded } }] : []),
        ];
    }

    setOne(key: string, name: string, value: unknown, op: string): Statement[] {
        if (BOOKKEEPING.has(name)) throw new TypeError(`${name} is not a value.`);
        const now = this.#now();
        const id = this.#id(key);
        const ensure: Statement = { rql: `INSERT INTO ${this.storage} ("id", "_rev", "_op", "_createdAt", "_updatedAt") VALUES ($id, 1, $op, $now, $now) ON CONFLICT ("id") DO NOTHING`, params: { $id: id, $op: op, $now: now } };
        if (value === null || value === undefined) return [ensure, { rql: `UPDATE ${this.storage} UNSET ${quote(name)} WHERE id = $id`, params: { $id: id } }];
        return [ensure, { rql: `UPDATE ${this.storage} SET ${quote(name)} = $value, "_rev" = "_rev" + 1, "_op" = $op, "_updatedAt" = $now WHERE id = $id`, params: { $id: id, $value: this.#stored(name, value), $op: op, $now: now } }];
    }

    remove(key: string): Statement {
        return { rql: `DELETE FROM ${this.storage} WHERE id = $id`, params: { $id: this.#id(key) } };
    }

    readStatement(keys: readonly string[]): Statement {
        const params = Object.fromEntries(keys.map((key, index) => [`$k${index}`, this.#id(key) as Value]));
        return { rql: `SELECT * FROM ${this.storage} WHERE id IN (${keys.map((_, index) => `$k${index}`).join(', ')})`, params };
    }

    decode(rows: readonly (readonly Value[])[]): Map<string, { readonly [field: string]: unknown }> {
        const fields = this.#options.resource().fields;
        const result = new Map<string, { readonly [field: string]: unknown }>();
        for (const row of rows) {
            const document = row[0] as { [field: string]: Value } | null;
            if (!document || !(document.id instanceof RecordId)) continue;
            const values: { [field: string]: unknown } = {};
            for (const [name, value] of Object.entries(document)) {
                if (BOOKKEEPING.has(name) || value === null) continue;
                const declaration = Object.hasOwn(fields, name) ? fields[name] : undefined;
                if (!declaration) {
                    if (SYSTEM_META.test(name)) values[name] = toJson(value);
                    continue;
                }
                let shaped: unknown;
                try { shaped = publicValue(declaration, value); } catch { shaped = undefined; }
                if (shaped !== undefined && shaped !== null && validateValue(name, declaration, shaped) === undefined) values[name] = shaped;
            }
            result.set(String(document.id.key), Object.freeze(values));
        }
        return result;
    }

    async read(keys: readonly string[]): Promise<Map<string, { readonly [field: string]: unknown }>> {
        if (!keys.length) return new Map();
        return this.decode(await readByIds(this.#db, keys, slice => this.readStatement(slice)));
    }

    usingFileStatement(fileId: string): Statement {
        return { rql: `SELECT record::id(id) FROM ${this.storage} WHERE array::contains("_media", $file) LIMIT 50`, params: { $file: fileId } };
    }

    async usingFile(fileId: string): Promise<string[]> {
        const result = await this.#db.read([this.usingFileStatement(fileId)]);
        return result.results[0]!.rows.map(row => String(row[0]));
    }
}
