import type { AccessRule, MemberRule } from './resource';

export type Principal =
    | { readonly kind: 'anonymous' }
    | { readonly kind: 'user'; readonly id: string; readonly roles: readonly string[]; readonly permissions: readonly string[] }
    | { readonly kind: 'system'; readonly reason: string };

export const ANONYMOUS: Principal = Object.freeze({ kind: 'anonymous' });

export function systemPrincipal(reason: string): Principal {
    return Object.freeze({ kind: 'system', reason });
}

export function userPrincipal(id: string, roles: readonly string[], permissions: readonly string[]): Principal {
    return Object.freeze({ kind: 'user', id, roles: Object.freeze([...roles]), permissions: Object.freeze([...new Set(permissions)].sort()) });
}

export const PERMISSIONS = Object.freeze({
    all: '*',
    dashboard: 'cms:dashboard',
    manageUsers: 'cms:users',
    manageSchema: 'cms:schema',
    managePlugins: 'cms:plugins',
    manageSettings: 'cms:settings',
    manageCollections: 'cms:collections',
    manageTerms: 'cms:terms',
    manageMedia: 'cms:media',
    upload: 'cms:upload',
    manageAppearance: 'cms:appearance',
    manageRoles: 'cms:roles',
    moderateComments: 'cms:comments',
    manageRedirects: 'cms:redirects',
    manageUpdates: 'cms:updates',
    manageWebhooks: 'cms:webhooks',
    manageSubmissions: 'cms:submissions',
    /** This HTML runs on the site as it is. Grant it only to people you trust like administrators. */
    unfilteredHtml: 'cms:html',
});

/** Held by an account, not given by a site. It has full access to every site of the network. */
export const NETWORK_ADMIN = 'network_admin';

export const MAIN_SITE = 'main';

export function isNetworkAdmin(principal: Principal): boolean {
    return principal.kind === 'user' && principal.roles.includes(NETWORK_ADMIN);
}

export const DEFAULT_ROLES = Object.freeze([
    { id: 'admin', name: 'Administrator', permissions: ['*'] },
    { id: 'editor', name: 'Editor', permissions: ['cms:dashboard', 'cms:terms', 'cms:media', 'cms:upload', 'cms:comments', 'cms:submissions', 'cms/*', 'app/*'] },
    { id: 'author', name: 'Author', permissions: ['cms:dashboard', 'cms:upload', 'cms/posts:create'] },
    { id: 'subscriber', name: 'Subscriber', permissions: [] },
] as const);

/** `cms/*` matches every permission under `cms/`. `cms/posts:*` matches every action on posts. */
export function permissionMatches(pattern: string, permission: string): boolean {
    if (pattern === '*' || pattern === permission) return true;
    return pattern.endsWith('*') && permission.startsWith(pattern.slice(0, -1));
}

export function hasPermission(principal: Principal, permission: string): boolean {
    if (principal.kind === 'system') return true;
    if (principal.kind !== 'user') return false;
    return principal.permissions.some(pattern => permissionMatches(pattern, permission));
}

export function holdsAll(principal: Principal, permissions: readonly string[]): boolean {
    return permissions.every(permission => hasPermission(principal, permission));
}

export interface RecordScope {
    readonly owner: boolean;
    readonly where: readonly { readonly [field: string]: string | number | boolean }[];
    readonly members: readonly MemberRule[];
}

/** `owner` means some records only. The host enforces this with a query condition. */
export function evaluateRule(rule: AccessRule, principal: Principal): 'allow' | 'owner' | 'deny' {
    const scope = ruleScope(rule, principal);
    return scope === 'allow' || scope === 'deny' ? scope : 'owner';
}

export function ruleScope(rule: AccessRule, principal: Principal): 'allow' | 'deny' | RecordScope {
    if (principal.kind === 'system') return 'allow';
    if (rule === 'public') return 'allow';
    if (rule === 'none') return 'deny';
    if (rule === 'authenticated') return principal.kind === 'user' ? 'allow' : 'deny';
    if (rule === 'owner') return principal.kind === 'user' ? { owner: true, where: [], members: [] } : 'deny';
    if ('permission' in rule) return hasPermission(principal, rule.permission) ? 'allow' : 'deny';
    if ('where' in rule) return { owner: false, where: [rule.where], members: [] };
    if ('memberOf' in rule) return principal.kind === 'user' ? { owner: false, where: [], members: [rule.memberOf] } : 'deny';
    let owner = false;
    const where: RecordScope['where'][number][] = [];
    const members: MemberRule[] = [];
    for (const entry of rule.any) {
        const outcome = ruleScope(entry, principal);
        if (outcome === 'allow') return 'allow';
        if (outcome === 'deny') continue;
        owner ||= outcome.owner;
        where.push(...outcome.where);
        members.push(...outcome.members);
    }
    return owner || where.length || members.length ? { owner, where, members } : 'deny';
}

export function principalId(principal: Principal): string {
    return principal.kind === 'user' ? principal.id : principal.kind === 'system' ? `system:${principal.reason}` : 'anonymous';
}
