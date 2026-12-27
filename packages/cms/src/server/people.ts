import { CmsError } from '../errors';

export interface PersonRole {
    readonly id: string;
    readonly name: string;
    readonly permissions: readonly string[];
}

export interface Person {
    readonly id: string;
    readonly email: string;
    readonly name: string;
    readonly avatar: string | null;
    readonly status: 'active' | 'disabled';
    readonly roles: readonly PersonRole[];
    /** Has every permission on every site. */
    readonly networkAdmin: boolean;
    readonly account: 'site' | 'network';
    readonly createdAt: number;
    readonly lastSignInAt: number | null;
}

export type PersonName = Pick<Person, 'id' | 'name' | 'avatar' | 'status'>;

export interface PeopleListOptions {
    readonly search?: string;
    readonly role?: string;
    readonly limit?: number;
    readonly offset?: number;
}

export interface PersonInput {
    readonly email: string;
    readonly name: string;
    readonly password?: string;
    readonly roles?: readonly string[];
    readonly id?: string;
}

export interface PeoplePort {
    /** At most 200 IDs. Unknown IDs are left out. */
    getMany(ids: readonly string[]): Promise<Map<string, Person>>;
    /** What visitors see of a person, without roles and sign-ins. At most 200 IDs. */
    names(ids: readonly string[]): Promise<Map<string, PersonName>>;
    findByEmail(email: string): Promise<Person | null>;
    list(options?: PeopleListOptions): Promise<{ readonly users: readonly Person[]; readonly total: number }>;
    count(): Promise<number>;
    roles(): Promise<readonly PersonRole[]>;
    role(id: string): Promise<PersonRole | null>;
    defineRole(role: PersonRole): Promise<PersonRole>;
    create(input: PersonInput): Promise<Person>;
    update(id: string, patch: { readonly name?: string; readonly email?: string; readonly avatar?: string | null }): Promise<boolean>;
    setRoles(id: string, roles: readonly string[]): Promise<void>;
    delete(id: string): Promise<boolean>;
    withAvatar?(prefix: string): Promise<readonly string[]>;
    /** Returns null when there is no such network account. */
    join?(accountId: string, roles: readonly string[]): Promise<Person | null>;
    ownCount?(): Promise<number>;
    adopt?(): Promise<{ readonly network: number; readonly site: number; readonly pending: number }>;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const ROLE_ID = /^[a-z][a-z0-9_-]{0,63}$/;

export function memoryPeople(options: { now?: () => number; network?: PeoplePort } = {}): PeoplePort & { set(id: string, patch: { networkAdmin?: boolean; status?: 'active' | 'disabled'; lastSignInAt?: number | null }): void } {
    const now = options.now ?? Date.now;
    const users = new Map<string, Omit<Person, 'roles'> & { roles: string[] }>();
    const roles = new Map<string, PersonRole>();

    const person = (id: string): Person | null => {
        const user = users.get(id);
        if (!user) return null;
        const held = user.roles.map(role => roles.get(role)).filter((role): role is PersonRole => role !== undefined).sort((a, b) => a.id < b.id ? -1 : 1);
        return Object.freeze({ ...user, roles: Object.freeze(held) });
    };
    const checkRoles = (ids: readonly string[]): string[] => {
        const unique = [...new Set(ids)];
        if (unique.some(id => !roles.has(id))) throw new CmsError('CMS_VALIDATION', 'Unknown role.');
        return unique;
    };
    const email = (value: string): string => {
        const normal = value.trim().toLowerCase();
        if (!EMAIL.test(normal)) throw new CmsError('CMS_VALIDATION', 'Enter a valid email address.', { fields: { email: 'is not valid.' } });
        return normal;
    };

    return {
        async getMany(ids) {
            return new Map([...new Set(ids)].slice(0, 200).map(id => [id, person(id)] as const).filter((entry): entry is [string, Person] => entry[1] !== null));
        },
        async names(ids) {
            return new Map([...await this.getMany(ids)].map(([id, { name, avatar, status }]) => [id, { id, name, avatar, status }]));
        },
        async findByEmail(value) {
            const normal = value.trim().toLowerCase();
            for (const user of users.values()) if (user.email === normal) return person(user.id);
            return null;
        },
        async list(listOptions = {}) {
            const search = listOptions.search?.trim().toLowerCase();
            const matching = [...users.values()]
                .filter(user => !search || user.name.toLowerCase().includes(search) || user.email.includes(search))
                .filter(user => !listOptions.role || user.roles.includes(listOptions.role))
                .sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : a.id < b.id ? -1 : 1);
            const offset = Math.max(listOptions.offset ?? 0, 0);
            const limit = Math.min(Math.max(listOptions.limit ?? 50, 1), 200);
            return { users: matching.slice(offset, offset + limit).map(user => person(user.id)!), total: matching.length };
        },
        async count() { return users.size; },
        async withAvatar(prefix) { return [...users.values()].filter(user => user.avatar?.startsWith(prefix) === true).slice(0, 50).map(user => user.id); },
        async roles() { return [...roles.values()].sort((a, b) => a.id < b.id ? -1 : 1); },
        async role(id) { return roles.get(id) ?? null; },
        async defineRole(role) {
            if (!ROLE_ID.test(role.id) || !role.name.trim()) throw new CmsError('CMS_VALIDATION', 'A role needs an ID of lowercase letters and a name.');
            const defined = Object.freeze({ id: role.id, name: role.name.trim(), permissions: Object.freeze([...new Set(role.permissions)].sort()) });
            roles.set(role.id, defined);
            return defined;
        },
        async create(input) {
            const address = email(input.email);
            if ([...users.values()].some(user => user.email === address)) throw new CmsError('CMS_CONFLICT', 'A user with this email already exists.', { fields: { email: 'is taken.' } });
            const id = input.id ?? crypto.randomUUID();
            if (users.has(id)) throw new CmsError('CMS_CONFLICT', 'A user with this ID already exists.');
            users.set(id, { id, email: address, name: input.name.trim() || address.split('@')[0]!, avatar: null, status: 'active', roles: checkRoles(input.roles ?? []), networkAdmin: false, account: 'site', createdAt: now(), lastSignInAt: null });
            return person(id)!;
        },
        async update(id, patch) {
            const user = users.get(id);
            if (!user) return false;
            const address = patch.email === undefined ? user.email : email(patch.email);
            if ([...users.values()].some(other => other.id !== id && other.email === address)) throw new CmsError('CMS_CONFLICT', 'A user with this email already exists.', { fields: { email: 'is taken.' } });
            users.set(id, { ...user, email: address, ...(patch.name === undefined ? {} : { name: patch.name.trim() || user.name }), ...(patch.avatar === undefined ? {} : { avatar: patch.avatar }) });
            return true;
        },
        async setRoles(id, ids) {
            const user = users.get(id);
            if (!user) throw new CmsError('CMS_NOT_FOUND', 'User not found.');
            users.set(id, { ...user, roles: checkRoles(ids) });
        },
        async delete(id) { return users.delete(id); },
        async join(accountId, held) {
            const account = options.network ? (await options.network.getMany([accountId])).get(accountId) : undefined;
            if (!account) return person(accountId);
            users.set(accountId, { id: account.id, email: account.email, name: account.name, avatar: account.avatar, status: account.status, roles: checkRoles(held), networkAdmin: account.networkAdmin, account: 'network', createdAt: now(), lastSignInAt: null });
            return person(accountId);
        },
        async ownCount() { return [...users.values()].filter(user => user.account === 'site').length; },
        set(id, patch) {
            const user = users.get(id);
            if (user) users.set(id, { ...user, ...patch });
        },
    };
}

export function personPermissions(person: Pick<Person, 'roles' | 'networkAdmin'>): string[] {
    if (person.networkAdmin) return ['*'];
    return [...new Set(person.roles.flatMap(role => role.permissions))].sort();
}
