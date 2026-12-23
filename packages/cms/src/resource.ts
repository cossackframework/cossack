import type { Block } from './blocks';
import { field, fieldProblems, validateValue, type FieldDeclaration } from './fields';

export type AccessRule = 'public' | 'authenticated' | 'owner' | 'none' | { readonly permission: string }
    | { readonly where: { readonly [field: string]: string | number | boolean } } | { readonly memberOf: MemberRule } | { readonly any: readonly AccessRule[] };

/** A record is in scope when a membership row links it to the user. */
export interface MemberRule {
    readonly resource: string;
    readonly user: string;
    readonly field: string;
    readonly match?: string;
}

const MEMBER_RULE_KEYS = new Set(['resource', 'user', 'field', 'match']);
const RESOURCE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\/[a-z][a-z0-9_]{0,40}$/;
const MEMBER_KINDS = new Set(['string', 'enum', 'integer', 'reference']);

export type ResourceAction = 'read' | 'create' | 'update' | 'delete';

export type ResourceAccess = { readonly [A in ResourceAction]?: AccessRule };

export interface IndexDeclaration {
    readonly name: string;
    readonly fields: readonly string[];
    readonly unique?: boolean;
}

export type MigrationStep =
    | { readonly version: number; readonly kind: 'backfill'; readonly field: string; readonly value: string | number | boolean }
    /** Copies only where the target is missing. Keep the old field until a later `drop`. */
    | { readonly version: number; readonly kind: 'rename'; readonly from: string; readonly to: string }
    /** Fails while records violate the new definition. */
    | { readonly version: number; readonly kind: 'tighten'; readonly field: string }
    | { readonly version: number; readonly kind: 'drop'; readonly field: string };

export interface ResourceDeclaration {
    readonly name: string;
    readonly owner?: string;
    readonly label?: string;
    readonly titleField?: string;
    readonly fields: { readonly [name: string]: FieldDeclaration };
    readonly indexes?: readonly IndexDeclaration[];
    readonly access?: ResourceAccess;
    readonly ownership?: boolean;
    /** User IDs that also match `owner` rules, beside the creator. */
    readonly coOwners?: string;
    readonly revisions?: boolean;
    /** The database types only the system fields, so new fields need no DDL. */
    readonly schemaless?: boolean;
    readonly migrations?: readonly MigrationStep[];
    readonly internal?: boolean;
    readonly layout?: readonly Block[];
}

export interface Resource extends ResourceDeclaration {
    readonly owner: string;
    readonly id: string;
    readonly storage: string;
    readonly access: { readonly [A in ResourceAction]: AccessRule };
    readonly ownership: boolean;
    readonly revisions: boolean;
    readonly schemaless: boolean;
    readonly indexes: readonly IndexDeclaration[];
    readonly migrations: readonly MigrationStep[];
}

export const RESOURCE_NAME = /^[a-z][a-z0-9_]{0,40}$/;
export const OWNER_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const SYSTEM_FIELDS = ['_rev', '_op', '_createdAt', '_updatedAt', '_owner'] as const;

export class ResourceDeclarationError extends Error {
    readonly problems: readonly string[];
    constructor(resource: string, problems: readonly string[]) {
        super(`Invalid resource ${resource}: ${problems.join(' ')}`);
        this.name = 'ResourceDeclarationError';
        this.problems = problems;
    }
}

export function defineResource<const D extends ResourceDeclaration>(declaration: D): D {
    const problems = resourceProblems(declaration);
    if (problems.length) throw new ResourceDeclarationError(declaration.name ?? '(unnamed)', problems);
    return declaration;
}

export { field };

export function resourceProblems(declaration: ResourceDeclaration): string[] {
    const problems: string[] = [];
    if (typeof declaration?.name !== 'string' || !RESOURCE_NAME.test(declaration.name) || declaration.name.includes('__')) problems.push('name must be lowercase letters, digits and single underscores, starting with a letter.');
    if (declaration.owner !== undefined && (!OWNER_NAME.test(declaration.owner) || declaration.owner.length > 64)) problems.push('owner must be a plugin name.');
    if (!declaration.fields || typeof declaration.fields !== 'object') return [...problems, 'fields are required.'];
    const names = Object.keys(declaration.fields);
    if (!names.length) problems.push('declare at least one field.');
    const limit = declaration.schemaless ? 160 : 24;
    if (names.length > limit) problems.push(`declare at most ${limit} fields per resource.`);
    const lower = new Set<string>();
    for (const name of names) {
        if (lower.has(name.toLowerCase())) problems.push(`field ${name} differs from another field only by case.`);
        lower.add(name.toLowerCase());
        problems.push(...fieldProblems(name, declaration.fields[name]!));
    }
    if (declaration.titleField !== undefined && !names.includes(declaration.titleField)) problems.push(`titleField ${declaration.titleField} is not a declared field.`);
    for (const name of names) {
        const from = declaration.fields[name]!.slugFrom;
        if (from !== undefined && !['string', 'text'].includes(declaration.fields[from]?.kind as string)) problems.push(`field ${name}: slugFrom ${from} is not a declared string or text field.`);
        for (const other of declaration.fields[name]!.uniqueBy ?? []) {
            const scope = declaration.fields[other];
            if (!scope || scope.multiple || ['json', 'vector', 'text', 'blocks', 'richtext', 'rows'].includes(scope.kind)) problems.push(`field ${name}: uniqueBy ${other} is not a declared single-value field.`);
        }
    }
    const searchable = names.filter(name => declaration.fields[name]!.search);
    if (searchable.length > 16) problems.push('at most 16 fields can be searched.');
    const indexNames = new Set<string>();
    for (const index of declaration.indexes ?? []) {
        if (!/^[a-z][a-z0-9_]{0,40}$/.test(index.name) || indexNames.has(index.name)) problems.push(`index ${index.name} needs a unique lowercase name.`);
        indexNames.add(index.name);
        if (!index.fields?.length || index.fields.length > 4) problems.push(`index ${index.name} needs 1-4 fields.`);
        for (const name of index.fields ?? []) {
            const declared = declaration.fields[name];
            if (!declared && !(['_createdAt', '_updatedAt', '_owner'] as string[]).includes(name)) problems.push(`index ${index.name} names undeclared field ${name}.`);
            else if (declared && (['json', 'vector', 'text'].includes(declared.kind) || declared.multiple)) problems.push(`index ${index.name} cannot include ${declared.multiple ? 'multiple' : declared.kind} field ${name}.`);
        }
    }
    if (declaration.coOwners !== undefined) {
        const declared = declaration.fields[declaration.coOwners];
        if (declaration.ownership !== true || !declared || declared.kind !== 'string' || declared.multiple !== true || declared.media || declared.taxonomy) problems.push('coOwners names a multiple string field of user IDs and needs ownership: true.');
    }
    for (const action of Object.keys(declaration.access ?? {})) {
        if (!['read', 'create', 'update', 'delete'].includes(action)) problems.push(`access.${action} is not an action.`);
        else problems.push(...ruleProblems(`access.${action}`, declaration.access![action as ResourceAction]!, declaration.ownership === true, declaration.fields));
    }
    const versions = new Set<number>();
    const droppedAfter = (name: string, version: number) => (declaration.migrations ?? []).some(step => step.kind === 'drop' && step.field === name && step.version > version);
    const known = (name: string, version: number) => Boolean(declaration.fields[name]) || droppedAfter(name, version);
    for (const step of declaration.migrations ?? []) {
        if (!Number.isSafeInteger(step.version) || step.version < 1 || versions.has(step.version)) problems.push('migration versions must be distinct positive integers.');
        versions.add(step.version);
        if (step.kind === 'backfill' || step.kind === 'tighten') {
            if (!known(step.field, step.version)) problems.push(`migration ${step.version}: ${step.kind} names undeclared field ${step.field}.`);
        } else if (step.kind === 'rename') {
            if (!known(step.from, step.version) || !known(step.to, step.version)) problems.push(`migration ${step.version}: rename needs both ${step.from} and ${step.to} declared until a later drop.`);
            else if (declaration.fields[step.from] && declaration.fields[step.to] && declaration.fields[step.from]!.kind !== declaration.fields[step.to]!.kind) problems.push(`migration ${step.version}: rename needs fields of the same kind.`);
        } else if (step.kind === 'drop') {
            if (declaration.fields[step.field]) problems.push(`migration ${step.version}: drop names ${step.field}, which is still declared.`);
            if (!/^[a-z][a-zA-Z0-9]{0,62}$/.test(step.field)) problems.push(`migration ${step.version}: drop needs a field name.`);
        } else problems.push(`migration ${(step as { version: number }).version}: unknown kind.`);
    }
    return problems;
}

function ruleProblems(at: string, rule: AccessRule, ownership: boolean, fields: ResourceDeclaration['fields'], depth = 0): string[] {
    if (depth > 4) return [`${at}: rules nest too deeply.`];
    if (rule === 'public' || rule === 'authenticated' || rule === 'none') return [];
    if (rule === 'owner') return ownership ? [] : [`${at}: owner rules need ownership: true.`];
    if (typeof rule === 'object' && rule && 'permission' in rule) return /^[a-z][a-z0-9:/._*-]{0,127}$/.test(rule.permission) ? [] : [`${at}: invalid permission ${rule.permission}.`];
    if (typeof rule === 'object' && rule && 'where' in rule && rule.where && typeof rule.where === 'object') {
        const entries = Object.entries(rule.where);
        if (!entries.length || entries.length > 4) return [`${at}: where rules name 1-4 fields.`];
        return entries.flatMap(([name, value]) => {
            const declared = fields[name];
            if (!declared || !['string', 'enum', 'integer', 'boolean'].includes(declared.kind)) return [`${at}: where names ${name}, which is not a declared string, enum, integer or boolean field.`];
            const error = validateValue(name, declared, value);
            return error ? [`${at}: where ${name} ${error}`] : [];
        });
    }
    if (typeof rule === 'object' && rule && 'memberOf' in rule) {
        const member = rule.memberOf as MemberRule | null;
        if (!member || typeof member !== 'object' || Object.keys(member).some(key => !MEMBER_RULE_KEYS.has(key))) return [`${at}: memberOf names resource, user, field and an optional match.`];
        const problems: string[] = [];
        if (typeof member.resource !== 'string' || !RESOURCE_ID.test(member.resource)) problems.push(`${at}: memberOf.resource must be a resource ID, such as acme/user_branches.`);
        for (const key of ['user', 'field'] as const) if (typeof member[key] !== 'string' || !/^[a-z][a-zA-Z0-9]{0,62}$/.test(member[key])) problems.push(`${at}: memberOf.${key} must be a field name.`);
        if (member.match !== undefined) {
            const declared = typeof member.match === 'string' ? fields[member.match] : undefined;
            if (!declared || declared.multiple || !MEMBER_KINDS.has(declared.kind)) problems.push(`${at}: memberOf.match names ${String(member.match)}, which is not a declared single string, enum, integer or reference field.`);
        }
        return problems;
    }
    if (typeof rule === 'object' && rule && 'any' in rule && Array.isArray(rule.any) && rule.any.length) return rule.any.flatMap(entry => ruleProblems(at, entry, ownership, fields, depth + 1));
    return [`${at}: unknown rule.`];
}

export function memberRules(rule: AccessRule, depth = 0): MemberRule[] {
    if (typeof rule !== 'object' || !rule || depth > 4) return [];
    if ('memberOf' in rule) return [rule.memberOf];
    if ('any' in rule && Array.isArray(rule.any)) return rule.any.flatMap(entry => memberRules(entry, depth + 1));
    return [];
}

export function memberRuleProblems(resource: ResourceDeclaration, owner: string, declared: (id: string) => ResourceDeclaration | undefined): string[] {
    const problems: string[] = [];
    const id = `${owner}/${resource.name}`;
    for (const [action, rule] of Object.entries(resource.access ?? {})) {
        for (const member of memberRules(rule as AccessRule)) {
            if (!member || typeof member !== 'object' || typeof member.resource !== 'string' || typeof member.user !== 'string' || typeof member.field !== 'string') continue;
            const at = `access.${action}: memberOf ${member.resource}`;
            if (!member.resource.startsWith(`${owner}/`)) { problems.push(`${at} must be a resource of ${owner}.`); continue; }
            const membership = declared(member.resource);
            if (!membership) { problems.push(`${at} is not a declared resource.`); continue; }
            const user = membership.fields[member.user];
            if (!user || user.kind !== 'string' || user.multiple) problems.push(`${at}: ${member.user} is not a single string field of it.`);
            const target = membership.fields[member.field];
            if (!target || target.multiple || !MEMBER_KINDS.has(target.kind)) { problems.push(`${at}: ${member.field} is not a single string, enum, integer or reference field of it.`); continue; }
            if (member.match === undefined) {
                if (target.kind !== 'reference' || target.target !== id) problems.push(`${at}: ${member.field} must be a reference to ${id}, or name this record's field in match.`);
                continue;
            }
            const own = resource.fields[member.match];
            if (!own) continue;
            const kind = (declaration: FieldDeclaration) => declaration.kind === 'enum' ? 'string' : declaration.kind;
            if (kind(own) !== kind(target) || (own.kind === 'reference' && own.target !== target.target)) problems.push(`${at}: ${member.field} and ${member.match} must hold the same kind of value.`);
        }
    }
    return problems;
}

export function storageName(owner: string, name: string): string {
    return `r__${owner.replaceAll('-', '_')}__${name}`;
}

export function permissionFor(resourceId: string, action: ResourceAction): string {
    return `${resourceId}:${action}`;
}

export function resolveResource(declaration: ResourceDeclaration, owner = declaration.owner ?? 'app'): Resource {
    const problems = resourceProblems({ ...declaration, owner });
    if (problems.length) throw new ResourceDeclarationError(`${owner}/${declaration.name}`, problems);
    const id = `${owner}/${declaration.name}`;
    const access = Object.fromEntries((['read', 'create', 'update', 'delete'] as const).map(action =>
        [action, declaration.access?.[action] ?? { permission: permissionFor(id, action) }])) as Resource['access'];
    return Object.freeze({
        ...declaration,
        owner,
        id,
        storage: storageName(owner, declaration.name),
        access,
        ownership: declaration.ownership === true,
        revisions: declaration.revisions !== false,
        schemaless: declaration.schemaless === true,
        indexes: declaration.indexes ?? [],
        migrations: [...(declaration.migrations ?? [])].sort((a, b) => a.version - b.version),
    });
}

export function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    return `{${Object.keys(value).sort().filter(key => (value as Record<string, unknown>)[key] !== undefined)
        .map(key => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
}

const HASHES = new WeakMap<Resource, Promise<string>>();

export function declarationHash(resource: Resource): Promise<string> {
    let hash = HASHES.get(resource);
    if (!hash) {
        const { storage: _storage, ...declaration } = resource;
        hash = crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(declaration))).then(digest => [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join(''));
        hash.catch(() => HASHES.delete(resource));
        HASHES.set(resource, hash);
    }
    return hash;
}
