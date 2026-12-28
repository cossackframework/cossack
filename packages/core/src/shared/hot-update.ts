import { isServer } from './environment';

interface HotClass { new (...args: any[]): object; prototype: Record<string, unknown> }

const classes = new Map<string, HotClass>();
const instances = new Set<WeakRef<{ requestUpdate(): void }>>();

const updated = new WeakSet<object>();

export const hotUpdates = !!import.meta.env?.DEV && !isServer;

/** Looks up the method on each call, so an update of the class reaches methods that are already bound. */
export function bindHotMethod(instance: object, prototype: object, name: string): (...args: unknown[]) => unknown {
    return { [name]: (...args: unknown[]) => (prototype as Record<string, (...args: unknown[]) => unknown>)[name].apply(instance, args) }[name];
}

export function trackHotInstance(instance: { requestUpdate(): void }): void {
    instances.add(new WeakRef(instance));
}

/** Gives the first version of a class the methods of the new version, and returns the first version. */
export function replaceHotClass(id: string, name: string, next: HotClass): HotClass {
    const key = `${id}#${name}`;
    const current = classes.get(key);
    if (!current || current === next) {
        classes.set(key, next);
        return next;
    }
    for (const property of Object.getOwnPropertyNames(next.prototype)) {
        if (property !== 'constructor') Object.defineProperty(current.prototype, property, Object.getOwnPropertyDescriptor(next.prototype, property)!);
    }
    for (const reference of instances) {
        const instance = reference.deref();
        if (!instance) instances.delete(reference);
        else if (instance instanceof current) {
            updated.add(instance);
            instance.requestUpdate();
        }
    }
    return current;
}

/** A failed first render after an update reloads the page, so the server can show the error with its source. */
export function hotUpdateFailed(instance: object): void {
    if (updated.has(instance)) location.reload();
}

if (hotUpdates) (globalThis as { __cossackHot?: typeof replaceHotClass }).__cossackHot = replaceHotClass;
