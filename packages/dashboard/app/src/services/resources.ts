import type { Context, MiddlewareHandler } from 'hono';
import { ActionValidationError, ClientVisibleError } from '@cossackframework/core';
import { validate } from '@cossackframework/core/input';
import type { DashboardResource, ResourceField, ResourceFieldType, ResourceRule } from '@cossackframework/dashboard';
import { Contains, constraintViolation, In, modelMetadata, type BaseEntity, type EntityMetadata } from '@cossackframework/database';
import type { PublicUser } from '../auth';
import { authOptions } from '../auth-options';
import { holds, permissionLabel } from '../lib/permissions';
import { permissionsOf } from './rbac';

type Row = BaseEntity & Record<string, unknown>;
type Model = {
    find(options: object): Promise<Row[]>;
    findOne(options: object): Promise<Row | null>;
    query(): { where(where: object): { count(): Promise<number> } };
    create(values: object): Row;
};
type Column = EntityMetadata['columns'][number];
type Relation = EntityMetadata['relations'][number];
export type ResourceAction = 'read' | 'create' | 'update' | 'delete';

export interface ResourceChoice { value: string; label: string }
/** One column or relation, as the page needs it. */
export interface ResourceFieldView {
    key: string;
    label: string;
    type: ResourceFieldType;
    hint?: string;
    required?: boolean;
    readOnly?: boolean;
    options?: ResourceChoice[];
    maxLength?: number;
    /** A number without a fraction. */
    whole?: boolean;
    sortable?: boolean;
}
export type ResourceCell = string | number | boolean | null | { id: string; title: string; href?: string };
export interface ResourceRow { id: string; title: string; cells: Record<string, ResourceCell> }
export interface ResourceView {
    name: string;
    label: string;
    singular: string;
    searchable: boolean;
    can: Record<Exclude<ResourceAction, 'read'>, boolean>;
}
export interface ResourceQuery { search?: string; filters?: Record<string, string>; page?: number; sort?: string; descending?: boolean }
export interface ResourceList { view: ResourceView; columns: ResourceFieldView[]; filters: ResourceFieldView[]; rows: ResourceRow[]; total: number; page: number; pages: number; sort: string; descending: boolean }
export interface ResourceForm { view: ResourceView; fields: ResourceFieldView[]; values: Record<string, unknown>; title: string }

export const RESOURCE_PAGE_SIZE = 20;
/** A relation with more rows shows only these. */
const RELATION_CHOICES = 500;
const RESERVED = new Set(['users', 'roles', 'sessions', 'tenants', 'profile']);
const TITLES = ['name', 'title', 'label', 'email', 'slug'];

const words = (text: string) => text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
const sentence = (text: string) => { const value = words(text); return value.charAt(0).toUpperCase() + value.slice(1); };
const fail = (message: string): never => { throw new Error(`[Cossack] ${message}`); };

interface Resource { options: DashboardResource; model: Model; metadata: EntityMetadata; name: string; key: Column; title: Column }

const automatic = (column: Column) => column.generated !== false || column.createDate || column.updateDate || column.deleteDate || column.version;
const readable = (column: Column) => column.select && column.logicalType !== 'blob';
const isText = (column: Column) => ['varchar', 'text', 'enum', 'uuid'].includes(column.logicalType);

function titleOf(metadata: EntityMetadata, key: Column): Column {
    for (const name of TITLES) {
        const column = metadata.columnByProperty.get(name);
        if (column && readable(column)) return column;
    }
    return metadata.columns.find(column => column.logicalType === 'varchar' && readable(column) && !column.primary) ?? key;
}

function resolve(options: DashboardResource): Resource {
    const metadata = modelMetadata(options.model);
    const [key, second] = metadata.primaryColumns;
    if (!key || second) fail(`defineResource(${metadata.modelName}) needs a model with one primary key column.`);
    const name = options.name ?? metadata.tableName.replace(/_/g, '-');
    if (!/^[a-z][a-z0-9-]*$/.test(name) || RESERVED.has(name)) fail(`defineResource(${metadata.modelName}) cannot have the name '${name}'. Set another \`name\`.`);
    const title = options.title === undefined ? titleOf(metadata, key!) : metadata.columnByProperty.get(options.title) ?? fail(`${metadata.modelName} has no column '${options.title}'.`);
    return { options, model: options.model as unknown as Model, metadata, name, key: key!, title };
}

function all(): Resource[] {
    const resources = authOptions.resources.map(resolve);
    const seen = new Set<string>();
    for (const { name } of resources) {
        if (seen.has(name)) fail(`Two dashboard resources have the name '${name}'. Set another \`name\` for one of them.`);
        seen.add(name);
    }
    return resources;
}

function allows(resource: Resource, action: ResourceAction, user: PublicUser | null | undefined): boolean {
    if (!user) return false;
    const rule: ResourceRule | undefined = resource.options.can?.[action];
    if (typeof rule === 'function') return rule(user) === true;
    return rule !== false && (rule === true || holds(permissionsOf(user), `${resource.name}:${action}`));
}

/** For the roles page. A `can` rule that you wrote replaces its permission. */
export function resourcePermissions(): { key: string; label: string }[] {
    return all().flatMap(resource => (['read', 'create', 'update', 'delete'] as const)
        .filter(action => resource.options.can?.[action] === undefined).map(action => ({ key: `${resource.name}:${action}`, label: `${permissionLabel(`:${action}`)}: ${labelOf(resource)}` })));
}

export interface ResourceLink { name: string; label: string; icon: DashboardResource['icon']; create: boolean; singular: string }

export function resourceLinks(user: PublicUser | null | undefined): ResourceLink[] {
    return all().filter(resource => allows(resource, 'read', user))
        .map(resource => ({ name: resource.name, label: labelOf(resource), icon: resource.options.icon, create: allows(resource, 'create', user), singular: singularOf(resource) }));
}

export async function resourceCounts(user: PublicUser): Promise<{ label: string; value: number; href: string }[]> {
    return Promise.all(all().filter(resource => allows(resource, 'read', user))
        .map(async resource => ({ label: labelOf(resource), value: await count(resource, scope(resource, user)), href: `/dashboard/${resource.name}` })));
}

const count = async (resource: Resource, where: object): Promise<number> => {
    const conditions = Array.isArray(where) || Object.keys(where).length;
    const query = resource.model.query();
    return Number(await (conditions ? query.where(where) : query as unknown as ReturnType<typeof query.where>).count());
};

const labelOf = (resource: Resource) => resource.options.label ?? sentence(resource.name);
const singularOf = (resource: Resource) => resource.options.singular ?? sentence(resource.metadata.modelName);

/** The resource of the page, or `null` if it does not exist or the user cannot do this. */
function find(c: Context, action: ResourceAction): { resource: Resource; user: PublicUser } | null {
    const user = c.get('user') as PublicUser | undefined;
    const name = c.req.param('resource');
    const resource = all().find(entry => entry.name === name);
    return resource && user && allows(resource, 'read', user) && allows(resource, action, user) ? { resource, user } : null;
}

const guard = (action: ResourceAction): MiddlewareHandler => (c, next) => find(c, action) ? next() : Promise.resolve(c.notFound());
export const requireResource = guard('read');
export const requireNewResource = guard('create');

function open(c: Context, action: ResourceAction): { resource: Resource; user: PublicUser } {
    return find(c, action) ?? (() => { throw new ClientVisibleError(__('You are not allowed to do this.')); })();
}

function viewOf(resource: Resource, user: PublicUser): ResourceView {
    return {
        name: resource.name, label: labelOf(resource), singular: singularOf(resource), searchable: searched(resource).length > 0,
        can: { create: allows(resource, 'create', user), update: allows(resource, 'update', user), delete: allows(resource, 'delete', user) },
    };
}

const scope = (resource: Resource, user: PublicUser): Record<string, unknown> => ({ ...resource.options.only?.(user) });

function searched(resource: Resource): string[] {
    if (resource.options.search) return [...resource.options.search] as string[];
    return isText(resource.title) ? [resource.title.propertyName] : [];
}

function relationOf(resource: Resource, key: string): Relation | undefined {
    return resource.metadata.relations.find(relation => relation.propertyName === key && relation.kind === 'many-to-one');
}

const TYPES: Partial<Record<Column['logicalType'], ResourceFieldType>> = {
    text: 'textarea', integer: 'number', bigint: 'number', decimal: 'number', boolean: 'boolean', datetime: 'datetime', date: 'date', json: 'json', enum: 'select',
};

function fieldOf(resource: Resource, key: string): ResourceFieldView & { column?: Column; relation?: Relation; schema?: ResourceField['schema'] } {
    const settings: ResourceField = (resource.options.fields as Record<string, ResourceField> | undefined)?.[key] ?? {};
    const label = settings.label ?? sentence(key);
    const relation = relationOf(resource, key);
    if (relation) {
        return { key, label, type: 'relation', required: settings.required ?? !relation.nullable, relation, ...common(settings) };
    }
    const column = resource.metadata.columnByProperty.get(key) ?? fail(`${resource.metadata.modelName} has no column or many-to-one relation '${key}'.`);
    if (!readable(column)) fail(`The dashboard cannot show ${resource.metadata.modelName}.${key}, because it is a file or has \`select: false\`.`);
    const type = settings.type ?? (column.array ? 'json' : settings.options ? 'select' : key.toLowerCase().endsWith('email') && column.logicalType === 'varchar' ? 'email' : TYPES[column.logicalType] ?? 'text');
    const options = settings.options?.map(option => typeof option === 'string' ? { value: option, label: sentence(option) } : { ...option })
        ?? column.enumValues?.map(value => ({ value, label: sentence(value) }));
    return {
        key, label, type, column, required: settings.required ?? (!column.nullable && column.default === undefined && type !== 'boolean'),
        ...(options ? { options } : {}), ...(column.length ? { maxLength: column.length } : {}),
        ...(type === 'number' && column.logicalType !== 'decimal' ? { whole: true } : {}), ...common(settings),
    };
}

function common(settings: ResourceField) {
    return { ...(settings.hint ? { hint: settings.hint } : {}), ...(settings.readOnly ? { readOnly: true } : {}), ...(settings.schema ? { schema: settings.schema } : {}) };
}

type FullField = ReturnType<typeof fieldOf>;
const plain = ({ column: _column, relation: _relation, schema: _schema, ...view }: FullField): ResourceFieldView => view;

function listed(resource: Resource): FullField[] {
    const keys = resource.options.columns as readonly string[] | undefined;
    if (keys) return keys.map(key => fieldOf(resource, key));
    const joined = new Set(resource.metadata.relations.map(relation => relation.joinColumn));
    const columns = resource.metadata.columns.filter(column => readable(column) && !column.primary && !column.deleteDate && !column.version && !joined.has(column.columnName)
        && column !== resource.title && !['json', 'text'].includes(column.logicalType) && !column.array);
    const title = resource.title.primary ? [] : [resource.title.propertyName];
    return [...title, ...columns.map(column => column.propertyName)].slice(0, 5).map(key => fieldOf(resource, key));
}

function formFields(resource: Resource, user: PublicUser, creating: boolean): FullField[] {
    const fixed = scope(resource, user);
    const keys = resource.options.form as readonly string[] | undefined;
    const relations = resource.metadata.relations.filter(relation => relation.kind === 'many-to-one');
    const joined = new Map(relations.filter(relation => relation.joinColumn).map(relation => [relation.joinColumn!, relation]));
    const automaticKeys = () => {
        const found: string[] = [];
        for (const column of resource.metadata.columns) {
            const relation = joined.get(column.columnName);
            if (relation) { found.push(relation.propertyName); continue; }
            if (automatic(column) || !readable(column) || creating && !column.insert || !creating && (!column.update || column.primary)) continue;
            found.push(column.propertyName);
        }
        for (const relation of relations) if (!found.includes(relation.propertyName)) found.push(relation.propertyName);
        return found;
    };
    return (keys ?? automaticKeys())
        .filter(key => !(key in fixed) && !(relationOf(resource, key)?.joinProperty as string | undefined && relationOf(resource, key)!.joinProperty! in fixed))
        .map(key => {
            const field = fieldOf(resource, key), { column } = field;
            return column && (automatic(column) || (creating ? !column.insert : !column.update || column.primary)) ? { ...field, required: false, readOnly: true } : field;
        });
}

const cut = (text: string) => text.length > 200 ? `${text.slice(0, 199)}…` : text;

function cellOf(field: FullField, value: unknown, user: PublicUser): ResourceCell {
    if (value === null || value === undefined) return null;
    if (field.relation) {
        const target = targetOf(field.relation);
        const row = value as Row;
        const id = idOf(target, row);
        return { id, title: nameOf(target, row), ...(declared(field.relation) && allows(target, 'read', user) ? { href: `/dashboard/${target.name}/${encodeURIComponent(id)}` } : {}) };
    }
    if (value instanceof Date) return field.type === 'date' ? value.toISOString().slice(0, 10) : value.toISOString();
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'object') return cut(JSON.stringify(value));
    return typeof value === 'string' ? cut(value) : value as number | boolean;
}

const declared = (relation: Relation) => authOptions.resources.find(entry => modelMetadata(entry.model) === modelMetadata(relation.target));

/** The model at the other end. Its own resource can name another title column. */
function targetOf(relation: Relation): Resource {
    return resolve(declared(relation) ?? { model: relation.target, name: 'related' });
}

const idOf = (resource: Resource, row: Row) => String(row[resource.key.propertyName]);
const nameOf = (resource: Resource, row: Row) => String(row[resource.title.propertyName] ?? '') || idOf(resource, row);

function keyValue(column: Column, id: string): unknown {
    if (column.logicalType === 'integer') return /^-?\d{1,15}$/.test(id) ? Number(id) : undefined;
    if (column.logicalType === 'bigint') return /^-?\d{1,19}$/.test(id) ? BigInt(id) : undefined;
    if (column.logicalType === 'uuid') return /^[0-9a-f-]{36}$/i.test(id) ? id : undefined;
    return id;
}

async function choicesOf(relation: Relation, user: PublicUser, current?: Row | null): Promise<ResourceChoice[]> {
    const target = targetOf(relation);
    const rows = await target.model.find({ where: scope(target, user), order: { [target.title.propertyName]: 'asc' }, take: RELATION_CHOICES });
    const choices = rows.map(row => ({ value: idOf(target, row), label: nameOf(target, row) }));
    if (current && !choices.some(choice => choice.value === idOf(target, current))) choices.unshift({ value: idOf(target, current), label: nameOf(target, current) });
    // The picker needs a different label for each row.
    const count = new Map<string, number>();
    for (const { label } of choices) count.set(label, (count.get(label) ?? 0) + 1);
    return choices.map(choice => count.get(choice.label)! > 1 ? { ...choice, label: `${choice.label} (${choice.value})` } : choice);
}

export async function listResource(c: Context, query: ResourceQuery): Promise<ResourceList> {
    const { resource, user } = open(c, 'read');
    const columns = listed(resource);
    const filters = ((resource.options.filters ?? []) as readonly string[]).map(key => fieldOf(resource, key));
    const base = scope(resource, user);
    for (const field of filters) {
        const value = query.filters?.[field.key];
        if (value === undefined || value === '') continue;
        if (field.relation) {
            const target = targetOf(field.relation);
            const id = keyValue(target.key, value);
            const property = field.relation.joinProperty ?? fail(`To filter by ${resource.metadata.modelName}.${field.key}, declare its key column, such as ${field.key}Id.`);
            if (id !== undefined) base[property] = id;
        } else if (field.type === 'boolean') base[field.key] = value === 'true';
        else if (field.options?.some(option => option.value === value)) base[field.key] = value;
    }
    const text = query.search?.trim().slice(0, 200);
    const where = text && searched(resource).length ? searched(resource).map(key => ({ ...base, [key]: Contains(text) })) : base;
    const sortable = new Set(columns.filter(field => field.column && !['json'].includes(field.type)).map(field => field.key));
    const [first = [resource.key.propertyName, 'desc']] = Object.entries(resource.options.order ?? (resource.metadata.columns.find(column => column.createDate)
        ? { [resource.metadata.columns.find(column => column.createDate)!.propertyName]: 'desc' } : {}));
    const chosen = query.sort && sortable.has(query.sort) ? query.sort : undefined;
    const sort = chosen ?? first[0]!;
    const descending = chosen ? query.descending === true : first[1] === 'desc';
    const direction = descending ? 'desc' : 'asc';
    const order = { [sort]: direction, ...(sort === resource.key.propertyName ? {} : { [resource.key.propertyName]: direction }) };
    const total = await count(resource, where);
    const pages = Math.max(1, Math.ceil(total / RESOURCE_PAGE_SIZE));
    const page = Math.min(Math.max(1, Math.trunc(query.page ?? 1) || 1), pages);
    const related = columns.filter(field => field.relation).map(field => field.key);
    const rows = total ? await resource.model.find({
        where, order, take: RESOURCE_PAGE_SIZE, skip: (page - 1) * RESOURCE_PAGE_SIZE, ...(related.length ? { with: Object.fromEntries(related.map(key => [key, true])) } : {}),
    }) : [];
    return {
        view: viewOf(resource, user), columns: columns.map(field => ({ ...plain(field), sortable: sortable.has(field.key) })), total, page, pages, sort: chosen ?? '', descending,
        filters: await Promise.all(filters.map(async field => ({ ...plain(field), ...(field.relation ? { options: await choicesOf(field.relation, user) } : {}) }))),
        rows: rows.map(row => ({ id: idOf(resource, row), title: nameOf(resource, row), cells: Object.fromEntries(columns.map(field => [field.key, cellOf(field, row[field.key], user)])) })),
    };
}

/** What the control of a field holds. */
function inputValue(field: FullField, value: unknown): unknown {
    if (field.type === 'boolean') return value === true;
    if (value === null || value === undefined) return '';
    if (field.relation) return idOf(targetOf(field.relation), value as Row);
    if (value instanceof Date) return field.type === 'date' ? value.toISOString().slice(0, 10) : value.toISOString().slice(0, 16);
    if (field.type === 'json') return JSON.stringify(value, null, 2);
    return String(value);
}

/** The default of a column, unless it is an expression of the database. */
function startValue(field: FullField): unknown {
    const value = field.column?.default;
    if (typeof value === 'string' && /^(?:CURRENT_|now\(|gen_random)/i.test(value)) return undefined;
    return typeof value === 'object' && value !== null && !(value instanceof Date) && field.type !== 'json' ? undefined : value;
}

async function load(resource: Resource, user: PublicUser, id: string, fields: FullField[]): Promise<Row | null> {
    const key = keyValue(resource.key, id);
    if (key === undefined) return null;
    const related = fields.filter(field => field.relation).map(field => field.key);
    return resource.model.findOne({ where: { ...scope(resource, user), [resource.key.propertyName]: key }, ...(related.length ? { with: Object.fromEntries(related.map(name => [name, true])) } : {}) });
}

/** The form of a new row, or of the row with this ID. */
export async function resourceForm(c: Context, id?: string): Promise<ResourceForm | null> {
    const { resource, user } = open(c, id === undefined ? 'create' : 'read');
    const fields = formFields(resource, user, id === undefined);
    const row = id === undefined ? null : await load(resource, user, id, fields);
    if (id !== undefined && !row) return null;
    const views = await Promise.all(fields.map(async field => ({ ...plain(field), ...(field.relation ? { options: await choicesOf(field.relation, user, row?.[field.key] as Row | null) } : {}) })));
    return {
        view: viewOf(resource, user), fields: views, title: row ? nameOf(resource, row) : '',
        values: Object.fromEntries(fields.map(field => [field.key, inputValue(field, row ? row[field.key] : startValue(field))])),
    };
}

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)$/;

/** Turns what the control holds into the value of the column. A returned string starts an error message. */
async function parse(field: FullField, value: unknown, user: PublicUser, editing: boolean): Promise<{ value: unknown } | { error: string }> {
    if (field.type === 'boolean') return { value: value === true || value === 'true' || value === 'on' };
    const text = typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
    if (text.length > 1_000_000) return { error: __('This is too long.') };
    if (!text.trim()) {
        if (field.required) return { error: `${field.label}: ${__('Fill in this field.')}` };
        const nullable = field.relation ? field.relation.nullable : field.column!.nullable;
        if (nullable) return { value: null };
        if (['text', 'textarea', 'email', 'url'].includes(field.type) && isText(field.column!) && (editing || field.column!.default === undefined)) return { value: '' };
        return editing ? { error: `${field.label}: ${__('Fill in this field.')}` } : { value: undefined };
    }
    if (field.relation) {
        const target = targetOf(field.relation);
        const key = keyValue(target.key, text);
        const row = key === undefined ? null : await target.model.findOne({ where: { ...scope(target, user), [target.key.propertyName]: key } });
        return row ? { value: row } : { error: __('Choose one from the list.') };
    }
    const { logicalType } = field.column!;
    if (field.type === 'select') return field.options?.some(option => option.value === text) ? { value: TYPES[logicalType] === 'number' && logicalType !== 'decimal' ? Number(text) : text } : { error: __('Choose one from the list.') };
    if (field.type === 'number' || TYPES[logicalType] === 'number') {
        const number = text.trim();
        if (logicalType === 'decimal') return NUMBER.test(number) ? { value: number } : { error: __('Enter a number.') };
        if (!/^-?\d{1,19}$/.test(number)) return { error: __('Enter a whole number.') };
        if (logicalType === 'bigint') return { value: BigInt(number) };
        return Number.isSafeInteger(Number(number)) ? { value: Number(number) } : { error: __('This number is too large.') };
    }
    if (field.type === 'date' || field.type === 'datetime') {
        const date = new Date(field.type === 'date' ? `${text}T00:00:00.000Z` : /(?:Z|[+-]\d{2}:\d{2})$/.test(text) ? text : `${text}Z`);
        return Number.isNaN(date.getTime()) ? { error: __('Enter a valid date.') } : { value: date };
    }
    if (field.type === 'json') {
        try { return { value: JSON.parse(text) }; } catch { return { error: __('This is not valid JSON.') }; }
    }
    if (field.maxLength && text.length > field.maxLength) return { error: `${__('Use at most this many characters:')} ${field.maxLength}` };
    if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return { error: __('Enter a valid email address.') };
    if (field.type === 'url' && !/^https?:\/\/[^\s]+$/i.test(text)) return { error: __('Enter an address that starts with https://') };
    return { value: text };
}

/** Creates a row, or changes the row with this ID. Returns its ID. */
export async function saveResource(c: Context, values: Record<string, unknown>, id?: string): Promise<{ id: string; title: string }> {
    const { resource, user } = open(c, id === undefined ? 'create' : 'update');
    const fields = formFields(resource, user, id === undefined);
    const row = id === undefined ? null : await load(resource, user, id, fields);
    if (id !== undefined && !row) throw new ClientVisibleError(__('This row does not exist any more.'));
    const errors: Record<string, string> = {}, changes: Record<string, unknown> = {};
    for (const field of fields) {
        if (field.readOnly) continue;
        const parsed = await parse(field, values[field.key], user, row !== null);
        if ('error' in parsed) { errors[field.key] = parsed.error; continue; }
        if (field.schema && parsed.value !== undefined) {
            const checked = await validate(field.schema, parsed.value);
            if (!checked.valid) { errors[field.key] = Object.values(checked.errors)[0] ?? __('This value is not valid.'); continue; }
            parsed.value = checked.data;
        }
        // The control of a date and time has no seconds, so an unchanged value would lose them.
        if (row && !field.relation && values[field.key] === inputValue(field, row[field.key])) continue;
        if (parsed.value !== undefined) changes[field.key] = parsed.value;
    }
    if (Object.keys(errors).length) throw new ActionValidationError(errors);
    const target = row ? Object.assign(row, changes) : resource.model.create({ ...changes, ...scope(resource, user) });
    try { await target.save(); }
    catch (error) {
        const rule = constraintViolation(error);
        if (rule === 'unique') {
            const unique = fields.filter(field => field.column?.unique && field.key in changes);
            throw new ActionValidationError({ [unique.length === 1 ? unique[0]!.key : '_']: __('Another row already has this value.') });
        }
        if (rule === 'not-null') throw new ActionValidationError({ _: __('A value is missing that the form does not ask for.') });
        throw error;
    }
    return { id: idOf(resource, target), title: nameOf(resource, target) };
}

/** Deletes at most 100 rows, or sets their delete date. Returns how many. */
export async function deleteResourceRows(c: Context, ids: readonly string[]): Promise<number> {
    const { resource, user } = open(c, 'delete');
    const keys = [...new Set(ids)].slice(0, 100).map(id => keyValue(resource.key, id)).filter(key => key !== undefined);
    if (!keys.length) return 0;
    const rows = await resource.model.find({ where: { ...scope(resource, user), [resource.key.propertyName]: In(keys) } });
    try { for (const row of rows) await row.remove(); }
    catch (error) {
        if (constraintViolation(error) === 'foreign-key') throw new ClientVisibleError(__('Other rows still use this one, so it cannot be deleted.'));
        throw error;
    }
    return rows.length;
}
