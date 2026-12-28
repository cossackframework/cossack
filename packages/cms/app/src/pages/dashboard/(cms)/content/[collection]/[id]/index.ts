import { Cossack, Page, State, ClientState, Server, Client, On, OnWindow, PreventNavigation, type HeadValue, ClientVisibleError } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { Avatar, Button, Checkbox, Combobox, Icon, Input, Modal, NativeSelect, Textarea, CodeEditor, Tabs } from '@cossackframework/ui';
import { html, component, unsafeHTML, type TemplateResult } from '@cossackframework/renderer';
import {
    applyTreeOp, blockId, CORE_BLOCKS, treeHash, treeOps, systemPrincipal, fieldVisibility, hasPermission, isCmsError, mediaKind, recordTitle, PERMISSIONS,
    type Block, type BlockCondition, type Check, type EmbeddedBlock, type MediaKind, type RecordShape, type RichTextDoc, type TreeOp, richTextPlain,
} from '@cossackframework/cms';
import {
    ARTICLE_TYPES, entryAuthors, groupPeers, livePeers, mergeText, parsePatchKey, patchKey, PendingKeys, SharedTexts, richTextPath, parseRichTextPath, scalarKey,
    entryChecks, evaluateRule, findBlock, flattenBlocks, flattenGroupFields, formatBytes, languageName, recordSchema, renderSeoTemplate, richTextBlocks,
    TITLE_SEPARATORS, updateBlock, participantColor, formatNoteTarget, noteBlock, noteField, noteThreads, parseNoteTarget, type JsonSchema, type Note,
    type NoteAction, type NoteRange, type NoteStatus, type NoteThread, type Participant, type PeerPresence, type PeerState, type TextChange, blocksPlain,
    principalId,
} from '@cossackframework/cms/internal';
import { blockPanel } from '#app/cms/block-panel';
import { describeBlockError } from '#app/cms/block-errors';
import { blockIdOf, styleValues, withStyle, type BlockTab, type StyleValues } from '#app/cms/style-controls';
import { renderMarkdown, type CmsHost } from '@cossackframework/cms/server';
import { openMatches } from '#app/cms/site';
import { mentionableUsers } from '#app/cms/site-editing';
import { applyEntryJson, editorView, entryJson, entryValues, fieldErrors, listUpTo, mediaPreviews, parentOptions, patternBlocks, routeResource, saveEntry, termOptions, type MediaPreview, type SaveIntent } from '#app/cms/content';
import { blockDefaults, contentField, controlValue, editorBlocks, editorInput, entryUrl, isTypedText, suggestedSlug, type EditorBlock, type EditorField, type EditorValues, type EditorView, type TermOption } from '#app/cms/editor';
import { collabEditors, RichTextField, richTextEditors, type RichTextFieldProps } from '#app/cms/rich-text-field';
import type { Caret, NoteMark } from '#app/cms/rich-text.client';
import { EntryRoom, type NoteChange, type RoomHandle, type RoomSnapshot } from '#app/cms/collab/room';
import { keepCaret } from '#app/cms/collab/caret';
import { avatarStack, namesOf, onTab, presenceChip, presenceOutline, type Someone } from '#app/cms/collab/presence';
import { BlockTree, blockSummary } from '#app/cms/block-tree';
import { inlineNoteTools, noteButton, noteMarker, notesRail, type NoteAnchorView, type NoteComposer } from '#app/cms/notes-rail';
import { bindingChoices, choicesControl, fieldControl, groupFields, multipleControl, type BindingChoice } from '#app/cms/field-controls';
import { chooserKind, MEDIA_ACCEPT, MEDIA_KIND_CHOICES, uploadFile } from '#app/cms/media-chooser';
import { FieldGroupView, plainBlocks, visibilityTypes, type RowPath } from '#app/cms/field-group-view';
import { box, CONTROL, countBadge, iconButton, linkButton, notice, rememberTab, shortDate, STATUS_LABELS, statusBadge, tabFromQuery } from '#app/cms/ui';
import { editorLayoutView } from '#app/cms/editor-layout-view';
import { hasIcon, icon } from '#app/cms/icons';
import { boxFields, layoutBoxes } from '@cossackframework/cms/internal';
import { conditionControl, conditionFields } from '#app/cms/condition-control';
import { notificationRulesControl } from '#app/cms/notification-rules';
import { siteOrigin } from '#app/cms/seo';

const SUGGESTIONS = { max: 20, windowMs: 60_000 };

type MediaTarget = { field: string; block?: string; key?: string; multiple?: boolean; insert?: boolean; richText?: boolean; dialog?: boolean; group?: boolean; editor?: string;
    style?: 'image' | 'video';
    fileKind?: string;
    rows?: RowPath };
const BINDABLE_FIELD_BLOCKS: Record<string, EditorField['kind']> = { text: 'string', textarea: 'text', markdown: 'text', number: 'number', integer: 'integer', boolean: 'boolean', choice: 'enum', date: 'datetime' };

interface BlockDialog { field: string; id: string; type: string; values: Record<string, unknown>; errors: Record<string, string>; embedded: boolean; tab: BlockTab; style: StyleValues; when?: BlockCondition; editor?: string }

interface TranslationLink { code: string; label: string; id: string | null; title: string; status: string }

/** An empty text can be stored as null or as no value. Null means that the value is not text. */
function textOf(value: unknown): string | null {
    return typeof value === 'string' ? value : value === null || value === undefined ? '' : null;
}

function sameValue(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

@Page({ transport: 'http' })
export default class EntryEditor extends Cossack {
    @State() route = '';
    @State() id = 'new';
    @State() view: EditorView | null = null;
    @State() values: EditorValues = {};
    @State() assistant = false;
    @State() assistantBusy = '';
    @State() assistantError = '';
    @State() rev = 0;
    @State() meta = { createdAt: 0, updatedAt: 0, author: '', url: '' as string | null };
    @State() slugTouched = false;
    @State() editingSlug = false;
    @State() errors: Record<string, string> = {};
    @State() message = '';
    @State() error = '';
    @State() saving = false;
    @State() revisions: { revision: number; at: number; actor: string }[] = [];
    @State() parents: TermOption[] = [];
    @State() references: Record<string, { id: string; title: string }[]> = {};
    @State() previews: Record<string, MediaPreview> = {};
    @State() tabs: Record<string, 'write' | 'preview'> = {};
    @State() mode = 'edit';
    @State() json = '';
    @State() schema: JsonSchema | null = null;
    @State() jsonDirty = false;
    @State() rendered: Record<string, string> = {};
    @State() picker: { open: boolean; target: MediaTarget | null; search: string; kind: string; items: (MediaPreview & { size: string; name: string })[] } = { open: false, target: null, search: '', kind: '', items: [] };
    @State() pickerErrors: string[] = [];
    @State() termDrafts: Record<string, { name: string; parent: string }> = {};
    @State() tagDrafts: Record<string, string> = {};
    @State() canManageTerms = false;
    @State() people: { id: string; name: string; avatar: string | null }[] = [];
    @State() chooseAuthors = false;
    @State() blockDialog: BlockDialog | null = null;
    @State() savedStatus = '';
    @State() comments = false;
    @State() templates: string[] = [];
    @State() languages: { multilingual: boolean; options: { code: string; label: string }[] } = { multilingual: false, options: [] };
    @State() translations: TranslationLink[] = [];
    @State() sharedLocked = false;
    @State() seo = { origin: '', siteTitle: '', tagline: '', separator: '–', titleTemplate: '%title% %sep% %site%', descriptionTemplate: '%excerpt%', collection: '', article: false, summary: false };
    @State() linkSuggestions: { title: string; url: string; collection: string }[] = [];
    @ClientState() checksOpen = false;
    @State() previewLink = '';
    @State() previewLinks = 0;
    @State() autosaveOffer: { at: number } | null = null;
    @State() autosavedAt = 0;
    @State() patternChoices: { id: string; title: string; synced: boolean }[] = [];
    @State() patternTitles: Record<string, string> = {};
    @State() collectionChoices: { name: string; label: string }[] = [];
    @State() patternPicker: { open: boolean; field: string; starter: boolean } = { open: false, field: '', starter: false };
    @ClientState() dirty = false;
    @ClientState() unsaved = false;
    private autosaveTimer: ReturnType<typeof setInterval> | undefined;
    private autosaved = '';
    private autosaving = false;
    private checked: { key: unknown[]; checks: Check[] } | null = null;
    private hiddenTabs = new Map<string, { active: string; content: TemplateResult }>();
    @ClientState() room: RoomHandle | null = null;
    @ClientState() peers: PeerState[] = [];
    @ClientState() roomStatus = { connected: false, dirty: false, diverged: false, oversized: false };
    private self = '';
    private pending = new PendingKeys();
    private texts = new SharedTexts();
    private beforeJoin = new Map<string, { previous: unknown; value: unknown }>();
    private presenceTimer: ReturnType<typeof setTimeout> | undefined;
    private previewRefresh: ReturnType<typeof setTimeout> | undefined;
    private savingSelf = false;
    @State() notes: Note[] = [];
    @State() noteAuthors: Record<string, Someone> = {};
    @State() mentionable: { id: string; name: string }[] = [];
    @State() meId = '';
    @State() canRemoveNotes = false;
    @State() notesGate = false;
    @State() notesOpen = false;
    @ClientState() notesFilter: NoteStatus = 'open';
    @ClientState() composer: NoteComposer | null = null;
    @ClientState() editingNote: { id: string; body: string } | null = null;
    @ClientState() activeNote: string | null = null;
    @ClientState() noteRemoval: string | null = null;
    @ClientState() notesBusy = false;
    @ClientState() notesError = '';
    @ClientState() detachedNotes: string[] = [];
    private noteRanges = new Map<string, NoteRange>();

    head(): HeadValue {
        const title = this.view ? (this.id === 'new' ? `${__('New')} ${this.view.singular.toLowerCase()}` : `${__('Edit')} ${this.view.singular.toLowerCase()}`) : __('Editor');
        return { title };
    }

    async init() {
        this.route = this.c.req.param('collection') ?? '';
        this.id = this.c.req.param('id') ?? 'new';
        const cms = this.c.get('cms');
        this.assistant = cms.ai !== null;
        const principal = this.c.get('principal');
        try {
            const view = await editorView(cms, this.route, principal);
            const { resource } = routeResource(cms, this.route);
            const record = this.id === 'new' ? null : await cms.resource(resource.id).get(this.id, { principal });
            if (this.id !== 'new' && (!record || !await cms.resource(resource.id).canUpdate(record, { principal }))) { this.error = __('This entry does not exist or you cannot edit it.'); this.c.status(404); return; }
            if (!record && evaluateRule(resource.access.create, principal) === 'deny') { this.error = __('You cannot create entries here.'); this.c.status(403); return; }
            this.view = view;
            this.schema = recordSchema(resource);
            this.values = await entryValues(cms, view, record);
            const content = contentField(view);
            if (!record && content && view.template.length && !this.blocks(content).length) this.values = { ...this.values, [content]: view.template };
            if (!record && view.publishable && view.resource === 'cms/posts') {
                this.values = { ...this.values, status: await cms.settings.get('writing.defaultStatus') };
            }
            this.slugTouched = Boolean(record);
            this.canManageTerms = evaluateRule({ permission: 'cms:terms' }, principal) === 'allow';
            this.previews = await mediaPreviews(cms, this.values, view);
            if (view.hierarchical) this.parents = await parentOptions(cms, resource.id, record?.id ?? null, principal);
            for (const field of view.fields.filter(entry => entry.kind === 'reference' && entry.target !== resource.id)) {
                const records = await listUpTo(cms, field.target, { order: { field: 'updatedAt', direction: 'desc' } }, principal, 200).catch(() => []);
                const target = cms.schema.resource(field.target);
                this.references = { ...this.references, [field.name]: records.map(entry => ({ id: entry.id, title: recordTitle(entry, target.titleField) })) };
            }
            const collection = resource.owner === 'cms' ? cms.collections.get(resource.name) : null;
            this.comments = Boolean(collection?.comments) && await cms.settings.get('discussion.enabled');
            if (resource.fields.template) this.templates = await cms.themes.entryTemplates();
            if (resource.fields.authors) {
                this.chooseAuthors = evaluateRule(resource.access.update, principal) === 'allow';
                const current = record ? entryAuthors(record) : principal.kind === 'user' ? [principal.id] : [];
                const known = await cms.users.getMany(current);
                const others = this.chooseAuthors ? (await cms.users.list({ limit: 100 })).items : [];
                this.people = [...current.map(id => known.get(id)).filter(user => user !== undefined), ...others.filter(user => !current.includes(user.id))]
                    .map(user => ({ id: user.id, name: user.name || user.email, avatar: user.avatar }));
            }
            if (record) {
                this.rev = record.rev;
                this.savedStatus = String(record.status ?? '');
                const authors = entryAuthors(record).map(id => this.people.find(person => person.id === id)?.name).filter(Boolean).join(', ');
                this.meta = { createdAt: record.createdAt, updatedAt: record.updatedAt, author: authors, url: collection ? (await cms.entries.urls(collection, [record])).get(record.id) ?? null : null };
                if (this.meta.url && view.publishable && record.status !== 'published') this.meta = { ...this.meta, url: null };
                await this.loadRevisions(record.id);
                if (view.path !== null || view.route === 'forms') this.previewLinks = await cms.previews.count(resource.id, record.id).catch(() => 0);
            }
            if (record && principal.kind === 'user' && await cms.resource(resource.id).canUpdate(record, { principal })) {
                this.meId = principal.id;
                this.canRemoveNotes = hasPermission(principal, PERMISSIONS.manageUsers);
                this.notes = await cms.notes.forEntry(resource.id, record.id).catch(() => []);
                const authors = await cms.users.getMany([...new Set([principal.id, ...this.notes.map(note => note.userId)])]);
                this.noteAuthors = Object.fromEntries([...authors.values()].map(user => [user.id, { user: user.id, name: user.name || user.email, avatar: user.avatar, color: participantColor(user.id) }]));
                this.mentionable = await mentionableUsers(cms, principal);
                this.notesGate = await cms.settings.get('writing.requireResolvedNotes');
                this.notesOpen = this.c.req.query('notes') === 'open';
                await cms.notes.markSeen(principal.id, resource.id, record.id).catch(() => undefined);
            }
            const settings = await cms.settings.all();
            this.seo = {
                origin: siteOrigin(this.c), siteTitle: settings['general.siteTitle'], tagline: settings['general.tagline'], separator: TITLE_SEPARATORS[settings['seo.titleSeparator']] ?? '–', collection: collection?.label ?? '',
                titleTemplate: collection?.seoTemplates?.title || settings['seo.entryTitle'], descriptionTemplate: collection?.seoTemplates?.description || settings['seo.entryDescription'],
                article: ARTICLE_TYPES.has(collection?.schema?.type ?? 'WebPage'), summary: Boolean(resource.fields.summary),
            };
            if (collection && typeof collection.path === 'string' && record) await this.loadLinkSuggestions(String(record.title ?? ''), record.id);
            const languages = await cms.languages.get();
            this.languages = { multilingual: languages.multilingual, options: languages.all.map(code => ({ code, label: languageName(code) })) };
            if (collection && languages.multilingual) {
                const locale = this.c.req.query('locale');
                if (!record && locale && languages.all.includes(locale)) this.values = { ...this.values, locale };
                if (record) await this.loadTranslations(collection.name, record.id);
            }
            const autosave = await cms.autosaves.latest(resource.id, this.id, principal).catch(() => null);
            if (autosave && !record) this.autosaveOffer = { at: autosave.at };
            if (!record && collection && collection.name !== 'patterns') await this.loadPatterns(collection.name, true);
            if (collection?.name === 'patterns') this.collectionChoices = cms.collections.all().filter(entry => entry.name !== 'patterns').map(entry => ({ name: entry.name, label: entry.label }));
            await this.loadPatternTitles();
            const saved = this.c.req.query('saved');
            this.message = saved === 'published' ? __('Published.') : saved === 'scheduled' ? __('Scheduled.') : saved === 'pending' ? __('Submitted for review.') : saved === '1' ? __('Saved.') : '';
            this.mode = tabFromQuery(this.c.req.query('tab'), this.editorTabs());
            if (this.mode === 'json' && record) this.json = await entryJson(cms, this.route, record);
        } catch (error) {
            this.error = isCmsError(error) ? error.message : __('The editor could not be loaded.');
            if (isCmsError(error, 'CMS_NOT_FOUND')) this.c.status(404);
        }
    }

    private async loadRevisions(id: string) {
        const cms = this.c.get('cms');
        const resource = cms.schema.resource(this.resourceId());
        const revisions = resource.revisions ? await cms.resource(resource.id).revisions(id, { principal: this.c.get('principal') }, { limit: 10 }).catch(() => []) : [];
        const actors = await cms.users.getMany(revisions.map(entry => entry.actor ?? '').filter(Boolean));
        this.revisions = revisions.map(entry => ({ revision: entry.revision, at: entry.at, actor: actors.get(entry.actor ?? '')?.name ?? entry.actor ?? '' }));
    }

    private async loadTranslations(collectionName: string, id: string) {
        const cms = this.c.get('cms');
        const principal = this.c.get('principal');
        const record = await cms.resource(`cms/${collectionName}`).get(id, { principal });
        if (!record) return;
        const found = await cms.entries.translations(cms.collections.get(collectionName), record, { principal });
        if (Object.values(cms.schema.resource(`cms/${collectionName}`).fields).some(field => field.translatable === false)) {
            const others = [...(await cms.entries.translations(cms.collections.get(collectionName), record, { principal: systemPrincipal('translations') })).values()].filter(entry => entry.id !== record.id).map(entry => entry.id);
            this.sharedLocked = others.length > 0 && (await cms.resource(`cms/${collectionName}`).updatable(others, { principal })).size < others.length;
        }
        this.translations = this.languages.options.map(option => {
            const entry = found.get(option.code);
            return { code: option.code, label: option.label, id: entry?.id ?? null, title: entry ? recordTitle(entry, 'title') : '', status: String(entry?.status ?? '') };
        });
    }

    private async loadPatternTitles() {
        const ids = Object.values(this.values).flatMap(value => value && typeof value === 'object' && (value as RichTextDoc).type === 'doc'
            ? richTextBlocks(value as RichTextDoc).filter(block => block.type === 'core/pattern').map(block => String(block.data.pattern))
            : Array.isArray(value) && value.every(entry => entry && typeof entry === 'object' && 'type' in entry) ? flattenBlocks(value as Block[]).filter(block => block.type === 'core/pattern').map(block => String(block.data.pattern)) : []);
        if (!ids.length) return;
        const found = await this.c.get('cms').resource('cms/patterns').getMany(ids, { principal: this.c.get('principal') }).catch(() => new Map<string, RecordShape>());
        this.patternTitles = { ...this.patternTitles, ...Object.fromEntries([...found].map(([id, record]) => [id, recordTitle(record, 'title')])) };
    }

    private async loadPatterns(collectionName: string, starter: boolean) {
        const cms = this.c.get('cms');
        const page = await cms.resource('cms/patterns').list({ order: { field: 'title', direction: 'asc' }, limit: 100 }, { principal: this.c.get('principal') }).catch(() => ({ records: [] }));
        this.patternChoices = page.records.filter(record => !starter || (Array.isArray(record.starter) && record.starter.includes(collectionName)))
            .map(record => ({ id: record.id, title: recordTitle(record, 'title'), synced: record.synced !== false }));
        if (starter && this.patternChoices.length) this.patternPicker = { open: true, field: '', starter: true };
    }

    @Client()
    set(name: string, value: unknown) {
        const previous = this.values[name];
        this.values = { ...this.values, [name]: value };
        this.dirty = true;
        this.unsaved = true;
        if (this.errors[name]) this.errors = Object.fromEntries(Object.entries(this.errors).filter(([key]) => key !== name));
        this.share(name, previous, value);
    }

    @Client()
    setTitle(value: string) {
        const title = this.view?.titleField || 'title';
        const previous = this.values;
        this.values = { ...this.values, [title]: value, ...(this.view?.slug && !this.slugTouched ? { slug: suggestedSlug(value) } : {}) };
        this.dirty = true;
        this.unsaved = true;
        if (this.errors[title]) this.errors = Object.fromEntries(Object.entries(this.errors).filter(([key]) => key !== title));
        this.share(title, previous[title], value);
        if (this.values.slug !== previous.slug) this.share('slug', previous.slug, this.values.slug);
    }

    @Client()
    setGroup(name: string, key: string, value: unknown) {
        this.set(name, { ...((this.values[name] as Record<string, unknown> | undefined) ?? {}), [key]: value });
    }

    private rowValue(field: string, rows: RowPath, key: string): unknown {
        let current: unknown = this.values[field];
        for (const [index, row] of rows.entries()) {
            const list = Array.isArray(current) ? current as Record<string, unknown>[] : [];
            const found = list.find(entry => entry._id === row.id);
            if (!found) return undefined;
            current = index === rows.length - 1 ? found[key] : found[rows[index + 1]!.field];
        }
        return current;
    }

    @Client()
    setRowValue(field: string, rows: RowPath, key: string, value: unknown) {
        const update = (list: unknown, depth: number): unknown => {
            const entries = Array.isArray(list) ? list as Record<string, unknown>[] : [];
            const row = rows[depth]!;
            return entries.map(entry => entry._id !== row.id ? entry : depth === rows.length - 1 ? { ...entry, [key]: value } : { ...entry, [rows[depth + 1]!.field]: update(entry[rows[depth + 1]!.field], depth + 1) });
        };
        this.set(field, update(this.values[field], 0));
    }

    private fieldOf(name: string): EditorField | undefined {
        return this.view?.fields.find(field => field.name === name);
    }

    private richKeys(type: string): string[] {
        return this.view?.blocks.find(block => block.name === type)?.fields.filter(field => field.kind === 'richtext').map(field => field.name) ?? [];
    }

    @Client()
    private share(name: string, previous: unknown, value: unknown) {
        const room = this.room;
        if (!room) { this.beforeJoin.set(name, { previous: this.beforeJoin.get(name)?.previous ?? previous, value }); return; }
        if (this.view?.restricted.includes(name)) return;
        const field = this.fieldOf(name);
        if (field?.kind === 'richtext' && !field.multiple) return;
        if (field?.kind === 'blocks') {
            const before = Array.isArray(previous) ? previous as EditorBlock[] : [];
            const after = Array.isArray(value) ? value as EditorBlock[] : [];
            for (const op of treeOps(name, before, after, { skip: (type, key) => this.richKeys(type).includes(key) })) {
                const key = op.kind === 'patch' ? patchKey(name, op.id, op.path) : `tree:${name}`;
                if (op.kind === 'patch' && this.typedText(name, op, after)) {
                    const was = textOf(findBlock(before, op.id)?.data[op.path.slice(5)]);
                    const is = textOf(op.value);
                    if (was !== null && is !== null && op.value !== undefined) { this.sendText(key, this.texts.changed(key, was, is)); continue; }
                }
                this.texts.drop(key);
                this.pending.sent(key);
                room.tree(op).then(result => { if (!result.applied) { this.pending.settled(key); void this.resyncBlocks(name); } })
                    .catch(() => this.pending.settled(key));
            }
            return;
        }
        const key = scalarKey(name);
        const was = textOf(previous);
        if (this.typedField(name) && was !== null && typeof value === 'string') { this.sendText(key, this.texts.changed(key, was, value)); return; }
        this.pending.sent(key);
        room.set(name, value).then(result => { if (!result.applied) this.pending.settled(key); }).catch(() => this.pending.settled(key));
    }

    private typedField(name: string): boolean {
        return name === (this.view?.titleField || 'title') || name === 'summary' || isTypedText(this.fieldOf(name));
    }

    private typedText(field: string, op: { id: string; path: string }, blocks: readonly EditorBlock[]): boolean {
        if (!op.path.startsWith('data.')) return false;
        const type = findBlock(blocks, op.id)?.type;
        return isTypedText(this.view?.blocks.find(block => block.name === type)?.fields.find(field => field.name === op.path.slice(5)));
    }

    @Client()
    private sendText(key: string, change: TextChange | null) {
        const room = this.room;
        if (!room || !change) return;
        const at = parsePatchKey(key);
        const sent = at ? room.tree({ kind: 'patch', field: at.field, id: at.id, path: at.path, value: change.value, base: change.base }) : room.set(key.slice(scalarKey('').length), change.value, change.base);
        sent.then(result => {
            if (result.applied) return;
            this.texts.failed(key, change);
            if (at) void this.resyncBlocks(at.field);
        }).catch(() => this.texts.failed(key, change));
    }

    /** Puts the texts that the room does not have yet into blocks that came from the room. */
    @Client()
    private withOpenTexts(field: string, blocks: EditorBlock[]): EditorBlock[] {
        let next = blocks;
        for (const key of this.texts.keys) {
            const at = parsePatchKey(key);
            if (at?.field !== field) continue;
            const name = at.path.slice(5);
            const theirs = textOf(findBlock(blocks, at.id)?.data[name]);
            const mine = textOf(findBlock(this.blocks(field), at.id)?.data[name]);
            if (!findBlock(blocks, at.id) || theirs === null || mine === null) { this.texts.drop(key); continue; }
            const text = this.texts.received(key, mine, theirs);
            if (text !== theirs) next = updateBlock(next, at.id, block => ({ ...block, data: { ...block.data, [name]: text } }));
        }
        return next;
    }

    @Client()
    private async resyncBlocks(name: string) {
        const room = this.room;
        if (!room) return;
        try {
            const { blocks } = await room.blocks(name);
            const before = this.blocks(name);
            keepCaret();
            this.values = { ...this.values, [name]: this.withOpenTexts(name, blocks as EditorBlock[]) };
            this.followDialog(name, before);
            this.previewsSoon();
        } catch { }
    }

    @Client()
    private onRoomReady(handle: RoomHandle) {
        this.self = handle.peer;
        this.room = handle;
    }

    @Client()
    private onSnapshot(snapshot: RoomSnapshot, options: { initial: boolean; resets: readonly string[]; rejoined?: boolean }) {
        const values = { ...this.values };
        const previous = this.values;
        if (options.initial || options.rejoined) this.texts.clear();
        const trees: string[] = [];
        const early = options.initial ? new Map(this.beforeJoin) : new Map<string, { previous: unknown; value: unknown }>();
        if (options.initial) this.beforeJoin.clear();
        for (const [name, value] of Object.entries(snapshot.values)) {
            const field = this.fieldOf(name);
            if (!options.initial && !this.pending.accepts(field?.kind === 'blocks' ? `tree:${name}` : scalarKey(name))) continue;
            if (early.has(name)) continue;
            // A new array of equal blocks remounts their rich text editors, and the person typing loses focus.
            if (sameValue(values[name], value)) continue;
            if (field?.kind === 'blocks') {
                values[name] = this.withOpenTexts(name, value as EditorBlock[]);
                trees.push(name);
                continue;
            }
            const mine = textOf(values[name]);
            const theirs = textOf(value);
            values[name] = this.texts.has(scalarKey(name)) && mine !== null && theirs !== null ? this.texts.received(scalarKey(name), mine, theirs) : value;
        }
        keepCaret();
        this.values = values;
        for (const name of trees) this.followDialog(name, (previous[name] as EditorBlock[] | undefined) ?? []);
        this.rev = snapshot.rev;
        this.notes = snapshot.notes;
        this.noteAuthors = { ...this.noteAuthors, ...snapshot.people };
        if (options.initial) {
            this.pending.clear();
            this.announce({ tab: this.mode });
            for (const [name, change] of early) this.share(name, name in snapshot.values ? snapshot.values[name] : change.previous, values[name]);
        }
        this.previewsSoon();
    }

    @Client()
    private onRemoteSet(peer: string, name: string, value: unknown) {
        const key = scalarKey(name);
        const own = peer === this.self;
        if (own && !this.texts.has(key)) this.pending.settled(key);
        if (!this.pending.accepts(key)) return;
        const next = this.typedField(name) ? this.receiveText(key, own, this.values[name], value) : own ? this.values[name] : value;
        if (next === this.values[name]) return;
        keepCaret();
        this.values = { ...this.values, [name]: next };
        if (this.fieldOf(name)?.media) this.previewsSoon();
    }

    /** Returns the new local value of a text after the room applied a change of this or another editor. */
    @Client()
    private receiveText(key: string, own: boolean, local: unknown, value: unknown): unknown {
        const mine = textOf(local);
        const theirs = textOf(value);
        if (mine === null || theirs === null || !this.texts.has(key)) { this.texts.drop(key); return value; }
        if (!own) return this.texts.received(key, mine, theirs);
        const { local: next, change } = this.texts.confirmed(key, mine, theirs);
        this.sendText(key, change);
        return next;
    }

    @Client()
    private onRemoteTree(peer: string, op: TreeOp, hash: string) {
        const name = op.field;
        const key = op.kind === 'patch' ? patchKey(name, op.id, op.path) : `tree:${name}`;
        const own = peer === this.self;
        if (op.kind === 'patch' && this.typedText(name, op, this.blocks(name))) {
            if (own && !this.texts.has(key)) this.pending.settled(key);
            if (!this.pending.accepts(key)) return;
            const before = this.blocks(name);
            const local = findBlock(before, op.id)?.data[op.path.slice(5)];
            const value = this.receiveText(key, own, local, op.value);
            if (value === local) return;
            const next = applyTreeOp(before, { ...op, value }) as EditorBlock[] | null;
            if (!next) { void this.resyncBlocks(name); return; }
            keepCaret();
            this.values = { ...this.values, [name]: next };
            this.followDialog(name, before, op);
            this.previewsSoon();
            return;
        }
        if (own) {
            this.pending.settled(key);
            if (this.pending.accepts(`tree:${name}`) && treeHash(this.blocks(name)) !== hash) void this.resyncBlocks(name);
            return;
        }
        if (!this.pending.accepts(key)) return;
        const next = applyTreeOp(this.blocks(name), op) as EditorBlock[] | null;
        if (!next) { void this.resyncBlocks(name); return; }
        const before = this.blocks(name);
        keepCaret();
        this.values = { ...this.values, [name]: next };
        this.followDialog(name, before, op);
        if (this.pending.accepts(`tree:${name}`) && treeHash(next) !== hash) void this.resyncBlocks(name);
        this.previewsSoon();
    }

    @Client()
    private onPeers(peers: readonly PeerState[], self: string) {
        this.self = self;
        this.peers = livePeers(peers, Date.now());
        const me = this.myUser();
        const carets = new Map<string, Caret[]>();
        for (const peer of this.peers) {
            const selection = peer.presence.selection;
            if (peer.peer === self || peer.user === me || !selection) continue;
            carets.set(selection.path, [...carets.get(selection.path) ?? [], { peer: peer.peer, name: peer.name, color: peer.color, anchor: selection.anchor, head: selection.head }]);
        }
        for (const [path, editor] of collabEditors) editor.collab?.setCarets(carets.get(path) ?? []);
    }

    @Client()
    private onRoomStatus(status: { connected: boolean; dirty: boolean; diverged: boolean; oversized: boolean }) {
        this.roomStatus = status;
        if (status.connected) this.unsaved = status.dirty;
    }

    @Client()
    private onRemoteSaved(by: string, rev: number) {
        this.rev = rev;
        this.unsaved = false;
        this.dirty = false;
        if (!this.savingSelf) {
            this.message = `${by} ${__('saved this entry.')}`;
            // The room's snapshot omits fields with their own access rule, so read them again.
            if (this.view?.fields.some(field => this.view!.restricted.includes(field.name))) void this.reloadRestricted();
        }
    }

    @Server()
    async reloadRestricted() {
        const cms = this.c.get('cms');
        if (this.id === 'new') return;
        await this.assertEditor();
        const view = await this.serverView();
        const record = await cms.resource(this.resourceId()).get(this.id, { principal: this.c.get('principal') });
        if (!record) return;
        const saved = await entryValues(cms, view, record);
        const names = view.fields.map(field => field.name).filter(name => view.restricted.includes(name));
        this.values = { ...this.values, ...Object.fromEntries(names.map(name => [name, saved[name]])) };
    }

    @Client()
    private async announceSaved(change?: number) {
        const room = this.room;
        if (!room) return;
        this.savingSelf = true;
        try { await room.saved(change); } catch { }
        finally { this.savingSelf = false; }
    }

    @Client()
    private announce(state: PeerPresence) {
        this.room?.presence(state);
    }

    @Client()
    private announceSelection(path: string, anchor: number, head: number) {
        if (this.presenceTimer) clearTimeout(this.presenceTimer);
        this.presenceTimer = setTimeout(() => this.announce({ selection: { path, anchor, head } }), 100);
    }

    @On('focusin')
    @Client()
    private trackFocus(event: FocusEvent) {
        if (!this.room) return;
        const target = event.target instanceof Element ? event.target : null;
        const field = target?.closest('[data-field]')?.getAttribute('data-field') || undefined;
        const block = (target?.closest('[data-block-tree-item]')?.getAttribute('data-block-tree-item') || target?.closest('[data-block-sheet]')?.getAttribute('data-block-sheet')) || undefined;
        this.announce({ field, block });
    }

    @Client()
    private followDialog(field: string, before: readonly EditorBlock[], op?: TreeOp) {
        const dialog = this.blockDialog;
        if (!dialog || dialog.embedded || dialog.field !== field) return;
        if (op && (op.kind === 'insert' || op.kind === 'move' || op.id !== dialog.id)) return;
        const block = findBlock(this.blocks(field), dialog.id);
        if (!block) { this.blockDialog = null; return; }
        const option = this.view?.blocks.find(entry => entry.name === block.type);
        if (!option) return;
        const was = findBlock(before, dialog.id);
        const valueOf = (entry: EditorField) => {
            const value = block.data[entry.name] ?? controlValue(entry, entry.defaultValue);
            const typed = dialog.values[entry.name];
            const known = textOf(was?.data[entry.name]);
            // The block holds the trimmed text, so keep the space that the person just typed.
            return was && isTypedText(entry) && typeof typed === 'string' && typeof value === 'string' && known !== null ? mergeText(known, typed, value, 'mine') : value;
        };
        const { when: _previous, ...rest } = dialog;
        if (op?.kind === 'patch') {
            if (op.path.startsWith('data.')) {
                const entry = option.fields.find(candidate => candidate.name === op.path.slice(5));
                if (entry && entry.kind !== 'richtext') this.blockDialog = { ...dialog, values: { ...dialog.values, [entry.name]: valueOf(entry) }, errors: { ...dialog.errors, [entry.name]: '' } };
            } else if (op.path === 'style' || op.path === 'layout') this.blockDialog = { ...dialog, style: styleValues(block) };
            else if (op.path === 'when') this.blockDialog = block.when ? { ...rest, when: block.when } : rest;
            return;
        }
        this.blockDialog = { ...rest, style: styleValues(block), ...(block.when ? { when: block.when } : {}),
            values: Object.fromEntries(option.fields.filter(entry => entry.kind !== 'richtext').map(entry => [entry.name, valueOf(entry)])) };
    }

    private openRoots(): Note[] {
        return this.notes.filter(note => !note.parentId && note.status === 'open');
    }

    private fieldNoteCount(field: string): number {
        return this.openRoots().filter(note => { const target = parseNoteTarget(note.target); return !!target && noteField(target) === field; }).length;
    }

    private blockNoteCounts(field: string): Record<string, number> {
        const counts: Record<string, number> = {};
        for (const note of this.openRoots()) {
            const target = parseNoteTarget(note.target);
            const block = target ? noteBlock(target) : null;
            if (block && block.field === field) counts[block.block] = (counts[block.block] ?? 0) + 1;
        }
        return counts;
    }

    private fieldLabel(name: string): string {
        return this.fieldOf(name)?.label ?? this.view?.taxonomies.find(taxonomy => taxonomy.name === name)?.label ?? __(SIDEBAR_LABELS[name] ?? name);
    }

    private noteTools(field: string, options: { always?: boolean } = {}): TemplateResult | null {
        if (this.id === 'new') return null;
        const label = this.fieldLabel(field);
        return html`<span class="ml-auto inline-flex items-center gap-1">
            ${noteMarker(this.fieldNoteCount(field), label, () => this.showNotes({ field }))}
            ${noteButton(`note-${field.replace(/[^a-zA-Z0-9_-]/g, '-')}`, label, () => this.startNote(formatNoteTarget({ kind: 'field', field })), options)}</span>`;
    }

    private notesFor(path: string | null): Partial<Pick<RichTextFieldProps, 'notes' | 'onNote'>> {
        if (!path || this.id === 'new') return {};
        const marks = this.notes.filter(note => !note.parentId && note.status === 'open' && note.target === `text:${path}`).map(note => ({ id: note.id, range: note.range, quote: note.quote }));
        return {
            notes: { marks, active: this.activeNote, onClick: (id: string) => this.selectNote(id, { reveal: false }), onMoved: (placed: readonly NoteMark[]) => this.onNotesPlaced(path, placed) },
            onNote: (range: NoteRange | null, quote: string) => {
                const parsed = parseRichTextPath(path);
                const whole = parsed?.block ? formatNoteTarget({ kind: 'block', field: parsed.field, block: parsed.block.id }) : formatNoteTarget({ kind: 'field', field: parsed?.field ?? path });
                this.startNote(range ? `text:${path}` : whole, range, quote);
            },
        };
    }

    @Client()
    private onNotesPlaced(path: string, placed: readonly NoteMark[]) {
        const found = new Set<string>();
        for (const mark of placed) { this.noteRanges.set(mark.id, { from: mark.from, to: mark.to }); found.add(mark.id); }
        const here = (id: string) => this.notes.find(note => note.id === id)?.target === `text:${path}`;
        const detached = this.notes.filter(note => !note.parentId && note.status === 'open' && here(note.id) && !found.has(note.id)).map(note => note.id);
        const next = [...this.detachedNotes.filter(id => !here(id)), ...detached].sort();
        if (next.join() !== [...this.detachedNotes].sort().join()) this.detachedNotes = next;
    }

    private noteAnchor(root: Note): NoteAnchorView {
        const target = parseNoteTarget(root.target);
        if (!target || target.kind === 'entry') return { label: __('This entry'), quote: '', detached: false };
        if (target.kind === 'field') return { label: this.fieldLabel(target.field), quote: '', detached: false };
        const at = noteBlock(target);
        if (!at) return { label: this.fieldLabel(target.kind === 'text' ? target.path : ''), quote: root.quote, detached: this.detachedNotes.includes(root.id) };
        const block = findBlock(this.blocks(at.field), at.block);
        const option = block ? this.view?.blocks.find(entry => entry.name === block.type) : undefined;
        const label = block ? option?.label ?? block.type : __('A removed block');
        const summary = block ? blockSummary(block, this.previews, option) : '';
        if (target.kind === 'block') return { label: summary ? `${label}: ${summary}` : label, quote: '', detached: !block };
        return { label, quote: root.quote, detached: !block || this.detachedNotes.includes(root.id) };
    }

    @Client()
    private startNote(target: string, range: NoteRange | null = null, quote = '') {
        this.composer = { target, range, quote, parentId: null, body: '' };
        this.editingNote = null;
        this.activeNote = null;
        this.notesFilter = 'open';
        this.notesError = '';
        this.notesOpen = true;
    }

    @Client()
    private showNotes(where: { field?: string; block?: string }) {
        const first = this.openRoots().find(note => {
            const target = parseNoteTarget(note.target);
            if (!target) return false;
            return where.block ? noteBlock(target)?.block === where.block : noteField(target) === where.field;
        });
        this.notesFilter = 'open';
        this.notesOpen = true;
        if (first) this.activeNote = first.id;
    }

    @Client()
    private selectNote(id: string, options: { reveal?: boolean } = {}) {
        const root = this.notes.find(note => note.id === id);
        this.activeNote = id;
        this.notesOpen = true;
        if (root) this.notesFilter = root.status;
        if (root && options.reveal !== false) void this.revealNote(root);
    }

    @Client()
    private async revealNote(root: Note) {
        const target = parseNoteTarget(root.target);
        if (!target || target.kind === 'entry') return;
        const field = noteField(target);
        const tab = field ? this.tabOf(field) : null;
        if (tab && tab !== this.mode) { await this.showMode(tab); await new Promise(resolve => setTimeout(resolve, 50)); }
        const block = noteBlock(target);
        const element = document.querySelector<HTMLElement>(`.cms-note[data-note="${root.id}"]`)
            ?? (block ? document.querySelector<HTMLElement>(`[data-block-tree-item="${block.block}"]`) : null)
            ?? (field ? document.querySelector<HTMLElement>(`[data-field="${field}"]`) : null);
        if (!element) return;
        element.scrollIntoView({ block: 'center', behavior: 'smooth' });
        element.classList.add('cms-note-flash');
        setTimeout(() => element.classList.remove('cms-note-flash'), 2000);
    }

    @Client()
    private async postNote() {
        const composer = this.composer;
        if (!composer || !this.room || !composer.body.trim()) return;
        this.notesBusy = true;
        this.notesError = '';
        try {
            const note = await this.room.note({ kind: 'create', target: composer.target, range: composer.range, quote: composer.quote, body: composer.body, parentId: composer.parentId });
            this.composer = null;
            if (note) {
                this.applyNote({ kind: 'created', note, author: this.noteAuthors[note.userId] ?? { user: note.userId, name: __('You'), avatar: null, color: participantColor(note.userId) } });
                this.activeNote = note.parentId ?? note.id;
            }
        } catch (error) { this.notesError = (error as Error).message || __('The note could not be saved.'); }
        finally { this.notesBusy = false; }
    }

    @Client()
    private async noteAction(action: NoteAction) {
        if (!this.room) return;
        this.notesBusy = true;
        this.notesError = '';
        try { await this.room.note(action); }
        catch (error) { this.notesError = (error as Error).message || __('The note could not be changed.'); }
        finally { this.notesBusy = false; }
    }

    @Client()
    private async saveNoteEdit() {
        const editing = this.editingNote;
        if (!editing || !editing.body.trim()) return;
        await this.noteAction({ kind: 'edit', id: editing.id, body: editing.body });
        if (!this.notesError) this.editingNote = null;
    }

    @Client()
    private applyNote(change: NoteChange) {
        switch (change.kind) {
            case 'created':
                if (this.notes.some(note => note.id === change.note.id)) return;
                this.noteAuthors = { ...this.noteAuthors, [change.author.user]: change.author };
                this.notes = [...this.notes.map(note => note.id === change.note.parentId ? { ...note, updatedAt: change.note.createdAt } : note), change.note];
                return;
            case 'edited':
            case 'status':
                this.notes = this.notes.map(note => note.id === change.note.id ? change.note : note);
                return;
            case 'removed': {
                const gone = new Set(change.ids);
                this.notes = this.notes.filter(note => !gone.has(note.id));
                for (const id of gone) this.noteRanges.delete(id);
                if (this.activeNote && gone.has(this.activeNote)) this.activeNote = null;
                if (this.composer?.parentId && gone.has(this.composer.parentId)) this.composer = null;
                if (this.editingNote && gone.has(this.editingNote.id)) this.editingNote = null;
                return;
            }
            case 'moved':
                this.notes = this.notes.map(note => { const move = change.moves.find(entry => entry.id === note.id); return move ? { ...note, range: move.range } : note; });
                return;
        }
    }

    @Client()
    private persistNoteMoves() {
        if (!this.room) return;
        const moves = this.notes.filter(note => !note.parentId && note.target.startsWith('text:')).flatMap(note => {
            const live = this.noteRanges.get(note.id);
            return live && (live.from !== note.range?.from || live.to !== note.range?.to) ? [{ id: note.id, range: live }] : [];
        });
        if (moves.length) void this.room.note({ kind: 'move', moves }).catch(() => undefined);
    }

    private notesRailView(): TemplateResult | null {
        if (this.id === 'new') return null;
        return notesRail({
            id: 'entry-notes', open: this.notesOpen, threads: noteThreads(this.notes), filter: this.notesFilter, people: this.noteAuthors, me: this.meId, admin: this.canRemoveNotes,
            active: this.activeNote, composer: this.composer, editing: this.editingNote, mentionable: this.mentionable, busy: this.notesBusy, error: this.notesError,
            anchor: root => this.noteAnchor(root),
            onClose: () => { this.notesOpen = false; }, onFilter: filter => { this.notesFilter = filter; }, onSelect: id => this.selectNote(id),
            onCompose: composer => { this.composer = composer; }, onSubmit: () => { void this.postNote(); },
            onEdit: editing => { this.editingNote = editing; }, onSaveEdit: () => { void this.saveNoteEdit(); },
            onResolve: id => { void this.noteAction({ kind: 'resolve', id }); }, onReopen: id => { void this.noteAction({ kind: 'reopen', id }); }, onRemove: id => { this.noteRemoval = id; },
        });
    }

    private noteRemovalModal(): TemplateResult {
        const note = this.noteRemoval ? this.notes.find(entry => entry.id === this.noteRemoval) : undefined;
        return component(Modal, { open: !!note, size: 'max-w-md', 'aria-label': __('Remove note'), onOpenChange: (open: boolean) => { if (!open) this.noteRemoval = null; } }, note ? html`
            <div class="space-y-4">
                <h2 class="text-lg font-semibold text-foreground">${note.parentId ? __('Remove this reply?') : __('Remove this thread?')}</h2>
                <p class="text-sm text-muted-foreground">${note.parentId ? __('The reply is deleted for everyone.') : __('The note and its replies are deleted for everyone.')}</p>
                <div class="flex justify-end gap-2">
                    ${component(Button, { type: 'button', variant: 'outline', '@click': () => { this.noteRemoval = null; } }, __('Cancel'))}
                    ${component(Button, { type: 'button', variant: 'destructive', '@click': () => { this.noteRemoval = null; void this.noteAction({ kind: 'remove', id: note.id }); } }, __('Remove'))}
                </div>
            </div>` : html``);
    }

    private notesToggle(): TemplateResult | null {
        if (this.id === 'new') return null;
        const open = this.openRoots().length;
        return html`<button type="button" class=${`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm cursor-pointer [&_svg]:size-4 ${this.notesOpen ? 'border-amber-500 bg-amber-500/10 text-foreground' : 'border-border bg-background text-foreground hover:bg-muted'}`}
            aria-pressed=${this.notesOpen ? 'true' : 'false'} data-notes-toggle=${open} @click=${() => { this.notesOpen = !this.notesOpen; }}>
            ${component(Icon, { entry: icon('notes'), size: 16 })}${__('Notes')}${open ? html`<span class="rounded-full bg-amber-500/15 px-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">${open}</span>` : null}</button>`;
    }

    @Client()
    private previewsSoon() {
        if (this.previewRefresh) return;
        this.previewRefresh = setTimeout(() => { this.previewRefresh = undefined; void this.refreshPreviews(this.values); }, 500);
    }

    private sharedRichText(name: string): boolean {
        const field = this.fieldOf(name);
        return field?.kind === 'richtext' && !field.multiple && !this.view?.restricted.includes(name);
    }

    private collabFor(path: string | null): { collab?: RichTextFieldProps['collab'] } {
        const room = this.room;
        if (!room || !path) return {};
        return { collab: { path, clientID: this.self, transport: room.transport(path), onSelection: (anchor: number, head: number) => this.announceSelection(path, anchor, head) } };
    }

    private myUser(): string {
        return this.peers.find(peer => peer.peer === this.self)?.user ?? '';
    }

    private peersIn(field: string): Someone[] {
        const me = this.myUser();
        return this.peers.filter(peer => peer.user !== me && peer.presence.field === field && !peer.presence.block);
    }

    private tracked(field: string, body: TemplateResult, options: { label?: TemplateResult | null; class?: string; inline?: boolean } = {}): TemplateResult {
        const here = this.peersIn(field);
        const tools = this.noteTools(field);
        const inline = options.inline === true && tools !== null;
        return html`<div class=${`group ${options.class ?? 'space-y-1'}`} data-field=${field} style=${presenceOutline(here)}>
            ${options.label ? html`<div class="flex items-center gap-3"><div class="min-w-0 flex-1">${options.label}</div>${inline ? null : tools}</div>` : inline ? null : tools}
            ${here.length ? presenceChip(here, __('is here')) : null}${inline ? inlineNoteTools(body, tools) : body}</div>`;
    }

    private editingBlocks(): Record<string, Someone[]> {
        const me = this.myUser();
        const result: Record<string, Someone[]> = {};
        for (const peer of this.peers) {
            if (peer.user === me) continue;
            for (const id of [peer.presence.block, peer.presence.dragging]) if (id) (result[id] ??= []).push(peer);
        }
        return result;
    }

    private participants(): Participant[] {
        return groupPeers(this.peers);
    }

    private roomProps(): EntryRoom['props'] {
        return {
            onReady: (handle: RoomHandle) => this.onRoomReady(handle),
            onSnapshot: (snapshot: RoomSnapshot, options: { initial: boolean; resets: readonly string[] }) => this.onSnapshot(snapshot, options),
            onSet: (peer: string, field: string, value: unknown) => this.onRemoteSet(peer, field, value),
            onTree: (peer: string, op: TreeOp, hash: string) => this.onRemoteTree(peer, op, hash),
            onPeers: (peers: readonly PeerState[], self: string) => this.onPeers(peers, self),
            onSaved: (by: string, rev: number) => this.onRemoteSaved(by, rev),
            onNote: (change: NoteChange) => this.applyNote(change),
            onStatus: (status: { connected: boolean; dirty: boolean; diverged: boolean; oversized: boolean }) => this.onRoomStatus(status),
        };
    }

    onMount() {
        this.autosaved = this.snapshot();
        const url = new URL(window.location.href);
        if (url.searchParams.has('saved')) { url.searchParams.delete('saved'); window.history.replaceState(window.history.state, '', url); }
        if (this.id !== 'new') return;
        this.autosaveTimer = setInterval(() => { void this.autosaveTick(); }, 30_000);
        this.recoverDraft();
    }

    onCleanup() {
        if (this.autosaveTimer) clearInterval(this.autosaveTimer);
        if (this.presenceTimer) clearTimeout(this.presenceTimer);
        if (this.previewRefresh) clearTimeout(this.previewRefresh);
    }

    private draftKey(): string {
        return `cms:draft:${window.location.pathname}`;
    }

    @OnWindow('beforeunload')
    keepDraft() {
        try {
            if (this.unsaved && this.view && !this.room) window.sessionStorage.setItem(this.draftKey(), JSON.stringify({ at: Date.now(), values: this.values }));
            else window.sessionStorage.removeItem(this.draftKey());
        } catch { }
    }

    @Client()
    private recoverDraft() {
        let stored: { at?: number; values?: EditorValues } | null = null;
        try {
            const raw = window.sessionStorage.getItem(this.draftKey());
            window.sessionStorage.removeItem(this.draftKey());
            stored = raw ? JSON.parse(raw) as { at?: number; values?: EditorValues } : null;
        } catch { return; }
        if (!stored?.values || typeof stored.values !== 'object' || typeof stored.at !== 'number' || Date.now() - stored.at > 15 * 60_000) return;
        this.values = { ...this.values, ...stored.values };
        this.unsaved = true;
        this.dirty = true;
        this.autosaveOffer = null;
        this.message = __('Your unsaved changes were kept through the reload. Save to keep them.');
        void this.refreshPreviews(this.values);
    }

    @Server({ input: input.args(input.string({ maxLength: 2000 }), input.string({ maxLength: 2000 })) })
    async loadLinkSuggestions(title: string, exclude: string) {
        const cms = this.c.get('cms');
        const query = title.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(word => word.length > 2).slice(0, 8).join(' ');
        if (!query) { this.linkSuggestions = []; return; }
        const found: { title: string; url: string; collection: string }[] = [];
        for (const collection of cms.collections.all()) {
            if (typeof collection.path !== 'string' || found.length >= 8) continue;
            const resource = cms.schema.resource(`cms/${collection.name}`);
            if (!Object.values(resource.fields).some(field => field.search)) continue;
            try {
                const principal = this.c.get('principal');
                const records = (await openMatches(cms, resource.id, await cms.resource(resource.id).search(query, { limit: 6, ...(collection.publishable === false ? {} : { where: { status: 'published' } }) }, { principal }), principal)).filter(record => record.id !== exclude);
                const urls = await cms.entries.urls(collection, records);
                for (const record of records) if (urls.get(record.id)) found.push({ title: recordTitle(record, 'title'), url: urls.get(record.id)!, collection: collection.singular });
            } catch (error) { if (!isCmsError(error)) throw error; }
        }
        this.linkSuggestions = found.slice(0, 8);
    }

    @Server({ input: input.args(input.record()) })
    async refreshPreviews(values: EditorValues) {
        const cms = this.c.get('cms');
        this.previews = await mediaPreviews(cms, values, await this.serverView());
    }

    private snapshot(): string {
        try { return JSON.stringify(this.values); } catch { return this.autosaved; }
    }

    /** This is not a server method, because its state update re-renders the page while someone types. */
    @Client()
    async autosaveTick() {
        if (this.saving || this.autosaving || !this.view) return;
        const snapshot = this.snapshot();
        if (snapshot === this.autosaved) { this.dirty = false; return; }
        this.autosaving = true;
        try {
            const response = await fetch(`/api/cms/content/${this.route}/${this.id}/autosave`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: snapshot, credentials: 'same-origin' });
            if (!response.ok) throw new Error(`autosave ${response.status}`);
            const { at } = await response.json() as { at: number };
            this.autosaved = snapshot;
            this.dirty = false;
            this.autosavedAt = at;
        } catch (error) {
            console.warn('[cms] the draft could not be autosaved', error);
        } finally { this.autosaving = false; }
    }

    /** Read the entry from the address, not from the client's state.
After the first save, `/new` keeps the saved ID until the address changes. */
    private fromRoute(): void {
        this.route = this.c.req.param('collection') ?? '';
        const id = this.c.req.param('id') ?? 'new';
        if (id !== 'new' || !this.id) this.id = id;
    }

    private routeView?: Promise<EditorView>;
    private serverView(): Promise<EditorView> {
        this.fromRoute();
        return this.routeView ??= editorView(this.c.get('cms'), this.route, this.c.get('principal'));
    }

    private async assertEditor(): Promise<void> {
        this.fromRoute();
        const cms = this.c.get('cms');
        const principal = this.c.get('principal');
        const { resource } = routeResource(cms, this.route);
        if (this.id === 'new') {
            if (evaluateRule(resource.access.create, principal) === 'deny') throw new ClientVisibleError(__('You cannot create entries here.'));
            return;
        }
        const record = await cms.resource(resource.id).get(this.id, { principal });
        if (!record || !await cms.resource(resource.id).canUpdate(record, { principal })) throw new ClientVisibleError(__('This entry does not exist or you cannot edit it.'));
    }

    private resourceId(): string {
        this.fromRoute();
        return routeResource(this.c.get('cms'), this.route).resource.id;
    }

    @Server({ input: input.args(input.record()) })
    async storeAutosave(values: EditorValues) {
        this.autosavedAt = await this.c.get('cms').autosaves.save(this.resourceId(), this.id, this.c.get('principal'), values);
    }

    @Client()
    async restore() {
        await this.restoreAutosave();
        this.autosaved = this.snapshot();
        this.unsaved = true;
    }

    @Server()
    async restoreAutosave() {
        const cms = this.c.get('cms');
        const autosave = await cms.autosaves.latest(this.resourceId(), this.id, this.c.get('principal'));
        if (autosave?.data && typeof autosave.data === 'object' && !Array.isArray(autosave.data)) {
            this.values = { ...this.values, ...(autosave.data as EditorValues) };
            this.previews = await mediaPreviews(cms, this.values, await this.serverView());
            this.message = __('The autosave is restored. Save to keep it.');
        }
        this.autosaveOffer = null;
    }

    @Server()
    async dismissAutosave() {
        await this.c.get('cms').autosaves.discard(this.resourceId(), this.id, this.c.get('principal'));
        this.autosaveOffer = null;
    }

    @PreventNavigation()
    @Client()
    confirmLeave(): boolean {
        return this.unsaved && !this.roomStatus.connected && !window.confirm(__('Leave the editor? Your latest changes are not saved.'));
    }

    @Client()
    async openPreview() {
        if (!this.view || this.id === 'new') return;
        const preview = window.open('about:blank', '_blank');
        try {
            await this.storeAutosave(this.values);
            this.dirty = false;
            this.autosaved = this.snapshot();
            if (preview) preview.location.href = `/preview/${this.view.route}/${this.id}`;
        } catch { preview?.close(); this.message = ''; this.error = __('The preview could not be prepared.'); }
    }

    @Server()
    async createPreviewLink() {
        const cms = this.c.get('cms');
        try {
            const link = await cms.previews.create(this.resourceId(), this.id, this.c.get('principal'));
            this.previewLink = `${siteOrigin(this.c)}/preview/${this.route}/${this.id}?token=${link.token}`;
            this.previewLinks = await cms.previews.count(this.resourceId(), this.id);
        } catch (error) { this.error = isCmsError(error) ? error.message : __('The link could not be created.'); }
    }

    @Server()
    async revokePreviewLinks() {
        const cms = this.c.get('cms');
        await cms.previews.revoke(this.resourceId(), this.id, this.c.get('principal'));
        this.previewLink = '';
        this.previewLinks = 0;
    }

    @Client()
    async copyPreviewLink() {
        this.message = '';
        this.error = '';
        try { await navigator.clipboard.writeText(this.previewLink); this.message = __('Link copied.'); }
        catch { this.error = __('Copy the link from the box.'); }
    }

    @Server({ input: input.args(input.string({ maxLength: 100 })) })
    async translate(locale: string) {
        const cms = this.c.get('cms');
        this.fromRoute();
        try {
            const translation = await cms.entries.translate(this.route, this.id, locale, this.c.get('principal'));
            return this.redirect(`/dashboard/content/${this.route}/${translation.id}`);
        } catch (error) { this.error = isCmsError(error) ? error.message : __('The translation could not be started.'); }
    }

    @Client()
    async openPatterns(field: string) {
        this.patternPicker = { open: true, field, starter: false };
        await this.findPatterns();
    }

    @Server()
    async findPatterns() {
        this.fromRoute();
        await this.loadPatterns(this.route, false);
    }

    @Client()
    async insertPattern(id: string, copy: boolean) {
        const picker = this.patternPicker;
        this.patternPicker = { open: false, field: '', starter: false };
        const choice = this.patternChoices.find(entry => entry.id === id);
        const view = this.view;
        if (!choice || !view) return;
        const field = picker.starter ? contentField(view) ?? '' : picker.field;
        const content = await this.patternContent(id);
        if (!field || !content) return;
        this.patternTitles = { ...this.patternTitles, [id]: choice.title };
        const added: EditorBlock[] = choice.synced && !copy ? [{ _id: blockId(), type: 'core/pattern', data: { pattern: id } }] : editorBlocks(content as EditorBlock[], view.blocks);
        this.set(field, picker.starter ? added : [...this.blocks(field), ...added]);
    }

    @Server({ input: input.args(input.string({ maxLength: 200 })) })
    async patternContent(id: string): Promise<Block[] | null> {
        return patternBlocks(this.c.get('cms'), id, this.c.get('principal'));
    }

    @Client()
    setSlug(value: string) {
        this.slugTouched = true;
        this.set('slug', value.toLowerCase().replace(/\s+/g, '-'));
    }

    @Client()
    toggleTerm(taxonomy: string, id: string, checked: boolean) {
        const current = (this.values[taxonomy] as string[] | undefined) ?? [];
        this.set(taxonomy, checked ? [...new Set([...current, id])] : current.filter(entry => entry !== id));
    }

    @Client()
    addTags(taxonomy: string) {
        const names = (this.tagDrafts[taxonomy] ?? '').split(',').map(name => name.trim()).filter(Boolean);
        const current = (this.values[taxonomy] as string[] | undefined) ?? [];
        const known = new Set(current.map(name => name.toLowerCase()));
        this.set(taxonomy, [...current, ...names.filter(name => !known.has(name.toLowerCase()))]);
        this.tagDrafts = { ...this.tagDrafts, [taxonomy]: '' };
    }

    @Client()
    removeTag(taxonomy: string, name: string) {
        this.set(taxonomy, ((this.values[taxonomy] as string[] | undefined) ?? []).filter(entry => entry !== name));
    }

    @Client()
    async showTab(id: string, tab: 'write' | 'preview', text: string) {
        this.tabs = { ...this.tabs, [id]: tab };
        if (tab === 'preview') await this.preview(id, text);
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 }), input.string({ maxLength: 100_000 })) })
    async preview(id: string, text: string) {
        this.rendered = { ...this.rendered, [id]: renderMarkdown(text.slice(0, 200_000)) };
    }

    @Client()
    format(id: string, text: string, change: (value: string) => void, before: string, after = '', placeholder = '') {
        const element = document.getElementById(id) as HTMLTextAreaElement | null;
        const start = element?.selectionStart ?? text.length;
        const end = element?.selectionEnd ?? text.length;
        const selected = text.slice(start, end) || placeholder;
        change(`${text.slice(0, start)}${before}${selected}${after}${text.slice(end)}`);
        requestAnimationFrame(() => { element?.focus(); element?.setSelectionRange(start + before.length, start + before.length + selected.length); });
    }

    private blocks(field: string): EditorBlock[] {
        return (this.values[field] as EditorBlock[] | undefined) ?? [];
    }

    @Client()
    setBlock(field: string, id: string, key: string, value: unknown) {
        this.set(field, updateBlock(this.blocks(field), id, block => ({ ...block, data: { ...block.data, [key]: value } })));
    }

    @Client()
    async openPicker(target: MediaTarget) {
        this.picker = { ...this.picker, open: true, target, kind: target.fileKind ?? 'image' };
        this.pickerErrors = [];
        await this.findMedia(this.picker.search, this.picker.kind);
    }

    @Client()
    closePicker() {
        this.picker = { ...this.picker, open: false, target: null };
    }

    @Server({ input: input.args(input.string({ maxLength: 2000 }), input.string({ maxLength: 2000 })) })
    async findMedia(search: string, kind: string) {
        await this.assertEditor();
        const files = this.c.get('cms').files;
        if (!files) { this.picker = { ...this.picker, items: [] }; return; }
        const page = await files.list({ search: search.slice(0, 100), limit: 40, ...(kind ? { kind: kind as MediaKind } : {}) });
        this.picker = { ...this.picker, search, kind, items: page.items.map(file => ({ id: file.id, url: `/media/${file.id}/${encodeURIComponent(file.name)}`, title: file.title, alt: file.alt,
            contentType: file.contentType, width: file.width, height: file.height, size: formatBytes(file.size), name: file.name })) };
    }

    @Client()
    choose(file: MediaPreview) {
        const target = this.picker.target;
        if (!target) return;
        this.previews = { ...this.previews, [file.id]: file };
        if (target.style) {
            if (this.blockDialog) this.setDialogStyle({ ...this.blockDialog.style, style: { ...this.blockDialog.style.style, [target.style]: file.id } });
        } else if (target.richText) {
            const editor = richTextEditors.get(target.editor ?? `field-${target.field}`);
            if (mediaKind(file.contentType) === 'image') editor?.insertImage({ src: file.url, alt: file.alt || file.title, mediaId: file.id });
            else editor?.insertLink(file.title || __('Download'), file.url);
        } else if (target.group && target.key) {
            this.setGroup(target.field, target.key, file.id);
        } else if (target.rows?.length && target.key) {
            const current = this.rowValue(target.field, target.rows, target.key);
            this.setRowValue(target.field, target.rows, target.key, target.multiple ? [...new Set([...(Array.isArray(current) ? current as string[] : []), file.id])] : file.id);
        } else if (target.insert) {
            const markdown = mediaKind(file.contentType) === 'image' ? `![${file.alt || file.title}](${file.url})` : `[${file.title}](${file.url})`;
            if (target.dialog && target.key && this.blockDialog) this.format(target.editor ?? '', String(this.blockDialog.values[target.key] ?? ''), value => this.setDialogValue(target.key!, value), `${markdown}\n`);
            else this.format(target.editor ?? `field-${target.field}`, String(this.values[target.field] ?? ''), value => this.set(target.field, value), `${markdown}\n`);
        } else if (target.dialog && target.key && this.blockDialog) {
            const current = this.blockDialog.values[target.key];
            this.setDialogValue(target.key, target.multiple ? [...new Set([...(Array.isArray(current) ? current as string[] : []), file.id])] : file.id);
        } else if (target.block !== undefined && target.key) {
            const current = findBlock(this.blocks(target.field), target.block)?.data[target.key];
            this.setBlock(target.field, target.block, target.key, target.multiple ? [...new Set([...(Array.isArray(current) ? current : []), file.id])] : file.id);
        } else {
            const current = this.values[target.field];
            this.set(target.field, target.multiple ? [...new Set([...(Array.isArray(current) ? current as string[] : []), file.id])] : file.id);
        }
        if (!target.multiple) this.closePicker();
    }

    @Client()
    async uploadInPicker(event: Event) {
        const input = event.currentTarget as HTMLInputElement;
        const files = [...(input.files ?? [])];
        this.pickerErrors = [];
        for (const file of files) {
            try { this.choose(await uploadFile(file)); }
            catch (error) { this.pickerErrors = [...this.pickerErrors, (error as Error).message || __('The upload failed.')]; }
        }
        input.value = '';
        await this.findMedia('', this.picker.kind);
    }

    @Client()
    insertRichBlock(field: string, type: string, editorId?: string) {
        const option = this.view?.blocks.find(block => block.name === type);
        const editor = richTextEditors.get(editorId ?? `field-${field}`);
        if (!option || !editor) return;
        const values = blockDefaults(option);
        const block: EmbeddedBlock = { _id: blockId(), type, data: editorInput(option.fields, values).input };
        editor.insertBlock(block);
        if (option.fields.length) this.blockDialog = { field, id: block._id, type, values, errors: {}, embedded: true, tab: 'general', style: styleValues({}), ...(editorId ? { editor: editorId } : {}) };
    }

    @Client()
    editRichBlock(field: string, block: EmbeddedBlock, editorId?: string) {
        const empty = { tab: 'general' as const, style: styleValues({}), ...(editorId ? { editor: editorId } : {}) };
        if (block.type === 'core/pattern') { this.blockDialog = { field, id: block._id, type: block.type, values: { pattern: block.data.pattern }, errors: {}, embedded: true, ...empty }; return; }
        const option = this.view?.blocks.find(entry => entry.name === block.type);
        if (!option) { this.message = ''; this.error = __('This block type is no longer available.'); return; }
        this.blockDialog = { field, id: block._id, type: block.type, errors: {}, embedded: true, ...empty,
            values: Object.fromEntries(option.fields.map(entry => [entry.name, controlValue(entry, block.data[entry.name] ?? entry.defaultValue)])) };
    }

    @Client()
    editTreeBlock(field: string, id: string) {
        const block = findBlock(this.blocks(field), id);
        const option = this.view?.blocks.find(entry => entry.name === block?.type);
        if (block?.type === 'core/pattern') { this.blockDialog = { field, id, type: block.type, values: { pattern: block.data.pattern }, errors: {}, embedded: false, tab: 'general', style: styleValues({}) }; return; }
        if (!block || !option) return;
        this.blockDialog = { field, id, type: block.type, errors: {}, embedded: false, tab: 'general', style: styleValues(block), ...(block.when ? { when: block.when } : {}),
            values: Object.fromEntries(option.fields.filter(entry => entry.kind !== 'richtext').map(entry => [entry.name, block.data[entry.name] ?? controlValue(entry, entry.defaultValue)])) };
    }

    @Client()
    setDialogValue(name: string, value: unknown) {
        if (!this.blockDialog) return;
        this.applyBlockDialog({ ...this.blockDialog, values: { ...this.blockDialog.values, [name]: value }, errors: { ...this.blockDialog.errors, [name]: '' } });
    }

    @Client()
    setDialogStyle(style: StyleValues) {
        if (this.blockDialog) this.applyBlockDialog({ ...this.blockDialog, style });
    }

    @Client()
    setDialogCondition(when: BlockCondition | null) {
        if (!this.blockDialog) return;
        const { when: _previous, ...rest } = this.blockDialog;
        this.applyBlockDialog(when ? { ...rest, when } : rest);
    }

    @Client()
    showDialogTab(tab: BlockTab) {
        if (this.blockDialog) this.blockDialog = { ...this.blockDialog, tab };
    }

    @Client()
    applyBlockDialog(dialog: BlockDialog) {
        const option = this.view?.blocks.find(block => block.name === dialog.type);
        if (!option) return;
        if (dialog.embedded) {
            const { input, errors } = editorInput(option.fields, dialog.values);
            this.blockDialog = { ...dialog, errors: { ...dialog.errors, ...errors } };
            richTextEditors.get(dialog.editor ?? `field-${dialog.field}`)?.updateBlock(dialog.id, input);
            return;
        }
        const fields = option.fields.filter(entry => entry.kind !== 'richtext');
        const { input, errors } = editorInput(fields, dialog.values);
        const taken = this.otherBlockIds(dialog.field, dialog.id);
        const id = blockIdOf({ _id: dialog.id }, dialog.style, taken);
        this.blockDialog = { ...dialog, id, errors: { ...dialog.errors, ...errors } };
        this.set(dialog.field, updateBlock(this.blocks(dialog.field), dialog.id, block => {
            const { when: _previous, ...rest } = block;
            return withStyle({ ...rest, ...(dialog.when ? { when: dialog.when } : {}), data: { ...Object.fromEntries(Object.entries(block.data).filter(([name]) => option.fields.find(entry => entry.name === name)?.kind === 'richtext')), ...input } }, dialog.style, taken);
        }));
    }

    private otherBlockIds(field: string, except: string): ReadonlySet<string> {
        return new Set(flattenBlocks(this.blocks(field)).map(block => block._id).filter(id => id !== except));
    }

    @Client()
    async detachPattern() {
        const dialog = this.blockDialog;
        if (!dialog || dialog.embedded || !this.view) return;
        this.blockDialog = null;
        const content = await this.patternContent(String(dialog.values.pattern ?? ''));
        if (!content) return;
        const copy = editorBlocks(content as EditorBlock[], this.view.blocks);
        const replace = (blocks: EditorBlock[]): EditorBlock[] => blocks.flatMap(block => block._id === dialog.id ? copy : [block.children ? { ...block, children: replace(block.children) } : block]);
        this.set(dialog.field, replace(this.blocks(dialog.field)));
    }

    @Server({ input: input.args(input.string({ maxLength: 200 }), input.string({ maxLength: 2000 }), input.string({ maxLength: 200 })) })
    async addTerm(taxonomy: string, name: string, parent: string) {
        const cms = this.c.get('cms');
        try {
            const view = await this.serverView();
            if (!view.taxonomies.some(entry => entry.name === taxonomy)) throw new ClientVisibleError(__('This collection has no such taxonomy.'));
            const term = await cms.taxonomies.create(taxonomy, { name, parent: parent || null }, { principal: this.c.get('principal') });
            this.view = { ...view, taxonomies: await Promise.all(view.taxonomies.map(async entry => entry.name === taxonomy ? { ...entry, terms: await termOptions(cms, taxonomy) } : entry)) };
            this.values = { ...this.values, [taxonomy]: [...((this.values[taxonomy] as string[] | undefined) ?? []), term.id] };
            this.termDrafts = { ...this.termDrafts, [taxonomy]: { name: '', parent: '' } };
        } catch (error) {
            this.error = isCmsError(error) || error instanceof ClientVisibleError ? error.message : __('The term could not be added.');
        }
    }

    @Client()
    async submit(intent: SaveIntent) {
        const title = this.view?.titleField ?? '';
        if (this.view?.titleRequired && intent !== 'trash' && !String(this.values[title] ?? '').trim()) {
            this.errors = { ...this.errors, [title]: __('Enter a title.') };
            this.message = '';
            this.error = __('Enter a title before saving.');
            document.getElementById('field-title')?.focus();
            return;
        }
        this.saving = true;
        this.error = '';
        this.message = '';
        let change: number | undefined;
        if (this.room) {
            try {
                const fresh = await this.room.fresh();
                change = fresh.change;
                this.onSnapshot(fresh, { initial: false, resets: [] });
            } catch { }
        }
        try { await this.save(this.values, intent, this.rev); }
        finally { this.saving = false; }
        if (this.error) this.revealErrorTab();
        else {
            this.dirty = false;
            this.unsaved = false;
            this.autosaved = this.snapshot();
            void this.announceSaved(change);
            this.persistNoteMoves();
            void this.settleUrl();
        }
    }

    @Client()
    private async settleUrl() {
        if (this.id === 'new' || !window.location.pathname.endsWith('/new')) return;
        const query = new URLSearchParams(window.location.search);
        query.set('saved', this.message === __('Published.') ? 'published' : this.message === __('Scheduled.') ? 'scheduled' : this.message === __('Submitted for review.') ? 'pending' : '1');
        await this.navigate(`/dashboard/content/${this.route}/${this.id}?${query}${window.location.hash}`, { history: 'replace' });
        // The page stays mounted during the navigation, so `onMount` does not run again.
        const url = new URL(window.location.href);
        if (url.searchParams.has('saved')) { url.searchParams.delete('saved'); window.history.replaceState(window.history.state, '', url); }
    }

    @Server({ input: input.args(input.record(), input.enum(['draft', 'publish', 'update', 'trash', 'restore']), input.number({ integer: true, min: 0 })) })
    async save(values: EditorValues, intent: SaveIntent, rev: number) {
        const cms = this.c.get('cms');
        this.errors = {};
        this.fromRoute();
        try {
            const record = await saveEntry(cms, this.route, this.id === 'new' ? null : this.id, values, intent, rev, this.c.get('principal'));
            if (this.id === 'new') this.id = record.id;
            await this.refreshSaved(cms, record, intent);
        } catch (error) {
            this.errors = fieldErrors(error);
            this.error = isCmsError(error) ? error.message : __('The entry could not be saved.');
        }
    }


    private async refreshSaved(cms: CmsHost, record: RecordShape, intent: SaveIntent) {
        this.rev = record.rev;
        const view = await this.serverView();
        const before = this.savedStatus;
        this.savedStatus = String(record.status ?? '');
        this.values = await entryValues(cms, view, record);
        this.previews = await mediaPreviews(cms, this.values, view);
        const collection = cms.schema.resource(view.resource).owner === 'cms' ? cms.collections.get(cms.schema.resource(view.resource).name) : null;
        const url = collection ? (await cms.entries.urls(collection, [record])).get(record.id) ?? null : null;
        this.meta = { ...this.meta, updatedAt: record.updatedAt, url: view.publishable && record.status !== 'published' ? null : url };
        this.autosaveOffer = null;
        this.message = intent === 'trash' ? __('Moved to the trash.') : intent === 'restore' ? __('Restored as a draft.')
            : record.status === 'scheduled' ? __('Scheduled.') : record.status === 'published' && before !== 'published' ? __('Published.')
            : record.status === 'pending' && before !== 'pending' ? __('Submitted for review.') : __('Saved.');
        await this.loadRevisions(record.id);
        if (this.mode === 'json' || this.json) { this.json = await entryJson(cms, this.route, record); this.jsonDirty = false; }
    }

    @Server()
    async loadJson() {
        const cms = this.c.get('cms');
        try {
            await this.assertEditor();
            const { resource } = routeResource(cms, this.route);
            const record = await cms.resource(resource.id).get(this.id, { principal: this.c.get('principal') });
            if (!record) { this.error = __('This entry does not exist or you cannot read it.'); return; }
            this.json = await entryJson(cms, this.route, record);
            this.jsonDirty = false;
        } catch (error) {
            this.error = isCmsError(error) || error instanceof ClientVisibleError ? error.message : __('The entry could not be loaded.');
        }
    }

    @Server({ input: input.args(input.string(), input.number({ integer: true, min: 0 })) })
    async applyJson(text: string, rev: number) {
        const cms = this.c.get('cms');
        this.errors = {};
        this.error = '';
        this.fromRoute();
        try {
            const record = await applyEntryJson(cms, this.route, this.id, text, rev, this.c.get('principal'));
            await this.refreshSaved(cms, record, 'update');
        } catch (error) {
            this.errors = fieldErrors(error);
            this.error = isCmsError(error) ? error.message : __('The entry could not be saved.');
        }
    }

    private editorTabs(): string[] {
        return [...(this.view?.layout.tabs.map(tab => tab.id) ?? ['edit']), ...(this.id !== 'new' ? ['json'] : [])];
    }

    private tabOf(name: string): string | null {
        const view = this.view;
        if (!view) return null;
        const groups = view.groups.map(group => ({ id: group.id, blocks: plainBlocks(group.blocks) }));
        for (const tab of view.layout.tabs) for (const entry of layoutBoxes(plainBlocks(tab.blocks))) if (boxFields(entry.id, groups).includes(name)) return tab.id;
        for (const entry of layoutBoxes(plainBlocks(view.layout.sidebar))) if (boxFields(entry.id, groups).includes(name)) return null;
        return view.layout.tabs[0]?.id ?? 'edit';
    }

    private errorsOn(tab: string): number {
        return Object.keys(this.errors).filter(name => this.tabOf(name) === tab).length;
    }

    @Client()
    private revealErrorTab() {
        if (this.errorsOn(this.mode)) return;
        const tabs = this.editorTabs();
        const target = Object.keys(this.errors).map(name => this.tabOf(name)).find((tab): tab is string => tab !== null && tabs.includes(tab));
        if (target && target !== this.mode) void this.showMode(target);
    }

    @Client()
    async showMode(mode: string) {
        if (mode === this.mode) return;
        this.mode = mode;
        this.announce({ tab: mode });
        rememberTab(mode, this.editorTabs());
        if (mode === 'json' && !this.jsonDirty) await this.loadJson();
    }

    @Client()
    async submitJson() {
        this.saving = true;
        this.message = '';
        try { await this.applyJson(this.json, this.rev); }
        finally { this.saving = false; }
        if (!this.error) { this.dirty = false; this.unsaved = false; this.autosaved = this.snapshot(); void this.announceSaved(); if (!this.message) this.message = __('Saved.'); }
    }

    private jsonPanel(): TemplateResult {
        return html`<div class="space-y-3">
            <p class="text-sm text-muted-foreground">${__('The entry as the content API answers it. Fields such as id, rev and url are read-only; everything else is saved as a PATCH would be, with the same checks.')}</p>
            ${Object.keys(this.errors).length ? html`<ul role="alert" class="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">${Object.entries(this.errors).map(([name, message]) => html`<li><code class="text-xs">${name}</code> ${this.describe(message)}</li>`)}</ul>` : null}
            ${component(CodeEditor, { id: 'field-json', value: this.json, language: 'json', label: __('Entry JSON'), ...(this.schema ? { schema: this.schema } : {}), class: 'min-h-[24rem] rounded-md border border-input bg-background shadow-xs focus-within:border-ring focus-within:ring-ring/50 focus-within:ring-[3px]',
                onChange: (value: string) => { this.json = value; this.jsonDirty = true; this.dirty = true; } })}
            <div class="flex items-center gap-2">
                ${component(Button, { type: 'button', size: 'sm', disabled: this.saving || !this.jsonDirty, '@click': () => this.submitJson() }, __('Apply JSON'))}
                ${component(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: this.saving, '@click': () => this.loadJson() }, __('Reload'))}
            </div>
        </div>`;
    }

    private errorFor(name: string): TemplateResult | null {
        return this.errors[name] ? html`<p role="alert" class="text-xs text-destructive">${this.describe(this.errors[name]!)}</p>` : null;
    }

    private describe(message: string): string {
        const view = this.view;
        if (!view) return message;
        return describeBlockError(message, view.fields.filter(field => field.kind === 'blocks').flatMap(field => this.blocks(field.name)), view.blocks);
    }

    private mediaControl(target: MediaTarget, value: unknown, label: string): TemplateResult {
        const ids = Array.isArray(value) ? value as string[] : typeof value === 'string' && value ? [value] : [];
        const remove = (id: string) => target.group && target.key ? this.setGroup(target.field, target.key, null)
            : target.rows?.length && target.key ? this.setRowValue(target.field, target.rows, target.key, target.multiple ? ids.filter(entry => entry !== id) : null)
            : target.dialog && target.key ? this.setDialogValue(target.key, target.multiple ? ids.filter(entry => entry !== id) : null)
            : target.block !== undefined && target.key
            ? this.setBlock(target.field, target.block, target.key, target.multiple ? ids.filter(entry => entry !== id) : null)
            : this.set(target.field, target.multiple ? ids.filter(entry => entry !== id) : null);
        return html`<div class="space-y-2">
            ${ids.length ? html`<div class=${target.multiple ? 'grid grid-cols-3 gap-2' : ''}>${ids.map(id => {
                const file = this.previews[id];
                return html`<figure class="group relative overflow-hidden rounded-md border border-border bg-muted">
                    ${file && mediaKind(file.contentType) === 'image'
                        ? html`<img src=${file.url} alt=${file.alt} class="aspect-video w-full object-cover" loading="lazy">`
                        : file && mediaKind(file.contentType) === 'video' ? html`<video src=${file.url} class="aspect-video w-full bg-black" controls preload="metadata"></video>`
                        : file && mediaKind(file.contentType) === 'audio' ? html`<div class="space-y-1 p-3"><p class="truncate text-xs text-muted-foreground">${file.title || file.alt}</p><audio src=${file.url} class="w-full" controls preload="metadata"></audio></div>`
                        : html`<p class="p-3 text-xs text-muted-foreground">${file?.title ?? id}</p>`}
                    <div class="absolute right-1 top-1 rounded bg-background">${iconButton(['media', target.field, target.block, target.key, id, 'remove'].filter(Boolean).join('-').replace(/[^\w-]+/g, '-'), 'trash-bin-trash', __('Remove'), () => remove(id), { danger: true, class: 'shadow-sm' })}</div>
                </figure>`;
            })}</div>` : null}
            ${component(Button, { type: 'button', variant: 'outline', size: 'sm', '@click': () => this.openPicker(target) },
                ids.length && !target.multiple ? `${__('Replace')} ${label.toLowerCase()}` : `${__('Choose')} ${label.toLowerCase()}`)}
        </div>`;
    }

    private control(field: EditorField, value: unknown, change: (value: unknown) => void, target: MediaTarget, id: string): TemplateResult {
        if (this.view?.route === 'patterns' && field.name === 'starter' && target.block === undefined) {
            const chosen = Array.isArray(value) ? value.map(String) : [];
            return html`<div id=${id} class="space-y-1.5">${this.collectionChoices.map(choice => html`<div>${component(Checkbox, { label: choice.label, checked: chosen.includes(choice.name), '@change': (event: Event) => change((event.target as HTMLInputElement).checked
                    ? [...new Set([...chosen, choice.name])] : chosen.filter(name => name !== choice.name)) })}</div>`)}</div>`;
        }
        if (field.multiple && !field.media) {
            if (field.kind === 'enum') return choicesControl(field, value, change, id);
            return multipleControl(field, value, change, id, (item, itemChange, itemId) => this.control({ ...field, multiple: false }, item, itemChange, target, itemId));
        }
        if (field.kind === 'json' && field.fields.length && target.block === undefined && !target.group) {
            return groupFields(field, value, change, id, (sub, subValue, subChange, subId) => this.control(sub, subValue, subChange, { field: target.field, group: true, key: sub.name }, subId));
        }
        if (this.view?.route === 'forms' && field.name === 'notifications' && target.block === undefined) {
            return notificationRulesControl(String(value ?? ''), conditionFields(this.blocks('body'), this.view.blocks), id, change);
        }
        switch (field.kind) {
            case 'rows': return component(FieldGroupView, {
                id, blocks: [{ _id: field.name, type: 'field/repeater', data: { name: field.name, label: field.label } }], options: this.view?.blocks ?? [], fields: [field], values: { [field.name]: value },
                onChange: (_name: string, next: unknown) => change(next), hidden: new Set<string>(),
                presence: (anchor: string) => anchor === field.name ? [] : this.peersIn(anchor),
                control: (sub: EditorField, subValue: unknown, subChange: (value: unknown) => void, rows: RowPath, subId: string) => this.control(sub, subValue, subChange, { field: target.field, rows, key: sub.name }, subId),
            });
            case 'text': if (field.format === 'markdown' && target.block === undefined) return this.markdownControl(field, value, change, id, target); break;
            case 'blocks': return this.blocksControl(field);
            case 'richtext': {
                const shared = target.block !== undefined || id !== field.name
                    ? target.dialog || target.rows || target.group ? null : target.block !== undefined ? richTextPath(target.field, { id: target.block, key: target.key ?? field.name })
                        : id === `field-${field.name}` && this.sharedRichText(field.name) ? richTextPath(field.name) : null
                    : this.sharedRichText(field.name) ? richTextPath(field.name) : null;
                if (target.block !== undefined || id !== field.name) return component(RichTextField, {
                    id, label: field.label, value: (value as RichTextDoc | null) ?? null, blocks: target.dialog ? [] : this.richTextBlocks(field), onChange: (doc: RichTextDoc) => change(doc),
                    onMedia: () => this.openPicker({ field: target.field, richText: true, editor: id }),
                    onInsertBlock: (type: string) => this.insertRichBlock(target.field, type, id), onEditBlock: (block: EmbeddedBlock) => this.editRichBlock(target.field, block, id),
                    bindings: this.bindings(), patternTitles: this.patternTitles,
                    ...this.collabFor(shared), ...this.notesFor(shared),
                });
                return component(RichTextField, {
                    id, label: field.label, value: (value as RichTextDoc | null) ?? null,
                    blocks: this.richTextBlocks(field), bindings: this.bindings(),
                    onChange: (doc: RichTextDoc) => change(doc),
                    onMedia: () => this.openPicker({ field: field.name, richText: true }),
                    onInsertBlock: (type: string) => this.insertRichBlock(field.name, type),
                    onEditBlock: (block: EmbeddedBlock) => this.editRichBlock(field.name, block),
                    patternTitles: this.patternTitles,
                    ...this.collabFor(shared), ...this.notesFor(shared),
                });
            }
            default: if (field.media && field.kind === 'string') return this.mediaControl({ ...target, multiple: field.multiple, fileKind: chooserKind(field) }, value, field.label);
        }
        return fieldControl(field, value, change, id, { options: this.references[field.name] ?? [], ...(this.view ? { sources: this.view.sources } : {}), ...(target.block !== undefined && !field.media ? { bindings: this.bindings() } : {}),
            ...(target.dialog && this.blockDialog ? { language: String(this.blockDialog.values.language ?? '') } : {}) }) ?? html``;
    }

    private richTextBlocks(field: EditorField) {
        return (this.view?.blocks ?? []).filter(block => block.name !== 'core/pattern' && !block.input && block.category !== 'data' && (!field.blocks.length || field.blocks.includes(block.name)));
    }

    private bindings(): BindingChoice[] {
        const view = this.view;
        if (!view) return [];
        const grouped = flattenGroupFields(plainBlocks(view.groups.flatMap(group => group.blocks)))
            .flatMap(block => {
                const kind = BINDABLE_FIELD_BLOCKS[block.type.replace(/^field\//, '')];
                const name = String(block.data.name ?? '');
                return kind && name ? [{ name, label: String(block.data.label ?? name), kind, media: false }] : [];
            });
        const own = view.fields.filter(field => !grouped.some(entry => entry.name === field.name));
        return bindingChoices([...own, ...grouped]);
    }

    private markdownControl(field: EditorField, value: unknown, change: (value: unknown) => void, id: string, target: MediaTarget): TemplateResult {
        const tab = this.tabs[id] ?? 'write';
        const text = String(value ?? '');
        const wrap = (before: string, after: string, placeholder: string) => this.format(id, text, next => change(next), before, after, placeholder);
        const tool = (label: string, title: string, run: () => void) => html`<button type="button" title=${title} aria-label=${title}
            class="rounded px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground border-none bg-transparent cursor-pointer" @click=${run}>${label}</button>`;
        return component(Tabs, {
            id: `${id}-editor`, label: `${field.label} ${__('editor')}`, value: tab, variant: 'underline',
            class: 'rounded-lg border border-border bg-card [&>.cs-tabs__panel]:mt-0',
            listProps: { class: 'w-full' }, onValueChange: (entry: string) => this.showTab(id, entry === 'preview' ? 'preview' : 'write', text),
            items: [
                { value: 'write', label: __('Write'), content: html`
                <div class="flex flex-wrap items-center gap-0.5 border-b border-border px-2 py-1.5" role="toolbar" aria-label=${__('Formatting')}>
                    ${tool('B', __('Bold'), () => wrap('**', '**', __('bold text')))}
                    ${tool('I', __('Italic'), () => wrap('_', '_', __('italic text')))}
                    ${tool('H2', __('Heading'), () => wrap('\n## ', '\n', __('Heading')))}
                    ${tool('“ ”', __('Quote'), () => wrap('\n> ', '\n', __('Quote')))}
                    ${tool('• List', __('Bulleted list'), () => wrap('\n- ', '\n', __('Item')))}
                    ${tool('</>', __('Code'), () => wrap('`', '`', 'code'))}
                    ${tool(__('Link'), __('Link'), () => wrap('[', '](https://)', __('link text')))}
                    ${tool(__('Add media'), __('Add media'), () => this.openPicker({ ...target, insert: true, editor: id }))}
                </div>
                <textarea id=${id} class="block min-h-[22rem] w-full resize-y rounded-b-lg border-0 bg-transparent p-4 font-mono text-sm leading-6 text-foreground focus:outline-none"
                    .value=${String(value ?? '')} @input=${(event: Event) => change((event.target as HTMLTextAreaElement).value)}
                    aria-describedby=${`${id}-hint`}></textarea>
                <p id=${`${id}-hint`} class="border-t border-border px-4 py-2 text-xs text-muted-foreground">${__('Markdown: **bold**, _italic_, ## headings, - lists, [links](https://example.com). Blocks: {{ block core/button label="Buy" url="/cart" /}}; values: {{ $.price }}, {{ $site.title }}.')}</p>` },
                { value: 'preview', label: __('Preview'), content: html`<div class="cms-prose min-h-[22rem] p-4">${this.rendered[id] ? unsafeHTML(this.rendered[id]!) : html`<p class="text-muted-foreground">${__('Nothing to preview.')}</p>`}</div>` },
            ],
        });
    }

    private blocksControl(field: EditorField): TemplateResult {
        return html`<div class="space-y-3">
            ${component(BlockTree, {
                id: `field-${field.name}`, blocks: this.blocks(field.name), options: this.view?.blocks ?? [], allowed: field.blocks, form: field.form, error: this.errors[field.name] ?? '',
                onEdit: (id: string) => this.editTreeBlock(field.name, id), lock: this.view?.templateLock,
                ...(field.form || this.view?.route === 'patterns' ? {} : { onPatterns: () => this.openPatterns(field.name) }),
                onChange: (blocks: EditorBlock[]) => this.set(field.name, blocks),
                control: (entry: EditorField, value: unknown, change: (value: unknown) => void, block: EditorBlock, id: string) => this.control(entry, value, change, { field: field.name, block: block._id, key: entry.name }, id),
                editing: this.editingBlocks(), onDrag: (id: string | null) => this.announce({ dragging: id ?? undefined }),
                ...(this.id === 'new' ? {} : { notes: this.blockNoteCounts(field.name), onNote: (id: string) => this.startNote(formatNoteTarget({ kind: 'block', field: field.name, block: id })), onNotes: (id: string) => this.showNotes({ block: id }) }),
            })}
            ${this.errorFor(field.name)}
        </div>`;
    }

    private fieldRow(field: EditorField, options: { labelHidden?: boolean } = {}): TemplateResult {
        const id = `field-${field.name}`;
        const value = this.values[field.name];
        const shared = field.shared && this.languages.multilingual;
        const control = this.control(field, value, entry => this.set(field.name, entry), { field: field.name }, id);
        const here = this.peersIn(field.name);
        const tools = this.noteTools(field.name);
        const inline = tools !== null && field.kind === 'string' && !field.media && !field.multiple && !field.choicesFrom && !field.fields.length;
        const shown = shared && this.sharedLocked ? html`<fieldset disabled class="contents">${control}</fieldset>` : control;
        return html`<div class="group space-y-1.5" data-shared=${shared ? 'true' : ''} data-field=${field.name} style=${presenceOutline(here)}>
            ${field.kind === 'boolean' ? tools : html`<div class="flex items-center gap-2"><label for=${id} class=${options.labelHidden ? 'sr-only' : 'block text-sm font-medium text-foreground'}>${field.label}${field.required ? html`<span class="text-destructive"> *</span>` : null}</label>${inline ? null : tools}</div>`}
            ${here.length ? presenceChip(here, __('is here')) : null}
            ${inline ? inlineNoteTools(shown, tools) : shown}
            ${field.description && !(field.kind === 'text' && field.format === 'markdown') ? html`<p class="text-xs text-muted-foreground">${field.description}</p>` : null}
            ${shared ? html`<p class="text-xs text-muted-foreground">${this.sharedLocked ? __('Same in every language. You cannot edit every translation, so it is read-only here.') : __('Same in every language: saving copies it to the translations.')}</p>` : null}
            ${field.kind === 'blocks' ? null : this.errorFor(field.name)}
        </div>`;
    }

    private publishBox(view: EditorView): TemplateResult {
        const status = String(this.values.status ?? 'draft');
        const isNew = this.id === 'new';
        const live = this.savedStatus === 'published' || this.savedStatus === 'scheduled';
        const at = typeof this.values.publishedAt === 'string' && this.values.publishedAt ? Date.parse(`${this.values.publishedAt}Z`) : NaN;
        const future = Number.isFinite(at) && at > Date.now();
        const button = (label: string, intent: SaveIntent, variant: 'default' | 'outline' = 'default') =>
            component(Button, { type: 'button', variant, size: 'sm', disabled: this.saving, '@click': () => this.submit(intent) }, label);
        const primary = !view.publishable ? button(isNew ? __('Save') : __('Update'), 'update')
            : status === 'trash' ? button(__('Restore'), 'restore')
            : live && (status === 'published' || status === 'scheduled') ? button(future ? __('Update schedule') : __('Update'), 'update')
            : status === 'published' || status === 'scheduled' ? button(future ? __('Schedule') : __('Publish'), 'update')
            : status === 'pending' ? button(__('Submit for review'), 'update')
            : button(__('Save draft'), 'update');
        const selectable = ['draft', 'pending', 'published'] as const;
        return box(view.publishable ? __('Publish') : __('Save'), html`
            ${view.publishable && status !== 'trash' ? this.tracked('status', component(NativeSelect, { id: 'field-status', size: 'sm', '@change': (event: Event) => this.set('status', (event.target as HTMLSelectElement).value) }, html`
                    ${selectable.map(value => html`<option value=${value} ?selected=${(status === 'scheduled' ? 'published' : status) === value}>${value === 'published' && future ? __('Scheduled') : __(STATUS_LABELS[value])}</option>`)}`),
                { label: html`<label for="field-status" class="block text-xs font-medium text-foreground">${__('Status')}</label>` })
            : view.publishable ? html`<p class="flex items-center gap-2 text-sm text-muted-foreground">${__('Status')}: ${statusBadge(status)}</p>` : null}
            ${view.publishable ? this.tracked('publishedAt', html`
                ${component(Input, { id: 'field-publishedAt', type: 'datetime-local', size: 'sm', '.value': String(this.values.publishedAt ?? ''), '@input': (event: Event) => this.set('publishedAt', (event.target as HTMLInputElement).value) })}
                <p class="text-xs text-muted-foreground">${future && (status === 'published' || status === 'scheduled') ? __('Goes live at this time.') : __('Leave empty to publish immediately.')}</p>
                ${this.errorFor('publishedAt')}`,
                { label: html`<label for="field-publishedAt" class="block text-xs font-medium text-foreground">${live && !future ? __('Published on (UTC)') : __('Publish on (UTC)')}</label>` }) : null}
            ${view.publishable && status !== 'trash' ? this.tracked('unpublishAt', html`
                ${component(Input, { id: 'field-unpublishAt', type: 'datetime-local', size: 'sm', '.value': String(this.values.unpublishAt ?? ''), '@input': (event: Event) => this.set('unpublishAt', (event.target as HTMLInputElement).value) })}
                <p class="text-xs text-muted-foreground">${__('Goes back to draft at this time. Leave empty to keep it published.')}</p>
                ${this.errorFor('unpublishAt')}`,
                { label: html`<label for="field-unpublishAt" class="block text-xs font-medium text-foreground">${__('Unpublish on (UTC)')}</label>` }) : null}
            ${!isNew && (view.path !== null || view.route === 'forms') ? html`<div class="space-y-2 border-t border-border pt-3">
                <div class="flex flex-wrap items-center gap-2">
                    ${component(Button, { type: 'button', variant: 'outline', size: 'sm', '@click': () => this.openPreview() }, __('Preview'))}
                    ${status !== 'published' ? component(Button, { type: 'button', variant: 'ghost', size: 'sm', '@click': () => this.createPreviewLink() }, __('Get preview link')) : null}
                </div>
                ${this.previewLink ? html`<div class="flex gap-1"><input readonly aria-label=${__('Preview link')} class=${`${CONTROL} py-1 text-xs`} .value=${this.previewLink}
                    @focus=${(event: Event) => (event.target as HTMLInputElement).select()}>${component(Button, { type: 'button', size: 'sm', variant: 'outline', '@click': () => this.copyPreviewLink() }, __('Copy'))}</div>
                    <p class="text-xs text-muted-foreground">${__('Anyone with the link can see this entry for 7 days.')}</p>` : null}
                ${this.previewLinks ? html`<p class="text-xs text-muted-foreground">${this.previewLinks} ${this.previewLinks === 1 ? __('preview link is active.') : __('preview links are active.')}
                    <button type="button" class="text-destructive hover:underline bg-transparent border-none p-0 cursor-pointer" @click=${() => this.revokePreviewLinks()}>${__('Revoke')}</button></p>` : null}
            </div>` : null}
            ${isNew ? null : html`<dl class="space-y-0.5 text-xs text-muted-foreground">
                ${this.meta.author && !this.values.authors ? html`<div>${__('Author')}: <span class="text-foreground">${this.meta.author}</span></div>` : null}
                <div>${__('Last modified')}: ${shortDate(this.meta.updatedAt)}</div>
                <div>${__('Revision')} #${this.rev}</div>
            </dl>`}
            ${this.autosavedAt ? html`<p class="text-xs text-muted-foreground" aria-live="polite">${__('Draft autosaved at')} ${shortDate(this.autosavedAt)}</p>` : null}
            <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                ${view.publishable && !isNew && status !== 'trash'
                    ? html`<button type="button" class="text-sm text-destructive hover:underline bg-transparent border-none p-0 cursor-pointer" @click=${() => this.submit('trash')}>${__('Move to trash')}</button>`
                    : html`<span></span>`}
                <span class="flex flex-wrap gap-2">${primary}</span>
            </div>`, { id: 'publish-box' });
    }

    private checks(): Check[] {
        const seo = (this.values.seo as Record<string, unknown> | undefined) ?? {};
        const blocks = Object.entries(this.values).flatMap(([name, value]) => this.view?.fields.find(field => field.name === name)?.kind === 'blocks' && Array.isArray(value) ? value as Block[] : []);
        let host = '';
        try { host = new URL(this.seo.origin).host; } catch { }
        const input = { title: String(this.values.title ?? ''), seoTitle: String(seo.title ?? ''), description: String(seo.description ?? ''), summary: String(this.values.summary ?? ''), host, article: this.seo.article };
        // The checks read the text of every block, so reuse the last result.
        const openNotes = this.openRoots().length;
        const key = [...Object.values(input), ...blocks, openNotes, this.notesGate];
        if (this.checked && this.checked.key.length === key.length && this.checked.key.every((part, index) => part === key[index])) return this.checked.checks;
        const notes: Check[] = openNotes ? [{ id: 'notes', status: 'warn', message: this.notesGate
            ? (openNotes === 1 ? __('1 open note holds this entry back from publishing.') : `${openNotes} ${__('open notes hold this entry back from publishing.')}`)
            : (openNotes === 1 ? __('1 open note is waiting for review.') : `${openNotes} ${__('open notes are waiting for review.')}`) }] : [];
        const checks = [...entryChecks({ ...input, blocks, types: new Map(CORE_BLOCKS.map(block => [block.name, block])) }), ...notes];
        this.checked = { key, checks };
        return checks;
    }

    @Client()
    async copyLink(url: string) {
        this.message = '';
        this.error = '';
        try { await navigator.clipboard.writeText(`${this.seo.origin}${url}`); this.message = __('Link copied.'); }
        catch { this.error = __('The link could not be copied.'); }
    }

    private assistantBox(): TemplateResult {
        const button = (kind: 'title' | 'excerpt' | 'summary', label: string, shown: boolean) => shown ? html`<button type="button" class="rounded-md border border-border bg-background px-2.5 py-1 text-xs text-foreground hover:bg-muted disabled:opacity-50" ?disabled=${Boolean(this.assistantBusy)} @click=${() => this.ask(kind)}>${this.assistantBusy === kind ? __('Thinking…') : label}</button>` : null;
        return box(__('Assistant'), html`<div class="space-y-2">
            <p class="text-xs text-muted-foreground">${__('Suggestions from the content, written into the field for you to edit.')}</p>
            <div class="flex flex-wrap gap-2">${button('title', __('Suggest a title'), this.values.title !== undefined)}${button('excerpt', __('Suggest an excerpt'), this.values.excerpt !== undefined)}${button('summary', __('Suggest a summary'), this.values.summary !== undefined)}</div>
            ${this.assistantError ? html`<p role="alert" class="text-xs text-destructive">${this.assistantError}</p>` : null}
        </div>`, { id: 'box-assistant' });
    }

    @Client()
    async ask(kind: 'title' | 'excerpt' | 'summary') {
        this.assistantBusy = kind;
        this.assistantError = '';
        try {
            const text = await this.suggest(kind, this.values);
            if (text) this.set(kind, text);
        } catch (error) {
            this.assistantError = (error as Error).message || __('No suggestion came back.');
        } finally { this.assistantBusy = ''; }
    }

    @Server({ input: input.args(input.enum(['title', 'excerpt', 'summary']), input.record()) })
    async suggest(kind: 'title' | 'excerpt' | 'summary', values: EditorValues): Promise<string> {
        const cms = this.c.get('cms');
        if (!cms.ai) throw new ClientVisibleError(__('The application has no AI provider.'));
        await this.assertEditor();
        const principal = this.c.get('principal');
        if (!(await cms.attempts.attempt('suggest', principalId(principal), SUGGESTIONS.max, SUGGESTIONS.windowMs))) throw new ClientVisibleError(__('Too many suggestions in a short time. Wait a minute and try again.'));
        const parts: string[] = [];
        for (const [name, value] of Object.entries(values)) {
            if (name === kind || parts.join(' ').length > 12_000) continue;
            if (typeof value === 'string' && ['title', 'excerpt', 'summary'].includes(name) && value.trim()) parts.push(`${name}: ${value.trim()}`);
            else if (Array.isArray(value) && value.length && typeof value[0] === 'object' && value[0] && 'type' in (value[0] as object)) parts.push(blocksPlain(value as Block[], cms.blocks.types, doc => richTextPlain(doc), 12_000));
            else if (value && typeof value === 'object' && (value as { type?: string }).type === 'doc') parts.push(richTextPlain(value as RichTextDoc, 12_000));
        }
        const content = parts.join('\n\n').trim().slice(0, 12_000);
        if (!content) throw new ClientVisibleError(__('Write some content first.'));
        const ask = kind === 'title' ? 'Write one title of at most 70 characters for this content. Answer with the title alone.'
            : kind === 'excerpt' ? 'Write a one-sentence excerpt of at most 160 characters that invites reading this content. Answer with the sentence alone.'
            : 'Write a summary of two or three sentences that answers what this content is about, for readers and answer engines. Answer with the summary alone.';
        const answer = await cms.ai.complete({ system: 'You write for a website. Answer in the language of the content, plainly, with no quotation marks, labels or Markdown.', prompt: `${ask}\n\nContent:\n${content}`, maxTokens: 300 });
        return answer.replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '').replace(/^(?:Title|Excerpt|Summary):\s*/i, '').slice(0, kind === 'title' ? 200 : 2000);
    }

    private seoBox(): TemplateResult {
        const seo = (this.values.seo as Record<string, unknown> | undefined) ?? {};
        const variables = { title: String(seo.title ?? '') || String(this.values.title ?? ''), sep: this.seo.separator, site: this.seo.siteTitle, tagline: this.seo.tagline, excerpt: String(seo.description ?? '') || String(this.values.excerpt ?? ''), author: this.meta.author, collection: this.seo.collection };
        const title = renderSeoTemplate(this.seo.titleTemplate, variables);
        const description = String(seo.description ?? '') || renderSeoTemplate(this.seo.descriptionTemplate, variables);
        const url = `${this.seo.origin}${this.meta.url ?? (this.view?.path !== null ? entryUrl(this.view?.path, [String(this.values.slug ?? '') || 'slug']) ?? '' : '')}`;
        const counter = (text: string, ideal: number) => html`<span class=${`text-xs ${[...text].length > ideal ? 'text-amber-600' : 'text-muted-foreground'}`}>${[...text].length} / ${ideal}</span>`;
        const text = (key: string, label: string, ideal: number, multiline = false) => this.tracked(`seo.${key}`,
            multiline ? component(Textarea, { id: `seo-${key}`, rows: 3, '.value': String(seo[key] ?? ''), '@input': (event: Event) => this.setGroup('seo', key, (event.target as HTMLTextAreaElement).value) })
                : component(Input, { id: `seo-${key}`, '.value': String(seo[key] ?? ''), '@input': (event: Event) => this.setGroup('seo', key, (event.target as HTMLInputElement).value) }),
            { label: html`<div class="flex items-center justify-between gap-3"><label for=${`seo-${key}`} class="block text-sm font-medium text-foreground">${label}</label>${counter(String(seo[key] ?? ''), ideal)}</div>`, inline: !multiline });
        const check = (key: string, label: string) => this.tracked(`seo.${key}`, html`<div>${component(Checkbox, { label, checked: seo[key] === true, '@change': (event: Event) => this.setGroup('seo', key, (event.target as HTMLInputElement).checked) })}</div>`);
        const checks = this.checks();
        const tone = (status: Check['status']) => status === 'ok' ? 'bg-emerald-500' : status === 'warn' ? 'bg-amber-500' : 'bg-sky-500';
        const warnings = checks.filter(check => check.status === 'warn').length;
        return html`<section aria-labelledby="seo-title-heading" class="space-y-4 rounded-lg border border-border bg-card p-4">
            <h2 id="seo-title-heading" class="text-sm font-semibold text-foreground">${__('Search and sharing')}</h2>
            ${this.seo.summary ? this.tracked('summary', html`
                ${component(Textarea, { id: 'field-summary', rows: 3, '.value': String(this.values.summary ?? ''), '@input': (event: Event) => this.set('summary', (event.target as HTMLTextAreaElement).value) })}
                <p class="text-xs text-muted-foreground">${__('Two or three sentences that answer what this is about. Shown first by the theme, quoted by answer engines, and the meta description when there is none.')}</p>
                ${this.errorFor('summary')}`,
                { label: html`<div class="flex items-center justify-between gap-3"><label for="field-summary" class="block text-sm font-medium text-foreground">${__('Summary')}</label>${counter(String(this.values.summary ?? ''), 300)}</div>` }) : null}
            <details class="rounded-md border border-border" ?open=${this.checksOpen} @toggle=${(event: Event) => { this.checksOpen = (event.target as HTMLDetailsElement).open; }}>
                <summary class="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-foreground">
                    <span class=${`inline-block size-2.5 rounded-full ${warnings ? 'bg-amber-500' : 'bg-emerald-500'}`} aria-hidden="true"></span>
                    ${__('Readiness for search and answer engines')}${warnings ? html` <span class="text-muted-foreground">(${warnings} ${warnings === 1 ? __('warning') : __('warnings')})</span>` : null}</summary>
                <ul class="space-y-1.5 border-t border-border px-3 py-2 text-sm">${checks.map(check => html`<li class="flex items-start gap-2"><span class=${`mt-1.5 inline-block size-2 shrink-0 rounded-full ${tone(check.status)}`} aria-hidden="true"></span><span class="text-muted-foreground">${__(check.message)}</span></li>`)}</ul>
            </details>
            <div class="rounded-md border border-border bg-background p-3" aria-label=${__('Search result preview')}>
                <p class="truncate text-xs text-emerald-700 dark:text-emerald-400">${url}</p>
                <p class="truncate text-base text-blue-700 dark:text-blue-400">${title || __('Add a title')}</p>
                <p class="line-clamp-2 text-sm text-muted-foreground">${description || __('Search engines show a part of the content when there is no description.')}</p>
            </div>
            ${text('title', __('SEO title'), 60)}
            ${text('description', __('Meta description'), 155, true)}
            <details class="space-y-3 text-sm">
                <summary class="cursor-pointer text-muted-foreground">${__('Sharing on social networks')}</summary>
                <div class="rounded-md border border-border bg-background p-3" aria-label=${__('Shared link preview')}>
                    <p class="text-xs uppercase text-muted-foreground">${new URL(this.seo.origin || 'http://localhost').host}</p>
                    <p class="truncate font-semibold text-foreground">${String(seo.socialTitle ?? '') || String(seo.title ?? '') || String(this.values.title ?? '') || __('Add a title')}</p>
                    <p class="line-clamp-2 text-muted-foreground">${String(seo.socialDescription ?? '') || description}</p>
                </div>
                ${text('socialTitle', __('Social title'), 70)}
                ${text('socialDescription', __('Social description'), 200, true)}
                ${this.tracked('seo.image', html`${this.mediaControl({ field: 'seo', key: 'image', group: true }, seo.image ?? null, __('Image'))}
                    <p class="text-xs text-muted-foreground">${__('Shown when the entry is shared. Defaults to the featured image. 1200 × 630 pixels suits every network.')}</p>`,
                    { label: html`<span class="block text-sm font-medium text-foreground">${__('Social image')}</span>` })}
            </details>
            ${this.tracked('seo.canonical', html`${component(Input, { id: 'seo-canonical', placeholder: url, '.value': String(seo.canonical ?? ''), '@input': (event: Event) => this.setGroup('seo', 'canonical', (event.target as HTMLInputElement).value) })}
                <p class="text-xs text-muted-foreground">${__('Only when this content first appeared at another address.')}</p>`,
                { label: html`<label for="seo-canonical" class="block text-sm font-medium text-foreground">${__('Canonical URL')}</label>`, inline: true })}
            ${check('noindex', __('Hide from search engines'))}
            ${check('cornerstone', __('Cornerstone content: one of the site\'s most important entries'))}
            ${this.linkSuggestions.length ? html`<div class="space-y-1">
                <p class="text-sm font-medium text-foreground">${__('Related entries to link to')}</p>
                <ul class="space-y-1 text-sm">${this.linkSuggestions.map(entry => html`<li class="flex items-center justify-between gap-2">
                    <a href=${entry.url} target="_blank" rel="noopener" class="truncate text-primary hover:underline" title=${entry.title}>${entry.title}</a>
                    <button type="button" class="shrink-0 text-xs text-muted-foreground hover:text-foreground bg-transparent border-none p-0 cursor-pointer" @click=${() => this.copyLink(entry.url)}>${__('Copy link')}</button></li>`)}</ul>
                <p class="text-xs text-muted-foreground">${__('Internal links help engines find and rank related entries.')}</p>
            </div>` : null}
            <details class="space-y-3 text-sm">
                <summary class="cursor-pointer text-muted-foreground">${__('Snippets and AI answers')}</summary>
                ${check('nosnippet', __('No snippets: engines show the title only and do not quote the page in AI answers'))}
                ${seo.nosnippet === true ? null : this.tracked('seo.maxSnippet', html`
                    ${component(Input, { id: 'seo-maxSnippet', type: 'number', min: 0, size: 'sm', placeholder: __('No limit'), '.value': seo.maxSnippet === undefined || seo.maxSnippet === null ? '' : String(seo.maxSnippet), '@input': (event: Event) => { const value = (event.target as HTMLInputElement).value; this.setGroup('seo', 'maxSnippet', value === '' ? null : Number(value)); } })}
                    <p class="text-xs text-muted-foreground">${__('max-snippet: how much of the text results and AI Overviews may quote.')}</p>`,
                    { label: html`<label for="seo-maxSnippet" class="block text-sm font-medium text-foreground">${__('Longest quote, in characters')}</label>` })}
                ${check('noarchive', __('No cached copy (Bing: also keeps the page out of Copilot training)'))}
            </details>
            ${this.errorFor('seo')}
        </section>`;
    }

    private languagesBox(view: EditorView): TemplateResult {
        const current = String(this.values.locale ?? '');
        return box(__('Languages'), html`
            ${this.id === 'new' ? html`<div class="space-y-1">
                <label for="field-locale" class="block text-xs font-medium text-foreground">${__('Language')}</label>
                ${component(NativeSelect, { id: 'field-locale', size: 'sm', '@change': (event: Event) => this.set('locale', (event.target as HTMLSelectElement).value) }, html`
                    ${this.languages.options.map(option => html`<option value=${option.code} ?selected=${option.code === current}>${option.label}</option>`)}`)}
            </div>` : html`<p class="text-sm text-foreground">${__('Language')}: <strong>${this.languages.options.find(option => option.code === current)?.label ?? current}</strong></p>
                <ul class="space-y-1.5 text-sm">${this.translations.filter(entry => entry.code !== current).map(entry => html`<li class="flex items-center justify-between gap-2">
                    <span class="text-muted-foreground">${entry.label}</span>
                    ${entry.id ? html`<a href=${`/dashboard/content/${view.route}/${entry.id}`} class="truncate text-primary hover:underline" title=${entry.title}>${__('Edit')}${entry.status && entry.status !== 'published' ? ` (${__(STATUS_LABELS[entry.status] ?? entry.status)})` : ''}</a>`
                        : html`<button type="button" class="text-primary hover:underline bg-transparent border-none p-0 cursor-pointer" @click=${() => this.translate(entry.code)}>+ ${__('Translate')}</button>`}
                </li>`)}</ul>`}`);
    }

    private taxonomyBox(taxonomy: EditorView['taxonomies'][number]): TemplateResult {
        const selected = (this.values[taxonomy.name] as string[] | undefined) ?? [];
        if (!taxonomy.hierarchical) {
            const suggestions = taxonomy.terms.filter(term => !selected.some(name => name.toLowerCase() === term.name.toLowerCase())).slice(0, 12);
            return box(taxonomy.label, this.tracked(taxonomy.name, html`
                <div class="flex gap-2">
                    <input id=${`tags-${taxonomy.name}`} class=${CONTROL} list=${`tags-${taxonomy.name}-list`} placeholder=${__('Separate with commas')}
                        .value=${this.tagDrafts[taxonomy.name] ?? ''} aria-label=${`${__('Add')} ${taxonomy.label.toLowerCase()}`}
                        @input=${(event: Event) => { this.tagDrafts = { ...this.tagDrafts, [taxonomy.name]: (event.target as HTMLInputElement).value }; }}
                        @keydown=${(event: KeyboardEvent) => { if (event.key === 'Enter') { event.preventDefault(); this.addTags(taxonomy.name); } }}>
                    ${component(Button, { type: 'button', size: 'sm', variant: 'outline', '@click': () => this.addTags(taxonomy.name) }, __('Add'))}
                </div>
                <datalist id=${`tags-${taxonomy.name}-list`}>${taxonomy.terms.map(term => html`<option value=${term.name}></option>`)}</datalist>
                ${selected.length ? html`<ul class="flex flex-wrap gap-1.5">${selected.map(name => html`<li class="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs text-foreground">
                    ${name}<button type="button" class="text-muted-foreground hover:text-destructive bg-transparent border-none cursor-pointer" aria-label=${`${__('Remove')} ${name}`} @click=${() => this.removeTag(taxonomy.name, name)}>×</button></li>`)}</ul>` : null}
                ${suggestions.length ? html`<p class="text-xs text-muted-foreground">${__('Choose from')}: ${suggestions.map((term, index) => html`${index ? ', ' : ''}<button type="button" class="text-primary hover:underline bg-transparent border-none p-0 cursor-pointer"
                    @click=${() => this.set(taxonomy.name, [...selected, term.name])}>${term.name}</button>`)}</p>` : null}
                ${this.errorFor(taxonomy.name)}`, { class: 'space-y-3' }));
        }
        const draft = this.termDrafts[taxonomy.name] ?? { name: '', parent: '' };
        return box(taxonomy.label, this.tracked(taxonomy.name, html`
            <div class="max-h-56 space-y-1 overflow-y-auto">
                ${taxonomy.terms.length ? taxonomy.terms.map(term => html`<div style=${`padding-left: ${term.depth * 1.25}rem`}>
                    ${component(Checkbox, { label: term.name, checked: selected.includes(term.id), '@change': (event: Event) => this.toggleTerm(taxonomy.name, term.id, (event.target as HTMLInputElement).checked) })}</div>`)
                    : html`<p class="text-xs text-muted-foreground">${__('None yet.')}</p>`}
            </div>
            ${this.canManageTerms ? html`<details class="text-sm">
                <summary class="cursor-pointer text-primary">+ ${__('New')} ${taxonomy.singular.toLowerCase()}</summary>
                <div class="mt-2 space-y-2">
                    <input class=${CONTROL} aria-label=${`${__('New')} ${taxonomy.singular.toLowerCase()}`} .value=${draft.name}
                        @input=${(event: Event) => { this.termDrafts = { ...this.termDrafts, [taxonomy.name]: { ...draft, name: (event.target as HTMLInputElement).value } }; }}>
                    <select class=${CONTROL} aria-label=${__('Parent')} @change=${(event: Event) => { this.termDrafts = { ...this.termDrafts, [taxonomy.name]: { ...draft, parent: (event.target as HTMLSelectElement).value } }; }}>
                        <option value="">— ${__('Parent')} —</option>
                        ${taxonomy.terms.map(term => html`<option value=${term.id} ?selected=${draft.parent === term.id}>${'— '.repeat(term.depth)}${term.name}</option>`)}
                    </select>
                    ${component(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: !draft.name.trim(), '@click': () => this.addTerm(taxonomy.name, draft.name, draft.parent) }, `${__('New')} ${taxonomy.singular.toLowerCase()}`)}
                </div>
            </details>` : null}
            ${this.errorFor(taxonomy.name)}`, { class: 'space-y-3' }));
    }

    private pickerModal(): TemplateResult {
        const target = this.picker.target;
        return component(Modal, { open: this.picker.open, size: 'max-w-4xl', 'aria-label': __('Media library'), onOpenChange: (open: boolean) => { if (!open) this.closePicker(); } }, html`
            <div class="space-y-4">
                <div class="flex items-center justify-between gap-3">
                    <h2 class="text-lg font-semibold text-foreground">${target?.insert ? __('Add media') : __('Choose media')}</h2>
                    ${component(Button, { type: 'button', variant: 'ghost', size: 'sm', '@click': () => this.closePicker() }, __('Close'))}
                </div>
                <div class="flex flex-wrap items-center gap-2">
                    <input type="search" class=${`${CONTROL} max-w-xs`} placeholder=${__('Search media')} aria-label=${__('Search media')} .value=${this.picker.search}
                        @change=${(event: Event) => this.findMedia((event.target as HTMLInputElement).value, this.picker.kind)}>
                    <select class=${`${CONTROL} max-w-[10rem]`} aria-label=${__('Media type')} @change=${(event: Event) => this.findMedia(this.picker.search, (event.target as HTMLSelectElement).value)}>
                        ${MEDIA_KIND_CHOICES.map(choice => html`<option value=${choice.value} ?selected=${this.picker.kind === choice.value}>${__(choice.label)}</option>`)}
                    </select>
                    <label class="inline-flex cursor-pointer items-center rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted">
                        ${__('Upload files')}<input type="file" multiple accept=${this.picker.kind === 'image' ? 'image/*' : MEDIA_ACCEPT} class="sr-only" @change=${(event: Event) => this.uploadInPicker(event)}>
                    </label>
                </div>
                ${this.pickerErrors.map(error => notice(error, 'error'))}
                <ul class="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-4">
                    ${this.picker.items.map(file => html`<li>
                        <button type="button" class="w-full overflow-hidden rounded-md border border-border bg-muted text-left hover:ring-2 hover:ring-ring cursor-pointer p-0" @click=${() => this.choose(file)}>
                            ${mediaKind(file.contentType) === 'image' ? html`<img src=${file.url} alt=${file.alt} class="aspect-square w-full object-cover" loading="lazy">`
                                : html`<span class="flex aspect-square items-center justify-center p-2 text-xs text-muted-foreground">${file.name}</span>`}
                            <span class="block truncate bg-card px-2 py-1 text-xs text-foreground">${file.title || file.name} · ${file.size}</span>
                        </button>
                    </li>`)}
                </ul>
                ${this.picker.items.length ? null : html`<p class="text-sm text-muted-foreground">${__('No media found. Upload files to add them.')}</p>`}
            </div>`);
    }

    private patternModal(): TemplateResult {
        const picker = this.patternPicker;
        const close = () => { this.patternPicker = { open: false, field: '', starter: false }; };
        return component(Modal, { open: picker.open, size: 'max-w-2xl', 'aria-label': __('Patterns'), onOpenChange: (open: boolean) => { if (!open) close(); } }, html`
            <div class="space-y-4">
                <div class="flex items-center justify-between gap-3">
                    <h2 class="text-lg font-semibold text-foreground">${picker.starter ? __('Start from a pattern') : __('Insert a pattern')}</h2>
                    ${component(Button, { type: 'button', variant: 'ghost', size: 'sm', '@click': close }, picker.starter ? __('Start blank') : __('Close'))}
                </div>
                ${this.patternChoices.length ? html`<ul class="divide-y divide-border rounded-md border border-border">${this.patternChoices.map(choice => html`<li class="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span class="min-w-0"><span class="block truncate text-sm font-medium text-foreground">${choice.title}</span>
                        <span class="text-xs text-muted-foreground">${choice.synced ? __('Synced: edits to the pattern show here too') : __('Inserted as a copy')}</span></span>
                    <span class="flex gap-2">
                        ${component(Button, { type: 'button', size: 'sm', '@click': () => this.insertPattern(choice.id, false) }, picker.starter ? __('Use') : __('Insert'))}
                        ${choice.synced ? component(Button, { type: 'button', size: 'sm', variant: 'outline', '@click': () => this.insertPattern(choice.id, true) }, __('Insert a copy')) : null}
                    </span></li>`)}</ul>`
                    : html`<p class="text-sm text-muted-foreground">${__('No patterns yet.')} <a href="/dashboard/content/patterns/new" class="text-primary hover:underline">${__('Create a pattern')}</a></p>`}
            </div>`);
    }

    private blockDialogModal(): TemplateResult | null {
        const dialog = this.blockDialog;
        if (dialog?.type === 'core/pattern') {
            const id = String(dialog.values.pattern ?? '');
            return component(Modal, { open: true, size: 'max-w-lg', 'aria-label': __('Synced pattern'), onOpenChange: (open: boolean) => { if (!open) this.blockDialog = null; } }, html`
                <div class="space-y-4">
                    <h2 class="text-lg font-semibold text-foreground">${this.patternTitles[id] ?? __('Synced pattern')}</h2>
                    <p class="text-sm text-muted-foreground">${__('This pattern shows its current content wherever it is used. Edit the pattern to change it everywhere, or detach it to change it only here.')}</p>
                    <div class="flex flex-wrap justify-end gap-2">
                        <a href=${`/dashboard/content/patterns/${id}`} target="_blank" rel="noopener" class="inline-flex items-center rounded-md border border-border px-3 py-1.5 text-sm text-foreground no-underline hover:bg-muted">${__('Edit pattern')} ↗</a>
                        ${dialog.embedded ? null : component(Button, { type: 'button', variant: 'outline', '@click': () => this.detachPattern() }, __('Detach'))}
                        ${component(Button, { type: 'button', '@click': () => { this.blockDialog = null; } }, __('Done'))}
                    </div>
                </div>`);
        }
        const option = this.view?.blocks.find(block => block.name === dialog?.type) ?? null;
        const fields = dialog && option ? option.fields.filter(entry => dialog.embedded || entry.kind !== 'richtext') : [];
        return blockPanel({
            id: 'entry-block', open: Boolean(dialog && option), option, tab: dialog?.tab ?? 'general', style: dialog?.style ?? styleValues({}), presets: this.view?.presets ?? { colors: [], gradients: [], fontSizes: [], spacing: [] },
            styleTab: dialog ? !dialog.embedded : false,
            ...(dialog && !dialog.embedded ? { block: dialog.id, field: dialog.field, editing: this.editingBlocks()[dialog.id] ?? [], taken: this.otherBlockIds(dialog.field, dialog.id) } : {}),
            ...(dialog ? { media: { previews: this.previews, choose: (property: 'image' | 'video') => this.openPicker({ field: dialog.field, dialog: true, style: property, fileKind: property }) } } : {}),
            onTab: tab => this.showDialogTab(tab), onStyle: style => this.setDialogStyle(style), onClose: () => { this.blockDialog = null; },
            general: dialog && option ? html`${fields.length ? fields.map(entry => {
                const id = `block-${dialog.id}-${entry.name}`;
                return html`<div class="space-y-1">
                    ${entry.kind === 'boolean' ? null : html`<label for=${id} class="block text-sm font-medium text-foreground">${entry.label}${entry.required ? ' *' : ''}</label>`}
                    ${this.control(entry, dialog.values[entry.name], value => this.setDialogValue(entry.name, value), { field: dialog.field, key: entry.name, dialog: true }, id)}
                    ${entry.description ? html`<p class="text-xs text-muted-foreground">${entry.description}</p>` : null}
                    ${dialog.errors[entry.name] ? html`<p role="alert" class="text-xs text-destructive">${entry.label} ${dialog.errors[entry.name]}</p>` : null}
                </div>`;
            }) : html`<p class="text-sm text-muted-foreground">${__('This block has no settings.')}</p>`}
            ${!dialog.embedded && this.view?.fields.find(entry => entry.name === dialog.field)?.form
                ? conditionControl(dialog.when, conditionFields(this.blocks(dialog.field), this.view.blocks, dialog.id), `block-${dialog.id}`, when => this.setDialogCondition(when ?? null))
                : null}` : html``,
        });
    }

    templateBox(): TemplateResult | null {
        const current = String(this.values.template ?? '');
        if (!this.templates.length && !current) return null;
        const choices = current && !this.templates.includes(current) ? [...this.templates, current] : this.templates;
        const label = (name: string) => name.slice('entry-'.length).replace(/[-_]+/g, ' ').replace(/^./, letter => letter.toUpperCase());
        return box(__('Template'), this.tracked('template', html`
            <select id="field-template" class=${CONTROL} @change=${(event: Event) => this.set('template', (event.target as HTMLSelectElement).value)}>
                <option value="" ?selected=${!current}>${__('Default template')}</option>
                ${choices.map(name => html`<option value=${name} ?selected=${name === current}>${label(name)}${this.templates.includes(name) ? '' : ` (${__('not in the active theme')})`}</option>`)}
            </select>
            ${this.errorFor('template')}`, { label: html`<label for="field-template" class="sr-only">${__('Template')}</label>` }));
    }

    private hidden: ReadonlySet<string> = new Set();

    private groupBox(group: EditorView['groups'][number]): TemplateResult {
        const view = this.view!;
        const body = component(FieldGroupView, {
            id: `group-${group.id}`, blocks: group.blocks, options: view.blocks, fields: view.fields, values: this.values, hidden: this.hidden, errors: this.errors,
            onChange: (name: string, value: unknown) => this.set(name, value), presence: (anchor: string) => this.peersIn(anchor),
            control: (field: EditorField, value: unknown, change: (value: unknown) => void, rows: RowPath, controlId: string) =>
                this.control(field, value, change, rows.length ? { field: rows[0]!.field, rows, key: field.name } : { field: field.name }, controlId),
        });
        return box(group.title, html`${group.description ? html`<p class="text-xs text-muted-foreground">${group.description}</p>` : null}${body}`, { id: `group-${group.id}-title` });
    }

    private attributesBox(): TemplateResult {
        return box(__('Attributes'), html`
            ${this.tracked('parent', html`
                <select id="field-parent" class=${CONTROL} @change=${(event: Event) => this.set('parent', (event.target as HTMLSelectElement).value)}>
                    <option value="" ?selected=${!this.values.parent}>(${__('no parent')})</option>
                    ${this.parents.map(option => html`<option value=${option.id} ?selected=${option.id === this.values.parent}>${'— '.repeat(option.depth)}${option.name}</option>`)}
                </select>
                ${this.errorFor('parent')}`, { label: html`<label for="field-parent" class="block text-xs font-medium text-foreground">${__('Parent')}</label>` })}
            ${this.tracked('menuOrder', component(Input, { id: 'field-menuOrder', type: 'number', size: 'sm', '.value': String(this.values.menuOrder ?? '0'), '@input': (event: Event) => this.set('menuOrder', (event.target as HTMLInputElement).value) }),
                { label: html`<label for="field-menuOrder" class="block text-xs font-medium text-foreground">${__('Order')}</label>` })}`, { id: 'box-attributes' });
    }

    private authorsBox(): TemplateResult {
        const ids = Array.isArray(this.values.authors) ? (this.values.authors as string[]) : [];
        const shown = ids.length ? ids : this.id === 'new' && this.people[0] ? [this.people[0].id] : [];
        const person = (id: string) => this.people.find(entry => entry.id === id) ?? { id, name: __('Unknown user'), avatar: null };
        const set = (next: string[]) => this.set('authors', next);
        const choices = this.people.filter(entry => !shown.includes(entry.id)).map(entry => ({ value: entry.id, label: entry.name }));
        return box(__('Authors'), this.tracked('authors', html`<ul class="space-y-1.5" data-authors>${shown.map((id, index) => html`<li class="flex items-center gap-2 text-sm">
                ${component(Avatar, { src: person(id).avatar ?? undefined, alt: person(id).name, size: 24 })}
                <span class="min-w-0 flex-1 truncate text-foreground">${person(id).name}${index === 0 && shown.length > 1 ? html` <span class="text-xs text-muted-foreground">${__('main')}</span>` : null}</span>
                ${this.chooseAuthors && index > 0 ? iconButton(`author-${id}-up`, 'arrow-up', `${__('Make main author')} ${person(id).name}`, () => set([id, ...shown.filter(entry => entry !== id)])) : null}
                ${this.chooseAuthors && shown.length > 1 ? iconButton(`author-${id}-remove`, 'close-circle', `${__('Remove')} ${person(id).name}`, () => set(shown.filter(entry => entry !== id)), { danger: true }) : null}
            </li>`)}</ul>
            ${this.chooseAuthors && choices.length ? component(Combobox, { id: 'field-authors-add', options: choices, value: '', placeholder: __('Add an author…'), emptyLabel: __('Nobody matches.'),
                onValueChange: (value: string) => { if (value) set([...shown, value]); } }) : null}`, { class: 'space-y-3' }), { id: 'box-authors' });
    }

    private discussionBox(view: EditorView): TemplateResult {
        return box(__('Discussion'), html`${this.tracked('commentsOpen', html`<div>${component(Checkbox, { id: 'field-commentsOpen', label: __('Allow comments'), checked: this.values.commentsOpen !== false, '@change': (event: Event) => this.set('commentsOpen', (event.target as HTMLInputElement).checked) })}</div>`)}
            ${this.id === 'new' ? null : html`<a href=${`/dashboard/comments?collection=${view.route}&entry=${this.id}`} class="text-xs text-primary hover:underline">${__('Comments on this entry')}</a>`}`, { id: 'box-discussion' });
    }

    private revisionsBox(view: EditorView): TemplateResult {
        return box(__('Revisions'), html`<ol class="space-y-1 text-xs text-muted-foreground">
            ${this.revisions.map(entry => html`<li>#${entry.revision} · ${shortDate(entry.at)}${entry.actor ? html` · <span class="text-foreground">${entry.actor}</span>` : null}</li>`)}
        </ol>
        ${this.revisions.length > 1 ? html`<a href=${`/dashboard/content/${view.route}/${this.id}/revisions`} class="text-sm text-primary hover:underline">${__('Compare and restore')}</a>` : null}`, { id: 'box-revisions' });
    }

    private boxView(id: string): TemplateResult | null {
        const view = this.view!;
        if (id.startsWith('field:')) {
            const field = view.fields.find(entry => entry.name === id.slice('field:'.length));
            if (!field) return null;
            if (field.kind === 'blocks') return this.fieldRow(field);
            const inner = field.kind === 'boolean' ? { ...field, label: field.description || __('Yes'), description: '' } : field;
            return box(field.label, this.fieldRow(inner, { labelHidden: true }), { id: `box-field-${field.name}` });
        }
        if (id.startsWith('group:')) {
            const group = view.groups.find(entry => entry.id === id.slice('group:'.length));
            return group ? this.groupBox(group) : null;
        }
        if (id.startsWith('taxonomy:')) {
            const taxonomy = view.taxonomies.find(entry => entry.name === id.slice('taxonomy:'.length));
            return taxonomy ? this.taxonomyBox(taxonomy) : null;
        }
        switch (id) {
            case 'seo': return view.path !== null && this.values.seo !== undefined ? this.seoBox() : null;
            case 'attributes': return view.hierarchical ? this.attributesBox() : null;
            case 'authors': return this.values.authors !== undefined ? this.authorsBox() : null;
            case 'languages': return this.languages.multilingual && this.values.locale !== undefined && view.resource.startsWith('cms/') ? this.languagesBox(view) : null;
            case 'template': return this.templateBox();
            case 'discussion': return this.comments ? this.discussionBox(view) : null;
            case 'revisions': return this.revisions.length ? this.revisionsBox(view) : null;
            case 'assistant': return this.assistant ? this.assistantBox() : null;
            default: return null;
        }
    }

    render() {
        const view = this.view;
        if (!view) return html`<div class="space-y-4">${notice(this.error || __('Loading…'), this.error ? 'error' : 'info')}${linkButton(__('Back'), `/dashboard/content/${this.route}`, 'outline')}</div>`;
        const titleField = view.titleField;
        this.hidden = fieldVisibility(plainBlocks(view.groups.flatMap(group => group.blocks)), visibilityTypes(view.blocks), this.values).hidden;
        const tabs = this.editorTabs();
        // The renderer skips an unchanged template, so typing in one tab renders only that tab.
        const active = tabs.includes(this.mode) ? this.mode : tabs[0];
        const shown = (id: string, content: () => TemplateResult) => {
            if (id === active) { this.hiddenTabs.delete(id); return content(); }
            const kept = this.hiddenTabs.get(id);
            if (kept?.active === active) return kept.content;
            const fresh = content();
            this.hiddenTabs.set(id, { active, content: fresh });
            return fresh;
        };
        const tabLabel = (id: string) => id === 'json' ? 'JSON' : __(view.layout.tabs.find(tab => tab.id === id)?.label || id);
        const tabIcon = (id: string) => {
            const name = view.layout.tabs.find(tab => tab.id === id)?.icon;
            return hasIcon(name) ? html`<span class="mr-1.5 inline-flex align-middle [&_svg]:size-4" aria-hidden="true">${component(Icon, { entry: icon(name), size: 16 })}</span>` : null;
        };
        const base = `/dashboard/content/${view.route}`;
        const participants = this.participants();
        const me = this.myUser();
        const form = view.route === 'forms';
        const permalink = view.slug ? form ? String(this.values.slug ?? '') || '…' : entryUrl(view.path, [String(this.values.slug ?? '') || '…']) : null;
        return html`<div class=${`space-y-6 ${this.notesOpen ? 'lg:pr-[26rem]' : ''}`}>
            <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-3">
                    <h1 class="text-2xl font-bold text-foreground">${this.id === 'new' ? `${__('New')} ${view.singular.toLowerCase()}` : `${__('Edit')} ${view.singular.toLowerCase()}`}</h1>
                    ${this.id === 'new' ? null : linkButton(__('New'), `${base}/new`, 'outline')}
                </div>
                <div class="flex items-center gap-3 text-sm">
                    ${this.id !== 'new' ? component(EntryRoom, this.roomProps()) : null}
                    ${this.notesToggle()}
                    ${this.room && !this.roomStatus.connected ? html`<span role="status" class="text-xs text-muted-foreground">${__('Reconnecting…')}</span>` : null}
                    ${this.meta.url ? html`<a href=${this.meta.url} class="text-primary hover:underline" target="_blank" rel="noopener">${__('View')} ${view.singular.toLowerCase()} ↗</a>` : null}
                    ${form && this.id !== 'new' ? html`<a href=${`/dashboard/forms/${this.id}/submissions`} class="text-primary hover:underline">${__('Submissions')}</a>` : null}
                    <a href=${form ? '/dashboard/forms' : base} class="text-muted-foreground hover:text-foreground">← ${__('All')} ${view.label.toLowerCase()}</a>
                </div>
            </div>
            ${this.message ? notice(this.message, 'success') : null}
            ${this.error ? notice(this.describe(this.error), 'error') : null}
            ${this.roomStatus.diverged ? html`<div role="status" class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground">
                <span>${__('This entry was changed outside the editor. The draft here no longer starts from the saved entry.')}</span>
                ${component(Button, { type: 'button', size: 'sm', '@click': () => { void this.room?.reload(); } }, __('Reload the draft from the entry'))}
            </div>` : null}
            ${this.roomStatus.oversized ? notice(__('The draft is too large to be kept between sessions. Save soon, or shorten it.'), 'warning') : null}
            ${this.autosaveOffer ? html`<div role="status" class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground">
                <span>${this.id === 'new' ? __('You have unsaved work from') : __('There is an autosave of this entry that is newer than the version below, from')} ${shortDate(this.autosaveOffer.at)}.</span>
                <span class="flex gap-2">${component(Button, { type: 'button', size: 'sm', '@click': () => this.restore() }, __('Restore the autosave'))}
                    ${component(Button, { type: 'button', size: 'sm', variant: 'ghost', '@click': () => this.dismissAutosave() }, __('Dismiss'))}</span>
            </div>` : null}
            <div class=${`grid grid-cols-1 gap-x-6 ${this.mode === 'json' ? '' : 'lg:grid-cols-[minmax(0,1fr)_20rem]'}`}>
                ${component(Tabs, {
                    id: 'entry', label: __('Editor view'), value: this.mode, variant: 'underline', class: 'contents [&>.cs-tabs__panel]:min-w-0',
                    listProps: { class: `col-span-full w-full flex-wrap [&>[data-value=json]]:ms-auto ${tabs.length > 1 ? '' : 'hidden'}` },
                    onValueChange: (mode: string) => this.showMode(mode),
                    items: [...view.layout.tabs.map((tab, index) => ({
                        value: tab.id, ariaLabel: `${tabLabel(tab.id)}${this.errorsOn(tab.id) ? ` (${this.errorsOn(tab.id)})` : ''}${onTab(participants, tab.id, me).length ? `. ${__('Here')}: ${namesOf(onTab(participants, tab.id, me))}` : ''}`,
                        label: html`<span class=${this.errorsOn(tab.id) ? 'text-destructive' : ''}>${tabIcon(tab.id)}${tabLabel(tab.id)}${this.errorsOn(tab.id) ? countBadge(this.errorsOn(tab.id)) : null}${onTab(participants, tab.id, me).length ? html`<span class="ml-1.5 inline-flex align-middle">${avatarStack(onTab(participants, tab.id, me), { size: 16, max: 3, label: `${tabLabel(tab.id)}: ${__('here')}` })}</span>` : null}</span>`,
                        content: shown(tab.id, () => html`<div class="space-y-5">
                    ${index === 0 && titleField ? html`<div class="group space-y-1" data-field=${titleField} style=${presenceOutline(this.peersIn(titleField))}>
                        ${this.peersIn(titleField).length ? presenceChip(this.peersIn(titleField), __('is here')) : null}
                        <label for="field-title" class="sr-only">${__('Title')}</label>
                        <div class="relative">
                        <input id="field-title" class=${`w-full rounded-lg border bg-background px-4 py-3 pr-20 text-xl font-semibold text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring ${this.errors[titleField] ? 'border-destructive' : 'border-input'}`}
                            placeholder=${__('Add title')} .value=${String(this.values[titleField] ?? '')} @input=${(event: Event) => this.setTitle((event.target as HTMLInputElement).value)}
                            ?required=${view.titleRequired} aria-invalid=${this.errors[titleField] ? 'true' : 'false'} aria-describedby=${this.errors[titleField] ? 'field-title-error' : undefined}>
                        <span class="absolute right-3 top-1/2 -translate-y-1/2">${this.noteTools(titleField)}</span>
                        </div>
                        ${this.errors[titleField] ? html`<p id="field-title-error" role="alert" class="text-xs text-destructive">${this.errors[titleField]}</p>` : null}
                    </div>` : null}
                    ${index === 0 && permalink !== null ? html`<div class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                        <span>${form ? __('Slug') : __('Permalink')}:</span>
                        ${this.editingSlug ? html`<input id="field-slug" class=${`${CONTROL} max-w-xs py-1`} aria-label=${__('Slug')} .value=${String(this.values.slug ?? '')}
                                @input=${(event: Event) => this.setSlug((event.target as HTMLInputElement).value)}>
                            ${component(Button, { type: 'button', size: 'sm', variant: 'outline', '@click': () => { this.editingSlug = false; } }, __('OK'))}`
                            : html`<code class="rounded bg-muted px-1.5 py-0.5 text-foreground">${permalink}</code>
                            <button type="button" class="text-primary hover:underline bg-transparent border-none p-0 cursor-pointer" @click=${() => { this.editingSlug = true; }}>${__('Edit')}</button>`}
                        <span class="sr-only" aria-live="polite">${String(this.values.slug ?? '')}</span>
                        ${form ? html`<span class="basis-full text-xs">${__('Place the form on a page with the Form block and this slug.')}</span>` : null}
                        ${this.errorFor('slug')}
                    </div>` : null}
                    ${editorLayoutView(tab.blocks, id => this.boxView(id))}
                        </div>`),
                    })), ...(tabs.includes('json') ? [{ value: 'json', label: 'JSON', content: this.mode === 'json' ? this.jsonPanel() : null }] : [])],
                })}
                <aside aria-label=${__('Details')} class=${`mt-4 space-y-4 ${this.mode === 'json' ? 'hidden' : ''}`}>
                    ${this.publishBox(view)}
                    ${editorLayoutView(view.layout.sidebar, id => this.boxView(id), { sidebar: true })}
                </aside>
            </div>
            ${this.pickerModal()}
            ${this.blockDialogModal()}
            ${this.patternModal()}
            ${this.notesRailView()}
            ${this.noteRemovalModal()}
        </div>`;
    }
}

const SIDEBAR_LABELS: Record<string, string> = {
    status: 'Status', publishedAt: 'Publish date', parent: 'Parent', menuOrder: 'Order', template: 'Template', authors: 'Authors', commentsOpen: 'Discussion', summary: 'Summary',
    'seo.title': 'SEO title', 'seo.description': 'Meta description', 'seo.socialTitle': 'Social title', 'seo.socialDescription': 'Social description', 'seo.image': 'Social image',
    'seo.canonical': 'Canonical URL', 'seo.noindex': 'Hide from search engines', 'seo.cornerstone': 'Cornerstone content', 'seo.nosnippet': 'No snippets', 'seo.maxSnippet': 'Longest quote', 'seo.noarchive': 'No cached copy',
};
