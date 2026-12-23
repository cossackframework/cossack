import type { OAuthProviderDefinition, OAuthUser, TokenSet } from './types';

export function defineOAuthProvider(definition: OAuthProviderDefinition): OAuthProviderDefinition {
    return definition;
}

/** Does not verify the signature. Use it only for tokens that come directly from the provider. */
export function decodeJwtPayload(jwt: string): Record<string, unknown> {
    try {
        const parts = jwt.split('.');
        if (parts.length < 2) return {};
        const binary = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
        const json = new TextDecoder('utf-8', { fatal: true }).decode(
            Uint8Array.from(binary, char => char.charCodeAt(0)),
        );
        return JSON.parse(json) as Record<string, unknown>;
    } catch {
        return {};
    }
}

export interface FieldMap {
    id?: string;
    nickname?: string;
    name?: string;
    email?: string;
    avatar?: string;
}

export function createNormalizer(
    fieldMap: FieldMap,
): (raw: Record<string, unknown>, _tokens: TokenSet) => OAuthUser {
    return (raw: Record<string, unknown>) => ({
        id: String(raw[fieldMap.id ?? 'id'] ?? ''),
        nickname: pickString(raw, fieldMap.nickname ?? 'nickname'),
        name: pickString(raw, fieldMap.name ?? 'name'),
        email: pickOptionalString(raw, fieldMap.email ?? 'email'),
        avatar: pickString(raw, fieldMap.avatar ?? 'avatar'),
        raw,
    });
}

function pickString(raw: Record<string, unknown>, key: string): string | undefined {
    const value = raw[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function pickOptionalString(
    raw: Record<string, unknown>,
    key: string,
): string | null | undefined {
    const value = raw[key];
    if (value === null) return null;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
