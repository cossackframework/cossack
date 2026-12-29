import { html, svg, ifDefined, unsafeHTML } from '@cossackframework/renderer';
import { Cossack, Component } from '@cossackframework/core';
import type { IconStyle, IconEntry } from '@cossackframework/solar-icons/types';
import type { SvgAttributes } from '../native-attributes';

/** @internal */
export function normalizeStyle(style: string): IconStyle {
    if (typeof style !== 'string') throw new Error('Icon style must be a string.');
    switch (style.trim().toLowerCase()) {
        case 'line': case 'linear': case 'l': return 'line';
        case 'bold': case 'solid': case 'b': return 'bold';
        case 'duotone': case 'd': return 'duotone';
        case 'broken': case 'brk': return 'broken';
        case 'outline': case 'o': return 'outline';
        case 'line-duotone': case 'ld': case 'lineduotone': return 'line-duotone';
        default: throw new Error(`Unsupported Icon style: ${style}`);
    }
}

/** An icon in an SVG sprite. `href` is the sprite's URL with `#name`. */
export interface SpriteIconEntry extends IconEntry {
    readonly href: string;
}

/** @internal */
export function isSpriteEntry(entry: Readonly<IconEntry>): entry is SpriteIconEntry {
    return typeof (entry as SpriteIconEntry).href === 'string';
}

export type IconProps = Omit<SvgAttributes, 'width' | 'height' | 'viewBox' | 'role' | 'aria-label' | 'aria-labelledby' | 'aria-hidden' | 'tabindex' | 'focusable'> & {
    /** This SVG is not sanitized, so use only artwork you trust. */
    entry: Readonly<IconEntry>;
    /** Default: "line". */
    variant?: IconStyle;
    /** Width and height in pixels. Default: 24. */
    size?: number;
    /** Omit it for a decorative icon. */
    label?: string;
};

@Component()
export class Icon extends Cossack<IconProps> {
    render() {
        const { entry, variant = 'line', size = 24, label, fill = 'none', ...rest } = this.props;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Icon requires a trusted entry; import an icon from @cossackframework/solar-icons.');
        if (!Number.isFinite(size) || size <= 0) throw new Error('Icon size must be positive and finite.');
        if (label !== undefined && typeof label !== 'string') throw new Error('Icon label must be a string.');
        if (this.children != null && this.children !== false && this.children !== '') throw new Error('Icon uses entry and label, not component children.');
        const name = label?.trim();
        if (isSpriteEntry(entry)) {
            if (!entry.href.trim() || /[\s<>"']/.test(entry.href)) throw new Error('Icon sprite href must be a URL with the symbol fragment.');
            return html`<svg xmlns="http://www.w3.org/2000/svg" class="cs-icon" ...=${rest} fill=${fill}
                width=${size} height=${size} viewBox="0 0 24 24" focusable="false"
                role=${ifDefined(name ? 'img' : undefined)} aria-label=${ifDefined(name || undefined)} aria-hidden=${ifDefined(name ? undefined : 'true')}>
                ${name ? svg`<title>${name}</title>` : null}<use href=${entry.href}></use>
            </svg>`;
        }
        const normalized = normalizeStyle(variant);
        const requested = Object.hasOwn(entry, normalized) ? entry[normalized] : undefined;
        const artwork = requested === undefined && Object.hasOwn(entry, 'line') ? entry.line : requested;
        if (typeof artwork !== 'string' || !artwork.trim()) throw new Error(`Icon entry needs nonempty ${normalized} artwork or a line fallback.`);
        return html`<svg xmlns="http://www.w3.org/2000/svg" class="cs-icon" ...=${rest} fill=${fill}
            width=${size} height=${size} viewBox="0 0 24 24" focusable="false"
            role=${ifDefined(name ? 'img' : undefined)} aria-label=${ifDefined(name || undefined)} aria-hidden=${ifDefined(name ? undefined : 'true')}>
            ${name ? svg`<title>${name}</title>` : null}${unsafeHTML(artwork)}
        </svg>`;
    }
}
