export { createORM, ORM, type ORMOptions } from "./orm.js";
export { BaseEntity } from "./entity/base-entity.js";
export { ModelManager } from "./entity/manager.js";
export { sql, createSQLTag, type SQLTag, type SQLInterpolation } from "./sql/tag.js";
export { atomic, currentDialect, modelMetadata } from "./atomic.js";
export { constraintViolation, type ConstraintViolation } from "./constraint-violation.js";
export { SQL, type SQLClient, type SQLOptions } from "./sql/client.js";
export {
  SQLFragment,
  compileSQL,
  isSQLFragment,
  type CompiledQuery,
  type ExecutableSQL,
  type SQLNode,
} from "./sql/fragment.js";
export {
  Entity,
  Column,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  VersionColumn,
  OneToOne,
  OneToMany,
  ManyToOne,
  ManyToMany,
  JoinColumn,
  JoinTable,
  Index,
  Unique,
  BeforeInsert,
  AfterInsert,
  BeforeUpdate,
  AfterUpdate,
  BeforeRemove,
  AfterRemove,
  AfterLoad,
} from "./metadata/decorators.js";
export {
  defaultNamingStrategy,
  snakeCase,
  type NamingStrategy,
} from "./metadata/naming.js";
export type {
  ColumnOptions,
  EntityMetadata,
  EntityOptions,
  EntityTarget,
  IndexOptions,
  JoinColumnOptions,
  JoinTableOptions,
  RelationOptions,
  Relation,
} from "./metadata/types.js";
export { SelectQueryBuilder, MutationQueryBuilder, defaultSelectColumns } from "./query/builder.js";
export {
  Equal,
  Not,
  MoreThan,
  MoreThanOrEqual,
  LessThan,
  LessThanOrEqual,
  Like,
  Contains,
  In,
  NotIn,
  IsNull,
  IsNotNull,
  type ColumnKey,
  type CreateValues,
  type EntityShape,
  type FindOperator,
  type FindOptions,
  type FindQuery,
  type FindWhere,
  type LoadedRelations,
  type LoadedRow,
  type NewRow,
  type OrderDirection,
  type RelationFindOptions,
  type RelationKey,
  type RelationListOptions,
  type RowOf,
  type WithRelations,
  type ReadOptions,
  type DeleteOptions,
} from "./query/types.js";
export { ExpressionBuilder } from "./query/expression.js";
export { RecordLink, isRecordLink, type RecordKey } from "./record-link.js";
export { defineConfig, type ORMConfig, type ORMTenantsConfig, type ORMToolingContext } from "./config.js";
export { SchemaBuilder } from "./schema/builder.js";
export { diffSchemas, describeOperation, reverseSchemaOperations } from "./schema/diff.js";
export { renderOperation, createTableDDL, columnDDL } from "./schema/ddl.js";
export type { SchemaDiff, SchemaOperation } from "./schema/operations.js";
export {
  ORM_SCHEMA_VERSION,
  type OrmSchema,
  type EntitySchema,
  type ColumnSchema,
  type RelationSchema,
  type IndexSchema,
  type LogicalType,
  type RelationKind,
  type EntityModel,
} from "./schema/types.js";
export { MigrationRunner } from "./migration/runner.js";
export { applyPendingMigrations } from "./migration/startup.js";
export { createTenantORMs, tenantUrl, TENANT_DATABASE, type TenantDatabase, type TenantORM, type TenantORMs, type TenantORMsOptions } from "./tenants.js";
export type {
  Migration,
  MigrationContext,
  MigrationOperation,
  DatabasePlanTarget,
  MigrationPlanEntry,
  MigrationPlanStatement,
  AppliedMigration,
  MigrationStatus,
  MigrationRehashResult,
} from "./migration/types.js";
export { SeederRunner } from "./seeding/runner.js";
export {
  defineSeeder,
  type Seeder,
  type SeederContext,
  type SeederFunction,
  type SeederInfo,
  type SeederPlanEntry,
  type SeederInput,
  type SeederResult,
  type SeederRunOptions,
  type SeederTransaction,
} from "./seeding/types.js";
export {
  ORMError,
  ConfigurationError,
  MetadataError,
  ScopeError,
  QueryError,
  RelationDepthError,
  UnsupportedCapabilityError,
  DestructiveSchemaChangeError,
  MigrationError,
  SeederError,
  isWriteConflict,
} from "./errors.js";
export type {
  Adapter,
  Driver,
  DriverCapabilities,
  QueryResult,
  QueryMeta,
  QueryOperation,
  ORMLogger,
} from "./adapter/types.js";

export { inspectProviderCapabilities, type ProviderCapabilityReport } from './runtime-capabilities.js';
export { inspectFinalizedMetadata, type EntityInspection } from './metadata/inspection.js';
