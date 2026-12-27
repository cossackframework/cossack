import { getRequestContext } from '@cossackframework/core';
import { MAIN_SITE } from '@cossackframework/cms/internal';
import { currentCms, networkFor, siteUrl, type CmsBindings } from './cms/index';
import { getCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { CmsNetwork, NetworkSite } from '@cossackframework/cms/server';

export async function siteName(): Promise<string> {
    try { return await currentCms().settings.get('general.siteTitle'); }
    catch { return config('app.name'); }
}

export async function siteLogo(): Promise<string> {
    try { return await currentCms().settings.get('general.logo') || '/logo.svg'; }
    catch { return '/logo.svg'; }
}

export async function siteHasLogo(): Promise<boolean> {
    try { return Boolean(await currentCms().settings.get('general.logo')); }
    catch { return false; }
}

export interface SignInBrand {
    name: string;
    logo: string;
    logoOnly: boolean;
    home: string;
    network: string;
    networkSignIn: { href: string; name: string } | null;
}

export async function signInBrand(): Promise<SignInBrand> {
    const own = async (networkSignIn: SignInBrand['networkSignIn'] = null) => ({ name: await siteName(), logo: await siteLogo(), logoOnly: await siteHasLogo(), home: '/', network: '', networkSignIn });
    const c = getRequestContext();
    if (!c) return own();
    try {
        const env = c.env as CmsBindings;
        const network = networkFor(env);
        if (c.get('site') && c.get('site').id !== MAIN_SITE) {
            return own(env.APP_URL ? { href: '/auth/tenant/start', name: (await network.settings()).name || await network.main.settings.get('general.siteTitle') } : null);
        }
        const site = await pendingSite(c, network);
        if (!site) return own();
        const settings = network.hostOf(site).settings;
        const home = siteUrl(env, site) ?? '/';
        const logo = await settings.get('general.logo');
        return {
            name: await settings.get('general.siteTitle') || site.name || home,
            logo: logo ? new URL(logo, home).toString() : '/logo.svg',
            logoOnly: Boolean(logo),
            home,
            network: (await network.settings()).name || await siteName(),
            networkSignIn: null,
        };
    } catch { return own(); }
}

async function pendingSite(c: Context, network: CmsNetwork): Promise<NetworkSite | null> {
    const host = new URLSearchParams(getCookie(c, 'tenant_return') ?? '').get('host');
    if (!host) return null;
    const found = await network.resolve(host).catch(() => null);
    return found?.kind === 'site' && found.site.id !== MAIN_SITE ? found.site : null;
}

export async function mainSiteName(): Promise<string> {
    const c = getRequestContext();
    try {
        const network = networkFor(c!.env as CmsBindings);
        return (await network.settings()).name || await network.main.settings.get('general.siteTitle') || 'the network';
    } catch { return 'the network'; }
}
