import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cloudflareCommand, createCloudflareToolingPlatform, createD1ToolingAdapter, readD1ToolingBindings } from "../src/tooling/cloudflare.js";
import type { ORMToolingContext } from "../src/config.js";
import { createORM } from "../src/orm.js";
import { MigrationRunner } from "../src/migration/runner.js";

const roots: string[] = [];
const CONFIG = `
import { bindings, defineConfig } from 'cf/config';
export default defineConfig(({ mode }) => ({ worker: {
  name: 'fixture', compatibilityDate: '2026-06-06',
  env: {
    DB: bindings.d1({ name: mode + '-db' }),
    LEDGER: bindings.d1({ id: '11111111-1111-1111-1111-111111111111' }),
    APP_URL: bindings.text('https://' + mode + '.test'),
    TOKEN: bindings.secret(),
    HYPERDRIVE: bindings.hyperdrive({ id: 'x', dev: { connectionString: 'postgres://local' } }),
  },
} }));`;
async function fixture(target: "local" | "remote" = "local", config = CONFIG): Promise<ORMToolingContext> {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "cossack-d1-tooling-")));
  roots.push(cwd);
  await symlink(resolve(import.meta.dirname, "../../../node_modules"), join(cwd, "node_modules"), "junction");
  await writeFile(join(cwd, "package.json"), '{"type":"module"}');
  await writeFile(join(cwd, "cloudflare.config.ts"), config);
  return { cwd, configPath: join(cwd, "orm.config.ts"), target, readOnly: false };
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

describe("local D1 tooling", () => {
  it("migrates the database file that the development server uses", async () => {
    const context = await fixture();
    const adapter = await createD1ToolingAdapter(context);
    try {
      const orm = createORM({ adapter, entities: [] });
      const runner = new MigrationRunner(orm, [{ name: "example", up({ orm, schema }) { schema.raw(orm.sql.unsafe("CREATE TABLE example (id integer)")); }, down({ schema }) { schema.dropTable("example"); } }]);
      await runner.up();
      expect((await adapter.driver.introspect!()).entities.map(entity => entity.tableName)).toContain("example");
      expect(adapter.tooling).toMatchObject({ target: "local", binding: "DB", databaseName: "development-db" });
    } finally { await adapter.driver.close(); await adapter.driver.close(); }
    // Miniflare's name for the ID "DB-fixture".
    const files = await readdir(join(context.cwd, ".cloudflare/state/v3/d1/miniflare-D1DatabaseObject"));
    expect(files).toContain(`${await databaseFile("DB-fixture")}.sqlite`);
  }, 30_000);

  it("names the missing binding and the missing configuration", async () => {
    const context = await fixture();
    await expect(createD1ToolingAdapter(context, { binding: "OTHER" })).rejects.toThrow('no D1 binding "OTHER"');
    await rm(join(context.cwd, "cloudflare.config.ts"));
    await expect(createD1ToolingAdapter(context)).rejects.toThrow("cossack upgrade");
  });

  it("does not print the configuration when it cannot load it", async () => {
    const context = await fixture("local", "throw new Error('sensitive-fixture-value')");
    await expect(createD1ToolingAdapter(context)).rejects.toThrow("Cannot load cloudflare.config.ts");
    await expect(createD1ToolingAdapter(context)).rejects.not.toThrow("sensitive-fixture-value");
  });
});

describe("remote D1 tooling", () => {
  const ok = (results: unknown[] = []) => [{ success: true, results, meta: { changes: 1 } }];

  it("finds the database by name and sends typed parameters", async () => {
    const context = await fixture("remote");
    const command = vi.fn(async (args: readonly string[]) => args[1] === "list"
      ? [{ name: "production-db-old", uuid: "wrong" }, { name: "production-db", uuid: "found-id" }] : ok([{ id: 1 }]));
    const adapter = await createD1ToolingAdapter(context, { command });
    expect(command).toHaveBeenLastCalledWith(["d1", "list", "--name", "production-db"]);
    expect(adapter.tooling).toMatchObject({ target: "remote", databaseId: "found-id" });
    await expect(adapter.driver.execute({ text: "SELECT ?, ?", parameters: [1, null] }, "select")).resolves.toMatchObject({ rows: [{ id: 1 }] });
    const [, , id, , body] = command.mock.lastCall![0];
    expect([id, JSON.parse(body!)]).toEqual(["found-id", { sql: "SELECT ?, ?", params: [1, null] }]);
  });

  it("sends a batch as one request", async () => {
    const command = vi.fn(async () => [...ok(), ...ok()]);
    const adapter = await createD1ToolingAdapter(await fixture("remote"), { binding: "LEDGER", command });
    await adapter.driver.batch!([{ query: { text: "INSERT INTO a VALUES (?)", parameters: ["x"] } }, { query: { text: "DELETE FROM b", parameters: [] } }] as any);
    expect(command).toHaveBeenCalledTimes(1);
    const args = (command.mock.lastCall as any)[0];
    expect(args[2]).toBe("11111111-1111-1111-1111-111111111111");
    expect(JSON.parse(args[4])).toEqual({ batch: [{ sql: "INSERT INTO a VALUES (?)", params: ["x"] }, { sql: "DELETE FROM b", params: [] }] });
  });

  it("reports a missing database, a failed query and a statement that is too long", async () => {
    const context = await fixture("remote");
    await expect(createD1ToolingAdapter(context, { command: async () => [] })).rejects.toThrow('no D1 database "production-db"');
    const adapter = await createD1ToolingAdapter(context, { binding: "LEDGER", command: async () => [{ success: false, error: "no such table" }] });
    await expect(adapter.driver.execute({ text: "SELECT 1", parameters: [] }, "select")).rejects.toThrow("no such table");
    await expect(adapter.driver.execute({ text: "SELECT ?", parameters: ["x".repeat(140_000)] }, "select")).rejects.toThrow("128 KB");
  });
});

it("reads the bindings and the variables of the selected mode", async () => {
  const context = { ...await fixture(), mode: "staging" };
  await writeFile(join(context.cwd, ".dev.vars"), "TOKEN=default\n");
  await writeFile(join(context.cwd, ".dev.vars.staging"), "TOKEN=staging\nUNDECLARED=1\n");
  expect((await readD1ToolingBindings(context))[0]).toEqual({ binding: "DB", databaseName: "staging-db" });
  const { env } = await createCloudflareToolingPlatform(context);
  expect(env).toEqual({ APP_URL: "https://staging.test", TOKEN: "staging", HYPERDRIVE: { connectionString: "postgres://local" } });
});

async function databaseFile(id: string) {
  const { createHash, createHmac } = await import("node:crypto");
  const key = createHash("sha256").update("miniflare-D1DatabaseObject").digest();
  const hmac = (data: string | Buffer) => createHmac("sha256", key).update(data).digest().subarray(0, 16);
  return Buffer.concat([hmac(id), hmac(hmac(id))]).toString("hex");
}

describe("the cf command", () => {
  async function project(script: string) {
    const root = await realpath(await mkdtemp(join(tmpdir(), "cossack-cf-command-")));
    roots.push(root);
    await mkdir(join(root, "node_modules/cf"), { recursive: true });
    await writeFile(join(root, "package.json"), "{}");
    await writeFile(join(root, "node_modules/cf/package.json"), '{"name":"cf","type":"module","bin":{"cf":"cf.js"}}');
    await writeFile(join(root, "node_modules/cf/cf.js"), script);
    return root;
  }

  it("runs in the project with the account, and returns the JSON", async () => {
    const root = await project("console.error('a notice'); console.log(JSON.stringify([process.argv.slice(2), process.cwd(), process.env.CLOUDFLARE_ACCOUNT_ID]));");
    expect(await (await cloudflareCommand(root, "account"))(["d1", "list"])).toEqual([["d1", "list"], root, "account"]);
  });

  it("reports a failure without the statement, output that is not JSON, and a missing CLI", async () => {
    const failing = await cloudflareCommand(await project("console.error('Not signed in.'); process.exit(1);"));
    await expect(failing(["d1", "query", "id", "--body", "PRIVATE"])).rejects.toThrow(/^cf d1 query failed: Not signed in\.$/);
    await expect((await cloudflareCommand(await project("console.log('done')")))(["d1", "list"])).rejects.toThrow("cf d1 list did not return JSON.");
    const empty = await realpath(await mkdtemp(join(tmpdir(), "cossack-cf-command-")));
    roots.push(empty);
    await writeFile(join(empty, "package.json"), "{}");
    await expect(cloudflareCommand(empty)).rejects.toThrow("The cf CLI is not installed");
  });
});
