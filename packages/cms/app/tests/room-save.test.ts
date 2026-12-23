import { expect, it, vi } from 'vitest';
import { collectionResource, posts, userPrincipal } from '@cossackframework/cms';

vi.mock('virtual:cossack-plugins', () => ({ default: [] }));
vi.stubGlobal('env', (_name: string, fallback: string) => fallback);
vi.stubGlobal('__', (text: string) => text);

const { EntryRoom } = await import('../src/cms/collab/room');

const PEER = 'peer_one1';

function entryRoom() {
    let record = { id: 'one', rev: 1, createdAt: 1, updatedAt: 1, title: 'Old', slug: 'old', excerpt: 'Old', status: 'draft' } as Record<string, unknown>;
    const resource = collectionResource(posts);
    const cms = {
        collection: () => posts, collections: () => [posts], resourceById: () => resource,
        resource: () => ({ get: async () => record }),
        languages: async () => ({ default: 'en', all: ['en'] }), settings: { get: async () => true },
        taxonomies: { getMany: async () => new Map() }, users: { get: async () => null },
        drafts: { save: vi.fn(async () => undefined), get: async () => null },
    };
    const room = new EntryRoom() as any;
    Object.assign(room, {
        contextOf: () => ({ cms, principal: userPrincipal('ada', ['editor'], ['cms/*']) }), broadcastEvent: vi.fn(),
        load: async () => undefined, cmsHost: cms, view: { route: 'posts', taxonomies: [], publishable: true, fields: [], restricted: [] },
        resourceId: 'cms/posts', entryId: 'one', scalarFields: new Set(['title', 'slug', 'excerpt']), values: { title: 'Old', slug: 'old', excerpt: 'Old' }, rev: 1, baseRev: 1,
    });
    return { room, save: (fields: Record<string, unknown>) => { record = { ...record, ...fields, rev: Number(record.rev) + 1 }; } };
}

it('keeps an edit that arrives while another person saves', async () => {
    const { room, save } = entryRoom();
    await room.set(PEER, 'title', 'New title');
    const { change, values } = await room.draft();
    await room.set(PEER, 'excerpt', 'Typed during the save');
    save({ title: values.title, excerpt: values.excerpt, slug: 'new-title' });

    const after = await room.saved(PEER, change);
    expect(after.values).toMatchObject({ title: 'New title', slug: 'new-title', excerpt: 'Typed during the save' });
    expect([after.rev, room.dirty]).toEqual([2, true]);

    const second = await room.draft();
    save({ excerpt: second.values.excerpt });
    const done = await room.saved(PEER, second.change);
    expect([done.values.excerpt, room.dirty]).toEqual(['Typed during the save', false]);
    clearTimeout(room.persistTimer);
});

it('loads the saved entry when the room is reset', async () => {
    const { room } = entryRoom();
    await room.set(PEER, 'title', 'Unwanted');
    expect((await room.reload()).values.title).toBe('Old');
    expect(room.dirty).toBe(false);
    clearTimeout(room.persistTimer);
});
