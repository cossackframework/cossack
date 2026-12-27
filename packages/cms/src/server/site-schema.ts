import { evaluateRule, type Principal } from '../permissions';
import type { Resource } from '../resource';
import type { HostKernel } from './kernel';
import type { MigrationReport, SchemaPlan } from './schema';

export class CmsSchema {
    readonly #kernel: HostKernel;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
    }

    get resources(): readonly Resource[] { return this.#kernel.definitions.visible; }

    resource(id: string): Resource { return this.#kernel.definitions.resourceById(id); }

    readable(principal: Principal): Resource[] {
        return this.resources.filter(resource => evaluateRule(resource.access.read, principal) !== 'deny');
    }

    plan(options: { signal?: AbortSignal } = {}): Promise<SchemaPlan> { return this.#kernel.activation.plan(options); }

    migrate(options: { signal?: AbortSignal } = {}): Promise<MigrationReport> { return this.#kernel.activation.migrate(options); }

    installed(): Promise<boolean> { return this.#kernel.activation.installed(); }

    /** The next request reads the definitions, the grants and the schema state again. */
    refresh(): void { this.#kernel.activation.expire(); }
}
