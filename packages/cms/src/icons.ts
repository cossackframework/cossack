import { ICON_ALIASES, ICON_CATEGORIES, ICON_SET_VERSION, type IconCategory } from './icon-catalog';

export { ICON_ALIASES, ICON_CATEGORIES, ICON_SET_VERSION, type IconCategory };

export const ICON_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const ICON_STYLES = Object.freeze(['line', 'bold', 'duotone', 'broken', 'outline', 'line-duotone'] as const);
export type IconStyleName = (typeof ICON_STYLES)[number];
export const ICON_STYLE_LABELS: Readonly<Record<IconStyleName, string>> = Object.freeze({
    line: 'Line', bold: 'Bold', duotone: 'Bold duotone', broken: 'Broken', outline: 'Outline', 'line-duotone': 'Line duotone',
});
export const DEFAULT_ICON_STYLE: IconStyleName = 'line';

export function isIconStyle(value: unknown): value is IconStyleName {
    return typeof value === 'string' && (ICON_STYLES as readonly string[]).includes(value);
}

export const SITE_ICON_NAMES: readonly string[] = Object.freeze([
    'check-circle', 'close-circle', 'add-circle', 'info-circle', 'question-circle', 'danger-triangle', 'star', 'stars', 'heart', 'like', 'smile-circle',
    'bolt', 'rocket', 'lightbulb', 'crown', 'medal-ribbon', 'cup', 'gift', 'confetti', 'target', 'flag',
    'shield', 'shield-check', 'shield-star', 'lock', 'key', 'settings', 'code-square', 'cpu', 'server-2', 'database', 'cloud', 'global', 'earth',
    'map', 'map-point', 'pin', 'home-2', 'buildings', 'bell', 'clock-circle', 'calendar', 'hourglass', 'history', 'refresh',
    'chart', 'chart-2', 'chart-square', 'pie-chart', 'graph', 'course-up', 'course-down', 'dollar', 'euro', 'wallet', 'wallet-money', 'hand-money', 'hand-heart',
    'cart-large-2', 'bag-4', 'shop', 'delivery', 'box', 'tag',
    'letter', 'mailbox', 'phone', 'chat-round-dots', 'chat-round-line', 'dialog', 'link', 'share', 'user', 'user-circle', 'user-id', 'user-plus', 'users-group-rounded', 'case',
    'book', 'bookmark', 'notebook', 'document-text', 'notes', 'clipboard-list', 'checklist', 'list-check', 'diploma', 'square-academic-cap', 'pen', 'magnifier', 'eye',
    'camera', 'gallery', 'video-frame', 'play-circle', 'music-note', 'microphone', 'monitor', 'laptop', 'smartphone', 'tablet', 'palette', 'ruler', 'scale',
    'leaf', 'sun', 'moon', 'fire', 'snowflake', 'umbrella', 'plane', 'bus', 'running', 'health', 'stethoscope', 'pills', 'hospital', 'bed',
    'arrow-right', 'arrow-left', 'arrow-up', 'arrow-down', 'download-minimalistic', 'upload-minimalistic',
]);


export const DASHBOARD_ICON_NAMES: readonly string[] = Object.freeze([
    'document-text', 'notebook', 'box', 'bag-4', 'cart-large-2', 'shop', 'gallery', 'calendar-mark', 'map-point', 'star', 'bookmark', 'case', 'cup', 'home-2',
    'notes', 'clipboard-list', 'graph', 'medal-ribbon', 'video-library', 'book', 'ticket', 'user-id', 'hashtag', 'folder', 'tag', 'widget-4', 'structure', 'tuning-2',
    'server-2', 'plug-circle', 'settings', 'text-field', 'palette-2', 'widget-plus', 'chat-round-dots', 'paragraph-spacing', 'text-bold', 'gallery-wide', 'chat-round-line',
    'list', 'code-square', 'cursor-square', 'play-circle', 'video-frame', 'music-note', 'minus-square', 'layers', 'widget', 'widget-2', 'widget-3', 'smartphone',
    'tablet', 'monitor', 'trash-bin-trash', 'alt-arrow-down', 'alt-arrow-right', 'arrow-up', 'arrow-down', 'arrow-left', 'arrow-right', 'panel-right',
    'align-left', 'align-horizontal-center', 'align-right', 'palette', 'checklist-minimalistic', 'letter', 'link', 'phone', 'text-square', 'calculator', 'calendar',
    'list-down', 'record-circle', 'checklist', 'check-square', 'shield-check', 'eye-closed', 'inbox', 'download-minimalistic', 'upload-minimalistic', 'filter',
    'copy', 'pen', 'close-circle', 'sort-vertical', 'alt-arrow-up', 'login-2', 'posts-carousel-horizontal', 'card', 'text-selection', 'database', 'list-arrow-down',
    'link-round', 'hamburger-menu', 'history', 'eye', 'magnifier', 'check-circle', 'restart', 'pen-new-square', 'folder-with-files', 'user', 'users-group-rounded',
    'clock-circle', 'danger-triangle', 'info-circle', 'heart', 'flag', 'pin', 'lightbulb', 'bolt', 'global', 'map', 'crown', 'gift', 'rocket', 'menu-dots', 'cursor', 'add-square',
    'sun', 'moon', 'logout-3', 'monitor-smartphone', 'user-circle', 'shield-keyhole',
]);

export const HOT_ICON_NAMES: readonly string[] = Object.freeze([...new Set([...SITE_ICON_NAMES, ...DASHBOARD_ICON_NAMES])].sort());
const HOT_ICON_SET: ReadonlySet<string> = new Set(HOT_ICON_NAMES);

export const ICON_NAME_SET: ReadonlySet<string> = new Set(ICON_CATEGORIES.flatMap(category => category.names));
const CATEGORY_OF: ReadonlyMap<string, string> = new Map(ICON_CATEGORIES.flatMap(category => category.names.map((name): [string, string] => [name, category.id])));

/** Saved content can have the old name of an icon that Solar renamed. */
function currentName(name: string): string {
    return Object.hasOwn(ICON_ALIASES, name) ? ICON_ALIASES[name]! : name;
}

export function isIconName(value: unknown): value is string {
    return typeof value === 'string' && ICON_NAME_SET.has(currentName(value));
}

export function iconCategoryOf(name: string): string | undefined {
    return CATEGORY_OF.get(currentName(name));
}

export const ICON_SPRITE_GROUPS: readonly string[] = Object.freeze(['hot', ...ICON_CATEGORIES.map(category => category.id)]);

export function iconSpriteNames(group: string): readonly string[] | undefined {
    if (group === 'hot') return HOT_ICON_NAMES;
    return ICON_CATEGORIES.find(category => category.id === group)?.names;
}

export function iconSpriteGroup(name: string): string | undefined {
    const current = currentName(name);
    return HOT_ICON_SET.has(current) ? 'hot' : CATEGORY_OF.get(current);
}

function fingerprint(text: string): string {
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}

/** Files under `/assets/` are cached for a year, so a changed list needs a new file name. */
export const ICON_SPRITE_VERSION = `${ICON_SET_VERSION.replace(/[^a-zA-Z0-9]+/g, '')}${fingerprint(`${ICON_SET_VERSION}\n${HOT_ICON_NAMES.join(',')}`)}`;

export function iconSpriteUrl(style: IconStyleName, group: string): string {
    return `/assets/icons/${style}/${group}.${ICON_SPRITE_VERSION}.svg`;
}

export function iconHref(name: string, style: IconStyleName = DEFAULT_ICON_STYLE): string | undefined {
    const group = iconSpriteGroup(name);
    return group ? `${iconSpriteUrl(style, group)}#${currentName(name)}` : undefined;
}
