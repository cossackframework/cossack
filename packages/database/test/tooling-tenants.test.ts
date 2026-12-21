import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runORMCommand } from "../src/tooling/index.js";

const configPath = resolve("test/fixtures/tenants.config.ts");

describe("migration commands for every tenant (--tenants)", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "cossack-tenants-tooling-"));
    process.env.COSSACK_TENANTS_FIXTURE_DIR = directory;
  });

  afterEach(async () => {
    delete process.env.COSSACK_TENANTS_FIXTURE_DIR;
    await rm(directory, { recursive: true, force: true });
  });

  const run = async (argv: string[], config = configPath) => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runORMCommand(argv, { configPath: config, stdout: message => stdout.push(message), stderr: message => stderr.push(message) });
    return { code, stdout, stderr };
  };
  const tables = (name: string) => {
    const db = new DatabaseSync(join(directory, `${name}.sqlite`), { readOnly: true });
    try { return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' ORDER BY name").all().map(row => row.name); } finally { db.close(); }
  };
  const addTenants = (rows: [database: string, slug: string, status: string][]) => {
    const db = new DatabaseSync(join(directory, "main.sqlite"));
    try { for (const row of rows) db.prepare("INSERT INTO tenants (database, slug, status) VALUES (?, ?, ?)").run(...row); } finally { db.close(); }
  };

  it("applies, lists and checks the migrations of the main database and then of each tenant", async () => {
    // Without tenants the main database is migrated and nothing else.
    expect(await run(["migration", "up", "--tenants"])).toMatchObject({ code: 0, stdout: ["Applied: 001_schema", "No tenants."] });
    addTenants([["acme", "acme", "active"], ["globex_inc", "globex-inc", "archived"], ["gone", "gone", "deleted"]]);

    // A tenant whose database is behind fails the check, by name, and the others are still checked.
    const behind = await run(["migration", "check", "--tenants"]);
    expect(behind.code).toBe(1);
    expect(behind.stdout).toEqual(expect.arrayContaining(["All migrations are applied and checksums match.", expect.stringContaining("[acme] failed: Migration check failed: 001_schema (pending)"), expect.stringContaining("[globex-inc] failed:")]));
    expect(behind.stderr.join("\n")).toContain("failed for 2 of 2 tenants: acme, globex-inc");

    const up = await run(["migration", "up", "--tenants"]);
    expect(up).toMatchObject({ code: 0, stdout: ["No pending migrations.", "[acme] Applied: 001_schema", "[globex-inc] Applied: 001_schema"] });
    expect(tables("acme")).toEqual(["notes", "tenants"]);
    expect(tables("globex_inc")).toEqual(["notes", "tenants"]);
    // A deleted tenant is not in the list: its database may be gone.
    expect(existsSync(join(directory, "gone.sqlite"))).toBe(false);

    expect((await run(["migration", "status", "--tenants"])).stdout).toEqual(["applied  001_schema", "[acme] applied  001_schema", "[globex-inc] applied  001_schema"]);
    expect((await run(["migration", "check", "--tenants"])).code).toBe(0);
    // Without the flag the command is about the main database only.
    expect((await run(["migration", "status"])).stdout).toEqual(["applied  001_schema"]);
  });

  it("gives one structured result with every tenant", async () => {
    // The JSON commands run in a process of their own, which reads the migration's source its own way: every step here is one.
    expect((await run(["migration", "up", "--json"])).code).toBe(0);
    addTenants([["acme", "acme", "active"]]);
    const result = await run(["migration", "up", "--tenants", "--json"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toHaveLength(1);
    expect(JSON.parse(result.stdout[0]!)).toMatchObject({ ok: true, command: "migration", action: "up",
      data: { applied: [], tenants: [{ database: "acme", slug: "acme", applied: ["001_schema"] }] } });
  });

  it("goes on after a tenant that fails, then fails and names it", async () => {
    await run(["migration", "up"]);
    addTenants([["Not A Name", "broken", "active"], ["zeta", "zeta", "active"]]);
    const result = await run(["migration", "up", "--tenants"]);
    expect(result.code).toBe(1);
    expect(result.stdout).toEqual(["No pending migrations.", '[broken] failed: "Not A Name" is not a tenant database name.', "[zeta] Applied: 001_schema"]);
    expect(result.stderr.join("\n")).toContain("failed for 1 of 2 tenants: broken");
    expect(tables("zeta")).toEqual(["notes", "tenants"]);
  });

  it("records the current checksums in every tenant's database (rehash --tenants)", async () => {
    await run(["migration", "up"]);
    addTenants([["acme", "acme", "active"], ["zeta", "zeta", "active"]]);
    await run(["migration", "up", "--tenants"]);
    // What another tool recorded for the same migration.
    const stored = (name: string, set?: string) => {
      const db = new DatabaseSync(join(directory, `${name}.sqlite`));
      try {
        if (set) db.prepare("UPDATE _cossack_migrations SET checksum = ?").run(set);
        return String(db.prepare("SELECT checksum FROM _cossack_migrations").get()!.checksum);
      } finally { db.close(); }
    };
    const current = stored("main");
    stored("acme", "0".repeat(64));
    const changed = await run(["migration", "up", "--tenants"]);
    expect(changed.code).toBe(1);
    expect(changed.stdout).toEqual(expect.arrayContaining(["[acme] failed: Applied migration 001_schema has a changed checksum.", "[zeta] No pending migrations."]));

    const preview = await run(["migration", "rehash", "001_schema", "--tenants", "--dry-run"]);
    expect(preview.stdout).toContain(`[acme] Would rehash: 001_schema (${"0".repeat(64)} -> ${current})`);
    expect(stored("acme")).toBe("0".repeat(64));
    const rehashed = await run(["migration", "rehash", "001_schema", "--tenants"]);
    expect(rehashed.code).toBe(0);
    expect(rehashed.stdout).toContain(`[acme] Rehashed: 001_schema (${"0".repeat(64)} -> ${current})`);
    expect(stored("acme")).toBe(current);
    expect((await run(["migration", "check", "--tenants"])).code).toBe(0);
  });

  it("refuses --tenants without tenants in the configuration, with --dry-run and for other actions", async () => {
    expect((await run(["migration", "up", "--tenants", "--dry-run"])).stderr.join("\n")).toContain("--tenants applies to migration up, status, check and rehash");
    expect((await run(["migration", "down", "--tenants"])).stderr.join("\n")).toContain("Unknown migration down option --tenants");
    const result = await run(["migration", "up", "--tenants"], resolve("test/fixtures/context.config.ts"));
    expect(result.code).toBe(1);
    expect(result.stderr.join("\n")).toContain("--tenants needs `tenants` in orm.config.ts");
  });
});
