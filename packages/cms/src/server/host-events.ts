import type { Value } from '@cossackframework/romedb';
import { siteBindingScope, type BindingScopes } from '../bindings';
import { recordTitle } from '../forms';
import { afterCommit, formSubmitted, paymentEvent, type FormSubmittedEvent, type ResourceEvent, type WriteActor } from '../hooks';
import type { MenuItem } from '../menus';
import { systemPrincipal } from '../permissions';
import type { WebhookEvent } from '../webhooks';
import { pathRedirects } from './collections';
import { collectionDeleted } from './comments';
import type { CmsOptions } from './host';
import { CmsIndexNow } from './indexnow';
import type { HostKernel } from './kernel';
import { noteAnnounced } from './notes';
import { pathsMoved } from './path-moves';
import { paymentCompleted } from './payments';
import { sharedFields } from './shared-fields';
import { searchRebuild } from './site-search';

export function subscribeHost(kernel: HostKernel, options: CmsOptions): void {
    kernel.hooks.addAction(searchRebuild, (event, context) => kernel.host.search.step(event, context.signal ? { signal: context.signal } : {}), { plugin: 'cms-search' });
    kernel.hooks.addAction(afterCommit, event => queueWebhooks(kernel, event), { plugin: 'cms' });
    kernel.hooks.addAction(afterCommit, event => pingIndexNow(kernel, event), { plugin: 'cms' });
    // It has its own owner name, so a retry of another handler does not queue the purge twice.
    kernel.hooks.addAction(afterCommit, event => queuePurge(kernel, event), { plugin: 'cms-cache' });
    kernel.hooks.addAction(afterCommit, event => automate(kernel, event), { plugin: 'cms-automations' });
    kernel.hooks.addAction(formSubmitted, async event => { await kernel.host.automations.run('form.submitted', { form: event.form.slug, formTitle: event.form.title, submission: event.submission.id, values: event.submission.values, origin: event.origin ?? '' }, await automationScopes(kernel), event.eventId); }, { plugin: 'cms-automations' });
    kernel.hooks.addAction(paymentEvent, async event => { if (paymentCompleted(event)) await kernel.host.automations.run('payment.completed', { ...event, customerEmail: event.customerEmail ?? '', reference: event.reference ?? '', amount: event.amount ?? '', currency: event.currency ?? '' }, await automationScopes(kernel), event.eventId); }, { plugin: 'cms-automations' });
    kernel.hooks.addAction(paymentEvent, async event => {
        if (!paymentCompleted(event)) return;
        if (!(await kernel.host.webhooks.wants(['payment.completed'], ''))) return;
        const { object: _object, ...payment } = event;
        await kernel.host.webhooks.enqueue({ event: 'payment.completed', eventId: `${event.eventId}:payment.completed`, at: kernel.now(), collection: '', payment });
    }, { plugin: 'cms' });
    kernel.hooks.addAction(afterCommit, async event => { if (event.topic === 'resource.deleted') await kernel.host.comments.deleteForEntry(event.resource, event.id, event.at); }, { plugin: 'cms-comments' });
    kernel.hooks.addAction(afterCommit, async event => { if (event.topic === 'resource.deleted') await entryDeleted(kernel, event.resource, event.id, event.at); }, { plugin: 'cms-revisions' });
    kernel.hooks.addAction(collectionDeleted, event => kernel.host.comments.deleteForResource(event.resource, event.at), { plugin: 'cms-comments' });
    kernel.hooks.addAction(collectionDeleted, event => deleteRevisions(kernel, event.resource, event.at), { plugin: 'cms-revisions' });
    kernel.hooks.addAction(pathsMoved, async event => {
        // This isolate may hold the old path, so load the definitions again.
        await kernel.activation.ready({ force: true });
        if (event.kind === 'taxonomy') {
            const now = kernel.definitions.taxonomies.get(event.name)?.path;
            if (!now || now === event.from) return;
            await kernel.host.redirects.record([{ from: `/${event.from}`, to: `/${now}`, prefix: true }], event.by);
            // An older redirect away from this path would cause a loop.
            await kernel.host.redirects.dropPrefix(`/${now}`);
            return;
        }
        const after = kernel.definitions.collections.get(event.name);
        if (!after || after.path === event.from) return;
        await pathRedirects(kernel, { ...after, path: event.from }, after, event.by);
    }, { plugin: 'cms-paths' });
    const announceNote = options.announceNote;
    if (announceNote) kernel.hooks.addAction(noteAnnounced, event => announceNote(kernel.host, event), { plugin: 'cms-notes' });
    kernel.hooks.addAction(sharedFields, async (event, context) => {
        if (!kernel.definitions.visible.some(resource => resource.id === event.resource)) return;
        await kernel.definitions.repository(event.resource).sharedSideEffects(event, context.signal ? { signal: context.signal } : {});
    }, { plugin: 'cms-shared' });
    kernel.hooks.addAction(afterCommit, async event => {
        if (event.resource !== 'cms/forms') return;
        if (event.topic === 'resource.deleted') { await kernel.host.forms.dropTable(event.id); return; }
        if (!event.record) return;
        // The form may be deleted or changed by now, so load only this event's revision.
        const current = await kernel.definitions.repository('cms/forms').get(event.id, { principal: systemPrincipal('forms') });
        if (current && current.rev === event.revision) await kernel.host.forms.load(current);
    }, { plugin: 'cms' });
    kernel.hooks.addAction(formSubmitted, event => kernel.host.forms.notify(event), { plugin: 'cms' });
    kernel.hooks.addAction(formSubmitted, event => queueFormWebhooks(kernel, event), { plugin: 'cms' });
}

async function queueWebhooks(kernel: HostKernel, event: ResourceEvent): Promise<void> {
    const collection = event.resource.startsWith('cms/') ? kernel.definitions.collections.get(event.resource.slice(4)) : undefined;
    if (!collection) return;
    const publishable = collection.publishable !== false;
    const was = event.previousStatus === 'published';
    const is = event.record?.status === 'published';
    const events: WebhookEvent[] = event.topic === 'resource.created' ? ['entry.created', ...(publishable && is ? ['entry.published' as const] : [])]
        : event.topic === 'resource.deleted' ? ['entry.deleted']
        : publishable && !was && is ? ['entry.published'] : publishable && was && !is ? ['entry.unpublished'] : ['entry.updated'];
    if (!(await kernel.host.webhooks.wants(events, collection.name))) return;
    const url = event.record && (!publishable || is) ? (await kernel.host.entries.urls(collection, [event.record])).get(event.record.id) ?? null : null;
    const entry = event.record ? { ...event.record, url } : { id: event.id };
    for (const name of events) {
        await kernel.host.webhooks.enqueue({ event: name, eventId: `${event.eventId}:${name}`, at: event.at, collection: collection.name, entry, previousStatus: event.previousStatus ?? null });
    }
}

async function queueFormWebhooks(kernel: HostKernel, event: FormSubmittedEvent): Promise<void> {
    if (!(await kernel.host.webhooks.wants(['form.submitted'], 'forms'))) return;
    const { submission } = event;
    await kernel.host.webhooks.enqueue({
        event: 'form.submitted', eventId: `${event.eventId}:form.submitted`, at: event.at, collection: 'forms',
        form: { id: event.form.id, slug: event.form.slug, title: event.form.title },
        submission: { id: submission.id, status: submission.status, values: submission.values, meta: submission.meta, user: submission.user, createdAt: submission.createdAt, stored: event.stored },
    });
}

async function pingIndexNow(kernel: HostKernel, event: ResourceEvent): Promise<void> {
    const collection = event.resource.startsWith('cms/') ? kernel.definitions.collections.get(event.resource.slice(4)) : undefined;
    if (!collection || !(await kernel.host.settings.get('indexnow.enabled'))) return;
    if (!CmsIndexNow.concerns(event, collection)) return;
    const url = (await kernel.host.entries.urls(collection, [event.record!])).get(event.record!.id);
    if (url) await kernel.host.indexnow.submit([url]);
}

async function queuePurge(kernel: HostKernel, event: ResourceEvent): Promise<void> {
    if (!event.resource.startsWith('cms/') || !kernel.host.purge.heard) return;
    const name = event.resource.slice(4);
    const collection = kernel.definitions.collections.get(name);
    if (!collection) {
        await kernel.host.purge.everything(name);
        return;
    }
    const publishable = collection.publishable !== false;
    const shown = publishable ? event.previousStatus === 'published' || event.record?.status === 'published' : collection.visibility === 'public';
    if (!shown) return;
    if (event.topic !== 'resource.created' && await menusName(kernel, name, event.id)) {
        await kernel.host.purge.everything(`entry:${name}`);
        return;
    }
    const origin = kernel.host.indexnow.origin();
    const url = event.record && origin ? (await kernel.host.entries.urls(collection, [event.record])).get(event.record.id) : undefined;
    await kernel.host.purge.queue(`entry:${name}`, {
        tags: [kernel.host.purge.tag.entry(name, event.id), kernel.host.purge.tag.collection(name)],
        urls: url ? [`${origin}${url}`, `${origin}${url}${url.includes('?') ? '&' : '?'}format=md`] : [],
    });
}

async function menusName(kernel: HostKernel, collection: string, id: string): Promise<boolean> {
    const names = (items: readonly MenuItem[]): boolean => items.some(item => (item.kind === 'entry' && item.collection === collection && item.entry === id) || names(item.children));
    for (const summary of await kernel.host.menus.list()) {
        const menu = await kernel.host.menus.get(summary.id);
        if (menu && names(menu.items)) return true;
    }
    return false;
}

async function automate(kernel: HostKernel, event: ResourceEvent): Promise<void> {
    if (!event.resource.startsWith('cms/')) return;
    const name = event.resource.slice('cms/'.length);
    const collection = kernel.definitions.collections.get(name);
    if (!collection) return;
    const record = event.record;
    const kind = event.topic === 'resource.deleted' ? 'entry.deleted' : event.topic === 'resource.created' ? 'entry.created' : 'entry.updated';
    const published = collection.publishable !== false && event.topic !== 'resource.deleted' && record?.status === 'published' && event.previousStatus !== 'published';
    const matching = await kernel.host.automations.matching(published ? [kind, 'entry.published'] : [kind], { collection: name });
    if (!matching.length) return;
    const path = record ? (await kernel.host.entries.urls(collection, [record]).catch(() => new Map<string, string | null>())).get(record.id) ?? '' : '';
    const origin = kernel.host.indexnow.origin() ?? '';
    const vars = { collection: name, collectionLabel: collection.label, id: event.id, title: record ? recordTitle(record, 'title') : '', status: record?.status ?? '', path, url: path ? `${origin}${path}` : '', actor: event.actor.id, record };
    const scopes = await automationScopes(kernel, event.actor);
    await kernel.host.automations.run(kind, vars, scopes, event.eventId, matching);
    if (published) await kernel.host.automations.run('entry.published', vars, scopes, `${event.eventId}:published`, matching);
}

async function automationScopes(kernel: HostKernel, actor?: WriteActor): Promise<Omit<BindingScopes, 'entry'>> {
    const settings = await kernel.host.settings.all().catch(() => null);
    const account = actor?.kind !== 'user' ? null
        : await kernel.host.users.get(actor.id).catch(() => null);
    return { site: settings ? siteBindingScope(settings) : null, user: account ? { name: account.name, email: account.email } : null };
}

/** An entry created again with the same ID keeps what was written after the delete. */
async function entryDeleted(kernel: HostKernel, resource: string, id: string, deletedAt: number): Promise<void> {
    const again = kernel.definitions.resources.has(resource) ? await kernel.definitions.repository(resource).get(id, { principal: systemPrincipal('cleanup') }).catch(() => null) : null;
    const before = again ? Math.min(deletedAt, again.createdAt - 1) : deletedAt;
    const params = { $resource: resource, $record: id, $before: before };
    await deletePages(kernel, 'cms_revisions', 'resource = $resource AND record_id = $record AND at <= $before', params);
    await kernel.db.write([
        { rql: 'DELETE FROM cms_drafts WHERE resource = $resource AND record_id = $record AND at <= $before', params },
        { rql: 'DELETE FROM cms_autosaves WHERE resource = $resource AND record_id = $record AND at <= $before', params },
        { rql: 'DELETE FROM cms_preview_tokens WHERE resource = $resource AND record_id = $record AND created_at <= $before', params },
        { rql: 'DELETE FROM cms_note_mentions WHERE thread_id IN (SELECT id FROM cms_notes WHERE resource = $resource AND record_id = $record AND parent_id IS NULL AND created_at <= $before)', params },
        { rql: 'DELETE FROM cms_notes WHERE resource = $resource AND record_id = $record AND created_at <= $before', params },
    ], { kind: 'cms.revisions', retryConflicts: 5, workLimits: kernel.writeLimits });
}

async function deleteRevisions(kernel: HostKernel, resource: string, before: number): Promise<void> {
    await deletePages(kernel, 'cms_revisions', 'resource = $resource AND at <= $before', { $resource: resource, $before: before });
}

async function deletePages(kernel: HostKernel, table: 'cms_revisions', where: string, params: { [key: string]: Value }): Promise<void> {
    for (;;) {
        const result = await kernel.db.write([{ rql: `DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE ${where} LIMIT 500)`, params }], { kind: 'cms.revisions', retryConflicts: 5, workLimits: kernel.writeLimits });
        if (Number(result.results[0]!.affected) < 500) return;
    }
}
