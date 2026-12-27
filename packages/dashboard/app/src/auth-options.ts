// The CMS replaces this module.
import type { DashboardConfig } from '@cossackframework/dashboard';
import { dashboard } from '@/dashboard.config';

const showsDashboard = dashboard.dashboard !== false;

export const authOptions: Required<Omit<DashboardConfig, 'security' | 'registration' | 'tenants'>> & {
    tenants: Required<NonNullable<DashboardConfig['tenants']>>;
    registration: Required<NonNullable<DashboardConfig['registration']>>;
    security: Required<NonNullable<DashboardConfig['security']>>;
    tokenPrefix: string;
    accountLabels: { shared: string; sharedNotice: string };
    setupCodeVariable: string;
    recoveryCodeVariable: string;
} = {
    authMethods: dashboard.authMethods ?? ['credentials', 'magic-link'],
    oauth: dashboard.oauth ?? [],
    modules: dashboard.modules ?? ['users', 'sessions', 'settings', 'roles'],
    dashboard: showsDashboard,
    redirectAfterLogin: dashboard.redirectAfterLogin ?? (showsDashboard ? '/dashboard' : '/'),
    navigation: dashboard.navigation ?? [],
    resources: dashboard.resources ?? [],
    registration: {
        open: dashboard.registration?.open !== false,
        verifyEmail: dashboard.registration?.verifyEmail === true,
        approve: dashboard.registration?.approve === true,
        defaultRole: dashboard.registration?.defaultRole ?? '',
    },
    tenants: {
        enabled: dashboard.tenants?.enabled === true,
        signIn: dashboard.tenants?.signIn === 'shared' ? 'shared' : 'host',
        verifyDomains: dashboard.tenants?.verifyDomains !== false,
    },
    tokenPrefix: 'app',
    accountLabels: {
        shared: 'Shared account',
        sharedNotice: 'This account is shared with other tenants: only its owner changes the profile, password and sign-in methods. This tenant chooses its roles.',
    },
    setupCodeVariable: 'SETUP_CODE',
    recoveryCodeVariable: 'RECOVERY_CODE',
    security: {
        requireTwoFactor: dashboard.security?.requireTwoFactor === true,
        twoFactorRoles: dashboard.security?.twoFactorRoles ?? [],
    },
};
