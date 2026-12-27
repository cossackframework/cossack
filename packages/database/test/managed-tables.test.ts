import "reflect-metadata";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BaseEntity, Column, Entity, MigrationRunner, PrimaryColumn, applyPendingMigrations, createORM, sql, type Migration } from "../src/index.js";
import { nodeSQLite } from "../src/runtime/node.js";
import { accountMigrations, accountModels, cacheMigrations, cacheModels, Session, User } from "../src/tables/index.js";
import { runORMCommand } from "../src/tooling/index.js";

@Entity()
class Member extends User {
  @Column({ type: "varchar", length: 40, name: "phone", nullable: true })
  declare phone: string | null;
}

@Entity({ tableName: "posts" })
class Post extends BaseEntity {
  @PrimaryColumn({ type: "varchar", length: 40 })
  declare id: string;
}

const addPhone: Migration = {
  name: "0001_add_phone",
  operations: { up: [sql.fragment`ALTER TABLE users ADD COLUMN phone VARCHAR(40)`], down: [sql.fragment`ALTER TABLE users DROP COLUMN phone`] },
};
const migrations = [...accountMigrations, ...cacheMigrations];

describe("tables of the framework", () => {
  it("creates tables that match the models", async () => {
    const orm = createORM({ adapter: await nodeSQLite(), entities: [...accountModels, ...cacheModels] });
    await applyPendingMigrations(orm, migrations);
    const actual = await orm.introspect();
    for (const entity of orm.schema().entities) {
      const table = actual.entities.find(item => item.tableName === entity.tableName);
      expect(table?.columns.map(column => column.columnName).sort(), entity.tableName).toEqual(entity.columns.map(column => column.columnName).sort());
    }
    await orm.close();
  });

  it("uses a project's class that extends one of them, also where the package queries its own class", async () => {
    const orm = createORM({ adapter: await nodeSQLite(), entities: [...accountModels, Member] });
    expect(orm.schema().entities.filter(entity => entity.tableName === "users").map(entity => entity.modelName)).toEqual(["Member"]);
    await orm.run(async () => {
      expect(await new MigrationRunner(orm, [addPhone, ...migrations]).up()).toEqual([...migrations.map(item => item.name).sort(), "0001_add_phone"]);
      await Member.insert({ id: "u1", email: "a@example.com", phone: "123", createdAt: new Date(0) });
      const found = await User.findOne({ where: { id: "u1" }, with: { sessions: true } });
      expect(found).toBeInstanceOf(Member);
      expect((found as Member).phone).toBe("123");
      expect(found!.sessions).toEqual([]);
      await Session.insert({ id: "s1", userId: "u1", kind: "auth", expiresAt: new Date(0), createdAt: new Date(0) });
      const session = await Session.findOne({ where: { id: "s1" }, with: { user: true } });
      expect(session!.user).toBeInstanceOf(Member);
      const created = User.create({ id: "u2", email: "b@example.com" });
      expect(created).toBeInstanceOf(Member);
      await created.save();
      expect(await User.count()).toBe(2);
    });
    await orm.close();
  });

  it("applies a later package migration to a project that already has its own", async () => {
    const later: Migration = { name: "0010_add_locale", managed: true, operations: { up: [sql.fragment`ALTER TABLE users ADD COLUMN locale TEXT`], down: [sql.fragment`ALTER TABLE users DROP COLUMN locale`] } };
    const adapter = await nodeSQLite();
    const orm = createORM({ adapter, entities: [] });
    await orm.run(async () => {
      await new MigrationRunner(orm, [...migrations, addPhone]).up();
      const next = new MigrationRunner(orm, [...migrations, later, addPhone]);
      expect(await next.up()).toEqual(["0010_add_locale"]);
      await next.check();
      expect(await next.down()).toEqual(["0010_add_locale"]);
      expect(await next.down()).toEqual(["0001_add_phone"]);
    });
    await orm.close();
  });

  it("refuses two classes that extend the same entity, and names the class to extend", async () => {
    @Entity() class Other extends User {}
    const adapter = await nodeSQLite();
    expect(() => createORM({ adapter, entities: [...accountModels, Member, Other] })).toThrow("both extend User");
    @Entity({ tableName: "users" }) class Own extends BaseEntity { @PrimaryColumn({ type: "varchar" }) declare id: string; }
    expect(() => createORM({ adapter, entities: [...accountModels, Own] })).toThrow("extend its class");
    const orm = createORM({ adapter, entities: [Own] });
    await orm.run(async () => { expect(() => orm.model(User)).toThrow("Make it extend this User"); });
    await orm.close();
  });

  it("keeps a class with its own table name apart, with the inherited columns", async () => {
    @Entity({ tableName: "archived_posts" }) class ArchivedPost extends Post { @Column({ type: "text" }) declare reason: string; }
    const orm = createORM({ adapter: await nodeSQLite(), entities: [Post, ArchivedPost] });
    expect(orm.schema().entities.map(entity => [entity.tableName, entity.columns.map(column => column.columnName)])).toEqual([
      ["posts", ["id"]], ["archived_posts", ["id", "reason"]],
    ]);
    await orm.close();
  });
});

it("generates only the project's changes, and keeps the packages in a pruned list", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "cossack-managed-"));
  const run = async (...argv: string[]) => expect(await runORMCommand(["migration", ...argv], {
    cwd, configPath: resolve("test/fixtures/managed.config.ts"), stdout: () => undefined })).toBe(0);
  const read = (file: string) => readFile(join(cwd, "migrations", file), "utf8");
  const imports = "import { accountMigrations, cacheMigrations } from '@cossackframework/database/tables';";
  try {
    await mkdir(join(cwd, "migrations"));
    await writeFile(join(cwd, "migrations/index.ts"), `${imports}\n\nexport const migrations = [...accountMigrations, ...cacheMigrations] as const;\n`);
    await writeFile(join(cwd, "migrations/.cossack-schema.json"), JSON.stringify({ version: 1, dialect: "sqlite", entities: [] }));
    await run("generate", "0001_own");
    const source = await read("0001_own.ts");
    expect(source).toMatch(/ADD COLUMN \\"phone\\"/i);
    expect(source).toMatch(/CREATE TABLE \\"posts\\"/i);
    expect(source.match(/CREATE TABLE/gi)).toHaveLength(1);
    expect(source.match(/ADD COLUMN/gi)).toHaveLength(1);
    expect(await read("index.ts")).toContain("[...accountMigrations, ...cacheMigrations, migration_0001_own] as const");

    await run("squash", "0002_all", "--prune");
    const squashed = await read("0002_all.ts");
    expect(squashed).toContain('replaces: ["0001_own"]');
    expect(squashed.match(/CREATE TABLE/gi)).toHaveLength(1);
    expect(await read("index.ts")).toBe(`${imports}\nimport squashed from "./0002_all";\n\nexport const migrations = [...accountMigrations, ...cacheMigrations, squashed] as const;\n`);
  } finally { await rm(cwd, { recursive: true, force: true }); }
});
