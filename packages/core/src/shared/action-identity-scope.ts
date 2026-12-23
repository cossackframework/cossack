// One component can serve many callers, so its fields cannot say who is calling after an `await`.

import type { Context } from 'hono';
import type { User } from './user';

export interface ActionIdentity {
    owner: object;
    user: User | undefined;
    context?: Context;
    socket?: unknown;
}

export interface ActionIdentityScope {
    run<T>(identity: ActionIdentity, fn: () => T): T;
    get(): ActionIdentity | undefined;
}

let actionIdentityScope: ActionIdentityScope | null = null;

export function setActionIdentityScope(scope: ActionIdentityScope | null): ActionIdentityScope | null {
    const previous = actionIdentityScope;
    actionIdentityScope = scope;
    return previous;
}

export function getActionIdentityScope(): ActionIdentityScope | null {
    return actionIdentityScope;
}
