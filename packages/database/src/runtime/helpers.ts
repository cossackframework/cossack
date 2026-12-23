import type {
  DriverCapabilities,
  QueryMeta,
  QueryOperation,
} from "../adapter/types.js";

export function capabilities(
  overrides: Partial<DriverCapabilities> = {},
): DriverCapabilities {
  return Object.freeze({
    transactions: true,
    savepoints: true,
    returning: true,
    batch: true,
    reserveConnection: true,
    cancellation: false,
    parameterLimit: 32_767,
    batchLimit: 1_000,
    ...overrides,
  });
}

export function meta(
  dialect: "sqlite" | "postgres" | "mysql",
  operation: QueryOperation,
  start: number,
  extras: Partial<Pick<QueryMeta, "rowsAffected" | "lastInsertId">> = {},
): QueryMeta {
  return {
    durationMs: performance.now() - start,
    dialect,
    operation,
    ...extras,
  };
}

/** True for `WITH … INSERT`, `UPDATE` or `DELETE`, which reads no rows without `RETURNING`. */
export function withWrites(text: string): boolean {
  return /^\s*WITH\b/i.test(text) &&
    /\b(?:INSERT|REPLACE\s+INTO|UPDATE|DELETE)\b/i.test(text.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|--[^\n]*|\/\*[\s\S]*?\*\//g, " "));
}

/** Keeps the error of the transaction when the rollback fails too, such as on a lost connection. */
export async function rollback(run: () => unknown): Promise<boolean> {
  try { await run(); return true; } catch { return false; }
}

/** MySQL cannot prepare SAVEPOINT statements, so they use `query()`. */
export function isMySQLSavepointControl(query: { readonly text: string; readonly parameters: readonly unknown[] }): boolean {
  return query.parameters.length === 0 &&
    /^\s*(?:SAVEPOINT|RELEASE\s+SAVEPOINT|ROLLBACK\s+TO\s+SAVEPOINT)\b/i.test(query.text);
}

type PostgresTypeParser = (value: string) => unknown;

export interface PostgresTypes {
  getTypeParser(oid: number, format?: string): PostgresTypeParser;
}

const POSTGRES_DATE = 1082;
const POSTGRES_TIMESTAMP = 1114;

/** node-postgres reads DATE and TIMESTAMP in the local time zone. The ORM reads them as UTC. */
export function postgresTypes(fallback: PostgresTypes): PostgresTypes {
  return {
    getTypeParser(oid, format = "text") {
      const parse = fallback.getTypeParser(oid, format);
      if (format !== "text") return parse;
      if (oid === POSTGRES_DATE) {
        return (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00.000Z`) : parse(value);
      }
      if (oid === POSTGRES_TIMESTAMP) {
        return (value) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)
          ? new Date(`${value.replace(" ", "T")}Z`) : parse(value);
      }
      return parse;
    },
  };
}
