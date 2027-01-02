import type { Context, Handler } from 'hono';
import { Cossack } from '@cossackframework/core';
import { isEndpoint, refuseRemovedMethods } from '@cossackframework/core/internal';
import { ENDPOINT_METHODS, ENDPOINT_MISTAKES } from './endpoint-form.js';
import { getModuleDefault } from './module-default.js';
import type { ServiceScopeChain } from './service-scope-chain.js';

/** What the router gives to the `defineApi` handler of a request. */
export interface EndpointHost {
    maxBodyBytes: number;
    services(c: Context): Promise<ServiceScopeChain>;
}
const HOST = 'cossack.endpointHost';
export const setEndpointHost = (c: Context, host: EndpointHost) => c.set(HOST as never, host as never);
export const endpointHost = (c: Context): EndpointHost | undefined => c.get(HOST as never);

const isFunction = (value: unknown) => typeof value === 'function' && !(value.prototype instanceof Cossack);

export function getAuthoredMember(component: new () => Cossack, name: string): PropertyDescriptor | undefined {
    for (let prototype = component.prototype; prototype && prototype !== Cossack.prototype; prototype = Object.getPrototypeOf(prototype)) {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
        if (descriptor) return descriptor;
    }
    return undefined;
}

const refuse = (path: string, message: string): never => { throw new Error(`[Cossack] COSSACK_ENDPOINT_FORM: ${path}: ${message}`); };

/** The page class of a route file. Throws for a class that is not a page. */
export function pageOf(path: string, module: unknown): (new () => Cossack) | undefined {
    const main = getModuleDefault(module);
    if (typeof main !== 'function' || !(main.prototype instanceof Cossack)) return undefined;
    const component = main as new () => Cossack;
    refuseRemovedMethods(component, Cossack.prototype, path);
    if (!getAuthoredMember(component, 'render')) refuse(path, ENDPOINT_MISTAKES.noRender(component.name || 'The class'));
    return component;
}

/** The HTTP handlers of a route file. Throws for a function that no factory made. */
export function endpointsOf(path: string, module: Record<string, unknown>): [method: string, handler: Handler][] {
    if (isFunction(getModuleDefault(module))) refuse(path, ENDPOINT_MISTAKES.default());
    return ENDPOINT_METHODS.filter(method => isFunction(module[method])).map(method => {
        const handler = module[method];
        return isEndpoint(handler) ? [method, handler as Handler] : refuse(path, ENDPOINT_MISTAKES.plain(method));
    });
}
