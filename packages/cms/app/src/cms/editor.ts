import { slugify, type BlockCondition, type BlockStyle, type FieldDeclaration, type ThemePresets } from '@cossackframework/cms';
import { fieldPlacement, validateValue, type BlockCategory, type Breakpoint, type FieldKind, type ChoiceSource, type StyleProperty } from '@cossackframework/cms/internal';
import { conditionInput } from './condition-control';

export interface EditorField {
    name: string;
    label: string;
    kind: FieldKind;
    required: boolean;
    nullable: boolean;
    description: string;
    shared: boolean;
    placement: 'main' | 'sidebar';
    format: 'plain' | 'markdown' | 'code';
    language: string;
    choices: { value: string; label: string }[];
    multiple: boolean;
    minItems: number | null;
    maxItems: number | null;
    addLabel: string;
    media: boolean;
    icon: boolean;
    brand: boolean;
    kinds: string[];
    choicesFrom: ChoiceSource | '';
    target: string;
    blocks: string[];
    form: boolean;
    min: number | null;
    max: number | null;
    defaultValue: unknown;
    fields: EditorField[];
}

/** Text that a person types into a plain input. Pickers also store strings, and those must not merge. */
export function isTypedText(field: EditorField | undefined): boolean {
    return !!field && (field.kind === 'string' || field.kind === 'text') && !field.multiple && !field.media && !field.icon && !field.brand && !field.choicesFrom
        && !['slug', 'status', 'locale', 'template'].includes(field.name);
}

export interface TermOption { id: string; name: string; depth: number }

export interface EditorTaxonomy {
    name: string;
    label: string;
    singular: string;
    hierarchical: boolean;
    terms: TermOption[];
}

export interface BlockOption {
    name: string;
    label: string;
    description: string;
    icon: string;
    category: BlockCategory;
    fields: EditorField[];
    body?: string;
    children: { allowed: string[]; max: number | null } | null;
    parent: string[];
    supports: StyleProperty[];
    input: boolean;
    field: string;
    keywords: string[];
    common: boolean;
    variations: BlockVariationOption[];
}

export interface BlockVariationOption { name: string; label: string; description: string; icon: string; keywords: string[]; data: Record<string, unknown> }

export interface EditorGroup {
    id: string;
    title: string;
    description: string;
    placement: 'main' | 'sidebar';
    blocks: EditorBlock[];
}

export interface EditorBlock {
    _id: string;
    type: string;
    data: Record<string, unknown>;
    layout?: { hide?: Breakpoint[]; anchor?: string; className?: string; nosnippet?: boolean };
    style?: BlockStyle;
    when?: BlockCondition;
    children?: EditorBlock[];
}

export interface EditorLayoutTab {
    id: string;
    label: string;
    icon: string;
    blocks: EditorBlock[];
}

export interface EditorView {
    resource: string;
    route: string;
    label: string;
    singular: string;
    titleField: string;
    titleRequired: boolean;
    slug: boolean;
    publishable: boolean;
    hierarchical: boolean;
    path: string | null;
    fields: EditorField[];
    restricted: string[];
    taxonomies: EditorTaxonomy[];
    blocks: BlockOption[];
    presets: Required<ThemePresets>;
    template: EditorBlock[];
    templateLock?: 'all' | 'insert';
    groups: EditorGroup[];
    layout: { tabs: EditorLayoutTab[]; sidebar: EditorBlock[] };
    collections: { name: string; label: string }[];
    sources: SourceChoices;
}

export interface SourceChoice { value: string; label: string }
export type SourceChoices = Record<ChoiceSource, SourceChoice[]>;

export type EditorValues = Record<string, unknown>;

export function editorFields(fields: { readonly [name: string]: FieldDeclaration }, special: readonly string[]): EditorField[] {
    return Object.entries(fields).filter(([name]) => !special.includes(name)).map(([name, declaration]) => editorField(name, declaration));
}

export function editorField(name: string, declaration: FieldDeclaration & { choices?: { readonly [value: string]: string } }): EditorField {
    return {
        name, label: declaration.label ?? name, kind: declaration.kind, required: declaration.required === true, nullable: declaration.nullable === true,
        description: declaration.description ?? '', shared: declaration.translatable === false, placement: fieldPlacement(declaration),
        format: declaration.format ?? 'plain', language: declaration.language ?? '',
        choices: (declaration.values ?? []).map(value => ({ value, label: declaration.choices?.[value] ?? value })),
        multiple: declaration.multiple === true, minItems: declaration.minItems ?? null, maxItems: declaration.maxItems ?? null, addLabel: declaration.addLabel ?? '',
        media: declaration.media === true, icon: declaration.icon === true, brand: declaration.brand === true, kinds: [...(declaration.kinds ?? [])], choicesFrom: declaration.choicesFrom ?? '', target: declaration.target ?? '', blocks: [...(declaration.blocks ?? [])], form: declaration.form === true,
        min: declaration.min ?? null, max: declaration.max ?? null, defaultValue: declaration.default ?? null,
        fields: Object.entries(declaration.fields ?? {}).map(([sub, nested]) => editorField(sub, nested)),
    };
}

export function controlValue(field: EditorField, value: unknown): unknown {
    if (field.multiple) return (Array.isArray(value) ? value : []).map(item => controlValue({ ...field, multiple: false }, item));
    if (field.kind === 'rows') {
        return (Array.isArray(value) ? value : []).map(row => {
            const object = row && typeof row === 'object' ? row as Record<string, unknown> : {};
            return { _id: typeof object._id === 'string' ? object._id : '', ...Object.fromEntries(field.fields.map(sub => [sub.name, controlValue(sub, object[sub.name])])) };
        });
    }
    if (field.fields.length) {
        const object = value && typeof value === 'object' ? value as Record<string, unknown> : {};
        return Object.fromEntries(field.fields.map(sub => [sub.name, controlValue(sub, object[sub.name])]));
    }
    if (value === null || value === undefined) {
        if (field.kind === 'boolean') return false;
        if (field.kind === 'blocks') return [];
        if (field.kind === 'richtext') return null;
        return '';
    }
    switch (field.kind) {
        case 'datetime': return new Date(value as number).toISOString().slice(0, 16);
        case 'json': return JSON.stringify(value, null, 2);
        case 'integer': case 'number': return String(value);
        case 'blocks': case 'richtext': return value;
        default: return value;
    }
}

function declarationOf(field: EditorField): FieldDeclaration {
    return {
        kind: field.kind, required: field.required, nullable: field.nullable,
        ...(field.min !== null ? { min: field.min } : {}), ...(field.max !== null ? { max: field.max } : {}),
        ...(field.choices.length ? { values: field.choices.map(choice => choice.value) } : {}),
        ...(field.multiple ? { multiple: true, ...(field.minItems !== null ? { minItems: field.minItems } : {}), ...(field.maxItems !== null ? { maxItems: field.maxItems } : {}) } : {}),
        ...(field.fields.length ? { fields: Object.fromEntries(field.fields.map(sub => [sub.name, declarationOf(sub)])) } : {}),
    };
}

/** Empty optional controls clear nullable fields and leave other fields unchanged. */
export function editorInput(fields: readonly EditorField[], values: EditorValues, blocks: readonly BlockOption[] = []): { input: Record<string, unknown>; errors: Record<string, string> } {
    const input: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    for (const field of fields) {
        if (!(field.name in values)) continue;
        const converted = convert(field, values[field.name], blocks);
        if ('error' in converted) errors[field.name] = converted.error;
        else if (converted.value !== undefined) input[field.name] = converted.value;
    }
    return { input, errors };
}

function convert(field: EditorField, raw: unknown, blocks: readonly BlockOption[]): { value: unknown } | { error: string } {
    if (field.multiple) {
        const items: unknown[] = [];
        for (const [index, entry] of (Array.isArray(raw) ? raw : []).entries()) {
            const converted = convert({ ...field, multiple: false, nullable: true }, entry, blocks);
            if ('error' in converted) return { error: `${__('item')} ${index + 1} ${converted.error}` };
            if (converted.value !== undefined && converted.value !== null && converted.value !== '') items.push(converted.value);
        }
        return { value: items };
    }
    if (field.kind === 'rows') {
        const rows: Record<string, unknown>[] = [];
        for (const [index, row] of (Array.isArray(raw) ? raw : []).entries()) {
            const source = row && typeof row === 'object' ? row as Record<string, unknown> : {};
            const converted: Record<string, unknown> = typeof source._id === 'string' && source._id ? { _id: source._id } : {};
            for (const sub of field.fields) {
                const value = convert(sub, source[sub.name], blocks);
                if ('error' in value) return { error: `${__('row')} ${index + 1}: ${sub.label} ${value.error}` };
                if (value.value !== undefined && value.value !== null && value.value !== '' && value.value !== false) converted[sub.name] = value.value;
            }
            rows.push(converted);
        }
        return { value: rows };
    }
    if (field.fields.length) {
        const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
        const group: Record<string, unknown> = {};
        for (const sub of field.fields) {
            const converted = convert(sub, source[sub.name], blocks);
            if ('error' in converted) return { error: `${sub.label} ${converted.error}` };
            if (converted.value !== undefined && converted.value !== null && converted.value !== '' && converted.value !== false) group[sub.name] = converted.value;
        }
        return { value: Object.keys(group).length ? group : field.nullable ? null : {} };
    }
    if (field.kind === 'boolean') return { value: raw === true || raw === 'true' || raw === 'on' };
    if (field.kind === 'richtext') return { value: raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : field.nullable ? null : undefined };
    if (field.kind === 'blocks') {
        if (!Array.isArray(raw)) return { value: [] };
        const converted = blocksInput(raw as EditorBlock[], new Map(blocks.map(block => [block.name, block])));
        return 'error' in converted ? converted : { value: converted.value };
    }
    const text = typeof raw === 'string' ? (field.kind === 'text' || field.kind === 'json' ? raw : raw.trim()) : raw === undefined || raw === null ? '' : String(raw);
    if (text === '') {
        if (field.nullable) return { value: null };
        if ((field.kind === 'string' || field.kind === 'text') && validateValue(field.name, declarationOf(field), '') === undefined) return { value: '' };
        return { value: undefined };
    }
    switch (field.kind) {
        case 'integer': { const value = Number(text); return Number.isSafeInteger(value) ? { value } : { error: 'must be a whole number.' }; }
        case 'number': { const value = Number(text); return Number.isFinite(value) ? { value } : { error: 'must be a number.' }; }
        case 'datetime': {
            const value = Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(text) ? `${text}Z` : text);
            return Number.isNaN(value) ? { error: 'must be a date and time.' } : { value };
        }
        case 'json': try { return { value: JSON.parse(text) }; } catch { return { error: 'must be valid JSON.' }; }
        default: return { value: text };
    }
}

export function blocksInput(raw: readonly EditorBlock[], types: ReadonlyMap<string, BlockOption>): { value: EditorBlock[] } | { error: string } {
    const converted: EditorBlock[] = [];
    for (const block of raw) {
        const data: Record<string, unknown> = {};
        for (const entry of types.get(block.type)?.fields ?? []) {
            const value = convert(entry, block.data?.[entry.name], []);
            if ('error' in value) return { error: `${entry.label} ${value.error}` };
            if (value.value !== undefined && value.value !== null && value.value !== '') data[entry.name] = value.value;
        }
        const layout = blockLayoutInput(block.layout);
        const style = Object.fromEntries(Object.entries(block.style ?? {}).filter(([, value]) => value !== undefined && value !== null && value !== '' && value !== false)) as BlockStyle;
        const children = Array.isArray(block.children) ? blocksInput(block.children, types) : undefined;
        if (children && 'error' in children) return children;
        const when = conditionInput(block.when);
        converted.push({ _id: block._id, type: block.type, data, ...(layout ? { layout } : {}), ...(Object.keys(style).length ? { style } : {}), ...(when ? { when } : {}), ...(children ? { children: children.value } : {}) });
    }
    return { value: converted };
}

function blockLayoutInput(layout: EditorBlock['layout']): EditorBlock['layout'] | undefined {
    const hide = layout?.hide?.filter(Boolean) ?? [];
    const anchor = layout?.anchor?.trim() ?? '';
    const className = layout?.className?.trim() ?? '';
    const result = { ...(hide.length ? { hide } : {}), ...(anchor ? { anchor } : {}), ...(className ? { className } : {}) };
    return Object.keys(result).length ? result : undefined;
}

export function suggestedSlug(title: string): string {
    return slugify(title) || '';
}

export { entryUrl } from '@cossackframework/cms';

export function blockDefaults(block: BlockOption): Record<string, unknown> {
    return Object.fromEntries(block.fields.map(field => [field.name, controlValue(field, field.defaultValue)]));
}

export function newBlock(type: string, options: readonly BlockOption[], id: () => string, variation?: string): EditorBlock | null {
    const option = options.find(entry => entry.name === type);
    if (!option) return null;
    const preset = variation ? option.variations.find(entry => entry.name === variation)?.data ?? {} : {};
    const block: EditorBlock = { _id: id(), type, data: { ...blockDefaults(option), ...preset }, ...(option.children ? { children: [] } : {}) };
    if (type === 'core/columns') block.children = [1, 2].flatMap(() => newBlock('core/column', options, id) ?? []);
    const seed = (child: string, labels: readonly string[], field: string) => labels.flatMap(label => { const item = newBlock(child, options, id); return item ? [{ ...item, data: { ...item.data, [field]: label } }] : []; });
    if (type === 'core/tabs') block.children = seed('core/tab', ['Tab 1', 'Tab 2'], 'label');
    if (type === 'core/accordion') block.children = seed('core/accordion-item', ['Section 1', 'Section 2'], 'label');
    if (type === 'core/icon-list') block.children = seed('core/icon-item', ['First point', 'Second point', 'Third point'], 'text');
    return block;
}

export function contentField(view: Pick<EditorView, 'fields'>): string | null {
    return view.fields.find(field => field.kind === 'blocks' && !field.form)?.name ?? null;
}

export function editorBlocks(blocks: readonly EditorBlock[], options: readonly BlockOption[]): EditorBlock[] {
    return blocks.map(block => {
        const option = options.find(entry => entry.name === block.type);
        return {
            ...block, data: option ? Object.fromEntries(option.fields.map(field => [field.name, controlValue(field, block.data[field.name])])) : { ...block.data },
            ...(block.children ? { children: editorBlocks(block.children, options) } : {}),
        };
    });
}
