import type { Adapter } from "./adapter/types.js";
import { applyPendingMigrations } from "./migration/startup.js";
import type { Migration } from "./migration/types.js";
import { createORM, type ORM, type ORMOptions } from "./orm.js";

/** `database` is a file name, or the `{tenant}` part of a URL. */
export interface TenantDatabase {
  readonly database: string;
  readonly slug: string;
}

export interface TenantORM {
  readonly orm: ORM;
  release(): Promise<void>;
}

export interface TenantORMsOptions {
  adapter(tenant: TenantDatabase): Adapter | Promise<Adapter>;
  entities: ORMOptions["entities"];
  migrations: readonly Migration[];
  /** Set to true on Workers, where a connection belongs to one request. */
  perRequest?: boolean;
  /** Open tenants per process. The least recently used one closes first. Default 32. */
  max?: number;
}

export interface TenantORMs {
  open(tenant: TenantDatabase): Promise<TenantORM>;
  close(): Promise<void>;
}

export const TENANT_DATABASE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export function tenantUrl(template: string | undefined, tenant: TenantDatabase, name = "TENANT_DATABASE_URL"): string {
  if (!template || !template.includes("{tenant}")) throw new Error(`${name} is required and must contain {tenant}, such as postgres://user:pass@host/app_{tenant}.`);
  return template.replaceAll("{tenant}", tenant.database);
}

export function createTenantORMs(options: TenantORMsOptions): TenantORMs {
  const max = Math.max(options.max ?? 32, 1);
  interface Entry { readonly opening: Promise<ORM>; users: number; evicted: boolean }
  const kept = new Map<string, Entry>();
  const leaving = new Map<string, Entry>();
  const migrated = new Map<string, Promise<unknown>>();

  const make = async (tenant: TenantDatabase): Promise<ORM> => {
    const orm = createORM({ adapter: await options.adapter(tenant), entities: options.entities });
    try {
      let applied = migrated.get(tenant.database);
      if (!applied) {
        applied = applyPendingMigrations(orm, options.migrations);
        migrated.set(tenant.database, applied);
        applied.catch(() => { if (migrated.get(tenant.database) === applied) migrated.delete(tenant.database); });
      }
      await applied;
      return orm;
    } catch (error) {
      await orm.close().catch(() => undefined);
      throw error;
    }
  };

  const close = (entry: Entry) => { void entry.opening.then(orm => orm.close()).catch(() => undefined); };

  return {
    async open(tenant) {
      if (!TENANT_DATABASE.test(tenant.database)) throw new Error("A tenant's database name has lowercase letters, digits, - and _ only.");
      if (options.perRequest) {
        const orm = await make(tenant);
        return { orm, release: () => orm.close() };
      }
      const name = tenant.database;
      let entry = kept.get(name) ?? leaving.get(name);
      if (entry) {
        kept.delete(name);
        leaving.delete(name);
        entry.evicted = false;
        kept.set(name, entry);
      } else {
        const created: Entry = { opening: make(tenant), users: 0, evicted: false };
        entry = created;
        kept.set(name, created);
        created.opening.catch(() => { if (kept.get(name) === created) kept.delete(name); if (leaving.get(name) === created) leaving.delete(name); });
      }
      const held = entry;
      held.users++;
      if (kept.size > max) {
        for (const [oldest, candidate] of kept) {
          if (candidate === held) continue;
          kept.delete(oldest);
          candidate.evicted = true;
          if (candidate.users === 0) close(candidate);
          else leaving.set(oldest, candidate);
          break;
        }
      }
      let released = false;
      const release = async () => {
        if (released) return;
        released = true;
        held.users--;
        if (held.evicted && held.users === 0) {
          if (leaving.get(name) === held) leaving.delete(name);
          close(held);
        }
      };
      try { return { orm: await held.opening, release }; }
      catch (error) { await release(); throw error; }
    },
    async close() {
      const open = [...kept.values(), ...leaving.values()];
      kept.clear();
      leaving.clear();
      await Promise.all(open.map(entry => entry.opening.then(orm => orm.close()).catch(() => undefined)));
    },
  };
}
