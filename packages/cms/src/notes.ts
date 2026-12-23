import { CmsError } from './errors';

export const NOTE_STATUSES = Object.freeze(['open', 'resolved'] as const);
export type NoteStatus = (typeof NOTE_STATUSES)[number];

export const NOTE_LIMITS = Object.freeze({
    body: 4000,
    quote: 200,
    perEntry: 500,
    mentions: 20,
});

export type NoteTarget =
    | { readonly kind: 'entry' }
    | { readonly kind: 'field'; readonly field: string }
    | { readonly kind: 'block'; readonly field: string; readonly block: string }
    | { readonly kind: 'text'; readonly path: string };

export interface NoteRange {
    readonly from: number;
    readonly to: number;
}

export interface Note {
    readonly id: string;
    readonly resource: string;
    readonly recordId: string;
    readonly parentId: string | null;
    readonly userId: string;
    readonly target: string;
    readonly range: NoteRange | null;
    readonly quote: string;
    /** Plain text. A mention is `@[Name](userId)`. */
    readonly body: string;
    readonly status: NoteStatus;
    readonly resolvedBy: string | null;
    readonly resolvedAt: number | null;
    readonly createdAt: number;
    readonly updatedAt: number;
}

export interface NoteThread {
    readonly root: Note;
    readonly replies: readonly Note[];
}

const NAME = /^[a-z][a-zA-Z0-9_]{0,62}$/;
const FIELD = /^[a-z][a-zA-Z0-9_.]{0,100}$/;
const ID = /^[A-Za-z0-9_-]{1,80}$/;

export function formatNoteTarget(target: NoteTarget): string {
    switch (target.kind) {
        case 'entry': return 'entry';
        case 'field': return `field:${target.field}`;
        case 'block': return `block:${target.field}:${target.block}`;
        case 'text': return `text:${target.path}`;
    }
}

export function parseNoteTarget(text: unknown): NoteTarget | null {
    if (typeof text !== 'string' || text.length > 200) return null;
    if (text === 'entry') return { kind: 'entry' };
    const [kind, ...rest] = text.split(':');
    if (kind === 'field' && rest.length === 1 && FIELD.test(rest[0]!)) return { kind: 'field', field: rest[0]! };
    if (kind === 'block' && rest.length === 2 && NAME.test(rest[0]!) && ID.test(rest[1]!)) return { kind: 'block', field: rest[0]!, block: rest[1]! };
    if (kind === 'text' && rest.length) {
        const path = rest.join(':');
        if (/^[a-z][a-zA-Z0-9_]{0,62}(?::[A-Za-z0-9_-]{1,80}\.[a-z][a-zA-Z0-9_]{0,62})?$/.test(path)) return { kind: 'text', path };
    }
    return null;
}

export function noteBlock(target: NoteTarget): { field: string; block: string } | null {
    if (target.kind === 'block') return { field: target.field, block: target.block };
    if (target.kind === 'text') {
        const match = /^([^:]+):([^.]+)\./.exec(target.path);
        if (match) return { field: match[1]!, block: match[2]! };
    }
    return null;
}

export function noteField(target: NoteTarget): string | null {
    if (target.kind === 'entry') return null;
    if (target.kind === 'text') return target.path.split(':')[0]!;
    return target.field;
}

export function checkNoteBody(value: unknown): string {
    const body = (typeof value === 'string' ? value : '').replace(/\r\n?/g, '\n').trim();
    if (!body) throw new CmsError('CMS_VALIDATION', 'Write a note.', { fields: { body: 'Write a note.' } });
    if ([...body].length > NOTE_LIMITS.body) throw new CmsError('CMS_VALIDATION', `Notes can be at most ${NOTE_LIMITS.body} characters.`, { fields: { body: `At most ${NOTE_LIMITS.body} characters.` } });
    return body;
}

export function checkNoteRange(value: unknown): NoteRange | null {
    if (!value || typeof value !== 'object') return null;
    const { from, to } = value as { from?: unknown; to?: unknown };
    if (typeof from !== 'number' || typeof to !== 'number' || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) return null;
    return { from, to };
}

export function checkNoteQuote(value: unknown): string {
    return (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim().slice(0, NOTE_LIMITS.quote);
}

const MENTION = /@\[([^\]\n]{1,100})\]\(([A-Za-z0-9_-]{1,80})\)/g;

export function mentionsIn(body: string): string[] {
    const ids: string[] = [];
    for (const match of body.matchAll(MENTION)) if (!ids.includes(match[2]!)) ids.push(match[2]!);
    return ids.slice(0, NOTE_LIMITS.mentions);
}

export function noteParts(body: string): ({ kind: 'text'; text: string } | { kind: 'mention'; name: string; user: string })[] {
    const parts: ({ kind: 'text'; text: string } | { kind: 'mention'; name: string; user: string })[] = [];
    let at = 0;
    for (const match of body.matchAll(MENTION)) {
        if (match.index > at) parts.push({ kind: 'text', text: body.slice(at, match.index) });
        parts.push({ kind: 'mention', name: match[1]!, user: match[2]! });
        at = match.index + match[0].length;
    }
    if (at < body.length) parts.push({ kind: 'text', text: body.slice(at) });
    return parts;
}

export function mentionToken(user: { readonly id: string; readonly name: string }): string {
    return `@[${user.name.replace(/[\]\n]/g, ' ').slice(0, 100)}](${user.id})`;
}

export function noteThreads(notes: readonly Note[]): NoteThread[] {
    const replies = new Map<string, Note[]>();
    for (const note of notes) if (note.parentId) (replies.get(note.parentId) ?? replies.set(note.parentId, []).get(note.parentId)!).push(note);
    return notes.filter(note => !note.parentId).map(root => ({ root, replies: (replies.get(root.id) ?? []).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)) }));
}

export type NoteAction =
    | { readonly kind: 'create'; readonly target: string; readonly range?: NoteRange | null; readonly quote?: string; readonly body: string; readonly parentId?: string | null }
    | { readonly kind: 'edit'; readonly id: string; readonly body: string }
    | { readonly kind: 'resolve' | 'reopen' | 'remove'; readonly id: string }
    | { readonly kind: 'move'; readonly moves: readonly { readonly id: string; readonly range: NoteRange }[] };

export function checkNoteAction(value: unknown): NoteAction {
    const action = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const id = () => { if (typeof action.id !== 'string' || !ID.test(action.id)) throw new CmsError('CMS_VALIDATION', 'Which note?'); return action.id; };
    switch (action.kind) {
        case 'create': {
            const target = typeof action.target === 'string' ? action.target : 'entry';
            if (!parseNoteTarget(target)) throw new CmsError('CMS_VALIDATION', 'The note has no place to go.');
            const parentId = typeof action.parentId === 'string' && ID.test(action.parentId) ? action.parentId : null;
            return { kind: 'create', target, range: checkNoteRange(action.range), quote: checkNoteQuote(action.quote), body: checkNoteBody(action.body), parentId };
        }
        case 'edit': return { kind: 'edit', id: id(), body: checkNoteBody(action.body) };
        case 'resolve': case 'reopen': case 'remove': return { kind: action.kind, id: id() };
        case 'move': {
            const moves = (Array.isArray(action.moves) ? action.moves : []).slice(0, 100).flatMap(move => {
                const entry = move && typeof move === 'object' ? move as Record<string, unknown> : {};
                const range = checkNoteRange(entry.range);
                return typeof entry.id === 'string' && ID.test(entry.id) && range ? [{ id: entry.id, range }] : [];
            });
            return { kind: 'move', moves };
        }
        default: throw new CmsError('CMS_VALIDATION', 'Unknown note action.');
    }
}

export function notePlainText(body: string): string {
    return noteParts(body).map(part => part.kind === 'mention' ? `@${part.name}` : part.text).join('');
}

export function noteMail(input: { readonly author: string; readonly title: string; readonly body: string; readonly quote: string; readonly url: string; readonly reply: boolean; readonly site: string }): { subject: string; text: string } {
    const title = input.title.trim() || 'an entry';
    const subject = `${input.author} ${input.reply ? 'replied to a note on' : 'left you a note on'} “${title}”`.replace(/[\r\n]+/g, ' ').slice(0, 300);
    const lines = [
        `${input.author} ${input.reply ? 'replied to a note on' : 'left a note on'} “${title}”${input.site ? ` (${input.site})` : ''}:`,
        '',
        ...(input.quote ? [`On “${input.quote}”:`, ''] : []),
        notePlainText(input.body),
        '',
        input.url ? `Open the entry's notes: ${input.url}` : 'Open the entry in the dashboard to see its notes.',
    ];
    return { subject, text: lines.join('\n') };
}

/** Returns the occurrence nearest to `near`, or -1. */
export function findQuote(text: string, quote: string, near: number): number {
    if (!quote) return -1;
    let best = -1;
    let from = 0;
    for (;;) {
        const at = text.indexOf(quote, from);
        if (at === -1) break;
        if (best === -1 || Math.abs(at - near) < Math.abs(best - near)) best = at;
        from = at + 1;
    }
    return best;
}
