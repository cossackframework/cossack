import type { BaseEntity } from "../entity/base-entity.js";
import type { SQLFragment } from "../sql/fragment.js";

type AnyMethod = (...args: never[]) => void;
type IsAny<V> = 0 extends 1 & V ? true : false;

/** The model of a relation property, or `never` for a column. */
type RelatedModel<V> = IsAny<V> extends true ? never
  : V extends readonly (infer Item)[] ? (Item extends BaseEntity ? Item : never)
  : V extends BaseEntity ? V : never;

type IsList<V> = NonNullable<V> extends readonly unknown[] ? true : false;

/** The names of the relations of a model. */
export type RelationKey<T> = {
  [K in keyof T]-?: [RelatedModel<T[K]>] extends [never] ? never : K;
}[keyof T] & string;

/** The names of the columns of a model. */
export type ColumnKey<T> = {
  [K in keyof T]-?: T[K] extends AnyMethod ? never : [RelatedModel<T[K]>] extends [never] ? K : never;
}[keyof T] & string;

/** The columns of a model, without its relations and methods. */
export type EntityShape<T> = {
  [K in keyof T as K extends ColumnKey<T> ? K : never]: T[K];
};

export type FindWhere<T> = {
  [K in keyof EntityShape<T>]?: EntityShape<T>[K] | FindOperator<EntityShape<T>[K]>;
};

export interface FindOperator<T = unknown> {
  readonly operator: "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "like" | "contains" | "in" | "not-in" | "is-null" | "is-not-null";
  readonly value?: T | readonly T[];
}

export type OrderDirection = "asc" | "desc";

/** Options of a relation in `with` that loads one row. */
export interface RelationFindOptions<T extends BaseEntity> {
  readonly where?: FindWhere<T> | readonly FindWhere<T>[] | SQLFragment;
  readonly select?: readonly ColumnKey<T>[];
  readonly with?: WithRelations<T>;
  /** Includes soft-deleted rows. */
  readonly withDeleted?: boolean;
}

/** Options of a relation in `with` that loads a list. */
export interface RelationListOptions<T extends BaseEntity> extends RelationFindOptions<T> {
  readonly order?: Partial<Record<ColumnKey<T>, OrderDirection>>;
  /** The most rows for each parent. */
  readonly limit?: number;
}

type OptionsOfRelation<V> = IsList<V> extends true
  ? RelationListOptions<RelatedModel<V>>
  : RelationFindOptions<RelatedModel<V>>;

/** The relations that a query loads. `true` loads one with its default columns. */
export type WithRelations<T extends BaseEntity> = {
  readonly [K in RelationKey<T>]?: true | OptionsOfRelation<T[K]>;
};

export interface FindOptions<T extends BaseEntity> {
  readonly where?: FindWhere<T> | readonly FindWhere<T>[] | SQLFragment;
  readonly select?: readonly ColumnKey<T>[];
  readonly order?: Partial<Record<ColumnKey<T>, OrderDirection>>;
  readonly take?: number;
  readonly skip?: number;
  readonly with?: WithRelations<T>;
  /** Includes soft-deleted rows. */
  readonly withDeleted?: boolean;
}

/** Turns an unknown key in `with` into a type error, at each level. */
type KnownRelations<T extends BaseEntity, W> = [WithRelations<T>] extends [W] ? unknown : {
  [K in keyof W]: K extends RelationKey<T> ? KnownOptions<T[K], W[K]> : never;
};

type KnownOptions<V, O> = O extends object
  ? {
      [P in keyof O]: P extends "with" ? KnownRelations<RelatedModel<V>, O[P]>
        : P extends keyof OptionsOfRelation<V> ? O[P] : never;
    }
  : O;

/** `FindOptions` that keeps the exact `select` and `with`, so the result type follows them. */
export type FindQuery<T extends BaseEntity, Select, With> = Omit<FindOptions<T>, "select" | "with"> & {
  readonly select?: Select;
  readonly with?: With & KnownRelations<T, With>;
};

type RowMethods<T> = BaseEntity & {
  [K in keyof T as K extends keyof BaseEntity | ColumnKey<T> | RelationKey<T> ? never : K]: T[K];
};

type SelectedColumns<T, Select extends readonly unknown[]> = number extends Select["length"]
  ? { [K in keyof T as K extends Select[number] ? K : never]?: T[K] }
  : { [K in keyof T as K extends Select[number] ? K : never]-?: T[K] };

type RowColumns<T extends BaseEntity, Select> = Select extends readonly unknown[]
  ? RowMethods<T> & SelectedColumns<T, Select>
  : [RelationKey<T>] extends [never] ? T : RowMethods<T> & EntityShape<T>;

type OptionOf<O, Name extends string> = Name extends keyof O ? O[Name] : undefined;

type LoadedModel<M, O> = M extends BaseEntity ? LoadedRow<M, OptionOf<O, "select">, OptionOf<O, "with">> : M;

type LoadedValue<V, O> = V extends readonly (infer Item)[] ? LoadedModel<Item, O>[]
  : LoadedModel<V, O> | ("where" extends keyof O ? null : never);

export type LoadedRelations<T, With> = {
  -readonly [K in keyof With as K extends RelationKey<T> ? K : never]:
    LoadedValue<Exclude<T[K & keyof T], undefined>, Exclude<With[K], undefined>> | (undefined extends With[K] ? undefined : never);
};

export type LoadedRow<T extends BaseEntity, Select, With> = With extends object
  ? [keyof With] extends [never] ? RowColumns<T, Select> : RowColumns<T, Select> & LoadedRelations<T, With>
  : RowColumns<T, Select>;

/** The type of a row that a query returns. `RowOf<User>` has the columns and methods of `User`, without its relations.
`RowOf<User, { with: { posts: true } }>` also has `posts`. */
export type RowOf<T extends BaseEntity, Options extends FindOptions<T> = {}> =
  LoadedRow<T, OptionOf<Options, "select">, OptionOf<Options, "with">>;

type RelationValues<T> = {
  [K in RelationKey<T>]?: LoadedValue<Exclude<T[K], undefined>, true>;
};

/** Values for a new entity: columns and related entities. */
export type CreateValues<T> = Partial<EntityShape<T>> & RelationValues<T>;

/** The type that `create()` returns. A relation is present only after you set it. */
export type NewRow<T extends BaseEntity> = [RelationKey<T>] extends [never]
  ? T
  : RowOf<T> & RelationValues<T>;

export interface ReadOptions {
  readonly withDeleted?: boolean;
}

export interface DeleteOptions {
  /** Deletes the rows for real instead of setting the delete date. */
  readonly force?: boolean;
}

export const Equal = <T>(value: T): FindOperator<T> => ({ operator: "eq", value });
export const Not = <T>(value: T): FindOperator<T> => ({ operator: "ne", value });
export const MoreThan = <T>(value: T): FindOperator<T> => ({ operator: "gt", value });
export const MoreThanOrEqual = <T>(value: T): FindOperator<T> => ({ operator: "gte", value });
export const LessThan = <T>(value: T): FindOperator<T> => ({ operator: "lt", value });
export const LessThanOrEqual = <T>(value: T): FindOperator<T> => ({ operator: "lte", value });
export const Like = (value: string): FindOperator<string> => ({ operator: "like", value });
/** Finds the text anywhere in the column, in upper or lower case. `%` and `_` are normal characters. */
export const Contains = (text: string): FindOperator<string> => ({ operator: "contains", value: text });
export const In = <T>(value: readonly T[]): FindOperator<T> => ({ operator: "in", value });
export const NotIn = <T>(value: readonly T[]): FindOperator<T> => ({ operator: "not-in", value });
export const IsNull = (): FindOperator<any> => ({ operator: "is-null" });
export const IsNotNull = (): FindOperator<any> => ({ operator: "is-not-null" });
