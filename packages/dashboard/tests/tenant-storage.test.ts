import { describe, expect, it } from 'vitest';
import { Storage, type StorageProvider } from '@cossackframework/core/storage';
import { inStorage, storagePrefix } from '../app/src/lib/tenant-storage';

const acme = { database: 'acme' };
const acme2 = { database: 'acme2' };

describe('a tenant\'s files', () => {
    it('gives each tenant, and the main host, a prefix that starts no other', () => {
        expect(storagePrefix(acme)).toBe('tenants/acme/');
        expect(storagePrefix(acme2)).toBe('tenants/acme2/');
        expect(storagePrefix(null)).toBe('main/');
        expect(() => storagePrefix({ database: '../etc' })).toThrow('database name');
        expect(() => storagePrefix({ database: '' })).toThrow('database name');
    });

    it('refuses the keys of another tenant, of the main host, and keys that step out', () => {
        expect(inStorage(acme, 'tenants/acme/invoices/1.pdf')).toBe(true);
        expect(inStorage(acme, 'tenants/acme2/invoices/1.pdf')).toBe(false);
        expect(inStorage(acme2, 'tenants/acme/invoices/1.pdf')).toBe(false);
        expect(inStorage(acme, 'main/logo.png')).toBe(false);
        expect(inStorage(null, 'main/logo.png')).toBe(true);
        expect(inStorage(null, 'tenants/acme/invoices/1.pdf')).toBe(false);
        // A key from before, without a prefix, is nobody's.
        expect(inStorage(acme, 'invoices/1.pdf')).toBe(false);
        for (const key of ['tenants/acme/', 'tenants/acme', 'tenants/acme/../acme2/1.pdf', 'tenants/acme//1.pdf', 'tenants/acme/./1.pdf', 'tenants/acme/a\\..\\b', '/tenants/acme/1.pdf', 'Tenants/acme/1.pdf'])
            expect(inStorage(acme, key), key).toBe(false);
    });

    it('is the rule of a Storage: one tenant cannot read, replace or delete a file of another', async () => {
        const objects = new Map<string, Uint8Array>();
        const stream = (bytes: Uint8Array) => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close(); } });
        const provider = {
            async put(key: string, body: ReadableStream<Uint8Array>) {
                const bytes = new Uint8Array(await new Response(body).arrayBuffer());
                objects.set(key, bytes);
                return { key, size: bytes.byteLength };
            },
            async get(key: string) { const bytes = objects.get(key); return bytes ? { key, size: bytes.byteLength, body: stream(bytes) } : null; },
            async head(key: string) { const bytes = objects.get(key); return bytes ? { key, size: bytes.byteLength } : null; },
            async delete(key: string) { objects.delete(key); },
        } as unknown as StorageProvider;
        const storage = new Storage<{ database: string } | null>({ provider, authorize: ({ context, key }) => inStorage(context, key) });
        const key = `${storagePrefix(acme)}notes/1.txt`;
        await storage.put(acme, key, stream(new TextEncoder().encode('acme only')), { size: 9 });
        expect(objects.has(key)).toBe(true);
        expect(await new Response((await storage.get(acme, key))!.body).text()).toBe('acme only');

        for (const other of [acme2, null]) {
            await expect(storage.get(other, key)).rejects.toMatchObject({ code: 'COSSACK_STORAGE_FORBIDDEN' });
            await expect(storage.head(other, key)).rejects.toMatchObject({ code: 'COSSACK_STORAGE_FORBIDDEN' });
            await expect(storage.delete(other, key)).rejects.toMatchObject({ code: 'COSSACK_STORAGE_FORBIDDEN' });
            await expect(storage.put(other, key, stream(new Uint8Array([1])), { size: 1 })).rejects.toMatchObject({ code: 'COSSACK_STORAGE_FORBIDDEN' });
        }
        expect(new TextDecoder().decode(objects.get(key))).toBe('acme only');
    });
});
