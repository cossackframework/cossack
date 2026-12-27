import type { DialectName, QueryResult } from "./adapter/types.js";
import { ScopeError } from "./errors.js";
import type { EntityMetadata, EntityTarget } from "./metadata/types.js";
import { currentORM } from "./scope.js";
import type { SQLFragment } from "./sql/fragment.js";

function scopedORM(what: string) {
  const orm = currentORM();
  if (!orm) throw new ScopeError(`${what} was used outside an ORM.run() scope.`);
  return orm;
}

/** Runs statements as one transaction, or as one batch on D1 and RomeDB. */
export function atomic(statements: readonly SQLFragment[]): Promise<readonly QueryResult[]> {
  return scopedORM("atomic()").atomic(statements);
}

export function currentDialect(): DialectName {
  return scopedORM("currentDialect()").driver.dialect;
}

/** The table, columns and relations of a model, in the ORM of this request. */
export function modelMetadata(target: EntityTarget<any>): EntityMetadata {
  return scopedORM("modelMetadata()").model(target).metadata;
}
