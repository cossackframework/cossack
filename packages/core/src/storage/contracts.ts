export interface StorageMetadata {
    key: string;
    size: number;
    etag?: string;
    contentType?: string;
    customMetadata?: Record<string, string>;
    uploaded?: Date;
}
export interface StorageObject extends StorageMetadata { body: ReadableStream<Uint8Array>; }
export interface StorageReadOptions { signal?: AbortSignal; }
export interface StoragePutOptions extends StorageReadOptions {
    size: number;
    contentType?: string;
    customMetadata?: Record<string, string>;
}
export interface StoragePresignOptions {
    size: number;
    contentType?: string;
    customMetadata?: Record<string, string>;
    /** Seconds. */
    expiresIn: number;
}
export interface StoragePresignedUpload {
    url: string;
    method: 'PUT';
    headers: Record<string, string>;
}
export interface StorageProvider {
    readonly name: string;
    put(key: string, body: ReadableStream<Uint8Array>, options: StoragePutOptions): Promise<StorageMetadata>;
    get(key: string, options?: StorageReadOptions): Promise<StorageObject | null>;
    head(key: string, options?: StorageReadOptions): Promise<StorageMetadata | null>;
    delete(key: string, options?: StorageReadOptions): Promise<void>;
    /** Leave it out when the provider cannot sign URLs. The bucket needs CORS for the site. */
    presign?(key: string, options: StoragePresignOptions): Promise<StoragePresignedUpload>;
}
export type StorageOperation = 'put' | 'get' | 'head' | 'delete';
export interface StorageAuthorization<Context> { context: Context; operation: StorageOperation; key: string; }
export interface StorageProgress { transferred: number; total?: number; }
export type StorageAuthorizer<Context> = (request: StorageAuthorization<Context>) => boolean | Promise<boolean>;
export class StorageError extends Error {
    constructor(readonly code: string, message: string) { super(message); this.name = 'StorageError'; }
}
