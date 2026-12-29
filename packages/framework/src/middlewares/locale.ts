// Order: `cossack_locale` cookie, Accept-Language if turned on, config('app.locale'), first catalog.

import type { Context, MiddlewareHandler } from 'hono';
import { detectBrowserLocale, type TranslationCatalog } from '@cossackframework/core';
import { LOCALE_COOKIE_NAME, DEFAULT_LOCALE } from '@cossackframework/core/internal';
import {
    supportedLocales,
    defaultLocale as buildDefaultLocale,
    loadCatalog,
} from 'virtual:cossack-lang';
import { ensureLocaleAlsWired, runWithLocale } from '../i18n-context.js';
import { config } from '../config.js';

export interface LocaleMiddlewareOptions {
    /** Uses `Accept-Language` when there is no cookie. Default false. */
    autoDetectBrowser?: boolean;
    /** The locale of the URL or its content. It wins over the visitor's choice. */
    resolveLocale?: (context: Context) => string | undefined;
}

function resolveDefaultLocale(requested?: string): string {
    const preferred = normalizeRequestLocale(requested || buildDefaultLocale);
    return preferred && supportedLocales.includes(preferred) ? preferred : supportedLocales[0] || DEFAULT_LOCALE;
}

function normalizeRequestLocale(locale: string): string | undefined {
    const lower = locale.toLowerCase();
    return supportedLocales.find(value => value.toLowerCase() === lower)
        ?? supportedLocales.find(value => value.toLowerCase() === lower.split('-')[0]);
}

function readCookie(c: Context, name: string): string | undefined {
    const header = c.req.header('cookie');
    if (!header) return undefined;
    const re = new RegExp(`(?:^|; )${name}=([^;]*)`);
    const match = header.match(re);
    if (!match) return undefined;
    try {
        return decodeURIComponent(match[1]);
    } catch {
        return undefined;
    }
}

function isSupported(locale: string | undefined): locale is string {
    return !!locale && supportedLocales.some((s: string) => s.toLowerCase() === locale!.toLowerCase());
}

async function requestCatalogs(): Promise<Record<string, TranslationCatalog>> {
    const result: Record<string, TranslationCatalog> = {};
    await Promise.all(supportedLocales.map(async locale => {
        const messages = await loadCatalog(locale);
        if (messages) result[locale] = messages;
    }));
    return result;
}

export function createLocaleMiddleware(
    options: LocaleMiddlewareOptions = {},
): MiddlewareHandler {
    const autoDetect = options.autoDetectBrowser === true;
    return async (c, next) => {
        ensureLocaleAlsWired();
        const resolvedDefaultLocale = resolveDefaultLocale(config('app.locale', DEFAULT_LOCALE));

        const explicitLocale = options.resolveLocale?.(c);

        if (supportedLocales.length === 0) {
            const fallback = explicitLocale || config('app.locale', DEFAULT_LOCALE);
            return runWithLocale({ locale: fallback, messages: {}, defaultLocale: fallback, catalogs: {} }, () => next());
        }

        let locale: string | undefined;
        if (explicitLocale) {
            locale = supportedLocales.find(value => value.toLowerCase() === explicitLocale.toLowerCase());
            if (!locale) throw Object.assign(new Error('Content locale has no application catalog.'), { code: 'COSSACK_MARKDOWN_LOCALE_UNAVAILABLE' });
            c.set('cossack.contentLocale', locale);
        }

        const cookieLocale = readCookie(c, LOCALE_COOKIE_NAME);
        if (!locale && cookieLocale) {
            const normalized = normalizeRequestLocale(cookieLocale);
            if (isSupported(normalized)) locale = normalized;
        }

        if (!locale && autoDetect) {
            const detected = detectBrowserLocale(
                c.req.header('accept-language'),
                supportedLocales,
                resolvedDefaultLocale,
            );
            if (isSupported(detected)) locale = detected;
        }

        if (!locale) {
            const envLocale = config('app.locale', '');
            if (envLocale) locale = normalizeRequestLocale(envLocale);
        }

        if (!locale) {
            locale = resolvedDefaultLocale;
        }

        const catalogs = await requestCatalogs();
        const messages = catalogs[locale] || {};
        return runWithLocale({ locale, messages, defaultLocale: resolvedDefaultLocale, catalogs }, () => next());
    };
}

export const localeMiddleware = createLocaleMiddleware();
