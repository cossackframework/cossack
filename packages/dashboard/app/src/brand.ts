import { currentTenant, mainHost, sharedSignIn } from './tenants';

/** The CMS replaces this module. */

export async function siteName(): Promise<string> {
    return config('app.name');
}

export async function siteLogo(): Promise<string> {
    return '/logo.svg';
}

export async function siteHasLogo(): Promise<boolean> {
    return false;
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
    const tenant = currentTenant();
    const network = tenant && sharedSignIn ? mainHost() : '';
    return { name: tenant?.name ?? await siteName(), logo: await siteLogo(), logoOnly: await siteHasLogo(), home: '/', network: '',
        networkSignIn: network ? { href: '/auth/tenant/start', name: network } : null };
}

export async function mainSiteName(): Promise<string> {
    return mainHost() || await siteName();
}
