import { collectReactiveMetadata, collectTaskRegistrations } from './reactive-metadata';
import { collectServerMethodMetadata } from './server-method-metadata';
import { optimisticHandlers } from './optimistic-state';

/** `Cossack` itself declares these. */
const INTERNAL = new Set(['proxyClientMethods', 'validateChannels', '_cossack_path']);
const checked = new WeakSet<Function>();

function choices(names: readonly string[], none: string, some: string): string {
    const own = names.filter(name => !INTERNAL.has(name));
    return own.length ? `${some}: ${own.join(', ')}.` : none;
}

/** Throws for a name in `@Optimistic()` or `track` that matches nothing. */
export function assertDeclaredNames(constructor: Function): void {
    if (checked.has(constructor)) return;
    const handlers = Object.entries(optimisticHandlers(constructor));
    if (handlers.length) {
        const actions = Object.keys(collectServerMethodMetadata(constructor));
        for (const [action, handler] of handlers) {
            if (actions.includes(action)) continue;
            throw Object.assign(new Error(`[Cossack] @Optimistic('${action}') on ${constructor.name}.${String(handler)}() names no @Server() method, so it never runs. ` +
                choices(actions, `${constructor.name} has no @Server() method.`, 'Write one of these names')), { code: 'COSSACK_OPTIMISTIC_ACTION_UNKNOWN' });
        }
    }
    for (const isServer of [true, false]) {
        for (const { propertyKey, track } of collectTaskRegistrations(constructor, isServer)) {
            for (const path of track ?? []) {
                const fields = collectReactiveMetadata(constructor).keys;
                if (typeof path !== 'string' || fields.includes(path.split('.')[0])) continue;
                throw Object.assign(new Error(`[Cossack] The task ${constructor.name}.${String(propertyKey)}() tracks '${path}', which is not a state field, so no change of it starts the task. ` +
                    choices(fields, 'Add @State() or @ClientState() to the field.', 'Write one of these fields, or add @State() to the field')), { code: 'COSSACK_TASK_FIELD_UNKNOWN' });
            }
        }
    }
    checked.add(constructor);
}
