import { CmsError } from '../errors';
import { fieldGroupProblems, type FieldGroup } from '../field-groups';
import type { Principal } from '../permissions';
import { migrateTargets } from './field-groups';
import type { HostKernel } from './kernel';
import type { HostedPlugin } from './plugin-types';

export async function seedRoles(kernel: HostKernel, plugin: HostedPlugin, options: { onlyIfNone?: boolean } = {}): Promise<void> {
    const declared = plugin.manifest.roles ?? [];
    if (!declared.length) return;
    const existing = new Set<string>();
    for (const role of declared) if (await kernel.host.users.role(role.id)) existing.add(role.id);
    if (options.onlyIfNone && existing.size) return;
    for (const role of declared) if (!existing.has(role.id)) await kernel.host.users.defineRole({ id: role.id, name: role.name, permissions: [...role.permissions] });
}

export async function seedPatterns(kernel: HostKernel, plugin: HostedPlugin, principal: Principal, options: { onlyIfNone?: boolean } = {}): Promise<void> {
    const declared = plugin.manifest.patterns ?? [];
    if (!declared.length || !kernel.definitions.collections.has('patterns')) return;
    const repository = kernel.definitions.repository('cms/patterns');
    const ids = declared.map(pattern => `${plugin.manifest.name}-${pattern.slug}`);
    const existing = await repository.getMany(ids, { principal });
    if (options.onlyIfNone && existing.size) return;
    for (const [index, pattern] of declared.entries()) {
        if (existing.has(ids[index]!)) continue;
        await repository.create({ title: pattern.title, content: pattern.blocks, synced: pattern.synced === true, starter: [...(pattern.starter ?? [])] }, { principal, id: ids[index]! });
    }
}

export async function seedFieldGroups(kernel: HostKernel, plugin: HostedPlugin, principal: Principal): Promise<void> {
    if (!plugin.manifest.fieldGroups?.length) return;
    await kernel.activation.ready({ force: true });
    for (const declared of plugin.manifest.fieldGroups) {
        const group: FieldGroup = { ...declared, plugin: plugin.manifest.name };
        const scope = [...new Set(group.targets.flatMap(target => kernel.definitions.targetScope(target)))];
        const checked = fieldGroupProblems(group, kernel.definitions.blocks, scope);
        for (const target of group.targets) if (target.kind === 'collection' && !kernel.definitions.collections.has(target.name)) checked.problems.push(`Collection ${target.name} does not exist.`);
        if (checked.problems.length) throw new CmsError('CMS_VALIDATION', `Field group ${group.id} of ${plugin.manifest.name}: ${checked.problems.join(' ')}`);
        await kernel.definitions.groupStore.put({ ...group, blocks: checked.blocks }, principal);
        await migrateTargets(kernel, group, principal);
    }
}
