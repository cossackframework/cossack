import './metadata';
import { ActionValidationError } from './errors';
import { isArgsSchema } from './input-schema';
import { isSchema, parseInput, type InputParseOptions } from './standard-schema';
import { RpcError } from './rpc-stream';

export async function enforceActionInput(
    constructor: unknown,
    action: string,
    payload: unknown[],
    options: InputParseOptions = {},
): Promise<unknown[]> {
    if (options.signal?.aborted) throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.');
    if (!Array.isArray(payload)) {
        throw new ActionValidationError({ _: 'RPC payload must be an array of arguments.' });
    }
    const registration = findServerMethodRegistration(constructor, action);
    if (!registration || !Object.hasOwn(registration, 'input')) return payload;
    const { input } = registration;
    if (!isSchema(input)) throw new TypeError(`[Cossack] The input of ${action}() is not a schema. Use input.object({ ... }) for one argument, input.args(first, second) for several, or another Standard Schema validator.`);
    const several = isArgsSchema(input);
    if (!several && payload.length > 1) throw new ActionValidationError({ _: 'This action accepts one input argument.' });
    try {
        const data = await parseInput(input, several ? payload : payload[0], options);
        return several ? data as unknown[] : [data];
    } catch (error) {
        if (options.signal?.aborted) throw new RpcError('COSSACK_RPC_CANCELLED', 'RPC call was cancelled.');
        throw error;
    }
}

export function findServerMethodRegistration(constructor: unknown, action: string): Record<string, unknown> | undefined {
    let proto: object | null = typeof constructor === 'function' ? constructor : null;
    while (proto !== null && proto !== Function.prototype) {
        const serverMethods = Reflect.getOwnMetadata('cossack:server-methods', proto) as
            | Record<string, Record<string, unknown>>
            | undefined;
        const registration = serverMethods && Object.hasOwn(serverMethods, action) ? serverMethods[action] : undefined;
        if (registration) return registration;
        proto = Object.getPrototypeOf(proto);
    }
    return undefined;
}
