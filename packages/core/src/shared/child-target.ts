import { callState } from './call-state';
import { optimisticRequestState } from './optimistic-state';
import { collectReactiveMetadata } from './reactive-metadata';
import { collectServerMethodMetadata } from './server-method-metadata';
import { snapshotTransportState } from './rpc-state';
import { textHash } from './text-hash';

/** One component between the page and the target of a call. The first step is the page, layout or App. */
export interface RpcTargetStep {
    id?: string;
    kind?: string;
    props?: Record<string, string>;
    state?: Record<string, unknown>;
}

const MAX_STEPS = 32;
const MAX_NODES = 20_000;

interface Walk {
    nodes: number;
    instances: boolean;
    /** Data can share objects, so without this the text can grow without an end. */
    seen: Map<object, string | undefined>;
}

const shorten = (text: string): string => text.length > 24 ? `#${textHash(text)}` : text;

/** JSON data in a stable form. Other values give `undefined`, because the two sides cannot compare them. */
function describe(value: unknown, walk: Walk): string | undefined {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
    if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : undefined;
    if (typeof value !== 'object') return undefined;
    if (walk.seen.has(value)) return walk.seen.get(value);
    if (--walk.nodes < 0) return undefined;
    walk.seen.set(value, undefined);
    const text = describeObject(value, walk);
    const short = text === undefined ? undefined : shorten(text);
    walk.seen.set(value, short);
    return short;
}

function describeObject(value: object, walk: Walk): string | undefined {
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : JSON.stringify(value);
    if (Array.isArray(value)) {
        const items: string[] = [];
        for (const item of value) {
            const text = describe(item, walk);
            if (text === undefined && !walk.instances) return undefined;
            items.push(text ?? '');
        }
        return `[${items.join()}]`;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
        if (!walk.instances) return undefined;
        if (typeof (value as { toJSON?: unknown }).toJSON === 'function') {
            try { return describe((value as { toJSON(): unknown }).toJSON(), walk); } catch { return undefined; }
        }
    }
    const fields: string[] = [];
    for (const key of Object.keys(value).sort()) {
        const field = (value as Record<string, unknown>)[key];
        if (field === undefined) continue;
        const text = describe(field, walk);
        if (text !== undefined) fields.push(`${JSON.stringify(key)}:${text}`);
        else if (!walk.instances) return undefined;
    }
    return `{${fields.join()}}`;
}

/** Short values that tell children of the same parent apart. A class instance reaches the browser as plain data, so leave it out. */
export function describeProps(props: unknown, instances = false): Record<string, string> {
    const described: Record<string, string> = {};
    if (!props || typeof props !== 'object') return described;
    for (const [name, value] of Object.entries(props)) {
        const text = describe(value, { nodes: MAX_NODES, instances, seen: new Map() });
        if (text !== undefined) described[name] = shorten(text);
    }
    return described;
}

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

/** The nearest ancestor that keeps a list of its components. */
export function owningComponent(component: any): any {
    let parent = component.__parent;
    while (parent && typeof parent.registerComponent !== 'function') parent = parent.__parent;
    return parent && parent !== component ? parent : undefined;
}

export function rpcRoot(component: any): any {
    let root = component;
    for (let parent = owningComponent(root); parent && !root._frameworkBootstrapped; parent = owningComponent(root)) root = parent;
    return root;
}

function sentState(component: any): Record<string, unknown> | undefined {
    try { return snapshotTransportState(callState(component, optimisticRequestState(component, component.getPublicState()))); }
    catch { return undefined; }
}

/** What the server needs to build the parents of a child component again. */
export function describeRpcTarget(component: any): RpcTargetStep[] | undefined {
    const root = rpcRoot(component);
    if (root === component) return undefined;
    const steps: RpcTargetStep[] = [];
    for (let current = component; current; current = owningComponent(current)) {
        const step: RpcTargetStep = current === root ? {}
            : { id: current._id, kind: componentKind(current.constructor), props: describeProps(current.props) };
        if (current !== component) step.state = sentState(current);
        steps.unshift(step);
        if (current === root) break;
    }
    return steps;
}

export function readRpcTargetSteps(value: unknown): RpcTargetStep[] | undefined {
    if (!Array.isArray(value) || value.length < 2 || value.length > MAX_STEPS) return undefined;
    const isRecord = (entry: unknown) => !!entry && typeof entry === 'object' && !Array.isArray(entry);
    for (const [index, step] of value.entries()) {
        if (!isRecord(step)) return undefined;
        if (step.state !== undefined && !isRecord(step.state)) return undefined;
        if (index === 0) continue;
        if (typeof step.id !== 'string' || typeof step.kind !== 'string' || !isRecord(step.props) ||
            Object.values(step.props).some(prop => typeof prop !== 'string')) return undefined;
    }
    return value as RpcTargetStep[];
}

const isBoolean = (value: string | undefined) => value === 'true' || value === 'false';

/** Finds the child that the browser means, and nothing when two children could be meant. */
export function matchChild<Component extends { _id: string; props: unknown; constructor: Function }>(
    children: Component[], step: RpcTargetStep,
): Component | undefined {
    const same = children.find(child => child._id === step.id);
    if (step.kind === undefined || !step.props) return same;
    const matching = children.filter(child => componentKind(child.constructor) === step.kind);
    const ofKind = matching.length ? matching : children;
    if (ofKind.length <= 1) return ofKind[0];
    const expected = Object.entries(step.props);
    const described = ofKind.map(child => ({ child, props: describeProps(child.props) }));
    const varies = (name: string) => described.some(({ props }) => props[name] !== described[0]!.props[name]);
    let best: typeof described = [];
    let bestScore = -1;
    for (const candidate of described) {
        const different = expected.filter(([name, value]) => candidate.props[name] !== value);
        if (different.some(([name, value]) => !isBoolean(value) && varies(name))) continue;
        const score = expected.length - different.length;
        if (score > bestScore) { best = []; bestScore = score; }
        if (score === bestScore) best.push(candidate);
    }
    if (best.length <= 1) return best[0]?.child;
    const first = JSON.stringify(Object.entries(best[0]!.props).sort());
    if (best.some(({ props }) => JSON.stringify(Object.entries(props).sort()) !== first)) return undefined;
    return best.find(({ child }) => child === same)?.child ?? best[0]!.child;
}

/** Renders the parents of the target one after the other, each with the state from the browser. */
export async function resolveRpcChild(
    root: any, target: string, steps: RpcTargetStep[] = [{}, { id: target }],
    applyState: (component: any, state: Record<string, unknown> | undefined) => void,
): Promise<any> {
    let parent = root;
    if (steps[steps.length - 1]!.id !== target) return undefined;
    for (const step of steps.slice(1)) {
        let child: any;
        for (let pass = 0; pass < 10 && !child; pass++) {
            parent._frameworkRetireChildren();
            parent.__renderRpcTarget();
            child = matchChild([...parent.activeComponents.values()], step);
            if (child) break;
            const loads = parent._frameworkUnloadedResources();
            if (!loads.length) return undefined;
            await Promise.all(loads);
        }
        if (!child) return undefined;
        if (step !== steps[steps.length - 1]) applyState(child, step.state);
        parent = child;
    }
    return parent;
}

export function findActiveComponent(root: any, id: string): any {
    const direct = root.activeComponents?.get?.(id);
    if (direct) return direct;
    for (const child of root.activeComponents?.values?.() ?? []) {
        const found = child === root ? undefined : findActiveComponent(child, id);
        if (found) return found;
    }
    return undefined;
}
