import { getRequestContext } from '@cossackframework/core';
import { settingRoles, type SiteSettings } from '@cossackframework/cms';
import type { DashboardNavigationItem } from './dashboard/types';

function providers(): string[] {
    const cms = getRequestContext()?.get('cms' as never) as { oauth?: readonly string[] } | undefined;
    return cms?.oauth ? [...cms.oauth] : [];
}

function settings(): Partial<SiteSettings> {
    return (getRequestContext()?.get('cms.settings' as never) as Partial<SiteSettings> | undefined) ?? {};
}

export const authOptions = {
    get authMethods(): ('credentials' | 'magic-link' | 'oauth')[] { return providers().length ? ['credentials', 'magic-link', 'oauth'] : ['credentials', 'magic-link']; },
    get oauth(): string[] { return providers(); },
    modules: ['users', 'sessions', 'settings', 'roles'],
    dashboard: true,
    redirectAfterLogin: '/dashboard',
    navigation: [] as DashboardNavigationItem[],
    get registration() {
        const site = settings();
        return { open: site['general.usersCanRegister'] === true, verifyEmail: site['general.verifyEmail'] !== false, approve: site['general.approveRegistrations'] === true, defaultRole: site['general.defaultRole'] ?? '' };
    },
    get security() {
        const site = settings();
        return { requireTwoFactor: site['general.requireTwoFactor'] === true, twoFactorRoles: settingRoles(site['general.twoFactorRoles']) };
    },
    tenants: { enabled: true, signIn: 'shared' as 'host' | 'shared', verifyDomains: true },
    tokenPrefix: 'cms',
    accountLabels: {
        shared: 'Network account',
        sharedNotice: 'A network account: its name, email, password and sign-in methods change on the network, by the person or a network admin. This site manages its roles.',
    },
    setupCodeVariable: 'CMS_SETUP_CODE',
    recoveryCodeVariable: 'CMS_RECOVERY_CODE',
};
