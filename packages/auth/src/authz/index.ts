import type { Context, MiddlewareHandler } from 'hono';

export type UnauthorizedReason = 'unauthenticated' | 'forbidden';

export interface AuthorizerOptions<User> {
    hasRole?: (user: User, role: string, c: Context) => boolean | Promise<boolean>;
    hasPermission?: (
        user: User,
        permission: string,
        resource: unknown | undefined,
        c: Context,
    ) => boolean | Promise<boolean>;
    /** Default: a 401 or 403 JSON response. */
    onUnauthorized?: (c: Context, reason: UnauthorizedReason) => Response | Promise<Response>;
}

export interface AuthorizerKit {
    requireUser: MiddlewareHandler;
    requireRole: (...roles: string[]) => MiddlewareHandler;
    requireAllRoles: (...roles: string[]) => MiddlewareHandler;
    requirePermission: (permission: string, resource?: unknown) => MiddlewareHandler;
    requireAllPermissions: (
        ...permissions: string[]
    ) => MiddlewareHandler;

    /** Throws when `hasPermission` returns a Promise. Use `canAsync` for that. */
    can: (c: Context, permission: string, resource?: unknown) => boolean;
    /** True when the user holds any of the roles. Throws when the `hasRole` option returns a Promise. */
    hasRole: (c: Context, ...roles: string[]) => boolean;
    /** Call it from `init()` and keep the result in `@State`, because `render()` cannot await. */
    canAsync: (c: Context, permission: string, resource?: unknown) => Promise<boolean>;
    hasRoleAsync: (c: Context, ...roles: string[]) => Promise<boolean>;
}

function defaultOnUnauthorized(c: Context, reason: UnauthorizedReason): Response {
    if (reason === 'unauthenticated') {
        return c.json({ error: 'Authentication required' }, 401);
    }
    return c.json({ error: 'Forbidden' }, 403);
}

/** An empty list is a mistake that would let every signed-in user in. */
function requireNames(guard: string, names: readonly string[]): void {
    if (names.length === 0) throw new TypeError(`${guard}() needs at least one name. Use requireUser for any signed-in user.`);
}

export function createAuthorizer<User>(options: AuthorizerOptions<User>): AuthorizerKit {
    const onUnauthorized = options.onUnauthorized ?? defaultOnUnauthorized;

    async function getUser(c: Context): Promise<User | undefined> {
        return c.get('user') as User | undefined;
    }

    const requireUser: MiddlewareHandler = async (c, next) => {
        const user = await getUser(c);
        if (!user) return onUnauthorized(c, 'unauthenticated');
        await next();
    };

    const requireRole =
        (...roles: string[]): MiddlewareHandler => {
        requireNames('requireRole', roles);
        return async (c, next) => {
            const user = await getUser(c);
            if (!user) return onUnauthorized(c, 'unauthenticated');
            if (!options.hasRole) {
                return onUnauthorized(c, 'forbidden');
            }
            for (const role of roles) {
                if (await options.hasRole(user, role, c)) {
                    await next();
                    return;
                }
            }
            return onUnauthorized(c, 'forbidden');
        };
        };

    const requireAllRoles =
        (...roles: string[]): MiddlewareHandler => {
        requireNames('requireAllRoles', roles);
        return async (c, next) => {
            const user = await getUser(c);
            if (!user) return onUnauthorized(c, 'unauthenticated');
            if (!options.hasRole) {
                return onUnauthorized(c, 'forbidden');
            }
            for (const role of roles) {
                if (!(await options.hasRole(user, role, c))) {
                    return onUnauthorized(c, 'forbidden');
                }
            }
            await next();
        };
        };

    const requirePermission =
        (permission: string, resource?: unknown): MiddlewareHandler =>
        async (c, next) => {
            const user = await getUser(c);
            if (!user) return onUnauthorized(c, 'unauthenticated');
            if (!options.hasPermission) {
                return onUnauthorized(c, 'forbidden');
            }
            if (!(await options.hasPermission(user, permission, resource, c))) {
                return onUnauthorized(c, 'forbidden');
            }
            await next();
        };

    const requireAllPermissions =
        (...permissions: string[]): MiddlewareHandler => {
        requireNames('requireAllPermissions', permissions);
        return async (c, next) => {
            const user = await getUser(c);
            if (!user) return onUnauthorized(c, 'unauthenticated');
            if (!options.hasPermission) {
                return onUnauthorized(c, 'forbidden');
            }
            for (const permission of permissions) {
                if (!(await options.hasPermission(user, permission, undefined, c))) {
                    return onUnauthorized(c, 'forbidden');
                }
            }
            await next();
        };
        };

    const ensureSync = (
        result: boolean | Promise<boolean>,
        helper: string,
    ): boolean => {
        if (
            result &&
            typeof (result as Promise<boolean> | unknown) === 'object' &&
            typeof (result as Promise<boolean>).then === 'function'
        ) {
            throw new Error(
                `createAuthorizer: guard.${helper}() received a Promise from its callback. ` +
                    `Sync render cannot await it — either make the callback synchronous, or use ` +
                    `guard.${helper}Async() from init() and store the result in @State.`,
            );
        }
        return result as boolean;
    };

    const can = (c: Context, permission: string, resource?: unknown): boolean => {
        const user = c.get('user') as User | undefined;
        if (!user || !options.hasPermission) return false;
        return ensureSync(options.hasPermission(user, permission, resource, c), 'can');
    };

    const hasRole = (c: Context, ...roles: string[]): boolean => {
        const user = c.get('user') as User | undefined;
        if (!user || !options.hasRole || roles.length === 0) return false;
        for (const role of roles) {
            if (ensureSync(options.hasRole(user, role, c), 'hasRole')) return true;
        }
        return false;
    };

    const canAsync = async (
        c: Context,
        permission: string,
        resource?: unknown,
    ): Promise<boolean> => {
        const user = c.get('user') as User | undefined;
        if (!user || !options.hasPermission) return false;
        return options.hasPermission(user, permission, resource, c);
    };

    const hasRoleAsync = async (c: Context, ...roles: string[]): Promise<boolean> => {
        const user = c.get('user') as User | undefined;
        if (!user || !options.hasRole || roles.length === 0) return false;
        for (const role of roles) {
            if (await options.hasRole(user, role, c)) return true;
        }
        return false;
    };

    return {
        requireUser,
        requireRole,
        requireAllRoles,
        requirePermission,
        requireAllPermissions,
        can,
        hasRole,
        canAsync,
        hasRoleAsync,
    };
}
