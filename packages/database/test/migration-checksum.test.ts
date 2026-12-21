import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MigrationRunner, createORM, sql, type Migration } from "../src/index.js";
import { MemoryDriver } from "../src/adapter/memory.js";

// Build callbacks from exact source text: the test transform must not reformat them.
const fn = (source: string) => (0, eval)(`(${source})`) as NonNullable<Migration["up"]>;

const local = fn(`function up({ schema }) {
  // Create the table.
  schema.raw(sql.unsafe('CREATE TABLE "items" (id integer)'));
  schema.raw(helper({ a: 1, b: 2, }));
}`);
const bundled = fn(`function up({schema}){/* Create the table. */schema.raw(sql.unsafe("CREATE TABLE \\"items\\" (id integer)"))
schema.raw(helper({a:1,b:2}))}`);
const changed = fn(`function up({ schema }) {
  schema.raw(sql.unsafe('CREATE TABLE "things" (id integer)'));
  schema.raw(helper({ a: 1, b: 2 }));
}`);
const down = fn(`function down({ schema }) { schema.raw(sql.unsafe('DROP TABLE items')); }`);

async function checksumOf(migration: Migration, driver = new MemoryDriver()): Promise<string> {
  const orm = createORM({ adapter: { driver }, entities: [] });
  const [status] = await orm.run(() => new MigrationRunner(orm, [migration]).status({ readOnly: true }));
  await orm.close();
  return status!.checksum;
}

describe("migration checksums", () => {
  it("ignore comments, whitespace, semicolons, trailing commas and quote style in callback migrations", async () => {
    const first = await checksumOf({ name: "001_items", up: local, down });
    expect(await checksumOf({ name: "001_items", up: bundled, down })).toBe(first);
    expect(await checksumOf({ name: "001_items", up: changed, down })).not.toBe(first);
  });

  it("keep operation-based checksums unchanged", async () => {
    const migration: Migration = {
      name: "001_create_items",
      operations: {
        up: [sql.unsafe("CREATE TABLE items (id integer primary key)")],
        down: [sql.unsafe("DROP TABLE items")],
      },
    };
    expect(await checksumOf(migration)).toBe("0cb1d6e13e91990b70102b2a11c8da03465fc142f7ce84e8a037466a95c1ccf8");
  });

  it("hash only the operations of a migration that declares them, whatever its callbacks read as", async () => {
    const operations = { up: [sql.unsafe("CREATE TABLE items (id integer primary key)")], down: [sql.unsafe("DROP TABLE items")] };
    // A command reads the file; a server runs a bundle that renamed what the callback refers to.
    const fromFile: Migration = { name: "001_create_items", operations, up: fn("function up({ schema }) { for (const statement of up) schema.raw(statement); }"), down };
    const fromBundle: Migration = { name: "001_create_items", operations, up: fn("function up({schema}){for(const e of up$3)schema.raw(e)}"), down };
    const first = await checksumOf(fromFile);
    expect(await checksumOf(fromBundle)).toBe(first);
    expect(await checksumOf({ name: "001_create_items", operations })).toBe(first);
    expect(await checksumOf({ ...fromFile, operations: { ...operations, up: [sql.unsafe("CREATE TABLE things (id integer primary key)")] } })).not.toBe(first);

    // Earlier releases stored the callbacks' source with the operations: the same tool still reads that row as applied.
    const { digestEvidence } = await import("../src/migration/plan.js");
    const earlier = await digestEvidence({ name: fromFile.name, replaces: [], operations,
      up: Function.prototype.toString.call(fromFile.up), down: Function.prototype.toString.call(fromFile.down) });
    expect(earlier).not.toBe(first);
    const stateOf = async (migration: Migration) => {
      const driver = new MemoryDriver("sqlite", (query) => ({
        rows: query.text.startsWith("PRAGMA") ? [{ name: "name" }] : [{ name: migration.name, checksum: earlier, batch: 1, applied_at: "2026-01-01 00:00:00" }],
      }));
      const orm = createORM({ adapter: { driver }, entities: [] });
      try { return (await orm.run(() => new MigrationRunner(orm, [migration]).status({ readOnly: true })))[0]?.state; } finally { await orm.close(); }
    };
    expect(await stateOf(fromFile)).toBe("applied");
    // The other tool cannot know that source: `migration rehash` records the current checksum.
    expect(await stateOf(fromBundle)).toBe("changed");
  });

  it("accept the raw-source checksum stored by earlier releases for applied callback migrations", async () => {
    const migration: Migration = { name: "001_items", up: local, down };
    const legacy = createHash("sha256").update(
      `001_items\n[]\n${Function.prototype.toString.call(local)}\n${Function.prototype.toString.call(down)}`,
    ).digest("hex");
    const driver = new MemoryDriver("sqlite", (query) => ({
      rows: query.text.startsWith("PRAGMA")
        ? [{ name: "name" }]
        : [{ name: "001_items", checksum: legacy, batch: 1, applied_at: "2026-01-01 00:00:00" }],
    }));
    const orm = createORM({ adapter: { driver }, entities: [] });
    const [status] = await orm.run(() => new MigrationRunner(orm, [migration]).status({ readOnly: true }));
    expect(status?.state).toBe("applied");
    await orm.close();
  });
});
