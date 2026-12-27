// PostgreSQL and MySQL run only with COSSACK_TEST_POSTGRES_URL and COSSACK_TEST_MYSQL_URL. Use disposable databases.
// The suite runs in UTC+7 to show timestamps that are parsed as local time.
const previousTimeZone = process.env.TZ;
process.env.TZ = "Asia/Bangkok";

import "reflect-metadata";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BaseEntity,
  Column,
  ConfigurationError,
  Contains,
  CreateDateColumn,
  Entity,
  JoinColumn,
  JoinTable,
  ManyToMany,
  ManyToOne,
  MoreThan,
  OneToMany,
  OneToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  QueryError,
  SchemaBuilder,
  UnsupportedCapabilityError,
  UpdateDateColumn,
  VersionColumn,
  constraintViolation,
  createORM,
  describeOperation,
  diffSchemas,
  type Relation,
} from "../src/index.js";
import type { Adapter } from "../src/adapter/types.js";
import type { ORM } from "../src/orm.js";
import { mysql, nodeSQLite, postgres, postgresSchema } from "../src/runtime/node.js";
import { turso } from "../src/runtime/turso.js";
import { d1, hyperdriveMySQL, hyperdrivePostgres, sqliteObject, type HyperdriveBinding } from "../src/runtime/cloudflare.js";
import { createAsyncLocalScope } from "../src/adapter/scope.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { liveDatabaseUrls } from "./live-urls.js";
import { sqliteObjects } from "./sqlite-object.js";

afterAll(() => {
  if (previousTimeZone === undefined) delete process.env.TZ;
  else process.env.TZ = previousTimeZone;
});

@Entity({ tableName: "live_teams" })
class Team extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar", unique: true }) declare slug: string;
  @OneToMany(() => Member, (member) => member.team) declare members: Relation<Member[]>;
  @OneToMany(() => Note, (note) => note.teamBySlug) declare notes: Relation<Note[]>;
}

@Entity({ tableName: "live_roles" })
class Role extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar", unique: true }) declare name: string;
  @ManyToMany(() => Member, (member) => member.roles) declare members: Relation<Member[]>;
}

@Entity({ tableName: "live_members" })
class Member extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar", unique: true }) declare email: string;
  @Column({ type: "varchar", select: false }) passwordHash = "";
  @Column({ type: "varchar", update: false }) declare externalId: string;
  @Column({ type: "varchar", insert: false, nullable: true }) declare computed: string | null;
  @VersionColumn() declare version: number;
  @ManyToOne(() => Team, (team) => team.members, { nullable: true }) declare team: Relation<Team> | null;
  @ManyToMany(() => Role, (role) => role.members, { cascade: ["insert", "update"] })
  @JoinTable({ name: "live_member_roles" })
  declare roles: Relation<Role[]>;
  @OneToOne(() => Badge, (badge) => badge.member) declare badge: Relation<Badge> | null;
}

@Entity({ tableName: "live_badges" })
class Badge extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare label: string;
  @OneToOne(() => Member, (member) => member.badge, { onDelete: "CASCADE" })
  @JoinColumn({ name: "member_id", referencedColumnName: "id" })
  declare member: Relation<Member>;
}

@Entity({ tableName: "live_notes" })
class Note extends BaseEntity {
  @PrimaryGeneratedColumn() declare id: number;
  @Column({ type: "varchar" }) declare body: string;
  @ManyToOne(() => Team, (team) => team.notes, { nullable: true })
  @JoinColumn({ name: "team_slug", referencedColumnName: "slug" })
  declare teamBySlug: Relation<Team> | null;
}

@Entity({ tableName: "live_ledger" })
class Ledger extends BaseEntity {
  @PrimaryColumn({ type: "integer" }) declare id: number;
  @Column({ type: "varchar" }) declare label: string;
}

@Entity({ tableName: "live_events" })
class Event extends BaseEntity {
  @PrimaryColumn({ type: "integer" }) declare id: number;
  @Column({ type: "varchar" }) declare name: string;
  @Column({ type: "datetime", nullable: true }) declare at: Date | null;
  @Column({ type: "date", nullable: true }) declare day: Date | null;
  @CreateDateColumn({ default: "CURRENT_TIMESTAMP" }) declare createdAt: Date;
  @UpdateDateColumn({ default: "CURRENT_TIMESTAMP" }) declare updatedAt: Date;
}

const entities = [Team, Role, Member, Badge, Note, Ledger, Event];
const tableNames = ["live_member_roles", "live_badges", "live_notes", "live_members", "live_roles", "live_teams", "live_ledger", "live_events"];

interface Target {
  readonly name: string;
  readonly skip: string | undefined;
  readonly transactions: boolean;
  readonly parallelTransactions: boolean;
  readonly utcSession?: false;
  open(): Promise<{ adapter: Adapter; dispose?: () => Promise<void> }>;
}

async function importMiniflare(): Promise<typeof import("miniflare") | undefined> {
  try {
    const moduleName = "miniflare";
    return await import(/* @vite-ignore */ moduleName);
  } catch {
    return undefined;
  }
}

const miniflare = await importMiniflare();
const { postgres: postgresUrl, mysql: mysqlUrl } = liveDatabaseUrls();

function hyperdriveBinding(url: string): HyperdriveBinding {
  const parsed = new URL(url);
  return {
    connectionString: url,
    host: parsed.hostname,
    port: Number(parsed.port),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: parsed.pathname.slice(1),
  };
}

function withScope(adapter: Adapter): Adapter {
  return { ...adapter, scope: createAsyncLocalScope(new AsyncLocalStorage()) };
}

const targets: Target[] = [
  {
    name: "sqlite (node:sqlite)",
    skip: undefined,
    transactions: true,
    parallelTransactions: false,
    open: async () => ({ adapter: await nodeSQLite() }),
  },
  {
    name: "turso (embedded)",
    skip: undefined,
    transactions: true,
    parallelTransactions: false,
    open: async () => ({ adapter: await turso({ path: ":memory:" }) }),
  },
  {
    name: "d1 (miniflare)",
    skip: miniflare ? undefined : "miniflare is not installed",
    transactions: false,
    parallelTransactions: false,
    open: async () => {
      const instance = new miniflare!.Miniflare({
        workers: [{ config: { name: "live", compatibilityDate: "2026-06-06", env: { DB: { type: "d1", id: `live-${crypto.randomUUID()}` } },
          manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: "export default {}" } } } } }],
      });
      const binding = await instance.getD1Database("DB");
      return { adapter: withScope(await d1(binding as never)), dispose: () => instance.dispose() };
    },
  },
  {
    name: "durable object (miniflare)",
    skip: miniflare ? undefined : "miniflare is not installed",
    transactions: false,
    parallelTransactions: false,
    open: async () => {
      const objects = await sqliteObjects();
      return { adapter: withScope(await sqliteObject(objects.open("acme"))), dispose: () => objects.dispose() };
    },
  },
  {
    name: "postgres schema",
    skip: postgresUrl ? undefined : "COSSACK_TEST_POSTGRES_URL is not set",
    transactions: true,
    parallelTransactions: true,
    open: async () => ({ adapter: await postgresSchema(postgresUrl!, "tenant_live-dialects") }),
  },
  {
    name: "postgres",
    skip: postgresUrl ? undefined : "COSSACK_TEST_POSTGRES_URL is not set",
    transactions: true,
    parallelTransactions: true,
    open: async () => ({ adapter: await postgres(postgresUrl!) }),
  },
  {
    name: "mysql",
    skip: mysqlUrl ? undefined : "COSSACK_TEST_MYSQL_URL is not set",
    transactions: true,
    parallelTransactions: true,
    open: async () => ({ adapter: await mysql(mysqlUrl!) }),
  },
  {
    name: "hyperdrive postgres driver",
    skip: postgresUrl ? undefined : "COSSACK_TEST_POSTGRES_URL is not set",
    transactions: true,
    parallelTransactions: true,
    open: async () => ({ adapter: withScope(await hyperdrivePostgres(hyperdriveBinding(postgresUrl!))) }),
  },
  {
    name: "hyperdrive mysql driver",
    skip: mysqlUrl ? undefined : "COSSACK_TEST_MYSQL_URL is not set",
    transactions: true,
    parallelTransactions: true,
    utcSession: false,
    open: async () => ({ adapter: withScope(await hyperdriveMySQL(hyperdriveBinding(mysqlUrl!))) }),
  },
];

async function dropTables(orm: ORM): Promise<void> {
  const dialect = orm.driver.dialect;
  for (const table of tableNames) {
    await orm.executeFragment(orm.sql.fragment`DROP TABLE IF EXISTS ${orm.sql.id(table)}${orm.sql.unsafe(dialect === "postgres" ? " CASCADE" : "")}`, "ddl");
  }
}

async function resetSchema(orm: ORM): Promise<void> {
  await dropTables(orm);
  const builder = new SchemaBuilder();
  for (const entity of orm.schema().entities) builder.createTable(entity);
  await builder.execute(orm);
}

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

for (const target of targets) {
  describe.skipIf(target.skip !== undefined)(`live ${target.name}`, () => {
    let orm: ORM;
    let dispose: (() => Promise<void>) | undefined;

    beforeAll(async () => {
      const opened = await target.open();
      dispose = opened.dispose;
      orm = createORM({ adapter: opened.adapter, entities });
    }, 60_000);

    afterAll(async () => {
      if (!orm) return;
      try { await orm.run(() => dropTables(orm)); } finally {
        await orm.close();
        await dispose?.();
      }
    }, 60_000);

    const live = (name: string, callback: (skip: (note: string) => void) => Promise<void>) =>
      it(name, (context) => orm.run(async () => {
        await resetSchema(orm);
        await callback((note) => context.skip(note));
      }), 60_000);

    live("finds text in upper and lower case, and takes % and _ as characters", async () => {
      for (const slug of ["Core-Team", "core_docs", "50% off", "it's!", "other"]) await Team.create({ slug }).save();
      const found = async (text: string) => (await Team.find({ where: { slug: Contains(text) }, order: { slug: "asc" } })).map((team) => team.slug).sort();
      expect(await found("CORE")).toEqual(["Core-Team", "core_docs"].sort());
      expect(await found("e_d")).toEqual(["core_docs"]);
      expect(await found("0%")).toEqual(["50% off"]);
      expect(await found("'s!")).toEqual(["it's!"]);
      expect(await Team.query("t").where((where) => where.or(where.contains("slug", "docs"), where.contains("slug", "OTHER"))).getMany()).toHaveLength(2);
    });

    live("names the rule that a refused write broke", async () => {
      const core = await Team.create({ slug: "core" }).save();
      await Member.create({ email: "ada@example.com", externalId: "e1", team: core, roles: [] }).save();
      const failure = (write: Promise<unknown>) => write.then(() => { throw new Error("The write must fail."); }, constraintViolation);
      expect(await failure(Team.create({ slug: "core" }).save())).toBe("unique");
      expect(await failure(orm.executeFragment(orm.sql.fragment`INSERT INTO live_teams (slug) VALUES (${null})`, "insert"))).toBe("not-null");
      expect(constraintViolation(new QueryError("Failed.", "INSERT INTO t ON DUPLICATE KEY UPDATE a = 1", new Error("connection lost")))).toBeNull();
      expect(constraintViolation(undefined)).toBeNull();
      // Embedded Turso does not enforce foreign keys.
      if (!target.name.startsWith("turso"))       expect(await failure(orm.executeFragment(orm.sql.fragment`DELETE FROM live_teams WHERE id = ${core.id}`, "delete"))).toBe("foreign-key");
    });

    describe("relation loading", () => {
      live("loads many-to-one, one-to-many, many-to-many and one-to-one relations in both directions", async () => {
        const core = await Team.create({ slug: "core" }).save();
        const docs = await Team.create({ slug: "docs" }).save();
        const admin = await Role.create({ name: "admin" }).save();
        const editor = await Role.create({ name: "editor" }).save();
        const ada = await Member.create({ email: "ada@example.com", passwordHash: "h", externalId: "e1", team: core, roles: [admin, editor] }).save();
        const grace = await Member.create({ email: "grace@example.com", passwordHash: "h", externalId: "e2", team: core, roles: [editor] }).save();
        const linus = await Member.create({ email: "linus@example.com", passwordHash: "h", externalId: "e3", team: null, roles: [] }).save();
        await Badge.create({ label: "founder", member: ada }).save();
        await Note.create({ body: "first", teamBySlug: docs }).save();
        await Note.create({ body: "second", teamBySlug: docs }).save();
        await Note.create({ body: "orphan", teamBySlug: null }).save();

        const members = await Member.find({ with: { team: true, roles: true, badge: true }, order: { id: "asc" } });
        expect(members.map((member) => member.email)).toEqual(["ada@example.com", "grace@example.com", "linus@example.com"]);
        expect(members.map((member) => member.team?.slug ?? null)).toEqual(["core", "core", null]);
        expect(members.map((member) => member.roles.map((role) => role.name).sort())).toEqual([["admin", "editor"], ["editor"], []]);
        expect(members.map((member) => member.badge?.label ?? null)).toEqual(["founder", null, null]);
        expect(members[0]!.team).toBeInstanceOf(Team);
        expect(members[0]!.team!.id).toBe(core.id);

        const teams = await Team.find({ with: { members: true, notes: true }, order: { slug: "asc" } });
        expect(teams.map((team) => team.slug)).toEqual(["core", "docs"]);
        expect(teams[0]!.members.map((member) => member.email).sort()).toEqual(["ada@example.com", "grace@example.com"]);
        expect(teams[1]!.members).toEqual([]);
        expect(teams[0]!.notes).toEqual([]);
        expect(teams[1]!.notes.map((note) => note.body).sort()).toEqual(["first", "second"]);

        const roles = await Role.find({ with: { members: true }, order: { name: "asc" } });
        expect(roles.map((role) => role.members.map((member) => member.email).sort()))
          .toEqual([["ada@example.com"], ["ada@example.com", "grace@example.com"]]);

        const badge = await Badge.findOne({ where: { label: "founder" }, with: { member: true } });
        expect(badge?.member.email).toBe("ada@example.com");

        const orphan = await Note.findOne({ where: { body: "orphan" }, with: { teamBySlug: true } });
        expect(orphan?.teamBySlug).toBeNull();
        expect((await Note.findOne({ where: { body: "first" }, with: { teamBySlug: true } }))?.teamBySlug?.slug).toBe("docs");
        expect(linus.id).toBeGreaterThan(grace.id);
      });

      live("persists reassigned owning relations and many-to-many changes", async () => {
        const core = await Team.create({ slug: "core" }).save();
        const docs = await Team.create({ slug: "docs" }).save();
        const admin = await Role.create({ name: "admin" }).save();
        const editor = await Role.create({ name: "editor" }).save();
        const member = await Member.create({ email: "ada@example.com", passwordHash: "h", externalId: "e1", team: core, roles: [admin] }).save();

        member.team = docs;
        member.roles = [editor];
        await member.save();
        let reloaded = await Member.findOne({ where: { id: member.id }, with: { team: true, roles: true } });
        expect(reloaded?.team?.slug).toBe("docs");
        expect(reloaded?.roles.map((role) => role.name)).toEqual(["editor"]);

        reloaded!.team = null;
        reloaded!.roles = [];
        await reloaded!.save();
        reloaded = await Member.findOne({ where: { id: member.id }, with: { team: true, roles: true } });
        expect(reloaded?.team).toBeNull();
        expect(reloaded?.roles).toEqual([]);
      });

      live("batches relation loading across many parents", async () => {
        const teams = [];
        for (let index = 0; index < 30; index++) teams.push(await Team.create({ slug: `team-${index}` }).save());
        for (const [index, team] of teams.entries()) {
          await Member.insert({ email: `m${index}@example.com`, passwordHash: "h", externalId: `e${index}`, teamId: team.id, version: 1 } as never);
        }
        const loaded = await Team.find({ with: { members: true }, order: { id: "asc" } });
        expect(loaded).toHaveLength(30);
        expect(loaded.every((team, index) => team.members.length === 1 && team.members[0]!.email === `m${index}@example.com`)).toBe(true);
      });
    });

    describe("nested relations", () => {
      live("loads each level with a filter, an order and a limit for each parent", async () => {
        const core = await Team.create({ slug: "core" }).save();
        const docs = await Team.create({ slug: "docs" }).save();
        await Team.create({ slug: "empty" }).save();
        const roles = [];
        for (const name of ["a", "b", "c"]) roles.push(await Role.create({ name }).save());
        for (const [index, team] of [core, core, core, docs, docs].entries()) {
          const member = await Member.create({ email: `m${index}@example.com`, passwordHash: "SECRET", externalId: `e${index}`, team, roles: roles.slice(index % 3) }).save();
          await Badge.create({ label: `badge ${index}`, member }).save();
        }
        const teams = await Team.find({
          select: ["slug"],
          order: { slug: "asc" },
          with: {
            members: {
              select: ["email"],
              order: { email: "desc" },
              limit: 2,
              with: { roles: { select: ["name"], order: { name: "desc" }, limit: 1 }, badge: { with: { member: { select: ["email"] } } } },
            },
          },
        });
        expect(teams.map((team) => [team.slug, team.members.map((member) => [member.email, member.roles.map((role) => role.name), member.badge?.label, member.badge?.member.email])])).toEqual([
          ["core", [["m2@example.com", ["c"], "badge 2", "m2@example.com"], ["m1@example.com", ["c"], "badge 1", "m1@example.com"]]],
          ["docs", [["m4@example.com", ["c"], "badge 4", "m4@example.com"], ["m3@example.com", ["c"], "badge 3", "m3@example.com"]]],
          ["empty", []],
        ]);
        expect(JSON.stringify(teams)).not.toContain("SECRET");
        expect(Object.keys(JSON.parse(JSON.stringify(teams[0])))).toEqual(["slug", "members"]);

        const filtered = await Role.find({
          order: { name: "asc" },
          with: { members: { where: [{ email: "m0@example.com" }, { email: "m4@example.com" }], order: { email: "asc" }, with: { team: true } } },
        });
        expect(filtered.map((role) => role.members.map((member) => `${member.email} ${member.team?.slug}`))).toEqual([
          ["m0@example.com core"], ["m0@example.com core", "m4@example.com docs"], ["m0@example.com core", "m4@example.com docs"],
        ]);
        const notes = await Team.find({ order: { slug: "asc" }, with: { notes: { limit: 3 } } });
        expect(notes.map((team) => team.notes)).toEqual([[], [], []]);
      });

      live("keeps the limit of each parent when the keys need more than one statement", async () => {
        const rows = Array.from({ length: 230 }, (_, index) => index + 1);
        for (let at = 0; at < rows.length; at += 45) await Team.insert(rows.slice(at, at + 45).map((id) => ({ id, slug: `team-${String(id).padStart(3, "0")}` })));
        const members = rows.flatMap((id) => [0, 1, 2].map((n) => ({ email: `${id}-${n}@example.com`, passwordHash: "h", externalId: `${id}-${n}`, teamId: id, version: 1 })));
        for (let at = 0; at < members.length; at += 18) await Member.insert(members.slice(at, at + 18) as never);
        const teams = await Team.find({ order: { slug: "asc" }, with: { members: { where: { passwordHash: "h" }, order: { email: "desc" }, limit: 2 } } });
        expect(teams).toHaveLength(230);
        expect(teams.every((team) => team.members.map((member) => member.email).join() === `${team.id}-2@example.com,${team.id}-1@example.com`)).toBe(true);
      });
    });

    describe("transactions", () => {
      it.skipIf(!target.transactions)("serializes or isolates overlapping transactions so each commits or rolls back on its own", () =>
        orm.run(async () => {
          await resetSchema(orm);
          const results = await Promise.allSettled([
            orm.transaction(async () => {
              await Ledger.insert({ id: 1, label: "first" });
              await tick();
              await Ledger.insert({ id: 2, label: "first" });
            }),
            orm.transaction(async () => {
              await Ledger.insert({ id: 3, label: "second" });
              await tick();
              await orm.sql`INSERT INTO live_ledger (id, label) VALUES (${4}, ${"second"})`;
            }),
            orm.transaction(async () => {
              await Ledger.insert({ id: 5, label: "rolled back" });
              await Ledger.create({ id: 6, label: "rolled back" }).save();
              await orm.sql`INSERT INTO live_ledger (id, label) VALUES (${7}, ${"rolled back"})`;
              await tick();
              throw new Error("requested rollback");
            }),
            (async () => { await tick(); await Ledger.insert({ id: 8, label: "outside" }); })(),
          ]);
          expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled", "rejected", "fulfilled"]);
          expect((await Ledger.find({ order: { id: "asc" } })).map((row) => row.id)).toEqual([1, 2, 3, 4, 8]);
        }), 60_000);

      it.skipIf(!target.parallelTransactions)("keeps two open transactions on separate connections and hides uncommitted rows", () =>
        orm.run(async () => {
          await resetSchema(orm);
          const bothWritten = [deferred(), deferred()];
          const proceed = deferred();
          const run = (index: number, id: number, fail: boolean) => orm.transaction(async () => {
            await Ledger.insert({ id, label: `tx-${index}` });
            bothWritten[index]!.resolve();
            await proceed.promise;
            expect((await Ledger.find({ order: { id: "asc" } })).map((row) => row.id)).toEqual([id]);
            if (fail) throw new Error("requested rollback");
          });
          const first = run(0, 1, false);
          const second = run(1, 2, true);
          await Promise.all(bothWritten.map((item) => item.promise));
          expect(await Ledger.count()).toBe(0);
          proceed.resolve();
          const outcome = await Promise.allSettled([first, second]);
          expect(outcome.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
          expect((await Ledger.find()).map((row) => row.id)).toEqual([1]);
        }), 60_000);

      it.skipIf(!target.transactions)("rolls back a nested transaction to its savepoint and keeps the outer writes", () =>
        orm.run(async () => {
          await resetSchema(orm);
          await orm.transaction(async () => {
            await Ledger.insert({ id: 1, label: "outer" });
            await expect(orm.transaction(async () => {
              await Ledger.insert({ id: 2, label: "inner" });
              throw new Error("inner rollback");
            })).rejects.toThrow("inner rollback");
            await orm.transaction(async () => { await Ledger.insert({ id: 3, label: "inner kept" }); });
          });
          expect((await Ledger.find({ order: { id: "asc" } })).map((row) => row.id)).toEqual([1, 3]);
        }), 60_000);

      it.skipIf(target.transactions)("rejects interactive transactions it cannot provide", () =>
        orm.run(async () => {
          await resetSchema(orm);
          await expect(orm.transaction(async () => { await Ledger.insert({ id: 1, label: "never" }); }))
            .rejects.toBeInstanceOf(UnsupportedCapabilityError);
          expect(await Ledger.count()).toBe(0);
        }), 60_000);

      live("fails the losing writer of a concurrent optimistic update", async () => {
        const created = await Member.create({ email: "ada@example.com", passwordHash: "h", externalId: "e1" }).save();
        const [left, right] = await Promise.all([Member.findOne({ where: { id: created.id } }), Member.findOne({ where: { id: created.id } })]);
        left!.email = "left@example.com";
        right!.email = "right@example.com";
        const outcome = await Promise.allSettled([left!.save(), right!.save()]);
        expect(outcome.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        const failure = outcome.find((result) => result.status === "rejected") as PromiseRejectedResult;
        expect(failure.reason).toBeInstanceOf(QueryError);
        expect(failure.reason.message).toContain("Optimistic lock failed");
        const stored = await Member.findOne({ where: { id: created.id } });
        expect(stored?.version).toBe(2);
        expect(["left@example.com", "right@example.com"]).toContain(stored?.email);
      });
    });

    describe("datetime round-trips", () => {
      const precise = new Date(Date.UTC(2026, 0, 2, 3, 4, 5, 6));
      const lateNight = new Date(Date.UTC(2026, 0, 2, 23, 30, 59, 999));

      live("round-trips datetime and date values exactly in a non-UTC process", async () => {
        expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(-420);
        await Event.create({ id: 1, name: "precise", at: precise, day: new Date(Date.UTC(2026, 0, 2)) }).save();
        await Event.create({ id: 2, name: "late", at: lateNight, day: new Date(Date.UTC(2026, 11, 31)) }).save();
        await Event.create({ id: 3, name: "empty", at: null, day: null }).save();

        const [first, second, third] = await Event.find({ order: { id: "asc" } });
        expect(first?.at).toBeInstanceOf(Date);
        expect(first?.at?.toISOString()).toBe(precise.toISOString());
        expect(second?.at?.toISOString()).toBe(lateNight.toISOString());
        expect(first?.day?.toISOString()).toBe("2026-01-02T00:00:00.000Z");
        expect(second?.day?.toISOString()).toBe("2026-12-31T00:00:00.000Z");
        expect(third?.at).toBeNull();
        expect(third?.day).toBeNull();

        first!.at = lateNight;
        await first!.save();
        expect((await Event.findOne({ where: { id: 1 } }))?.at?.toISOString()).toBe(lateNight.toISOString());
      });

      live("decodes DEFAULT CURRENT_TIMESTAMP rows as UTC and orders them with application dates", async (skip) => {
        if (target.utcSession === false) {
          const skew = await orm.sql<{ skew: number }>`SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), NOW()) AS skew`;
          if (Number(skew.rows[0]?.skew) !== 0) skip("the MySQL server time zone is not UTC; Hyperdrive needs a UTC server (docs/models.md)");
        }
        const before = new Date(Date.now() - 5_000);
        await orm.sql`INSERT INTO live_events (id, name) VALUES (${1}, ${"database default"})`;
        await Event.create({ id: 2, name: "application", at: precise }).save();
        const stored = (await Event.findOne({ where: { id: 1 } }))!;
        expect(stored.createdAt).toBeInstanceOf(Date);
        expect(Math.abs(stored.createdAt.getTime() - Date.now())).toBeLessThan(60_000);
        expect(Math.abs(stored.updatedAt.getTime() - Date.now())).toBeLessThan(60_000);

        const application = (await Event.findOne({ where: { id: 2 } }))!;
        expect(Math.abs(application.createdAt.getTime() - Date.now())).toBeLessThan(60_000);

        const recent = await Event.find({ where: { createdAt: MoreThan(before) }, order: { id: "asc" } });
        expect(recent.map((event) => event.id)).toEqual([1, 2]);
        expect(await Event.count({ createdAt: MoreThan(new Date(Date.now() + 3_600_000)) } as never)).toBe(0);
      });

      live("matches ORM-written datetimes from raw SQL parameters", async () => {
        await Event.create({ id: 1, name: "raw", at: precise }).save();
        const equal = await orm.sql`UPDATE live_events SET name = ${"matched"} WHERE id = ${1} AND at = ${precise}`;
        expect(equal.meta.rowsAffected).toBe(1);
        const later = await orm.sql<{ id: number }>`SELECT id FROM live_events WHERE at > ${new Date(precise.getTime() - 1)}`;
        expect(later.rows.map((row) => Number(row.id))).toEqual([1]);
        const none = await orm.sql<{ id: number }>`SELECT id FROM live_events WHERE at > ${precise}`;
        expect(none.rows).toEqual([]);
        expect((await Event.find({ where: { at: precise } })).map((event) => event.id)).toEqual([1]);
      });
    });

    describe("schema", () => {
      live("introspects the tables it created without drift", async () => {
        const physical = await orm.introspect();
        const created = { ...physical, entities: physical.entities.filter((entity) => tableNames.includes(entity.tableName)) };
        expect(diffSchemas(created, orm.schema()).operations.map(describeOperation)).toEqual([]);
      });
    });

    describe("column options", () => {
      live("omits select:false columns by default and loads them on explicit selection", async () => {
        const team = await Team.create({ slug: "core" }).save();
        await Member.create({ email: "ada@example.com", passwordHash: "SECRET_HASH", externalId: "ext-1", team }).save();

        const found = await Member.findOne({ where: { email: "ada@example.com" } });
        expect(found?.email).toBe("ada@example.com");
        expect(found?.passwordHash).toBeUndefined();
        expect(JSON.stringify(await Member.find())).not.toContain("SECRET_HASH");
        expect(JSON.stringify(await Member.query().getMany())).not.toContain("SECRET_HASH");
        expect(JSON.stringify(await Member.query().getRawMany())).not.toContain("SECRET_HASH");

        expect((await Member.find({ select: ["id", "passwordHash"] }))[0]?.passwordHash).toBe("SECRET_HASH");
        const listed = (await Member.find({ select: ["email"] }))[0] as Member | undefined;
        expect(listed?.email).toBe("ada@example.com");
        expect(listed?.id).toBeUndefined();
        expect(listed?.passwordHash).toBeUndefined();
        const extended = await Member.query().addSelect("passwordHash").where({ id: found!.id }).getOne();
        expect(extended?.passwordHash).toBe("SECRET_HASH");
        expect(extended?.email).toBe("ada@example.com");

        found!.email = "grace@example.com";
        await found!.save();
        expect(found!.version).toBe(2);
        expect((await Member.query().addSelect("passwordHash").getOne())?.passwordHash).toBe("SECRET_HASH");

        await found!.reload();
        expect(found!.passwordHash).toBeUndefined();
        await extended!.reload();
        expect(extended!.passwordHash).toBe("SECRET_HASH");

        const withTeam = await Member.findOne({ where: { id: found!.id }, with: { team: true } });
        expect(withTeam?.team?.slug).toBe("core");
        expect(withTeam?.passwordHash).toBeUndefined();
        const withMembers = await Team.findOne({ where: { id: team.id }, with: { members: true } });
        expect(withMembers?.members.map((member) => member.email)).toEqual(["grace@example.com"]);
        expect(JSON.stringify(withMembers)).not.toContain("SECRET_HASH");
      });

      live("skips insert:false and update:false columns on entity saves", async () => {
        const member = Member.create({ email: "ada@example.com", passwordHash: "h", externalId: "ext-1", computed: "ignored" });
        await member.save();
        const stored = await Member.findOne({ where: { id: member.id } });
        expect(stored?.computed).toBeNull();
        stored!.externalId = "forged";
        stored!.email = "grace@example.com";
        await stored!.save();
        const reloaded = await Member.findOne({ where: { id: member.id } });
        expect(reloaded?.externalId).toBe("ext-1");
        expect(reloaded?.email).toBe("grace@example.com");
      });

      live("rejects static writes to insert:false and update:false columns and never overwrites update:false on upsert", async () => {
        await expect(Member.update({ email: "a@example.com" }, { externalId: "forged" })).rejects.toThrow("update: false");
        await expect(Member.insert({ email: "b@example.com", passwordHash: "x", externalId: "ext-2", computed: "forged" })).rejects.toThrow("insert: false");
        await expect(Member.upsert({ email: "b@example.com", passwordHash: "x", externalId: "ext-2", computed: "forged" }, ["email"]))
          .rejects.toBeInstanceOf(ConfigurationError);
        expect(await Member.count()).toBe(0);
        await Member.insert({ email: "c@example.com", passwordHash: "x", externalId: "ext-3", version: 1 });
        await Member.upsert({ email: "c@example.com", passwordHash: "y", externalId: "ext-forged", version: 1 }, ["email"]);
        const upserted = await Member.findOne({ select: ["id", "email", "externalId", "passwordHash"], where: { email: "c@example.com" } });
        expect(upserted?.externalId).toBe("ext-3");
        expect(upserted?.passwordHash).toBe("y");
        await Member.upsert({ email: "d@example.com", passwordHash: "z", externalId: "ext-4", version: 1 }, ["email"]);
        expect((await Member.findOne({ where: { email: "d@example.com" } }))?.externalId).toBe("ext-4");
      });
    });
  });
}
