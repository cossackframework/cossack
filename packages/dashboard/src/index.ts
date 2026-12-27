import type { Schema } from '@cossackframework/core';
import type { BaseEntity, ColumnKey, EntityShape, EntityTarget, RelationKey } from '@cossackframework/database';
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
    /** Screens for your models, from `defineResource()`. */
    resources?: DashboardResource[];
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

export type ResourceFieldType = 'text' | 'textarea' | 'email' | 'url' | 'number' | 'boolean' | 'date' | 'datetime' | 'select' | 'json' | 'relation';

export interface ResourceField {
    /** Default: the property name, such as `Unit price` for `unitPrice`. */
    label?: string;
    /** A line under the control. */
    hint?: string;
    /** Default: from the column. */
    type?: ResourceFieldType;
    /** Default: true if the column is not nullable and has no default. */
    required?: boolean;
    /** Shows the value in the form without a way to change it. */
    readOnly?: boolean;
    /** The choices of a `select`. Default: the values of an enum column. */
    options?: readonly (string | { value: string; label: string })[];
    /** Checks the value after the type of the column, for example `input.string({ pattern })`. */
    schema?: Schema<any, any>;
}

/** A column, or a many-to-one relation. */
export type ResourceKey<T> = ColumnKey<T> | RelationKey<T>;
type Person = { id: string; email: string; roles: readonly { id?: string; name: string; permissions: readonly string[] }[] };
/** `true`, `false`, or a function of the signed-in user. */
export type ResourceRule = boolean | ((user: Person) => boolean);

export interface ResourceOptions<T> {
    /** The address, `/dashboard/<name>`, and the start of the permissions. Default: the table name, such as `blog-posts`. */
    name?: string;
    /** The title of the list and the menu item. Default: from `name`. */
    label?: string;
    /** One row, such as `Post`. Default: the name of the model. */
    singular?: string;
    icon?: IconEntry;
    /** The columns of the list. Default: the first five. */
    columns?: readonly ResourceKey<T>[];
    /** The fields of the form, in order. Default: every column and many-to-one relation that people can change. */
    form?: readonly ResourceKey<T>[];
    /** The columns that the search reads. Default: the title column. `[]` removes the search. */
    search?: readonly ColumnKey<T>[];
    /** Menus above the list, for enum and boolean columns and many-to-one relations. */
    filters?: readonly ResourceKey<T>[];
    /** Default: the newest row first. */
    order?: { [K in ColumnKey<T>]?: 'asc' | 'desc' };
    /** The column that names a row. Default: `name`, `title`, `label`, `email`, `slug`, or the primary key. */
    title?: ColumnKey<T>;
    /** Labels, hints and checks by column. */
    fields?: { [K in ResourceKey<T>]?: ResourceField };
    /** Replaces the permissions `<name>:read`, `:create`, `:update` and `:delete`. */
    can?: { read?: ResourceRule; create?: ResourceRule; update?: ResourceRule; delete?: ResourceRule };
    /** Only the rows with these values are visible, and a new row gets them, such as `user => ({ ownerId: user.id })`. */
    only?: (user: Person) => Partial<EntityShape<T>>;
}

export interface DashboardResource extends ResourceOptions<any> {
    model: EntityTarget<any>;
}

/** List, create, edit and delete the rows of a model in the dashboard. */
export function defineResource<T extends BaseEntity>(model: EntityTarget<T>, options: ResourceOptions<T> = {}): DashboardResource {
    return { ...options, model } as DashboardResource;
}
