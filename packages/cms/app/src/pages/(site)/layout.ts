import { Client, ClientState, Cossack, Page, Server, State, server$, setRequestLocale, type HeadContext, type HeadTag, type HeadValue } from '@cossackframework/core';
import { input } from '@cossackframework/core/input';
import { analyticsTags, NO_ANALYTICS, type AnalyticsServices } from '#app/cms/analytics';
import { blockTags } from '#app/cms/cache';
import { html } from '@cossackframework/renderer';
import { hasPermission, PERMISSIONS, type RenderedBlock, type SiteView, type ThemeData } from '@cossackframework/cms';
import { PLACEHOLDER_SCRIPT, usesUserBinding } from '@cossackframework/cms/internal';
import { areaViews, bindableEntry, bindingScopes, languageLinks, resolvedOptions, siteMenus, siteView, themeData, themeState, unlockCookie, type Resolved, type ThemeState } from '#app/cms/site';
import { getCookie } from 'hono/cookie';
import { blockOptions } from '#app/cms/content';
import { areaDraftBlocks, patternDraftBlocks } from '#app/cms/site-editing';
import type { EditorBlock } from '#app/cms/editor';
import { siteSession, type AreaDraft, type PatternDraft, type SiteEditingContext } from '#app/cms/site-session';
import { closeMenusOnFollow, pluginHeads, siteTheme, tagDocument, themeHelpers } from '#app/cms/site-view';
import { siteTaskbar } from '#app/cms/site-taskbar';
import { ICON_STYLE_META, iconStyle } from '#app/cms/icons';
import { taskbar, type TaskbarView } from '#app/cms/taskbar';

import { logout } from '#app/auth';

const draftBlocks = input.array(input.record<EditorBlock>());
const previewInput = input.args(input.object({
    areas: input.array(input.object({ name: input.string({ maxLength: 200 }), blocks: draftBlocks })),
    patterns: input.array(input.object({ id: input.string({ maxLength: 200 }), blocks: draftBlocks })),
}).nullable());

/** `ssg: false` because the frame comes from the database.
`server$` rebuilds the taskbar on each client navigation, unlike `@State`. */
@Page({ transport: 'http', ssg: false })
export default class SiteLayout extends Cossack {
    taskbar: TaskbarView | null = server$(() => siteTaskbar(this.c, this.user), { initial: null });
    @State() logoutError = '';
    @State() analytics: AnalyticsServices = NO_ANALYTICS;
    @State() site: SiteView & { noindex: boolean } = { title: '', tagline: '', logo: null, blog: null, menus: {}, noindex: false, locale: 'en', languages: [], searchUrl: '/search', homeUrl: '/', areas: {}, template: null, url: '', breadcrumbs: [] };
    @State() theme: ThemeState = { name: null, options: {} };
    @State() data: ThemeData = {};
    @State() icons: { favicon: string; appIcon: string } = { favicon: '', appIcon: '' };
    editing: SiteEditingContext | null = server$(() => this.c.get('cms.editing') ?? null, { initial: null });
    @ClientState() exited = false;
    private unsubscribe: (() => void) | undefined;
    private menusWatched: (() => void) | undefined;
    private sessionSeen = false;
    private previewTimer: ReturnType<typeof setTimeout> | undefined;
    private pendingPreview: { areas: AreaDraft[]; patterns: PatternDraft[] } | null | undefined;
    private previewing = false;

    onMount() {
        this.menusWatched = closeMenusOnFollow();
        this.unsubscribe = siteSession.subscribe(session => {
            if (session) { this.sessionSeen = true; this.exited = false; this.queuePreview(session); }
            else if (this.sessionSeen) { this.sessionSeen = false; this.exited = true; this.queuePreview(null); }
        });
    }

    onCleanup() {
        this.unsubscribe?.();
        this.menusWatched?.();
        if (this.previewTimer) clearTimeout(this.previewTimer);
    }

    @Client()
    private queuePreview(session: { areas: AreaDraft[]; patterns: PatternDraft[] } | null) {
        this.pendingPreview = session;
        if (this.previewTimer) clearTimeout(this.previewTimer);
        this.previewTimer = setTimeout(() => { void this.runPreview(); }, 150);
    }

    @Client()
    private async runPreview() {
        if (this.previewing) return;
        this.previewing = true;
        try {
            while (this.pendingPreview !== undefined) {
                const next = this.pendingPreview;
                this.pendingPreview = undefined;
                await this.previewAreas(next);
            }
        } finally { this.previewing = false; }
    }

    @Server({ input: previewInput })
    async previewAreas(session: { areas: AreaDraft[]; patterns: PatternDraft[] } | null) {
        const cms = this.c.get('cms');
        const principal = this.c.get('principal');
        if (principal.kind !== 'user') return;
        const settings = await cms.settings.all();
        const info = cms.themes.all().find(entry => entry.name === this.theme.name);
        const options = session ? await blockOptions(cms) : [];
        const user = this.user ? { name: this.user.name } : null;
        const drafts = session && hasPermission(principal, PERMISSIONS.manageAppearance) ? areaDraftBlocks(session.areas, options) : undefined;
        const patternDrafts = session?.patterns.length ? patternDraftBlocks(session.patterns, options) : undefined;
        const areas = await areaViews(cms, info?.areas ?? [], undefined, bindingScopes(settings, { user }), undefined, drafts, patternDrafts);
        const menus = patternDrafts || this.patternsPreviewed ? await siteMenus(cms, this.theme, { locale: this.site.locale, user, patternDrafts }) : this.site.menus;
        this.patternsPreviewed = Boolean(patternDrafts);
        this.site = { ...this.site, areas, menus };
    }
    @State() patternsPreviewed = false;

    head(context: HeadContext): HeadValue {
        const theme = siteTheme(this.theme);
        const helpers = themeHelpers(theme, { ...this.theme, data: { layout: this.data }, languages: this.site.languages, menus: this.site.menus, site: this.site }, () => false);
        const contributed = theme.head?.({ site: this.site, helpers }) ?? {};
        const added = pluginHeads(this.theme, this.site, helpers);
        const key = (tag: HeadTag) => String(tag.attributes?.name ?? tag.attributes?.property ?? '');
        const taken = new Set(context.meta.map(key).filter(Boolean));
        const scripts = [...(contributed.scripts ?? []), ...added.flatMap(head => head.scripts ?? [])];
        return {
            title: context.title || contributed.title || this.site.title,
            ...(contributed.description && !context.description ? { description: contributed.description } : {}),
            ...(contributed.image && !context.image ? { image: contributed.image } : {}),
            meta: [
                ...[...(contributed.meta ?? []), ...added.flatMap(head => head.meta ?? [])].filter(tag => !taken.has(key(tag))),
                ...(this.site.noindex ? [{ tag: 'meta', attributes: { name: 'robots', content: 'noindex, nofollow' } }] : []),
                { tag: 'meta', attributes: { property: 'og:site_name', content: this.site.title } },
                { tag: 'meta', attributes: { name: ICON_STYLE_META, content: iconStyle() } },
            ],
            links: [...(contributed.links ?? []), ...added.flatMap(head => head.links ?? []), ...(this.site.blog ? [{ tag: 'link', attributes: { rel: 'alternate', type: 'application/rss+xml', title: this.site.title, href: '/feed' } }] : []), ...this.iconLinks()],
            ...(scripts.length ? { scripts } : {}),
            tags: [...(contributed.tags ?? []), ...(this.theme.customCss ? [{ tag: 'style', attributes: { 'data-cms-custom-css': '' }, children: this.theme.customCss }] : []),
                { tag: 'script', attributes: { 'data-cms-placeholders': '' }, children: PLACEHOLDER_SCRIPT },
                ...analyticsTags(this.analytics)],
        };
    }

    private iconLinks(): HeadTag[] {
        const { favicon, appIcon } = this.icons;
        const resized = (url: string, size: number) => url.startsWith('/media/') ? `${url}?w=${size}&h=${size}` : url;
        return [
            ...(favicon ? [{ tag: 'link', attributes: { rel: 'icon', href: favicon, ...(/\.svg(?:$|[?#])/i.test(favicon) ? { type: 'image/svg+xml' } : {}) } }] : []),
            ...(appIcon ? [{ tag: 'link', attributes: { rel: 'apple-touch-icon', sizes: '180x180', href: resized(appIcon, 180) } }, { tag: 'link', attributes: { rel: 'manifest', href: '/manifest.webmanifest' } }] : []),
        ];
    }

    @Server()
    async doLogout() {
        this.logoutError = '';
        try {
            const { headers } = await logout(this.c);
            headers.forEach((value, key) => this.c.header(key, value));
            this.redirect(config('auth.redirectAfterLogout'));
        } catch {
            this.logoutError = __('Could not sign out. Try again.');
        }
    }

    async init() {
        const cms = this.c.get('cms');
        if (this.user) this.c.header('cache-control', 'private, no-store');
        try {
            this.theme = await themeState(cms);
            const settings = await cms.settings.all();
            this.icons = { favicon: settings['general.favicon'], appIcon: settings['general.appIcon'] };
            const languages = await cms.languages.get();
            // Only the catch-all route sets this.
            const resolved = this.c.get('cms.site');
            const path = this.c.req.path;
            const page: Resolved | { kind: 'other'; locale: string } = resolved && 'locale' in resolved ? resolved
                : path === '/' ? { kind: 'home', locale: languages.default }
                : path === '/search' ? { kind: 'search', locale: languages.default }
                : { kind: 'other', locale: languages.default };
            if (!(resolved && 'locale' in resolved)) setRequestLocale(languages.default);
            const template = resolved?.kind === 'entry' && typeof resolved.record.template === 'string' && resolved.record.template ? resolved.record.template : null;
            const principal = this.c.get('principal');
            const entry = resolved?.kind === 'entry' ? await bindableEntry(cms, resolved.collection.name, resolved.record, principal, getCookie(this.c, unlockCookie(resolved.record))) : null;
            const user = principal.kind === 'user' && this.user ? { name: this.user.name } : null;
            const usage = { user: Object.values(this.theme.options).some(value => usesUserBinding(value)) };
            this.theme = { ...this.theme, options: resolvedOptions(this.theme.options, bindingScopes(settings, { entry, user })) };
            this.site = await siteView(cms, this.theme, { locale: page.locale, languages: await languageLinks(cms, page), template, entry, user, usage, url: this.c.req.url, page, forms: { query: this.c.req.query(), principal: this.c.get('principal'), url: this.c.req.path } });
            if (usage.user && user) this.c.header('cache-control', 'private, no-store');
            this.data = await themeData(cms, this.theme, 'layout', this.site, this.c.get('principal'), page.locale);
            this.analytics = user ? NO_ANALYTICS : { cloudflareToken: settings['analytics.cloudflareToken'] || '', googleMeasurementId: settings['analytics.googleMeasurementId'] || '' };
            this.c.set('cms.cacheTags', blockTags(cms, Object.values(this.site.areas).flat()));
        } catch { this.site = { ...this.site, title: config('app.name') }; }
    }

    render() {
        const theme = siteTheme(this.theme);
        const editing = Boolean(this.editing) && !this.exited;
        const patterns = editing ? new Map(this.editing!.patterns.map(pattern => [pattern.id, !pattern.editable])) : undefined;
        const areas: Record<string, readonly RenderedBlock[]> = editing ? Object.fromEntries(Object.entries(this.site.areas).map(([name, blocks]) => [name, tagDocument(blocks, `area:${name}`, !this.editing!.editable, patterns)])) : this.site.areas;
        const site = editing ? { ...this.site, areas } : this.site;
        const helpers = themeHelpers(theme, { ...this.theme, data: { layout: this.data }, editing, languages: this.site.languages, menus: this.site.menus, site: this.site }, (path, exact) => this.isActive(path, exact));
        const frame = theme.layout({ site, content: html`${this.children}`, helpers });
        return this.taskbar ? html`${frame}${taskbar(this.taskbar, { logout: () => this.doLogout(), error: this.logoutError })}` : frame;
    }
}
