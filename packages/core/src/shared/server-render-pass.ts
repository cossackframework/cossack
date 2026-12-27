import { componentKind } from "./component-kind";
import { describeProps, owningComponent, rpcRoot } from "./child-target";

interface KeptChild { kind: string; props: string; resources: unknown }

let active: ServerRenderPass | undefined;

/** Each pass creates the child components again. This keeps the `server$` data that they loaded in earlier passes. */
export class ServerRenderPass {
    private readonly kept = new WeakMap<object, Map<string, KeptChild>>();
    private readonly children = new Set<any>();

    constructor(private readonly owners: readonly any[]) {}

    run<Result>(render: () => Result): Result {
        this.children.clear();
        for (const owner of this.owners) owner._frameworkRetireChildren();
        const previous = active;
        active = this;
        try { return render(); }
        finally { active = previous; }
    }

    pending(): Promise<unknown>[] {
        return [...this.owners, ...this.children].flatMap(component => component.__serverResourcePending());
    }

    adopt(component: any): void {
        this.children.add(component);
        const root = rpcRoot(component);
        const id = component._id;
        component._frameworkKeepServerResources((own: unknown) => {
            let kept = this.kept.get(root);
            if (!kept) this.kept.set(root, kept = new Map());
            const kind = componentKind(component.constructor);
            const props = JSON.stringify(describeProps(component.props, true));
            const earlier = kept.get(id);
            if (earlier?.kind === kind && earlier.props === props) return earlier.resources;
            kept.set(id, { kind, props, resources: own });
            return own;
        });
    }
}

/** A child component of a page render. The server destroys it after the response, and it takes no calls. */
export function isServerRenderChild(component: any): boolean {
    return !!active && !component._frameworkBootstrapped && !!owningComponent(component);
}

export function joinServerRenderPass(component: any): void {
    if (active && owningComponent(component)) active.adopt(component);
}
