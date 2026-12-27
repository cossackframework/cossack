import { hasPermission, isCmsError, PERMISSIONS, type Block, type FieldDeclaration, type Principal, type RichTextDoc } from '@cossackframework/cms';
import { blockMedia, richTextMedia } from '@cossackframework/cms/internal';
import type { CmsHost } from '@cossackframework/cms/server';
import { recordTitle } from '@cossackframework/cms';
import { listUpTo } from './content';

export interface MediaUse { title: string; href: string; kind: string; status: string }

const SCAN = 400;

function uses(record: { readonly [field: string]: unknown }, fields: { readonly [name: string]: FieldDeclaration }, id: string, types: CmsHost['blocks']['types']): boolean {
    for (const [name, declaration] of Object.entries(fields)) {
        const value = record[name];
        if (value === undefined || value === null) continue;
        if (declaration.media && (value === id || (Array.isArray(value) && value.includes(id)))) return true;
        if (declaration.kind === 'richtext' && richTextMedia(value as RichTextDoc).includes(id)) return true;
        if (declaration.kind === 'blocks' && Array.isArray(value) && blocksUse(value as Block[], id, types)) return true;
        if (declaration.kind === 'json' && name === 'seo' && (value as { image?: unknown }).image === id) return true;
    }
    return false;
}

function blocksUse(blocks: readonly Block[], id: string, types: CmsHost['blocks']['types']): boolean {
    if (blockMedia(blocks, types).includes(id)) return true;
    const visit = (list: readonly Block[]): boolean => list.some(block => Object.entries(types.get(block.type)?.fields ?? {})
        .some(([name, declaration]) => declaration.kind === 'richtext' && richTextMedia(block.data[name] as RichTextDoc).includes(id)) || visit(block.children ?? []));
    return visit(blocks);
}

export async function mediaUsage(cms: CmsHost, id: string, principal: Principal): Promise<MediaUse[]> {
    const found: MediaUse[] = [];
    for (const collection of cms.collections.all()) {
        const resource = cms.schema.resource(`cms/${collection.name}`);
        const records = await listUpTo(cms, resource.id, collection.publishable === false ? {} : { where: { status: { ne: 'trash' } } }, principal, SCAN).catch(error => {
            if (isCmsError(error) && error.code === 'CMS_FORBIDDEN') return [];
            throw error;
        });
        for (const record of records) {
            if (!uses(record, resource.fields, id, cms.blocks.types)) continue;
            found.push({ title: recordTitle(record, resource.titleField), href: `/dashboard/content/${collection.name}/${record.id}`, kind: collection.singular, status: typeof record.status === 'string' ? record.status : '' });
        }
    }
    for (const [name, area] of await cms.areas.all().catch(() => new Map())) {
        if (blocksUse(area.blocks as Block[], id, cms.blocks.types)) found.push({ title: name, href: '/dashboard/appearance/widgets', kind: __('Widget area'), status: '' });
    }
    for (const term of await cms.taxonomies.usingFile(id).catch(() => [])) {
        found.push({ title: term.name, href: `/dashboard/terms/${term.taxonomy}/${term.id}`, kind: cms.taxonomies.declaration(term.taxonomy).singular, status: '' });
    }
    if (hasPermission(principal, PERMISSIONS.manageUsers)) {
        for (const user of await cms.users.usingFile(id).catch(() => [])) {
            const avatar = user.avatar?.startsWith(`/media/${id}/`) === true;
            found.push({ title: user.name || user.email, href: `/dashboard/users/${user.id}`, kind: avatar ? __('Profile picture') : __('User'), status: '' });
        }
    }
    return found;
}
