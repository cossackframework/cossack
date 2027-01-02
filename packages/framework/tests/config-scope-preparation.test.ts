import { describe, expect, it, vi } from 'vitest';
import {
    binding, config, env, prepareConfigStore, runWithConfig, type ConfigStore, type EnvFunction,
} from '../src/config';

function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
}

const outerStore: ConfigStore = {
    env: { APP_NAME: 'outer', OUTER_ONLY: 'outer-only', DB: { id: 'outer' } },
    config: { app: { name: 'outer' } },
};

describe('configuration factory preparation scope', () => {
    it('gives imported and injected helpers the selected environment without inheriting an outer scope', () => {
        const db = { id: 'selected' };
        runWithConfig(outerStore, () => {
            const store = prepareConfigStore({
                app: ({ env: injected }: { env: EnvFunction }) => ({
                    name: env('APP_NAME'),
                    injected: injected('APP_NAME'),
                    optional: env('OPTIONAL', 'fallback'),
                    db: binding('DB'),
                    optionalBinding: binding('ABSENT', null),
                    inherited: binding('OUTER_ONLY', null),
                    priorConfig: config('app.name', 'fresh'),
                }),
            }, { APP_NAME: 'selected', DB: db });
            expect(store.config.app).toEqual({
                name: 'selected', injected: 'selected', optional: 'fallback', db,
                optionalBinding: null, inherited: null, priorConfig: 'fresh',
            });
            expect(env('APP_NAME')).toBe('outer');
            expect(config('app.name')).toBe('outer');
        });
        expect(binding('DB', null)).toBeNull();
    });

    it.each(['environment', 'binding'] as const)('stops preparation on a missing required %s and reports no values', (kind) => {
        const laterFactory = vi.fn(() => ({ name: 'later' }));
        const downstream = vi.fn();
        let caught: unknown;
        runWithConfig(outerStore, () => {
            try {
                const store = prepareConfigStore({
                    app: () => ({ name: kind === 'environment' ? env('MISSING') : binding('MISSING') }),
                    later: laterFactory,
                }, { API_TOKEN: 'secret-sentinel-value', DB: { credential: 'object-sentinel-value' } });
                runWithConfig(store, downstream);
            } catch (error) { caught = error; }
            expect(env('APP_NAME')).toBe('outer');
            expect(config('app.name')).toBe('outer');
        });
        const error = caught as Error;
        expect(error).toMatchObject(kind === 'environment' ? { code: 'COSSACK_ENV_MISSING', variableName: 'MISSING' } : { code: 'COSSACK_BINDING_MISSING', bindingName: 'MISSING' });
        expect(error.message.includes('The bindings are: DB.')).toBe(kind === 'binding');
        expect(error.message).not.toContain('secret-sentinel-value');
        expect(error.message).not.toContain('object-sentinel-value');
        expect(error.message).not.toContain('OUTER_ONLY');
        expect(laterFactory).not.toHaveBeenCalled();
        expect(downstream).not.toHaveBeenCalled();
        expect(env('APP_NAME', 'outside')).toBe('outside');
    });

    it('isolates actual interleaved asynchronous requests using prepared stores', async () => {
        const firstEntered = deferred();
        const secondEntered = deferred();
        const firstRead = deferred();
        const secondRead = deferred();
        const factory = { app: () => ({ name: env('APP_NAME'), db: binding('DB') }) };
        const firstDb = { id: 'first' };
        const secondDb = { id: 'second' };
        const first = prepareConfigStore(factory, { APP_NAME: 'first', DB: firstDb });
        const second = prepareConfigStore(factory, { APP_NAME: 'second', DB: secondDb });
        await Promise.all([
            runWithConfig(first, async () => {
                firstEntered.resolve();
                await secondEntered.promise;
                expect(config('app.name')).toBe('first');
                expect(binding('DB')).toBe(firstDb);
                firstRead.resolve();
                await secondRead.promise;
                expect(env('APP_NAME')).toBe('first');
            }),
            runWithConfig(second, async () => {
                secondEntered.resolve();
                await firstEntered.promise;
                await firstRead.promise;
                expect(config('app.name')).toBe('second');
                expect(binding('DB')).toBe(secondDb);
                secondRead.resolve();
                await Promise.resolve();
                expect(env('APP_NAME')).toBe('second');
            }),
        ]);
        expect(config('app.name')).toBeUndefined();
        expect(binding('DB', null)).toBeNull();
    });
});
