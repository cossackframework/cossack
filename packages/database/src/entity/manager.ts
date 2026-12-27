import type { QueryResult } from "../adapter/types.js";
import type { BaseEntity } from "./base-entity.js";
import type { EntityMetadata, EntityTarget } from "../metadata/types.js";
import type { ORM } from "../orm.js";
import { matchesEveryRow, MutationQueryBuilder, SelectQueryBuilder } from "../query/builder.js";
import { ConfigurationError } from "../errors.js";
import { SQLFragment } from "../sql/fragment.js";
import { loadRelations, planFind } from "../query/relations.js";
import {
  IsNotNull, IsNull, type ColumnKey, type CreateValues, type DeleteOptions, type EntityShape, type FindOperator, type FindQuery,
  type FindWhere, type LoadedRow, type NewRow, type OrderDirection, type ReadOptions, type RowOf, type WithRelations,
} from "../query/types.js";

export class ModelManager<T extends BaseEntity> {
  constructor(
    readonly orm: ORM,
    readonly target: EntityTarget<T>,
    readonly metadata: EntityMetadata,
  ) {}

  create(values: CreateValues<T> = {}): NewRow<T> {
    const entity = new this.target() as T;
    Object.assign(entity, values);
    this.orm.markNew(entity, this.metadata);
    return entity as unknown as NewRow<T>;
  }

  query(alias?: string): SelectQueryBuilder<T> {
    return new SelectQueryBuilder<T>(this.orm, this.metadata, alias);
  }

  async find<
    const Select extends readonly ColumnKey<T>[] | undefined = undefined,
    const With extends WithRelations<T> = {},
  >(options: FindQuery<T, Select, With> = {}): Promise<readonly LoadedRow<T, Select, With>[]> {
    const plan = planFind(this.orm, this.metadata, options);
    const builder = this.query();
    if (plan.select) builder.select(...plan.select as readonly ColumnKey<T>[]);
    if (options.where) builder.where(options.where);
    if (options.withDeleted) builder.withDeleted();
    for (const [property, direction] of Object.entries(options.order ?? {})) {
      if (direction) builder.orderBy(property as ColumnKey<T>, direction as OrderDirection);
    }
    if (options.take !== undefined) builder.limit(options.take);
    if (options.skip !== undefined) builder.offset(options.skip);
    const entities: T[] = [];
    for (const row of await builder.getRawMany()) {
      entities.push(await this.orm.hydrate<T>(this.metadata, row as Record<string, unknown>, plan.hidden));
    }
    await loadRelations(this.orm, entities, plan.relations);
    return entities as unknown as readonly LoadedRow<T, Select, With>[];
  }

  async findOne<
    const Select extends readonly ColumnKey<T>[] | undefined = undefined,
    const With extends WithRelations<T> = {},
  >(options: FindQuery<T, Select, With>): Promise<LoadedRow<T, Select, With> | null> {
    const values = await this.find<Select, With>({ ...options, take: 1 });
    return values[0] ?? null;
  }

  findBy(where: FindWhere<T>): Promise<readonly RowOf<T>[]> {
    return this.find({ where }) as Promise<readonly RowOf<T>[]>;
  }

  count(where?: FindWhere<T>, options: ReadOptions = {}): Promise<number> {
    const builder = this.query();
    if (where) builder.where(where);
    if (options.withDeleted) builder.withDeleted();
    return builder.count();
  }

  exists(where?: FindWhere<T>, options: ReadOptions = {}): Promise<boolean> {
    const builder = this.query();
    if (where) builder.where(where);
    if (options.withDeleted) builder.withDeleted();
    return builder.exists();
  }

  insert(values: Partial<EntityShape<T>> | readonly Partial<EntityShape<T>>[]): Promise<QueryResult> {
    return this.insertQuery(values).execute();
  }

  insertQuery(values: Partial<EntityShape<T>> | readonly Partial<EntityShape<T>>[]): MutationQueryBuilder<T> {
    return new MutationQueryBuilder(this.orm, this.metadata, "insert", Array.isArray(values) ? values : [values]);
  }

  upsert(
    values: Partial<EntityShape<T>> | readonly Partial<EntityShape<T>>[],
    conflict: readonly ColumnKey<T>[],
  ): Promise<QueryResult> {
    return new MutationQueryBuilder(
      this.orm,
      this.metadata,
      "upsert",
      Array.isArray(values) ? values : [values],
      undefined,
      conflict,
    ).execute();
  }

  update(where: FindWhere<T> | readonly FindWhere<T>[], values: Partial<EntityShape<T>>): Promise<QueryResult> {
    return new MutationQueryBuilder(this.orm, this.metadata, "update", [values], where as FindWhere<T>).execute();
  }

  async delete(where: FindWhere<T> | readonly FindWhere<T>[], options: DeleteOptions = {}): Promise<QueryResult> {
    if (!options.force && this.deleteDateColumn()) return this.softDelete(where);
    return new MutationQueryBuilder(this.orm, this.metadata, "delete", undefined, where as FindWhere<T>).execute();
  }

  async deleteAll(options: DeleteOptions = {}): Promise<QueryResult> {
    if (!options.force) {
      const column = this.deleteDateColumn();
      if (column) {
        return new MutationQueryBuilder(this.orm, this.metadata, "update",
          [{ [column.propertyName]: new Date() } as Partial<EntityShape<T>>],
          { [column.propertyName]: IsNull() } as FindWhere<T>).execute();
      }
    }
    return new MutationQueryBuilder(this.orm, this.metadata, "delete", undefined, undefined, undefined, { all: true }).execute();
  }

  async softDelete(where: FindWhere<T> | readonly FindWhere<T>[]): Promise<QueryResult> {
    const column = this.requireDeleteDateColumn("softDelete");
    return new MutationQueryBuilder(
      this.orm, this.metadata, "update",
      [{ [column.propertyName]: new Date() } as Partial<EntityShape<T>>],
      this.onlyDeleted(where, false) as FindWhere<T>,
    ).execute();
  }

  async restore(where: FindWhere<T> | readonly FindWhere<T>[]): Promise<QueryResult> {
    const column = this.requireDeleteDateColumn("restore");
    return new MutationQueryBuilder(
      this.orm, this.metadata, "update",
      [{ [column.propertyName]: null } as Partial<EntityShape<T>>],
      this.onlyDeleted(where, true) as FindWhere<T>,
    ).execute();
  }

  deleteDateColumn() {
    return this.metadata.columns.find((column) => column.deleteDate);
  }

  private requireDeleteDateColumn(operation: string) {
    const column = this.deleteDateColumn();
    if (!column) throw new ConfigurationError(`${this.metadata.modelName}.${operation}() requires a @DeleteDateColumn().`);
    return column;
  }

  private onlyDeleted(
    where: FindWhere<T> | readonly FindWhere<T>[] | SQLFragment,
    deleted: boolean,
  ): FindWhere<T> | readonly FindWhere<T>[] | SQLFragment {
    const operation = deleted ? "restore" : "softDelete";
    const column = this.requireDeleteDateColumn(operation);
    if (matchesEveryRow(where)) {
      throw new ConfigurationError(`${this.metadata.modelName}.${operation}() with an empty where would affect every row; name the rows to ${operation}.`);
    }
    if (where instanceof SQLFragment) {
      const id = this.orm.sql.id(column.columnName);
      return this.orm.sql.fragment`(${where}) AND ${deleted ? this.orm.sql.fragment`${id} IS NOT NULL` : this.orm.sql.fragment`${id} IS NULL`}`;
    }
    const guard = { [column.propertyName]: deleted ? IsNotNull() : IsNull() } as FindWhere<T>;
    const narrow = (part: FindWhere<T>): FindWhere<T> => {
      const key = column.propertyName as keyof FindWhere<T>;
      if (!Object.hasOwn(part, key)) return { ...part, ...guard };
      const condition = part[key] as unknown;
      const isNull = condition === null || (isFindOperator(condition) && condition.operator === "is-null");
      if (deleted ? !isNull : isNull) return deleted ? part : { ...part, ...guard };
      throw new ConfigurationError(deleted
        ? `${this.metadata.modelName}.restore() with ${column.propertyName} IS NULL matches no deleted row.`
        : `${this.metadata.modelName}.${operation}() of rows by their ${column.propertyName} matches no live row; pass { force: true } to delete soft-deleted rows for real.`);
    };
    return Array.isArray(where)
      ? (where as readonly FindWhere<T>[]).map(narrow)
      : narrow(where as FindWhere<T>);
  }

  updateAll(values: Partial<EntityShape<T>>): Promise<QueryResult> {
    return new MutationQueryBuilder(this.orm, this.metadata, "update", [values], undefined, undefined, { all: true }).execute();
  }
}

function isFindOperator(value: unknown): value is FindOperator<unknown> {
  return typeof value === "object" && value !== null && !(value instanceof Date) && typeof (value as { operator?: unknown }).operator === "string";
}
