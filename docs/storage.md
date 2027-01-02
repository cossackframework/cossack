---
title: "File Storage & Uploads"
description: "Store files in a local directory, R2, or S3, with authorization and limits."
---

# File Storage & Uploads

`Storage` stores files through a provider: a local directory, R2, or S3. It authorizes every operation and enforces size and type limits. Use it only in server code.

```typescript
import { Storage } from '@cossackframework/core/storage';
import { LocalStorageProvider } from '@cossackframework/node-adapter/storage';

type UploadContext = { tenantId: string };

const storage = new Storage<UploadContext>({
    provider: new LocalStorageProvider({ root: './private-uploads' }),
    authorize: ({ context, key }) => key.startsWith(`${context.tenantId}/`),
    maxBytes: 10 * 1024 * 1024,
    contentTypes: ['image/png', 'image/jpeg'],
});

export async function upload(context: UploadContext, file: File, signal: AbortSignal) {
    // Derive the tenant from authenticated server context.
    const key = `${context.tenantId}/${crypto.randomUUID()}`;
    return storage.put(context, key, file.stream(), {
        size: file.size,
        contentType: file.type,
        signal,
        onProgress: ({ transferred, total }) => {
            // Report bytes through your application's progress channel.
            reportProgress(transferred, total);
        },
    });
}
```

| Method | Behavior |
| --- | --- |
| `put(context, key, stream, options)` | Stores an object. `size` is required. |
| `get(context, key, { signal, onProgress })` | Returns the object with a `body` stream, or `null`. Read or cancel the `body`. |
| `head(context, key)` | Returns the metadata, or `null`. |
| `delete(context, key)` | Deletes the object. |

| `Storage` option | Description |
| --- | --- |
| `provider` | Where the files are stored. |
| `authorize({ context, operation, key })` | Returns whether the operation is allowed. |
| `maxBytes` | Largest object. The default is 64 MiB. |
| `contentTypes` | Allowed content types. |
| `signing` | Secret and endpoint for [signed URLs](#signed-application-urls). |

Build keys on the server. Do not use the name of an uploaded file for authorization.

## Providers

| Provider | Create it with |
| --- | --- |
| Local directory (Node.js) | `new LocalStorageProvider({ root })` from `@cossackframework/node-adapter/storage` |
| R2 | `createR2StorageProvider(env.FILES)` from `@cossackframework/framework/storage/r2` |
| S3 | `createS3StorageProvider({ client, bucket })` from `@cossackframework/framework/storage/s3`, with an AWS SDK v3 `S3Client`. Install `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` |

Providers do not authorize callers, so always use them through `Storage`.

The local provider accepts keys whose parts, separated by `/`, start with a letter or digit and contain letters, digits, `.`, `_`, or `-`. Only one Node process can use the same directory.

R2 and S3 send files over 5 MiB in 5 MiB parts, up to 10,000 parts (about 48.8 GiB). Set a lifecycle rule on the bucket that removes unfinished multipart uploads. If an upload is cancelled at the end, the object can already be stored, so read it with `head` before you retry.

For another backend, implement the `StorageProvider` interface: `name`, `put`, `get`, `head`, `delete`, and optionally `presign`.

## Signed application URLs

A signed URL lets a browser read or upload one object for a limited time:

```typescript
const storage = new Storage<UploadContext>({
    provider,
    authorize: ({ context, key }) => key.startsWith(`${context.tenantId}/`),
    // Use a server secret of at least 32 bytes.
    signing: { secret: signingSecret, endpoint: 'https://app.example.com/files' },
});
const url = await storage.signedUrl(context, key, 'put', {
    expiresIn: 60,
    size: file.size,
    contentType: file.type,
});
```

`expiresIn` is in seconds, from 1 to 86,400. The endpoint must use `https:`, except on localhost. A `put` URL requires `size`.

In the route of the endpoint, call `storage.handleSignedRequest(context, request)` with the context of the current user. It tests the signature and authorizes again. In the browser, upload with `fetch(url, { method: 'PUT', body: file, signal })`.

## Browser uploads of any size

`presignedUpload` returns where the browser must send the file. With S3, or R2 through its S3 API, the file goes directly to the bucket, so request size limits of the application do not apply. With the local provider or an R2 binding, it returns a signed application URL, so `signing` must be configured.

```typescript
const upload = await storage.presignedUpload(context, key, { expiresIn: 3600, size: file.size, contentType: file.type });
// In the browser: fetch(upload.url, { method: upload.method, headers: upload.headers, body: file })
```

- Send the returned headers unchanged.
- Create the `S3Client` with `requestChecksumCalculation: 'WHEN_REQUIRED'`. Otherwise the bucket rejects the upload.
- Allow PUT from your site's origin in the CORS rules of the bucket.
- After the upload, read the object with `head` before you use it.

## RPC uploads

A server method can receive a `File`. Pass `file.stream()` and `file.size` to `storage.put`. The request is held in memory, up to `rpc.maxUploadBytes` (32 MiB). For larger files, use `@Server({ upload: { maxBytes } })` with an `UploadStream`. See [Stream a large file](./rpc.md#stream-a-large-file).

## Errors

Failures throw a `StorageError` with a `code`:

| Code | Cause |
| --- | --- |
| `COSSACK_STORAGE_FORBIDDEN` | `authorize` denied the operation. |
| `COSSACK_STORAGE_SIZE_INVALID` | The size is not valid or is over `maxBytes`. |
| `COSSACK_STORAGE_SIZE_MISMATCH` | The body does not have the declared size. |
| `COSSACK_STORAGE_TYPE_INVALID` | The content type is not allowed. |
| `COSSACK_STORAGE_KEY_INVALID` | The key is not valid. |
| `COSSACK_STORAGE_ACCESS_INVALID`, `COSSACK_STORAGE_ACCESS_EXPIRED` | A signed URL is not valid or expired. |
| `COSSACK_STORAGE_SIGNING_UNAVAILABLE` | `signing` is not configured. |
| `COSSACK_STORAGE_ABORTED` | The operation was cancelled. |
| `COSSACK_STORAGE_PROVIDER_FAILED` | The provider failed. |
