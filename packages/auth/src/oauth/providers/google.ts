import type {
    OAuthProviderConfig,
    OAuthProviderDefinition,
    OAuthUser,
    TokenSet,
    GoogleProviderOptions,
} from '../types';
import { createNormalizer, decodeJwtPayload } from '../provider';
import { OAuthError } from '../errors';

export type { GoogleProviderOptions };

function optionsOf(config: OAuthProviderConfig<GoogleProviderOptions>): GoogleProviderOptions {
    return config.provider ?? {};
}

export function createGoogleProvider(
    opts: GoogleProviderOptions = {},
): OAuthProviderDefinition {
    const issuerRoot = opts.issuer ?? 'https://accounts.google.com';
    const fallback = createNormalizer({
        id: 'sub',
        name: 'name',
        email: 'email',
        avatar: 'picture',
    });

    return {
        id: 'google',
        authorizeUrl: `${issuerRoot}/o/oauth2/v2/auth`,
        tokenUrl: 'https://oauth2.googleapis.com/token',
        userInfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
        scopes: ['openid', 'email', 'profile'],
        authorizeParams: (config) => {
            const params: Record<string, string> = {};
            const o = optionsOf(config as OAuthProviderConfig<GoogleProviderOptions>);
            if (o.hostedDomain) params.hd = o.hostedDomain;
            if (o.offlineAccess) {
                params.access_type = 'offline';
                params.prompt = 'consent';
            }
            return params;
        },
        normalizeUser: (raw, tokens: TokenSet): OAuthUser => {
            const claims = tokens.idToken ? decodeJwtPayload(tokens.idToken) : {};
            const merged: Record<string, unknown> = { ...raw, ...claims };
            if (typeof claims.sub === 'string') merged.id = claims.sub;
            // The user can remove `hd` from the authorize URL, so only the returned claim proves membership.
            if (opts.hostedDomain !== undefined &&
                (merged.hd !== opts.hostedDomain || merged.email_verified !== true)) {
                throw new OAuthError('COSSACK_OAUTH_USER_INFO_FAILED');
            }
            const emailVerified = merged.email_verified === true;
            if (!emailVerified) merged.email = null;
            const user = fallback(merged, tokens);
            return { ...user, emailVerified: emailVerified && typeof user.email === 'string' };
        },
    };
}
