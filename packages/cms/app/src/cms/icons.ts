import { ICON_CATEGORIES, type IconStyleName } from '@cossackframework/cms';
import { DEFAULT_ICON_STYLE, iconHref, isIconStyle } from '@cossackframework/cms/internal';
import { getRequestContext } from '@cossackframework/core';
import type { IconEntry } from '@cossackframework/solar-icons/types';
import type { IconPickerCatalog, SpriteIconEntry } from '@cossackframework/ui';

export const ICON_STYLE_META = 'cms-icon-style';

let clientStyle: IconStyleName | undefined;

export function iconStyle(): IconStyleName {
    if (typeof document !== 'undefined') {
        if (!clientStyle) {
            const content = document.querySelector(`meta[name="${ICON_STYLE_META}"]`)?.getAttribute('content')
                ?? document.querySelector('use[href^="/assets/icons/"]')?.getAttribute('href')?.split('/')[3];
            clientStyle = isIconStyle(content) ? content : DEFAULT_ICON_STYLE;
        }
        return clientStyle;
    }
    const style = getRequestContext()?.get('cms.iconStyle');
    return isIconStyle(style) ? style : DEFAULT_ICON_STYLE;
}

export function resetIconStyle(): void {
    clientStyle = undefined;
}

export function icon(name: string | undefined, fallback = 'document-text'): IconEntry {
    const style = iconStyle();
    const href = (name && iconHref(name, style)) || iconHref(fallback, style);
    if (!href) throw new Error(`${fallback} is not an icon of the catalog.`);
    const entry: SpriteIconEntry = { href };
    return entry;
}

export function hasIcon(name: string | undefined): boolean {
    return !!name && iconHref(name) !== undefined;
}

export const ICON_CATALOG: IconPickerCatalog = Object.freeze({ categories: ICON_CATEGORIES, entry: (name: string) => icon(name) });

export function blockIcon(name: string | undefined): IconEntry {
    return icon(name, 'widget-4');
}

export const BLOCK_CATEGORY_COLORS: Readonly<Record<string, string>> = Object.freeze({
    text: 'text-blue-600 dark:text-blue-400', media: 'text-violet-600 dark:text-violet-400', design: 'text-amber-600 dark:text-amber-400',
    widgets: 'text-emerald-600 dark:text-emerald-400', embeds: 'text-sky-600 dark:text-sky-400', form: 'text-rose-600 dark:text-rose-400', field: 'text-teal-600 dark:text-teal-400', data: 'text-slate-500 dark:text-slate-400',
});

export function blockIconColor(category: string | undefined): string {
    return BLOCK_CATEGORY_COLORS[category ?? ''] ?? 'text-muted-foreground';
}
