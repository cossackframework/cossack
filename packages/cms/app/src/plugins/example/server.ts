/** The host calls `register()` once at startup. Handlers run only while the plugin is active. */
import { beforeWrite, dashboardNotices, dashboardTaskbar, entryActions, siteMarkdown, systemPrincipal } from '@cossackframework/cms';
import type { PluginContext } from '@cossackframework/cms/server';

const STATUSES = ['draft', 'pending', 'scheduled', 'published'] as const;

export function register(context: PluginContext) {
    /** Acts as the plugin, for work that no user started. */
    const own = { principal: systemPrincipal('plugin:example') };
    const bookmarks = context.cms.resource('example/bookmarks');

    // Runs before each write to the plugin's records. An error refuses the write.
    context.hooks.addFilter(beforeWrite, (draft, { input }) => {
        if (input.resource !== 'example/bookmarks') return draft;
        const url = typeof draft.url === 'string' ? draft.url.trim() : draft.url;
        if (typeof url === 'string' && !/^(?:https?:\/\/|\/(?!\/))/.test(url)) throw new Error('The address must start with https://, http:// or /.');
        return { ...draft, ...(typeof draft.title === 'string' ? { title: draft.title.trim() } : {}), ...(url !== undefined ? { url } : {}) };
    });

    // Adds a quick action to each entry.
    context.hooks.addFilter(entryActions, (actions, { input: { resource, record } }) => {
        if (!resource.startsWith('cms/') || resource === 'cms/forms' || resource === 'cms/patterns') return actions;
        const query = new URLSearchParams({ title: String(record.title ?? record.id), url: `/dashboard/content/${resource.slice('cms/'.length)}/${record.id}` });
        return [...actions, { id: 'example.bookmark', label: 'Add to reading list', href: `/dashboard/example?${query}` }];
    });

    // Shows a notice above each dashboard screen. Settings → Plugins turns it off.
    context.hooks.addFilter(dashboardNotices, async notices => await context.settings.get('welcome') === false ? notices
        : [...notices, { id: 'example.welcome', tone: 'info' as const, message: 'The example plugin is active: open Example to see what a plugin adds.', href: '/dashboard/example' }]);

    // Runs on each dashboard navigation, so cache the count for 30 seconds.
    context.hooks.addFilter(dashboardTaskbar, async items => {
        const unread = await context.cache.remember('unread', 30_000, () => bookmarks.count({ where: { done: false } }, own));
        return unread ? [...items, { id: 'example.unread', label: 'Reading list', href: '/dashboard/example', count: unread }] : items;
    });

    // Adds a note to the Markdown version of each entry.
    context.hooks.addFilter(siteMarkdown, async markdown => {
        const note = String(await context.settings.get('markdownNote') ?? '').trim();
        return note ? `${markdown.trimEnd()}\n\n---\n\n${note}\n` : markdown;
    });

    // `cossack example:stats` runs with the permissions of the signed-in user.
    context.commands.add('stats', async (_input, { principal }) => {
        const posts = context.cms.resource('cms/posts');
        const counts = await Promise.all(STATUSES.map(status => posts.count({ where: { status } }, { principal })));
        return { posts: Object.fromEntries(STATUSES.map((status, index) => [status, counts[index]])), unread: await bookmarks.count({ where: { done: false } }, { principal }) };
    });
}
