import 'reflect-metadata';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

vi.mock('../src/shared/environment', () => ({
  isServer: false,
}));

import { Cossack } from '../src/shared/cossack';
import { ClientState, Task, VisibleTask, ServerTask, ClientTask } from '../src/shared/decorators';
import * as renderer from '@cossackframework/renderer';
import type { TemplateResult } from '@cossackframework/renderer';

vi.mock('@cossackframework/renderer', () => {
    const render = vi.fn();
    const renderToString = vi.fn();
    const createContext = <T>(defaultValue: T) => ({ defaultValue, _id: Math.random().toString() });
    class CossackElement {
        public __changedProperties: Map<string | number | symbol, unknown> = new Map();
        public __controllers: any[] = [];
        public __updatePromise: Promise<boolean> | null = null;
        private __renderListeners: Set<(template: unknown) => void> = new Set();

        render() { return null; }
        requestUpdate() {}
        mount(container: any) { render(this.render(), container); }
        shouldUpdate(_changedProperties: Map<string | number | symbol, unknown>): boolean {
            return true;
        }
        willUpdate(_changedProperties: Map<string | number | symbol, unknown>) {}
        updated(_changedProperties: Map<string | number | symbol, unknown>) {}
        connectedCallback() {}
        disconnectedCallback() {}
        static properties = {};
        autoBindMethods() {}
        consume() { return undefined; }
        provide() {}
        resetRenderState() {}
        __notifyListeners(template: unknown) {
            this.__renderListeners.forEach(listener => listener(template));
        }
    }
    return {
        render,
        renderToString,
        html: (strings: any, ...values: any[]) => ({ strings, values }),
        CossackElement,
        createContext,
        isTemplateResult: vi.fn(() => true),
        pushCurrentInstance: vi.fn(),
        popCurrentInstance: vi.fn(),
        instanceStack: [],
    };
});

class LifecycleComponent extends Cossack {
    public taskRunCount = 0;
    public visibleTaskRunCount = 0;
    public renderCount = 0;

    shouldUpdate(): boolean {
        return true;
    }

    @Task()
    runTask() {
        this.taskRunCount++;
    }

    @VisibleTask({ strategy: 'intersection-observer', threshold: 0.5 })
    runVisible() {
        this.visibleTaskRunCount++;
        return () => {
        };
    }

    render(): TemplateResult {
        this.renderCount++;
        const strings = [`Rendered`];
        return {
            strings,
            values: [],
            getHTML: () => strings.join(''),
        } as unknown as TemplateResult;
    }
}

describe('Lifecycle Hooks', () => {
    let component: LifecycleComponent;
    let observerMock: any;
    let observerCallback: IntersectionObserverCallback;

    beforeEach(() => {
        vi.clearAllMocks();
        global.window = {
            __INITIAL_STATE__: {},
            location: { host: 'localhost', href: 'http://localhost/', pathname: '/' },
        } as any;
        global.document = {
            head: {
                querySelectorAll: vi.fn(() => []),
                appendChild: vi.fn(),
            },
            createElement: vi.fn(() => ({
                setAttribute: vi.fn(),
            })),
        } as any;

        observerMock = {
            observe: vi.fn(),
            unobserve: vi.fn(),
            disconnect: vi.fn(),
        };

        global.IntersectionObserver = vi.fn(function (cb) {
            observerCallback = cb;
            return observerMock;
        }) as any;

        component = new LifecycleComponent();
    });

    afterEach(() => {
        // @ts-ignore
        delete global.window;
        // @ts-ignore
        delete global.document;
        // @ts-ignore
        delete global.IntersectionObserver;
    });

    describe('terminal disposal', () => {
        it('renders navigation without joining a stuck application update promise', async () => {
            const c = new LifecycleComponent();
            const pending = new Promise<boolean>(() => {});
            c.requestUpdate = () => pending;
            Object.defineProperty(c, 'updateComplete', { get: () => pending });
            (c as any).__updatePromise = pending;
            expect(await c._frameworkRenderNavigation(() => true)).toBe(true);
            expect(c.renderCount).toBe(1);
            expect((c as any).__updatePromise).toBeNull();
            c.destroy();
        });

        it('propagates navigation render errors and permits a subsequent render', async () => {
            class Broken extends Cossack { render(): any { throw new Error('broken render'); } }
            const c = new Broken();
            await expect(c._frameworkRenderNavigation(() => true)).rejects.toThrow('broken render');
            c.render = () => renderer.html``;
            expect(await c._frameworkRenderNavigation(() => true)).toBe(true);
            c.destroy();
        });

        it('does not publish a template that revoked its navigation during render', async () => {
            let current = true;
            class Redirecting extends Cossack { render() { current = false; return renderer.html``; } }
            const c = new Redirecting();
            const notify = vi.spyOn(c as any, '__notifyListeners');
            expect(await c._frameworkRenderNavigation(() => current)).toBe(false);
            expect(notify).not.toHaveBeenCalled();
            c.destroy();
        });

        it.each(['controller', 'willUpdate', 'listener'])('stops later hooks after revocation in %s', async boundary => {
            let current = true;
            const c = new LifecycleComponent();
            const later = vi.fn();
            const updated = vi.spyOn(c, 'updated');
            (c as any).__controllers = [
                { hostUpdate: () => { if (boundary === 'controller') current = false; }, hostUpdated: later },
                { hostUpdate: () => { if (!current) later(); }, hostUpdated: later },
            ];
            if (boundary === 'willUpdate') vi.spyOn(c, 'willUpdate').mockImplementation(() => { current = false; });
            if (boundary === 'listener') vi.spyOn(c as any, '__notifyListeners').mockImplementation(() => { current = false; });
            expect(await c._frameworkRenderNavigation(() => current)).toBe(false);
            expect(later).not.toHaveBeenCalled();
            expect(updated).not.toHaveBeenCalled();
            if (boundary === 'controller') expect(c.taskRunCount).toBe(0);
            c.destroy();
        });

        it('defers tasks, service binding, transport and mount until staged publication', async () => {
            const mounted = vi.fn();
            class Page extends Cossack {
                @Task()
                task() { mounted('task'); }
                onMount() { mounted('mount'); }
                async clientInit() { mounted('init'); }
            }
            const c = new Page();
            const binding = vi.fn();
            (c as any)._serviceScope = { bindRequest: binding };
            const socket = vi.spyOn(c as any, 'connectWebSocket').mockImplementation(() => {});
            await c.bootstrap({ stageNavigation: true });
            expect(binding).not.toHaveBeenCalled();
            expect(socket).not.toHaveBeenCalled();
            expect(mounted).not.toHaveBeenCalled();
            await Promise.all([c._frameworkPublishNavigation(), c._frameworkPublishNavigation()]);
            expect(binding).toHaveBeenCalled();
            expect(socket).toHaveBeenCalledTimes(1);
            expect(mounted.mock.calls.flat()).toEqual(['task', 'mount', 'init']);
            c.destroy();
        });

        it('does not activate an abandoned staged component', async () => {
            const c = new LifecycleComponent();
            const mount = vi.spyOn(c, 'onMount');
            const socket = vi.spyOn(c as any, 'connectWebSocket').mockImplementation(() => {});
            await c.bootstrap({ stageNavigation: true });
            c.destroy();
            await c._frameworkPublishNavigation();
            expect(c.taskRunCount).toBe(0);
            expect(mount).not.toHaveBeenCalled();
            expect(socket).not.toHaveBeenCalled();
        });

        function observe(c: Cossack) {
            return {
                socket: vi.spyOn(c as any, 'connectWebSocket').mockImplementation(() => {}),
                sse: vi.spyOn(c as any, 'connectSSE').mockImplementation(() => {}),
                mount: vi.spyOn(c, 'onMount'),
                cleanup: vi.spyOn(c, 'onCleanup'),
                render: vi.spyOn(c, 'render'),
            };
        }

        async function expectDisposed(c: Cossack, hooks: ReturnType<typeof observe>, sockets = 0) {
            await c.bootstrap();
            c.connectedCallback();
            expect(await (c as any).performUpdate()).toBe(false);
            c.destroy();
            expect(hooks.cleanup).toHaveBeenCalledTimes(1);
            expect(hooks.socket).toHaveBeenCalledTimes(sockets);
            expect(hooks.sse).not.toHaveBeenCalled();
            expect(hooks.render).not.toHaveBeenCalled();
            expect((c as any).isBootstrapping).toBe(false);
        }

        it('does not restart an already destroyed component', async () => {
            const hooks = observe(component);
            component.destroy();
            await expectDisposed(component, hooks);
            expect(hooks.mount).not.toHaveBeenCalled();
            expect(component.taskRunCount).toBe(0);
        });

        it.each(['websocket', 'sse', 'http'])('does not activate %s after disposal during bootstrap', async transport => {
            class Page extends Cossack {
                public taskRunCount = 0;
                @Task()
                runTask() { this.taskRunCount++; }
            }
            Reflect.defineMetadata('page:options', { transport }, Page);
            const c = new Page();
            const hooks = observe(c);
            const pending = c.bootstrap({ initialState: { componentRouteId: 'page' } });
            c.destroy();
            await pending;
            await expectDisposed(c, hooks);
            expect(hooks.mount).not.toHaveBeenCalled();
            expect(c.taskRunCount).toBe(1);
        });

        it('does not revive after a task destroys its component synchronously', async () => {
            class Page extends Cossack {
                @Task()
                dispose() { this.destroy(); }
            }
            const c = new Page();
            const hooks = observe(c);
            await c.bootstrap();
            await expectDisposed(c, hooks);
            expect(hooks.mount).not.toHaveBeenCalled();
        });

        it('does not run clientInit after onMount destroys its component', async () => {
            const init = vi.fn();
            class Page extends Cossack {
                onMount() { this.destroy(); }
                async clientInit() { init(); }
            }
            const c = new Page();
            const hooks = observe(c);
            await c.bootstrap();
            await expectDisposed(c, hooks, 1);
            expect(hooks.mount).toHaveBeenCalledTimes(1);
            expect(init).not.toHaveBeenCalled();
        });

        it.each(['get', 'init'] as const)('keeps disposal terminal while server %s is pending', async hook => {
            let release!: () => void;
            let started!: () => void;
            const gate = new Promise<void>(resolve => { release = resolve; });
            const entered = new Promise<void>(resolve => { started = resolve; });
            const init = vi.fn();
            class Page extends Cossack {
                async get() { if (hook === 'get') { started(); await gate; } }
                async init() { init(); if (hook === 'init') { started(); await gate; } }
            }
            const c = new Page();
            (c as any).isServer = true;
            const hooks = observe(c);
            const pending = c.bootstrap({ context: {
                req: { url: 'http://localhost/', method: 'GET', path: '/' },
                res: { headers: new Headers() },
            } as any });
            await entered;
            c.destroy();
            release();
            await pending;
            await expectDisposed(c, hooks);
            expect(init).toHaveBeenCalledTimes(hook === 'init' ? 1 : 0);
        });
    });

    describe('@Task', () => {
        it('should execute tasks during bootstrap', async () => {
            await component.bootstrap();
            expect(component.taskRunCount).toBe(1);
        });

        it('should execute tasks during render', async () => {
            await component.bootstrap();
            component.taskRunCount = 0;

            component._render();
            expect(component.taskRunCount).toBe(1);
        });

        it('should execute tasks during performUpdate (client prop-driven re-render)', async () => {
            await component.bootstrap();
            component.taskRunCount = 0;

            (component as any).__changedProperties = new Map([['open', false]]);
            (component as any).__controllers = [];
            await (component as any).performUpdate();
            expect(component.taskRunCount).toBeGreaterThanOrEqual(1);
        });
    });

    describe('@ServerTask', () => {
        it('should NOT run on client (skipped by runTasks)', async () => {
            class ClientEnvComponent extends Cossack {
                public serverTaskRan = false;
                shouldUpdate() { return true; }
                @ServerTask()
                serverOnlyTask() { this.serverTaskRan = true; }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new ClientEnvComponent();
            await c.bootstrap();
            expect(c.serverTaskRan).toBe(false);
        });

        it('should run on server (when isServer is true)', async () => {
            class ServerEnvComponent extends Cossack {
                public serverTaskRan = false;
                shouldUpdate() { return true; }
                @ServerTask()
                serverOnlyTask() { this.serverTaskRan = true; }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new ServerEnvComponent();
            (c as any).isServer = true;
            await c.bootstrap({
                container: { innerHTML: '' },
                context: {
                    req: { url: '/', method: 'GET', headers: {}, path: '/' },
                    res: { headers: new Headers(), status: () => {} },
                },
            } as any);
            expect(c.serverTaskRan).toBe(true);
        });
    });

    describe('@ClientTask', () => {
        it('should run on client (when isServer is false)', async () => {
            class ClientTaskComponent extends Cossack {
                public clientTaskRan = false;
                shouldUpdate() { return true; }
                @ClientTask()
                clientOnlyTask() { this.clientTaskRan = true; }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new ClientTaskComponent();
            await c.bootstrap();
            expect(c.clientTaskRan).toBe(true);
        });

        it('should NOT run on server (skipped by runTasks)', async () => {
            class ServerEnvComponent extends Cossack {
                public clientTaskRan = false;
                shouldUpdate() { return true; }
                @ClientTask()
                clientOnlyTask() { this.clientTaskRan = true; }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new ServerEnvComponent();
            (c as any).isServer = true;
            await c.bootstrap({
                container: { innerHTML: '' },
                context: {
                    req: { url: '/', method: 'GET', headers: {}, path: '/' },
                    res: { headers: new Headers(), status: () => {} },
                },
            } as any);
            expect(c.clientTaskRan).toBe(false);
        });
    });

    describe('@Task({ track }) filtering', () => {
        it('runs a tracked task when a tracked dep changes', async () => {
            class TrackedComponent extends Cossack {
                @ClientState() a = 0;
                public runCount = 0;
                shouldUpdate() { return true; }
                @Task({ track: ['a'] })
                reactsToA() { this.runCount++; }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new TrackedComponent();
            await c.bootstrap();
            expect(c.runCount).toBe(1);
            c.runCount = 0;

            (c as any).__changedProperties = new Map([['a', 1]]);
            (c as any).__controllers = [];
            (c as any)._dirtyPaths = new Set(['a']);
            await (c as any).performUpdate();
            expect(c.runCount).toBe(1);
        });

        it('does NOT run a tracked task when a non-tracked dep changes', async () => {
            class TrackedComponent extends Cossack {
                @ClientState() a = 0;
                public runCount = 0;
                shouldUpdate() { return true; }
                @Task({ track: ['a'] })
                reactsToA() { this.runCount++; }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new TrackedComponent();
            await c.bootstrap();
            c.runCount = 0;

            (c as any).__changedProperties = new Map([['b', 2]]);
            (c as any).__controllers = [];
            (c as any)._dirtyPaths = new Set(['b']);
            await (c as any).performUpdate();
            expect(c.runCount).toBe(0);
        });

        it('runs a tracked task when a tracked NESTED store path changes', async () => {
            class NestedTrackComponent extends Cossack {
                @ClientState() store = {};
                public runCount = 0;
                shouldUpdate() { return true; }
                @Task({ track: ['store.user.zip'] })
                reactsToZip() { this.runCount++; }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new NestedTrackComponent();
            await c.bootstrap();
            c.runCount = 0;

            (c as any).__changedProperties = new Map([['store', {}]]);
            (c as any).__controllers = [];
            (c as any)._dirtyPaths = new Set(['store.user.name']);
            await (c as any).performUpdate();
            expect(c.runCount).toBe(0);

            (c as any).__changedProperties = new Map([['store', {}]]);
            (c as any)._dirtyPaths = new Set(['store.user.zip']);
            await (c as any).performUpdate();
            expect(c.runCount).toBe(1);
        });

        it('track on the whole store fires on ANY nested mutation (prefix-descendant)', async () => {
            class StoreTrackComponent extends Cossack {
                @ClientState() store = {};
                public runCount = 0;
                shouldUpdate() { return true; }
                @Task({ track: ['store'] })
                reactsToStore() { this.runCount++; }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new StoreTrackComponent();
            await c.bootstrap();
            c.runCount = 0;

            (c as any).__changedProperties = new Map([['store', {}]]);
            (c as any).__controllers = [];
            (c as any)._dirtyPaths = new Set(['store.user.address.zip']);
            await (c as any).performUpdate();
            expect(c.runCount).toBe(1);
        });

        it('an UNtracked task still runs on every change (legacy behavior)', async () => {
            class LegacyComponent extends Cossack {
                public runCount = 0;
                shouldUpdate() { return true; }
                @Task()
                alwaysRuns() { this.runCount++; }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new LegacyComponent();
            await c.bootstrap();
            c.runCount = 0;

            (c as any).__changedProperties = new Map([['anything', true]]);
            (c as any).__controllers = [];
            (c as any)._dirtyPaths = new Set(['anything']);
            await (c as any).performUpdate();
            expect(c.runCount).toBe(1);
        });

        it('preserves dirty paths when runTasks is re-entered (race guard)', async () => {
            class RaceComponent extends Cossack {
                @ClientState() a = 0;
                public runCount = 0;
                shouldUpdate() { return true; }
                @Task({ track: ['a'] })
                reactsToA() { this.runCount++; }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new RaceComponent();
            await c.bootstrap();
            c.runCount = 0;

            (c as any).isRunningTasks = true;
            (c as any).__changedProperties = new Map([['a', 1]]);
            (c as any).__controllers = [];
            (c as any)._dirtyPaths = new Set(['a']);
            await (c as any).performUpdate();
            expect([...(c as any)._dirtyPaths]).toContain('a');
        });
    });

    describe('@Task cleanup (React useEffect style)', () => {
        it('runs the previous cleanup before re-running a tracked task', async () => {
            const cleanups: string[] = [];
            class CleanupComponent extends Cossack {
                @ClientState() a = 0;
                public runCount = 0;
                shouldUpdate() { return true; }
                @Task({ track: ['a'] })
                reactsToA() {
                    this.runCount++;
                    const n = this.runCount;
                    return () => { cleanups.push(`cleanup-${n}`); };
                }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new CleanupComponent();
            await c.bootstrap();
            expect(cleanups).toEqual([]);

            (c as any).__changedProperties = new Map([['a', 1]]);
            (c as any).__controllers = [];
            (c as any)._dirtyPaths = new Set(['a']);
            await (c as any).performUpdate();
            expect(c.runCount).toBe(2);
            expect(cleanups).toEqual(['cleanup-1']);
        });

        it('runs cleanup on destroy()', async () => {
            const cleanups: string[] = [];
            class DestroyComponent extends Cossack {
                shouldUpdate() { return true; }
                @Task()
                withCleanup() {
                    return () => { cleanups.push('destroyed'); };
                }
                render() { return { strings: [''], values: [] } as any; }
            }
            const c = new DestroyComponent();
            await c.bootstrap();
            expect(cleanups).toEqual([]);
            c.destroy();
            expect(cleanups).toEqual(['destroyed']);
        });
    });

    describe('connectedCallback (child component mount)', () => {
        it('should fire onMount via connectedCallback for child components', () => {
            const child = new LifecycleComponent();
            (child as any).isServer = false;
            child.connectedCallback();
            expect((child as any).isMounted).toBe(true);
        });
    });

    describe('@VisibleTask', () => {
        it('should setup intersection observer on mount', async () => {
            const container = { innerHTML: '' };
            await component.bootstrap({ container: container as any });
            
            expect(global.IntersectionObserver).toHaveBeenCalled();
            expect(observerMock.observe).toHaveBeenCalledWith(container);
        });

        it('should setup intersection observer with selector', async () => {
            const mockElement = { id: 'target' };
            const container = {
                innerHTML: '',
                querySelectorAll: vi.fn().mockReturnValue([mockElement])
            };

            class SelectorComponent extends Cossack {
                @VisibleTask({ selector: '.my-target' })
                run() {}
            }
            const selComponent = new SelectorComponent();

            await selComponent.bootstrap({ container: container as any });

            expect(container.querySelectorAll).toHaveBeenCalledWith('.my-target');
            expect(global.IntersectionObserver).toHaveBeenCalled();
            expect(observerMock.observe).toHaveBeenCalledWith(mockElement);
        });

        it('should execute visible task when intersecting', async () => {
            const container = { innerHTML: '' };
            await component.bootstrap({ container: container as any });
            
            const entry: IntersectionObserverEntry = {
                isIntersecting: true,
                target: container as any,
                boundingClientRect: {} as any,
                intersectionRatio: 1,
                intersectionRect: {} as any,
                rootBounds: null,
                time: 0,
            };

            observerCallback([entry], observerMock);

            expect(component.visibleTaskRunCount).toBe(1);
            expect(observerMock.unobserve).toHaveBeenCalledWith(container);
        });

        it('should NOT execute visible task when NOT intersecting', async () => {
            const container = { innerHTML: '' };
            await component.bootstrap({ container: container as any });
            
            const entry: IntersectionObserverEntry = {
                isIntersecting: false,
                target: container as any,
                boundingClientRect: {} as any,
                intersectionRatio: 0,
                intersectionRect: {} as any,
                rootBounds: null,
                time: 0,
            };

            observerCallback([entry], observerMock);

            expect(component.visibleTaskRunCount).toBe(0);
            expect(observerMock.disconnect).not.toHaveBeenCalled();
            expect(observerMock.unobserve).not.toHaveBeenCalled();
        });
    });
});
