import type { Context } from 'hono';
import { networkFor } from './index';
import { runNetworkMaintenance } from './maintenance';
import { pluginRouteActive } from './middleware';

export const cmsAppOptions: { isPluginActive(plugin: string, c: Context): Promise<boolean> } = { isPluginActive: pluginRouteActive };

export function cmsScheduled(env: unknown, ctx: { waitUntil(work: Promise<unknown>): void }): void {
    ctx.waitUntil(runNetworkMaintenance(networkFor(env as never), { warm: true }));
}

export function startCmsMaintenance(env: unknown): void {
    const maintenance = setInterval(() => {
        runNetworkMaintenance(networkFor(env as never)).catch(error => console.error('[cms] maintenance failed', error));
    }, 60_000);
    maintenance.unref();
}
