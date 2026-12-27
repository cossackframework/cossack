import { ClientError, MAX_STATEMENTS, RequestTooLargeError, statementBytes, UncertainWriteError, type Statement } from '@cossackframework/romedb';
import { CmsError } from '../errors';
import type { RecordShape } from '../records';
import { assertionStatements, isAssertionFailure, type BatchGuard, type BatchWrite, type OperationContext, type PreparedWrite } from './repository';
import type { HostKernel } from './kernel';

export const BATCH_LIMITS = Object.freeze({ writes: 10, guards: 10 });

export function batchResource(write: BatchWrite): string {
    return 'create' in write ? write.create : 'update' in write ? write.update : write.delete;
}

interface Condition {
    readonly name: string;
    readonly kind: 'guard' | 'record' | 'member';
    readonly statement: Statement;
}

/** Runs every write in one request. All commit, or none does. */
export async function writeBatch(kernel: HostKernel, writes: readonly BatchWrite[], context: OperationContext & { readonly guards?: readonly BatchGuard[] }): Promise<(RecordShape | null)[]> {
    if (!Array.isArray(writes) || writes.length < 1 || writes.length > BATCH_LIMITS.writes) throw new CmsError('CMS_VALIDATION', `A batch has 1-${BATCH_LIMITS.writes} writes.`);
    const guards = context.guards ?? [];
    if (!Array.isArray(guards) || guards.length > BATCH_LIMITS.guards) throw new CmsError('CMS_VALIDATION', `A batch has at most ${BATCH_LIMITS.guards} guards.`);
    const names = new Set<string>();
    for (const guard of guards) {
        if (!guard || typeof guard.name !== 'string' || !/^[A-Za-z0-9_.:-]{1,80}$/.test(guard.name) || names.has(guard.name)) throw new CmsError('CMS_VALIDATION', 'Each guard needs a distinct name of letters, digits, dots, colons, underscores or hyphens.');
        names.add(guard.name);
    }
    // A second write of the same record would be checked against its first state only.
    const touched = new Set<string>();
    for (const write of writes) {
        if (!write || typeof write !== 'object') throw new CmsError('CMS_VALIDATION', 'A write creates, updates or deletes a record.');
        const id = 'create' in write ? write.id : write.id;
        if (id === undefined) continue;
        const key = `${batchResource(write)}:${id}`;
        if (touched.has(key)) throw new CmsError('CMS_VALIDATION', `A batch writes ${key} once.`);
        touched.add(key);
    }
    const prepared: PreparedWrite[] = [];
    for (const write of writes) prepared.push(await kernel.definitions.repository(batchResource(write)).prepare(write, context));
    const conditions: Condition[] = [
        ...guards.map(guard => ({ name: guard.name, kind: 'guard' as const, statement: kernel.definitions.repository(guard.resource).guardCondition(guard) })),
        ...prepared.flatMap(write => [
            ...(write.precondition ? [{ name: `${write.resource}:${write.id}`, kind: 'record' as const, statement: write.precondition }] : []),
            ...write.assertions.map(statement => ({ name: `${write.resource}:${write.id}`, kind: 'member' as const, statement })),
        ]),
    ];
    // Recovery finds this ID in the audit row and knows that the batch committed.
    const op = prepared[0]!.op;
    const assertions = assertionStatements(conditions.map(condition => condition.statement), op);
    const statements = [...assertions.insert, ...prepared.flatMap(write => write.statements), ...assertions.remove];
    if (statements.length > MAX_STATEMENTS || statementBytes(statements) > await kernel.db.maxRequestBytes() - 2048) {
        throw new CmsError('CMS_LIMIT', 'These changes are too large for one batch. Make fewer at a time.');
    }
    try {
        await kernel.db.write(statements, { requestId: op, kind: 'cms.resource.write', ...(context.signal ? { signal: context.signal } : {}), workLimits: kernel.writeLimits });
    } catch (error) {
        if (error instanceof RequestTooLargeError) throw new CmsError('CMS_LIMIT', 'These changes are too large for one batch. Make fewer at a time.', { cause: error });
        if (error instanceof UncertainWriteError) throw new CmsError('CMS_UNCERTAIN', 'The changes were sent but not confirmed. They will be completed or reported shortly.', { requestId: error.requestId, cause: error });
        if (error instanceof ClientError && error.outcome === 'rolled-back') {
            if (isAssertionFailure(error)) throw await refusal(kernel, conditions, context, error);
            if (error.code === 'RDB_WRITE_CONFLICT') throw new CmsError('CMS_CONFLICT', 'A record changed while the batch ran. Reload and try again.', { cause: error });
            if (error.code === 'RDB_LIMIT') throw new CmsError('CMS_LIMIT', 'These changes are too large for one write. Make them in smaller steps.', { cause: error });
            if (error.code === 'RDB_CONSTRAINT') throw new CmsError('CMS_CONFLICT', 'A record with the same ID or unique value already exists.', { cause: error });
            if (error.code === 'RDB_VALIDATION') throw new CmsError('CMS_VALIDATION', 'The database rejected the values.', { cause: error });
        }
        throw error;
    }
    kernel.host.outbox.written();
    return prepared.map(write => write.record);
}

async function refusal(kernel: HostKernel, conditions: readonly Condition[], context: OperationContext, cause: ClientError): Promise<CmsError> {
    let failed: Condition[] = [];
    try {
        const result = await kernel.db.read(conditions.map(condition => ({ ...condition.statement, rql: `SELECT CASE WHEN ${condition.statement.rql} THEN 1 ELSE 0 END` })), {
            ...(context.signal ? { signal: context.signal } : {}), workLimits: kernel.readLimits,
        });
        failed = conditions.filter((_, index) => Number(result.results[index]!.rows[0]?.[0] ?? 0) !== 1);
    } catch { }
    if (failed.some(condition => condition.kind === 'member') && failed.every(condition => condition.kind === 'member')) {
        return new CmsError('CMS_FORBIDDEN', 'A record of the batch is somewhere you are not a member.', { cause, fields: Object.fromEntries(failed.map(condition => [condition.name, 'is not yours to write there.'])) });
    }
    const fields = Object.fromEntries(failed.map(condition => [condition.name, condition.kind === 'guard' ? 'does not hold.' : condition.kind === 'record' ? 'changed since it was read.' : 'is not yours to write there.']));
    const message = failed.length ? `The batch was not written: ${failed.map(condition => condition.name).join(', ')} ${failed.length === 1 ? 'does' : 'do'} not hold.` : 'The batch was not written: a condition did not hold.';
    return new CmsError('CMS_CONFLICT', message, { cause, ...(failed.length ? { fields } : {}) });
}
