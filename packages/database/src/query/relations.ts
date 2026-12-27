import type { DatabaseValue } from "../adapter/types.js";
import { decodeValue } from "../codec.js";
import type { BaseEntity } from "../entity/base-entity.js";
import { ConfigurationError, RelationDepthError } from "../errors.js";
import type { ColumnMetadata, EntityMetadata, RelationMetadata } from "../metadata/types.js";
import type { ORM } from "../orm.js";
import { dialectFor } from "../dialect/dialects.js";
import { compileSQL, type SQLFragment } from "../sql/fragment.js";
import { defaultSelectColumns, SelectQueryBuilder } from "./builder.js";
import { compileWhere } from "./expression.js";
import type { ColumnKey, FindWhere, OrderDirection } from "./types.js";

const MAX_RELATION_DEPTH = 8;

const PARENT = "__parent";
const RANK = "__rank";
const JOIN = "__join";
const RANKED = "__ranked";

const FIND_OPTIONS = ["where", "select", "order", "take", "skip", "with", "withDeleted"];
const LIST_OPTIONS = ["where", "select", "order", "limit", "with", "withDeleted"];
const ONE_OPTIONS = ["where", "select", "with", "withDeleted"];

interface Options {
  readonly where?: FindWhere<BaseEntity> | readonly FindWhere<BaseEntity>[] | SQLFragment;
  readonly select?: readonly string[];
  readonly order?: Readonly<Record<string, OrderDirection | undefined>>;
  readonly limit?: number;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly withDeleted?: boolean;
}

interface SelectionPlan {
  /** Undefined for the default columns. */
  readonly select?: readonly string[];
  /** Key columns that relations need and that the query did not select. The entity does not show them. */
  readonly hidden: ReadonlySet<string>;
  readonly relations: readonly RelationPlan[];
}

interface RelationPlan extends SelectionPlan {
  readonly relation: RelationMetadata;
  readonly target: EntityMetadata;
  readonly list: boolean;
  /** The column of the parent whose value finds the related rows. */
  readonly source: ColumnMetadata;
  /** The column of the target that holds this value. Undefined with a join table. */
  readonly match?: ColumnMetadata;
  readonly join?: { readonly table: string; readonly source: string; readonly target: string; readonly key: ColumnMetadata };
  readonly where?: SQLFragment;
  readonly order: readonly (readonly [string, OrderDirection])[];
  readonly limit?: number;
  readonly withDeleted: boolean;
}

function assertOptions(path: string, options: object, known: readonly string[]): void {
  for (const [name, value] of Object.entries(options)) {
    if (value === undefined || known.includes(name)) continue;
    throw new ConfigurationError(name === "relations"
      ? `${path} has no option "relations". Use with: { posts: true }.`
      : `${path} has no option "${name}". The options are ${known.join(", ")}.`);
  }
}

function columnOf(metadata: EntityMetadata, property: string): ColumnMetadata {
  const column = metadata.columnByProperty.get(property);
  if (!column) throw new ConfigurationError(`Unknown property ${metadata.modelName}.${property}.`);
  return column;
}

function planSelection(metadata: EntityMetadata, select: readonly string[] | undefined, keys: readonly ColumnMetadata[]): Omit<SelectionPlan, "relations"> {
  const visible = select?.length
    ? select.map((property) => columnOf(metadata, property).propertyName)
    : defaultSelectColumns(metadata).map((column) => column.propertyName);
  const hidden = new Set(keys.map((column) => column.propertyName).filter((property) => !visible.includes(property)));
  return { hidden, ...(select?.length || hidden.size ? { select: [...new Set(visible), ...hidden] } : {}) };
}

export function planFind(orm: ORM, metadata: EntityMetadata, options: object): SelectionPlan {
  const path = `${metadata.modelName}.find()`;
  assertOptions(path, options, FIND_OPTIONS);
  const { select, with: relations } = options as Options;
  const planned = planRelations(orm, metadata, relations, metadata.modelName, 1);
  return { ...planSelection(metadata, select, planned.map((plan) => plan.source)), relations: planned };
}

function planRelations(
  orm: ORM,
  metadata: EntityMetadata,
  relations: unknown,
  path: string,
  depth: number,
): readonly RelationPlan[] {
  if (relations === undefined) return [];
  if (typeof relations !== "object" || relations === null || Array.isArray(relations)) {
    throw new ConfigurationError(`${path}: "with" is an object, such as with: { posts: true }.`);
  }
  const plans: RelationPlan[] = [];
  for (const [property, options] of Object.entries(relations)) {
    if (options === undefined) continue;
    const relationPath = `${path}.${property}`;
    if (depth > MAX_RELATION_DEPTH) throw new RelationDepthError(relationPath, MAX_RELATION_DEPTH);
    const relation = metadata.relations.find((candidate) => candidate.propertyName === property);
    if (!relation) throw new ConfigurationError(`Unknown relation ${metadata.modelName}.${property}.`);
    if (options !== true && (typeof options !== "object" || options === null || Array.isArray(options))) {
      throw new ConfigurationError(`${relationPath} in "with" is true or an object of options.`);
    }
    plans.push(planRelation(orm, metadata, relation, options === true ? {} : options, relationPath, depth));
  }
  return plans;
}

function planRelation(
  orm: ORM,
  metadata: EntityMetadata,
  relation: RelationMetadata,
  options: Options,
  path: string,
  depth: number,
): RelationPlan {
  const target = orm.metadataFor(relation.target);
  const list = relation.kind === "one-to-many" || relation.kind === "many-to-many";
  assertOptions(path, options, list ? LIST_OPTIONS : ONE_OPTIONS);
  const { limit } = options;
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) {
    throw new ConfigurationError(`${path}: limit requires a non-negative integer.`);
  }
  if (limit !== undefined && !target.primaryColumns.length) {
    throw new ConfigurationError(`${path}: limit requires a primary key on ${target.modelName}.`);
  }
  const order = Object.entries(options.order ?? {}).flatMap(([property, direction]) => {
    if (direction === undefined) return [];
    if (direction !== "asc" && direction !== "desc") throw new ConfigurationError(`${path}: the order of ${property} must be asc or desc.`);
    return [[columnOf(target, property).propertyName, direction] as const];
  });
  const relations = planRelations(orm, target, options.with, path, depth + 1);
  const keys = connect(metadata, relation, target, path);
  const where = options.where && compileWhere(target, orm.sql, options.where, target.tableName, (column, value) => orm.encode(column, value));
  return {
    relation, target, list, order, relations,
    ...keys,
    ...planSelection(target, options.select, [...relations.map((plan) => plan.source), ...(keys.match ? [keys.match] : [])]),
    ...(where ? { where } : {}),
    ...(limit === undefined ? {} : { limit }),
    withDeleted: options.withDeleted === true,
  };
}

function connect(
  metadata: EntityMetadata,
  relation: RelationMetadata,
  target: EntityMetadata,
  path: string,
): Pick<RelationPlan, "source" | "match" | "join"> {
  if (relation.kind === "many-to-many") {
    const owner = relation.joinTable ? relation : target.relations.find((candidate) =>
      candidate.kind === "many-to-many" && candidate.joinTable && candidate.inverseProperty === relation.propertyName);
    const table = owner?.joinTable;
    if (!table) throw new ConfigurationError(`Many-to-many relation ${path} requires @JoinTable() on one side.`);
    return owner === relation
      ? {
          source: columnOf(metadata, table.referencedProperty),
          join: { table: table.name, source: table.joinColumn, target: table.inverseJoinColumn, key: columnOf(target, table.inverseReferencedProperty) },
        }
      : {
          source: columnOf(metadata, table.inverseReferencedProperty),
          join: { table: table.name, source: table.inverseJoinColumn, target: table.joinColumn, key: columnOf(target, table.referencedProperty) },
        };
  }
  if (relation.owner && relation.joinProperty && relation.referencedProperty) {
    return { source: columnOf(metadata, relation.joinProperty), match: columnOf(target, relation.referencedProperty) };
  }
  const inverse = target.relations.find((candidate) => candidate.propertyName === relation.inverseProperty);
  if (!inverse?.joinProperty || !inverse.referencedProperty) {
    throw new ConfigurationError(`Relation ${path} requires the inverse property of ${target.modelName} that holds the key.`);
  }
  return { source: columnOf(metadata, inverse.referencedProperty), match: columnOf(target, inverse.joinProperty) };
}

/** Loads one level at a time, so each relation costs one query, or one for each chunk of keys. */
export async function loadRelations(orm: ORM, parents: readonly BaseEntity[], plans: readonly RelationPlan[]): Promise<void> {
  if (!parents.length) return;
  for (const plan of plans) {
    const groups = new Map<string, BaseEntity[]>();
    const keys = new Map<string, unknown>();
    for (const parent of parents) {
      const value = orm.columnValue(parent, plan.source);
      if (value !== null && value !== undefined) keys.set(String(value), value);
    }
    const related = new Map<string, BaseEntity>();
    if (plan.limit !== 0) {
      const values = [...keys.values()];
      const size = chunkSize(orm, plan);
      for (let index = 0; index < values.length; index += size) {
        for (const row of (await orm.executeFragment(relationQuery(orm, plan, values.slice(index, index + size)), "select")).rows) {
          const { [PARENT]: parentKey, [RANK]: _rank, ...columns } = row;
          const key = String(plan.match ? decodeValue(plan.match, columns[plan.match.columnName]) : decodeValue(plan.source, parentKey));
          const identity = plan.target.primaryColumns.length && plan.target.primaryColumns.every((column) => column.columnName in columns)
            ? JSON.stringify(plan.target.primaryColumns.map((column) => String(decodeValue(column, columns[column.columnName]))))
            : `#${related.size}`;
          let entity = related.get(identity);
          if (!entity) {
            entity = await orm.hydrate(plan.target, columns, plan.hidden);
            related.set(identity, entity);
          }
          const group = groups.get(key);
          if (group) group.push(entity);
          else groups.set(key, [entity]);
        }
      }
    }
    for (const parent of parents) {
      const group = groups.get(String(orm.columnValue(parent, plan.source))) ?? [];
      orm.setRelation(parent, plan.relation.propertyName, plan.list ? [...group] : group[0] ?? null, Boolean(plan.where) || plan.limit !== undefined);
    }
    await loadRelations(orm, [...related.values()], plan.relations);
  }
}

function chunkSize(orm: ORM, plan: RelationPlan): number {
  const used = plan.where ? compileSQL(plan.where, dialectFor(orm.driver.dialect)).parameters.length : 0;
  return Math.max(1, orm.driver.capabilities.parameterLimit - used);
}

function relationQuery(orm: ORM, plan: RelationPlan, keys: readonly unknown[]): SQLFragment {
  const { sql } = orm;
  const { target, match, join } = plan;
  const alias = target.tableName;
  const builder = new SelectQueryBuilder<BaseEntity>(orm, target);
  const properties = plan.select ?? defaultSelectColumns(target).map((column) => column.propertyName);
  const columns = properties.map((property) => columnOf(target, property).columnName);
  const parent = match ? sql.id(alias, match.columnName) : sql.id(JOIN, join!.source);
  const selected = columns.map((column) => sql.id(alias, column));
  if (join) {
    selected.push(sql.fragment`${parent} AS ${sql.id(PARENT)}`);
    const key = join.key.recordTable
      ? sql.fragment`type::record(${sql.unsafe(`'${join.key.recordTable.replaceAll("'", "''")}'`)}, ${sql.id(JOIN, join.target)})`
      : sql.id(JOIN, join.target);
    builder.innerJoin(join.table, JOIN, sql.fragment`${sql.id(alias, join.key.columnName)} = ${key}`);
  }
  if (plan.limit !== undefined) {
    const order = [...plan.order];
    for (const primary of target.primaryColumns) {
      if (!order.some(([property]) => property === primary.propertyName)) order.push([primary.propertyName, "asc"]);
    }
    const ordering = order.map(([property, direction]) =>
      sql.fragment`${sql.id(alias, columnOf(target, property).columnName)} ${sql.unsafe(direction.toUpperCase())}`);
    selected.push(sql.fragment`ROW_NUMBER() OVER (PARTITION BY ${parent} ORDER BY ${sql.join(ordering)}) AS ${sql.id(RANK)}`);
  } else {
    for (const [property, direction] of plan.order) builder.orderBy(property as ColumnKey<BaseEntity>, direction);
  }
  const compared = match ?? { ...plan.source, document: false, recordTable: undefined };
  const values = keys.map((key) => orm.encode(compared as ColumnMetadata, key) as DatabaseValue);
  builder.selectRaw(sql.join(selected));
  if (plan.where) builder.where(plan.where);
  builder.andWhere(sql.fragment`${parent} IN (${sql.join(values)})`);
  if (plan.withDeleted) builder.withDeleted();
  if (plan.limit === undefined) return builder.toSQL();
  const outer = [...columns, ...(join ? [PARENT] : [])].map((column) => sql.id(RANKED, column));
  return sql.fragment`SELECT ${sql.join(outer)} FROM (${builder.toSQL()}) AS ${sql.id(RANKED)} WHERE ${sql.id(RANKED, RANK)} <= ${sql.unsafe(String(plan.limit))} ORDER BY ${sql.id(RANKED, RANK)} ASC`;
}
