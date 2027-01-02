import 'reflect-metadata';
import { expect, it, vi } from 'vitest';
import { defineApi } from '../src/api';
import { Cossack, Page } from '@cossackframework/core';
import { html } from '@cossackframework/renderer';
const { source } = vi.hoisted(() => ({ source: { pages: {} as Record<string, unknown>, layouts: {} as Record<string, unknown>, loadings: {} } }));
vi.mock('virtual:cossack-pages', () => ({ default: source }));
vi.mock('virtual:cossack-config', () => ({ requirements: {}, environment: null, default: { app: ({ env }: any) => ({ name: env('APP_NAME') }) } }));
import '../src/config-globals';
import { AppDurableObject } from '../src/DurableObject';

class GeneratedPage extends Cossack {}
class GeneratedLayout extends Cossack {}
class NamedHelper extends Cossack {}
source.pages['/src/pages/(app)/rooms/[id]/index.ts'] = { AHelper: NamedHelper, default: GeneratedPage };
source.pages['/src/pages/api/count.ts'] = { GET: defineApi({ handler: () => new Response('count') }) };
source.pages['/src/pages/api/class.ts'] = { default: class OrdinaryHandler {} };
source.pages['/src/pages/missing/index.ts'] = { NamedHelper };
source.layouts['/src/pages/(app)/layout.ts'] = { AHelper: NamedHelper, default: GeneratedLayout };

it('resolves generated page and layout socket targets through the compiler registry', async () => {
    const object = Object.create(AppDurableObject.prototype) as AppDurableObject;
    expect([...await object.getComponentRegistry()]).toEqual([
        ['/src/pages/(app)/rooms/[id]/index.ts', GeneratedPage],
        ['/src/pages/(app)/layout.ts', GeneratedLayout],
    ]);
});

it('gives a component that it restores without a request the settings of the application', async () => {
    const seen: unknown[] = [];
    @Page({ transport: 'websocket', stateful: true })
    class Room extends Cossack {
        render() { seen.push(config('app.name'), binding<{ id: number }>('DB').id); return html``; }
    }
    source.pages['/src/pages/room/index.ts'] = { default: Room };
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
    const stored = new Map<string, unknown>([['stateful', true], ['componentPath', '/src/pages/room/index.ts'], ['url', '/room']]);
    const storage = { get: async (key: string | string[]) => typeof key === 'string' ? stored.get(key) : stored, put: async () => {}, delete: async () => {} };
    const object = new AppDurableObject({ storage, setWebSocketAutoResponse() {}, getWebSockets: () => [] } as any, { APP_NAME: 'Rooms', DB: { id: 7 } });
    expect((await object.handleStateRequest(new Request('https://object.test/state'))).status).toBe(200);
    expect(seen).toEqual(['Rooms', 7]);
    vi.unstubAllGlobals();
});
