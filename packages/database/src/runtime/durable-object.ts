/** Import this module only from the Worker entry, because it imports `cloudflare:workers`. */
import { DurableObject } from "cloudflare:workers";
import type { SQLiteObjectQuery, SQLiteObjectResult } from "./sqlite-object.js";

/** A SQLite database in a Durable Object. Export a class of it for each kind of database, and open one with `sqliteObject()`. */
export class SQLiteObject<Env = unknown> extends DurableObject<Env> {
  /** Runs all statements, or none when one fails. */
  execute(queries: readonly SQLiteObjectQuery[]): SQLiteObjectResult[] {
    const { sql } = this.ctx.storage;
    return this.ctx.storage.transactionSync(() => queries.map(({ text, parameters }) => {
      const rows = [...sql.exec(text, ...parameters)];
      const [written] = [...sql.exec("SELECT changes() AS changes, last_insert_rowid() AS id")];
      return { rows, changes: Number(written?.["changes"] ?? 0), lastInsertId: Number(written?.["id"] ?? 0) };
    }));
  }

  /** Deletes every table and row. The database is empty when it is opened again. */
  async deleteDatabase(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
