import { beforeAll, describe, expect, it } from 'vitest';
import type { RomeDB } from '@cossackframework/romedb';
import { contentModule, createCMS, DEFAULT_ROLES, type CmsHost, memoryPeople } from '../src/server/index';
import { live, romedbService } from './helpers';

/**
 * Each read is a round trip to the database: on RomeDB Cloud it costs the network's latency. What
 * a page needs and can know up front is read side by side, so a page waits about one round trip
 * for it, not one per read. Every read here is slowed down, so reads that waited on each other
 * would never overlap.
 */
function overlapping(db: RomeDB): { db: RomeDB; most(): number; reset(): void } {
    let running = 0;
    let most = 0;
    const wrapped = new Proxy(db, {
        get(target, property) {
            if (property === 'read') return async (...args: Parameters<RomeDB['read']>) => {
                running++; most = Math.max(most, running);
                try {
                    await new Promise(done => setTimeout(done, 20));
                    return await target.read(...args);
                } finally { running--; }
            };
            const value = Reflect.get(target, property, target) as unknown;
            return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
    });
    return { db: wrapped, most: () => most, reset: () => { most = 0; } };
}

describe.skipIf(!live)('round trips', () => {
    const service = romedbService();
    let cms: CmsHost;
    let reads: ReturnType<typeof overlapping>;
    let clock = Date.UTC(2026, 10, 13, 9, 0);

    beforeAll(async () => {
        reads = overlapping(service.database());
        cms = createCMS({ people: memoryPeople(),  db: reads.db, modules: [contentModule], now: () => clock });
        expect((await cms.migrate()).failed).toBeUndefined();
        await cms.ready({ force: true });
        for (const role of DEFAULT_ROLES) await cms.users.defineRole({ ...role, permissions: [...role.permissions] });
    }, 60_000);

    it('reads users beside their roles', async () => {
        const ada = await cms.users.create({ email: 'ada@example.com', name: 'Ada', roles: ['editor', 'author'] });
        const bob = await cms.users.create({ email: 'bob@example.com', name: 'Bob', roles: ['editor'] });
        reads.reset();
        const found = await cms.users.getMany([ada.id, bob.id, 'nobody']);
        // Who they are comes from the people port; the CMS reads their field values and slugs side by side.
        expect(reads.most()).toBe(2);
        expect([...found.keys()].sort()).toEqual([ada.id, bob.id].sort());
        expect(found.get(ada.id)!.roles).toEqual(['author', 'editor']);
        expect(found.get(bob.id)!.assignments.map(role => role.id)).toEqual(['editor']);
        expect(found.get(bob.id)!.permissions).toContain('cms:media');
        expect(found.get(ada.id)!.permissions).toContain('cms/posts:create');
        // A user without roles has none, and no role is read for them.
        const carol = await cms.users.create({ email: 'carol@example.com', name: 'Carol', roles: [] });
        expect((await cms.users.getMany([carol.id])).get(carol.id)).toMatchObject({ roles: [], permissions: [] });
    });

    it('reloads the site definitions with its reads side by side', async () => {
        clock += 60_000;
        reads.reset();
        await cms.ready();
        // Collections and taxonomies in one request, beside the field groups: each read in flight takes one of
        // the client's 32 places, which every request of the isolate shares. The plugins' activation and the
        // settings are read by the steps that need them: started beside these, they stopped a Worker from answering.
        expect(reads.most()).toBe(2);
        expect(cms.collections().map(collection => collection.name)).toContain('posts');
    });
});

/** Every request the database gets, by its first statement. */
function recorded(db: RomeDB): { db: RomeDB; requests: string[] } {
    const requests: string[] = [];
    const wrapped = new Proxy(db, {
        get(target, property) {
            const value = Reflect.get(target, property, target) as unknown;
            if (typeof value !== 'function') return value;
            const bound = (value as (...args: unknown[]) => unknown).bind(target);
            if (property !== 'read' && property !== 'write') return bound;
            return (statements: Parameters<RomeDB['read']>[0], ...rest: unknown[]) => {
                requests.push(`${String(property)}: ${statements[0]!.rql.replace(/\s+/g, ' ')}`);
                return bound(statements, ...rest);
            };
        },
    });
    return { db: wrapped, requests };
}

/**
 * Every entry write queues an event, and its delivery runs the host's handlers: webhooks, cache
 * purges, automations. On a site that has none of them a handler asks once and stops: it reads
 * nothing for a message nobody gets, and queues no row that no handler takes.
 */
describe.skipIf(!live)('round trips of an entry event nothing listens to', () => {
    const service = romedbService();
    let cms: CmsHost;
    let log: ReturnType<typeof recorded>;

    beforeAll(async () => {
        log = recorded(service.database());
        cms = createCMS({ people: memoryPeople(), db: log.db, modules: [contentModule], siteUrl: 'https://quiet.example' });
        expect((await cms.migrate()).failed).toBeUndefined();
        for (const role of DEFAULT_ROLES) await cms.users.defineRole({ ...role, permissions: [...role.permissions] });
        while ((await cms.outbox.dispatch({ limit: 100 })).delivered.length) { /* the first search build */ }
    }, 60_000);

    it('asks for automations once, reads nothing for them and queues no purge', async () => {
        const editor = (await cms.users.principal((await cms.users.create({ email: 'editor@example.com', name: 'Editor', roles: ['editor'] })).id))!;
        expect(cms.purge.heard).toBe(false);
        for (const title of ['One', 'Two', 'Three']) await cms.resource('cms/posts').create({ title, status: 'published' }, { principal: editor });
        log.requests.length = 0;
        const report = await cms.outbox.dispatch({ limit: 100 });
        expect(report.delivered).toHaveLength(3);
        const count = (pattern: RegExp) => log.requests.filter(request => pattern.test(request)).length;
        // Created and published are two automation events of one delivery: one read answers for both.
        expect(count(/^read: .* FROM cms_automations /)).toBe(3);
        // The user who acted and their author page are for an automation's message.
        expect(count(/cms_authors|user_fields/)).toBe(0);
        expect(count(/^write: INSERT INTO cms_outbox /)).toBe(0);
        // A purge asked for by hand is told to nobody either.
        await cms.purge.everything('manual');
        expect(count(/^write: INSERT INTO cms_outbox /)).toBe(0);
        const waiting = await log.db.read([{ rql: 'SELECT count(*) FROM cms_outbox WHERE delivered_at IS NULL' }]);
        expect(Number(waiting.results[0]!.rows[0]![0])).toBe(0);
    });
});
