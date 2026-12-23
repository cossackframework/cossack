import { safeLinkUrl } from './richtext';
import type { FieldView, RenderedBlock } from './theme';

export type MenuItemKind = 'link' | 'entry' | 'archive' | 'term' | 'heading';

export interface MenuItem {
    readonly id: string;
    readonly kind: MenuItemKind;
    readonly label: string;
    readonly url?: string;
    readonly collection?: string;
    readonly entry?: string;
    readonly taxonomy?: string;
    readonly term?: string;
    readonly description?: string;
    readonly panel?: string;
    readonly newTab?: boolean;
    readonly className?: string;
    readonly attributes?: { readonly [name: string]: string };
    readonly meta?: { readonly [field: string]: unknown };
    readonly children: readonly MenuItem[];
}

export interface MenuShape {
    readonly id: string;
    readonly name: string;
    readonly items: readonly MenuItem[];
    readonly revision: number;
    readonly createdAt: number;
    readonly updatedAt: number;
}

export interface ResolvedMenuItem {
    readonly id: string;
    readonly label: string;
    readonly url: string | null;
    readonly newTab: boolean;
    readonly kind: MenuItemKind;
    readonly description: string;
    readonly className: string;
    readonly attributes: { readonly [name: string]: string };
    readonly meta: { readonly [field: string]: unknown };
    readonly panel: string | null;
    readonly children: readonly ResolvedMenuItem[];
}

export interface MenuItemView {
    readonly id: string;
    readonly label: string;
    readonly url: string | null;
    readonly newTab: boolean;
    readonly kind: MenuItemKind;
    readonly description: string;
    readonly className: string;
    readonly attributes: { readonly [name: string]: string };
    readonly fields: { readonly [name: string]: FieldView };
    readonly panel: readonly RenderedBlock[] | null;
    readonly children: readonly MenuItemView[];
}

export const MENU_LIMITS = Object.freeze({ items: 300, depth: 5, label: 120, description: 300, name: 80, className: 200, attributes: 10, attributeValue: 500 });
export const MENU_ATTRIBUTE = /^(?!on)[a-z][a-z0-9-]{0,60}$/;
const FIXED_ATTRIBUTES = new Set(['href', 'class', 'target', 'style', 'srcdoc']);
export const MENU_LOCATION = /^[a-z][a-z0-9-]{0,31}$/;

const ITEM_ID = /^[A-Za-z0-9_-]{1,40}$/;
const NAME = /^[a-z][a-z0-9_]*$/;
const RECORD_ID = /^[A-Za-z0-9_-]{1,80}$/;
const KINDS = new Set(['link', 'entry', 'archive', 'term', 'heading']);

export function menuProblems(items: unknown): string[] {
    const problems: string[] = [];
    if (!Array.isArray(items)) return ['Menu items must be a list.'];
    const ids = new Set<string>();
    let count = 0;
    const visit = (list: readonly unknown[], depth: number) => {
        for (const value of list) {
            count++;
            const item = value as Partial<MenuItem> | null;
            const at = `Item ${typeof item?.label === 'string' && item.label ? `“${item.label.slice(0, 40)}”` : count}`;
            if (!item || typeof item !== 'object' || Array.isArray(item)) { problems.push(`Item ${count} must be an object.`); continue; }
            if (typeof item.id !== 'string' || !ITEM_ID.test(item.id) || ids.has(item.id)) problems.push(`${at} needs a distinct ID.`);
            else ids.add(item.id);
            if (!KINDS.has(item.kind as string)) problems.push(`${at}: the kind is link, entry, archive, term or heading.`);
            if (typeof item.label !== 'string' || [...item.label].length > MENU_LIMITS.label) problems.push(`${at}: labels are at most ${MENU_LIMITS.label} characters.`);
            else if ((item.kind === 'link' || item.kind === 'heading') && !item.label.trim()) problems.push(`${at}: ${item.kind === 'link' ? 'custom links' : 'headings'} need a label.`);
            if (item.kind === 'link' && !safeLinkUrl(item.url)) problems.push(`${at}: the URL must start with https://, http://, /, #, mailto: or tel:.`);
            if ((item.kind === 'entry' || item.kind === 'archive') && (typeof item.collection !== 'string' || !NAME.test(item.collection))) problems.push(`${at} needs a collection.`);
            if (item.kind === 'entry' && (typeof item.entry !== 'string' || !RECORD_ID.test(item.entry))) problems.push(`${at} needs an entry.`);
            if (item.kind === 'term' && (typeof item.taxonomy !== 'string' || !/^[a-z][a-zA-Z0-9]{0,40}$/.test(item.taxonomy) || typeof item.term !== 'string' || !RECORD_ID.test(item.term))) problems.push(`${at} needs a term.`);
            if (item.description !== undefined && (typeof item.description !== 'string' || [...item.description].length > MENU_LIMITS.description)) problems.push(`${at}: descriptions are at most ${MENU_LIMITS.description} characters.`);
            if (item.panel !== undefined && item.panel !== '' && (typeof item.panel !== 'string' || !RECORD_ID.test(item.panel))) problems.push(`${at}: the panel is a pattern's ID.`);
            if (item.newTab !== undefined && typeof item.newTab !== 'boolean') problems.push(`${at}: newTab is true or false.`);
            if (item.className !== undefined && (typeof item.className !== 'string' || item.className.length > MENU_LIMITS.className)) problems.push(`${at}: class names are at most ${MENU_LIMITS.className} characters.`);
            if (item.attributes !== undefined) {
                const entries = item.attributes && typeof item.attributes === 'object' && !Array.isArray(item.attributes) ? Object.entries(item.attributes) : null;
                if (!entries) problems.push(`${at}: attributes map names to values.`);
                else if (entries.length > MENU_LIMITS.attributes) problems.push(`${at}: at most ${MENU_LIMITS.attributes} attributes.`);
                else for (const [name, value] of entries) {
                    if (!MENU_ATTRIBUTE.test(name) || FIXED_ATTRIBUTES.has(name)) problems.push(`${at}: ${name} is not an attribute an item can set.`);
                    if (typeof value !== 'string' || value.length > MENU_LIMITS.attributeValue) problems.push(`${at}: the value of ${name} is at most ${MENU_LIMITS.attributeValue} characters.`);
                }
            }
            if (item.meta !== undefined && (item.meta === null || typeof item.meta !== 'object' || Array.isArray(item.meta))) problems.push(`${at}: meta is an object of fields.`);
            if (!Array.isArray(item.children)) { problems.push(`${at}: children must be a list.`); continue; }
            if (item.children.length && depth + 1 >= MENU_LIMITS.depth) problems.push(`${at}: menus nest at most ${MENU_LIMITS.depth} levels deep.`);
            else visit(item.children, depth + 1);
        }
    };
    visit(items, 0);
    if (count > MENU_LIMITS.items) problems.push(`A menu holds at most ${MENU_LIMITS.items} items.`);
    return problems;
}

export function normalizeMenu(items: readonly MenuItem[]): MenuItem[] {
    return items.map(item => Object.freeze({
        id: item.id, kind: item.kind, label: item.label.trim(),
        ...(item.kind === 'link' ? { url: item.url } : {}),
        ...(item.kind === 'entry' || item.kind === 'archive' ? { collection: item.collection } : {}),
        ...(item.kind === 'entry' ? { entry: item.entry } : {}),
        ...(item.kind === 'term' ? { taxonomy: item.taxonomy, term: item.term } : {}),
        ...(item.description?.trim() ? { description: item.description.trim() } : {}),
        ...(item.panel ? { panel: item.panel } : {}),
        ...(item.newTab && item.kind !== 'heading' ? { newTab: true } : {}),
        ...(item.className?.trim() ? { className: item.className.trim().split(/\s+/).join(' ') } : {}),
        ...(item.attributes && Object.keys(item.attributes).length ? { attributes: Object.freeze(Object.fromEntries(Object.entries(item.attributes).map(([name, value]) => [name, value.trim()]))) } : {}),
        ...(item.meta && Object.keys(item.meta).length ? { meta: Object.freeze({ ...item.meta }) } : {}),
        children: Object.freeze(normalizeMenu(item.children)),
    }));
}

export function menuSize(items: readonly MenuItem[]): number {
    return items.reduce((total, item) => total + 1 + menuSize(item.children), 0);
}

export function menuItemId(): string {
    return crypto.randomUUID().replaceAll('-', '').slice(0, 12);
}

// The editor shows the tree as rows. A row's parent is the nearest shallower row above it.

export type MenuRow = Omit<MenuItem, 'children'> & { readonly depth: number };

export function flattenMenu(items: readonly MenuItem[], depth = 0): MenuRow[] {
    return items.flatMap(({ children, ...item }) => [{ ...item, depth }, ...flattenMenu(children, depth + 1)]);
}

export function buildMenu(rows: readonly MenuRow[]): MenuItem[] {
    const root: MenuItem[] = [];
    const stack: { depth: number; children: MenuItem[] }[] = [{ depth: -1, children: root }];
    for (const { depth, ...item } of rows) {
        while (stack.length > 1 && stack.at(-1)!.depth >= depth) stack.pop();
        const children: MenuItem[] = [];
        stack.at(-1)!.children.push({ ...item, children });
        stack.push({ depth, children });
    }
    return root;
}

export function subtreeEnd(rows: readonly MenuRow[], index: number): number {
    const depth = rows[index]!.depth;
    let end = index + 1;
    while (end < rows.length && rows[end]!.depth > depth) end++;
    return end;
}

function subtreeHeight(rows: readonly MenuRow[], index: number): number {
    const end = subtreeEnd(rows, index);
    let height = 0;
    for (let row = index; row < end; row++) height = Math.max(height, rows[row]!.depth - rows[index]!.depth);
    return height;
}

/** `to` counts rows without the moved subtree. `max < min` means it does not fit. */
export function dropDepths(rows: readonly MenuRow[], from: number, to: number): { min: number; max: number } {
    const end = subtreeEnd(rows, from);
    const rest = [...rows.slice(0, from), ...rows.slice(end)];
    const above = rest[to - 1];
    const below = rest[to];
    const max = Math.min(above ? above.depth + 1 : 0, MENU_LIMITS.depth - 1 - subtreeHeight(rows, from));
    return { min: below ? below.depth : 0, max };
}

export function moveRows(rows: readonly MenuRow[], from: number, to: number, depth: number): MenuRow[] {
    if (from < 0 || from >= rows.length) return [...rows];
    const end = subtreeEnd(rows, from);
    const moving = rows.slice(from, end);
    const rest = [...rows.slice(0, from), ...rows.slice(end)];
    const position = Math.min(Math.max(to, 0), rest.length);
    const { min, max } = dropDepths(rows, from, position);
    if (max < min) return [...rows];
    const target = Math.min(Math.max(depth, min), max);
    const shift = target - moving[0]!.depth;
    return [...rest.slice(0, position), ...moving.map(row => ({ ...row, depth: row.depth + shift })), ...rest.slice(position)];
}

export type MenuMove = 'up' | 'down' | 'in' | 'out';

export function allowedMoves(rows: readonly MenuRow[], index: number): Set<MenuMove> {
    const moves = new Set<MenuMove>();
    for (const move of ['up', 'down', 'in', 'out'] as const) if (shiftRows(rows, index, move) !== rows) moves.add(move);
    return moves;
}

export function shiftRows(rows: readonly MenuRow[], index: number, move: MenuMove): readonly MenuRow[] {
    const row = rows[index];
    if (!row) return rows;
    const end = subtreeEnd(rows, index);
    const previousSibling = (() => {
        for (let other = index - 1; other >= 0; other--) {
            if (rows[other]!.depth < row.depth) return -1;
            if (rows[other]!.depth === row.depth) return other;
        }
        return -1;
    })();
    const changed = (next: MenuRow[]) => next.every((entry, position) => entry.id === rows[position]?.id && entry.depth === rows[position]?.depth) ? rows : next;
    switch (move) {
        case 'up': return previousSibling < 0 ? rows : changed(moveRows(rows, index, previousSibling, row.depth));
        case 'down': {
            const next = rows[end];
            if (!next || next.depth !== row.depth) return rows;
            return changed(moveRows(rows, index, subtreeEnd(rows, end) - (end - index), row.depth));
        }
        case 'in': return previousSibling < 0 ? rows : changed(moveRows(rows, index, index, row.depth + 1));
        case 'out': {
            if (row.depth === 0) return rows;
            let parent = index - 1;
            while (parent >= 0 && rows[parent]!.depth >= row.depth) parent--;
            const parentEnd = subtreeEnd(rows, parent);
            return changed(moveRows(rows, index, parentEnd - (end - index), row.depth - 1));
        }
    }
}
