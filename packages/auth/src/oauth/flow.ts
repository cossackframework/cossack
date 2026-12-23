import type { Context } from 'hono';
import type { OAuthProviderConfig, OAuthProviderDefinition, TokenSet } from './types';
import { OAuthError, runOAuthStage } from './errors';

const RESERVED_AUTHORIZE_KEYS = new Set([
    'state',
    'response_type',
    'client_id',
    'redirect_uri',
    'scope',
    'code_challenge',
    'code_challenge_method',
]);

export function resolveRedirectUrl(redirectUrl: string, c: Context): string {
    try {
        // biome-ignore lint/correctness/useUnusedVariables: instanceof URL check
        // eslint-disable-next-line no-new
        new URL(redirectUrl);
        return redirectUrl;
    } catch {
    }
    const req = c.req.raw;
    const origin = new URL(req.url).origin;
    return new URL(redirectUrl, origin).toString();
}

export interface BuildAuthorizeUrlArgs {
    definition: OAuthProviderDefinition;
    config: OAuthProviderConfig;
    redirectUrl: string;
    state: string;
    codeChallenge?: string;
}

export function buildAuthorizeUrl(args: BuildAuthorizeUrlArgs): string {
    const { definition, config, redirectUrl, state, codeChallenge } = args;
    const url = new URL(definition.authorizeUrl);
    const separator = definition.scopeSeparator ?? ' ';
    const scopes = config.scopes ?? definition.scopes ?? [];

    const baseParams: Record<string, string> = {
        response_type: 'code',
        client_id: config.clientId,
        redirect_uri: redirectUrl,
        state,
    };
    if (codeChallenge) {
        baseParams.code_challenge = codeChallenge;
        baseParams.code_challenge_method = 'S256';
    }
    if (scopes.length > 0) {
        baseParams.scope = scopes.join(separator);
    }

    const extras = definition.authorizeParams?.(config) ?? {};
    for (const [key, value] of Object.entries(extras)) {
        if (RESERVED_AUTHORIZE_KEYS.has(key)) continue;
        baseParams[key] = value;
    }

    for (const [key, value] of Object.entries(baseParams)) {
        url.searchParams.set(key, value);
    }
    return url.toString();
}

export interface ExchangeCodeArgs {
    definition: OAuthProviderDefinition;
    config: OAuthProviderConfig;
    redirectUrl: string;
    code: string;
    codeVerifier?: string;
}

export async function exchangeCode(args: ExchangeCodeArgs): Promise<TokenSet> {
    return runOAuthStage('COSSACK_OAUTH_TOKEN_EXCHANGE_FAILED', async () => {
        const { definition, config, redirectUrl, code, codeVerifier } = args;

        const body: Record<string, string> = {
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUrl,
            client_id: config.clientId,
            client_secret: config.clientSecret,
        };
        if (codeVerifier) {
            body.code_verifier = codeVerifier;
        }
        const extras = definition.tokenParams?.(config) ?? {};
        for (const [key, value] of Object.entries(extras)) {
            body[key] = value;
        }

        const response = await fetch(definition.tokenUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                Accept: 'application/json',
            },
            body: new URLSearchParams(body).toString(),
        });

        if (!response.ok) {
            await response.body?.cancel().catch(() => {});
            throw new OAuthError('COSSACK_OAUTH_TOKEN_EXCHANGE_FAILED', response.status);
        }

        return parseTokenResponse(await response.text());
    });
}

export function parseTokenResponse(body: string): TokenSet {
    let parsed: Record<string, unknown>;
    try {
        parsed = JSON.parse(body) as Record<string, unknown>;
    } catch {
        const params = new URLSearchParams(body);
        parsed = Object.fromEntries(params.entries());
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new OAuthError('COSSACK_OAUTH_TOKEN_EXCHANGE_FAILED');
    }
    const accessToken = parsed.access_token;
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
        throw new OAuthError('COSSACK_OAUTH_TOKEN_EXCHANGE_FAILED');
    }

    return {
        accessToken,
        refreshToken: typeof parsed.refresh_token === 'string' ? parsed.refresh_token : undefined,
        expiresIn: coerceNumber(parsed.expires_in),
        tokenType: typeof parsed.token_type === 'string' ? parsed.token_type : undefined,
        scope: typeof parsed.scope === 'string' ? parsed.scope : undefined,
        idToken: typeof parsed.id_token === 'string' ? parsed.id_token : undefined,
    };
}

function coerceNumber(value: unknown): number | undefined {
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value === 'string' && /^\d+$/.test(value)) {
        const n = Number(value);
        return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
}

export interface FetchUserInfoArgs {
    definition: OAuthProviderDefinition;
    tokens: TokenSet;
}

export async function fetchUserInfo(args: FetchUserInfoArgs): Promise<{
    raw: Record<string, unknown>;
    user: import('./types').OAuthUser;
}> {
    return runOAuthStage('COSSACK_OAUTH_USER_INFO_FAILED', async () => {
        const { definition, tokens } = args;
        const url = new URL(definition.userInfoUrl);

        const extras = definition.userInfoParams?.() ?? {};
        for (const [key, value] of Object.entries(extras)) {
            url.searchParams.set(key, value);
        }

        const response = await fetch(url.toString(), {
            headers: {
                Authorization: `Bearer ${tokens.accessToken}`,
                Accept: 'application/json',
            },
        });

        if (!response.ok) {
            await response.body?.cancel().catch(() => {});
            throw new OAuthError('COSSACK_OAUTH_USER_INFO_FAILED', response.status);
        }

        const raw = (await response.json()) as Record<string, unknown>;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new OAuthError('COSSACK_OAUTH_USER_INFO_FAILED');
        const user = await definition.normalizeUser(raw, tokens);
        if (!user || typeof user.id !== 'string' || !user.id.trim()) throw new OAuthError('COSSACK_OAUTH_USER_INFO_FAILED');
        return { raw, user };
    });
}
