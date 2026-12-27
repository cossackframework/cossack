import { collectReactiveMetadata } from './reactive-metadata';
import { collectServerMethodMetadata } from './server-method-metadata';
import { textHash } from './text-hash';

const kinds = new WeakMap<object, string>();

/** The class name differs between a minified browser build and the server, so compare the declared fields. */
export function componentKind(constructor: object): string {
    let kind = kinds.get(constructor);
    if (kind === undefined) {
        const { keys } = collectReactiveMetadata(constructor);
        kind = textHash(JSON.stringify([Object.keys(collectServerMethodMetadata(constructor)).sort(), [...keys].map(String).sort()]));
        kinds.set(constructor, kind);
    }
    return kind;
}
