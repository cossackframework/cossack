import type { IconEntry } from '@cossackframework/solar-icons/types';

export type AuthMethod = 'credentials' | 'magic-link' | 'oauth';
export type OAuthProviderName = 'github' | 'google' | 'gitlab' | 'facebook' | 'microsoft';
export type DashboardModuleName = 'users' | 'sessions' | 'settings' | 'roles';

/** The type of `dashboard` in `src/dashboard.config.ts`. Pages of a disabled feature answer 404. */
export interface DashboardConfig {
    /** Default: `['credentials', 'magic-link']`. A link needs an email sender and APP_URL. */
    authMethods?: AuthMethod[];
    /** Each provider reads `<PROVIDER>_CLIENT_ID` and `<PROVIDER>_CLIENT_SECRET`. */
    oauth?: OAuthProviderName[];
    /** Default: every module. */
    modules?: DashboardModuleName[];
    /** Default: true. With false, `/dashboard` answers 404. */
    dashboard?: boolean;
    /** Default: `/dashboard`, or `/` without a dashboard. `AUTH_REDIRECT_AFTER_LOGIN` replaces it. */
    redirectAfterLogin?: string;
    navigation?: DashboardNavigationItem[];
    registration?: {
        /** Default: true. */
        open?: boolean;
        /** Default: false. Needs an email sender and APP_URL. */
        verifyEmail?: boolean;
        /** Default: false. An administrator approves accounts under Users → Registrations. */
        approve?: boolean;
        /** The ID or name of a role. Default: none. */
        defaultRole?: string;
    };
    /** Organizations with their own database, members and roles. See docs/tenants.md. */
    tenants?: {
        /** Default: false. */
        enabled?: boolean;
        /** `host` (default): each tenant has its own sign-in. `shared`: people sign in once on the main host. */
        signIn?: 'host' | 'shared';
        /** Default: true. A tenant's domain works only after it answers for this application. */
        verifyDomains?: boolean;
    };
    security?: {
        /** Default: false. Users need an authenticator app or a passkey. */
        requireTwoFactor?: boolean;
        /** The names or IDs of the roles. Default: every user. */
        twoFactorRoles?: string[];
    };
}

/** Only a link. The project makes the page itself. */
export interface DashboardNavigationItem {
    id: string;
    label: string;
    href: string;
    icon?: IconEntry;
    /** Default: `authenticated`. This does not protect the page, so guard the page as well. */
    authorization?: 'authenticated' | 'admin' | { permission: string };
    /** Default: `navigation`. */
    placement?: 'navigation' | 'account';
    children?: { label: string; href: string }[];
    /** The ID of the module or item whose group lists this link. */
    parent?: string;
    /** Highlights the link on every page under this path. */
    activeFor?: string;
}
