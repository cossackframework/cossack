import { ClientError, type RomeDB, type Statement } from '@cossackframework/romedb';
import { CmsError } from '../errors';
import { groupsForTarget, type FieldGroup, type FieldGroupTarget } from '../field-groups';
import { principalId, type Principal } from '../permissions';
import { readPaged } from './budget';

const WRITE = { kind: 'cms.fieldGroups', retryConflicts: 5 } as const;
const LIMIT = 200;

export class FieldGroupStore {
    readonly #db: RomeDB;
    readonly #now: () => number;
    #cache: Promise<FieldGroup[]> | undefined;

    constructor(db: RomeDB, options: { now?: () => number } = {}) {
        this.#db = db;
        this.#now = options.now ?? Date.now;
    }

    all(): Promise<FieldGroup[]> {
        this.#cache ??= this.#read().then(groups => groups, error => { this.#cache = undefined; throw error; });
        return this.#cache;
    }

    async get(id: string): Promise<FieldGroup | null> {
        return (await this.all()).find(group => group.id === id) ?? null;
    }

    async forTarget(target: FieldGroupTarget): Promise<FieldGroup[]> {
        return groupsForTarget(await this.all(), target);
    }

    async put(group: FieldGroup, principal: Principal): Promise<void> {
        try {
            await this.#db.write([this.putStatement(group, principal)], WRITE);
        } finally {
            this.#cache = undefined;
        }
    }

    putStatement(group: FieldGroup, principal: Principal): Statement {
        return {
            rql: 'INSERT INTO cms_field_groups (id, definition, sort, updated_at, updated_by) VALUES ($id, $definition, $sort, $now, $by) ON CONFLICT (id) DO UPDATE SET definition = excluded.definition, sort = excluded.sort, updated_at = excluded.updated_at, updated_by = excluded.updated_by',
            params: { $id: group.id, $definition: JSON.stringify(group), $sort: group.order ?? 0, $now: this.#now(), $by: principalId(principal) },
        };
    }

    async remove(id: string): Promise<boolean> {
        try {
            const result = await this.#db.write([{ rql: 'DELETE FROM cms_field_groups WHERE id = $id', params: { $id: id } }], WRITE);
            return result.results[0]!.affected === 1n;
        } finally {
            this.#cache = undefined;
        }
    }

    reset(): void {
        this.#cache = undefined;
    }

    async #read(): Promise<FieldGroup[]> {
        let rows: readonly (readonly unknown[])[] = [];
        try {
            rows = await readPaged(this.#db, (size, at) => ({ rql: 'SELECT definition FROM cms_field_groups ORDER BY sort, id LIMIT $limit OFFSET $offset', params: { $limit: size, $offset: at } }), LIMIT, 0);
        } catch (error) {
            if (!(error instanceof ClientError) || !/cms_field_groups|no such table|not found/i.test(error.message)) throw new CmsError('CMS_UNAVAILABLE', 'Field groups could not be read.', { cause: error });
        }
        return rows.flatMap(([definition]) => {
            try {
                const group = JSON.parse(definition as string) as FieldGroup;
                return [Object.freeze({ ...group, blocks: group.blocks ?? [] })];
            } catch { return []; }
        });
    }
}
