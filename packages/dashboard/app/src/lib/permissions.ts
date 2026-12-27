// Not in `src/config/`, because the config loader needs a factory as the default export of each file.

export const PERMISSIONS = [
    'user:read',
    'user:create',
    'user:update',
    'user:delete',
    'role:read',
    'role:create',
    'role:update',
    'role:delete',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ALL_PERMISSIONS: Permission[] = [...PERMISSIONS];

export function permissionLabel(permission: string): string {
    const [subject, action] = permission.split(':');
    return action ? `${action.charAt(0).toUpperCase()}${action.slice(1)}${subject ? ` ${subject}s` : ''}` : permission;
}

export function permissionMatches(pattern: string, permission: string): boolean {
    if (pattern === '*' || pattern === permission) return true;
    return pattern.endsWith('*') && permission.startsWith(pattern.slice(0, -1));
}

export function holds(held: readonly string[], permission: string): boolean {
    return held.some(pattern => permissionMatches(pattern, permission));
}

/** `user:*` needs `user:*` or `*`, not each single permission. */
export function holdsAll(held: readonly string[], permissions: readonly string[]): boolean {
    return permissions.every(permission => holds(held, permission));
}

export function validPermission(permission: string, known: readonly string[] = PERMISSIONS): boolean {
    if (permission === '*' || known.includes(permission)) return true;
    return /^[a-z][a-z0-9_/:-]*\*$/.test(permission) && known.some(entry => entry.startsWith(permission.slice(0, -1)));
}
