import "reflect-metadata";
import { AsyncLocalStorage } from "node:async_hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BaseEntity, Column, createORM, createTenantORMs, Entity, PrimaryGeneratedColumn, QueryError, type Migration, type TenantORMs } from "../src/index.js";
import type { Adapter } from "../src/adapter/types.js";
import { createAsyncLocalScope } from "../src/adapter/scope.js";
import { postgres, postgresSchema } from "../src/runtime/node.js";
import { sqliteObject } from "../src/runtime/cloudflare.js";
import { liveDatabaseUrls } from "./live-urls.js";
import { sqliteObjects } from "./sqlite-object.js";

@Entity({ tableName: "tenant_notes" })
class TenantNote extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar", unique: true }) declare title: string;
  @Column({ type: "blob", nullable: true }) declare body: Uint8Array | null;
}

const migrations: Migration[] = [{
  name: "0001_notes",
  up: ({ orm, schema }) => { schema.createTable(orm.schema().entities[0]!); },
}];

function suite(open: (name: string) => Promise<Adapter>): { readonly tenants: TenantORMs; inTenant<T>(name: string, work: () => Promise<T>): Promise<T> } {
  const tenants = createTenantORMs({
    adapter: async (tenant) => ({ ...await open(tenant.database), scope: createAsyncLocalScope(new AsyncLocalStorage()) }),
    entities: [TenantNote], migrations, perRequest: true,
  });
  return {
    tenants,
    async inTenant(name, work) {
      const { orm, release } = await tenants.open({ database: name, slug: name });
      try { return await orm.run(work); } finally { await release(); }
    },
  };
}

describe("a Durable Object per tenant", () => {
  let objects: Awaited<ReturnType<typeof sqliteObjects>>;
  beforeAll(async () => { objects = await sqliteObjects(); }, 60_000);
  afterAll(() => objects?.dispose());

  it("creates and migrates each tenant's database when it is first opened, and keeps the tenants apart", async () => {
    const { inTenant } = suite(async (name) => sqliteObject(objects.open(name)));
    await inTenant("acme", () => TenantNote.create({ title: "Acme", body: new Uint8Array([0, 255, 7]) }).save());
    await inTenant("globex", () => TenantNote.create({ title: "Globex", body: null }).save());
    expect((await inTenant("acme", () => TenantNote.find())).map(({ title, body }) => ({ title, body }))).toEqual([{ title: "Acme", body: new Uint8Array([0, 255, 7]) }]);
    expect((await inTenant("globex", () => TenantNote.find())).map((note) => note.title)).toEqual(["Globex"]);

    await objects.open("acme").deleteDatabase();
    const again = suite(async (name) => sqliteObject(objects.open(name)));
    expect(await again.inTenant("acme", () => TenantNote.find())).toEqual([]);
    expect(await again.inTenant("globex", () => TenantNote.count())).toBe(1);
  });

  it("writes nothing when one statement of a batch fails", async () => {
    const { inTenant, tenants } = suite(async (name) => sqliteObject(objects.open(name)));
    const { orm } = await tenants.open({ database: "batch", slug: "batch" });
    const insert = { text: "INSERT INTO tenant_notes (title) VALUES (?)", parameters: ["same"] };
    await expect(orm.driver.batch!([{ query: insert }, { query: insert }])).rejects.toThrow(/UNIQUE/);
    expect(await inTenant("batch", () => TenantNote.count())).toBe(0);
    const [first, second] = await orm.driver.batch!([{ query: insert, operation: "insert" }, { query: { text: "UPDATE tenant_notes SET title = 'x' WHERE id = 99", parameters: [] }, operation: "update" }]);
    expect([first?.meta.rowsAffected, first?.meta.lastInsertId, second?.meta.rowsAffected]).toEqual([1, 1, 0]);
  });
});

const { postgres: postgresUrl } = liveDatabaseUrls();

describe.skipIf(!postgresUrl)("a PostgreSQL schema per tenant", () => {
  const schemas = ["tenant_acme-labs", "tenant_globex"];
  const drop = async () => {
    const main = await postgres(postgresUrl!);
    for (const schema of schemas) await main.driver.execute({ text: `DROP SCHEMA IF EXISTS "${schema}" CASCADE`, parameters: [] });
    await main.driver.close();
  };
  beforeAll(drop);
  afterAll(drop);

  it("creates and migrates each tenant's schema, and reads no table of another one", async () => {
    const { inTenant, tenants } = suite((name) => postgresSchema(postgresUrl!, `tenant_${name}`));
    await inTenant("acme-labs", () => TenantNote.create({ title: "Acme", body: null }).save());
    await inTenant("globex", () => TenantNote.create({ title: "Globex", body: null }).save());
    expect((await inTenant("acme-labs", () => TenantNote.find())).map((note) => note.title)).toEqual(["Acme"]);
    const { orm, release } = await tenants.open({ database: "globex", slug: "globex" });
    expect((await orm.driver.introspect!()).entities.map((entity) => entity.tableName)).toEqual(["tenant_notes"]);
    await release();

    const main = createORM({ adapter: await postgres(postgresUrl!), entities: [TenantNote] });
    await expect(main.run(() => TenantNote.find())).rejects.toThrow(QueryError);
    await main.close();
  });

  it("refuses a schema name that needs escaping", async () => {
    await expect(postgresSchema(postgresUrl!, 'a"; DROP SCHEMA public')).rejects.toThrow("A schema name has");
  });
});
