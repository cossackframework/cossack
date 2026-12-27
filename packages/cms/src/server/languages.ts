import { LOCALE } from '../collections';
import { CmsError } from '../errors';
import type { Principal } from '../permissions';
import type { HostKernel } from './kernel';

export interface SiteLanguages {
    readonly default: string;
    readonly others: readonly string[];
    readonly all: readonly string[];
    readonly multilingual: boolean;
    readonly prefixDefault: boolean;
}

export class CmsLanguages {
    readonly #kernel: HostKernel;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
    }

    async get(): Promise<SiteLanguages> {
        const settings = await this.#kernel.host.settings.all().catch(() => null);
        const configured = settings?.['languages.default'];
        const main = typeof configured === 'string' && LOCALE.test(configured) ? configured : 'en';
        const others = [...new Set(String(settings?.['languages.others'] ?? '').split(',').map(code => code.trim()).filter(code => LOCALE.test(code) && code !== main))];
        return { default: main, others, all: [main, ...others], multilingual: others.length > 0, prefixDefault: others.length > 0 && settings?.['languages.urls'] === 'all' };
    }

    async save(input: { default: string; others: readonly string[]; urls?: 'hide-default' | 'all' }, principal: Principal): Promise<SiteLanguages> {
        const codes = [input.default, ...input.others].map(code => String(code).trim().toLowerCase());
        if (codes.some(code => !LOCALE.test(code)) || new Set(codes).size !== codes.length || codes.length > 20) {
            throw new CmsError('CMS_VALIDATION', 'Languages are distinct codes such as en, fr or pt-br, at most 20.');
        }
        if (input.urls !== undefined && input.urls !== 'hide-default' && input.urls !== 'all') throw new CmsError('CMS_VALIDATION', 'Language in URLs is hide-default or all.');
        await this.#kernel.host.settings.update('languages', { default: codes[0], others: codes.slice(1).join(','), ...(input.urls ? { urls: input.urls } : {}) }, { principal });
        this.#kernel.host.menus.refresh();
        return this.get();
    }

    prefix(locale: unknown, languages: SiteLanguages): string {
        if (!languages.multilingual) return '';
        const code = typeof locale === 'string' && languages.all.includes(locale) ? locale : languages.default;
        return code !== languages.default || languages.prefixDefault ? `/${code}` : '';
    }
}
