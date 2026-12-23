import { ClientError, MAX_STATEMENTS, statementBytes, type RomeDB, type Statement } from '@cossackframework/romedb';

type ReadOptions = NonNullable<Parameters<RomeDB['read']>[1]>;
type Row = Awaited<ReturnType<RomeDB['read']>>['results'][number]['rows'][number];

export const REQUEST_ROOM = 2048;

/** `group` keeps that many statements together. `reserve` leaves room for the caller's own. */
export async function requestBatches(db: RomeDB, statements: readonly Statement[], options: { group?: number; reserve?: number } = {}): Promise<Statement[][]> {
    const group = Math.max(1, options.group ?? 1);
    const count = Math.max(group, MAX_STATEMENTS - (options.reserve ?? 0));
    const bytes = await db.maxRequestBytes() - REQUEST_ROOM;
    const batches: Statement[][] = [];
    let batch: Statement[] = [];
    let size = 0;
    for (let index = 0; index < statements.length; index += group) {
        const part = statements.slice(index, index + group);
        const partSize = statementBytes(part);
        if (batch.length && (batch.length + part.length > count || size + partSize > bytes)) { batches.push(batch); batch = []; size = 0; }
        batch.push(...part);
        size += partSize;
    }
    if (batch.length) batches.push(batch);
    return batches;
}

export function readBatches<T>(items: readonly T[], reserve = 0): T[][] {
    const count = MAX_STATEMENTS - reserve;
    const batches: T[][] = [];
    for (let index = 0; index < items.length; index += count) batches.push(items.slice(index, index + count));
    return batches;
}

export function isResultTooLarge(error: unknown): boolean {
    return error instanceof ClientError && error.code === 'RDB_LIMIT' && /result/i.test(error.message);
}

/** Reads again in halves when the result is over RomeDB's result budget. */
export async function readPaged(db: RomeDB, statement: (limit: number, offset: number) => Statement, count: number, offset: number, options: ReadOptions = {}): Promise<Row[]> {
    const rows: Row[] = [];
    let size = count;
    let after = options.afterSequence;
    while (rows.length < count) {
        const want = Math.min(size, count - rows.length);
        let result: Awaited<ReturnType<RomeDB['read']>>;
        try { result = await db.read([statement(want, offset + rows.length)], { ...options, ...(after === undefined ? {} : { afterSequence: after }) }); }
        catch (error) {
            if (isResultTooLarge(error) && size > 1) { size = Math.ceil(size / 2); continue; }
            throw error;
        }
        after ??= result.sequence;
        const page = result.results[0]!.rows;
        rows.push(...page);
        if (page.length < want) break;
    }
    return rows;
}

export async function readPagedTogether(db: RomeDB, statements: readonly ((limit: number, offset: number) => Statement)[], count: number, options: ReadOptions = {}): Promise<Row[][]> {
    try {
        const result = await db.read(statements.map(statement => statement(count, 0)), options);
        return result.results.map(list => list.rows);
    } catch (error) {
        if (!isResultTooLarge(error)) throw error;
    }
    const lists: Row[][] = [];
    for (const statement of statements) lists.push(await readPaged(db, statement, count, 0, options));
    return lists;
}

export async function readByIds<T>(db: RomeDB, ids: readonly T[], statement: (slice: readonly T[]) => Statement, options: ReadOptions = {}): Promise<Row[]> {
    const rows: Row[] = [];
    let size = Math.max(ids.length, 1);
    let after = options.afterSequence;
    for (let index = 0; index < ids.length;) {
        const slice = ids.slice(index, index + size);
        let result: Awaited<ReturnType<RomeDB['read']>>;
        try { result = await db.read([statement(slice)], { ...options, ...(after === undefined ? {} : { afterSequence: after }) }); }
        catch (error) {
            if (isResultTooLarge(error) && size > 1) { size = Math.ceil(size / 2); continue; }
            throw error;
        }
        after ??= result.sequence;
        rows.push(...result.results[0]!.rows);
        index += slice.length;
    }
    return rows;
}
