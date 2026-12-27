import { Client, Component, Cossack, OnEvent, OnWindow, Server, State, defineServerMiddleware } from '@cossackframework/core';
import { html, type TemplateResult } from '@cossackframework/renderer';
import type { Context, MiddlewareHandler } from 'hono';
import { applyTreeOp, CmsError, hasPermission, isCmsError, PERMISSIONS, systemPrincipal, treeHash, type Block, type Principal, type RichTextDoc, type TreeOp } from '@cossackframework/cms';
import {
    checkNoteAction, checkPresence, expiredPeers, findBlock, groupPeers, htmlBlocksChanged, livePeers, mergeValue, parseRichTextPath, participantColor,
    richTextProblem, stableJson, StepLog, updateBlock, type Note, type NoteAction, type NoteRange, type Participant, type PeerPresence, type PeerState,
} from '@cossackframework/cms/internal';
import type { CmsHost } from '@cossackframework/cms/server';
import { editorView, entryValues, routeResource } from '../content';
import type { EditorValues, EditorView } from '../editor';
import { collabEditors } from '../rich-text-field';
import type { CollabTransport, StepsResult } from '../rich-text.client';
import { mailOrigin } from '../seo';
import { avatarStack, type Someone } from './presence';
import type { ProseMirrorNode } from './room-editor';

/** Every Worker start loads this file, so load ProseMirror only when someone edits rich text. */
const roomEditor = () => import('./room-editor');
type RoomEditor = Awaited<ReturnType<typeof roomEditor>>;

const PEER = /^[A-Za-z0-9_-]{8,64}$/;
const PEERS_PER_USER = 50;
const PEER_OWNERS_MAX = 10_000;
const PEER_GRACE = 24 * 60 * 60 * 1000;
const VALUE_MAX = 64 * 1024;
const STEPS_MAX = 500;
const PERSIST_IDLE = 1000;
const PERSIST_MAX = 5000;
const EDITORS_EVERY = 30_000;
const HEARTBEAT = 15_000;
/** The guard runs for each frame to each peer, so cache its answers. */
const RECENT_ACCESS = new Map<string, { checked: number; until: number }>();
const ACCESS_TTL = 5000;
export const ACCESS_GRACE = 3 * ACCESS_TTL;
export const ACCESS_BACKOFF = 1000;

export function clearRoomAccess(): void { RECENT_ACCESS.clear(); }

const forbidden = (c: Context) => c.json({ error: 'Forbidden', code: 'COSSACK_RPC_FORBIDDEN' }, 403);

export function entryScope(c: Context): string {
    const collection = c.req.param('collection');
    const id = c.req.param('id');
    const site = (c.get('site') as { id?: string } | undefined)?.id ?? 'main';
    if (!collection || !id || id === 'new') throw Object.assign(new Error('An entry room needs a saved entry.'), { authorizationCode: 'COSSACK_AUTH_FORBIDDEN' });
    return `site:${site}:${collection}:${id}`;
}

export const requireEntryEditor: MiddlewareHandler = defineServerMiddleware(async (c, next) => {
    const cms = c.get('cms') as CmsHost | undefined;
    const principal = c.get('principal') as Principal | undefined;
    const route = c.req.param('collection');
    const id = c.req.param('id');
    if (!cms || !principal || principal.kind !== 'user' || !route || !id || id === 'new') return forbidden(c);
    const key = `${principal.id}:${(c.get('site') as { id?: string } | undefined)?.id ?? 'main'}:${route}:${id}`;
    const now = Date.now();
    const previous = RECENT_ACCESS.get(key);
    if (!previous || previous.until <= now) {
        let allowed = false;
        try {
            const { resource } = routeResource(cms, route);
            const repository = cms.resource(resource.id);
            const record = await repository.get(id, { principal });
            allowed = record !== null && await repository.canUpdate(record, { principal });
        } catch (error) {
            const passing = !isCmsError(error) || ((error.code === 'CMS_UNAVAILABLE' || error.code === 'CMS_UNCERTAIN') && !error.lasting);
            if (!passing || !previous || now - previous.checked > ACCESS_GRACE) { RECENT_ACCESS.delete(key); return forbidden(c); }
            console.warn('[cms] the room could not check access again; it keeps the last answer for now', error);
            RECENT_ACCESS.set(key, { checked: previous.checked, until: now + ACCESS_BACKOFF });
            await next();
            return;
        }
        if (!allowed) { RECENT_ACCESS.delete(key); return forbidden(c); }
        if (RECENT_ACCESS.size >= 1000) for (const [entry, kept] of RECENT_ACCESS) if (now - kept.checked > ACCESS_GRACE) RECENT_ACCESS.delete(entry);
        RECENT_ACCESS.set(key, { checked: now, until: now + ACCESS_TTL });
    }
    await next();
});

export interface RoomSnapshot {
    values: EditorValues;
    versions: Record<string, number>;
    hashes: Record<string, string>;
    rev: number;
    change: number;
    peers: PeerState[];
    notes: Note[];
    people: Record<string, Someone>;
}

export type NoteChange =
    | { kind: 'created'; note: Note; author: Someone }
    | { kind: 'edited'; note: Note }
    | { kind: 'status'; note: Note }
    | { kind: 'removed'; ids: string[] }
    | { kind: 'moved'; moves: { id: string; range: NoteRange }[] };

export interface RoomHandle {
    readonly peer: string;
    /** With `base`, the text that `value` was typed from, the room merges the change. */
    set(field: string, value: unknown, base?: string): Promise<{ applied: boolean }>;
    tree(op: TreeOp): Promise<{ applied: boolean; hash: string }>;
    blocks(field: string): Promise<{ blocks: Block[]; hash: string }>;
    transport(path: string): CollabTransport;
    fresh(): Promise<RoomSnapshot>;
    presence(state: PeerPresence): void;
    /** `since` is the `change` of the snapshot that the save started from. */
    saved(since: number | undefined): Promise<void>;
    reload(): Promise<void>;
    note(action: NoteAction): Promise<Note | null>;
}

export type EntryRoomProps = {
    onReady(handle: RoomHandle): void;
    onSnapshot(snapshot: RoomSnapshot, options: { initial: boolean; resets: readonly string[]; rejoined?: boolean }): void;
    onSet(peer: string, field: string, value: unknown): void;
    onTree(peer: string, op: TreeOp, hash: string): void;
    onPeers(peers: readonly PeerState[], self: string): void;
    onSaved(by: string, rev: number): void;
    onNote(change: NoteChange): void;
    onStatus(status: { connected: boolean; dirty: boolean; diverged: boolean; oversized: boolean }): void;
};

type ServerBlocksResult = { blocks: Block[]; hash: string };

@Component({ transport: 'websocket', scope: entryScope, middlewares: [requireEntryEditor] })
export class EntryRoom extends Cossack<EntryRoomProps> {
    @State() rev = 0;
    @State() dirty = false;
    @State() diverged = false;
    @State() oversized = false;
    @State() participants: Participant[] = [];

    private cmsHost: CmsHost | undefined;
    private view: EditorView | undefined;
    private resourceId = '';
    private entryId = '';
    private values: EditorValues = {};
    private scalarFields = new Set<string>();
    private blockFields = new Set<string>();
    private richFields = new Set<string>();
    private restricted = new Set<string>();
    private richKeys = new Map<string, Set<string>>();
    private docs = new Map<string, ProseMirrorNode>();
    private logs = new Map<string, StepLog>();
    private roomPeers = new Map<string, PeerState>();
    private peerOwners = new Map<string, string>();
    private ownedPeers = new Map<string, number>();
    private peerSeen = new Map<string, number>();
    private notes: Note[] = [];
    private people = new Map<string, Someone>();
    private baseRev = 0;
    private entryLoading: Promise<void> | undefined;
    private persistTimer: ReturnType<typeof setTimeout> | undefined;
    private persistSince = 0;
    private editorsTimer: ReturnType<typeof setInterval> | undefined;

    private contextOf(): { cms: CmsHost; principal: Principal & { kind: 'user' } } {
        const cms = this.c.get('cms') as CmsHost;
        const principal = this.c.get('principal') as Principal;
        if (!cms || principal?.kind !== 'user') throw new Error('The room needs a signed-in editor.');
        return { cms, principal };
    }

    private load(cms: CmsHost): Promise<void> {
        return this.entryLoading ??= (async () => {
            const route = this.c.req.param('collection') ?? '';
            const id = this.c.req.param('id') ?? '';
            const view = await editorView(cms, route);
            const { resource } = routeResource(cms, route);
            const record = await cms.resource(resource.id).get(id, { principal: systemPrincipal('collab') });
            if (!record) throw new Error('The entry does not exist.');
            this.cmsHost = cms;
            this.view = view;
            this.resourceId = resource.id;
            this.entryId = id;
            this.restricted = new Set(view.restricted);
            for (const field of view.fields) {
                if (this.restricted.has(field.name)) continue;
                if (field.kind === 'blocks') this.blockFields.add(field.name);
                else if (field.kind === 'richtext' && !field.multiple) this.richFields.add(field.name);
            }
            for (const option of view.blocks) {
                const keys = option.fields.filter(field => field.kind === 'richtext').map(field => field.name);
                if (keys.length) this.richKeys.set(option.name, new Set(keys));
            }
            const values = this.shared(await entryValues(cms, view, record));
            for (const name of Object.keys(values)) if (!this.blockFields.has(name) && !this.richFields.has(name)) this.scalarFields.add(name);
            this.rev = record.rev;
            this.baseRev = record.rev;
            const draft = await cms.drafts.get(resource.id, id).catch(() => null);
            if (draft && draft.at > record.updatedAt && draft.baseRev === record.rev && Object.keys(draft.values).length) {
                this.values = { ...values, ...this.shared(draft.values) };
                for (const [path, version] of Object.entries(draft.versions)) if (Number.isSafeInteger(version) && version >= 0) this.logs.set(path, new StepLog(version));
                this.dirty = true;
            } else this.values = values;
            this.notes = await cms.notes.forEntry(resource.id, id).catch(() => []);
            await this.know(cms, this.notes.map(note => note.userId));
        })().catch(error => { this.entryLoading = undefined; throw error; });
    }

    private shared(values: EditorValues): EditorValues {
        return Object.fromEntries(Object.entries(values).filter(([name]) => !this.restricted.has(name)));
    }

    private async know(cms: CmsHost, userIds: readonly string[]): Promise<void> {
        const missing = [...new Set(userIds)].filter(id => !this.people.has(id));
        if (!missing.length) return;
        const users = await cms.users.getMany(missing).catch(() => new Map());
        for (const id of missing) {
            const user = users.get(id);
            this.people.set(id, { user: id, name: user?.name || __('Unnamed user'), avatar: user?.avatar ?? null, color: participantColor(id) });
        }
    }

    private richTextAt(path: string): { field: string; block?: { id: string; key: string } } | null {
        const parsed = parseRichTextPath(path);
        if (!parsed) return null;
        if (parsed.block) {
            if (!this.blockFields.has(parsed.field)) return null;
            const block = findBlock((this.values[parsed.field] as Block[] | undefined) ?? [], parsed.block.id);
            if (!block || !this.richKeys.get(block.type)?.has(parsed.block.key)) return null;
            return parsed;
        }
        return this.richFields.has(parsed.field) ? parsed : null;
    }

    private docJson(path: { field: string; block?: { id: string; key: string } }, values: EditorValues = this.values): RichTextDoc | null {
        const value = path.block
            ? findBlock((values[path.field] as Block[] | undefined) ?? [], path.block.id)?.data[path.block.key]
            : values[path.field];
        return value && typeof value === 'object' && (value as RichTextDoc).type === 'doc' ? value as RichTextDoc : null;
    }

    private docAt(editor: RoomEditor, path: string, at: { field: string; block?: { id: string; key: string } }): ProseMirrorNode {
        let doc = this.docs.get(path);
        if (!doc) {
            doc = editor.openDocument(this.docJson(at));
            this.docs.set(path, doc);
        }
        return doc;
    }

    private logAt(path: string): StepLog {
        let log = this.logs.get(path);
        if (!log) { log = new StepLog(); this.logs.set(path, log); }
        return log;
    }

    private writeDoc(at: { field: string; block?: { id: string; key: string } }, doc: RichTextDoc): void {
        if (at.block) {
            const { id, key } = at.block;
            this.values = { ...this.values, [at.field]: updateBlock((this.values[at.field] as Block[] | undefined) ?? [], id, block => ({ ...block, data: { ...block.data, [key]: doc } })) };
        } else this.values = { ...this.values, [at.field]: doc };
    }

    private versions(): Record<string, number> {
        return Object.fromEntries([...this.logs].map(([path, log]) => [path, log.version]));
    }

    private hashes(): Record<string, string> {
        return Object.fromEntries([...this.blockFields].map(field => [field, treeHash((this.values[field] as Block[] | undefined) ?? [])]));
    }

    private snapshot(): RoomSnapshot {
        return { values: this.values, versions: this.versions(), hashes: this.hashes(), rev: this.rev, change: this.change, peers: [...this.roomPeers.values()], notes: this.notes, people: Object.fromEntries(this.people) };
    }

    private change = 0;
    private fieldChanges = new Map<string, number>();

    private changed(field: string): void {
        this.fieldChanges.set(field, ++this.change);
        this.schedulePersist();
    }

    private schedulePersist(): void {
        this.dirty = true;
        const now = Date.now();
        if (!this.persistSince) this.persistSince = now;
        if (this.persistTimer) clearTimeout(this.persistTimer);
        const wait = Math.max(0, Math.min(PERSIST_IDLE, this.persistSince + PERSIST_MAX - now));
        this.persistTimer = setTimeout(() => { void this.persist(); }, wait);
    }

    private async persist(): Promise<void> {
        this.persistTimer = undefined;
        this.persistSince = 0;
        const cms = this.cmsHost;
        if (!cms) return;
        try {
            await cms.drafts.save(this.resourceId, this.entryId, { baseRev: this.baseRev, values: this.values, versions: this.versions(), editors: this.editors() });
            if (this.oversized) this.oversized = false;
        } catch (error) {
            if ((error as { code?: string }).code === 'CMS_LIMIT') { if (!this.oversized) this.oversized = true; }
            else console.error('[cms] the shared draft could not be written', error);
        }
    }

    private editors(): string[] {
        return [...new Set(livePeers(this.roomPeers.values(), Date.now()).map(peer => peer.user))];
    }

    private presenceChanged(): void {
        for (const id of expiredPeers(this.roomPeers.values(), Date.now())) {
            this.roomPeers.delete(id);
            // Keep the owner, so another user cannot claim the ID of an idle tab.
            this.broadcastEvent('left', id);
        }
        const participants = groupPeers(this.roomPeers.values());
        if (stableJson(participants) !== stableJson(this.participants)) this.participants = participants;
        if (this.roomPeers.size && !this.editorsTimer) this.editorsTimer = setInterval(() => { this.presenceChanged(); void this.reportEditors(); }, EDITORS_EVERY);
        if (!this.roomPeers.size && this.editorsTimer) { clearInterval(this.editorsTimer); this.editorsTimer = undefined; }
    }

    private async reportEditors(): Promise<void> {
        const cms = this.cmsHost;
        if (!cms) return;
        await cms.drafts.editing(this.resourceId, this.entryId, this.editors()).catch(() => undefined);
    }

    private async checkDivergence(cms: CmsHost): Promise<void> {
        const record = await cms.resource(this.resourceId).get(this.entryId, { principal: systemPrincipal('collab') }).catch(() => null);
        const diverged = !record || record.rev !== this.baseRev;
        if (diverged !== this.diverged) this.diverged = diverged;
    }

    /** Loads the saved entry. Fields that changed after `since` keep the value of the room. */
    private async restart(cms: CmsHost, resets: string[], since = Infinity): Promise<RoomSnapshot> {
        const record = await cms.resource(this.resourceId).get(this.entryId, { principal: systemPrincipal('collab') });
        if (!record) throw new Error('The entry does not exist.');
        const values = this.shared(await entryValues(cms, this.view!, record));
        for (const [field, change] of this.fieldChanges) {
            if (change > since && stableJson(values[field] ?? null) !== stableJson(this.values[field] ?? null)) values[field] = this.values[field];
            else this.fieldChanges.delete(field);
        }
        for (const [path, log] of this.logs) {
            const at = parseRichTextPath(path);
            if (!at || stableJson(this.docJson(at)) !== stableJson(this.docJson(at, values)) || resets.includes(path)) {
                this.logs.set(path, new StepLog(log.version + 1000));
                this.docs.delete(path);
                if (!resets.includes(path)) resets.push(path);
            }
        }
        this.values = values;
        this.rev = record.rev;
        this.baseRev = record.rev;
        this.dirty = this.fieldChanges.size > 0;
        this.diverged = false;
        await this.persist();
        return this.snapshot();
    }

    private ownPeer(peer: unknown, principal: Principal & { kind: 'user' }): string | null {
        if (typeof peer !== 'string' || !PEER.test(peer)) return null;
        const owner = this.peerOwners.get(peer);
        if (owner !== undefined) {
            if (owner !== principal.id) return null;
            this.peerSeen.set(peer, Date.now());
            return peer;
        }
        if ((this.ownedPeers.get(principal.id) ?? 0) >= PEERS_PER_USER && !this.releaseSilent(owned => owned === principal.id)) return null;
        if (this.peerOwners.size >= PEER_OWNERS_MAX && !this.releaseSilent(() => true, Date.now() - PEER_GRACE)) return null;
        this.peerOwners.set(peer, principal.id);
        this.peerSeen.set(peer, Date.now());
        this.ownedPeers.set(principal.id, (this.ownedPeers.get(principal.id) ?? 0) + 1);
        return peer;
    }

    private releaseSilent(matches: (owner: string) => boolean, silentSince = Infinity): boolean {
        for (const [id, owner] of this.peerOwners) {
            if (this.roomPeers.has(id) || !matches(owner) || (this.peerSeen.get(id) ?? 0) >= silentSince) continue;
            this.releasePeer(id);
            return true;
        }
        return false;
    }

    private releasePeer(id: string): void {
        const owner = this.peerOwners.get(id);
        if (owner === undefined) return;
        this.peerOwners.delete(id);
        this.peerSeen.delete(id);
        const count = (this.ownedPeers.get(owner) ?? 1) - 1;
        if (count > 0) this.ownedPeers.set(owner, count); else this.ownedPeers.delete(owner);
    }

    private async peerState(cms: CmsHost, peer: string, userId: string, presence: unknown): Promise<PeerState> {
        const user = await cms.users.get(userId).catch(() => null);
        const state: PeerState = { peer, user: userId, name: user?.name || __('Unnamed user'), avatar: user?.avatar ?? null, color: participantColor(userId), at: Date.now(), presence: checkPresence(presence) };
        this.people.set(userId, { user: userId, name: state.name, avatar: state.avatar, color: state.color });
        return state;
    }

    @Server()
    async join(peer: unknown, presence: unknown): Promise<RoomSnapshot> {
        const { cms, principal } = this.contextOf();
        await this.load(cms);
        if (!this.ownPeer(peer, principal)) throw new Error('Invalid peer.');
        const state = await this.peerState(cms, peer as string, principal.id, presence);
        this.notes = await cms.notes.forEntry(this.resourceId, this.entryId).catch(() => this.notes);
        await this.know(cms, this.notes.map(note => note.userId));
        this.roomPeers.set(peer as string, state);
        this.presenceChanged();
        this.broadcastEvent('presence', state);
        void this.reportEditors();
        await this.checkDivergence(cms);
        return this.snapshot();
    }

    private htmlRefused(principal: Principal, next: unknown, previous: unknown): boolean {
        return !hasPermission(principal, PERMISSIONS.unfilteredHtml) && htmlBlocksChanged(next, previous);
    }

    @Server()
    async set(peer: unknown, field: unknown, input: unknown, base?: unknown): Promise<{ applied: boolean }> {
        const { cms, principal } = this.contextOf();
        await this.load(cms);
        if (!this.ownPeer(peer, principal) || typeof field !== 'string' || !this.scalarFields.has(field) || stableJson(input).length > VALUE_MAX || (base !== undefined && stableJson(base).length > VALUE_MAX)) return { applied: false };
        const value = mergeValue(base, input, this.values[field]);
        if (this.htmlRefused(principal, value, this.values[field])) return { applied: false };
        this.values = { ...this.values, [field]: value };
        this.changed(field);
        this.broadcastEvent('set', peer, field, value);
        return { applied: true };
    }

    @Server()
    async tree(peer: unknown, op: unknown): Promise<{ applied: boolean; hash: string }> {
        const { cms, principal } = this.contextOf();
        await this.load(cms);
        const checked = this.ownPeer(peer, principal) ? this.checkOp(op) : null;
        const field = checked?.field ?? '';
        const current = (this.values[field] as Block[] | undefined) ?? [];
        if (!checked) return { applied: false, hash: treeHash(current) };
        const next = applyTreeOp(current, checked);
        if (!next || this.htmlRefused(principal, next, current)) return { applied: false, hash: treeHash(current) };
        this.values = { ...this.values, [field]: next };
        for (const path of this.docs.keys()) if (path.startsWith(`${field}:`) && !this.richTextAt(path)) { this.docs.delete(path); this.logs.delete(path); }
        this.changed(field);
        const hash = treeHash(next);
        this.broadcastEvent('tree', peer, this.merged(checked, next), hash);
        return { applied: true, hash };
    }

    private merged(op: TreeOp, blocks: readonly Block[]): TreeOp {
        if (op.kind !== 'patch' || op.base === undefined) return op;
        const { base: _base, ...rest } = op;
        return { ...rest, value: findBlock(blocks, op.id)?.data[op.path.slice(5)] };
    }

    private checkOp(value: unknown): TreeOp | null {
        if (!value || typeof value !== 'object') return null;
        const { base, ...op } = value as Record<string, unknown>;
        if (stableJson(op).length > VALUE_MAX || (base !== undefined && (typeof base !== 'string' || stableJson(base).length > VALUE_MAX))) return null;
        if (typeof op.field !== 'string' || !this.blockFields.has(op.field)) return null;
        const id = typeof op.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(op.id) ? op.id : null;
        const anchor = (entry: unknown): entry is string | null => entry === null || (typeof entry === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(entry));
        switch (op.kind) {
            case 'insert': return op.block && typeof op.block === 'object' && anchor(op.parent) && anchor(op.after) ? { kind: 'insert', field: op.field, block: op.block as Block, parent: op.parent, after: op.after } : null;
            case 'move': return id && anchor(op.parent) && anchor(op.after) ? { kind: 'move', field: op.field, id, parent: op.parent, after: op.after } : null;
            case 'remove': return id ? { kind: 'remove', field: op.field, id } : null;
            case 'patch': {
                if (!id || typeof op.path !== 'string') return null;
                const block = findBlock((this.values[op.field] as Block[] | undefined) ?? [], id);
                if (block && op.path.startsWith('data.') && this.richKeys.get(block.type)?.has(op.path.slice(5))) return null;
                return { kind: 'patch', field: op.field, id, path: op.path, ...('value' in op ? { value: op.value } : {}), ...(base !== undefined && op.path.startsWith('data.') ? { base: base as string } : {}) };
            }
            default: return null;
        }
    }

    @Server()
    async blocks(field: unknown): Promise<ServerBlocksResult> {
        const { cms } = this.contextOf();
        await this.load(cms);
        const blocks = typeof field === 'string' && this.blockFields.has(field) ? (this.values[field] as Block[] | undefined) ?? [] : [];
        return { blocks, hash: treeHash(blocks) };
    }

    @Server()
    async steps(peer: unknown, path: unknown, version: unknown, steps: unknown, clientID: unknown): Promise<StepsResult> {
        const { cms, principal } = this.contextOf();
        const [editor] = await Promise.all([roomEditor(), this.load(cms)]);
        const at = typeof path === 'string' ? this.richTextAt(path) : null;
        if (!at || !this.ownPeer(peer, principal) || typeof clientID !== 'string' || clientID.length > 64 || !Number.isSafeInteger(version) || !Array.isArray(steps) || steps.length > STEPS_MAX) return { status: 'reload' };
        const log = this.logAt(path as string);
        if (!log.accepts(version as number)) {
            const since = log.since(version as number);
            return since ? { status: 'behind', ...since } : { status: 'reload' };
        }
        if (!steps.length) return { status: 'accepted', version: log.version };
        let doc = this.docAt(editor, path as string, at);
        const before = doc;
        try {
            for (const json of steps) {
                const result = editor.applyStep(doc, json);
                if (result.failed || !result.doc) return { status: 'reload' };
                doc = result.doc;
            }
        } catch { return { status: 'reload' }; }
        // ProseMirror attribute objects have no prototype. The validator needs plain objects.
        const json = JSON.parse(JSON.stringify(doc.toJSON())) as RichTextDoc;
        const problem = richTextProblem(json);
        if (problem || this.htmlRefused(principal, json, before.toJSON())) return { status: 'reload' };
        this.docs.set(path as string, doc);
        this.writeDoc(at, json);
        const next = log.push(steps, clientID);
        this.changed(at.field);
        this.broadcastEvent('steps', path, steps, steps.map(() => clientID), next);
        return { status: 'accepted', version: next };
    }

    @Server()
    async draft(): Promise<RoomSnapshot> {
        const { cms } = this.contextOf();
        await this.load(cms);
        return this.snapshot();
    }

    @Server()
    async richText(path: unknown): Promise<{ doc: RichTextDoc | null; version: number }> {
        const { cms, principal } = this.contextOf();
        const [editor] = await Promise.all([roomEditor(), this.load(cms)]);
        const at = typeof path === 'string' ? this.richTextAt(path) : null;
        if (!at) return { doc: null, version: 0 };
        return { doc: JSON.parse(JSON.stringify(this.docAt(editor, path as string, at).toJSON())) as RichTextDoc, version: this.logAt(path as string).version };
    }

    @Server()
    async presence(peer: unknown, state: unknown): Promise<void> {
        const { cms, principal } = this.contextOf();
        await this.load(cms);
        if (!this.ownPeer(peer, principal)) return;
        const known = this.roomPeers.get(peer as string);
        const next: PeerState = known ? { ...known, at: Date.now(), presence: checkPresence(state) } : await this.peerState(cms, peer as string, principal.id, state);
        this.roomPeers.set(peer as string, next);
        this.presenceChanged();
        this.broadcastEvent('presence', next);
    }

    @Server()
    async note(peer: unknown, action: unknown): Promise<Note | null> {
        const { cms, principal } = this.contextOf();
        await this.load(cms);
        if (!this.ownPeer(peer, principal)) throw new CmsError('CMS_VALIDATION', 'Invalid peer.');
        const input = checkNoteAction(action);
        const tell = (change: NoteChange) => this.broadcastEvent('note', change);
        const announcement = {
            origin: mailOrigin(this.c), route: this.c.req.param('collection') ?? '', collection: this.resourceId.startsWith('cms/') ? this.resourceId.slice(4) : null,
            title: String(this.values[this.view?.titleField ?? 'title'] ?? ''), author: this.people.get(principal.id)?.name ?? principal.id,
        };
        const current = (id: string) => {
            const note = this.notes.find(entry => entry.id === id);
            if (!note) throw new CmsError('CMS_NOT_FOUND', 'The note no longer exists.');
            return note;
        };
        switch (input.kind) {
            case 'create': {
                const note = await cms.notes.create({ resource: this.resourceId, recordId: this.entryId, userId: principal.id, target: input.target, range: input.range ?? null, quote: input.quote ?? '', body: input.body, parentId: input.parentId ?? null }, { announce: announcement });
                cms.outbox.written();
                await this.know(cms, [principal.id]);
                this.notes = [...this.notes.map(entry => entry.id === note.parentId ? { ...entry, updatedAt: note.createdAt } : entry), note];
                tell({ kind: 'created', note, author: this.people.get(principal.id)! });
                return note;
            }
            case 'edit': {
                if (current(input.id).userId !== principal.id) throw new CmsError('CMS_FORBIDDEN', 'Only its author changes a note.');
                const note = await cms.notes.edit(input.id, input.body);
                if (!note) throw new CmsError('CMS_NOT_FOUND', 'The note no longer exists.');
                this.notes = this.notes.map(entry => entry.id === note.id ? note : entry.id === note.parentId ? { ...entry, updatedAt: note.updatedAt } : entry);
                tell({ kind: 'edited', note });
                return note;
            }
            case 'resolve':
            case 'reopen': {
                if (current(input.id).parentId) throw new CmsError('CMS_VALIDATION', 'Resolve the thread, not a reply.');
                const note = await cms.notes.setStatus(input.id, input.kind === 'resolve' ? 'resolved' : 'open', principal.id, { announce: announcement });
                if (!note) throw new CmsError('CMS_NOT_FOUND', 'The note no longer exists.');
                this.notes = this.notes.map(entry => entry.id === note.id ? note : entry);
                tell({ kind: 'status', note });
                if (note.status === 'resolved') cms.outbox.written();
                return note;
            }
            case 'remove': {
                const note = current(input.id);
                if (note.userId !== principal.id && !hasPermission(principal, PERMISSIONS.manageUsers)) throw new CmsError('CMS_FORBIDDEN', 'Only its author or an administrator removes a note.');
                await cms.notes.remove(note.id);
                const ids = [note.id, ...this.notes.filter(entry => entry.parentId === note.id).map(entry => entry.id)];
                this.notes = this.notes.filter(entry => !ids.includes(entry.id));
                tell({ kind: 'removed', ids });
                return null;
            }
            case 'move': {
                const moves = input.moves.filter(move => { const note = this.notes.find(entry => entry.id === move.id); return !!note && !note.parentId && note.target.startsWith('text:'); });
                if (!moves.length) return null;
                await cms.notes.move(moves);
                this.notes = this.notes.map(entry => { const move = moves.find(candidate => candidate.id === entry.id); return move ? { ...entry, range: move.range } : entry; });
                tell({ kind: 'moved', moves: moves.map(move => ({ id: move.id, range: move.range })) });
                return null;
            }
        }
    }

    @Server()
    async leave(peer: unknown): Promise<void> {
        const { principal } = this.contextOf();
        const own = this.ownPeer(peer, principal);
        if (!own) return;
        const present = this.roomPeers.delete(own);
        this.releasePeer(own);
        if (!present) return;
        this.presenceChanged();
        this.broadcastEvent('left', own);
        void this.reportEditors();
    }

    @Server()
    async saved(peer: unknown, since?: unknown): Promise<RoomSnapshot> {
        const { cms, principal } = this.contextOf();
        await this.load(cms);
        const resets: string[] = [];
        const snapshot = await this.restart(cms, resets, typeof since === 'number' ? since : undefined);
        const user = await cms.users.get(principal.id).catch(() => null);
        this.broadcastEvent('saved', user?.name || principal.id, snapshot.rev, snapshot, resets, this.ownPeer(peer, principal) ?? '');
        return snapshot;
    }

    @Server()
    async reload(): Promise<RoomSnapshot> {
        const { cms } = this.contextOf();
        await this.load(cms);
        const resets: string[] = [];
        const snapshot = await this.restart(cms, resets);
        this.broadcastEvent('reloaded', snapshot, resets);
        return snapshot;
    }

    // The renderer assigns props onto the instance, so a method here must not share a name with a prop.
    private peerId = '';
    private joined = false;
    private wasOpen = false;
    private current: PeerPresence = {};
    private peers = new Map<string, PeerState>();
    private heartbeat: ReturnType<typeof setInterval> | undefined;
    private joining: Promise<void> | undefined;

    onMount() {
        this.peerId = crypto.randomUUID();
        void this.enter(0);
        this.heartbeat = setInterval(() => {
            if (!this.joined) return;
            void this.presence(this.peerId, this.current).catch(() => undefined);
            this.forget(expiredPeers(this.peers.values(), Date.now()));
        }, HEARTBEAT);
    }

    /** The clock of the room can differ, so stamp peers with the clock of this tab. */
    @Client()
    private hear(peers: readonly PeerState[]): void {
        const now = Date.now();
        for (const peer of peers) this.peers.set(peer.peer, { ...peer, at: now });
        this.props.onPeers([...this.peers.values()], this.peerId);
    }

    @Client()
    private forget(ids: readonly string[]): void {
        let gone = false;
        for (const id of ids) if (this.peers.delete(id)) gone = true;
        if (gone) this.props.onPeers([...this.peers.values()], this.peerId);
    }

    onCleanup() {
        if (this.heartbeat) clearInterval(this.heartbeat);
        if (this.joined) void this.leave(this.peerId).catch(() => undefined);
    }

    @OnWindow('pagehide')
    @Client()
    goodbye() {
        if (this.joined) void this.leave(this.peerId).catch(() => undefined);
    }

    @Client()
    private enter(attempt: number): Promise<void> {
        return this.joining ??= (async () => {
            try {
                const snapshot = await this.join(this.peerId, this.current);
                const initial = !this.joined;
                this.joined = true;
                this.peers = new Map();
                this.hear(snapshot.peers);
                if (initial) this.props.onReady(this.handle());
                this.props.onSnapshot(snapshot, { initial, resets: initial ? [] : Object.keys(snapshot.versions), rejoined: !initial });
                if (!initial) for (const path of Object.keys(snapshot.versions)) { const editor = collabEditors.get(path); if (editor?.collab && editor.collab.version !== snapshot.versions[path]) void editor.collab.reload(); }
                this.status();
            } catch {
                if (attempt < 20 && !this.isDestroyed()) setTimeout(() => { this.joining = undefined; void this.enter(attempt + 1); }, Math.min(5000, 250 * 2 ** attempt));
            } finally { this.joining = undefined; }
        })();
    }

    @Client()
    private isDestroyed(): boolean {
        return (this as unknown as { _phase?: string })._phase === 'Destroyed';
    }

    @Client()
    updated(changed: Map<string | number | symbol, unknown>) {
        super.updated(changed);
        const open = this.realtime.websocket.state === 'open';
        if (open && !this.wasOpen && this.joined) void this.enter(0);
        if (open !== this.wasOpen) { this.wasOpen = open; this.status(); }
        if (changed.has('dirty') || changed.has('diverged') || changed.has('oversized')) this.status();
    }

    @Client()
    private status(): void {
        this.props.onStatus({ connected: this.joined && this.realtime.websocket.state === 'open', dirty: this.dirty, diverged: this.diverged, oversized: this.oversized });
    }

    @Client()
    private handle(): RoomHandle {
        const room = this;
        return {
            peer: this.peerId,
            set: (field, value, base) => room.set(room.peerId, field, value, base),
            tree: op => room.tree(room.peerId, op),
            blocks: field => room.blocks(field),
            transport: path => ({
                steps: (version, steps, clientID) => room.steps(room.peerId, path, version, steps, clientID),
                document: () => room.richText(path),
            }),
            fresh: () => room.draft(),
            presence: state => {
                room.current = { ...room.current, ...state };
                if (room.joined) void room.presence(room.peerId, room.current).catch(() => undefined);
            },
            saved: async since => { await room.saved(room.peerId, since); },
            reload: async () => { await room.reload(); },
            note: action => room.note(room.peerId, action),
        };
    }

    @OnEvent('set')
    private receiveSet(peer: string, field: string, value: unknown) {
        this.props.onSet(peer, field, value);
    }

    @OnEvent('tree')
    private receiveTree(peer: string, op: TreeOp, hash: string) {
        this.props.onTree(peer, op, hash);
    }

    @OnEvent('steps')
    private receiveSteps(path: string, steps: unknown[], clientIDs: (string | number)[], version: number) {
        collabEditors.get(path)?.collab?.receive(version, steps, clientIDs);
    }

    @OnEvent('presence')
    private receivePresence(peer: PeerState) {
        this.hear([peer]);
    }

    @OnEvent('left')
    private receiveLeft(peer: string) {
        this.forget([peer]);
    }

    @OnEvent('note')
    private receiveNote(change: NoteChange) {
        this.props.onNote(change);
    }

    @OnEvent('saved')
    private receiveSaved(by: string, rev: number, snapshot: RoomSnapshot, resets: string[], peer: string) {
        this.props.onSnapshot(snapshot, { initial: false, resets });
        for (const path of resets) void collabEditors.get(path)?.collab?.reload();
        if (peer !== this.peerId) this.props.onSaved(by, rev);
    }

    @OnEvent('reloaded')
    private receiveReloaded(snapshot: RoomSnapshot, resets: string[]) {
        this.props.onSnapshot(snapshot, { initial: false, resets });
        for (const path of resets) void collabEditors.get(path)?.collab?.reload();
    }

    render(): TemplateResult | null {
        const me = this.peers.get(this.peerId)?.user ?? '';
        const everyone = [...this.participants.filter(participant => participant.user === me), ...this.participants.filter(participant => participant.user !== me)];
        if (!everyone.length) return null;
        return html`<div class="flex items-center gap-2" data-room-participants=${everyone.length}>${avatarStack(everyone, { size: 16, max: 5, label: __('In this entry'), self: me })}</div>`;
    }
}
