import { noteMail, type Note } from '@cossackframework/cms/internal';
import type { CmsHost } from '@cossackframework/cms/server';
import type { NoteAnnouncedEvent } from '@cossackframework/cms/server/internal';

export async function announceNoteEvent(cms: CmsHost, event: NoteAnnouncedEvent): Promise<void> {
    const note = await cms.notes.get(event.noteId);
    if (!note) return;
    await announceNote(cms, { kind: event.kind, note }, event.context);
}

export interface NoteContext {
    /** The configured origin. When it is null, emails carry no link. */
    readonly origin: string | null;
    readonly route: string;
    readonly collection: string | null;
    readonly title: string;
    readonly author: string;
}

export async function announceNote(cms: CmsHost, change: { readonly kind: 'created' | 'resolved'; readonly note: Note }, context: NoteContext): Promise<void> {
    const { note } = change;
    const path = `/dashboard/content/${context.route}/${note.recordId}?notes=open`;
    const url = context.origin ? `${context.origin}${path}` : path;
    const event = change.kind === 'created' ? 'note.created' : 'note.resolved';
    if (context.collection && await cms.webhooks.wants([event], context.collection).catch(() => false)) {
        await cms.webhooks.enqueue({
            event, eventId: change.kind === 'created' ? `note:${note.id}:created` : `note:${note.id}:resolved:${note.resolvedAt ?? 0}`, at: cms.now(), collection: context.collection,
            entry: { id: note.recordId, title: context.title, url }, note: { ...note },
        }).catch(error => console.warn('[cms] a note webhook could not be queued', error));
    }
    if (change.kind !== 'created' || !cms.mail || !(await cms.settings.get('writing.notesEmail').catch(() => false))) return;
    const people = await cms.users.getMany(await cms.notes.mentioned(note.id));
    if (!people.size) return;
    const site = String((await cms.settings.get('general.siteTitle').catch(() => '')) ?? '');
    const message = noteMail({ author: context.author, title: context.title, body: note.body, quote: note.quote, url: context.origin ? url : '', reply: note.parentId !== null, site });
    for (const person of people.values()) {
        if (person.status !== 'active' || !person.email || !(await mayReadNotes(cms, note, person.id))) continue;
        await cms.mail.send({ kind: 'note', to: person.email, from: cms.mail.from, subject: message.subject, text: message.text }).catch(error => console.warn(`[cms] the note email to ${person.email} failed`, error));
    }
}

async function mayReadNotes(cms: CmsHost, note: Note, userId: string): Promise<boolean> {
    try {
        const principal = await cms.users.principal(userId);
        if (!principal) return false;
        const repository = cms.resource(note.resource);
        const record = await repository.get(note.recordId, { principal });
        return record !== null && await repository.canUpdate(record, { principal });
    } catch { return false; }
}
