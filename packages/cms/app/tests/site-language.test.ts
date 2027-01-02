import { Hono } from 'hono';
import { afterEach, expect, it, vi } from 'vitest';
import { __, getLocale } from '@cossackframework/core';
import { setLocaleStoreGetter, setRequestContextGetter, type LocaleStore } from '@cossackframework/core/internal';

vi.mock('virtual:cossack-plugins', () => ({ default: [] }));
vi.stubGlobal('env', (_name: string, fallback: string) => fallback);
vi.stubGlobal('config', (_name: string, fallback: string) => fallback);
vi.mock('../src/auth', () => ({ apiTokenUser: vi.fn(), secondFactorRequired: vi.fn(), securityStatus: vi.fn() }));

const { useSiteLanguage } = await import('../src/cms/middleware');

const catalogs = { en: { hello: 'Hello' }, vi: { hello: 'Xin chào' } };
afterEach(() => { setLocaleStoreGetter(null); setRequestContextGetter(null); });

async function visit(siteDefault: string, options: { cookie?: string; content?: string; catalogs?: Record<string, Record<string, string>> } = {}) {
    const available = options.catalogs ?? catalogs;
    const store: LocaleStore = { locale: 'en', messages: available.en, defaultLocale: 'en', catalogs: available };
    setLocaleStoreGetter(() => store);
    const app = new Hono();
    app.use(async (c, next) => {
        setRequestContextGetter(() => c);
        if (options.content) c.set('cossack.contentLocale' as never, options.content as never);
        await useSiteLanguage(c, { languages: { get: async () => ({ default: siteDefault }) } });
        await next();
    });
    app.get('/', c => c.json({ locale: getLocale(), text: __('hello' as never) }));
    const response = await app.request('/', { headers: options.cookie ? { cookie: options.cookie } : {} });
    return response.json();
}

it('renders in the default language of the site when the visitor has no language cookie', async () => {
    expect(await visit('vi')).toEqual({ locale: 'vi', text: 'Xin chào' });
    expect(await visit('vi-VN')).toEqual({ locale: 'vi', text: 'Xin chào' });
});

it('keeps the language of the cookie, of the content, and of a project without that catalog', async () => {
    expect(await visit('vi', { cookie: 'cossack_locale=en' })).toEqual({ locale: 'en', text: 'Hello' });
    expect(await visit('vi', { content: 'en' })).toEqual({ locale: 'en', text: 'Hello' });
    expect(await visit('fr')).toEqual({ locale: 'en', text: 'Hello' });
    expect(await visit('vi', { catalogs: { en: catalogs.en } })).toEqual({ locale: 'en', text: 'Hello' });
});
