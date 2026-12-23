import {
    romedb as adapter,
    romedbClient as client,
    type RomeDBAdapterOptions,
} from '@cossackframework/database/romedb';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Adapter, ORM } from '@cossackframework/database';
import { createAsyncLocalScope } from '@cossackframework/database/adapter';
import { Float64, Record as RecordId } from '@romedb/client';
import type { RomeDB } from './database';

export { RecordLink, isRecordLink, type RecordKey } from '@cossackframework/database/romedb';

export type RomeDBOrmOptions = Omit<RomeDBAdapterOptions, 'values'>;

/** ORM adapter for RomeDB: `createORM({ adapter: await romedb(db), entities })`. */
export async function romedb(db: RomeDB, options: RomeDBOrmOptions = {}): Promise<Adapter> {
    const local = !/^https?:\/\//i.test(db.url) || /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(db.url);
    const created = await adapter(db, { tooling: { provider: 'romedb', target: local ? 'local' : 'remote' }, ...options, values: { RecordId, Float64 } });
    return { ...created, scope: createAsyncLocalScope(new AsyncLocalStorage()) };
}

export function romedbClient(orm?: ORM): RomeDB {
    return client<RomeDB>(orm);
}
