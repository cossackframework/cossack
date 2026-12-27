import { isCmsError, systemPrincipal } from '@cossackframework/cms';
import { type CmsHost, type CmsNetwork } from '@cossackframework/cms/server';
import { networkSite } from '@cossackframework/cms/server/internal';
import type { ORM } from '@cossackframework/database';
import * as ormFactory from '@/orm/factory';
import { withMainORM } from '#app/tenants';
import { refreshUpdateCheck } from './updates';
import { networkFor, updateSettingsOf, type CmsBindings } from './index';

const CURSOR = 'maintenance.cursor';
const NOTED_ENTRIES = 50;
const notedCursors = new WeakMap<CmsHost, number>();

/** A Node project exports `getORM`, one ORM for the process. A Workers project exports `createRequestORM`. */
async function withMainDatabase(env: CmsBindings, work: () => Promise<void>): Promise<void> {
    const open = (name: string) => (ormFactory as Record<string, unknown>)[name] as ((env: CmsBindings) => Promise<ORM>) | undefined;
    const shared = open('getORM');
    if (shared) return withMainORM(await shared(env), env, work);
    const orm = await open('createRequestORM')!(env);
    try { await withMainORM(orm, env, work); } finally { await orm.close(); }
}

export async function runNetworkMaintenance(env: CmsBindings, options: { warm?: boolean; budgetMs?: number } = {}): Promise<void> {
    const network = networkFor(env);
    if (options.warm) await network.main.db.warm().catch(() => undefined);
    if (!(await network.main.schema.installed())) return;
    await withMainDatabase(env, () => maintainNetwork(network, options));
}

async function maintainNetwork(network: CmsNetwork, options: { warm?: boolean; budgetMs?: number }): Promise<void> {
    const started = Date.now();
    await runMaintenance(network.main);
    const updates = updateSettingsOf(network);
    if (updates?.check) await refreshUpdateCheck(network, updates).catch(error => console.error('[cms] the update check failed', error));
    if (!network.multisite) return;
    await network.purgeDeleted().catch(error => console.error('[cms] could not purge deleted sites', error));
    if (!(await network.enabled())) return;
    let cursor = (await network.state<string>(CURSOR)) ?? '';
    for (const site of await network.sites.inTurn(cursor)) {
        if (Date.now() - started > (options.budgetMs ?? 20_000)) break;
        await network.inSite(networkSite(site), () => runMaintenance(network.hostOf(networkSite(site)), options)).catch(error => console.error(`[cms] maintenance of site ${site.id} failed`, error));
        cursor = site.id;
    }
    await network.setState(CURSOR, cursor);
}

/** `warm` starts a sleeping RomeDB Cloud database. Use it only from a schedule. */
export async function runMaintenance(cms: CmsHost, options: { warm?: boolean } = {}): Promise<void> {
    if (options.warm) await cms.db.warm().catch(() => undefined);
    if (!(await cms.schema.installed())) return;
    const recovery = await cms.db.recoverPending({ limit: 50 }).catch(error => {
        console.error('[cms] recovering unconfirmed writes failed', error);
        return null;
    });
    if (recovery?.unreadable.length) console.warn(`[cms] ${recovery.unreadable.length} unconfirmed write(s) could not be read: ${recovery.unreadable.join(', ')}`);
    for (const step of [
        () => cms.entries.runSchedule(),
        () => cms.schedules.tick(),
        () => cms.outbox.dispatch({ limit: 50 }),
        () => cms.webhooks.dispatch({ limit: 20 }),
        () => cms.outbox.prune(),
        () => cms.webhooks.prune(),
        () => cms.previews.purgeExpired(),
        () => cms.attempts.purge(),
        () => cms.autosaves.purge(),
        () => cms.drafts.purge(),
        () => purgeOrphanNotes(cms),
        () => cms.traffic.prune(),
        () => cms.audit.prune(),
        () => cms.forms.maintain(),
        () => cms.files?.sweep(),
    ]) {
        try { await step(); } catch (error) {
            if (isCmsError(error, 'CMS_UNAVAILABLE')) throw error;
            console.error('[cms] a maintenance step failed', error);
        }
    }
}

async function purgeOrphanNotes(cms: CmsHost): Promise<void> {
    const cursor = notedCursors.get(cms) ?? 0;
    const entries = await cms.notes.entries(NOTED_ENTRIES, cursor).catch(() => []);
    let kept = entries.length;
    const principal = systemPrincipal('maintenance');
    for (const entry of entries) {
        let exists = true;
        // The resource of a disabled plugin throws here. Keep its notes.
        try { exists = (await cms.resource(entry.resource).get(entry.recordId, { principal })) !== null; } catch { exists = true; }
        if (!exists) await cms.notes.purgeEntry(entry.resource, entry.recordId).then(() => { kept--; }, () => undefined);
    }
    notedCursors.set(cms, entries.length < NOTED_ENTRIES ? 0 : cursor + kept);
}
