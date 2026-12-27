import { describe, expect, it } from 'vitest';
import { describeProps } from '../src/shared/child-target';

class Link { next: unknown; other: unknown; constructor(public id: number) {} }
const chain = (create: (id: number) => any) => {
    const first = create(0);
    let last = first;
    for (let id = 1; id < 200; id++) { const next = create(id); last.next = next; last.other = next; last = next; }
    return { first, last };
};

describe('describeProps', () => {
    it.each([['instances', (id: number) => new Link(id)], ['plain objects', (id: number) => ({ id })]])('reads shared %s once', (_, create) => {
        const { first, last } = chain(create);
        const before = describeProps({ first }, true);
        expect(before.first).toMatch(/^#/);
        last.id = -1;
        expect(describeProps({ first }, true)).not.toEqual(before);
    });

    it('stops at a cycle', () => {
        const node: Record<string, unknown> = { id: 1 };
        node.self = node;
        expect(describeProps({ node })).toEqual({});
        expect(describeProps({ node }, true)).toEqual({ node: '{"id":1}' });
    });

    it('leaves out a class instance, which the browser gets as plain data', () => {
        expect(describeProps({ link: new Link(1), id: 1, at: new Date(0), pick: () => {} })).toEqual({ id: '1', at: '#' + describeProps({ at: new Date(0) }).at!.slice(1) });
        expect(describeProps({ link: { toJSON: () => 1 } })).toEqual({});
    });

    it('sees a change deep in long data', () => {
        const order = (name: string) => ({ items: [{ product: { name, tags: ['a long tag name', 'another long tag'] } }] });
        expect(describeProps({ order: order('Tea') })).toEqual(describeProps({ order: order('Tea') }));
        expect(describeProps({ order: order('Tea') })).not.toEqual(describeProps({ order: order('Mug') }));
    });
});
