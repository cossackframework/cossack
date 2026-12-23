export const MAX_SERVER_METHOD_TIMEOUT_MS = 2_147_483_647;

export function validateRpcTimeout(value: unknown, label = 'RPC timeout'): number | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_SERVER_METHOD_TIMEOUT_MS) {
        throw new RangeError(`[Cossack] ${label} must be an integer from 1 to ${MAX_SERVER_METHOD_TIMEOUT_MS} milliseconds.`);
    }
    return value;
}

/** A timer with a longer delay fires at once. */
export function validateServerMethodTimeout(value: unknown): number | undefined {
    return validateRpcTimeout(value, 'Server method timeout');
}

export const RPC_JSON_RESPONSE_LIMIT_MAX_BYTES = 16 * 1024 * 1024;

export function validateRpcByteLimit(value: unknown, label = 'maxResponseBytes'): number | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > RPC_JSON_RESPONSE_LIMIT_MAX_BYTES) {
        throw new RangeError(`[Cossack] ${label} must be an integer from 1 to ${RPC_JSON_RESPONSE_LIMIT_MAX_BYTES} bytes (16 MiB).`);
    }
    return value;
}

export function serverMethodResponseLimit(constructor: unknown, action: string): number | undefined {
    const limit = collectServerMethodMetadata(constructor)[action]?.maxResponseBytes;
    return typeof limit === 'number' ? limit : undefined;
}

export function collectServerMethodMetadata(constructor: unknown): Record<string, any> {
    const result: Record<string, any> = Object.create(null);
    let current: object | null = typeof constructor === 'function' ? constructor : null;
    while (current && current !== Function.prototype) {
        const own = Reflect.getOwnMetadata('cossack:server-methods', current) as Record<string, unknown> | undefined;
        for (const [name, options] of Object.entries(own ?? {})) {
            if (!Object.hasOwn(result, name)) result[name] = options;
        }
        current = Object.getPrototypeOf(current);
    }
    return result;
}
