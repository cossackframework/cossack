import { describe, it, expect } from 'vitest';
import { Service } from '../src/shared/decorators';
import { isService, createInstance } from '../src/shared/container';

describe('createInstance', () => {
  it('knows the classes with @Service()', () => {
    @Service() class Known {}
    class Plain {}
    expect([isService(Known), isService(Plain)]).toEqual([true, false]);
  });

  it('prepares the injected services of a component without a scope', () => {
    class Consumer { prepareCalls = 0; _prepareInjectedServices() { this.prepareCalls++; } }
    expect(createInstance(Consumer).prepareCalls).toBe(1);
  });

  it('hands the scope to a component that takes one', () => {
    const scope = {} as any;
    class Consumer { received: unknown[] = []; _setServiceScope(...args: unknown[]) { this.received = args; } }
    expect(createInstance(Consumer, { serviceScope: scope, ownsServiceScope: true }).received).toEqual([scope, true]);
  });

  it('refuses a class with constructor parameters', () => {
    class Page { constructor(public clock: object) {} }
    expect(() => createInstance(Page as any)).toThrow('Page has constructor parameters. Cossack creates it without arguments. Use @Inject(ServiceClass)');
  });
});
