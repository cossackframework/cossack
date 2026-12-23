import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MigrationRunner, applyPendingMigrations, createORM, sql, type Migration } from "../src/index.js";
import type { Adapter } from "../src/adapter/types.js";
import { mysql, nodeSQLite, postgres } from "../src/runtime/node.js";
import { liveDatabaseUrls } from "./live-urls.js";

const { postgres: postgresUrl, mysql: mysqlUrl } = liveDatabaseUrls();
const names = ["001_race", "002_race", "003_race"];
const migrations: Migration[] = names.map((name, index) => ({
  name,
  up: ({ schema }) => {
    if (index === 0) schema.raw(sql.fragment`CREATE TABLE race_notes (id integer, note varchar(20))`);
    schema.raw(sql.fragment`INSERT INTO race_notes (id, note) VALUES (${index}, ${name})`);
    if (index === 2) schema.raw(sql.fragment`ALTER TABLE race_notes ADD COLUMN extra integer`);
  },
  down: () => {},
}));

async function race(open: () => Promise<Adapter>) {
  const servers = await Promise.all([1, 2, 3].map(async () => createORM({ adapter: await open(), entities: [] })));
  const [first] = servers;
  const clean = () => first!.run(async () => {
    await first!.sql`DROP TABLE IF EXISTS race_notes`;
    await first!.sql`DROP TABLE IF EXISTS _cossack_migrations`;
  });
  try {
    for (let round = 0; round < 3; round++) {
      await clean();
      const applied = await Promise.all(servers.map((orm) => applyPendingMigrations(orm, migrations)));
      expect(new Set(applied.flat()).size).toBe(applied.flat().length);
      await first!.run(async () => {
        const { rows } = await first!.sql<{ id: number }>`SELECT id FROM race_notes ORDER BY id`;
        expect(rows.map((row) => Number(row.id))).toEqual([0, 1, 2]);
        await new MigrationRunner(first!, migrations).check();
      });
    }
    await clean();
  } finally {
    await Promise.all(servers.map((orm) => orm.close()));
  }
}

describe("servers that start together", () => {
  it("apply each migration once on SQLite", async () => {
    const folder = mkdtempSync(path.join(tmpdir(), "cossack-race-"));
    try { await race(() => nodeSQLite({ filename: path.join(folder, "race.sqlite") })); }
    finally { rmSync(folder, { recursive: true }); }
  }, 30_000);
  it.skipIf(!postgresUrl)("apply each migration once on PostgreSQL", () => race(async () => postgres(postgresUrl!)), 30_000);
  it.skipIf(!mysqlUrl)("apply each migration once on MySQL", () => race(async () => mysql(mysqlUrl!)), 60_000);

  it("report a migration that fails", async () => {
    const orm = createORM({ adapter: await nodeSQLite(), entities: [] });
    const broken: Migration = { name: "004_broken", up: ({ schema }) => { schema.raw(sql.fragment`INSERT INTO missing_table VALUES (1)`); }, down: () => {} };
    try { await expect(applyPendingMigrations(orm, [...migrations, broken])).rejects.toThrow("004_broken"); }
    finally { await orm.close(); }
  }, 10_000);
});
