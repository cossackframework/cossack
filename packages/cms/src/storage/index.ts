import type { StorageProvider } from '@cossackframework/core/storage';
import type { DatabaseDirectory, PendingWriteStore, RomeDBOptions } from '@cossackframework/romedb';
import type { ImageTransformer } from '../server/images';

export type DatabaseConnection = Pick<RomeDBOptions, 'url' | 'token' | 'connect'>;

export interface CmsStorage<Env = never> {
    databaseConnection(env: Env): DatabaseConnection;
    siteDatabase(env: Env, database: string): DatabaseConnection | null;
    siteDirectory(env: Env): DatabaseDirectory | null;
    pendingWrites(env: Env, database?: string): PendingWriteStore;
    mediaStorage(env: Env): StorageProvider | undefined;
    imageTransformer(env: Env): ImageTransformer | undefined;
    readonly webhookFetch?: typeof fetch;
    /** Workers cancel a request's I/O when it ends, and its database calls then never settle. */
    readonly cancelsRequestIo?: boolean;
}
