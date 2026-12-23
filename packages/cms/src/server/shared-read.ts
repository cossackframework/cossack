import { ClientError } from '@cossackframework/romedb';

export function cancelled(error: unknown): boolean {
    return error instanceof ClientError && error.code === 'RDB_CANCELLED';
}

/** The cache must forget a failed read, so that the second run starts a new one. */
export async function sharedRead<T>(read: () => Promise<T>): Promise<T> {
    try {
        return await read();
    } catch (error) {
        if (!cancelled(error)) throw error;
        return read();
    }
}

export function missingTable(error: unknown, table: RegExp): boolean {
    return error instanceof ClientError && table.test(error.message) && /no such table|not found|does not exist/i.test(error.message);
}
