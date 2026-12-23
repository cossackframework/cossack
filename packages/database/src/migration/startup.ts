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
    const applied = (items: typeof statuses) => items.filter((status) => status.state === "applied").length;
    let before = applied(statuses);
    for (;;) {
      try {
        return await runner.up();
      } catch (cause) {
        // Another server can apply the same migrations. Continue while the number of applied ones grows.
        let now = before;
        for (let waited = 0; now <= before; waited += 100) {
          if (waited > 3000) throw cause;
          if (waited) await new Promise((resolve) => setTimeout(resolve, 100));
          const after = await runner.status({ readOnly: true });
          now = applied(after);
          if (now === after.length) return [];
        }
        before = now;
      }
    }
  });
}
