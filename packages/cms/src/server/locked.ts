import { CORE_FIELDS } from '../collections';
import type { FieldDeclaration } from '../fields';
import type { RecordShape } from '../records';

export function isLockedRecord(record: { readonly [field: string]: unknown }): boolean {
    return (typeof record.password === 'string' && record.password.length > 0) || record.membersOnly === true;
}

const LOCK_FIELDS: readonly string[] = ['membersOnly'];

export function withheldFieldNames(fields: { readonly [name: string]: FieldDeclaration }): Set<string> {
    const kept = new Set<string>([...CORE_FIELDS.filter(name => name !== 'summary'), ...LOCK_FIELDS]);
    return new Set(Object.entries(fields)
        .filter(([name, field]) => name === 'password' || (!kept.has(name) && !(field.kind === 'string' && field.taxonomy)))
        .map(([name]) => name));
}

/** Always removes the password. Also removes the content when the entry is locked. */
export function lockedView<T extends RecordShape>(record: T, fields: { readonly [name: string]: FieldDeclaration }): T {
    if (!isLockedRecord(record)) {
        if (!('password' in record)) return record;
        const { password: _password, ...rest } = record;
        return rest as unknown as T;
    }
    const withheld = withheldFieldNames(fields);
    withheld.add('password');
    return Object.fromEntries(Object.entries(record).filter(([name]) => !withheld.has(name))) as unknown as T;
}

/** A copy keeps the password and outlives the reader's access, so only editors may copy. */
export function lockedCopy(record: RecordShape, editor: boolean): boolean {
    return !editor && isLockedRecord(record);
}
