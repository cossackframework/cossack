import { ClientError, type RomeDB, type Statement, type Value } from '@cossackframework/romedb';
import { CmsError } from '../errors';
import { SYSTEM_META } from '../field-groups';
import { slugify } from '../fields';
import { NETWORK_ADMIN, userPrincipal, type Principal, hasPermission, PERMISSIONS, systemPrincipal } from '../permissions';
import { isResultTooLarge } from './budget';
import { uniqueFieldOf, type FieldValues } from './field-values';
import { personPermissions, type PeoplePort, type Person, type PersonRole } from './people';
import type { HostKernel } from './kernel';
import { AVATAR_TYPES, mediaUrl } from '../media';
import { type RegistrationDraft, registrationDraftOf, userBeforeRegister, type UserRef, type UserRegisteredEvent, type UserSignedInEvent } from '../hooks';
import { sha256Hex } from './tokens';

export function normalizeEmail(email: string): string {
    return String(email ?? '').trim().toLowerCase();
}

export interface CmsUser {
    readonly id: string;
    readonly email: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly status: 'active' | 'disabled';
    readonly roles: readonly string[];
    readonly assignments: readonly { readonly id: string; readonly name: string; readonly permissions: readonly string[] }[];
    readonly permissions: readonly string[];
    readonly createdAt: number;
    readonly lastSignInAt: number | null;
    readonly meta: { readonly [field: string]: unknown };
    readonly slug: string | null;
    readonly account: 'site' | 'network';
}

/** What the site shows of an author. */
export type AuthorProfile = Pick<CmsUser, 'id' | 'name' | 'avatar' | 'status' | 'meta' | 'slug'>;

export interface CmsRole {
    readonly id: string;
    readonly name: string;
    readonly permissions: readonly string[];
    readonly createdAt: number;
    readonly userCount?: number;
}

export interface UserPage {
    readonly items: readonly CmsUser[];
    readonly total: number;
}

export function inList(prefix: string, values: readonly Value[]): { rql: string; params: { [key: string]: Value } } {
    const params: { [key: string]: Value } = {};
    values.forEach((value, index) => { params[`$${prefix}${index}`] = value; });
    return { rql: `(${values.map((_, index) => `$${prefix}${index}`).join(', ')})`, params };
}

export function containsPattern(text: string): string {
    return `%${text.toLowerCase().replace(/[\\%_]/g, character => `\\${character}`)}%`;
}

export type CmsMember = CmsUser & { readonly principal: Principal };

const NO_VALUES: { readonly [field: string]: unknown } = Object.freeze({});
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WRITE = { kind: 'cms.users', retryConflicts: 5 } as const;
const PER_READ = 200;

function slugStatement(ids: readonly string[]): Statement {
    const params = Object.fromEntries(ids.map((id, index) => [`$u${index}`, id])) as { [key: string]: Value };
    return { rql: `SELECT user_id, slug FROM cms_authors WHERE user_id IN (${ids.map((_, index) => `$u${index}`).join(', ')})`, params };
}

function slugRows(rows: readonly (readonly Value[])[]): Map<string, string> {
    return new Map(rows.map(row => [row[0] as string, row[1] as string]));
}

export class CmsUsers {
    readonly #kernel: HostKernel;
    readonly #db: RomeDB;
    readonly #people: PeoplePort;
    readonly #fields: FieldValues;

    constructor(kernel: HostKernel) {
        this.#kernel = kernel;
        this.#db = kernel.db;
        this.#people = kernel.people;
        this.#fields = kernel.definitions.userFields;
    }

    #meta(meta: unknown, previous: { readonly [field: string]: unknown } | null, principal?: Principal): Promise<{ readonly [field: string]: unknown }> {
        return this.#kernel.definitions.checkMeta({ kind: 'users' }, meta, previous, principal);
    }

    async #slugs(ids: readonly string[]): Promise<Map<string, string>> {
        return slugRows((await this.#db.read([slugStatement(ids)])).results[0]!.rows);
    }

    async #details(ids: readonly string[]): Promise<[Map<string, { readonly [field: string]: unknown }>, Map<string, string>]> {
        if (!ids.length) return [new Map(), new Map()];
        try {
            const { results } = await this.#db.read([this.#fields.readStatement(ids), slugStatement(ids)]);
            return [this.#fields.decode(results[0]!.rows), slugRows(results[1]!.rows)];
        } catch (error) {
            if (!isResultTooLarge(error)) throw error;
            return Promise.all([this.#fields.read(ids), this.#slugs(ids)]);
        }
    }

    async #freeSlug(text: string, id: string): Promise<string> {
        const base = slugify(String(text ?? ''), 60) || 'author';
        const result = await this.#db.read([{ rql: "SELECT slug FROM cms_authors WHERE user_id <> $id AND (slug = $slug OR slug LIKE $prefix ESCAPE '\\') LIMIT 1000",
            params: { $id: id, $slug: base, $prefix: `${base.replace(/[\\%_]/g, character => `\\${character}`)}-%` } }]);
        const taken = new Set(result.results[0]!.rows.map(row => row[0] as string));
        if (!taken.has(base)) return base;
        for (let n = 2; n < 10_000; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
        return `${base}-${crypto.randomUUID().slice(0, 8)}`;
    }

    #user(person: Person, meta: { readonly [field: string]: unknown }, slug: string | null): CmsUser {
        const assignments = [...person.roles].sort((a, b) => a.id < b.id ? -1 : 1);
        return Object.freeze({
            id: person.id, email: person.email, name: person.name, avatar: person.avatar, status: person.status,
            createdAt: person.createdAt, lastSignInAt: person.lastSignInAt, meta, slug,
            roles: Object.freeze(assignments.map(role => role.id)), assignments: Object.freeze(assignments),
            permissions: Object.freeze([...new Set(assignments.flatMap(role => role.permissions))].sort()),
            account: person.account,
        });
    }

    async #users(people: ReadonlyMap<string, Person>): Promise<Map<string, CmsUser>> {
        const ids = [...people.keys()];
        const [values, slugs] = await this.#details(ids);
        return new Map(ids.map(id => [id, this.#user(people.get(id)!, values.get(id) ?? NO_VALUES, slugs.get(id) ?? null)]));
    }

    async get(id: string): Promise<CmsUser | null> {
        return (await this.getMany([id])).get(id) ?? null;
    }

    async getMany(ids: readonly string[]): Promise<Map<string, CmsUser>> {
        const wanted = [...new Set(ids.filter(id => typeof id === 'string' && id.length > 0))].slice(0, PER_READ);
        if (!wanted.length) return new Map();
        return this.#users(await this.#people.getMany(wanted));
    }

    async profiles(ids: readonly string[]): Promise<Map<string, AuthorProfile>> {
        const wanted = [...new Set(ids.filter(id => typeof id === 'string' && id.length > 0))].slice(0, PER_READ);
        if (!wanted.length) return new Map();
        const [people, [values, slugs]] = await Promise.all([this.#people.names(wanted), this.#details(wanted)]);
        return new Map([...people].map(([id, person]) => [id, Object.freeze({ ...person, meta: values.get(id) ?? NO_VALUES, slug: slugs.get(id) ?? null })]));
    }

    async findByEmail(email: string): Promise<CmsUser | null> {
        const person = await this.#people.findByEmail(email);
        return person ? (await this.#users(new Map([[person.id, person]]))).get(person.id)! : null;
    }

    async list(options: { search?: string; role?: string; limit?: number; offset?: number } = {}): Promise<UserPage> {
        const page = await this.#people.list({ ...options, limit: Math.min(Math.max(options.limit ?? 20, 1), 100) });
        const users = await this.#users(new Map(page.users.map(person => [person.id, person])));
        return { items: page.users.map(person => users.get(person.id)!), total: page.total };
    }

    async count(): Promise<number> { return this.#people.count(); }

    /** Accounts that belong to this site only. */
    async countOwn(): Promise<number> { return this.#people.ownCount ? this.#people.ownCount() : this.#people.count(); }

    async adopt(): Promise<{ network: number; site: number; pending: number }> { return await this.#people.adopt?.() ?? { network: 0, site: 0, pending: 0 }; }

    async usingFile(fileId: string): Promise<CmsUser[]> {
        const pictures = /^[A-Za-z0-9_-]{1,80}$/.test(fileId) ? await this.#people.withAvatar?.(`/media/${fileId}/`) ?? [] : [];
        const ids = [...new Set([...pictures, ...await this.#fields.usingFile(fileId)])].slice(0, 50);
        const users = await this.getMany(ids);
        return ids.map(id => users.get(id)).filter((user): user is CmsUser => user !== undefined);
    }

    async create(input: { email: string; name: string; password?: string; roles?: readonly string[]; id?: string; meta?: unknown }): Promise<CmsUser> {
        const meta = await this.#meta(input.meta, null);
        const person = await this.#people.create({ email: input.email, name: input.name, ...(input.password === undefined ? {} : { password: input.password }), ...(input.roles ? { roles: input.roles } : {}), ...(input.id ? { id: input.id } : {}) });
        try {
            await this.#db.write([
                { rql: 'INSERT INTO cms_authors (user_id, slug) VALUES ($id, $slug)', params: { $id: person.id, $slug: await this.#freeSlug(person.name, person.id) } },
                ...this.#fields.save(person.id, meta, null, crypto.randomUUID()),
            ], WRITE);
        } catch (error) {
            await this.#people.delete(person.id).catch(() => undefined);
            throw fieldError(error);
        }
        return (await this.get(person.id))!;
    }

    async update(id: string, patch: { name?: string; email?: string; avatar?: string | null; meta?: unknown; slug?: string }, options: { principal?: Principal } = {}): Promise<boolean> {
        const current = await this.get(id);
        if (!current) return false;
        const meta = patch.meta === undefined ? current.meta : await this.#meta(patch.meta, current.meta, options.principal);
        if (patch.avatar !== undefined && patch.avatar !== null && (typeof patch.avatar !== 'string' || patch.avatar.length > 2048 || !/^(?:https:\/\/|\/)[^\s]*$/.test(patch.avatar))) {
            throw new CmsError('CMS_VALIDATION', 'The avatar must be an https URL or a site path.', { fields: { avatar: 'is invalid.' } });
        }
        if (patch.name !== undefined || patch.email !== undefined || patch.avatar !== undefined) {
            const { meta: _meta, slug: _slug, ...profile } = patch;
            if (!await this.#people.update(id, profile)) return false;
        }
        const slug = patch.slug !== undefined ? await this.#freeSlug(patch.slug, id) : current.slug ?? await this.#freeSlug(patch.name ?? current.name, id);
        try {
            await this.#db.write([
                { rql: 'INSERT INTO cms_authors (user_id, slug) VALUES ($id, $slug) ON CONFLICT (user_id) DO UPDATE SET slug = excluded.slug', params: { $id: id, $slug: slug } },
                ...(patch.meta === undefined ? [] : this.#fields.save(id, meta, current.meta, crypto.randomUUID())),
            ], WRITE);
        } catch (error) { throw fieldError(error); }
        return true;
    }

    async setSystemMeta(id: string, key: string, value: unknown): Promise<boolean> {
        if (!SYSTEM_META.test(key)) throw new CmsError('CMS_VALIDATION', `${key} is not a system meta key.`);
        if (value !== null && value !== undefined && JSON.stringify(value).length > 256 * 1024) throw new CmsError('CMS_LIMIT', 'The value is too large.');
        if (!(await this.#people.getMany([id])).has(id)) return false;
        await this.#db.write(this.#fields.setOne(id, key, value, crypto.randomUUID()), WRITE);
        return true;
    }

    async bySlug(slug: string): Promise<CmsUser | null> {
        if (!SLUG.test(slug)) return null;
        const result = await this.#db.read([{ rql: 'SELECT user_id FROM cms_authors WHERE slug = $slug LIMIT 1', params: { $slug: slug } }]);
        const id = result.results[0]!.rows[0]?.[0] as string | undefined;
        return id ? this.get(id) : null;
    }

    async withSlugs<User extends Pick<CmsUser, 'name' | 'slug'>>(users: ReadonlyMap<string, User>): Promise<Map<string, User>> {
        const result = new Map(users);
        for (const [id, user] of users) {
            if (user.slug) continue;
            const slug = await this.#freeSlug(user.name, id);
            await this.#db.write([{ rql: 'INSERT INTO cms_authors (user_id, slug) VALUES ($id, $slug) ON CONFLICT (user_id) DO NOTHING', params: { $id: id, $slug: slug } }], WRITE).catch(() => undefined);
            result.set(id, Object.freeze({ ...user, slug }));
        }
        return result;
    }

    async authors(options: { limit?: number; offset?: number } = {}): Promise<CmsUser[]> {
        const limit = Math.min(Math.max(options.limit ?? 200, 1), 1000);
        const result = await this.#db.read([{ rql: 'SELECT user_id FROM cms_authors ORDER BY rowid LIMIT $limit OFFSET $offset', params: { $limit: limit, $offset: Math.max(options.offset ?? 0, 0) } }]);
        const ids = result.results[0]!.rows.map(row => row[0] as string);
        const found = new Map<string, CmsUser>();
        for (let at = 0; at < ids.length; at += PER_READ) for (const [id, user] of await this.getMany(ids.slice(at, at + PER_READ))) found.set(id, user);
        return ids.map(id => found.get(id)).filter((user): user is CmsUser => user !== undefined && user.status === 'active');
    }

    async delete(id: string): Promise<boolean> {
        if (!await this.#people.delete(id)) return false;
        await this.#db.write([{ rql: 'DELETE FROM cms_authors WHERE user_id = $id', params: { $id: id } }, this.#fields.remove(id)], WRITE);
        return true;
    }

    async setRoles(id: string, roles: readonly string[]): Promise<void> {
        await this.#people.setRoles(id, roles);
    }

    async resolve(id: string): Promise<CmsMember | null> {
        const person = (await this.#people.getMany([id])).get(id);
        if (!person || person.status !== 'active') return null;
        const user = (await this.#users(new Map([[id, person]]))).get(id)!;
        return Object.freeze({ ...user, principal: userPrincipal(user.id, person.networkAdmin ? [...user.roles, NETWORK_ADMIN] : user.roles, personPermissions(person).includes('*') ? [...user.permissions, '*'] : user.permissions) });
    }

    async principal(id: string): Promise<Principal | null> {
        return (await this.resolve(id))?.principal ?? null;
    }

    async defineRole(role: { id: string; name: string; permissions: readonly string[] }): Promise<CmsRole> {
        return cmsRole(await this.#people.defineRole(role));
    }

    async role(id: string): Promise<CmsRole | null> {
        const role = await this.#people.role(id);
        return role ? cmsRole(role) : null;
    }

    async roles(options: { search?: string; limit?: number; offset?: number } = {}): Promise<CmsRole[]> {
        const search = options.search?.trim().toLowerCase();
        const all = (await this.#people.roles()).filter(role => !search || role.name.toLowerCase().includes(search));
        const offset = Math.max(options.offset ?? 0, 0);
        return all.slice(offset, offset + Math.min(Math.max(options.limit ?? 200, 1), 200)).map(cmsRole);
    }

    async countRoles(options: { search?: string } = {}): Promise<number> {
        return (await this.roles({ ...options, limit: 200 })).length;
    }

    async addMember(accountId: string, options: { roles?: readonly string[]; meta?: unknown } = {}): Promise<CmsUser | null> {
        if (!this.#people.join) throw new CmsError('CMS_UNAVAILABLE', 'This application has no accounts that sites share, so a member is made with create().', { lasting: true });
        const person = await this.#people.join(accountId, options.roles ?? []);
        return person ? this.get(person.id) : null;
    }

    async after(after: string | null, limit = 100): Promise<{ users: CmsUser[]; next: string | null }> {
        const offset = after === null ? 0 : Math.max(Number(after) || 0, 0);
        const size = Math.min(Math.max(limit, 1), 200);
        const page = await this.#people.list({ limit: size, offset });
        const users = await this.#users(new Map(page.users.map(person => [person.id, person])));
        return { users: page.users.map(person => users.get(person.id)!), next: offset + page.users.length < page.total && page.users.length > 0 ? String(offset + page.users.length) : null };
    }

    async uploadAvatar(userId: string, file: { name: string; contentType: string; size: number; body: ReadableStream<Uint8Array> }, context: { principal: Principal; signal?: AbortSignal }): Promise<string> {
        const self = context.principal.kind === 'user' && context.principal.id === userId;
        if (!self && !hasPermission(context.principal, PERMISSIONS.manageUsers)) throw new CmsError(context.principal.kind === 'anonymous' ? 'CMS_UNAUTHENTICATED' : 'CMS_FORBIDDEN', 'Not allowed to change this picture.');
        if (!this.#kernel.host.files) throw new CmsError('CMS_UNAVAILABLE', 'File storage is not configured.');
        if (!AVATAR_TYPES.includes(file.contentType.split(';')[0]!.trim().toLowerCase())) throw new CmsError('CMS_VALIDATION', 'Choose a PNG, JPEG, GIF, WebP or AVIF image.');
        const user = await this.get(userId);
        if (!user) throw new CmsError('CMS_NOT_FOUND', 'User not found.');
        const stored = await this.#kernel.host.files.upload({ ...file, title: `Avatar of ${user.name}` }, { principal: systemPrincipal('avatar'), owner: userId, maxBytes: 5 * 1024 * 1024, ...(context.signal ? { signal: context.signal } : {}) });
        const url = mediaUrl(stored);
        await this.update(userId, { avatar: url });
        return url;
    }

    async registrationDraft(input: { email: string; name: string; roles: readonly string[]; approval: boolean }, context: { origin: string }): Promise<RegistrationDraft> {
        const original: RegistrationDraft = { email: input.email, name: input.name, roles: [...input.roles], approval: input.approval, refused: null };
        const known = new Set((await this.roles({ limit: 200 })).map(role => role.id));
        const draft = registrationDraftOf(await this.#kernel.hooks.applyFilters(userBeforeRegister, original, context), original, known);
        if (draft.refused) throw new CmsError('CMS_VALIDATION', draft.refused);
        return draft;
    }

    async registered(user: UserRef, state: UserRegisteredEvent['state']): Promise<void> {
        const event: UserRegisteredEvent = { eventId: `user.registered:${user.id}`, topic: 'user.registered', at: this.#kernel.now(), user: { id: user.id, email: user.email, name: user.name }, state };
        if (await this.#kernel.host.outbox.enqueue('user.registered', event, { ignoreDuplicate: true })) this.#kernel.host.outbox.written();
    }

    async signedIn(user: UserRef, sessionId: string): Promise<void> {
        await this.#kernel.host.outbox.enqueue('user.signed-in', await signedInEvent(this.#kernel, user, sessionId), { ignoreDuplicate: true }).then(inserted => { if (inserted) this.#kernel.host.outbox.written(); });
    }
}

function cmsRole(role: PersonRole): CmsRole {
    return { id: role.id, name: role.name, permissions: [...role.permissions], createdAt: 0 };
}

function fieldError(error: unknown): unknown {
    const name = error instanceof ClientError && error.outcome === 'rolled-back' ? uniqueFieldOf(error.message) : undefined;
    if (name !== undefined) return new CmsError('CMS_CONFLICT', 'Another user has the same value in a unique field.', name ? { fields: { [name]: 'is taken.' } } : {});
    return error;
}

async function signedInEvent(kernel: HostKernel, user: UserRef, sessionId: string): Promise<UserSignedInEvent> {
    return { eventId: `user.signed-in:${await sha256Hex(sessionId)}`, topic: 'user.signed-in', at: kernel.now(), user: { id: user.id, email: user.email, name: user.name } };
}
