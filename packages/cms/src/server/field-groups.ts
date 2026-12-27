import { CmsError } from '../errors';
import { fieldGroupDeclarations, fieldGroupProblems, type FieldGroup, type FieldGroupTarget } from '../field-groups';
import type { Principal } from '../permissions';
import { authorizeBuilder, termFieldsId, USER_FIELDS } from './definitions';
import type { HostKernel } from './kernel';
import { migrate, planSchema, readCatalog } from './schema';

export class CmsFieldGroups {
    readonly #kernel: HostKernel;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
    }

    all(): Promise<FieldGroup[]> { return this.#kernel.definitions.groupStore.all(); }

    get(id: string): Promise<FieldGroup | null> { return this.#kernel.definitions.groupStore.get(id); }

    for(target: FieldGroupTarget): FieldGroup[] {
        return this.#kernel.definitions.groupsFor(target);
    }

    async save(input: FieldGroup, principal: Principal): Promise<FieldGroup> {
        authorizeBuilder(principal);
        await this.#kernel.activation.ready({ force: true });
        const existing = await this.#kernel.definitions.groupStore.get(input.id);
        if (existing?.plugin) throw new CmsError('CMS_FORBIDDEN', `The group ${existing.title} comes from the plugin ${existing.plugin}; it is changed in its manifest.`);
        const problems: string[] = [];
        for (const target of input.targets ?? []) {
            if (target.kind === 'collection' && !this.#kernel.definitions.collections.has(target.name)) problems.push(`Collection ${target.name} does not exist.`);
            else if (target.kind === 'collection' && this.#kernel.definitions.collections.get(target.name)?.managed) problems.push(`${this.#kernel.definitions.collections.get(target.name)!.label} is managed by its module; groups cannot attach to it.`);
            if (target.kind === 'taxonomy' && !this.#kernel.definitions.taxonomies.has(target.name)) problems.push(`Taxonomy ${target.name} does not exist.`);
        }
        const scope = [...new Set((input.targets ?? []).flatMap(target => this.#kernel.definitions.targetScope(target)))];
        const checked = fieldGroupProblems(input, this.#kernel.definitions.blocks, scope);
        problems.push(...checked.problems);
        for (const target of input.targets ?? []) for (const other of this.#kernel.definitions.groupsFor(target)) {
            if (other.id === input.id) continue;
            for (const name of Object.keys(fieldGroupDeclarations(other.blocks, this.#kernel.definitions.blocks))) if (Object.hasOwn(checked.fields, name)) problems.push(`Field ${name} is already in the group “${other.title}”.`);
        }
        for (const [name, declaration] of Object.entries(checked.fields)) {
            if (declaration.kind === 'reference' && !this.#kernel.definitions.resources.has(declaration.target!)) problems.push(`Field ${name} refers to ${declaration.target}, which does not exist.`);
            for (const type of declaration.blocks ?? []) if (!this.#kernel.definitions.blocks.has(type)) problems.push(`Field ${name} allows ${type}, which is not a block type.`);
        }
        if (problems.length) throw new CmsError('CMS_VALIDATION', problems.join(' '), { fields: { definition: problems.join(' ') } });
        const group: FieldGroup = {
            id: input.id, title: input.title.trim(), ...(input.description?.trim() ? { description: input.description.trim() } : {}),
            ...(input.placement ? { placement: input.placement } : {}), ...(input.order !== undefined ? { order: input.order } : {}),
            targets: [...input.targets], blocks: checked.blocks,
        };
        await this.#kernel.definitions.groupStore.put(group, principal);
        await migrateTargets(this.#kernel, group, principal);
        return (await this.#kernel.definitions.groupStore.get(group.id))!;
    }

    async delete(id: string, principal: Principal): Promise<void> {
        authorizeBuilder(principal);
        const group = await this.#kernel.definitions.groupStore.get(id);
        if (!group) throw new CmsError('CMS_NOT_FOUND', 'Field group not found.');
        if (group.plugin) throw new CmsError('CMS_FORBIDDEN', `The group ${group.title} comes from the plugin ${group.plugin}; it is removed with the plugin.`);
        await this.#kernel.definitions.groupStore.remove(id);
        await migrateTargets(this.#kernel, group, principal);
    }
}

export async function migrateTargets(kernel: HostKernel, group: FieldGroup, principal: Principal): Promise<void> {
    kernel.activation.forget();
    await kernel.activation.ready({ force: true });
    const ids = group.targets.flatMap(target => target.kind === 'collection' ? [`cms/${target.name}`] : target.kind === 'users' ? [USER_FIELDS] : target.kind === 'taxonomy' ? [termFieldsId(target.name)] : []).filter(id => kernel.definitions.resources.has(id));
    if (!ids.length) return;
    const resources = [...kernel.definitions.resources.values()];
    const plan = await planSchema(resources, await readCatalog(kernel.db, resources.filter(entry => ids.includes(entry.id)).map(entry => entry.storage)));
    const blocked = plan.blocked.filter(problem => ids.includes(problem.resource));
    if (blocked.length) throw new CmsError('CMS_VALIDATION', blocked.map(problem => problem.message).join(' '));
    const report = await migrate(kernel.db, resources, { now: kernel.now, only: ids });
    if (report.failed) throw new CmsError('CMS_CONFLICT', `The schema could not be updated: ${report.failed.message}`);
    kernel.activation.forget();
    await kernel.activation.ready({ force: true });
}
