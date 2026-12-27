/** `./index` is a stub in the browser. Call these helpers only from `init()` and `post()`. */
import type { Context } from 'hono';
import { type CmsHost, type CmsNetwork, type NetworkSite } from '@cossackframework/cms/server';
import { MAIN_SITE } from '@cossackframework/cms/server/internal';
import { networkFor, siteUrl, type CmsBindings } from './index';

export function network(c: Context): CmsNetwork {
    return networkFor(c.env as CmsBindings);
}

export async function siteNames(c: Context, ids: Iterable<string>): Promise<Map<string, string>> {
    const net = network(c);
    const names = new Map<string, string>();
    for (const id of new Set(ids)) {
        names.set(id, id === MAIN_SITE ? (await net.main.settings.get('general.siteTitle').catch(() => '')) || __('Main site') : (await net.sites.get(id))?.name ?? id);
    }
    return names;
}

export async function siteIconUrl(c: Context, host: CmsHost, site: Pick<NetworkSite, 'host'>): Promise<string> {
    const icon = await host.settings.get('general.favicon').catch(() => '');
    if (!icon || /^https?:\/\//.test(icon)) return icon;
    return `${siteLinks(c, site).home.replace(/\/$/, '')}${icon}`;
}

export function siteLinks(c: Context, site: Pick<NetworkSite, 'host'>): { home: string; dashboard: string } {
    const home = (siteUrl(c.env as CmsBindings, site) ?? '').replace(/\/$/, '');
    return { home: home || '/', dashboard: `${home}/dashboard` };
}
