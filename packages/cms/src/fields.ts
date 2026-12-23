import { richTextProblem } from './richtext';
import { ICON_NAME_SET } from './icons';

export type FieldKind =
    | 'string' | 'text' | 'enum' | 'integer' | 'bigint' | 'number' | 'boolean'
    | 'datetime' | 'reference' | 'json' | 'vector' | 'blocks' | 'richtext' | 'rows';

export type ListItemKind = 'string' | 'integer' | 'number';

export const MULTIPLE_KINDS: ReadonlySet<FieldKind> = new Set<FieldKind>(['string', 'text', 'enum', 'integer', 'number', 'datetime', 'reference', 'json', 'richtext']);
export const ITEM_LIMITS = Object.freeze({ max: 1000, media: 200 });

export interface FieldDeclaration {
    readonly kind: FieldKind;
    /** Existing records need a backfill step before a field becomes required. */
    readonly required?: boolean;
    readonly nullable?: boolean;
    readonly default?: string | number | boolean | null | readonly (string | number | boolean)[];
    readonly label?: string;
    readonly description?: string;
    /** Maximum characters for text, value for numbers, or rows. Applies to each item of a multiple field. */
    readonly max?: number;
    /** Minimum characters for text, value for numbers, or rows. Applies to each item of a multiple field. */
    readonly min?: number;
    /** Stores an array of values. A required field needs at least one item. */
    readonly multiple?: boolean;
    readonly minItems?: number;
    /** The default is 1000, or 200 for media and references. */
    readonly maxItems?: number;
    readonly addLabel?: string;
    readonly values?: readonly string[];
    readonly choices?: { readonly [value: string]: string };
    readonly pattern?: string;
    readonly target?: string;
    readonly dimensions?: number;
    readonly search?: boolean;
    readonly unique?: boolean;
    /** The value is unique among records with the same values in these fields. */
    readonly uniqueBy?: readonly string[];
    /** `false` shares one value between an entry and its translations. */
    readonly translatable?: boolean;
    readonly index?: boolean;
    readonly access?: { readonly read?: string; readonly write?: string };
    readonly slugFrom?: string;
    readonly taxonomy?: string;
    readonly media?: boolean;
    readonly kinds?: readonly FieldMediaKind[];
    readonly choicesFrom?: ChoiceSource;
    readonly icon?: boolean;
    readonly brand?: boolean;
    readonly blocks?: readonly string[];
    readonly form?: boolean;
    readonly placement?: 'main' | 'sidebar';
    readonly format?: 'plain' | 'markdown' | 'code';
    readonly language?: string;
    readonly fields?: { readonly [name: string]: FieldDeclaration };
}


export const ROW_ID = /^[A-Za-z0-9_-]{1,40}$/;
export const ROW_LIMITS = Object.freeze({ default: 200, max: 1000, depth: 8 });

type Options = Omit<FieldDeclaration, 'kind'>;

export const field = {
    string: (options: Options = {}): FieldDeclaration => ({ kind: 'string', max: 255, ...options }),
    text: (options: Options = {}): FieldDeclaration => ({ kind: 'text', max: 100_000, ...options }),
    enum: (values: readonly string[], options: Options = {}): FieldDeclaration => ({ kind: 'enum', values: [...values], ...options }),
    integer: (options: Options = {}): FieldDeclaration => ({ kind: 'integer', ...options }),
    bigint: (options: Omit<Options, 'default' | 'min' | 'max'> = {}): FieldDeclaration => ({ kind: 'bigint', ...options }),
    number: (options: Options = {}): FieldDeclaration => ({ kind: 'number', ...options }),
    boolean: (options: Options = {}): FieldDeclaration => ({ kind: 'boolean', ...options }),
    /** Unix milliseconds. */
    datetime: (options: Options = {}): FieldDeclaration => ({ kind: 'datetime', ...options }),
    reference: (target: string, options: Options = {}): FieldDeclaration => ({ kind: 'reference', target, ...options }),
    json: (options: Omit<Options, 'default'> = {}): FieldDeclaration => ({ kind: 'json', ...options }),
    list: (items: ListItemKind, options: Options = {}): FieldDeclaration => ({ kind: items, multiple: true, ...options }),
    vector: (dimensions: number, options: Omit<Options, 'default'> = {}): FieldDeclaration => ({ kind: 'vector', dimensions, ...options }),
    slug: (from: string, options: Options = {}): FieldDeclaration => ({ kind: 'string', max: 200, pattern: SLUG_PATTERN, unique: true, slugFrom: from, ...options }),
    terms: (taxonomy: string, options: Omit<Options, 'default'> = {}): FieldDeclaration => ({ kind: 'string', multiple: true, taxonomy, index: true, ...options }),
    media: (options: Options = {}): FieldDeclaration => ({ kind: 'string', max: 80, media: true, nullable: true, ...options }),
    icon: (options: Options = {}): FieldDeclaration => ({ kind: 'string', max: 60, pattern: '(?:[a-z0-9]+(?:-[a-z0-9]+)*)?', icon: true, ...options }),
    gallery: (options: Options = {}): FieldDeclaration => ({ kind: 'string', max: 80, media: true, multiple: true, ...options }),
    blocks: (options: Omit<Options, 'default'> = {}): FieldDeclaration => ({ kind: 'blocks', ...options }),
    richText: (options: Omit<Options, 'default'> = {}): FieldDeclaration => ({ kind: 'richtext', ...options }),
    group: (fields: { readonly [name: string]: FieldDeclaration }, options: Omit<Options, 'default' | 'fields'> = {}): FieldDeclaration => ({ kind: 'json', fields, nullable: true, ...options }),
    rows: (fields: { readonly [name: string]: FieldDeclaration }, options: Omit<Options, 'default' | 'fields'> = {}): FieldDeclaration => ({ kind: 'rows', fields, ...options }),
};

const GROUP_KINDS = new Set<FieldKind>(['string', 'text', 'enum', 'integer', 'number', 'boolean', 'datetime']);
const ROW_KINDS = new Set<FieldKind>(['string', 'text', 'enum', 'integer', 'number', 'boolean', 'datetime', 'reference', 'json', 'rows']);

export const SLUG_PATTERN = '[a-z0-9]+(?:-[a-z0-9]+)*';

export function slugify(text: string, max = 200): string {
    const ascii = String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').replace(/ß/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[øØ]/g, 'o');
    const slug = ascii.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return slug.length <= max ? slug : slug.slice(0, max).replace(/-+[^-]*$/, '') || slug.slice(0, max);
}

export const FIELD_NAME = /^[a-z][a-zA-Z0-9]{0,62}$/;
export const TAXONOMY_NAME = /^[a-z][a-zA-Z0-9]{0,40}$/;
export const FIELD_MEDIA_KINDS = Object.freeze(['image', 'video', 'audio', 'document', 'archive'] as const);
export type FieldMediaKind = typeof FIELD_MEDIA_KINDS[number];
export const CHOICE_SOURCES = Object.freeze(['forms', 'collections', 'terms', 'locations', 'authors', 'roles'] as const);
export type ChoiceSource = typeof CHOICE_SOURCES[number];
const ENUM_VALUE = /^[A-Za-z0-9_.-]{1,64}$/;
const MAX_SAFE = Number.MAX_SAFE_INTEGER;

export function fieldProblems(name: string, declaration: FieldDeclaration, depth = 0): string[] {
    const problems: string[] = [];
    const at = `field ${name}`;
    if (!FIELD_NAME.test(name)) problems.push(`${at}: names start with a lowercase letter and use letters and digits only.`);
    const kinds: FieldKind[] = ['string', 'text', 'enum', 'integer', 'bigint', 'number', 'boolean', 'datetime', 'reference', 'json', 'vector', 'blocks', 'richtext', 'rows'];
    if (!kinds.includes(declaration.kind)) return [...problems, `${at}: unknown kind ${String(declaration.kind)}.`];
    const { kind } = declaration;
    const multiple = declaration.multiple === true;
    if (declaration.multiple !== undefined && (typeof declaration.multiple !== 'boolean' || (multiple && !MULTIPLE_KINDS.has(kind)))) problems.push(`${at}: multiple is true or false and applies to strings, text, choices, numbers, times, references, JSON and rich text.`);
    const mostItems = declaration.media || kind === 'reference' ? ITEM_LIMITS.media : ITEM_LIMITS.max;
    if (declaration.maxItems !== undefined && (!multiple || !Number.isSafeInteger(declaration.maxItems) || declaration.maxItems < 1 || declaration.maxItems > mostItems)) problems.push(`${at}: maxItems applies to multiple fields and is 1-${mostItems}.`);
    if (declaration.minItems !== undefined && (!multiple || !Number.isSafeInteger(declaration.minItems) || declaration.minItems < 0 || declaration.minItems > (declaration.maxItems ?? mostItems))) problems.push(`${at}: minItems applies to multiple fields and is 0 to maxItems.`);
    if (declaration.addLabel !== undefined && (!multiple || typeof declaration.addLabel !== 'string' || declaration.addLabel.length > 60)) problems.push(`${at}: addLabel applies to multiple fields and is at most 60 characters.`);
    if (declaration.max !== undefined) {
        if (kind === 'number') {
            if (!Number.isFinite(declaration.max)) problems.push(`${at}: max must be a finite number.`);
        } else if (kind === 'integer' || kind === 'datetime') {
            if (!Number.isSafeInteger(declaration.max)) problems.push(`${at}: max must be a safe integer.`);
        } else if (!Number.isSafeInteger(declaration.max) || declaration.max < 1) problems.push(`${at}: max must be a positive integer.`);
    }
    if (declaration.min !== undefined && !Number.isFinite(declaration.min)) problems.push(`${at}: min must be a finite number.`);
    if (kind === 'enum') {
        if (!declaration.values?.length || declaration.values.some(value => !ENUM_VALUE.test(value)) || new Set(declaration.values).size !== declaration.values.length) {
            problems.push(`${at}: enum values must be 1-64 distinct letters, digits, dots, hyphens or underscores.`);
        }
    }
    if (kind === 'reference' && (typeof declaration.target !== 'string' || !/^[a-z][a-z0-9-]*\/[a-z][a-z0-9_]*$/.test(declaration.target))) problems.push(`${at}: reference target must be a resource ID such as cms/posts.`);
    if (kind === 'vector' && (!Number.isInteger(declaration.dimensions) || declaration.dimensions! < 1 || declaration.dimensions! > 4096)) problems.push(`${at}: vector dimensions must be 1..4096.`);
    if (declaration.pattern !== undefined) {
        if (kind !== 'string') problems.push(`${at}: pattern applies to string fields only.`);
        else try { new RegExp(declaration.pattern, 'u'); } catch { problems.push(`${at}: pattern is not a valid regular expression.`); }
    }
    if (declaration.search && !['string', 'text', 'richtext', 'blocks'].includes(kind)) problems.push(`${at}: only string, text, rich text and blocks fields can be searched.`);
    if (declaration.unique && ['json', 'vector', 'text', 'blocks', 'richtext', 'rows'].includes(kind)) problems.push(`${at}: ${kind} fields cannot be indexed.`);
    else if (declaration.unique && multiple) problems.push(`${at}: multiple fields cannot be unique.`);
    if (declaration.translatable !== undefined && (typeof declaration.translatable !== 'boolean' || (declaration.translatable === false
        && (['text', 'richtext', 'blocks', 'rows', 'vector'].includes(kind) || declaration.slugFrom !== undefined || declaration.unique || (multiple && declaration.search))))) {
        problems.push(`${at}: translatable is true or false; text, rich text, blocks, rows, vectors, slugs and unique fields are always translated.`);
    }
    if (declaration.uniqueBy !== undefined && (!declaration.unique || !Array.isArray(declaration.uniqueBy) || !declaration.uniqueBy.length || declaration.uniqueBy.length > 3 || declaration.uniqueBy.some(other => typeof other !== 'string' || other === name))) problems.push(`${at}: uniqueBy names 1-3 other fields and applies to unique fields.`);
    if (declaration.index && ['json', 'vector', 'text', 'blocks', 'richtext', 'rows'].includes(kind)) problems.push(`${at}: ${kind} fields cannot be indexed.`);
    if (declaration.blocks !== undefined && ((kind !== 'blocks' && kind !== 'richtext') || !Array.isArray(declaration.blocks) || declaration.blocks.some(name => typeof name !== 'string' || !/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/.test(name)))) problems.push(`${at}: blocks lists block type names and applies to blocks and rich text fields.`);
    if (declaration.form !== undefined && (kind !== 'blocks' || typeof declaration.form !== 'boolean')) problems.push(`${at}: form applies to blocks fields and is true or false.`);
    if (declaration.placement !== undefined && !['main', 'sidebar'].includes(declaration.placement)) problems.push(`${at}: placement is main or sidebar.`);
    if (declaration.slugFrom !== undefined && (kind !== 'string' || multiple || typeof declaration.slugFrom !== 'string' || !FIELD_NAME.test(declaration.slugFrom))) problems.push(`${at}: slugFrom applies to single string fields and names another field.`);
    if (declaration.taxonomy !== undefined && (kind !== 'string' || !multiple || !TAXONOMY_NAME.test(declaration.taxonomy))) problems.push(`${at}: taxonomy applies to multiple string fields and names a taxonomy.`);
    if (declaration.media !== undefined && (kind !== 'string' || typeof declaration.media !== 'boolean')) problems.push(`${at}: media applies to string fields.`);
    if (declaration.kinds !== undefined && (!declaration.media || !Array.isArray(declaration.kinds) || !declaration.kinds.length || declaration.kinds.some(entry => !(FIELD_MEDIA_KINDS as readonly string[]).includes(entry)))) problems.push(`${at}: kinds applies to media fields and lists ${FIELD_MEDIA_KINDS.join(', ')}.`);
    if (declaration.choicesFrom !== undefined && (kind !== 'string' || declaration.media || !(CHOICE_SOURCES as readonly string[]).includes(declaration.choicesFrom))) problems.push(`${at}: choicesFrom applies to string fields and is ${CHOICE_SOURCES.join(', ')}.`);
    if (declaration.icon !== undefined && (kind !== 'string' || typeof declaration.icon !== 'boolean' || declaration.media)) problems.push(`${at}: icon applies to string fields.`);
    if (declaration.brand !== undefined && (kind !== 'string' || typeof declaration.brand !== 'boolean' || declaration.media)) problems.push(`${at}: brand applies to string fields.`);
    if (declaration.format !== undefined && (kind !== 'text' || !['plain', 'markdown', 'code'].includes(declaration.format))) problems.push(`${at}: format applies to text fields and is plain, markdown or code.`);
    if (declaration.language !== undefined && (declaration.format !== 'code' || typeof declaration.language !== 'string' || !/^[a-z0-9+#-]{1,40}$/.test(declaration.language))) problems.push(`${at}: language applies to code fields and names a language, such as html.`);
    if (kind === 'rows') {
        const entries = declaration.fields && typeof declaration.fields === 'object' ? Object.entries(declaration.fields) : [];
        if (!entries.length || entries.length > 48) problems.push(`${at}: rows hold 1-48 fields.`);
        if (depth >= ROW_LIMITS.depth) problems.push(`${at}: rows nest at most ${ROW_LIMITS.depth} levels.`);
        if (declaration.max !== undefined && declaration.max > ROW_LIMITS.max) problems.push(`${at}: rows hold at most ${ROW_LIMITS.max} rows.`);
        if (declaration.min !== undefined && (!Number.isSafeInteger(declaration.min) || declaration.min < 0)) problems.push(`${at}: min rows must be a whole number.`);
        for (const [sub, nested] of entries) {
            if (!nested || !ROW_KINDS.has(nested.kind)) { problems.push(`${at}.${sub}: row fields cannot be blocks, rich text, vectors or big integers.`); continue; }
            if (nested.slugFrom) problems.push(`${at}.${sub}: row fields cannot be derived.`);
            problems.push(...fieldProblems(sub, nested, depth + 1).map(problem => problem.replace(/^field /, `${at}.`)));
        }
    } else if (declaration.fields !== undefined) {
        const entries = declaration.fields && typeof declaration.fields === 'object' ? Object.entries(declaration.fields) : [];
        if (kind !== 'json' || !entries.length || entries.length > 16) problems.push(`${at}: fields groups 1-16 subfields in a json field.`);
        for (const [sub, nested] of entries) {
            if (!nested || !GROUP_KINDS.has(nested.kind)) { problems.push(`${at}.${sub}: subfields are strings, text, choices, numbers, booleans or times, single or multiple.`); continue; }
            if (nested.unique || nested.index || nested.search || nested.slugFrom || nested.taxonomy || nested.required || nested.fields) problems.push(`${at}.${sub}: subfields cannot be required, indexed, searched or derived.`);
            problems.push(...fieldProblems(sub, nested).map(problem => problem.replace(/^field /, `${at}.`)));
        }
    }
    if (declaration.default !== undefined) {
        const error = validateValue(name, declaration, declaration.default);
        if (error) problems.push(`${at}: default ${error}`);
    }
    for (const key of ['read', 'write'] as const) {
        const permission = declaration.access?.[key];
        if (permission !== undefined && !/^[a-z][a-z0-9:._*-]{0,127}$/.test(permission)) problems.push(`${at}: access.${key} must be a permission name.`);
    }
    return problems;
}

export function storageType(declaration: FieldDeclaration, references: (target: string) => string): string {
    if (declaration.multiple) return `array<${storageType({ ...declaration, multiple: false }, references)}>`;
    switch (declaration.kind) {
        case 'string': case 'text': case 'enum': return 'string';
        case 'integer': case 'bigint': case 'datetime': return 'integer';
        case 'number': return 'number';
        case 'boolean': return 'boolean';
        case 'reference': return `record<${references(declaration.target!)}>`;
        case 'json': return 'object';
        case 'vector': return `vector<${declaration.dimensions}>`;
        case 'blocks': case 'rows': return 'array<object>';
        case 'richtext': return 'object';
    }
}

export function storageCheck(name: string, declaration: FieldDeclaration): string | undefined {
    const checks: string[] = [];
    if (declaration.multiple) return undefined;
    if ((declaration.kind === 'string' || declaration.kind === 'text') && declaration.max !== undefined) checks.push(`length(${name}) <= ${declaration.max}`);
    if ((declaration.kind === 'string' || declaration.kind === 'text') && declaration.min !== undefined) checks.push(`length(${name}) >= ${Math.trunc(declaration.min)}`);
    if (declaration.kind === 'enum') checks.push(`${name} IN (${declaration.values!.map(value => `'${value}'`).join(', ')})`);
    if ((declaration.kind === 'integer' || declaration.kind === 'datetime')) checks.push(`${name} >= ${declaration.min ?? -MAX_SAFE} AND ${name} <= ${declaration.max ?? MAX_SAFE}`);
    if (declaration.kind === 'number' && declaration.min !== undefined) checks.push(`${name} >= ${declaration.min}`);
    if (declaration.kind === 'number' && declaration.max !== undefined) checks.push(`${name} <= ${declaration.max}`);
    return checks.length ? checks.join(' AND ') : undefined;
}

export function validateValue(name: string, declaration: FieldDeclaration, value: unknown): string | undefined {
    if (value === null) return declaration.nullable ? undefined : 'cannot be null.';
    if (declaration.multiple) {
        const most = declaration.maxItems ?? (declaration.media || declaration.kind === 'reference' ? ITEM_LIMITS.media : ITEM_LIMITS.max);
        const fewest = declaration.minItems ?? (declaration.required ? 1 : 0);
        if (!Array.isArray(value) || value.length > most) return `must be a list of at most ${most} ${most === 1 ? 'item' : 'items'}.`;
        if (value.length < fewest) return `needs at least ${fewest} ${fewest === 1 ? 'item' : 'items'}.`;
        const item: FieldDeclaration = { ...declaration, multiple: false, required: false, nullable: false, minItems: undefined, maxItems: undefined, default: undefined };
        for (const [index, entry] of value.entries()) {
            const error = validateValue(name, item, entry);
            if (error) return `item ${index + 1} ${error}`;
        }
        return undefined;
    }
    switch (declaration.kind) {
        case 'string': case 'text': {
            if (typeof value !== 'string') return 'must be text.';
            if (declaration.required && !value.trim()) return 'is required.';
            if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)) return 'must be well-formed text.';
            const length = [...value].length;
            if (declaration.max !== undefined && length > declaration.max) return `must be at most ${declaration.max} characters.`;
            if (declaration.min !== undefined && length < declaration.min) return `must be at least ${declaration.min} characters.`;
            if (declaration.pattern !== undefined && !new RegExp(`^(?:${declaration.pattern})$`, 'u').test(value)) return 'has an invalid format.';
            if (declaration.icon && value && !ICON_NAME_SET.has(value)) return 'is not a known icon.';
            return undefined;
        }
        case 'enum': return typeof value === 'string' && declaration.values!.includes(value) ? undefined : `must be one of ${declaration.values!.join(', ')}.`;
        case 'integer': case 'datetime': {
            if (typeof value !== 'number' || !Number.isSafeInteger(value)) return 'must be a safe integer.';
            if (declaration.min !== undefined && value < declaration.min) return `must be at least ${declaration.min}.`;
            if (declaration.max !== undefined && value > declaration.max) return `must be at most ${declaration.max}.`;
            return undefined;
        }
        case 'bigint': {
            const text = typeof value === 'bigint' ? value.toString() : value;
            if (typeof text !== 'string' || !/^(?:0|-?[1-9][0-9]{0,18})$/.test(text)) return 'must be an int64 decimal string.';
            const integer = BigInt(text);
            return integer < -(1n << 63n) || integer >= (1n << 63n) ? 'is outside int64.' : undefined;
        }
        case 'number': {
            if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a finite number.';
            if (declaration.min !== undefined && value < declaration.min) return `must be at least ${declaration.min}.`;
            if (declaration.max !== undefined && value > declaration.max) return `must be at most ${declaration.max}.`;
            return undefined;
        }
        case 'boolean': return typeof value === 'boolean' ? undefined : 'must be true or false.';
        case 'reference': return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? undefined : 'must be a record ID.';
        case 'json': {
            if (!isJsonObject(value, 0)) return 'must be a JSON object.';
            if (!declaration.fields) return undefined;
            for (const [key, entry] of Object.entries(value as { [key: string]: unknown })) {
                const nested = Object.hasOwn(declaration.fields, key) ? declaration.fields[key] : undefined;
                if (!nested) return `has no subfield ${key}.`;
                const error = entry === null ? undefined : validateValue(key, nested, entry);
                if (error) return `${nested.label ?? key} ${error}`;
            }
            return undefined;
        }
        case 'vector': return Array.isArray(value) && value.length === declaration.dimensions && value.every(entry => typeof entry === 'number' && Number.isFinite(entry) && Number.isFinite(Math.fround(entry)))
            ? undefined : `must be ${declaration.dimensions} finite numbers.`;
        case 'blocks': {
            const shape = blocksShapeProblem(value);
            if (shape) return shape;
            return (value as { data: unknown }[]).every(block => isJsonObject(block.data, 1)) ? undefined : 'block data must be plain JSON.';
        }
        case 'richtext': return richTextProblem(value) ?? (isJsonObject(value, 0) ? undefined : 'must be plain JSON.');
        case 'rows': {
            const max = declaration.max ?? ROW_LIMITS.default;
            if (!Array.isArray(value) || value.length > max) return `must be a list of at most ${max} rows.`;
            if (declaration.min !== undefined && value.length < declaration.min) return `needs at least ${declaration.min} ${declaration.min === 1 ? 'row' : 'rows'}.`;
            const ids = new Set<string>();
            for (const [index, row] of value.entries()) {
                if (!isJsonObject(row, 0)) return `row ${index + 1} must be an object.`;
                const entries = row as { [key: string]: unknown };
                if (entries._id !== undefined) {
                    if (typeof entries._id !== 'string' || !ROW_ID.test(entries._id) || ids.has(entries._id)) return `row ${index + 1} has an invalid or repeated _id.`;
                    ids.add(entries._id);
                }
                for (const [key, nested] of Object.entries(declaration.fields ?? {})) {
                    const entry = entries[key];
                    if (entry === undefined || entry === null || entry === '') {
                        if (nested.required) return `row ${index + 1}: ${nested.label ?? key} is required.`;
                        continue;
                    }
                    const error = validateValue(key, nested, entry);
                    if (error) return `row ${index + 1}: ${nested.label ?? key} ${error}`;
                }
                for (const key of Object.keys(entries)) if (key !== '_id' && !Object.hasOwn(declaration.fields ?? {}, key)) return `row ${index + 1} has no field ${key}.`;
            }
            return undefined;
        }
    }
}

export { blocksShapeProblem } from './block-shape';
import { blocksShapeProblem } from './block-shape';

function isJsonObject(value: unknown, depth: number): boolean {
    if (depth > 32 || value === null || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
    return Object.values(value).every(entry => isJsonValue(entry, depth + 1));
}

function isJsonValue(value: unknown, depth: number): boolean {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
    // Unsafe integers lose precision when stored as int64.
    if (typeof value === 'number') return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
    if (Array.isArray(value)) return depth <= 32 && value.every(entry => isJsonValue(entry, depth + 1));
    return isJsonObject(value, depth);
}
