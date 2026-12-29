import { CossackElement } from './cossack-element';

export interface ComponentResult {
    _type: 'COMPONENT';
    clazz: new () => CossackElement;
    props: Record<string, unknown>;
    children: unknown;
    parent?: CossackElement | null;
    serviceScope?: unknown;
}

/** @internal */
export const isComponentResult = (value: unknown): value is ComponentResult => {
    return typeof value === 'object' && value !== null && (value as any)._type === 'COMPONENT';
};
