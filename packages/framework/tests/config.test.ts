import { describe, it, expect, vi, afterEach } from 'vitest';
import { input } from '@cossackframework/core/input';
import { config, defineConfig, env, runWithConfig, buildConfig, binding, ConfigBindingError, type ConfigStore, type EnvFunction } from '../src/config';

const sampleStore: ConfigStore = {
    env: { DB_HOST: 'db.example.com', DB_PORT: 5432, EMPTY: '' },
    config: {
        app: { name: 'My App', env: 'production' },
        database: {
            driver: 'mysql',
            connections: {
                mysql: { host: 'localhost', port: 3306 },
            },
        },
    },
};

describe('config()', () => {
    it('returns default when no store is active (outside a request scope)', () => {
        expect(config('app.name')).toBeUndefined();
        expect(config('app.name', 'Fallback')).toBe('Fallback');
    });

    it('resolves a top-level key', () => {
        const result = runWithConfig(sampleStore, () => {
            expect(config('app.name')).toBe('My App');
            expect(config('app.env')).toBe('production');
            return 'done';
        });
        expect(result).toBe('done');
    });

    it('resolves whole config objects and nested subtrees', () => {
        runWithConfig(sampleStore, () => {
            expect(config('database')).toEqual(sampleStore.config.database);
            expect(config('database.connections.mysql')).toEqual({ host: 'localhost', port: 3306 });
        });
    });

    it('resolves a deeply nested dotted path', () => {
        runWithConfig(sampleStore, () => {
            expect(config('database.connections.mysql.host')).toBe('localhost');
            expect(config('database.connections.mysql.port')).toBe(3306);
        });
    });

    it('returns the default when the key is missing', () => {
        runWithConfig(sampleStore, () => {
            // @ts-expect-error Exercise runtime fallback for an unregistered path.
            expect(config('app.missing')).toBeUndefined();
            // @ts-expect-error Exercise runtime fallback for an unregistered path.
            expect(config('app.missing', 'default')).toBe('default');
        });
    });

    it('returns the default when an intermediate segment is not an object', () => {
        runWithConfig(sampleStore, () => {
            // @ts-expect-error Exercise runtime fallback below a scalar value.
            expect(config('database.driver.nested', 'fallback')).toBe('fallback');
        });
    });

    it('returns the default when walking into a null segment', () => {
        const storeWithNull: ConfigStore = {
            env: {},
            config: { app: null as unknown },
        };
        runWithConfig(storeWithNull, () => {
            expect(config('app.name', 'fallback')).toBe('fallback');
        });
    });

    it('values are isolated per runWithConfig scope', () => {
        const storeA: ConfigStore = { env: {}, config: { app: { name: 'App A' } } };
        const storeB: ConfigStore = { env: {}, config: { app: { name: 'App B' } } };

        runWithConfig(storeA, () => {
            expect(config('app.name')).toBe('App A');
        });
        runWithConfig(storeB, () => {
            expect(config('app.name')).toBe('App B');
        });
    });
});

describe('env()', () => {
    it('throws without a default when no store is active', () => {
        expect(() => env('DB_HOST')).toThrow(/^\[Cossack\] env\('DB_HOST'\) has no value\. No request is running\./);
        expect(env('DB_HOST', '')).toBe('');
    });

    it('returns the default when no store is active', () => {
        expect(env('DB_HOST', 'fallback')).toBe('fallback');
    });

    it('reads a binding value and coerces to string', () => {
        runWithConfig(sampleStore, () => {
            expect(env('DB_HOST')).toBe('db.example.com');
            expect(env('DB_PORT')).toBe('5432');
        });
    });

    it('returns the default when the binding is unset', () => {
        runWithConfig(sampleStore, () => {
            expect(env('UNSET_KEY', 'fallback')).toBe('fallback');
        });
    });

    it.each(['UNSET_KEY', 'EMPTY'])('throws when %s has no value and no default is given', name => {
        runWithConfig(sampleStore, () => {
            expect(() => env(name)).toThrow(expect.objectContaining({ name: 'ConfigVariableError', code: 'COSSACK_ENV_MISSING', variableName: name }));
            expect(() => env(name)).toThrow(`If it is optional, give a default: env('${name}', '').`);
            expect(env(name, '')).toBe('');
        });
    });

    it('returns empty string default when binding is explicitly empty string', () => {
        runWithConfig(sampleStore, () => {
            expect(env('EMPTY', 'fallback')).toBe('');
        });
    });

    it('returns default when binding is null', () => {
        const storeWithNull: ConfigStore = {
            env: { NULL_KEY: null } as Record<string, unknown>,
            config: {},
        };
        runWithConfig(storeWithNull, () => {
            expect(env('NULL_KEY', 'fallback')).toBe('fallback');
        });
    });
});

describe('config() type inference', () => {
    it('infers types from the CossackConfigRegistry augmentation', () => {
        runWithConfig(sampleStore, () => {
            const _name: string = config('app.name');
            const _debug: boolean = config('app.debug');
            const _url: string = config('app.url');
            const _locale: string = config('app.locale');
            void _name;
            void _debug;
            void _url;
            void _locale;
        });
    });

    it('rejects unknown paths and defaults when the registry is populated', () => {
        // @ts-expect-error Misspelled registry paths must not fall back to unknown.
        config('app.dbeug');

        // @ts-expect-error A default must match the registered path's value type.
        config('app.name', false);
    });
});

describe('buildConfig()', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('evaluates each factory with the env function', () => {
        const envFn = (key: string, def: string = '') => (key === 'APP_NAME' ? 'Storm' : def);
        const built = buildConfig(
            {
                app: ({ env }: { env: EnvFunction }) => ({ name: env('APP_NAME', 'Fallback') }),
                db: ({ env }: { env: EnvFunction }) => ({ host: env('DB_HOST', 'localhost') }),
            },
            envFn as any,
        );
        expect(built).toEqual({ app: { name: 'Storm' }, db: { host: 'localhost' } });
    });

    it('skips non-function defaults (e.g. a constants file) instead of throwing', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const envFn = (key: string, def: string = '') => def;
        const built = buildConfig(
            {
                permissions: undefined,
                app: ({ env }: { env: EnvFunction }) => ({ name: env('APP_NAME', 'My App') }),
            },
            envFn as any,
        );
        expect(built).toEqual({ app: { name: 'My App' } });
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy.mock.calls[0][0]).toMatch(/src\/config\/permissions\.ts/);
    });

    it('returns an empty object for no factories', () => {
        expect(buildConfig({}, (() => '') as any)).toEqual({});
    });
});

describe('binding()', () => {
    const store: ConfigStore = {
        env: { DB: { prepare: () => {} }, CACHE: null, APP_URL: 'https://example.test', APP_SECRET: 'super-secret-value' },
        config: {},
    };

    it('returns the value as it is', () => {
        runWithConfig(store, () => {
            expect(binding('DB')).toBe(store.env.DB);
            expect(binding('DB', null)).toBe(store.env.DB);
            expect(binding('APP_URL')).toBe('https://example.test');
        });
    });

    it.each(['CACHE', 'CACHE_KV'])('throws an error that names %s and the bindings, without values', name => {
        runWithConfig(store, () => {
            expect(() => binding(name)).toThrow(ConfigBindingError);
            expect(() => binding(name)).toThrow(expect.objectContaining({ code: 'COSSACK_BINDING_MISSING', bindingName: name }));
            expect(() => binding(name)).toThrow(new ConfigBindingError(name, `[Cossack] binding('${name}') has no value. Add it to cloudflare.config.ts, for each mode that needs it. `
                + `The bindings are: DB. If it is optional, write binding('${name}', null).`));
            expect(binding(name, null)).toBeNull();
        });
    });

    it('throws outside a request', () => {
        expect(() => binding('DB')).toThrow('No request is running.');
        expect(binding('DB', null)).toBeNull();
    });
});

describe('defineConfig()', () => {
    const search = defineConfig(input.object({ url: input.string({ url: true }), perPage: input.number({ coerce: true, max: 100 }) }),
        ({ env }) => ({ url: env('SEARCH_URL'), perPage: env('SEARCH_PER_PAGE', '20') }));
    const from = (values: Record<string, string>): EnvFunction => (key, fallback) => values[key] ?? fallback ?? '';

    it('returns the converted values', () => {
        expect(buildConfig({ search }, from({ SEARCH_URL: 'https://search.example' }))).toEqual({ search: { url: 'https://search.example', perPage: 20 } });
    });
    it('names the file and the fields of invalid values', () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            expect(() => buildConfig({ search }, from({ SEARCH_URL: 'x', SEARCH_PER_PAGE: '500' }))).toThrow(expect.objectContaining({ code: 'COSSACK_CONFIG_INVALID' }));
            expect(log).toHaveBeenCalledWith({ event: 'cossack.config.invalid', code: 'COSSACK_CONFIG_INVALID', file: 'src/config/search.ts', errors: { url: expect.any(String), perPage: expect.any(String) } });
        } finally { log.mockRestore(); }
    });
    it('rejects a schema that is async', () => {
        const file = defineConfig(input.object({}).refine(async () => true), () => ({}));
        expect(() => buildConfig({ file }, from({}))).toThrow('cannot be async');
    });
});
