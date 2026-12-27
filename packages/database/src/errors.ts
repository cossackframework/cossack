export class ORMError extends Error {
  override readonly name: string = "ORMError";
  constructor(message: string, override readonly cause?: unknown) {
    super(message);
  }
}

export class ConfigurationError extends ORMError {
  override readonly name = "ConfigurationError";
}

export class MetadataError extends ORMError {
  override readonly name = "MetadataError";
}

export class ScopeError extends ORMError {
  override readonly name = "ScopeError";
}

export class QueryError extends ORMError {
  override readonly name = "QueryError";
  constructor(
    message: string,
    readonly sql?: string,
    cause?: unknown,
  ) {
    super(message, cause);
  }
}

/** A query loads relations below the depth limit. No statement ran. */
export class RelationDepthError extends ORMError {
  override readonly name = "RelationDepthError";
  constructor(readonly path: string, readonly limit: number) {
    super(`${path} loads relations more than ${limit} levels deep. Load the deeper relations with a second query.`);
  }
}

export class UnsupportedCapabilityError extends ORMError {
  override readonly name = "UnsupportedCapabilityError";
  constructor(
    readonly capability: string,
    readonly dialect?: string,
  ) {
    super(
      `${capability} is not supported${dialect ? ` by the ${dialect} adapter` : ""}. ` +
        "Choose an adapter with this capability or use an explicitly supported operation.",
    );
  }
}

export class DestructiveSchemaChangeError extends ORMError {
  override readonly name = "DestructiveSchemaChangeError";
}

export class MigrationError extends ORMError {
  override readonly name = "MigrationError";
}

export class SeederError extends ORMError {
  override readonly name = "SeederError";
  constructor(
    readonly seederName: string,
    cause?: unknown,
  ) {
    const detail = cause instanceof Error ? `: ${cause.message}` : "";
    super(`Seeder "${seederName}" failed${detail}`, cause);
  }
}

const WRITE_CONFLICT_CODES = new Set<unknown>([
  "RDB_WRITE_CONFLICT",
  "SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", 5,
  "40001", "40P01",                             // PostgreSQL: serialization failure, deadlock
  "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", 1213, 1205,
]);

/** True when a write lost to another write or a lock. The statement changed nothing, so you can retry. */
export function isWriteConflict(error: unknown): boolean {
  for (let current = error, depth = 0; current && depth < 8; depth++) {
    const { code, errno, cause } = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (WRITE_CONFLICT_CODES.has(code) || WRITE_CONFLICT_CODES.has(errno)) return true;
    current = cause;
  }
  return false;
}
