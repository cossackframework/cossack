import { expectTypeOf, it } from 'vitest';
import type { RecordMeta, RecordOf, RecordShape } from '@cossackframework/cms';
import type { CmsHost, PluginCms } from '@cossackframework/cms/server/internal';
import type { userPrincipal } from '@cossackframework/cms';

declare module '@cossackframework/cms' {
    interface CmsRecords { 'typed/items': RecordMeta & { readonly title: string; readonly price: number | null } }
}

it('types the records of a known resource only', () => {
    const check = async (cms: CmsHost, plugin: PluginCms, principal: ReturnType<typeof userPrincipal>, id: string) => {
        const items = cms.resource('typed/items');
        const item = await items.create({ title: 'One' }, { principal });
        expectTypeOf(item.price).toEqualTypeOf<number | null>();
        expectTypeOf((await items.list({ where: { price: { gte: 2 } }, order: { field: 'title' } }, { principal })).records[0]!.title).toEqualTypeOf<string>();
        expectTypeOf(await plugin.resource('typed/items').get(id, { principal })).toEqualTypeOf<RecordOf<'typed/items'> | null>();
        // @ts-expect-error No such field.
        item.titel;
        // @ts-expect-error No such field.
        await items.update(id, { titel: 'x' }, { principal, expectedRevision: 1 });
        // @ts-expect-error No such field.
        await items.list({ where: { cost: 1 } }, { principal });
        const other = await cms.resource(id).create({ anything: 1 }, { principal });
        expectTypeOf(other).toEqualTypeOf<RecordShape>();
        const any: RecordShape = item;
        return any;
    };
    expectTypeOf(check).toBeFunction();
});
