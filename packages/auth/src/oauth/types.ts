import type { Context } from 'hono';

export interface OAuthUser {
    id: string;
    nickname?: string;
    name?: string;
    email?: string | null;
    /** Check this before you link an account by email. */
    emailVerified?: boolean;
    avatar?: string;
    raw: Record<string, unknown>;
}

export interface TokenSet {
    accessToken: string;
    refreshToken?: string;
    expiresIn?: number;
    tokenType?: string;
    scope?: string;
    idToken?: string;
}

/** A relative `redirectUrl` resolves against the origin of the request. */
export interface OAuthProviderConfig<TProviderOpts = Record<string, unknown>> {
    clientId: string;
    clientSecret: string;
    redirectUrl: string;
    scopes?: string[];
    provider?: TProviderOpts;
}

export interface GoogleProviderOptions {
    /** Google Workspace domain. Sign-in fails for accounts outside it. */
    hostedDomain?: string;
    /** Request a refresh token. Google then asks for consent on every sign-in. */
    offlineAccess?: boolean;
    issuer?: string;
}

export interface GitLabProviderOptions {
    baseUrl?: string;
}

export interface MicrosoftProviderOptions {
    /** `common` (default), `organizations`, `consumers`, or a tenant ID or domain. */
    tenant?: string;
}

export interface OAuthProviderDefinition {
    id: string;
    authorizeUrl: string;
    tokenUrl: string;
    userInfoUrl: string;
    scopes: string[];
    scopeSeparator?: string;
    normalizeUser: (raw: Record<string, unknown>, tokens: TokenSet) => OAuthUser | Promise<OAuthUser>;
    /** Extra query parameters. `state`, `response_type` and `code_challenge*` are ignored. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    authorizeParams?: (config: OAuthProviderConfig<any>) => Record<string, string>;
    /** Extra token request fields. They replace the standard fields of the same name. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tokenParams?: (config: OAuthProviderConfig<any>) => Record<string, string>;
    userInfoParams?: () => Record<string, string>;
}

/** Return a `Response` to answer the request, or nothing to use the success redirect. */
export type OAuthUserCallback = (
    user: OAuthUser,
    tokens: TokenSet,
    c: Context,
) => Promise<Response | void> | Response | void;

export type OAuthErrorCallback = (
    err: import('./errors').OAuthError,
    c: Context,
) => Promise<Response | void> | Response | void;

export interface OAuthCookieOptions {
    name?: string;
    /** Seconds. Default: 600. */
    maxAge?: number;
    secure?: boolean;
    sameSite?: 'lax' | 'strict' | 'none';
    path?: string;
}

export interface OAuthStateRecord {
    readonly key: string;
    readonly provider: string;
    readonly createdAt: number;
    readonly expiresAt: number;
}

export interface OAuthStateStore {
    create(record: OAuthStateRecord, context: Context): Promise<void>;
    /** Delete the unexpired record atomically. Return true to one caller only. */
    consume(key: string, provider: string, now: number, context: Context): Promise<boolean>;
}

interface OAuthConfigOptions {
    /** Signs the state. At least 16 characters. Use a function when the secret is in `c.env`. */
    secret: string | ((c: Context) => string | Promise<string>);
    providers: {
        github?: OAuthProviderConfig<Record<string, never>>;
        google?: OAuthProviderConfig<GoogleProviderOptions>;
        gitlab?: OAuthProviderConfig<GitLabProviderOptions>;
        facebook?: OAuthProviderConfig<Record<string, never>>;
        microsoft?: OAuthProviderConfig<MicrosoftProviderOptions>;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        [key: string]: OAuthProviderConfig<any> | undefined;
    };
    customProviders?: Record<string, OAuthProviderDefinition>;
    cookie?: OAuthCookieOptions;
}

export type CreateOAuthConfig = OAuthConfigOptions & (
    { stateless?: false; stateStore: OAuthStateStore } |
    { stateless: true; stateStore?: never }
);
