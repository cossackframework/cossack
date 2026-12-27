import { inspectProviderCapabilities } from "./runtime-capabilities.js";
import { inspectFinalizedMetadata } from "./metadata/inspection.js";
import { redactSqlStructure } from "./query/diagnostics.js";
import type {
  Adapter,
  Driver,
  ORMLogger,
  QueryOperation,
  QueryResult,
  ScopeStorage,
} from "./adapter/types.js";
import { decodeValue, encodeValue } from "./codec.js";
import { ConfigurationError, QueryError, UnsupportedCapabilityError } from "./errors.js";
import { ModelManager } from "./entity/manager.js";
import { defaultSelectColumns } from "./query/builder.js";
import type { BaseEntity } from "./entity/base-entity.js";
import { finalizeMetadata } from "./metadata/finalize.js";
import { getDraft } from "./metadata/store.js";
import { defaultNamingStrategy, type NamingStrategy } from "./metadata/naming.js";
import type {
  ColumnMetadata,
  EntityMetadata,
  EntityTarget,
  LifecycleEvent,
} from "./metadata/types.js";
import type { DeleteOptions } from "./query/types.js";
import { dialectFor } from "./dialect/dialects.js";
import { currentORM, nextScopeSequence, registerORM, unregisterORM } from "./scope.js";
import type { OrmSchema } from "./schema/types.js";
import { compileSQL, SQLFragment } from "./sql/fragment.js";
import { createSQLTag, type SQLTag } from "./sql/tag.js";
import { uuidv7 } from "./uuid.js";

interface ScopeContext {
  readonly sequence: number;
  readonly root: ORM;
  readonly orm: ORM;
  readonly driver: Driver;
  readonly transactionDepth: number;
}

interface LoadedRelation {
  readonly value: unknown;
  readonly items?: readonly unknown[];
  /** The query had a `where` or `limit`, so rows can be missing. */
  readonly partial: boolean;
}

interface EntityState {
  readonly metadata: EntityMetadata;
  readonly original: Record<string, unknown>;
  readonly raw: Record<string, unknown>;
  readonly loaded: Map<string, LoadedRelation>;
  isNew: boolean;
}

export interface ORMOptions {
  readonly adapter: Adapter;
  readonly entities: readonly EntityTarget[];
  readonly namingStrategy?: NamingStrategy;
  readonly logger?: ORMLogger | ((event: import("./adapter/types.js").LoggerEvent) => void);
}

function serializeMetadata(metadata: EntityMetadata): OrmSchema["entities"][number] {
  return {
    modelName: metadata.modelName,
    tableName: metadata.tableName,
    ...(metadata.renamedFrom === undefined ? {} : { renamedFrom: metadata.renamedFrom }),
    columns: metadata.columns.map(({ reflectedType: _reflectedType, ...column }) => column),
    relations: metadata.relations.map(({ target: _target, ...relation }) => relation),
    indexes: metadata.indexes,
    virtual: metadata.virtual,
    ...(metadata.model === undefined ? {} : { model: metadata.model }),
  };
}

function inferOperation(text: string): QueryOperation {
  const keyword = /^\s*(\w+)/.exec(text)?.[1]?.toLowerCase();
  if (keyword === "select" || keyword === "with" || keyword === "pragma" || keyword === "show") return "select";
  if (keyword === "insert") return "insert";
  if (keyword === "update") return "update";
  if (keyword === "delete") return "delete";
  if (["create", "alter", "drop", "truncate"].includes(keyword ?? "")) return "ddl";
  return "raw";
}

export class ORM {
  readonly driver: Driver;
  readonly tooling: Adapter["tooling"];
  readonly metadata: readonly EntityMetadata[];
  readonly sql: SQLTag;
  private readonly metadataByTarget = new Map<EntityTarget, EntityMetadata>();
  private readonly metadataByName = new Map<string, EntityMetadata>();
  private readonly managers = new Map<EntityTarget, ModelManager<BaseEntity>>();
  private readonly states = new WeakMap<object, EntityState>();
  private readonly scope: ScopeStorage<ScopeContext> | undefined;
  private readonly fallbackScopes: ScopeContext[] = [];
  private readonly logger?: ORMOptions["logger"];
  private closed = false;

  constructor(options: ORMOptions) {
    if (!options.adapter?.driver) throw new ConfigurationError("createORM() requires an adapter.");
    this.driver = options.adapter.driver;
    this.tooling = options.adapter.tooling;
    this.scope = options.adapter.scope as ScopeStorage<ScopeContext> | undefined;
    this.logger = options.logger;
    this.metadata = finalizeMetadata(options.entities, options.namingStrategy ?? defaultNamingStrategy);
    for (const metadata of this.metadata) {
      for (const column of metadata.columns) {
        if (column.generated === "identity" && !this.inspectCapabilities().generated.identity) {
          throw new UnsupportedCapabilityError(`generated identity ${metadata.modelName}.${column.propertyName}`, this.driver.dialect);
        }
        if (column.generated === "increment" && this.driver.dialect === "sqlite" && (!column.primary || column.logicalType !== "integer")) {
          throw new UnsupportedCapabilityError(`SQLite integer primary increment ${metadata.modelName}.${column.propertyName}`, this.driver.dialect);
        }
        if (column.array && this.driver.dialect !== "postgres") {
          throw new UnsupportedCapabilityError(`native array ${metadata.modelName}.${column.propertyName}`, this.driver.dialect);
        }
      }
      if (metadata.model === "document" && !this.driver.capabilities.documents) {
        throw new UnsupportedCapabilityError(`document entity ${metadata.modelName} (document tables need the RomeDB adapter)`, this.driver.dialect);
      }
      this.metadataByTarget.set(metadata.target, metadata);
      for (const replaced of metadata.replaces) this.metadataByTarget.set(replaced, metadata);
      this.metadataByName.set(metadata.modelName, metadata);
    }
    this.sql = createSQLTag((fragment) => this.executeFragment<unknown>(fragment));
    registerORM(this);
  }

  run<T>(callback: () => T): T {
    this.assertOpen();
    const current = this.context();
    if (current?.root === this && currentORM() === current.orm) return callback();
    const context: ScopeContext = current?.root === this
      ? { ...current, sequence: nextScopeSequence() }
      : { sequence: nextScopeSequence(), root: this, orm: this, driver: this.driver, transactionDepth: 0 };
    if (this.scope) return this.scope.run(context, callback);
    this.fallbackScopes.push(context);
    let result: T;
    try {
      result = callback();
    } catch (cause) {
      this.fallbackScopes.pop();
      throw cause;
    }
    if (result instanceof Promise) {
      return result.finally(() => {
        const index = this.fallbackScopes.lastIndexOf(context);
        if (index >= 0) this.fallbackScopes.splice(index, 1);
      }) as T;
    }
    this.fallbackScopes.pop();
    return result;
  }

  inspectMetadata() { return inspectFinalizedMetadata(this.metadata); }

  inspectCapabilities() {
    const descriptor = Object.getOwnPropertyDescriptor(this.tooling ?? {}, "provider");
    return inspectProviderCapabilities(this.driver, descriptor && "value" in descriptor ? descriptor.value : undefined);
  }

  async transaction<T>(callback: () => Promise<T>): Promise<T> {
    this.assertOpen();
    const current = this.context();
    if (!current) return this.run(() => this.transaction(callback));
    if (current.transactionDepth > 0) {
      if (!current.driver.capabilities.savepoints) {
        throw new UnsupportedCapabilityError("nested transactions/savepoints", current.driver.dialect);
      }
      const savepoint = `cossack_sp_${current.transactionDepth + 1}`;
      await current.driver.execute({ text: `SAVEPOINT ${savepoint}`, parameters: [] }, "raw");
      const nested: ScopeContext = { ...current, sequence: nextScopeSequence(), transactionDepth: current.transactionDepth + 1 };
      try {
        const result = await this.runContext(nested, callback);
        await current.driver.execute({ text: `RELEASE SAVEPOINT ${savepoint}`, parameters: [] }, "raw");
        return result;
      } catch (cause) {
        await current.driver.execute({ text: `ROLLBACK TO SAVEPOINT ${savepoint}`, parameters: [] }, "raw");
        throw cause;
      }
    }
    if (!current.driver.capabilities.transactions || !current.driver.transaction) {
      throw new UnsupportedCapabilityError("interactive transactions", current.driver.dialect);
    }
    return current.driver.transaction(async (transactionDriver) => {
      const transactionORM = this.scopedClone(transactionDriver);
      const context: ScopeContext = { sequence: nextScopeSequence(), root: this, orm: transactionORM, driver: transactionDriver, transactionDepth: 1 };
      return this.runContext(context, callback);
    });
  }

  runWithDriver<T>(driver: Driver, callback: (orm: ORM) => T): T {
    this.assertOpen();
    const orm = this.scopedClone(driver);
    Object.defineProperty(orm, "managers", { value: new Map() });
    Object.defineProperty(orm, "states", { value: new WeakMap() });
    return this.runContext({ sequence: nextScopeSequence(), root: this, orm, driver, transactionDepth: 0 }, () => callback(orm));
  }

  async reserve<T>(callback: () => Promise<T>): Promise<T> {
    const current = this.context();
    if (!current) return this.run(() => this.reserve(callback));
    if (!current.driver.capabilities.reserveConnection || !current.driver.reserve) {
      throw new UnsupportedCapabilityError("connection reservation", current.driver.dialect);
    }
    return current.driver.reserve(async (reservedDriver) => {
      const reservedORM = this.scopedClone(reservedDriver);
      return this.runContext({ ...current, sequence: nextScopeSequence(), orm: reservedORM, driver: reservedDriver }, callback);
    });
  }

  model<T extends BaseEntity>(target: EntityTarget<T>): ModelManager<T> {
    const scoped = this.currentScopedORM();
    if (scoped !== this) return scoped.model(target);
    const metadata = this.metadataByTarget.get(target);
    if (metadata && metadata.target !== target) return this.model(metadata.target as EntityTarget<T>);
    if (!metadata) {
      const other = this.metadata.find(item => item.tableName === getDraft(target)?.options.tableName);
      throw new ConfigurationError(
        `${target.name} is not registered. ` + (other
          ? `${other.modelName} has the table ${other.tableName}. Make it extend this ${target.name}, or register this one.`
          : "Add it to createORM({ entities: [...] })."),
      );
    }
    let manager = this.managers.get(target) as ModelManager<T> | undefined;
    if (!manager) {
      manager = new ModelManager(this, target, metadata);
      this.managers.set(target, manager as unknown as ModelManager<BaseEntity>);
    }
    return manager;
  }

  schema(): OrmSchema {
    return Object.freeze({
      version: 1,
      dialect: this.driver.dialect,
      entities: Object.freeze(this.metadata.map(serializeMetadata)),
    });
  }

  async introspect(): Promise<OrmSchema> {
    if (!this.driver.introspect) {
      throw new UnsupportedCapabilityError("schema introspection", this.driver.dialect);
    }
    return this.driver.introspect();
  }

  async executeFragment<Row = Record<string, unknown>>(
    fragment: SQLFragment<unknown>,
    operation?: QueryOperation,
    signal?: AbortSignal,
  ): Promise<QueryResult<Row>> {
    this.assertOpen();
    const scoped = this.currentScopedORM();
    if (scoped !== this) return scoped.executeFragment(fragment, operation, signal);
    const compiled = compileSQL(fragment, dialectFor(this.driver.dialect));
    const finalOperation = operation ?? inferOperation(compiled.text);
    if (compiled.parameters.length > this.driver.capabilities.parameterLimit) {
      throw new UnsupportedCapabilityError("query parameter limit", this.driver.dialect);
    }
    const start = performance.now();
    try {
      const result = await this.driver.execute<Row>(compiled, finalOperation, signal);
      this.log(() => ({
        sql: redactSqlStructure(compiled.text),
        parameters: Object.freeze(compiled.parameters.map(redact)),
        durationMs: performance.now() - start,
        dialect: this.driver.dialect,
        operation: finalOperation, provider: this.inspectCapabilities().provider, outcome: "success",
      }));
      return result as QueryResult<Row>;
    } catch (cause) {
      this.log(() => ({
        sql: redactSqlStructure(compiled.text),
        parameters: Object.freeze(compiled.parameters.map(redact)),
        durationMs: performance.now() - start,
        dialect: this.driver.dialect,
        operation: finalOperation, provider: this.inspectCapabilities().provider, outcome: "failure", code: "COSSACK_DATABASE_QUERY_FAILED",
      }));
      throw cause instanceof QueryError
        ? cause
        : new QueryError(`Failed to execute ${finalOperation} query.`, compiled.text, cause);
    }
  }

  encode(column: ColumnMetadata, value: unknown): unknown {
    return encodeValue(column, value, this.driver.dialect);
  }

  /** Makes an entity from a database row. A property in `hidden` stays undefined, also when the row has its column. */
  async hydrate<T extends BaseEntity>(
    metadata: EntityMetadata,
    row: Record<string, unknown>,
    hidden?: ReadonlySet<string>,
  ): Promise<T> {
    const entity = new metadata.target() as T;
    const snapshot: Record<string, unknown> = {};
    for (const column of metadata.columns) {
      if (!(column.columnName in row) || hidden?.has(column.propertyName)) {
        // Set unloaded columns to undefined, or save() writes a class field default to the database.
        (entity as unknown as Record<string, unknown>)[column.propertyName] = undefined;
        continue;
      }
      const value = decodeValue(column, row[column.columnName]);
      (entity as unknown as Record<string, unknown>)[column.propertyName] = value;
      snapshot[column.propertyName] = cloneValue(value);
    }
    const raw = { ...row };
    for (const column of metadata.columns) {
      if (column.recordTable && column.columnName in raw) raw[column.columnName] = decodeValue(column, raw[column.columnName]);
    }
    this.states.set(entity, {
      metadata,
      original: snapshot,
      raw,
      loaded: new Map(),
      isNew: false,
    });
    await this.invokeHooks(entity, metadata, "after-load");
    return entity;
  }

  markNew(entity: BaseEntity, metadata: EntityMetadata): void {
    this.states.set(entity, { metadata, original: {}, raw: {}, loaded: new Map(), isNew: true });
  }

  async save<T extends BaseEntity>(entity: T): Promise<T> {
    const state = this.stateFor(entity);
    const { metadata } = state;
    if (state.isNew) {
      await this.invokeHooks(entity, metadata, "before-insert");
      const now = new Date();
      for (const column of metadata.columns) {
        if (column.createDate || column.updateDate) {
          (entity as unknown as Record<string, unknown>)[column.propertyName] ??= now;
        }
        if (column.version) (entity as unknown as Record<string, unknown>)[column.propertyName] ??= 1;
        if (column.generated === "uuid") {
          (entity as unknown as Record<string, unknown>)[column.propertyName] ??= uuidv7();
        }
      }
      await this.saveCascades(entity, metadata, "insert");
      this.syncRelationColumns(entity, metadata);
      const values = this.persistedValues(entity, metadata, "insert");
      const query = this.model(metadata.target).insertQuery(values);
      if (this.driver.capabilities.returning) {
        query.returning(...metadata.columns.map((column) => column.propertyName) as never[]);
      }
      const result = await query.execute<Record<string, unknown>>();
      if (result.rows[0]) this.applyRow(entity, metadata, result.rows[0]);
      else if (metadata.primaryColumns.length === 1 && result.meta.lastInsertId !== undefined) {
        const primary = metadata.primaryColumns[0]!;
        (entity as unknown as Record<string, unknown>)[primary.propertyName] = decodeValue(primary, result.meta.lastInsertId);
      }
      state.isNew = false;
      this.refreshSnapshot(entity, state);
      await this.syncJoinTables(entity, metadata, "insert");
      await this.invokeHooks(entity, metadata, "after-insert");
      return entity;
    }

    await this.invokeHooks(entity, metadata, "before-update");
    this.assertCompleteRelations(entity, state);
    await this.saveCascades(entity, metadata, "update");
    this.syncRelationColumns(entity, metadata, state);
    const changes: Record<string, unknown> = {};
    for (const column of metadata.columns) {
      if (!column.update || column.primary || column.updateDate || column.version) continue;
      const current = (entity as unknown as Record<string, unknown>)[column.propertyName];
      if (!equalValue(current, state.original[column.propertyName])) changes[column.propertyName] = current;
    }
    const updateDate = metadata.columns.find((column) => column.updateDate && column.update);
    if (updateDate && Object.keys(changes).length) {
      const now = new Date();
      (entity as unknown as Record<string, unknown>)[updateDate.propertyName] = now;
      changes[updateDate.propertyName] = now;
    }
    const version = metadata.columns.find((column) => column.version && column.update);
    const where = this.primaryWhere(entity, metadata);
    if (version && Object.keys(changes).length) {
      const oldVersion = Number(state.original[version.propertyName] ?? 1);
      (where as Record<string, unknown>)[version.propertyName] = oldVersion;
      changes[version.propertyName] = oldVersion + 1;
      (entity as unknown as Record<string, unknown>)[version.propertyName] = oldVersion + 1;
    }
    if (Object.keys(changes).length) {
      const result = await this.model(metadata.target).update(where, changes);
      if (version && result.meta.rowsAffected === 0) {
        throw new QueryError(`Optimistic lock failed for ${metadata.modelName}; the row was updated elsewhere.`);
      }
      this.refreshSnapshot(entity, state);
    }
    // Runs after the row update: a save that loses the optimistic lock keeps the winner's relations.
    const relationChanged = await this.syncJoinTables(entity, metadata, "update");
    for (const [property, { partial }] of [...state.loaded]) {
      const value = (entity as unknown as Record<string, unknown>)[property];
      this.rememberRelation(state, property, value, partial && !this.relationChanged(entity, state, property));
    }
    if (Object.keys(changes).length || relationChanged) {
      await this.invokeHooks(entity, metadata, "after-update");
    }
    return entity;
  }

  async remove<T extends BaseEntity>(entity: T, options: DeleteOptions = {}): Promise<T> {
    const state = this.stateFor(entity);
    await this.invokeHooks(entity, state.metadata, "before-remove");
    const softDelete = options.force ? undefined : state.metadata.columns.find((column) => column.deleteDate);
    if (softDelete) {
      (entity as unknown as Record<string, unknown>)[softDelete.propertyName] = new Date();
      await this.model(state.metadata.target).update(
        this.primaryWhere(entity, state.metadata),
        { [softDelete.propertyName]: (entity as unknown as Record<string, unknown>)[softDelete.propertyName] },
      );
    } else {
      await this.model(state.metadata.target).delete(this.primaryWhere(entity, state.metadata), { force: true });
    }
    await this.invokeHooks(entity, state.metadata, "after-remove");
    return entity;
  }

  async restore<T extends BaseEntity>(entity: T): Promise<T> {
    const state = this.stateFor(entity);
    const deleteDate = state.metadata.columns.find((column) => column.deleteDate);
    if (!deleteDate) throw new ConfigurationError(`${state.metadata.modelName}.restore() requires a @DeleteDateColumn().`);
    (entity as unknown as Record<string, unknown>)[deleteDate.propertyName] = null;
    await this.model(state.metadata.target).update(
      this.primaryWhere(entity, state.metadata),
      { [deleteDate.propertyName]: null },
    );
    state.original[deleteDate.propertyName] = null;
    return entity;
  }

  async reload<T extends BaseEntity>(entity: T): Promise<T> {
    const state = this.stateFor(entity);
    const record = entity as unknown as Record<string, unknown>;
    const defaults = new Set(defaultSelectColumns(state.metadata));
    const columns = state.metadata.columns.filter((column) =>
      defaults.has(column) || record[column.propertyName] !== undefined || state.original[column.propertyName] !== undefined);
    const fresh = await this.model(state.metadata.target).query().withDeleted()
      .addSelect(...columns.map((column) => column.propertyName) as never[])
      .where(this.primaryWhere(entity, state.metadata) as never)
      .getOne();
    if (!fresh) throw new QueryError(`Cannot reload missing ${state.metadata.modelName}.`);
    for (const column of columns) {
      (entity as unknown as Record<string, unknown>)[column.propertyName] =
        (fresh as unknown as Record<string, unknown>)[column.propertyName];
    }
    this.refreshSnapshot(entity, state);
    return entity;
  }

  metadataFor(target: EntityTarget): EntityMetadata {
    const metadata = this.metadataByTarget.get(target);
    if (!metadata) throw new ConfigurationError(`${target.name} is not registered. Add it to createORM({ entities: [...] }).`);
    return metadata;
  }

  /** The value of a column, also when the query loaded it only for a relation. */
  columnValue(entity: BaseEntity, column: ColumnMetadata): unknown {
    const value = (entity as unknown as Record<string, unknown>)[column.propertyName];
    if (value !== undefined) return value;
    const raw = this.states.get(entity)?.raw[column.columnName];
    return raw === undefined ? undefined : decodeValue(column, raw);
  }

  setRelation(entity: BaseEntity, property: string, value: unknown, partial: boolean): void {
    (entity as unknown as Record<string, unknown>)[property] = value;
    const state = this.states.get(entity);
    if (state) this.rememberRelation(state, property, value, partial);
  }

  private rememberRelation(state: EntityState, property: string, value: unknown, partial: boolean): void {
    state.loaded.set(property, { value, partial, ...(Array.isArray(value) ? { items: [...value] } : {}) });
  }

  private relationChanged(entity: BaseEntity, state: EntityState, property: string): boolean {
    const value = (entity as unknown as Record<string, unknown>)[property];
    const loaded = state.loaded.get(property);
    if (!loaded || value !== loaded.value) return true;
    return loaded.items !== undefined &&
      (loaded.items.length !== (value as unknown[]).length || loaded.items.some((item, index) => item !== (value as unknown[])[index]));
  }

  private assertCompleteRelations(entity: BaseEntity, state: EntityState): void {
    for (const relation of state.metadata.relations) {
      if (!relation.joinTable || !relation.cascade.includes("update") || !state.loaded.get(relation.propertyName)?.partial) continue;
      if (!this.relationChanged(entity, state, relation.propertyName)) continue;
      throw new ConfigurationError(
        `${state.metadata.modelName}.${relation.propertyName} was loaded with where or limit, so save() would delete the rows that are not in it. ` +
        "Load the whole relation to change it.",
      );
    }
  }

  isCurrentScope(): boolean {
    return this.context()?.root === this;
  }

  currentScopeSequence(): number {
    const context = this.context();
    return context?.root === this ? context.sequence : 0;
  }

  currentScopedORM(): ORM {
    return this.context()?.orm ?? this;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    unregisterORM(this);
    await this.driver.close();
  }

  private context(): ScopeContext | undefined {
    return this.scope?.get() ?? this.fallbackScopes.at(-1);
  }

  private runContext<T>(context: ScopeContext, callback: () => T): T {
    if (this.scope) return this.scope.run(context, callback);
    this.fallbackScopes.push(context);
    let result: T;
    try {
      result = callback();
    } catch (cause) {
      this.fallbackScopes.pop();
      throw cause;
    }
    if (result instanceof Promise) {
      return result.finally(() => {
        const index = this.fallbackScopes.lastIndexOf(context);
        if (index >= 0) this.fallbackScopes.splice(index, 1);
      }) as T;
    }
    this.fallbackScopes.pop();
    return result;
  }

  private scopedClone(driver: Driver): ORM {
    const clone = Object.create(this) as ORM;
    Object.defineProperty(clone, "driver", { value: driver, enumerable: true });
    Object.defineProperty(clone, "sql", {
      value: createSQLTag((fragment) => clone.executeFragment<unknown>(fragment)),
      enumerable: true,
    });
    return clone;
  }

  private stateFor(entity: BaseEntity): EntityState {
    let state = this.states.get(entity);
    if (!state) {
      const metadata = this.metadataByTarget.get(entity.constructor as EntityTarget);
      if (!metadata) throw new ConfigurationError(`${entity.constructor.name} is not a registered entity.`);
      state = { metadata, original: {}, raw: {}, loaded: new Map(), isNew: true };
      this.states.set(entity, state);
    }
    return state;
  }

  private persistedValues(
    entity: BaseEntity,
    metadata: EntityMetadata,
    mode: "insert" | "update",
  ): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    for (const column of metadata.columns) {
      if (!(mode === "insert" ? column.insert : column.update)) continue;
      const value = (entity as unknown as Record<string, unknown>)[column.propertyName];
      if (value === undefined && column.generated) continue;
      if (value !== undefined) values[column.propertyName] = value;
    }
    return values;
  }

  private primaryWhere(entity: BaseEntity, metadata: EntityMetadata): Record<string, unknown> {
    const where: Record<string, unknown> = {};
    for (const primary of metadata.primaryColumns) {
      const value = (entity as unknown as Record<string, unknown>)[primary.propertyName];
      if (value === undefined || value === null) {
        throw new ConfigurationError(`${metadata.modelName}.${primary.propertyName} is required for this operation.`);
      }
      where[primary.propertyName] = value;
    }
    return where;
  }

  private applyRow(entity: BaseEntity, metadata: EntityMetadata, row: Record<string, unknown>): void {
    for (const column of metadata.columns) {
      const raw = row[column.columnName] ?? row[column.propertyName];
      if (raw !== undefined) (entity as unknown as Record<string, unknown>)[column.propertyName] = decodeValue(column, raw);
    }
  }

  private refreshSnapshot(entity: BaseEntity, state: EntityState): void {
    for (const column of state.metadata.columns) {
      state.original[column.propertyName] = cloneValue(
        (entity as unknown as Record<string, unknown>)[column.propertyName],
      );
    }
  }

  private async invokeHooks(
    entity: BaseEntity,
    metadata: EntityMetadata,
    event: LifecycleEvent,
  ): Promise<void> {
    for (const method of metadata.hooks.get(event) ?? []) {
      const callback = (entity as unknown as Record<string, unknown>)[method];
      if (typeof callback === "function") await callback.call(entity);
    }
  }

  private async saveCascades(
    entity: BaseEntity,
    metadata: EntityMetadata,
    operation: "insert" | "update",
  ): Promise<void> {
    for (const relation of metadata.relations) {
      if (!relation.cascade.includes(operation)) continue;
      const value = (entity as unknown as Record<string, unknown>)[relation.propertyName];
      for (const related of Array.isArray(value) ? value : value ? [value] : []) {
        if (related && typeof related === "object" && "save" in related) {
          await (related as BaseEntity).save();
        }
      }
    }
  }

  private syncRelationColumns(
    entity: BaseEntity,
    metadata: EntityMetadata,
    state?: EntityState,
  ): void {
    const original = state?.original;
    const record = entity as unknown as Record<string, unknown>;
    for (const relation of metadata.relations) {
      if (!relation.owner || !relation.joinProperty || !relation.referencedProperty) continue;
      if (state?.loaded.has(relation.propertyName) && !this.relationChanged(entity, state, relation.propertyName)) continue;
      const related = record[relation.propertyName];
      if (related !== null && (!related || typeof related !== "object")) continue;
      const key = related === null ? null : (related as Record<string, unknown>)[relation.referencedProperty];
      if (key === undefined) continue;
      if (original && relation.joinProperty in original) {
        const current = record[relation.joinProperty];
        const stored = original[relation.joinProperty];
        if (!equalValue(current, stored) && equalValue(key ?? null, stored ?? null)) continue;
      }
      record[relation.joinProperty] = key;
    }
  }

  private async syncJoinTables(
    entity: BaseEntity,
    metadata: EntityMetadata,
    operation: "insert" | "update",
  ): Promise<boolean> {
    const record = entity as unknown as Record<string, unknown>;
    let changed = false;
    for (const relation of metadata.relations) {
      const join = relation.joinTable;
      if (!join || !relation.cascade.includes(operation)) continue;
      const related = record[relation.propertyName];
      if (!Array.isArray(related)) continue;
      const state = this.states.get(entity);
      if (operation === "update" && state?.loaded.has(relation.propertyName) && !this.relationChanged(entity, state, relation.propertyName)) continue;
      const ownerKey = record[join.referencedProperty];
      if (ownerKey === null || ownerKey === undefined) continue;
      const statements: { fragment: SQLFragment; operation: QueryOperation }[] = [{
        fragment: this.sql.fragment`DELETE FROM ${this.sql.id(join.name)} WHERE ${this.sql.id(join.joinColumn)} = ${ownerKey as never}`,
        operation: "delete",
      }];
      const rows = related.map((target) => ({
        [join.joinColumn]: ownerKey as import("./adapter/types.js").DatabaseValue,
        [join.inverseJoinColumn]:
          (target as Record<string, unknown>)[join.inverseReferencedProperty] as import("./adapter/types.js").DatabaseValue,
      }));
      const { parameterLimit, batchLimit } = this.driver.capabilities;
      const rowsPerStatement = Math.max(1, Math.min(batchLimit, Math.floor(parameterLimit / 2)));
      for (let index = 0; index < rows.length; index += rowsPerStatement) {
        statements.push({
          fragment: this.sql.fragment`INSERT INTO ${this.sql.id(join.name)} ${this.sql.values(rows.slice(index, index + rowsPerStatement))}`,
          operation: "insert",
        });
      }
      await this.executeAtomically(statements);
      changed = true;
    }
    return changed;
  }

  /** Runs statements as one transaction, or as one batch on D1 and RomeDB.
Use it for a check and a write that belong together, such as a counter with a limit. */
  async atomic(statements: readonly SQLFragment[]): Promise<readonly QueryResult[]> {
    const scoped = this.currentScopedORM();
    if (scoped !== this) return scoped.atomic(statements);
    return this.executeAtomically(statements.map((fragment) => ({ fragment, operation: inferOperation(compileSQL(fragment, dialectFor(this.driver.dialect)).text) })));
  }

  private async executeAtomically(
    statements: readonly { fragment: SQLFragment; operation: QueryOperation }[],
  ): Promise<readonly QueryResult[]> {
    const sequential = async () => {
      const results: QueryResult[] = [];
      for (const statement of statements) results.push(await this.executeFragment(statement.fragment, statement.operation));
      return results;
    };
    const driver = this.currentScopedORM().driver;
    if (statements.length < 2 || (this.context()?.transactionDepth ?? 0) > 0) return sequential();
    if (driver.capabilities.transactions && driver.transaction) return this.transaction(sequential);
    if (driver.capabilities.batch && driver.batch) {
      if (statements.length > driver.capabilities.batchLimit) {
        throw new UnsupportedCapabilityError(
          `atomic batch of ${statements.length} statements (limit ${driver.capabilities.batchLimit})`,
          driver.dialect,
        );
      }
      const dialect = dialectFor(driver.dialect);
      const compiled = statements.map((statement) => ({
        query: compileSQL(statement.fragment, dialect),
        operation: statement.operation,
      }));
      if (compiled.some(({ query }) => query.parameters.length > driver.capabilities.parameterLimit)) {
        throw new UnsupportedCapabilityError("query parameter limit", driver.dialect);
      }
      try {
        return await driver.batch(compiled);
      } catch (cause) {
        throw cause instanceof QueryError ? cause : new QueryError("Failed to execute batch.", compiled[0]!.query.text, cause);
      }
    }
    return sequential();
  }

  private log(build: () => import("./adapter/types.js").LoggerEvent): void {
    if (!this.logger) return;
    try {
      const event = build();
      if (typeof this.logger === "function") this.logger(Object.freeze(event));
      else this.logger.query(Object.freeze(event));
    } catch { }
  }

  private assertOpen(): void {
    if (this.closed) throw new ConfigurationError("This ORM instance is closed.");
  }
}

function redact(value: unknown): string {
  if (value === null) return "<null>";
  if (value instanceof Uint8Array) return `<binary:${value.byteLength}>`;
  if (value instanceof Date) return "<date>";
  return `<${typeof value}>`;
}

function cloneValue(value: unknown): unknown {
  if (value instanceof Date) return new Date(value);
  if (value instanceof Uint8Array) return value.slice();
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === "object") {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) copy[key] = cloneValue(item);
    return copy;
  }
  return value;
}

function equalValue(left: unknown, right: unknown): boolean {
  if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime();
  if (left instanceof Uint8Array && right instanceof Uint8Array) {
    return left.length === right.length && left.every((value, index) => value === right[index]);
  }
  if (left && right && typeof left === "object" && typeof right === "object") {
    return JSON.stringify(left) === JSON.stringify(right);
  }
  return Object.is(left, right);
}

export function createORM(options: ORMOptions): ORM {
  return new ORM(options);
}
