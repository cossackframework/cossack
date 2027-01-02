const DEFERRED_DATA = 'Load the data with `server$(…, { initial, defer: true })` and read its state with `this.resourceStatus$(…)`.';
const REMOVED_METHODS: Readonly<Record<string, string>> = {
    get: 'A page reads data with server$() and uses init() for guards and redirects. An HTTP endpoint exports `GET = defineApi(…)` from `@cossackframework/framework/api`.',
    clientInit: DEFERRED_DATA,
    loadingTemplate: DEFERRED_DATA,
};
const accepted = new WeakSet<Function>();

/** Names a method that Cossack no longer calls, and its replacement. */
export function removedMethodMessage(className: string, method: string): string | undefined {
    return Object.hasOwn(REMOVED_METHODS, method)
        ? `COSSACK_METHOD_REMOVED: ${className}.${method}() is not a lifecycle method any more. ${REMOVED_METHODS[method]}`
        : undefined;
}

export function refuseRemovedMethods(component: Function, base: object, file?: string): void {
    if (accepted.has(component)) return;
    for (let prototype = component.prototype; prototype && prototype !== base; prototype = Object.getPrototypeOf(prototype)) {
        for (const method of Object.keys(REMOVED_METHODS)) {
            if (Object.hasOwn(prototype, method)) {
                throw new Error(`[Cossack] ${removedMethodMessage(component.name || 'Anonymous', method)}${file ? ` (${file})` : ''}`);
            }
        }
    }
    accepted.add(component);
}
