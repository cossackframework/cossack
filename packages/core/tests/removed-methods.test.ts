import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { RateLimit } from '../src';
import { isEndpoint, markEndpoint } from '../src/internal';
import { Cossack } from '../src/shared/cossack';

describe('a removed lifecycle method', () => {
    class Api extends Cossack { async get() {} }

    it('is an error that names the replacement, also in a subclass', () => {
        expect(() => new Api()).toThrow(/COSSACK_METHOD_REMOVED: Api\.get\(\).*server\$\(\).*init\(\).*defineApi/s);
        expect(() => new (class Child extends Api {})()).toThrow('Child.get()');
    });

    it.each(['clientInit', 'loadingTemplate'])('names server$ and defer for %s()', name => {
        class Page extends Cossack {}
        Object.defineProperty(Page.prototype, name, { value() {} });
        expect(() => new Page()).toThrow(/server\$\(.*defer: true.*resourceStatus\$/);
    });

    it('leaves a static method and a field alone', () => {
        class Page extends Cossack { static get() { return 1; } get = 2; }
        expect([Page.get(), new Page().get]).toEqual([1, 2]);
    });
});

describe('the endpoint mark', () => {
    it('passes through RateLimit, which does not add it', () => {
        const handler = async () => new Response();
        expect(isEndpoint(RateLimit(handler))).toBe(false);
        expect(isEndpoint(RateLimit(markEndpoint(async () => new Response())))).toBe(true);
    });
});
