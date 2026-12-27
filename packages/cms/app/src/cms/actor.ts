import { type Principal } from '@cossackframework/cms';
import { NETWORK_ADMIN } from '@cossackframework/cms/internal';
import type { PublicUser } from '#app/auth';

export function userOfPrincipal(principal: Extract<Principal, { kind: 'user' }>): PublicUser {
    return { id: principal.id, email: '', name: '', avatar: null, meta: null,
        roles: [{ id: 'principal', name: 'principal', permissions: [...principal.permissions] }],
        ...(principal.roles.includes(NETWORK_ADMIN) ? { networkAdmin: true } : {}) };
}
