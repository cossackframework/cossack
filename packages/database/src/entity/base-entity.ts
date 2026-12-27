import { ScopeError } from "../errors.js";
import type { EntityTarget } from "../metadata/types.js";
import { currentORM } from "../scope.js";
import type { SelectQueryBuilder } from "../query/builder.js";
import type {
  ColumnKey, CreateValues, DeleteOptions, EntityShape, FindQuery, FindWhere, LoadedRow, NewRow, ReadOptions, RowOf, WithRelations,
} from "../query/types.js";
import type { QueryResult } from "../adapter/types.js";

function manager<T extends BaseEntity>(target: EntityTarget<T>) {
  const orm = currentORM();
  if (!orm) {
    throw new ScopeError(
      `${target.name} was used outside an ORM.run() scope. ` +
      "Wrap each request or job in orm.run(() => ...); transaction scopes are bound automatically.",
    );
  }
  return orm.model(target);
}

export abstract class BaseEntity {
  static create<T extends BaseEntity>(
    this: EntityTarget<T>,
    values: CreateValues<T> = {},
  ): NewRow<T> {
    return manager(this).create(values);
  }

  static find<
    T extends BaseEntity,
    const Select extends readonly ColumnKey<T>[] | undefined = undefined,
    const With extends WithRelations<T> = {},
  >(
    this: EntityTarget<T>,
    options: FindQuery<T, Select, With> = {},
  ): Promise<readonly LoadedRow<T, Select, With>[]> {
    return manager(this).find(options);
  }

  static findOne<
    T extends BaseEntity,
    const Select extends readonly ColumnKey<T>[] | undefined = undefined,
    const With extends WithRelations<T> = {},
  >(
    this: EntityTarget<T>,
    options: FindQuery<T, Select, With>,
  ): Promise<LoadedRow<T, Select, With> | null> {
    return manager(this).findOne(options);
  }

  static findBy<T extends BaseEntity>(
    this: EntityTarget<T>,
    where: FindWhere<T>,
  ): Promise<readonly RowOf<T>[]> {
    return manager(this).findBy(where);
  }

  static count<T extends BaseEntity>(
    this: EntityTarget<T>,
    where?: FindWhere<T>,
    options?: ReadOptions,
  ): Promise<number> {
    return manager(this).count(where, options);
  }

  static exists<T extends BaseEntity>(
    this: EntityTarget<T>,
    where?: FindWhere<T>,
    options?: ReadOptions,
  ): Promise<boolean> {
    return manager(this).exists(where, options);
  }

  static insert<T extends BaseEntity>(
    this: EntityTarget<T>,
    values: Partial<EntityShape<T>> | readonly Partial<EntityShape<T>>[],
  ): Promise<QueryResult> {
    return manager(this).insert(values);
  }

  static upsert<T extends BaseEntity>(
    this: EntityTarget<T>,
    values: Partial<EntityShape<T>> | readonly Partial<EntityShape<T>>[],
    conflict: readonly ColumnKey<T>[],
  ): Promise<QueryResult> {
    return manager(this).upsert(values, conflict);
  }

  /** An empty `where` throws. Use updateAll() for every row. */
  static update<T extends BaseEntity>(
    this: EntityTarget<T>,
    where: FindWhere<T> | readonly FindWhere<T>[],
    values: Partial<EntityShape<T>>,
  ): Promise<QueryResult> {
    return manager(this).update(where, values);
  }

  static updateAll<T extends BaseEntity>(
    this: EntityTarget<T>,
    values: Partial<EntityShape<T>>,
  ): Promise<QueryResult> {
    return manager(this).updateAll(values);
  }

  /** An empty `where` throws. With a `@DeleteDateColumn` this is a soft delete unless `force` is set. */
  static delete<T extends BaseEntity>(
    this: EntityTarget<T>,
    where: FindWhere<T> | readonly FindWhere<T>[],
    options?: DeleteOptions,
  ): Promise<QueryResult> {
    return manager(this).delete(where, options);
  }

  static deleteAll<T extends BaseEntity>(this: EntityTarget<T>, options?: DeleteOptions): Promise<QueryResult> {
    return manager(this).deleteAll(options);
  }

  static softDelete<T extends BaseEntity>(
    this: EntityTarget<T>,
    where: FindWhere<T> | readonly FindWhere<T>[],
  ): Promise<QueryResult> {
    return manager(this).softDelete(where);
  }

  static restore<T extends BaseEntity>(
    this: EntityTarget<T>,
    where: FindWhere<T> | readonly FindWhere<T>[],
  ): Promise<QueryResult> {
    return manager(this).restore(where);
  }

  static query<T extends BaseEntity>(this: EntityTarget<T>, alias?: string): SelectQueryBuilder<T> {
    return manager(this).query(alias);
  }

  async save(): Promise<this> {
    const orm = currentORM();
    if (!orm) throw new ScopeError("entity.save() requires an active ORM.run() scope.");
    return orm.save(this);
  }

  async remove(options?: DeleteOptions): Promise<this> {
    const orm = currentORM();
    if (!orm) throw new ScopeError("entity.remove() requires an active ORM.run() scope.");
    return orm.remove(this, options);
  }

  async restore(): Promise<this> {
    const orm = currentORM();
    if (!orm) throw new ScopeError("entity.restore() requires an active ORM.run() scope.");
    return orm.restore(this);
  }

  async reload(): Promise<this> {
    const orm = currentORM();
    if (!orm) throw new ScopeError("entity.reload() requires an active ORM.run() scope.");
    return orm.reload(this);
  }
}
