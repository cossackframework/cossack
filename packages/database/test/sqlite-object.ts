import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

/** A Worker with one namespace of `SQLiteObject`. */
export async function sqliteObjects() {
  const { Miniflare } = await import("miniflare");
  const source = await readFile(new URL("../src/runtime/durable-object.ts", import.meta.url), "utf8");
  const instance = new Miniflare({
    workers: [{ config: { name: "live", compatibilityDate: "2026-06-06", env: { TENANTS: { type: "durable-object", worker: "live", exportName: "SQLiteObject" } },
      exports: { SQLiteObject: { type: "durable-object", storage: "sqlite" } },
      manifest: { mainModule: "index.js", modules: { "index.js": { type: "esm", contents: `${stripTypeScriptTypes(source)}\nexport default {};` } } } } }],
  });
  const namespace = await instance.getDurableObjectNamespace("TENANTS");
  return {
    open: (name: string) => namespace.get(namespace.idFromName(name)) as unknown as { deleteDatabase(): Promise<void> },
    dispose: () => instance.dispose(),
  };
}
