import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.resetModules(); vi.unstubAllGlobals(); });

async function browser() {
    const reload = vi.fn();
    vi.stubGlobal('window', { document: {} });
    vi.stubGlobal('location', { reload });
    vi.resetModules();
    return { ...await import('../src/shared/hot-update'), reload };
}

it('gives open components the methods of the new class', async () => {
    const { bindHotMethod, replaceHotClass, trackHotInstance } = await browser();
    const version = (text: string) => class Counter {
        count = 0;
        updates = 0;
        requestUpdate() { this.updates++; }
        label() { return `${text} ${this.count}`; }
        get double() { return `${text} ${this.count * 2}`; }
    };
    const First = replaceHotClass('/src/counter.ts', 'Counter', version('one') as never) as unknown as ReturnType<typeof version>;
    const counter = new First();
    trackHotInstance(counter);
    const label = bindHotMethod(counter, First.prototype, 'label');
    counter.count = 3;
    expect(label()).toBe('one 3');

    expect(replaceHotClass('/src/counter.ts', 'Counter', version('two') as never)).toBe(First);
    expect(label()).toBe('two 3');
    expect(counter.double).toBe('two 6');
    expect(counter.updates).toBe(1);
    expect(new First()).toBeInstanceOf(First);
});

it('keeps classes with the same name in different files apart', async () => {
    const { replaceHotClass } = await browser();
    class One {} class Two {}
    expect(replaceHotClass('/src/a.ts', 'Card', One as never)).toBe(One);
    expect(replaceHotClass('/src/b.ts', 'Card', Two as never)).toBe(Two);
});

it('reloads the page when a component fails after an update, and not before', async () => {
    const { hotUpdateFailed, replaceHotClass, trackHotInstance, reload } = await browser();
    const version = () => class Page { requestUpdate() {} };
    const First = replaceHotClass('/src/page.ts', 'Page', version() as never) as unknown as ReturnType<typeof version>;
    const page = new First();
    trackHotInstance(page);
    hotUpdateFailed(page);
    expect(reload).not.toHaveBeenCalled();
    replaceHotClass('/src/page.ts', 'Page', version() as never);
    hotUpdateFailed(page);
    expect(reload).toHaveBeenCalledOnce();
});
