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
  readonly migrationDirectory?: string;
  readonly schemaSnapshot?: string;
  readonly seeds?: readonly SeederInput[];
  readonly namingStrategy?: NamingStrategy;
  readonly logger?: ORMLogger;
  /** Tenant databases that `cossack migration` commands also run on with `--tenants`. */
  readonly tenants?: ORMTenantsConfig;
}

export interface ORMTenantsConfig {
  /** Runs in the main database's ORM scope, so it can query a table. */
  list(): readonly TenantDatabase[] | Promise<readonly TenantDatabase[]>;
  adapter(tenant: TenantDatabase, context: ORMToolingContext): Adapter | Promise<Adapter>;
}

export interface ORMToolingContext {
  readonly cwd: string;
  readonly configPath: string;
  readonly environment?: string;
  readonly target: "local" | "remote";
  readonly readOnly: boolean;
}

export function defineConfig<const T extends ORMConfig>(config: T): T {
  return Object.freeze(config);
}
