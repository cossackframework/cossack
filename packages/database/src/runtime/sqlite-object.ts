import type { Adapter, BatchStatement, Driver, DriverCapabilities, QueryOperation, QueryResult } from "../adapter/types.js";
import type { CompiledQuery } from "../sql/fragment.js";
import { introspectSQLite } from "../schema/introspection.js";
import { capabilities, meta } from "./helpers.js";

export interface SQLiteObjectQuery {
  readonly text: string;
  readonly parameters: readonly unknown[];
}

export interface SQLiteObjectResult {
  readonly rows: Record<string, unknown>[];
  readonly changes: number;
  readonly lastInsertId: number;
}

export interface SQLiteObjectStub {
  execute(queries: readonly SQLiteObjectQuery[]): Promise<readonly SQLiteObjectResult[]>;
}

export class SQLiteObjectDriver implements Driver {
  readonly dialect = "sqlite" as const;
  readonly capabilities: DriverCapabilities = capabilities({
    transactions: false,
    savepoints: false,
    reserveConnection: false,
    parameterLimit: 100,
    batchLimit: 100,
  });

  constructor(private readonly stub: SQLiteObjectStub) {}

  async execute<Row = Record<string, unknown>>(query: CompiledQuery, operation: QueryOperation = "raw"): Promise<QueryResult<Row>> {
    const [result] = await this.batch([{ query, operation }]);
    return result as QueryResult<Row>;
  }

  async batch(statements: readonly BatchStatement[]): Promise<readonly QueryResult[]> {
    const start = performance.now();
    const results = await this.stub.execute(statements.map(({ query }) => ({ text: query.text, parameters: [...query.parameters] })));
    return results.map((result, index) => ({
      rows: result.rows,
      meta: meta("sqlite", statements[index]?.operation ?? "raw", start, { rowsAffected: result.changes, lastInsertId: result.lastInsertId }),
    }));
  }

  introspect() {
    return introspectSQLite((text, parameters = []) => this.execute({ text, parameters }, "select"), { excludedTablePrefixes: ["_cf_"] });
  }

  async close(): Promise<void> {}
}

/** The database in one Durable Object of a `SQLiteObject` class, such as `env.TENANTS.getByName("acme")`. */
export async function sqliteObject(stub: unknown): Promise<Adapter> {
  return { driver: new SQLiteObjectDriver(stub as SQLiteObjectStub) };
}
