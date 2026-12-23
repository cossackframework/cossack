import type { ORM } from "../orm.js";
import { MigrationRunner } from "./runner.js";
import type { Migration } from "./types.js";

/** Applies pending migrations. Call it once when the server starts, before the first query.
A RomeDB file has one owner, so the CLI cannot migrate it while the server runs. */
export async function applyPendingMigrations(orm: ORM, migrations: readonly Migration[]): Promise<readonly string[]> {
  return orm.run(async () => {
    const runner = new MigrationRunner(orm, migrations);
    const statuses = await runner.status({ readOnly: true });
    if (!statuses.some((status) => status.state !== "applied")) return [];
    try {
      return await runner.up();
    } catch (cause) {
      const after = await runner.status({ readOnly: true });
      if (after.some((status) => status.state !== "applied")) throw cause;
      return [];
    }
  });
}
