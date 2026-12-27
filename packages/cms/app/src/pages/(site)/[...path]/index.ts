import { Client, ClientState, Cossack, Page, Server, State, defineServerMiddleware, setRequestLocale, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { isTransportPath } from '@cossackframework/core/transport-routes';
import { getCookie } from 'hono/cookie';
import { component, html } from '@cossackframework/renderer';
import { hasPermission, isCmsError, PERMISSIONS, type ArchiveView, type EntryView, type LanguageLink, type RecordShape, type ThemeData } from '@cossackframework/cms';
import { isSameOriginPost, type Note } from '@cossackframework/cms/internal';
import type { CmsHost } from '@cossackframework/cms/server';
import { archive, authorArchive, authorView, bindableEntry, bindingScopes, commentResult, entryLock, entryViews, homeView, isMembersOnly, isProtected, languageLinks, localePrefix, pageNumber, redirectFor, requestLock, resolvePath, searchBase, searchEntries, termArchive, themeData, themeState, unlockCookie, unlockToken, resolvedOptions, type Resolved, type ThemeState, notFoundPage } from '#app/cms/site';
import { archiveTemplate, entryTemplate, withContentFields, siteContent, siteTheme, tagDocument, themeContext, unavailable } from '#app/cms/site-view';
import { authorSeo, entrySeo, homeSeo, listSeo } from '#app/cms/seo';
import { emptySeo, seoHead, type SeoView } from '#app/cms/seo-head';
import type { SiteDraft, SiteEditable } from '#app/cms/site-editor';
import { draftBlockOptions, draftEntry, draftMedia, editableRecord, frameDraft, saveDocuments, saveDraft, siteDraft, siteEditable } from '#app/cms/site-editing';
import { siteSession, type SiteEditingContext } from '#app/cms/site-session';
import type { SiteDocument } from '#app/cms/site-editor';
import { contentMenus, siteInfo, type SiteInfo } from '#app/cms/site';
import type { MenuItemView } from '@cossackframework/cms';
import { fieldErrors } from '#app/cms/content';
import { entryAsMarkdown } from '#app/cms/machine';
import { wantsMarkdown } from '#app/cms/accept';
import { applyCacheHeaders, blockTags, cacheHeaders } from '#app/cms/cache';
import { trackCrawler, trackNotFound } from '#app/cms/traffic';
import { siteOrigin } from '#app/cms/seo';
import type { EditorBlock, EditorValues } from '#app/cms/editor';
import type { MediaPreview } from '#app/cms/field-controls';
import type { MediaChooserState } from '#app/cms/media-chooser';

function editingContext(documents: readonly SiteDocument[]): SiteEditingContext {
    return {
        areas: documents.filter(document => document.kind === 'area').map(document => ({ name: document.name, blocks: document.blocks })),
        editable: documents.some(document => document.kind === 'area' && document.editable),
        patterns: documents.filter(document => document.kind === 'pattern').map(document => ({ id: document.name, editable: document.editable })),
    };
}

let SiteEditor: typeof import('#app/cms/site-editor.client').SiteEditor | undefined;

const segmentsOf = (path: string | undefined) => (path ?? '').split('/').filter(Boolean);

/** A root catch-all also receives requests for later routes, such as `/crpc`, so act only on page reads. */
export const resolveSitePath = defineServerMiddleware(async (c, next) => {
    const post = c.req.method === 'POST';
    if ((c.req.method !== 'GET' && c.req.method !== 'HEAD' && !post) || isTransportPath(c.req.path)) { await next(); return; }
    if (c.req.path === '/api' || c.req.path.startsWith('/api/')) return c.json({ error: 'Not Found', code: 'COSSACK_NOT_FOUND' }, 404);
    const cms = c.get('cms');
    let resolved: Resolved | { kind: 'unavailable' } = { kind: 'none', locale: 'en' };
    try {
        resolved = await resolvePath(cms, segmentsOf(c.req.param('path')));
        const query = new URL(c.req.url).search.slice(1);
        if (resolved.kind === 'redirect' && query && !resolved.url.includes('?')) resolved = { ...resolved, url: `${resolved.url}?${query}` };
        if (resolved.kind === 'none' && !post) {
            resolved = await redirectFor(cms, c.req.path, query, work => { try { c.executionCtx.waitUntil(work.catch(() => undefined)); } catch { void work.catch(() => undefined); } }) ?? resolved;
        }
    } catch (error) { if (!isCmsError(error, 'CMS_UNAVAILABLE')) throw error; resolved = { kind: 'unavailable' }; }
    if (resolved.kind === 'redirect') return post ? c.text('Not found', 404) : c.redirect(resolved.url, resolved.status ?? 301);
    if (resolved.kind === 'entry' && !post) {
        c.header('vary', 'Accept');
        if (wantsMarkdown(c.req.raw) && await cms.settings.get('seo.markdown')) {
            const lock = await requestLock(cms, resolved.record, `cms/${resolved.collection.name}`, c.get('principal'), getCookie(c, unlockCookie(resolved.record)));
            if (lock === 'password') return c.text('This entry is password protected.', 403);
            if (lock === 'members') return c.text('This entry is for members.', 403);
            trackCrawler(c, 'markdown');
            const url = (await cms.entries.urls(resolved.collection, [resolved.record])).get(resolved.record.id) ?? c.req.path;
            // Caches ignore `Vary`, so do not store Markdown that `Accept` selected.
            const addressed = /^(?:md|markdown)$/.test(c.req.query('format') ?? '');
            const headers = addressed && !isMembersOnly(resolved.record) && !isProtected(resolved.record) ? await cacheHeaders(cms, [cms.purge.tag.entry(resolved.collection.name, resolved.record.id), cms.purge.tag.collection(resolved.collection.name)]) : { 'cache-control': 'private, no-store' };
            return c.body(await entryAsMarkdown(cms, resolved.collection, resolved.record, url, siteOrigin(c)), 200, { 'content-type': 'text/markdown; charset=utf-8', ...headers, 'x-robots-tag': 'noindex' });
        }
    }
    if (!post) {
        if (resolved.kind === 'none') trackNotFound(c);
        if (resolved.kind !== 'unavailable') trackCrawler(c, resolved.kind === 'none' || resolved.kind === 'gone' ? 'not-found' : resolved.kind === 'entry' || resolved.kind === 'archive' || resolved.kind === 'home' || resolved.kind === 'term' || resolved.kind === 'author' || resolved.kind === 'search' ? resolved.kind : 'other');
    }
    c.set('cms.site', resolved);
    if ('locale' in resolved) setRequestLocale(resolved.locale);
    await next();
});

@Page({ transport: 'http', middlewares: [resolveSitePath] })
export default class SitePath extends Cossack {
    @State() kind: 'entry' | 'list' | 'home' | 'none' | 'gone' | 'unavailable' = 'none';
    @State() entry: EntryView | null = null;
    @State() notFound = false;
    @State() locked: 'password' | 'members' | null = null;
    @State() registration = false;
    @State() wrongPassword = false;
    @State() view: ArchiveView = { kind: 'archive', collection: null, taxonomy: null, title: '', description: '', entries: [], paging: { page: 1, pages: 1, base: '/' }, query: '' };
    @State() theme: ThemeState = { name: null, options: {} };
    @State() languages: LanguageLink[] = [];
    @State() menus: Record<string, readonly MenuItemView[]> = {};
    @State() site: SiteInfo | null = null;
    @State() data: ThemeData = {};
    @State() seo: SeoView = emptySeo();
    @State() editable: SiteEditable | null = null;
    @State() frameEditable = false;
    @State() draft: SiteDraft | null = null;
    @ClientState() editorReady = false;
    @ClientState() saving = false;

    head(): HeadValue {
        if (this.notFound) return { title: this.entry?.title ?? __('Page not found'), meta: [{ tag: 'meta', attributes: { name: 'robots', content: 'noindex' } }] };
        if (this.seo.title) return seoHead(this.seo);
        if (this.kind === 'unavailable') return { meta: [{ tag: 'meta', attributes: { name: 'robots', content: 'noindex' } }] };
        return { title: this.kind === 'gone' ? __('Page removed') : __('Page not found'), meta: [{ tag: 'meta', attributes: { name: 'robots', content: 'noindex' } }] };
    }

    async init() {
        const cms = this.c.get('cms');
        const resolved = this.c.get('cms.site') ?? { kind: 'none', locale: 'en' };
        const page = pageNumber(this.c.req.query('page'));
        const base = `/${segmentsOf(this.c.req.param('path')).join('/')}`;
        try {
            this.theme = await themeState(cms);
            if (resolved.kind === 'unavailable') { this.kind = 'unavailable'; this.c.status(503); return; }
            if (resolved.kind === 'gone') { this.kind = 'gone'; this.c.status(410); await applyCacheHeaders(this.c, cms, [], { max: 60 }); return; }
            if (resolved.kind === 'none' || resolved.kind === 'redirect') {
                this.c.status(404);
                const locale = resolved.kind === 'none' ? resolved.locale : undefined;
                const chosen = await notFoundPage(cms, locale ?? (await cms.languages.get()).default);
                if (chosen) {
                    this.kind = 'entry';
                    this.entry = chosen;
                    this.notFound = true;
                    this.site = await siteInfo(cms, locale ?? (await cms.languages.get()).default, { url: this.c.req.url });
                    this.data = await themeData(cms, this.theme, { kind: 'entry', collection: chosen.collection, template: chosen.template }, chosen, this.c.get('principal'), locale);
                } else this.data = await themeData(cms, this.theme, { kind: 'not-found' }, this.view, this.c.get('principal'), locale);
                await applyCacheHeaders(this.c, cms, [], { max: 60 });
                return;
            }
            const settings = await cms.settings.all();
            const links = await languageLinks(cms, resolved);
            this.languages = links;
            this.site = await siteInfo(cms, resolved.locale, { url: this.c.req.url, page: resolved });
            const usage = { user: false };
            const viewOptions = {
                comment: commentResult(this.c.req.query('comment')), ...this.readerOptions(),
                forms: { query: this.c.req.query(), principal: this.c.get('principal'), url: base }, usage,
            };
            let shown: { collection: string; record: RecordShape } | null = null;
            const bound = resolved.kind === 'entry' ? await bindableEntry(cms, resolved.collection.name, resolved.record, this.c.get('principal'), getCookie(this.c, unlockCookie(resolved.record))) : null;
            this.theme = { ...this.theme, options: resolvedOptions(this.theme.options, bindingScopes(settings, { entry: bound, user: viewOptions.user })) };
            if (resolved.kind === 'home') {
                const home = await homeView(cms, resolved.locale, page, viewOptions);
                if (home.page && home.record) {
                    this.kind = 'entry';
                    this.entry = home.page;
                    shown = { collection: 'pages', record: home.record };
                    this.seo = await entrySeo(cms, this.c, cms.collections.get('pages'), home.record, { ...home.page, url: base }, links);
                } else {
                    this.kind = 'home';
                    this.view = { ...this.view, kind: 'home', ...home.view };
                    this.seo = await homeSeo(cms, this.c, { url: base, locale: resolved.locale, links, page });
                }
            } else if (resolved.kind === 'search') {
                const query = (this.c.req.query('q') ?? '').trim().slice(0, 200);
                this.kind = 'list';
                const found = query ? await searchEntries(cms, query, { locale: resolved.locale, page, base: searchBase(base, query) }) : { entries: [], paging: { page: 1, pages: 1, base }, loose: false };
                this.view = { ...this.view, kind: 'search', collection: null, query, title: query ? `${__('Results for')} “${query}”` : __('Search'), ...found };
                this.seo = await listSeo(cms, this.c, { kind: 'search', title: this.view.title, description: '', url: base, locale: resolved.locale, links, noindex: true });
            } else if (resolved.kind === 'entry' && resolved.collection.name === 'pages' && resolved.record.id === settings['reading.pageForPosts']) {
                this.kind = 'list';
                this.view = { ...this.view, title: String(resolved.record.title ?? ''), collection: 'posts', ...await archive(cms, cms.collections.get('posts'), page, { base, locale: resolved.locale }) };
                const posts = cms.collections.get('posts');
                this.seo = await listSeo(cms, this.c, { kind: 'archive', collection: posts, title: this.view.title, description: '', url: base, locale: resolved.locale, links, page, noindex: posts.robots?.archiveNoindex, nofollow: posts.robots?.nofollow });
            } else if (resolved.kind === 'entry') {
                this.kind = 'entry';
                shown = { collection: resolved.collection.name, record: resolved.record };
                const reader = this.c.get('principal');
                const editor = reader.kind === 'user' && await cms.resource(`cms/${resolved.collection.name}`).canUpdate(resolved.record, { principal: reader });
                const unlocked = isProtected(resolved.record) && getCookie(this.c, unlockCookie(resolved.record)) === await unlockToken(resolved.record);
                const only = new Set([resolved.record.id]);
                this.locked = entryLock(resolved.record, { unlocked: unlocked ? only : undefined, signedIn: reader.kind === 'user', roles: viewOptions.roles, editor });
                this.wrongPassword = this.c.req.query('password') === 'wrong';
                if (this.locked === 'members') this.registration = await cms.settings.get('general.usersCanRegister');
                // The page depends on a cookie or session that shared caches ignore, so do not store it.
                if (isProtected(resolved.record) || isMembersOnly(resolved.record)) this.c.header('cache-control', 'private, no-store');
                this.entry = (await entryViews(cms, resolved.collection, [resolved.record], { ...viewOptions, full: true, ...(unlocked ? { unlocked: only } : {}), ...(editor ? { editable: only } : {}) }))[0]!;
                this.seo = await entrySeo(cms, this.c, resolved.collection, resolved.record, this.entry, links);
            } else if (resolved.kind === 'archive') {
                this.kind = 'list';
                this.view = { ...this.view, title: resolved.collection.label, description: resolved.collection.description ?? '', collection: resolved.collection.name, ...await archive(cms, resolved.collection, page, { base, locale: resolved.locale }) };
                this.seo = await listSeo(cms, this.c, { kind: 'archive', collection: resolved.collection, title: this.view.title, description: this.view.description, url: base, locale: resolved.locale, links, page, noindex: resolved.collection.robots?.archiveNoindex, nofollow: resolved.collection.robots?.nofollow });
            } else if (resolved.kind === 'term') {
                const taxonomy = cms.taxonomies.declaration(resolved.term.taxonomy);
                this.kind = 'list';
                this.view = { ...this.view, kind: 'term', title: `${taxonomy.singular}: ${resolved.term.name}`, description: resolved.term.description, ...await termArchive(cms, resolved.term, page, base, resolved.locale) };
                this.seo = await listSeo(cms, this.c, { kind: 'term', term: resolved.term, taxonomy: taxonomy.label, title: this.view.title, description: this.view.description, url: base, locale: resolved.locale, links, page, noindex: taxonomy.noindex });
            } else if (resolved.kind === 'author') {
                const author = authorView(resolved.user, localePrefix(await cms.languages.get(), resolved.locale));
                this.kind = 'list';
                this.view = { ...this.view, kind: 'author', author, taxonomy: null, title: author.name, description: author.bio, ...await authorArchive(cms, resolved.user, page, base, resolved.locale) };
                this.seo = await authorSeo(cms, this.c, { user: resolved.user, url: base, locale: resolved.locale, links, page });
            }
            if (this.kind === 'entry' && this.entry) await this.refreshMenus();
            const principal = this.c.get('principal');
            if (shown && principal.kind === 'user') {
                this.editable = await siteEditable(cms, shown.collection, shown.record.id, principal);
                if (this.editable) this.c.header('cache-control', 'private, no-store');
                if (this.editable && this.c.req.query('edit') !== undefined) await this.startEditing();
            }
            this.frameEditable = !shown && (this.kind === 'home' || this.kind === 'list') && principal.kind === 'user' && hasPermission(principal, PERMISSIONS.manageAppearance);
            if (this.frameEditable) {
                this.c.header('cache-control', 'private, no-store');
                if (this.c.req.query('edit') !== undefined) await this.startEditing();
            }
            this.c.set('cms.taskbar', { seo: this.seo, frame: this.frameEditable, entry: this.editable && shown
                ? { collection: this.editable.collection, id: this.editable.id, status: String(shown.record.status ?? ''), dashboard: this.editable.dashboard, inPlace: true } : null });
            // The result of a form shows the values that the visitor sent.
            if ((usage.user && viewOptions.user) || this.c.req.query('result') !== undefined) this.c.header('cache-control', 'private, no-store');
            if (this.kind === 'entry' && this.entry) this.data = await themeData(cms, this.theme, { kind: 'entry', collection: this.entry.collection, template: this.entry.template }, this.entry, principal, resolved.locale);
            else if (this.kind === 'home' || this.kind === 'list') this.data = await themeData(cms, this.theme, this.view, this.view, principal, resolved.locale);
            await applyCacheHeaders(this.c, cms, this.cacheTags(cms, resolved, shown));
        } catch (error) {
            if (!isCmsError(error, 'CMS_UNAVAILABLE')) throw error;
            this.kind = 'unavailable';
            this.c.status(503);
        }
    }

    private cacheTags(cms: CmsHost, resolved: Resolved, shown: { collection: string; record: RecordShape } | null): string[] {
        const { tag } = cms.purge;
        const tags = [...(this.c.get('cms.cacheTags') ?? [])];
        const listed = (collections: Iterable<string>) => { for (const name of collections) tags.push(tag.collection(name)); };
        if (shown) tags.push(tag.entry(shown.collection, shown.record.id), tag.collection(shown.collection));
        if (this.entry) tags.push(...blockTags(cms, this.entry.content));
        if (resolved.kind === 'home' || resolved.kind === 'search' || resolved.kind === 'author') listed(cms.collections.all().filter(collection => typeof collection.path === 'string').map(collection => collection.name));
        if (resolved.kind === 'archive') listed([resolved.collection.name]);
        if (this.kind === 'list' && this.view.collection) listed([this.view.collection]);
        if (resolved.kind === 'term') {
            tags.push(tag.term(resolved.term.taxonomy, resolved.term.slug));
            listed(cms.taxonomies.usage(resolved.term.taxonomy).map(usage => usage.resource).filter(resource => resource.startsWith('cms/')).map(resource => resource.slice(4)));
        }
        return tags;
    }

    async post() {
        if (!isSameOriginPost(this.c.req.raw)) return this.c.text('Forbidden', 403);
        const resolved = this.c.get('cms.site');
        if (!resolved || resolved.kind !== 'entry' || !isProtected(resolved.record)) return this.c.text('Not found', 404);
        const form = await this.c.req.formData();
        const typed = String(form.get('password') ?? '');
        const url = this.c.req.path;
        if (typed !== String(resolved.record.password)) return this.redirect(`${url}?password=wrong#password`);
        const secure = new URL(this.c.req.url).protocol === 'https:' ? '; Secure' : '';
        // `Path=/` because `/api/cms/comments` reads this cookie too.
        this.c.header('set-cookie', `${unlockCookie(resolved.record)}=${await unlockToken(resolved.record)}; Path=/; Max-Age=${10 * 24 * 3600}; HttpOnly; SameSite=Lax${secure}`, { append: true });
        return this.redirect(url);
    }

    private membersPrompt(theme: ReturnType<typeof siteTheme>, context: ReturnType<typeof themeContext>) {
        const entry = this.entry!;
        const back = encodeURIComponent(this.c.req.path);
        const signedIn = this.c.get('principal').kind === 'user';
        const view = { entry, signedIn, signIn: `/auth/login?redirect=${back}`, register: this.registration && !signedIn ? `/auth/register?redirect=${back}` : null };
        return theme.members?.({ ...context, view }) ?? html`<article class="space-y-6" data-members-only>
            <header><h1 class="text-4xl font-bold tracking-tight text-foreground">${entry.title}</h1></header>
            <div class="max-w-sm space-y-3">
                ${signedIn ? html`<p class="text-sm text-muted-foreground">${__('This content is for members with another kind of account than yours.')}</p>` : html`
                <p class="text-sm text-muted-foreground">${__('This content is for members. Sign in to read it.')}</p>
                <p class="flex flex-wrap items-center gap-3">
                    <a href=${view.signIn} class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground no-underline">${__('Sign in')}</a>
                    ${view.register ? html`<a href=${view.register} class="text-sm text-primary hover:underline">${__('Create an account')}</a>` : null}
                </p>`}
            </div>
        </article>`;
    }

    private passwordForm(theme: ReturnType<typeof siteTheme>, context: ReturnType<typeof themeContext>) {
        const entry = this.entry!;
        const view = { entry, action: this.c.req.path, error: this.wrongPassword };
        return theme.password?.({ ...context, view }) ?? html`<article class="space-y-6" data-protected>
            <header><h1 class="text-4xl font-bold tracking-tight text-foreground">${entry.title}</h1></header>
            <form id="password" method="post" action=${view.action} class="max-w-sm space-y-3">
                <p class="text-sm text-muted-foreground">${__('This content is password protected. To view it, enter the password below.')}</p>
                ${view.error ? html`<p role="alert" class="text-sm text-destructive">${__('That password is not right. Try again.')}</p>` : null}
                <label for="entry-password" class="block text-sm font-medium text-foreground">${__('Password')}</label>
                <input id="entry-password" name="password" type="password" required autocomplete="off" class="block w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring">
                <button type="submit" class="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground border-none cursor-pointer">${__('Enter')}</button>
            </form>
        </article>`;
    }

    @Server()
    async startEditing() {
        // Read the entry from the address. The client can change the state.
        await this.openDraft(await this.routeEntry());
    }

    @Server()
    async restartEditing() {
        const draft = this.draft;
        await this.openDraft(draft?.collection && draft.id ? { collection: draft.collection, id: draft.id } : await this.routeEntry());
    }

    private async openDraft(shown: { collection: string; id: string } | null) {
        const cms = this.c.get('cms');
        const found = shown ? await editableRecord(cms, shown.collection, shown.id, this.c.get('principal')) : null;
        if (!found) {
            const frame = this.frameEditable ? await frameDraft(cms, this.c.get('principal')) : null;
            this.editable = null;
            this.draft = frame;
            if (frame) this.c.set('cms.editing', editingContext(frame.documents));
            return;
        }
        this.editable = { collection: found.collection.name, id: found.record.id, dashboard: `/dashboard/content/${found.collection.name}/${found.record.id}` };
        this.draft = await siteDraft(cms, found.collection, found.record, this.c.get('principal'));
        this.c.set('cms.editing', editingContext(this.draft.documents));
        this.entry = await draftEntry(cms, found.collection, found.record, this.draft.values, this.formRequest());
        await this.refreshMenus();
    }

    private async routeEntry(): Promise<{ collection: string; id: string } | null> {
        const cms = this.c.get('cms');
        const resolved = await resolvePath(cms, segmentsOf(this.c.req.param('path'))).catch(() => null);
        if (resolved?.kind === 'entry') {
            if (resolved.collection.name === 'pages' && resolved.record.id === await cms.settings.get('reading.pageForPosts').catch(() => null)) return null;
            return { collection: resolved.collection.name, id: resolved.record.id };
        }
        if (resolved?.kind === 'home') {
            const home = await homeView(cms, resolved.locale, 1);
            return home.record ? { collection: 'pages', id: home.record.id } : null;
        }
        return null;
    }

    @Server({ input: input.args(input.record()) })
    async previewDraft(values: EditorValues) {
        const cms = this.c.get('cms');
        const draft = this.draft;
        const found = draft ? await editableRecord(cms, draft.collection, draft.id, this.c.get('principal')) : null;
        if (!draft || !found) { this.draft = null; return; }
        try {
            this.entry = await draftEntry(cms, found.collection, found.record, values, this.formRequest(), draft.documents, await draftBlockOptions(cms, draft, this.c.get('principal')));
            await this.refreshMenus();
            this.draft = { ...draft, values, changed: true, error: '', errors: {} };
        } catch (error) {
            if (!isCmsError(error)) throw error;
            this.draft = { ...draft, values, changed: true, error: error.message, errors: fieldErrors(error) };
        }
    }

    @Server({ input: input.args(input.record()) })
    async saveDraft(values: EditorValues) {
        const cms = this.c.get('cms');
        const principal = this.c.get('principal');
        const draft = this.draft;
        if (draft && !draft.collection) {
            this.draft = { ...draft, documents: await saveDocuments(cms, draft.documents, await draftBlockOptions(cms, draft, principal), principal) };
            return;
        }
        const found = draft ? await editableRecord(cms, draft.collection, draft.id, principal) : null;
        if (!draft || !found) { this.draft = null; return; }
        const documents = await saveDocuments(cms, draft.documents, await draftBlockOptions(cms, draft, principal), principal);
        if (!draft.changed) { this.draft = { ...draft, documents }; return; }
        try {
            const record = await saveDraft(cms, draft, values, principal);
            this.draft = { ...await siteDraft(cms, found.collection, record, principal), chooser: draft.chooser, documents };
            this.entry = await draftEntry(cms, found.collection, record, this.draft.values, this.formRequest());
            await this.refreshMenus();
        } catch (error) {
            if (!isCmsError(error)) throw error;
            this.draft = { ...draft, values, documents, conflict: error.code === 'CMS_CONFLICT', error: error.message, errors: fieldErrors(error) };
        }
    }

    @Server()
    async stopEditing() {
        const cms = this.c.get('cms');
        const draft = this.draft;
        this.draft = null;
        const found = draft ? await editableRecord(cms, draft.collection, draft.id, this.c.get('principal')) : null;
        if (found) this.entry = (await entryViews(cms, found.collection, [found.record], { ...this.readerOptions(), full: true, forms: this.formRequest(), editable: new Set([found.record.id]) }))[0]!;
    }

    private readerOptions(): { user: { name: string } | null; roles: readonly string[] } {
        const reader = this.c.get('principal');
        return { user: reader.kind === 'user' && this.user ? { name: this.user.name } : null, roles: reader.kind === 'user' ? reader.roles : [] };
    }

    private formRequest() {
        return { query: {}, principal: this.c.get('principal'), url: this.entry?.url ?? '/' };
    }

    private async refreshMenus() {
        this.menus = this.entry ? await contentMenus(this.c.get('cms'), this.theme, this.entry.content, { locale: this.entry.locale, user: this.c.get('principal').kind === 'user' && this.user ? { name: this.user.name } : null, forms: this.formRequest() }) : {};
    }

    @Server({ input: input.args(input.string({ maxLength: 2000 })) })
    async searchDraftMedia(search: string) {
        const cms = this.c.get('cms');
        const draft = this.draft;
        if (!draft) return;
        const items = await draftMedia(cms, draft, search, this.c.get('principal'), draft.chooser.kind);
        if (items) this.draft = { ...draft, chooser: { ...draft.chooser, search, items } };
    }

    @Client()
    changeDocument(key: string, blocks: EditorBlock[]) {
        if (!this.draft) return;
        this.draft = { ...this.draft, documents: this.draft.documents.map(document => document.key === key ? { ...document, blocks, changed: true, error: '' } : document) };
        this.shareDocuments();
        // A draft without an entry has nothing to render.
        if (key.startsWith('pattern:') && this.draft.collection) void this.changeDraft(this.draft.values, true);
    }

    @Client()
    private shareDocuments() {
        const documents = this.draft?.documents ?? [];
        siteSession.set(this.draft ? {
            areas: documents.filter(document => document.kind === 'area').map(document => ({ name: document.name, blocks: document.blocks })),
            patterns: documents.filter(document => document.kind === 'pattern').map(document => ({ id: document.name, blocks: document.blocks })),
        } : null);
    }

    @Client()
    async reloadDraft() {
        await this.restartEditing();
        this.shareDocuments();
    }

    @Client()
    async exitEditing() {
        siteSession.set(null);
        const url = new URL(window.location.href);
        if (url.searchParams.has('edit')) { url.searchParams.delete('edit'); window.history.replaceState(window.history.state, '', url); }
        await this.stopEditing();
    }

    @Client()
    async loadEditor(element: Element | undefined) {
        if (!element || SiteEditor) { this.editorReady = Boolean(SiteEditor); return; }
        SiteEditor = (await import('#app/cms/site-editor.client')).SiteEditor;
        this.editorReady = true;
    }

    private previewPending: EditorValues | null = null;
    private previewing = false;

    /** Runs one preview at a time, so an old result cannot replace a newer one. */
    @Client()
    async changeDraft(values: EditorValues, preview: boolean) {
        if (!this.draft) return;
        this.draft = { ...this.draft, values, changed: true };
        if (!preview) return;
        this.previewPending = values;
        if (this.previewing) return;
        this.previewing = true;
        try {
            while (this.previewPending && this.draft) {
                const next = this.previewPending;
                this.previewPending = null;
                await this.previewDraft(next);
                if (this.previewPending && this.draft) this.draft = { ...this.draft, values: this.previewPending };
            }
        } finally { this.previewing = false; }
    }

    @Client()
    async save() {
        if (!this.draft) return;
        this.saving = true;
        try { await this.saveDraft(this.draft.values); }
        finally { this.saving = false; }
        this.shareDocuments();
    }

    @Client()
    setChooser(chooser: MediaChooserState) {
        if (this.draft) this.draft = { ...this.draft, chooser };
    }

    @Client()
    setPreviews(previews: Record<string, MediaPreview>) {
        if (this.draft) this.draft = { ...this.draft, previews };
    }

    @Client()
    setNotes(notes: Note[]) {
        if (this.draft) this.draft = { ...this.draft, notes };
    }

    private editor() {
        const draft = this.draft;
        if (!draft) return null;
        return html`<div data-site-editing ref=${(element: Element) => this.loadEditor(element)}>${this.editorReady && SiteEditor ? component(SiteEditor, {
            draft, saving: this.saving,
            onChange: (values: EditorValues, preview: boolean) => this.changeDraft(values, preview),
            onSave: () => this.save(), onExit: () => this.exitEditing(), onReload: () => this.reloadDraft(),
            onSearchMedia: (search: string) => this.searchDraftMedia(search),
            onChooser: (chooser: MediaChooserState) => this.setChooser(chooser),
            onPreviews: (previews: Record<string, MediaPreview>) => this.setPreviews(previews),
            onNotes: (notes: Note[]) => this.setNotes(notes),
            onDocumentChange: (key: string, blocks: EditorBlock[]) => this.changeDocument(key, blocks),
        }) : html`<p role="status" class="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-full border border-border bg-background px-4 py-2 text-sm text-muted-foreground shadow-lg">${__('Loading the editor…')}</p>`}</div>`;
    }

    render() {
        if (this.kind === 'unavailable') return unavailable();
        const theme = siteTheme(this.theme);
        const context = themeContext(theme, { ...this.theme, data: { page: this.data }, editing: Boolean(this.draft), languages: this.languages, menus: this.menus, site: this.site ?? undefined }, (path, exact) => this.isActive(path, exact));
        if (this.kind === 'entry' && this.entry && this.locked) return siteContent(this.locked === 'members' ? this.membersPrompt(theme, context) : this.passwordForm(theme, context), this.theme);
        if (this.kind === 'entry' && this.entry) {
            const entry = this.draft ? { ...this.entry, content: tagDocument(this.entry.content, 'entry', false, new Map(this.draft.documents.filter(document => document.kind === 'pattern').map(document => [document.name, !document.editable]))) } : this.entry;
            const page = siteContent(entryTemplate(theme, entry.collection, entry.template)({ ...context, entry: withContentFields(entry) }), this.theme);
            // The content root contains fixed elements, so render the editor outside it.
            return this.draft ? html`${page}${this.editor()}` : page;
        }
        if (this.kind === 'home' || this.kind === 'list') {
            const page = siteContent(archiveTemplate(theme, this.view)({ ...context, view: this.view }), this.theme);
            return this.draft ? html`${page}${this.editor()}` : page;
        }
        if (this.kind === 'gone') return html`<section class="space-y-3 py-16 text-center">
            <h1 class="text-3xl font-bold text-foreground">${__('Page removed')}</h1>
            <p class="text-muted-foreground">${__('This page was removed and is not coming back.')}</p>
            <a href="/" class="text-primary hover:underline">${__('Go to the home page')}</a>
        </section>`;
        return theme.notFound?.(context) ?? html`<section class="space-y-3 py-16 text-center">
            <h1 class="text-3xl font-bold text-foreground">${__('Page not found')}</h1>
            <p class="text-muted-foreground">${__('The page you are looking for does not exist.')}</p>
            <a href="/" class="text-primary hover:underline">${__('Go to the home page')}</a>
        </section>`;
    }
}
