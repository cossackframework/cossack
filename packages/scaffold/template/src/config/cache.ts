import type { EnvFunction } from '@cossackframework/framework/config';
import type { CacheConfig } from '@cossackframework/framework/cache';

declare module '@cossackframework/framework/config' {
    interface CossackConfigRegistry {
        cache: CacheConfig;
    }
}

export default ({ env }: { env: EnvFunction }): CacheConfig => ({
    // Set CACHE_DRIVER to `kv` or `database` to share the cache between instances.
    // `kv` needs a CACHE binding in cloudflare.config.ts.
    default: env('CACHE_DRIVER', 'memory'),

    // Use one by name with cache.store('kv').
    stores: {
        memory: { driver: 'memory' },
        kv: { driver: 'kv', binding: 'CACHE' },
        'durable-object': { driver: 'durable-object', binding: 'CACHE_DO' },
        database: { driver: 'database' },
    },
});
