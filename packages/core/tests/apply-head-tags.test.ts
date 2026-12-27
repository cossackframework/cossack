// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { applyHeadTags, type HeadTag } from '../src/shared/head';

const sheet = (href: string): HeadTag => ({ tag: 'link', attributes: { rel: 'stylesheet', href } });
const meta = (content: string): HeadTag => ({ tag: 'meta', attributes: { name: 'description', content } });
const own = () => [...document.head.querySelectorAll('[data-cossack]')].map(el => el.getAttribute('href') ?? el.getAttribute('content') ?? el.textContent);

describe('applyHeadTags', () => {
  beforeEach(() => {
    document.head.innerHTML = '<title data-cossack="">Old</title><meta name="description" content="a" data-cossack="">'
      + '<script nonce="abc" data-cossack="">window.runs = 1</script><link rel="stylesheet" href="/app.css"><link href="/theme.css" rel="stylesheet" data-cossack="">';
  });

  it('keeps the elements from the server that did not change', () => {
    const [theme, script] = ['link[data-cossack]', 'script'].map(selector => document.head.querySelector(selector));
    const removed: Node[] = [];
    const observer = new MutationObserver(() => {});
    observer.observe(document.head, { childList: true });
    applyHeadTags([{ tag: 'title', children: 'New' }, meta('b'), { tag: 'script', children: 'window.runs = 1' }, sheet('/theme.css')]);
    for (const record of observer.takeRecords()) removed.push(...record.removedNodes);
    expect(document.head.querySelector('link[data-cossack]')).toBe(theme);
    expect(document.head.querySelector('script')).toBe(script);
    expect(removed).not.toContain(theme);
    expect(removed).not.toContain(script);
    expect(document.title).toBe('New');
    expect(document.querySelectorAll('title')).toHaveLength(1);
    expect(document.head.querySelector('meta')?.getAttribute('content')).toBe('b');
  });

  it('puts new stylesheets in the order of the list, after the application CSS', () => {
    applyHeadTags([sheet('/base.css'), sheet('/theme.css'), sheet('/page.css')]);
    expect([...document.head.querySelectorAll('link')].map(el => el.getAttribute('href'))).toEqual(['/app.css', '/base.css', '/theme.css', '/page.css']);
    applyHeadTags([sheet('/page.css'), sheet('/theme.css')]);
    expect(own()).toEqual(['/page.css', '/theme.css']);
    applyHeadTags([]);
    applyHeadTags([meta('c'), sheet('/late.css')]);
    expect([...document.head.querySelectorAll('link')].map(el => el.getAttribute('href'))).toEqual(['/app.css', '/late.css']);
  });

  it('keeps two equal tags, and writes boolean attributes as the server does', () => {
    applyHeadTags([meta('a'), meta('a'), { tag: 'script', attributes: { src: '/x.js', defer: true, async: false, id: undefined } }] as HeadTag[]);
    expect(own()).toEqual(['a', 'a', '']);
    const script = document.head.querySelector('script')!;
    expect(script.getAttribute('defer')).toBe('');
    expect(script.getAttribute('id')).toBeNull();
  });
});
