// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { followServerRedirect } from '../src/shared/page-cache';

afterEach(() => vi.unstubAllGlobals());

it('changes the page of this site without a reload, and loads every other target', () => {
    const navigate = vi.fn();
    vi.stubGlobal('__cossack_navigate', navigate);
    const assigned: string[] = [];
    const location = { origin: 'https://app.test', pathname: '/posts/new', search: '',
        get href() { return 'https://app.test/posts/new'; }, set href(url: string) { assigned.push(url); } };
    vi.stubGlobal('window', { location });

    followServerRedirect('/posts/1?saved=1#top');
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/posts/1?saved=1#top');
    followServerRedirect('https://pay.test/checkout');
    followServerRedirect('/posts/new');
    expect(assigned).toEqual(['https://pay.test/checkout', '/posts/new']);
    expect(navigate).toHaveBeenCalledOnce();
});
