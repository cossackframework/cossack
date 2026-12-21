import type { Adapter, ORMLogger } from "./adapter/types.js";
import type { EntityTarget } from "./metadata/types.js";
import type { Migration } from "./migration/types.js";
import type { NamingStrategy } from "./metadata/naming.js";
import type { SeederInput } from "./seeding/types.js";
import type { TenantDatabase } from "./tenants.js";

export interface ORMConfig {
  readonly entities: readonly EntityTarget[];
  readonly adapter: Adapter | ((context: ORMToolingContext) => Adapter | Promise<Adapter>);
  readonly migrations?: readonly Migration[];
  /** Directory used by model-first migration generation. Defaults to `migrations`. */
  readonly migrationDirectory?: string;
  /** Model schema snapshot used for migration diffs. Defaults inside `migrationDirectory`. */
  readonly schemaSnapshot?: string;
  readonly seeds?: readonly SeederInput[];
  readonly namingStrategy?: NamingStrategy;
  readonly logger?: ORMLogger;
  /**
   * The databases of the application's tenants, each with the same schema as the main one.
   * `migration up`, `status` and `check` run on each of them after the main database with
   * `--tenants`.
   */
  readonly tenants?: ORMTenantsConfig;
}

export interface ORMTenantsConfig {
  /** Which tenants there are. It runs in the main database's ORM scope, so it can read them from a table. */
  list(): readonly TenantDatabase[] | Promise<readonly TenantDatabase[]>;
  /** Open the adapter of one tenant's database. */
  adapter(tenant: TenantDatabase, context: ORMToolingContext): Adapter | Promise<Adapter>;
}

/** Node-only tooling passes this context to the application's adapter factory. */
export interface ORMToolingContext {
  readonly cwd: string;
  readonly configPath: string;
  readonly environment?: string;
  readonly target: "local" | "remote";
  /** The command inspects metadata/state and must not apply changes. */
  readonly readOnly: boolean;
}

export function defineConfig<const T extends ORMConfig>(config: T): T {
  return Object.freeze(config);
}
