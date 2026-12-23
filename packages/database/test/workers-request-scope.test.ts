import "reflect-metadata";
import { AsyncLocalStorage } from "node:async_hooks";
import { describe, expect, it } from "vitest";
import { createAsyncLocalScope } from "../src/adapter/index.js";
import { createORM, sql } from "../src/index.js";
import { ormMiddleware, type MiddlewareContext } from "../src/cossack/index.js";
import { d1, type D1DatabaseBinding, type D1PreparedStatement } from "../src/runtime/cloudflare.js";

type RequestContext = MiddlewareContext & { db: string };

function binding(name: string, seen: string[]): D1DatabaseBinding {
  const statement = (text: string): D1PreparedStatement => ({
    bind: () => statement(text),
    all: async () => { seen.push(name); return { success: true, results: [{ name }] }; },
    run: async () => { seen.push(name); return { success: true, results: [], meta: { changes: 0 } }; },
  } as D1PreparedStatement);
  return { prepare: statement, batch: async () => [] } as unknown as D1DatabaseBinding;
}

const tick = () => new Promise(resolve => setTimeout(resolve, 5));

async function requestORM(context: RequestContext, seen: string[]) {
  const adapter = await d1(binding(context.db, seen));
  return createORM({ adapter: { ...adapter, scope: createAsyncLocalScope(new AsyncLocalStorage()) }, entities: [] });
}

describe("ORM scope of overlapping Workers requests", () => {
  it("runs each request's queries on its own ORM", async () => {
    const seen: string[] = [];
    const middleware = ormMiddleware<RequestContext>(context => requestORM(context, seen));
    let releaseFirst!: () => void;
    const firstHeld = new Promise<void>(resolve => { releaseFirst = resolve; });
    const answers: Record<string, unknown> = {};
    const first = middleware({ db: "first" }, async () => {
      answers.firstBefore = (await sql`SELECT 1`).rows[0];
      await firstHeld;
      answers.firstAfter = (await sql`SELECT 1`).rows[0];
    });
    await tick();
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
    const middleware = ormMiddleware<RequestContext>(context => requestORM(context, seen));
    let releaseLater!: () => void;
    const laterHeld = new Promise<void>(resolve => { releaseLater = resolve; });
    let laterOpen!: () => void;
    const laterStarted = new Promise<void>(resolve => { laterOpen = resolve; });
    const answers: unknown[] = [];
    const earlier = middleware({ db: "earlier" }, async () => {
      await laterStarted;
      answers.push((await sql`SELECT 1`).rows[0]);
      releaseLater();
      await tick();
      answers.push((await sql`SELECT 1`).rows[0]);
    });
    const later = middleware({ db: "later" }, async () => { laterOpen(); await laterHeld; });
    await Promise.all([earlier, later]);
    expect(answers).toEqual([{ name: "earlier" }, { name: "earlier" }]);
  });
});
