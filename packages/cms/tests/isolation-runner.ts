import { AsyncLocalStorage } from 'node:async_hooks';
import { createIsolateRuntime, type CurrentCall, type IsolateRuntime } from '../src/isolate-core';
import type { CmsPluginManifest } from '../src/manifest';
import type { CmsHost } from '../src/server/host';
import type { BridgeProps, IsolatedWork, PluginRunner } from '../src/server/isolation';
import type { IsolateCall } from '../src/isolation';

const copy = <T>(value: T): T => value instanceof Request || value instanceof Response ? value : structuredClone(value);

export function isolatedRegistration(manifest: CmsPluginManifest) {
    return { name: manifest.name, version: manifest.version, manifest, module: null, isolation: { mode: 'isolated' as const, code: `/* ${manifest.name} in process */`, hash: `${manifest.name}-test-hash` } };
}

export function inProcessRunner(plugins: Record<string, { readonly module: Readonly<Record<string, unknown>>; readonly manifest: CmsPluginManifest }>, hostFor: (site: string) => CmsHost) {
    const runtimes = new Map<string, IsolateRuntime>();
    const calls: { plugin: string; call: IsolateCall; props: BridgeProps; work: IsolatedWork }[] = [];
    const runner: PluginRunner = {
        async run(plugin, call, props, work) {
            calls.push({ plugin: plugin.name, call, props, work });
            const entry = plugins[plugin.name];
            if (!entry) throw new Error(`No module for ${plugin.name}.`);
            let runtime = runtimes.get(plugin.name);
            if (!runtime) { runtime = createIsolateRuntime(entry.module, entry.manifest, new AsyncLocalStorage<CurrentCall>()); runtimes.set(plugin.name, runtime); }
            const bridge = {
                async call(member: string, args: readonly unknown[]) {
                    if (Date.now() > props.deadline) throw Object.assign(new Error(`This call to plugin ${props.plugin} has ended.`), { code: 'CMS_UNAVAILABLE' });
                    return copy(await hostFor(props.site).plugins.isolatedCall(props.plugin, member, args.map(copy), copy(props.principals)));
                },
            };
            return copy(await runtime.run(copy(call), bridge as never));
        },
    };
    return { runner, calls };
}
