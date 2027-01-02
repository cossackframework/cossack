import { Cossack, Page, State, Server, Client, Ref, type RefObject, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { getCookie } from 'hono/cookie';
import { bulkBar } from '#app/dashboard/bulk';
import { listFilters, listFooter, listTable } from '#app/dashboard/list-table';
import { Avatar, AvatarGroup, HoverCard, Icon, NativeSelect, AlertDialog, Tooltip, Button, Input } from '@cossackframework/ui';
import { html, component, type TemplateResult } from '@cossackframework/renderer';
import { isCmsError, mediaUrl, recordTitle, translationGroupOf, type EntryAction, type EntryColumn, type FieldFilter, type ListFilter, type RecordShape } from '@cossackframework/cms';
import { ENTRY_ACTION_IDS, entryAuthors, evaluateRule, languageName, participantColor, type BuiltinEntryAction } from '@cossackframework/cms/internal';
import { duplicateEntry, importEntries, importItems, listExtras, routeResource, runEntryCommand, termOptions, type ImportReport } from '#app/cms/content';
import type { TermOption } from '#app/cms/editor';
import { avatarStack, type Someone } from '#app/cms/collab/presence';
import { icon } from '#app/cms/icons';
import { clampPerPage, iconButton, linkButton, notice, pageHeader, saveScreenPreferences, screenCookie, screenHelp, screenOptions, screenPreferences, shortDate, statusBadge } from '#app/cms/ui';
import { openMatches } from '#app/cms/site';

const PAGE_SIZE = 20;

function builtinActions(record: RecordShape, options: { base: string; url: string | null; canCreate: boolean; publishable: boolean }): EntryAction[] {
    const action = (id: BuiltinEntryAction, label: string, extra: Partial<EntryAction> = {}): EntryAction => ({ id, label, ...extra });
    if (record.status === 'trash') return [action('restore', __('Restore')), action('delete-permanently', __('Delete permanently'), { danger: true })];
    return [
        action('edit', __('Edit'), { href: `${options.base}/${record.id}` }),
        ...(options.canCreate ? [action('duplicate', __('Duplicate'))] : []),
        options.publishable ? action('trash', __('Trash'), { danger: true }) : action('delete', __('Delete'), { danger: true }),
        ...(options.url ? [action('view', __('View'), { href: options.url })] : []),
    ];
}

interface Row {
    id: string;
    rev: number;
    title: string;
    slug: string;
    status: string;
    url: string | null;
    authors: { id: string; name: string; avatar: string | null }[];
    editing: Someone[];
    notes: number;
    locale: string;
    languages: { code: string; label: string; id: string | null; status: string }[];
    terms: string[];
    date: string;
    dateLabel: string;
    image: { url: string; alt: string; caption: string } | null;
    actions: EntryAction[];
}

type Sort = '' | 'title' | 'date';
type BulkKey = 'trash' | 'restore' | 'delete' | 'publish' | 'draft' | `plugin:${number}`;

@Page({ transport: 'http' })
export default class EntriesPage extends Cossack {
    @Ref() declare importFile: RefObject<HTMLInputElement>;
    @State() route = '';
    @State() label = '';
    @State() singular = '';
    @State() publishable = false;
    @State() canCreate = false;
    @State() imported: ImportReport | null = null;
    @State() importing = false;
    @State() status = 'all';
    @State() search = '';
    @State() term = '';
    @State() taxonomy: { name: string; label: string; terms: TermOption[] } | null = null;
    @State() page = 1;
    @State() more = false;
    @State() total = 0;
    @State() counts: { key: string; label: string; count: number }[] = [];
    @State() rows: Row[] = [];
    @State() message = '';
    @State() error = '';
    @State() pendingDelete: Row | null = null;
    @State() hasSlug = false;
    @State() hasImage = false;
    @State() languages: { code: string; label: string }[] = [];
    @State() locale = '';
    @State() defaultLocale = '';
    @State() sort: Sort = '';
    @State() dir: 'asc' | 'desc' = 'desc';
    @State() selected: string[] = [];
    @State() bulk = '';
    @State() pluginBulk: EntryAction[] = [];
    @State() columns: EntryColumn[] = [];
    @State() pendingBulk: { key: BulkKey; label: string; text: string } | null = null;
    @State() pendingAction: { row: Row; action: EntryAction } | null = null;
    @State() perPage = PAGE_SIZE;
    @State() hidden: string[] = [];

    head(): HeadValue {
        return { title: this.label || 'Content' };
    }

    private fromRoute(): void {
        this.route = this.c.req.param('collection') ?? '';
    }

    async init() {
        this.route = this.c.req.param('collection') ?? '';
        this.status = this.c.req.query('status') ?? 'all';
        this.search = (this.c.req.query('q') ?? '').trim().slice(0, 200);
        this.term = this.c.req.query('term') ?? '';
        this.locale = this.c.req.query('lang') ?? '';
        const sort = this.c.req.query('sort');
        this.sort = sort === 'title' || sort === 'date' ? sort : '';
        this.dir = this.c.req.query('dir') === 'asc' ? 'asc' : 'desc';
        const page = Number(this.c.req.query('page'));
        this.page = Number.isSafeInteger(page) && page > 0 ? page : 1;
        const screen = screenPreferences(getCookie(this.c, screenCookie(`entries-${this.route}`)), { hidden: [], perPage: PAGE_SIZE });
        this.perPage = screen.perPage;
        this.hidden = screen.hidden;
        await this.load();
    }

    @Server()
    private async load() {
        this.fromRoute();
        const cms = this.c.get('cms');
        const principal = this.c.get('principal');
        let resource;
        try { ({ resource } = routeResource(cms, this.route)); }
        catch { this.error = __('This content type does not exist.'); this.c.status(404); return; }
        const collection = resource.owner === 'cms' ? cms.collections.get(resource.name) : null;
        this.label = resource.label ?? resource.id;
        this.singular = collection?.singular ?? __('entry');
        this.publishable = Boolean(collection && collection.publishable !== false);
        this.hasSlug = Boolean(collection && collection.slug !== false);
        // The client can change these values, so keep them in range.
        this.perPage = clampPerPage(this.perPage, PAGE_SIZE);
        this.hidden = Array.isArray(this.hidden) ? this.hidden.filter(id => typeof id === 'string').slice(0, 50) : [];
        const languages = await cms.languages.get();
        this.languages = collection && languages.multilingual ? languages.all.map(code => ({ code, label: languageName(code) })) : [];
        this.defaultLocale = this.languages.length ? languages.default : '';
        if (!this.languages.length) this.locale = '';
        else if (this.locale !== 'all' && !this.languages.some(language => language.code === this.locale)) this.locale = languages.default;
        this.canCreate = evaluateRule(resource.access.create, principal) !== 'deny';
        const taxonomyName = Object.values(resource.fields).find(field => field.taxonomy && cms.taxonomies.declaration(field.taxonomy).hierarchical)?.taxonomy
            ?? Object.values(resource.fields).find(field => field.taxonomy)?.taxonomy;
        if (taxonomyName) {
            const declaration = cms.taxonomies.declaration(taxonomyName);
            this.taxonomy = { name: taxonomyName, label: declaration.label, terms: await termOptions(cms, taxonomyName) };
        }
        const imageField = resource.fields.featuredImage?.media ? 'featuredImage' : Object.entries(resource.fields).find(([, field]) => field.kind === 'string' && field.media)?.[0];
        this.hasImage = Boolean(imageField && cms.files);
        const repository = cms.resource(resource.id);
        const context = { principal };
        const me = principal.kind === 'user' ? principal.id : '';
        const tabs: { key: string; label: string; filter: ListFilter }[] = this.publishable ? [
            { key: 'all', label: __('All'), filter: { where: { status: { ne: 'trash' } } } },
            ...(this.canCreate && me && resource.ownership ? [{ key: 'mine', label: __('Mine'), filter: { where: { status: { ne: 'trash' } }, owner: me } }] : []),
            { key: 'published', label: __('Published'), filter: { where: { status: 'published' } } },
            { key: 'scheduled', label: __('Scheduled'), filter: { where: { status: 'scheduled' } } },
            { key: 'pending', label: __('Pending'), filter: { where: { status: 'pending' } } },
            { key: 'draft', label: __('Drafts'), filter: { where: { status: 'draft' } } },
            { key: 'trash', label: __('Trash'), filter: { where: { status: 'trash' } } },
        ] : [{ key: 'all', label: __('All'), filter: {} }];
        try {
            const language: { [field: string]: FieldFilter } = this.locale && this.locale !== 'all' ? { locale: this.locale } : {};
            const counts = await repository.countMany(tabs.map(tab => ({ ...tab.filter, where: { ...(tab.filter.where ?? {}), ...language } })), context);
            this.counts = tabs.map((tab, index) => ({ key: tab.key, label: tab.label, count: counts[index]! }))
                .filter(tab => tab.count > 0 || ['all', 'published'].includes(tab.key) || tab.key === this.status);
            const tab = tabs.find(entry => entry.key === this.status) ?? tabs[0]!;
            this.status = tab.key;
            const where: { [field: string]: FieldFilter } = { ...(tab.filter.where ?? {}), ...language };
            if (this.term && this.taxonomy) where[this.taxonomy.name] = { containsAny: (await cms.taxonomies.subtree(this.term)).slice(0, 50) };
            const filter: ListFilter = { where, ...(tab.filter.owner ? { owner: tab.filter.owner } : {}) };
            let records: readonly RecordShape[];
            this.more = false;
            if (this.search && Object.values(resource.fields).some(field => field.search)) {
                const offset = Math.min((this.page - 1) * this.perPage, 10_000 - this.perPage - 1);
                const found = await repository.search(this.search, { ...filter, limit: this.perPage + 1, offset }, context);
                this.more = found.length > this.perPage && offset === (this.page - 1) * this.perPage;
                records = await openMatches(cms, resource.id, found.slice(0, this.perPage), context.principal);
                this.total = offset + records.length;
            } else {
                const dateField = this.publishable && ['published', 'scheduled'].includes(this.status) ? 'publishedAt' : 'updatedAt';
                const order = this.sort === 'title' ? { field: resource.titleField ?? 'title', direction: this.dir } : { field: this.sort === 'date' ? dateField : 'updatedAt', direction: this.sort ? this.dir : 'desc' as const };
                const [page, total] = await Promise.all([
                    repository.list({ ...filter, limit: this.perPage, offset: (this.page - 1) * this.perPage, order }, context),
                    repository.count(filter, context),
                ]);
                records = page.records;
                this.total = total;
            }
            const owners = await cms.users.getMany([...new Set(records.flatMap(record => entryAuthors(record)))]);
            const editing = await cms.drafts.editors(resource.id, records.map(record => record.id)).catch(() => new Map<string, string[]>());
            const editors = await cms.users.getMany([...new Set([...editing.values()].flat())]);
            const noteCounts = await cms.notes.counts(resource.id, records.map(record => record.id)).catch(() => new Map<string, number>());
            const termIds = this.taxonomy ? records.flatMap(record => (record[this.taxonomy!.name] as string[] | undefined) ?? []) : [];
            const terms = await cms.taxonomies.getMany(termIds);
            const urls = collection ? await cms.entries.urls(collection, records) : new Map<string, string | null>();
            const translations = collection && this.languages.length ? await cms.entries.translationsOf(collection, records, context) : new Map<string, Map<string, RecordShape>>();
            const images = imageField && cms.files ? await cms.files.getMany(records.map(record => record[imageField]).filter((id): id is string => typeof id === 'string' && !!id)) : new Map();
            const visible = (record: RecordShape) => (record.status === 'published' && typeof record.publishedAt === 'number') || !this.publishable ? urls.get(record.id) ?? null : null;
            const base = `/dashboard/content/${this.route}`;
            const extras = await listExtras(cms, resource.id, records, principal, record => builtinActions(record, { base, url: visible(record), canCreate: this.canCreate, publishable: this.publishable }));
            this.columns = extras.columns;
            this.pluginBulk = extras.bulk;
            this.rows = records.map(record => {
                const published = record.status === 'published' && typeof record.publishedAt === 'number';
                const scheduled = record.status === 'scheduled' && typeof record.publishedAt === 'number';
                const image = imageField ? images.get(record[imageField] as string) : undefined;
                return {
                    id: record.id, rev: record.rev, title: recordTitle(record, resource.titleField), slug: typeof record.slug === 'string' ? record.slug : '', status: String(record.status ?? ''),
                    url: visible(record),
                    authors: entryAuthors(record).map(id => owners.get(id)).filter(user => user !== undefined).map(user => ({ id: user.id, name: user.name || user.email, avatar: user.avatar })), locale: typeof record.locale === 'string' ? record.locale : '',
                    editing: (editing.get(record.id) ?? []).map(id => editors.get(id)).filter(user => user !== undefined).map(user => ({ user: user.id, name: user.name || user.email, avatar: user.avatar, color: participantColor(user.id) })),
                    notes: noteCounts.get(record.id) ?? 0,
                    languages: this.languages.map(({ code, label }) => {
                        const entry = translations.get(translationGroupOf(record))?.get(code);
                        return { code, label, id: entry?.id ?? null, status: entry ? String(entry.status ?? '') : '' };
                    }),
                    terms: this.taxonomy ? ((record[this.taxonomy.name] as string[] | undefined) ?? []).map(id => terms.get(id)?.name).filter((name): name is string => !!name) : [],
                    date: shortDate(published || scheduled ? record.publishedAt : record.updatedAt),
                    dateLabel: published ? __('Published') : scheduled ? __('Scheduled for') : __('Last modified'),
                    image: image ? { url: mediaUrl(image), alt: image.alt, caption: image.caption } : null,
                    actions: extras.actions[record.id] ?? [],
                };
            });
            this.selected = this.selected.filter(id => this.rows.some(row => row.id === id));
        } catch (error) {
            this.error = isCmsError(error) ? error.message : __('The entries could not be loaded.');
        }
    }

    @Client()
    async pickImport(event: Event) {
        const input = event.target as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        this.importing = true;
        try { await this.importJson(await file.text()); }
        finally { this.importing = false; }
        if (!this.error && this.imported) this.message = `${this.imported.created} ${__('created')}, ${this.imported.updated} ${__('updated')}${this.imported.failed.length ? `, ${this.imported.failed.length} ${__('failed')}` : ''}.`;
    }

    @Server({ input: input.args(input.string()) })
    async importJson(text: string) {
        this.fromRoute();
        this.message = '';
        this.error = '';
        this.imported = null;
        let parsed: unknown;
        try { parsed = JSON.parse(text); } catch { this.error = __('The file is not valid JSON.'); return; }
        const items = importItems(parsed);
        if (typeof items === 'string') { this.error = __(items); return; }
        try {
            this.imported = await importEntries(this.c.get('cms'), this.route, items, this.c.get('principal'));
            this.message = `${__('Imported')}: ${this.imported.created} ${__('created')}, ${this.imported.updated} ${__('updated')}.`;
        } catch (error) { this.error = isCmsError(error) ? error.message : __('The entries could not be imported.'); return; }
        await this.load();
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 }), input.number({ integer: true, min: 0 }), input.enum(['trash', 'draft'])) })
    async moveTo(id: string, rev: number, status: 'trash' | 'draft') {
        this.fromRoute();
        this.message = '';
        this.error = '';
        try {
            const { resource } = routeResource(this.c.get('cms'), this.route);
            await this.c.get('cms').resource(resource.id).update(id, { status }, { principal: this.c.get('principal'), expectedRevision: rev });
            this.message = status === 'trash' ? __('Moved to the trash.') : __('Restored as a draft.');
        } catch (error) {
            this.error = isCmsError(error) ? error.message : __('The entry could not be changed.');
        }
        await this.load();
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 }), input.number({ integer: true, min: 0 })) })
    async deleteEntry(id: string, rev: number) {
        this.fromRoute();
        this.message = '';
        this.error = '';
        try {
            const { resource } = routeResource(this.c.get('cms'), this.route);
            await this.c.get('cms').resource(resource.id).delete(id, { principal: this.c.get('principal'), expectedRevision: rev });
            this.message = __('Deleted permanently.');
        } catch (error) {
            this.error = isCmsError(error) ? error.message : __('The entry could not be deleted.');
        }
        await this.load();
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 })) })
    async duplicate(id: string) {
        this.fromRoute();
        this.message = '';
        this.error = '';
        try {
            const copy = await duplicateEntry(this.c.get('cms'), this.route, id, this.c.get('principal'));
            this.message = `${__('Copied as')} “${recordTitle(copy, routeResource(this.c.get('cms'), this.route).resource.titleField)}”.`;
        } catch (error) {
            this.error = isCmsError(error) ? error.message : __('The entry could not be copied.');
        }
        await this.load();
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 }), input.number({ integer: true, min: 0 })) })
    async runAction(id: string, index: number) {
        this.fromRoute();
        this.message = '';
        this.error = '';
        const cms = this.c.get('cms');
        const principal = this.c.get('principal');
        try {
            const { resource } = routeResource(cms, this.route);
            const record = await cms.resource(resource.id).get(id, { principal });
            if (!record) throw new Error('missing');
            // Read the action from the plugins again, because the client can send any index.
            const action = (await listExtras(cms, resource.id, [record], principal)).actions[id]?.filter(entry => entry.command)[index];
            if (!action?.command) throw new Error('missing');
            await runEntryCommand(cms, action, { resource: resource.id, id }, principal, this.c.req.raw.signal);
            this.message = `${action.label}: ${__('done.')}`;
        } catch (error) {
            this.error = isCmsError(error) ? error.message : __('The action could not be run.');
        }
        await this.load();
    }

    @Server({ input: input.args(input.array(input.object({ id: input.string({ minLength: 1, maxLength: 200 }), rev: input.number({ integer: true, min: 0 }) }), { maxItems: 1000 }), input.string({ maxLength: 2000 })) })
    async applyBulk(entries: { id: string; rev: number }[], key: string) {
        this.fromRoute();
        this.message = '';
        this.error = '';
        const cms = this.c.get('cms');
        const principal = this.c.get('principal');
        const { resource } = routeResource(cms, this.route);
        const repository = cms.resource(resource.id);
        const failures: string[] = [];
        let done = 0;
        if (key.startsWith('plugin:')) {
            const action = (await listExtras(cms, resource.id, [], principal)).bulk[Number(key.slice('plugin:'.length))];
            if (!action?.command) { this.error = __('This action is not available.'); await this.load(); return; }
            try { await runEntryCommand(cms, action, { resource: resource.id, ids: entries.map(entry => entry.id) }, principal, this.c.req.raw.signal); done = entries.length; }
            catch (error) { failures.push(isCmsError(error) ? error.message : __('The action could not be run.')); }
        } else if (!['trash', 'restore', 'delete', 'publish', 'draft'].includes(key)) {
            this.error = __('This action is not available.');
            await this.load();
            return;
        } else {
            const status = ({ trash: 'trash', restore: 'draft', publish: 'published', draft: 'draft' } as Record<string, string>)[key];
            for (const entry of entries) {
                try {
                    if (key === 'delete') await repository.delete(entry.id, { principal, expectedRevision: entry.rev });
                    else await repository.update(entry.id, { status }, { principal, expectedRevision: entry.rev });
                    done++;
                } catch (error) { failures.push(isCmsError(error) ? error.message : __('An entry could not be changed.')); }
            }
        }
        const labels: Record<string, string> = { trash: __('moved to the trash.'), restore: __('restored as drafts.'), delete: __('deleted permanently.'), publish: __('published.'), draft: __('set back to draft.') };
        if (done) this.message = `${done} ${done === 1 ? this.singular.toLowerCase() : this.label.toLowerCase()} ${labels[key] ?? __('done.')}`;
        if (failures.length) this.error = [...new Set(failures)].slice(0, 3).join(' ');
        this.selected = [];
        this.bulk = '';
        await this.load();
    }

    @Client()
    async confirmDelete() {
        const row = this.pendingDelete;
        this.pendingDelete = null;
        if (row) await this.deleteEntry(row.id, row.rev);
    }

    @Client()
    select(ids: string[]) {
        this.selected = ids;
    }

    private bulkChoices(): { key: BulkKey; label: string; confirm?: string }[] {
        const trashed = this.status === 'trash';
        const builtin: { key: BulkKey; label: string; confirm?: string }[] = !this.publishable ? [{ key: 'delete', label: __('Delete'), confirm: __('The selected entries and their revisions will be deleted. This cannot be undone.') }]
            : trashed ? [{ key: 'restore', label: __('Restore') }, { key: 'delete', label: __('Delete permanently'), confirm: __('The selected entries and their revisions will be deleted. This cannot be undone.') }]
            : [{ key: 'publish', label: __('Publish') }, { key: 'draft', label: __('Unpublish') }, { key: 'trash', label: __('Move to trash') }];
        return [...builtin, ...this.pluginBulk.map((action, index) => ({ key: `plugin:${index}` as const, label: action.label, ...(action.confirm ? { confirm: action.confirm } : {}) }))];
    }

    @Client()
    async submitBulk() {
        const choice = this.bulkChoices().find(entry => entry.key === this.bulk);
        if (!choice || !this.selected.length) return;
        if (choice.confirm) { this.pendingBulk = { key: choice.key, label: choice.label, text: choice.confirm }; return; }
        await this.runBulk(choice.key);
    }

    @Client()
    async runBulk(key: BulkKey) {
        this.pendingBulk = null;
        const entries = this.rows.filter(row => this.selected.includes(row.id)).map(row => ({ id: row.id, rev: row.rev }));
        await this.applyBulk(entries, key);
    }

    @Server({ input: input.args(input.string({ minLength: 1, maxLength: 200 }), input.string({ maxLength: 100 })) })
    async translate(id: string, locale: string) {
        this.fromRoute();
        this.error = '';
        try {
            const translation = await this.c.get('cms').entries.translate(this.route, id, locale, this.c.get('principal'));
            return this.redirect(`/dashboard/content/${this.route}/${translation.id}`);
        } catch (error) { this.error = isCmsError(error) ? error.message : __('The translation could not be started.'); }
    }

    private languagesCell(row: Row): TemplateResult {
        const chip = 'inline-flex h-6 min-w-8 items-center justify-center rounded border px-1.5 text-[11px] font-medium no-underline';
        return html`<div class="flex flex-wrap gap-1" data-translations>${row.languages.map(language => {
            const code = language.code.toUpperCase();
            if (language.id === row.id) return html`<span class=${`${chip} border-primary bg-primary text-primary-foreground`} title=${`${language.label}: ${__('this entry')}`}>${code}</span>`;
            if (language.id) {
                const done = !this.publishable || language.status === 'published';
                return html`<a href=${`/dashboard/content/${this.route}/${language.id}`} data-translation=${language.code} class=${`${chip} ${done ? 'border-border text-foreground' : 'border-dashed border-border text-muted-foreground'} hover:bg-muted`}
                    title=${`${language.label}: ${language.status || __('translated')}`} aria-label=${`${__('Edit translation')}: ${language.label}`}>${code}</a>`;
            }
            return this.canCreate
                ? html`<button type="button" data-translate=${language.code} class=${`${chip} cursor-pointer border-dashed border-border bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground`}
                    title=${`${__('Translate into')} ${language.label}`} aria-label=${`${__('Translate into')} ${language.label}`} @click=${() => this.translate(row.id, language.code)}>+${code}</button>`
                : html`<span class=${`${chip} border-transparent text-muted-foreground/60`} title=${`${language.label}: ${__('not translated')}`}>${code}</span>`;
        })}</div>`;
    }

    @Client()
    async pickAction(row: Row, action: EntryAction) {
        if (action.confirm) { this.pendingAction = { row, action }; return; }
        await this.runCommand(row, action);
    }

    @Client()
    async confirmAction() {
        const pending = this.pendingAction;
        this.pendingAction = null;
        if (pending) await this.runCommand(pending.row, pending.action);
    }

    @Client()
    private runCommand(row: Row, action: EntryAction) {
        return this.runAction(row.id, row.actions.filter(entry => entry.command).indexOf(action));
    }

    private href(changes: Record<string, string | number>) {
        const params = new URLSearchParams();
        const next = { status: this.status, q: this.search, term: this.term, lang: this.locale, sort: this.sort, dir: this.dir, page: this.page, ...changes };
        if (next.status && next.status !== 'all') params.set('status', String(next.status));
        if (next.q) params.set('q', String(next.q));
        if (next.term) params.set('term', String(next.term));
        if (next.lang && next.lang !== this.defaultLocale) params.set('lang', String(next.lang));
        if (next.sort) { params.set('sort', String(next.sort)); params.set('dir', String(next.dir)); }
        if (Number(next.page) > 1) params.set('page', String(next.page));
        const query = params.toString();
        return `/dashboard/content/${this.route}${query ? `?${query}` : ''}`;
    }

    private sortable(label: string, key: Sort): TemplateResult {
        const active = this.sort === key;
        const next = active && this.dir === 'asc' ? 'desc' : 'asc';
        return html`<a href=${this.href({ sort: key, dir: next, page: 1 })} class=${`inline-flex items-center gap-1 no-underline hover:text-foreground ${active ? 'text-foreground' : ''}`}
            aria-label=${`${__('Sort by')} ${label.toLowerCase()}`}>${label}
            <span class="inline-flex [&_svg]:size-3.5" aria-hidden="true">${component(Icon, { entry: icon(active ? (this.dir === 'asc' ? 'alt-arrow-up' : 'alt-arrow-down') : 'sort-vertical'), size: 14 })}</span></a>`;
    }

    private thumbnail(row: Row): TemplateResult {
        if (!row.image) return html`<span class="flex size-10 shrink-0 items-center justify-center rounded-md border border-dashed border-border text-muted-foreground [&_svg]:size-4" aria-hidden="true">${component(Icon, { entry: icon('gallery'), size: 16 })}</span>`;
        const image = row.image;
        return component(HoverCard, { id: `thumb-${row.id}`, label: row.title, side: 'right', contentProps: { class: 'w-[36rem] max-w-[calc(100vw-4rem)] p-2' },
            content: html`<figure class="space-y-2">
                <img src=${image.url} alt=${image.alt} class="max-h-[36rem] w-full rounded-md bg-muted object-contain" loading="lazy">
                ${image.alt || image.caption ? html`<figcaption class="space-y-1 px-1 pb-1 text-xs">
                    ${image.caption ? html`<p class="text-foreground">${image.caption}</p>` : null}
                    ${image.alt ? html`<p class="text-muted-foreground"><span class="font-medium">${__('Alt text')}:</span> ${image.alt}</p>` : null}
                </figcaption>` : null}
            </figure>` },
            html`<a href=${`/dashboard/content/${this.route}/${row.id}`} class="block shrink-0" tabindex="0" aria-label=${`${__('Edit')} ${row.title}`}>
                <img src=${image.url} alt="" class="size-10 rounded-md border border-border bg-muted object-cover" loading="lazy"></a>`);
    }

    private authorCell(row: Row): TemplateResult {
        if (!row.authors.length) return html`<span class="text-muted-foreground">—</span>`;
        const names = row.authors.map(author => author.name).join(', ');
        const tip = `author-${row.id}-tip`;
        const pictures = row.authors.length === 1
            ? component(Avatar, { src: row.authors[0]!.avatar ?? undefined, alt: names, size: 28 })
            : component(AvatarGroup, { label: names, size: 28, max: 3, items: row.authors.map(author => ({ value: author.id, ...(author.avatar ? { src: author.avatar } : {}), alt: author.name })) });
        return component(Tooltip, { id: tip, label: names }, html`<span tabindex="0" aria-describedby=${tip} aria-label=${names} class="inline-flex rounded-full">${pictures}</span>`);
    }

    private bulkBar(position: 'top' | 'bottom'): TemplateResult {
        return bulkBar({ id: `bulk-${position}`, choices: this.bulkChoices(), value: this.bulk, count: this.selected.length, choose: key => { this.bulk = key as BulkKey; }, apply: () => this.submitBulk() });
    }

    @Client()
    runBuiltin(row: Row, id: string) {
        if (id === 'duplicate') void this.duplicate(row.id);
        else if (id === 'trash') void this.moveTo(row.id, row.rev, 'trash');
        else if (id === 'restore') void this.moveTo(row.id, row.rev, 'draft');
        else if (id === 'delete' || id === 'delete-permanently') this.pendingDelete = row;
    }

    private quickActions(row: Row): TemplateResult {
        const separator = html`<span aria-hidden="true" class="text-muted-foreground">|</span>`;
        const items = row.actions.map(entry => {
            const tone = entry.danger ? 'text-destructive' : 'text-primary';
            if (entry.href) return html`<a href=${entry.href} data-action=${entry.id ?? ''} class=${`${tone} no-underline hover:underline`}>${entry.label}</a>`;
            const builtin = !entry.command && (ENTRY_ACTION_IDS as readonly string[]).includes(entry.id ?? '');
            if (!builtin && !entry.command) return null;
            return html`<button type="button" data-action=${entry.id ?? ''} class=${`${tone} cursor-pointer border-none bg-transparent p-0 text-xs hover:underline`}
                @click=${() => builtin ? this.runBuiltin(row, entry.id!) : this.pickAction(row, entry)}>${entry.label}</button>`;
        }).filter(item => item !== null);
        return html`<div class="mt-1 flex flex-wrap items-center gap-2 text-xs opacity-80 [tr:hover_&]:opacity-100 focus-within:opacity-100" data-quick-actions>${items.flatMap((item, index) => index ? [separator, item] : [item])}</div>`;
    }

    private optionalColumns(): { id: string; label: string }[] {
        return [
            ...(this.hasSlug ? [{ id: 'slug', label: __('Slug') }] : []),
            { id: 'authors', label: __('Authors') },
            ...(this.languages.length ? [{ id: 'language', label: __('Languages') }] : []),
            ...(this.taxonomy ? [{ id: 'terms', label: this.taxonomy.label }] : []),
            ...this.columns.map(column => ({ id: `plugin:${column.id}`, label: column.label })),
            { id: 'date', label: __('Date') },
        ];
    }

    private screenPanel() {
        return screenOptions(html`<form data-screen-options class="space-y-3" @submit=${(event: Event) => this.applyScreen(event)}>
            <fieldset class="space-y-1.5">
                <legend class="mb-1 font-medium text-foreground">${__('Columns')}</legend>
                <div class="grid grid-cols-2 gap-x-4 gap-y-1.5">${this.optionalColumns().map(column => html`<label class="flex items-center gap-2 text-foreground">
                    <input type="checkbox" name="column" value=${column.id} ?checked=${!this.hidden.includes(column.id)} class="size-4 accent-primary">${column.label}</label>`)}</div>
            </fieldset>
            <label class="flex items-center justify-between gap-3 text-foreground">${__('Number of items per page')}
                ${component(Input, { type: 'number', name: 'perPage', min: 1, max: 100, step: 1, value: String(this.perPage), required: true, size: 'sm', class: 'w-20' })}</label>
            <div class="flex justify-end">${component(Button, { type: 'submit', size: 'sm' }, __('Apply'))}</div>
        </form>`);
    }

    @Client()
    async applyScreen(event: Event) {
        event.preventDefault();
        const form = new FormData(event.target as HTMLFormElement);
        const checked = new Set(form.getAll('column').map(String));
        // Keep the choice for columns that this list does not offer now.
        const offered = this.optionalColumns().map(column => column.id);
        const hidden = [...this.hidden.filter(id => !offered.includes(id)), ...offered.filter(id => !checked.has(id))];
        const perPage = clampPerPage(form.get('perPage'), this.perPage);
        saveScreenPreferences(`entries-${this.route}`, { hidden, perPage });
        document.getElementById('screen-options')?.hidePopover?.();
        this.hidden = hidden;
        if (perPage === this.perPage) return;
        this.perPage = perPage;
        this.page = 1;
        const url = new URL(window.location.href);
        if (url.searchParams.has('page')) { url.searchParams.delete('page'); window.history.replaceState(window.history.state, '', url); }
        await this.load();
    }

    render() {
        if (!this.label) return notice(this.error || __('This content type does not exist.'), 'error');
        const base = `/dashboard/content/${this.route}`;
        const totalPages = this.more ? this.page + 1 : Math.max(1, Math.ceil(this.total / this.perPage));
        const shown = (id: string) => !this.hidden.includes(id);
        const sortState = (key: Sort) => this.sort === key ? (this.dir === 'asc' ? 'ascending' as const : 'descending' as const) : 'none' as const;
        return html`<div class="space-y-6">
            ${screenHelp(html`<p>${__('The tabs above the list filter by status; the search looks through titles and content, and the filters narrow by term and language.')}</p>
                ${this.languages.length ? html`<p>${__('The list shows one language at a time. In the Languages column, the filled code is the entry; the others open its translations, and a plus starts a missing one.')}</p>` : null}
                <p>${__('Hover a row for its quick actions: edit, duplicate, view on the site, trash. Select rows to act on them together with the bulk actions.')}</p>
                <p>${__('Export JSON downloads the entries shown; Import JSON creates or updates entries from such a file.')}</p>
                <p>${__('Screen options, beside Help in the taskbar, choose the columns and how many entries a page lists.')}</p>`)}
            ${this.screenPanel()}
            ${pageHeader(this.label, {
                titleActions: this.canCreate ? linkButton(`${__('New')} ${this.singular.toLowerCase()}`, `${base}/new`, 'primary', { size: 'sm' }) : null,
                actions: html`${component(Tooltip, { id: 'export-json-tip', label: __('Export JSON') }, html`<a href=${`/api/cms/export/${this.route}`} download
                        aria-label=${__('Export JSON')} aria-describedby="export-json-tip"
                        class="inline-flex h-8 w-8 items-center justify-center rounded border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4">
                        ${component(Icon, { entry: icon('download-minimalistic'), size: 16 })}</a>`)}
                    ${this.canCreate ? html`${iconButton('import-json', 'upload-minimalistic', this.importing ? __('Importing…') : __('Import JSON'), () => this.importFile.value?.click(), { size: 'md', disabled: this.importing })}
                        <input ref=${this.importFile} type="file" accept="application/json,.json" hidden ?disabled=${this.importing} @change=${(event: Event) => this.pickImport(event)}>
                        <span class="sr-only" role="status">${this.importing ? __('Importing…') : ''}</span>` : null}`,
            })}
            ${this.message ? notice(this.message, 'success') : null}
            ${this.error ? notice(this.error, 'error') : null}
            ${this.imported?.failed.length ? html`<div role="alert" class="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                <p class="font-medium">${this.imported.failed.length} ${this.imported.failed.length === 1 ? __('entry was not imported.') : __('entries were not imported.')}</p>
                <ul class="mt-1 space-y-0.5 text-xs">${this.imported.failed.slice(0, 50).map(row => html`<li>#${row.index + 1}${row.id ? html` <code>${row.id}</code>` : null}: ${row.error}${row.fields ? ` ${Object.entries(row.fields).map(([name, message]) => `${name} ${message}`).join('; ')}` : ''}</li>`)}</ul>
            </div>` : null}
            <div class="space-y-3">
                <nav aria-label=${__('Filter by status')} class="flex flex-wrap gap-x-3 gap-y-1 text-sm">
                    ${this.counts.map((tab, index) => html`${index ? html`<span class="text-muted-foreground" aria-hidden="true">|</span>` : null}
                        <a href=${this.href({ status: tab.key, page: 1 })} class=${tab.key === this.status ? 'font-semibold text-foreground no-underline' : 'text-primary no-underline hover:underline'}
                            aria-current=${tab.key === this.status ? 'page' : 'false'}>${tab.label} <span class="text-muted-foreground">(${tab.count})</span></a>`)}
                </nav>
                ${listFilters({ action: base, hidden: { status: this.status !== 'all' ? this.status : '', sort: this.sort ?? '', dir: this.sort ? this.dir : '' },
                    search: { name: 'q', value: this.search, placeholder: `${__('Search')} ${this.label.toLowerCase()}` },
                    filters: html`${this.languages.length ? html`<div class="w-44">${component(NativeSelect, { name: 'lang', size: 'sm', 'aria-label': __('Filter by language') }, html`
                        <option value="all" ?selected=${this.locale === 'all'}>${__('All languages')}</option>
                        ${this.languages.map(language => html`<option value=${language.code} ?selected=${language.code === this.locale}>${language.label}</option>`)}`)}</div>` : null}
                    ${this.taxonomy ? html`<div class="w-48">${component(NativeSelect, { name: 'term', size: 'sm', 'aria-label': `${__('Filter by')} ${this.taxonomy.label}` }, html`
                        <option value="" ?selected=${!this.term}>${__('All')} ${this.taxonomy.label.toLowerCase()}</option>
                        ${this.taxonomy.terms.map(term => html`<option value=${term.id} ?selected=${term.id === this.term}>${'— '.repeat(term.depth)}${term.name}</option>`)}`)}</div>` : null}` })}
                ${this.bulkBar('top')}
            </div>
            ${listTable<Row>({
                rows: this.rows, key: row => row.id, rowAttribute: 'data-entry',
                selection: { selected: this.selected, label: row => row.title, change: ids => this.select(ids) },
                columns: [
                    { label: this.sortable(__('Title'), 'title'), sort: sortState('title'), cell: row => html`<div class="flex items-start gap-3">
                        ${this.hasImage ? this.thumbnail(row) : null}
                        <div class="min-w-0">
                            <a href=${`${base}/${row.id}`} class="font-medium text-foreground hover:text-primary no-underline">${row.title}</a>
                            ${row.status && row.status !== 'published' && ['all', 'mine'].includes(this.status) ? html` <span class="text-muted-foreground">— ${statusBadge(row.status)}</span>` : null}
                            ${row.editing.length ? html` <span class="ml-1 inline-flex align-middle">${avatarStack(row.editing, { size: 16, max: 3, label: __('Editing now') })}</span>` : null}
                            ${row.notes ? html` <a href=${`${base}/${row.id}?notes=open`} class="ml-1 inline-flex items-center gap-1 rounded-full border border-amber-500/60 bg-amber-500/10 px-1.5 py-0.5 align-middle text-[10px] font-medium leading-none text-amber-700 no-underline hover:bg-amber-500/20 dark:text-amber-300"
                                data-notes=${row.notes} title=${`${row.notes} ${row.notes === 1 ? __('open note') : __('open notes')}`} aria-label=${`${row.notes} ${row.notes === 1 ? __('open note on') : __('open notes on')} ${row.title}`}>${component(Icon, { entry: icon('notes'), size: 12 })}${row.notes}</a>` : null}
                            ${this.quickActions(row)}
                        </div>
                    </div>` },
                    this.hasSlug && shown('slug') && { label: __('Slug'), cell: row => html`<code class="break-all text-xs text-muted-foreground">${row.slug}</code>` },
                    shown('authors') && { label: __('Authors'), class: 'w-20', cell: row => this.authorCell(row) },
                    this.languages.length > 0 && shown('language') && { label: __('Languages'), cell: row => this.languagesCell(row) },
                    this.taxonomy && shown('terms') && { label: this.taxonomy.label, class: 'text-muted-foreground', cell: row => row.terms.join(', ') || '—' },
                    ...this.columns.filter(column => shown(`plugin:${column.id}`)).map(column => ({ label: column.label, class: 'text-muted-foreground', cell: (row: Row) => column.values[row.id] ?? '—' })),
                    shown('date') && { label: this.sortable(__('Date'), 'date'), sort: sortState('date'), class: 'text-muted-foreground', cell: row => html`<span class="block">${row.dateLabel}</span><span class="block text-xs">${row.date}</span>` },
                ],
            })}
            ${this.rows.length ? this.bulkBar('bottom') : null}
            ${listFooter({ total: this.total, page: this.page, totalPages, more: this.more, href: page => this.href({ page }) })}
            ${component(AlertDialog, {
                id: 'delete-entry-dialog',
                open: this.pendingDelete !== null,
                title: __('Delete permanently?'),
                description: this.pendingDelete ? `“${this.pendingDelete.title}” ${__('and its revisions will be deleted. This cannot be undone.')}` : '',
                cancelLabel: __('Cancel'),
                actionLabel: __('Delete'),
                actionVariant: 'destructive',
                onAction: () => this.confirmDelete(),
                onOpenChange: () => { this.pendingDelete = null; },
            })}
            ${component(AlertDialog, {
                id: 'bulk-action-dialog',
                open: this.pendingBulk !== null,
                title: this.pendingBulk ? `${this.pendingBulk.label} ${this.selected.length} ${this.selected.length === 1 ? this.singular.toLowerCase() : this.label.toLowerCase()}?` : __('Apply'),
                description: this.pendingBulk?.text ?? '',
                cancelLabel: __('Cancel'),
                actionLabel: this.pendingBulk?.label || __('Apply'),
                actionVariant: this.pendingBulk?.key === 'delete' ? 'destructive' : 'primary',
                onAction: () => { if (this.pendingBulk) void this.runBulk(this.pendingBulk.key); },
                onOpenChange: () => { this.pendingBulk = null; },
            })}
            ${component(AlertDialog, {
                id: 'entry-action-dialog',
                open: this.pendingAction !== null,
                title: this.pendingAction ? `${this.pendingAction.action.label} “${this.pendingAction.row.title}”?` : __('Confirm'),
                description: this.pendingAction?.action.confirm ?? '',
                cancelLabel: __('Cancel'),
                actionLabel: this.pendingAction?.action.label || __('Confirm'),
                actionVariant: this.pendingAction?.action.danger ? 'destructive' : 'primary',
                onAction: () => this.confirmAction(),
                onOpenChange: () => { this.pendingAction = null; },
            })}
        </div>`;
    }
}
