import path from 'node:path';
import { S3Client } from '@aws-sdk/client-s3';
import { createS3StorageProvider } from '@cossackframework/framework/storage/s3';
import { LocalStorageProvider } from '@cossackframework/node-adapter/storage';
import { organizationDatabases } from '@cossackframework/romedb';
import { connectNode, fileDatabases, FilePendingWriteStore, isServiceUrl } from '@cossackframework/romedb/node';
import { publicOnlyFetch } from '../node';
import type { CmsStorage } from './index';

export interface NodeStorageBindings {
    /** A file path or a URL. The default is storage/romedb/app.romedb. */
    ROMEDB_URL?: string;
    ROMEDB_TOKEN?: string;
    ROMEDB_SITES_URL?: string;
    ROMEDB_SITES_TOKEN?: string;
    /** The default is .cossack/romedb-pending. */
    ROMEDB_PENDING_DIR?: string;
    /** Used when S3 is not configured. The default is storage/media. */
    MEDIA_DIR?: string;
    S3_BUCKET?: string;
    S3_REGION?: string;
    S3_ENDPOINT?: string;
    S3_ACCESS_KEY_ID?: string;
    S3_SECRET_ACCESS_KEY?: string;
}

const DEFAULT_DATABASE = 'storage/romedb/app.romedb';

export const nodeStorage: CmsStorage<NodeStorageBindings> = {
    /** One process owns a file. Use `romedb serve` to share it. */
    databaseConnection(env) {
        const url = env.ROMEDB_URL || DEFAULT_DATABASE;
        const token = env.ROMEDB_TOKEN || undefined;
        if (isServiceUrl(url) && !token) throw new Error(`ROMEDB_TOKEN is required for ${url}. Use a file path in ROMEDB_URL to keep the database in this process.`);
        return { url, ...(token ? { token } : {}), connect: () => connectNode({ url, ...(token ? { token } : {}) }) };
    },
    siteDatabase(env, database) {
        const sites = env.ROMEDB_SITES_URL;
        if (sites) {
            const token = env.ROMEDB_SITES_TOKEN;
            if (!token) throw new Error('ROMEDB_SITES_URL needs ROMEDB_SITES_TOKEN, an organization key with the manage and query scopes.');
            const url = `${sites.replace(/\/$/, '')}/databases/${database}`;
            return { url, token, connect: () => connectNode({ url, token }) };
        }
        const main = env.ROMEDB_URL || DEFAULT_DATABASE;
        if (isServiceUrl(main)) return null;
        const url = path.join(path.dirname(main), `${database}.romedb`);
        return { url, connect: () => connectNode({ url }) };
    },
    siteDirectory(env) {
        if (env.ROMEDB_SITES_URL && env.ROMEDB_SITES_TOKEN) return organizationDatabases({ url: env.ROMEDB_SITES_URL, token: env.ROMEDB_SITES_TOKEN });
        const main = env.ROMEDB_URL || DEFAULT_DATABASE;
        return isServiceUrl(main) ? null : fileDatabases(path.dirname(main));
    },
    pendingWrites(env, database = 'main') {
        const directory = env.ROMEDB_PENDING_DIR ?? '.cossack/romedb-pending';
        return new FilePendingWriteStore(database === 'main' ? directory : path.join(directory, 'sites', database));
    },
    mediaStorage(env) {
        if (!env.S3_BUCKET) return new LocalStorageProvider({ root: env.MEDIA_DIR || 'storage/media' });
        const client = new S3Client({
            region: env.S3_REGION || 'auto',
            // Without this, the SDK signs the checksum of an empty body, and browser uploads fail.
            requestChecksumCalculation: 'WHEN_REQUIRED',
            ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT, forcePathStyle: true } : {}),
            ...(env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY ? { credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } } : {}),
        });
        return createS3StorageProvider({ client, bucket: env.S3_BUCKET });
    },
    imageTransformer() {
        return {
            async transform(input, request) {
                const { default: sharp } = await import('sharp');
                const { rect, source } = request;
                let image = sharp(Buffer.from(await new Response(input).arrayBuffer()), { failOn: 'none' });
                if (rect.x !== 0 || rect.y !== 0 || rect.width !== source.width || rect.height !== source.height) {
                    image = image.extract({ left: rect.x, top: rect.y, width: rect.width, height: rect.height });
                }
                const output = await image.resize(request.width, request.height, { fit: 'fill' }).toFormat(request.format, { quality: request.quality }).toBuffer();
                return new Uint8Array(output);
            },
        };
    },
    webhookFetch: publicOnlyFetch,
};
