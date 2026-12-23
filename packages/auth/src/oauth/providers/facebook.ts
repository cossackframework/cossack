import type { OAuthProviderDefinition, OAuthUser, TokenSet } from '../types';
import { createNormalizer } from '../provider';

const baseNormalize = createNormalizer({
    id: 'id',
    name: 'name',
    email: 'email',
});

function normalizeFacebook(raw: Record<string, unknown>, tokens: TokenSet): OAuthUser {
    const base = baseNormalize(raw, tokens);
    const picture = raw.picture as { data?: { url?: string } } | undefined;
    const avatar = picture?.data?.url;
    return { ...base, avatar, raw };
}

export const facebookProvider: OAuthProviderDefinition = {
    id: 'facebook',
    authorizeUrl: 'https://www.facebook.com/v19.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v19.0/oauth/access_token',
    userInfoUrl: 'https://graph.facebook.com/v19.0/me',
    scopes: ['email', 'public_profile'],
    userInfoParams: () => ({
        fields: 'id,name,email,picture.width(320).height(320)',
    }),
    normalizeUser: normalizeFacebook,
};
