import type {
    OAuthProviderConfig,
    OAuthProviderDefinition,
    OAuthUser,
    TokenSet,
    MicrosoftProviderOptions,
} from '../types';
import { createNormalizer, decodeJwtPayload } from '../provider';

export type { MicrosoftProviderOptions };

function optionsOf(config: OAuthProviderConfig<MicrosoftProviderOptions>): MicrosoftProviderOptions {
    return config.provider ?? {};
}

export function createMicrosoftProvider(
    opts: MicrosoftProviderOptions = {},
): OAuthProviderDefinition {
    const tenant = opts.tenant ?? 'common';
    const authority = `https://login.microsoftonline.com/${tenant}`;
    const fallback = createNormalizer({
        id: 'id',
        name: 'displayName',
        email: 'mail',
        avatar: 'thumbnailPhoto',
    });

    return {
        id: 'microsoft',
        authorizeUrl: `${authority}/oauth2/v2.0/authorize`,
        tokenUrl: `${authority}/oauth2/v2.0/token`,
        userInfoUrl: 'https://graph.microsoft.com/oidc/userinfo',
        scopes: ['openid', 'email', 'profile', 'User.Read'],
        normalizeUser: (raw, tokens: TokenSet): OAuthUser => {
            const claims = tokens.idToken ? decodeJwtPayload(tokens.idToken) : {};
            // `preferred_username` is a UPN and an admin can edit Graph `mail`, so neither proves ownership.
            const merged: Record<string, unknown> = {
                ...raw,
                ...claims,
                mail: claims.email ?? raw.email ?? null,
                displayName: claims.name ?? raw.displayName,
                id: claims.oid ?? claims.sub ?? raw.id,
            };
            const user = fallback(merged, tokens);
            // Microsoft sends `xms_edov` only when the app registration enables this optional claim.
            return { ...user, emailVerified: !!user.email && claims.xms_edov === true };
        },
    };
}
