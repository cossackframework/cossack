import type {
  ColumnOptions,
  DraftRelation,
  EntityOptions,
  EntityTarget,
  IndexOptions,
  JoinColumnOptions,
  JoinTableOptions,
  LifecycleEvent,
} from "./types.js";

export interface DraftColumn {
  readonly propertyName: string;
  readonly reflectedType?: unknown;
  readonly options: ColumnOptions;
  readonly flags?: {
    readonly createDate?: boolean;
    readonly updateDate?: boolean;
    readonly deleteDate?: boolean;
    readonly version?: boolean;
  };
}

export interface DraftIndex {
  readonly properties: readonly string[];
  readonly options: IndexOptions;
}

export interface DraftEntity {
  target: EntityTarget;
  options: EntityOptions;
  columns: DraftColumn[];
  relations: DraftRelation[];
  indexes: DraftIndex[];
  hooks: Map<LifecycleEvent, string[]>;
  joinColumns: Map<string, JoinColumnOptions>;
  joinTables: Map<string, JoinTableOptions>;
}

const drafts = new WeakMap<Function, DraftEntity>();

export function draftFor(target: Function): DraftEntity {
  let draft = drafts.get(target);
  if (!draft) {
    draft = {
      target: target as EntityTarget,
      options: {},
      columns: [],
      relations: [],
      indexes: [],
      hooks: new Map(),
      joinColumns: new Map(),
      joinTables: new Map(),
    };
    drafts.set(target, draft);
  }
  return draft;
}

export function getDraft(target: Function): DraftEntity | undefined {
  return drafts.get(target);
}

function ancestors(target: Function): DraftEntity[] {
  const found: DraftEntity[] = [];
  for (let parent = Object.getPrototypeOf(target); typeof parent === "function" && parent !== Function.prototype; parent = Object.getPrototypeOf(parent)) {
    const draft = drafts.get(parent);
    if (draft) found.push(draft);
  }
  return found;
}

/** The parent entities on the same table. A class with its own table name replaces nothing. */
export function replacedEntities(target: Function): DraftEntity[] {
  const own = drafts.get(target);
  if (!own) return [];
  let tableName = own.options.tableName;
  const replaced: DraftEntity[] = [];
  for (const parent of ancestors(target)) {
    if (!parent.options.tableName) continue;
    tableName ??= parent.options.tableName;
    if (parent.options.tableName === tableName) replaced.push(parent);
  }
  return replaced;
}

/** The entity with everything it inherits. A property of the class replaces the inherited one. */
export function inheritedDraft(target: Function): DraftEntity | undefined {
  const own = drafts.get(target);
  const parents = ancestors(target);
  if (!own || !parents.length) return own;
  const chain = [...parents].reverse().concat(own);
  const merge = <T extends { readonly propertyName: string }>(lists: readonly T[][]): T[] => {
    const merged = new Map<string, T>();
    for (const list of lists) for (const item of list) merged.set(item.propertyName, item);
    return [...merged.values()];
  };
  const hooks: DraftEntity["hooks"] = new Map();
  for (const draft of chain) for (const [event, methods] of draft.hooks) {
    hooks.set(event, [...new Set([...(hooks.get(event) ?? []), ...methods])]);
  }
  const replaced = replacedEntities(target)[0];
  return {
    target: own.target,
    options: replaced
      ? { ...replaced.options, ...own.options, name: own.options.name ?? own.target.name }
      : own.options,
    columns: merge(chain.map(draft => draft.columns)),
    relations: merge(chain.map(draft => draft.relations)),
    indexes: chain.flatMap(draft => draft.indexes),
    hooks,
    joinColumns: new Map(chain.flatMap(draft => [...draft.joinColumns])),
    joinTables: new Map(chain.flatMap(draft => [...draft.joinTables])),
  };
}
