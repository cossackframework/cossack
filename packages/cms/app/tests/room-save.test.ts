import { expect, it, vi } from 'vitest';
import { posts, userPrincipal } from '@cossackframework/cms';
import { collectionResource } from '@cossackframework/cms/internal';

vi.mock('virtual:cossack-plugins', () => ({ default: [] }));
vi.stubGlobal('env', (_name: string, fallback: string) => fallback);
vi.stubGlobal('__', (text: string) => text);

const { EntryRoom } = await import('../src/cms/collab/room');

const PEER = 'peer_one1';

function entryRoom() {
    let record = { id: 'one', rev: 1, createdAt: 1, updatedAt: 1, title: 'Old', slug: 'old', excerpt: 'Old', status: 'draft' } as Record<string, unknown>;
    const resource = collectionResource(posts);
    const cms = {
        collections: { get: () => posts, all: () => [posts] }, schema: { resource: () => resource },
        resource: () => ({ get: async () => record }),
        languages: { get: async () => ({ default: 'en', all: ['en'] }) }, settings: { get: async () => true },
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

it('applies rich text steps in the order they arrive', async () => {
    const { room } = entryRoom();
    const paragraph = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    const insert = (at: number, text: string) => ({ stepType: 'replace', from: at, to: at, slice: { content: [{ type: 'text', text }] } });
    Object.assign(room, { richFields: new Set(['body']), values: { ...room.values, body: paragraph('b') } });

    const [first, second] = await Promise.all([
        room.steps(PEER, 'body', 0, [insert(1, 'a')], 'ada'),
        room.steps(PEER, 'body', 0, [insert(2, 'c')], 'bob'),
    ]);
    expect(first).toEqual({ status: 'accepted', version: 1 });
    expect(second.status).toBe('behind');
    expect(await room.steps(PEER, 'body', 1, [insert(3, 'c')], 'bob')).toEqual({ status: 'accepted', version: 2 });
    expect((await room.richText('body')).doc.content[0].content[0].text).toBe('abc');
    expect(room.values.body.content[0].content[0].text).toBe('abc');
    clearTimeout(room.persistTimer);
});

it('merges text that two people type at the same time', async () => {
    const { room } = entryRoom();
    expect(await room.set(PEER, 'title', 'Old hat', 'Old')).toEqual({ applied: true });
    await room.set(PEER, 'title', 'My Old', 'Old');
    expect(room.values.title).toBe('My Old hat');
    expect(room.broadcastEvent).toHaveBeenLastCalledWith('set', PEER, 'title', 'My Old hat');
    await room.set(PEER, 'title', 'Last');
    expect(room.values.title).toBe('Last');

    Object.assign(room, { blockFields: new Set(['content']), values: { ...room.values, content: [{ _id: 'p', type: 'core/paragraph', data: { text: 'one two' } }] } });
    const patch = { kind: 'patch', field: 'content', id: 'p', path: 'data.text', base: 'one two' };
    await room.tree(PEER, { ...patch, value: 'one two three' });
    const { hash } = await room.tree(PEER, { ...patch, value: 'zero one two' });
    expect(room.values.content[0].data.text).toBe('zero one two three');
    const { base: _base, ...op } = patch;
    expect(room.broadcastEvent).toHaveBeenLastCalledWith('tree', PEER, { ...op, value: 'zero one two three' }, hash);
    expect((await room.tree(PEER, { ...patch, base: 'x'.repeat(70_000), value: 'a' })).applied).toBe(false);
    clearTimeout(room.persistTimer);
});
