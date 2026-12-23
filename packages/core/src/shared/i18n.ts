import { isServer } from './environment';

/** Pass it to `setLocale()` to use the browser's language. */
export const AUTO_BROWSER = 'AUTO:BROWSER';

export const DEFAULT_LOCALE = 'en';

export type TranslationCatalog = Record<string, string>;

export type TranslationParams = Record<string, string | number>;

/** Extend this interface to type the translation keys and their parameters. */
export interface CossackTranslationRegistry {}
export type TranslationKey = keyof CossackTranslationRegistry extends never
    ? string : Extract<keyof CossackTranslationRegistry, string>;
export type TranslationArguments<K extends TranslationKey> =
    keyof CossackTranslationRegistry extends never ? [params?: TranslationParams]
    : K extends keyof CossackTranslationRegistry
        ? keyof CossackTranslationRegistry[K] extends never ? [params?: TranslationParams]
            : [params: CossackTranslationRegistry[K]]
        : never;

export interface LocaleStore {
    locale: string;
    messages: TranslationCatalog;
    catalogs?: Record<string, TranslationCatalog>;
    defaultLocale?: string;
}

const catalogs = new Map<string, TranslationCatalog>();

let supportedLocales: string[] = [DEFAULT_LOCALE];

let defaultLocale = DEFAULT_LOCALE;

let currentLocale = DEFAULT_LOCALE;

let localeStoreGetter: (() => LocaleStore | undefined) | null = null;

let localeLoader: ((locale: string) => Promise<TranslationCatalog>) | null = null;

const loading = new Map<string, Promise<TranslationCatalog>>();

function requestStore(): LocaleStore | undefined {
    if (isServer && localeStoreGetter) return localeStoreGetter();
    return undefined;
}

function catalogFor(locale: string): TranslationCatalog | undefined {
    const scoped = requestStore()?.catalogs;
    return scoped ? (Object.prototype.hasOwnProperty.call(scoped, locale) ? scoped[locale] : undefined) : catalogs.get(locale);
}

function transformPlaceholder(name: string, value: string): string {
    const isAllUpper = name === name.toUpperCase() && name !== name.toLowerCase();
    if (isAllUpper) return value.toUpperCase();
    const isTitle =
        name.length > 1 &&
        name[0] === name[0].toUpperCase() &&
        name.slice(1) === name.slice(1).toLowerCase();
    if (isTitle) {
        return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
    }
    return value;
}

const PLACEHOLDER_RE = /:([A-Za-z][A-Za-z0-9_]*)/g;

export function replacePlaceholders(
    template: string,
    params: TranslationParams,
): string {
    if (!params) return template;
    return template.replace(PLACEHOLDER_RE, (match, name: string) => {
        if (Object.prototype.hasOwnProperty.call(params, name)) {
            return transformPlaceholder(name, String(params[name]));
        }
        const key = Object.keys(params).find(
            (k) => k.toLowerCase() === name.toLowerCase(),
        );
        if (key !== undefined) {
            return transformPlaceholder(name, String(params[key]));
        }
        return match;
    });
}

const CLDR_FULL: Intl.LDMLPluralRule[] = [
    'zero',
    'one',
    'two',
    'few',
    'many',
    'other',
];

/** The number of forms decides what each one means, such as `one|few|many|other` for 4 forms. */
function pluralCategoriesFor(count: number): Intl.LDMLPluralRule[] {
    if (count <= 1) return ['other'];
    if (count === 2) return ['one', 'other'];
    if (count === 3) return ['one', 'few', 'other'];
    if (count === 4) return ['one', 'few', 'many', 'other'];
    if (count === 5) return ['zero', 'one', 'few', 'many', 'other'];
    return CLDR_FULL;
}

export function selectPluralForm(
    template: string,
    count: number,
    locale: string,
): string {
    const forms = template.split('|').map((f) => f.trim());
    if (forms.length <= 1) return template;
    const categories = pluralCategoriesFor(forms.length);
    let rule: Intl.LDMLPluralRule;
    try {
        rule = new Intl.PluralRules(locale).select(count);
    } catch {
        rule = new Intl.PluralRules(DEFAULT_LOCALE).select(count);
    }
    const idx = categories.indexOf(rule);
    if (idx >= 0 && idx < forms.length) return forms[idx];
    return forms[forms.length - 1];
}

/** Picks the best supported locale from an `Accept-Language` header. */
export function detectBrowserLocale(
    acceptLanguage: string | null | undefined,
    supported: string[],
    fallback: string = DEFAULT_LOCALE,
): string {
    if (!acceptLanguage || supported.length === 0) return fallback;

    const lowerSupported = supported.map((s) => s.toLowerCase());
    const baseOfSupported = lowerSupported.map((s) => s.split('-')[0]);

    const matchAgainst = (tag: string): string | undefined => {
        let i = lowerSupported.indexOf(tag);
        if (i >= 0) return supported[i];
        const base = tag.split('-')[0];
        i = baseOfSupported.indexOf(base);
        if (i >= 0) return supported[i];
        return undefined;
    };

    const entries = acceptLanguage
        .split(',')
        .map((part) => {
            const [tag, ...params] = part.split(';');
            const q = params.map((param) => /^\s*q\s*=\s*([\d.]+)\s*$/i.exec(param)?.[1]).find(Boolean);
            const quality = q ? parseFloat(q) : 1;
            return {
                tag: tag.trim().toLowerCase(),
                quality: Number.isFinite(quality) ? quality : 1,
            };
        })
        .filter((e) => e.tag.length > 0 && e.quality > 0)
        .sort((a, b) => b.quality - a.quality);

    let star = false;
    for (const { tag } of entries) {
        if (tag === '*') {
            star = true;
            continue;
        }
        const exact = matchAgainst(tag);
        if (exact) return exact;
    }
    if (star) return supported[0];
    return fallback;
}

export function registerLocale(
    locale: string,
    messages: TranslationCatalog,
): void {
    const existing = catalogs.get(locale) ?? {};
    catalogs.set(locale, { ...existing, ...messages });
}

export function getLocaleCatalog(locale?: string): TranslationCatalog | undefined {
    return catalogFor(locale ?? getLocale());
}

export function getSupportedLocales(): string[] {
    const scoped = requestStore()?.catalogs;
    return scoped ? Object.keys(scoped) : [...supportedLocales];
}

export function setSupportedLocales(locales: string[]): void {
    supportedLocales = locales.length > 0 ? [...locales] : [DEFAULT_LOCALE];
}

export function getDefaultLocale(): string {
    return requestStore()?.defaultLocale ?? defaultLocale;
}

export function setDefaultLocale(locale: string): void {
    if (locale) defaultLocale = locale;
}

export function setLocaleStoreGetter(
    getter: (() => LocaleStore | undefined) | null,
): void {
    localeStoreGetter = getter;
}

export function setLocaleLoader(
    loader: ((locale: string) => Promise<TranslationCatalog>) | null,
): void {
    localeLoader = loader;
}

export function getLocale(): string {
    const store = requestStore();
    if (store) return store.locale;
    return currentLocale;
}

export function isLocale(locale: string): boolean {
    return getSupportedLocales().some((s) => s.toLowerCase() === locale.toLowerCase());
}

/** Returns undefined on the server for `AUTO_BROWSER`. */
export function resolveAutoLocale(locale: string): string | undefined {
    if (locale !== AUTO_BROWSER) return locale;
    if (isServer) return undefined;
    if (typeof navigator !== 'undefined' && Array.isArray(navigator.languages)) {
        return detectBrowserLocale(
            navigator.languages.join(','),
            supportedLocales,
            defaultLocale,
        );
    }
    return undefined;
}

/** `en-US` becomes `en` when only `en` is supported. Returns undefined when nothing matches. */
export function normalizeLocale(locale: string): string | undefined {
    if (!locale) return undefined;
    const lower = locale.toLowerCase();
    const exact = getSupportedLocales().find((s) => s.toLowerCase() === lower);
    if (exact) return exact;
    const base = lower.split('-')[0];
    if (base !== lower) {
        const baseMatch = getSupportedLocales().find((s) => s.toLowerCase() === base);
        if (baseMatch) return baseMatch;
    }
    return undefined;
}

async function ensureCatalog(locale: string): Promise<void> {
    if (catalogFor(locale)) return;
    if (!localeLoader) return;
    if (!supportedLocales.some((s) => s.toLowerCase() === locale.toLowerCase())) {
        return;
    }
    let inflight = loading.get(locale);
    if (!inflight) {
        inflight = localeLoader(locale)
            .then((messages) => {
                registerLocale(locale, messages);
                loading.delete(locale);
                return messages;
            })
            .catch((err) => {
                loading.delete(locale);
                throw err;
            });
        loading.set(locale, inflight);
    }
    await inflight;
}

const LOCALE_COOKIE = 'cossack_locale';
const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function writeLocaleCookie(locale: string): void {
    if (isServer) return;
    if (typeof document === 'undefined') return;
    try {
        const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
        document.cookie = `${LOCALE_COOKIE}=${encodeURIComponent(locale)}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
    } catch {
    }
}

export function readLocaleCookie(): string | undefined {
    if (isServer || typeof document === 'undefined') return undefined;
    const match = document.cookie.match(
        new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]*)`),
    );
    if (!match) return undefined;
    try { return decodeURIComponent(match[1]); } catch { return undefined; }
}

export const LOCALE_COOKIE_NAME = LOCALE_COOKIE;

function dispatchLocaleEvent(locale: string): void {
    if (isServer) return;
    if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return;
    window.dispatchEvent(new CustomEvent('localechange', { detail: { locale } }));
}

function dispatchLocaleError(error: unknown): void {
    if (isServer) return;
    if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return;
    window.dispatchEvent(
        new CustomEvent('localeerror', { detail: { error: String(error) } }),
    );
}

/** Browser only. Loads the catalog, saves the choice in a cookie and sends `localechange`. */
let localeRequest = 0;

export async function setLocale(locale: string): Promise<void> {
    if (isServer) {
        throw new Error(
            '[Cossack] setLocale() cannot be called on the server. Per-request ' +
                'locale is resolved from APP_LOCALE / the cossack_locale cookie / ' +
                "the Accept-Language header by the framework's locale middleware. " +
                'To change the default, set the APP_LOCALE env var.',
        );
    }

    const autoResolved = resolveAutoLocale(locale);
    if (!autoResolved) {
        throw new Error(
            `[Cossack] Could not resolve locale "${locale}" on the client. ` +
                'Pass a concrete locale code (e.g. "es") instead.',
        );
    }

    const resolved = normalizeLocale(autoResolved);
    if (!resolved) {
        throw new Error(
            `[Cossack] Unsupported locale "${locale}". Supported locales: ` +
                supportedLocales.join(', '),
        );
    }

    const request = ++localeRequest;
    try {
        await ensureCatalog(resolved);
    } catch (err) {
        dispatchLocaleError(err);
        throw err;
    }
    if (request !== localeRequest) return;

    currentLocale = resolved;
    writeLocaleCookie(resolved);
    dispatchLocaleEvent(resolved);
}

/** Use this locale for the current request. Call it on the server before rendering. */
export function setRequestLocale(locale: string): void {
    const store = requestStore();
    if (!store) throw new Error('[Cossack] setRequestLocale() runs on the server, during a request.');
    const code = String(locale).trim();
    if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(code)) throw new Error(`[Cossack] "${locale}" is not a locale code.`);
    const known = store.catalogs ? Object.keys(store.catalogs).find(value => value.toLowerCase() === code.toLowerCase()) : undefined;
    store.locale = known ?? code;
    store.messages = (known && store.catalogs?.[known]) || {};
}

/** Translate a key. `:name` takes a value from `params`, and `count` picks the plural form. */
export function __<K extends TranslationKey>(key: K, ...args: TranslationArguments<K>): string;
export function __(
    key: string,
    params?: TranslationParams,
): string {
    if (!key) return '';

    const activeLocale = getLocale();
    const store = requestStore();

    let template: string | undefined;
    if (store && Object.prototype.hasOwnProperty.call(store.messages, key)) {
        template = store.messages[key];
    } else {
        const activeCat = catalogFor(activeLocale);
        if (activeCat && Object.prototype.hasOwnProperty.call(activeCat, key)) {
            template = activeCat[key];
        }
    }

    const fallback = getDefaultLocale();
    if (template === undefined && activeLocale !== fallback) {
        const defaultCat = catalogFor(fallback);
        if (defaultCat && Object.prototype.hasOwnProperty.call(defaultCat, key)) {
            template = defaultCat[key];
        }
    }

    if (template === undefined) template = key;

    if (template.indexOf('|') !== -1 && params && typeof params.count === 'number') {
        template = selectPluralForm(template, params.count, activeLocale);
    }

    if (params) template = replacePlaceholders(template, params);
    return template;
}

export function __resetI18nForTests(): void {
    catalogs.clear();
    supportedLocales = [DEFAULT_LOCALE];
    defaultLocale = DEFAULT_LOCALE;
    currentLocale = DEFAULT_LOCALE;
    localeStoreGetter = null;
    localeLoader = null;
    loading.clear();
}

export function __hydrateLocale(locale: string, messages?: TranslationCatalog): void {
    if (messages) registerLocale(locale, messages);
    if (locale) currentLocale = locale;
}
