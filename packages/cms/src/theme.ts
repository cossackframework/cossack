import type { SnippetPart } from './search';
import type { HeadValue } from '@cossackframework/core';
import type { TemplateResult } from '@cossackframework/renderer';
import { fieldProblems } from './fields';
import { MENU_LOCATION, type MenuItemView } from './menus';
import type { SettingDeclaration } from './settings';
import { settingControlProblems } from './settings-controls';
import { BACKGROUND_SIZES, CUSTOM_COLOR, PRESET_SLUG, STYLE_PROPERTIES, TEXT_ALIGNMENTS, type StyleProperty } from './block-shape';
import type { Block, BlockCondition, BlockLayout, BlockStyle, InputKind } from './blocks';
import { blocksShapeProblem } from './block-shape';
import type { ChoiceOption, FormValue } from './form-builder';

export interface Preset {
    readonly slug: string;
    readonly name: string;
    readonly value: string;
}

export interface ThemePresets {
    readonly colors?: readonly Preset[];
    readonly gradients?: readonly Preset[];
    readonly fontSizes?: readonly Preset[];
    readonly spacing?: readonly Preset[];
}
export type PresetKind = keyof ThemePresets;
export const PRESET_KINDS = Object.freeze(['colors', 'gradients', 'fontSizes', 'spacing'] as const);

export interface ThemeAreaManifest {
    readonly label: string;
    readonly blocks?: readonly Block[];
}

export function themeArea(name: string, entry: string | ThemeAreaManifest): { name: string; label: string; defaults: readonly Block[] } {
    return typeof entry === 'string' ? { name, label: entry, defaults: [] } : { name, label: entry.label, defaults: entry.blocks ?? [] };
}

export interface ThemeManifest {
    readonly label: string;
    readonly description?: string;
    readonly locations?: { readonly [name: string]: string };
    readonly options?: { readonly [name: string]: SettingDeclaration };
    /** The parent theme's plugin name. The child replaces its parts slot by slot. */
    readonly extends?: string;
    /** Default blocks show until the site saves its own. */
    readonly areas?: { readonly [name: string]: string | ThemeAreaManifest };
    readonly presets?: ThemePresets;
}

const OPTION_KINDS = new Set(['string', 'text', 'enum', 'boolean', 'integer', 'number']);

export function themeProblems(theme: unknown): string[] {
    if (!theme || typeof theme !== 'object' || Array.isArray(theme)) return ['theme must be an object.'];
    const value = theme as ThemeManifest;
    const problems: string[] = [];
    if (typeof value.label !== 'string' || !value.label.trim() || value.label.length > 60) problems.push('theme.label must be 1-60 characters.');
    if (value.description !== undefined && (typeof value.description !== 'string' || value.description.length > 300)) problems.push('theme.description can be at most 300 characters.');
    const locations = Object.entries(value.locations ?? {});
    if (locations.length > 8) problems.push('theme.locations: declare at most 8 menu locations.');
    for (const [name, label] of locations) {
        if (!MENU_LOCATION.test(name)) problems.push(`theme.locations: ${name} must be lowercase letters, digits and hyphens.`);
        if (typeof label !== 'string' || !label.trim() || label.length > 60) problems.push(`theme.locations.${name} needs a label of at most 60 characters.`);
    }
    if (value.extends !== undefined && (typeof value.extends !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value.extends))) problems.push('theme.extends must name a theme plugin.');
    const areas = Object.entries(value.areas ?? {});
    if (areas.length > 8) problems.push('theme.areas: declare at most 8 widget areas.');
    for (const [name, entry] of areas) {
        if (!MENU_LOCATION.test(name)) problems.push(`theme.areas: ${name} must be lowercase letters, digits and hyphens.`);
        const label = typeof entry === 'string' ? entry : entry && typeof entry === 'object' && !Array.isArray(entry) ? entry.label : undefined;
        if (typeof label !== 'string' || !label.trim() || label.length > 60) problems.push(`theme.areas.${name} needs a label of at most 60 characters.`);
        if (entry && typeof entry === 'object' && entry.blocks !== undefined) {
            const shape = blocksShapeProblem(entry.blocks);
            if (shape) problems.push(`theme.areas.${name}.blocks ${shape}`);
        }
    }
    const options = Object.entries(value.options ?? {});
    if (options.length > 16) problems.push('theme.options: declare at most 16 options.');
    for (const [name, option] of options) {
        if (['__proto__', 'constructor', 'prototype'].includes(name)) { problems.push(`theme.options.${name} is not a safe option name.`); continue; }
        if (!option || typeof option !== 'object' || !OPTION_KINDS.has(option.kind)) { problems.push(`theme.options.${name} must be a string, text, enum, boolean, integer or number field.`); continue; }
        if (option.unique || option.index || option.search || option.slugFrom || option.taxonomy || option.media) problems.push(`theme.options.${name} cannot be indexed, searched or derived.`);
        problems.push(...fieldProblems(name, option).map(problem => `theme.options: ${problem}`));
        problems.push(...settingControlProblems(name, option).map(problem => `theme.options: ${problem}`));
    }
    if (value.presets !== undefined) problems.push(...presetProblems(value.presets).map(problem => `theme.presets: ${problem}`));
    return problems;
}


const COLOR_VALUE = /^(?:#[0-9a-f]{3,8}|[a-z]{3,30}|(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\([^()]{1,60}\))$/i;
const LENGTH_VALUE = /^(?:-?\d*\.?\d+(?:px|rem|em|%|vw|vh|ch|cqi|cqw)?|(?:clamp|min|max|calc)\([-+*/\d.\s,%a-z]{1,60}\))$/i;
export const GRADIENT_VALUE = /^(?:repeating-)?(?:linear|radial|conic)-gradient\((?:[^()]|\([^()]*\))*\)$/i;
const PRESET_LIMITS: Readonly<Record<PresetKind, number>> = { colors: 24, gradients: 12, fontSizes: 8, spacing: 8 };
const PRESET_VALUE_NAMES: Readonly<Record<PresetKind, string>> = { colors: 'color', gradients: 'gradient', fontSizes: 'length', spacing: 'length' };

function presetValueOk(kind: PresetKind, value: string): boolean {
    const text = value.trim();
    if (kind === 'colors') return COLOR_VALUE.test(text);
    if (kind === 'gradients') return text.length <= 400 && GRADIENT_VALUE.test(text) && !/url\s*\(/i.test(text);
    return LENGTH_VALUE.test(text);
}

export function presetProblems(presets: unknown): string[] {
    if (!presets || typeof presets !== 'object' || Array.isArray(presets)) return ['presets is an object of colors, gradients, fontSizes and spacing.'];
    const problems: string[] = [];
    for (const [kind, list] of Object.entries(presets)) {
        if (!(PRESET_KINDS as readonly string[]).includes(kind)) { problems.push(`${kind} is not a preset kind; use ${PRESET_KINDS.join(', ')}.`); continue; }
        if (!Array.isArray(list)) { problems.push(`${kind} is a list.`); continue; }
        if (list.length > PRESET_LIMITS[kind as PresetKind]) problems.push(`${kind} lists at most ${PRESET_LIMITS[kind as PresetKind]} presets.`);
        const slugs = new Set<string>();
        for (const entry of list as Preset[]) {
            const at = `${kind}.${String(entry?.slug)}`;
            if (typeof entry?.slug !== 'string' || !PRESET_SLUG.test(entry.slug) || entry.slug.length > 40) { problems.push(`${kind}: slugs are lowercase letters, digits and hyphens.`); continue; }
            if (slugs.has(entry.slug)) problems.push(`${at} is listed twice.`);
            slugs.add(entry.slug);
            if (typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 40) problems.push(`${at} needs a name of at most 40 characters.`);
            if (typeof entry.value !== 'string' || !presetValueOk(kind as PresetKind, entry.value)) problems.push(`${at} needs a CSS ${PRESET_VALUE_NAMES[kind as PresetKind]}.`);
        }
    }
    return problems;
}

export const DEFAULT_PRESETS: ThemePresets = Object.freeze({
    colors: Object.freeze([]),
    gradients: Object.freeze([
        { slug: 'dusk', name: 'Dusk', value: 'linear-gradient(135deg, #1e3a8a 0%, #7c3aed 100%)' }, { slug: 'sunrise', name: 'Sunrise', value: 'linear-gradient(135deg, #f97316 0%, #ec4899 100%)' },
        { slug: 'meadow', name: 'Meadow', value: 'linear-gradient(135deg, #059669 0%, #84cc16 100%)' }, { slug: 'ocean', name: 'Ocean', value: 'linear-gradient(180deg, #0ea5e9 0%, #1e40af 100%)' },
        { slug: 'graphite', name: 'Graphite', value: 'linear-gradient(135deg, #111827 0%, #4b5563 100%)' }, { slug: 'fog', name: 'Fog', value: 'linear-gradient(180deg, #f8fafc 0%, #e2e8f0 100%)' },
    ]),
    fontSizes: Object.freeze([
        { slug: 'small', name: 'Small', value: '0.875rem' }, { slug: 'medium', name: 'Medium', value: '1rem' }, { slug: 'large', name: 'Large', value: '1.25rem' },
        { slug: 'x-large', name: 'Extra large', value: '1.5rem' }, { slug: 'xx-large', name: 'Huge', value: '2.25rem' },
    ]),
    spacing: Object.freeze([
        { slug: 'none', name: 'None', value: '0' }, { slug: 'small', name: 'Small', value: '0.75rem' }, { slug: 'medium', name: 'Medium', value: '1.5rem' },
        { slug: 'large', name: 'Large', value: '3rem' }, { slug: 'x-large', name: 'Extra large', value: '5rem' },
    ]),
});

export function layerPresets(base: ThemePresets | undefined, top: ThemePresets | undefined): ThemePresets {
    const result: { -readonly [K in PresetKind]?: Preset[] } = {};
    for (const kind of PRESET_KINDS) {
        const lower = base?.[kind];
        const upper = top?.[kind];
        if (!lower && !upper) continue;
        const merged = new Map<string, Preset>();
        for (const preset of upper ?? []) merged.set(preset.slug, preset);
        for (const preset of lower ?? []) if (!merged.has(preset.slug)) merged.set(preset.slug, preset);
        result[kind] = [...merged.values()];
    }
    return result;
}

export interface PresetOverrides {
    readonly colors?: { readonly [slug: string]: string };
    readonly custom?: readonly Preset[];
    readonly gradients?: { readonly [slug: string]: string };
    readonly customGradients?: readonly Preset[];
}

export function presetOverridesProblem(value: unknown): string | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Preset overrides are an object.';
    const { colors, custom, gradients, customGradients } = value as PresetOverrides;
    for (const [kind, map] of [['colors', colors], ['gradients', gradients]] as const) {
        if (map === undefined) continue;
        if (!map || typeof map !== 'object' || Array.isArray(map)) return `${kind} maps slugs to ${kind}.`;
        for (const [slug, entry] of Object.entries(map)) {
            if (!PRESET_SLUG.test(slug) || typeof entry !== 'string' || !presetValueOk(kind, entry)) return `${slug} needs a CSS ${PRESET_VALUE_NAMES[kind]}.`;
        }
    }
    for (const [kind, list] of [['colors', custom], ['gradients', customGradients]] as const) {
        if (list === undefined) continue;
        const problems = presetProblems({ [kind]: list });
        if (problems.length) return problems[0]!.replace(new RegExp(`^${kind}[.:]?\\s?`), '');
    }
    return undefined;
}

export function resolvePresets(theme: ThemePresets | undefined, overrides?: PresetOverrides | null): Required<ThemePresets> {
    const layered = layerPresets(DEFAULT_PRESETS, theme);
    const adjusted = (kind: 'colors' | 'gradients', changes: { readonly [slug: string]: string } | undefined, added: readonly Preset[] | undefined) => {
        const own = (layered[kind] ?? []).map(preset => changes?.[preset.slug] ? { ...preset, value: changes[preset.slug]! } : preset);
        return [...own, ...(added ?? []).filter(preset => !own.some(entry => entry.slug === preset.slug))];
    };
    return { colors: adjusted('colors', overrides?.colors, overrides?.custom), gradients: adjusted('gradients', overrides?.gradients, overrides?.customGradients), fontSizes: layered.fontSizes ?? [], spacing: layered.spacing ?? [] };
}

const PRESET_VARIABLES: Readonly<Record<PresetKind, string>> = { colors: '--cms-color', gradients: '--cms-gradient', fontSizes: '--cms-size', spacing: '--cms-space' };

export function presetStyle(presets: ThemePresets | undefined): string {
    if (!presets) return '';
    return PRESET_KINDS.flatMap(kind => (presets[kind] ?? []).map(preset => `${PRESET_VARIABLES[kind]}-${preset.slug}: ${preset.value.trim()};`)).join(' ');
}

export interface BlockStyleAttributes {
    className: string;
    style: string;
    id: string;
    nosnippet: boolean;
    video?: MediaView;
    /** Not in `style`, so the browser can pick a variant and load it lazily. */
    image?: { media: MediaView; position: string };
}

export function backgroundImageUrl(media: Pick<MediaView, 'url' | 'srcset'>): string {
    let best: { url: string; width: number } | null = null;
    for (const candidate of media.srcset.split(',')) {
        const [url, size] = candidate.trim().split(/\s+/);
        const width = Number.parseInt(size ?? '', 10);
        if (!url || !Number.isFinite(width) || width > 2560) continue;
        if (!best || width > best.width) best = { url, width };
    }
    return (best?.url ?? media.url).replace(/["'()\\\s]/g, character => encodeURIComponent(character));
}

export function blockStyleAttributes(block: { readonly style?: BlockStyle; readonly layout?: BlockLayout; readonly media?: { readonly [id: string]: MediaView } }): BlockStyleAttributes | null {
    const classes: string[] = [];
    const rules: string[] = [];
    const slug = (property: StyleProperty) => {
        const value = block.style?.[property];
        return typeof value === 'string' && PRESET_SLUG.test(value) && value.length <= 40 ? value : '';
    };
    const custom = (property: 'background' | 'text' | 'overlay') => {
        const value = block.style?.[property];
        return typeof value === 'string' && CUSTOM_COLOR.test(value) ? value.toLowerCase() : '';
    };
    const background = slug('background');
    if (background) { classes.push(`cms-bg-${background}`); rules.push(`background-color: var(--cms-color-${background})`); }
    else if (custom('background')) { classes.push('cms-bg-custom'); rules.push(`background-color: ${custom('background')}`); }
    const text = slug('text');
    if (text) { classes.push(`cms-text-${text}`); rules.push(`color: var(--cms-color-${text})`); }
    else if (custom('text')) { classes.push('cms-text-custom'); rules.push(`color: ${custom('text')}`); }
    const padding = slug('padding');
    // A padded block pads its own content, so the gutter inside it is zero.
    if (padding) { classes.push(`cms-p-${padding}`, 'cms-padded'); rules.push(`--cms-pad: var(--cms-space-${padding})`); }
    const margin = slug('margin');
    if (margin) { classes.push(`cms-m-${margin}`); rules.push(`margin-block: var(--cms-space-${margin})`); }
    const fontSize = slug('fontSize');
    if (fontSize) { classes.push(`cms-size-${fontSize}`); rules.push(`font-size: var(--cms-size-${fontSize})`); }
    const align = block.style?.align;
    if (align && (TEXT_ALIGNMENTS as readonly string[]).includes(align)) { classes.push(`cms-align-${align}`); rules.push(`text-align: ${align}`); }
    const layers: string[] = [];
    const gradient = slug('gradient');
    if (gradient) { classes.push(`cms-gradient-${gradient}`); layers.push(`var(--cms-gradient-${gradient})`); }
    const image = typeof block.style?.image === 'string' ? block.media?.[block.style.image] : undefined;
    let element: BlockStyleAttributes['image'];
    if (image && image.contentType.startsWith('image/')) {
        classes.push('cms-has-image');
        const size = block.style?.imageSize && (BACKGROUND_SIZES as readonly string[]).includes(block.style.imageSize) ? block.style.imageSize : 'cover';
        const focus = image.focus;
        const position = focus ? `${Math.round(focus.x * 100)}% ${Math.round(focus.y * 100)}%` : '50% 50%';
        if (size === 'cover' && image.srcset && !gradient && block.style?.imageRepeat !== true && block.style?.imageFixed !== true) {
            classes.push('cms-has-image-element');
            element = { media: image, position };
        } else {
            layers.push(`url("${backgroundImageUrl(image)}")`);
            rules.push(`background-size: ${size}`);
            rules.push(`background-position: ${position}`);
            rules.push(`background-repeat: ${block.style?.imageRepeat === true ? 'repeat' : 'no-repeat'}`);
            if (block.style?.imageFixed === true) rules.push('background-attachment: fixed');
        }
    }
    if (layers.length) rules.push(`background-image: ${layers.join(', ')}`);
    const overlay = slug('overlay') ? `var(--cms-color-${slug('overlay')})` : custom('overlay');
    if (overlay) {
        const opacity = typeof block.style?.overlayOpacity === 'number' ? Math.min(Math.max(Math.round(block.style.overlayOpacity), 0), 100) : 50;
        classes.push('cms-has-overlay');
        rules.push(`--cms-overlay: color-mix(in srgb, ${overlay} ${opacity}%, transparent)`);
    }
    const video = typeof block.style?.video === 'string' ? block.media?.[block.style.video] : undefined;
    if (video && video.contentType.startsWith('video/')) classes.push('cms-has-video');
    const extra = (block.layout?.className ?? '').trim().split(/\s+/).filter(name => /^-?[_A-Za-z][\w-]*$/.test(name));
    const id = /^[A-Za-z][\w-]{0,59}$/.test(block.layout?.anchor ?? '') ? block.layout!.anchor! : '';
    const nosnippet = block.layout?.nosnippet === true;
    if (!classes.length && !extra.length && !id && !nosnippet) return null;
    const box = Boolean(padding || background || custom('background') || gradient || overlay) || classes.includes('cms-has-image') || classes.includes('cms-has-video');
    return { className: ['cms-block', ...(box ? ['cms-box'] : []), ...classes, ...extra].join(' '), style: rules.join('; '), id, nosnippet, ...(video && video.contentType.startsWith('video/') ? { video } : {}), ...(element ? { image: element } : {}) };
}

/** To a browser, `u\72l(` is `url(`, and `/*` in a string starts no comment. */
function cssTokens(css: string): string {
    return css.replace(/\\[\s\S]|"(?:\\[\s\S]|[^"\\\n\r\f])*"?|'(?:\\[\s\S]|[^'\\\n\r\f])*'?|\/\*[\s\S]*?(?:\*\/|$)/g, token => token.startsWith('/*') ? '' : token)
        .replace(/\\(?:([0-9a-f]{1,6})[ \t\n\r\f]?|\r\n|([\s\S]))/gi, (match, hex: string | undefined, char: string | undefined) => {
            if (hex !== undefined) { const point = parseInt(hex, 16); return point > 0 && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff) ? String.fromCodePoint(point) : '\ufffd'; }
            return char === undefined || /[\n\r\f]/.test(char) ? '' : char;
        });
}

export function customCssProblem(css: string): string | undefined {
    if (css.length > 20_000) return 'Additional CSS is at most 20,000 characters.';
    for (const text of [css, cssTokens(css)]) {
        if (/@import\b/i.test(text)) return 'Additional CSS cannot use @import.';
        if (/\burl\s*\(/i.test(text)) return 'Additional CSS cannot use url().';
        if (/(?:^|[^\w-])(?:-webkit-)?(?:image-set|image|cross-fade|element)\s*\(/i.test(text)) return 'Additional CSS cannot load images.';
        if (/\bexpression\s*\(|\bbehavior\s*:|-moz-binding|javascript:/i.test(text)) return 'Additional CSS cannot run scripts.';
        if (/<\/?\s*(?:style|script)\b/i.test(text)) return 'Additional CSS cannot contain HTML tags.';
    }
    return undefined;
}

export interface MediaView {
    readonly url: string;
    readonly alt: string;
    readonly width: number | null;
    readonly height: number | null;
    readonly contentType: string;
    readonly name: string;
    readonly size: number;
    readonly caption: string;
    /** Empty when the image is served as uploaded. */
    readonly srcset: string;
    readonly placeholder: string | null;
    readonly sizes: string;
    readonly priority?: boolean;
    /** 0 to 1 in each direction. */
    readonly focus?: { readonly x: number; readonly y: number } | null;
}

export interface TermLink {
    readonly name: string;
    readonly url: string | null;
    readonly icon?: string;
}

export interface BrandIcon {
    readonly title: string;
    readonly path: string;
    readonly hex: string;
}

export interface RenderedBlock {
    readonly _id: string;
    readonly type: string;
    readonly data: { readonly [field: string]: unknown };
    readonly html: { readonly [field: string]: string };
    readonly media: { readonly [id: string]: MediaView };
    readonly icons?: { readonly [url: string]: BrandIcon };
    readonly layout?: BlockLayout;
    readonly style?: BlockStyle;
    readonly when?: BlockCondition;
    readonly shown?: boolean;
    readonly input?: InputView;
    readonly repeater?: RepeaterView;
    readonly form?: FormView;
    readonly content?: { readonly [field: string]: readonly BodyPart[] };
    readonly entries?: readonly EntryView[];
    readonly headings?: readonly HeadingView[];
    readonly dataOnly?: boolean;
    readonly pattern?: string;
    readonly sourceId?: string;
    readonly document?: string;
    readonly locked?: boolean;
    readonly children?: readonly RenderedBlock[];
    readonly field?: string;
}

export interface InputView {
    readonly name: string;
    readonly key: string;
    readonly kind: InputKind;
    readonly id: string;
    readonly value: FormValue | null;
    readonly error: string;
    readonly options: readonly ChoiceOption[];
    readonly items?: ItemsView;
}

export interface ItemsView {
    readonly values: readonly string[];
    readonly errors: readonly string[];
    readonly min: number;
    readonly max: number;
    readonly addLabel: string;
}

export interface FormView {
    readonly id: string;
    readonly slug: string;
    readonly title: string;
    readonly action: string;
    readonly page: string;
    readonly blocks: readonly RenderedBlock[];
    readonly submitLabel: string;
    readonly notice: { readonly kind: 'success' | 'error'; readonly html: string } | null;
    readonly closed: string | null;
    readonly signInUrl: string | null;
    readonly startedAt: number;
    readonly turnstileSiteKey: string | null;
    readonly kinds: { readonly [type: string]: InputKind };
}

/** `template` is a row with the ID `__row__`. The page's script copies it for a new row. */
export interface RepeaterView {
    readonly rows: readonly { readonly id: string; readonly blocks: readonly RenderedBlock[] }[];
    readonly template: readonly RenderedBlock[];
    readonly min: number;
    readonly max: number;
    readonly addLabel: string;
    readonly rowLabel: string;
    readonly error: string;
}

export type BodyPart = { readonly kind: 'html'; readonly html: string } | { readonly kind: 'block'; readonly block: RenderedBlock };

export interface EntryAuthor {
    readonly name: string;
    readonly url: string | null;
    readonly avatar: string | null;
}

export interface CommentView {
    readonly id: string;
    readonly author: string;
    readonly authorUrl: string | null;
    readonly avatar: string | null;
    readonly date: string;
    readonly html: string;
    readonly replies: readonly CommentView[];
    readonly replyable: boolean;
}

export interface CommentFormView {
    readonly action: string;
    readonly collection: string;
    readonly entry: string;
    readonly userName: string;
    readonly requireNameEmail: boolean;
    readonly requireSignIn: boolean;
    readonly signInUrl: string;
    readonly turnstileSiteKey: string | null;
}

export interface CommentsView {
    readonly open: boolean;
    readonly count: number;
    readonly items: readonly CommentView[];
    readonly form: CommentFormView | null;
    readonly notice: '' | 'held' | 'posted';
    readonly error: '' | 'closed' | 'sign-in' | 'too-fast' | 'invalid' | 'bot';
}

export interface LanguageLink {
    readonly code: string;
    readonly label: string;
    readonly flag: string;
    readonly url: string;
    readonly current: boolean;
}

export const LANGUAGE_SWITCHER_STYLES = Object.freeze(['names', 'flags', 'flags-names', 'codes'] as const);
export type LanguageSwitcherStyle = (typeof LANGUAGE_SWITCHER_STYLES)[number];

export interface LanguageSwitcherOptions {
    readonly style?: LanguageSwitcherStyle | string;
    readonly layout?: 'inline' | 'list' | string;
    readonly class?: string;
}

export type MenuStyle = 'dropdowns' | 'inline' | 'list';

export type MenuMotion = 'rise' | 'fade' | 'scale' | 'none';

export interface MenuOptions {
    readonly style?: MenuStyle | string;
    readonly motion?: MenuMotion | string;
    readonly mobile?: string | readonly MenuItemView[];
    readonly collapse?: 'md' | 'lg' | string;
    readonly label?: string;
    readonly class?: string;
}

export interface SearchOptions {
    readonly placeholder?: string;
    readonly style?: 'box' | 'icon' | string;
    readonly class?: string;
    readonly suggest?: boolean;
}

export interface EntryReference {
    readonly id: string;
    readonly title: string;
    readonly url: string | null;
}

/** Datetimes are Unix milliseconds. Only full views have blocks and rich text. */
export type FieldView =
    | string | number | boolean | null
    | readonly (string | number | boolean)[]
    | MediaView | readonly MediaView[]
    | EntryReference | readonly EntryReference[]
    | readonly TermLink[]
    | readonly RenderedBlock[]
    | { readonly [name: string]: unknown };

export interface EntryView {
    readonly id: string;
    readonly title: string;
    readonly url: string | null;
    readonly collection: string;
    readonly kind: string;
    readonly date: string;
    readonly authors: readonly EntryAuthor[];
    readonly updated: string;
    /** Minutes. 0 when there is no content. */
    readonly readingTime: number;
    readonly excerpt: string;
    readonly summary: string;
    readonly content: readonly RenderedBlock[];
    /** `fields.<name>` reads these from `content`. A loop over `fields` skips them. */
    readonly contentFields: readonly (readonly [name: string, blocks: number])[];
    readonly image: MediaView | null;
    readonly terms: readonly { readonly label: string; readonly terms: readonly TermLink[] }[];
    readonly fields: { readonly [name: string]: FieldView };
    readonly details: readonly { readonly label: string; readonly value: string }[];
    readonly template: string | null;
    readonly locale: string;
    readonly comments: CommentsView | null;
    /** Why the content is hidden from this visitor. Null when the entry shows in full. */
    readonly locked: 'password' | 'members' | null;
    readonly snippet?: readonly SnippetPart[];
}

export interface MembersView {
    readonly entry: EntryView;
    readonly signedIn: boolean;
    readonly signIn: string;
    readonly register: string | null;
}

export interface LockedView {
    readonly entry: EntryView;
    readonly action: string;
    readonly error: boolean;
}

export interface Paging {
    readonly page: number;
    /** Search has no total, so there it is one past the current page while more follow. */
    readonly pages: number;
    readonly base: string;
}

export interface AuthorView {
    readonly name: string;
    readonly slug: string;
    readonly url: string;
    readonly avatar: string | null;
    readonly bio: string;
    readonly jobTitle: string;
    readonly website: string | null;
    readonly profiles: readonly string[];
}

export interface ArchiveView {
    readonly kind: 'home' | 'archive' | 'term' | 'search' | 'author';
    readonly author?: AuthorView;
    readonly collection: string | null;
    readonly taxonomy: string | null;
    readonly title: string;
    readonly description: string;
    readonly entries: readonly EntryView[];
    readonly paging: Paging;
    readonly query: string;
    readonly loose?: boolean;
}

export interface SiteView {
    readonly title: string;
    readonly tagline: string;
    readonly logo: string | null;
    readonly blog: string | null;
    readonly menus: { readonly [location: string]: readonly MenuItemView[] };
    readonly locale: string;
    readonly languages: readonly LanguageLink[];
    readonly searchUrl: string;
    readonly homeUrl: string;
    readonly areas: { readonly [area: string]: readonly RenderedBlock[] };
    readonly template: string | null;
    readonly url: string;
    readonly breadcrumbs: readonly BreadcrumbView[];
}

export type PluginHead = (context: PluginHeadContext) => HeadValue;

export interface PluginHeadContext extends HeadContext {
    readonly plugin: { readonly asset: (path: string) => string };
}

export interface BreadcrumbView {
    readonly label: string;
    readonly url: string | null;
}

export interface HeadingView {
    readonly id: string;
    readonly text: string;
    readonly level: number;
}

export type ThemeData = { readonly [key: string]: unknown };

export interface ThemeHelpers {
    readonly options: { readonly [name: string]: unknown };
    readonly presets: Required<ThemePresets>;
    /** Empty when the theme has no loader for the page, or the loader failed. */
    readonly data: { readonly layout: ThemeData; readonly page: ThemeData };
    /** Empty when the theme has no such file. */
    asset(path: string): string;
    /** Null for a name outside the catalog. */
    icon(name: string, options?: { readonly class?: string; readonly label?: string }): TemplateResult | null;
    breadcrumbs(options?: { readonly class?: string; readonly separator?: string; readonly home?: boolean }): TemplateResult | null;
    search(options?: SearchOptions): TemplateResult;
    /** For block renderers. Render entry content with `block`. */
    content(parts: readonly BodyPart[]): TemplateResult;
    block(block: RenderedBlock | readonly RenderedBlock[]): TemplateResult | null;
    /** For lists that span the page. `block` renders a list with its own width. */
    layout(blocks: readonly RenderedBlock[], options?: { readonly class?: string }): TemplateResult;
    isActive(url: string): boolean;
    logo(options?: { readonly class?: string }): TemplateResult | null;
    languages(options?: LanguageSwitcherOptions): TemplateResult | null;
    menu(source: string | readonly MenuItemView[], options?: MenuOptions): TemplateResult | null;
}

export type SiteBasics = Pick<SiteView, 'title' | 'tagline' | 'logo' | 'locale' | 'homeUrl' | 'searchUrl' | 'url' | 'breadcrumbs' | 'menus' | 'languages'>;

export interface ThemeContext {
    readonly site: SiteBasics;
    readonly helpers: ThemeHelpers;
}
export interface LayoutContext extends ThemeContext {
    readonly site: SiteView;
    readonly content: TemplateResult;
}
export interface HeadContext extends ThemeContext {
    readonly site: SiteView;
}
export interface EntryContext extends ThemeContext {
    readonly entry: EntryView;
}
export interface ArchiveContext extends ThemeContext {
    readonly view: ArchiveView;
}
export interface LockedContext extends ThemeContext {
    readonly view: LockedView;
}
export interface MembersContext extends ThemeContext {
    readonly view: MembersView;
}
export interface BlockContext extends ThemeContext {
    readonly block: RenderedBlock;
}

export type EntryTemplate = (context: EntryContext) => TemplateResult;
export type ArchiveTemplate = (context: ArchiveContext) => TemplateResult;
export type BlockRenderer = (context: BlockContext) => TemplateResult | null;

export interface SiteTheme {
    layout(context: LayoutContext): TemplateResult;
    entry(context: EntryContext): TemplateResult;
    archive(context: ArchiveContext): TemplateResult;
    home?(context: ArchiveContext): TemplateResult;
    search?(context: ArchiveContext): TemplateResult;
    notFound?(context: ThemeContext): TemplateResult;
    password?(context: LockedContext): TemplateResult;
    members?(context: MembersContext): TemplateResult;
    /** The page's own title and meta win. */
    head?(context: HeadContext): HeadValue;
    readonly templates?: { readonly [name: string]: EntryTemplate | ArchiveTemplate };
    readonly blocks?: { readonly [type: string]: BlockRenderer };
}

const TEMPLATE_FILES: { readonly [stem: string]: keyof SiteTheme } = { layout: 'layout', entry: 'entry', archive: 'archive', home: 'home', search: 'search', 'not-found': 'notFound', head: 'head', password: 'password', members: 'members' };
export const SPECIFIC_TEMPLATE = /^(?:entry-[a-z][a-z0-9_-]*|archive-[a-z][a-z0-9_-]*|term(?:-[a-z][a-z0-9_-]*)?|author)$/;

export interface ThemeSource {
    readonly ui?: { readonly [name: string]: unknown } | null;
    readonly templates?: { readonly [stem: string]: { readonly [name: string]: unknown } };
}

export function assembleSiteTheme(source: ThemeSource, parent?: ThemeSource): unknown {
    return parent ? layerSiteThemes(assembleOwnTheme(parent), assembleOwnTheme(source)) : assembleOwnTheme(source);
}

export function layerSiteThemes(base: unknown, top: unknown): unknown {
    if (!base || typeof base !== 'object') return top;
    if (!top || typeof top !== 'object') return base;
    const under = base as { [name: string]: unknown };
    const over = top as { [name: string]: unknown };
    const merged: { [name: string]: unknown } = { ...under };
    for (const [name, value] of Object.entries(over)) if (value !== undefined && name !== 'templates' && name !== 'blocks') merged[name] = value;
    for (const name of ['templates', 'blocks']) {
        const both = { ...(under[name] as object | undefined), ...(over[name] as object | undefined) };
        if (Object.keys(both).length) merged[name] = both;
    }
    return merged;
}

function assembleOwnTheme(source: ThemeSource): unknown {
    const theme: { [name: string]: unknown } = {};
    const specific: { [name: string]: unknown } = {};
    for (const [stem, module] of Object.entries(source.templates ?? {})) {
        const template = module && typeof module === 'object' ? module.default : undefined;
        const slot = TEMPLATE_FILES[stem];
        if (slot) theme[slot] = template;
        else specific[stem] = template;
    }
    const exported = source.ui?.theme;
    if (exported && typeof exported === 'object') {
        const { templates, ...rest } = exported as { [name: string]: unknown };
        Object.assign(theme, rest);
        if (templates && typeof templates === 'object') Object.assign(specific, templates);
    } else if (exported !== undefined) {
        return exported;
    }
    if (Object.keys(specific).length) theme.templates = specific;
    return Object.keys(theme).length ? theme : undefined;
}

export function siteThemeProblems(theme: unknown): string[] {
    if (!theme || typeof theme !== 'object') return ['The theme has no templates: add templates/layout.ts, entry.ts and archive.ts, or export theme from ui.ts.'];
    const value = theme as { [name: string]: unknown };
    const problems: string[] = [];
    for (const name of ['layout', 'entry', 'archive']) if (typeof value[name] !== 'function') problems.push(`theme.${name} must be a function.`);
    for (const name of ['home', 'search', 'notFound', 'head', 'password', 'members']) if (value[name] !== undefined && typeof value[name] !== 'function') problems.push(`theme.${name} must be a function.`);
    if (value.templates !== undefined) {
        if (typeof value.templates !== 'object' || value.templates === null) problems.push('theme.templates must map template names to functions.');
        else for (const [name, template] of Object.entries(value.templates)) {
            if (!SPECIFIC_TEMPLATE.test(name)) problems.push(`theme.templates.${name}: name it entry-<collection>, archive-<collection>, term, term-<taxonomy> or author.`);
            else if (typeof template !== 'function') problems.push(`theme.templates.${name} must be a function.`);
        }
    }
    if (value.blocks !== undefined && (typeof value.blocks !== 'object' || value.blocks === null || Object.values(value.blocks).some(entry => typeof entry !== 'function'))) problems.push('theme.blocks must map block types to functions.');
    return problems;
}

export type TemplatePage =
    | { readonly kind: 'entry'; readonly collection: string; readonly template?: string | null }
    | Pick<ArchiveView, 'kind' | 'collection' | 'taxonomy'>
    | { readonly kind: 'not-found' };

/** Most specific first. */
export function templateCandidates(page: TemplatePage): string[] {
    if (page.kind === 'not-found') return ['not-found'];
    if (page.kind === 'entry') return [...new Set([...(page.template && SPECIFIC_TEMPLATE.test(page.template) && page.template.startsWith('entry-') ? [page.template] : []), `entry-${page.collection}`, 'entry'])];
    const archive = [...(page.collection ? [`archive-${page.collection}`] : []), 'archive'];
    if (page.kind === 'home') return ['home', ...archive];
    if (page.kind === 'search') return ['search', 'archive'];
    if (page.kind === 'term') return [...(page.taxonomy ? [`term-${page.taxonomy}`] : []), 'term', ...archive];
    if (page.kind === 'author') return ['author', ...archive];
    return archive;
}

function namedTemplate(theme: SiteTheme, name: string): unknown {
    const slot = TEMPLATE_FILES[name];
    return slot ? theme[slot] : theme.templates?.[name];
}

export function pickTemplate(theme: SiteTheme, candidates: readonly string[]): string | null {
    return candidates.find(name => typeof namedTemplate(theme, name) === 'function') ?? null;
}

/** Hidden properties, so JSON sent to the browser has the blocks only once. */
export function withContentFields<Entry extends Pick<EntryView, 'content' | 'contentFields' | 'fields'>>(entry: Entry): Entry {
    let start = 0;
    for (const [name, count] of entry.contentFields ?? []) {
        const blocks = entry.content.slice(start, start + count);
        start += count;
        if (Object.isExtensible(entry.fields)) Object.defineProperty(entry.fields, name, { value: blocks, enumerable: false, configurable: true, writable: true });
    }
    return entry;
}

export function entryTemplate(theme: SiteTheme, collection: string, template?: string | null): EntryTemplate {
    const name = pickTemplate(theme, templateCandidates({ kind: 'entry', collection, template }));
    return name ? namedTemplate(theme, name) as EntryTemplate : theme.entry;
}

export function archiveTemplate(theme: SiteTheme, view: Pick<ArchiveView, 'kind' | 'collection' | 'taxonomy'>): ArchiveTemplate {
    const name = pickTemplate(theme, templateCandidates(view));
    return name ? namedTemplate(theme, name) as ArchiveTemplate : theme.archive;
}

export function entryTemplateChoices(theme: SiteTheme | undefined): string[] {
    return Object.keys(theme?.templates ?? {}).filter(name => name.startsWith('entry-')).sort();
}
