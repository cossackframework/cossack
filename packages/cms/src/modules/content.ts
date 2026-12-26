import { CORE_BLOCKS } from '../blocks';
import { FIELD_BLOCKS } from '../field-groups';
import { pages, patterns, posts } from '../collections';
import { CmsError } from '../errors';
import { beforeWrite } from '../hooks';
import type { CmsModule } from '../module';
import { crawlers, discussion, indexnow, languages, reading, seo, writing } from '../settings';
import type { TaxonomyDeclaration } from '../taxonomy';

export { CONTENT_STATUSES, pages, patterns, posts, type ContentStatus } from '../collections';

export const categories: TaxonomyDeclaration = { name: 'categories', label: 'Categories', singular: 'Category', hierarchical: true, path: 'category', builtin: true };
export const tags: TaxonomyDeclaration = { name: 'tags', label: 'Tags', singular: 'Tag', hierarchical: false, path: 'tag', builtin: true };

export const contentModule: CmsModule = {
    owner: 'cms',
    resources: [],
    collections: [posts, pages, patterns],
    taxonomies: [categories, tags],
    blocks: [...CORE_BLOCKS, ...FIELD_BLOCKS],
    settings: [writing, reading, discussion, seo, crawlers, indexnow, languages],
    register({ hooks, settings, taxonomies, collection, now }) {
        hooks.addFilter(beforeWrite, async (draft, { input }) => {
            if (!input.resource.startsWith('cms/')) return draft;
            let next = draft;
            const status = draft.status ?? input.previous?.status;
            let publishedAt = 'publishedAt' in draft ? draft.publishedAt : input.previous?.publishedAt ?? null;
            const at = now();
            if ((status === 'published' || status === 'scheduled') && (publishedAt === null || publishedAt === undefined)) {
                publishedAt = at;
                next = { ...next, publishedAt: at };
            }
            // The server clock can step back, so an entry that is already live stays live unless its date moves later.
            const live = input.previous?.status === 'published' && typeof input.previous.publishedAt === 'number' && typeof publishedAt === 'number' && publishedAt <= input.previous.publishedAt;
            if (status === 'published' && !live && typeof publishedAt === 'number' && publishedAt > at) next = { ...next, status: 'scheduled' };
            else if (status === 'scheduled' && typeof publishedAt === 'number' && publishedAt <= at) next = { ...next, status: 'published' };
            if ('unpublishAt' in draft && typeof draft.unpublishAt === 'number') {
                if (typeof publishedAt === 'number' && draft.unpublishAt <= publishedAt) throw new CmsError('CMS_VALIDATION', 'The unpublish time must be after the publication time.', { fields: { unpublishAt: 'Choose a time after the publication.' } });
                if (draft.unpublishAt <= at) throw new CmsError('CMS_VALIDATION', 'The unpublish time has passed.', { fields: { unpublishAt: 'Choose a time in the future.' } });
            }
            if (input.action === 'create' && (draft.locale === undefined || draft.locale === null)) {
                const locale = (await settings.all())['languages.default'];
                if (typeof locale === 'string' && locale) next = { ...next, locale };
            }
            if (input.action === 'create' && draft.commentsOpen === undefined && collection(input.resource.slice(4))?.comments) {
                next = { ...next, commentsOpen: (await settings.all())['discussion.defaultOpen'] };
            }
            const assigned = 'categories' in draft ? draft.categories : input.action === 'create' ? [] : undefined;
            if (input.resource === 'cms/posts' && Array.isArray(assigned) && assigned.length === 0) {
                const fallback = (await settings.all())['writing.defaultCategory'];
                if (fallback && (await taxonomies.get(fallback))?.taxonomy === 'categories') next = { ...next, categories: [fallback] };
            }
            return next;
        }, { plugin: 'cms', priority: 5 });
    },
};
