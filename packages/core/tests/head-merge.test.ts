import { describe, it, expect } from 'vitest';
import { buildHeadContext, mergeHead } from '../src/shared/head';
import type { HeadContext, HeadValue } from '../src/shared/head';

const emptyCtx = (): HeadContext => ({
  title: '',
  description: '',
  image: '',
  meta: [],
  links: [],
  scripts: [],
  tags: [],
});

describe('mergeHead category accumulation', () => {
  it('concatenates parent tags after child tags (does not replace)', () => {
    const childTags = [{ tag: 'link', attributes: { rel: 'canonical', href: '/a' } }] as const;
    const ctx = buildHeadContext([...childTags]);

    const value: HeadValue = {
      links: [{ tag: 'link', attributes: { rel: 'stylesheet', href: '/fonts.css' } }],
    };

    const result = mergeHead(ctx, value);
    const linkHrefs = result.filter((t) => t.tag === 'link').map((t) => t.attributes!.href);

    expect(linkHrefs).toEqual(['/a', '/fonts.css']);
  });

  it('accumulates meta + scripts through a multi-level merge (page -> app)', () => {
    const pageCtx = emptyCtx();
    const pageValue: HeadValue = {
      title: 'Page',
      meta: [{ tag: 'meta', attributes: { name: 'description', content: 'page desc' } }],
    };
    const afterPage = mergeHead(pageCtx, pageValue);

    const appCtx = buildHeadContext(afterPage);
    const appValue: HeadValue = {
      title: 'App - Page',
      meta: [{ tag: 'meta', attributes: { name: 'theme-color', content: '#000' } }],
    };
    const final = mergeHead(appCtx, appValue);

    const descriptions = final.filter((t) => t.tag === 'meta' && t.attributes?.name === 'description');
    const themeColors = final.filter((t) => t.tag === 'meta' && t.attributes?.name === 'theme-color');

    expect(descriptions).toHaveLength(1);
    expect(themeColors).toHaveLength(1);
    const title = final.find((t) => t.tag === 'title');
    expect(title?.children).toBe('App - Page');
  });

  it('uses the description and image of the innermost level once', () => {
    const page = mergeHead(emptyCtx(), { description: 'page', image: '/page.png' });
    const final = mergeHead(buildHeadContext(page), { description: 'app', image: '/app.png' });
    expect(final.map((tag) => tag.attributes?.content)).toEqual(['page', 'page', '/page.png', '/page.png']);
    const own = mergeHead(emptyCtx(), { description: 'a', meta: [{ tag: 'meta', attributes: { name: 'description', content: 'b' } }] });
    expect(own.filter((tag) => tag.attributes?.name === 'description')).toHaveLength(1);
  });

  it('keeps child title when parent does not override it', () => {
    const ctx = buildHeadContext([{ tag: 'title', children: 'Child' }]);
    const result = mergeHead(ctx, { meta: [] });
    expect(result.find((t) => t.tag === 'title')?.children).toBe('Child');
  });
});

describe('router head-merge pipeline order', () => {
  function pipeline(
    pageHead: HeadValue,
    layoutHeads: HeadValue[],
    appHead: HeadValue,
  ) {
    const empty = buildHeadContext([]);
    let tags = mergeHead(empty, pageHead);
    for (let i = layoutHeads.length - 1; i >= 0; i--) {
      const ctx = buildHeadContext(tags);
      tags = mergeHead(ctx, layoutHeads[i]);
    }
    const finalCtx = buildHeadContext(tags);
    return mergeHead(finalCtx, appHead);
  }

  it('preserves the page title when layouts/app omit title', () => {
    const tags = pipeline(
      { title: 'Page Title' },
      [{ links: [{ tag: 'link', attributes: { rel: 'stylesheet', href: '/dash.css' } }] }],
      { meta: [{ tag: 'meta', attributes: { name: 'theme-color', content: '#000' } }] },
    );
    expect(tags.find((t) => t.tag === 'title')?.children).toBe('Page Title');
  });

  it('preserves page-specific tags (canonical) through the whole stack', () => {
    const tags = pipeline(
      { links: [{ tag: 'link', attributes: { rel: 'canonical', href: '/post/1' } }] },
      [{ links: [{ tag: 'link', attributes: { rel: 'stylesheet', href: '/layout.css' } }] }],
      { links: [{ tag: 'link', attributes: { rel: 'preconnect', href: 'https://cdn' } }] },
    );
    const hrefs = tags.filter((t) => t.tag === 'link').map((t) => t.attributes!.href);
    expect(hrefs).toEqual(['/post/1', '/layout.css', 'https://cdn']);
  });

  it('lets the App compose/brand the title from accumulated context', () => {
    const appHead: HeadValue = {};
    const tags = pipeline(
      { title: 'Hello' },
      [],
      { ...appHead, title: 'Hello | Site' },
    );
    expect(tags.find((t) => t.tag === 'title')?.children).toBe('Hello | Site');
  });
});
