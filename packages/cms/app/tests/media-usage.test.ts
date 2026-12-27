import { describe, expect, it, vi } from 'vitest';
import { userPrincipal } from '@cossackframework/cms';
import { mediaUsage } from '../src/cms/media-usage';

vi.stubGlobal('__', (text: string) => text);

const FILE = '018f2f6e-0000-7000-8000-000000000001';

function site() {
    const asked = { terms: 0, users: 0 };
    const cms = {
        collections: { all: () => [] },
        blocks: { types: new Map() },
        areas: { all: async () => new Map() },
        taxonomies: {
            usingFile: async (id: string) => { asked.terms++; return id === FILE ? [{ id: 't1', taxonomy: 'categories', name: 'Travel' }] : []; },
            declaration: () => ({ singular: 'Category' }),
        },
        users: {
            usingFile: async (id: string) => {
                asked.users++;
                return id === FILE ? [
                    { id: 'u1', name: 'Ada', email: 'ada@example.com', avatar: `/media/${FILE}/ada.png` },
                    { id: 'u2', name: '', email: 'bob@example.com', avatar: null },
                ] : [];
            },
        },
    };
    return { cms: cms as never, asked };
}

describe('where a media file is used', () => {
    it('lists the terms whose fields name it, the user whose picture it is and the users whose fields name it', async () => {
        const { cms } = site();
        expect(await mediaUsage(cms, FILE, userPrincipal('admin', ['admin'], ['*']))).toEqual([
            { title: 'Travel', href: '/dashboard/terms/categories/t1', kind: 'Category', status: '' },
            { title: 'Ada', href: '/dashboard/users/u1', kind: 'Profile picture', status: '' },
            { title: 'bob@example.com', href: '/dashboard/users/u2', kind: 'User', status: '' },
        ]);
        expect(await mediaUsage(cms, 'another-file', userPrincipal('admin', ['admin'], ['*']))).toEqual([]);
    });

    it('names users only to people who manage users', async () => {
        const { cms, asked } = site();
        const uses = await mediaUsage(cms, FILE, userPrincipal('editor', ['editor'], ['cms:media', 'cms/*']));
        expect(uses.map(use => use.kind)).toEqual(['Category']);
        expect(asked).toEqual({ terms: 1, users: 0 });
    });

    it('lists the entries that show it, over several pages', async () => {
        const { cms } = site();
        const all = Array.from({ length: 150 }, (_, index) => ({ id: `p${index}`, title: `Post ${index}`, status: 'published', image: index === 140 ? FILE : null }));
        const limits: number[] = [];
        Object.assign(cms, {
            collections: { all: () => [{ name: 'posts', singular: 'Post' }] },
            schema: { resource: () => ({ id: 'cms/posts', titleField: 'title', fields: { title: { kind: 'string' }, image: { kind: 'string', media: true } } }) },
            resource: () => ({ list: async ({ limit, offset }: { limit: number; offset: number }) => {
                limits.push(limit);
                return { records: all.slice(offset, offset + limit), more: offset + limit < all.length };
            } }),
        });
        const uses = await mediaUsage(cms, FILE, userPrincipal('editor', ['editor'], ['cms/*']));
        expect(uses[0]).toEqual({ title: 'Post 140', href: '/dashboard/content/posts/p140', kind: 'Post', status: 'published' });
        expect(Math.max(...limits)).toBeLessThanOrEqual(100);
    });
});
