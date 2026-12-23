import { WorkerEntrypoint } from 'cloudflare:workers';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createIsolateRuntime, type CurrentCall } from './isolate-core';
import type { IsolateBridge, IsolateCall, IsolateEntrypoint } from './isolation';
import type { CmsPluginManifest } from './manifest';

export default function isolate(plugin: Readonly<Record<string, unknown>>, manifest: CmsPluginManifest) {
    const runtime = createIsolateRuntime(plugin, manifest, new AsyncLocalStorage<CurrentCall>());
    return class PluginIsolate extends WorkerEntrypoint implements IsolateEntrypoint {
        run(call: IsolateCall, bridge: IsolateBridge): Promise<unknown> {
            return runtime.run(call, bridge);
        }
    };
}
