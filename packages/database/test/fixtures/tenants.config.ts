// A main database with a `tenants` table, and one SQLite file per tenant beside it.
import { join } from "node:path";
import { defineConfig } from "../../src/config.js";
import { nodeSQLite } from "../../src/runtime/node.js";
import { sql } from "../../src/sql/tag.js";

// Read when a command runs: each test has a directory of its own.
const file = (name: string) => join(process.env.COSSACK_TENANTS_FIXTURE_DIR!, `${name}.sqlite`);

export default defineConfig({
  adapter: () => nodeSQLite({ filename: file("main") }),
  entities: [],
  migrations: [{ name: "001_schema", up({ schema }) {
    schema.raw(sql.unsafe("CREATE TABLE tenants (database TEXT PRIMARY KEY, slug TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active')"));
    schema.raw(sql.unsafe("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)"));
  }, down({ schema }) { schema.dropTable("notes"); schema.dropTable("tenants"); } }],
  tenants: {
    async list() {
      return (await sql<{ database: string; slug: string }>`SELECT database, slug FROM tenants WHERE status <> 'deleted' ORDER BY slug`).rows;
    },
    adapter: tenant => nodeSQLite({ filename: file(tenant.database) }),
  },
});
