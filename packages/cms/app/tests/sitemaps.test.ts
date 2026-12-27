import { describe, expect, it, vi } from 'vitest';
import { CmsError } from '@cossackframework/cms';
import type { CmsHost } from '@cossackframework/cms/server';
import { sitemapUrls } from '../src/cms/sitemaps';

const collections = [{ name: 'posts', path: 'posts', schema: { type: 'Article' } }, { name: 'stories', path: 'stories', schema: { type: 'NewsArticle' } }];

describe('sitemaps', () => {
    it('lists every term of a taxonomy, past one page of 200', async () => {
        const terms = Array.from({ length: 450 }, (_, index) => ({ slug: `tag-${index}`, updatedAt: 1 }));
        const list = vi.fn(async (_name: string, { limit, offset = 0 }: { limit: number; offset?: number }) => ({ items: terms.slice(offset, offset + limit), total: terms.length }));
        const cms = { taxonomies: { declarations: [{ name: 'tags', path: 'tag' }], list } } as unknown as CmsHost;
        const urls = await sitemapUrls(cms, 'terms-tags.xml');
        expect(new Set(urls!.map(entry => entry.url)).size).toBe(450);
        expect(list).toHaveBeenCalledTimes(3);
    });

    const authorsCms = (countMany: (name: string, owners: string[]) => Promise<number[]>) => ({
        settings: { get: async () => true },
        users: { authors: async () => Array.from({ length: 70 }, (_, index) => ({ id: `u${index}`, slug: `author-${index}` })) },
        collections: { all: () => collections },
        resource: (id: string) => ({ countMany: (filters: { owner: string }[]) => countMany(id, filters.map(filter => filter.owner)) }),
    }) as unknown as CmsHost;

    it('counts authors in batches, and an author found once is not counted again', async () => {
        const count = vi.fn(async (name: string, owners: string[]) => owners.map(owner => name === 'cms/posts' ? Number(owner !== 'u69') : 0));
        const urls = await sitemapUrls(authorsCms(count), 'authors.xml');
        expect(urls).toHaveLength(69);
        expect(count.mock.calls.map(([name, owners]) => [name, owners.length])).toEqual([['cms/posts', 30], ['cms/posts', 30], ['cms/posts', 10], ['cms/stories', 1]]);
    });

    it('skips a collection visitors may not read, and reports a database failure', async () => {
        const denied = async (name: string, owners: string[]) => { if (name === 'cms/posts') throw new CmsError('CMS_UNAUTHENTICATED', 'no'); return owners.map(() => 1); };
        expect(await sitemapUrls(authorsCms(denied), 'authors.xml')).toHaveLength(70);
        const down = async () => { throw new CmsError('CMS_UNAVAILABLE', 'down'); };
        await expect(sitemapUrls(authorsCms(down), 'authors.xml')).rejects.toMatchObject({ code: 'CMS_UNAVAILABLE' });
    });

    it('pages through the news of the last two days', async () => {
        const list = vi.fn(async ({ offset }: { offset: number }) => ({ records: Array.from({ length: offset === 200 ? 50 : 100 }, (_, index) => ({ id: `n${offset + index}`, title: 'News', updatedAt: 1, publishedAt: 5000 - offset - index })), ...(offset < 200 ? { more: true } : {}) }));
        const cms = { collections: { all: () => collections }, languages: { get: async () => ({ default: 'en' }) }, resource: () => ({ list }),
            entries: { urls: async (_collection: unknown, records: { id: string }[]) => new Map(records.map(record => [record.id, `/stories/${record.id}`])) } } as unknown as CmsHost;
        expect(await sitemapUrls(cms, 'news.xml')).toHaveLength(250);
        expect(list).toHaveBeenCalledTimes(3);
    });
});
