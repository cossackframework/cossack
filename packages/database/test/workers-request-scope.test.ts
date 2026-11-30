import "reflect-metadata";
import { describe, expect, it } from "vitest";
import { createORM, sql } from "../src/index.js";
import { ormMiddleware, type MiddlewareContext } from "../src/cossack/index.js";
import { d1, hyperdriveMySQL, hyperdrivePostgres, type D1DatabaseBinding, type D1PreparedStatement } from "../src/runtime/cloudflare.js";

/** A request of the test: which database its ORM opens. */
type RequestContext = MiddlewareContext & { db: string };

/** A D1 binding that records which database each statement reached. */
function binding(name: string, seen: string[]): D1DatabaseBinding {
  const statement = (text: string): D1PreparedStatement => ({
    bind: () => statement(text),
    all: async () => { seen.push(name); return { success: true, results: [{ name }] }; },
    run: async () => { seen.push(name); return { success: true, results: [], meta: { changes: 0 } }; },
  } as D1PreparedStatement);
  return { prepare: statement, batch: async () => [] } as unknown as D1DatabaseBinding;
}

const tick = () => new Promise(resolve => setTimeout(resolve, 5));

/**
 * A Worker answers several requests in one isolate at once, and each request makes its own ORM
 * (`ormMiddleware` with a factory). A query must reach the ORM of its own request, whatever other
 * requests opened or closed meanwhile.
 */
describe("ORM scope of overlapping Workers requests", () => {
  it("runs each request's queries on its own ORM", async () => {
    const seen: string[] = [];
    const middleware = ormMiddleware<RequestContext>(async context => createORM({ adapter: await d1(binding(context.db, seen)), entities: [] }));
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>(resolve => { releaseFirst = resolve; });
    const answers: Record<string, unknown> = {};
    // The first request reads, then waits (a long stream), then reads again.
    const first = middleware({ db: "first" }, async () => {
      answers.firstBefore = (await sql`SELECT 1`).rows[0];
      await firstHeld;
      answers.firstAfter = (await sql`SELECT 1`).rows[0];
    });
    await tick();
    // A second request starts and ends while the first waits.
    await middleware({ db: "second" }, async () => {
      await tick();
      answers.second = (await sql`SELECT 1`).rows[0];
    });
    releaseFirst();
    await first;
    expect(answers).toEqual({ firstBefore: { name: "first" }, second: { name: "second" }, firstAfter: { name: "first" } });
  });

  it("keeps a request on its own ORM while a later request is open, and after it closed", async () => {
    const seen: string[] = [];
    const middleware = ormMiddleware<RequestContext>(async context => createORM({ adapter: await d1(binding(context.db, seen)), entities: [] }));
    let releaseLater!: () => void;
    const laterHeld = new Promise<void>(resolve => { releaseLater = resolve; });
    let laterOpen!: () => void;
    const laterStarted = new Promise<void>(resolve => { laterOpen = resolve; });
    const answers: unknown[] = [];
    const earlier = middleware({ db: "earlier" }, async () => {
      await laterStarted;
      // The later request's ORM is open and newer: the earlier request must not use it.
      answers.push((await sql`SELECT 1`).rows[0]);
      releaseLater();
      await tick();
      // The later request's ORM is closed now.
      answers.push((await sql`SELECT 1`).rows[0]);
    });
    const later = middleware({ db: "later" }, async () => { laterOpen(); await laterHeld; });
    await Promise.all([earlier, later]);
    expect(answers).toEqual([{ name: "earlier" }, { name: "earlier" }]);
  });

  it("gives every Workers adapter its own request scope", async () => {
    const hyperdrive = { connectionString: "postgres://user:secret@localhost:5432/app", host: "localhost", port: 5432, user: "user", password: "secret", database: "app" };
    // Nothing connects until a query runs.
    for (const adapter of [await d1(binding("one", [])), await hyperdrivePostgres(hyperdrive), await hyperdriveMySQL({ ...hyperdrive, port: 3306 })]) {
      expect(adapter.scope).toBeDefined();
      expect(await adapter.scope!.run("request", async () => { await tick(); return adapter.scope!.get(); })).toBe("request");
    }
  });
});
